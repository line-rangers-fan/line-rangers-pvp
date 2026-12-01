from datetime import datetime, timedelta, timezone
from urllib.error import URLError

from scripts.update_community_characters import (
    JST,
    _clean_text,
    extract_8star_unit_names,
    fetch_json,
    format_skill_row,
    infer_release_month,
    RELEASE_TITLE_RE,
)


def test_infer_release_month_crosses_late_month_maintenance():
    nov_release = datetime(2026, 10, 30, 13, 10, tzinfo=JST)
    assert infer_release_month(nov_release, "New Rangers are here! Until the maintenance on 11/30", "") == "2026-11"

    dec_release = datetime(2026, 11, 30, 7, 18, tzinfo=JST)
    assert infer_release_month(dec_release, "Odds Up for 4 Collab Rangers! Until the maintenance on 12/28", "") == "2026-12"

    jan_release = datetime(2026, 12, 30, 8, 0, tzinfo=JST)
    assert infer_release_month(jan_release, "New Rangers are here! Until the maintenance on 1/29", "") == "2027-01"


def test_release_title_regex_handles_generic_future_collabs_and_solo_releases():
    assert RELEASE_TITLE_RE.search("Naruto Gacha & Odds Up Event! (Until the maintenance on 2/28)")
    assert RELEASE_TITLE_RE.search("Odds Up for 1 New Ranger! Until the maintenance on 3/31")
    assert RELEASE_TITLE_RE.search("New Ranger is here! Until the maintenance on 4/30")
    assert RELEASE_TITLE_RE.search("Odds Up for 3 New Collab Rangers & Gacha Event!")
    assert not RELEASE_TITLE_RE.search("Odds Up for 2 New Rangers! Until 11/5 11:59 (GMT+9)")
    assert not RELEASE_TITLE_RE.search("Odds Up for 2 Collab Gear Items! Until 12/5 11:59")


def test_clean_text_strips_zero_width_and_nonbreaking_spaces():
    assert _clean_text("”SHOTO” \u200bShoto\xa0 ") == "”SHOTO” Shoto"


def test_fetch_json_retries_transient_errors(monkeypatch):
    calls = {"n": 0}

    class FakeResp:
        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def read(self, _max):
            return b'{"ok": true}'

    def fake_open(_req, timeout=25):
        calls["n"] += 1
        if calls["n"] < 3:
            raise URLError("temporary dns glitch")
        return FakeResp()

    slept = []
    out = fetch_json("https://example.test/api", attempts=3, sleep_fn=slept.append, opener=fake_open)
    assert out == {"ok": True}
    assert calls["n"] == 3
    assert slept == [1.0, 2.0]


def test_extract_8star_unit_names_ignores_ultimate_and_gear():
    body = """
    ■ Odds Up for 4 New Collab Rangers!
    8-Star Izuku
    8-Star Katsuki
    8-Star Shoto
    8-Star All Might
    8-Star Ultimate Evolved UA High 1-A Izuku
    8-Star Ultimate Evolved No.1 Hero All Might
    Notes - You may get Rangers and Gear
    """
    names = extract_8star_unit_names(body)
    assert names == ["Izuku", "Katsuki", "Shoto", "All Might"]


def test_format_skill_row_decodes_lerico_multiplier_and_debuff_conventions():
    row, _ = format_skill_row(
        {"skillType": "BUFF", "buffFactorType": "ATK", "factorApplyType": "ADD", "factor": 4.0, "subFactor": 7, "range": 330},
        "ja",
    )
    assert row["factor"] == "+300%"
    assert row["area"] == 330
    assert row["durationSeconds"] == 7

    spd_row, _ = format_skill_row(
        {"skillType": "DEBUFF", "buffFactorType": "ATKSPD", "factorApplyType": "ADD", "factor": 0.1, "subFactor": 12, "range": 390},
        "ja",
    )
    assert spd_row["factor"] == "-90%"

    dmg_row, _ = format_skill_row(
        {"skillType": "DMG", "buffFactorType": "NONE", "factorApplyType": "MUL", "factor": 46, "subFactor": 0, "range": 450},
        "ja",
    )
    assert dmg_row["factor"] == "×4,600%"
