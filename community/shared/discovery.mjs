/**
 * Shared live sync helpers so both Node server startup and Cloudflare Worker cron
 * keep monthly new-character boards and ranger details synchronized automatically.
 */

const GITHUB_PAGES_BASE = "https://line-rangers-fan.github.io/line-rangers-pvp/data";
const LERICO_BASICS_URL = "https://rangers.lerico.net/api/getRangersBasics";
const LERICO_SKILLS_URL = "https://rangers.lerico.net/api/getSkills";
const LERICO_TRANSLATE_URL =
  "https://rangers.lerico.net/api/v2/translate?keys=ja:UNIT,en:UNIT,zh:UNIT,th:UNIT,ja:SKILL,en:SKILL,zh:SKILL,th:SKILL";
const LERICO_EQUIPMENTS_URL = "https://rangers.lerico.net/api/v2/equipments";
const LERICO_EQUIP_TRANSLATE_URL =
  "https://rangers.lerico.net/api/v2/translate?keys=ja:CUSTOM,en:CUSTOM,zh:CUSTOM,th:CUSTOM,ja:EQUIP,en:EQUIP,zh:EQUIP,th:EQUIP";
const SKILL_ICON_BASE = "https://rangers.lerico.net/res/skill_icon/";
const CATALOG_TTL_MS = 30 * 60 * 1000;

const ELEMENT_LABELS = {
  fire: { ja: "火", en: "Fire", zh: "火", th: "ไฟ" },
  water: { ja: "水", en: "Water", zh: "水", th: "น้ำ" },
  tree: { ja: "木", en: "Wood", zh: "木", th: "ไม้" },
  wood: { ja: "木", en: "Wood", zh: "木", th: "ไม้" },
  light: { ja: "光", en: "Light", zh: "光", th: "แสง" },
  dark: { ja: "闇", en: "Dark", zh: "闇", th: "มืด" },
  none: { ja: "無", en: "None", zh: "無", th: "ไร้ธาตุ" },
};

const TYPE_LABELS = {
  STR: { ja: "力", en: "Strength", zh: "力量", th: "พละกำลัง" },
  AGI: { ja: "敏捷", en: "Agility", zh: "敏捷", th: "ว่องไว" },
  INT: { ja: "知能", en: "Intelligence", zh: "智慧", th: "ปัญญา" },
};

const BUFF_LABELS = {
  ATK: { ja: "攻撃力", en: "ATK", zh: "攻擊力", th: "พลังโจมตี" },
  ATKRANGE: { ja: "攻撃射程", en: "ATK Range", zh: "攻擊射程", th: "ระยะโจมตี" },
  ATKSPD: { ja: "攻撃速度", en: "ATK Speed", zh: "攻擊速度", th: "ความเร็วโจมตี" },
  HP: { ja: "体力", en: "HP", zh: "體力", th: "พลังชีวิต" },
  SPEED: { ja: "移動速度", en: "Move Speed", zh: "移動速度", th: "ความเร็วเคลื่อนที่" },
  SKILL_CHANCE: { ja: "スキル発動率", en: "Skill Use Rate", zh: "技能發動率", th: "โอกาสใช้สกิล" },
  SKILL_RESIST: { ja: "スキル抵抗", en: "Skill Resist", zh: "技能抗性", th: "ต้านทานสกิล" },
  SKILL_AVOID_CHANCE: { ja: "スキル回避率", en: "Skill Evade Rate", zh: "技能閃避率", th: "อัตราหลบสกิล" },
  ANTI_SK_AVOID_PROB: { ja: "スキル命中率", en: "Skill Hit Rate", zh: "技能命中率", th: "ความแม่นยำสกิล" },
  ANTI_AVOID_PROB: { ja: "命中率", en: "Hit Rate", zh: "命中率", th: "ความแม่นยำ" },
  AVOID_CHANCE: { ja: "回避率", en: "Evade Rate", zh: "閃避率", th: "อัตราหลบ" },
  CRITICAL_CHANCE: { ja: "会心率", en: "Crit Rate", zh: "爆擊率", th: "อัตราคริติคอล" },
  NORMAL_DEF: { ja: "物理防御力", en: "Phys DEF", zh: "物理防禦力", th: "พลังป้องกันกายภาพ" },
  SPECIAL_DEF: { ja: "魔法防御力", en: "Magic DEF", zh: "魔法防禦力", th: "พลังป้องกันเวท" },
  SKILLRANGE: { ja: "スキル範囲", en: "Skill Range", zh: "技能範圍", th: "ระยะสกิล" },
};

