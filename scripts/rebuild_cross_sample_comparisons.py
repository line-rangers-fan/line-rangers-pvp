"""Rebuild PvP period comparisons from verified Legend snapshots.

The collector still targets 200 players every run, but any structurally valid
positive sample is a successful publication and may be retained as comparison
history. Higher-coverage close snapshots are preferred when several valid
samples exist for the same JST close.
"""

from __future__ import annotations

import json
import subprocess
from datetime import datetime, timedelta, timezone
from pathlib import Path

try:
    import scrape_character_usage as scraper
    from quality_checks import validate_data
except ImportError:
    from scripts import scrape_character_usage as scraper
    from scripts.quality_checks import validate_data

DATA_PATH = Path("docs/data/character_usage.json")
PUBLIC_HISTORY_PATH = Path("docs/data/character_usage_history.json")
CROSS_SAMPLE_HISTORY_PATH = Path("docs/data/character_usage_cross_sample_history.json")
HEALTH_PATH = Path("docs/data/character_usage_health.json")
RECENT_GIT_VERSIONS = 384


def deepen_git_history(limit: int = RECENT_GIT_VERSIONS) -> None:
    """Best-effort deepen only when a missing fixed close needs recovery."""
    if limit <= 0:
        return
    try:
        shallow = subprocess.run(
            ["git", "rev-parse", "--is-shallow-repository"],
            check=False,
            capture_output=True,
            text=True,
            timeout=5,
        )
        if shallow.returncode != 0 or shallow.stdout.strip().lower() != "true":
            return
        subprocess.run(
            ["git", "fetch", "--deepen", str(limit), "origin", "main"],
            check=False,
            capture_output=True,
            text=True,
            timeout=90,
        )
    except (OSError, subprocess.SubprocessError):
        return


def missing_calendar_periods(data: dict, history: dict) -> list[str]:
    current_time = _current_time(data)
    return [
        period
        for period in ("day", "week", "month")
        if scraper._period_reference(
            history,
            current_time,
            scraper.RANK_COMPARISON_PERIODS[period],
            period,
        )
        is None
    ]


def load_dict(path: Path) -> dict | None:
    if not path.exists():
        return None
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError, RecursionError):
        return None
    return value if isinstance(value, dict) else None


def _current_time(data: dict) -> datetime:
    value = scraper._parse_history_time(data.get("updated_at"))
    if value is None:
        raise ValueError("current data has no valid updated_at timestamp")
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value


def _usable_snapshot(snapshot: object, current_time: datetime) -> bool:
    """Validate any positive compact snapshot against its own player count."""
    if not isinstance(snapshot, dict):
        return False
    sampled = scraper._exact_int(snapshot.get("sampled_players"))
    if sampled is None or not 0 < sampled <= scraper.TARGET_PLAYER_COUNT:
        return False
    try:
        return scraper._usable_history_snapshot(snapshot, current_time, sampled)
    except (AttributeError, KeyError, TypeError, ValueError, OverflowError):
        return False


def merge_history_sources(
    data: dict,
    *histories: dict | None,
    extra_snapshots: list[dict] | None = None,
) -> dict:
    """Merge verified history without requiring the same player count."""
    current_time = _current_time(data)
    verified: dict[datetime, dict] = {}

    def consider(snapshot: object) -> None:
        if not _usable_snapshot(snapshot, current_time):
            return
        timestamp = scraper._parse_history_time(snapshot.get("updated_at"))
        if timestamp is None or timestamp >= current_time:
            return
        if timestamp.tzinfo is None:
            timestamp = timestamp.replace(tzinfo=timezone.utc)
        verified[timestamp] = snapshot

    for history in histories:
        snapshots = history.get("snapshots") if isinstance(history, dict) else None
        if isinstance(snapshots, list):
            for snapshot in snapshots:
                consider(snapshot)
    for snapshot in extra_snapshots or []:
        consider(snapshot)

    return {"snapshots": [verified[key] for key in sorted(verified)]}


def compact_snapshot_from_published(payload: object, current_time: datetime) -> dict | None:
    if not isinstance(payload, dict):
        return None
    timestamp = scraper._parse_history_time(payload.get("updated_at"))
    if timestamp is None or timestamp >= current_time:
        return None
    try:
        validate_data(payload)
        snapshot = scraper.history_snapshot(payload)
    except (AttributeError, KeyError, TypeError, ValueError, OverflowError):
        return None
    return snapshot if _usable_snapshot(snapshot, current_time) else None


