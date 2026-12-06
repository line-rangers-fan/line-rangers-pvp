from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT / "scripts") not in sys.path:
    sys.path.insert(0, str(ROOT / "scripts"))

import update_equipment_effects as eq_updater


def test_build_equipment_effects_payload_keeps_only_basic_and_skill_plus():
    equip_raw = {
        "equipments": [
            {
                "itemCode": "eq_test_wpn_01",
                "itemNameCode": "eq_test_wpn_01_nm",
                "equipGrade": 9,
                "equipType": "WEAPON",
                "attr1": 1001,
                "attr2": None,
                "attr3": None,
                "attr4": None,
                "skillPlusAttr1": 200030,
                "skillPlusAttr2": 200591,
                "goodGearYn": 1,
                "goodGearAttr": 130016,
                "switchCode": "str_001",
                "extractionCrystal1Gain": 999,
                "nextItemCode": "eq_next",
            }
        ],
        "attributes": [
            {"attrNo": 1001, "reinforceType": "HP_MUL", "minValue": 0.74, "maxValue": 0.74},
        ],
        "spAttributes": [
            {
                "attrNo": 200030,
                "skillType": "DMG",
                "buffFactorType": "NONE",
                "targetFactorType": "MAIN",
                "stat_inc_amt": [1, 1, 1, 1, 1],
                "skillFactorApplyType": "MUL",
                "minValue": 4,
                "maxValue": 7,
            },
            {
                "attrNo": 200591,
                "skillType": "FEAR",
                "buffFactorType": "NONE",
                "targetFactorType": "SUB",
                "stat_inc_amt": [0.3, 0.3, 0.3, 0.3, 0.3],
                "skillFactorApplyType": "ADD",
                "minValue": 1.5,
                "maxValue": 2,
            },
        ],
    }
    translations = {
        "ja:CUSTOM": {"second": "秒", "None": "無", "SKILLEFF_DMG": "攻撃範囲ダメージ"},
        "en:CUSTOM": {"second": "s", "None": "None", "SKILLEFF_DMG": "Area Damage"},
        "zh:CUSTOM": {"second": "秒", "None": "無", "SKILLEFF_DMG": "範圍傷害"},
        "th:CUSTOM": {},
        "ja:EQUIP": {
            "eq_test_wpn_01_nm": "テスト武器",
            "GEAR_ATTR_HP_MUL_nm": "体力(%)",
            "SKILL_PLUS_200591_nm": "敵軍恐怖(秒)",
        },
        "en:EQUIP": {
            "eq_test_wpn_01_nm": "Test\nWeapon",
            "GEAR_ATTR_HP_MUL_nm": "HP(%)",
            "SKILL_PLUS_200591_nm": "Enemy Fear (sec)",
        },
        "zh:EQUIP": {
            "eq_test_wpn_01_nm": "測試武器",
            "GEAR_ATTR_HP_MUL_nm": "體力(%)",
            "SKILL_PLUS_200591_nm": "敵軍恐怖（秒）",
        },
        "th:EQUIP": {
            "eq_test_wpn_01_nm": "อาวุธทดสอบ",
            "GEAR_ATTR_HP_MUL_nm": "พลังชีวิต(%)",
            "SKILL_PLUS_200591_nm": "ทำให้ศัตรูสะพรึงกลัว (วินาที)",
        },
    }

    payload = eq_updater.build_equipment_effects_payload(
        equip_raw,
        translations,
        updated_at="2026-12-06T00:00:00+09:00",
    )

    assert payload["schemaVersion"] == 1
    item = payload["items"]["eq_test_wpn_01"]
    assert set(item.keys()) == {"g", "n", "b", "s"}
    assert item["g"] == 9
    assert item["n"]["en"] == "Test Weapon"
    assert item["b"] == [["HP_MUL", 0.74, 0.74]]
    assert item["s"] == [
        ["SKILLEFF_DMG", "MAIN", "MUL", 1, 4, 7],
        ["SP_200591", "SUB", "ADD", 0.3, 1.5, 2],
    ]
    assert payload["i18n"]["ja"]["sp"]["SP_200591"] == "敵軍恐怖"
    assert payload["i18n"]["en"]["sp"]["SP_200591"] == "Enemy Fear"
    assert payload["i18n"]["th"]["second"] == "วินาที"
    assert payload["i18n"]["th"]["none"] == "ไม่มี"


def test_generated_catalog_and_light_board_theme_are_valid():
    catalog = json.loads((ROOT / "docs/data/equipment_effects.json").read_text(encoding="utf-8"))
    assert catalog["schemaVersion"] == 1
    assert len(catalog["items"]) >= 800
    assert "eq_2608_wpn_19" in catalog["items"]
    for item in catalog["items"].values():
        assert set(item.keys()) == {"g", "n", "b", "s"}

    board_css = (ROOT / "docs/boards/assets/board.css").read_text(encoding="utf-8")
    board_html = (ROOT / "docs/boards/index.html").read_text(encoding="utf-8")
    assert "color-scheme: light;" in board_css
    assert "--bg: #e9edf2;" in board_css
    assert "--surface: #f4f6f9;" in board_css
    assert "--ink: #24303f;" in board_css
    assert "--accent: #1f9d68;" in board_css
    assert "color-scheme: dark;" not in board_css
    assert '<meta name="color-scheme" content="light">' in board_html