const SKILL_ACTION_LABELS = {
  CLEAN_UNBEAT: { ja: "敵の無敵スキル解除", en: "Cancel Enemy Invincibility", zh: "解除敵方無敵技能", th: "ยกเลิกอมตะศัตรู" },
  CLEANING_UNBEAT: { ja: "敵の無敵を消す（持続）", en: "Remove Invincibility", zh: "解除敵方無敵", th: "ลบอมตะศัตรู" },
  CLEAN_ENEMY: { ja: "敵のバフ効果解除", en: "Remove Enemy Buffs", zh: "解除敵方增益", th: "ล้างบัฟศัตรู" },
  CLEANING_ENEMY: { ja: "敵のバフ継続解除", en: "Purge Enemy Buffs", zh: "持續清除敵方增益", th: "ล้างบัฟศัตรูต่อเนื่อง" },
  CLEAN_ALLY: { ja: "味方のデバフ解除", en: "Cure Ally Debuffs", zh: "解除我方減益", th: "ล้างดีบัฟฝ่ายเรา" },
  CLEAN_DEBUFF: { ja: "状態異常回復", en: "Debuff Immunity", zh: "解除減益", th: "ล้างดีบัฟ" },
  CLEANING_DEBUFF: { ja: "味方の持続デバフ解除", en: "Continuous Debuff Removal", zh: "持續解除我方減益", th: "ล้างดีบัฟต่อเนื่อง" },
  CLEANING_DOTHEAL: { ja: "持続回復妨害", en: "Block Continuous Heal", zh: "阻礙持續恢復", th: "ขัดขวางฟื้นฟูต่อเนื่อง" },
  CLEAN_POISON: { ja: "毒解除", en: "Cure Poison", zh: "解除中毒", th: "ล้างพิษ" },
  CURSE_DEBUFF: { ja: "デバフ解除阻止", en: "Prevent Debuff Removal", zh: "阻止解除減益", th: "ป้องกันการล้างดีบัฟ" },
  FEAR: { ja: "恐怖（後退・足止め）", en: "Fear", zh: "恐懼", th: "หวาดกลัว" },
  STUN: { ja: "スタン", en: "Stun", zh: "暈眩", th: "สตัน" },
  SILENCE: { ja: "沈黙", en: "Silence", zh: "沉默", th: "ใบ้" },
  KNOCKBACK: { ja: "ノックバック", en: "Knockback", zh: "擊退", th: "กระเด็น" },
  MOVE_ENEMY2: { ja: "敵を後方に移動", en: "Push Back Enemies", zh: "將敵人擊退", th: "ผลักศัตรูไปด้านหลัง" },
  MIRROR_PHY: { ja: "物理ダメージ反射", en: "Reflect Physical Damage", zh: "反彈物理傷害", th: "สะท้อนดาเมจกายภาพ" },
  SKILL_RESET: { ja: "スキルクールタイム初期化", en: "Reset Skill Cooldown", zh: "重置技能冷卻", th: "รีเซ็ตคูลดาวน์สกิล" },
  UNBEAT: { ja: "範囲バリア形成（無敵）", en: "Area Barrier (Invincibility)", zh: "範圍護盾（無敵）", th: "เกราะป้องกันพื้นที่ (อมตะ)" },
  DOTHEAL: { ja: "体力持続回復", en: "HP Regeneration", zh: "體力持續恢復", th: "ฟื้นฟู HP ต่อเนื่อง" },
  DOT: { ja: "継続ダメージ", en: "Continuous Damage", zh: "持續傷害", th: "ดาเมจต่อเนื่อง" },
  DMG: { ja: "攻撃力範囲ダメージ", en: "Area Damage", zh: "範圍傷害", th: "ความเสียหายวงกว้าง" },
  CHANGE_TREE_NONE: { ja: "木属性に変更", en: "Change to Wood Element", zh: "變更為木屬性", th: "เปลี่ยนเป็นธาตุไม้" },
  CHANGE_WATER_NONE: { ja: "水属性に変更", en: "Change to Water Element", zh: "變更為水屬性", th: "เปลี่ยนเป็นธาตุน้ำ" },
};

