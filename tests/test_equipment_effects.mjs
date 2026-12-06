import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";

function makeElement(tagName) {
  const el = {
    tagName: String(tagName || "div").toUpperCase(),
    className: "",
    id: "",
    _textContent: "",
    get textContent() {
      return this._textContent;
    },
    set textContent(value) {
      this._textContent = String(value ?? "");
      if (this._textContent === "") {
        this.children = [];
      }
    },
    href: "",
    target: "",
    rel: "",
    src: "",
    alt: "",
    type: "",
    dataset: {},
    attributes: {},
    children: [],
    listeners: {},
    colSpan: 1,
    open: false,
    scrollTop: 0,
    setAttribute(name, value) {
      this.attributes[name] = String(value);
    },
    getAttribute(name) {
      return this.attributes[name] ?? null;
    },
    addEventListener(event, fn) {
      if (!this.listeners[event]) this.listeners[event] = [];
      this.listeners[event].push(fn);
    },
    append(...nodes) {
      for (const n of nodes) {
        if (n === null || n === undefined) continue;
        this.children.push(typeof n === "string" ? { nodeType: 3, textContent: n } : n);
      }
    },
    appendChild(node) {
      this.children.push(node);
      return node;
    },
    showModal() {
      this.open = true;
    },
    close() {
      this.open = false;
    },
    querySelectorAll() {
      return [];
    },
  };
  return el;
}

function collectText(node) {
  if (!node) return "";
  if (node.nodeType === 3) return node.textContent || "";
  const parts = [node.textContent || ""];
  for (const child of node.children || []) {
    parts.push(collectText(child));
  }
  return parts.join(" ");
}

function findAll(node, predicate, out = []) {
  if (!node || typeof node !== "object") return out;
  if (predicate(node)) out.push(node);
  for (const child of node.children || []) {
    findAll(child, predicate, out);
  }
  return out;
}

function loadFrontendRuntime() {
  const source = fs.readFileSync(new URL("../docs/assets/app.js", import.meta.url), "utf8");
  const domById = new Map([
    ["#equipment-dialog", makeElement("dialog")],
    ["#equipment-title", makeElement("h2")],
    ["#equipment-content", makeElement("div")],
    ["#equipment-close", makeElement("button")],
  ]);
  const doc = {
    querySelector(sel) {
      return domById.get(sel) || null;
    },
    addEventListener() {},
    createElement(tag) {
      return makeElement(tag);
    },
    createTextNode(text) {
      return { nodeType: 3, textContent: String(text) };
    },
  };
  const win = {
    location: { hostname: "127.0.0.1", search: "" },
    setTimeout,
    clearTimeout,
    scrollY: 0,
    scrollTo() {},
  };
  const ctx = vm.createContext({
    document: doc,
    window: win,
    location: win.location,
    URL,
    URLSearchParams,
    TextEncoder,
    TextDecoder,
    AbortController,
    Intl,
    Math,
    Date,
    Set,
    Map,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    JSON,
    requestAnimationFrame: (fn) => fn(),
    fetch: async () => new Response("{}", { status: 404 }),
  });
  vm.runInContext(
    `${source}\nthis.__testApi = { state, extractEquipmentCode, equipDetailUrl, formatEquipRange, formatCatalogEquipmentEntry, renderEquipment, resolveEquipmentEffects };`,
    ctx,
  );
  return { api: ctx.__testApi, domById };
}

test("equipment formatting matches Lerico Basic Effect and SKILL+ conventions", () => {
  const { api } = loadFrontendRuntime();
  assert.equal(api.formatEquipRange("HP_MUL", 0.74, 0.74), "+74.0%");
  assert.equal(api.formatEquipRange("PRD_SPE_MUL", -0.05, -0.05), "-5.0%");
  assert.equal(api.formatEquipRange("ALL_ATK_MUL", 1.15, 1.35), "+115 - 135%");
  assert.equal(api.formatEquipRange("SPE_ADD", 7, 7), "+7");
  assert.equal(api.formatEquipRange("ADD", 1.5, 2, "秒"), "+1.5 - 2秒");
  assert.equal(api.formatEquipRange("MUL", 4, 7), "+400 - 700%");
  assert.equal(api.formatEquipRange("MUL", 0.08, 0.12), "+8.0 - 12.0%");
  assert.equal(
    api.extractEquipmentCode({ image: "https://rangers.lerico.net/res/gear_icon/eq_2608_wpn_19_icon.png" }),
    "eq_2608_wpn_19",
  );
});

