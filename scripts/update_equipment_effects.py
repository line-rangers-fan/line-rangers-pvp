"""Build a compact equipment basic-effect & SKILL+ catalog from Lerico handbook data.

Generates docs/data/equipment_effects.json containing only:
  - Item grade and localized names (ja, en, zh, th)
  - Basic effects (attr1..attr4)
  - SKILL+ effects (skillPlusAttr1..skillPlusAttr2)

Intentionally omits switchable effects, evolution chains, extraction crystals,
and other non-effect details.
"""

from __future__ import annotations

import argparse
import json
import os
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

try:
    from update_community_characters import fetch_json
except ImportError:
    from scripts.update_community_characters import fetch_json

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_EQUIP_EFFECTS_PATH = ROOT / "docs" / "data" / "equipment_effects.json"

JST = timezone(timedelta(hours=9))
LANGS = ("ja", "en", "zh", "th")

LERICO_EQUIPMENTS_URL = "https://rangers.lerico.net/api/v2/equipments"
LERICO_EQUIP_TRANSLATE_URL = (
    "https://rangers.lerico.net/api/v2/translate"
    "?keys=ja:CUSTOM,en:CUSTOM,zh:CUSTOM,th:CUSTOM,ja:EQUIP,en:EQUIP,zh:EQUIP,th:EQUIP"
)

FALLBACK_SECOND = {
    "ja": "秒",
    "en": "s",
    "zh": "秒",
    "th": "วินาที",
}

FALLBACK_NONE = {
    "ja": "無",
    "en": "None",
    "zh": "無",
    "th": "ไม่มี",
}

_DURATION_SUFFIX_RE = re.compile(r"\s*[\(（](?:秒|sec|วินาที)[\)）]\s*$", re.IGNORECASE)


def _clean_equip_text(text: Any, lang: str) -> str:
    if not isinstance(text, str):
        return ""
    joined = text.replace("\\n", "\n")
    sep = "" if lang in ("ja", "zh") else " "
    lines = [re.sub(r"\s+", " ", part).strip() for part in joined.splitlines() if part.strip()]
    return re.sub(r"\s+", " ", sep.join(lines)).strip()


def _strip_duration_suffix(label: str) -> str:
    return _DURATION_SUFFIX_RE.sub("", label).strip()


def _skill_eff_key(sp_row: dict[str, Any]) -> str:
    skill_type = str(sp_row.get("skillType") or "").strip()
    buff_type = str(sp_row.get("buffFactorType") or "").strip()
    suffix = f"{skill_type}-{buff_type}".replace("-NONE", "")
    return f"SKILLEFF_{suffix}"


def _resolve_equip_name(item: dict[str, Any], equip_tr: dict[str, str], lang: str, fallback: str) -> str:
    item_code = str(item.get("itemCode") or "")
    name_code = str(item.get("itemNameCode") or "")
    raw = equip_tr.get(name_code) or equip_tr.get(f"{item_code}_nm") or ""
    cleaned = _clean_equip_text(raw, lang)
    return cleaned or fallback


