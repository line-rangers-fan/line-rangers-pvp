"""Check whether the in-repo community board registry is populated and aligned."""

import argparse
import datetime as dt
import json
import os
import sys
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]
REGISTRY_PATH = ROOT / "docs" / "data" / "community_characters.json"
CONFIG_PATH = ROOT / "docs" / "data" / "community_config.json"


class PublicationCheckError(ValueError):
    pass


def current_jst_month(now=None) -> str:
    now = now or dt.datetime.now(dt.timezone.utc)
    return now.astimezone(ZoneInfo("Asia/Tokyo")).strftime("%Y-%m")


def expected_topics(registry: dict, month: str) -> list[dict]:
    if not isinstance(registry, dict) or not isinstance(registry.get("characters"), list):
        raise PublicationCheckError("invalid registry schema")
    topics = []
    seen = set()
    for row in registry["characters"]:
        if not isinstance(row, dict):
            raise PublicationCheckError("invalid character row")
        if row.get("releaseMonth") != month or row.get("confirmed") is not True:
            continue
        uid = row.get("id")
        if not isinstance(uid, str) or uid in seen:
            raise PublicationCheckError(f"duplicate or invalid topic id: {uid!r}")
        seen.add(uid)
        topics.append(row)
    return topics


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--github-output", default=os.environ.get("GITHUB_OUTPUT"))
    args = parser.parse_args()
    month = current_jst_month()
    try:
        registry = json.loads(REGISTRY_PATH.read_text(encoding="utf-8"))
        topics = expected_topics(registry, month)
        drift = len(topics) == 0
        if args.github_output:
            with open(args.github_output, "a", encoding="utf-8") as out:
                out.write(f"community_drift={'true' if drift else 'false'}\n")
        print(f"Month {month}: {len(topics)} registered topics (drift={drift}).")
        return 0
    except (PublicationCheckError, OSError, ValueError) as error:
        print(f"::error::Community publication check failed: {error}", file=sys.stderr)
        if args.github_output:
            with open(args.github_output, "a", encoding="utf-8") as out:
                out.write("community_drift=unknown\n")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
