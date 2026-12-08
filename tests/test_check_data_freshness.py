import json
from datetime import datetime, timedelta, timezone

from scripts.check_data_freshness import check_freshness
from scripts.quality_checks import (
    CALENDAR_CLOSE_REFERENCE_MODE,
    PARTIAL_FALLBACK_AFTER_MINUTES,
    PARTIAL_PUBLICATION_MODE,
    SCHEMA_VERSION,
)
from scripts.scrape_character_usage import add_previous_comparison
from test_quality_checks import valid_data


def write_timestamp(path, timestamp):
    data = valid_data(sampled_players=200)
    data["updated_at"] = timestamp.isoformat()
    data["collection_quality"]["collection_started_at"] = (timestamp - timedelta(seconds=12)).isoformat()
    data["collection_quality"]["collection_duration_seconds"] = 12.0
    data["collection_quality"]["detail_fetch_duration_seconds"] = 10.0
    add_previous_comparison(data, None, {"snapshots": []})
    path.write_text(
        json.dumps(data),
        encoding="utf-8",
    )


def test_fresh_data_is_not_due(tmp_path):
    now = datetime(2026, 8, 27, 3, 0, tzinfo=timezone.utc)
    path = tmp_path / "ranking.json"
    write_timestamp(path, now - timedelta(minutes=49))

    result = check_freshness(path, 50, now=now)

    assert result.due is False
    assert result.reason == "fresh"


def test_stale_missing_and_future_data_are_due(tmp_path):
    now = datetime(2026, 8, 27, 3, 0, tzinfo=timezone.utc)
    path = tmp_path / "ranking.json"
    write_timestamp(path, now - timedelta(minutes=50))
    assert check_freshness(path, 50, now=now).reason == "stale"

    path.unlink()
    assert check_freshness(path, 50, now=now).reason == "missing_or_invalid_data"

    write_timestamp(path, now + timedelta(minutes=11))
    assert check_freshness(path, 50, now=now).reason == "future_timestamp"


def test_fresh_generic_public_metadata_error_is_immediately_due(tmp_path):
    now = datetime(2026, 10, 4, 0, 0, tzinfo=timezone.utc)
    path = tmp_path / "ranking.json"
    write_timestamp(path, now - timedelta(minutes=5))
    data = json.loads(path.read_text(encoding="utf-8"))
    # Core ranking quality remains valid, but the derived public comparison
    # carries an unsupported reason. This must be repaired immediately rather
    # than waiting for the normal freshness threshold.
    data["comparison"]["periods"]["hour"]["reason"] = "unexpected-derived-state"
    path.write_text(json.dumps(data), encoding="utf-8")

    result = check_freshness(path, 50, now=now)

    assert result.due is True
    assert result.reason == "repairable_public_comparison"
    assert result.age_minutes == 5


def test_fresh_source_stale_public_metadata_error_is_immediately_due(tmp_path):
    now = datetime(2026, 9, 21, 9, 0, tzinfo=timezone.utc)
    path = tmp_path / "ranking.json"
    write_timestamp(path, now - timedelta(minutes=5))
    data = json.loads(path.read_text(encoding="utf-8"))
    data["comparison"]["source_stale"] = True
    data["comparison"]["source_unchanged_since"] = (
        now - timedelta(hours=5)
    ).isoformat()
    # Keep the raw 200/200 payload valid but make one derived public period
    # ambiguous. This is safe to regenerate, so it must not wait 50 minutes.
    data["comparison"]["periods"]["hour"] = {
        "comparable": False,
        "updated_at": None,
        "calendar_date": None,
    }
    for character in data["characters"]:
        character["change"]["periods"]["hour"] = {
            "comparable": False,
            "rank": None,
            "occurrence_count": None,
            "from_updated_at": None,
            "interval_minutes": None,
        }
        for category in character["equipment_rankings"].values():
            for item in category["items"]:
                item["change"]["periods"]["hour"] = {
                    "comparable": False,
                    "rank": None,
                    "occurrence_count": None,
                    "from_updated_at": None,
                    "interval_minutes": None,
                }
    path.write_text(json.dumps(data), encoding="utf-8")

    result = check_freshness(path, 50, now=now)

    assert result.due is True
    assert result.reason == "repairable_public_comparison"
    assert result.age_minutes == 5


def test_force_always_collects(tmp_path):
    result = check_freshness(tmp_path / "missing.json", 50, force=True)

    assert result.due is True
    assert result.reason == "forced"


