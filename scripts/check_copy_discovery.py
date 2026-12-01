"""Health & contract check for in-repo monthly community board discovery and publication."""

import argparse
import json
import os
import re
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]
REGISTRY_PATH = ROOT / "docs" / "data" / "community_characters.json"
DETAILS_PATH = ROOT / "docs" / "data" / "community_ranger_details.json"
ARCHIVE_PATH = ROOT / "docs" / "data" / "community_archive_seed.json"
SNAPSHOT_PATH = ROOT / "docs" / "data" / "character_usage.json"
UNIT_ID_RE = re.compile(r"^u\d+[a-z]?-[a-z0-9_-]+$", re.I)


class DiscoveryHealthError(ValueError):
    pass


def parse_time(value):
    if not isinstance(value, str):
        raise DiscoveryHealthError("missing discovery timestamp")
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as error:
        raise DiscoveryHealthError("invalid discovery timestamp") from error
    if parsed.tzinfo is None:
        raise DiscoveryHealthError("discovery timestamp has no timezone")
    return parsed.astimezone(timezone.utc)


def assess_local(registry, details, archive, snapshot, *, now=None, max_age=timedelta(hours=24)):
    now = now or datetime.now(timezone.utc)
    if not isinstance(registry, dict) or registry.get("schemaVersion") != 2 or not isinstance(registry.get("characters"), list):
        raise DiscoveryHealthError("community_characters.json schemaVersion 2 is invalid")
    if not isinstance(details, dict) or details.get("schemaVersion") != 2 or not isinstance(details.get("units"), dict):
        raise DiscoveryHealthError("community_ranger_details.json is invalid")
    if not isinstance(archive, dict) or not isinstance(archive.get("months"), dict):
        raise DiscoveryHealthError("community_archive_seed.json is invalid")
    if not isinstance(snapshot, dict) or not isinstance(snapshot.get("characters"), list):
        raise DiscoveryHealthError("character_usage.json is invalid")

    updated_at = parse_time(registry.get("updatedAt"))
    age = now.astimezone(timezone.utc) - updated_at
    if age < -timedelta(minutes=15):
        raise DiscoveryHealthError("community registry updatedAt is in the future")
    if age > max_age:
        raise DiscoveryHealthError(f"community discovery has not run for {age}; limit {max_age}")

    seen_pairs = set()
    month = now.astimezone(ZoneInfo("Asia/Tokyo")).strftime("%Y-%m")
    current_count = 0
    for row in registry["characters"]:
        if not isinstance(row, dict):
            raise DiscoveryHealthError("invalid character row")
        uid = row.get("id")
        rel_month = row.get("releaseMonth")
        if not isinstance(uid, str) or not UNIT_ID_RE.fullmatch(uid):
            raise DiscoveryHealthError(f"invalid unit id: {uid!r}")
        if not isinstance(rel_month, str) or not re.fullmatch(r"20\d{2}-(0[1-9]|1[0-2])", rel_month):
            raise DiscoveryHealthError(f"invalid releaseMonth: {rel_month!r}")
        pair = (rel_month, uid)
        if pair in seen_pairs:
            raise DiscoveryHealthError(f"duplicate community topic: {pair}")
        seen_pairs.add(pair)
        if uid not in details["units"]:
            raise DiscoveryHealthError(f"missing skill/stat details for {uid}")
        if rel_month == month and row.get("confirmed") is True:
            current_count += 1

    return {
        "updated_at": updated_at.isoformat(),
        "age_minutes": round(age.total_seconds() / 60, 1),
        "total_characters": len(registry["characters"]),
        "unit_details": len(details["units"]),
        "month": month,
        "confirmed_topics": current_count,
    }


def check_local(*, root=ROOT, now=None, max_age=timedelta(hours=24)):
    registry = json.loads((root / "docs/data/community_characters.json").read_text(encoding="utf-8"))
    details = json.loads((root / "docs/data/community_ranger_details.json").read_text(encoding="utf-8"))
    archive = json.loads((root / "docs/data/community_archive_seed.json").read_text(encoding="utf-8"))
    snapshot = json.loads((root / "docs/data/character_usage.json").read_text(encoding="utf-8"))
    return assess_local(registry, details, archive, snapshot, now=now, max_age=max_age)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--local", action="store_true", default=True)
    parser.add_argument("--max-age-minutes", type=int, default=1440)
    args = parser.parse_args()
    if not 0 < args.max_age_minutes <= 10080:
        parser.error("max age must be between 1 and 10080 minutes")
    try:
        result = check_local(max_age=timedelta(minutes=args.max_age_minutes))
    except (DiscoveryHealthError, OSError, ValueError, TypeError, KeyError) as error:
        print(f"::error::Community discovery health check failed: {error}", file=sys.stderr)
        return 1
    summary = (
        f"Community discovery verified at {result['updated_at']} "
        f"({result['age_minutes']} min old); chars {result['total_characters']}, "
        f"details {result['unit_details']}, {result['month']} boards {result['confirmed_topics']}."
    )
    print(summary)
    if os.getenv("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as output:
            output.write(summary + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