let catalogCache = null;
let catalogLoadedAt = 0;
let catalogInFlight = null;
let equipCatalogCache = null;
let equipCatalogLoadedAt = 0;
let equipCatalogInFlight = null;

function cleanText(raw) {
  return String(raw || "").replace(/\\n/g, " ").replace(/\s+/g, " ").trim();
}

function formatSkillRow(sub, lang) {
  const stype = String(sub?.skillType || "");
  const btype = String(sub?.buffFactorType || "");
  const fapply = String(sub?.factorApplyType || "");
  const factor = sub?.factor;
  const subFactor = sub?.subFactor;
  const area = typeof sub?.range === "number" && sub.range > 0 ? Math.trunc(sub.range) : null;
  const duration = typeof subFactor === "number" && subFactor > 0 ? Math.round(subFactor) : null;
  const secSuffix = { ja: "秒", en: "s", zh: "秒", th: " วินาที" }[lang];
  const durPart = duration ? ` (${duration}${secSuffix})` : "";

  let factorStr = null;
  let effectLabel = "";
  let summaryLine = "";

  if ((stype === "BUFF" || stype === "DEBUFF") && BUFF_LABELS[btype]) {
    const baseLbl = BUFF_LABELS[btype][lang];
    const upLbl = { ja: "アップ", en: "Up", zh: "提升", th: "เพิ่มขึ้น" }[lang];
    const downLbl = { ja: "ダウン", en: "Down", zh: "降低", th: "ลดลง" }[lang];
    const isUp = stype === "BUFF";
    if (typeof factor === "number" && factor !== 0) {
      let pct;
      if (isUp && (btype === "ATK" || btype === "SPEED") && factor > 1) {
        pct = Math.round((factor - 1.0) * 100);
      } else if (!isUp && (btype === "ATKSPD" || btype === "SPEED") && factor > 0 && factor < 1) {
        pct = Math.round((1.0 - factor) * 100);
      } else {
        pct = Math.abs(factor) <= 5 ? Math.round(factor * 100) : Math.round(factor);
      }
      factorStr = `${isUp ? "+" : "-"}${pct}%`;
    }
    effectLabel = `${baseLbl}${isUp ? upLbl : downLbl}`;
    summaryLine = `${baseLbl} ${factorStr || ""} ${isUp ? upLbl : downLbl}${durPart}`.trim();
  } else if ((stype === "DMG" || stype === "DOT" || stype === "DOTHEAL") && typeof factor === "number" && factor > 0) {
    const pct = fapply === "MUL" ? Math.round(factor * 100) : Math.round(factor);
    factorStr = fapply === "MUL" ? `×${pct.toLocaleString("en-US")}%` : `${pct.toLocaleString("en-US")}%`;
    effectLabel = SKILL_ACTION_LABELS[stype][lang];
    summaryLine = `${effectLabel} ${factorStr}${durPart}`;
  } else if (stype === "MOVE_ENEMY2" && typeof factor === "number" && factor > 0) {
    const ptSuffix = { ja: "点", en: "pt", zh: "點", th: "pt" }[lang];
    factorStr = `${Math.round(factor)}${ptSuffix}`;
    effectLabel = SKILL_ACTION_LABELS[stype][lang];
    summaryLine = `${effectLabel} (${factorStr})`;
  } else {
    const lblMap = SKILL_ACTION_LABELS[stype];
    effectLabel = lblMap ? lblMap[lang] : stype.replace(/_/g, " ").toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
    if (typeof factor === "number" && factor !== 0 && factor !== 1) {
      const pct = Math.abs(factor) <= 5 ? Math.round(factor * 100) : Math.round(factor);
      factorStr = `${pct}%`;
    }
    summaryLine = `${effectLabel}${durPart}`;
  }

  return {
    row: { effect: effectLabel, area, factor: factorStr, durationSeconds: duration },
    summaryLine,
  };
}