def build_equipment_effects_payload(
    equip_raw: dict[str, Any],
    translations: dict[str, dict[str, str]],
    *,
    updated_at: str | None = None,
) -> dict[str, Any]:
    """Transform Lerico /api/v2/equipments + translate response into compact UI catalog."""
    equipments = equip_raw.get("equipments") or []
    attributes_list = equip_raw.get("attributes") or []
    sp_attributes_list = equip_raw.get("spAttributes") or []

    if not isinstance(equipments, list) or not equipments:
        raise ValueError("Missing equipments list in Lerico response")

    attrs_by_no: dict[int, dict[str, Any]] = {}
    for row in attributes_list:
        if isinstance(row, dict) and isinstance(row.get("attrNo"), int):
            attrs_by_no[row["attrNo"]] = row

    sp_by_no: dict[int, list[dict[str, Any]]] = {}
    for row in sp_attributes_list:
        if isinstance(row, dict) and isinstance(row.get("attrNo"), int):
            sp_by_no.setdefault(row["attrNo"], []).append(row)

    custom_by_lang = {lang: (translations.get(f"{lang}:CUSTOM") or {}) for lang in LANGS}
    equip_by_lang = {lang: (translations.get(f"{lang}:EQUIP") or {}) for lang in LANGS}

    used_reinf: set[str] = set()
    used_eff: dict[str, list[tuple[int, int]]] = {}  # effKey -> [(attrNo, groupSize)]
    used_sp_fallback: dict[str, tuple[int, str]] = {}  # SP_<attrNo> -> (attrNo, targetFactorType)
    items: dict[str, dict[str, Any]] = {}

    for item in sorted(equipments, key=lambda x: str(x.get("itemCode") or "")):
        if not isinstance(item, dict):
            continue
        code = str(item.get("itemCode") or "").strip()
        if not code:
            continue

        basic_rows: list[list[Any]] = []
        for field in ("attr1", "attr2", "attr3", "attr4"):
            attr_no = item.get(field)
            attr = attrs_by_no.get(attr_no) if isinstance(attr_no, int) else None
            if not attr:
                continue
            reinf = str(attr.get("reinforceType") or "").strip()
            if not reinf:
                continue
            used_reinf.add(reinf)
            basic_rows.append([reinf, attr.get("minValue"), attr.get("maxValue")])

        skill_plus_rows: list[list[Any]] = []
        for field in ("skillPlusAttr1", "skillPlusAttr2"):
            attr_no = item.get(field)
            sp_group = sp_by_no.get(attr_no) if isinstance(attr_no, int) else None
            if not sp_group:
                continue
            for sp in sp_group:
                eff_key = _skill_eff_key(sp)
                target = str(sp.get("targetFactorType") or "MAIN")
                apply_type = str(sp.get("skillFactorApplyType") or "MUL")
                inc_amt = sp.get("stat_inc_amt")
                step = inc_amt[0] if isinstance(inc_amt, list) and inc_amt else 0
                if eff_key in custom_by_lang["ja"]:
                    label_key = eff_key
                    used_eff.setdefault(eff_key, []).append((attr_no, len(sp_group)))
                else:
                    label_key = f"SP_{attr_no}"
                    used_sp_fallback[label_key] = (attr_no, target)
                skill_plus_rows.append([
                    label_key,
                    target,
                    apply_type,
                    step,
                    sp.get("minValue"),
                    sp.get("maxValue"),
                ])

        en_fallback = _resolve_equip_name(item, equip_by_lang["en"], "en", code)
        names = {
            lang: _resolve_equip_name(item, equip_by_lang[lang], lang, en_fallback)
            for lang in LANGS
        }
        items[code] = {
            "g": item.get("equipGrade"),
            "n": names,
            "b": basic_rows,
            "s": skill_plus_rows,
        }

    if not items:
        raise ValueError("No valid equipment entries built")

    i18n: dict[str, dict[str, Any]] = {}
    for lang in LANGS:
        c_tr = custom_by_lang[lang]
        e_tr = equip_by_lang[lang]
        attr_map = {}
        for reinf in sorted(used_reinf):
            raw_label = e_tr.get(f"GEAR_ATTR_{reinf}_nm") or equip_by_lang["en"].get(f"GEAR_ATTR_{reinf}_nm") or reinf
            attr_map[reinf] = _clean_equip_text(raw_label, lang)

        eff_map = {}
        for eff_key, usages in sorted(used_eff.items()):
            label = c_tr.get(eff_key)
            if not label and usages:
                attr_no, group_size = usages[0]
                if group_size == 1:
                    raw_sp = e_tr.get(f"SKILL_PLUS_{attr_no}_nm")
                    if isinstance(raw_sp, str) and raw_sp.strip():
                        label = _strip_duration_suffix(_clean_equip_text(raw_sp, lang))
            if not label:
                label = custom_by_lang["en"].get(eff_key) or custom_by_lang["ja"].get(eff_key) or eff_key
            eff_map[eff_key] = _clean_equip_text(label, lang)

        sp_map = {}
        for sp_key, (attr_no, target) in sorted(used_sp_fallback.items()):
            raw_sp = e_tr.get(f"SKILL_PLUS_{attr_no}_nm") or equip_by_lang["en"].get(f"SKILL_PLUS_{attr_no}_nm") or sp_key
            cleaned = _clean_equip_text(raw_sp, lang)
            if target == "SUB":
                cleaned = _strip_duration_suffix(cleaned)
            sp_map[sp_key] = cleaned

        i18n[lang] = {
            "second": _clean_equip_text(c_tr.get("second") or "", lang) or FALLBACK_SECOND[lang],
            "none": _clean_equip_text(c_tr.get("None") or "", lang) or FALLBACK_NONE[lang],
            "attr": attr_map,
            "eff": eff_map,
            "sp": sp_map,
        }

    return {
        "schemaVersion": 1,
        "updatedAt": updated_at or datetime.now(JST).isoformat(),
        "i18n": i18n,
        "items": items,
    }


def sync_equipment_effects(
    output_path: Path = DEFAULT_EQUIP_EFFECTS_PATH,
    *,
    fetch_fn=fetch_json,
) -> dict[str, Any]:
    """Fetch Lerico equipment data and write docs/data/equipment_effects.json atomically."""
    equip_raw = fetch_fn(LERICO_EQUIPMENTS_URL)
    translations = fetch_fn(LERICO_EQUIP_TRANSLATE_URL)
    payload = build_equipment_effects_payload(equip_raw, translations)

    if output_path.exists():
        try:
            existing = json.loads(output_path.read_text(encoding="utf-8"))
            if (
                isinstance(existing, dict)
                and existing.get("schemaVersion") == payload["schemaVersion"]
                and existing.get("i18n") == payload["i18n"]
                and existing.get("items") == payload["items"]
            ):
                return existing
        except ValueError:
            pass

    output_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = output_path.with_suffix(".json.tmp")
    try:
        with tmp_path.open("w", encoding="utf-8") as fh:
            json.dump(payload, fh, ensure_ascii=False, separators=(",", ":"))
            fh.write("\n")
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp_path, output_path)
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise
    return payload


def main() -> int:
    parser = argparse.ArgumentParser(description="Update LINE Rangers equipment basic effects & SKILL+ catalog")
    parser.add_argument("--output", type=Path, default=DEFAULT_EQUIP_EFFECTS_PATH)
    args = parser.parse_args()

    payload = sync_equipment_effects(output_path=args.output)
    items = payload.get("items") or {}
    with_sp = sum(1 for v in items.values() if v.get("s"))
    print(f"Updated {len(items)} equipment items ({with_sp} with SKILL+) -> {args.output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