def test_fresh_but_incomplete_data_is_due(tmp_path):
    now = datetime(2026, 8, 27, 3, 0, tzinfo=timezone.utc)
    path = tmp_path / "ranking.json"
    write_timestamp(path, now - timedelta(minutes=5))
    data = json.loads(path.read_text(encoding="utf-8"))
    data["sampled_players"] = 199
    path.write_text(json.dumps(data), encoding="utf-8")

    result = check_freshness(path, 50, now=now)

    assert result.due is True
    assert result.reason == "invalid_quality"


def _write_verified_partial(path, now, age_minutes):
    data = valid_data(sampled_players=199)
    updated = now - timedelta(minutes=age_minutes)
    data["updated_at"] = updated.isoformat()
    data["collection_quality"]["collection_started_at"] = (
        updated - timedelta(minutes=1)
    ).isoformat()
    data["target_players"] = 200
    data["complete_target"] = False
    data["publication_mode"] = PARTIAL_PUBLICATION_MODE
    data["partial_fallback"] = {
        "trigger_after_minutes": PARTIAL_FALLBACK_AFTER_MINUTES,
        "last_complete_updated_at": (updated - timedelta(hours=4)).isoformat(),
        "missing_players": 1,
    }
    data["collection_quality"]["sample_coverage"] = 99.5
    path.write_text(json.dumps(data), encoding="utf-8")


def test_fresh_verified_partial_waits_until_it_is_stale(tmp_path):
    now = datetime(2026, 8, 27, 3, 0, tzinfo=timezone.utc)
    path = tmp_path / "ranking.json"
    _write_verified_partial(path, now, 5)

    fresh = check_freshness(path, 50, now=now)

    assert fresh.due is False
    assert fresh.reason == "fresh_partial"
    assert fresh.age_minutes == 5

    _write_verified_partial(path, now, 50)
    stale = check_freshness(path, 50, now=now)

    assert stale.due is True
    assert stale.reason == "stale"
    assert stale.age_minutes == 50


def test_fresh_data_with_impossible_collection_timing_is_due(tmp_path):
    now = datetime(2026, 8, 27, 3, 0, tzinfo=timezone.utc)
    path = tmp_path / "ranking.json"
    write_timestamp(path, now - timedelta(minutes=5))
    data = json.loads(path.read_text(encoding="utf-8"))
    data["collection_quality"]["detail_fetch_duration_seconds"] = 13.0
    data["collection_quality"]["collection_duration_seconds"] = 12.0
    path.write_text(json.dumps(data), encoding="utf-8")

    result = check_freshness(path, 50, now=now)

    assert result.due is True
    assert result.reason == "invalid_quality"


def test_fresh_data_with_no_equipment_is_due(tmp_path):
    now = datetime(2026, 8, 27, 3, 0, tzinfo=timezone.utc)
    path = tmp_path / "ranking.json"
    write_timestamp(path, now - timedelta(minutes=5))
    data = json.loads(path.read_text(encoding="utf-8"))
    for character in data["characters"]:
        for category in character["equipment_rankings"].values():
            category["equipped_occurrence_count"] = 0
            category["equipped_player_count"] = 0
            category["items"] = []
    quality = data["collection_quality"]
    quality["equipment_slots_collected"] = 0
    quality["equipment_slots_missing"] = quality["equipment_slots_expected"]
    quality["equipment_fill_rate"] = 0.0
    path.write_text(json.dumps(data), encoding="utf-8")

    result = check_freshness(path, 50, now=now)

    assert result.due is True
    assert result.reason == "invalid_quality"


def test_legacy_schema_or_missing_hour_comparison_is_due(tmp_path):
    now = datetime(2026, 8, 27, 3, 0, tzinfo=timezone.utc)
    path = tmp_path / "ranking.json"
    write_timestamp(path, now - timedelta(minutes=5))
    data = json.loads(path.read_text(encoding="utf-8"))
    data["schema_version"] = SCHEMA_VERSION - 1
    path.write_text(json.dumps(data), encoding="utf-8")

    assert check_freshness(path, 50, now=now).reason == "invalid_quality"

    data["schema_version"] = SCHEMA_VERSION
    del data["comparison"]["periods"]["hour"]
    path.write_text(json.dumps(data), encoding="utf-8")
    assert check_freshness(path, 50, now=now).reason == "invalid_quality"