export function buildRangerDetailsFromCatalog(unitRow, skillsByCode, translations) {
  const uid = unitRow.unitCode;
  const grade = unitRow.grade || 9;
  const elemKey = String(unitRow.unitElement || "none").toLowerCase();
  const catKey = String(unitRow.unitCategoryType || "INT").toUpperCase();
  const skillCodes = ["skillCode", "skillCode2", "skillCode3"]
    .map((k) => unitRow[k])
    .filter((v) => typeof v === "string" && v.length > 0);

  const result = {
    stats: {
      elementKey: elemKey,
      mineral: unitRow.summonEnergy ?? null,
      typeKey: catKey,
      attackRange: unitRow.attackRange ?? null,
      grade,
      abilityCode: unitRow.abilityCode || "",
      abilityCode2: unitRow.abilityCode2 || "",
    },
    languages: {},
  };

  for (const lang of ["ja", "en", "zh", "th"]) {
    const uDict = translations[`${lang}:UNIT`] || translations["en:UNIT"] || {};
    const sDict = translations[`${lang}:SKILL`] || translations["en:SKILL"] || {};
    const rawName = cleanText(uDict[unitRow.unitNameCode] || "") || uid;
    const skillsOut = [];
    for (const scode of skillCodes) {
      const sdef = skillsByCode.get(scode);
      if (!sdef) continue;
      const sname = cleanText(sDict[sdef.nameCode] || "") || scode;
      const rawDesc = String(sDict[sdef.descriptionCode] || "").replace(/\\n/g, "\n").trim();
      const [firstPart, secondPart] = rawDesc.split(/\n\n/, 2);
      const sdesc = cleanText(firstPart || "");
      const bullets = (secondPart ? secondPart.split(/\r?\n/) : [])
        .map((ln) => ln.replace(/^\*\s*/, "").trim())
        .filter(Boolean);
      const subs = [sdef, ...(Array.isArray(sdef.subSkills) ? sdef.subSkills : [])];
      const rows = [];
      const effects = [];
      subs.forEach((sub, idx) => {
        if (!sub || typeof sub !== "object") return;
        const { row, summaryLine } = formatSkillRow(sub, lang);
        rows.push(row);
        if (idx < bullets.length && bullets[idx]) {
          effects.push(bullets[idx]);
        } else if (summaryLine) {
          effects.push(summaryLine);
        }
      });
      const iconFile = String(sdef.iconResourcePath || "").trim();
      const iconUrl = /^[A-Za-z0-9._-]+$/.test(iconFile) ? `${SKILL_ICON_BASE}${encodeURIComponent(iconFile)}` : null;
      skillsOut.push({
        name: sname,
        description: sdesc,
        effects,
        iconUrl,
        details: {
          probability: Math.round(Number(sdef.probability || 0) * 100),
          cooldownSeconds: Math.round(Number(sdef.skillDelayTime || 0)),
          rows,
        },
      });
    }
    const elemLabel = (ELEMENT_LABELS[elemKey] || ELEMENT_LABELS.none)[lang];
    const typeLabel = TYPE_LABELS[catKey]?.[lang] || catKey;
    result.languages[lang] = {
      unitCode: uid,
      language: lang,
      name: `${grade}★ ${rawName}`,
      displayName: rawName,
      stats: {
        element: elemLabel,
        mineral: String(unitRow.summonEnergy ?? "-"),
        type: typeLabel,
        attackRange: unitRow.attackRange ?? null,
      },
      skills: skillsOut,
      sourceUrl: `https://rangers.lerico.net/${lang === "th" ? "en" : lang}/ranger/${encodeURIComponent(uid)}`,
    };
  }
  return result;
}

