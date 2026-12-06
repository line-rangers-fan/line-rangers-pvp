"""Auto-discover monthly LINE Rangers new characters and enrich board metadata.

Reads official LINE Rangers release notices, Lerico handbook unit/skill data,
translation tables, and current PvP usage stats to update:
  - docs/data/community_characters.json
  - docs/data/community_ranger_details.json

Zero external repository dependencies; designed to run both locally and in
GitHub Actions alongside the PvP usage collector.
"""

from __future__ import annotations

import argparse
import html
import http.client
import json
import os
import re
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode, urlparse
from urllib.request import HTTPRedirectHandler, Request, build_opener

ALLOWED_FETCH_HOSTS = frozenset({"rangers.lerico.net", "notice2.line.me"})


def _is_allowed_fetch_url(url: str) -> bool:
    parsed = urlparse(url)
    return parsed.scheme == "https" and (parsed.hostname or "").lower() in ALLOWED_FETCH_HOSTS


class _AllowedHostRedirectHandler(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not _is_allowed_fetch_url(newurl):
            raise ValueError(f"Blocked redirect to untrusted URL: {newurl}")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


_SAFE_OPENER = build_opener(_AllowedHostRedirectHandler())

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_REGISTRY_PATH = ROOT / "docs" / "data" / "community_characters.json"
DEFAULT_DETAILS_PATH = ROOT / "docs" / "data" / "community_ranger_details.json"
DEFAULT_PVP_USAGE_PATH = ROOT / "docs" / "data" / "character_usage.json"

JST = timezone(timedelta(hours=9))

LERICO_BASICS_URL = "https://rangers.lerico.net/api/getRangersBasics"
LERICO_SKILLS_URL = "https://rangers.lerico.net/api/getSkills"
LERICO_TRANSLATE_URL = "https://rangers.lerico.net/api/v2/translate"
LERICO_RANGER_URL = "https://rangers.lerico.net/api/getRanger/{unit_code}"
NOTICE_LIST_URL = "https://notice2.line.me/v1/LGRGS/ios/document/notice"
NOTICE_DETAIL_URL = "https://notice2.line.me/v1/LGRGS/ios/document/notice/{notice_id}"
THUM_TEMPLATE = "https://rangers.lerico.net/res/{unit_code}/{unit_code}-thum.png"
SKILL_ICON_BASE = "https://rangers.lerico.net/res/skill_icon/"

MAX_HTTP_BYTES = 16 * 1024 * 1024
USER_AGENT = "line-rangers-pvp-community-updater/2.0"

# Preserved historical baseline boards (must never drop past IDs used by archive posts/polls).
PINNED_HISTORICAL_CHARACTERS: list[dict[str, Any]] = [
    {
        "id": "u1631e-sally",
        "releaseMonth": "2026-09",
        "confirmed": True,
        "source": "historical-archive",
        "name": "かに座 サリー",
        "nameEn": "Cancer Sally",
        "nameZh": "巨蟹座 莎莉",
        "nameTh": "แซลลี่ ราศีกรกฎ",
        "image": "https://rangers.lerico.net/res/u1631e-sally/u1631e-sally-thum.png",
        "grade": 9,
        "confirmedAt": "2026-09-01T00:00:00+09:00",
    },
    {
        "id": "u1635e-su",
        "releaseMonth": "2026-10",
        "confirmed": True,
        "source": "historical-archive",
        "name": "ナイトオブラウンズ 枢木スザク",
        "nameEn": "Knights of the Round Suzaku",
        "nameZh": "圓桌騎士 樞木朱雀",
        "nameTh": "ไนท์ออฟราวด์ คุรุรุกิ สุซาคุ",
        "image": "https://rangers.lerico.net/res/u1635e-su/u1635e-su-thum.png",
        "grade": 9,
        "confirmedAt": "2026-09-30T06:42:00+09:00",
    },
    {
        "id": "u1633e-le",
        "releaseMonth": "2026-10",
        "confirmed": True,
        "source": "historical-archive",
        "name": "ゼロ ルルーシュ",
        "nameEn": "Zero Lelouch",
        "nameZh": "ZERO 魯路修",
        "nameTh": "ซีโร่ ลูลูช",
        "image": "https://rangers.lerico.net/res/u1633e-le/u1633e-le-thum.png",
        "grade": 9,
        "confirmedAt": "2026-09-30T06:42:00+09:00",
    },
]

# Release notice title patterns covering both regular monthly rangers and Tie-Up/Collab events.
RELEASE_TITLE_RE = re.compile(
    r"(?:\bnew\s+rangers?\s+(?:are|is)\s+here\b|\bodds\s+up\s+for\s+\d+\s+(?:new\s+)?(?:tie-?up|collab)\s+rangers?\b|\bodds\s+up\s+for\s+1\s+new\s+ranger\b|\bgacha\s*(?:&amp;|&)\s*odds\s+up\s+event\b|\b(?:tie-?up|collab)\s+rangers?\s*(?:&amp;|&)\s*gacha\b)",
    re.I,
)
UNTIL_MAINT_RE = re.compile(r"until\s+(?:the\s+)?maintenance\s+on\s+(\d{1,2})/(\d{1,2})", re.I)

ELEMENT_LABELS = {
    "fire": {"ja": "火", "en": "Fire", "zh": "火", "th": "ไฟ"},
    "water": {"ja": "水", "en": "Water", "zh": "水", "th": "น้ำ"},
    "tree": {"ja": "木", "en": "Wood", "zh": "木", "th": "ไม้"},
    "wood": {"ja": "木", "en": "Wood", "zh": "木", "th": "ไม้"},
    "light": {"ja": "光", "en": "Light", "zh": "光", "th": "แสง"},
    "dark": {"ja": "闇", "en": "Dark", "zh": "闇", "th": "มืด"},
    "none": {"ja": "無", "en": "None", "zh": "無", "th": "ไร้ธาตุ"},
}

TYPE_LABELS = {
    "STR": {"ja": "力", "en": "Strength", "zh": "力量", "th": "พละกำลัง"},
    "AGI": {"ja": "敏捷", "en": "Agility", "zh": "敏捷", "th": "ว่องไว"},
    "INT": {"ja": "知能", "en": "Intelligence", "zh": "智慧", "th": "ปัญญา"},
}

BUFF_LABELS = {
    "ATK": {"ja": "攻撃力", "en": "ATK", "zh": "攻擊力", "th": "พลังโจมตี"},
    "ATKRANGE": {"ja": "攻撃射程", "en": "ATK Range", "zh": "攻擊射程", "th": "ระยะโจมตี"},
    "ATKSPD": {"ja": "攻撃速度", "en": "ATK Speed", "zh": "攻擊速度", "th": "ความเร็วโจมตี"},
    "HP": {"ja": "体力", "en": "HP", "zh": "體力", "th": "พลังชีวิต"},
    "SPEED": {"ja": "移動速度", "en": "Move Speed", "zh": "移動速度", "th": "ความเร็วเคลื่อนที่"},
    "SKILL_CHANCE": {"ja": "スキル発動率", "en": "Skill Use Rate", "zh": "技能發動率", "th": "โอกาสใช้สกิล"},
    "SKILL_RESIST": {"ja": "スキル抵抗", "en": "Skill Resist", "zh": "技能抗性", "th": "ต้านทานสกิล"},
    "SKILL_AVOID_CHANCE": {"ja": "スキル回避率", "en": "Skill Evade Rate", "zh": "技能閃避率", "th": "อัตราหลบสกิล"},
    "ANTI_SK_AVOID_PROB": {"ja": "スキル命中率", "en": "Skill Hit Rate", "zh": "技能命中率", "th": "ความแม่นยำสกิล"},
    "ANTI_AVOID_PROB": {"ja": "命中率", "en": "Hit Rate", "zh": "命中率", "th": "ความแม่นยำ"},
    "AVOID_CHANCE": {"ja": "回避率", "en": "Evade Rate", "zh": "閃避率", "th": "อัตราหลบ"},
    "CRITICAL_CHANCE": {"ja": "会心率", "en": "Crit Rate", "zh": "爆擊率", "th": "อัตราคริติคอล"},
    "NORMAL_DEF": {"ja": "物理防御力", "en": "Phys DEF", "zh": "物理防禦力", "th": "พลังป้องกันกายภาพ"},
    "SPECIAL_DEF": {"ja": "魔法防御力", "en": "Magic DEF", "zh": "魔法防禦力", "th": "พลังป้องกันเวท"},
    "SKILLRANGE": {"ja": "スキル範囲", "en": "Skill Range", "zh": "技能範圍", "th": "ระยะสกิล"},
}

SKILL_ACTION_LABELS = {
    "CLEAN_UNBEAT": {"ja": "敵の無敵スキル解除", "en": "Cancel Enemy Invincibility", "zh": "解除敵方無敵技能", "th": "ยกเลิกอมตะศัตรู"},
    "CLEANING_UNBEAT": {"ja": "敵の無敵を消す（持続）", "en": "Remove Invincibility", "zh": "解除敵方無敵", "th": "ลบอมตะศัตรู"},
    "CLEAN_ENEMY": {"ja": "敵のバフ効果解除", "en": "Remove Enemy Buffs", "zh": "解除敵方增益", "th": "ล้างบัฟศัตรู"},
    "CLEANING_ENEMY": {"ja": "敵のバフ継続解除", "en": "Purge Enemy Buffs", "zh": "持續清除敵方增益", "th": "ล้างบัฟศัตรูต่อเนื่อง"},
    "CLEAN_ALLY": {"ja": "味方のデバフ解除", "en": "Cure Ally Debuffs", "zh": "解除我方減益", "th": "ล้างดีบัฟฝ่ายเรา"},
    "CLEAN_DEBUFF": {"ja": "状態異常回復", "en": "Debuff Immunity", "zh": "解除減益", "th": "ล้างดีบัฟ"},
    "CLEANING_DEBUFF": {"ja": "味方の持続デバフ解除", "en": "Continuous Debuff Removal", "zh": "持續解除我方減益", "th": "ล้างดีบัฟต่อเนื่อง"},
    "CLEANING_DOTHEAL": {"ja": "持続回復妨害", "en": "Block Continuous Heal", "zh": "阻礙持續恢復", "th": "ขัดขวางฟื้นฟูต่อเนื่อง"},
    "CLEAN_POISON": {"ja": "毒解除", "en": "Cure Poison", "zh": "解除中毒", "th": "ล้างพิษ"},
    "CURSE_DEBUFF": {"ja": "デバフ解除阻止", "en": "Prevent Debuff Removal", "zh": "阻止解除減益", "th": "ป้องกันการล้างดีบัฟ"},
    "FEAR": {"ja": "恐怖（後退・足止め）", "en": "Fear", "zh": "恐懼", "th": "หวาดกลัว"},
    "STUN": {"ja": "スタン", "en": "Stun", "zh": "暈眩", "th": "สตัน"},
    "SILENCE": {"ja": "沈黙", "en": "Silence", "zh": "沉默", "th": "ใบ้"},
    "KNOCKBACK": {"ja": "ノックバック", "en": "Knockback", "zh": "擊退", "th": "กระเด็น"},
    "MOVE_ENEMY2": {"ja": "敵を後方に移動", "en": "Push Back Enemies", "zh": "將敵人擊退", "th": "ผลักศัตรูไปด้านหลัง"},
    "MIRROR_PHY": {"ja": "物理ダメージ反射", "en": "Reflect Physical Damage", "zh": "反彈物理傷害", "th": "สะท้อนดาเมจกายภาพ"},
    "SKILL_RESET": {"ja": "スキルクールタイム初期化", "en": "Reset Skill Cooldown", "zh": "重置技能冷卻", "th": "รีเซ็ตคูลดาวน์สกิล"},
    "UNBEAT": {"ja": "範囲バリア形成（無敵）", "en": "Area Barrier (Invincibility)", "zh": "範圍護盾（無敵）", "th": "เกราะป้องกันพื้นที่ (อมตะ)"},
    "DOTHEAL": {"ja": "体力持続回復", "en": "HP Regeneration", "zh": "體力持續恢復", "th": "ฟื้นฟู HP ต่อเนื่อง"},
    "DOT": {"ja": "継続ダメージ", "en": "Continuous Damage", "zh": "持續傷害", "th": "ดาเมจต่อเนื่อง"},
    "DMG": {"ja": "攻撃力範囲ダメージ", "en": "Area Damage", "zh": "範圍傷害", "th": "ความเสียหายวงกว้าง"},
    "CHANGE_TREE_NONE": {"ja": "木属性に変更", "en": "Change to Wood Element", "zh": "變更為木屬性", "th": "เปลี่ยนเป็นธาตุไม้"},
    "CHANGE_WATER_NONE": {"ja": "水属性に変更", "en": "Change to Water Element", "zh": "變更為水屬性", "th": "เปลี่ยนเป็นธาตุน้ำ"},
}


def fetch_json(url: str, *, timeout: int = 25, attempts: int = 3, sleep_fn=time.sleep, opener=None) -> Any:
    if opener is None and not _is_allowed_fetch_url(url):
        raise ValueError(f"Untrusted URL blocked: {url}")
    parsed_host = (urlparse(url).hostname or "").lower()
    origin_hdr = "https://rangers.lerico.net" if parsed_host == "rangers.lerico.net" else "https://notice2.line.me"
    open_fn = opener or _SAFE_OPENER.open
    last_err: Exception | None = None
    for attempt in range(attempts):
        req = Request(
            url,
            headers={
                "User-Agent": USER_AGENT,
                "Accept": "application/json, text/plain, */*",
                "Origin": origin_hdr,
            },
        )
        try:
            with open_fn(req, timeout=timeout) as resp:
                raw = resp.read(MAX_HTTP_BYTES + 1)
            if len(raw) > MAX_HTTP_BYTES:
                raise ValueError(f"Response from {url} exceeded {MAX_HTTP_BYTES} bytes")
            return json.loads(raw.decode("utf-8"))
        except HTTPError as err:
            last_err = err
            if err.code not in (429, 500, 502, 503, 504) or attempt + 1 >= attempts:
                raise
        except (URLError, TimeoutError, OSError, http.client.HTTPException, ValueError) as err:
            last_err = err
            if attempt + 1 >= attempts:
                raise
        sleep_fn(1.0 * (2**attempt))
    if last_err:
        raise last_err
    raise RuntimeError(f"Failed fetching {url}")


def infer_release_month(published_jst: datetime, title: str, body_text: str) -> str:
    """Infer target YYYY-MM for a release notice.

    When maintenance drops on the 27th-31st for the upcoming month's roster
    (e.g. Oct 30 'Until the maintenance on 11/30', or Nov 30 'Until maintenance on 12/28'),
    the characters belong to that upcoming month.
    """
    combined = f"{title}\n{body_text}"
    m = UNTIL_MAINT_RE.search(combined)
    if m:
        end_month = int(m.group(1))
        if 1 <= end_month <= 12:
            year = published_jst.year
            if end_month < published_jst.month and published_jst.month >= 11:
                year += 1
            elif end_month > published_jst.month + 6:
                year -= 1
            return f"{year:04d}-{end_month:02d}"
    if published_jst.day >= 27:
        nxt = (published_jst.replace(day=1) + timedelta(days=32)).replace(day=1)
        return nxt.strftime("%Y-%m")
    return published_jst.strftime("%Y-%m")


def strip_html_lines(body_html: str) -> str:
    text = re.sub(r"<br\s*/?>", "\n", body_html or "", flags=re.I)
    text = re.sub(r"</(?:p|div|li|tr|h\d)>", "\n", text, flags=re.I)
    text = re.sub(r"<[^>]+>", " ", text)
    text = html.unescape(text)
    return "\n".join(re.sub(r"\s+", " ", line).strip() for line in text.splitlines() if line.strip())


def extract_8star_unit_names(body_text: str) -> list[str]:
    """Extract base 8-Star ranger names from English release notice body."""
    names: list[str] = []
    seen: set[str] = set()
    # Match lines or phrases like '8-Star Izuku', avoiding '8-Star Ultimate Evolved ...' or Gear lines
    for m in re.finditer(r"8-Star\s+(?!Ultimate\s+Evolved\b|Hyper\s+Evolved\b)([^\n\r•■]+)", body_text):
        chunk = m.group(1).strip()
        # Notice text sometimes concatenates several '8-Star Foo 8-Star Bar' on one paragraph line.
        parts = re.split(r"\s+(?=8-Star\b)", chunk)
        for part in parts:
            cleaned = re.sub(r"^8-Star\s+", "", part).strip()
            # Stop before Notes or secondary sentence if fused
            cleaned = re.split(r"\s+(?:Notes\b|From\s+after\b|Contains\b|When\s+you\b|\*|・)", cleaned)[0].strip()
            if not cleaned or "Gear" in cleaned or len(cleaned) > 64:
                continue
            key = cleaned.lower()
            if key not in seen:
                seen.add(key)
                names.append(cleaned)
    return names


def resolve_grade9_evolution(
    base_unit_code: str,
    basics_by_id: dict[str, dict[str, Any]],
    opener_fn=fetch_json,
) -> dict[str, Any] | None:
    """Follow Lerico evolveChain or neighbor unit code to find ★9 evolution."""
    try:
        info = opener_fn(LERICO_RANGER_URL.format(unit_code=quote(base_unit_code, safe="-_")), timeout=15)
        chain = info.get("evolveChain") if isinstance(info, dict) else None
        if isinstance(chain, list):
            for cid in reversed(chain):
                row = basics_by_id.get(cid)
                if row and row.get("grade") == 9 and re.match(r"^u\d+e-", str(cid), re.I):
                    return row
            for cid in reversed(chain):
                row = basics_by_id.get(cid)
                if row and row.get("grade") == 9:
                    return row
    except (HTTPError, URLError, TimeoutError, http.client.HTTPException, ValueError):
        pass

    # Deterministic fallback: look at adjacent unit number u{N+1}e-{suffix}
    m = re.match(r"^u(\d+)[a-z]?-([a-z0-9_-]+)$", base_unit_code, re.I)
    if m:
        num = int(m.group(1))
        suffix = m.group(2)
        for delta in (1, 2):
            candidate = f"u{num + delta}e-{suffix}"
            row = basics_by_id.get(candidate)
            if row and row.get("grade") == 9:
                return row
    return None


def _clean_text(value: Any) -> str:
    text = str(value or "").replace("\u200b", "").replace("\ufeff", "").replace("\xa0", " ")
    return re.sub(r"\s+", " ", text.strip())


def format_skill_row(sub: dict[str, Any], lang: str) -> tuple[dict[str, Any], str]:
    stype = str(sub.get("skillType") or "")
    btype = str(sub.get("buffFactorType") or "")
    fapply = str(sub.get("factorApplyType") or "")
    factor = sub.get("factor")
    sub_factor = sub.get("subFactor")
    area = int(sub["range"]) if isinstance(sub.get("range"), (int, float)) and sub["range"] > 0 else None
    duration = int(round(sub_factor)) if isinstance(sub_factor, (int, float)) and sub_factor > 0 else None
    sec_suffix = {"ja": "秒", "en": "s", "zh": "秒", "th": " วินาที"}[lang]

    factor_str: str | None = None
    effect_label = ""
    summary_line = ""

    if stype in ("BUFF", "DEBUFF") and btype in BUFF_LABELS:
        base_lbl = BUFF_LABELS[btype][lang]
        up_lbl = {"ja": "アップ", "en": "Up", "zh": "提升", "th": "เพิ่มขึ้น"}[lang]
        down_lbl = {"ja": "ダウン", "en": "Down", "zh": "降低", "th": "ลดลง"}[lang]
        is_up = stype == "BUFF"
        if isinstance(factor, (int, float)) and factor != 0:
            if is_up and btype in ("ATK", "SPEED") and factor > 1:
                # Lerico encodes ATK & SPEED buffs as total multiplier (e.g. 4 -> +300%, 2.4 -> +140%).
                pct = int(round((factor - 1.0) * 100))
            elif (not is_up) and btype in ("ATKSPD", "SPEED") and 0 < factor < 1:
                # Lerico encodes ATKSPD/SPEED debuffs as remaining ratio (0.1 -> -90%, 0.6 -> -40%).
                pct = int(round((1.0 - factor) * 100))
            else:
                pct = int(round(factor * 100)) if abs(factor) <= 5 else int(round(factor))
            sign = "+" if is_up else "-"
            factor_str = f"{sign}{pct}%"
        effect_label = f"{base_lbl}{up_lbl if is_up else down_lbl}"
        dur_part = f" ({duration}{sec_suffix})" if duration else ""
        summary_line = f"{base_lbl} {factor_str or ''} {up_lbl if is_up else down_lbl}{dur_part}".strip()
    elif stype in ("DMG", "DOT", "DOTHEAL") and isinstance(factor, (int, float)) and factor > 0:
        if fapply == "MUL":
            pct = int(round(factor * 100))
            factor_str = f"×{pct:,}%"
        else:
            factor_str = f"{int(round(factor)):,}%"
        effect_label = SKILL_ACTION_LABELS[stype][lang]
        dur_part = f" ({duration}{sec_suffix})" if duration else ""
        summary_line = f"{effect_label} {factor_str}{dur_part}"
    elif stype == "MOVE_ENEMY2" and isinstance(factor, (int, float)) and factor > 0:
        pt_suffix = {"ja": "点", "en": "pt", "zh": "點", "th": "pt"}[lang]
        factor_str = f"{int(round(factor))}{pt_suffix}"
        effect_label = SKILL_ACTION_LABELS[stype][lang]
        summary_line = f"{effect_label} ({factor_str})"
    else:
        lbl_map = SKILL_ACTION_LABELS.get(stype)
        effect_label = lbl_map[lang] if lbl_map else stype.replace("_", " ").title()
        if isinstance(factor, (int, float)) and factor not in (0, 1):
            pct = int(round(factor * 100)) if abs(factor) <= 5 else int(round(factor))
            factor_str = f"{pct}%"
        dur_part = f" ({duration}{sec_suffix})" if duration else ""
        summary_line = f"{effect_label}{dur_part}"

    row = {
        "effect": effect_label,
        "area": area,
        "factor": factor_str,
        "durationSeconds": duration,
    }
    return row, summary_line


def build_unit_details(
    unit_row: dict[str, Any],
    skills_by_code: dict[str, dict[str, Any]],
    translations: dict[str, dict[str, str]],
) -> dict[str, Any]:
    uid = unit_row["unitCode"]
    grade = unit_row.get("grade") or 9
    elem_key = str(unit_row.get("unitElement") or "none").lower()
    cat_key = str(unit_row.get("unitCategoryType") or "INT").upper()
    skill_codes = [
        unit_row.get(k)
        for k in ("skillCode", "skillCode2", "skillCode3")
        if isinstance(unit_row.get(k), str) and unit_row.get(k)
    ]

    result: dict[str, Any] = {
        "stats": {
            "elementKey": elem_key,
            "mineral": unit_row.get("summonEnergy"),
            "typeKey": cat_key,
            "attackRange": unit_row.get("attackRange"),
            "grade": grade,
            "abilityCode": unit_row.get("abilityCode") or "",
            "abilityCode2": unit_row.get("abilityCode2") or "",
        },
        "languages": {},
    }

    for lang in ("ja", "en", "zh", "th"):
        u_dict = translations.get(f"{lang}:UNIT") or translations.get("en:UNIT") or {}
        s_dict = translations.get(f"{lang}:SKILL") or translations.get("en:SKILL") or {}
        raw_name = _clean_text(u_dict.get(unit_row.get("unitNameCode", ""), "")) or uid
        skills_out: list[dict[str, Any]] = []
        for scode in skill_codes:
            sdef = skills_by_code.get(scode)
            if not sdef:
                continue
            sname = _clean_text(s_dict.get(sdef.get("nameCode", ""), "")) or scode
            raw_desc = str(s_dict.get(sdef.get("descriptionCode", ""), "") or "").replace("\\n", "\n").strip()
            desc_parts = [p.strip() for p in raw_desc.split("\n\n", 1)]
            sdesc = _clean_text(desc_parts[0]) if desc_parts else ""
            official_bullets = [
                re.sub(r"^\*\s*", "", ln).strip()
                for ln in (desc_parts[1].splitlines() if len(desc_parts) > 1 else [])
                if ln.strip()
            ]
            subs = [sdef] + list(sdef.get("subSkills") or [])
            rows: list[dict[str, Any]] = []
            effects: list[str] = []
            for idx, sub in enumerate(subs):
                if not isinstance(sub, dict):
                    continue
                row_obj, line = format_skill_row(sub, lang)
                rows.append(row_obj)
                if idx < len(official_bullets) and official_bullets[idx]:
                    effects.append(official_bullets[idx])
                elif line:
                    effects.append(line)
            icon_file = str(sdef.get("iconResourcePath") or "").strip()
            icon_url = f"{SKILL_ICON_BASE}{quote(icon_file)}" if re.fullmatch(r"[A-Za-z0-9._-]+", icon_file) else None
            prob = int(round(float(sdef.get("probability") or 0) * 100))
            cd = int(round(float(sdef.get("skillDelayTime") or 0)))
            skills_out.append(
                {
                    "name": sname,
                    "description": sdesc,
                    "effects": effects,
                    "iconUrl": icon_url,
                    "details": {
                        "probability": prob,
                        "cooldownSeconds": cd,
                        "rows": rows,
                    },
                }
            )
        elem_label = ELEMENT_LABELS.get(elem_key, ELEMENT_LABELS["none"])[lang]
        type_label = TYPE_LABELS.get(cat_key, {"ja": cat_key, "en": cat_key, "zh": cat_key, "th": cat_key})[lang]
        result["languages"][lang] = {
            "unitCode": uid,
            "language": lang,
            "name": f"{grade}★ {raw_name}",
            "displayName": raw_name,
            "stats": {
                "element": elem_label,
                "mineral": str(unit_row.get("summonEnergy") or "-"),
                "type": type_label,
                "attackRange": unit_row.get("attackRange"),
            },
            "skills": skills_out,
            "sourceUrl": f"https://rangers.lerico.net/{'en' if lang == 'th' else lang}/ranger/{quote(uid, safe='-_')}",
        }
    return result


def collect_notices(max_pages: int = 8, lookback_days: int = 120) -> list[dict[str, Any]]:
    cutoff = datetime.now(JST) - timedelta(days=lookback_days)
    next_seq = None
    matched: list[dict[str, Any]] = []
    seen_ids: set[int] = set()
    for _ in range(max_pages):
        url = NOTICE_LIST_URL + (f"?nextSeq={next_seq}" if next_seq else "")
        res = fetch_json(url).get("result", {})
        docs = res.get("documents", [])
        if not docs:
            break
        last_dt = datetime.fromtimestamp(docs[-1]["open"] / 1000, tz=JST)
        for doc in docs:
            nid = int(doc["id"])
            if nid in seen_ids:
                continue
            seen_ids.add(nid)
            title = html.unescape(str(doc.get("title") or ""))
            if not RELEASE_TITLE_RE.search(title):
                continue
            pub_dt = datetime.fromtimestamp(doc["open"] / 1000, tz=JST)
            detail = fetch_json(NOTICE_DETAIL_URL.format(notice_id=nid)).get("result", {})
            body_text = strip_html_lines(str(detail.get("body") or ""))
            unit_names = extract_8star_unit_names(body_text)
            if not unit_names:
                continue
            matched.append(
                {
                    "id": nid,
                    "title": title,
                    "publishedAt": pub_dt.isoformat(),
                    "releaseMonth": infer_release_month(pub_dt, title, body_text),
                    "unitNamesEn": unit_names,
                }
            )
        next_seq = res.get("nextSeq")
        if not next_seq or last_dt < cutoff:
            break
    return matched


def sync_community_data(
    *,
    registry_path: Path = DEFAULT_REGISTRY_PATH,
    details_path: Path = DEFAULT_DETAILS_PATH,
    pvp_usage_path: Path = DEFAULT_PVP_USAGE_PATH,
) -> tuple[dict[str, Any], dict[str, Any]]:
    basics = fetch_json(LERICO_BASICS_URL)
    skills = fetch_json(LERICO_SKILLS_URL)
    translations = fetch_json(
        f"{LERICO_TRANSLATE_URL}?{urlencode({'keys': 'ja:UNIT,en:UNIT,zh:UNIT,th:UNIT,ja:SKILL,en:SKILL,zh:SKILL,th:SKILL'})}"
    )

    basics_by_id = {r["unitCode"]: r for r in basics if isinstance(r, dict) and r.get("unitCode")}
    skills_by_code = {s["skillCode"]: s for s in skills if isinstance(s, dict) and s.get("skillCode")}
    en_unit_map = translations.get("en:UNIT") or {}
    ja_unit_map = translations.get("ja:UNIT") or {}
    zh_unit_map = translations.get("zh:UNIT") or {}
    th_unit_map = translations.get("th:UNIT") or {}

    # Index 8-star units by cleaned English lowercase name for matching notices
    name_to_units: dict[str, list[dict[str, Any]]] = {}
    for row in basics:
        if not isinstance(row, dict) or row.get("grade") != 8:
            continue
        uid = str(row.get("unitCode") or "")
        if not re.match(r"^u\d+e-", uid, re.I):
            continue
        en_name = _clean_text(en_unit_map.get(row.get("unitNameCode", ""), ""))
        if en_name:
            name_to_units.setdefault(en_name.lower(), []).append(row)

    # Current PvP usage lookup for adoption rate / rank ordering
    pvp_by_id: dict[str, dict[str, Any]] = {}
    pvp_usage_complete = False
    if pvp_usage_path.exists():
        try:
            usage = json.loads(pvp_usage_path.read_text(encoding="utf-8"))
            if isinstance(usage, dict):
                pvp_usage_complete = usage.get("complete_target") is True
                for crow in usage.get("characters", []):
                    if isinstance(crow, dict) and crow.get("unit_code"):
                        pvp_by_id[crow["unit_code"]] = crow
        except (OSError, ValueError):
            pass

    # Start from pinned historical baseline + any previously discovered entries
    existing_by_key: dict[tuple[str, str], dict[str, Any]] = {}
    if registry_path.exists():
        try:
            old = json.loads(registry_path.read_text(encoding="utf-8"))
            for row in old.get("characters", []):
                if isinstance(row, dict) and row.get("releaseMonth") and row.get("id"):
                    existing_by_key[(row["releaseMonth"], row["id"])] = dict(row)
        except ValueError:
            pass
    for pinned in PINNED_HISTORICAL_CHARACTERS:
        key = (pinned["releaseMonth"], pinned["id"])
        existing_by_key.setdefault(key, dict(pinned))

    earliest_month_by_uid: dict[str, str] = {}
    for rm, uid in sorted(existing_by_key.keys()):
        earliest_month_by_uid.setdefault(uid, rm)

    notices = sorted(collect_notices(), key=lambda item: item.get("publishedAt", ""))
    for notice in notices:
        month = notice["releaseMonth"]
        # Skip modifying September/October pinned historical boards automatically
        if month <= "2026-10":
            continue
        for en_name in notice["unitNamesEn"]:
            candidates = name_to_units.get(en_name.lower(), [])
            # Pick highest unit code number if same name reused historically
            candidates.sort(
                key=lambda r: int(m.group(1)) if (m := re.match(r"^u(\d+)", str(r.get("unitCode") or ""), re.IGNORECASE)) else 0,
                reverse=True,
            )
            for base_row in candidates[:1]:
                grade9_row = resolve_grade9_evolution(base_row["unitCode"], basics_by_id)
                if not grade9_row:
                    continue
                uid = grade9_row["unitCode"]
                # Prevent end-of-month rerun banners from duplicating an earlier debut character into a newer month
                debut_month = earliest_month_by_uid.get(uid)
                if debut_month and debut_month < month:
                    continue
                earliest_month_by_uid.setdefault(uid, month)
                ncode = grade9_row.get("unitNameCode", "")
                key = (month, uid)
                prev = existing_by_key.get(key, {})
                entry = {
                    "id": uid,
                    "releaseMonth": month,
                    "confirmed": True,
                    "source": "notice-lerico-auto",
                    "name": _clean_text(ja_unit_map.get(ncode, "")) or prev.get("name") or uid,
                    "nameEn": _clean_text(en_unit_map.get(ncode, "")) or prev.get("nameEn") or uid,
                    "nameZh": _clean_text(zh_unit_map.get(ncode, "")) or prev.get("nameZh") or uid,
                    "nameTh": _clean_text(th_unit_map.get(ncode, "")) or prev.get("nameTh") or uid,
                    "image": THUM_TEMPLATE.format(unit_code=quote(uid, safe="-_")),
                    "grade": 9,
                    "unitCategoryType": grade9_row.get("unitCategoryType"),
                    "element": grade9_row.get("unitElement"),
                    "confirmedAt": prev.get("confirmedAt") or notice["publishedAt"],
                    "releaseEvidence": {
                        "noticeId": notice["id"],
                        "noticeTitle": notice["title"],
                        "publishedAt": notice["publishedAt"],
                        "baseUnitId": base_row["unitCode"],
                        "baseNameEn": en_name,
                    },
                }
                existing_by_key[key] = entry

    # Enrich all entries with current PvP stats & build ranger details map
    details_units: dict[str, Any] = {}
    old_det_units: dict[str, Any] | None = None
    if details_path.exists():
        try:
            old_det = json.loads(details_path.read_text(encoding="utf-8"))
            if isinstance(old_det.get("units"), dict):
                old_det_units = dict(old_det["units"])
                details_units.update(old_det["units"])
        except ValueError:
            pass

    final_chars: list[dict[str, Any]] = []
    for (_, uid), entry in existing_by_key.items():
        pvp = pvp_by_id.get(uid)
        if pvp:
            entry["pvpRank"] = pvp.get("rank")
            entry["adoptionRate"] = pvp.get("adoption_rate")
        elif pvp_usage_complete:
            entry["pvpRank"] = None
            entry["adoptionRate"] = None
        else:
            entry.setdefault("pvpRank", None)
            entry.setdefault("adoptionRate", None)
        if uid in basics_by_id:
            row = basics_by_id[uid]
            entry["grade"] = row.get("grade", entry.get("grade", 9))
            entry["element"] = row.get("unitElement", entry.get("element"))
            entry["unitCategoryType"] = row.get("unitCategoryType", entry.get("unitCategoryType"))
            ncode = row.get("unitNameCode", "")
            if _clean_text(ja_unit_map.get(ncode, "")):
                # Keep short historical titles for 2026-09/10 if pinned, otherwise fill full Lerico name
                if entry.get("source") == "notice-lerico-auto":
                    entry["name"] = _clean_text(ja_unit_map[ncode])
                    entry["nameEn"] = _clean_text(en_unit_map.get(ncode, entry.get("nameEn", uid)))
                    entry["nameZh"] = _clean_text(zh_unit_map.get(ncode, entry.get("nameZh", uid)))
                    entry["nameTh"] = _clean_text(th_unit_map.get(ncode, entry.get("nameTh", uid)))
            details_units[uid] = build_unit_details(row, skills_by_code, translations)
        final_chars.append(entry)

    # Sort descending by month then descending by PvP adoption rate (and unit code ascending for ties)
    def _sort_key(item: dict[str, Any]) -> tuple[int, float, str]:
        rate = item.get("adoptionRate")
        rate_val = float(rate) if isinstance(rate, (int, float)) and not isinstance(rate, bool) else -1.0
        return (-int(item["releaseMonth"].replace("-", "")), -rate_val, str(item["id"]))

    final_chars.sort(key=_sort_key)

    now_jst = datetime.now(JST)
    current_month = now_jst.strftime("%Y-%m")
    for row in final_chars:
        if row["releaseMonth"] > current_month:
            current_month = row["releaseMonth"]

    registry_payload = {
        "schemaVersion": 2,
        "updatedAt": now_jst.isoformat(),
        "currentMonth": current_month,
        "characters": final_chars,
    }
    details_payload = {
        "schemaVersion": 2,
        "updatedAt": now_jst.isoformat(),
        "units": details_units,
    }

    if len(final_chars) < len(PINNED_HISTORICAL_CHARACTERS):
        raise ValueError("Refusing to write community_characters.json: fewer entries than pinned historical baseline")
    for ch in final_chars:
        if ch["id"] not in details_units:
            raise ValueError(f"Missing details for character {ch['id']}")

    registry_path.parent.mkdir(parents=True, exist_ok=True)
    reg_tmp = registry_path.with_suffix(".json.tmp")
    try:
        with reg_tmp.open("w", encoding="utf-8") as fh:
            json.dump(registry_payload, fh, ensure_ascii=False, indent=2)
            fh.write("\n")
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(reg_tmp, registry_path)
    except Exception:
        reg_tmp.unlink(missing_ok=True)
        raise
    if old_det_units != details_units or not details_path.exists():
        det_tmp = details_path.with_suffix(".json.tmp")
        try:
            with det_tmp.open("w", encoding="utf-8") as fh:
                json.dump(details_payload, fh, ensure_ascii=False, separators=(",", ":"))
                fh.write("\n")
                fh.flush()
                os.fsync(fh.fileno())
            os.replace(det_tmp, details_path)
        except Exception:
            det_tmp.unlink(missing_ok=True)
            raise
    return registry_payload, details_payload


def main() -> int:
    parser = argparse.ArgumentParser(description="Update monthly LINE Rangers community characters")
    parser.add_argument("--registry", type=Path, default=DEFAULT_REGISTRY_PATH)
    parser.add_argument("--details", type=Path, default=DEFAULT_DETAILS_PATH)
    parser.add_argument("--pvp-usage", type=Path, default=DEFAULT_PVP_USAGE_PATH)
    args = parser.parse_args()

    registry, details = sync_community_data(
        registry_path=args.registry,
        details_path=args.details,
        pvp_usage_path=args.pvp_usage,
    )
    by_month: dict[str, list[str]] = {}
    for ch in registry["characters"]:
        by_month.setdefault(ch["releaseMonth"], []).append(f"{ch['id']}({ch['name']}, rate={ch.get('adoptionRate')}%)")
    print(f"Updated {len(registry['characters'])} characters across {len(by_month)} months; {len(details['units'])} unit details.")
    for month, items in sorted(by_month.items(), reverse=True):
        print(f"  {month}: {', '.join(items)}")
    try:
        try:
            from update_equipment_effects import sync_equipment_effects
        except ImportError:
            from scripts.update_equipment_effects import sync_equipment_effects
        equip_payload = sync_equipment_effects()
        print(f"Synced {len(equip_payload.get('items') or {})} equipment effects.")
    except (OSError, HTTPError, URLError, http.client.HTTPException, ValueError, RuntimeError) as exc:
        print(f"Warning: equipment effects sync skipped: {exc}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