def recent_git_snapshots(
    data: dict,
    limit: int = RECENT_GIT_VERSIONS,
    *,
    needed_periods: list[str] | None = None,
) -> list[dict]:
    """Recover recent valid publications during first-time/history bootstrap."""
    if limit <= 0:
        return []
    current_time = _current_time(data)
    cutoff_time = current_time - timedelta(days=scraper.HISTORY_CLOSE_RETENTION_DAYS + 2)
    remaining_periods = set(needed_periods or [])
    try:
        history = subprocess.run(
            ["git", "log", f"-n{limit}", "--format=%H", "--", DATA_PATH.as_posix()],
            check=False,
            capture_output=True,
            text=True,
            timeout=10,
        )
    except (OSError, subprocess.SubprocessError):
        return []
    if history.returncode != 0:
        return []

    snapshots: list[dict] = []
    for commit_sha in [line.strip() for line in history.stdout.splitlines() if line.strip()]:
        try:
            shown = subprocess.run(
                ["git", "show", f"{commit_sha}:{DATA_PATH.as_posix()}"],
                check=False,
                capture_output=True,
                text=True,
                timeout=8,
            )
        except (OSError, subprocess.SubprocessError):
            continue
        if shown.returncode != 0:
            continue
        try:
            payload = json.loads(shown.stdout)
        except (ValueError, RecursionError):
            continue
        snapshot = compact_snapshot_from_published(payload, current_time)
        if snapshot is not None:
            snapshots.append(snapshot)
            snap_time = scraper._parse_history_time(snapshot.get("updated_at"))
            if snap_time is not None:
                if snap_time.tzinfo is None:
                    snap_time = snap_time.replace(tzinfo=timezone.utc)
                if remaining_periods:
                    probe = {"snapshots": snapshots}
                    remaining_periods = {
                        p
                        for p in remaining_periods
                        if scraper._period_reference(
                            probe,
                            current_time,
                            scraper.RANK_COMPARISON_PERIODS[p],
                            p,
                        )
                        is None
                    }
                    if not remaining_periods:
                        break
                if snap_time < cutoff_time:
                    break
    return snapshots


def previous_context(snapshot: dict | None, data: dict) -> dict | None:
    if not isinstance(snapshot, dict):
        return None
    rows = snapshot.get("characters")
    if not isinstance(rows, list) or not rows:
        return None
    return {
        "updated_at": snapshot.get("updated_at"),
        "target_players": data.get("target_players"),
        "sampled_players": snapshot.get("sampled_players"),
        "character_slots": snapshot.get("character_slots"),
        "characters": rows,
    }


def rebuild_comparisons(data: dict, history: dict | None) -> tuple[dict, dict]:
    """Attach period comparisons from valid history regardless of headcount."""
    current_time = _current_time(data)
    clean_history = merge_history_sources(data, history)
    snapshots = clean_history["snapshots"]

    clean_history, source_context = scraper.quarantine_repeated_source_history(
        data, clean_history
    )
    snapshots = clean_history["snapshots"]
    if source_context.get("stale") is True:
        previous = previous_context(snapshots[-1] if snapshots else None, data)
        scraper.add_previous_comparison(data, previous, clean_history)
        scraper.mark_source_stale_comparison(data, source_context)
        validate_data(data)
        return data, clean_history

    previous = previous_context(snapshots[-1] if snapshots else None, data)
    scraper.add_previous_comparison(data, previous, clean_history)
    if isinstance(data.get("comparison"), dict):
        data["comparison"]["comparable"] = previous is not None

    # Any positive, structurally valid sample is a successful collection.
    # It may serve as future comparison history; invalid/zero samples never
    # reach this point because validate_data() fails closed.
    validate_data(data)
    next_history = scraper.update_history(data, clean_history)
    added = next(
        (
            snapshot
            for snapshot in reversed(next_history.get("snapshots", []))
            if snapshot.get("updated_at") == data.get("updated_at")
        ),
        None,
    )
    if not _usable_snapshot(added, current_time + timedelta(microseconds=1)):
        raise ValueError("failed to retain the current comparison snapshot")
    return data, next_history


def _atomic_save(path: Path, value: object) -> None:
    temporary = path.with_name(f"{path.name}.tmp")
    try:
        scraper.save_json(temporary, value)
        temporary.replace(path)
    except Exception:
        temporary.unlink(missing_ok=True)
        raise


def main() -> None:
    data = load_dict(DATA_PATH)
    if data is None:
        raise RuntimeError("current PvP data is unavailable")

    cross_history = load_dict(CROSS_SAMPLE_HISTORY_PATH)
    public_history = load_dict(PUBLIC_HISTORY_PATH)
    merged = merge_history_sources(data, cross_history, public_history)
    missing = missing_calendar_periods(data, merged)
    if missing:
        # Historical 199/200 (or other valid) closes were previously excluded
        # from durable comparison history. Deepen only while repairing those
        # missing fixed closes, then retain the recovered snapshots normally.
        deepen_git_history()
        merged = merge_history_sources(
            data,
            merged,
            extra_snapshots=recent_git_snapshots(data, needed_periods=missing),
        )
    data, cross_history = rebuild_comparisons(data, merged)
    health = scraper.health_summary(data)

    _atomic_save(CROSS_SAMPLE_HISTORY_PATH, cross_history)
    _atomic_save(PUBLIC_HISTORY_PATH, cross_history)
    _atomic_save(DATA_PATH, data)
    _atomic_save(HEALTH_PATH, health)

    periods = data.get("comparison", {}).get("periods", {})
    ready = [
        name
        for name, value in periods.items()
        if isinstance(value, dict) and value.get("comparable") is True
    ]
    print(
        "[DONE] cross-sample comparisons "
        f"players={data.get('sampled_players')}, "
        f"history={len(cross_history.get('snapshots', []))}, "
        f"ready={','.join(ready) or 'none'}"
    )


if __name__ == "__main__":
    main()