async function loadLericoCatalog(fetchImpl = fetch) {
  const now = Date.now();
  if (catalogCache && now - catalogLoadedAt < CATALOG_TTL_MS) {
    return catalogCache;
  }
  if (catalogInFlight) return catalogInFlight;
  catalogInFlight = (async () => {
    const hdrs = { accept: "application/json", origin: "https://rangers.lerico.net" };
    const fetchOpts = {
      headers: hdrs,
      signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(10000) : undefined,
    };
    const [bRes, sRes, tRes] = await Promise.all([
      fetchImpl(LERICO_BASICS_URL, fetchOpts),
      fetchImpl(LERICO_SKILLS_URL, fetchOpts),
      fetchImpl(LERICO_TRANSLATE_URL, fetchOpts),
    ]);
    if (!bRes.ok || !sRes.ok || !tRes.ok) {
      return null;
    }
    const [basics, skills, translations] = await Promise.all([bRes.json(), sRes.json(), tRes.json()]);
    const basicsById = new Map();
    for (const row of Array.isArray(basics) ? basics : []) {
      if (row?.unitCode) basicsById.set(row.unitCode, row);
    }
    const skillsByCode = new Map();
    for (const s of Array.isArray(skills) ? skills : []) {
      if (s?.skillCode) skillsByCode.set(s.skillCode, s);
    }
    catalogCache = { basicsById, skillsByCode, translations: translations || {} };
    catalogLoadedAt = Date.now();
    return catalogCache;
  })()
    .catch(() => null)
    .finally(() => {
      catalogInFlight = null;
    });
  return catalogInFlight;
}

export async function fetchRangerLive(unitCode, fetchImpl = fetch) {
  if (!unitCode) return null;
  const catalog = await loadLericoCatalog(fetchImpl);
  if (!catalog) return null;
  const row = catalog.basicsById.get(unitCode);
  if (!row) return null;
  return buildRangerDetailsFromCatalog(row, catalog.skillsByCode, catalog.translations);
}

const EQUIP_LANGS = ["ja", "en", "zh", "th"];
const EQUIP_SKILL_PLUS_MAX_LEVEL = 5;
const EQUIP_SECOND_FALLBACK = { ja: "秒", en: "s", zh: "秒", th: "วินาที" };

function cleanEquipText(raw, lang) {
  if (typeof raw !== "string") return "";
  const sep = lang === "ja" || lang === "zh" ? "" : " ";
  return raw
    .replace(/\\n/g, "\n")
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join(sep)
    .replace(/\s+/g, " ")
    .trim();
}

function stripDurationSuffix(label) {
  return String(label || "")
    .replace(/\s*[\(（](?:秒|sec|วินาที)[\)）]\s*$/i, "")
    .trim();
}

