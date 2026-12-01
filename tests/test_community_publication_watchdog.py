import datetime as dt
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from scripts.check_community_publication import (
    PublicationCheckError,
    current_jst_month,
    expected_topics,
    main,
)


MONTH = "2026-12"
TOPIC = {"id": "u1650e-mi", "releaseMonth": MONTH, "confirmed": True}


class CommunityPublicationWatchdogTests(unittest.TestCase):
    def test_month_uses_japan_calendar_at_utc_boundary(self):
        before_jst_month = dt.datetime(2026, 11, 30, 14, 59, tzinfo=dt.timezone.utc)
        after_jst_month = dt.datetime(2026, 11, 30, 15, 0, tzinfo=dt.timezone.utc)
        self.assertEqual(current_jst_month(before_jst_month), "2026-11")
        self.assertEqual(current_jst_month(after_jst_month), "2026-12")

    def test_expected_topics_ignore_unconfirmed_and_archived_rows(self):
        archived = {**TOPIC, "id": "u1631e-sally", "releaseMonth": "2026-09"}
        unconfirmed = {**TOPIC, "id": "u1651e-pending", "confirmed": False}
        topics = expected_topics({"characters": [TOPIC, archived, unconfirmed]}, MONTH)
        self.assertEqual([r["id"] for r in topics], ["u1650e-mi"])

    def test_duplicate_or_invalid_schema_fails_closed(self):
        with self.assertRaises(PublicationCheckError):
            expected_topics({"characters": "broken"}, MONTH)
        with self.assertRaises(PublicationCheckError):
            expected_topics({"characters": [TOPIC, dict(TOPIC)]}, MONTH)

    def test_main_outputs_community_drift_flag(self):
        fd, tmp_name = tempfile.mkstemp(prefix="gh_out_")
        os.close(fd)
        try:
            with patch.dict(os.environ, {"GITHUB_OUTPUT": tmp_name}), patch("sys.argv", ["check_community_publication.py"]):
                self.assertEqual(main(), 0)
            content = Path(tmp_name).read_text(encoding="utf-8")
            self.assertIn("community_drift=false", content)
        finally:
            Path(tmp_name).unlink(missing_ok=True)


if __name__ == "__main__":
    unittest.main()
