from datetime import datetime, timedelta, timezone
import pytest

from scripts.check_copy_discovery import DiscoveryHealthError, assess_local

NOW = datetime(2026, 12, 1, 6, 0, tzinfo=timezone.utc)
STAMP = "2026-12-01T05:00:00+00:00"


def fixtures():
    registry = {
        "schemaVersion": 2,
        "updatedAt": STAMP,
        "characters": [
            {"id": "u1650e-mi", "releaseMonth": "2026-12", "confirmed": True}
        ],
    }
    details = {"schemaVersion": 2, "units": {"u1650e-mi": {"languages": {"ja": {}}}}}
    archive = {"months": {}}
    snapshot = {"characters": []}
    return registry, details, archive, snapshot


def test_valid_local_discovery_passes():
    result = assess_local(*fixtures(), now=NOW)
    assert result["confirmed_topics"] == 1
    assert result["unit_details"] == 1


def test_missing_unit_details_or_duplicate_fails_closed():
    registry, details, archive, snapshot = fixtures()
    details["units"].pop("u1650e-mi")
    with pytest.raises(DiscoveryHealthError, match="missing skill/stat details"):
        assess_local(registry, details, archive, snapshot, now=NOW)

    registry, details, archive, snapshot = fixtures()
    registry["characters"].append(dict(registry["characters"][0]))
    with pytest.raises(DiscoveryHealthError, match="duplicate community topic"):
        assess_local(registry, details, archive, snapshot, now=NOW)


def test_expired_discovery_timestamp_fails_closed():
    registry, details, archive, snapshot = fixtures()
    with pytest.raises(DiscoveryHealthError, match="has not run"):
        assess_local(registry, details, archive, snapshot, now=NOW + timedelta(hours=25))