function formatEquipNumericPart(applyType, val) {
  if (val === null || val === undefined || val === "") return null;
  const n = Number(val);
  if (!Number.isFinite(n)) return null;
  const kind = String(applyType || "");
  if (kind.includes("ADD")) {
    const decimals = Math.abs(n % 1) > 1e-9 ? 1 : 0;
    const rounded = decimals ? Math.round(n * 10) / 10 : Math.round(n);
    const absStr = Math.abs(rounded).toLocaleString("en-US", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
    return { absStr, sign: rounded > 0 ? "+" : rounded < 0 ? "-" : "", unit: "" };
  }
  const decimals = Math.abs(n) >= 1 ? 0 : 1;
  const factor = decimals ? 10 : 1;
  const pct = n * 100;
  const rounded = Math.round((pct + (pct >= 0 ? 1 : -1) * 1e-9) * factor) / factor;
  const absStr = Math.abs(rounded).toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  return { absStr, sign: rounded > 0 ? "+" : rounded < 0 ? "-" : "", unit: "%" };
}

function formatEquipMaxValue(applyType, minVal, maxVal, unitOverride = "") {
  const targetVal = maxVal !== undefined && maxVal !== null ? maxVal : minVal;
  const part = formatEquipNumericPart(applyType, targetVal);
  if (!part) return "";
  return `${part.sign}${part.absStr}${unitOverride || part.unit}`;
}

function computeSkillPlusMaxValue(minVal, maxVal, step) {
  const baseMax = maxVal !== undefined && maxVal !== null ? Number(maxVal) : Number(minVal);
  const inc = Number(step || 0);
  if (!Number.isFinite(baseMax)) return maxVal ?? minVal;
  return Math.round((baseMax + inc * EQUIP_SKILL_PLUS_MAX_LEVEL) * 1e6) / 1e6;
}

export function formatStaticEquipEntry(itemCode, entry, i18n, lang) {
  if (!entry || !i18n || !i18n[lang]) return null;
  const tr = i18n[lang];
  const sec = tr.second || EQUIP_SECOND_FALLBACK[lang] || "s";
  const name = (entry.n && (entry.n[lang] || entry.n.en)) || itemCode;
  const basic = (entry.b || []).map(([reinf, minVal, maxVal]) => ({
    label: (tr.attr && tr.attr[reinf]) || reinf,
    value: formatEquipMaxValue(reinf, minVal, maxVal),
  }));
  const skillPlus = (entry.s || []).map(([key, target, applyType, step, minVal, maxVal]) => {
    const label = (tr.eff && tr.eff[key]) || (tr.sp && tr.sp[key]) || key;
    const isSub = target === "SUB";
    const unitOverride = isSub ? sec : "";
    const maxedVal = computeSkillPlusMaxValue(minVal, maxVal, step);
    return {
      label,
      value: formatEquipMaxValue(applyType, minVal, maxedVal, unitOverride),
      step: step ? `SKILL+${EQUIP_SKILL_PLUS_MAX_LEVEL}` : "",
    };
  });
  return {
    itemCode,
    grade: entry.g ?? null,
    name,
    sourceUrl: `https://rangers.lerico.net/${lang === "th" ? "en" : lang}/equipment/${encodeURIComponent(itemCode)}`,
    basic,
    skillPlus,
  };
}

function buildEquipDetailsFromCatalog(item, attrsByNo, spByNo, translations) {
  const languages = {};
  for (const lang of EQUIP_LANGS) {
    const cTr = translations[`${lang}:CUSTOM`] || {};
    const eTr = translations[`${lang}:EQUIP`] || {};
    const enETr = translations["en:EQUIP"] || {};
    const jaCTr = translations["ja:CUSTOM"] || {};
    const enCTr = translations["en:CUSTOM"] || {};
    const sec = cleanEquipText(cTr.second || "", lang) || EQUIP_SECOND_FALLBACK[lang];
    const enName = cleanEquipText(enETr[item.itemNameCode] || enETr[`${item.itemCode}_nm`], "en") || item.itemCode;
    const name = cleanEquipText(eTr[item.itemNameCode] || eTr[`${item.itemCode}_nm`], lang) || enName;

    const basic = [];
    for (const field of ["attr1", "attr2", "attr3", "attr4"]) {
      const attr = attrsByNo.get(item[field]);
      if (!attr || !attr.reinforceType) continue;
      const lbl = cleanEquipText(eTr[`GEAR_ATTR_${attr.reinforceType}_nm`] || enETr[`GEAR_ATTR_${attr.reinforceType}_nm`], lang) || attr.reinforceType;
      basic.push({ label: lbl, value: formatEquipMaxValue(attr.reinforceType, attr.minValue, attr.maxValue) });
    }

    const skillPlus = [];
    for (const field of ["skillPlusAttr1", "skillPlusAttr2"]) {
      const attrNo = item[field];
      const spGroup = spByNo.get(attrNo);
      if (!spGroup) continue;
      for (const sp of spGroup) {
        const effKey = `SKILLEFF_${sp.skillType}-${sp.buffFactorType}`.replace("-NONE", "");
        let label = "";
        if (effKey in jaCTr) {
          label = cTr[effKey] || (spGroup.length === 1 ? eTr[`SKILL_PLUS_${attrNo}_nm`] : "") || enCTr[effKey] || jaCTr[effKey] || effKey;
        } else {
          label = eTr[`SKILL_PLUS_${attrNo}_nm`] || enETr[`SKILL_PLUS_${attrNo}_nm`] || effKey;
        }
        let cleanedLabel = cleanEquipText(label, lang);
        const isSub = sp.targetFactorType === "SUB";
        if (isSub && (!(effKey in jaCTr) || !cTr[effKey])) {
          cleanedLabel = stripDurationSuffix(cleanedLabel);
        }
        const unitOverride = isSub ? sec : "";
        const stepVal = Array.isArray(sp.stat_inc_amt) && sp.stat_inc_amt.length ? sp.stat_inc_amt[0] : 0;
        const maxedVal = computeSkillPlusMaxValue(sp.minValue, sp.maxValue, stepVal);
        skillPlus.push({
          label: cleanedLabel,
          value: formatEquipMaxValue(sp.skillFactorApplyType, sp.minValue, maxedVal, unitOverride),
          step: stepVal ? `SKILL+${EQUIP_SKILL_PLUS_MAX_LEVEL}` : "",
        });
      }
    }

    languages[lang] = {
      itemCode: item.itemCode,
      grade: item.equipGrade ?? null,
      name,
      sourceUrl: `https://rangers.lerico.net/${lang === "th" ? "en" : lang}/equipment/${encodeURIComponent(item.itemCode)}`,
      basic,
      skillPlus,
    };
  }
  return { itemCode: item.itemCode, grade: item.equipGrade ?? null, languages };
}

async function loadLericoEquipCatalog(fetchImpl = fetch) {
  const now = Date.now();
  if (equipCatalogCache && now - equipCatalogLoadedAt < CATALOG_TTL_MS) {
    return equipCatalogCache;
  }
  if (equipCatalogInFlight) return equipCatalogInFlight;
  equipCatalogInFlight = (async () => {
    const fetchOpts = {
      headers: { accept: "application/json", origin: "https://rangers.lerico.net" },
      signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(10000) : undefined,
    };
    const [eRes, tRes] = await Promise.all([
      fetchImpl(LERICO_EQUIPMENTS_URL, fetchOpts),
      fetchImpl(LERICO_EQUIP_TRANSLATE_URL, fetchOpts),
    ]);
    if (!eRes.ok || !tRes.ok) return null;
    const [equipData, translations] = await Promise.all([eRes.json(), tRes.json()]);
    const itemsByCode = new Map();
    for (const row of Array.isArray(equipData?.equipments) ? equipData.equipments : []) {
      if (row?.itemCode) itemsByCode.set(row.itemCode, row);
    }
    const attrsByNo = new Map();
    for (const row of Array.isArray(equipData?.attributes) ? equipData.attributes : []) {
      if (typeof row?.attrNo === "number") attrsByNo.set(row.attrNo, row);
    }
    const spByNo = new Map();
    for (const row of Array.isArray(equipData?.spAttributes) ? equipData.spAttributes : []) {
      if (typeof row?.attrNo === "number") {
        const list = spByNo.get(row.attrNo) || [];
        list.push(row);
        spByNo.set(row.attrNo, list);
      }
    }
    equipCatalogCache = { itemsByCode, attrsByNo, spByNo, translations: translations || {} };
    equipCatalogLoadedAt = Date.now();
    return equipCatalogCache;
  })()
    .catch(() => null)
    .finally(() => {
      equipCatalogInFlight = null;
    });
  return equipCatalogInFlight;
}

/**
 * Fetch localized basic effects and SKILL+ attributes for a single equipment item from Lerico.
 */
export async function fetchEquipmentLive(itemCode, fetchImpl = fetch) {
  if (!itemCode) return null;
  const catalog = await loadLericoEquipCatalog(fetchImpl);
  if (!catalog) return null;
  const item = catalog.itemsByCode.get(itemCode);
  if (!item) return null;
  return buildEquipDetailsFromCatalog(item, catalog.attrsByNo, catalog.spByNo, catalog.translations);
}

export async function seedStoreFromSnapshots(store, charactersPayload, archivePayload, rangerDetailsPayload) {
  if (charactersPayload && Array.isArray(charactersPayload.characters)) {
    const countsByMonth = new Map();
    for (const ch of charactersPayload.characters) {
      if (!ch || !ch.id || !ch.releaseMonth) continue;
      const idx = countsByMonth.get(ch.releaseMonth) || 0;
      countsByMonth.set(ch.releaseMonth, idx + 1);
      await store.upsertBoard({
        id: `${ch.releaseMonth}:${ch.id}`,
        month: ch.releaseMonth,
        character_id: ch.id,
        name_ja: ch.name || ch.id,
        name_en: ch.nameEn || ch.name || ch.id,
        name_zh: ch.nameZh || ch.nameEn || ch.name || ch.id,
        name_th: ch.nameTh || ch.nameEn || ch.name || ch.id,
        image: ch.image,
        grade: ch.grade || 9,
        element: ch.element || null,
        unit_category: ch.unitCategoryType || null,
        pvp_rank: ch.pvpRank ?? null,
        adoption_rate: ch.adoptionRate ?? null,
        sort_order: idx,
        source: ch.source || "notice-lerico-auto",
        created_at: Date.parse(ch.confirmedAt || "") || Date.now(),
      });
    }
  }

  if (archivePayload && archivePayload.months) {
    for (const monthBoards of Object.values(archivePayload.months)) {
      for (const [boardId, bobj] of Object.entries(monthBoards || {})) {
        for (const row of bobj.poll || []) {
          if (typeof row.poll === "string" && Number.isInteger(row.choice)) {
            await store.upsertPollSeed(boardId, row.poll, row.choice, Number(row.count || 0));
          }
        }
        for (const p of bobj.posts || []) {
          await store.insertSeedPost({
            id: p.id,
            boardId,
            parentId: null,
            authorName: p.name || "匿名ユーザー",
            authorRole: p.role || "user",
            body: p.body || "",
            videoYoutube: p.video || null,
            mediaType: p.mediaType || null,
            mediaName: p.mediaName || null,
            mediaSize: p.mediaSize ?? null,
            mediaGroup: p.mediaGroup || null,
            mediaKey: p.mediaLocalUrl ? `seed:${p.mediaLocalUrl.replace(/^\.\//, "")}` : null,
            mediaRemoteUrl: p.mediaRemoteUrl || null,
            createdAt: Number(p.created || Date.now()),
            pinned: Number(p.pinned || 0),
            likesCount: Number(p.likes || 0),
            helpfulCount: Number(p.helpful || 0),
            repliesCount: Array.isArray(p.replyItems) ? p.replyItems.length : Number(p.replies || 0),
            badges: Array.isArray(p.badges) ? p.badges : [],
          });
          for (const rep of p.replyItems || []) {
            await store.insertSeedPost({
              id: rep.id,
              boardId,
              parentId: p.id,
              authorName: rep.name || "匿名ユーザー",
              authorRole: rep.role || "user",
              body: rep.body || "",
              createdAt: Number(rep.created || Date.now()),
              likesCount: Number(rep.likes || 0),
              helpfulCount: Number(rep.helpful || 0),
              badges: Array.isArray(rep.badges) ? rep.badges : [],
            });
          }
        }
      }
    }
  }

  if (rangerDetailsPayload && rangerDetailsPayload.units) {
    for (const [uid, info] of Object.entries(rangerDetailsPayload.units)) {
      await store.setMetadataCache(`ranger:${uid}`, info);
    }
  }
}

export async function refreshRegistryFromGitHubPages(store, baseUrl = GITHUB_PAGES_BASE) {
  const signal = typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(10000) : undefined;
  const charsRes = await fetch(`${baseUrl}/community_characters.json`, { headers: { accept: "application/json" }, signal });
  if (!charsRes.ok) return { updated: false, status: charsRes.status };
  const chars = await charsRes.json();
  const list = Array.isArray(chars.characters) ? chars.characters : [];
  if (!list.length) return { updated: false, reason: "empty_registry" };

  const fullSig = list
    .map((c) => `${c.releaseMonth}:${c.id}:${c.pvpRank ?? ""}:${c.adoptionRate ?? ""}`)
    .join("|");
  const idsSig = list.map((c) => `${c.releaseMonth}:${c.id}`).join("|");
  const prevState = await store.getMetadataCache("registry:charsSig").catch(() => null);
  if (prevState?.fullSig === fullSig) {
    return { updated: false, unchanged: true, count: list.length };
  }

  let details = null;
  if (prevState?.idsSig !== idsSig) {
    const detailsRes = await fetch(`${baseUrl}/community_ranger_details.json`, {
      headers: { accept: "application/json" },
      signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(10000) : undefined,
    });
    details = detailsRes.ok ? await detailsRes.json() : null;
  }
  await seedStoreFromSnapshots(store, chars, null, details);
  await store.setMetadataCache("registry:charsSig", { fullSig, idsSig, updatedAt: chars.updatedAt || null });
  return { updated: true, count: list.length, syncedDetails: Boolean(details) };
}