test("equipment_effects.json formats Basic + SKILL+ only and renders inline on tap", () => {
  const catalog = JSON.parse(
    fs.readFileSync(new URL("../docs/data/equipment_effects.json", import.meta.url), "utf8"),
  );
  const { api, domById } = loadFrontendRuntime();
  api.state.equipmentCatalog = catalog;

  const hoshinaWpnJa = api.formatCatalogEquipmentEntry(
    "eq_2608_wpn_19",
    catalog.items.eq_2608_wpn_19,
    catalog.i18n,
    "ja",
  );
  assert.equal(hoshinaWpnJa.grade, 9);
  assert.equal(hoshinaWpnJa.sourceUrl, "https://rangers.lerico.net/ja/equipment/eq_2608_wpn_19");
  assert.equal(hoshinaWpnJa.basic.length, 3);
  assert.equal(hoshinaWpnJa.basic[0].value, "+74.0%");
  assert.equal(hoshinaWpnJa.skillPlus.length, 1);
  assert.equal(hoshinaWpnJa.skillPlus[0].value, "+1.5 - 2秒");
  assert.equal(hoshinaWpnJa.skillPlus[0].step, "+0.3秒/SKILL+");

  const hoshinaWpnTh = api.formatCatalogEquipmentEntry(
    "eq_2608_wpn_19",
    catalog.items.eq_2608_wpn_19,
    catalog.i18n,
    "th",
  );
  assert.equal(hoshinaWpnTh.sourceUrl, "https://rangers.lerico.net/en/equipment/eq_2608_wpn_19");

  const character = {
    unit_code: "u1650e-mi",
    name: "テストレンジャー",
    image: "https://rangers.lerico.net/res/u1650e-mi/u1650e-mi-thum.png",
    player_count: 100,
    adoption_rate: 50,
    equipment_rankings: {
      WEAPON: {
        items: [
          {
            item_code: "eq_2608_wpn_19",
            image: "https://rangers.lerico.net/res/gear_icon/eq_2608_wpn_19_icon.png",
            occurrence_count: 50,
            player_count: 45,
            rank: 1,
            adoption_rate: 45.0,
          },
        ],
      },
      ARMOR: { items: [] },
      ACC: { items: [] },
    },
  };

  api.renderEquipment(character);
  const content = domById.get("#equipment-content");
  const itemBtn = findAll(content, (el) => el.className === "equipment-item-button")[0];
  assert.ok(itemBtn);
  assert.equal(itemBtn.getAttribute("aria-expanded"), "false");

  const row = findAll(content, (el) => el.dataset?.equipCode === "eq_2608_wpn_19")[0];
  assert.ok(row);
  row.listeners.click[0]({ target: row });

  assert.equal(api.state.selectedEquipmentCode, "eq_2608_wpn_19");
  const effectRow = findAll(content, (el) => el.className === "equipment-effect-row")[0];
  assert.ok(effectRow);
  const link = findAll(effectRow, (el) => el.className === "equipment-effect-link")[0];
  assert.equal(link.href, "https://rangers.lerico.net/ja/equipment/eq_2608_wpn_19");
  const headings = findAll(effectRow, (el) => el.tagName === "H4").map((el) => el.textContent);
  assert.deepEqual(headings, ["基本効果", "スキル＋"]);
  const text = collectText(effectRow);
  assert.match(text, /\+74\.0%/);
  assert.match(text, /\+1\.5 - 2秒/);
  assert.doesNotMatch(text, /切り替え/);
  assert.doesNotMatch(text, /クリスタル|extraction/i);

  // Tapping the same equipment row again closes the panel
  const selectedRow = findAll(content, (el) => el.dataset?.equipCode === "eq_2608_wpn_19")[0];
  selectedRow.listeners.click[0]({ target: selectedRow });
  assert.equal(api.state.selectedEquipmentCode, null);
  assert.equal(findAll(content, (el) => el.className === "equipment-effect-row").length, 0);
});
