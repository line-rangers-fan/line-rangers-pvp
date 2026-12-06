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
    parentNode: null,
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
        const child = typeof n === "string" ? { nodeType: 3, textContent: n, parentNode: this } : n;
        child.parentNode = this;
        this.children.push(child);
      }
    },
    appendChild(node) {
      node.parentNode = this;
      this.children.push(node);
      return node;
    },
    replaceWith(newNode) {
      if (!this.parentNode) return;
      const idx = this.parentNode.children.indexOf(this);
      if (idx >= 0) {
        newNode.parentNode = this.parentNode;
        this.parentNode.children[idx] = newNode;
      }
    },
    matches(selector) {
      return selector
        .split(",")
        .map((s) => s.trim())
        .some((part) => {
          const tokens = part.split(/\s+/);
          const leaf = tokens[tokens.length - 1];
          const ancestors = tokens.slice(0, -1);
          const matchSingle = (node, sel) => {
            if (!node) return false;
            let rem = sel;
            const attrMatch = /\[data-([a-z-]+)\]/i.exec(rem);
            if (attrMatch) {
              const camel = attrMatch[1].replace(/-([a-z])/g, (_, c) => c.toUpperCase());
              if (!node.dataset?.[camel]) return false;
              rem = rem.replace(attrMatch[0], "");
            }
            const idMatch = /#([a-z0-9_-]+)/i.exec(rem);
            if (idMatch) {
              if (node.id !== idMatch[1]) return false;
              rem = rem.replace(idMatch[0], "");
            }
            const clsMatches = [...rem.matchAll(/\.([a-z0-9_-]+)/gi)].map((m) => m[1]);
            for (const cls of clsMatches) {
              if (!String(node.className || "").split(/\s+/).includes(cls)) return false;
              rem = rem.replace(`.${cls}`, "");
            }
            if (rem && node.tagName !== rem.toUpperCase()) return false;
            return true;
          };
          if (!matchSingle(this, leaf)) return false;
          let cur = this.parentNode;
          for (let i = ancestors.length - 1; i >= 0; i -= 1) {
            while (cur && !matchSingle(cur, ancestors[i])) cur = cur.parentNode;
            if (!cur) return false;
            cur = cur.parentNode;
          }
          return true;
        });
    },
    closest(selector) {
      let cur = this;
      while (cur) {
        if (typeof cur.matches === "function" && cur.matches(selector)) return cur;
        cur = cur.parentNode;
      }
      return null;
    },
    querySelector(selector) {
      return findAll(this, (n) => typeof n.matches === "function" && n.matches(selector))[0] || null;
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
  const dialogEl = makeElement("dialog");
  dialogEl.id = "equipment-dialog";
  const contentEl = makeElement("div");
  contentEl.id = "equipment-content";
  dialogEl.appendChild(contentEl);
  const detailDialogEl = makeElement("dialog");
  detailDialogEl.id = "equipment-detail-dialog";
  const detailCloseEl = makeElement("button");
  detailCloseEl.id = "equipment-detail-close";
  detailCloseEl.className = "equipment-close";
  const detailContentEl = makeElement("div");
  detailContentEl.id = "equipment-detail-content";
  detailDialogEl.append(detailCloseEl, detailContentEl);
  const domById = new Map([
    ["#equipment-dialog", dialogEl],
    ["#equipment-title", makeElement("h2")],
    ["#equipment-content", contentEl],
    ["#equipment-close", makeElement("button")],
    ["#equipment-detail-dialog", detailDialogEl],
    ["#equipment-detail-close", detailCloseEl],
    ["#equipment-detail-content", detailContentEl],
  ]);
  const docListeners = {};
  const doc = {
    listeners: docListeners,
    querySelector(sel) {
      return domById.get(sel) || null;
    },
    addEventListener(event, fn) {
      if (!docListeners[event]) docListeners[event] = [];
      docListeners[event].push(fn);
    },
    dispatchClick(target) {
      for (const fn of docListeners.click || []) {
        fn({ target, preventDefault() {}, stopPropagation() {} });
      }
    },
    createElement(tag) {
      return makeElement(tag);
    },
    createTextNode(text) {
      return { nodeType: 3, textContent: String(text), parentNode: null };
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
    `${source}\nthis.__testApi = { state, extractEquipmentCode, equipDetailUrl, formatEquipMaxValue, computeSkillPlusMaxValue, formatCatalogEquipmentEntry, renderEquipment, resolveEquipmentEffects };`,
    ctx,
  );
  return { api: ctx.__testApi, domById, doc };
}

test("equipment formatting outputs maxed Basic Effect and SKILL+5 values", () => {
  const { api } = loadFrontendRuntime();
  assert.equal(api.formatEquipMaxValue("HP_MUL", 0.74, 0.74), "+74.0%");
  assert.equal(api.formatEquipMaxValue("PRD_SPE_MUL", -0.03, -0.049), "-4.9%");
  assert.equal(api.formatEquipMaxValue("ALL_ATK_MUL", 1.15, 1.35), "+135%");
  assert.equal(api.formatEquipMaxValue("SPE_ADD", 7, 7), "+7");
  assert.equal(
    api.formatEquipMaxValue("ADD", 1.5, api.computeSkillPlusMaxValue(1.5, 2, 0.3), "秒"),
    "+3.5秒",
  );
  assert.equal(
    api.formatEquipMaxValue("MUL", 4, api.computeSkillPlusMaxValue(4, 7, 1)),
    "+1,200%",
  );
  assert.equal(
    api.formatEquipMaxValue("MUL", 0.08, api.computeSkillPlusMaxValue(0.08, 0.12, 0.016)),
    "+20.0%",
  );
  assert.equal(
    api.extractEquipmentCode({ image: "https://rangers.lerico.net/res/gear_icon/eq_2608_wpn_19_icon.png" }),
    "eq_2608_wpn_19",
  );
});

test("equipment_effects.json formats Basic + SKILL+ only and renders inline on tap", () => {
  const catalog = JSON.parse(
    fs.readFileSync(new URL("../docs/data/equipment_effects.json", import.meta.url), "utf8"),
  );
  const { api, domById, doc } = loadFrontendRuntime();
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
  assert.equal(hoshinaWpnJa.skillPlus[0].value, "+3.5秒");
  assert.equal(hoshinaWpnJa.skillPlus[0].step, "SKILL+5");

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
  const detailDialog = domById.get("#equipment-detail-dialog");
  const detailContent = domById.get("#equipment-detail-content");
  const detailClose = domById.get("#equipment-detail-close");
  const initialRowCount = findAll(content, (el) => el.tagName === "TR").length;
  const itemBtn = findAll(content, (el) => el.className === "equipment-item-button")[0];
  assert.ok(itemBtn);
  assert.equal(itemBtn.dataset.equipCode, "eq_2608_wpn_19");
  assert.equal(itemBtn.getAttribute("aria-expanded"), "false");

  // Tap directly on the nested <img> inside <button class="equipment-item-button">
  const img = findAll(itemBtn, (el) => el.tagName === "IMG")[0];
  assert.ok(img);
  doc.dispatchClick(img);

  // Underlying table must NOT insert inline rows or shift equipment items
  assert.equal(findAll(content, (el) => el.className === "equipment-effect-row").length, 0);
  assert.equal(findAll(content, (el) => el.tagName === "TR").length, initialRowCount);
  assert.equal(api.state.selectedEquipmentCode, "eq_2608_wpn_19");
  assert.equal(detailDialog.open, true);

  const link = findAll(detailContent, (el) => el.className === "equipment-effect-link")[0];
  assert.equal(link.href, "https://rangers.lerico.net/ja/equipment/eq_2608_wpn_19");
  const headings = findAll(detailContent, (el) => el.tagName === "H4").map((el) => el.textContent);
  assert.deepEqual(headings, ["基本効果", "スキル＋"]);
  const text = collectText(detailContent);
  assert.match(text, /\+74\.0%/);
  assert.match(text, /\+3\.5秒/);
  assert.match(text, /SKILL\+5/);
  assert.doesNotMatch(text, /1\.5 - 2/);
  assert.doesNotMatch(text, /切り替え/);
  assert.doesNotMatch(text, /クリスタル|extraction/i);

  // Closing the detail overlay leaves the underlying ranking modal open with zero table shift
  doc.dispatchClick(detailClose);
  detailDialog.listeners?.close?.forEach((fn) => fn());
  assert.equal(detailDialog.open, false);
  assert.equal(domById.get("#equipment-dialog").open, true);
  assert.equal(findAll(content, (el) => el.tagName === "TR").length, initialRowCount);
});
