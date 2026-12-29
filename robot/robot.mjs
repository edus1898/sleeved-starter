// sleeved price robot
// robot/update.src.mjs
import fs17 from "node:fs";
import path17 from "node:path";

// src/core/model.js
var GAME_ORDER = ["riftbound", "onepiece", "dragonball", "lorcana", "pokemon", "cyberpunk", "magic", "yugioh", "other"];
var CARD_LANGS = { EN: "English", IT: "Italian", JP: "Japanese", DE: "German", FR: "French", ES: "Spanish", KO: "Korean", ZH: "Chinese" };
var COLLS = ["members", "products", "orders", "payments", "sales", "watch", "alerts", "manual", "log", "settings", "gradings", "trades", "events", "notes", "lists", "phones", "plans"];
var CURRENT_SCHEMA_VERSION = 2;
var DEFAULT_SETTINGS = {
  id: "main",
  u: 0,
  groupName: "",
  currency: "EUR",
  basis: "trend",
  feePct: 5,
  sellShip: 0,
  taxHint: true
};
function isoDate(d = /* @__PURE__ */ new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function parseDate(s) {
  const [y, m, d] = String(s).split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}
function addDays(s, n) {
  const d = parseDate(s);
  d.setDate(d.getDate() + n);
  return isoDate(d);
}
function daysBetween(a, b) {
  return Math.round((parseDate(b) - parseDate(a)) / 864e5);
}
function emptyState() {
  const s = { v: CURRENT_SCHEMA_VERSION };
  for (const c of COLLS) s[c] = {};
  return s;
}
function normalize(s) {
  const out = emptyState();
  out.v = s && typeof s.v === "number" ? s.v : 1;
  if (s && typeof s === "object") {
    for (const c of Object.keys(s)) if (s[c] && typeof s[c] === "object" && !Array.isArray(s[c])) out[c] = s[c];
  }
  return out;
}
function list(state, coll) {
  return Object.values(state[coll] || {}).filter((r) => r && !r.del);
}
function get(state, coll, id) {
  const r = state[coll] && state[coll][id];
  return r && !r.del ? r : null;
}
function settings(state) {
  return { ...DEFAULT_SETTINGS, ...get(state, "settings", "main") || {} };
}
function cmKey(p) {
  if (!p || !p.cm || !p.cm.id) return null;
  return `${p.game}:${p.cm.id}:${p.cm.foil ? 1 : 0}`;
}
function cmLangKey(p, lang2) {
  const base = cmKey(p);
  const L = String(lang2 || p && p.lang || "").trim().toUpperCase();
  if (!base || !L || !CARD_LANGS[L]) return null;
  return `${base}:${L}`;
}

// src/core/catalog.js
var LANG_LABEL_RES = [
  ["ZH", /\bchinese\b(?!\s+new\s+year)|\bs-ch\b|\bt-ch\b/i],
  ["KO", /\bkorean\b/i],
  ["JP", /\bjapanese\b|\bjapan\b|\basia\s+region\s+lega?l?\b|\bjp\b|\bjpn\b/i],
  ["TH", /\bthai\b|\bthailand\b/i],
  ["ID", /\bindonesian\b|\bid\/th\b/i],
  ["FR", /\bfrench(?:\s+exclusive|\s+edition)?\b|\(fr\)/i],
  ["DE", /\bgerman(?:\s+exclusive|\s+edition)?\b|\(de\)/i],
  ["IT", /\bitalian(?:\s+exclusive|\s+edition)?\b|\(it\)/i],
  ["ES", /\bspanish(?:\s+exclusive|\s+edition)?\b|\(es\)/i],
  ["PT", /\bportuguese(?:\s+exclusive|\s+edition)?\b|\(pt\)/i]
];
var IMG_LANG_PREFIX = [
  ["JP", /^0:ja\//i],
  ["ZH", /^0:zh-/i],
  ["KO", /^0:ko\//i],
  ["TH", /^0:th\//i],
  ["ID", /^0:id\//i]
];
var ASIAN_LANGS = /* @__PURE__ */ new Set(["JP", "ZH", "KO", "TH", "ID"]);
function detectImgLang(imgCode) {
  const s = String(imgCode || "");
  if (!s) return "";
  for (const [code, re] of IMG_LANG_PREFIX) if (re.test(s)) return code;
  return "";
}
function detectTextLang(text2) {
  const s = String(text2 || "");
  if (!s) return "";
  if (/\bnon-?english\b/i.test(s)) return "NON_EN";
  for (const [code, re] of LANG_LABEL_RES) if (re.test(s)) return code;
  return "";
}
var langsOf = /* @__PURE__ */ new WeakMap();
function inferExpLangs(cat) {
  if (!cat) return {};
  if (!langsOf.has(cat)) langsOf.set(cat, workOutExpLangs(cat));
  return langsOf.get(cat);
}
function workOutExpLangs(cat) {
  const out = { ...cat && cat.expLang || {} };
  if (!cat || !Array.isArray(cat.rows)) return out;
  const exp = cat.exp || {};
  const counts = /* @__PURE__ */ new Map();
  for (const r of cat.rows) {
    if (!r || r[3] !== 0) continue;
    const eid = String(r[2] ?? 0);
    if (out[eid]) continue;
    const il = detectImgLang(r[7]);
    if (!il && !(r[7] && /^0:en\//i.test(String(r[7])))) continue;
    let c = counts.get(eid);
    if (!c) {
      c = { total: 0, langs: {} };
      counts.set(eid, c);
    }
    c.total++;
    const key = il || "EN";
    c.langs[key] = (c.langs[key] || 0) + 1;
  }
  for (const [eid, label] of Object.entries(exp)) {
    if (out[eid]) continue;
    const tl = detectTextLang(label);
    if (tl && tl !== "NON_EN") out[eid] = tl;
  }
  for (const [eid, c] of counts) {
    if (out[eid] || c.total < 2) continue;
    for (const [code, n] of Object.entries(c.langs)) {
      if (ASIAN_LANGS.has(code) && n / c.total >= 0.5) {
        out[eid] = code;
        break;
      }
    }
  }
  return out;
}
function detectRowLang(row, expLabel = "", expLangCode = "") {
  const name = row && row[1] ? String(row[1]) : "";
  const single = row && row[3] === 0;
  if (single && expLangCode) return expLangCode;
  const nameTag = detectTextLang(name);
  if (nameTag) return nameTag;
  if (expLangCode) return expLangCode === "ALL" ? "EU" : expLangCode;
  const imgTag = detectImgLang(row && row[7]);
  if (imgTag) return imgTag;
  const expTag = detectTextLang(expLabel);
  if (expTag) return expTag;
  return "EU";
}
function rowMatchesLangFilter(rowLang, filterLang) {
  if (!filterLang || rowLang === "ALL") return true;
  if (filterLang === "NON_EN") return rowLang !== "EU" && rowLang !== "EN";
  if (ASIAN_LANGS.has(filterLang)) return rowLang === filterLang || rowLang === "NON_EN";
  if (filterLang === "EN") return rowLang === "EU" || rowLang === "EN";
  return rowLang === "EU" || rowLang === filterLang;
}
function normSearchText(s) {
  return String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
}
var IT_EN_PHRASES = [
  // Multi-word product & set phrases
  ["set allenatore fuoriclasse", "elite trainer box"],
  ["allenatore fuoriclasse", "elite trainer box"],
  ["scatola di bustine", "booster box"],
  ["box di bustine", "booster box"],
  ["box bustine", "booster box"],
  ["mazzo precostruito", "preconstructed deck"],
  ["mazzo introduttivo", "starter deck"],
  ["mazzo tematico", "theme deck"],
  ["mazzo campione", "champion deck"],
  ["mini lattina", "mini tin"],
  ["set completo", "complete sets"],
  ["ordini del capo", "boss s orders"],
  ["ricerca accademica", "professor s research"],
  ["caramella rara", "rare candy"],
  ["mega ball", "great ball"],
  // Popular Pokémon IT -> EN set aliases (instant fallback before/alongside expIt)
  ["evoluzioni prismatiche", "prismatic evolutions"],
  ["scintille folgoranti", "surging sparks"],
  ["crepuscolo mascherato", "twilight masquerade"],
  ["evoluzioni a paldea", "paldea evolved"],
  ["voltaggio sfolgorante", "vivid voltage"],
  ["lucentezza siderale", "astral radiance"],
  ["legami inossidabili", "unbroken bonds"],
  ["ossidiana infuocata", "obsidian flames"],
  ["rivali predestinati", "destined rivals"],
  ["scarlatto e violetto", "scarlet violet"],
  ["equilibrio perfetto", "perfect order"],
  ["paradosso temporale", "paradox rift"],
  ["destini splendenti", "shining fates"],
  ["tempesta argentata", "silver tempest"],
  ["gioco di squadra", "team up"],
  ["destini di paldea", "paldean fates"],
  ["evoluzioni eteree", "evolving skies"],
  ["destino sfuggente", "hidden fates"],
  ["segreto fiabesco", "shrouded fable"],
  ["avventure insieme", "journey together"],
  ["sintonia mentale", "unified minds"],
  ["forze temporali", "temporal forces"],
  ["30 anniversario", "30th celebration"],
  ["fragore ribelle", "rebel clash"],
  ["origine perduta", "lost origin"],
  ["corona astrale", "stellar crown"],
  ["astri lucenti", "brilliant stars"],
  ["colpo fusione", "fusion strike"],
  ["regno glaciale", "chilling reign"],
  ["stili di lotta", "battle styles"],
  ["fiamme oscure", "darkness ablaze"],
  ["spada e scudo", "sword shield"],
  ["ascesa eroica", "ascended heroes"],
  ["caos nascente", "chaos rising"],
  ["fulmine nero", "black bolt"],
  ["fuoco bianco", "white flare"],
  ["zenit regale", "crown zenith"],
  ["sole e luna", "sun moon"],
  ["fuoriclasse", "elite trainer box"],
  ["buio pesto", "pitch black"],
  ["gran festa", "celebrations"],
  ["set base", "base set"],
  // Single-word product / language / TCG terms
  ["promozionali", "promo"],
  ["promozionale", "promo"],
  ["raccoglitore", "binder"],
  ["minilattina", "mini tin"],
  ["calendario", "calendar"],
  ["collezioni", "collection"],
  ["collezione", "collection"],
  ["confezioni", "bundle"],
  ["confezione", "bundle"],
  ["giapponese", "japanese"],
  ["pacchetti", "booster"],
  ["pacchetto", "booster"],
  ["valigetta", "chest"],
  ["italiano", "italian"],
  ["italiana", "italian"],
  ["spagnolo", "spanish"],
  ["spagnola", "spanish"],
  ["francese", "french"],
  ["tedesco", "german"],
  ["tedesca", "german"],
  ["coreano", "korean"],
  ["coreana", "korean"],
  ["inglese", "english"],
  ["bustine", "booster"],
  ["bustina", "booster"],
  ["lattine", "tin"],
  ["lattina", "tin"],
  ["scatola", "box"],
  ["energia", "energy"],
  ["monete", "coin"],
  ["moneta", "coin"],
  ["cinese", "chinese"],
  ["buste", "booster"],
  ["busta", "booster"],
  ["mazzi", "deck"],
  ["mazzo", "deck"],
  ["lotti", "lot"],
  ["lotto", "lot"],
  ["etb", "elite trainer box"],
  ["upc", "ultra premium collection"],
  ["sir", "special illustration rare"],
  ["sar", "special illustration rare"],
  ["fa", "full art"],
  ["aa", "alternate art"],
  ["alt art", "alternate art"]
].sort((a, b) => b[0].length - a[0].length);
var IT_EN_RES = IT_EN_PHRASES.map(([it, en]) => [
  new RegExp(`\\b${it.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "g"),
  en
]);
function expandBilingualQuery(q) {
  const rawNorm = normSearchText(q);
  const rawToks = rawNorm ? rawNorm.split(" ") : [];
  let trans = rawNorm;
  if (trans) {
    for (const [re, en] of IT_EN_RES) trans = trans.replace(re, en);
    trans = trans.replace(/\s+/g, " ").trim();
  }
  const transNorm = trans;
  const transToks = transNorm ? transNorm.split(" ") : [];
  return { rawNorm, rawToks, transNorm, transToks };
}
function inferRowCategory(row) {
  if (!row || row[3] === 0) return { id: "inf:single", label: "Single" };
  const name = String(row[1] || "");
  if (/elite\s+trainer\s+box|\betb\b/i.test(name)) return { id: "inf:etb", label: "Elite Trainer Boxes" };
  if (/\bdraft\s+box\b/i.test(name)) return { id: "inf:draft_box", label: "Draft Boxes" };
  if (/\bbooster\s+box\b|\bdisplay\b/i.test(name)) return { id: "inf:booster_box", label: "Booster Box (Display)" };
  if (/\bbooster\b/i.test(name)) return { id: "inf:booster", label: "Booster" };
  if (/\bblister\b|\bchecklane\b|\b[23]-?pack\b/i.test(name)) return { id: "inf:blister", label: "Blisters" };
  if (/\btins?\b/i.test(name)) return { id: "inf:tin", label: "Tins" };
  if (/\btrainer\s+kit\b/i.test(name)) return { id: "inf:trainer_kit", label: "Trainer Kits" };
  if (/\bdeck\b/i.test(name)) return { id: "inf:deck", label: "Decks" };
  if (/\bpromo\b/i.test(name)) return { id: "inf:promo", label: "Promo Products" };
  if (/\bcoins?\b/i.test(name)) return { id: "inf:coin", label: "Coins" };
  if (/\blots?\b/i.test(name)) return { id: "inf:lot", label: "Lots" };
  if (/\bbox\b|\bcollection\b|\bbundle\b|\bchest\b|\bset\b/i.test(name)) return { id: "inf:box_set", label: "Box Sets" };
  return { id: "inf:other_sealed", label: "Other sealed" };
}
function rowCategoryInfo(row, cat) {
  const cid = row && row[8];
  if (cat && cat.cats && cid && cat.cats[cid]) {
    return { id: `cat:${cid}`, label: cat.cats[cid] };
  }
  return inferRowCategory(row);
}
function rowCategoryLabel(row, cat) {
  return rowCategoryInfo(row, cat).label;
}
function isPromoRow(row, cat) {
  if (!row) return false;
  const label = rowCategoryLabel(row, cat);
  if (/\bpromo\b/i.test(label)) return true;
  const expLabel = cat && cat.exp && cat.exp[row[2]] || "";
  if (/\bpromo/i.test(expLabel)) return true;
  const name = String(row[1] || "");
  return /\bpromo\b|\(p-\d+\)|\b(?:svp|swshp|smp|xyp|bwp)\b/i.test(name);
}
function rowMatchesKind(row, kind, cat) {
  if (!kind || kind === "all") return true;
  if (!row) return false;
  if (kind === "single") return row[3] === 0;
  if (kind === "sealed") return row[3] === 1;
  if (kind === "promo") return isPromoRow(row, cat);
  return rowCategoryInfo(row, cat).id === kind;
}
function rowParts(row) {
  const full = String(row && row[1] || "").replace(/"{2,}/g, '"');
  const attacks = (full.match(/\[([^\]]*)\]/) || [])[1] || "";
  const noAttacks = full.replace(/\s*\[[^\]]*\]/g, "").trim();
  if (row && row[3] === 1) return { title: noAttacks || full, number: "", detail: "", attacks: "" };
  const tags = [...noAttacks.matchAll(/\(([^)]*)\)/g)].map((m) => m[1]);
  const title = noAttacks.replace(/\s*\([^)]*\)/g, "").trim() || full;
  let number = "";
  const detail = [];
  for (const part of tags.join(" \xB7 ").split(" \xB7 ").map((x) => x.trim()).filter(Boolean)) {
    if (!number && /^#?[A-Za-z]{0,5}\d{0,3}(?:-[A-Za-z]{0,3}\d{1,4}\w?|\d+\w{0,2}\*?)$/.test(part)) number = part.replace(/^#/, "");
    else if (part.replace(/^#/, "").toLowerCase() !== number.toLowerCase()) detail.push(part.replace(/^#/, ""));
  }
  return { title, number, detail: detail.join(" \xB7 "), attacks: /^fusion world$/i.test(attacks) ? "" : attacks.replace(/\s*\|\s*/g, ", ") };
}
function buildRowHay(row, cat) {
  if (!row) return "";
  const eid = row[2];
  const p = rowParts(row);
  const at2 = (k) => cat && cat[k] && cat[k][eid] || "";
  const sealed = row[3] === 1;
  const extra = sealed && /\b(?:booster\s+box|display)\b/i.test(p.title) ? "booster box display" : "";
  const code = String(at2("expCode") || "").replace(/-/g, "");
  const zones = [
    `${p.title} ${row[9] || ""}`,
    `${p.number} ${p.detail}`,
    `${at2("exp")} ${at2("expIt")} ${at2("expCode")} ${code}`,
    `${rowCategoryLabel(row, cat)} ${extra} ${p.attacks}`
  ];
  return zones.map((z) => ` ${normSearchText(z)} `).join("~");
}
function prepareCatalog(cat) {
  if (!cat || !Array.isArray(cat.rows)) return cat;
  cat.hay = cat.rows.map((r) => buildRowHay(r, cat));
  cat.byId = new Map(cat.rows.map((r) => [+r[0], r]));
  return cat;
}
var SEALED_WORD = /\b(?:box|booster|display|pack|bundle|tin|case|deck|collection|blister|etb|trainer box|starter|set)\b/;
var CODE_GAMES = /* @__PURE__ */ new Set(["onepiece", "dragonball"]);
var bareNumber = (x) => String(x).replace(/^([a-z]*)0+(?=\d)/, "$1");
function readQuery(q, game = "") {
  let s = ` ${String(q || "").toLowerCase()} `;
  let total = 0;
  s = s.replace(/(^|\s)#?([a-z]{0,4}\d{1,4}[a-z]?)\s*\/\s*([a-z]{0,4})(\d{1,4})(?=\s)/i, (m, sp, num2, pre, tot) => {
    if (!pre) total = +tot;
    return `${sp}#${num2} `;
  });
  if (!game || CODE_GAMES.has(game)) {
    s = s.replace(/\b(op|eb|st|prb|fb|fs|sb|bt|tb|db|sd|ex|p)[-\s]?(\d{2})[-\s]?(\d{3})(?=\D)/g, "$1$2 #$3").replace(/\b(op|eb|st|prb|fb|fs|sb|bt|tb)[-\s](\d{2})(?=\D)/g, "$1$2");
  }
  const numbers = /* @__PURE__ */ new Set();
  s = s.replace(/#\s*([a-z]{0,5}\d{1,4}[a-z]?)/g, (m, n) => {
    numbers.add(bareNumber(n));
    return ` ${n} `;
  });
  return { text: s.trim(), numbers, total };
}
var hasDigit = (x) => /\d/.test(x);
function fits(zone, tk, inName) {
  if (hasDigit(tk)) {
    if (zone.includes(` ${tk} `)) return 1;
    if (inName) return 0;
    const want = bareNumber(tk);
    for (const w of zone.split(" ")) if (w && hasDigit(w) && bareNumber(w) === want) return 1;
    if (/^\d+$/.test(tk)) return new RegExp(` (?:0*${want}[a-z]{1,2}|[a-z]{1,5}0*${want}) `).test(zone) ? 0.6 : 0;
    return /^[a-z]/.test(tk) && zone.includes(` ${tk}`) ? 0.4 : 0;
  }
  if (zone.includes(` ${tk} `)) return 1;
  if (zone.includes(` ${tk}`)) return 0.55;
  return tk.length >= 4 && zone.includes(tk) ? 0.2 : 0;
}
var ZONE_WORTH = [1, 0.8, 0.7, 0.35];
function scoreRow(hay, toks) {
  for (const tk of toks) if (!hay.includes(hasDigit(tk) ? tk.replace(/^[a-z]*0*(?=\d)/, "") : tk)) return -1;
  const zones = hay.split("~");
  let sum = 0, nameHits = 0;
  for (const tk of toks) {
    let best = 0;
    for (let z = 0; z < zones.length; z++) {
      const f = fits(zones[z], tk, z === 0);
      if (z === 0 && f === 1) nameHits++;
      best = Math.max(best, f * ZONE_WORTH[z]);
    }
    if (!best) return -1;
    sum += best;
  }
  const words = zones[0].trim().split(" ").length;
  return 100 * (sum / toks.length) + 40 * Math.min(1, nameHits / words);
}
function near(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1) || a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
  return a.length < b.length ? a.slice(i) === b.slice(i + 1) : a.slice(i + 1) === b.slice(i);
}
var vocabOf = /* @__PURE__ */ new WeakMap();
function correct(cat, toks) {
  if (!vocabOf.has(cat)) {
    const v = /* @__PURE__ */ new Map();
    const hay = cat.hay || cat.rows.map((r) => buildRowHay(r, cat));
    for (const h of hay) for (const w of h.split("~").slice(0, 3).join(" ").split(" ")) if (w.length >= 4 && !hasDigit(w)) v.set(w, (v.get(w) || 0) + 1);
    vocabOf.set(cat, v);
  }
  const vocab = vocabOf.get(cat);
  let changed = false;
  const out = toks.map((tk) => {
    if (tk.length < 4 || hasDigit(tk) || vocab.has(tk)) return tk;
    let best = "", n = 0;
    for (const [w, c] of vocab) if (c > n && w[0] === tk[0] && near(tk, w)) {
      best = w;
      n = c;
    }
    if (best) changed = true;
    return best || tk;
  });
  return changed ? out : null;
}
function filterCatalog(cat, { q = "", kind = "all", expId = "", lang: lang2 = "", sort = "relevance", foilOnly = false, limit = 80 } = {}) {
  const expLangs = inferExpLangs(cat);
  if (!cat || !Array.isArray(cat.rows)) return { rows: [], total: 0, expLangs, corrected: "" };
  const read = readQuery(q, cat.game);
  const { rawToks, transNorm, rawNorm, transToks } = expandBilingualQuery(read.text);
  const hasFilter = rawToks.length > 0 || expId !== "" && expId !== "all" || !!lang2 || foilOnly || kind !== "all";
  if (!hasFilter) return { rows: [], total: 0, expLangs, corrected: "" };
  const exp = cat.exp || {}, totals2 = cat.expTotal || {};
  const expFilter = expId && expId !== "all" ? String(expId) : "";
  const wantsSealed = SEALED_WORD.test(` ${rawNorm} ${transNorm} `);
  const run2 = (ways2) => {
    const hits2 = [];
    for (let i = 0; i < cat.rows.length; i++) {
      const r = cat.rows[i];
      if (!r) continue;
      if (!rowMatchesKind(r, kind, cat)) continue;
      const eid = String(r[2] ?? 0);
      if (expFilter && eid !== expFilter) continue;
      if (foilOnly && !(r[6] != null && r[6] > 0)) continue;
      if (lang2 && !rowMatchesLangFilter(detectRowLang(r, exp[eid] || "", expLangs[eid] || ""), lang2)) continue;
      let s = 0;
      if (ways2.length) {
        const hay = cat.hay && cat.hay[i] || buildRowHay(r, cat);
        s = Math.max(...ways2.map((toks) => scoreRow(hay, toks)));
        if (s < 0) continue;
        if (read.numbers.size) {
          const own = hay.split("~")[1].split(" ").map(bareNumber);
          if (![...read.numbers].every((n) => own.some((w) => w === n || /^\d+$/.test(n) && w.replace(/[a-z]+$/, "") === n))) continue;
        }
        if (read.total && +totals2[eid] === read.total) s += 200;
        if (!exp[eid]) s -= 15;
        if (r[3] === 1 && !wantsSealed) s -= 12;
      }
      hits2.push([s, r]);
    }
    return read.total && hits2.some((h) => h[0] >= 200) ? hits2.filter((h) => h[0] >= 200) : hits2;
  };
  const ways = rawToks.length ? transNorm !== rawNorm && transToks.length ? [rawToks, transToks] : [rawToks] : [];
  let hits = run2(ways), corrected = "", loose = false;
  if (!hits.length && rawToks.length) {
    const fixed = correct(cat, transToks.length ? transToks : rawToks);
    if (fixed) {
      hits = run2([fixed]);
      if (hits.length) corrected = fixed.join(" ");
    }
    const words = rawToks.filter((x) => !hasDigit(x));
    if (!hits.length && words.some((w) => w.length >= 3) && words.length < rawToks.length) {
      read.numbers.clear();
      read.total = 0;
      hits = run2([words]);
      loose = hits.length > 0;
    }
  }
  const priceOf = (r) => foilOnly && r[6] ? r[6] : r[4] ?? r[6] ?? r[5] ?? null;
  const byName = (a, b) => String(a[1][1]).localeCompare(String(b[1][1]));
  if (sort === "price_desc") hits.sort((a, b) => (priceOf(b[1]) ?? -1) - (priceOf(a[1]) ?? -1) || byName(a, b));
  else if (sort === "price_asc") hits.sort((a, b) => (priceOf(a[1]) ?? 1e12) - (priceOf(b[1]) ?? 1e12) || byName(a, b));
  else if (sort === "name") hits.sort(byName);
  else hits.sort((a, b) => Math.round(b[0]) - Math.round(a[0]) || (priceOf(b[1]) || 0) - (priceOf(a[1]) || 0) || b[1][0] - a[1][0]);
  return { rows: hits.slice(0, limit).map((h) => h[1]), total: hits.length, expLangs, corrected, loose };
}
var MIXED_SET = "Promos and special products";
var setOf = (row, cat) => {
  const x = cat && cat.exp && cat.exp[row[2]] || "";
  return x === MIXED_SET ? "" : x;
};
function pageOf(p, market2) {
  if (!p || !p.cm || !p.cm.id) return { page: "", sure: false };
  const known = market2 && market2.page && market2.page[`${p.game}:${p.cm.id}`] || p.cm.lang;
  if (known) return { page: known, sure: true };
  const u = p.img && p.img.u || "", hint = /\/ja\//i.test(u) ? "0:ja/" : /\/zh-/i.test(u) ? "0:zh-tw/" : /\/ko\//i.test(u) ? "0:ko/" : "";
  return { page: detectRowLang([p.cm.id, p.name || "", 0, p.kind === "sealed" ? 1 : 0, null, null, null, hint], p.set || "", ""), sure: false };
}
var MOSTLY_ENGLISH = /* @__PURE__ */ new Set(["onepiece", "dragonball", "riftbound", "cyberpunk"]);
function priceFit(page, lang2, game = "") {
  if (!page) return "";
  const many = page === "EU" ? "west" : page === "NON_EN" ? "asia" : page === "ALL" ? "all" : "";
  if (!lang2) return many ? "unset" : "exact";
  if (page === lang2) return "exact";
  if (!many || !rowMatchesLangFilter(page, lang2)) return "other";
  return page === "EU" && lang2 === "EN" && MOSTLY_ENGLISH.has(game) ? "near" : many;
}
function askIn(entry, lang2, foil) {
  const all = (entry || []).slice(2), f = foil ? 1 : 0, both = new Set(all.map((l) => l[1])).size > 1;
  const x = all.find((l) => l[0] === lang2 && (!both || l[1] === f));
  return x ? [x[2], x[3]] : null;
}
var JP_GAMES = ["onepiece", "dragonball"];
function cheapestIsJapanese(entry, foil, game) {
  const jp = askIn(entry, "JP", foil), en = askIn(entry, "EN", foil);
  if (!JP_GAMES.includes(game) || !jp || !en || !(jp[0] > 0) || !(en[0] > 0)) return 0;
  const same3 = jp[0] <= en[0];
  return game === "onepiece" ? same3 ? 2 : jp[0] <= en[0] * 1.3 ? 1 : 0 : same3 ? 1 : 0;
}

// src/core/money.js
var r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
var round2 = r2;
function orderTotals(o) {
  const items = (o.lines || []).reduce((s, l) => s + (l.state === "cancelled" ? 0 : (+l.qty || 0) * (+l.unit || 0)), 0);
  const shipping = +o.shipping || 0, fees = +o.fees || 0, discount = +o.discount || 0;
  return { items: r2(items), shipping, fees, discount, total: r2(items + shipping + fees - discount) };
}
function splitAmount(total, weights) {
  const ids = Object.keys(weights).filter((k) => weights[k] > 0);
  const out = {};
  if (!ids.length) return out;
  const sum = ids.reduce((s, k) => s + weights[k], 0);
  const cents2 = Math.round(total * 100);
  let used = 0;
  const parts = ids.map((k) => {
    const exact = cents2 * weights[k] / sum;
    const fl = Math.floor(exact);
    used += fl;
    return { k, fl, rem: exact - fl };
  });
  parts.sort((a, b) => b.rem - a.rem || (a.k < b.k ? -1 : 1));
  let left = cents2 - used;
  for (const p of parts) {
    out[p.k] = (p.fl + (left > 0 ? 1 : 0)) / 100;
    if (left > 0) left--;
  }
  return out;
}
function shareFractions(split, fallbackIds = []) {
  const parts = split && split.parts ? split.parts : {};
  let ids = Object.keys(parts).filter((k) => +parts[k] > 0);
  const w = {};
  if (!ids.length) ids = fallbackIds;
  if (!ids.length) return w;
  if (!split || split.mode === "equal" || !Object.keys(parts).length) {
    for (const k of ids) w[k] = 1 / ids.length;
    return w;
  }
  const sum = ids.reduce((s, k) => s + +parts[k], 0);
  for (const k of ids) w[k] = +parts[k] / sum;
  return w;
}
function orderShares(o, memberIds = []) {
  const { total } = orderTotals(o);
  const split = o.split || { mode: "equal", parts: {} };
  const parts = split.parts || {};
  if (split.mode === "amounts") {
    const out = {};
    let sum = 0;
    for (const k of Object.keys(parts)) if (+parts[k] > 0) {
      out[k] = r2(+parts[k]);
      sum += out[k];
    }
    const diff = r2(total - sum);
    if (Math.abs(diff) >= 0.01 && o.payer) out[o.payer] = r2((out[o.payer] || 0) + diff);
    return out;
  }
  const fr = shareFractions(split, memberIds.length ? memberIds : o.payer ? [o.payer] : []);
  return splitAmount(total, fr);
}
function saleNet(s) {
  return r2((+s.qty || 0) * (+s.unit || 0) - (+s.fees || 0) - (+s.ship || 0));
}
function liveOrders(state) {
  const pmap = state.products || {};
  return list(state, "orders").map((o) => {
    const lines = (o.lines || []).filter((l) => l && (l.pid ? !(pmap[l.pid] && pmap[l.pid].del) : !!l.name));
    return lines.length === (o.lines || []).length ? o : { ...o, lines };
  }).filter((o) => (o.lines || []).length > 0);
}
function isPulledFromBox(state, o) {
  if (!o || !o.sourceOpenId) return false;
  const sale = state && state.sales ? state.sales[o.sourceOpenId] : null;
  return !!(sale && !sale.del && sale.type === "opened" && !sale.converted);
}
var isUnpaidOrder = (o) => !!o && !o.direct && !o.payer;
function isCountedElsewhere(state, o) {
  if (!o) return true;
  if (o.isConversion || isPulledFromBox(state, o)) return true;
  if (!o.fromOrder) return false;
  const src = state.orders ? state.orders[o.fromOrder.orderId] : null;
  return !!(src && !src.del);
}
function lineMeta(state, order, line) {
  const p = line && line.pid && state.products ? state.products[line.pid] : null;
  if (p && !p.del) return { game: p.game || "other", kind: p.kind || "other" };
  return { game: line && line.game || order && order.game || "other", kind: line && line.kind || order && order.kind || "other" };
}
function orderLineAmounts(order) {
  const lines = (order && order.lines ? order.lines : []).filter((l) => l && l.state !== "cancelled");
  const { items, total } = orderTotals(order);
  if (!lines.length) return [];
  const out = [];
  let used = 0;
  const qtySum = lines.reduce((s, l) => s + (+l.qty || 0), 0);
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const base = (+l.qty || 0) * (+l.unit || 0);
    let amt;
    if (i === lines.length - 1) amt = r2(total - used);
    else if (items > 0) amt = r2(total * (base / items));
    else amt = qtySum > 0 ? r2(total * ((+l.qty || 0) / qtySum)) : 0;
    used = r2(used + amt);
    out.push({ line: l, amount: amt });
  }
  return out;
}
function gradingTotal(g) {
  return r2((+g?.fee || 0) + (+g?.shipping || 0));
}
function gradingShares(g, memberIds = []) {
  const tot = gradingTotal(g);
  const split = g && g.split || { mode: "equal", parts: {} };
  const parts = split.parts || {};
  if (split.mode === "amounts") {
    const out = {};
    let sum = 0;
    for (const k of Object.keys(parts)) if (+parts[k] > 0) {
      out[k] = r2(+parts[k]);
      sum += out[k];
    }
    const diff = r2(tot - sum);
    if (Math.abs(diff) >= 0.01 && g.payer) out[g.payer] = r2((out[g.payer] || 0) + diff);
    return out;
  }
  const fr = shareFractions(split, memberIds.length ? memberIds : g && g.payer ? [g.payer] : []);
  return splitAmount(tot, fr);
}
function tradeShares(tr, memberIds = []) {
  const amt = r2(+tr?.cashAmount || 0);
  if (!amt) return {};
  const split = tr && tr.cashSplit || { mode: "equal", parts: {} };
  const parts = split.parts || {};
  if (split.mode === "amounts") {
    const out = {};
    let sum = 0;
    for (const k of Object.keys(parts)) if (+parts[k] > 0) {
      out[k] = r2(+parts[k]);
      sum += out[k];
    }
    const diff = r2(amt - sum);
    if (Math.abs(diff) >= 0.01 && tr.cashMember) out[tr.cashMember] = r2((out[tr.cashMember] || 0) + diff);
    return out;
  }
  const fr = shareFractions(split, memberIds.length ? memberIds : tr && tr.cashMember ? [tr.cashMember] : []);
  return splitAmount(amt, fr);
}
function balances(state) {
  const ids = list(state, "members").map((m) => m.id);
  const net = {};
  for (const id of ids) net[id] = 0;
  const add = (id, v) => {
    if (id) net[id] = (net[id] || 0) + v;
  };
  for (const o of liveOrders(state)) {
    if (isCountedElsewhere(state, o)) continue;
    const { total } = orderTotals(o);
    if (!o.payer || total === 0) continue;
    add(o.payer, total);
    const sh = orderShares(o, ids);
    for (const k of Object.keys(sh)) add(k, -sh[k]);
  }
  for (const g of list(state, "gradings")) {
    if (g.status === "cancelled") continue;
    const tot = gradingTotal(g);
    if (!g.payer || tot <= 0) continue;
    add(g.payer, tot);
    const sh = gradingShares(g, ids);
    for (const k of Object.keys(sh)) add(k, -sh[k]);
  }
  for (const tr of list(state, "trades")) {
    const amt = r2(+tr.cashAmount || 0);
    if (!tr.cashMember || amt <= 0) continue;
    const sh = tradeShares(tr, ids);
    if (tr.cashDir === "paid") {
      add(tr.cashMember, amt);
      for (const k of Object.keys(sh)) add(k, -sh[k]);
    } else if (tr.cashDir === "received") {
      add(tr.cashMember, -amt);
      for (const k of Object.keys(sh)) add(k, sh[k]);
    }
  }
  for (const p of list(state, "payments")) {
    add(p.from, +p.amount || 0);
    add(p.to, -(+p.amount || 0));
  }
  for (const s of list(state, "sales")) {
    if (s.type && s.type !== "sold") continue;
    const n = saleNet(s);
    if (!s.receiver || n === 0) continue;
    add(s.receiver, -n);
    const sh = splitAmount(n, s.shares || {});
    for (const k of Object.keys(sh)) add(k, sh[k]);
  }
  for (const k of Object.keys(net)) net[k] = r2(net[k]);
  return net;
}
function settleUp(net) {
  const debt = [], cred = [];
  for (const [id, v] of Object.entries(net)) {
    if (v <= -0.01) debt.push({ id, v: -v });
    else if (v >= 0.01) cred.push({ id, v });
  }
  debt.sort((a, b) => b.v - a.v);
  cred.sort((a, b) => b.v - a.v);
  const out = [];
  let i = 0, j = 0;
  while (i < debt.length && j < cred.length) {
    const amt = r2(Math.min(debt[i].v, cred[j].v));
    if (amt >= 0.01) out.push({ from: debt[i].id, to: cred[j].id, amount: amt });
    debt[i].v = r2(debt[i].v - amt);
    cred[j].v = r2(cred[j].v - amt);
    if (debt[i].v < 0.01) i++;
    if (cred[j].v < 0.01) j++;
  }
  return out;
}
function moneyMovements(state, filters = {}, today2 = /* @__PURE__ */ new Date()) {
  const { cat = "all", game = "all", kind = "all", member = "all", period = "all" } = filters || {};
  const ids = list(state, "members").map((m) => m.id);
  const todayIso = isoDate(today2);
  const cut30 = addDays(todayIso, -29);
  const d0 = new Date(today2.getFullYear(), today2.getMonth(), 1);
  const sixKeys = /* @__PURE__ */ new Set();
  for (let i = 5; i >= 0; i--) {
    const x = new Date(d0.getFullYear(), d0.getMonth() - i, 1);
    sixKeys.add(`${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}`);
  }
  const inPeriod = (dateStr) => {
    const ds = String(dateStr || "");
    if (period === "30d") return ds >= cut30;
    if (period === "6m") return sixKeys.has(ds.slice(0, 7));
    if (period === "year") return ds.slice(0, 4) === String(today2.getFullYear());
    return true;
  };
  const allRows = [];
  let purchases = 0, orders = 0, grading = 0, tradePaid = 0, tradeReceived = 0, sales = 0, payments = 0;
  let memberPurchases = 0, memberOrders = 0, memberGrading = 0, memberTradePaid = 0, memberTradeReceived = 0, memberSales = 0;
  for (const o of liveOrders(state)) {
    if (isCountedElsewhere(state, o) || !inPeriod(o.date)) continue;
    const unpaid = isUnpaidOrder(o);
    const sh = orderShares(o, ids);
    if (member !== "all" && o.payer !== member && !((sh[member] || 0) > 0)) continue;
    let amt = 0;
    const titles2 = [];
    for (const { line, amount: amount2 } of orderLineAmounts(o)) {
      if (!amount2 && line.unit === void 0) continue;
      const meta = lineMeta(state, o, line);
      if (game !== "all" && meta.game !== game) continue;
      if (kind !== "all" && meta.kind !== kind) continue;
      amt = r2(amt + amount2);
      const prod = line.pid && state.products && !state.products[line.pid]?.del ? state.products[line.pid] : null;
      const nm = line.name || (prod ? prod.name : "");
      titles2.push(`${+line.qty || 1}\xD7 ${nm || o.shop || "Order"}`);
    }
    if (!amt) continue;
    const ordTot = orderTotals(o).total;
    const shareAmt = member !== "all" ? ordTot > 0 ? r2(r2(sh[member] || 0) * (amt / ordTot)) : 0 : null;
    const c = o.direct ? "purchases" : "orders";
    if (unpaid) {
    } else if (o.direct) {
      purchases = r2(purchases + amt);
      if (shareAmt != null) memberPurchases = r2(memberPurchases + shareAmt);
    } else {
      orders = r2(orders + amt);
      if (shareAmt != null) memberOrders = r2(memberOrders + shareAmt);
    }
    const firstPid = o.direct && o.lines && o.lines[0] ? o.lines[0].pid : "";
    allRows.push({
      cat: c,
      isExpense: !unpaid,
      ...unpaid ? { unpaid: true } : {},
      id: o.id,
      date: o.date || "",
      title: titles2.join(", ") || o.shop || "Order",
      shop: o.shop || "",
      payer: o.payer || "",
      amount: amt,
      ...shareAmt != null ? { memberShare: shareAmt } : {},
      signed: unpaid ? 0 : -amt,
      link: firstPid ? `#product-${firstPid}` : o.direct ? "" : `#order-${o.id}`
    });
  }
  for (const g of list(state, "gradings")) {
    if (g.status === "cancelled" || !inPeriod(g.sentDate)) continue;
    const tot = gradingTotal(g);
    if (!tot) continue;
    const prod = g.pid && state.products && !state.products[g.pid]?.del ? state.products[g.pid] : null;
    const pg = prod && prod.game || "other";
    if (game !== "all" && pg !== game) continue;
    if (kind !== "all" && kind !== "graded") continue;
    const sh = gradingShares(g, ids);
    if (member !== "all" && g.payer !== member && !((sh[member] || 0) > 0)) continue;
    const shareAmt = member !== "all" ? r2(sh[member] || 0) : null;
    grading = r2(grading + tot);
    if (shareAmt != null) memberGrading = r2(memberGrading + shareAmt);
    const pidLink = [g.gradedPid, g.pid].find((x) => x && state.products && state.products[x] && !state.products[x].del);
    allRows.push({
      cat: "grading",
      isExpense: true,
      id: g.id,
      date: g.sentDate || "",
      title: `${g.co || "PSA"} \xB7 ${+g.qty || 1}\xD7 ${prod && prod.name || g.name || "Item"}`,
      payer: g.payer || "",
      amount: tot,
      ...shareAmt != null ? { memberShare: shareAmt } : {},
      signed: -tot,
      link: pidLink ? `#product-${pidLink}` : ""
    });
  }
  for (const tr of list(state, "trades")) {
    if (!inPeriod(tr.date)) continue;
    const amt = r2(+tr.cashAmount || 0);
    if (!amt || tr.cashDir !== "paid" && tr.cashDir !== "received") continue;
    const first2 = tr.got && tr.got[0] || tr.gave && tr.gave[0] || null;
    const prod = first2 && first2.pid && state.products && !state.products[first2.pid]?.del ? state.products[first2.pid] : null;
    if (game !== "all" && (prod && prod.game || "other") !== game) continue;
    if (kind !== "all" && (prod && prod.kind || "other") !== kind) continue;
    const sh = tradeShares(tr, ids);
    if (member !== "all" && tr.cashMember !== member && !((sh[member] || 0) > 0)) continue;
    const isExp = tr.cashDir === "paid";
    const shareAmt = member !== "all" ? r2(sh[member] || 0) : null;
    if (isExp) {
      tradePaid = r2(tradePaid + amt);
      if (shareAmt != null) memberTradePaid = r2(memberTradePaid + shareAmt);
    } else {
      tradeReceived = r2(tradeReceived + amt);
      if (shareAmt != null) memberTradeReceived = r2(memberTradeReceived + shareAmt);
    }
    allRows.push({
      cat: "trades",
      isExpense: isExp,
      id: tr.id,
      date: tr.date || "",
      title: tr.counterparty || "Trade",
      payer: isExp ? tr.cashMember || "" : "",
      receiver: !isExp ? tr.cashMember || "" : "",
      cashDir: tr.cashDir,
      amount: amt,
      ...shareAmt != null ? { memberShare: shareAmt } : {},
      signed: isExp ? -amt : amt,
      link: prod ? `#product-${first2.pid}` : ""
    });
  }
  for (const s of list(state, "sales")) {
    if (s.type && s.type !== "sold" || !inPeriod(s.date)) continue;
    const prod = s.pid && state.products && !state.products[s.pid]?.del ? state.products[s.pid] : null;
    const g = prod && prod.game || s.game || "other", k = prod && prod.kind || s.kind || "other";
    if (game !== "all" && g !== game) continue;
    if (kind !== "all" && k !== kind) continue;
    if (member !== "all" && s.receiver !== member && !(s.shares && s.shares[member] > 0)) continue;
    const amt = saleNet(s);
    if (!amt) continue;
    const shareAmt = member !== "all" ? r2(splitAmount(amt, s.shares || {})[member] || 0) : null;
    sales = r2(sales + amt);
    if (shareAmt != null) memberSales = r2(memberSales + shareAmt);
    allRows.push({
      cat: "sales",
      isExpense: false,
      id: s.id,
      pid: s.pid,
      date: s.date || "",
      title: `${+s.qty || 1}\xD7 ${prod && prod.name || s.name || "Item"}`,
      receiver: s.receiver || "",
      platform: s.platform || "",
      amount: amt,
      ...shareAmt != null ? { memberShare: shareAmt } : {},
      signed: amt,
      link: prod ? `#product-${s.pid}` : "",
      delColl: "sales"
    });
  }
  const allowPayments = game === "all" && kind === "all" || cat === "payments";
  if (allowPayments) {
    for (const p of list(state, "payments")) {
      if (!inPeriod(p.date)) continue;
      if (member !== "all" && p.from !== member && p.to !== member) continue;
      const amt = r2(+p.amount || 0);
      if (!amt) continue;
      payments = r2(payments + amt);
      allRows.push({
        cat: "payments",
        isExpense: false,
        id: p.id,
        date: p.date || "",
        title: "",
        from: p.from,
        to: p.to,
        method: p.method || "",
        orderId: p.orderId || "",
        note: p.note || "",
        amount: amt,
        signed: 0,
        delColl: "payments"
      });
    }
  }
  allRows.sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : 0);
  const rows2 = allRows.filter((r) => cat === "all" ? true : cat === "expenses" ? r.isExpense : r.cat === cat);
  const expenses = r2(purchases + orders + grading + tradePaid);
  const net = r2(sales + tradeReceived - expenses);
  const memberExpenses = member !== "all" ? r2(memberPurchases + memberOrders + memberGrading + memberTradePaid) : expenses;
  const memberSalesTot = member !== "all" ? memberSales : sales;
  const memberTradeRecTot = member !== "all" ? memberTradeReceived : tradeReceived;
  const memberNet = r2(memberSalesTot + memberTradeRecTot - memberExpenses);
  return {
    rows: rows2,
    totals: {
      purchases,
      orders,
      grading,
      tradePaid,
      tradeReceived,
      expenses,
      sales,
      payments,
      net,
      memberExpenses,
      memberSales: memberSalesTot,
      memberTradeReceived: memberTradeRecTot,
      memberNet
    }
  };
}

// src/core/analytics.js
function priceAt(series, date) {
  if (!series || !series.length) return null;
  let lo = 0, hi = series.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = lo + hi >> 1;
    if (series[mid].d <= date) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans < 0 ? null : series[ans].v;
}
function startPrice(b, date) {
  const s = b && b.series || [];
  if (!s.length) return null;
  const at2 = priceAt(s, date), old = b.earlier || [];
  if (at2 != null || !old.length) return at2 ?? s[0].v;
  const then = priceAt(old, date) ?? old[0].v, joined = priceAt(old, s[0].d);
  return then > 0 && joined > 0 ? s[0].v * then / joined : s[0].v;
}
function daily(series, from, to) {
  const out = [];
  if (!series || !series.length) return out;
  let i = 0, last = null;
  for (let d = from; d <= to; d = addDays(d, 1)) {
    while (i < series.length && series[i].d <= d) {
      last = series[i].v;
      i++;
    }
    out.push({ d, v: last });
  }
  return out;
}
var mean = (a) => a.length ? a.reduce((s, x) => s + x, 0) / a.length : null;
var median = (a) => {
  if (!a.length) return null;
  const b = [...a].sort((x, y) => x - y), m = b.length >> 1;
  return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2;
};
var stdev = (a) => {
  if (a.length < 2) return null;
  const m = mean(a);
  return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1));
};
function sma(values, n) {
  const out = [];
  let sum = 0, cnt = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v != null) {
      sum += v;
      cnt++;
    }
    if (i >= n) {
      const o = values[i - n];
      if (o != null) {
        sum -= o;
        cnt--;
      }
    }
    out.push(cnt >= Math.min(n, 3) && v != null ? sum / cnt : null);
  }
  return out;
}
var pct = (now, then) => now != null && then ? (now - then) / then * 100 : null;
function lineLang(state, o, l) {
  if (l.lang || !isPulledFromBox(state, o)) return l.lang || "";
  const box = get(state, "products", state.sales[o.sourceOpenId].pid);
  if (!box || box.lang) return box ? box.lang : "";
  const langs = new Set(list(state, "orders").flatMap((x) => (x.lines || []).filter((y) => y && y.pid === box.id && y.state !== "cancelled" && y.lang).map((y) => y.lang)));
  return langs.size === 1 ? [...langs][0] : "";
}
function langsByProduct(state) {
  const out = /* @__PURE__ */ new Map();
  for (const o of list(state, "orders")) for (const l of o.lines || []) {
    if (!l || l.state === "cancelled" || !l.pid) continue;
    const lang2 = lineLang(state, o, l);
    if (!lang2) continue;
    if (!out.has(l.pid)) out.set(l.pid, /* @__PURE__ */ new Set());
    out.get(l.pid).add(lang2);
  }
  return out;
}
function effectiveProductLang(p, lots = []) {
  if (p && p.lang) return p.lang;
  const active = (lots || []).filter((l) => l && l.left > 0 && l.lang);
  if (!active.length) return "";
  const uniq = [...new Set(active.map((l) => l.lang))];
  return uniq.length === 1 ? uniq[0] : "";
}
var HALF = 0.5;
function lowIsOdd(mk) {
  if (!mk || !Array.isArray(mk.l) || !Array.isArray(mk.t)) return false;
  const x = [];
  for (let i = mk.l.length - 1; i >= 0 && x.length < 7; i--) if (mk.l[i] > 0 && mk.t[i] > 0) x.push(mk.l[i] / mk.t[i]);
  return x.length > 0 && x.sort((a, b) => a - b)[x.length >> 1] < HALF;
}
var LANG_DAYS = 7;
var USUAL_SHARES = { EX: 0.85, GD: 0.7, LP: 0.55, PL: 0.4, PO: 0.25 };
function sharesFor(game, market2) {
  const seen = market2 && market2.cond && market2.cond[game] || {}, all = Object.keys(USUAL_SHARES), out = {};
  all.forEach((c, i) => {
    const worse = all.slice(i + 1).find((x) => seen[x]);
    out[c] = seen[c] || Math.max(worse ? seen[worse] : 0, USUAL_SHARES[c]);
  });
  all.forEach((c, i) => {
    if (i) out[c] = Math.min(out[c], out[all[i - 1]]);
  });
  return out;
}
var worth = (b, condition) => b && b.cond && b.cond[condition || b.pcond] || 1;
function buildBook(state, market2, basis = "trend") {
  const book2 = /* @__PURE__ */ new Map();
  const manualBy = {};
  for (const m of list(state, "manual")) (manualBy[m.pid] ||= []).push({ d: m.date, v: +m.price });
  const lotLangsByPid = langsByProduct(state);
  const readSeries = (mk, low = basis === "low") => {
    const out = [];
    if (!mk || !market2 || !Array.isArray(market2.d)) return out;
    const main2 = low ? mk.l : mk.t, alt = mk.t;
    for (let i = 0; i < market2.d.length; i++) {
      const v = main2 && main2[i] != null ? main2[i] : alt ? alt[i] : null;
      if (v != null) out.push({ d: market2.d[i], v });
    }
    return out;
  };
  for (const p of list(state, "products")) {
    const baseKey = cmKey(p);
    const lset = lotLangsByPid.get(p.id);
    const pLang = p.lang || (lset && lset.size === 1 ? [...lset][0] : "");
    const langKey = pLang ? cmLangKey(p, pLang) : null;
    const mkBase = baseKey && market2 && market2.p ? market2.p[baseKey] : null;
    const mkLang = langKey && market2 && market2.p ? market2.p[langKey] : null;
    const { page, sure } = pageOf(p, market2), odd = basis === "low" && p.kind === "sealed" && lowIsOdd(mkBase), low = basis === "low" && !odd;
    const oldLow = p.q && +p.q.low > 0 && !(p.kind === "sealed" && p.q.low < p.q.trend * HALF) ? +p.q.low : 0;
    let series = [], quote = null, cmQuote = null, langQuote = null, source = "none", priceLang = "", updated = null, earlier = [];
    if (p.kind !== "graded") {
      const langSeries = mkLang ? readSeries(mkLang) : [];
      const seenOn = langSeries.length ? langSeries.at(-1).d : "", newest = market2 && Array.isArray(market2.d) ? market2.d.at(-1) : "";
      const gone = mkLang && !mkLang.q && mkBase && mkBase.q && seenOn && newest && addDays(seenOn, LANG_DAYS) < newest;
      if (mkLang && !gone && (langSeries.length || mkLang.q)) {
        series = langSeries;
        quote = mkLang.q || null;
        langQuote = quote;
        cmQuote = mkBase && mkBase.q || p.q || null;
        source = "cardtrader";
        priceLang = pLang;
        updated = market2.updated || null;
      } else if (mkBase) {
        series = readSeries(mkBase, low);
        quote = mkBase.q || null;
        cmQuote = quote;
        source = "cardmarket";
        updated = market2.updated || null;
      } else if (p.q) {
        const v = basis === "low" && oldLow ? oldLow : p.q.trend;
        if (v != null) series.push({ d: p.q.d, v });
        quote = p.q;
        cmQuote = quote;
        source = "cardmarket";
      }
    }
    if (source !== "none") {
      earlier = mkBase ? readSeries(mkBase, low) : [];
      const seen = p.q ? +(!low ? p.q.trend : p.cm && p.cm.foil ? 0 : oldLow) || 0 : 0;
      if (seen > 0 && (!earlier.length || p.q.d < earlier[0].d)) earlier.unshift({ d: p.q.d, v: seen });
    }
    if (manualBy[p.id] && manualBy[p.id].length) {
      if (p.priceMode === "manual") {
        const byDate = /* @__PURE__ */ new Map();
        for (const m of manualBy[p.id]) byDate.set(m.d, m.v);
        series = [...byDate.entries()].map(([d, v]) => ({ d, v })).sort((a, b) => a.d < b.d ? -1 : 1);
        source = "manual";
        quote = null;
        earlier = [];
      } else if (source === "none" || p.kind === "graded" || source !== "cardtrader" && series.length <= 1) {
        const byDate = new Map(series.map((s) => [s.d, s.v]));
        for (const m of manualBy[p.id]) byDate.set(m.d, m.v);
        series = [...byDate.entries()].map(([d, v]) => ({ d, v })).sort((a, b) => a.d < b.d ? -1 : 1);
        if (source === "none" || p.kind === "graded") source = "manual";
      }
    }
    const fit = source === "cardtrader" ? "exact" : source === "cardmarket" ? priceFit(page, pLang, p.game) : "";
    book2.set(p.id, {
      series,
      quote,
      cmQuote,
      langQuote,
      source,
      priceLang,
      updated,
      earlier,
      page,
      sure,
      fit,
      odd: odd && source === "cardmarket" && quote ? +quote.low || 0 : 0,
      ask: langKey && market2 && market2.ask && market2.ask[langKey] || null,
      // The cheapest one of all languages is most likely Japanese like this one: 2 nearly always, 1 probably.
      ...p.kind === "single" && (source === "cardmarket" || source === "cardtrader") ? { cond: sharesFor(p.game, market2), pcond: p.condition || "" } : {},
      jp: fit === "all" && pLang === "JP" && !(p.cm && p.cm.foil) && market2 && market2.likelyJp && market2.likelyJp[baseKey] || 0
    });
  }
  return book2;
}
function buildLots(state, { onlyDirect = false } = {}) {
  const ids = list(state, "members").map((m) => m.id);
  const lots = [];
  const orders = list(state, "orders").sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
  for (const o of orders) {
    if (onlyDirect && !o.direct) continue;
    const pulled = isPulledFromBox(state, o);
    const t2 = orderTotals(o);
    const sh = orderShares(o, ids);
    let fr = {};
    if (!pulled && t2.total > 0) for (const k of Object.keys(sh)) fr[k] = sh[k] / t2.total;
    else fr = shareFractions(o.split, o.payer ? [o.payer] : ids);
    const live = (o.lines || []).filter((l) => l.state !== "cancelled" && +l.qty > 0 && get(state, "products", l.pid));
    const extra = t2.shipping + t2.fees - t2.discount;
    const qtySum = live.reduce((s, l) => s + +l.qty, 0);
    for (const l of live) {
      const val2 = +l.qty * (+l.unit || 0);
      const part = t2.items > 0 ? val2 / t2.items : qtySum ? +l.qty / qtySum : 0;
      lots.push({
        id: l.id,
        orderId: o.id,
        pid: l.pid,
        qty: +l.qty,
        left: +l.qty,
        unitCost: pulled ? 0 : (val2 + extra * part) / +l.qty,
        date: o.date,
        shares: fr,
        state: l.state || "ordered",
        eta: l.eta || null,
        arrived: l.arrived || null,
        holder: l.holder || null,
        location: l.location || "",
        condition: l.condition || "",
        lang: lineLang(state, o, l),
        shop: o.shop || "",
        outs: [],
        isConversion: !!o.isConversion,
        fromBox: o.fromBox || null,
        fromOrder: o.fromOrder || null,
        fromGrading: o.fromGrading || null,
        tradeId: o.tradeId || null,
        sourceOpenId: pulled ? o.sourceOpenId : null
      });
    }
  }
  const byPid = {};
  for (const l of lots) (byPid[l.pid] ||= []).push(l);
  const realized = [];
  const sales = list(state, "sales").sort((a, b) => a.date < b.date ? -1 : 1);
  for (const s of sales) {
    let need = +s.qty || 0, cost = 0;
    const shares2 = {};
    for (const l of byPid[s.pid] || []) {
      if (need <= 0) break;
      if (l.left <= 0) continue;
      const take = Math.min(l.left, need);
      l.left -= take;
      need -= take;
      cost += take * l.unitCost;
      l.outs.push({ d: s.date, qty: take, sale: s.id });
      for (const k of Object.keys(l.shares)) shares2[k] = (shares2[k] || 0) + take * l.shares[k];
    }
    const net = s.type && s.type !== "sold" ? 0 : saleNet(s);
    realized.push({ sale: s, cost: round2(cost), net, pl: round2(net - cost), shares: shares2 });
  }
  return { lots, realized };
}
function qtyOn(lot, date) {
  if (date < lot.date) return 0;
  let q = lot.qty;
  for (const o of lot.outs) if (o.d <= date) q -= o.qty;
  return q;
}
function seriesStats(series, today2 = isoDate()) {
  if (!series || !series.length) return null;
  const lastPt = series[series.length - 1];
  const last = lastPt.v;
  const ref = (n) => priceAt(series, addDays(today2, -n));
  const from = addDays(today2, -89);
  const start2 = series[0].d > from ? series[0].d : from;
  const filled = daily(series, start2, today2).filter((x) => x.v != null);
  const vals = filled.map((x) => x.v);
  const rets = [];
  for (let i = 1; i < vals.length; i++) if (vals[i - 1]) rets.push(vals[i] / vals[i - 1] - 1);
  const r30 = rets.slice(-30);
  const m7 = sma(vals, 7), m30 = sma(vals, 30);
  let peak = -Infinity, dd = 0;
  for (const v of vals) {
    peak = Math.max(peak, v);
    dd = Math.min(dd, v / peak - 1);
  }
  return {
    last,
    lastDate: lastPt.d,
    points: series.length,
    days: vals.length,
    chg1: vals.length > 1 ? pct(last, vals[vals.length - 2]) : null,
    chg7: pct(last, ref(7)),
    chg30: pct(last, ref(30)),
    chg90: pct(last, ref(90)),
    ma7: m7[m7.length - 1] ?? null,
    ma30: vals.length >= 10 ? m30[m30.length - 1] : null,
    hi: Math.max(...vals),
    lo: Math.min(...vals),
    vol30: r30.length >= 5 ? stdev(r30) * 100 : null,
    drawdown: dd * 100,
    spark: vals.slice(-30),
    filled
  };
}
function signals(series, quote, today2 = isoDate()) {
  const out = [];
  const st = seriesStats(series, today2);
  if (!st) return out;
  const vals = st.filled.map((x) => x.v);
  const n = vals.length;
  const last = st.last;
  const stale = daysBetween(st.lastDate, today2);
  if (n >= 12) {
    const base = vals.slice(Math.max(0, n - 17), n - 3);
    const a = mean(base.slice(0, Math.floor(base.length / 2)));
    const b = mean(base.slice(Math.floor(base.length / 2)));
    const drift = a ? Math.abs(b / a - 1) : 1;
    const med = median(base);
    const move = med ? (last / med - 1) * 100 : 0;
    if (drift < 0.04 && Math.abs(move) >= 12) out.push({ type: move > 0 ? "spike-flat" : "drop-flat", sev: "alert", v: { pct: Math.abs(move), base: med } });
  }
  if (n >= 15) {
    const rets = [];
    for (let i = 1; i < n; i++) rets.push(vals[i] / vals[i - 1] - 1);
    const lastRet = rets[rets.length - 1];
    const sd = stdev(rets.slice(-31, -1));
    if (sd && sd > 0 && Math.abs(lastRet) >= 0.05 && Math.abs(lastRet / sd) >= 3 && !out.length) {
      out.push({ type: "unusual-day", sev: "watch", v: { pct: lastRet * 100, times: Math.round(Math.abs(lastRet / sd)) } });
    }
    const w = vals.slice(-10);
    const mx = Math.max(...w), startV = w[0];
    if (startV && mx >= startV * 1.2 && last <= startV * 1.06 && w.indexOf(mx) < w.length - 1) out.push({ type: "round-trip", sev: "info", v: { pct: (mx / startV - 1) * 100 } });
    let streak = 0;
    for (let i = rets.length - 1; i >= 0; i--) {
      if (rets[i] > 5e-4 && streak >= 0) streak++;
      else if (rets[i] < -5e-4 && streak <= 0) streak--;
      else break;
    }
    if (Math.abs(streak) >= 5) out.push({ type: streak > 0 ? "streak-up" : "streak-down", sev: "info", v: { n: Math.abs(streak), from: vals[n - 1 - Math.abs(streak)], to: last } });
    const v7 = stdev(rets.slice(-7)), v30 = stdev(rets.slice(-30));
    if (v7 && v30 && v7 > v30 * 2.2 && v7 > 0.02) out.push({ type: "choppy", sev: "info", v: {} });
  }
  if (n >= 32) {
    const m7 = sma(vals, 7), m30 = sma(vals, 30);
    for (let k = 1; k <= 3; k++) {
      const i = n - k;
      if (m7[i] == null || m30[i] == null || m7[i - 1] == null || m30[i - 1] == null) continue;
      const now = m7[i] - m30[i], prev = m7[i - 1] - m30[i - 1];
      if (now > 0 && prev <= 0) {
        out.push({ type: "cross-up", sev: "watch", v: {} });
        break;
      }
      if (now < 0 && prev >= 0) {
        out.push({ type: "cross-down", sev: "watch", v: {} });
        break;
      }
    }
    const prior = vals.slice(0, -1);
    if (last > Math.max(...prior)) out.push({ type: "new-high", sev: "info", v: { n } });
    else if (last < Math.min(...prior)) out.push({ type: "new-low", sev: "info", v: { n } });
  }
  if (quote) {
    const { trend, low, avg1, avg30 } = quote;
    if (avg1 && avg30 && trend) {
      if (avg1 >= avg30 * 1.25 && trend <= avg30 * 1.08) out.push({ type: "hot-sales", sev: "watch", v: { pct: (avg1 / avg30 - 1) * 100 } });
      else if (avg1 <= avg30 * 0.78 && trend >= avg30 * 0.92) out.push({ type: "cold-sales", sev: "watch", v: { pct: (1 - avg1 / avg30) * 100 } });
    }
    if (low && trend) {
      if (low <= trend * 0.72) out.push({ type: "cheap-listing", sev: "info", v: { pct: (1 - low / trend) * 100 } });
      else if (low >= trend * 1.05) out.push({ type: "thin-supply", sev: "info", v: {} });
    }
  }
  if (stale >= 10) out.push({ type: "stale", sev: "info", v: { n: stale } });
  return out;
}
function positions(state, book2, today2 = isoDate(), lotData = null) {
  const { lots } = lotData || buildLots(state, { onlyDirect: true });
  const activeGradings = {};
  for (const g of list(state, "gradings")) {
    if (!g.pid || g.status === "graded" || g.status === "cancelled") continue;
    const x = activeGradings[g.pid] ||= { qty: 0, cos: /* @__PURE__ */ new Set() };
    x.qty += +g.qty || 1;
    if (g.co) x.cos.add(g.co);
  }
  const by = {};
  for (const l of lots) {
    if (l.left <= 0) continue;
    const p = by[l.pid] ||= {
      pid: l.pid,
      qty: 0,
      cost: 0,
      pending: 0,
      firstDate: l.date,
      lots: [],
      memberQty: {},
      convLeft: 0,
      convTotal: 0,
      holders: /* @__PURE__ */ new Set(),
      locations: /* @__PURE__ */ new Set(),
      conditions: /* @__PURE__ */ new Set(),
      langs: /* @__PURE__ */ new Set()
    };
    p.qty += l.left;
    p.cost += l.left * l.unitCost;
    if (l.state !== "delivered") p.pending += l.left;
    if (l.date < p.firstDate) p.firstDate = l.date;
    p.lots.push(l);
    if (l.holder) p.holders.add(l.holder);
    if (l.location) p.locations.add(l.location);
    if (l.condition) p.conditions.add(l.condition);
    if (l.lang) p.langs.add(l.lang);
    if (l.fromBox && +l.fromBox.totalPacks > 0) {
      p.convLeft += l.left;
      p.convTotal += +l.fromBox.totalPacks;
    }
    for (const k of Object.keys(l.shares)) p.memberQty[k] = (p.memberQty[k] || 0) + l.left * l.shares[k];
  }
  const out = [];
  for (const p of Object.values(by)) {
    const product = get(state, "products", p.pid);
    if (!product) continue;
    const b = book2.get(p.pid) || { series: [], quote: null, source: "none" };
    const stats = seriesStats(b.series, today2);
    const fullPrice = stats ? stats.last : null;
    const condShare = fullPrice != null ? p.lots.reduce((n, l) => n + l.left * worth(b, l.condition), 0) / p.qty : 1;
    const price2 = fullPrice != null ? fullPrice * condShare : null;
    const value = price2 != null ? price2 * p.qty : p.cost;
    const memberValue = {};
    if (price2 == null) for (const k of Object.keys(p.memberQty)) memberValue[k] = p.cost / p.qty * p.memberQty[k];
    else for (const l of p.lots) for (const k of Object.keys(l.shares)) memberValue[k] = (memberValue[k] || 0) + fullPrice * worth(b, l.condition) * l.left * l.shares[k];
    let pulledQty = 0, pulledStart = 0;
    if (price2 != null) {
      for (const l of p.lots) if (l.sourceOpenId) {
        pulledQty += l.left;
        pulledStart += l.left * startPrice(b, l.date) * worth(b, l.condition);
      }
    }
    const base = p.cost + pulledStart, plPct = p.cost > 0 ? (value / p.cost - 1) * 100 : null;
    const ag = activeGradings[p.pid];
    const effLang = effectiveProductLang(product, p.lots);
    const langs = p.langs.size > 1 ? [...p.langs] : effLang ? [effLang] : [...p.langs];
    const conditions = p.conditions.size ? [...p.conditions] : product.condition ? [product.condition] : [];
    out.push({
      ...p,
      holders: [...p.holders],
      locations: [...p.locations],
      conditions,
      langs,
      effectiveLang: effLang,
      gradingQty: ag ? ag.qty : 0,
      gradingCompanies: ag ? [...ag.cos] : [],
      product,
      price: price2,
      fullPrice,
      condShare: condShare > 0.999 ? 1 : condShare,
      unpriced: price2 == null,
      value,
      avgCost: p.cost / p.qty,
      pl: value - p.cost,
      plPct,
      pulledQty: round2(pulledQty),
      pulledStart: round2(pulledStart),
      growPct: pulledQty ? base > 0 ? (value / base - 1) * 100 : null : plPct,
      stats,
      quote: b.quote,
      cmQuote: b.cmQuote || b.quote || null,
      source: b.source,
      memberValue,
      boxProgress: p.convTotal > 0 ? { left: round2(p.convLeft), total: round2(p.convTotal) } : null,
      signals: stats ? signals(b.series, b.quote, today2) : []
    });
  }
  return out;
}
function byGame(pos) {
  const m = {};
  for (const p of pos) {
    const g = p.product.game || "other";
    const x = m[g] ||= { game: g, value: 0, cost: 0, count: 0 };
    x.value += p.value;
    x.cost += p.cost;
    x.count += 1;
  }
  return GAME_ORDER.filter((g) => m[g]).map((g) => ({ ...m[g], pl: m[g].value - m[g].cost, plPct: m[g].cost ? (m[g].value / m[g].cost - 1) * 100 : null }));
}
function pendingDeliveries(state, today2 = isoDate()) {
  const out = [];
  for (const o of list(state, "orders")) {
    if (o.direct) continue;
    for (const l of o.lines || []) {
      if (l.state === "delivered" || l.state === "cancelled") continue;
      const product = l.pid ? get(state, "products", l.pid) : l.name ? { id: "", name: l.name, game: "other", kind: "other" } : null;
      if (!product) continue;
      const days = l.eta ? daysBetween(today2, l.eta) : null;
      out.push({ order: o, line: l, product, days, overdue: days != null && days < 0 });
    }
  }
  return out.sort((a, b) => (a.line.eta || "9999").localeCompare(b.line.eta || "9999"));
}
var wantsCopy = (state, w) => !!(w && (w.copy && (w.copy.co || w.copy.cond) || (get(state, "products", w.pid) || {}).kind === "graded"));
function triggeredAlerts(state, book2) {
  const out = [];
  const targets = list(state, "watch").filter((w) => +w.target > 0 && !wantsCopy(state, w)).map((w) => ({ id: w.id, pid: w.pid, dir: "below", price: +w.target, note: w.note || "", watch: true }));
  for (const a of [...list(state, "alerts"), ...targets]) {
    if (!get(state, "products", a.pid)) continue;
    if (a.watch && out.some((x) => x.alert.pid === a.pid && x.alert.dir === "below")) continue;
    const b = book2.get(a.pid);
    const price2 = b && b.series.length ? b.series[b.series.length - 1].v : null;
    if (price2 == null) continue;
    const hit = a.dir === "below" ? price2 <= +a.price : price2 >= +a.price;
    if (hit) out.push({ alert: a, price: price2, product: get(state, "products", a.pid) });
  }
  return out;
}
function totals(pos) {
  const value = pos.reduce((s, p) => s + p.value, 0), cost = pos.reduce((s, p) => s + p.cost, 0);
  return { value, cost, pl: value - cost, plPct: cost ? (value / cost - 1) * 100 : null };
}
function openedSummary(state, book2, today2 = isoDate(), lotData = null) {
  const ld = lotData || buildLots(state, { onlyDirect: true });
  const pullsByOpenId = /* @__PURE__ */ new Map();
  const soldFrom = /* @__PURE__ */ new Map();
  for (const l of ld.lots) {
    if (!l.sourceOpenId) continue;
    let qty = 0, value = 0;
    for (const x of l.outs) {
      const s = get(state, "sales", x.sale);
      if (s && (s.type === "sold" || !s.type) && +s.qty > 0) {
        qty += x.qty;
        value += saleNet(s) * x.qty / +s.qty;
      }
    }
    if (qty) soldFrom.set(l.id, { qty, value: round2(value) });
  }
  for (const o of list(state, "orders")) {
    if (!o.direct || !o.sourceOpenId) continue;
    for (const l of o.lines || []) {
      if (!l.pid || l.state === "cancelled" || !(+l.qty > 0)) continue;
      const p = get(state, "products", l.pid);
      if (!p) continue;
      const b = book2.get(p.id);
      const marketPrice = b && b.series.length ? b.series[b.series.length - 1].v : null;
      const part = worth(b, l.condition), unitPrice = marketPrice != null ? marketPrice * part : 0;
      const sold = soldFrom.get(l.id) || { qty: 0, value: 0 };
      const kept = Math.max(0, +l.qty - sold.qty);
      const val2 = round2(unitPrice * kept + sold.value);
      const start2 = startPrice(b, o.date) * part, unpriced = marketPrice == null && kept > 1e-9;
      const arr = pullsByOpenId.get(o.sourceOpenId) || [];
      arr.push({ orderId: o.id, lineId: l.id, pid: p.id, product: p, qty: +l.qty, unitPrice, unpriced, sold: sold.qty, value: val2, date: o.date, start: start2, growPct: start2 > 0 && !unpriced ? (val2 / (start2 * +l.qty) - 1) * 100 : null });
      pullsByOpenId.set(o.sourceOpenId, arr);
    }
  }
  const items = [];
  for (const r of ld.realized) {
    if (!r.sale || r.sale.type !== "opened" || r.sale.converted) continue;
    const p = get(state, "products", r.sale.pid);
    if (!p) continue;
    const b = book2.get(p.id);
    const sealedUnit = b && b.series.length ? b.series[b.series.length - 1].v : null;
    const sealedValue = sealedUnit != null ? round2(sealedUnit * (+r.sale.qty || 0)) : r.cost;
    const pulls = pullsByOpenId.get(r.sale.id) || [];
    const pulledValue = round2(pulls.reduce((a, x) => a + x.value, 0));
    const pl = round2(pulledValue - r.cost);
    const plVsSealed = round2(pulledValue - sealedValue);
    items.push({ sale: r.sale, product: p, qty: +r.sale.qty, cost: r.cost, sealedValue, sealedPriced: sealedUnit != null, pulls, pulledValue, pl, plVsSealed });
  }
  items.sort((a, b) => a.sale.date < b.sale.date ? 1 : a.sale.date > b.sale.date ? -1 : (b.sale.u || 0) - (a.sale.u || 0));
  const byPid = /* @__PURE__ */ new Map();
  for (const x of items) {
    const key = x.product.cm && x.product.cm.id ? `${x.product.game}:${x.product.cm.id}` : x.product.id;
    const g = byPid.get(key) || { product: x.product, qty: 0, cost: 0, pulledValue: 0 };
    g.qty = round2(g.qty + x.qty);
    g.cost = round2(g.cost + x.cost);
    g.pulledValue = round2(g.pulledValue + x.pulledValue);
    byPid.set(key, g);
  }
  const byProduct = [...byPid.values()].map((g) => ({ ...g, pl: round2(g.pulledValue - g.cost) })).sort((a, b) => b.cost - a.cost);
  const totalsOut = {
    count: items.length,
    qty: round2(items.reduce((a, x) => a + x.qty, 0)),
    cost: round2(items.reduce((a, x) => a + x.cost, 0)),
    sealedValue: round2(items.reduce((a, x) => a + x.sealedValue, 0)),
    pulledValue: round2(items.reduce((a, x) => a + x.pulledValue, 0)),
    pl: round2(items.reduce((a, x) => a + x.pl, 0)),
    plVsSealed: round2(items.reduce((a, x) => a + x.plVsSealed, 0))
  };
  return { items, byProduct, totals: totalsOut };
}
function overallResult(state, value, only = {}) {
  const { member = "all", game = "all" } = only || {}, one = member !== "all";
  const m = moneyMovements(state, { member, game }).totals;
  const added = new Set(list(state, "orders").filter((o) => o.direct && o.fromOrder).map((o) => `${o.fromOrder.orderId}|${o.fromOrder.lineId}`));
  let waiting = 0;
  for (const o of liveOrders(state)) {
    if (o.direct || isUnpaidOrder(o)) continue;
    const total = orderTotals(o).total, part = !one ? 1 : total > 0 ? (orderShares(o, list(state, "members").map((x) => x.id))[member] || 0) / total : 0;
    for (const { line, amount: amount2 } of orderLineAmounts(o)) {
      if (added.has(`${o.id}|${line.id}`) || game !== "all" && lineMeta(state, o, line).game !== game) continue;
      waiting += amount2 * part;
    }
  }
  waiting = round2(waiting);
  const spent = one ? m.memberExpenses : m.expenses;
  const received = round2(one ? m.memberSales + m.memberTradeReceived : m.sales + m.tradeReceived);
  return { spent, received, waiting, value: round2(value), result: round2(value + waiting + received - spent) };
}
function weeklyReport(state, book2, today2 = isoDate(), lotData = null) {
  const start2 = addDays(today2, -7);
  const lotsInfo = lotData || buildLots(state, { onlyDirect: true });
  const pos = positions(state, book2, today2, lotsInfo);
  const tot = totals(pos);
  let valueThen = 0, marketMove = 0, added = 0;
  const moveBy = {};
  for (const l of lotsInfo.lots) {
    const b = book2.get(l.pid);
    const qThen = qtyOn(l, start2), qNow = qtyOn(l, today2);
    const part = worth(b, l.condition), at2 = (d) => {
      const v = b ? priceAt(b.series, d) : null;
      return v == null ? null : v * part;
    }, pThen = at2(start2), pNow = at2(today2);
    valueThen += qThen * (pThen != null ? pThen : l.unitCost);
    if (pThen != null && pNow != null) {
      const mv = Math.min(qThen, qNow) * (pNow - pThen);
      marketMove += mv;
      moveBy[l.pid] = (moveBy[l.pid] || 0) + mv;
    }
    if (l.date > start2 && l.date <= today2) added += l.qty * l.unitCost;
  }
  const movers = pos.filter((p) => p.stats && p.stats.chg7 != null && Math.abs(p.stats.chg7) >= 0.05).map((p) => {
    return { pid: p.pid, name: p.product.name, pct: p.stats.chg7, eur: moveBy[p.pid] || 0, price: p.price };
  });
  const up = movers.filter((m) => m.pct > 0).sort((a, b) => b.pct - a.pct).slice(0, 5);
  const down = movers.filter((m) => m.pct < 0).sort((a, b) => a.pct - b.pct).slice(0, 5);
  const byEur = [...movers].sort((a, b) => Math.abs(b.eur) - Math.abs(a.eur)).slice(0, 3);
  const sigs = [];
  for (const p of pos) for (const s of p.signals) if (s.type !== "stale") sigs.push({ ...s, pid: p.pid, name: p.product.name });
  const rank = { alert: 0, watch: 1, info: 2 };
  sigs.sort((a, b) => rank[a.sev] - rank[b.sev]);
  const pend = pendingDeliveries(state, today2);
  const arrived = [];
  let spent = 0;
  for (const o of list(state, "orders")) {
    const live = (o.lines || []).some((l) => l && (l.pid ? !(state.products && state.products[l.pid] && state.products[l.pid].del) : !!l.name));
    if (!live) continue;
    if (o.date > start2 && o.date <= today2 && !isUnpaidOrder(o) && !isCountedElsewhere(state, o)) spent += orderTotals(o).total;
    if (o.direct) continue;
    for (const l of o.lines || []) {
      const prod = l.pid ? get(state, "products", l.pid) : l.name ? { id: "", name: l.name, game: "other", kind: "other" } : null;
      if (prod && l.state === "delivered" && l.arrived && l.arrived > start2 && l.arrived <= today2) arrived.push({ order: o, line: l, product: prod });
    }
  }
  const openedNow = openedSummary(state, book2, today2, lotsInfo).items.filter((x) => x.sale.date > start2 && x.sale.date <= today2);
  const net = balances(state);
  const top = [...pos].sort((a, b) => b.value - a.value)[0];
  const overdueGradings = list(state, "gradings").filter((g) => g.status !== "graded" && g.status !== "cancelled" && g.eta && g.eta < today2).map((g) => ({ grading: g, product: get(state, "products", g.pid), days: daysBetween(today2, g.eta) })).sort((a, b) => a.grading.eta < b.grading.eta ? -1 : 1);
  return {
    from: start2,
    to: today2,
    value: tot.value,
    cost: tot.cost,
    pl: tot.pl,
    plPct: tot.plPct,
    valueThen,
    change: tot.value - valueThen,
    marketMove,
    added,
    spent: round2(spent),
    overall: overallResult(state, tot.value),
    opened: { count: openedNow.length, cost: round2(openedNow.reduce((n, x) => n + x.cost, 0)), pulledValue: round2(openedNow.reduce((n, x) => n + x.pulledValue, 0)) },
    up,
    down,
    byEur,
    signals: sigs,
    arrived,
    upcoming: pend.filter((x) => x.days != null && x.days >= 0 && x.days <= 14),
    overdue: pend.filter((x) => x.overdue),
    overdueGradings,
    net,
    settle: settleUp(net),
    alerts: triggeredAlerts(state, book2),
    games: byGame(pos),
    count: pos.length,
    concentration: top && tot.value ? { name: top.product.name, pct: top.value / tot.value * 100 } : null,
    unpriced: pos.filter((p) => p.unpriced).length
  };
}

// src/core/texts.js
var comma = (money) => /\d,\d/.test(money(1.5));
var dec = (s, money) => comma(money) ? s.replace(".", ",") : s;
var shortName = (s) => {
  const x = String(s || ""), y = x.replace(/\s*\[[^\]]*\]/g, "").trim() || x;
  return y.replace(/\s*\(#([A-Z]+\d*-\d+\w*)\)/, (all, code) => y.replace(all, "").includes(code) ? "" : all);
};
function signalText(s, t2, money) {
  const v = s.v || {};
  const f1 = (x) => dec(Math.abs(x) >= 10 ? String(Math.round(x)) : (Math.round(x * 10) / 10).toString(), money);
  switch (s.type) {
    case "spike-flat":
      return { title: t2("Up {pct}% all of a sudden", { pct: f1(v.pct) }), detail: t2("It had been steady around {price} for two weeks. Often this is just one odd sale or very few copies on sale, so check before you act.", { price: money(v.base) }) };
    case "drop-flat":
      return { title: t2("Down {pct}% all of a sudden", { pct: f1(v.pct) }), detail: t2("It had been steady around {price} for two weeks. Often this is just one odd sale or very few copies on sale, so check before you act.", { price: money(v.base) }) };
    case "unusual-day":
      return { title: t2("Unusual one-day move: {pct}%", { pct: (v.pct > 0 ? "+" : "\u2212") + f1(Math.abs(v.pct)) }), detail: t2("About {n} times more than it usually changes in a day.", { n: v.times }) };
    case "round-trip":
      return { title: t2("Spiked {pct}% and came back", { pct: f1(v.pct) }), detail: t2("The rise did not last, so the old price is probably the real one.") };
    case "streak-up":
      return { title: t2("Up {n} days in a row", { n: v.n }), detail: t2("From {from} to {to}.", { from: money(v.from), to: money(v.to) }) };
    case "streak-down":
      return { title: t2("Down {n} days in a row", { n: v.n }), detail: t2("From {from} to {to}.", { from: money(v.from), to: money(v.to) }) };
    case "choppy":
      return { title: t2("Price jumping around"), detail: t2("This week it changes more than twice as much per day as in the last month.") };
    case "cross-up":
      return { title: t2("Starting to rise"), detail: t2("This week it costs more on average than over the last month.") };
    case "cross-down":
      return { title: t2("Starting to fall"), detail: t2("This week it costs less on average than over the last month.") };
    case "new-high":
      return { title: t2("Highest price in {n} days", { n: v.n }), detail: t2("It has not cost this much since the app started following it, {n} days ago.", { n: v.n }) };
    case "new-low":
      return { title: t2("Lowest price in {n} days", { n: v.n }), detail: t2("It has not cost this little since the app started following it, {n} days ago.", { n: v.n }) };
    case "hot-sales":
      return { title: t2("Sold yesterday for {pct}% more than usual", { pct: f1(v.pct) }), detail: t2("It could be a single high sale, or the start of a rise.") };
    case "cold-sales":
      return { title: t2("Sold yesterday for {pct}% less than usual", { pct: f1(v.pct) }), detail: t2("Often it is a worn copy, or one in another language.") };
    case "cheap-listing":
      return { title: t2("One is on sale for {pct}% less than usual", { pct: f1(v.pct) }), detail: t2("Good if you want another one, but check its condition and language.") };
    case "thin-supply":
      return { title: t2("Nobody sells it at the usual price any more"), detail: t2("Even the cheapest one costs more, so few are probably left.") };
    case "stale":
      return { title: t2("No price update for {n} days", { n: v.n }), detail: t2("Enter today's price, or its value here will be wrong.") };
    default:
      return { title: s.type, detail: "" };
  }
}
function reportText(r, state, money, t2) {
  const name = (id) => ((state.members || {})[id] || {}).name || t2("Someone");
  const day2 = (d) => String(d || "").split("-").reverse().slice(0, 2).map(Number).join("/");
  const sign = (n) => n >= 0 ? "+" : "\u2212";
  const pc = (n) => `${sign(n)}${dec(Math.abs(n).toFixed(1), money)}%`;
  const amt = (n) => sign(n) + money(Math.abs(n));
  const short = (s) => shortName(s) || t2("Item");
  const eur = (m) => Math.abs(m.eur) >= 0.01 ? ` (${sign(m.eur)}${money(Math.abs(m.eur))})` : "";
  const item = (a) => `${a.line.qty}\xD7 ${short(a.line.name || (a.product ? a.product.name : ""))}`;
  const L = [];
  L.push(t2("Weekly card report, {from} to {to}", { from: r.from, to: r.to }));
  L.push("");
  L.push(t2("Collection value: {value} ({change} this week)", { value: money(r.value), change: sign(r.change) + money(Math.abs(r.change)) }));
  L.push(t2("Paid for it: {cost}. Gain: {pl}", { cost: money(r.cost), pl: amt(r.pl) + (r.plPct != null ? ` (${pc(r.plPct)})` : "") }));
  if (Math.abs(r.overall.result - r.pl) >= 0.01) L.push(t2("In all, with what you opened or sold: {amount}", { amount: amt(r.overall.result) }));
  L.push("");
  L.push(t2("Price changes this week: {move}", { move: amt(r.marketMove) }));
  if (r.spent > 0) L.push(t2("Spent this week: {amount}", { amount: money(r.spent) }));
  if (r.opened.count) L.push(t2("Opened this week: {cost} of boxes and packs, {value} of cards found", { cost: money(r.opened.cost), value: money(r.opened.pulledValue) }));
  if (r.up.length) {
    L.push("");
    L.push(t2("Risers"));
    for (const m of r.up) L.push(`  ${short(m.name)}: ${pc(m.pct)}${eur(m)}`);
  }
  if (r.down.length) {
    L.push("");
    L.push(t2("Fallers"));
    for (const m of r.down) L.push(`  ${short(m.name)}: ${pc(m.pct)}${eur(m)}`);
  }
  const sigs = r.signals.filter((s) => s.sev !== "info").slice(0, 6);
  if (sigs.length) {
    L.push("");
    L.push(t2("Worth a look"));
    for (const s of sigs) L.push(`  ${short(s.name)}: ${signalText(s, t2, money).title}`);
  }
  if (r.alerts.length) {
    L.push("");
    L.push(t2("Price alerts hit"));
    for (const a of r.alerts) L.push("  " + t2("{name}: now {price}", { name: short(a.product && a.product.name), price: money(a.price) }));
  }
  if (r.arrived.length) {
    L.push("");
    L.push(t2("Arrived"));
    for (const a of r.arrived) L.push("  " + item(a));
  }
  if (r.upcoming.length) {
    L.push("");
    L.push(t2("Due in the next two weeks"));
    for (const a of r.upcoming) L.push(`  ${item(a)}, ${day2(a.line.eta)}`);
  }
  if (r.overdue.length) {
    L.push("");
    L.push(t2("Overdue"));
    for (const a of r.overdue) L.push(`  ${item(a)}, ${day2(a.line.eta)}${a.order.shop ? " (" + a.order.shop + ")" : ""}`);
  }
  L.push("");
  if (r.settle.length) {
    L.push(t2("To settle up"));
    for (const s of r.settle) L.push("  " + t2("{from} pays {to} {amount}", { from: name(s.from), to: name(s.to), amount: money(s.amount) }));
  } else L.push(t2("Everyone is square. Nobody owes anything."));
  return L.join("\n");
}

// src/core/i18n.js
var dict = {};
var lang = "en";
function setLang(l, d) {
  lang = l;
  dict = d || {};
}
var getLang = () => lang;
function t(key, vars) {
  let s = dict[key] ?? key;
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => k in vars ? vars[k] : m);
  return s;
}

// src/core/it.js
var IT = {
  "(you paid {cost})": "(pagato {cost})",
  "(you)": "(tu)",
  "{a} of {b}": "{a} su {b}",
  "{amount} already paid back for it stays recorded. Delete those payments in Money if they never happened.": "{amount} gi\xE0 restituiti per questo ordine restano registrati. Se non sono mai avvenuti, elimina quei pagamenti in Soldi.",
  "{amount} goes into the balances, to be paid back.": "{amount} vanno nei saldi, da restituire.",
  "{amount} if still sealed": "{amount} se ancora sigillato",
  "{amount} left to assign": "{amount} ancora da assegnare",
  "{amount} more than the total": "{amount} in pi\xF9 del totale",
  "{amount} not assigned yet, it goes to whoever paid": "{amount} non ancora assegnati: vanno a chi ha pagato",
  "{card} stays in your collection, but no longer counts as found in this box.": "{card} resta nella collezione, ma non conta pi\xF9 come trovata in questo box.",
  "{date}, paid by {name}": "{date}, pagato da {name}",
  "{date}, pay on arrival": "{date}, si paga all'arrivo",
  "{from} paid {to}": "{from} ha pagato {to}",
  "{from} pays {to} {amount}": "{from} paga {amount} a {to}",
  "{item} goes back to being out for grading, and the graded card is removed.": "{item} torna a essere in gradazione e la carta gradata viene tolta.",
  "{item} goes back to your collection and the balances change back.": "{item} torna in collezione e i saldi tornano come prima.",
  "{item} goes back to your collection as a sealed box and its packs are removed.": "{item} torna in collezione come box sigillato e le sue bustine vengono tolte.",
  "{item} goes back to your collection, still sealed.": "{item} torna in collezione, ancora sigillato.",
  "{item} goes back to your collection.": "{item} torna in collezione.",
  "{lang} copies on sale": "Copie in vendita ({lang})",
  "{left}/{total} packs": "{left}/{total} bustine",
  "{n} \xD7 {name} leaves your collection, with what you paid for it. If you sold it or gave it away, use Sell on its page instead.": "{n} \xD7 {name} esce dalla collezione, insieme a quanto l'hai pagato. Se l'hai venduto o regalato, usa Vendi nella sua pagina.",
  "{n} \xD7, no price yet": "{n} \xD7, ancora senza prezzo",
  "{n} card added": "{n} carta aggiunta",
  "{n} cards added": "{n} carte aggiunte",
  "{n} d ago": "{n} g fa",
  "{n} day ago": "{n} giorno fa",
  "{n} days ago": "{n} giorni fa",
  "{n} graded": "{n} gradata",
  "{n} graded {grade}": "{n} gradata {grade}",
  "{n} h ago": "{n} h fa",
  "{n} item has no price yet, so it counts as what you paid": "{n} articolo non ha ancora un prezzo, quindi vale quanto l'hai pagato",
  "{n} item, {sum} together": "{n} articolo, {sum} in totale",
  "{n} items have no price yet, so they count as what you paid": "{n} articoli non hanno ancora un prezzo, quindi valgono quanto li hai pagati",
  "{n} items, {sum} together": "{n} articoli, {sum} in totale",
  "{n} left": "{n} rimasti",
  "{n} match": "{n} risultato",
  "{n} matches": "{n} risultati",
  "{n} min ago": "{n} min fa",
  "{n} of them out for grading.": "Di cui {n} in gradazione.",
  "{n} on the way": "{n} in arrivo",
  "{n} opened. Each cost {cost} and gave {value} of cards.": "Aperti: {n}. In media costo {cost}, carte trovate {value}.",
  "{n} packs at {unit} each": "{n} bustine a {unit} l'una",
  "{n} pulled from {name}": "{n} da {name}",
  "{n} sold": "{n} vendute",
  "{n} split into {packs} packs": "{n} diviso in {packs} bustine",
  "{n}% from your settings": "{n}% dalle impostazioni",
  "{name} costs {price}, under your target of {target}": "{name} costa {price}, sotto il tuo obiettivo di {target}",
  "{name} is down to {price}, your alert was {target}": "{name} \xE8 sceso a {price}, il tuo avviso era a {target}",
  "{name} is no longer in your collection. Delete this grading, or undo what removed the card.": "{name} non \xE8 pi\xF9 in collezione. Elimina questa gradazione, o annulla ci\xF2 che ha tolto la carta.",
  "{name} is out for grading.": "{name} \xE8 in gradazione.",
  "{name} is still owed {amount}. Settle that in Money first.": "{name} deve ancora ricevere {amount}. Prima sistemate in Soldi.",
  "{name} is up to {price}, your alert was {target}": "{name} \xE8 salito a {price}, il tuo avviso era a {target}",
  "{name} leaves the collection, together with its logged prices and alerts. Orders, sales and balances stay as they are.": "{name} esce dalla collezione, con i prezzi inseriti e gli avvisi. Ordini, vendite e saldi restano come sono.",
  "{name} leaves your collection and its sealed packs take its place, each with its part of what you paid.": "{name} esce dalla collezione e al suo posto entrano le bustine sigillate, ognuna con la sua parte di quanto hai pagato.",
  "{name} owes you {amount}": "{name} ti deve {amount}",
  "{name} paid for everyone": "{name} per tutti",
  "{name} stays on old orders and on the cards they share, but no longer appears in new ones.": "{name} resta negli ordini vecchi e sulle carte condivise, ma non compare pi\xF9 in quelli nuovi.",
  "{name} still owes {amount}": "{name} deve ancora {amount}",
  "{name} still owes {amount}. Settle that in Money first.": "{name} deve ancora {amount}. Prima sistemate in Soldi.",
  "{name} was due back from grading on {date}": "{name} doveva tornare dalla gradazione il {date}",
  "{name}: now {price}": "{name}: ora {price}",
  "{name}. You hold {n}.": "{name}. Ne hai {n}.",
  "{names} still owe {amount}": "{names} devono ancora {amount}",
  "{pack} per pack, {card} per card.": "{pack} a bustina, {card} a carta.",
  "{pack} per pack.": "{pack} a bustina.",
  "{price} now": "{price} ora",
  "{pulled} pulled, {cost} paid": "{pulled} trovati, {cost} pagati",
  "{state}, arrives {when}": "{state}, arriva {when}",
  "{state}, no date yet": "{state}, ancora senza data",
  "{state}, was due {date}": "{state}, era previsto per il {date}",
  "1 day": "1 giorno",
  "1M": "1M",
  "1Y": "1A",
  "30 days": "30 giorni",
  "30-day average": "Media a 30 giorni",
  "3M": "3M",
  "7 days": "7 giorni",
  "7-day average": "Media a 7 giorni",
  "A cancelled item no longer counts in the total or in what anyone owes.": "Un articolo annullato non conta pi\xF9 nel totale n\xE9 in quello che ognuno deve.",
  "A separate collection with its own people, orders and balances. You can switch between groups any time.": "Una collezione separata, con le sue persone, i suoi ordini e i suoi saldi. Puoi passare da un gruppo all'altro quando vuoi.",
  "a shop": "un negozio",
  "About {n} times more than it usually changes in a day.": "Circa {n} volte pi\xF9 di quanto cambia di solito in un giorno.",
  "Above": "Sopra",
  "Access key (GitHub token)": "Chiave di accesso (token GitHub)",
  "Action undone": "Azione annullata",
  "Active": "Attivo",
  'Add "{name}" manually': 'Aggiungi "{name}" manualmente',
  "Add a person": "Aggiungi una persona",
  "Add a single card to your collection first.": "Prima aggiungi una carta singola alla collezione.",
  "Add an order": "Aggiungi un ordine",
  "Add at least one item you are receiving.": "Aggiungi almeno un articolo che ricevi.",
  "Add at least one pulled card.": "Aggiungi almeno una carta trovata.",
  "Add event": "Aggiungi evento",
  "Add items to your collection before logging a trade.": "Aggiungi articoli alla collezione prima di registrare uno scambio.",
  "Add new pulled card": "Aggiungi nuova carta trovata",
  "Add one": "Aggiungila",
  "Add product": "Aggiungi prodotto",
  "Add pulled card": "Aggiungi carta trovata",
  "Add pulled cards": "Aggiungi carte trovate",
  "Add something": "Aggiungi qualcosa",
  "Add the cards worth keeping. You can also save without any and add them later.": "Aggiungi le carte da tenere. Puoi anche salvare senza e aggiungerle dopo.",
  "Add the people in your group": "Aggiungi le persone del gruppo",
  "Add the people in your group first.": "Prima aggiungi le persone del gruppo.",
  "Add to collection": "Aggiungi alla collezione",
  "added {n} \xD7 {name} to the collection": "ha aggiunto {n} \xD7 {name} alla collezione",
  "added {n} card pulled from {box}": "ha aggiunto {n} carta trovata in {box}",
  "added {n} cards pulled from {box}": "ha aggiunto {n} carte trovate in {box}",
  "added {name}": "ha aggiunto {name}",
  "added {name} to the calendar": "ha aggiunto {name} al calendario",
  "added {name} to the group": "ha aggiunto {name} al gruppo",
  "added {name} to the watchlist": "ha aggiunto {name} agli osservati",
  "added an order from {shop} for {amount}": "ha aggiunto un ordine da {shop} per {amount}",
  "Added to the collection": "Aggiunti alla collezione",
  "All": "Tutti",
  "All games": "Tutti i giochi",
  "All languages": "Tutte le lingue",
  "all of it": "tutto",
  "All orders, payments and prices are removed, for the whole group. Save a backup first if you want to keep anything.": "Tutti gli ordini, i pagamenti e i prezzi vengono eliminati, per tutto il gruppo. Se vuoi conservare qualcosa, salva prima un backup.",
  "All orders, payments and prices are removed. Save a backup first if you want to keep anything.": "Tutti gli ordini, i pagamenti e i prezzi vengono eliminati. Se vuoi conservare qualcosa, salva prima un backup.",
  "All people": "Tutti",
  "All sets": "Tutti i set",
  "All sets ({n})": "Tutti i set ({n})",
  "All spending": "Tutte le spese",
  "All square": "In pari",
  "All time": "Da sempre",
  "All types": "Tutti i tipi",
  "Already have an invite link?": "Hai gi\xE0 un link di invito?",
  "Already paid": "Gi\xE0 pagato",
  "Always value it at the price I enter": "Usa sempre il prezzo che inserisco",
  "Amount": "Importo",
  "an order": "un ordine",
  "and": "e",
  "Another item": "Un altro articolo",
  "Another photo": "Un'altra foto",
  "Any game": "Qualsiasi gioco",
  "Appointment": "Appuntamento",
  "Arrived": "Arrivati",
  "Arrived on": "Arrivato il",
  "At {co}": "Da {co}",
  "back": "retro",
  "Back": "Retro",
  "Back from {co}": "Tornata da {co}",
  "Back from grading": "Tornate dalla gradazione",
  "Back on": "Tornata il",
  "Back on {date}": "Tornata il {date}",
  "Back to Home": "Torna alla Home",
  "Back to orders": "Torna agli ordini",
  "Back to the cards of this set": "Torna alle carte di questo set",
  "Back to the collection": "Torna alla collezione",
  "Backup": "Backup",
  "Backup restored": "Backup ripristinato",
  "Bank transfer": "Bonifico",
  "Being graded": "In valutazione",
  "below": "sotto",
  "Below": "Sotto",
  "below 9": "sotto il 9",
  "Best match": "Pi\xF9 rilevanti",
  "Best week": "Settimana migliore",
  "BGS centering subgrade: about {bgs}. CGC: about {cgc}.": "Sottovoto centratura BGS: circa {bgs}. CGC: circa {cgc}.",
  "Biggest fall from a high": "Calo maggiore da un massimo",
  "Biggest gain": "Guadagno maggiore",
  "bottom": "sotto",
  "Box language: {lang}": "Lingua del box: {lang}",
  "Box price": "Prezzo del box",
  "Buy two if it dips": "Prenderne due se scende",
  "By game": "Per gioco",
  "By shares, for example 50 / 25 / 25": "A quote, per esempio 50 / 25 / 25",
  "Calendar": "Calendario",
  "Came back from sales and trades": "Rientrato da vendite e scambi",
  "Cancel": "Annulla",
  "Cancelled": "Annullato",
  "Cannot reach GitHub. Check your connection.": "Impossibile raggiungere GitHub. Controlla la connessione.",
  "Cannot undo this action.": "Impossibile annullare questa azione.",
  "Card": "Carta",
  "Card {card} + grading {grading}": "Carta {card} + gradazione {grading}",
  "Card edge, bottom": "Bordo carta, sotto",
  "Card edge, left": "Bordo carta, sinistra",
  "Card edge, right": "Bordo carta, destra",
  "Card edge, top": "Bordo carta, sopra",
  "Card out for grading": "Carta in gradazione",
  "Card to grade": "Carta da gradare",
  "e.g. Cardmarket": "es. Cardmarket",
  "Cards linked to it stay in the collection, but lose the link.": "Le carte collegate restano in collezione, ma perdono il collegamento.",
  "Cards per pack": "Carte per bustina",
  "Cards pulled are worth": "Valore delle carte trovate",
  "Cards to hunt at the fair": "Carte da cercare in fiera",
  "CardTrader {lang} price": "Prezzo CardTrader {lang}",
  "Cash": "Contanti",
  "Cash on top": "Soldi in aggiunta",
  "Category": "Categoria",
  "Centering saved": "Centratura salvata",
  "Certificate number": "Numero di certificato",
  "Chance of a 10, %": "Probabilit\xE0 di un 10, %",
  "Chance of a 9, %": "Probabilit\xE0 di un 9, %",
  "Change": "Cambia",
  "Change who owns what came out of it too": "Cambia anche di chi \xE8 quello che ne \xE8 uscito",
  "changed the group settings": "ha cambiato le impostazioni del gruppo",
  "Chart": "Grafico",
  "Cheapest {lang} copy": "La pi\xF9 economica in {lang}",
  "Cheapest copy on sale": "Copia pi\xF9 economica in vendita",
  "Cheapest on Cardmarket, {date}": "Il pi\xF9 economico su Cardmarket, {date}",
  "Cheapest on sale": "Il pi\xF9 economico in vendita",
  "Check {lang} on Cardmarket \u2197": "Controlla {lang} su Cardmarket \u2197",
  "Check a card's centering": "Controlla la centratura di una carta",
  "Check box allocation and preorders.": "Controllare allocazione box e preordini.",
  "Check centering": "Controlla centratura",
  "Check your internet connection or ask your friend for an updated invite link.": "Controlla la connessione internet o chiedi al tuo amico un link di invito aggiornato.",
  "Chinese": "Cinese",
  "Choose a card": "Scegli una carta",
  "Choose a card in your collection": "Scegli una carta nella tua collezione",
  "Choose a card to link.": "Scegli una carta da collegare.",
  "Choose a card.": "Scegli una carta.",
  "Choose a game in the order to get a picture.": "Scegli un gioco nell'ordine per avere un'immagine.",
  "Choose a photo": "Scegli una foto",
  "Choose what you give.": "Scegli cosa dai.",
  "Choose who paid": "Scegli chi ha pagato",
  "Choose who paid and who got the money.": "Scegli chi ha pagato e chi ha ricevuto i soldi.",
  "Choose who paid for the grading.": "Scegli chi ha pagato la gradazione.",
  "Choose who paid for this order.": "Scegli chi ha pagato per questo ordine.",
  "Choose who paid or received cash.": "Scegli chi ha pagato o ricevuto i soldi.",
  "Choose\u2026": "Scegli\u2026",
  "Clear filters": "Azzera filtri",
  "Close": "Chiudi",
  "Close example": "Chiudi esempio",
  "Collection": "Collezione",
  "Collection as a spreadsheet": "Collezione come foglio di calcolo",
  "Collection value": "Valore della collezione",
  "Collection value over time": "Valore della collezione nel tempo",
  "Collection value: {value} ({change} this week)": "Valore della collezione: {value} ({change} questa settimana)",
  "Coming up": "In arrivo",
  "Compare preorder prices across shops before ordering.": "Confrontare i prezzi di preordine nei negozi prima di ordinare.",
  "Compared with keeping it sealed": "Rispetto a tenerlo sigillato",
  "Condition": "Condizione",
  "Connect": "Collega",
  "Connect a group from GitHub": "Collega un gruppo da GitHub",
  "Connect from GitHub": "Collega da GitHub",
  "Connected, but this repository is public. Anyone can read your orders. Make it private on GitHub.": "Collegato, ma questo repository \xE8 pubblico. Chiunque pu\xF2 leggere i vostri ordini. Rendilo privato su GitHub.",
  "Connected. Your group now shares this data.": "Collegato. Ora il gruppo condivide questi dati.",
  "Connecting to your shared collection. This takes just a second.": "Collegamento alla collezione condivisa. Ci vuole solo un attimo.",
  "Connecting\u2026": "Collegamento\u2026",
  "Copied": "Copiato",
  "Copy": "Copia",
  "Copy this into your group chat.": "Incollalo nella chat di gruppo.",
  "Copy this week as a message for the group": "Copia la settimana come messaggio per il gruppo",
  "Cost {amt}": "Costo {amt}",
  "Costs nothing on its own: you already paid for the box.": "Da sola non costa niente: hai gi\xE0 pagato il box.",
  "Could not join group": "Impossibile unirsi al gruppo",
  "Could not save after several tries.": "Salvataggio non riuscito dopo vari tentativi.",
  "Count items at": "Valore degli articoli",
  "Create group": "Crea gruppo",
  "Created group {name}": "Gruppo {name} creato",
  "Currency": "Valuta",
  "Dark": "Scuro",
  "Date": "Data",
  "Delete": "Elimina",
  "Delete order": "Elimina ordine",
  "Delete this entry?": "Eliminare questa voce?",
  "Delete this event?": "Eliminare questo evento?",
  "Delete this grading?": "Eliminare questa gradazione?",
  "Delete this note?": "Eliminare questa nota?",
  "Delete this order?": "Eliminare questo ordine?",
  "Delete this payment?": "Eliminare questo pagamento?",
  "Delete this product?": "Eliminare questo prodotto?",
  "Delete this sale?": "Eliminare questa vendita?",
  "Delete this trade?": "Eliminare questo scambio?",
  "deleted {name}": "ha eliminato {name}",
  "deleted a trade": "ha eliminato uno scambio",
  "deleted the grading of {name}": "ha eliminato la gradazione di {name}",
  "deleted the opening of {item}": "ha eliminato l'apertura di {item}",
  "deleted the order from {shop}": "ha eliminato l'ordine da {shop}",
  "deleted the payment of {amount} from {from} to {to}": "ha eliminato il pagamento di {amount} da {from} a {to}",
  "deleted the price {price} for {name}": "ha eliminato il prezzo {price} di {name}",
  "deleted the price alert on {name}": "ha eliminato l'avviso di prezzo su {name}",
  "deleted the sale of {item}": "ha eliminato la vendita di {item}",
  "deleted the trade with {who}": "ha eliminato lo scambio con {who}",
  "Delivered": "Consegnato",
  "Delivered {date}": "Consegnato il {date}",
  "Delivery": "Consegna",
  "Details, budget, who is going\u2026": "Dettagli, budget, chi partecipa\u2026",
  "Discard": "Butta via",
  "Discard what you typed?": "Buttare quello che hai scritto?",
  "Disconnect": "Scollega",
  "Disconnect this phone?": "Scollegare questo telefono?",
  "Discount": "Sconto",
  "Down {n} days in a row": "In calo da {n} giorni di fila",
  "Down {pct}% all of a sudden": "\u2212{pct}% all'improvviso",
  "Download file": "Scarica il file",
  "Download the file and open it in Excel, Numbers or Google Sheets.": "Scarica il file e aprilo in Excel, Numbers o Google Sheets.",
  "Due {date}": "Previsto {date}",
  "Due in the next two weeks": "In arrivo nelle prossime due settimane",
  "e.g. Alex, Sam": "es. Alex, Sam",
  "e.g. Binder 1": "es. Raccoglitore 1",
  "e.g. Cards to hunt at the fair": "es. Carte da cercare in fiera",
  "e.g. Display": "es. Vetrina",
  "e.g. Fair venue, local shop": "es. Padiglione fiera, negozio",
  "e.g. OP14 Release, Milan Games Week": "es. Uscita OP14, Milan Games Week",
  "each": "l'uno",
  "Edit collection item": "Modifica articolo in collezione",
  "Edit event": "Modifica evento",
  "Edit note": "Modifica nota",
  "Edit or delete": "Modifica o elimina",
  "Edit order": "Modifica ordine",
  "Edit person": "Modifica persona",
  "Edit product": "Modifica prodotto",
  "edited the order from {shop}": "ha modificato l'ordine da {shop}",
  "End date cannot be before start date.": "La data di fine non pu\xF2 precedere quella di inizio.",
  "English": "Inglese",
  "Enter a group name.": "Inserisci il nome del gruppo.",
  "Enter a name for at least one item.": "Inserisci un nome per almeno un articolo.",
  "Enter a name.": "Inserisci un nome.",
  "Enter a price": "Inserisci un prezzo",
  "Enter a price above zero.": "Inserisci un prezzo maggiore di zero.",
  "Enter a quantity above zero.": "Inserisci una quantit\xE0 maggiore di zero.",
  "Enter a title.": "Inserisci un titolo.",
  "Write something first.": "Scrivi prima qualcosa.",
  "{n} match in {game}": "{n} risultato in {game}",
  "{n} matches in {game}": "{n} risultati in {game}",
  "price of several languages together, not only yours": "prezzo di pi\xF9 lingue insieme, non solo la tua",
  "since it came out of the box": "da quando \xE8 uscita dal box",
  "picture of something similar": "immagine di qualcosa di simile",
  "picture of something similar, the letters are its real language": "immagine di qualcosa di simile, le lettere sono la sua vera lingua",
  "Was due {date}": "Era previsto per il {date}",
  "You paid": "Pagato",
  "How many of your {n}": "Quanti dei tuoi {n}",
  "Condition, language and storage (optional)": "Condizione, lingua e posizione (facoltativo)",
  "Date, condition, language and storage (optional)": "Data, condizione, lingua e posizione (facoltativo)",
  "Expected date, service level, tracking and note (optional)": "Data prevista, tipo di servizio, spedizione e nota (facoltativo)",
  "Enter a valid market value.": "Inserisci un valore di mercato valido.",
  "Enter a valid price paid.": "Inserisci un prezzo pagato valido.",
  "Enter a valid quantity to trade away.": "Inserisci una quantit\xE0 valida da scambiare.",
  "Enter an amount above zero.": "Inserisci un importo maggiore di zero.",
  "Enter how many packs are in each box.": "Inserisci quante bustine ci sono in ogni box.",
  "Enter how many.": "Inserisci la quantit\xE0.",
  "Enter the box price and pack count.": "Inserisci il prezzo del box e il numero di bustine.",
  "Enter the cash amount, or choose No cash.": "Inserisci la somma, o scegli Niente soldi.",
  "Enter the grade.": "Inserisci il voto.",
  "Enter the sale price.": "Inserisci il prezzo di vendita.",
  "Enter today's price, or its value here will be wrong.": "Inserisci il prezzo di oggi, altrimenti qui il valore \xE8 sbagliato.",
  "Enter what the {lang} one is worth, or look it up:": "Inserisci quanto vale la versione {lang}, o cercala:",
  "Enter what the card sells for now, and as a 10 and a 9.": "Inserisci a quanto si vende la carta ora, e con un 10 e un 9.",
  "Enter what you paid for one, or 0 if it was free.": "Inserisci quanto hai pagato per uno, o 0 se era gratis.",
  "Entered by hand, {date}": "Inserito a mano, {date}",
  "Equally between the people ticked": "In parti uguali tra le persone selezionate",
  "Erase everything": "Cancella tutto",
  "Erase everything?": "Cancellare tutto?",
  "Erase everything\u2026": "Cancella tutto\u2026",
  "Even the cheapest one costs more, so few are probably left.": "Anche il pi\xF9 economico costa di pi\xF9, quindi ne restano probabilmente pochi.",
  "Every item needs a quantity above zero.": "Ogni articolo deve avere una quantit\xE0 maggiore di zero.",
  "Everyone has paid their share": "Tutti hanno pagato la loro quota",
  "Everyone is square. Nobody owes anything.": "Siete in pari. Nessuno deve niente.",
  "Everyone paid their own part": "Ognuno la sua parte",
  "Everything": "Tutto",
  "Everything saved under the two becomes one product, with one history. What you paid and who owes what stay the same.": "Tutto quello che \xE8 salvato nei due diventa un solo prodotto, con una sola storia. Quanto avete pagato e i saldi non cambiano.",
  "Everything so far": "Tutto fino a oggi",
  "Everything you opened": "Tutto quello che avete aperto",
  "Everything you ordered has arrived.": "Tutto quello che avete ordinato \xE8 arrivato.",
  "Everything you spent": "Tutto quello che avete speso",
  "Exact amounts": "Importi esatti",
  "Exact amounts must add up to {amount}.": "Gli importi esatti devono sommare a {amount}.",
  "Example": "Esempio",
  "Example collection": "Collezione di esempio",
  "Excellent": "Excellent",
  "Expected back on": "Ritorno previsto",
  "Expected on": "Previsto per il",
  "Fair / Expo": "Fiera / Evento",
  "Fallers": "In calo",
  "Fee when selling, %": "Commissione di vendita, %",
  "Fees, in total": "Commissioni in tutto",
  "Fill in all three fields.": "Compila tutti e tre i campi.",
  "Find card or box": "Cerca carta o box",
  "Find one automatically": "Trovane una in automatico",
  "Find the edges again": "Trova di nuovo i bordi",
  "First {shown} of {total}. Choose a set or a language to see fewer.": "Primi {shown} di {total}. Scegli un set o una lingua per vederne meno.",
  "Foil": "Foil",
  "Follow it until it comes back from PSA, BGS or CGC": "Seguila finch\xE9 non torna da PSA, BGS o CGC",
  "For": "Per",
  "for {items}": "per {items}",
  "For Excel, Numbers or Google Sheets": "Per Excel, Numbers o Google Sheets",
  "Found on Cardmarket, but there is no picture yet.": "Trovato su Cardmarket, ma l'immagine non c'\xE8 ancora.",
  "Frame, bottom": "Cornice, sotto",
  "Frame, left": "Cornice, sinistra",
  "Frame, right": "Cornice, destra",
  "Frame, top": "Cornice, sopra",
  "French": "Francese",
  "Friends": "Amici",
  "From {from} to {to}.": "Da {from} a {to}.",
  "From {n} \xD7 {name}": "Da {n} \xD7 {name}",
  "front": "fronte",
  "Front": "Fronte",
  "Gain": "Guadagno",
  "gain after fees": "guadagno, tolte le spese",
  "Game": "Gioco",
  "Gave away or lost {n}": "Regalati o persi: {n}",
  "Gave it away or lost it": "Regalato o perso",
  "German": "Tedesco",
  "Gets back": "Deve ricevere",
  "GitHub answered with error {code}. Try again in a moment.": "GitHub ha risposto con l'errore {code}. Riprova tra poco.",
  "GitHub cannot find this repository. Check the user name and repository name, and that the token covers this repository.": "GitHub non trova questo repository. Controlla il nome utente, il nome del repository e che il token valga per questo repository.",
  'GitHub refused access. The token needs "Contents: Read and write" on this repository.': `GitHub ha negato l'accesso. Il token deve avere "Contents: Read and write" su questo repository.`,
  "GitHub rejected the access token. It may have expired. Create a new one and reconnect.": "GitHub ha rifiutato il token di accesso. Forse \xE8 scaduto. Creane uno nuovo e ricollega.",
  "GitHub user name": "Nome utente GitHub",
  "Go back": "Indietro",
  "Good": "Good",
  "Good if you want another one, but check its condition and language.": "Buono se ne vuoi un altro, ma controlla condizione e lingua.",
  "got {name} back as {co} {grade}": "ha riavuto {name} con {co} {grade}",
  "Got it back": "Tornata indietro",
  "Grade": "Voto",
  "Graded": "Gradata",
  "Grading": "Gradazione",
  "Grading company": "Societ\xE0 di gradazione",
  "Grading cost": "Costo della gradazione",
  "Grading fee": "Costo gradazione",
  "Group name": "Nome del gruppo",
  "Groups": "Gruppi",
  "Hello {name}": "Ciao {name}",
  "Highest in {n} days": "Massimo in {n} giorni",
  "Highest price in {n} days": "Prezzo pi\xF9 alto in {n} giorni",
  "Highest value": "Valore pi\xF9 alto",
  "History and undo": "Cronologia e annulla",
  "Home": "Home",
  "How": "Come",
  "How many": "Quantit\xE0",
  "How many boxes": "Quanti box",
  "How much": "Quanto",
  "in {n} days": "tra {n} giorni",
  "In all, with what you opened or sold: {amount}": "In tutto, con quello che avete aperto o venduto: {amount}",
  "In collection": "In collezione",
  "In this preview only your own photos show. Automatic pictures and picture links work in the hosted version.": "In questa anteprima si vedono solo le tue foto. Le immagini automatiche e i link alle immagini funzionano nella versione online.",
  "In total it cost you": "In tutto ti \xE8 costata",
  "Invite link": "Link di invito",
  "Invite link or code": "Link di invito o codice",
  "Invite someone": "Invita qualcuno",
  "Is grading worth it?": "Conviene gradarla?",
  "It arrived today": "\xC8 arrivato oggi",
  "It could be a single high sale, or the start of a rise.": "Pu\xF2 essere una sola vendita alta, o l'inizio di un aumento.",
  "It had been steady around {price} for two weeks. Often this is just one odd sale or very few copies on sale, so check before you act.": "Era fermo intorno a {price} da due settimane. Spesso \xE8 solo una vendita strana o ci sono pochissime copie in vendita, quindi controlla prima di muoverti.",
  "It has not cost this little since the app started following it, {n} days ago.": "Non \xE8 mai costato cos\xEC poco da quando l'app lo segue, {n} giorni fa.",
  "It has not cost this much since the app started following it, {n} days ago.": "Non \xE8 mai costato cos\xEC tanto da quando l'app lo segue, {n} giorni fa.",
  "It is already back, so the quantity cannot change.": "\xC8 gi\xE0 tornata, quindi la quantit\xE0 non pu\xF2 cambiare.",
  "It may have been deleted on another phone.": "Forse \xE8 stato eliminato da un altro telefono.",
  "It pays off if at least {need} in 100 come back as a 10.": "Conviene se almeno {need} su 100 tornano con un 10.",
  "It then costs nothing on its own and belongs to whoever shared the box. Taking it out again brings the old price back.": "Da quel momento non costa nulla da sola ed \xE8 di chi ha diviso il box. Se la togli, torna il prezzo di prima.",
  "Italian": "Italiano",
  "Item": "Articolo",
  "Items": "Articoli",
  "Japanese": "Giapponese",
  "Join a group": "Unisciti a un gruppo",
  "Join group": "Unisciti",
  "Join with invite link": "Unisciti con link di invito",
  "Joining group\u2026": "Accesso al gruppo\u2026",
  "Joining your group\u2026": "Accesso al gruppo\u2026",
  "just now": "adesso",
  "Keep editing": "Continua",
  "Keep the packs sealed and count them one by one": "Le bustine restano sigillate e le conti una per una",
  "kept by {name}": "tenuto da {name}",
  "Kept by anyone": "In mano a tutti",
  "Know when it goes above or below a price": "Per sapere quando supera o scende sotto un prezzo",
  "Korean": "Coreano",
  "Language": "Lingua",
  "Last 30 days": "Ultimi 30 giorni",
  "Last 6 months": "Ultimi 6 mesi",
  "Last synced {when}.": "Ultima sincronizzazione {when}.",
  "Lay the card flat on a dark surface and photograph it straight from above, filling most of the picture. The app marks the card edge and the inner frame; you fine-tune the lines.": "Appoggia la carta su una superficie scura e fotografala dritta dall'alto, riempiendo quasi tutta l'immagine. L'app segna il bordo della carta e la cornice interna; tu sistemi le linee.",
  "left": "sinistra",
  "Left / right": "Sinistra / destra",
  "Lets the others pay this person back with one tap.": "Permette agli altri di rimborsare questa persona con un tocco.",
  "Light": "Chiaro",
  "Lightly Played": "Lightly Played",
  "Link a card you already added": "Collega una carta gi\xE0 aggiunta",
  "Link pulled card": "Collega carta trovata",
  "linked {card} to {pack}": "ha collegato {card} a {pack}",
  "loaded the example collection": "ha caricato la collezione di esempio",
  "Loading the cards of this set\u2026": "Carico le carte di questo set\u2026",
  "Local game store": "Negozio di giochi in citt\xE0",
  "Local shop, friend\u2026": "Negozio, amico\u2026",
  "Location": "Luogo",
  "Log what you bought, who paid and when it should arrive. The app works out who owes what.": "Segna cosa avete comprato, chi ha pagato e quando dovrebbe arrivare. L'app calcola chi deve cosa.",
  "logged {price} for {name}": "ha inserito {price} per {name}",
  "Logged prices": "Prezzi inseriti",
  "Look": "Aspetto",
  "Look at the example": "Guarda l'esempio",
  "Lowest in {n} days": "Minimo in {n} giorni",
  "Lowest price in {n} days": "Prezzo pi\xF9 basso in {n} giorni",
  "Mark as opened": "Segna come aperto",
  "Mark as paid": "Segna pagato",
  "marked {amount} from {name} for {shop} as paid": "ha segnato come pagati {amount} di {name} per {shop}",
  "marked {name} as {state}": "ha segnato {name} come {state}",
  "Match my phone": "Come il telefono",
  "Me & Alex": "Io e Alex",
  "Measure the borders from a photo": "Misura i bordi da una foto",
  "Meet at entrance A, bring trade binder.": "Ritrovo ingresso A, portare raccoglitore scambi.",
  "Mint": "Mint",
  "Money": "Soldi",
  "money went to {name}": "soldi ricevuti da {name}",
  "Move the line back": "Sposta la linea indietro",
  "Move the line forward": "Sposta la linea avanti",
  "Name": "Nome",
  "Name A\u2013Z": "Nome A\u2013Z",
  "Name, set, language, or pick another version": "Nome, set, lingua, o scegli un'altra versione",
  "Near Mint": "Near Mint",
  "Needs a look": "Da controllare",
  "New event": "Nuovo evento",
  "New group": "Nuovo gruppo",
  "New note": "Nuova nota",
  "New product": "Nuovo prodotto",
  "New: {name}": "Nuovo: {name}",
  "Newest": "Pi\xF9 recenti",
  "Newsletter voucher": "Buono della newsletter",
  "Next month": "Mese successivo",
  "Next release reminders": "Promemoria prossime uscite",
  "No": "No",
  "No actions recorded yet.": "Ancora nessuna modifica.",
  "No automatic prices yet.": "Ancora nessun prezzo automatico.",
  "No balance movements yet.": "Nessun movimento sul saldo.",
  "No card in this set matches.": "Nessuna carta di questo set corrisponde.",
  "No cards in your collection yet. Add the pulled card first.": "Non hai ancora carte in collezione. Aggiungi prima la carta trovata.",
  "No cards or boxes yet": "Ancora nessuna carta o box",
  "No cash": "Niente soldi",
  "No catalog yet": "Nessun catalogo ancora",
  "No exact match on Cardmarket yet. It is checked again every day.": "Ancora nessuna corrispondenza esatta su Cardmarket. Si ricontrolla ogni giorno.",
  "No notes match these filters.": "Nessuna nota corrisponde a questi filtri.",
  "No orders yet": "Ancora nessun ordine",
  "No picture found yet. It is tried again overnight, or add your own photo.": "Nessuna immagine per ora. Stanotte si riprova, oppure aggiungi una tua foto.",
  "No picture yet.": "Ancora nessuna immagine.",
  "No picture, because it is not linked to Cardmarket.": "Nessuna immagine, perch\xE9 non \xE8 collegato a Cardmarket.",
  "No price": "Nessun prezzo",
  "No price history yet": "Ancora nessuno storico prezzi",
  "No price update for {n} days": "Prezzo non aggiornato da {n} giorni",
  "no price yet": "ancora senza prezzo",
  "No price yet": "Ancora nessun prezzo",
  "Nobody owes anything for it any more.": "Nessuno deve pi\xF9 niente per questo ordine.",
  "Nobody sells it at the usual price any more": "Nessuno lo vende pi\xF9 al prezzo di sempre",
  "Non-English / Asian": "Non inglese / Asiatico",
  "none left": "finito",
  "Not decided": "Da decidere",
  "Not here? Search everywhere": "Non c'\xE8? Cerca ovunque",
  "Not linked to Cardmarket": "Non collegato a Cardmarket",
  "Not linked to Cardmarket, so you enter its price by hand.": "Non collegato a Cardmarket, quindi il prezzo lo inserisci tu.",
  "not paid yet": "non ancora pagato",
  "Not paid yet": "Da pagare",
  "Not set": "Non indicata",
  "Note": "Nota",
  "Notes": "Note",
  "Nothing here yet": "Ancora niente qui",
  "Nothing is out for grading right now.": "Al momento non c'\xE8 niente in gradazione.",
  "Nothing matches": "Nessun risultato",
  "Nothing matches these filters.": "Niente corrisponde a questi filtri.",
  "Nothing on this day.": "Niente in questo giorno.",
  "Nothing opened yet": "Nessun articolo ancora aperto",
  "Nothing out for grading": "Niente in gradazione",
  "Often it is a worn copy, or one in another language.": "Spesso \xE8 una copia rovinata, o in un'altra lingua.",
  "On average it comes back worth {ev}. After the {fee} grading cost, that is {diff} compared with selling it as it is.": "In media torna con un valore di {ev}. Tolti {fee} di gradazione, sono {diff} rispetto a venderla cos\xEC com'\xE8.",
  "On centering alone, this {side} would pass for {grade}.": "Per la sola centratura, questo {side} andrebbe bene per un {grade}.",
  "One is on sale for {pct}% less than usual": "Ce n'\xE8 uno in vendita al {pct}% in meno del solito",
  "One less": "Una in meno",
  "One more": "Una in pi\xF9",
  "One price so far. The chart starts once there are two days of prices, which happens automatically overnight.": "Per ora c'\xE8 un solo prezzo. Il grafico parte quando ci sono due giorni di prezzi, cosa che avviene da sola durante la notte.",
  "One price so far. The chart starts once you have logged a second price.": "Per ora c'\xE8 un solo prezzo. Il grafico parte quando ne inserisci un secondo.",
  "Online shop": "Negozio online",
  "Only {n} available to send for grading.": "Ne puoi mandare a gradare solo {n}.",
  "Only {n} can go: the others are out for grading.": "Puoi togliere solo {n}: gli altri sono in gradazione.",
  "Only on this device": "Solo su questo dispositivo",
  "Only the symbol changes. Automatic prices are in euros and are not converted.": "Cambia solo il simbolo. I prezzi automatici sono in euro e non vengono convertiti.",
  "Open it": "Apri",
  "Opened": "Aperti",
  "Opened {n}": "Aperti {n}",
  "opened {n} \xD7 {name}": "ha aperto {n} \xD7 {name}",
  "Opened 1": "Aperto 1",
  "Opened once. It cost {cost} and gave {value} of cards.": "Aperto una volta. Costo {cost}, carte trovate {value}.",
  "Opened this week: {cost} of boxes and packs, {value} of cards found": "Aperto questa settimana: {cost} di box e bustine, {value} di carte trovate",
  "Opening only some of its packs?": "Apri solo alcune bustine?",
  "optional": "facoltativo",
  "Or paste a picture link": "Oppure incolla il link di un'immagine",
  "Order": "Ordine",
  "Ordered": "Ordinato",
  "Ordered on": "Ordinato il",
  "Orders": "Ordini",
  "Orders are split between them.": "Gli ordini si dividono tra loro.",
  "Other": "Altro",
  "Other fees": "Altre spese",
  "Our collection": "La nostra collezione",
  "Overdue": "In ritardo",
  "Owes": "Deve",
  "owes {name} {amount}": "deve {amount} a {name}",
  "Packs in the box": "Bustine nel box",
  "Packs per box": "Bustine per box",
  "Paid": "Pagato",
  "Paid {cost}, pulled {pulled}": "Pagato {cost}, trovato {pulled}",
  "Paid {paid}, share {share}": "Pagato {paid}, quota {share}",
  "Paid {to}": "Pagato a {to}",
  "Paid back": "Rimborsato",
  "Paid between you": "Pagato tra voi",
  "paid by {name}": "pagato da {name}",
  "Paid each": "Pagato l'uno",
  "Paid for it: {cost}. Gain: {pl}": "Pagata: {cost}. Guadagno: {pl}",
  "Paid the shop": "Ha pagato il negozio",
  "Paid, but not in the collection yet": "Pagato, ma non ancora in collezione",
  "Paste a backup you copied earlier, or choose the file. This replaces everything currently in the app, for the whole group.": "Incolla un backup copiato in precedenza, o scegli il file. Sostituisce tutto quello che c'\xE8 ora nell'app, per tutto il gruppo.",
  "Paste a backup you copied earlier, or choose the file. This replaces everything currently in the app.": "Incolla un backup copiato in precedenza, o scegli il file. Sostituisce tutto quello che c'\xE8 ora nell'app.",
  "Paste invite link": "Incolla link di invito",
  "Paste the invite link a friend sent you, or the whole message. Your other groups stay.": "Incolla il link d'invito che ti ha mandato un amico, o tutto il messaggio. Gli altri gruppi restano.",
  "Pay when it arrives": "Si paga all'arrivo",
  "Payment": "Pagamento",
  "Payments": "Pagamenti",
  "Payments need at least two people in the group.": "Per i pagamenti servono almeno due persone nel gruppo.",
  "PayPal": "PayPal",
  "PayPal.me name": "Nome PayPal.me",
  "People": "Persone",
  "Person": "Persona",
  "Pick a date.": "Scegli una data.",
  "Pick at least one person to share this.": "Seleziona almeno una persona con cui condividerlo.",
  "Pick once. It is only stored on this device.": "Scegli una volta sola. Resta salvato solo su questo dispositivo.",
  "Pick one from this phone.": "Scegline una dal telefono.",
  "Pick the order date.": "Scegli la data dell'ordine.",
  "Pick two different people.": "Scegli due persone diverse.",
  "Picked up in person": "Ritirato di persona",
  "Picture": "Immagine",
  "Picture found": "Immagine trovata",
  "Picture saved": "Immagine salvata",
  "Pin to top": "Fissa in alto",
  "pinned {name}": "ha fissato {name}",
  "Played": "Played",
  "Pok\xE9mon cards get theirs right away, everything else overnight.": "Le carte Pok\xE9mon la ricevono subito, tutto il resto durante la notte.",
  "Poor": "Poor",
  "Preorder, online shop": "Preordine, negozio online",
  "Previous month": "Mese precedente",
  "Price": "Prezzo",
  "Price alert": "Avviso di prezzo",
  "Price alerts hit": "Avvisi di prezzo scattati",
  "Price as a 10": "Prezzo come 10",
  "Price as a 9": "Prezzo come 9",
  "Price changes this week: {move}": "Variazioni di prezzo questa settimana: {move}",
  "Price each": "Prezzo l'uno",
  "Price for one": "Prezzo per uno",
  "Price history": "Storico prezzi",
  "Price if lower": "Prezzo se pi\xF9 basso",
  "Price jumping around": "Prezzo che va su e gi\xF9",
  "Price paid each": "Pagato l'uno",
  "Price per pack": "Prezzo per bustina",
  "Price update started. New prices show up in a few minutes.": "Aggiornamento prezzi avviato. I nuovi prezzi compaiono tra qualche minuto.",
  "Price: high to low": "Prezzo: dal pi\xF9 alto",
  "Price: low to high": "Prezzo: dal pi\xF9 basso",
  "Prices from {date}.": "Prezzi del {date}.",
  "Prices this week": "Prezzi questa settimana",
  "Product": "Prodotto",
  "put {item} back in the collection": "ha rimesso {item} in collezione",
  "Put them together": "Uniscili",
  "Put them together?": "Unirli?",
  "put together two copies of {name}": "ha unito due copie di {name}",
  "Received {paid}, share {share}": "Incassati {paid}, quota {share}",
  "Received from {from}": "Ricevuto da {from}",
  "Record a payment": "Registra un pagamento",
  "Record a trade": "Registra uno scambio",
  "recorded {amount} from {from} to {to}": "ha registrato {amount} da {from} a {to}",
  "recorded a trade": "ha registrato uno scambio",
  "recorded a trade with {who}": "ha registrato uno scambio con {who}",
  "Release": "Uscita",
  "Reminder": "Promemoria",
  "Remove": "Rimuovi",
  "Remove {name}?": "Rimuovere {name}?",
  "Remove from collection?": "Rimuovere dalla collezione?",
  "Remove the picture": "Rimuovi l'immagine",
  "Remove this person?": "Rimuovere questa persona?",
  "removed {n} \xD7 {name}": "ha tolto {n} \xD7 {name}",
  "Removed {name}": "Rimosso {name}",
  "removed {name} from the collection": "ha rimosso {name} dalla collezione",
  "removed {name} from the group": "ha tolto {name} dal gruppo",
  "removed {name} from the watchlist": "ha rimosso {name} dagli osservati",
  "Removes this group from this phone. Data stays in its GitHub repository.": "Rimuove questo gruppo da questo telefono. I dati restano nel suo repository GitHub.",
  "Removes this local group and all its data from this phone.": "Rimuove questo gruppo locale e tutti i suoi dati da questo telefono.",
  "Report copied. Paste it into your group chat.": "Resoconto copiato. Incollalo nella chat di gruppo.",
  "Repository name": "Nome del repository",
  "Restore": "Ripristina",
  "Restore a backup": "Ripristina un backup",
  "Result": "Risultato",
  "Returning": "Di ritorno",
  "right": "destra",
  "Risers": "In salita",
  "Rotate": "Ruota",
  "Sales": "Vendite",
  "Sam wanted the bigger share": "Sam voleva la quota pi\xF9 grande",
  "Save": "Salva",
  "Save a backup": "Salva un backup",
  "Save alert": "Salva avviso",
  "Save graded card": "Salva la carta gradata",
  "Save note": "Salva nota",
  "Save order": "Salva ordine",
  "Save payment": "Salva pagamento",
  "Save price": "Salva prezzo",
  "Save pulled cards": "Salva carte trovate",
  "Save the packs as": "Salva le bustine come",
  "Save to this card": "Salva su questa carta",
  "Save trade": "Salva scambio",
  "Saved": "Salvato",
  "saved note {name}": "ha salvato la nota {name}",
  "Saving the photo\u2026": "Salvataggio della foto\u2026",
  "Saving\u2026": "Salvataggio\u2026",
  "Sealed": "Sigillato",
  "Search above for what you are getting.": "Cerca qui sopra quello che ricevi.",
  "Search Cardmarket\u2026": "Cerca su Cardmarket\u2026",
  "Search everywhere": "Cerca ovunque",
  "Search for it on Cardmarket": "Cercalo su Cardmarket",
  "Search in this set": "Cerca in questo set",
  "Search notes\u2026": "Cerca nelle note\u2026",
  "Search your collection": "Cerca tra le tue\u2026",
  "Searching Cardmarket and nightly prices work in the hosted version. Until then, enter prices by hand.": "La ricerca su Cardmarket e i prezzi di ogni notte funzionano nella versione online. Intanto inserisci i prezzi a mano.",
  "Searching\u2026": "Ricerca\u2026",
  "Sections": "Sezioni",
  "See all {n}": "Vedi tutti ({n})",
  "See it on Cardmarket": "Vedilo su Cardmarket",
  "See the opening": "Vedi l'apertura",
  "Select all and copy the text in the box.": "Seleziona tutto e copia il testo nel riquadro.",
  "Sell": "Vendi",
  "Sell or remove": "Vendi o togli",
  "Sells for about {price}.": "Si vende a circa {price}.",
  "Sells now for": "Ora si vende a",
  "Send for grading": "Manda a gradare",
  "Send this to your friends in a private chat. Anyone who has it can read and change your shared data, so do not post it publicly. On iPhone, opening this link in Safari lets them add it straight to the Home Screen.": "Invia questo link ai tuoi amici in una chat privata. Chi lo riceve pu\xF2 vedere e modificare i dati condivisi, quindi non pubblicarlo online. Su iPhone, aprendolo in Safari possono aggiungerlo direttamente alla schermata Home.",
  "sent {name} to {co}": "ha inviato {name} a {co}",
  "Sent a card to PSA, BGS or CGC? Follow it here, with what it cost, until it comes back.": "Hai mandato una carta a PSA, BGS o CGC? Seguila qui, con quanto \xE8 costata, finch\xE9 non torna.",
  "Sent on": "Inviato il",
  "Sent on {date}": "Inviato il {date}",
  "Service level": "Livello di servizio",
  "Set": "Set",
  "set an alert on {name}": "ha impostato un avviso su {name}",
  "Set up sharing": "Attiva la condivisione",
  "Settled up": "Pareggiato",
  "Share it and everyone sees the same orders, with prices updated every night.": "Condividila e tutti vedete gli stessi ordini, con i prezzi aggiornati ogni notte.",
  "Share of {total} paid by {name}": "Quota su {total} pagati da {name}",
  "Share of {total} received by {name}": "Quota su {total} incassati da {name}",
  "Share: {amount}": "Quota: {amount}",
  "Shared with your group": "Condiviso con il gruppo",
  "Shipped": "Spedito",
  "Shipping": "Spedizione",
  "Shipping per item sold": "Spedizione per ogni articolo venduto",
  "Shipping you paid": "Spedizione pagata da te",
  "Shop or seller": "Negozio o venditore",
  "Show me an example": "Mostrami un esempio",
  "Show more ({n} left)": "Mostra altre ({n} rimaste)",
  "Show when something has been yours for a year": "Mostra quando qualcosa \xE8 tuo da un anno",
  "Single": "Carta singola",
  "Singles": "Singole",
  "So the others can see who changed what. Pick once, it is only stored on this device.": "Cos\xEC gli altri vedono chi ha cambiato cosa. Scegli una volta sola: resta solo su questo dispositivo.",
  "sold": "venduta",
  "sold {n} \xD7 {name}": "ha venduto {n} \xD7 {name}",
  "Sold {n} for {amount}": "Venduti {n} per {amount}",
  "Sold in the last 30 days for": "Venduto negli ultimi 30 giorni a",
  "Sold in the last 7 days for": "Venduto negli ultimi 7 giorni a",
  "Sold it": "Venduto",
  "Sold one for {amount}": "Venduto per {amount}",
  "Sold yesterday for": "Venduto ieri a",
  "Sold yesterday for {pct}% less than usual": "Venduto ieri al {pct}% in meno del solito",
  "Sold yesterday for {pct}% more than usual": "Venduto ieri al {pct}% in pi\xF9 del solito",
  "Some of these packs were already sold, traded or opened. Delete that first.": "Alcune di queste bustine sono gi\xE0 state vendute, scambiate o aperte. Elimina prima quello.",
  "Some of these were already sold, opened or traded. Delete that first.": "Alcuni sono gi\xE0 stati venduti, aperti o scambiati. Elimina prima quello.",
  "Someone": "Qualcuno",
  "Something went wrong while connecting.": "Qualcosa \xE8 andato storto durante il collegamento.",
  "Something you got in this trade was already sold, opened or traded. Delete that first.": "Qualcosa che hai ricevuto in questo scambio \xE8 gi\xE0 stato venduto, aperto o scambiato. Elimina prima quello.",
  "Sort": "Ordina",
  "Sort by": "Ordina per",
  "Spanish": "Spagnolo",
  "Spent": "Speso",
  "Spent per month": "Spesa per mese",
  "Spent this week: {amount}": "Speso questa settimana: {amount}",
  "Spiked {pct}% and came back": "Picco del {pct}% e poi rientrato",
  "Split": "Divisione",
  "split {n} \xD7 {name} into {packs} packs": "ha diviso {n} \xD7 {name} in {packs} bustine",
  "Split into packs": "Dividi in bustine",
  "Split it into packs first": "Prima dividilo in bustine",
  "Start with your own": "Inizia con i tuoi dati",
  "Starting to fall": "Inizia a scendere",
  "Starting to rise": "Inizia a salire",
  "Status": "Stato",
  "Stays on this phone. It should open only this one repository.": "Resta su questo telefono. Dovrebbe aprire solo questo repository.",
  "Still sealed it would be worth {sealed} today.": "Ancora sigillato oggi varrebbe {sealed}.",
  "Storage": "Posizione",
  "Stored on GitHub in {repo}.": "Salvato su GitHub in {repo}.",
  "Submission number": "Numero invio",
  "Submitted": "Inviata",
  "Swap it for something else, with or without cash": "Dallo in cambio di altro, con o senza soldi",
  "Switch": "Passa",
  "Switch group": "Cambia gruppo",
  "switched {name} back to the automatic price": "ha riportato {name} al prezzo automatico",
  "Switched to {name}": "Passato a {name}",
  "Sync now": "Sincronizza ora",
  "Sync problem": "Problema di sincronizzazione",
  "Synced": "Sincronizzato",
  "Take a photo": "Scatta una foto",
  "Take a photo and see how even the borders are.": "Fai una foto e guarda quanto sono uguali i bordi.",
  "Take it out": "Togli",
  "Take this card out of the box?": "Togliere questa carta dal box?",
  "Tap what you pulled": "Tocca le carte trovate",
  "Tell us when it goes": "Avvisa quando va",
  "Tell us when it goes above {price}": "Avvisa quando sale sopra {price}",
  "Tell us when it goes below {price}": "Avvisa quando scende sotto {price}",
  "That does not look like a valid invite link.": "Non sembra un link di invito valido.",
  "That file is not a picture the browser can open.": "Questo file non \xE8 un'immagine che il browser riesce ad aprire.",
  "That is not a valid backup. Paste the whole text, starting with { and ending with }.": "Non \xE8 un backup valido. Incolla tutto il testo, dall'inizio con { alla fine con }.",
  "The {lang} one sells for about {price}. Leave this empty to use that.": "La versione {lang} si vende a circa {price}. Lascia vuoto per usare quel prezzo.",
  "The app could not find the inner frame on its own. Drag the green lines to it.": "L'app non \xE8 riuscita a trovare da sola la cornice interna. Trascina l\xEC le linee verdi.",
  "The balances change back.": "I saldi tornano come prima.",
  "The binder club": "Il club del raccoglitore",
  "The card stays in your collection. The grading cost leaves the balances.": "La carta resta in collezione. Il costo della gradazione esce dai saldi.",
  "The cash already covers what you paid, plus {gain}. What you get counts as free.": "I soldi coprono gi\xE0 quanto avevi pagato, pi\xF9 {gain}. Quello che ricevi conta come gratis.",
  "The gain on Home only looks at what you still hold. Cards pulled from a box count as free there, because the money went into the box. This one counts the box too.": "Il guadagno in Home guarda solo quello che avete ancora. L\xEC le carte trovate in un box contano come gratis, perch\xE9 i soldi sono andati nel box. Qui conta anche il box.",
  "The graded card was already sold or traded. Delete that first.": "La carta gradata \xE8 gi\xE0 stata venduta o scambiata. Elimina prima quello.",
  "The link must start with https://": "Il link deve iniziare con https://",
  "The money for this is already counted in the order it came from.": "I soldi sono gi\xE0 contati nell'ordine da cui arriva.",
  "The nightly price stops counting for it until you switch back on its page.": "Il prezzo di ogni notte non conta pi\xF9 finch\xE9 non torni indietro dalla sua pagina.",
  "The people, orders and prices here are made up so you can look around.": "Persone, ordini e prezzi qui sono inventati, per farti dare un'occhiata.",
  "The picture was removed.": "L'immagine \xE8 stata tolta.",
  "The result can be saved to {name}.": "Il risultato si pu\xF2 salvare su {name}.",
  "The rise did not last, so the old price is probably the real one.": "L'aumento non \xE8 durato, quindi il prezzo vero \xE8 probabilmente quello di prima.",
  "The same entry was changed again after this: {list}. Undoing goes back to before all of it.": "La stessa voce \xE8 stata modificata ancora dopo: {list}. Annullando si torna a prima di tutto questo.",
  "The shared data file in the repository is damaged.": "Il file dei dati condivisi nel repository \xE8 danneggiato.",
  'The token is not allowed to start the price robot. Add "Actions: Read and write" to the token, or start it from the Actions tab on GitHub.': 'Il token non pu\xF2 avviare il robot dei prezzi. Aggiungi "Actions: Read and write" al token, oppure avvialo dalla scheda Actions su GitHub.',
  "There are no automatic pictures for this game.": "Per questo gioco non ci sono immagini automatiche.",
  "This card is already out for grading.": "Questa carta \xE8 gi\xE0 in gradazione.",
  "This card is out for grading. Mark it as back first.": "Questa carta \xE8 in gradazione. Prima segnala come tornata.",
  "This device only": "Non condiviso",
  "This does not look like a backup from this app.": "Non sembra un backup di questa app.",
  "This form has not been saved.": "Non \xE8 ancora stato salvato.",
  "This is everything in the app. Keep a copy somewhere safe. To bring it back, use Restore a backup in Settings.": "Qui c'\xE8 tutto quello che \xE8 nell'app. Tienine una copia al sicuro. Per rimetterla, usa Ripristina un backup nelle Impostazioni.",
  "This measures centering only. Corners, edges and surface count just as much, and a photo taken at an angle gives wrong numbers. PSA limits are its published ones; BGS and CGC figures are the commonly quoted ones.": "Misura solo la centratura. Angoli, bordi e superficie contano altrettanto, e una foto scattata storta d\xE0 numeri sbagliati. I limiti PSA sono quelli pubblicati; i valori BGS e CGC sono quelli citati di solito.",
  "This order is gone": "Questo ordine non c'\xE8 pi\xF9",
  "This preview cannot reach GitHub. Sharing with your friends, automatic prices and automatic pictures work in the hosted version. See the setup guide.": "Questa anteprima non pu\xF2 raggiungere GitHub. La condivisione con gli amici, i prezzi automatici e le immagini automatiche funzionano nella versione online. Vedi la guida all'installazione.",
  "This product is gone": "Questo prodotto non c'\xE8 pi\xF9",
  "This screen hit a problem": "Questa schermata ha avuto un problema",
  'This token can read the repository but not write to it. Give it "Contents: Read and write".': 'Questo token pu\xF2 leggere il repository ma non scriverci. Dagli "Contents: Read and write".',
  "This uses the price you entered, not the nightly one.": "Qui conta il prezzo che hai inserito, non quello di ogni notte.",
  "This week it changes more than twice as much per day as in the last month.": "Questa settimana cambia ogni giorno pi\xF9 del doppio rispetto all'ultimo mese.",
  "This week it costs less on average than over the last month.": "Questa settimana costa in media meno che nell'ultimo mese.",
  "This week it costs more on average than over the last month.": "Questa settimana costa in media pi\xF9 che nell'ultimo mese.",
  "This year": "Quest'anno",
  "Three boxes, one each": "Tre box, uno a testa",
  "Tick at least one person to share this order.": "Seleziona almeno una persona con cui dividere l'ordine.",
  "Time": "Ora",
  "Title": "Titolo",
  "To pay when it arrives": "Da pagare all'arrivo",
  "To search Cardmarket and get prices every night, set up sharing in Settings. Until then, enter prices by hand.": "Per cercare su Cardmarket e avere i prezzi ogni notte, attiva la condivisione nelle Impostazioni. Intanto inserisci i prezzi a mano.",
  "To settle up": "Per pareggiare i conti",
  "today": "oggi",
  "Today": "Oggi",
  "tomorrow": "domani",
  "Too far off centre for PSA 6 or better.": "Troppo fuori centro per un PSA 6 o superiore.",
  "Tools": "Strumenti",
  "top": "sopra",
  "Top / bottom": "Sopra / sotto",
  "Total": "Totale",
  "Total {amount}": "Totale {amount}",
  "Tournament": "Torneo",
  "Track parcel": "Traccia il pacco",
  "Tracking link or number": "Link o numero di tracciamento",
  "Trade": "Scambio",
  "Trade it": "Scambia",
  "Traded {n}": "Scambiati: {n}",
  "Traded {n} with {who}": "Scambiati con {who}: {n}",
  "Traded with": "Scambiato con",
  "Traded with {who}": "Scambiato con {who}",
  "Trades": "Scambi",
  "Try a different filter or search.": "Prova un altro filtro o un'altra ricerca.",
  "Try again": "Riprova",
  "Type": "Tipo",
  "Type a name, for example Umbreon ex": "Scrivi un nome, per esempio Umbreon ex",
  "Type its name": "Scrivi il nome",
  "undid: {text}": "ha annullato: {text}",
  "Undo": "Annulla",
  "Undo anyway": "Annulla comunque",
  "Undo this and lose later changes?": "Annullare e perdere le modifiche successive?",
  "Undone": "Annullato",
  "Unlink pulled card": "Scollega carta",
  "unlinked {card}": "ha scollegato {card}",
  "unpinned {name}": "ha tolto {name} da in alto",
  "Unusual one-day move: {pct}%": "Movimento insolito in un giorno: {pct}%",
  "Up {n} days in a row": "In salita da {n} giorni di fila",
  "Up {pct}% all of a sudden": "+{pct}% all'improvviso",
  "Up to date": "Tutto aggiornato",
  "Update": "Aggiorna",
  "Update prices now": "Aggiorna i prezzi ora",
  "updated {name}": "ha aggiornato {name}",
  "updated {name} in the collection": "ha aggiornato {name} nella collezione",
  "updated {name} on the watchlist": "ha aggiornato {name} negli osservati",
  "updated the grading of {name}": "ha aggiornato la gradazione di {name}",
  "Use automatic price": "Usa prezzo automatico",
  "Use the camera now.": "Usa subito la fotocamera.",
  "Use this if it is not listed on Cardmarket": "Usalo se non compare su Cardmarket",
  "Usual change in a day": "Variazione normale in un giorno",
  "Usual price (Cardmarket trend)": "Prezzo abituale (tendenza Cardmarket)",
  "Value": "Valore",
  "We added cash": "Abbiamo aggiunto soldi",
  "We received cash": "Abbiamo ricevuto soldi",
  "Weekly card report, {from} to {to}": "Resoconto settimanale delle carte, dal {from} al {to}",
  "Weekly report": "Resoconto settimanale",
  "What everyone changed, newest first.": "Cosa ha cambiato ognuno, dal pi\xF9 recente.",
  "What happened": "Cosa \xE8 successo",
  "What is your name?": "Come ti chiami?",
  "What it is worth today, if the automatic price is wrong or missing": "Quanto vale oggi, se il prezzo automatico \xE8 sbagliato o manca",
  "What one is worth": "Quanto vale una",
  "What one is worth now": "Quanto vale ora una",
  "What one is worth now (optional)": "Quanto vale ora uno (facoltativo)",
  "What to show": "Cosa mostrare",
  "What you add to the collection counts as paid by each for their own part, unless you say who paid.": "Quello che aggiungete alla collezione conta come pagato da ognuno per la sua parte, se non indicate chi ha pagato.",
  "What you gave comes back to your collection, and what you got leaves it.": "Quello che hai dato torna in collezione, e quello che hai ricevuto ne esce.",
  "What you get counts as having cost {cost}.": "Quello che ricevi conta come pagato {cost}.",
  "What you opened cost": "Costo di ci\xF2 che hai aperto",
  "what you paid": "quanto hai pagato",
  "Where": "Dove",
  "Who changed what, and take it back": "Chi ha cambiato cosa, e come tornare indietro",
  "Who got it": "Chi li ha ricevuti",
  "Who got the money": "Chi ha ricevuto i soldi",
  "Who is using this phone?": "Chi usa questo telefono?",
  "Who keeps it": "Chi lo tiene",
  "Who paid": "Chi ha pagato",
  "Who paid or received cash": "Chi ha pagato o ricevuto i soldi",
  "Who paid the shop": "Chi ha pagato il negozio",
  "Who pays what": "Chi paga cosa",
  "Who shares it": "Chi partecipa",
  "Who shares the cost": "Chi divide il costo",
  "Whose it is": "Di chi \xE8",
  "Worth": "Vale",
  "Worth a look": "Da tenere d'occhio",
  "Worth each": "Valore l'uno",
  "Worth now": "Vale ora",
  "Worth of what you hold now": "Valore di quello che avete ora",
  "Worth today if still sealed": "Oggi, ancora sigillato",
  "Write down releases, fairs, or what to look for. Everyone in the group sees it.": "Scrivi uscite, fiere o cosa cercare. Lo vede tutto il gruppo.",
  "Write notes, release plans, fair checklist\u2026": "Scrivi appunti, piani per uscite, lista per fiere\u2026",
  "yesterday": "ieri",
  "you": "te",
  "You": "Tu",
  "You already have this alert.": "Questo avviso c'\xE8 gi\xE0.",
  "You also have this saved a second time{lang}, so its history is in two places.": "Questo prodotto \xE8 salvato due volte{lang}, quindi la sua storia \xE8 divisa in due.",
  "You can add the others right after, in Settings.": "Gli altri li aggiungi subito dopo, nelle Impostazioni.",
  "You can still undo it in Settings, under History.": "Puoi ancora annullarlo da Impostazioni, in Cronologia.",
  "You do not hold enough {name}.": "Non hai abbastanza {name}.",
  "You get back": "Devi ricevere",
  "You give": "Dai",
  "You keep {net}, {profit} compared with what you paid.": "Ti restano {net}, {profit} rispetto a quanto hai pagato.",
  "You keep {net}.": "Ti restano {net}.",
  "You need at least one group.": "Serve almeno un gruppo.",
  "You only hold {n}.": "Ne hai solo {n}.",
  "You owe": "Devi",
  "you owe {name} {amount}": "devi {amount} a {name}",
  "You owe {name} {amount}": "Devi {amount} a {name}",
  "You paid {cost}": "Pagato {cost}",
  "you paid {cost} for these": "li avete pagati {cost}",
  "You paid {to}": "Hai pagato {to}",
  "You receive": "Ricevi",
  "You still owe {amount}": "Devi ancora {amount}",
  "You will be asked who paid when it arrives.": "Quando arriva ti verr\xE0 chiesto chi ha pagato.",
  "You will see it on Home when it happens.": "Quando succede lo vedi nella Home.",
  "Your {lang} price, {date}": "Il tuo prezzo ({lang}), {date}",
  "Your data stays on this phone and with the group. This phone just stops getting and sending changes.": "I dati restano su questo telefono e al gruppo. Questo telefono smette solo di ricevere e inviare modifiche.",
  "Your group's data lives in a private GitHub repository. Enter its name and the key that opens it. The setup guide explains how to get both.": "I dati del gruppo stanno in un repository privato su GitHub. Inserisci il nome e la chiave che lo apre. La guida spiega come ottenerli.",
  "Your name": "Il tuo nome",
  "Your own data stays as it is": "I tuoi dati restano come sono",
  "Your own price, {date}": "Il tuo prezzo, {date}",
  "Your share": "La tua quota",
  "Yours for a year on {date}": "Tuo da un anno il {date}",
  "Yours for over a year": "Tuo da oltre un anno",
  "Foil {price}": "Foil {price}",
  "No match. Try fewer words or clear the filters.": "Nessun risultato. Prova con meno parole o azzera i filtri.",
  "No match. Try fewer words, or only the number printed on the card.": "Nessun risultato. Prova con meno parole, o solo con il numero stampato sulla carta.",
  "Any language": "Ogni lingua",
  "Set name not known": "Nome del set non noto",
  "Promos and special products": "Promo e prodotti speciali",
  "version {n} of {of}": "versione {n} di {of}",
  "no price": "senza prezzo",
  "Nothing for \u201C{q}\u201D. Showing \u201C{fixed}\u201D.": "Niente per \u201C{q}\u201D. Ecco \u201C{fixed}\u201D.",
  "No card with that number. Showing every card with that name.": "Nessuna carta con quel numero. Ecco tutte quelle con quel nome.",
  "There is no search for this game. Type the name below.": "Per questo gioco non c'\xE8 la ricerca. Scrivi il nome qui sotto.",
  "The {game} list could not be loaded. Check your connection and try again.": "Non riesco a caricare l'elenco di {game}. Controlla la connessione e riprova.",
  "The {game} list is not here yet. It is fetched every night. Until then you can add it by hand.": "L'elenco di {game} non c'\xE8 ancora. Arriva ogni notte: intanto puoi aggiungerla a mano.",
  "Name or number on the card": "Nome o numero sulla carta",
  "Filters": "Filtri",
  "Keep the one I had": "Tieni quella di prima",
  "Not listed? Type it in yourself": "Non c'\xE8? Scrivila tu",
  "Search it on Cardmarket instead": "Cercala su Cardmarket",
  "Unlink it from Cardmarket": "Scollegala da Cardmarket",
  "Foil or reverse holo": "Foil o reverse holo",
  "Graded (PSA, BGS, CGC\u2026)": "Gradata (PSA, BGS, CGC\u2026)",
  "Umbreon 161/131, OP09-118, box 151\u2026": "Umbreon 161/131, OP09-118, box 151\u2026",
  "See it on Cardmarket \u2197": "Vedi su Cardmarket \u2197",
  "Edit name": "Modifica nome",
  "Filters ({n})": "Filtri ({n})",
  "Search for it and tap it in the list, or type it in yourself.": "Cercala e toccala nell'elenco, oppure scrivila tu.",
  "Did it come out of something you opened?": "\xC8 uscita da qualcosa che hai aperto?",
  "Who keeps it, storage and note (optional)": "Chi la tiene, posto e nota (facoltativo)",
  "Use {price}": "Usa {price}",
  "Prices change a lot by language.": "Il prezzo cambia molto in base alla lingua.",
  "This price is for {page} cards, but yours is {lang}. Pick the right one so the price is right.": "Questo prezzo \xE8 per carte {page}, ma la tua \xE8 {lang}. Scegli quella giusta per avere il prezzo corretto.",
  "Pick the right one": "Scegli quella giusta",
  "You have {n}": "Ne hai {n}",
  "Nothing with that name.": "Niente con questo nome.",
  "What did you open?": "Cosa hai aperto?",
  "What did you sell?": "Cosa hai venduto?",
  "There is no box or pack in the collection yet. Add it first, then open it.": "Non ci sono ancora box o bustine in collezione. Aggiungilo, poi aprilo.",
  "There is nothing in the collection yet. Add it first, then sell it.": "In collezione non c'\xE8 ancora niente. Aggiungi l'oggetto, poi vendilo.",
  "This Cardmarket page is for {page} cards, not {lang} ones, so the price would be wrong.": "Questa pagina di Cardmarket \xE8 per carte {page}, non {lang}: il prezzo sarebbe sbagliato.",
  "Find the {lang} one": "Trova quella {lang}",
  "It arrived": "\xC8 arrivato",
  "Service level, tracking and note (optional)": "Tipo di servizio, spedizione e nota (facoltativo)",
  "traded {gave} for {got}": "ha dato {gave} in cambio di {got}",
  "traded {gave} for {got} with {who}": "ha dato {gave} a {who} in cambio di {got}",
  "Scan a card": "Inquadra una carta",
  "Scan the card": "Inquadra la carta",
  "Scan the cards": "Inquadra le carte",
  "Next card": "Prossima carta",
  "Scan again": "Riprova",
  "The photo stays on your phone. A sleeve is fine; tilt the card if light reflects on it.": "La foto resta sul telefono. La bustina va bene; se la carta fa riflesso, inclinala un po'.",
  "Looking for it\u2026": "La cerco\u2026",
  "Fit the card inside the frame": "Metti la carta dentro la cornice",
  "Getting ready\u2026": "Un attimo\u2026",
  "Getting the {game} pictures ready. This happens once, about {n} MB.": "Preparo le immagini di {game}. Succede una volta sola, circa {n} MB.",
  "Zoom in": "Ingrandisci",
  "Zoom out": "Rimpicciolisci",
  "Use another camera": "Usa un'altra fotocamera",
  "The camera stopped.": "La fotocamera si \xE8 fermata.",
  "The camera is not allowed. Turn it on for this app in your phone settings, or choose a photo.": "La fotocamera non \xE8 autorizzata. Attivala per questa app nelle impostazioni del telefono, oppure scegli una foto.",
  "No camera here. Choose a photo instead.": "Qui non c'\xE8 una fotocamera. Scegli una foto.",
  "Is it this one?": "\xC8 questa?",
  "Which one is it?": "Quale di queste \xE8?",
  "None of these? Search \u201C{name}\u201D": "Nessuna di queste? Cerca \u201C{name}\u201D",
  "Not found yet. Fill the frame and keep it straight. Only single cards can be scanned, not boxes.": "Non l'ho ancora trovata. Riempi la cornice e tieni la carta dritta. Si possono scansionare solo le carte singole, non i box.",
  "Not found yet. The pictures of {games} are still on their way.": "Non l'ho ancora trovata. Le immagini di {games} stanno ancora arrivando.",
  "Still getting the pictures of {games} (once, about {n} MB). The other games already work.": "Sto ancora scaricando le immagini di {games} (una volta sola, circa {n} MB). Gli altri giochi funzionano gi\xE0.",
  "Cards from {games} are not recognised yet.": "Le carte di {games} non vengono ancora riconosciute.",
  "Get their pictures ({n} MB)": "Scarica le loro immagini ({n} MB)",
  "Getting the {game} names and prices\u2026": "Prendo nomi e prezzi di {game}\u2026",
  "This phone cannot look through all games at once, so it needs to know the game.": "Questo telefono non riesce a cercare in tutti i giochi insieme, quindi deve sapere il gioco.",
  "No card found in this photo. Try one taken straight from above, with the card filling most of it. Boxes cannot be scanned.": "In questa foto non trovo nessuna carta. Prova con una scattata dritta dall'alto, con la carta che la riempie quasi tutta. I box non si possono scansionare.",
  "No {game} card found in this photo. Try one taken straight from above, with the card filling most of it.": "In questa foto non trovo nessuna carta di {game}. Prova con una scattata dritta dall'alto, con la carta che la riempie quasi tutta.",
  "Settings": "Impostazioni",
  "What do you want to add?": "Cosa vuoi aggiungere?",
  "Add a card or box": "Aggiungi una carta o un box",
  "Search by name or number": "Cercala per nome o numero",
  "Opened a box": "Box aperto",
  "Sold": "Venduto",
  "Event": "Evento",
  "Show as": "Mostra come",
  "Pictures": "Immagini",
  "List": "Elenco",
  "Filter": "Filtra",
  "Done": "Fatto",
  "This is me, on this phone": "Sono io, su questo telefono",
  "Nobody picked yet": "Ancora nessuno",
  "Only {name}": "Solo {name}",
  "{names}, by shares": "{names}, a quote",
  "{names}, exact amounts": "{names}, importi esatti",
  "Everyone, equal parts": "Tutti, in parti uguali",
  "{names}, equal parts": "{names}, in parti uguali",
  "I have it": "Ce l'ho gi\xE0",
  "It still has to arrive": "Deve ancora arrivare",
  "Shipping, discount and note (optional)": "Spedizione, sconto e nota (facoltativo)",
  "How, for which order, note (optional)": "Come, per quale ordine, nota (facoltativo)",
  "Fees, shipping and where": "Commissioni, spedizione e dove",
  "To not lose money, sell each at {price} or more.": "Per non perderci, vendi ognuno ad almeno {price}.",
  "How it adds up": "Da dove viene il conto",
  "Last day, place, game and details (optional)": "Ultimo giorno, luogo, gioco e dettagli (facoltativo)",
  "Last day": "Ultimo giorno",
  "Text": "Testo",
  "Category and date (optional)": "Categoria e data (facoltativo)",
  "The whole picture": "Il quadro completo",
  "See the order": "Vedi l'ordine",
  "See the card": "Vedi la carta",
  "Name, prices and fees": "Nome, prezzi e commissioni",
  "These are the same for everyone in the group.": "Valgono per tutto il gruppo.",
  "Backup and export": "Backup ed esportazione",
  "A copy of everything, to keep somewhere safe": "Una copia di tutto, da tenere al sicuro",
  "Replaces everything with the copy you saved": "Sostituisce tutto con la copia salvata",
  "Add your first card or box. Everything you add with + shows up here.": "Aggiungi la prima carta o il primo box. Tutto quello che aggiungi con + compare qui.",
  "With what you opened or sold": "Contando ci\xF2 che hai aperto o venduto",
  "By person and by game": "Per persona e per gioco",
  "Yours": "In collezione",
  "Search a card by name or number, or scan it with the camera.": "Cerca una carta per nome o numero, oppure inquadrala con la fotocamera.",
  "Open a box or pack and note the good cards. Here you see if it was worth it.": "Apri un box o una bustina e segna le carte belle. Qui vedi se ne \xE8 valsa la pena.",
  "Open a box or pack": "Apri un box o una bustina",
  "{n} card pulled": "{n} carta trovata",
  "{n} cards pulled": "{n} carte trovate",
  "no cards noted": "nessuna carta segnata",
  "{n} packs from {name}": "{n} bustine da {name}",
  "Got {n} for free": "Avuti {n} gratis",
  "Bought {n} for {price} each": "Comprati {n} a {price} l'uno",
  "More": "Altro",
  "Add another": "Aggiungine un altro",
  "Out for grading at {co}": "In gradazione da {co}",
  "Less": "Meno",
  "More about the price": "Altro sul prezzo",
  "Centering: {sides}": "Centratura: {sides}",
  "History": "Storia",
  "See how it adds up": "Vedi da dove viene il conto",
  "{from} owes {to} {amount}": "{from} deve {amount} a {to}",
  "Who owes whom": "Chi deve a chi",
  "Nobody owes anything right now.": "Al momento nessuno deve niente.",
  "No money spent yet": "Ancora nessuna spesa",
  "What you buy, sell and pay back shows up here by itself.": "Quello che compri, vendi e restituisci compare qui da solo.",
  "Sold for": "Venduto per",
  "Money in and out": "Entrate e uscite",
  "Show all {n}": "Mostra tutti ({n})",
  "This phone": "Questo telefono",
  "History and data": "Cronologia e dati",
  "The same for the whole group": "Uguali per tutto il gruppo",
  "Centering, grading and price per pack": "Centratura, gradazione e prezzo a bustina",
  "Spreadsheet, save, restore or erase": "Foglio di calcolo, salva, ripristina o cancella",
  "Who shares the cash": "Chi divide i contanti",
  "Pulled from {name}": "Trovata in {name}",
  "From a box, since it was pulled": "Da un box, da quando \xE8 stata trovata",
  "from a box": "da un box",
  "{n} from a box": "{n} da un box",
  "Worth when pulled": "Valore quando trovata",
  "Since it was pulled": "Da quando \xE8 stata trovata",
  "Got it for free": "Avuto gratis",
  "Bought for {price}": "Comprato a {price}",
  "Opened more than once": "Aperti pi\xF9 di una volta",
  "Edit {name}": "Modifica {name}",
  "Line": "Linea",
  "Value and paid": "Valore e pagato",
  "Gain or loss": "Guadagno o perdita",
  "Gain in %": "Guadagno in %",
  "What the graph shows": "Cosa mostra il grafico",
  "Mark the days you bought, sold or opened something": "Segna i giorni in cui avete comprato, venduto o aperto qualcosa",
  "Touch a dot to see what it was.": "Tocca un punto per vedere cos'era.",
  "Show how much prices changed in this period": "Mostra quanto sono cambiati i prezzi nel periodo",
  "Each card counts from the day you got it.": "Ogni carta conta dal giorno in cui l'avete presa.",
  "Opened {name}": "Aperto {name}",
  "Bought {name}": "Comprato {name}",
  "Sold {name}": "Venduto {name}",
  "Got {name} in a trade": "Avuto {name} in uno scambio",
  "Traded away {name}": "Dato via {name} in uno scambio",
  "Gave away or lost {name}": "Regalato o perso {name}",
  "Pulled {name}": "Trovato {name}",
  "Pulled {n} card": "{n} carta trovata",
  "Pulled {n} cards": "{n} carte trovate",
  "and {n} more": "e altri {n}",
  "Gain or loss over time": "Guadagno o perdita nel tempo",
  "Max": "Max",
  "Price changes in this period": "Variazione dei prezzi nel periodo",
  "they came free or out of a box": "avute gratis o trovate in un box",
  "Only: {names}": "Solo: {names}",
  "Search every card and box": "Cerca tra tutte le carte e i box",
  "Kind of product": "Tipo di prodotto",
  "All of them": "Tutte",
  "Any grade": "Qualsiasi voto",
  "{n} and up": "{n} o pi\xF9",
  "Number": "Numero",
  "Rarity": "Rarit\xE0",
  "The search needs the nightly price lists. They come with sharing: set it up in Settings.": "La ricerca usa i listini aggiornati ogni notte. Arrivano con la condivisione: attivala nelle Impostazioni.",
  "Getting the {game} list\u2026": "Carico l'elenco di {game}\u2026",
  "{n} card": "{n} carta",
  "{n} cards": "{n} carte",
  "a box": "un box",
  "Boxes": "Box",
  "Cards": "Carte",
  "Card, number or box": "Carta, numero o box",
  "This group has no list of graded copies yet. Open a card to see what graded ones sold for on eBay.": "Questo gruppo non ha ancora un elenco di carte gradate. Apri una carta per vedere a quanto sono state vendute quelle gradate su eBay.",
  "No graded copy of that is for sale on CardTrader right now.": "Al momento su CardTrader non c'\xE8 nessuna copia gradata in vendita.",
  "No graded copy like that is for sale on CardTrader right now.": "Al momento su CardTrader non c'\xE8 nessuna carta gradata cos\xEC in vendita.",
  "Graded cards for sale": "Carte gradate in vendita",
  "{n} for sale": "{n} in vendita",
  "not graded {price}": "non gradata {price}",
  "Prices are what sellers ask on CardTrader.": "I prezzi sono quelli chiesti dai venditori su CardTrader.",
  "Looked at lately": "Viste di recente",
  "Newest sets": "Ultimi set usciti",
  "See all sets": "Vedi tutti i set",
  "Newest boxes": "Ultimi box usciti",
  "The most valuable cards": "Le carte che valgono di pi\xF9",
  "This set is not in the list any more.": "Questo set non \xE8 pi\xF9 nell'elenco.",
  "Boxes and packs": "Box e bustine",
  "See what graded ones sold for on eBay": "Vedi a quanto sono state vendute quelle gradate su eBay",
  "No graded copy is for sale on CardTrader right now.": "Al momento su CardTrader non ci sono copie gradate in vendita.",
  "the cheapest": "la pi\xF9 economica",
  "Graded copies for sale": "Copie gradate in vendita",
  "What sellers ask on CardTrader, seen on {date}.": "Prezzi chiesti dai venditori su CardTrader, visti il {date}.",
  "This card is not in the list any more.": "Questa carta non \xE8 pi\xF9 nell'elenco.",
  "Cheapest on sale {price}": "Il pi\xF9 economico in vendita {price}",
  "{n} card is worth more than this box.": "{n} carta vale pi\xF9 di questo box.",
  "{n} cards are worth more than this box.": "{n} carte valgono pi\xF9 di questo box.",
  "No card in it is worth more than this box.": "Nessuna carta vale pi\xF9 di questo box.",
  "It can also hold packs of other sets.": "Pu\xF2 contenere anche bustine di altri set.",
  "Which ones you get is luck.": "Quali trovi \xE8 questione di fortuna.",
  "Usual price on Cardmarket": "Prezzo abituale su Cardmarket",
  "You have one of these": "Ne hai una",
  "You have {n} of these": "Ne hai {n}",
  "See the whole set": "Vedi tutto il set",
  "Other versions": "Altre versioni",
  "Promo": "Promo",
  "Cards of this set": "Carte di questo set",
  "The cards of this one are not in the list.": "Le carte di questo prodotto non sono nell'elenco.",
  "See the cards of its set": "Vedi le carte del suo set",
  "Graded prices and other versions": "Prezzi gradate e altre versioni",
  "Everything that can come out of it, dearest first": "Tutto quello che pu\xF2 uscirne, dalla pi\xF9 cara",
  "What PSA, BGS and other copies go for": "A quanto vanno le copie PSA, BGS e le altre",
  "There is no picture of this exact one yet. This is something similar, or a card from it.": "La foto esatta non c'\xE8 ancora. Questa \xE8 di qualcosa di simile, o di una sua carta.",
  "The letters are its real language.": "Le lettere dicono la lingua vera.",
  "similar picture": "foto simile",
  "See the picture full size": "Vedi l'immagine a grandezza intera",
  "Change the picture": "Cambia l'immagine",
  "Scan cards": "Scansiona carte",
  "One after the other, or a whole binder page": "Una dopo l'altra, o una pagina intera di raccoglitore",
  "Worth about {amount} today": "Oggi valgono circa {amount}",
  "Add {n} card": "Aggiungi {n} carta",
  "Add {n} cards": "Aggiungi {n} carte",
  "Paid for all of them": "Pagato per tutte insieme",
  "Divided by what each one is worth. 0 if they were free.": "Diviso in base a quanto vale ognuna. 0 se erano gratis.",
  "The Asian ones keep their own language.": "Quelle asiatiche tengono la loro lingua.",
  "Who shares them": "Di chi sono",
  "Who keeps them and storage (optional)": "Chi le tiene e dove (facoltativo)",
  "Enter what you paid for all of them, or 0 if they were free.": "Scrivi quanto hai pagato per tutte, o 0 se erano gratis.",
  "added {n} cards to the collection": "ha aggiunto {n} carte alla collezione",
  "What the camera sees": "Cosa inquadra la fotocamera",
  "One card": "Una carta",
  "Page of {n}": "Pagina da {n}",
  "Use the camera": "Usa la fotocamera",
  "Choose photos": "Scegli foto",
  "Search by name": "Cerca per nome",
  "Show one card after the other. Nothing is saved until you press Add. The pictures stay on your phone.": "Mostra una carta dopo l'altra. Non si salva niente finch\xE9 non premi Aggiungi. Le immagini restano sul telefono.",
  "Fit the whole page inside the lines": "Fai stare tutta la pagina dentro le linee",
  "Check the version": "Controlla la versione",
  "Already in the list. Add one more": "Gi\xE0 in lista. Aggiungine un'altra",
  "This page is already in the list. Turn it.": "Questa pagina \xE8 gi\xE0 in lista. Girala.",
  "{n} card found. Turn the page.": "{n} carta trovata. Gira pagina.",
  "{n} cards found. Turn the page.": "{n} carte trovate. Gira pagina.",
  "{n} of {of} found. Hold still\u2026": "{n} di {of} trovate. Tieni fermo\u2026",
  "Nothing found yet. Fit the whole page inside the lines.": "Ancora niente. Fai stare tutta la pagina dentro le linee.",
  "Not here? Search by name or number": "Non c'\xE8? Cerca per nome o numero",
  "Name or number": "Nome o numero",
  "Nothing found.": "Nessun risultato.",
  "Looking at photo {n} of {of}\u2026": "Guardo la foto {n} di {of}\u2026",
  "{n} card found.": "{n} carta trovata.",
  "{n} cards found. Check them below.": "{n} carte trovate. Controllale qui sotto.",
  "Throw this list away?": "Buttare via questa lista?",
  "{n} card has not been added yet.": "{n} carta non \xE8 ancora stata aggiunta.",
  "{n} cards have not been added yet.": "{n} carte non sono ancora state aggiunte.",
  "Throw away": "Butta via",
  "Keep scanning": "Continua a scansionare",
  "Speak": "Parla",
  "I did not get that. Try again.": "Non ho capito. Riprova.",
  "Listening\u2026": "Ti ascolto\u2026",
  "Your phone turns your voice into text with its own service (Google or Apple).": "\xC8 il telefono a trasformare la voce in testo, con il suo servizio (Google o Apple).",
  "I did not hear anything.": "Non ho sentito niente.",
  "Speaking needs an internet connection.": "Per parlare serve la connessione a internet.",
  "The microphone is not allowed. Turn it on for this app in your phone settings.": "Il microfono non \xE8 permesso. Attivalo per questa app nelle impostazioni del telefono.",
  "This phone does not let the app listen. Use the microphone on your keyboard instead.": "Questo telefono non fa ascoltare l'app. Usa il microfono della tastiera.",
  "What's new": "Novit\xE0",
  "Version {n}": "Versione {n}",
  "The one you have": "Quella che hai",
  "The last {n} updates": "Gli ultimi {n} aggiornamenti",
  "around {month}, day not known yet": "intorno a {month}, giorno non ancora noto",
  "{n} product": "{n} prodotto",
  "{n} products": "{n} prodotti",
  "Promo cards": "Carte promo",
  "First events in shops: {date}": "Primi eventi nei negozi: {date}",
  "Moved from {date}": "Spostata dal {date}",
  "Another list says {date}": "Un'altra lista dice {date}",
  "Date confirmed by the publisher or a second list": "Data confermata dall'editore o da una seconda lista",
  "Date from one shop list, it can still move": "Data da una sola lista di negozio, pu\xF2 ancora cambiare",
  "In the calendar": "Nel calendario",
  "Put it in the calendar": "Metti nel calendario",
  "It is in the calendar.": "\xC8 nel calendario.",
  "What will be in it is not known yet.": "Non si sa ancora cosa ci sar\xE0 dentro.",
  "Upcoming releases": "Prossime uscite",
  "This needs the nightly price robot. It comes with sharing: set it up in Settings.": "Serve il robot dei prezzi notturno. Arriva con la condivisione: attivala nelle Impostazioni.",
  "Getting the releases\u2026": "Carico le uscite\u2026",
  "Nothing here yet. The list comes with the next nightly price update.": "Ancora niente. La lista arriva con il prossimo aggiornamento notturno dei prezzi.",
  "Nothing announced for this game right now.": "Per ora niente di annunciato per questo gioco.",
  "Out in the last 30 days": "Uscite negli ultimi 30 giorni",
  "Last checked: {date}.": "Ultimo controllo: {date}.",
  "Not checked last night: {games}.": "Non controllati stanotte: {games}.",
  "Next: {name}, {when}": "Prossima: {name}, {when}",
  "Boxes, sets and promos of every game": "Box, set e promo di ogni gioco",
  "Price of the {lang} one": "Prezzo della versione in {lang}",
  "Price of the {page} one, not the {lang} one": "Prezzo della versione in {page}, non in {lang}",
  "One price for all western languages": "Un prezzo unico per tutte le lingue occidentali",
  "One price for all Asian languages": "Un prezzo unico per tutte le lingue asiatiche",
  "One price for all languages": "Un prezzo unico per tutte le lingue",
  "The cheapest {lang} one on CardTrader is {price} ({n} for sale).": "Su CardTrader la pi\xF9 economica in {lang} costa {price} ({n} in vendita).",
  "Cheapest on CardTrader, {date}": "Il pi\xF9 economico su CardTrader, {date}",
  "Price on CardTrader, {date}": "Prezzo su CardTrader, {date}",
  "Usual price on Cardmarket, {date}": "Prezzo abituale su Cardmarket, {date}",
  "Cardmarket, several languages": "Cardmarket, pi\xF9 lingue insieme",
  "Cardmarket has one price here for several languages. Say which language yours is, and it gets the closest price there is.": "Qui Cardmarket ha un solo prezzo per pi\xF9 lingue. Indica in che lingua \xE8 la tua e avr\xE0 il prezzo pi\xF9 vicino che c'\xE8.",
  "Set the language": "Indica la lingua",
  "No {lang} one is for sale on CardTrader right now.": "Su CardTrader ora non ce n'\xE8 nessuna in vendita in {lang}.",
  "The cheapest one is listed at {price}, less than half of that. It is probably something else, so it does not count.": "Il pi\xF9 economico \xE8 in vendita a {price}, meno della met\xE0. Probabilmente \xE8 un'altra cosa, quindi non conta.",
  "Cheapest in each language": "La pi\xF9 economica in ogni lingua",
  "English for Asia": "Inglese per l'Asia",
  "out since {date}": "uscito dal {date}",
  "In America on {date}": "In America il {date}",
  "Every language": "Ogni lingua",
  "Where the dates come from": "Da dove vengono le date",
  "From the publishers' own pages where they give a day, otherwise from the American shop list. Checked again every night. A tick means two lists agree or the publisher says so.": "Dalle pagine ufficiali degli editori quando indicano un giorno, altrimenti dalla lista dei negozi americani. Si ricontrollano ogni notte. La spunta vuol dire che due liste sono d'accordo o che lo dice l'editore.",
  "Missing, because nobody publishes the days in a way the app could rely on: Riftbound and Lorcana in Asia, Pok\xE9mon in Korea and China, Yu-Gi-Oh! in Korea.": "Mancano, perch\xE9 nessuno pubblica le date in modo affidabile per l'app: Riftbound e Lorcana in Asia, Pok\xE9mon in Corea e Cina, Yu-Gi-Oh! in Corea.",
  "New releases": "Nuove uscite",
  "See all": "Vedi tutto",
  "Several languages together, because yours is not set": "Pi\xF9 lingue insieme, perch\xE9 la tua non \xE8 indicata",
  "Not checked yet for which language this is": "Non ancora verificato per quale lingua vale",
  "All western languages together, nearly all are {lang}": "Tutte le lingue occidentali insieme, quasi tutte in {lang}",
  "All western languages together, not only {lang}": "Tutte le lingue occidentali insieme, non solo {lang}",
  "All Asian languages together, not only {lang}": "Tutte le lingue asiatiche insieme, non solo {lang}",
  "All languages together, not only {lang}": "Tutte le lingue insieme, non solo {lang}",
  "The {lang} one costs between {low} and {high}": "In {lang} costa tra {low} e {high}",
  "The cheapest {lang} one costs {price}": "In {lang} la pi\xF9 economica costa {price}",
  "The {lang} one costs {price} or more": "In {lang} costa almeno {price}",
  "The version is right, but Cardmarket puts the languages together.": "La versione \xE8 quella giusta, ma Cardmarket mette insieme le lingue.",
  "{price} is the cheapest one there in any language.": "L\xEC la pi\xF9 economica in qualsiasi lingua costa {price}.",
  "The {lang} one alone can cost more or less.": "Quella in {lang} da sola pu\xF2 costare di pi\xF9 o di meno.",
  "{price} is the cheapest {lang} one on CardTrader ({n} for sale).": "Su CardTrader la pi\xF9 economica in {lang} costa {price} ({n} in vendita).",
  "The next nightly update finds out. Until then the price can be the one of another language.": "Lo scopre il prossimo aggiornamento notturno. Fino ad allora il prezzo pu\xF2 essere quello di un'altra lingua.",
  "Cheapest in any language, almost certainly the {lang} one": "La pi\xF9 economica in qualsiasi lingua, quasi certamente in {lang}",
  "Cheapest in any language, probably the {lang} one": "La pi\xF9 economica in qualsiasi lingua, probabilmente in {lang}",
  "The {lang} one almost certainly costs about {price}": "In {lang} costa quasi certamente circa {price}",
  "The {lang} one probably costs about {price}": "In {lang} costa probabilmente circa {price}",
  "On CardTrader the Japanese one is not dearer than the English one, so the cheapest one on Cardmarket is nearly always Japanese: true for 97% of 430 One Piece cards we checked.": "Su CardTrader quella giapponese non costa pi\xF9 di quella inglese, quindi la pi\xF9 economica su Cardmarket \xE8 quasi sempre giapponese: vero per il 97% di 430 carte One Piece controllate.",
  "On CardTrader the Japanese one is only a little dearer than the English one. We checked 117 such One Piece cards: for 8 out of 10 this price was right to within a quarter.": "Su CardTrader quella giapponese costa solo un po' pi\xF9 di quella inglese. Abbiamo controllato 117 carte One Piece cos\xEC: per 8 su 10 questo prezzo era giusto, con uno scarto massimo di un quarto.",
  "On CardTrader the Japanese one is not dearer than the English one. We checked 31 such Dragon Ball cards: for 8 out of 10 this price was right to within a quarter.": "Su CardTrader quella giapponese non costa pi\xF9 di quella inglese. Abbiamo controllato 31 carte Dragon Ball cos\xEC: per 8 su 10 questo prezzo era giusto, con uno scarto massimo di un quarto.",
  "{lang} ones on Cardmarket": "In {lang} su Cardmarket",
  "Wanted card": "Carta cercata",
  "Deck": "Mazzo",
  "From another app": "Da un'altra app",
  "Release date": "Data di uscita",
  "Every card": "Tutte le carte",
  "The ones you have": "Quelle che avete",
  "The ones you miss": "Quelle che mancano",
  "Artist": "Illustratore",
  "No card by this artist is in the list.": "Nella lista non c'\xE8 nessuna carta di questo illustratore.",
  "Not every card says who drew it, so some can be missing here.": "Non per tutte le carte si sa chi le ha disegnate: qui ne pu\xF2 mancare qualcuna.",
  "You have them all.": "Le avete tutte.",
  "Complete this set": "Completa questo set",
  "You have, every version": "Avete, contando ogni versione",
  "You have": "Avete",
  "The one missing costs about {price}.": "Quella che manca costa circa {price}.",
  "The {n} missing ones cost about {price}, each in its cheapest version.": "Le {n} che mancano costano circa {price}, ognuna nella versione meno cara.",
  "Complete!": "Completo!",
  "Shopping list": "Lista della spesa",
  "Show every card": "Mostra tutte",
  "Show the missing ones": "Mostra le mancanti",
  "In your lists": "Nelle vostre liste",
  "Count every version of a card": "Conta ogni versione di una carta",
  "Drawn by": "Disegnata da",
  "Wanted": "Cercate",
  "I want it": "La cerco",
  "{n} is on its way": "{n} \xE8 in arrivo",
  "{n} are on their way": "{n} sono in arrivo",
  "You already have all of these.": "Queste le avete gi\xE0 tutte.",
  "You already have one of these.": "Una di queste l'avete gi\xE0.",
  "You already have {n} of these.": "{n} di queste le avete gi\xE0.",
  "Leave out the ones you already have": "Lascia fuori quelle che avete gi\xE0",
  "Use what the file says was paid: {amount} in all": "Usa quanto pagato secondo il file: {amount} in tutto",
  "For the ones whose language the file does not say.": "Per quelle di cui il file non dice la lingua.",
  "Nothing is left to add.": "Non resta niente da aggiungere.",
  "Any copy": "Una qualsiasi",
  "Graded by {co}": "Gradata {co}",
  "Graded by anyone": "Gradata da chiunque",
  "{cond} or better": "{cond} o meglio",
  "Add to wanted": "Aggiungi alle cercate",
  "Who wants it": "Chi la cerca",
  "Tell us when it costs less than": "Avvisateci quando costa meno di",
  "Only one exact copy (optional)": "Solo una copia precisa (facoltativo)",
  "Which copy": "Quale copia",
  "Looked for every night among everything on sale on CardTrader.": "Cercata ogni notte tra tutto quello che \xE8 in vendita su CardTrader.",
  "Not wanted any more": "Non la cerchiamo pi\xF9",
  "took {name} off the wanted list": "ha tolto {name} dalle cercate",
  "changed {name} on the wanted list": "ha cambiato {name} tra le cercate",
  "put {name} on the wanted list": "ha messo {name} tra le cercate",
  "Wanted: who, and the top price": "Cercata: da chi e fino a che prezzo",
  "Change it or take it off the list": "Cambia o togli dalla lista",
  "Home tells you when the price is right": "La Home ti avvisa quando il prezzo \xE8 giusto",
  "Put it in a list": "Metti in una lista",
  "For sale, Binder 1, or any other of your lists": "In vendita, Raccoglitore 1 o un'altra delle vostre liste",
  "you have {n}": "ne avete {n}",
  "you want this one": "la stai cercando",
  "{names} want it": "la cercano {names}",
  "{names} wants it": "la cerca {names}",
  "on the wanted list": "tra le cercate",
  "up to {price}": "fino a {price}",
  "Find the cards": "Trova le carte",
  "Save your collection as a CSV file in the other app (Collectr, Dragon Shield, ManaBox, TCGplayer and others can), then choose it here.": "Nell'altra app salva la collezione come file CSV (Collectr, Dragon Shield, ManaBox, TCGplayer e altre lo fanno), poi scegli il file qui.",
  "Choose the file": "Scegli il file",
  "Or paste a list": "Oppure incolla una lista",
  "One card per line, like: 2 Pikachu 025/165": "Una carta per riga, per esempio: 2 Pikachu 025/165",
  "Only used when the file does not say it.": "Serve solo se il file non lo dice.",
  "Choose a file or paste a list first.": "Prima scegli un file o incolla una lista.",
  "This is an Excel file. Save it as CSV first, then choose that one.": "Questo \xE8 un file Excel. Prima salvalo come CSV, poi scegli quello.",
  "No cards found in this file. It needs a column with the name of the card.": "In questo file non ci sono carte. Serve una colonna con il nome della carta.",
  "Getting the card lists\u2026": "Carico le liste delle carte\u2026",
  "The {game} list could not be loaded. Try again in a moment.": "La lista di {game} non si \xE8 caricata. Riprova tra poco.",
  "{n} of {of} looked up\u2026": "{n} di {of} cercate\u2026",
  "None of these cards were found. Check the game.": "Nessuna di queste carte \xE8 stata trovata. Controlla il gioco.",
  "{n} card found": "{n} carta trovata",
  "{n} cards found": "{n} carte trovate",
  "one to check": "una da controllare",
  "{n} to check": "{n} da controllare",
  "one not found": "una non trovata",
  "{n} not found": "{n} non trovate",
  "Show {n} more": "Mostra altre {n}",
  "One line not found": "Una riga non trovata",
  "{n} lines not found": "{n} righe non trovate",
  "Only the first {n} lines were read. Bring the others in a second file.": "Sono state lette solo le prime {n} righe. Porta le altre con un secondo file.",
  "Is this right?": "\xC8 giusto?",
  "Continue": "Avanti",
  "{n} of {of}": "{n} di {of}",
  "{n} of {of}, missing about {price}": "{n} di {of}, mancano circa {price}",
  "Complete: all {n} of them": "Completo: tutte e {n}",
  "{n} missing": "{n} mancanti",
  "all yours": "tutte vostre",
  "{n} item": "{n} oggetto",
  "{n} items": "{n} oggetti",
  "New list or deck": "Nuova lista o mazzo",
  "No lists yet": "Ancora nessuna lista",
  "Make your own lists, build a deck or complete a set.": "Crea le tue liste, costruisci un mazzo o completa un set.",
  "Sets to complete": "Set da completare",
  "Decks": "Mazzi",
  "Your lists": "Le vostre liste",
  "Your own list": "Una lista tua",
  "Binder 1, for sale, gifts: whatever you want to keep together": "Raccoglitore 1, in vendita, regali: quello che vuoi tenere insieme",
  "Counts the cards, checks the rules and says what is missing": "Conta le carte, controlla le regole e dice cosa manca",
  "Complete a set": "Completa un set",
  "See which cards you have, which are missing and what they cost": "Vedi quali carte avete, quali mancano e quanto costano",
  "Rename": "Rinomina",
  "Make the list": "Crea la lista",
  "Pick the cards": "Scegli le carte",
  "e.g. For sale": "es. In vendita",
  "renamed the list {name}": "ha rinominato la lista {name}",
  "made the list {name}": "ha creato la lista {name}",
  "60 cards or more (Standard, Modern\u2026)": "60 carte o pi\xF9 (Standard, Modern\u2026)",
  "Commander, 100 different cards": "Commander, 100 carte diverse",
  "Rename or change": "Rinomina o cambia",
  "New deck": "Nuovo mazzo",
  "Make the deck": "Crea il mazzo",
  "e.g. Charizard": "es. Charizard",
  "Format": "Formato",
  "Paste a deck list (optional)": "Incolla una lista del mazzo (facoltativo)",
  "{game} deck": "Mazzo {game}",
  "changed the deck {name}": "ha cambiato il mazzo {name}",
  "made the deck {name}": "ha creato il mazzo {name}",
  "Deck list": "Lista del mazzo",
  "One card per line with how many. Lists copied from other apps and sites work too.": "Una carta per riga con la quantit\xE0. Vanno bene anche le liste copiate da altre app e siti.",
  "No card of {game} found in that text.": "In quel testo non c'\xE8 nessuna carta di {game}.",
  "Not found": "Non trovate",
  "This line was not recognised. Look the card up and add it by hand.": "Questa riga non \xE8 stata riconosciuta. Cerca la carta e aggiungila a mano.",
  "These lines were not recognised. Look the cards up and add them by hand.": "Queste righe non sono state riconosciute. Cerca le carte e aggiungile a mano.",
  "Name or code of the set": "Nome o sigla del set",
  "started to complete {name}": "ha iniziato a completare {name}",
  "stopped completing {name}": "non completa pi\xF9 {name}",
  "This list is gone": "Questa lista non c'\xE8 pi\xF9",
  "Add cards": "Aggiungi carte",
  "Share": "Condividi",
  "Select": "Seleziona",
  "Nothing in this list yet. Pick cards and boxes from your collection.": "La lista \xE8 ancora vuota. Scegli carte e box dalla collezione.",
  "Not sorted": "Senza tipo",
  "{n} card too many": "{n} carta di troppo",
  "{n} cards too many": "{n} carte di troppo",
  "{n} \xD7 {card}: only {max} allowed": "{n} \xD7 {card}: al massimo {max}",
  "Side deck: {max} cards at most": "Side deck: al massimo {max} carte",
  "{group}: {have} of {n}": "{group}: {have} di {n}",
  "{group}: {n} at most": "{group}: al massimo {n}",
  "{n} cards do not have the colour of the leader, like {card}": "{n} carte non hanno il colore del leader, per esempio {card}",
  "{card} does not have the colour of the leader": "{card} non ha il colore del leader",
  "{n} ink colours, only {max} allowed": "{n} colori d'inchiostro, al massimo {max}",
  "cost {n}": "costo {n}",
  "Commander": "Commander",
  "Cards (at least {n})": "Carte (almeno {n})",
  "You have {n} of {of}.": "Ne avete {n} di {of}.",
  "The rest costs about {low} in the cheapest versions, {cost} in these.": "Il resto costa circa {low} nelle versioni meno care, {cost} in queste.",
  "The rest costs about {cost}.": "Il resto costa circa {cost}.",
  "You have every card of it.": "Avete tutte le carte.",
  "Ready to play": "Pronto per giocare",
  "How many cards of each cost": "Quante carte per ogni costo",
  "Add a card: name or number": "Aggiungi una carta: nome o numero",
  "Only cards you have": "Solo carte che avete",
  "You have no card like that.": "Non avete nessuna carta cos\xEC.",
  "Look up a card to add it, or paste a deck list you found.": "Cerca una carta per aggiungerla, o incolla una lista che hai trovato.",
  "Paste a deck list": "Incolla una lista",
  "To the main deck": "Nel mazzo principale",
  "To the side deck": "Nel side deck",
  "Use another version": "Usa un'altra versione",
  "Every version": "Tutte le versioni",
  "Added": "Aggiunta",
  "Selected cards": "Carte selezionate",
  "Stop selecting": "Smetti di selezionare",
  "Put them in {name}": "Metti in {name}",
  "To a list": "In una lista",
  "Where they are": "Dove sono",
  "Take out": "Togli",
  "{n} selected": "{n} selezionate",
  "Tap the cards you want": "Tocca le carte che vuoi",
  "Tap the cards you want first.": "Prima tocca le carte che vuoi.",
  "Take them out of {name}": "Toglile da {name}",
  "It is in here. Tap to take it out.": "\xC8 qui dentro. Tocca per toglierla.",
  "New list": "Nuova lista",
  "took {n} out of {name}": "ha tolto {n} da {name}",
  "put {n} item in {name}": "ha messo {n} oggetto in {name}",
  "put {n} items in {name}": "ha messo {n} oggetti in {name}",
  "For the {n} item you picked. What you leave empty stays as it is.": "Per {n} oggetto scelto. Quello che lasci vuoto resta com'\xE8.",
  "For the {n} items you picked. What you leave empty stays as it is.": "Per i {n} oggetti scelti. Quello che lasci vuoto resta com'\xE8.",
  "Leave as it is": "Lascia com'\xE8",
  "Nothing to change yet.": "Ancora niente da cambiare.",
  "moved {n} item to {place}": "ha spostato {n} oggetto in {place}",
  "moved {n} items to {place}": "ha spostato {n} oggetti in {place}",
  "gave {n} item to {name}": "ha dato {n} oggetto a {name}",
  "gave {n} items to {name}": "ha dato {n} oggetti a {name}",
  "Adds the cards of a list you copied": "Aggiunge le carte di una lista che hai copiato",
  "Share or copy the deck": "Condividi o copia il mazzo",
  "A link with pictures, or the list as text": "Un link con le immagini, o la lista come testo",
  "Rename or change the format": "Rinomina o cambia formato",
  "Make a copy": "Fai una copia",
  "To try other cards without losing this one": "Per provare altre carte senza perdere questo",
  "The cards stay in your collection": "Le carte restano nella collezione",
  "deleted the list {name}": "ha eliminato la lista {name}",
  "{name} (copy)": "{name} (copia)",
  "Add the cards": "Aggiungi le carte",
  "Take out what is in the deck now": "Togli quello che c'\xE8 ora nel mazzo",
  "Paste a list first.": "Prima incolla una lista.",
  "added {n} card to {name}": "ha aggiunto {n} carta a {name}",
  "added {n} cards to {name}": "ha aggiunto {n} carte a {name}",
  "From my collection": "Dalla mia collezione",
  "took {n} item out of {name}": "ha tolto {n} oggetto da {name}",
  "took {n} items out of {name}": "ha tolto {n} oggetti da {name}",
  'On an iPhone this works once Bindered is on the Home Screen: open it in Safari, tap Share, then "Add to Home Screen", and turn notifications on from there.': 'Su iPhone funziona quando Bindered \xE8 nella schermata Home: aprilo in Safari, tocca Condividi, poi "Aggiungi alla schermata Home", e attiva le notifiche da l\xEC.',
  "This browser cannot receive notifications.": "Questo browser non pu\xF2 ricevere notifiche.",
  "This group has no CardTrader key yet, and notifications need one. Whoever set up the group can add it, as the setup guide explains.": "Questo gruppo non ha ancora una chiave di CardTrader, e le notifiche ne hanno bisogno. Pu\xF2 aggiungerla chi ha creato il gruppo, come spiega la guida.",
  "Notifications from Bindered are blocked on this phone. Allow them in the settings of the phone or browser, then come back here.": "Le notifiche di Bindered sono bloccate su questo telefono. Permettile nelle impostazioni del telefono o del browser, poi torna qui.",
  "Prices": "Prezzi",
  "A wanted card or a price alert reached its price": "Una carta cercata o un avviso ha raggiunto il suo prezzo",
  "Exact copies": "Copie precise",
  "A copy you are looking for is on sale": "Una copia che cercate \xE8 in vendita",
  "Deliveries": "Consegne",
  "What should arrive today, and what is late": "Cosa dovrebbe arrivare oggi e cosa \xE8 in ritardo",
  "What is on today": "Cosa c'\xE8 oggi",
  "Notifications": "Notifiche",
  "Turn on": "Attiva",
  "Once a day, early in the morning, when something happened. Nothing to say, no notification.": "Una volta al giorno, la mattina presto, quando \xE8 successo qualcosa. Se non c'\xE8 niente da dire, nessuna notifica.",
  "A phone can only be told about one group. Turning it on here ends it for your other groups.": "Un telefono pu\xF2 ricevere notifiche da un solo gruppo. Se le attivi qui, finiscono per gli altri tuoi gruppi.",
  "Turn off": "Disattiva",
  "Notifications are off": "Notifiche disattivate",
  "Pick at least one.": "Scegline almeno una.",
  "The phone did not allow it. You can change that in its settings.": "Il telefono non l'ha permesso. Puoi cambiarlo nelle sue impostazioni.",
  "It did not work. Try again in a moment.": "Non ha funzionato. Riprova tra poco.",
  "Notifications are on": "Notifiche attive",
  "worn copy, estimated from its condition": "copia rovinata, stima in base alla condizione",
  "Together": "Insieme",
  "There is nothing to share yet.": "Non c'\xE8 ancora niente da condividere.",
  "With today's prices": "Con i prezzi di oggi",
  "Only the first {n} fit into a link.": "In un link ci stanno solo le prime {n}.",
  "This is a long link. WhatsApp and e-mail take it, Telegram may cut it.": "\xC8 un link lungo. WhatsApp ed e-mail lo accettano, Telegram potrebbe tagliarlo.",
  "See what they see": "Guarda cosa vedono",
  "Copy as text": "Copia come testo",
  "It shows the cards as they are today and does not change later. Not in it: names, what you paid, and your group.": "Mostra le carte come sono oggi e dopo non cambia. Non contiene nomi, quanto avete pagato n\xE9 il vostro gruppo.",
  "Send the link": "Invia il link",
  "Copy the link": "Copia il link",
  "Link copied. Paste it into a chat.": "Link copiato. Incollalo in una chat.",
  "Which version": "Quale versione",
  "The cheapest one": "La meno cara",
  "The one in the deck": "Quella nel mazzo",
  "Written for": "Scritta per",
  "Cardmarket (wants list)": "Cardmarket (lista desideri)",
  "A chat with people": "Una chat con persone",
  "Link with pictures": "Link con immagini",
  "Spreadsheet": "Foglio di calcolo",
  "about {price}": "circa {price}",
  'On Cardmarket, make a wants list and paste it under "Add deck list". Then the Shopping Wizard finds the cheapest sellers.': 'Su Cardmarket crea una lista desideri ("Wants") e incollala dove si aggiunge la lista di un mazzo. Poi la ricerca automatica trova i venditori meno cari.',
  "With set and number, so nobody picks the wrong one.": "Con set e numero, cos\xEC nessuno sbaglia carta.",
  "{name}: what I am looking for": "{name}: cosa cerco",
  "What is Bindered?": "Cos'\xE8 Bindered?",
  "Back to my collection": "Torna alla mia collezione",
  "This link is not complete": "Questo link non \xE8 completo",
  "Some chat apps cut long links. Ask for it again, for example over WhatsApp or e-mail.": "Alcune app di chat tagliano i link lunghi. Fattelo rimandare, per esempio con WhatsApp o e-mail.",
  "Cards and prices of {date}.": "Carte e prezzi del {date}.",
  "As of {date}.": "Situazione del {date}.",
  "Tap a picture to see it large.": "Tocca un'immagine per vederla grande.",
  "Save this deck": "Salva questo mazzo",
  "{name}: a {what} for {price} on CardTrader": "{name}: una {what} a {price} su CardTrader",
  "Lists": "Liste",
  "Select several": "Seleziona pi\xF9 carte",
  "Nobody is looking for anything": "Nessuno cerca niente",
  "Add what each of you is looking for, with a top price if you like. Home tells you when it gets there, and friends see it when they find one.": "Aggiungi quello che ognuno di voi cerca, se vuoi con un prezzo massimo. La Home avvisa quando ci arriva, e gli amici lo vedono quando ne trovano una.",
  "Add a wanted card": "Aggiungi una carta cercata",
  "{what} from {price}": "{what} da {price}",
  "No {what} for sale on CardTrader right now": "Ora nessuna {what} in vendita su CardTrader",
  "{what}: looked for every night": "{what}: cercata ogni notte",
  "No top price set": "Nessun prezzo massimo",
  "Worth in its condition": "Vale nella sua condizione",
  "The price above is for Near Mint. Yours counts {pct}% of it: an estimate from what worn {game} cards are offered for on CardTrader.": "Il prezzo qui sopra \xE8 per una copia Near Mint. La vostra conta il {pct}%: una stima dai prezzi delle carte {game} rovinate in vendita su CardTrader.",
  "The price above is for Near Mint. Yours counts {pct}% of it: an estimate from what worn cards usually cost.": "Il prezzo qui sopra \xE8 per una copia Near Mint. La vostra conta il {pct}%: una stima da quanto costano di solito le carte rovinate.",
  "Wanted by {names}": "Cercata da {names}",
  "{what} for {price} on CardTrader": "{what} a {price} su CardTrader",
  "{n} on CardTrader, the cheapest is a {what} for {price}": "{n} su CardTrader, la meno cara \xE8 una {what} a {price}",
  "On: prices, copies, deliveries, calendar": "Attive: prezzi, copie, consegne, calendario",
  "Prices, copies, deliveries, calendar": "Prezzi, copie, consegne, calendario",
  "{name} now costs {price}": "{name} ora costa {price}",
  "{name} is up to {price}": "{name} \xE8 salita a {price}",
  "{name}, {what}: on sale for {price}": "{name}, {what}: in vendita a {price}",
  "Today: {title}": "Oggi: {title}",
  "Should arrive today: {title}": "Dovrebbe arrivare oggi: {title}",
  "Not here yet: {title}": "Non ancora arrivato: {title}",
  "Pok\xE9mon": "Pok\xE9mon",
  "Trainers": "Allenatori",
  "Energy": "Energie",
  "Leader": "Leader",
  "Characters": "Personaggi",
  "Events": "Eventi",
  "Stages": "Luoghi",
  "DON!!": "DON!!",
  "Battle cards": "Carte Battaglia",
  "Extra cards": "Carte Extra",
  "Unison cards": "Carte Unison",
  "Z-Cards": "Carte Z",
  "Actions": "Azioni",
  "Locations": "Luoghi",
  "Creatures": "Creature",
  "Planeswalkers": "Planeswalker",
  "Spells": "Magie",
  "Artifacts": "Artefatti",
  "Enchantments": "Incantesimi",
  "Lands": "Terre",
  "Monsters": "Mostri",
  "Traps": "Trappole",
  "Extra deck": "Extra deck",
  "Legends": "Leggende",
  "Units": "Unit\xE0",
  "Gear": "Equipaggiamenti",
  "Battlefields": "Campi di battaglia",
  "Runes": "Rune",
  "Programs": "Programmi",
  "Side deck": "Side deck",
  "Item cards": "Oggetti",
  "A link that shows them to anybody, also without the app.": "Un link che le mostra a chiunque, anche senza l'app.",
  "Take it off your lists": "Togli dalle vostre liste",
  "Within your price": "Entro il tuo prezzo",
  "{pct}% above your price": "{pct}% sopra il tuo prezzo",
  "White": "Bianco",
  "Blue": "Blu",
  "Black": "Nero",
  "Red": "Rosso",
  "Green": "Verde",
  "Scan": "Scansiona",
  "Wanted cards": "Carte cercate",
  "Sets and lists": "Set e liste",
  "Opened boxes": "Box aperti",
  "Your decks": "I tuoi mazzi",
  "Winning decks": "Mazzi vincenti",
  "Top decks": "Vincenti",
  "Search cards and prices": "Cerca carte e prezzi",
  "Search": "Cerca",
  "Releases": "Uscite",
  "Calendar and notes": "Calendario e note",
  "Bring cards from another app": "Porta le carte da un'altra app",
  "Your cards": "Le tue carte",
  "Play": "Gioca",
  "Look up": "Cerca e scopri",
  "Money and days": "Soldi e date",
  "With your group": "Con il tuo gruppo",
  "This app": "Questa app",
  "What the collection is worth": "Quanto vale la collezione",
  "The four buttons": "I quattro pulsanti",
  "Something you have not tried yet": "Qualcosa che non hai ancora provato",
  "Collector": "Collezionista",
  "Value, sets to complete, wanted cards": "Valore, set da completare, carte cercate",
  "Player": "Giocatore",
  "Decks, what wins tournaments, missing cards": "Mazzi, cosa vince i tornei, carte mancanti",
  "Both": "Entrambi",
  "A bit of everything": "Un po' di tutto",
  "On": "Attive",
  "Off": "Spente",
  "Set up for: {name}": "Impostata per: {name}",
  "Collector and player": "Collezionista e giocatore",
  "Choose what you want at hand": "Scegli cosa avere a portata di mano",
  "Searching, scanning, decks and releases start working once the collection is shared.": "Ricerca, scansione, mazzi e uscite funzionano quando la collezione \xE8 condivisa.",
  "Shortcuts": "Scorciatoie",
  "How do you use your cards?": "Come usi le tue carte?",
  "The app puts what you need at hand. Nothing disappears: the rest is under Everything, and you can change it any time.": "L'app ti mette davanti quello che ti serve. Non sparisce niente: il resto \xE8 in Tutto, e puoi cambiare quando vuoi.",
  "You can also": "Puoi anche",
  "See everything": "Vedi tutto",
  "Button {n}": "Pulsante {n}",
  "Choose piece by piece": "Scegli pezzo per pezzo",
  "In the bar at the bottom": "Nella barra in basso",
  "Buttons on Home": "Pulsanti in Home",
  "Shown on Home": "Cosa mostra la Home",
  "What you want at hand": "Cosa vuoi a portata di mano",
  "The bar at the bottom, and what Home shows": "La barra in basso e cosa mostra la Home",
  "The same button is there twice.": "Lo stesso pulsante c'\xE8 due volte.",
  "Bought, opened, sold": "Comprato, aperto, venduto",
  "Bought, not here yet": "Comprato, non ancora qui",
  "And what came out": "E cosa \xE8 uscito",
  "Price and who gets it": "Prezzo e chi incassa",
  "What you gave and got": "Cosa hai dato e ricevuto",
  "Cards sent off": "Carte spedite",
  "Money between you": "Soldi tra di voi",
  "Decks and wishes": "Mazzi e desideri",
  "Build and improve it": "Crealo e miglioralo",
  "Hear when it is cheap": "Avviso quando costa poco",
  "Set to complete": "Set da completare",
  "What you still miss": "Cosa ti manca ancora",
  "Grouped your way": "Raggruppate come vuoi",
  "Days and notes": "Date e note",
  "Fair or tournament": "Fiera o torneo",
  "For you or the group": "Per te o per il gruppo",
  "A file or a pasted list": "Un file o una lista incollata",
  "Done. Change it any time under Everything.": "Fatto. Puoi cambiare quando vuoi da Tutto.",
  "New list or set": "Nuova lista o set",
  "Make your own lists, or complete a set and see what is missing.": "Crea le tue liste, o completa un set e vedi cosa manca.",
  "Choose what Home shows": "Scegli cosa mostra la Home",
  "Decks need the card lists": "Per i mazzi servono gli elenchi delle carte",
  "They come with a shared collection. Setting one up takes a few minutes and is free.": "Arrivano con una collezione condivisa. Si prepara in pochi minuti ed \xE8 gratis.",
  "No decks yet": "Ancora nessun mazzo",
  "Start from nothing, paste a list, or take one that wins and see what you are missing.": "Parti da zero, incolla una lista, o prendi un mazzo che vince e vedi cosa ti manca.",
  "See the winning decks": "Guarda i mazzi vincenti",
  "wins {n}": "vince il {n}",
  "once in the top 8": "una volta tra i primi 8",
  "{n} times in the top 8": "{n} volte tra i primi 8",
  "Getting the tournament results\u2026": "Carico i risultati dei tornei\u2026",
  "Results come with the nightly update. Look again tomorrow.": "I risultati arrivano con l'aggiornamento notturno. Riprova domani.",
  "The results could not be loaded. Check your connection and try again.": "Non sono riuscito a caricare i risultati. Controlla la connessione e riprova.",
  "Best results": "Pi\xF9 forti",
  "Most played": "Pi\xF9 giocati",
  "Cheapest for you": "Pi\xF9 economici per te",
  "{n} tournaments, {players} players, {from} to {to}.": "{n} tornei, {players} giocatori, dal {from} al {to}.",
  "{n} of decks": "{n} dei mazzi",
  "you have {n} of {of}": "ne hai {n} su {of}",
  "The amount is what the missing cards cost in their cheapest versions.": "La cifra \xE8 quanto costano le carte che mancano, nelle versioni pi\xF9 economiche.",
  "These decks have no official name: they are called after the cards that set them apart.": "Questi mazzi non hanno un nome ufficiale: si chiamano come le carte che li distinguono.",
  "Results from": "Risultati di",
  "Tournaments": "Tornei",
  "best place: {n}": "miglior posto: {n}",
  "Who wins comes from the tournaments on Melee and the finals on Magic Online.": "Le vittorie vengono dai tornei su Melee e dalle finali di Magic Online.",
  "Riot publishes the best list of each legend and how often each was played, not the matches.": "Riot pubblica la lista migliore di ogni leggenda e quanto \xE8 stata giocata, non le partite.",
  "Only the best lists of each are published, not the matches.": "Di ognuno sono pubbliche solo le liste migliori, non le partite.",
  "The big tournaments people travel to. Only the best places are published, so the shares are of those, and there are no matches.": "I grandi tornei dal vivo. Sono pubblici solo i primi posti: le percentuali sono di quelli, e le partite non ci sono.",
  "Not here: {games}. Their results are not published in a way an app may use.": "Non ci sono: {games}. I loro risultati non sono pubblicati in un modo che un'app possa usare.",
  "best place": "miglior posto",
  "Full decks": "Mazzi completi",
  "The lists that did best, card by card.": "Le liste andate meglio, carta per carta.",
  "More results": "Altri risultati",
  "See all {n} cards": "Vedi tutte le {n} carte",
  "Published": "Pubblicato",
  "The full deck": "Il mazzo completo",
  "How this deck does": "Come va questo mazzo",
  "How it went": "Com'\xE8 andata",
  "Matches of the finals": "Partite delle finali",
  "{n} players": "{n} giocatori",
  "The whole tournaments come with the next nightly update.": "I tornei completi arrivano con il prossimo aggiornamento notturno.",
  "The latest ones, with the whole decks of the best places.": "Gli ultimi, con i mazzi interi dei primi classificati.",
  "This tournament is not here any more": "Questo torneo non c'\xE8 pi\xF9",
  "See the latest tournaments": "Vedi gli ultimi tornei",
  "See it on the website": "Vedilo sul sito",
  "Best deck of each legend": "Il mazzo migliore di ogni leggenda",
  "Best places": "Primi classificati",
  "Tap one for the full deck.": "Toccane uno per il mazzo completo.",
  "This deck is not played any more": "Questo mazzo non si gioca pi\xF9",
  "Results older than a month or so make room for new ones.": "I risultati pi\xF9 vecchi di circa un mese lasciano il posto ai nuovi.",
  "Place {n} of {of}": "{n}\xB0 posto su {of}",
  "Place {n}": "{n}\xB0 posto",
  "1 won": "1 vinta",
  "{n} won": "{n} vinte",
  "1 lost": "1 persa",
  "{n} lost": "{n} perse",
  "1 drawn": "1 pari",
  "{n} drawn": "{n} pari",
  "no list": "senza lista",
  "matches won": "partite vinte",
  "{n} played": "{n} giocate",
  "times in the top 8": "volte tra i primi 8",
  "of all decks": "di tutti i mazzi",
  "rising": "in crescita",
  "falling": "in calo",
  "tournament won": "torneo vinto",
  "tournaments won": "tornei vinti",
  "lists seen": "liste viste",
  "You have every card.": "Hai tutte le carte.",
  "Put it in your decks": "Mettilo tra i tuoi mazzi",
  "Good against": "Forte contro",
  "Hard against": "Debole contro",
  "Usual cards": "Carte pi\xF9 usate",
  "No player has shown a list of this deck yet.": "Nessun giocatore ha ancora mostrato una lista di questo mazzo.",
  "in every list": "in tutte le liste",
  "in {n} of lists": "nel {n} delle liste",
  "From one list.": "Da una sola lista.",
  "From {n} lists. The number is how many copies most of them play.": "Da {n} liste. Il numero \xE8 quante copie ne gioca la maggior parte.",
  "When": "Quando",
  "Online": "Online",
  "In person": "Dal vivo",
  "Place": "Posto",
  "Matches": "Partite",
  "nobody to play": "nessun avversario",
  "deck unknown": "mazzo sconosciuto",
  "Won": "Vinta",
  "Lost": "Persa",
  "Drawn": "Pari",
  "Too new for the card list: {cards}": "Troppo nuove per l'elenco delle carte: {cards}",
  "This tournament did not publish the lists.": "Questo torneo non ha pubblicato le liste.",
  "Every match": "Tutte le partite",
  "One idea from the winning lists": "Un'idea dalle liste vincenti",
  "{n} ideas from the winning lists": "{n} idee dalle liste vincenti",
  "Like the winning lists": "Come le liste vincenti",
  "Compared with {name}": "Confronto con {name}",
  "Your deck next to one list of {name}.": "Il tuo mazzo accanto a una lista di {name}.",
  "Your deck next to {n} lists of {name}.": "Il tuo mazzo accanto a {n} liste di {name}.",
  "They win {n} of their matches.": "Vincono il {n} delle partite.",
  "Now {n} of {of} cards.": "Ora {n} carte su {of}.",
  "Most of them play more of these": "La maggior parte ne gioca di pi\xF9",
  "{part} play {n}, you have {have}": "il {part} ne gioca {n}, tu {have}",
  "Hardly any of them plays this much": "Quasi nessuna ne gioca cos\xEC tante",
  "usually {n}, you have {have}": "di solito {n}, tu {have}",
  "Lists with these won more": "Le liste con queste hanno vinto di pi\xF9",
  "{a} won, {b} without it": "{a} di vittorie, {b} senza",
  "Your deck plays what the winning lists play.": "Il tuo mazzo gioca quello che giocano le liste vincenti.",
  "What to expect": "Cosa aspettarsi",
  "Good against: {list}": "Forte contro: {list}",
  "Hard against: {list}": "Debole contro: {list}",
  "It shows what winners have in common. Your own ideas can be just as good.": "Mostra cosa hanno in comune i vincitori. Le tue idee possono valere altrettanto.",
  "See that deck": "Vedi quel mazzo",
  "Ideas from the winning lists": "Idee dalle liste vincenti",
  "Added {n} \xD7 {card}": "Aggiunte {n} \xD7 {card}",
  "Took out {n} \xD7 {card}": "Tolte {n} \xD7 {card}",
  "Saved, without {n} cards that are too new for the list.": "Salvato, senza {n} carte troppo nuove per l'elenco.",
  "Saved. Change it as you like.": "Salvato. Modificalo come vuoi.",
  "the same day": "lo stesso giorno",
  "{n} working day": "{n} giorno lavorativo",
  "{n} working days": "{n} giorni lavorativi",
  "about a week": "circa una settimana",
  "about {n} weeks": "circa {n} settimane",
  "{a} to {b} weeks": "da {a} a {b} settimane",
  "from {n} cards": "da {n} carte",
  "cards up to {amt}": "carte fino a {amt}",
  "members only": "solo per iscritti",
  "often closed": "spesso chiuso",
  "A card": "A carta",
  "Sending them back costs extra. It does not say how much before you order.": "La rispedizione si paga a parte. Prima dell'ordine non dice quanto.",
  "Sending {n} back costs {amt} in all.": "La rispedizione di {n} costa {amt} in tutto.",
  "Sending them back is free for this many cards.": "Per questo numero di carte la rispedizione \xE8 gratuita.",
  "What is good": "Pro",
  "What is less good": "Contro",
  "How long": "Quanto ci mette",
  "Rules": "Regole",
  "A {co} 10 is asked for {pct}% of what a PSA 10 of the same card is. Measured on {n} cards on sale at CardTrader.": "Un 10 di {co} \xE8 in vendita al {pct}% di quanto si chiede per un PSA 10 della stessa carta. Misurato su {n} carte in vendita su CardTrader.",
  "Its price list": "Il suo listino",
  "Note a card you send": "Segna una carta che spedisci",
  "Prices as listed by shops that send cards there: its own site could not be read.": "Prezzi dai listini di negozi che le spediscono carte: il suo sito non si \xE8 potuto leggere.",
  "Outside the EU: customs and tax come on top": "Fuori dall'UE: si aggiungono dogana e tasse",
  "+ {amt} back": "+ {amt} ritorno",
  "Grading companies": "Aziende di gradazione",
  "You send": "Spedisci",
  "up to {amt}": "fino a {amt}",
  "Each one is worth": "Ognuna vale",
  "Cheapest": "Pi\xF9 economica",
  "Quickest": "Pi\xF9 veloce",
  "Easiest to sell": "Pi\xF9 facile da vendere",
  "By how many graded cards of each are on sale at CardTrader, a European market. Price of a card and time at the level that fits.": "In base a quante carte gradate di ognuna sono in vendita su CardTrader, un mercato europeo. Prezzo a carta e tempo del livello adatto.",
  "Its quickest level that does not cost more than double. Price of a card, without what you pay to send them.": "Il suo livello pi\xF9 veloce che non costa pi\xF9 del doppio. Prezzo a carta, senza quello che paghi per spedirle.",
  "Its cheapest level for these cards. Price of a card, without what you pay to send them.": "Il suo livello pi\xF9 economico per queste carte. Prezzo a carta, senza quello che paghi per spedirle.",
  "Before you send a card": "Prima di spedire una carta",
  "Looked up on {date}. Prices and times change a few times a year: check the company's own list before you send.": "Controllato il {date}. Prezzi e tempi cambiano qualche volta all'anno: guarda il listino dell'azienda prima di spedire.",
  "Which company?": "Quale azienda?",
  "Costs, times and rules of {n} grading companies": "Costi, tempi e regole di {n} aziende di gradazione",
  "Graders": "Aziende",
  "Upcoming tournaments": "Prossimi tornei",
  "Upcoming": "In arrivo",
  "Tournament results": "Risultati dei tornei",
  "Results": "Risultati",
  "Regional": "Regionale",
  "International": "Internazionale",
  "Special event": "Evento speciale",
  "Qualifier": "Qualificazione",
  "Finals": "Finali",
  "Convention": "Fiera",
  "on now": "in corso",
  "Place not known yet": "Luogo non ancora noto",
  "With: {list}": "Con: {list}",
  "Getting the tournaments\u2026": "Carico i tornei\u2026",
  "Everywhere": "Ovunque",
  "In Europe": "In Europa",
  "Nothing announced here right now.": "Al momento qui non c'\xE8 niente di annunciato.",
  "Show the one elsewhere": "Mostra quello altrove",
  "Show all {n}, everywhere": "Mostrali tutti e {n}, ovunque",
  "The big tournaments the publishers and Limitless announce, checked every night. Tournaments in shops are not here: ask your shop or look in the app of the game.": "I grandi tornei annunciati dagli editori e da Limitless, controllati ogni notte. I tornei nei negozi non ci sono: chiedi al tuo negozio o guarda nell'app del gioco.",
  "{games}: written down by hand on {date}, because their sites do not want to be read by programs. New dates come with app updates.": "{games}: scritti a mano il {date}, perch\xE9 i loro siti non vogliono essere letti dai programmi. Le nuove date arrivano con gli aggiornamenti dell'app.",
  "Cyberpunk does not publish its dates in a way the app can read. Always check the organiser's page before you book.": "Cyberpunk non pubblica le date in un modo che l'app possa leggere. Controlla sempre la pagina dell'organizzatore prima di prenotare.",
  "The big ones, near you and everywhere": "I grandi tornei, vicino a te e ovunque",
  "Not chosen": "Non scelto",
  "Tracking and note (optional)": "Tracciamento e nota (facoltativo)",
  "All you have and what it is worth": "Tutto quello che hai e quanto vale",
  "The camera finds cards, piles and binder pages": "La fotocamera riconosce carte, pile e pagine",
  "Hear when a card costs what you want to pay": "Ti avvisa quando una carta costa quanto vuoi",
  "Complete a set, or group cards your way": "Completa un set o raggruppa a modo tuo",
  "What is on its way and who shares it": "Cosa sta arrivando e con chi lo dividi",
  "What came out and if it was worth it": "Cosa \xE8 uscito e se ne valeva la pena",
  "Cards sent off: cost, day back, grade": "Carte spedite: costo, ritorno, voto",
  "PSA, CGC and ten others: cost, time, rules": "PSA, CGC e altre dieci: costi, tempi, regole",
  "Build one, check the rules, see what is missing": "Creane uno, controlla le regole, vedi cosa manca",
  "What wins, in full, and how much of it you have": "Cosa vince, liste complete e quanto ne hai gi\xE0",
  "The next big ones near you": "I prossimi grandi, vicino a te",
  "Who won, and with which deck": "Chi ha vinto e con quale mazzo",
  "Any card, box or set, also ones you do not own": "Ogni carta, box o set, anche se non li hai",
  "What comes out next, in every language": "Cosa esce prossimamente, in ogni lingua",
  "Centering, is grading worth it, price per pack": "Centratura, conviene gradare, prezzo a bustina",
  "Spent, sold and traded, month by month": "Speso, venduto e scambiato, mese per mese",
  "Who owes whom, and all bought and sold": "Chi deve a chi, e tutti gli acquisti e vendite",
  "Deliveries, events and notes": "Consegne, eventi e note",
  "They see and change the same collection": "Vede e cambia la stessa collezione",
  "Paste a list or open a file": "Incolla una lista o apri un file",
  "Language, people, sharing, undo, backup": "Lingua, persone, condivisione, annulla, backup",
  "All the app can do. Everything you need at hand can go on Home and in the bar.": "Tutto quello che l'app sa fare. Quello che usi di pi\xF9 pu\xF2 stare in Home e nella barra.",
  "More in your collection": "Altro nella collezione",
  "Each gets its own tab as soon as there is something in it.": "Ognuna ha la sua scheda appena c'\xE8 qualcosa dentro.",
  "Order by": "Ordina per",
  "Prices read on {date}.": "Prezzi letti il {date}.",
  "Prices looked up by hand on {date}.": "Prezzi cercati a mano il {date}.",
  "Prices, times and exchange rates are checked every day. Those of {list} cannot be read automatically: looked up by hand on {date}. Always check the company's own list before you send.": "Prezzi, tempi e cambi vengono controllati ogni giorno. Quelli di {list} non si possono leggere in automatico: cercati a mano il {date}. Controlla sempre il listino dell'azienda prima di spedire.",
  "My games": "I miei giochi",
  "Magic: from": "Magic: da",
  "kept up to date by its readers.": "tenuta aggiornata dai suoi lettori.",
  "Everything is updated once a day.": "Tutto si aggiorna una volta al giorno.",
  "Everything is updated once a day, and again when someone opens the app after eight hours. Cardmarket itself gives out new prices once a day.": "Tutto si aggiorna una volta al giorno, e di nuovo quando qualcuno apre l'app dopo otto ore. Cardmarket stesso pubblica prezzi nuovi una volta al giorno.",
  "Open the plan": "Apri il piano",
  "Put it in the calendar and plan it": "Mettila in calendario e pianificala",
  "Dates not out yet": "Date non ancora uscite",
  "Tap a fair to see what there is for cards. Put it in the calendar to plan what to buy, trade and play there.": "Tocca una fiera per vedere cosa c'\xE8 per le carte. Mettila in calendario per pianificare cosa comprare, scambiare e giocare l\xEC.",
  "Which fairs": "Quali fiere",
  "Only cards": "Solo carte",
  "Only cards.": "Solo carte.",
  "Another fair": "Un'altra fiera",
  "From the fairs' own sites, most of them read again every few days. What there is for cards was written down by hand on {date}, often from the last edition: always check the official site before you book.": "Dai siti ufficiali delle fiere, quasi tutti riletti ogni pochi giorni. Cosa c'\xE8 per le carte \xE8 scritto a mano il {date}, spesso in base all'ultima edizione: controlla sempre il sito ufficiale prima di prenotare.",
  "Card shows in Germany:": "Fiere di carte in Germania:",
  "New ones there appear by themselves.": "Quelle nuove compaiono da sole.",
  "Nobody lists every fair in Europe in a way the app may read, so small ones can be missing. Add those yourself.": "Nessuno pubblica tutte le fiere d'Europa in un modo che l'app possa leggere, quindi le pi\xF9 piccole possono mancare. Aggiungile tu.",
  "Read about it": "Leggi l'articolo",
  "Official site": "Sito ufficiale",
  "Games: {list}": "Giochi: {list}",
  "Open {hours}": "Orario {hours}",
  "Ticket {price}": "Biglietto {price}",
  "We found no site of the organiser, only this article.": "Non abbiamo trovato un sito dell'organizzatore, solo questo articolo.",
  "Plan it": "Pianificala",
  "{n} to buy": "{n} da comprare",
  "{n} to trade or sell": "{n} da scambiare o vendere",
  "{n} tournament": "{n} torneo",
  "{n} tournaments": "{n} tornei",
  "Traded": "Scambiata",
  "Done: {name}": "Fatto: {name}",
  "This event is no longer in the calendar": "Questo evento non \xE8 pi\xF9 in calendario",
  "Open the calendar": "Apri il calendario",
  "over": "finita",
  "The official site now says {days}.": "Il sito ufficiale ora dice {days}.",
  "Change it here too": "Cambia anche qui",
  "Map": "Mappa",
  "To buy": "Da comprare",
  "Card or box": "Carta o box",
  "About {price} for what is left, at the usual prices.": "Circa {price} per ci\xF2 che manca, ai prezzi abituali.",
  "Which cards or boxes do you want to look for there?": "Quali carte o box vuoi cercare l\xEC?",
  "Add the one on your wanted list": "Aggiungi quella che stai cercando",
  "Add the {n} on your wanted list": "Aggiungi le {n} che stai cercando",
  "To trade or sell": "Da scambiare o vendere",
  "From your collection": "Dalla collezione",
  "Worth about {price} in all.": "In tutto valgono circa {price}.",
  "What do you want to bring along?": "Cosa vuoi portare con te?",
  "Tournaments you want to play there. The programme is on the official site.": "I tornei che vuoi giocare l\xEC. Il programma \xE8 sul sito ufficiale.",
  "In the same town on those days:": "Nella stessa citt\xE0 in quei giorni:",
  "What do you bring?": "Cosa porti?",
  "Add to the plan": "Aggiungi al piano",
  "Everything you have is in the plan already.": "Tutto quello che hai \xE8 gi\xE0 nel piano.",
  "There is nothing in the collection yet.": "Non c'\xE8 ancora niente nella collezione.",
  "Tick at least one.": "Spuntane almeno una.",
  "put {n} item to trade or sell in the plan for {name}": "ha messo {n} oggetto da scambiare o vendere nel piano per {name}",
  "put {n} items to trade or sell in the plan for {name}": "ha messo {n} oggetti da scambiare o vendere nel piano per {name}",
  "Tournament to play": "Torneo da giocare",
  "e.g. One Piece side event": "es. torneo secondario di One Piece",
  "Day": "Giorno",
  "Not sure yet": "Non so ancora",
  "Entry fee, deck to bring\u2026": "Quota, mazzo da portare\u2026",
  "At most, each": "Al massimo, l'una",
  "Open its page": "Apri la sua pagina",
  "Take it off the plan": "Togli dal piano",
  "took {name} off the plan for {fair}": "ha tolto {name} dal piano per {fair}",
  "changed {name} in the plan for {fair}": "ha modificato {name} nel piano per {fair}",
  "put {name} in the plan for {fair}": "ha messo {name} nel piano per {fair}",
  "put {name} back in the plan for {fair}": "ha rimesso {name} nel piano per {fair}",
  "ticked off {name} for {fair}": "ha spuntato {name} per {fair}",
  "put {n} wanted card in the plan for {name}": "ha messo {n} carta cercata nel piano per {name}",
  "put {n} wanted cards in the plan for {name}": "ha messo {n} carte cercate nel piano per {name}",
  "Upcoming fairs": "Prossime fiere",
  "With official sites and what there is for cards": "Con i siti ufficiali e cosa c'\xE8 per le carte",
  "To buy there": "Da comprare l\xEC",
  "Fairs": "Fiere",
  "Where, when, and what you want to buy or trade there": "Dove, quando e cosa vuoi comprare o scambiare l\xEC",
  "Tap to plan what to buy, trade and play": "Tocca per pianificare cosa comprare, scambiare e giocare",
  "Dates last checked on {date}.": "Date controllate l'ultima volta il {date}."
};

// src/core/match.js
var STOP = /* @__PURE__ */ new Set(["the", "of", "and", "tcg", "card", "game", "trading", "pokemon", "pok\xE9mon", "one", "piece", "en", "english", "sv", "swsh"]);
function tokens(s) {
  return String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\[[^\]]*\]|\([^0-9)]*\)/g, " ").replace(/[^a-z0-9]+/g, " ").split(" ").filter((x) => x && !STOP.has(x));
}
function coverage(needle, hay) {
  const A2 = tokens(needle), B = new Set(tokens(hay));
  if (!A2.length) return 0;
  return A2.filter((x) => B.has(x)).length / A2.length;
}
function nameScore(want, cand) {
  want = String(want || "").replace(/\(V\.\d+\)/g, " ");
  const W2 = new Set(tokens(want)), C = new Set(tokens(cand).filter((x) => !/^\d+$/.test(x)));
  if (!W2.size || !C.size) return 0;
  let hit = 0;
  for (const x of C) if (W2.has(x)) hit++;
  return 0.5 * hit / C.size + 0.5 * hit / W2.size;
}
function damerau1(a, b) {
  if (a === b) return true;
  const la = a.length, lb = b.length;
  if (la < 5 || lb < 5 || Math.abs(la - lb) > 1) return false;
  if (la === lb) {
    let i2 = 0;
    while (i2 < la && a[i2] === b[i2]) i2++;
    if (i2 + 1 < la && a[i2] === b[i2 + 1] && a[i2 + 1] === b[i2]) return a.slice(i2 + 2) === b.slice(i2 + 2);
    return a.slice(i2 + 1) === b.slice(i2 + 1);
  }
  const [shorter, longer] = la < lb ? [a, b] : [b, a];
  let i = 0, j = 0, skipped = false;
  while (i < shorter.length && j < longer.length) {
    if (shorter[i] === longer[j]) {
      i++;
      j++;
    } else if (!skipped) {
      skipped = true;
      j++;
    } else return false;
  }
  return true;
}
function sealedTokens(s) {
  let txt = String(s || "").replace(/\[[^\]]*\]|\([^)]*\)/g, " ").replace(/['\u2018\u2019]/g, "").replace(/\bpre-?release\b/gi, "prerelease").replace(/\b(promotion|promo|tournament|event|participation|battle|winner)\s+booster\b/gi, "$1 pack").trim();
  if (/\bbooster$/i.test(txt)) txt += " Pack";
  return tokens(txt).filter((x) => !/^\d+$/.test(x) && !/^(set|edition|ed)$/i.test(x));
}
function sealedNameScore(cmName, candName) {
  const W2 = sealedTokens(cmName);
  const C = sealedTokens(candName);
  if (!W2.length || !C.length) return 0;
  const scoreSide = (src, dst) => {
    let hits = 0;
    for (const a of src) {
      if (dst.some((b) => a === b)) hits += 1;
      else if (dst.some((b) => damerau1(a, b))) hits += 0.92;
    }
    return hits / src.length;
  };
  return 0.5 * scoreSide(W2, C) + 0.5 * scoreSide(C, W2);
}
function decodeHtml(s) {
  return String(s ?? "").replace(/&#39;|&apos;/gi, "'").replace(/&quot;/gi, '"').replace(/&amp;/gi, "&");
}
function sealedKind(s) {
  const l = decodeHtml(s).toLowerCase();
  const isCase = /\bcase\b|\bcarton\b/.test(l);
  const isEtb = /\belite\s+trainer\s+box\b|\betb\b/.test(l);
  const isBundle = /\b(?:booster\s+)?bundle\b/.test(l);
  const isSetDisplay = !isCase && /\b(?:collection|set|tin|deck|blister)\b/.test(l) && /\bdisplay\b/.test(l);
  const isBox = !isCase && !isEtb && !isBundle && !isSetDisplay && (/\bbooster\s+(?:box|display)\b|\bdisplay\b/.test(l) || /\bbooster\b/.test(l) && /\bbox\b/.test(l) && !/\bcollection\b|\bbox\s+promotion\b/.test(l));
  const isSleeved = /\bsleeved\b/.test(l);
  const isTin = /\btin\b/.test(l);
  const isDeck = /\b(?:starter|champion|theme|battle|structure|tutorial)\s+(?:deck|set)\b|\bdeck\b/.test(l);
  const isBlister = /\bblister\b/.test(l);
  const isSuperPre = /\bsuper\s*pre-?release\b/.test(l);
  const isWinner = /\bwinner\b/.test(l);
  const isPromoPack = /\b(?:box\s+promotion|promotion|promo|tournament|event|participation|battle)\s+(?:booster|pack)\b/.test(l);
  const isPack = (/\b(?:sleeved\s+)?(?:booster\s+)?pack\b/.test(l) || /\bbooster\b/.test(l)) && !isCase && !isEtb && (!isBox || isPromoPack) && !isSetDisplay && !isBundle && !isTin && !isDeck && !isBlister && (isPromoPack || !/\bbox\b|\bcollection\b|\bset\b|\bkit\b|\bpack\s*\(\d+/.test(l));
  return { isCase, isPack, isBox, isSetDisplay, isSleeved, isEtb, isBundle, isTin, isDeck, isBlister, isSuperPre, isWinner };
}
function sealedVolume(s) {
  const m = decodeHtml(s).match(/\b(?:volume|vol|v)\s*\.?\s*(\d+)\b/i);
  return m ? Number(m[1]) : null;
}
function sealedYear(s) {
  const m = decodeHtml(s).match(/\b(20\d{2})\b/);
  return m ? Number(m[1]) : null;
}
function compatibleSealed(a, b) {
  const ka = sealedKind(a), kb = sealedKind(b);
  if (!(ka.isCase === kb.isCase && ka.isPack === kb.isPack && ka.isBox === kb.isBox && ka.isSetDisplay === kb.isSetDisplay && ka.isSleeved === kb.isSleeved && ka.isEtb === kb.isEtb && ka.isBundle === kb.isBundle && ka.isTin === kb.isTin && ka.isDeck === kb.isDeck && ka.isBlister === kb.isBlister && ka.isSuperPre === kb.isSuperPre && ka.isWinner === kb.isWinner)) return false;
  const va = sealedVolume(a), vb = sealedVolume(b);
  if ((va != null || vb != null) && va !== vb) return false;
  const ya = sealedYear(a), yb = sealedYear(b);
  if (ya != null && yb != null && ya !== yb) return false;
  return true;
}
var STRICT_STOP = /* @__PURE__ */ new Set(["the", "of", "and", "a", "an", "for", "in", "to"]);
var LANG_RE = /\b(japanese|chinese|korean|thai|indonesian|french|german|italian|spanish|portuguese|simplified|traditional)\b/gi;
function strictTokens(s) {
  return decodeHtml(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\b([a-z]{1,4}\d{0,2})-(\d{2,4}[a-z]?)\b/g, "$1_$2").replace(/\b(?:volume|vol)\s*\.?\s*0*(\d+)\b/g, "vol$1").replace(/\bbooster\s+packs?\b/g, "booster").replace(/\belite\s+trainer\s+box\b/g, "etb").replace(/\bpre-?release\b/g, "prerelease").replace(/['\u2018\u2019]/g, "").split(/[^a-z0-9_]+/).map((x) => x.replace(/^0+(\d+)$/, "$1")).filter((x) => x && !STRICT_STOP.has(x));
}
function langTags(s) {
  const out = /* @__PURE__ */ new Set();
  for (const m of decodeHtml(s).toLowerCase().matchAll(LANG_RE)) out.add(m[1]);
  return out;
}
function sameSet(a, b) {
  if (a.size !== b.size) return false;
  for (const x of a) if (!b.has(x)) return false;
  return true;
}
function stripSafeMeta(s, isSealed) {
  let out = decodeHtml(s).replace(/\s*\[Fusion World\]/gi, "");
  if (isSealed) out = out.replace(/\s*\((?:[A-Z]{1,5}[- ]?\d{1,4}[A-Z]?)\)/gi, "");
  return out;
}
function sameStrictTokenSet(qToks, cToks) {
  const qa = [...new Set(qToks)];
  const ca = [...new Set(cToks)];
  if (!qa.length || qa.length !== ca.length) return false;
  const used = new Array(ca.length).fill(false);
  const unmatchedQ = [];
  for (const q of qa) {
    const idx = ca.findIndex((c, i) => !used[i] && c === q);
    if (idx >= 0) used[idx] = true;
    else unmatchedQ.push(q);
  }
  const unmatchedC = ca.filter((_, i) => !used[i]);
  for (const q of unmatchedQ) {
    if (/\d/.test(q) || q.length < 6) return false;
    const idx = unmatchedC.findIndex((c) => !/\d/.test(c) && c.length >= 6 && damerau1(q, c));
    if (idx < 0) return false;
    unmatchedC.splice(idx, 1);
  }
  return unmatchedC.length === 0;
}
function strictMatchCatalogRow(queryName, kind, rows2, _exp = {}) {
  const qRaw = decodeHtml(queryName).trim();
  if (qRaw.length < 4 || !Array.isArray(rows2) || !rows2.length) return null;
  const qToks = strictTokens(qRaw);
  const hasCode = qToks.some((x) => /[a-z]+\d*_\d+/.test(x));
  if (qToks.length < 2 && !hasCode) return null;
  const qLang = langTags(qRaw);
  const qNums = qToks.filter((x) => /\d/.test(x));
  const qHasMeta = /[\[\(][^\]\)]+[\]\)]/.test(qRaw);
  const exactHits = [];
  const coreHits = [];
  for (const r of rows2) {
    if (!r || !r[1]) continue;
    if (kind === "sealed" && r[3] !== 1) continue;
    if ((kind === "single" || kind === "graded") && r[3] !== 0) continue;
    const cRaw = decodeHtml(r[1]);
    if (!sameSet(qLang, langTags(cRaw))) continue;
    if (r[3] === 1 && !compatibleSealed(qRaw, cRaw)) continue;
    const cFullToks = strictTokens(cRaw);
    const cFullSet = new Set(cFullToks);
    if (!qNums.every((n) => cFullSet.has(n))) continue;
    const cCoreToks = strictTokens(stripSafeMeta(cRaw, r[3] === 1));
    const qSet = new Set(qToks);
    if (!cCoreToks.filter((x) => /\d/.test(x)).every((n) => qSet.has(n))) continue;
    if (sameStrictTokenSet(qToks, cFullToks)) exactHits.push(r);
    else if (!qHasMeta && cCoreToks.length >= 2 && sameStrictTokenSet(qToks, cCoreToks)) coreHits.push(r);
  }
  if (exactHits.length === 1) return exactHits[0];
  if (exactHits.length > 1) return null;
  if (coreHits.length === 1) return coreHits[0];
  return null;
}

// src/core/img.js
function expandImg(code, cmId = null) {
  if (!code) return null;
  let u = null;
  let h = null;
  if (code.startsWith("0:")) {
    const base = `https://assets.tcgdex.net/${code.slice(2)}`;
    u = `${base}/low.webp`;
    h = `${base}/high.webp`;
  } else if (code.startsWith("2:")) {
    const base = `https://images.pokemontcg.io/${code.slice(2)}`;
    u = `${base}.png`;
    h = `${base}_hires.png`;
  } else if (code.startsWith("3:")) {
    const id = code.slice(2);
    u = `https://tcgplayer-cdn.tcgplayer.com/product/${id}_200w.jpg`;
    h = `https://tcgplayer-cdn.tcgplayer.com/product/${id}_in_1000x1000.jpg`;
  } else if (code.startsWith("4:")) {
    u = `https://optcgapi.com/media/static/Card_Images/${code.slice(2)}.jpg`;
    h = u;
  } else if (code.startsWith("5:")) {
    const id = code.slice(2), at2 = (size) => `https://cards.scryfall.io/${size}/front/${id[0]}/${id[1]}/${id}.jpg`;
    u = at2("small");
    h = at2("large");
  } else if (/^https:\/\//i.test(code)) {
    u = code.replace("//cardtrader.com/", "//www.cardtrader.com/");
    h = bigImg({ u });
  }
  if (!u) return null;
  return { t: "url", u, h: h || u, auto: 1, ...cmId ? { cmId: +cmId } : {} };
}
function bigImg(img) {
  if (!img) return "";
  if (img.h) return img.h;
  return String(img.u || "").replace(/_200w\.jpg$/, "_in_1000x1000.jpg").replace(/(cardtrader\.com\/uploads\/blueprints\/image\/\d+\/)preview_/, "$1show_").replace(/^(https:\/\/assets\.tcgdex\.net\/.+)\/low\.webp$/, "$1/high.webp");
}

// src/core/grades.js
var COMPANIES = [
  ["PSA", /\bpsa/i],
  ["BGS", /\b(?:bgs|bsg|b[ae]c+ket+)/i],
  ["CGC", /\bcgc/i],
  ["SGC", /\bsgc/i],
  ["TAG", /\btag(?=\s*(?:grading|10|[1-9]\b))/i],
  ["ACE", /\bace(?=\s*(?:grading|10|[1-9]\b))/i],
  ["GRAAD", /\bgra+d\b(?!\s*(?:card|company))|\bgraad/i],
  ["AiGrading", /\bai[\s.]?gra(?:d|iding)(?:ing|ed)?/i],
  ["Bazaverse", /\bbazaverse/i],
  ["AOG", /\baog/i],
  ["RPA", /\brpa\b/i],
  ["CCC", /\bccc\b/i],
  ["PCA", /\bpca\b/i],
  ["GCA", /\bgca\b/i],
  ["UCG", /\bucg\b/i],
  ["CGS", /\bcgs\b/i],
  ["ARS", /\bars\b(?=\s*\d)/i],
  ["AP Grading", /\bap grading/i],
  ["Vertex", /\bvertex(?=\s*(?:grading|v?\s*10|[1-9]\b))/i]
];
var GRADERS = COMPANIES.map((x) => x[0]);
var GRADE = /(?<![\d#€$.,/])(10|[1-9](?:[.,]5)?)(?:[.,]0)?(?![\d]|[.,]\d|\s*[€$%]|st\b|nd\b|rd\b|th\b|\s*x\b)/i;
var HOPE = /\b(?:potential|possible|potenziale|possibile|candidate|candidata|ready|worthy|contender)\b/i;
function readGrade(text2) {
  const s = String(text2 || "").replace(/\s+/g, " ");
  let best = null;
  for (const [co, re] of COMPANIES) {
    const m2 = re.exec(s);
    if (m2 && (!best || m2.index < best.at)) best = { co, at: m2.index, end: m2.index + m2[0].length };
  }
  if (!best || HOPE.test(s)) return null;
  const after = s.slice(best.end, best.end + 40), near2 = s.slice(0, best.at).slice(-14);
  const m = GRADE.exec(after) || /(?:^|[^\d#€$.,/])(10|[1-9](?:[.,]5)?)(?:[.,]0)?\s*[-:|[(]?\s*$/.exec(near2);
  if (!m) return null;
  let grade = m[1].replace(",", ".");
  if (grade === "10") {
    if (best.co === "BGS" && /black\s*label/i.test(s)) grade = "10 Black Label";
    else if (best.co === "CGC" && /pristine/i.test(s)) grade = "10 Pristine";
  }
  return best.co === "CCC" && grade === "1" ? null : { co: best.co, grade };
}
var gradeWorth = (g) => parseFloat(g) + (/Black|Pristine/.test(g) ? 0.1 : 0);

// src/core/browse.js
var rowPrice = (r) => r && (r[4] || r[6] || r[5]) || 0;
var isBoosterBox = (r) => /\b(?:booster box|display)\b/i.test(r[1]) && !/\bcase\b|\bboxes\b|\d+x? booster box/i.test(r[1]);
var MIN_CARDS = 5;
var setsOf = /* @__PURE__ */ new WeakMap();
function allSets(cat) {
  if (!cat || !Array.isArray(cat.rows)) return /* @__PURE__ */ new Map();
  if (setsOf.has(cat)) return setsOf.get(cat);
  const langs = inferExpLangs(cat), by = /* @__PURE__ */ new Map(), at2 = (k, id) => cat[k] && cat[k][id] || "";
  for (const r of cat.rows) {
    const id = String(r[2] ?? 0), name = at2("exp", id);
    if (!name || name === MIXED_SET) continue;
    let s = by.get(id);
    if (!s) by.set(id, s = { id, name, nameIt: at2("expIt", id), code: at2("expCode", id), lang: langs[id] || "EU", cards: [], sealed: [] });
    (r[3] ? s.sealed : s.cards).push(r);
  }
  for (const s of by.values()) {
    const ids = (s.cards.length ? s.cards : s.sealed).map((r) => +r[0]).sort((a, b) => a - b);
    s.age = ids[ids.length >> 1];
    s.box = s.sealed.filter(isBoosterBox).sort((a, b) => a[1].length - b[1].length)[0] || null;
  }
  const out = new Map([...by.values()].sort((a, b) => b.age - a.age).map((s) => [s.id, s]));
  setsOf.set(cat, out);
  return out;
}
var hasCards = (s) => !!s && s.cards.length >= MIN_CARDS;
function contentsOf(row, cat) {
  if (!row || !setOf(row, cat)) return null;
  const sets = allSets(cat), own = sets.get(String(row[2]));
  if (hasCards(own)) return own;
  if (!own || !row[3]) return null;
  const page = detectRowLang(row, own.name, own.lang), same3 = [...sets.values()].filter((s) => hasCards(s) && s.name === own.name);
  return same3.find((s) => s.lang === page) || same3.find((s) => s.lang === "ALL") || null;
}
function sortCards(rows2, how = "value") {
  const name = (a, b) => String(a[1]).localeCompare(String(b[1]));
  if (how === "number") {
    const num2 = new Map(rows2.map((r) => [r, rowParts(r).number]));
    return [...rows2].sort((a, b) => (num2.get(a) ? 0 : 1) - (num2.get(b) ? 0 : 1) || num2.get(a).localeCompare(num2.get(b), "en", { numeric: true }) || rowPrice(a) - rowPrice(b));
  }
  if (how === "name") return [...rows2].sort(name);
  if (how === "cheap") return [...rows2].sort((a, b) => (rowPrice(a) || 1e12) - (rowPrice(b) || 1e12) || name(a, b));
  if (how === "new") return [...rows2].sort((a, b) => b[0] - a[0]);
  return [...rows2].sort((a, b) => rowPrice(b) - rowPrice(a) || name(a, b));
}
var likeOf = /* @__PURE__ */ new WeakMap();
var said = (r) => String(r[1]).toLowerCase();
var plain = (s) => s.replace(/\s*\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
var boxKey = (r) => `box|${plain(said(r)).replace(/\b(?:case|display)\b/g, " ").replace(/\s+/g, " ").trim()}`;
var codeIn = (s) => (s.match(/\(([a-z]{1,5}\d{0,3}-\d{2,3}[a-z]?)\b/) || [])[1] || "";
var nameKey = (r) => {
  const s = said(r);
  return `${plain(s.replace(/\[[^\]]*\]/g, " "))}|${codeIn(s)}`;
};
var cardKey = (r) => `${nameKey(r)}|${(said(r).match(/\[([^\]]*)\]/) || [])[1] || ""}`;
function pictureFor(row, cat) {
  if (!row) return null;
  if (row[7]) return { code: row[7], id: row[0], alike: false };
  const near2 = cat && cat.like && cat.like[row[0]];
  if (near2) return { code: near2, id: row[0], alike: true };
  const r = standIn(row, cat);
  return r ? { code: r[7], id: r[0], alike: true } : null;
}
function standIn(row, cat) {
  if (!row || row[7] || !cat || !Array.isArray(cat.rows)) return null;
  let by = likeOf.get(cat);
  if (!by) {
    by = /* @__PURE__ */ new Map();
    const put2 = (k, r) => {
      const a = by.get(k);
      if (a) a.push(r);
      else by.set(k, [r]);
    };
    for (const r of cat.rows) if (r[7]) {
      if (r[3]) put2(boxKey(r), r);
      else {
        put2(cardKey(r), r);
        put2(nameKey(r), r);
      }
    }
    likeOf.set(cat, by);
  }
  const set2 = setOf(row, cat), price2 = rowPrice(row);
  const far = (r) => {
    const p = rowPrice(r);
    return (r[2] === row[2] ? 0 : set2 && setOf(r, cat) === set2 ? 1 : 3) + (p && price2 ? Math.min(3, Math.abs(Math.log(p / price2))) : 2);
  };
  const best = (rows2) => (rows2 || []).reduce((a, r) => {
    const d = far(r);
    return !a || d < a.d ? { r, d } : a;
  }, null);
  if (!row[3]) return (best(by.get(cardKey(row))) || best(by.get(nameKey(row))) || {}).r || null;
  const same3 = best(by.get(boxKey(row)));
  if (same3) return same3.r;
  if (!set2) return null;
  const sets = allSets(cat), own = sets.get(String(row[2])), near2 = [own, ...[...sets.values()].filter((s) => s !== own && s.name === set2)].filter(Boolean);
  const boxes = near2.flatMap((s) => [s.box, ...s.sealed]).filter((r) => r && r[7]);
  return boxes[0] || null;
}

// robot/enrich.js
import zlib from "node:zlib";

// robot/sets.js
var plain2 = (s) => decodeHtml(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[\u2018\u2019'`]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
var cardBase = (n) => plain2(decodeHtml(n).replace(/\[[^\]]*\]|\([^)]*\)/g, " ").replace(/\bLv\.\s*\w+/gi, " "));
var refBase = (n) => plain2(decodeHtml(n).replace(/\([^)]*\)|\[[^\]]*\]/g, " ").replace(/\s+-\s+\S*\d\S*(?:\/\S+)?\s*$/, " "));
var cardTraits = (n) => {
  const m = decodeHtml(n).match(/\[([^\]]+)\]\s*$/);
  return m ? m[1].split("|").map(plain2).filter(Boolean) : [];
};
var refTraits = (ext) => ext.filter((e) => /^Attack/.test(e.name)).map((e) => plain2(String(e.value).replace(/<[\s\S]*$/, "").replace(/\[[^\]]*\]/g, " ").replace(/\([^)]*\)/g, " "))).filter(Boolean);
var PATTERN_RE = /\b(?:pattern|reverse|stamped|staff|prerelease|pre-release|jumbo|cosmos|metal card)\b/i;
var cleanGroupName = (name) => decodeHtml(name).replace(/^[A-Za-z0-9.-]{1,10}:\s*/, "").replace(/^(?:SM|XY|BW)\s+-\s+/, "").trim();
function buildRefs(groups, byGroup, { cat, lang: lang2 = "EU" }) {
  const out = [];
  for (const g of groups || []) {
    const cards = [];
    const totals2 = /* @__PURE__ */ new Map();
    for (const c of byGroup && byGroup.get(g.groupId) || []) {
      const ext = c.extendedData || [];
      const number = (ext.find((e) => e.name === "Number") || {}).value;
      const rarity = (ext.find((e) => e.name === "Rarity") || {}).value || "";
      if (!number && !rarity) continue;
      const [num2, total] = String(number || "").trim().split("/");
      if (total && /^\d+$/.test(total.trim())) totals2.set(+total, (totals2.get(+total) || 0) + 1);
      cards.push({
        base: refBase(c.name),
        traits: refTraits(ext),
        num: num2.trim(),
        rarity: rarity === "None" ? "" : rarity,
        pid: c.imageUrl ? c.productId : 0,
        pattern: PATTERN_RE.test(c.name),
        name: c.name
      });
    }
    if (cards.length < 3) continue;
    const top = [...totals2].sort((a, b) => b[1] - a[1])[0];
    out.push({
      cat,
      lang: lang2,
      id: g.groupId,
      date: String(g.publishedOn || "").slice(0, 10),
      name: cleanGroupName(g.name),
      code: g.abbreviation || (String(g.name).match(/^([A-Za-z0-9.-]{2,10}):/) || [])[1] || "",
      bases: new Set(cards.map((c) => c.base)),
      cards,
      total: top && top[1] >= cards.length * 0.3 ? top[0] : 0
    });
  }
  return out;
}
var LANG_TAIL = /\s*\((?:non-english|asia region lega?l?(?: version)?|japanese|english(?: version)?|french(?: version)?|chinese(?:[^)]*)?|pre-errata)\)/gi;
var PRODUCT_WORD = /(?:\s*\([^)]*\)|[\s:,-]+(?:boosters?|box(?:es)?|display|packs?|bundle|cases?|cartons?|elite trainer|etb|blister|jumbo|sleeved|slim|first|unlimited|limited|1st edition|premium pack set|premium pack|full set|\d+x|10|24))$/i;
var setPart = (n) => {
  let s = n, before2;
  do {
    before2 = s;
    s = s.replace(PRODUCT_WORD, "");
  } while (s !== before2);
  return s.replace(/[\s:,-]+$/, "").trim();
};
var ZH_CODE = /^(?:CS|CSM|CSV|CBB|CSVH|CSVL|CSVE|CSVM|CSNC|151C)[\w.]*:/;
var SPECIAL = "Promos and special products";
function labelFromSealed(names) {
  const clean = names.map((raw2) => decodeHtml(raw2).replace(LANG_TAIL, "").replace(/\s*\[Fusion World\]/i, "").replace(/""/g, '"').replace(/\s+/g, " ").trim()).filter(Boolean);
  if (!clean.length) return "";
  const coded = clean.filter((n) => ZH_CODE.test(n));
  if (coded.length && coded.length < clean.length) return labelFromSealed(coded);
  const boosters = clean.filter((n) => /\bbooster\b/i.test(n));
  if (!boosters.length && clean.length <= 6) {
    const words = clean.map((n) => n.split(" "));
    let k = 0;
    while (k < words[0].length && words.every((w) => w[k] === words[0][k])) k++;
    const common = words[0].slice(0, k).join(" ").replace(/[\s:,(-]+$/, "");
    const label = clean.length > 1 && k >= 2 && !/^(?:starter|structure|theme|gift|pok[eé]mon)\s*\S*$/i.test(common) ? common : [...clean].sort((x, y) => x.length - y.length)[0];
    return label.slice(0, 70);
  }
  const votes = /* @__PURE__ */ new Map();
  let total = 0;
  for (const n of boosters.length ? boosters : clean) {
    const w = /^(?:double pack|leader set)/i.test(n) ? 0.1 : 1;
    const label = setPart(n);
    total += w;
    if (label.length >= 2 && !/^booster$/i.test(label)) votes.set(label, (votes.get(label) || 0) + w);
  }
  const best = [...votes].sort((x, y) => y[1] - x[1] || x[0].length - y[0].length)[0];
  if (!best) return "";
  if (clean.length > 6 && best[1] / Math.max(total, clean.length * 0.5) < 0.25) return SPECIAL;
  return best[0].slice(0, 70);
}
var NAME_LANG = [
  ["ZH", /\bchinese\b(?! new year)|\bS-Ch\b|\bT-Ch\b/i],
  ["ID", /\bID\/TH\b|\bindonesian\b|\bthai\b|\((?:set|pack) [AB]\)/i],
  ["KO", /\bkorean\b/i],
  ["JP", /\b[Jj]apanese\b|\b[Aa]sia [Rr]egion [Ll]ega?l?\b|\bJP\b/],
  ["NON_EN", /\bnon-?english\b/i]
];
var nameLang = (n) => {
  if (ZH_CODE.test(n)) return "ZH";
  if (/^WCD\b/.test(n)) return "";
  for (const [k, re] of NAME_LANG) if (re.test(n)) return k;
  return "";
};
var WEST_SEALED = /elite trainer|build & battle|premium collection|\btins?\b|checklane|booster bundle|three-booster|3-pack blister/i;
var WEST_RE = /\bWCD\b|world championship|battle academy|play! pok|prize pack|mcdonald|trick or trade|trainer kit|black star promos|\bPOP\b|theme deck|theater|burger king|general mills|build-a-bear|my first battle/i;
function langFromSealed(names) {
  if (!names.length) return "";
  const tags = names.map(nameLang);
  const tagged = tags.filter(Boolean);
  if (!tagged.length) return "";
  const uniq = new Set(tagged);
  if (tagged.length === tags.length) {
    if (uniq.size === 1) return tagged[0];
    return [...uniq].every((x) => x === "JP" || x === "NON_EN") ? "NON_EN" : "ALL";
  }
  if (uniq.has("ZH") && tags.filter((x) => x === "ZH").length >= tags.length / 2) return "ZH";
  if (uniq.has("ID") && tags.filter((x) => x === "ID").length >= tags.length / 2) return "ID";
  return "MIXED";
}
function identifySets(rows2, { exp, expLang = {}, expCode = {}, expTotal = {}, refs, west: west2 = /* @__PURE__ */ new Set(), game = "" }) {
  const byExp = /* @__PURE__ */ new Map();
  for (const r of rows2) {
    const e = byExp.get(r[2]) || { id: r[2], bases: /* @__PURE__ */ new Set(), singles: 0, sealed: [], first: Infinity, fusion: false };
    if (r[3] === 1) e.sealed.push(String(r[1]));
    else {
      e.bases.add(cardBase(r[1]));
      e.singles++;
    }
    e.first = Math.min(e.first, r[0]);
    if (/\[\s*Fusion World\s*\]/i.test(r[1])) e.fusion = true;
    byExp.set(r[2], e);
  }
  const index = /* @__PURE__ */ new Map();
  refs.forEach((ref, i) => {
    for (const b of ref.bases) {
      if (!index.has(b)) index.set(b, []);
      index.get(b).push(i);
    }
  });
  const match = /* @__PURE__ */ new Map();
  for (const e of byExp.values()) {
    if (e.bases.size < 3) continue;
    const hits = /* @__PURE__ */ new Map();
    for (const b of e.bases) for (const i of index.get(b) || []) hits.set(i, (hits.get(i) || 0) + 1);
    const names = `${exp[e.id] || ""} ${labelFromSealed(e.sealed)}`;
    const ranked = [...hits].map(([i, h]) => {
      const ref = refs[i];
      const j = h / (e.bases.size + ref.bases.size - h);
      const T = tokens(ref.name), N3 = new Set(tokens(names));
      const named = T.length ? T.filter((x) => N3.has(x)).length / T.length : 0;
      const westOk = west2.has(+e.id) ? ref.lang === "EU" ? 0.15 : -0.3 : game === "pokemon" && +e.id >= 3200 && ref.lang === "JP" ? 0.15 : 0;
      return { ref, j, s: j + named * 0.12 + westOk };
    }).sort((a, b) => b.s - a.s);
    if (ranked.length && ranked[0].j >= 0.6) match.set(e.id, ranked[0]);
  }
  for (const e of byExp.values()) {
    if (match.has(e.id) || e.bases.size < 8) continue;
    let best = null;
    refs.forEach((ref) => {
      if (!/promo/i.test(ref.name)) return;
      let h = 0;
      for (const b of e.bases) if (ref.bases.has(b)) h++;
      const c = h / e.bases.size;
      if (c >= 0.55 && (!best || c > best.c)) best = { ref, c, j: 0, s: c, promo: true };
    });
    if (best) match.set(e.id, best);
  }
  const order = [...byExp.values()].sort((a, b) => a.first - b.first);
  const info = new Map(order.map((e) => [e.id, { own: labelFromSealed(e.sealed), said: langFromSealed(e.sealed) }]));
  const refId = (e) => {
    const m = match.get(e.id);
    return m && !m.promo ? m.ref.id : null;
  };
  const westRefs = new Set(order.filter((e) => !info.get(e.id).said && refId(e) != null).map(refId));
  const isAsianPage = (e) => ["JP", "NON_EN", "ZH"].includes(info.get(e.id).said) || info.get(e.id).said && westRefs.has(refId(e));
  const asianPages = order.filter((e) => e.singles && isAsianPage(e));
  const asianRefs = new Set(asianPages.map(refId).filter((x) => x != null));
  const asianNames = new Set(asianPages.map((e) => plain2(info.get(e.id).own)).filter(Boolean));
  const mastersOnly = (e) => game === "dragonball" && !e.fusion;
  const jpTaken = /* @__PURE__ */ new Set();
  for (const e of order) {
    const m = match.get(e.id);
    const { own, said: said2 } = info.get(e.id);
    const old = exp[e.id] || "";
    let lang2 = "";
    if (game === "pokemon") {
      if (west2.has(+e.id)) lang2 = "EU";
      else if (said2 && said2 !== "MIXED" && said2 !== "ALL") lang2 = said2;
      else if (expLang[e.id]) lang2 = expLang[e.id];
      else if (e.id < 3e3) lang2 = "EU";
      else if (m && m.ref.lang === "JP") lang2 = jpTaken.has(m.ref.id) ? "NON_EN" : "JP";
      else if (WEST_RE.test(`${old} ${e.sealed.slice(0, 4).join(" ")}`)) lang2 = "EU";
      else if (m) lang2 = "EU";
      else lang2 = e.sealed.some((n) => WEST_SEALED.test(n)) ? "EU" : "NON_EN";
      if (m && m.ref.lang === "JP" && lang2 === "JP") jpTaken.add(m.ref.id);
    } else if (["onepiece", "dragonball"].includes(game)) {
      const twin = asianRefs.has(refId(e)) || own && asianNames.has(plain2(own));
      if (said2 && said2 !== "MIXED" && said2 !== "ALL") lang2 = said2;
      else if (mastersOnly(e)) lang2 = "EU";
      else if (isAsianPage(e)) lang2 = "NON_EN";
      else lang2 = twin && !said2 ? "EU" : "ALL";
    } else {
      const unsure = said2 || game === "yugioh" && !m && e.singles;
      lang2 = said2 && !["MIXED", "ALL"].includes(said2) ? said2 : unsure ? "ALL" : "EU";
    }
    expLang[e.id] = lang2;
    if (!west2.has(+e.id)) {
      const refName = m ? m.ref.name : "";
      const words = (x) => tokens(x).filter((w) => !/^(?:deck|display|set|box|pack|kit|starter|collection|cards?|promo\w*|gold|silver|victors?|expo|\d+)$/.test(w));
      const T = words(refName), O = words(own);
      const shared = T.filter((x) => O.includes(x)).length;
      const series = m && (m.promo || /promo/i.test(refName));
      let label = own || refName;
      if (refName && own) {
        if (own === SPECIAL || series && e.singles > 120) label = refName;
        else if (!series && T.length && !shared) label = refName;
        else if (!series && T.length && shared === T.length && O.length === T.length && !e.sealed.some((n) => /\bbooster\b/i.test(n))) label = refName;
      }
      if (label) exp[e.id] = label;
    }
    if (m && !m.promo) {
      if (m.ref.code && !/^\d+$/.test(m.ref.code)) expCode[e.id] = m.ref.code;
      if (m.ref.total) expTotal[e.id] = m.ref.total;
    }
  }
  return match;
}
var numSort = (a, b) => {
  const pa = String(a).match(/^([A-Za-z]*)0*(\d*)(.*)$/), pb = String(b).match(/^([A-Za-z]*)0*(\d*)(.*)$/);
  return pa[1].localeCompare(pb[1]) || +pa[2] - +pb[2] || pa[3].localeCompare(pb[3]);
};
var wordyRarity = (x) => x && x.length > 2 && !/^none$/i.test(x) ? x : "";
var withTag = (name, num2, rarity) => {
  const t2 = `(${[`#${num2}`, wordyRarity(rarity)].filter(Boolean).join(" \xB7 ")})`;
  const i = name.indexOf("[");
  return i > 0 ? `${name.slice(0, i).trim()} ${t2} ${name.slice(i)}` : `${name} ${t2}`;
};
function numberSingles(rows2, match, { coded = false, pair = true, skip = () => false } = {}) {
  const done = { numbers: 0, pictures: 0 };
  const byExp = /* @__PURE__ */ new Map();
  for (const r of rows2) {
    if (r[3] !== 0 || !match.has(r[2]) || skip(r[2])) continue;
    const k = `${r[2]}|${cardBase(r[1])}`;
    if (!byExp.has(k)) byExp.set(k, []);
    byExp.get(k).push(r);
  }
  const refIndex = /* @__PURE__ */ new Map();
  for (const [k, group] of byExp) {
    const ref = match.get(group[0][2]).ref;
    if (!refIndex.has(ref)) {
      const m = /* @__PURE__ */ new Map();
      for (const c of ref.cards) {
        if (!m.has(c.base)) m.set(c.base, []);
        m.get(c.base).push(c);
      }
      refIndex.set(ref, m);
    }
    const cands = refIndex.get(ref).get(k.slice(k.indexOf("|") + 1));
    if (!cands) continue;
    if (cands.some((c) => !c.num)) {
      if (cands.length === 1 && group.length === 1 && !group[0][7] && cands[0].pid) {
        group[0][7] = `3:${cands[0].pid}`;
        done.pictures++;
      }
      continue;
    }
    if (coded) {
      const codeOf2 = (x) => (String(x).match(/\b[A-Z]{1,4}\d{0,2}-\d{2,4}[A-Z]?\b/i) || [""])[0].toUpperCase();
      for (const r of group) {
        if (r[7]) continue;
        const code = codeOf2(r[1]);
        const same3 = cands.filter((c) => codeOf2(c.num) === code && c.pid);
        if (code && same3.length === 1 && group.filter((x) => codeOf2(x[1]) === code).length === 1) {
          r[7] = `3:${same3[0].pid}`;
          done.pictures++;
        }
      }
      continue;
    }
    const byTraits = /* @__PURE__ */ new Map();
    for (const r of group) {
      const t2 = cardTraits(r[1]).sort().join("|");
      if (!byTraits.has(t2)) byTraits.set(t2, []);
      byTraits.get(t2).push(r);
    }
    for (const [t2, list2] of byTraits) {
      const want = t2 ? t2.split("|") : [];
      const fit = cands.filter((c) => !want.length || !c.traits.length || c.traits.every((x) => want.some((w) => w === x || w.includes(x) || x.includes(w))));
      const byNum = /* @__PURE__ */ new Map();
      for (const c of fit) {
        const num2 = c.num.replace(/_[A-Z]+$/, "");
        const old = byNum.get(num2);
        if (!old || old.pattern && !c.pattern) byNum.set(num2, { ...c, num: num2, many: !!old });
        else old.many = true;
      }
      const nums = [...byNum.values()].sort((a, b) => numSort(a.num, b.num));
      if (!nums.length) continue;
      const sorted = [...list2].sort((a, b) => a[0] - b[0]);
      if (nums.length !== 1 && (!pair || nums.length !== sorted.length)) continue;
      sorted.forEach((r, i) => {
        const c = nums.length === 1 ? nums[0] : nums[i];
        if (!/\(#\S/.test(r[1])) {
          r[1] = withTag(r[1], c.num, nums.length === 1 && (sorted.length > 1 || c.many) ? "" : c.rarity);
          done.numbers++;
        } else if (nums.length > 1 && !new RegExp(`#[A-Za-z]*0*${c.num.replace(/^([A-Za-z]*)0+(?=\d)/, "$1").replace(/^[A-Za-z]+/, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(r[1])) return;
        if (!r[7] && c.pid) {
          r[7] = `3:${c.pid}`;
          done.pictures++;
        }
      });
    }
  }
  return done;
}

// robot/boxes.js
import { gunzipSync } from "node:zlib";
var HEADERS = { "User-Agent": "sleeved-price-robot/1.0 (personal collection tracker)", Accept: "application/json" };
var ASIA = /* @__PURE__ */ new Set(["JP", "NON_EN", "ZH", "KO", "ID", "TH"]);
var EMPTY = /* @__PURE__ */ new Set(["the", "of", "and", "a", "an", "for", "in", "to", "tcg", "ccg", "game", "card", "trading", "pokemon", "yugioh", "lorcana", "disney", "riftbound", "sealed", "set", "series", "edition", "version", "ver", "english", "with", "x", "v", "eu", "us", "exclusive", "american", "north", "worldwide"]);
var LANG_WORD = /\b(?:japanese|chinese|korean|thai|indonesian|french|german|italian|spanish|portuguese|simplified|traditional|non-?english|version française|asia region legal|ocg|mdm|slim|jumbo)\b/gi;
var NUMBERS = Object.fromEntries("one two three four five six seven eight nine ten".split(" ").map((w, i) => [w, String(i + 1)]).concat("first second third fourth fifth sixth seventh eighth ninth tenth".split(" ").map((w, i) => [w, String(i + 1)])).concat("1st 2nd 3rd 4th 5th 6th 7th 8th 9th 10th".split(" ").map((w, i) => [w, String(i + 1)])));
var MINOR = /* @__PURE__ */ new Set(["xy", "sm", "swsh", "bw", "high", "class", "checklane", "retail", "hobby", "promo", "unlimited", "draft", "play", "display", "edition", "international", "lv", "empty", "red", "blue", "green", "yellow", "purple", "black", "white"]);
var SHAPE = /* @__PURE__ */ new Set(["box", "pack", "kit", "collection", "deck", "tin", "blister", "bundle", "booster"]);
var APART = /* @__PURE__ */ new Set(["coin", "coins", "binder", "sleeves", "album", "portfolio", "dice", "playmat", "pin", "figure", "poster", "marker", "case"]);
var KIND = /* @__PURE__ */ new Set(["collector", "theme", "jumpstart", "setbooster", "play", "draft", "sleeved", "case", "commander", "gift", "topper"]);
var SIZES = [
  [/\bcase\s*\(\s*\d+\s*x?\s*(?:sleeved )?booster box(?:es)?\s*\)/g, "booster box case"],
  [/\(\s*\d+\s*x?\s*(?:booster box(?:es)?|boosters?|packs?)\s*\)/g, " "],
  [/\b\d+ (booster box|sleeved booster|booster) case\b/g, "$1 case"],
  [/\(wave \d[^)]*\)/g, " "],
  [/\bbooster box (?=booster box case)/g, ""]
];
function boxWords(name) {
  let s = decodeHtml(name).replace(/\(\s*[A-Z]{2,4}-20\d\d\s*\)/g, " ").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\[[^\]]*(?:edition|unlimited|english|fusion world)[^\]]*\]/g, " ").replace(LANG_WORD, " ").replace(/['\u2018\u2019\u00b4`]/g, "").replace(/\bnon-?foil(?: edition)?\b/g, " ").replace(/^(secret lair drop)(?: series)?:(?:.*?\bsuperdrop\b[^:]*?(?::| - ))?/, "$1 ").replace(/\bone piece(?: card game)?\b|\bdragon ball super\b|\bmagic:? the gathering\b|\byu-?gi-?oh\b/g, " ").replace(/\bpre-?release\b/g, "prerelease").replace(/\bsingle[- ]pack\b/g, "1 pack").replace(/\bset boosters?\b/g, "setbooster booster").replace(/\belite trainer box\b/g, "etb").replace(/\bfat pack(?: bundle)?\b/g, "fatpack").replace(/\bbooster (?:packs? box|packs? display|display box|display)\b/g, "booster box").replace(/\bbooster packs?\b/g, "booster");
  for (const [re, to] of SIZES) s = s.replace(re, to);
  return [...new Set(s.replace(/\b(?:volume|vol)\s*\.?\s*0*(\d+)\b/g, "vol$1").replace(/\b(op|eb|st|bt|fb|fs|sv|prb|sb|tb|gc|dp)[- ]0*(\d{1,3})\b/g, "$1$2").split(/[^a-z0-9]+/).map((w) => NUMBERS[w] || w.replace(/^0+(?=\d)/, "")).map((w) => w.length > 3 && /[^s]s$/.test(w) ? w.slice(0, -1) : w).filter((w) => w && !EMPTY.has(w)))];
}
var isNum = (w) => /^\d+$/.test(w);
var isCode = (w) => /^[a-z]{1,4}\d+[a-z]?$/.test(w) && !/^vol\d/.test(w);
var plain3 = (s) => decodeHtml(s).replace(LANG_WORD, " ").replace(/\(\s*\)|\[[^\]]*\]/g, " ").replace(/\s+/g, " ").trim().replace(/\bbooster$/i, "booster pack");
function usBoxes(groups, byGroup) {
  const out = [];
  for (const g of groups) for (const c of byGroup.get(g.groupId) || []) {
    if (!c.productId || !c.imageUrl || c.imageCount === 0) continue;
    if ((c.extendedData || []).some((e) => e.name === "Number" || e.name === "Rarity" && e.value !== "None")) continue;
    const name = decodeHtml(c.name || c.cleanName || "");
    if (/^code card\b/i.test(name)) continue;
    const aside = new Set(boxWords((name.match(/\[[^\]]*\]/g) || []).join(" "))), words = boxWords(name);
    out.push({ id: +c.productId, name, words, aside, group: new Set(boxWords(g.name)) });
  }
  const by = /* @__PURE__ */ new Map();
  out.forEach((b, i) => {
    for (const w of b.words) {
      const a = by.get(w);
      if (a) a.push(i);
      else by.set(w, [i]);
    }
  });
  return { boxes: out, by };
}
function sameBox(name, set2, list2) {
  const mine = boxWords(name), have = new Set(mine), setWords = new Set(boxWords(set2 || ""));
  let few = null;
  for (const w of mine) {
    if (isNum(w)) continue;
    const a = list2.by.get(w);
    if (a && (!few || a.length < few.length)) few = a;
  }
  let best = null, sure = true;
  for (const i of few || []) {
    const b = list2.boxes[i], theirs = new Set(b.words);
    let cost = 0;
    let extra = mine.filter((w) => !theirs.has(w)), lacks = b.words.filter((w) => !have.has(w));
    extra = extra.filter((w) => {
      const j = w.length < 6 || /\d/.test(w) ? -1 : lacks.findIndex((x) => x.length > 5 && !/\d/.test(x) && damerau1(w, x));
      if (j < 0) return true;
      lacks.splice(j, 1);
      cost += 0.3;
      return false;
    });
    if (extra.some((w) => isNum(w) || isCode(w)) && lacks.some((w) => (isNum(w) || isCode(w)) && !b.aside.has(w))) continue;
    const starter = have.has("starter") && theirs.has("starter");
    const boxOf = !theirs.has("box") && !theirs.has("display") && (have.has("deck") || have.has("pack"));
    const costOfExtra = (w) => w === "box" && boxOf ? 2.5 : isNum(w) ? w === "1" ? 1 : b.group.has(w) ? 0.5 : 99 : isCode(w) ? 0.5 : SHAPE.has(w) || w === "empty" ? 0.7 : b.group.has(w) && !KIND.has(w) ? 0.5 : 99;
    const costOfLack = (w) => b.aside.has(w) ? 0.6 : isNum(w) ? starter ? 0.5 : 99 : isCode(w) ? 0.5 : MINOR.has(w) ? 0.4 : SHAPE.has(w) ? 0.7 : setWords.has(w) && !KIND.has(w) ? 0.5 : 99;
    for (const w of extra) cost += costOfExtra(w);
    for (const w of lacks) cost += costOfLack(w);
    if (cost > 3 || !compatibleSealed(plain3(name), plain3(b.name))) continue;
    if (/\bset of\b/i.test(b.name)) cost += 0.5;
    if (!best || cost < best.cost) {
      best = { id: b.id, name: b.name, cost, words: b.words.join() };
      sure = true;
    } else if (cost === best.cost && b.words.join() !== best.words) sure = false;
  }
  return best && { id: best.id, name: best.name, sure: sure && best.cost < 2.2 };
}
async function mtgjsonBoxes({ get: get3 = fetch } = {}) {
  const r = await get3("https://mtgjson.com/api/v5/SetList.json.gz", { headers: HEADERS, signal: AbortSignal.timeout(6e4) });
  if (!r.ok) throw new Error(`${r.status} from MTGJSON`);
  const out = {};
  for (const s of JSON.parse(gunzipSync(Buffer.from(await r.arrayBuffer()))).data || []) for (const b of s.sealedProduct || []) {
    const x = b.identifiers || {};
    if (x.mcmId && x.tcgplayerProductId) out[x.mcmId] = +x.tcgplayerProductId;
  }
  return out;
}
function findBoxes(cat, { west: west2, asia = null, known = {} }) {
  const byId = new Map([...west2.boxes, ...asia ? asia.boxes : []].map((b) => [b.id, b]));
  const how = (w) => (west2.by.get(w) || []).length + (asia && asia.by.get(w) || []).length;
  const related = (r, code) => {
    const b = byId.get(+code.slice(2));
    if (!b) return 0;
    const all = boxWords(r[1]), own = all.filter((w) => !/\d/.test(w) && !SHAPE.has(w) && !KIND.has(w) && !MINOR.has(w)).sort((x, y) => how(x) - how(y));
    const there = (w) => b.words.some((x) => x === w || x.length > 5 && damerau1(x, w));
    if (!own.length || b.group.has(own[0]) || there(own[0])) return 2;
    if (all.some((w) => APART.has(w) && !b.words.includes(w)) || b.words.some((w) => APART.has(w) && !all.includes(w))) return 0;
    const words = own.filter((w) => w !== "base" && w !== "set");
    return words.filter(there).length * 2 >= words.length && words.some(there) || b.words.some((w) => /\d/.test(w)) && b.words.every((w) => all.includes(w)) ? 1 : 0;
  };
  const like = cat.like || (cat.like = {}), langs = inferExpLangs(cat), n = { own: 0, like: 0, corrected: 0, weak: {} };
  for (const r of cat.rows) {
    if (r[3] !== 1) continue;
    const set2 = cat.exp && cat.exp[r[2]] || "", lang2 = detectRowLang(["", r[1], r[2], 1], set2, langs[String(r[2])] || "");
    const before2 = r[7] || "", abroad = lang2 !== "EU" && lang2 !== "EN", list2 = ASIA.has(lang2) && asia ? asia : west2;
    const hit = byId.has(known[r[0]]) ? { id: known[r[0]], sure: true } : sameBox(r[1], set2, list2);
    const exact = hit && hit.sure && (list2 === asia ? lang2 === "JP" || lang2 === "NON_EN" : !abroad);
    if (exact) {
      r[7] = `3:${hit.id}`;
      n.own++;
      if (before2 && before2 !== r[7]) n.corrected++;
      continue;
    }
    if (before2 && !/^3:/.test(before2)) {
      n.own++;
      continue;
    }
    const near2 = hit ? `3:${hit.id}` : before2;
    r[7] = "";
    const fit = !near2 ? 0 : hit ? 2 : related(r, near2);
    if (fit === 2) {
      like[r[0]] = near2;
      n.like++;
    } else if (fit) n.weak[r[0]] = near2;
  }
  return n;
}
var typeOf = (r) => {
  const s = boxWords(r[1]), has = (w) => s.includes(w);
  if (has("coin")) return "coin";
  if (s.some((w) => w !== "case" && APART.has(w))) return "other";
  if (has("etb")) return "etb";
  if (has("case")) return "case";
  if (has("tin")) return "tin";
  if (has("blister")) return "blister";
  if (has("deck")) return "deck";
  if (has("booster") && has("box")) return "box";
  if (has("bundle")) return "bundle";
  if (has("booster")) return "booster";
  return has("box") || has("collection") ? "gift" : "other";
};
var INSTEAD = { box: ["box", "etb", "bundle", "booster"], case: ["case", "box", "etb", "booster"], booster: ["booster", "blister", "box"], etb: ["etb", "box", "gift"], bundle: ["bundle", "box", "booster"], blister: ["blister", "booster"], gift: ["gift", "etb", "box"], tin: ["tin"], deck: ["deck"], coin: ["coin"], other: [] };
function twinSets(cat, langs = inferExpLangs(cat)) {
  const cards = /* @__PURE__ */ new Map(), holds = /* @__PURE__ */ new Map();
  for (const r of cat.rows) {
    if (r[3] !== 0 || !/\[/.test(r[1])) continue;
    const key = String(r[1]).toLowerCase().replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim(), e = String(r[2]);
    if (!cards.has(e)) cards.set(e, /* @__PURE__ */ new Set());
    if (!cards.get(e).has(key)) {
      cards.get(e).add(key);
      if (holds.has(key)) holds.get(key).push(e);
      else holds.set(key, [e]);
    }
  }
  const out = /* @__PURE__ */ new Map();
  for (const [e, mine] of cards) {
    if (mine.size < 12) continue;
    const n = /* @__PURE__ */ new Map();
    for (const k of mine) for (const x of holds.get(k)) if (x !== e) n.set(x, (n.get(x) || 0) + 1);
    out.set(e, [...n].filter(([, c]) => c >= 8 && c / mine.size >= 0.25).map(([x, c]) => ({ e: x, share: c / mine.size, both: c / (mine.size + cards.get(x).size - c), lang: langs[x] || "EU" })).sort((a, b) => b.share + b.both - a.share - a.both).slice(0, 6));
  }
  return out;
}
function likeBoxes(cat, weak = {}) {
  const like = cat.like || (cat.like = {}), langs = inferExpLangs(cat), sealed = cat.rows.filter((r) => r[3] === 1);
  const langOf = (r) => detectRowLang(["", r[1], r[2], 1], cat.exp && cat.exp[r[2]] || "", langs[String(r[2])] || "");
  const bySet = /* @__PURE__ */ new Map(), family2 = /* @__PURE__ */ new Map(), line = /* @__PURE__ */ new Map(), named = /* @__PURE__ */ new Map();
  const push = (m, k, r) => {
    if (!k) return;
    const a = m.get(k);
    if (a) a.push(r);
    else m.set(k, [r]);
  };
  const kin = (r) => {
    const w = boxWords(r[1]).filter((x) => !/\d/.test(x));
    return w.some((x) => !SHAPE.has(x) && !KIND.has(x) && !MINOR.has(x)) ? `${typeOf(r)}|${w.sort().join(" ")}` : "";
  };
  const lineOf = (r) => {
    const t2 = typeOf(r), m = /^(.{6,}?):/.exec(decodeHtml(r[1]));
    return m && (t2 === "tin" || t2 === "blister") ? `${t2}|${boxWords(m[1]).filter((x) => !/^\d+$/.test(x)).sort().join(" ")}` : "";
  };
  for (const r of sealed) {
    push(bySet, String(r[2]), r);
    if (r[7]) {
      push(family2, kin(r), r);
      push(line, lineOf(r), r);
    }
  }
  const twins = twinSets(cat, langs);
  for (const e of twins.keys()) push(named, `${cat.exp && cat.exp[e] || ""}|${ASIA.has(langs[e])}`, e);
  const nearest = (rows2, r) => rows2 && rows2.reduce((a, x) => !a || Math.abs(x[0] - r[0]) < Math.abs(a[0] - r[0]) ? x : a, null);
  let n = 0;
  for (const r of sealed) {
    if (r[7]) delete like[r[0]];
    if (r[7] || like[r[0]]) continue;
    let hit = nearest(family2.get(kin(r)), r);
    if (!hit) {
      const e = String(r[2]), home = twins.has(e) ? e : (cat.exp && cat.exp[e] && named.get(`${cat.exp[e]}|${ASIA.has(langOf(r))}`) || [])[0];
      const mine = ASIA.has(langOf(r)), types = INSTEAD[typeOf(r)];
      const from = (set2, type) => {
        const same3 = (bySet.get(set2) || []).filter((x) => x[7] && typeOf(x) === type);
        return same3.find((x) => ASIA.has(langOf(x)) === mine) || same3[0];
      };
      for (const set2 of setOf(r, cat) ? /* @__PURE__ */ new Set([e, home]) : []) for (const type of types) hit = hit || set2 && from(set2, type);
      for (const type of types) for (const s of home && twins.get(home) || []) hit = hit || from(s.e, type);
    }
    if (!hit) hit = nearest(line.get(lineOf(r)), r);
    const code = hit ? hit[7] : weak[r[0]] && !(setOf(r, cat) && (bySet.get(String(r[2])) || []).some((x) => x[7])) ? weak[r[0]] : "";
    if (code) {
      like[r[0]] = code;
      n++;
    }
  }
  return n;
}
var allWords = (s) => nameWords(decodeHtml(s).replace(/[()[\]]/g, " ")).filter((w) => !["online", "live", "code", "card", "booster", "pack"].includes(w) && !EMPTY.has(w));
var face = (s) => {
  const f = decodeHtml(s).split(/ \/\/ | \/ /)[0], m = /[*\d]+\/[*\d]+/.exec(f);
  return [f.replace(/\([^)]*\)/g, " ").toLowerCase().replace(/\btoken\b/, " ").replace(/[^a-z' -]+/g, " ").replace(/\s+/g, " ").trim(), m ? m[0] : ""];
};
function likeSmall(cat, us = /* @__PURE__ */ new Map()) {
  const like = cat.like || (cat.like = {}), now = { ...cat }, small = /\b(?:token|emblem|counter)\b/i, code = /\bcode\b/i;
  const empty = cat.rows.filter((r) => r[3] === 0 && !r[7] && (small.test(r[1]) || code.test(r[1])) && !pictureFor(r, now));
  if (!empty.length) return 0;
  const tokens2 = /* @__PURE__ */ new Map(), codes = [];
  for (const r of cat.rows) if (r[3] === 0 && r[7] && small.test(r[1])) {
    const [n2, size] = face(r[1]);
    if (!n2) continue;
    if (!tokens2.has(n2)) tokens2.set(n2, r);
    const k = `${n2}|${size}`;
    if (!tokens2.has(k)) tokens2.set(k, r);
  }
  for (const [id, c] of us) if (c.seen && /^code card\b/i.test(c.name)) codes.push([id, new Set(allWords(c.name))]);
  codes.sort((a, b) => b[0] - a[0]);
  let n = 0;
  for (const r of empty) {
    let pic = "";
    if (code.test(r[1])) {
      const set2 = setOf(r, cat) ? allWords(cat.exp && cat.exp[r[2]] || "") : [], own = allWords(r[1]);
      let best = 0;
      for (const [id, w] of codes) {
        const points = 1 + (set2.length && set2.every((x) => w.has(x)) ? 4 : 0) + own.filter((x) => w.has(x)).length * 2 - w.size / 50;
        if (points > best) {
          best = points;
          pic = `3:${id}`;
        }
      }
    } else {
      const [name, size] = face(r[1]);
      pic = (name && (tokens2.get(`${name}|${size}`) || tokens2.get(name)) || [])[7] || "";
    }
    if (pic) {
      like[r[0]] = pic;
      n++;
    }
  }
  return n;
}
var nameWords = (s) => decodeHtml(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\([^)]*\)|\[[^\]]*\]/g, " ").replace(/['\u2018\u2019]/g, "").split(/[^a-z0-9]+/).filter(Boolean);
function likeCards(cat) {
  const like = cat.like || (cat.like = {}), now = { ...cat };
  const empty = cat.rows.filter((r) => r[3] === 1 && !pictureFor(r, now));
  if (!empty.length) return 0;
  const byName = /* @__PURE__ */ new Map();
  for (const r of cat.rows) {
    if (r[3] !== 0 || !r[7]) continue;
    const w = nameWords(r[1]).join(" "), a = byName.get(w);
    if (a) a.push(r);
    else byName.set(w, [r]);
  }
  const nearest = (rows2, r) => rows2.reduce((a, x) => Math.abs(x[0] - r[0]) < Math.abs(a[0] - r[0]) ? x : a);
  const inName = (r, among) => {
    const s = decodeHtml(r[1]), quoted = [...s.matchAll(/"+([^"]+)"+/g)].map((m) => m[1]);
    for (const [part, sure] of [...quoted.map((q) => [q, true]), [s, false]]) {
      const w = nameWords(part);
      for (let n2 = Math.min(w.length, 9); n2 > 0; n2--) for (let i = 0; i + n2 <= w.length; i++) {
        const words = w.slice(i, i + n2);
        let rows2 = byName.get(words.join(" "));
        if (rows2 && among) rows2 = rows2.filter((x) => among.has(x));
        if (rows2 && !among && !sure && cat.game === "magic") rows2 = [];
        if (rows2 && !sure && words.filter((x) => x.length > 2 && !EMPTY.has(x)).length < 2) rows2 = cat.game === "pokemon" && words.join("").length > 3 ? rows2.filter((x) => /\[/.test(x[1])) : [];
        if (rows2 && rows2.length) return nearest(rows2, r);
      }
    }
    return null;
  };
  let n = 0;
  const top = /* @__PURE__ */ new Map();
  for (const r of empty) {
    const set2 = setOf(r, cat) && contentsOf(r, now);
    if (set2 && !top.has(set2)) {
      let code2 = "";
      for (const c of sortCards(set2.cards)) {
        const p = pictureFor(c, now);
        if (p) {
          code2 = p.code;
          break;
        }
      }
      top.set(set2, code2);
    }
    const pack = /^(?:box|booster|case)$/.test(typeOf(r)), named = (among) => (inName(r, among) || [])[7];
    const code = set2 && named(new Set(set2.cards)) || !pack && named() || set2 && top.get(set2) || pack && named();
    if (code) {
      like[r[0]] = code;
      n++;
    }
  }
  return n;
}

// robot/facts.js
import fs3 from "node:fs";
import path3 from "node:path";

// src/core/decks.js
var CODE = /\b([A-Z]{1,5}\d{0,3}-\d{2,3}[A-Z]?)\b/;
var CODED = /* @__PURE__ */ new Set(["onepiece", "dragonball"]);
var ENERGY = { g: "grass", r: "fire", w: "water", l: "lightning", p: "psychic", f: "fighting", d: "darkness", m: "metal", y: "fairy" };
var BASIC = /^(?:basic )?(?:grass|fire|water|lightning|psychic|fighting|darkness|metal|fairy) energy$/;
var plainName = (name) => decodeHtml(String(name || "")).replace(/\([^)]*\)|\[[^\]]*\]/g, " ").replace(/δ?\s*delta species/i, " ").replace(/^M(?=[A-Z][a-z].* EX\b)/, "M ").replace(/^(boss['’]s orders|professor['’]s research)\b.*/i, "$1").replace(/\blv\.?\s*(?:\d+|x)\b/gi, " ").replace(/^(?:basic )?\{(\w)\} energy.*/i, (x, c) => ENERGY[c.toLowerCase()] ? `${ENERGY[c.toLowerCase()]} energy` : x).replace(/^basic (?=\w+ energy\s*$)/i, "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/♀/g, " f").replace(/♂/g, " m").replace(/[’'`]/g, "").replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim().replace(/^(.+) (?:grass|fire|water|lightning|psychic|fighting|darkness|metal|fairy) energy$/, "$1 energy");
function cardKey2(game, name) {
  if (game === "onepiece" && /^\s*don!!/i.test(name)) return "DON";
  const m = CODED.has(game) && CODE.exec(String(name || "").toUpperCase());
  return m ? m[1] : plainName(name);
}
var attacksOf = (name) => (String(name).match(/\[([^\]]*)\]/) || [])[1] || "";
var sameKey = (game, name) => game === "pokemon" ? `${cardKey2(game, name)}|${attacksOf(name).toLowerCase()}` : cardKey2(game, name);
var rawOf = (game, name) => {
  const s = String(name), m = CODED.has(game) && CODE.exec(s.toUpperCase());
  return m ? m[1] : (s.split(/[([]/)[0].trim() + (/\[\w\] energy$/i.test(s) ? " energy" : "")).toLowerCase().replace(/^basic (?=\w+ energy$)/, "");
};
var books = /* @__PURE__ */ new WeakMap();
function book(cat) {
  let b = books.get(cat);
  if (!b) {
    b = { raw: /* @__PURE__ */ new Map(), keys: null };
    for (const r of cat.rows) {
      if (r[3]) continue;
      const k = rawOf(cat.game, r[1]), a = b.raw.get(k);
      if (a) a.push(r);
      else b.raw.set(k, [r]);
    }
    books.set(cat, b);
  }
  return b;
}
function byKey(key, cat) {
  const b = book(cat);
  if (!b.keys) {
    b.keys = /* @__PURE__ */ new Map();
    for (const [raw2, rows2] of b.raw) {
      const k = CODED.has(cat.game) && CODE.test(raw2) ? raw2 : plainName(raw2);
      b.keys.set(k, [...b.keys.get(k) || [], ...rows2]);
    }
  }
  if (b.keys.has(key) || cat.game !== "magic") return b.keys.get(key) || [];
  if (!b.fronts) {
    b.fronts = /* @__PURE__ */ new Map();
    for (const [raw2, rows2] of b.raw) {
      const [front, back] = raw2.split(/\s*\/{1,2}\s*/);
      if (back) {
        const k = plainName(front);
        b.fronts.set(k, [...b.fronts.get(k) || [], ...rows2]);
      }
    }
  }
  return b.fronts.get(key) || [];
}
var price = (r) => r[4] || r[6] || r[5] || 0;
var pageOf2 = (r, cat) => detectRowLang(r, cat.exp && cat.exp[r[2]] || "", inferExpLangs(cat)[String(r[2])] || "");
var west = (r, cat) => (cat.game !== "yugioh" || pageOf2(r, cat) !== "ALL") && ["EU", "EN", "ALL", "FR", "IT", "DE", "ES", "PT"].includes(pageOf2(r, cat));
var SHOW = /^WCD\b|world championship decks?|collectors.? edition|oversized|art series|jumbo/i;
var legal = (r, cat) => !SHOW.test(cat.exp && cat.exp[r[2]] || "");
var factOf = (facts, game, name) => {
  const f = facts && facts.cards && facts.cards[cardKey2(game, name)];
  return f ? { kind: facts.kinds[f[0]], colours: String(f[1] || "").split(/^[A-Z]+$/.test(f[1] || "") ? "" : "/").filter(Boolean), cost: f[2] ?? null, any: !!f[3] } : null;
};
var bare = (x) => String(x || "").replace(/^#/, "").split("/")[0].replace(/^([A-Za-z]*)0+(?=\d)/, "$1").toLowerCase();
function findCard({ name, set: set2 = "", number = "", total = 0, code = "" }, cat, { mine = /* @__PURE__ */ new Set(), lang: lang2 = "" } = {}) {
  let rows2 = code && CODED.has(cat.game) ? byKey(code, cat) : [], sure = true;
  if (!rows2.length) rows2 = byKey(plainName(name), cat);
  if (!rows2.length && / - |,/.test(name)) rows2 = byKey(plainName(name.split(/ - |,/)[0]), cat);
  if (!rows2.length) {
    const r = filterCatalog(cat, { q: [name, number].filter(Boolean).join(" "), kind: "single", limit: 40 });
    const near2 = r.rows.length ? r : filterCatalog(cat, { q: name, kind: "single", limit: 40 });
    rows2 = near2.rows;
    sure = false;
  }
  if (!rows2.length) return null;
  const narrow = (f) => {
    const l = rows2.filter(f);
    if (l.length) rows2 = l;
    return l.length > 0;
  };
  const basic = cat.game === "pokemon" && BASIC.test(plainName(name));
  if (basic) sure = true;
  if (set2 && !basic) {
    const s = normSearchText(set2), tight = s.replace(/ /g, "");
    const fits4 = narrow((r) => normSearchText(cat.expCode && cat.expCode[r[2]] || "").replace(/ /g, "") === tight) || narrow((r) => normSearchText(cat.exp && cat.exp[r[2]] || "") === s || normSearchText(cat.expIt && cat.expIt[r[2]] || "") === s) || narrow((r) => s.length > 4 && normSearchText(cat.exp && cat.exp[r[2]] || "").includes(s));
    if (!fits4) sure = false;
  }
  if (number && !basic && !(code && CODED.has(cat.game))) {
    if (!narrow((r) => bare(rowParts(r).number) === bare(number)) && rows2.some((r) => rowParts(r).number)) sure = false;
  }
  if (total && cat.expTotal) narrow((r) => cat.expTotal[r[2]] === total);
  const asia = ["JP", "ZH", "KO"].includes(lang2);
  narrow((r) => west(r, cat) === !asia || pageOf2(r, cat) === "ALL" && cat.game !== "yugioh");
  if (!set2) narrow((r) => legal(r, cat));
  if (basic || !set2 && !number) narrow((r) => mine.has(+r[0]));
  const normal = rows2.filter((r) => price(r) > 0);
  const row = (normal.length ? normal : rows2).reduce((a, r) => price(r) < price(a) ? r : a);
  return { row, sure, among: rows2.length, left: rows2 };
}

// robot/artists.js
import fs2 from "node:fs";
import path2 from "node:path";
import { gzipSync } from "node:zlib";

// robot/majors.js
import path from "node:path";

// robot/files.js
import fs from "node:fs";
import { gunzipSync as gunzipSync2 } from "node:zlib";
var pause = (ms) => new Promise((r) => setTimeout(r, ms));
var dayBefore = (today2, n) => new Date(Date.parse(today2) - n * 864e5).toISOString().slice(0, 10);
var packed = (file2) => {
  try {
    return JSON.parse(gunzipSync2(fs.readFileSync(file2)).toString());
  } catch {
    return null;
  }
};

// robot/majors.js
var UA = { "User-Agent": "sleeved-price-robot/1.0 (personal collection tracker)", Accept: "text/html" };
var ENTITY = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "\u2013", mdash: "\u2014", rsquo: "\u2019", lsquo: "\u2018", ldquo: "\u201C", rdquo: "\u201D", hellip: "\u2026" };
var plain4 = (s) => String(s || "").replace(/<[^>]+>/g, "").replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (x, d, h, w) => d ? String.fromCodePoint(+d) : h ? String.fromCodePoint(parseInt(h, 16)) : ENTITY[w] || x).replace(/[\s\u00a0]+/g, " ").trim();
var linesOf = (html) => String(html).replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, "").replace(/<br\s*\/?>|<\/(?:p|div|td|th|tr|li|h\d|figure|table)>/gi, "\n").split("\n").map(plain4).filter(Boolean);
var slug = (s) => String(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f’']/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
var attr = (tag, k) => plain4((new RegExp(`\\b${k}="([^"]*)"`).exec(tag) || [])[1]);
var TOP = 64;
var SITES = {
  pokemon: { base: "https://limitlesstcg.com", list: "/tournaments?time=3months&type=all&show=100", formats: /^standard$/, host: "Play! Pok\xE9mon" },
  onepiece: { base: "https://onepiece.limitlesstcg.com", list: "/tournaments?time=12months&show=100", formats: null, host: "Bandai" }
};
function limitlessEvents(html, site) {
  return [...String(html).matchAll(/<tr data-date="[\s\S]*?<\/tr>/g)].map(([tr]) => {
    const head = tr.slice(0, tr.indexOf(">"));
    return { id: (/\/tournaments\/(\d+)/.exec(tr) || [])[1], n: attr(head, "data-name"), d: attr(head, "data-date"), p: +attr(head, "data-players") || 0, c: attr(head, "data-country"), format: attr(head, "data-format") };
  }).filter((x) => x.id && /^\d{4}-\d\d-\d\d$/.test(x.d) && (!site.formats || site.formats.test(x.format)));
}
function limitlessLists(html, names = /* @__PURE__ */ new Map()) {
  const s = String(html), who = [...s.matchAll(/data-toggle data-target="decklist-(\d+)"[^>]*>([^<]*)</g)].map((m) => [m[1], plain4(m[2])]);
  return s.split(/<div class="decklist" /).slice(1).map((part) => {
    const head = part.slice(0, part.indexOf(">")), n = attr(head, "data-id"), [, said2 = ""] = who.find((x) => x[0] === n) || [], m = /^(\d+)(?:st|nd|rd|th)\s*(.*)$/.exec(said2) || [], at2 = +m[1] || +n;
    const text2 = part.slice(part.indexOf("data-text-decklist"), part.indexOf("data-image-decklist") > 0 ? part.indexOf("data-image-decklist") : void 0);
    const main2 = [...text2.matchAll(/<div class="decklist-card"([^>]*)>([\s\S]*?)<\/a>/g)].map(([, tag, inner]) => {
      const code = attr(tag, "data-id"), name = attr(tag, "data-name") || plain4((/class="card-name">([\s\S]*?)<\/span>/.exec(inner) || [])[1]), coded = /^([A-Z]+\d*)-(\w+)$/.exec(code);
      return { count: +attr(tag, "data-count") || +plain4((/class="card-count">([^<]*)</.exec(inner) || [])[1]) || 1, name, set: attr(tag, "data-set") || (coded ? coded[1] : ""), number: attr(tag, "data-number") || (coded ? coded[2] : "") };
    });
    const [player, country] = names.get(at2) || [];
    return { p: player || m[2] || "", c: country || "", at: at2, deck: attr(head, "data-title"), main: main2, side: [] };
  }).filter((r) => r.main.length);
}
var limitlessNames = (html) => new Map([...String(html).matchAll(/<tr([^>]*)>\s*<td>(\d+)<\/td>\s*<td>([\s\S]*?)<\/td>([\s\S]*?)<\/tr>/g)].map(([, tag, at2, who, rest]) => [+at2, [plain4(who), (/class="flag"[^>]*alt="([A-Z]{2})"/.exec(rest) || [])[1] || "", attr(tag, "data-deck"), (/\/([A-Z]+\d*-\d+)_/.exec(rest) || [])[1] || ""]]));
var RIOT = "https://playriftbound.com";
var NEWS = "/en-us/news/organizedplay/";
var riotLinks = (html) => [...new Set([...String(html).matchAll(/\/en-us\/news\/organizedplay\/([a-z0-9-]*(?:top-decks|best-decks|best-ofs)[a-z0-9-]*)/g)].map((m) => m[1]))];
var PART = /^(Legend|Champion|Main ?Deck|Battlefields?|Rune Pool|Runes?|Sideboard)\s*:?\s*(.*)$/i;
function riotRecap(html, id) {
  const l = linesOf(html), rows2 = [], field = [];
  let row = null, part = "";
  l.forEach((x, i) => {
    let m;
    if (/^Legend Rank/i.test(x)) {
      rows2.push(row = { p: l[i - 1] || "", at: 0, deck: "", main: [], side: [] });
      part = "";
    }
    if (m = /Overall Rank(?:ing)?\s*:?\s*#?(\d+)?/i.exec(x)) {
      if (row) row.at = +(m[1] || (/^#?(\d+)/.exec(l[i + 1] || "") || [])[1]) || 0;
      return;
    }
    if (!row && /^\d+$/.test(l[i + 1] || "") && l.slice(i + 2, i + 5).some((y) => /^\d+(?:\.\d+)?%$/.test(y)) && /^[A-Z][^%\d]{1,40}$/.test(x) && !/^Day \d|^Legend$/i.test(x)) {
      field.push([x, +l[i + 1]]);
      return;
    }
    if (!row) return;
    if ((m = PART.exec(x)) && !/^\d/.test(x) && !/^Legend Rank/i.test(x) && (!m[2] || /^\d/.test(m[2]))) {
      part = m[1].toLowerCase();
      x = m[2];
      if (!x) return;
    }
    if (!part || /^(?:Related Articles|Top 8|Best[- ]of)/i.test(x)) {
      if (part && !/^\d/.test(x)) {
        row = null;
        part = "";
      }
      return;
    }
    m = /^(\d{1,2})\s*x?\s+(.+)$/.exec(x);
    if (!m && !/^battlefield/.test(part)) return;
    const c = { count: m ? +m[1] : 1, name: m ? m[2] : x };
    if (part === "legend" && !row.deck) row.deck = c.name;
    (part === "sideboard" ? row.side : row.main).push(c);
  });
  const title = plain4((/<title[^>]*>([^<]*)/.exec(html) || [])[1] || id).replace(/\s*[-–|].*$/, ""), town2 = (/^(.*?)(?:[’']s?)? Top Decks$/i.exec(title) || /Best Decks out of (.+)$/i.exec(title) || [])[1], cup = (/^Best Ofs? for (?:the )?(.+)$/i.exec(title) || [])[1];
  return { id, u: RIOT + NEWS + id + "/", n: town2 ? `Regional Qualifier ${town2}` : cup || title, d: (/"datePublished"\s*:\s*"(\d{4}-\d\d-\d\d)/.exec(html) || [])[1] || "", p: field.reduce((a, [, n]) => a + n, 0), h: "Riot Games", field, rows: rows2.filter((r, i) => r.deck && r.main.length > 10 && rows2.findIndex((x) => x.p === r.p && x.deck === r.deck) === i) };
}
var DISNEY = "https://disneylorcana.com";
var lorcanaLinks = (html) => [...new Set([...String(html).matchAll(/https:\/\/disneylorcana\.com\/en\/news\/(20\d\d\/\d\d\/[a-z0-9-]*recap[a-z0-9-]*)/g)].map((m) => m[1]))];
var INK = "(Amber|Amethyst|Emerald|Ruby|Sapphire|Steel)";
var PAIR = new RegExp(`${INK}\\s*[/-]\\s*${INK}`, "i");
var pairOf = (s) => {
  const m = PAIR.exec(s || "");
  return m ? [m[1], m[2]].map((x) => x[0].toUpperCase() + x.slice(1).toLowerCase()).sort().join(" & ") : "";
};
function lorcanaRecap(html, id) {
  const l = linesOf(html), rows2 = [], share = [];
  let top = false, said2 = "", cur = null, all = false;
  const done = () => {
    if (cur && cur.main.length >= 12 && !/sealed|infinity/i.test(cur.said) && (top || /core constructed/i.test(cur.said))) {
      const bits = cur.said.replace(/^\d+\.\s*/, "").split(/\s+[–—-]\s+/).map((x) => x.trim()), first2 = /^(\d+)\./.exec(cur.said), place = bits.map((x) => (/^(\d+)(?:st|nd|rd|th)$/.exec(x) || [])[1]).find(Boolean);
      const player = bits.find((x) => !PAIR.test(x) && !/^\d+(?:st|nd|rd|th)$|constructed/i.test(x));
      if (player) rows2.push({ p: player, at: +(first2 && first2[1]) || +place || rows2.length + 1, deck: pairOf(cur.said), main: cur.main, side: [] });
    }
    cur = null;
  };
  for (const x of l) {
    const m = /^([1-9])\s+(\S.*)$/.exec(x);
    if (m && x.length < 90) {
      cur ||= { said: said2, main: [] };
      cur.main.push({ count: +m[1], name: m[2].replace(/\s*[–—]\s*/g, " - ") });
      continue;
    }
    done();
    if (/^top 8\b/i.test(x) && x.length < 40) top = all = true;
    else if (/^the top 8 decklists/i.test(x)) top = all = true;
    const f = new RegExp(`^${INK}/${INK}\\s+([\\d.]+)%$`, "i").exec(x);
    if (f) share.push([pairOf(x), +f[3]]);
    said2 = x;
  }
  done();
  const text2 = l.join(" "), p = Math.max(0, ...[...text2.matchAll(/(\d[\d,.]{1,6})\+?\s+(?:players|illumineers)\b/gi)].slice(0, 3).map((m) => +m[1].replace(/\D/g, "")).filter((n) => n >= 16 && n < 2e4));
  const title = plain4((/<title[^>]*>([^<]*)/.exec(html) || [])[1] || id).split(/\s+[–|]\s+/)[0].replace(/\s*recap$/i, "");
  return { id, u: `${DISNEY}/en/news/${id}/`, n: /[a-z]/.test(title) ? title : title.replace(/\b([A-Z])([A-Z]{3,})\b/g, (_, a, b) => a + b.toLowerCase()), d: (/datePublished":"(\d{4}-\d\d-\d\d)/.exec(html) || [])[1] || "", p, h: "Ravensburger", field: p && share.length >= 6 ? share.map(([k, n]) => [k, Math.max(1, Math.round(p * n / 100))]) : [], rows: all || rows2.length ? rows2 : [] };
}
async function pageOf3(url, { get: get3 = fetch, lists = 0 } = {}) {
  const r = await get3(url, { headers: UA, signal: AbortSignal.timeout(6e4) });
  if (!r.ok) throw new Error(`${r.status} for ${url}`);
  if (!lists || !r.body || !r.body.getReader) return r.text();
  const read = r.body.getReader(), dec2 = new TextDecoder();
  let s = "", seen = 0, from = 0;
  for (; ; ) {
    const { value, done } = await read.read();
    if (done) return s;
    s += dec2.decode(value, { stream: true });
    for (let i; (i = s.indexOf('<div class="decklist" ', from)) >= 0; from = i + 10) if (++seen > lists) {
      read.cancel().catch(() => {
      });
      return s.slice(0, i);
    }
  }
}
var DAYS = { pokemon: 90, onepiece: 60, riftbound: 130, lorcana: 130 };
var NEW = 14;
async function readMajors({ games, before: before2, hist, today: today2, log: log2 = console.log, get: get3, wait = 1e3 }) {
  const out = {};
  await Promise.all(games.filter((g) => DAYS[g]).map(async (game) => {
    const old = before2(`majors-log-${game}.json.gz`) || packed(path.join(hist, `majors-seed-${game}.json.gz`)) || { ev: [] }, seen = old.seen || [], known = /* @__PURE__ */ new Set([...seen, ...old.ev.map((e) => e.id)]), fresh = [];
    out[game] = { old: old.ev, fresh, seen };
    try {
      const site = SITES[game], page = (u, lists) => pageOf3(u, { get: get3, lists });
      if (site) {
        const all = limitlessEvents(await page(site.base + site.list), site).filter((x) => x.d <= dayBefore(today2, 1)), newest = all.map((x) => x.d).sort().pop();
        const todo = all.filter((x) => !known.has(x.id) && x.d >= dayBefore(newest, DAYS[game])).sort((a, b) => b.d.localeCompare(a.d) || b.p - a.p).slice(0, NEW);
        for (const x of todo) {
          await pause(wait);
          const u = `${site.base}/tournaments/${x.id}`, names = limitlessNames(await page(u));
          await pause(wait);
          const rows2 = limitlessLists(await page(`${u}/decklists`, TOP), names).slice(0, TOP), listed = new Set(rows2.map((r) => r.at));
          if (rows2.length < 8) continue;
          for (const [at2, [p, c, deck, lead]] of names) if (!listed.has(at2) && at2 <= 512) rows2.push({ p, c, at: at2, deck, lead, main: [], side: [] });
          fresh.push({ id: x.id, u, n: x.n, d: x.d, p: x.p, c: x.c, h: site.host, field: [], rows: rows2 });
        }
      } else {
        const riot = game === "riftbound", links = riot ? riotLinks(await page(RIOT + NEWS)) : lorcanaLinks(await page(`${DISNEY}/en/?s=recap`));
        for (const id of links.filter((x) => !known.has(x)).slice(0, NEW)) {
          await pause(wait);
          const e = riot ? riotRecap(await page(RIOT + NEWS + id + "/"), id) : lorcanaRecap(await page(`${DISNEY}/en/news/${id}/`), id);
          if (e.d >= dayBefore(today2, DAYS[game] * 2) && e.rows.length) fresh.push(e);
          else if (e.d && e.d < dayBefore(today2, 10)) seen.push(id);
        }
      }
    } catch (e) {
      log2(`${game}: big tournaments:`, e.message);
    }
  }));
  return out;
}
var first = (s) => slug(String(s).split(",")[0]);
function digestMajor(raw2, find, cat, facts) {
  const decks = [], at2 = /* @__PURE__ */ new Map(), who = [], lists = [], sides = [], game = cat.game;
  const deckAt = (id, name) => {
    if (!id) return -1;
    if (!at2.has(id)) at2.set(id, decks.push([id, name]) - 1);
    return at2.get(id);
  };
  const part = (l) => l.flatMap((c) => [find(c) || String(c.name).slice(0, 60), c.count]);
  const leadName = (code) => {
    const row = code && cat.rows.find((r) => !r[3] && r[1].includes(code));
    return row ? row[1].replace(/\s*[([].*$/, "") : code;
  };
  const legends = raw2.rows.map((r) => r.deck).filter(Boolean);
  const legend = (n) => {
    const l = [...new Set(legends.filter((x) => first(x) === first(n)))], short = (/,\s*([A-Z]{2,3})$/.exec(n) || [])[1];
    return (short ? l.find((x) => String(x).split(",")[1].trim().split(/\s+/).map((w) => w[0]).join("").toUpperCase() === short) : l.find((x, _, a) => a.length === 1 || !legendsWithShort(raw2.field, x))) || n;
  };
  for (const [d, n] of raw2.field || []) {
    const full = game === "riftbound" ? legend(d) : d;
    deckAt(slug(full), full);
    raw2.count = (raw2.count || /* @__PURE__ */ new Map()).set(slug(full), n);
  }
  for (const r of raw2.rows) {
    const cards = part(r.main), missing = cards.filter((x) => typeof x === "string").length, li = cards.length && missing <= 3 ? lists.push(cards) - 1 : -1;
    if (li >= 0) sides[li] = part(r.side || []);
    let id = r.deck ? slug(r.deck) : "", title = r.deck || "";
    if (game === "onepiece" && !r.main.length) {
      id = r.lead || "";
      title = leadName(id);
    } else if (game === "onepiece") {
      const lead = r.main.find((c) => c.count === 1 && (factOf(facts, game, `${c.name} (${c.set}-${c.number})`) || {}).kind === "leader") || r.main[0];
      id = `${lead.set}-${lead.number}`;
      title = String(lead.name).replace(/\s*\([A-Z0-9-]+\)\s*$/, "");
    }
    if (game === "lorcana" && !id && li >= 0) {
      title = inksOf(cards, cat, facts);
      id = slug(title);
    }
    who.push([String(r.p || "").slice(0, 30), r.c || "", deckAt(id, title), r.at, li]);
  }
  return { id: raw2.id, u: raw2.u, n: raw2.n.slice(0, 70), d: raw2.d, p: raw2.p, o: 0, c: raw2.c || "", h: raw2.h, decks: decks.map(([id, n]) => [id, n]), who, lists, sides, m: [], ...raw2.count ? { field: [...raw2.count].map(([id, n]) => [at2.get(id), n]) } : {}, ...game === "riftbound" ? { one: 1 } : {} };
}
var legendsWithShort = (field, full) => (field || []).some(([n]) => {
  const s = (/,\s*([A-Z]{2,3})$/.exec(n) || [])[1];
  return s && first(n) === first(full) && String(full).split(",")[1].trim().split(/\s+/).map((w) => w[0]).join("").toUpperCase() === s;
});
function inksOf(cards, cat, facts) {
  const n = {};
  for (let i = 0; i < cards.length; i += 2) {
    const row = cat.byId.get(cards[i]), f = row && factOf(facts, cat.game, row[1]);
    if (f && f.colours.length === 1) n[f.colours[0]] = (n[f.colours[0]] || 0) + cards[i + 1];
  }
  return Object.entries(n).sort((a, b) => b[1] - a[1]).slice(0, 2).map((x) => x[0]).sort().join(" & ");
}

// robot/artists.js
var UA2 = { "User-Agent": "sleeved-price-robot/1.0 (personal collection tracker)" };
var SITES2 = {
  onepiece: { base: "https://onepiece.limitlesstcg.com", cards: "/cards" },
  pokemon: { base: "https://limitlesstcg.com", cards: "/cards/jp" }
};
var GALLERY = "https://riftbound.leagueoflegends.com/en-us/card-gallery/";
var load = async (url, get3 = fetch) => {
  const r = await get3(url, { headers: UA2, signal: AbortSignal.timeout(3e4) });
  if (!r.ok) throw new Error(`${r.status} for ${url}`);
  return r.text();
};
function printsOn(html, game) {
  const rows2 = String(html).match(/<tr data-hover="[\s\S]*?<\/tr>/g) || [];
  return rows2.map((r) => {
    if (game === "onepiece") {
      const code = /\/([A-Z]+\d*-\w+?)_(?:EN|JP)\b/.exec(r), us = /product%2F(\d+)/.exec(r);
      return code ? `${code[1]}=${us ? us[1] : ""}` : "";
    }
    const m = /href="\/cards\/jp\/([^"/]+)\/([^"/]+)">([^<]*)<\/a><\/td>\s*<td><a [^>]*>([^<]*)</.exec(r);
    return m ? `${m[1].toLowerCase()}/${m[2].toLowerCase()}=${plain4(m[4]).replace(/[=|]/g, " ")}` : "";
  }).filter(Boolean);
}
function galleryOf(html) {
  const json = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(html), out = [];
  const walk = (o) => {
    if (Array.isArray(o)) o.forEach(walk);
    else if (o && typeof o === "object") {
      if (o.illustrator && o.publicCode) out.push([o.publicCode, plain4(o.name), (o.illustrator.values || []).map((v) => plain4(v.label)).filter(Boolean)]);
      else Object.values(o).forEach(walk);
    }
  };
  if (json) walk(JSON.parse(json[1]));
  return out;
}
function readArtists({ games, before: before2, hist, out, today: today2, log: log2 = console.log, get: get3, wait = 1200, most = 0 }) {
  const one = async (game) => {
    const site = SITES2[game], old = before2(`artists-log-${game}.json.gz`) || packed(path2.join(hist, `artists-seed-${game}.json.gz`)) || { by: {} }, by = old.by;
    try {
      const names = JSON.parse(await load(`${site.base}/api/cards/artists`, get3)).map(String).filter((n) => n && n.length < 60), day2 = (n) => by[n] ? by[n][0] : "";
      const todo = names.filter((n) => day2(n) < dayBefore(today2, 3)).sort((a, b) => day2(a).localeCompare(day2(b))).slice(0, most || (names.filter(day2).length < names.length * 0.9 ? 110 : 30));
      for (const n of todo) {
        await pause(wait);
        const found = printsOn(await load(`${site.base}${site.cards}?q=${encodeURIComponent(`!artist:"${n.replace(/"/g, "")}"`)}&display=list&show=all`, get3), game);
        by[n] = [today2, found.length || !by[n] ? found : by[n][1]];
      }
    } catch (e) {
      log2(`${game}: artists:`, e.message);
    }
    if (Object.keys(by).length && out) fs2.writeFileSync(path2.join(out, `artists-log-${game}.json.gz`), gzipSync(JSON.stringify({ how: 1, by })));
    return by;
  };
  const gallery = async () => {
    try {
      return galleryOf(await load(GALLERY, get3));
    } catch (e) {
      log2("riftbound: card gallery:", e.message);
      return [];
    }
  };
  return Object.fromEntries(games.filter((g) => SITES2[g] || g === "riftbound").map((g) => [g, g === "riftbound" ? gallery() : one(g)]));
}
var numberOf = (r) => ((/\(#([\w-]+)/.exec(r[1]) || [])[1] || "").replace(/^0+(?=\d)/, "").toLowerCase();
function signOnePiece(facts, by, rows2, { expCode = {} } = {}) {
  const code = /* @__PURE__ */ new Map(), us = /* @__PURE__ */ new Map();
  for (const [artist, [, prints]] of Object.entries(by)) for (const p of prints) {
    const [c, id] = p.split("=");
    code.set(c, artist);
    if (id) us.set(id, artist);
  }
  const printOf = (s) => {
    const m = /([A-Z]+\d*-\d+)(_p\d+)?/.exec(s);
    return m ? m[1] + (m[2] || "") : "";
  }, plainOnes = /* @__PURE__ */ new Map();
  const normal = (r) => {
    const m = /^[^()]*\(([A-Z]+\d*)-(\d+)\)\s*$/.exec(r[1]), own = m && String(expCode[r[2]] || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    return own && own === m[1] ? `${r[2]}|${m[1]}-${m[2]}` : "";
  };
  for (const r of rows2) {
    const k = r[3] ? "" : normal(r);
    if (k) plainOnes.set(k, (plainOnes.get(k) || 0) + 1);
  }
  for (const r of rows2) {
    if (r[3] || facts.signed.has(+r[0])) continue;
    const m = /^([34]):(.+)/.exec(r[7] || ""), k = normal(r), a = m && (m[1] === "3" ? us.get(m[2]) : code.get(printOf(m[2]))) || k && plainOnes.get(k) === 1 && code.get(k.split("|")[1]);
    if (a) facts.drew(a, r[0]);
  }
}
function agree(pairs) {
  const top = (side) => {
    const m = /* @__PURE__ */ new Map();
    for (const p of pairs) {
      const k = p[side], o = p[1 - side];
      if (!m.has(k)) m.set(k, /* @__PURE__ */ new Map());
      const n = m.get(k);
      if (!n.has(o)) n.set(o, /* @__PURE__ */ new Set());
      n.get(o).add(p.set);
    }
    return m;
  };
  const en = top(0), jp = top(1), sure = /* @__PURE__ */ new Set();
  const best = (m, k) => [...m.get(k)].reduce((a, b) => b[1].size > a[1].size ? b : a);
  const says = (p) => {
    const [a, sa] = best(en, p[0]), [b, sb] = best(jp, p[1]);
    if (a === p[1] && b === p[0] && sa.size > 1) return 1;
    return a !== p[1] && sa.size > 1 || b !== p[0] && sb.size > 1 ? -1 : 0;
  };
  const sets = /* @__PURE__ */ new Map();
  for (const p of pairs) {
    const s = sets.get(p.set) || sets.set(p.set, []).get(p.set);
    s.push([p, says(p)]);
  }
  for (const list2 of sets.values()) {
    const yes2 = list2.filter((x) => x[1] > 0).length, no = list2.filter((x) => x[1] < 0).length;
    if (yes2 >= 5 && no <= (yes2 + no) * 0.1) {
      for (const [p, s] of list2) if (s >= 0) sure.add(p);
    }
  }
  return sure;
}
var nameEn = (r) => String(r[1]).replace(/\s*[([].*$/, "").toLowerCase().trim();
function signPokemon(facts, by, rows2, { expCode = {}, expLang = {} }) {
  const at2 = /* @__PURE__ */ new Map(), pairs = [];
  for (const [artist, [, prints]] of Object.entries(by)) for (const p of prints) {
    const i = p.indexOf("="), k = p.slice(0, i);
    at2.set(k, at2.has(k) && at2.get(k)[0] !== artist ? null : [artist, p.slice(i + 1)]);
  }
  for (const r of rows2) {
    if (r[3] || (expLang[r[2]] || "EU") === "EU") continue;
    const n = numberOf(r), hit = n && expCode[r[2]] && at2.get(`${String(expCode[r[2]]).toLowerCase()}/${n}`);
    if (hit) pairs.push(Object.assign([nameEn(r), hit[1]], { set: r[2], row: r, artist: hit[0] }));
  }
  const sure = agree(pairs);
  for (const p of sure) if (!facts.signed.has(+p.row[0])) facts.drew(p.artist, p.row[0]);
  return { pairs, sure };
}
function signRiftbound(facts, cards, rows2, { expCode = {} }) {
  const at2 = /* @__PURE__ */ new Map();
  for (const [code, name, artists] of cards) {
    const m = /^([A-Z]+)-0*([\w*]+)/i.exec(code);
    if (m) at2.set(`${m[1]}/${m[2]}`.toLowerCase().replace(/\*$/, "s"), [cardKey2("riftbound", name), artists]);
  }
  for (const r of rows2) {
    if (r[3] || facts.signed.has(+r[0])) continue;
    const n = numberOf(r), hit = n && expCode[r[2]] && at2.get(`${expCode[r[2]]}/${n}`.toLowerCase());
    const k = cardKey2("riftbound", r[1]);
    if (hit && (k.startsWith(hit[0]) || k.endsWith(` ${hit[0]}`))) for (const a of hit[1]) facts.drew(a, r[0]);
  }
}

// robot/facts.js
var HEADERS2 = { "User-Agent": "sleeved-price-robot/1.0 (personal collection tracker)", Accept: "application/json" };
var COLOUR = { fire: "R", water: "W", grass: "G", lightning: "L", psychic: "P", fighting: "F", darkness: "D", metal: "M", fairy: "Y", dragon: "N", colorless: "C" };
var ANY = /any number of (?:this card|cards named)|as many copies of this card/i;
var Facts = class {
  constructor(game) {
    this.game = game;
    this.kinds = [];
    this.cards = {};
    this.artists = /* @__PURE__ */ new Map();
    this.names = /* @__PURE__ */ new Map();
    this.places = /* @__PURE__ */ new Map();
    this.signed = /* @__PURE__ */ new Set();
    this.alias = {};
  }
  // Who drew number 36 of a set, for the pages whose own number nobody links to a card.
  place(set2, num2, name, artist) {
    if (artist && num2) this.places.set(`${set2}|${String(num2).replace(/^0+/, "").toLowerCase()}`, [cardKey2(this.game, name), artist]);
  }
  add(name, kind, colours2 = "", cost = null, any = false) {
    const key = cardKey2(this.game, name), what = String(kind || "").toLowerCase().trim();
    if (!key || !what || this.cards[key]) return;
    let k = this.kinds.indexOf(what);
    if (k < 0) k = this.kinds.push(what) - 1;
    const c = cost == null || cost === "" || !Number.isFinite(+cost) ? null : +cost;
    this.cards[key] = any ? [k, colours2, c, 1] : c != null ? [k, colours2, c] : colours2 ? [k, colours2] : [k];
  }
  drew(artist, id) {
    const name = String(artist || "").replace(/\s+/g, " ").trim();
    if (!name || name.length > 60 || /^(?:n\/a|none|unknown|-)$/i.test(name)) return;
    if (!this.artists.has(name)) this.artists.set(name, /* @__PURE__ */ new Set());
    this.artists.get(name).add(+id);
    this.signed.add(+id);
  }
};
var colours = (s) => [...new Set(String(s || "").split(/[;/,&]+|\s+and\s+/).map((x) => x.trim()).filter((x) => x && !/^(?:none|colorless|multicolou?r|n\/a|-)$/i.test(x)))].sort().join("/");
var extOf = (c) => Object.fromEntries((c.extendedData || []).map((e) => [e.name, String(e.value)]));
var yugioh = (k) => /token/i.test(k) ? "token" : /monster/i.test(k) ? /fusion|synchro|xyz|link/i.test(k) ? "extra monster" : "monster" : /spell/i.test(k) ? "spell" : /trap/i.test(k) ? "trap" : k ? "other" : "";
var riftKind = (k) => /token/i.test(k) ? "token" : (/legend|battlefield|rune|champion unit|unit|spell|gear/i.exec(k || "") || [""])[0];
var fromUs = {
  onepiece: (e) => [e.CardType, colours(e.Color), e.Cost],
  dragonball: (e) => [/^z-/i.test(e.CardType || "") ? "z card" : e.CardType, colours(e.Color), e.Cost ?? parseInt(e["EnergyColor Cost"], 10)],
  lorcana: (e) => [e.CardType, colours(e.InkType), e["Cost Ink"]],
  yugioh: (e) => [yugioh(e["Card Type"]), "", null],
  riftbound: (e) => [riftKind(e["Card Type"]), colours(e.Domain), e["Energy Cost"]],
  cyberpunk: (e) => [e.CardType, colours(e.Color), e.Cost]
};
function readUs(facts, items) {
  const read = fromUs[facts.game];
  for (const c of items || []) {
    const e = extOf(c), r = read && read(e);
    if (!r || !r[0]) continue;
    const name = ["onepiece", "dragonball"].includes(facts.game) && e.Number ? `${c.name} (${e.Number.trim()})` : c.name;
    facts.add(name, r[0], r[1], r[2], ANY.test(e.Description || ""));
    if (name !== c.name) facts.names.set(plainName(c.name), cardKey2(facts.game, name));
  }
}
function readPokemon(facts, { name, category, types = [], sub = "" }) {
  const cat = String(category || "").toLowerCase(), s = String(sub || "").toLowerCase();
  const kind = /pok/.test(cat) ? "pokemon" : /energy/.test(cat) ? /special/.test(s) || !/^(?:basic )?(?:grass|fire|water|lightning|psychic|fighting|darkness|metal|fairy) energy$/i.test(String(name).trim()) ? "special energy" : "basic energy" : /supporter/.test(s) ? "supporter" : /stadium/.test(s) ? "stadium" : /tool/.test(s) ? "tool" : "item";
  facts.add(name, kind, [...new Set(types.map((x) => COLOUR[String(x).toLowerCase()] || "").filter(Boolean))].join(""), null, kind === "basic energy");
}
var MAGIC = ["creature", "planeswalker", "battle", "instant", "sorcery", "artifact", "enchantment"];
function readMagic(facts, c) {
  if (c.lang === "en" && c.printed_name && c.printed_name !== c.name) facts.alias[plainName(c.printed_name)] = c.name;
  if (["token", "double_faced_token", "emblem", "art_series", "memorabilia"].includes(c.layout) || c.set_type === "token") {
    if (c.cardmarket_id) facts.drew(c.artist, c.cardmarket_id);
    return;
  }
  const type = String(c.type_line || "").split("//")[0].toLowerCase();
  const kind = /\bland\b/.test(type) ? /\bbasic\b/.test(type) ? "basic land" : "land" : MAGIC.find((k) => type.includes(k)) || "";
  const text2 = c.oracle_text || (c.card_faces || []).map((f) => f.oracle_text || "").join(" ");
  if (kind) for (const name of /* @__PURE__ */ new Set([c.name, String(c.name).split(" // ")[0]])) facts.add(name, kind, (c.color_identity || []).join(""), c.cmc, kind === "basic land" || ANY.test(text2));
  if (c.cardmarket_id) facts.drew(c.artist, c.cardmarket_id);
}
var load2 = async (url, ms = 6e4) => {
  const r = await fetch(url, { headers: HEADERS2, signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`${r.status} for ${url}`);
  return r.json();
};
var byPicture = (rows2) => {
  const m = /* @__PURE__ */ new Map();
  for (const r of rows2) {
    const x = /^3:(\d+)$/.exec(r[7] || "");
    if (x) {
      if (!m.has(+x[1])) m.set(+x[1], []);
      m.get(+x[1]).push(r[0]);
    }
  }
  return m;
};
function readLorcana(facts, json, rows2) {
  const pics = byPicture(rows2), here = new Set(rows2.map((r) => +r[0]));
  for (const c of json && json.cards || []) {
    const l = c.externalLinks || {}, ids = new Set([+l.cardmarketId, ...pics.get(+l.tcgPlayerId) || []].filter((id) => here.has(id)));
    for (const id of ids) for (const a of c.artists || []) facts.drew(a, id);
  }
}
async function riftbound(facts, rows2) {
  const pics = byPicture(rows2);
  for (let page = 1, pages2 = 1; page <= pages2 && page <= 60; page++) {
    const j = await load2(`https://api.riftcodex.com/cards?page=${page}&size=100`, 2e4);
    pages2 = Math.min(60, +j.pages || 1);
    for (const c of j.items || []) for (const id of pics.get(+c.tcgplayer_id) || []) facts.drew(c.media && c.media.artist, id);
  }
}
async function saveFacts(facts, { rows: rows2, tcgcsvBase, getJson: getJson2, before: before2, out, today: today2, expCode = {}, expLang = {}, drawn = null, log: log2 = console.log }) {
  const { game } = facts;
  if (fromUs[game]) {
    for (const cat of WEST_CATS[game] || []) {
      const { byGroup } = await fetchTcgcsvCategory(tcgcsvBase, cat, getJson2);
      for (const items of byGroup.values()) readUs(facts, items);
    }
  }
  for (const r of rows2) {
    const k = r[3] ? "" : cardKey2(game, r[1]), to = k && !facts.cards[k] && facts.names.get(plainName(r[1]));
    if (to && facts.cards[to]) facts.cards[k] = facts.cards[to];
  }
  for (const r of rows2) {
    if (r[3] || facts.signed.has(+r[0])) continue;
    const n2 = (/\(#([\w-]+)/.exec(r[1]) || [])[1], at2 = n2 && facts.places.get(`${r[2]}|${n2.replace(/^0+/, "").toLowerCase()}`);
    if (at2 && at2[0] === cardKey2(game, r[1])) facts.drew(at2[1], r[0]);
  }
  try {
    if (game === "lorcana") readLorcana(facts, await load2("https://lorcanajson.org/files/current/en/allCards.json"), rows2);
    const by = await drawn;
    if (by && game === "onepiece") signOnePiece(facts, by, rows2, { expCode });
    if (by && game === "pokemon") signPokemon(facts, by, rows2, { expCode, expLang });
    if (by && game === "riftbound") signRiftbound(facts, by, rows2, { expCode });
    if (game === "riftbound") await riftbound(facts, rows2).catch((e) => log2(`riftbound: card facts from riftcodex skipped: ${e.message}`));
  } catch (e) {
    log2(`${game}: no artists tonight:`, e.message);
  }
  const save = (file2, made, n2) => {
    const was = before2(file2), old = was && (was.cards ? Object.keys(was.cards).length : (was.a || []).length);
    if (!n2 && !old) return;
    const fine = n2 >= (old || 0) * 0.8;
    if (!fine) log2(`${game}: only ${n2} in ${file2} tonight, so the ${old} of ${was.updated} stay`);
    fs3.writeFileSync(path3.join(out, file2), JSON.stringify(fine ? made : was));
  };
  const n = Object.keys(facts.cards).length, a = [...facts.artists].map(([name, ids]) => [name, [...ids].sort((x, y) => y - x)]).sort((x, y) => y[1].length - x[1].length);
  save(`facts-${game}.json`, { game, updated: today2, kinds: facts.kinds, cards: facts.cards, ...Object.keys(facts.alias).length ? { alias: facts.alias } : {} }, n);
  save(`artists-${game}.json`, { game, updated: today2, a }, a.length);
  log2(`${game}: ${n} cards ready for decks, ${a.length} artists, ${facts.signed.size} of ${rows2.filter((r) => !r[3]).length} cards signed`);
}

// robot/enrich.js
var KNOWN_PKM_EXP = {
  5834: "Southeast Asia Promos"
};
var norm = (s) => decodeHtml(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[\u2018\u2019'`]/g, "").replace(/[-–—]/g, " ").replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
var stripNestedName = (txt) => txt.replace(/name\s*:\s*\{[\s\S]*?\}/g, "");
function extractLangName(block, lang2) {
  if (!block) return "";
  const re = new RegExp(`\\b${lang2}\\s*:\\s*(?:"((?:\\\\.|[^"\\\\])*)"|'((?:\\\\.|[^'\\\\])*)')`);
  const m = block.match(re);
  if (!m) return "";
  return (m[1] ?? m[2] ?? "").replace(/\\(['"\\])/g, "$1").trim();
}
function cleanExpLabels(exp) {
  for (const k of Object.keys(exp)) {
    exp[k] = String(exp[k]).replace(/\s+Booster$/i, "").trim();
  }
}
function parseCmName(raw2) {
  const traits = [];
  const br = /\[([^\]]+)\]/g;
  let m;
  while ((m = br.exec(raw2)) !== null) {
    const inside = m[1].trim();
    if (inside.includes("|") || inside.length > 3) {
      for (const p of inside.split("|")) {
        const tr = norm(p);
        if (tr) traits.push(tr);
      }
    }
  }
  const base = norm(
    raw2.replace(/\[[^\]]*\]|\([^)]*\)/g, " ").replace(/\bLv\.\s*(\d+|X)\b/gi, (_, lv) => lv.toUpperCase() === "X" ? " lv x" : " ").replace(/\b(PSA|BGS|CGC|SGC)\s*\d+(\.\d)?\b/gi, " ")
  );
  return { base, traits };
}
function traitMatch(card, wantTraits) {
  if (!wantTraits.length || !card.traits.length) return true;
  let hits = 0;
  for (const wt of wantTraits) {
    if (card.traits.some((ct) => ct === wt || ct.includes(wt) || wt.includes(ct))) hits++;
  }
  return hits === wantTraits.length;
}
function insertTag(rawName, localId, tag) {
  if (!tag) return rawName;
  const escapedId = localId ? localId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : "";
  const hasNum = escapedId && new RegExp(`(?:#|\\b)${escapedId}(?:/|\\b)`).test(rawName);
  const fullTag = [hasNum ? "" : `#${localId}`, tag].filter(Boolean).join(" \xB7 ");
  if (!fullTag) return rawName;
  const brIdx = rawName.indexOf("[");
  if (brIdx > 0) return `${rawName.slice(0, brIdx).trim()} (${fullTag}) ${rawName.slice(brIdx)}`.trim();
  return `${rawName} (${fullTag})`;
}
async function fetchBuffer(url) {
  const res = await fetch(url, {
    headers: { "User-Agent": "sleeved-price-robot/1.0 (personal collection tracker)" },
    signal: AbortSignal.timeout(45e3)
  });
  if (!res.ok) throw new Error(`${res.status} for ${url}`);
  return Buffer.from(await res.arrayBuffer());
}
function parseTarGz(buf, accept) {
  const tar = zlib.gunzipSync(buf);
  const files = /* @__PURE__ */ new Map();
  let off = 0;
  let nextPath = null;
  while (off + 512 <= tar.length) {
    const hdr = tar.subarray(off, off + 512);
    if (hdr[0] === 0) break;
    const rawName = hdr.subarray(0, 100).toString("utf8").replace(/\0.*$/, "");
    const prefix = hdr.subarray(345, 500).toString("utf8").replace(/\0.*$/, "");
    const rawSize = hdr.subarray(124, 136).toString("utf8").replace(/\0.*$/, "").trim();
    const size = parseInt(rawSize || "0", 8) || 0;
    const type = String.fromCharCode(hdr[156]);
    off += 512;
    const body = tar.subarray(off, off + size);
    off += Math.ceil(size / 512) * 512;
    if (type === "x") {
      const m = body.toString("utf8").match(/^\d+ path=(.+)$/m);
      if (m) nextPath = m[1];
      continue;
    }
    const pathStr = (nextPath || (prefix ? `${prefix}/${rawName}` : rawName)).replace(/^[^/]+\//, "");
    nextPath = null;
    if ((type === "0" || type === "\0") && size > 0 && (!accept || accept(pathStr))) {
      files.set(pathStr, body.toString("utf8"));
    }
  }
  return files;
}
var categoryCache = /* @__PURE__ */ new Map();
function fetchTcgcsvCategory(baseUrl, catId, getJson2) {
  const k = `${baseUrl}/${catId}`;
  if (!categoryCache.has(k)) categoryCache.set(k, loadTcgcsvCategory(baseUrl, catId, getJson2));
  return categoryCache.get(k);
}
async function loadTcgcsvCategory(baseUrl, catId, getJson2) {
  const groupsRes = await getJson2(`${baseUrl}/${catId}/groups`, true);
  const groups = groupsRes && Array.isArray(groupsRes.results) ? groupsRes.results : [];
  const byGroup = /* @__PURE__ */ new Map();
  const conc = 12;
  for (let i = 0; i < groups.length; i += conc) {
    const batch = groups.slice(i, i + conc);
    const itemsList = await Promise.all(
      batch.map((g) => getJson2(`${baseUrl}/${catId}/${g.groupId}/products`, true).then((j) => ({ g, items: j && Array.isArray(j.results) ? j.results : [] })).catch(() => ({ g, items: [] })))
    );
    for (const { g, items } of itemsList) byGroup.set(g.groupId, items);
  }
  return { groups, byGroup };
}
var REF_CATS = {
  pokemon: [[3, "EU"], [85, "JP"]],
  onepiece: [[68, "EU"]],
  riftbound: [[89, "EU"]],
  dragonball: [[80, "EU"], [27, "EU"]],
  lorcana: [[71, "EU"]],
  cyberpunk: [[92, "EU"]],
  magic: [[1, "EU"]],
  yugioh: [[2, "EU"]]
};
var WEST_CATS = Object.fromEntries(Object.entries(REF_CATS).map(([g, l]) => [g, l.filter((x) => x[1] === "EU").map((x) => x[0])]));
async function usCards(game, { tcgcsvBase, getJson: getJson2 }) {
  const out = /* @__PURE__ */ new Map();
  for (const [cat] of REF_CATS[game] || []) {
    const { byGroup } = await fetchTcgcsvCategory(tcgcsvBase, cat, getJson2);
    for (const items of byGroup.values()) for (const c of items) {
      const n = (c.extendedData || []).find((e) => e.name === "Number");
      out.set(+c.productId, { name: decodeHtml(c.name || ""), number: n ? String(n.value).trim() : "", seen: !!c.imageUrl && c.imageCount !== 0 });
    }
  }
  return out;
}
async function boxLists(game, { tcgcsvBase, getJson: getJson2 }) {
  const load4 = async (lang2) => {
    const groups = [], byGroup = /* @__PURE__ */ new Map();
    for (const [cat, l] of REF_CATS[game] || []) {
      if (l !== lang2) continue;
      const x = await fetchTcgcsvCategory(tcgcsvBase, cat, getJson2);
      groups.push(...x.groups);
      for (const [k, v] of x.byGroup) byGroup.set(k, v);
    }
    return groups.length ? usBoxes(groups, byGroup) : null;
  };
  return { west: await load4("EU"), asia: await load4("JP") };
}
async function completeCatalog(game, rows2, exp, { tcgcsvBase, getJson: getJson2, log: log2, expLang, expCode, expTotal, expDate = {}, west: west2, last = true }) {
  try {
    const refs = [];
    for (const [cat, lang2] of REF_CATS[game] || []) {
      const { groups, byGroup } = await fetchTcgcsvCategory(tcgcsvBase, cat, getJson2);
      refs.push(...buildRefs(groups, byGroup, { cat, lang: lang2 }));
    }
    const match = identifySets(rows2, { exp, expLang, expCode, expTotal, refs, west: west2, game });
    if (!last) return;
    for (const [id, m] of match) if (m.ref.date && !m.promo && !expDate[id] && m.ref.lang === "JP" === ["JP", "NON_EN", "ZH", "KO", "ID", "TH"].includes(expLang[id])) expDate[id] = m.ref.date;
    let sealed = 0;
    if (["lorcana", "cyberpunk", "magic", "yugioh"].includes(game)) {
      const { groups, byGroup } = await fetchTcgcsvCategory(tcgcsvBase, REF_CATS[game][0][0], getJson2);
      sealed = matchSealedRows(rows2, exp, groups, byGroup);
    }
    const done = numberSingles(rows2, match, { coded: game === "onepiece", pair: !["magic", "yugioh"].includes(game), skip: (id) => game === "yugioh" && expLang[id] !== "EU" && expLang[id] !== void 0 });
    log2(`${game}: ${match.size} sets recognised, ${done.numbers} numbers and ${done.pictures + sealed} pictures added`);
  } catch (e) {
    log2(`${game}: sets not recognised today:`, e.message);
  }
}
function matchSealedRows(rows2, exp, groups, byGroup, { refineExp = false } = {}) {
  if (!groups.length) return 0;
  const byExpId = /* @__PURE__ */ new Map();
  for (const r of rows2) {
    if (r[3] !== 1) continue;
    if (!byExpId.has(r[2])) byExpId.set(r[2], []);
    byExpId.get(r[2]).push(r);
  }
  if (refineExp) {
    for (const [expId, rs] of byExpId) {
      let bestG = null, bestScore = 0;
      for (const g of groups) {
        const gClean = g.name.replace(/^[A-Za-z0-9-]{2,8}:\s*/, "");
        let hits = 0;
        for (const r of rs.slice(0, 8)) {
          if (coverage(gClean, r[1]) >= 0.99 || String(r[1]).toLowerCase().startsWith(gClean.toLowerCase())) hits++;
        }
        const sc = hits / Math.min(rs.length, 8);
        if (sc > bestScore) {
          bestScore = sc;
          bestG = g;
        }
      }
      if (bestG && bestScore >= 0.4) {
        const cleanName = bestG.name.replace(/^[A-Za-z0-9-]{2,8}:\s*/, "").trim();
        if (cleanName) exp[expId] = cleanName;
      }
    }
  }
  const allSealed = [];
  for (const g of groups) {
    const gClean = g.name.replace(/^[A-Za-z0-9-]{2,8}:\s*/, "");
    for (const c of byGroup.get(g.groupId) || []) {
      if (!c.productId || !c.imageUrl) continue;
      if (c.extendedData && c.extendedData.some((e) => e.name === "Number" || e.name === "Rarity")) continue;
      allSealed.push({ c, gClean, cname: c.cleanName || c.name || "", kind: sealedKind(c.cleanName || c.name || "") });
    }
  }
  let matched = 0;
  const asianTag = /\b(japanese|chinese|korean|thai|indonesian|traditional chinese|simplified chinese)\b/i;
  for (const r of rows2) {
    if (r[3] !== 1 || r[7]) continue;
    if (asianTag.test(r[1])) continue;
    const expName = exp[r[2]] || "";
    const cleanRow = r[1].replace(/\s*\([^)]*(?:French|German|Italian|Spanish|Portuguese|Non-English)[^)]*\)/gi, "").trim();
    const rowKind = sealedKind(cleanRow);
    const ranked = groups.map((g) => {
      const gClean = g.name.replace(/^[A-Za-z0-9-]{2,8}:\s*/, "");
      const s = Math.max(expName ? coverage(expName, gClean) : 0, coverage(gClean, `${cleanRow} ${expName}`));
      return { g, s };
    }).filter((x) => x.s > 0.45).sort((a, b) => b.s - a.s).slice(0, 4);
    let best = null, bestSc = 0.76;
    for (const { g } of ranked) {
      const items = byGroup.get(g.groupId) || [];
      for (const c of items) {
        if (!c.productId || !c.imageUrl) continue;
        if (c.extendedData && c.extendedData.some((e) => e.name === "Number" || e.name === "Rarity")) continue;
        const cname = c.cleanName || c.name || "";
        if (!compatibleSealed(cleanRow, cname)) continue;
        const sc = Math.max(nameScore(cleanRow, cname), sealedNameScore(cleanRow, cname));
        if (sc > bestSc) {
          bestSc = sc;
          best = c;
        }
      }
      if (bestSc >= 0.99) break;
    }
    if (!best && sealedTokens(cleanRow).length >= 2) {
      let fbBest = null, fbSc = 0.8;
      for (const entry of allSealed) {
        if (!compatibleSealed(cleanRow, entry.cname)) continue;
        let sc = sealedNameScore(cleanRow, entry.cname);
        if (sc >= 0.8 && expName && (coverage(expName, entry.gClean) > 0.4 || coverage(expName, entry.cname) > 0.4)) sc += 0.04;
        if (sc > fbSc) {
          fbSc = sc;
          fbBest = entry.c;
        }
      }
      best = fbBest;
    }
    if (best) {
      r[7] = `3:${best.productId}`;
      matched++;
    }
  }
  return matched;
}
function buildImgCode({ isAsia, serieId, setId, localId, txt, datas, ptcgImg }) {
  const noZero = localId.replace(/^0+/, "");
  const tryLangs = (langs) => {
    for (const l of langs) {
      const setObj = datas[l] && datas[l][serieId] && datas[l][serieId][setId];
      if (!setObj) continue;
      if (setObj[localId]) return `0:${l}/${serieId}/${setId}/${localId}`;
      if (setObj[noZero]) return `0:${l}/${serieId}/${setId}/${noZero}`;
    }
    return "";
  };
  if (!isAsia) {
    let code2 = tryLangs(["en"]);
    if (!code2) {
      const normSet = setId.toLowerCase().replace(/^(sv|swsh|sm|xy|bw|dp)0/, "$1");
      code2 = ptcgImg.get(`${normSet}:${localId.toLowerCase()}`) || ptcgImg.get(`${normSet}:${localId.replace(/^([a-zA-Z]*)0+/, "$1").toLowerCase()}`) || "";
    }
    if (!code2) {
      const tcgM = txt.match(/tcgplayer\s*:\s*(\d+)/);
      if (tcgM) code2 = `3:${tcgM[1]}`;
    }
    if (!code2) code2 = tryLangs(["fr", "de", "it", "es", "pt"]);
    return code2;
  }
  let code = tryLangs(["ja", "zh-tw", "zh-cn", "ko", "th", "id", "en"]);
  if (!code) {
    const tcgM = txt.match(/tcgplayer\s*:\s*(\d+)/);
    if (tcgM) code = `3:${tcgM[1]}`;
  }
  return code;
}
async function enrichPokemonCatalog(rows2, exp, { tcgcsvBase, getJson: getJson2, log: log2, trouble = () => {
}, expLang = null, expIt = null, expDate = null, west: west2 = null, facts = null }) {
  cleanExpLabels(exp);
  for (const [k, v] of Object.entries(KNOWN_PKM_EXP)) if (!exp[k]) exp[k] = v;
  let singlesEnriched = 0;
  try {
    const [tcgdexBuf, ptcgBuf, datasRes] = await Promise.all([
      fetchBuffer("https://codeload.github.com/tcgdex/cards-database/tar.gz/refs/heads/master"),
      fetchBuffer("https://codeload.github.com/PokemonTCG/pokemon-tcg-data/tar.gz/refs/heads/master"),
      fetch("https://assets.tcgdex.net/datas.json", { signal: AbortSignal.timeout(2e4) })
    ]);
    const datas = datasRes.ok ? await datasRes.json() : {};
    const ptcgImg = /* @__PURE__ */ new Map();
    const ptcgFiles = parseTarGz(ptcgBuf, (p) => p.startsWith("cards/en/") && p.endsWith(".json"));
    for (const [p, raw2] of ptcgFiles) {
      const setId = p.slice(9, -5).toLowerCase();
      for (const c of JSON.parse(raw2)) {
        if (facts) readPokemon(facts, { name: c.name, category: c.supertype, types: c.types, sub: (c.subtypes || []).join(" ") });
        const u = c.images && c.images.small;
        if (!u) continue;
        const short = u.startsWith("https://images.pokemontcg.io/") && u.endsWith(".png") ? `2:${u.slice(29, -4)}` : u;
        const num2 = String(c.number || "").toLowerCase();
        if (!num2) continue;
        ptcgImg.set(`${setId}:${num2}`, short);
        ptcgImg.set(`${setId}:${num2.replace(/^0+/, "")}`, short);
      }
    }
    const tcgFiles = parseTarGz(tcgdexBuf, (p) => (p.startsWith("data/") || p.startsWith("data-asia/")) && p.endsWith(".ts"));
    const serieByDir = /* @__PURE__ */ new Map();
    for (const [p, txt] of tcgFiles) {
      if (p.split("/").length !== 2) continue;
      const m = stripNestedName(txt).match(/\bid\s*:\s*["']([^"']+)["']/);
      if (m) serieByDir.set(p.replace(/\.ts$/, ""), m[1]);
    }
    const setByDir = /* @__PURE__ */ new Map();
    for (const [p, txt] of tcgFiles) {
      const parts = p.split("/");
      if (parts.length !== 3) continue;
      const isAsia = parts[0] === "data-asia";
      const serieId = serieByDir.get(parts.slice(0, 2).join("/"));
      const idM = stripNestedName(txt).match(/\bid\s*:\s*["']([^"']+)["']/);
      const cmM = txt.match(/cardmarket\s*:\s*(\d+)/);
      const nb = txt.match(/name\s*:\s*\{([\s\S]*?)\}/);
      const enVal = extractLangName(nb && nb[1], "en");
      const jaVal = extractLangName(nb && nb[1], "ja");
      const itVal = extractLangName(nb && nb[1], "it");
      const setId = idM ? idM[1] : "";
      const dirSetName = parts[2].replace(/\.ts$/, "");
      const setName = enVal || (!isAsia ? dirSetName : "");
      const cmExp = cmM ? +cmM[1] : 0;
      setByDir.set(p.replace(/\.ts$/, ""), { setId, serieId, setName: setName || dirSetName, isAsia, cmExp });
      if (cmExp) {
        const day2 = (txt.match(/releaseDate\s*:[^\d]*(\d{4}-\d{2}-\d{2})/) || [])[1];
        if (day2 && expDate && !expDate[cmExp]) expDate[cmExp] = day2;
        if (!isAsia && west2) west2.add(cmExp);
        if (!isAsia && setName) exp[cmExp] = setName;
        else if (!exp[cmExp]) exp[cmExp] = setName || jaVal || dirSetName;
        if (expIt && !isAsia && itVal && norm(itVal) !== norm(exp[cmExp] || setName)) {
          expIt[cmExp] = itVal;
        }
        if (expLang && isAsia && !expLang[cmExp]) {
          const ap = parts[1].toLowerCase();
          if (ap === "ja") expLang[cmExp] = "JP";
          else if (ap.startsWith("zh")) expLang[cmExp] = "ZH";
          else if (ap === "ko") expLang[cmExp] = "KO";
          else if (ap === "th") expLang[cmExp] = "TH";
          else if (ap === "id") expLang[cmExp] = "ID";
        }
      }
    }
    const expByName = new Map(Object.entries(exp).map(([id, n]) => [norm(n), +id]));
    const byCmId = /* @__PURE__ */ new Map();
    const byExp = /* @__PURE__ */ new Map();
    for (const [p, txt] of tcgFiles) {
      const parts = p.split("/");
      if (parts.length !== 4) continue;
      const setInfo = setByDir.get(parts.slice(0, 3).join("/"));
      if (!setInfo) continue;
      const localId = parts[3].replace(/\.ts$/, "");
      const rarM = txt.match(/\brarity\s*:\s*["']([^"']+)["']/);
      const rarity = rarM && rarM[1] !== "None" ? rarM[1] : "";
      const nb = txt.match(/name\s*:\s*\{([\s\S]*?)\}/);
      const nameEnRaw = extractLangName(nb && nb[1], "en");
      const nameEn2 = nameEnRaw ? norm(nameEnRaw) : "";
      const nameIt = extractLangName(nb && nb[1], "it");
      const traits = [];
      for (const b of txt.matchAll(/name\s*:\s*\{([\s\S]*?)\}/g)) {
        if (nb && b.index === nb.index) continue;
        const m = extractLangName(b[1], "en");
        if (m) traits.push(norm(m));
      }
      const imgCode = buildImgCode({ isAsia: setInfo.isAsia, serieId: setInfo.serieId, setId: setInfo.setId, localId, txt, datas, ptcgImg });
      const word = (k) => (txt.match(new RegExp(`\\b${k}\\s*:\\s*["']([^"']+)["']`)) || [])[1] || "";
      const artist = (txt.match(/\billustrator\s*:\s*(["'])((?:\\.|(?!\1).)+)\1/) || [])[2] || "";
      if (facts && nameEnRaw) readPokemon(facts, { name: nameEnRaw, category: word("category"), types: ((txt.match(/\btypes\s*:\s*\[([^\]]*)\]/) || [])[1] || "").match(/\w+/g) || [], sub: `${word("trainerType")} ${word("energyType")}` });
      const cardObj = { localId, rarity, nameEn: nameEn2, nameIt, traits, setId: setInfo.setId, cmExp: setInfo.cmExp, imgCode, artist: artist.replace(/\\(.)/g, "$1") };
      if (facts && !setInfo.isAsia) facts.place(setInfo.cmExp || expByName.get(norm(setInfo.setName)), localId, nameEnRaw, cardObj.artist);
      if (setInfo.cmExp) {
        if (!byExp.has(setInfo.cmExp)) byExp.set(setInfo.cmExp, []);
        byExp.get(setInfo.cmExp).push(cardObj);
      }
      const varBlocks = [...txt.matchAll(/\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g)].filter((m) => m[0].includes("cardmarket"));
      const seenIds = /* @__PURE__ */ new Set();
      for (const vb of varBlocks) {
        const cmM = vb[0].match(/cardmarket\s*:\s*(\d+)/);
        if (!cmM) continue;
        const cmId = +cmM[1];
        if (seenIds.has(cmId)) continue;
        seenIds.add(cmId);
        const foilM = vb[0].match(/foil\s*:\s*["']([^"']+)["']/);
        const stampM = vb[0].match(/stamp\s*:\s*\[([^\]]+)\]/);
        const variant = [foilM && foilM[1], stampM && stampM[1].replace(/["']/g, "")].filter(Boolean).join(" ") || "";
        if (!byCmId.has(cmId)) byCmId.set(cmId, []);
        byCmId.get(cmId).push({ ...cardObj, variant });
      }
    }
    for (const r of rows2) {
      if (r[3] !== 0) continue;
      const [id, rawName, expId] = r;
      const { base, traits } = parseCmName(rawName);
      const nameOk = (c) => !c.nameEn || !base || c.nameEn === base || c.nameEn.includes(base) || base.includes(c.nameEn);
      let direct = (byCmId.get(id) || []).filter((c) => traitMatch(c, traits) && nameOk(c));
      const sameExp = direct.filter((c) => c.cmExp === expId);
      if (sameExp.length) direct = sameExp;
      let m = null;
      if (direct.length && new Set(direct.map((c) => `${c.setId}:${c.localId}`)).size === 1) {
        m = direct[0];
      } else if (!direct.length && byExp.has(expId)) {
        const expMatches = byExp.get(expId).filter((c) => c.nameEn && c.nameEn === base && traitMatch(c, traits));
        if (expMatches.length && new Set(expMatches.map((c) => `${c.setId}:${c.localId}`)).size === 1) {
          m = expMatches[0];
        }
      }
      if (m) {
        if (facts) facts.drew(m.artist, id);
        const tag = m.variant ? `${m.variant} foil` : m.rarity;
        r[1] = insertTag(rawName, m.localId, tag);
        if (m.imgCode) r[7] = m.imgCode;
        if (m.nameIt && norm(m.nameIt) && norm(m.nameIt) !== m.nameEn && !norm(r[1]).includes(norm(m.nameIt))) {
          r[7] = r[7] || "";
          r[8] = r[8] ?? 0;
          r[9] = m.nameIt;
        }
        singlesEnriched++;
      }
    }
  } catch (e) {
    trouble();
    log2("pokemon card enrichment skipped:", e.message);
  }
  let sealedMatched = 0;
  try {
    const { groups, byGroup } = await fetchTcgcsvCategory(tcgcsvBase, 3, getJson2);
    sealedMatched = matchSealedRows(rows2, exp, groups, byGroup);
  } catch (e) {
    log2("pokemon sealed enrichment skipped:", e.message);
  }
  if (singlesEnriched || sealedMatched) log2(`pokemon enriched: ${singlesEnriched} singles, ${sealedMatched} sealed`);
}
function opVariantRank(oc) {
  const name = String(oc && oc.card_name || "");
  const img = String(oc && oc.card_image || "");
  if (/\b(?:manga|comic|super\s+leader|super-?alt|holy\s+knights|gold|red\s+(?:alternate|parallel|super)|serial|signed)\b/i.test(name)) return 4;
  if (/\((?:sp|wanted|treasure|anniversary|box\s+topper|special)\b|\b(?:sp\s+card|wanted\s+poster|treasure\s+rare)\b/i.test(name)) return 3;
  if (/\b(?:alternate\s+art|parallel)\b/i.test(name) || /_p\d+/i.test(img)) return 2;
  return 1;
}
function matchStrictOpVariants(cmRows, opMatches) {
  if (!Array.isArray(cmRows) || !Array.isArray(opMatches)) return [];
  if (!cmRows.length || cmRows.length !== opMatches.length) return [];
  if (cmRows.length === 1) return [[cmRows[0], opMatches[0]]];
  const cmById = [...cmRows].sort((a, b) => a[0] - b[0]);
  const opSorted = [...opMatches].sort((a, b) => opVariantRank(a) - opVariantRank(b) || (+a.market_price || 0) - (+b.market_price || 0));
  for (let i = 1; i < opSorted.length; i++) {
    const rPrev = opVariantRank(opSorted[i - 1]), rCur = opVariantRank(opSorted[i]);
    if (rCur === rPrev) {
      const pPrev = +opSorted[i - 1].market_price || 0, pCur = +opSorted[i].market_price || 0;
      if (!(pPrev > 0 && pCur > pPrev)) return [];
    }
  }
  const idPrices = cmById.map(effPrice);
  const idStrictlyRising = idPrices.every((p) => p > 0) && idPrices.every((p, i) => i === 0 || p > idPrices[i - 1]);
  if (idStrictlyRising) return cmById.map((r, i) => [r, opSorted[i]]);
  const cmByPrice = [...cmRows].sort((a, b) => effPrice(a) - effPrice(b));
  const opByPrice = [...opMatches].sort((a, b) => (+a.market_price || 0) - (+b.market_price || 0));
  const cmP = cmByPrice.map(effPrice);
  const opP = opByPrice.map((o) => +o.market_price || 0);
  if (cmP.every((p) => p > 0) && opP.every((p) => p > 0) && cmP.every((p, i) => i === 0 || p >= cmP[i - 1] * 1.4) && opP.every((p, i) => i === 0 || p >= opP[i - 1] * 1.4)) {
    return cmByPrice.map((r, i) => [r, opByPrice[i]]);
  }
  return [];
}
async function enrichOnePieceCatalog(rows2, exp, { tcgcsvBase, getJson: getJson2, log: log2, expLang = null }) {
  cleanExpLabels(exp);
  if (expLang) {
    const sealedByExp = /* @__PURE__ */ new Map();
    for (const r of rows2) {
      if (r[3] !== 1) continue;
      if (!sealedByExp.has(r[2])) sealedByExp.set(r[2], []);
      sealedByExp.get(r[2]).push(String(r[1] || ""));
    }
    for (const [eid, names] of sealedByExp) {
      if (names.length && names.every((n) => /asia\s+region\s+legal|\bjapanese\b/i.test(n))) {
        expLang[eid] = "JP";
      }
    }
  }
  let singlesEnriched = 0;
  try {
    const [setsRes, c1Res, c2Res, c3Res] = await Promise.all([
      fetch("https://optcgapi.com/api/allSets/", { signal: AbortSignal.timeout(2e4) }),
      fetch("https://optcgapi.com/api/allSetCards/", { signal: AbortSignal.timeout(2e4) }),
      fetch("https://optcgapi.com/api/allSTCards/", { signal: AbortSignal.timeout(2e4) }),
      fetch("https://optcgapi.com/api/allPromos/", { signal: AbortSignal.timeout(2e4) })
    ]);
    if (setsRes.ok && c1Res.ok && c2Res.ok && c3Res.ok) {
      const allSets2 = await setsRes.json();
      const setCodeByName = /* @__PURE__ */ new Map();
      const knownSetCodes = /* @__PURE__ */ new Set();
      for (const s of allSets2) {
        if (!s.set_id || !s.set_name) continue;
        const sc = s.set_id.replace(/[^A-Z0-9]/gi, "").toUpperCase();
        setCodeByName.set(norm(s.set_name), sc);
        knownSetCodes.add(sc);
      }
      const cmExpToOpSet = /* @__PURE__ */ new Map();
      for (const [eid, label] of Object.entries(exp)) {
        const cleaned = norm(label.replace(/:\s*pre-?release$/i, ""));
        if (setCodeByName.has(cleaned)) cmExpToOpSet.set(+eid, setCodeByName.get(cleaned));
      }
      const prefixCountsByExp = /* @__PURE__ */ new Map();
      for (const r of rows2) {
        if (r[3] !== 0) continue;
        const m = String(r[1]).match(/\b((?:OP|EB|ST|PRB)\d{2})-\d{3}\b/i);
        if (!m) continue;
        const eid = r[2];
        if (!prefixCountsByExp.has(eid)) prefixCountsByExp.set(eid, { total: 0, counts: /* @__PURE__ */ new Map() });
        const rec = prefixCountsByExp.get(eid);
        const pref = m[1].toUpperCase();
        rec.total++;
        rec.counts.set(pref, (rec.counts.get(pref) || 0) + 1);
      }
      for (const [eid, rec] of prefixCountsByExp) {
        if (cmExpToOpSet.has(+eid)) continue;
        const label = String(exp[eid] || "");
        if (/promo|tournament|championship|event|dash|reprint|winner/i.test(label)) continue;
        const [topPref, topCnt] = [...rec.counts.entries()].sort((a, b) => b[1] - a[1])[0] || [];
        if (topPref && topCnt / rec.total >= 0.5 && knownSetCodes.has(topPref)) {
          cmExpToOpSet.set(+eid, topPref);
        }
      }
      const opCards = [...await c1Res.json(), ...await c2Res.json(), ...await c3Res.json()];
      const byCode = /* @__PURE__ */ new Map();
      const bySetAndCode = /* @__PURE__ */ new Map();
      for (const c of opCards) {
        if (!c.card_set_id || !c.card_image) continue;
        const code = c.card_set_id.toUpperCase();
        const setKey = String(c.set_id || "").replace(/[^A-Z0-9]/gi, "").toUpperCase();
        if (!byCode.has(code)) byCode.set(code, []);
        byCode.get(code).push(c);
        const sk = `${setKey}:${code}`;
        if (!bySetAndCode.has(sk)) bySetAndCode.set(sk, []);
        bySetAndCode.get(sk).push(c);
      }
      const cmByExpCode = /* @__PURE__ */ new Map();
      for (const r of rows2) {
        if (r[3] !== 0) continue;
        const m = String(r[1]).match(/\b((?:OP|EB|ST|PRB)\d{2}-\d{3}|P-\d{3})\b/i);
        if (!m) continue;
        const code = m[1].toUpperCase();
        const opSet = cmExpToOpSet.get(r[2]) || "";
        const k = `${r[2]}:${opSet}:${code}`;
        if (!cmByExpCode.has(k)) cmByExpCode.set(k, []);
        cmByExpCode.get(k).push(r);
      }
      const optCode = (url) => {
        const prefix = "https://optcgapi.com/media/static/Card_Images/";
        return url.startsWith(prefix) && url.endsWith(".jpg") ? `4:${url.slice(prefix.length, -4)}` : url;
      };
      const variantTag = (cardName) => {
        const parts = [...String(cardName || "").matchAll(/\(([^)]+)\)/g)].map((x) => x[1].trim()).filter((x) => !/^\d+$/.test(x) && !/^(?:OP|EB|ST|PRB)\d{2}-\d{3}$/i.test(x) && !/^(Reprint|English)/i.test(x));
        return parts.join(" \xB7 ");
      };
      for (const [k, cmRows] of cmByExpCode) {
        const [, opSet, code] = k.split(":");
        const allForCode = byCode.get(code) || [];
        const uniqAll = new Set(allForCode.map((c) => c.card_image));
        if (uniqAll.size === 1 && cmRows.length === 1) {
          const only = allForCode[0];
          const onlySet = String(only.set_id || "").replace(/[^A-Z0-9]/gi, "").toUpperCase();
          if (opSet && onlySet === opSet || code.startsWith("P-")) {
            cmRows[0][7] = optCode(only.card_image);
            singlesEnriched++;
            continue;
          }
        }
        if (!opSet) continue;
        const opMatches = bySetAndCode.get(`${opSet}:${code}`) || [];
        const pairs = matchStrictOpVariants(cmRows, opMatches);
        for (const [r, oc] of pairs) {
          const tag = variantTag(oc.card_name);
          if (tag && !r[1].includes(tag)) r[1] = `${r[1]} (${tag})`;
          r[7] = optCode(oc.card_image);
          singlesEnriched++;
        }
      }
    }
  } catch (e) {
    log2("onepiece card enrichment skipped:", e.message);
  }
  let sealedMatched = 0;
  try {
    const { groups, byGroup } = await fetchTcgcsvCategory(tcgcsvBase, 68, getJson2);
    sealedMatched = matchSealedRows(rows2, exp, groups, byGroup, { refineExp: true });
  } catch (e) {
    log2("onepiece sealed enrichment skipped:", e.message);
  }
  if (singlesEnriched || sealedMatched) log2(`onepiece enriched: ${singlesEnriched} singles, ${sealedMatched} sealed`);
}
async function enrichRiftboundCatalog(rows2, exp, { tcgcsvBase, getJson: getJson2, log: log2 }) {
  cleanExpLabels(exp);
  let singlesEnriched = 0, sealedMatched = 0;
  try {
    const { groups, byGroup } = await fetchTcgcsvCategory(tcgcsvBase, 89, getJson2);
    if (!groups.length) return;
    sealedMatched = matchSealedRows(rows2, exp, groups, byGroup, { refineExp: true });
    const expGroupMap = /* @__PURE__ */ new Map();
    for (const [eid, label] of Object.entries(exp)) {
      let best = null, bestSc = 0.6;
      for (const g of groups) {
        const s = coverage(label, g.name);
        if (s > bestSc) {
          bestSc = s;
          best = g;
        }
      }
      if (best) expGroupMap.set(+eid, best.groupId);
    }
    const cmByKey = /* @__PURE__ */ new Map();
    for (const r of rows2) {
      if (r[3] !== 0) continue;
      const gid = expGroupMap.get(r[2]);
      if (!gid) continue;
      const k = `${gid}:${norm(r[1])}`;
      if (!cmByKey.has(k)) cmByKey.set(k, []);
      cmByKey.get(k).push(r);
    }
    const tcgByKey = /* @__PURE__ */ new Map();
    for (const [gid, items] of byGroup) {
      for (const c of items) {
        const ext = Object.fromEntries((c.extendedData || []).map((e) => [e.name, e.value]));
        if (!ext.Number || !c.productId || !c.imageUrl) continue;
        const base = norm(String(c.name || "").replace(/\s*\([^)]*\)\s*/g, " "));
        const k = `${gid}:${base}`;
        if (!tcgByKey.has(k)) tcgByKey.set(k, []);
        tcgByKey.get(k).push({ productId: c.productId, name: c.name, num: ext.Number.split("/")[0], rarity: ext.Rarity || "" });
      }
    }
    for (const [k, cmRows] of cmByKey) {
      const tcgCards = tcgByKey.get(k);
      if (!tcgCards || !tcgCards.length) continue;
      if (cmRows.length === 1 && tcgCards.length === 1) {
        const tc = tcgCards[0];
        cmRows[0][1] = insertTag(cmRows[0][1], tc.num, tc.rarity);
        cmRows[0][7] = `3:${tc.productId}`;
        singlesEnriched++;
      } else if (cmRows.length === tcgCards.length) {
        const variantRank = (n) => /signature/i.test(n) ? 4 : /overnumbered/i.test(n) ? 3 : /alternate|showcase/i.test(n) ? 2 : 1;
        const ranks = tcgCards.map((tc) => variantRank(tc.name));
        if (new Set(ranks).size !== tcgCards.length) continue;
        const tcSorted = [...tcgCards].sort((a, b) => variantRank(a.name) - variantRank(b.name));
        let cmOrdered = [...cmRows].sort((a, b) => a[0] - b[0]);
        const prices = cmOrdered.map(effPrice);
        if (prices.every((p) => p > 0) && prices.some((p, i) => i > 0 && p < prices[i - 1] * 0.5)) {
          if (new Set(prices).size !== prices.length) continue;
          cmOrdered = [...cmRows].sort((a, b) => effPrice(a) - effPrice(b));
        }
        for (let i = 0; i < cmOrdered.length; i++) {
          const r = cmOrdered[i], tc = tcSorted[i];
          const paren = tc.name.match(/\(([^)]+)\)/);
          const tag = paren ? `${paren[1]}${tc.rarity ? " \xB7 " + tc.rarity : ""}` : tc.rarity;
          r[1] = insertTag(r[1], tc.num, tag);
          r[7] = `3:${tc.productId}`;
          singlesEnriched++;
        }
      }
    }
  } catch (e) {
    log2("riftbound enrichment skipped:", e.message);
  }
  if (singlesEnriched || sealedMatched) log2(`riftbound enriched: ${singlesEnriched} singles, ${sealedMatched} sealed`);
}
function fuzzyCoverage(needle, hay) {
  const A2 = tokens(decodeHtml(needle));
  const B = tokens(decodeHtml(hay));
  if (!A2.length || !B.length) return 0;
  let hits = 0;
  for (const a of A2) {
    if (B.some((b) => a === b)) hits += 1;
    else if (a.length >= 5 && B.some((b) => b.length >= 5 && damerau1(a, b))) hits += 0.92;
  }
  return hits / A2.length;
}
function mapExpToGroups(subRows, exp, groups, { useCodePrefix = false } = {}) {
  const byAbbr = /* @__PURE__ */ new Map();
  for (const g of groups) {
    if (g.abbreviation) byAbbr.set(String(g.abbreviation).trim().toUpperCase(), g);
  }
  const seenExp = new Set(subRows.map((r) => r[2]));
  const map = /* @__PURE__ */ new Map();
  for (const eid of seenExp) {
    const label = exp[eid] ? decodeHtml(exp[eid]) : "";
    const isVariantExp = /\b(?:reprint|alternate\s+art|pre-?release|release\s+event|promo)/i.test(label);
    if (useCodePrefix) {
      const counts = /* @__PURE__ */ new Map();
      let coded = 0;
      for (const r of subRows) {
        if (r[2] !== eid || r[3] !== 0) continue;
        const m = decodeHtml(r[1]).match(/\(([A-Z]{1,4}\d{0,2})-\d{2,3}[A-Z]?\)/i);
        if (!m) continue;
        const p = m[1].toUpperCase();
        counts.set(p, (counts.get(p) || 0) + 1);
        coded++;
      }
      if (coded > 0) {
        const [topPrefix, topCnt] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
        if (topCnt / coded >= 0.5) {
          let g = null;
          if (/pre-?release|release\s+event/i.test(label)) {
            g = byAbbr.get(`${topPrefix}_PR`) || byAbbr.get(`${topPrefix}_RE`) || null;
          }
          if (!g && !isVariantExp) g = byAbbr.get(topPrefix) || null;
          if (g) {
            map.set(eid, g.groupId);
            const gClean = String(g.name || "").replace(/^[A-Za-z0-9_-]{2,10}:\s*/, "").trim();
            if (label && gClean && fuzzyCoverage(label, gClean) > 0.7 && norm(label) !== norm(gClean)) {
              exp[eid] = gClean;
            }
            continue;
          }
        }
      }
    }
    if (!label) continue;
    let best = null, bestSc = 0.55;
    for (const g of groups) {
      const gClean = String(g.name || "").replace(/^[A-Za-z0-9_-]{2,10}:\s*/, "").trim();
      let sc = 0.5 * fuzzyCoverage(label, gClean) + 0.5 * fuzzyCoverage(gClean, label);
      const isSpecialGroup = /_(?:ar|pr|re)\b/i.test(g.abbreviation || "") || /\b(?:alternate\s+art\s+reprints|release\s+event|pre-?release|promotion)\b/i.test(g.name || "");
      if (isSpecialGroup && !isVariantExp) sc -= 0.25;
      if (sc > bestSc) {
        bestSc = sc;
        best = g;
      }
    }
    if (best) map.set(eid, best.groupId);
  }
  return map;
}
var effPrice = (r) => r[4] || r[6] || r[5] || 0;
function matchStrictDbPairs(cmByKey, tcgByKey, variantRankFn, decorateFn) {
  let hits = 0;
  for (const [k, cmRows] of cmByKey) {
    const tcgKey = k.includes(":") && k.split(":").length >= 3 ? k.slice(k.indexOf(":") + 1) : k;
    const tcgCards = tcgByKey.get(tcgKey) || tcgByKey.get(k);
    if (!tcgCards || !tcgCards.length || cmRows.length !== tcgCards.length) continue;
    if (cmRows.length === 1) {
      decorateFn(cmRows[0], tcgCards[0]);
      hits++;
      continue;
    }
    const ranks = tcgCards.map(variantRankFn);
    if (new Set(ranks).size !== tcgCards.length) continue;
    const tcSorted = [...tcgCards].sort((a, b) => variantRankFn(a) - variantRankFn(b));
    let cmOrdered = [...cmRows].sort((a, b) => a[0] - b[0]);
    const prices = cmOrdered.map(effPrice);
    if (prices.every((p) => p > 0) && prices.some((p, i) => i > 0 && p < prices[i - 1] * 0.5)) {
      if (new Set(prices).size !== prices.length) continue;
      cmOrdered = [...cmRows].sort((a, b) => effPrice(a) - effPrice(b));
    }
    for (let i = 0; i < cmOrdered.length; i++) {
      decorateFn(cmOrdered[i], tcSorted[i]);
      hits++;
    }
  }
  return hits;
}
async function enrichDragonBallCatalog(rows2, exp, { tcgcsvBase, getJson: getJson2, log: log2 }) {
  cleanExpLabels(exp);
  const fwRows = rows2.filter((r) => /\[\s*Fusion World\s*\]/i.test(r[1]));
  const mastersRows = rows2.filter((r) => !/\[\s*Fusion World\s*\]/i.test(r[1]));
  let singlesEnriched = 0, sealedMatched = 0;
  try {
    const { groups: fwGroups, byGroup: fwByGroup } = await fetchTcgcsvCategory(tcgcsvBase, 80, getJson2);
    if (fwGroups.length) {
      sealedMatched += matchSealedRows(fwRows, exp, fwGroups, fwByGroup, { refineExp: true });
      const expGroupMap = mapExpToGroups(fwRows, exp, fwGroups, { useCodePrefix: true });
      const cmByExpGidCode = /* @__PURE__ */ new Map(), cmByGlobalCode = /* @__PURE__ */ new Map();
      for (const r of fwRows) {
        if (r[3] !== 0) continue;
        const m = decodeHtml(r[1]).match(/\(([A-Z]{1,4}\d{0,2}-\d{2,3}[A-Z]?)\)/i);
        if (!m) continue;
        const code = m[1].toUpperCase();
        const gid = expGroupMap.get(r[2]);
        if (gid) {
          const k = `${r[2]}:${gid}:${code}`;
          if (!cmByExpGidCode.has(k)) cmByExpGidCode.set(k, []);
          cmByExpGidCode.get(k).push(r);
        }
        if (!cmByGlobalCode.has(code)) cmByGlobalCode.set(code, []);
        cmByGlobalCode.get(code).push(r);
      }
      const tcgByGidCode = /* @__PURE__ */ new Map(), tcgByGlobalCode = /* @__PURE__ */ new Map();
      for (const [gid, items] of fwByGroup) {
        for (const c of items) {
          const ext = Object.fromEntries((c.extendedData || []).map((e) => [e.name, e.value]));
          if (!ext.Number || !c.productId || !c.imageUrl) continue;
          const code = String(ext.Number).trim().toUpperCase();
          const rec = { productId: c.productId, name: c.name || "", code, rarity: ext.Rarity || "" };
          const k = `${gid}:${code}`;
          if (!tcgByGidCode.has(k)) tcgByGidCode.set(k, []);
          tcgByGidCode.get(k).push(rec);
          if (!tcgByGlobalCode.has(code)) tcgByGlobalCode.set(code, []);
          tcgByGlobalCode.get(code).push(rec);
        }
      }
      const fwRank = (tc) => /super\s+alternate|god\s+rare|serial|gold|manga/i.test(tc.name) ? 3 : /alternate|parallel|dokkan|reprint|anniversary|silver/i.test(tc.name) ? 2 : 1;
      const fwDecorate = (r, tc) => {
        if (!r[7]) r[7] = `3:${tc.productId}`;
        if (fwRank(tc) > 1) {
          const paren = tc.name.match(/\(([^)]+)\)/);
          if (paren && !r[1].toLowerCase().includes(paren[1].toLowerCase())) {
            r[1] = r[1].replace(/\(([^)]+)\)/, `($1 \xB7 ${paren[1]})`);
          }
        }
      };
      singlesEnriched += matchStrictDbPairs(cmByExpGidCode, tcgByGidCode, fwRank, fwDecorate);
      const unmatchedCode = /* @__PURE__ */ new Map();
      for (const [code, listRows] of cmByGlobalCode) {
        if (listRows.every((r) => !r[7])) unmatchedCode.set(code, listRows);
      }
      singlesEnriched += matchStrictDbPairs(unmatchedCode, tcgByGlobalCode, fwRank, fwDecorate);
    }
  } catch (e) {
    log2("dragonball fusion world enrichment skipped:", e.message);
  }
  try {
    const { groups: mGroups, byGroup: mByGroup } = await fetchTcgcsvCategory(tcgcsvBase, 27, getJson2);
    if (mGroups.length) {
      sealedMatched += matchSealedRows(mastersRows, exp, mGroups, mByGroup, { refineExp: true });
      const expGroupMap = mapExpToGroups(mastersRows, exp, mGroups);
      const stripParens = (s) => decodeHtml(s).replace(/\s*\([^)]*\)\s*/g, " ");
      const cmByKey = /* @__PURE__ */ new Map();
      for (const r of mastersRows) {
        if (r[3] !== 0) continue;
        const gid = expGroupMap.get(r[2]);
        if (!gid) continue;
        const base = norm(stripParens(r[1]));
        if (!base) continue;
        const k = `${r[2]}:${gid}:${base}`;
        if (!cmByKey.has(k)) cmByKey.set(k, []);
        cmByKey.get(k).push(r);
      }
      const tcgByKey = /* @__PURE__ */ new Map();
      for (const [gid, items] of mByGroup) {
        for (const c of items) {
          const ext = Object.fromEntries((c.extendedData || []).map((e) => [e.name, e.value]));
          if (!ext.Number || !c.productId || !c.imageUrl) continue;
          const base = norm(stripParens(c.name || ""));
          if (!base) continue;
          const k = `${gid}:${base}`;
          if (!tcgByKey.has(k)) tcgByKey.set(k, []);
          tcgByKey.get(k).push({ productId: c.productId, name: c.name || "", num: String(ext.Number).trim(), rarity: ext.Rarity || "" });
        }
      }
      const mRank = (tc) => /\((?:gdr|god rare|serial|ghost rare|signature)\)/i.test(tc.name) ? 3 : /\((?:spr|slr|scr|alternate|alt|pre-release|winner)\)/i.test(tc.name) ? 2 : 1;
      const mDecorate = (r, tc) => {
        if (r[7]) return;
        const paren = tc.name.match(/\(([^)]+)\)/);
        const tag = paren ? `${paren[1]}${tc.rarity ? " \xB7 " + tc.rarity : ""}` : tc.rarity;
        r[1] = insertTag(r[1], tc.num, tag);
        r[7] = `3:${tc.productId}`;
      };
      singlesEnriched += matchStrictDbPairs(cmByKey, tcgByKey, mRank, mDecorate);
    }
  } catch (e) {
    log2("dragonball masters enrichment skipped:", e.message);
  }
  if (singlesEnriched || sealedMatched) log2(`dragonball enriched: ${singlesEnriched} singles, ${sealedMatched} sealed`);
}

// robot/empty.js
import fs4 from "node:fs";
import path4 from "node:path";
var HEADERS3 = { "User-Agent": "sleeved-price-robot/1.0 (personal collection tracker)" };
var SOON = "1f5124202d832b67e381518ad8b86be9";
var BOX_DAYS = 7;
var CARD_DAYS = 40;
var at = (id) => `https://tcgplayer-cdn.tcgplayer.com/product/${id}_200w.jpg`;
var idOf = (code) => /^3:\d+$/.test(code || "") ? code.slice(2) : "";
var fileOf = (hist) => path4.join(hist, "nopic.json");
function readMissing(hist) {
  try {
    return JSON.parse(fs4.readFileSync(fileOf(hist), "utf8")) || {};
  } catch {
    return {};
  }
}
function dropMissing(cat, missing) {
  let n = 0;
  for (const r of cat.rows) if (missing[idOf(r[7])]) {
    r[7] = "";
    n++;
  }
  for (const [id, code] of Object.entries(cat.like || {})) if (missing[idOf(code)]) delete cat.like[id];
  return n;
}
async function checkPictures(catalogs, { hist, today: today2, log: log2, seconds = 45, get: get3 = fetch }) {
  const missing = readMissing(hist), day2 = Math.floor(Date.parse(today2) / 864e5), box = /* @__PURE__ */ new Set(), card = /* @__PURE__ */ new Set();
  for (const cat of catalogs.values()) {
    for (const r of cat.rows) {
      const id = idOf(r[7]);
      if (id) (r[3] ? box : card).add(id);
    }
    for (const code of Object.values(cat.like || {})) if (idOf(code)) box.add(idOf(code));
  }
  const turn = (days) => (id) => +id % days === day2 % days;
  const todo = [.../* @__PURE__ */ new Set([...[...box, ...Object.keys(missing)].filter(turn(BOX_DAYS)), ...[...card].filter(turn(CARD_DAYS))])].reverse();
  const until2 = Date.now() + seconds * 1e3, found = [], all = todo.length;
  let back = 0, failed = 0;
  const work = async () => {
    while (todo.length && Date.now() < until2 && failed < 60) {
      const id = todo.pop();
      try {
        const r = await get3(at(id), { method: "HEAD", headers: HEADERS3, signal: AbortSignal.timeout(1e4) });
        const none = r.status === 403 || r.status === 404 || r.ok && String(r.headers.get("etag")).includes(SOON);
        if (none && !missing[id]) {
          missing[id] = today2;
          found.push(id);
        } else if (r.ok && !none && missing[id]) {
          delete missing[id];
          back++;
        }
        if (!none && !r.ok) failed++;
      } catch {
        failed++;
      }
    }
  };
  await Promise.all(Array.from({ length: 16 }, work));
  if (found.length > 20 && found.length > (all - todo.length) / 4) {
    log2(`picture check: ${found.length} of ${all} missing is too many to believe, nothing changed`);
    return [];
  }
  if (found.length || back) fs4.writeFileSync(fileOf(hist), JSON.stringify(missing));
  log2(`picture check: ${all - todo.length} of ${all} looked at, ${found.length} not there, ${back} back, ${Object.keys(missing).length} missing in all${failed ? `, ${failed} without an answer` : ""}`);
  return found;
}

// robot/publishers.js
import fs5 from "node:fs";
import path5 from "node:path";

// robot/japan.json
var japan_default = {
  "463844": "/products/2020/images/1409_S2a_pillow_img.jpg",
  "463849": "~/products/2020/images/1409_S2a_pillow_img.jpg",
  "480154": "/products/2020/images/SD500_PKG_02_HONOO_image.jpg",
  "551851": "~/assets/images/products/archive/sm/sm1-plus_l.jpeg",
  "551956": "/assets/images/products/archive/sm/sm1-plus_l.jpeg",
  "552036": "/assets/images/products/archive/sm/SMH_package_image_01.jpg",
  "552041": "/assets/images/products/archive/sm/SMH_package_image_02.jpg",
  "552046": "/assets/images/products/archive/sm/SMH_package_image_03.jpg",
  "552051": "/assets/images/products/archive/sm/SMH_package_image_04.jpg",
  "552056": "/assets/images/products/archive/sm/SMH_package_image_05.jpg",
  "552061": "/assets/images/products/archive/sm/SMH_package_image_06.jpg",
  "552066": "/assets/images/products/archive/sm/SMH_package_image_08.jpg",
  "552071": "/assets/images/products/archive/sm/SMH_package_image_09.jpg",
  "552076": "/assets/images/products/archive/sm/SMH_package_image_11.jpg",
  "552104": "/assets/images/products/archive/sm/SMD_pkg.jpg",
  "552154": "~/assets/images/products/archive/xy/extend-item-xy-22.jpg",
  "552159": "/assets/images/products/archive/xy/extend-item-xy-22.jpg",
  "552169": "~/assets/images/products/archive/xy/extend-item-xy-21.jpg",
  "552174": "~/assets/images/products/archive/xy/extend-item-xy-20.jpg",
  "552179": "~/assets/images/products/archive/xy/extend-item-xy-19.jpg",
  "552184": "~/assets/images/products/archive/xy/extend-item-xy-18.jpg",
  "552194": "~/assets/images/products/archive/xy/extend-item-xy-16.jpg",
  "552199": "~/assets/images/products/archive/xy/extend-item-xy-15.jpg",
  "552204": "~/assets/images/products/archive/xy/extend-item-xy-14.jpg",
  "552209": "~/assets/images/products/archive/xy/extend-item-xy-13.jpg",
  "552214": "~/assets/images/products/archive/xy/extend-item-xy-12.jpg",
  "552224": "~/assets/images/products/archive/xy/extend-item-xy-10.jpg",
  "552229": "~/assets/images/products/archive/xy/extend-item-xy-9.jpg",
  "552234": "~/assets/images/products/archive/xy/extend-item-xy-8.jpg",
  "552239": "~/assets/images/products/archive/xy/extend-item-xy-6.jpg",
  "552244": "~/assets/images/products/archive/xy/extend-item-xy-7.jpg",
  "552249": "~/assets/images/products/archive/xy/extend-item-xy-5.jpg",
  "552254": "~/assets/images/products/archive/xy/extend-item-xy-4.jpg",
  "552259": "~/assets/images/products/archive/xy/extend-item-xy-3.jpg",
  "552264": "~/assets/images/products/archive/xy/extend-item-xy-2.jpg",
  "552269": "~/assets/images/products/archive/xy/extend-item-xy-1.jpg",
  "552274": "/assets/images/products/archive/xy/extend-item-xy-21.jpg",
  "552279": "/assets/images/products/archive/xy/extend-item-xy-20.jpg",
  "552304": "/assets/images/products/archive/xy/extend-item-xy-15.jpg",
  "552309": "/assets/images/products/archive/xy/extend-item-xy-14.jpg",
  "552314": "/assets/images/products/archive/xy/extend-item-xy-13.jpg",
  "552319": "/assets/images/products/archive/xy/extend-item-xy-12.jpg",
  "552329": "/assets/images/products/archive/xy/extend-item-xy-10.jpg",
  "552334": "/assets/images/products/archive/xy/extend-item-xy-9.jpg",
  "552339": "/assets/images/products/archive/xy/extend-item-xy-8.jpg",
  "552344": "/assets/images/products/archive/xy/extend-item-xy-6.jpg",
  "552349": "/assets/images/products/archive/xy/extend-item-xy-7.jpg",
  "552354": "/assets/images/products/archive/xy/extend-item-xy-5.jpg",
  "552359": "/assets/images/products/archive/xy/extend-item-xy-4.jpg",
  "552364": "/assets/images/products/archive/xy/extend-item-xy-3.jpg",
  "552369": "/assets/images/products/archive/xy/extend-item-xy-2.jpg",
  "552374": "/assets/images/products/archive/xy/extend-item-xy-1.jpg",
  "552384": "/assets/images/products/archive/xy/construct-item-xy-19.jpg",
  "552389": "/assets/images/products/archive/xy/construct-item-xy-18.jpg",
  "552409": "/assets/images/products/archive/xy/construct-item-xy-16.jpg",
  "552439": "/assets/images/products/archive/xy/construct-item-xy-10.jpg",
  "552449": "/assets/images/products/archive/xy/construct-item-xy-8.jpg",
  "552454": "/assets/images/products/archive/xy/construct-item-xy-7.jpg",
  "552459": "/assets/images/products/archive/xy/construct-item-xy-6.jpg",
  "552464": "/assets/images/products/archive/xy/construct-item-xy-5.jpg",
  "562025": "~/assets/images/products/archive/bw/extend-item-bw-17.jpg",
  "562026": "/assets/images/products/archive/bw/extend-item-bw-17.jpg",
  "562027": "/assets/images/products/archive/bw/extend-item-bw-16.jpg",
  "562028": "/assets/images/products/archive/bw/extend-item-bw-14.jpg",
  "562030": "/assets/images/products/archive/bw/extend-item-bw-12.jpg",
  "562031": "/assets/images/products/archive/bw/extend-item-bw-11.jpg",
  "562032": "/assets/images/products/archive/bw/extend-item-bw-10.jpg",
  "562035": "/assets/images/products/archive/bw/extend-item-bw-7.jpg",
  "562036": "/assets/images/products/archive/bw/extend-item-bw-3.jpg",
  "562037": "/assets/images/products/archive/bw/extend-item-bw-5.jpg",
  "562038": "/assets/images/products/archive/bw/extend-item-bw-6.jpg",
  "562039": "/assets/images/products/archive/bw/extend-item-bw-4.jpg",
  "562040": "/assets/images/products/archive/bw/extend-item-bw-2.jpg",
  "562041": "/assets/images/products/archive/bw/extend-item-bw-1.jpg",
  "562042": "~/assets/images/products/archive/bw/extend-item-bw-16.jpg",
  "562043": "~/assets/images/products/archive/bw/extend-item-bw-14.jpg",
  "562045": "~/assets/images/products/archive/bw/extend-item-bw-12.jpg",
  "562046": "~/assets/images/products/archive/bw/extend-item-bw-11.jpg",
  "562047": "~/assets/images/products/archive/bw/extend-item-bw-10.jpg",
  "562050": "~/assets/images/products/archive/bw/extend-item-bw-7.jpg",
  "562051": "~/assets/images/products/archive/bw/extend-item-bw-3.jpg",
  "562052": "~/assets/images/products/archive/bw/extend-item-bw-5.jpg",
  "562053": "~/assets/images/products/archive/bw/extend-item-bw-6.jpg",
  "562054": "~/assets/images/products/archive/bw/extend-item-bw-4.jpg",
  "562055": "~/assets/images/products/archive/bw/extend-item-bw-2.jpg",
  "562056": "~/assets/images/products/archive/bw/extend-item-bw-1.jpg",
  "562059": "/assets/images/products/archive/bw/construct-item-bw-22.jpg",
  "562062": "/assets/images/products/archive/bw/construct-item-bw-20.jpg",
  "562063": "/assets/images/products/archive/bw/construct-item-bw-19.jpg",
  "562064": "/assets/images/products/archive/bw/other-item-bw-6.jpg",
  "562065": "/assets/images/products/archive/bw/construct-item-bw-18.jpg",
  "562067": "/assets/images/products/archive/bw/construct-item-bw-17.jpg",
  "562068": "/assets/images/products/archive/bw/construct-item-bw-15.jpg",
  "562069": "/assets/images/products/archive/bw/construct-item-bw-14.jpg",
  "562071": "/assets/images/products/archive/bw/construct-item-bw-11.jpg",
  "562072": "/assets/images/products/archive/bw/construct-item-bw-10.jpg",
  "562073": "/assets/images/products/archive/bw/construct-item-bw-8.jpg",
  "562074": "/assets/images/products/archive/bw/construct-item-bw-7.jpg",
  "562075": "/assets/images/products/archive/bw/construct-item-bw-6.jpg",
  "562076": "/assets/images/products/archive/bw/construct-item-bw-5.jpg",
  "565945": "/assets/images/products/archive/legend/construct-item-legend-6.jpg",
  "565946": "/assets/images/products/archive/legend/construct-item-legend-7.jpg",
  "565948": "/assets/images/products/archive/legend/construct-item-legend-1.jpg",
  "565949": "/assets/images/products/archive/legend/construct-item-legend-2.jpg",
  "565950": "/assets/images/products/archive/legend/construct-item-legend-3.jpg",
  "565951": "/assets/images/products/archive/legend/construct-item-legend-4.jpg",
  "565953": "~/assets/images/products/archive/legend/extend-item-legend-5.jpg",
  "565954": "~/assets/images/products/archive/legend/extend-item-legend-4.jpg",
  "565955": "~/assets/images/products/archive/legend/extend-item-legend-3.jpg",
  "565956": "~/assets/images/products/archive/legend/extend-item-legend-2.jpg",
  "565957": "~/assets/images/products/archive/legend/extend-item-legend-1.jpg",
  "565958": "/assets/images/products/archive/legend/extend-item-legend-5.jpg",
  "565959": "/assets/images/products/archive/legend/extend-item-legend-4.jpg",
  "565960": "/assets/images/products/archive/legend/extend-item-legend-3.jpg",
  "565961": "/assets/images/products/archive/legend/extend-item-legend-2.jpg",
  "565962": "/assets/images/products/archive/legend/extend-item-legend-1.jpg",
  "566294": "/assets/images/products/archive/dpt/extend-item-dpt-8.jpg",
  "566295": "/assets/images/products/archive/dpt/extend-item-dpt-4.jpg",
  "566296": "/assets/images/products/archive/dpt/extend-item-dpt-2.jpg",
  "566297": "/assets/images/products/archive/dpt/extend-item-dpt-1.jpg",
  "566298": "~/assets/images/products/archive/dpt/extend-item-dpt-8.jpg",
  "566299": "~/assets/images/products/archive/dpt/extend-item-dpt-4.jpg",
  "566300": "~/assets/images/products/archive/dpt/extend-item-dpt-2.jpg",
  "566301": "~/assets/images/products/archive/dpt/extend-item-dpt-1.jpg",
  "566484": "/assets/images/products/archive/dp/construct-item-dp-10.jpg",
  "566487": "/assets/images/products/archive/dp/construct-item-dp-7.jpg",
  "566488": "/assets/images/products/archive/dp/construct-item-dp-6.jpg",
  "566489": "/assets/images/products/archive/dp/construct-item-dp-5.jpg",
  "566494": "~/assets/images/products/archive/dp/extend-item-dp-9.jpg",
  "566495": "~/assets/images/products/archive/dp/extend-item-dp-8.jpg",
  "566496": "~/assets/images/products/archive/dp/extend-item-dp-7.jpg",
  "566497": "~/assets/images/products/archive/dp/extend-item-dp-6.jpg",
  "566498": "~/assets/images/products/archive/dp/extend-item-dp-5.jpg",
  "566499": "~/assets/images/products/archive/dp/extend-item-dp-4.jpg",
  "566501": "~/assets/images/products/archive/dp/extend-item-dp-2.jpg",
  "566502": "~/assets/images/products/archive/dp/extend-item-dp-1.jpg",
  "566503": "/assets/images/products/archive/dp/extend-item-dp-9.jpg",
  "566504": "/assets/images/products/archive/dp/extend-item-dp-8.jpg",
  "566505": "/assets/images/products/archive/dp/extend-item-dp-7.jpg",
  "566507": "/assets/images/products/archive/dp/extend-item-dp-5.jpg",
  "566508": "/assets/images/products/archive/dp/extend-item-dp-4.jpg",
  "566510": "/assets/images/products/archive/dp/extend-item-dp-2.jpg",
  "566511": "/assets/images/products/archive/dp/extend-item-dp-1.jpg",
  "606332": "/assets/images/products/archive/poketMonsterCardGame/extend-item-poketMonsterCardGame-5.jpg",
  "606336": "~/assets/images/products/archive/poketMonsterCardGame/extend-item-poketMonsterCardGame-5.jpg",
  "606734": "~/assets/images/products/archive/neo/extend-item-neo-4.jpg",
  "606737": "/assets/images/products/archive/neo/extend-item-neo-4.jpg",
  "650581": "~/assets/images/products/archive/e/extend-item-e-1.jpg",
  "650582": "~/assets/images/products/archive/e/extend-item-e-3.jpg",
  "650583": "~/assets/images/products/archive/e/extend-item-e-4.jpg",
  "650584": "~/assets/images/products/archive/e/extend-item-e-5.jpg",
  "650585": "~/assets/images/products/archive/e/extend-item-e-6.jpg",
  "650586": "/assets/images/products/archive/e/extend-item-e-1.jpg",
  "650587": "/assets/images/products/archive/e/extend-item-e-3.jpg",
  "650588": "/assets/images/products/archive/e/extend-item-e-4.jpg",
  "650589": "/assets/images/products/archive/e/extend-item-e-5.jpg",
  "650590": "/assets/images/products/archive/e/extend-item-e-6.jpg",
  "761557": "/assets/images/products/archive/pokeCardGame/construct-item-pokeCardGame-19.jpg",
  "761558": "/assets/images/products/archive/pokeCardGame/construct-item-pokeCardGame-18.jpg",
  "761559": "/assets/images/products/archive/pokeCardGame/extend-item-pokeCardGame-9.jpg",
  "761560": "~/assets/images/products/archive/pokeCardGame/extend-item-pokeCardGame-9.jpg",
  "761957": "/assets/images/products/archive/pokeCardGame/construct-item-pokeCardGame-16.jpg",
  "761959": "~/assets/images/products/archive/pokeCardGame/extend-item-pokeCardGame-8.jpg",
  "763462": "/assets/images/products/archive/pokeCardGame/extend-item-pokeCardGame-7.jpg",
  "763463": "~/assets/images/products/archive/pokeCardGame/extend-item-pokeCardGame-7.jpg",
  "764772": "/assets/images/products/archive/pokeCardGame/extend-item-pokeCardGame-6.jpg",
  "764774": "/assets/images/products/archive/pokeCardGame/extend-item-pokeCardGame-5.jpg",
  "764776": "/assets/images/products/archive/pokeCardGame/extend-item-pokeCardGame-4.jpg",
  "764779": "/assets/images/products/archive/pokeCardGame/extend-item-pokeCardGame-3.jpg",
  "764782": "/assets/images/products/archive/pokeCardGame/extend-item-pokeCardGame-2.jpg",
  "764786": "~/assets/images/products/archive/pokeCardGame/extend-item-pokeCardGame-6.jpg",
  "764788": "~/assets/images/products/archive/pokeCardGame/extend-item-pokeCardGame-5.jpg",
  "764789": "~/assets/images/products/archive/pokeCardGame/extend-item-pokeCardGame-4.jpg",
  "764790": "~/assets/images/products/archive/pokeCardGame/extend-item-pokeCardGame-3.jpg",
  "764791": "~/assets/images/products/archive/pokeCardGame/extend-item-pokeCardGame-2.jpg",
  "764871": "/assets/images/products/archive/pokeCardGame/other-item-pokeCardGame-9.jpg",
  "764872": "/assets/images/products/archive/pokeCardGame/other-item-pokeCardGame-8.jpg",
  "764873": "/assets/images/products/archive/pokeCardGame/other-item-pokeCardGame-7.jpg",
  "764876": "/assets/images/products/archive/pokeCardGame/construct-item-pokeCardGame-11.jpg",
  "764877": "/assets/images/products/archive/pokeCardGame/construct-item-pokeCardGame-12.jpg",
  "764878": "/assets/images/products/archive/pokeCardGame/construct-item-pokeCardGame-10.jpg",
  "764885": "/assets/images/products/archive/pokeCardGame/construct-item-pokeCardGame-8.jpg",
  "764886": "/assets/images/products/archive/pokeCardGame/construct-item-pokeCardGame-7.jpg",
  "764887": "/assets/images/products/archive/pokeCardGame/construct-item-pokeCardGame-6.jpg",
  "764888": "/assets/images/products/archive/pokeCardGame/construct-item-pokeCardGame-5.jpg",
  "783872": "/assets/images/products/archive/adv/construct-item-adv-4.jpg",
  "783874": "/assets/images/products/archive/adv/construct-item-adv-3.jpg",
  "783875": "/assets/images/products/archive/adv/construct-item-adv-2.jpg",
  "783876": "/assets/images/products/archive/adv/construct-item-adv-1.jpg",
  "783880": "/assets/images/products/archive/adv/extend-item-adv-3.jpg",
  "783881": "/assets/images/products/archive/adv/extend-item-adv-2.jpg",
  "783882": "/assets/images/products/archive/adv/extend-item-adv-1.jpg",
  "783885": "~/assets/images/products/archive/adv/extend-item-adv-3.jpg",
  "783886": "~/assets/images/products/archive/adv/extend-item-adv-2.jpg",
  "783887": "~/assets/images/products/archive/adv/extend-item-adv-1.jpg",
  "794914": "/products/2024/images/svm1.png",
  "794915": "/products/2024/images/svm2.png",
  "794916": "/products/2024/images/svm3.png",
  "794917": "/products/2024/images/svm4.png",
  "794918": "/products/2024/images/svm5.png",
  "794919": "/products/2024/images/svm6.png",
  "794920": "/products/2024/images/svm7.png",
  "794921": "/products/2024/images/svm8.png",
  "794922": "/products/2024/images/svm9.png",
  "854898": "/products/2023/images/terasutaru_kairyu-.jpg",
  "854899": "/products/2023/images/terasutaru_yokubarisu.jpg"
};

// robot/regions.js
var HEADERS4 = { "User-Agent": "sleeved-price-robot/1.0 (personal collection tracker)" };
var plain5 = (s) => String(s || "").replace(/&amp;/g, "&").replace(/&#0?39;|&rsquo;|&#8217;|’/g, "'").replace(/&ndash;|&#8211;/g, "\u2013").replace(/&quot;/g, '"').replace(/&[a-z]+;|&#\d+;/g, " ").replace(/\s+/g, " ").trim();
var linesOf2 = (html) => String(html).replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, "\n").split("\n").map(plain5).filter(Boolean);
var MONTHS = {
  en: ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"],
  fr: ["janvier", "f\xE9vrier", "mars", "avril", "mai", "juin", "juillet", "ao\xFBt", "septembre", "octobre", "novembre", "d\xE9cembre"]
};
var day = (y, m, d) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
var monthNo = (w) => {
  const x = String(w).toLowerCase();
  for (const l of Object.values(MONTHS)) {
    const i = l.findIndex((m) => m === x || x.length === 3 && m.startsWith(x));
    if (i >= 0) return i + 1;
  }
  return 0;
};
function readDay(s) {
  let m = /(20\d\d)\s*[./年-]\s*(\d{1,2})\s*[./月-]\s*(\d{1,2})/.exec(s);
  if (m) return day(m[1], m[2], m[3]);
  m = new RegExp("(\\p{L}{3,})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(20\\d\\d)", "u").exec(s);
  if (m && monthNo(m[1])) return day(m[3], monthNo(m[1]), m[2]);
  m = new RegExp("(\\d{1,2})(?:er)?\\s+(\\p{L}{3,})\\.?\\s+(20\\d\\d)", "u").exec(s);
  return m && monthNo(m[2]) ? day(m[3], monthNo(m[2]), m[1]) : "";
}
function readRough(s) {
  const m = /(20\d\d)年\s*(\d{1,2})月/.exec(s);
  return m ? day(m[1], m[2], new Date(Date.UTC(+m[1], +m[2], 0)).getUTCDate()) : "";
}
var DATE_WORD = /^(?:release(?: date)?\b|date de sortie|発売日|發售日期)/i;
var CODE2 = /[[【]([A-Z]{1,4}-?\d{1,3})[\]】]/;
function bandaiPage(html) {
  const lines = linesOf2(html), out = [];
  lines.forEach((l, i) => {
    if (!DATE_WORD.test(l)) return;
    const d = readDay(l) || readDay(lines[i + 1] || "");
    const name = `${lines[i - 2] || ""} ${lines[i - 1] || ""}`, code = (CODE2.exec(lines[i - 1] || "") || CODE2.exec(name) || [])[1] || "";
    if (d && code) out.push({ name: plain5((lines[i - 1] || "").replace(/[[【].*/, "")) || plain5((lines[i - 2] || "").replace(/[[【].*/, "")), code, d });
  });
  return out;
}
function koreanPage(html) {
  const lines = linesOf2(html), out = [];
  lines.forEach((l, i) => {
    const m = /^\[([A-Z]{1,3})K-?(\d{1,3})\]\s*(.*)/.exec(l), d = m && readDay(lines[i + 1] || "");
    if (d) out.push({ name: "", code: `${m[1]}-${m[2]}`, d });
  });
  return out;
}
function konamiJapan(html) {
  return [...String(html).matchAll(/p\[\d+\]=(\{.*?\});/g)].map((m) => {
    const get3 = (k) => plain5((new RegExp(`"${k}":"((?:[^"\\\\]|\\\\.)*)"`).exec(m[1]) || [])[1]), url = get3("url"), when = get3("release-date"), d = readDay(when);
    return get3("class-key") === "item" ? null : { name: get3("title").replace(/[－-]\s*(\S.*?\S)\s*[－-]$/, ": $1").replace(/\s+:/, ":"), code: /^[a-z0-9]{3,5}$/.test(url) ? url.toUpperCase() : "", d: d || readRough(when), ...d ? {} : { rough: true } };
  }).filter((x) => x && x.d && x.name);
}
function konamiEurope(html) {
  const lines = linesOf2(html), i = lines.findIndex((l) => /^release date:?$/i.test(l)), d = i > 0 ? readDay(lines[i + 1] || "") : "";
  return d ? { name: lines[i - 1], code: "", d } : null;
}
function pokemonJapan(json) {
  return (json && json.products || []).map((p) => {
    const n = plain5(p.productTitle).normalize("NFKC");
    return { name: (/「(.+)」/.exec(n) || [])[1] || n, code: "", d: readDay(p.releaseDate || "") };
  }).filter((x) => x.d && x.name);
}
var WEST_LANGS = { pokemon: ["EN", "IT", "DE", "FR", "ES"], magic: ["EN", "IT", "DE", "FR", "ES", "JP"], lorcana: ["EN", "IT", "DE", "FR"] };
var westLangs = (game, isSet) => isSet && WEST_LANGS[game] || ["EN"];
var SOURCES = {
  onepiece: [
    [["JP"], "https://www.onepiece-cardgame.com/products/", bandaiPage],
    [["EN-ASIA"], "https://asia-en.onepiece-cardgame.com/products/", bandaiPage],
    [["KO"], "https://onepiece-cardgame.kr/products.do", koreanPage],
    [["FR"], "https://fr.onepiece-cardgame.com/products/", bandaiPage]
  ],
  dragonball: [[["JP"], "https://www.dbs-cardgame.com/fw/jp/products/", bandaiPage], [["EN-ASIA"], "https://www.dbs-cardgame.com/fw/asia-en/products/", bandaiPage]],
  yugioh: [[["JP"], "https://www.yugioh-card.com/japan/products/", konamiJapan]],
  pokemon: ["expansion", "construction"].map((k) => [["JP"], `https://www.pokemon-card.com/products/resultAPI.php?productType=${k}&page=1`, (t2) => pokemonJapan(JSON.parse(t2))])
};
async function otherRegions(game, { get: get3 = fetch, today: today2, log: log2 = () => {
} }) {
  const load4 = async (u) => {
    const r = await get3(u, { headers: HEADERS4, signal: AbortSignal.timeout(25e3) });
    if (!r.ok) throw new Error(`${r.status} for ${u}`);
    return r.text();
  };
  const list2 = [], read = /* @__PURE__ */ new Set(), failed = /* @__PURE__ */ new Set();
  await Promise.all((SOURCES[game] || []).map(async ([langs, url, parse]) => {
    try {
      const got = parse(await load4(url));
      if (!got.length) throw new Error(`nothing readable at ${url}`);
      list2.push(...got.map((x) => ({ ...x, langs })));
      langs.forEach((l) => read.add(l));
    } catch (e) {
      langs.forEach((l) => failed.add(l));
      log2(`releases: ${game} ${langs.join("/")}: ${e.message}`);
    }
  }));
  if (game === "yugioh") {
    const langs = ["EN", "IT", "DE", "FR", "ES"];
    try {
      const slugs = [...new Set([...(await load4("https://www.yugioh-card.com/eu/products/")).matchAll(/\/eu\/product\/([a-z0-9-]+)\//g)].map((m) => m[1]))].slice(0, 12);
      const pages2 = (await Promise.all(slugs.map((s) => load4(`https://www.yugioh-card.com/eu/product/${s}/`).then(konamiEurope).catch(() => null)))).filter((x) => x && x.d >= addDays(today2, -60));
      if (!slugs.length) throw new Error("no products on the European page");
      list2.push(...pages2.map((x) => ({ ...x, langs, west: true })));
      langs.forEach((l) => read.add(l));
    } catch (e) {
      langs.forEach((l) => failed.add(l));
      log2(`releases: yugioh Europe: ${e.message}`);
    }
  }
  return { list: list2, read: [...read], failed: [...failed].filter((l) => !read.has(l)) };
}
function byDays(entries) {
  const m = /* @__PURE__ */ new Map(), done = /* @__PURE__ */ new Set();
  for (const { langs, d, rough } of entries) for (const l of langs) {
    if (done.has(l)) continue;
    done.add(l);
    const k = `${d}|${rough ? 0 : 1}`;
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(l);
  }
  const ORDER = ["EN", "IT", "DE", "FR", "ES", "EN-ASIA", "JP", "KO", "ZH"];
  return [...m].map(([k, l]) => [l.sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b)), k.split("|")[0], +k.split("|")[1]]).sort((a, b) => a[1] < b[1] ? -1 : 1);
}

// robot/publishers.js
var HEADERS5 = { "User-Agent": "sleeved-price-robot/1.0 (personal collection tracker)" };
var DAYS2 = 7;
var HEAVY = 5e5;
var codeKey = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/([A-Z])0+(?=\d)/g, "$1");
function bandaiPictures(html, base) {
  const out = /* @__PURE__ */ new Map();
  for (const li of String(html).split(/<li\b/).slice(1)) {
    const img = /data-src="([^"?]+\.(?:webp|png|jpe?g))/i.exec(li), name = plain5((/<h[34][^>]*>([\s\S]*?)<\/h[34]>/.exec(li) || [])[1]).replace(/<[^>]+>/g, ""), code = (/[[【]([A-Z]{2,4}-?\d{1,3})[\]】]/.exec(name) || [])[1];
    if (!img || !code || /no_?image/i.test(img[1]) || !/ブースター|デッキ|booster|deck/i.test(name) || /スリーブ|ケース|マット|sleeve|playmat|case/i.test(name)) continue;
    if (!out.has(codeKey(code))) out.set(codeKey(code), [codeKey(code), "", /デッキ|deck/i.test(name) ? "deck" : "booster", new URL(img[1], base).href]);
  }
  return [...out.values()];
}
function konamiPictures(html, base) {
  return [...String(html).matchAll(/p\[\d+\]=(\{.*?\});/g)].map((m) => {
    const get3 = (k) => plain5((new RegExp(`"${k}":"((?:[^"\\\\]|\\\\.)*)"`).exec(m[1]) || [])[1]), img = get3("thumbnail"), url = get3("url"), name = get3("title");
    if (!img || /nowprinting/.test(img) || get3("class-key") === "item") return null;
    return [/^[a-z0-9]{3,5}$/.test(url) ? codeKey(url) : "", name.normalize("NFKC"), /\bdeck\b|デッキ/i.test(name) || get3("class-key") === "structure" ? "deck" : /-box\./.test(img) || /^package/.test(img) && !/-pack\./.test(img) || /^PREMIUM PACK 202[1-9]/.test(name) ? "box" : "booster", new URL(img, base).href];
  }).filter(Boolean);
}
var PAGES = {
  onepiece: { parse: bandaiPictures, urls: ["boosters", "decks"].map((k) => `https://www.onepiece-cardgame.com/products/?subcategory=${k}&page=`) },
  dragonball: { parse: bandaiPictures, urls: ["BoosterPack", "StarterDecks"].map((k) => `https://www.dbs-cardgame.com/fw/jp/products/?tags=${k}&page=`) },
  yugioh: { parse: konamiPictures, urls: ["https://www.yugioh-card.com/japan/products/"] }
};
var fileOf2 = (hist) => path5.join(hist, "publishers.json");
async function readPublisher(game, { hist, today: today2, log: log2 = () => {
}, get: get3 = fetch }) {
  const src = PAGES[game];
  if (!src) return [];
  let all = {};
  try {
    all = JSON.parse(fs5.readFileSync(fileOf2(hist), "utf8")) || {};
  } catch {
  }
  const old = all[game];
  if (old && (Date.parse(today2) - Date.parse(old.d)) / 864e5 < DAYS2) return old.list;
  const load4 = async (u) => {
    const r = await get3(u, { headers: HEADERS5, signal: AbortSignal.timeout(25e3) });
    if (!r.ok) throw new Error(`${r.status} for ${u}`);
    return r.text();
  };
  try {
    const list2 = (await Promise.all(src.urls.map(async (u) => {
      if (!u.endsWith("page=")) return src.parse(await load4(u), u);
      const first2 = await load4(`${u}1`), last = Math.min(8, Math.max(1, ...[...first2.matchAll(/[?&;]page=(\d+)/g)].map((m) => +m[1])));
      const rest = await Promise.all(Array.from({ length: last - 1 }, (_, i) => load4(u + (i + 2))));
      return [first2, ...rest].flatMap((h) => src.parse(h, u));
    }))).flat();
    if (!list2.length) throw new Error("nothing readable on its page");
    const known = new Set((old ? old.list : []).map((x) => x[3])), fine = [], todo = [...list2];
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (todo.length) {
        const x = todo.shift();
        if (known.has(x[3])) {
          fine.push(x);
          continue;
        }
        try {
          const r = await get3(x[3], { method: "HEAD", headers: HEADERS5, signal: AbortSignal.timeout(15e3) });
          if (r.ok && /^image\//.test(r.headers.get("content-type") || "") && +(r.headers.get("content-length") || 0) < HEAVY) fine.push(x);
        } catch {
        }
      }
    }));
    all[game] = { d: today2, list: fine.sort((a, b) => a[3] < b[3] ? -1 : 1) };
    fs5.writeFileSync(fileOf2(hist), JSON.stringify(all));
    return all[game].list;
  } catch (e) {
    log2(`${game}: the publisher's page:`, e.message);
    return old ? old.list : [];
  }
}
function addPublisher(cat, list2, { west: west2 = null } = {}) {
  const like = cat.like || (cat.like = {}), langs = inferExpLangs(cat), n = { own: 0, like: 0 }, exp = cat.exp || {}, codes = cat.expCode || {};
  const words = (s) => boxWords(String(s)).sort().join(" "), byCode = /* @__PURE__ */ new Map(), byName = /* @__PURE__ */ new Map(), setCode = /* @__PURE__ */ new Map();
  for (const x of list2) {
    if (x[0]) byCode.set(x[0], byCode.has(x[0]) ? null : x);
    if (x[1]) byName.set(words(x[1]), x);
  }
  for (const [e, c] of Object.entries(codes)) {
    const k = words(exp[e]);
    setCode.set(k, setCode.has(k) && setCode.get(k) !== codeKey(c) ? "" : codeKey(c));
  }
  const abroad = new Set((west2 ? west2.boxes : []).map((b) => [...b.group].sort().join(" ")));
  const japanese = (r) => {
    const l = detectRowLang(["", r[1], r[2], 1], exp[r[2]] || "", langs[String(r[2])] || "");
    return l === "JP" || l === "NON_EN";
  };
  const alsoJapanese = new Set(cat.rows.filter((r) => r[3] === 1 && japanese(r)).map((r) => words(exp[r[2]])));
  for (const r of cat.rows) {
    if (r[3] !== 1 || r[7]) continue;
    const put2 = (code2, own) => {
      if (own) {
        r[7] = code2;
        delete like[r[0]];
        n.own++;
      } else {
        like[r[0]] = code2;
        n.like++;
      }
    };
    const fixed = cat.game === "pokemon" && japan_default[r[0]];
    if (fixed) {
      put2(`https://www.pokemon-card.com${fixed.replace("~", "")}`, fixed[0] !== "~");
      continue;
    }
    if (!list2.length || /\bcase\b|\b\d+ ?x\b|sleeved|bonus pack|binder|only\b/i.test(r[1])) continue;
    const type = typeOf(r), set2 = words(exp[r[2]]), code = codeKey(codes[r[2]]) || setCode.get(set2);
    if (!/^(?:booster|box|deck)$/.test(type)) continue;
    let hit = japanese(r) ? byCode.get(code) : null;
    if (!hit && cat.game === "yugioh" && set2 && (japanese(r) || !(abroad.has(set2) || alsoJapanese.has(set2)))) hit = byName.get(type === "deck" ? words(r[1]) : set2);
    if (!hit || type === "deck" !== (hit[2] === "deck")) continue;
    put2(hit[3], type === hit[2]);
  }
  return n;
}

// robot/links.js
import fs6 from "node:fs";
import path6 from "node:path";
import readline from "node:readline";
import { Readable } from "node:stream";
import { createGunzip } from "node:zlib";
var HEADERS6 = { "User-Agent": "sleeved-price-robot/1.0 (personal collection tracker)", Accept: "application/json" };
var plain6 = (s) => String(s).replace(/\([^)]*\)|\[[^\]]*\]/g, " ");
var codeOf = (s) => (String(s).match(/\(([A-Z]{1,5}\d{0,3}-\d{2,3}[A-Z]?)\b/i) || [])[1] || "";
function fits2(row, us) {
  if (!us || !us.seen) return false;
  const code = codeOf(row[1]);
  if (code && us.number && us.number.toUpperCase() !== code.toUpperCase()) return false;
  return Math.max(coverage(plain6(row[1]), us.name), coverage(plain6(us.name), row[1])) >= 0.5;
}
function dropEmpty(rows2, usList) {
  let n = 0;
  for (const r of rows2) {
    const m = /^3:(\d+)$/.exec(r[7] || "");
    const us = m && usList.get(+m[1]);
    if (us && !us.seen) {
      r[7] = "";
      n++;
    }
  }
  return n;
}
function fillPictures(rows2, links, usList) {
  let n = 0;
  for (const r of rows2) {
    if (r[7]) continue;
    const to = links[r[0]];
    if (!to) continue;
    if (typeof to === "string") r[7] = to;
    else if (fits2(r, usList.get(to))) r[7] = `3:${to}`;
    else continue;
    n++;
  }
  return n;
}
async function scryfallLinks(usList, { get: get3 = fetch, facts = null, names = null } = {}) {
  const load4 = async (url, ms) => {
    const r = await get3(url, { headers: HEADERS6, signal: AbortSignal.timeout(ms) });
    if (!r.ok) throw new Error(`${r.status} for ${url}`);
    return r;
  };
  const files = (await (await load4("https://api.scryfall.com/bulk-data", 2e4)).json()).data || [];
  const file2 = files.find((f) => f.type === "default_cards");
  if (!file2 || !file2.jsonl_download_uri) throw new Error("Scryfall has no card list");
  const res = await load4(file2.jsonl_download_uri, 12e4), links = {};
  for await (const line of readline.createInterface({ input: Readable.fromWeb(res.body).pipe(createGunzip()), crlfDelay: Infinity })) {
    if (line.length < 10) continue;
    const c = JSON.parse(line), us = c.tcgplayer_id && usList.get(+c.tcgplayer_id);
    if (facts) readMagic(facts, c);
    if (!c.cardmarket_id) continue;
    if (names && c.set_name) names.set(+c.cardmarket_id, c.set_name);
    if (us && us.seen) links[c.cardmarket_id] = +c.tcgplayer_id;
    else if (/^(?:highres_scan|lowres)$/.test(c.image_status) && /^[0-9a-f-]{36}$/.test(c.id)) links[c.cardmarket_id] = `5:${c.id}`;
  }
  return links;
}
var fileOf3 = (hist) => path6.join(hist, "links.json");
function readLinks(hist) {
  try {
    return JSON.parse(fs6.readFileSync(fileOf3(hist), "utf8")) || {};
  } catch {
    return {};
  }
}
function learnLinks(hist, cards, catalogs, { pics = /* @__PURE__ */ new Map(), usLists = /* @__PURE__ */ new Map() } = {}) {
  const links = readLinks(hist), empty = /* @__PURE__ */ new Map();
  let n = 0;
  for (const [game, cat] of catalogs) {
    const langs = inferExpLangs(cat);
    for (const r of cat.rows) if (!r[7]) empty.set(+r[0], { r, us: usLists.get(game), lang: r[3] ? detectRowLang(["", r[1], r[2], 1], cat.exp && cat.exp[r[2]] || "", langs[String(r[2])] || "") : "" });
  }
  for (const [ct, , ids, us] of cards || []) {
    const pic = pics.get(ct), boxLangs = new Set((ids || []).map((id) => (empty.get(+id) || {}).lang).filter(Boolean));
    for (const id of ids || []) {
      const at2 = empty.get(+id), had = links[id];
      if (!had && !at2) continue;
      const own = pic && at2 && boxLangs.size < 2 && Math.max(coverage(plain6(at2.r[1]), pic[1]), coverage(plain6(pic[1]), at2.r[1])) >= 0.5 ? pic[0] : "";
      const useful = us && (!at2 || !at2.us || fits2(at2.r, at2.us.get(us)));
      const want = useful ? us : own || (typeof had === "string" ? had : us) || had;
      if (want && want !== had) {
        links[id] = want;
        n++;
      }
    }
  }
  if (n) fs6.writeFileSync(fileOf3(hist), JSON.stringify(links));
  return n;
}

// robot/cardtrader.js
var CT_LANG = {
  EN: "en",
  IT: "it",
  JP: "jp",
  DE: "de",
  FR: "fr",
  ES: "es",
  KO: "ko",
  ZH: "zh-CN"
};
var CT_GAME_RE = {
  pokemon: /pok[eé]mon/i,
  onepiece: /one\s*piece/i,
  dragonball: /dragon\s*ball/i,
  riftbound: /riftbound/i,
  lorcana: /lorcana/i,
  magic: /^magic/i,
  yugioh: /yu-?gi-?oh/i,
  cyberpunk: /cyberpunk/i
};
var sleep = (ms) => new Promise((r) => setTimeout(r, ms));
var round22 = (n) => Math.round(n * 100) / 100;
var toArr = (x) => Array.isArray(x) ? x : x && Array.isArray(x.array) ? x.array : [];
var BP_CACHE_VER = 3;
function cleanSealedForCt(name, expandBareBox = false) {
  let s = String(name || "").replace(/\((?:asia\s+region\s+legal|japanese|english|italian|french|german|spanish|chinese|korean|non-?english)\)/gi, " ").replace(/\[fusion\s+world\]/gi, " ").replace(/^fusion\s+world\s*:\s*/i, " ").replace(/\s+/g, " ").trim();
  if (expandBareBox && /\bbox\b/i.test(s) && !/\b(?:case|bundle|gift|illustration|collector|build|elite|trainer|draft|deck|tin|sleeved|pack|booster\s+box)\b/i.test(s)) {
    s = s.replace(/\bbox\b/i, "booster box");
  }
  return s;
}
function langMatches(propVal, wantLang) {
  const pv = String(propVal || "").trim().toLowerCase();
  if (!pv) return true;
  const ct = String(CT_LANG[wantLang] || "").toLowerCase();
  if (!ct) return false;
  if (wantLang === "JP") return pv === "ja" || pv === "jp" || pv === "japanese";
  if (wantLang === "ZH") return pv.startsWith("zh") || pv === "chinese";
  return pv === ct || pv.startsWith(ct + "-") || pv.startsWith(ct + "_");
}
function extractEurPrice(item) {
  if (item && item.price && typeof item.price.cents === "number") {
    const cur = String(item.price.currency || "EUR").toUpperCase();
    if (cur !== "EUR") return null;
    return item.price.cents > 0 ? item.price.cents / 100 : null;
  }
  if (item && typeof item.price_cents === "number") {
    const cur = String(item.price_currency || "EUR").toUpperCase();
    if (cur !== "EUR") return null;
    return item.price_cents > 0 ? item.price_cents / 100 : null;
  }
  return null;
}
var INHERENT_FOIL_RE = /\b(?:alternate|alt\s*art|parallel|special|secret|energy\s+marker|token|sp|scr|manga|super\s+rare|full\s+art)\b/i;
function computeCtQuote(items, { lang: lang2, kind = "single", foil = false, name = "", today: today2 }) {
  if (!Array.isArray(items) || !items.length) return null;
  const runPass = (strictFoil) => {
    const all = [], preferred = [];
    for (const item of items) {
      if (!item || item.graded === true || item.on_vacation === true) continue;
      if (item.bundle_size != null && Number(item.bundle_size) > 1) continue;
      const props = item.properties_hash || item.properties || {};
      let langOk = true;
      for (const [k, v] of Object.entries(props)) {
        if (k === "language" || k.endsWith("_language")) {
          if (!langMatches(v, lang2)) {
            langOk = false;
            break;
          }
        }
      }
      if (!langOk) continue;
      if (kind === "single" && strictFoil) {
        let foilPropFound = false, isFoil = false;
        for (const [k, v] of Object.entries(props)) {
          if (k === "foil" || k.endsWith("_foil") || k === "pokemon_reverse") {
            foilPropFound = true;
            if (v === true || v === "true" || v === 1 || v === "1") isFoil = true;
          }
        }
        if (foilPropFound && isFoil !== !!foil) continue;
      }
      const eur = extractEurPrice(item);
      if (eur == null) continue;
      all.push(eur);
      if (kind === "single") {
        const cond = String(props.condition || item.condition || "").trim().toLowerCase();
        if (!cond || /mint|near\s*mint|slightly\s*played|excellent/i.test(cond)) preferred.push(eur);
      } else {
        preferred.push(eur);
      }
    }
    return preferred.length ? preferred : all;
  };
  let pool = runPass(true);
  if (!pool.length && kind === "single") {
    const rarities = items.map((it) => String((it && (it.properties_hash || it.properties) || {}).dragonball_rarity || (it && (it.properties_hash || it.properties) || {}).onepiece_rarity || "")).join(" ");
    if (foil || INHERENT_FOIL_RE.test(`${name} ${rarities}`)) {
      pool = runPass(false);
    }
  }
  if (!pool.length) return null;
  pool.sort((a, b) => a - b);
  const low = round22(pool[0]);
  const trend = pool.length >= 2 ? round22(Math.min((pool[0] + pool[1]) / 2, pool[0] * 1.15)) : low;
  return { trend, low, count: pool.length, source: "cardtrader", lang: lang2, d: today2 };
}
function isReliableCtQuote(ctQuote, cmQuote, lang2 = "", kind = "") {
  if (!ctQuote || !(ctQuote.trend > 0)) return false;
  const count = +ctQuote.count || 0;
  if (kind === "single" && cmQuote && +cmQuote.low > 0 && ctQuote.low >= +cmQuote.low && ctQuote.low <= +cmQuote.trend) return true;
  if (count < 3) return false;
  const cmRef = cmQuote ? +cmQuote.trend || +cmQuote.low || 0 : 0;
  if (cmRef > 0) {
    if (count < 8 && ctQuote.trend > cmRef * 1.25) return false;
    if (["JP", "ZH", "KO"].includes(String(lang2 || "").toUpperCase()) && ctQuote.trend > cmRef * 1.4) return false;
  }
  return true;
}
function cardNumFromName(name) {
  const m = String(name || "").match(/#([A-Za-z]*\d+[A-Za-z]*)\b|\b([A-Za-z]*\d+)\s*\/\s*\d+\b|\b(?:OP|EB|ST|PRB)\d{2}-(\d{3})\b|\b((?:FB|FS|SB|ST|BT|TB|DB|EB|EX|SD|FP|PR)\d{0,2}-\d{2,3}[A-Z]?)\b/i);
  return m ? (m[1] || m[2] || m[3] || m[4]).replace(/^0+/, "").toLowerCase() : null;
}
function ctClient({ token, baseUrl = "https://api.cardtrader.com/api/v2", pause: pause2 = 110, timeout = 15e3 }) {
  const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(baseUrl);
  return async (endpoint) => {
    const url = `${baseUrl.replace(/\/$/, "")}${endpoint}`;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        if (!isLocal) await sleep(pause2);
        const res = await fetch(url, {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/json",
            "User-Agent": "sleeved-price-robot/1.0 (personal collection tracker)"
          },
          signal: AbortSignal.timeout(timeout)
        });
        if (res.status === 404) return null;
        if (res.status === 429 || res.status >= 500) {
          if (attempt < 3) {
            await sleep(isLocal ? 50 : 1200 * attempt);
            continue;
          }
          throw new Error(`${res.status} for ${endpoint}`);
        }
        if (!res.ok) throw new Error(`${res.status} for ${endpoint}`);
        return await res.json();
      } catch (e) {
        if (attempt === 3) throw e;
        await sleep(isLocal ? 50 : 800 * attempt);
      }
    }
    return null;
  };
}
async function fetchCardTraderLangQuotes(state, { token, baseUrl = "https://api.cardtrader.com/api/v2", bpCache = {}, today: today2, log: log2 = console.log, catalogsByGame = null, baseQuotes = null, entries = null, wanted: wanted2 = [] }) {
  if (!token) {
    log2("cardtrader: CARDTRADER_TOKEN not set, skipping per-language quotes");
    return { quotes: {}, asks: {}, fetched: 0, mapped: 0 };
  }
  const expLangsByGame = /* @__PURE__ */ new Map();
  const rowsByGameId = /* @__PURE__ */ new Map();
  if (catalogsByGame) {
    for (const [game, cat] of catalogsByGame.entries()) {
      if (!cat || !Array.isArray(cat.rows)) continue;
      expLangsByGame.set(game, inferExpLangs(cat));
      rowsByGameId.set(game, new Map(cat.rows.map((r) => [+r[0], r])));
    }
  }
  const lotLangsByPid = langsByProduct(state);
  const targetMap = /* @__PURE__ */ new Map();
  for (const p of list(state, "products")) {
    if (!p || !p.cm || !p.cm.id || p.kind === "graded") continue;
    const lset = lotLangsByPid.get(p.id);
    const lang2 = p.lang || (lset && lset.size === 1 ? [...lset][0] : "");
    if (!lang2 || !CT_LANG[lang2]) continue;
    const cat = catalogsByGame ? catalogsByGame.get(p.game) : null;
    const catRow = rowsByGameId.get(p.game)?.get(+p.cm.id) || null;
    const expLangs = expLangsByGame.get(p.game) || null;
    const rowLang = detectRowLang(
      catRow || [p.cm.id, p.name || "", 0, p.kind === "sealed" ? 1 : 0, null, null, null, ""],
      cat && cat.exp && catRow && cat.exp[catRow[2]] || p.set || "",
      expLangs && catRow && expLangs[String(catRow[2])] || ""
    );
    if (rowLang === lang2) {
      log2(`cardtrader skip dedicated ${lang2} CM product: ${p.game}:${p.cm.id} (${p.name})`);
      continue;
    }
    const key = cmLangKey(p, lang2);
    if (!key || targetMap.has(key)) continue;
    targetMap.set(key, { key, product: p, lang: lang2 });
  }
  const targets = [...targetMap.values()];
  const all = [...targets, ...wanted2.filter((p) => p && p.cm && p.cm.id).map((product) => ({ product }))];
  if (!all.length) return { quotes: {}, asks: {}, fetched: 0, mapped: 0 };
  const ctGet = ctClient({ token, baseUrl });
  for (const { product: p } of all) {
    const ck = `${p.game}:${p.cm.id}`, e = entries && entries.get(ck);
    if (e && (bpCache[ck] || {}).bpId !== e.id) bpCache[ck] = { bpId: e.id, tried: today2, v: BP_CACHE_VER };
  }
  const needsDiscovery = all.some(({ product: p }) => {
    const ck = `${p.game}:${p.cm.id}`;
    const c = bpCache[ck];
    if (!c) return true;
    if (c.v !== BP_CACHE_VER && p.kind === "sealed") return true;
    if (c.bpId) return false;
    if (c.v !== BP_CACHE_VER) return true;
    return (Date.parse(today2) - Date.parse(c.tried || "2000-01-01")) / 864e5 >= 3;
  });
  let games = null;
  let expansions = null;
  const bpByExp = /* @__PURE__ */ new Map();
  if (needsDiscovery) {
    games = toArr(await ctGet("/games"));
    expansions = toArr(await ctGet("/expansions"));
  }
  let mapped = 0;
  for (const { product: p } of all) {
    const ck = `${p.game}:${p.cm.id}`;
    const cached = bpCache[ck];
    const staleSealed = cached && p.kind === "sealed" && cached.v !== BP_CACHE_VER;
    if (cached && !staleSealed && (cached.bpId || cached.v === BP_CACHE_VER && (Date.parse(today2) - Date.parse(cached.tried || "2000-01-01")) / 864e5 < 3)) {
      if (cached.bpId) mapped++;
      continue;
    }
    if (!Array.isArray(games) || !Array.isArray(expansions)) continue;
    const gRe = CT_GAME_RE[p.game];
    const gameObj = gRe ? games.find((g) => gRe.test(String(g.name || "") + " " + String(g.display_name || ""))) : null;
    if (!gameObj) {
      bpCache[ck] = { bpId: null, tried: today2, v: BP_CACHE_VER };
      continue;
    }
    const gameExps = expansions.filter((e) => +e.game_id === +gameObj.id);
    const ranked = gameExps.map((e) => ({
      e,
      s: Math.max(p.set ? coverage(p.set, e.name || "") : 0, coverage(e.name || "", `${p.name || ""} ${p.set || ""}`))
    })).sort((a, b) => b.s - a.s);
    const pool = gameExps.length <= 40 ? ranked : ranked.filter((x) => x.s > 0.2).slice(0, 8);
    const cmIdNum = +p.cm.id;
    let foundBpId = null;
    let fallbackBp = null, fallbackSc = 0.85;
    const wantNum = cardNumFromName(p.name);
    for (const { e, s } of pool) {
      let bps = bpByExp.get(e.id);
      if (bps === void 0) {
        const res = await ctGet(`/blueprints/export?expansion_id=${e.id}`);
        bps = toArr(res);
        bpByExp.set(e.id, bps);
      }
      for (const bp of bps) {
        if (Array.isArray(bp.card_market_ids) && bp.card_market_ids.map(Number).includes(cmIdNum)) {
          foundBpId = +bp.id;
          break;
        }
        const bpLabel = [bp.name, bp.version].filter(Boolean).join(" ");
        if (s >= 0.45 && bpLabel) {
          if (p.kind === "sealed") {
            const wantBox = /\bbooster\s+box\b/i.test(p.name || "") && !/\bcase\b/i.test(p.name || "");
            const cleanP = cleanSealedForCt(p.name, false);
            const cleanBpName = cleanSealedForCt(bp.name || "", wantBox);
            const cleanBpFull = cleanSealedForCt(bpLabel, wantBox);
            if (compatibleSealed(cleanP, cleanBpFull)) {
              const sc = Math.max(sealedNameScore(cleanP, cleanBpName), sealedNameScore(cleanP, cleanBpFull));
              if (sc > fallbackSc || sc === fallbackSc && !fallbackBp) {
                fallbackSc = sc;
                fallbackBp = +bp.id;
              }
            }
          } else if (p.kind === "single") {
            const bpNum = cardNumFromName(bpLabel) || (bp.collector_number ? String(bp.collector_number).replace(/^0+/, "").toLowerCase() : null);
            if (!wantNum || !bpNum || wantNum === bpNum) {
              const sc = nameScore(p.name, bpLabel);
              if (sc >= fallbackSc) {
                fallbackSc = sc;
                fallbackBp = +bp.id;
              }
            }
          }
        }
      }
      if (foundBpId) break;
    }
    const bpId = foundBpId || fallbackBp || null;
    const altBpId = foundBpId && fallbackBp && fallbackBp !== foundBpId ? fallbackBp : null;
    bpCache[ck] = { bpId, ...altBpId ? { altBpId } : {}, tried: today2, v: BP_CACHE_VER };
    if (bpId) mapped++;
  }
  const mpMemo = /* @__PURE__ */ new Map();
  const quotes = {}, asks = {};
  let fetched = 0;
  for (const { key, product: p, lang: lang2 } of targets) {
    const c = bpCache[`${p.game}:${p.cm.id}`];
    if (!c || !c.bpId) continue;
    const ctLang = CT_LANG[lang2];
    const tryBp = async (bpId) => {
      const mk = `${bpId}:${ctLang}`;
      let items = mpMemo.get(mk);
      if (items === void 0) {
        let res = null;
        try {
          res = await ctGet(`/marketplace/products?blueprint_id=${bpId}&language=${encodeURIComponent(ctLang)}`);
        } catch (e) {
          if (/^400\b/.test(String(e.message || ""))) {
            try {
              res = await ctGet(`/marketplace/products?blueprint_id=${bpId}`);
            } catch (e2) {
              log2(`cardtrader skip ${key}:`, e2.message);
              return null;
            }
          } else {
            log2(`cardtrader skip ${key}:`, e.message);
            return null;
          }
        }
        items = Array.isArray(res) ? res : res && (res[String(bpId)] || Object.values(res).find(Array.isArray)) || [];
        mpMemo.set(mk, items);
      }
      return computeCtQuote(items, { lang: lang2, kind: p.kind, foil: !!p.cm.foil, name: p.name, today: today2 });
    };
    let usedBpId = c.bpId;
    let q = await tryBp(c.bpId);
    if (!q && c.altBpId) {
      q = await tryBp(c.altBpId);
      if (q) usedBpId = c.altBpId;
    }
    if (q) {
      if ((entries && entries.get(`${p.game}:${p.cm.id}`) || {}).mixed) {
        log2(`cardtrader skip ${key}: its entry covers two versions`);
        continue;
      }
      asks[key] = [q.low, q.count];
      const cmQ = baseQuotes ? baseQuotes[cmKey(p)] : null;
      if (!isReliableCtQuote(q, cmQ, lang2, p.cm.foil ? "" : p.kind)) {
        log2(`cardtrader skipped inflated/thin ${key} (CT \u20AC${q.trend} x${q.count} vs CM \u20AC${cmQ && (cmQ.trend || cmQ.low) || "?"})`);
        continue;
      }
      quotes[key] = { ...q, bpId: usedBpId };
      fetched++;
    } else if (mpMemo.has(`${usedBpId}:${ctLang}`)) asks[key] = [0, 0];
  }
  log2(`cardtrader: priced ${fetched}/${targets.length} language-specific products (${mapped} mapped)`);
  return { quotes, asks, fetched, mapped };
}

// robot/meta.js
import fs7 from "node:fs";
import os from "node:os";
import path7 from "node:path";
import { execFile } from "node:child_process";
import { gzipSync as gzipSync2 } from "node:zlib";

// src/core/meta.js
function sureRate([w, l]) {
  const n = w + l, z = 1.96;
  if (!n) return 0;
  const p = w / n;
  return (p + z * z / (2 * n) - z * Math.sqrt((p * (1 - p) + z * z / (4 * n)) / n)) / (1 + z * z / n);
}
function sortDecks(format, by = "best") {
  const list2 = format.decks.map((d, i) => ({ d, i, name: format.names[i], share: d.u / (format.seen || format.players) }));
  const strength = (x) => format.one ? x.d.sum : format.matches ? sureRate(x.d.r) : x.d.top + x.d.win * 2;
  const tried = (x) => format.matches && !format.one && x.d.r[0] + x.d.r[1] < 20 ? 0 : 1;
  return list2.sort((a, b) => (by === "played" ? b.d.u - a.d.u : tried(b) - tried(a) || strength(b) - strength(a)) || b.d.u - a.d.u);
}

// robot/meta.js
var API = "https://play.limitlesstcg.com/api";
var HEADERS7 = { "User-Agent": "sleeved-price-robot/1.0 (personal collection tracker)", Accept: "application/json" };
var PLACES = {
  pokemon: { id: "PTCG", formats: ["STANDARD"], least: 64, days: 28 },
  onepiece: { id: "OP", formats: ["STANDARD", ""], least: 8, days: 45 },
  lorcana: { id: "LORCANA", formats: ["CONSTRUCTED", ""], least: 16, days: 60 },
  riftbound: { id: "RB", formats: null, least: 16, days: 60 },
  dragonball: { id: "FW", formats: null, least: 16, days: 60 }
};
function asker({ until: until2, get: get3 = fetch }) {
  return async (p) => {
    for (let i = 0; i < 3; i++) {
      const r = await get3(API + p, { headers: HEADERS7, signal: AbortSignal.timeout(3e4) }), m = /r=(\d+); t=(\d+)/.exec(r.headers.get("ratelimit") || ""), wait = m ? (+m[2] + 1) * 1e3 : 6e4;
      if (r.ok) {
        const j = await r.json();
        if (m && +m[1] <= 2) {
          if (Date.now() + wait > until2) throw new Error("enough for tonight");
          await pause(wait);
        }
        return j;
      }
      if (r.status !== 429) throw new Error(`${r.status} for ${p}`);
      if (Date.now() + wait > until2) throw new Error("enough for tonight");
      await pause(wait);
    }
    throw new Error("too busy");
  };
}
var wanted = (x, place, since, now = Date.now()) => x.players >= place.least && String(x.date).slice(0, 10) >= since && Date.parse(x.date) < now - 12 * 36e5 && (!place.formats || place.formats.includes(x.format || ""));
async function readTournaments({ games, before: before2, hist, today: today2, log: log2 = console.log, minutes = 5.5, get: get3 }) {
  const out = {}, ask = asker({ until: Date.now() + minutes * 6e4, get: get3 });
  try {
    for (const game of games.filter((g) => PLACES[g])) {
      const place = PLACES[game], since = dayBefore(today2, place.days), old = before2(`meta-log-${game}.json.gz`) || packed(path7.join(hist, `meta-seed-${game}.json.gz`)) || { ev: [] };
      out[game] = { old: old.ev.filter((e) => e.d >= since), fresh: [] };
    }
    const todo = [];
    for (const game of Object.keys(out)) {
      const known = new Set(out[game].old.map((e) => e.id));
      for (const x of await ask(`/tournaments?game=${PLACES[game].id}&limit=200`)) if (!known.has(x.id) && wanted(x, PLACES[game], dayBefore(today2, PLACES[game].days))) todo.push([game, x]);
    }
    todo.sort((a, b) => b[1].players - a[1].players);
    for (const [game, x] of todo) out[game].fresh.push({ details: await ask(`/tournaments/${x.id}/details`), standings: await ask(`/tournaments/${x.id}/standings`), pairings: await ask(`/tournaments/${x.id}/pairings`) });
  } catch (e) {
    log2("tournaments:", e.message);
  }
  return out;
}
var cardsIn = (list2) => Object.values(list2 || {}).flat().filter((c) => c && c.name);
function finder(cat, facts = null) {
  const memo = /* @__PURE__ */ new Map(), coded = ["onepiece", "dragonball"].includes(cat.game), alias = facts && facts.alias || {};
  return ({ name: said2, set: set2 = "", number = "" }) => {
    const name = alias[plainName(said2)] || said2;
    const k = `${set2}|${number}|${name}`;
    if (!memo.has(k)) {
      const f = findCard(coded ? { name, code: `${set2}-${number}`.toUpperCase() } : { name, set: set2, number: String(number).replace(/^0+(?=\d)/, "") }, cat);
      memo.set(k, f && (f.sure || cardKey2(cat.game, f.row[1]) === cardKey2(cat.game, name)) ? +f.row[0] : 0);
    }
    return memo.get(k);
  };
}
function digest({ details, standings, pairings }, find) {
  const decks = [], at2 = /* @__PURE__ */ new Map(), who = [], lists = [], seat = /* @__PURE__ */ new Map(), m = [];
  for (const s of standings) {
    const id = s.deck && s.deck.id || "";
    if (id && !at2.has(id)) at2.set(id, decks.push([id, s.deck.name || id]) - 1);
    const cards = cardsIn(s.decklist), flat2 = cards.flatMap((c) => [find(c) || String(c.name).slice(0, 60), +c.count || 1]);
    const li = cards.length && flat2.filter((x) => typeof x === "string").length <= 3 ? lists.push(flat2) - 1 : -1;
    seat.set(s.player, who.push([String(s.name || "").slice(0, 30), String(s.country || "").slice(0, 2), id ? at2.get(id) : -1, +s.placing || 0, li]) - 1);
  }
  const rounds = [...new Set(pairings.map((p) => (+p.phase || 1) * 1e3 + (+p.round || 0)))].sort((a, b) => a - b), final = new Map(rounds.map((r, i) => [r, i + 1]));
  for (const p of pairings) {
    const a = seat.get(p.player1), b = seat.get(p.player2);
    if (a == null) continue;
    m.push(final.get((+p.phase || 1) * 1e3 + (+p.round || 0)), a, b ?? -1, p.winner === p.player1 ? 1 : p.winner != null && p.winner === p.player2 ? 2 : +p.winner === -1 ? 3 : 0);
  }
  return { id: details.id, n: String(details.name || "").replace(/\s+/g, " ").trim().slice(0, 70), d: String(details.date).slice(0, 10), p: +details.players || standings.length, o: details.isOnline === false ? 0 : 1, h: String(details.organizer && details.organizer.name || "").slice(0, 40), decks, who, lists, m };
}
var ARCHIVE = "https://github.com/Jiliac/MTGODecklistCache.git";
var ONLINE = "Tournaments/mtgo.com_limited_data";
var MELEE = "Tournaments/melee.gg";
var MAGIC2 = ["Standard", "Pioneer", "Modern", "Pauper", "Legacy", "Vintage"];
var run = (cmd, args, cwd) => new Promise((ok, no) => execFile(cmd, args, { cwd, timeout: 9e4, maxBuffer: 1 << 26 }, (e, out) => e ? no(new Error(String(e.message).slice(0, 200))) : ok(out)));
async function readMagicOnline({ today: today2, days = 28, melee = 45, log: log2 = console.log }) {
  const dir = fs7.mkdtempSync(path7.join(os.tmpdir(), "sleeved-mtgo-")), out = [];
  try {
    await run("git", ["clone", "-q", "--depth", "1", "--filter=blob:none", "--no-checkout", ARCHIVE, "r"], dir);
    const at2 = path7.join(dir, "r"), folders = (n) => Array.from({ length: n }, (_, i) => dayBefore(today2, i).replace(/-/g, "/")), sets = [[ONLINE, folders(days)], [MELEE, folders(melee)]];
    await run("git", ["sparse-checkout", "set", "--no-cone", ...sets[0][1].flatMap((d) => ["challenge", "qualifier"].map((k) => `/${ONLINE}/${d}/*${k}*`)), ...sets[1][1].map((d) => `/${MELEE}/${d}/*`)], at2);
    await run("git", ["checkout", "-q"], at2);
    for (const [folder, dates] of sets) for (const d of dates) {
      const f = path7.join(at2, folder, d);
      if (fs7.existsSync(f)) for (const n of fs7.readdirSync(f)) try {
        out.push(JSON.parse(fs7.readFileSync(path7.join(f, n), "utf8")));
      } catch {
      }
    }
  } catch (e) {
    log2("magic online:", e.message);
  } finally {
    fs7.rmSync(dir, { recursive: true, force: true });
  }
  return out.filter((x) => x.Tournament && MAGIC2.includes(x.Tournament.Formats) && Array.isArray(x.Decks));
}
var placeOf = (s) => +(/^(\d+)/.exec(String(s || "")) || [])[1] || 0;
var wonBy = (s) => {
  const m = /^(\d+)-(\d+)/.exec(String(s || ""));
  return !m || +m[1] === +m[2] ? 0 : +m[1] > +m[2] ? 1 : 2;
};
function magicEvents(files, find, format) {
  return files.filter((x) => x.Tournament.Formats === format).map((x) => {
    const lists = [], sides = [], who = [], seat = /* @__PURE__ */ new Map(), m = [], T = x.Tournament, melee = /melee\.gg/.test(T.Uri || ""), stands = x.Standings || [], name = (s) => String(s || "").trim();
    const part = (l) => (l || []).flatMap((c) => {
      return [find({ name: c.CardName }) || String(c.CardName).slice(0, 60), +c.Count || 1];
    });
    const strange = (l) => l.filter((x2) => typeof x2 === "string").length;
    const at2 = (p) => {
      const k = name(p).toLowerCase();
      if (!k || k === "-" || k === "bye") return -1;
      if (!seat.has(k)) seat.set(k, who.push([name(p).slice(0, 30), "", -1, 0, -1]) - 1);
      return seat.get(k);
    };
    for (const d of x.Decks) {
      const i = at2(d.Player), cards = part(d.Mainboard);
      if (i < 0 || who[i][4] >= 0) continue;
      who[i][3] = placeOf(d.Result);
      if (strange(cards) <= 3 && cards.length >= 10) {
        sides.push(part(d.Sideboard));
        who[i][4] = lists.push(cards) - 1;
      }
    }
    for (const s of stands) {
      const i = melee ? at2(s.Player) : seat.get(name(s.Player).toLowerCase()) ?? -1;
      if (i < 0) continue;
      if (!who[i][3]) who[i][3] = +s.Rank || 0;
      if (+s.Wins + +s.Losses > 0) who[i][5] = [+s.Wins, +s.Losses, +s.Draws || 0];
    }
    (x.Rounds || []).forEach((r, n) => {
      const had = /* @__PURE__ */ new Set();
      for (const g of r.Matches || []) {
        const a = at2(g.Player1), b = at2(g.Player2), pair = `${Math.min(a, b)}|${Math.max(a, b)}`;
        if (a >= 0 && b >= 0) {
          if (had.has(pair)) continue;
          had.add(pair);
        }
        if (a >= 0) m.push(n + 1, a, b, b < 0 ? 1 : wonBy(g.Result));
        else if (b >= 0) m.push(n + 1, b, -1, 1);
      }
    });
    return { id: (melee ? "melee-" : "") + String(T.Uri || "").split("/").pop(), u: T.Uri, n: name(T.Name).slice(0, 70), d: String(T.Date).slice(0, 10), p: melee ? Math.max(stands.length, who.length) : 0, o: melee ? 2 : 1, h: melee ? "Melee" : "Magic Online", decks: [], who, lists, sides, m };
  }).filter((e) => e.lists.length >= 8);
}
function groupLists(events, cat, facts) {
  const all = events.flatMap((e) => e.who.filter((w) => w[4] >= 0).map((w) => ({ e, w, cards: e.lists[w[4]] }))), keyOf = /* @__PURE__ */ new Map(), seen = /* @__PURE__ */ new Map();
  const key = (id) => {
    if (!keyOf.has(id)) {
      const row = cat.byId.get(id), f = row && factOf(facts, cat.game, row[1]);
      keyOf.set(id, !row || f && /land/.test(f.kind) ? "" : sameKey(cat.game, row[1]));
    }
    return keyOf.get(id);
  };
  for (const x of all) {
    x.v = /* @__PURE__ */ new Map();
    for (let i = 0; i < x.cards.length; i += 2) {
      const k = key(x.cards[i]);
      if (k) x.v.set(k, (x.v.get(k) || 0) + x.cards[i + 1]);
    }
    for (const k of x.v.keys()) seen.set(k, (seen.get(k) || 0) + 1);
  }
  const rare = (k) => Math.log(1 + all.length / (seen.get(k) || 1));
  const like = (v, g) => {
    let same3 = 0, sum = 0;
    const keys = /* @__PURE__ */ new Set([...v.keys(), ...g.sum.keys()]);
    for (const k of keys) {
      const a = v.get(k) || 0, b = (g.sum.get(k) || 0) / g.n, r = rare(k);
      same3 += Math.min(a, b) * r;
      sum += Math.max(a, b) * r;
    }
    return sum ? same3 / sum : 0;
  };
  const join = (g, x) => {
    g.n++;
    g.list.push(x);
    for (const [k, n] of x.v) g.sum.set(k, (g.sum.get(k) || 0) + n);
  };
  let groups = [];
  for (let round = 0; round < 3; round++) {
    const next = groups.filter((g) => g.n >= 3).map((g) => ({ n: g.n, sum: g.sum, list: [], more: { n: 0, sum: /* @__PURE__ */ new Map(), list: [] } }));
    for (const x of all) {
      let best = null, top = 0.3;
      for (const g of next) {
        const s = like(x.v, g);
        if (s > top) {
          top = s;
          best = g;
        }
      }
      if (!best) next.push(best = { n: 1, sum: new Map(x.v), list: [], more: { n: 0, sum: /* @__PURE__ */ new Map(), list: [] } });
      join(best.more, x);
      if (!round && best.n < 200) {
        best.n++;
        for (const [k, n] of x.v) best.sum.set(k, (best.sum.get(k) || 0) + n);
      }
    }
    groups = next.map((g) => g.more).filter((g) => g.n);
  }
  const names = /* @__PURE__ */ new Set();
  groups.sort((a, b) => b.n - a.n).forEach((g) => {
    const part = (k) => g.list.filter((x) => x.v.has(k)).length / g.n;
    const telling = [...g.sum].map(([k, n]) => [k, part(k), n / g.n]).filter(([, p]) => p >= 0.5).sort((a, b) => b[1] * b[2] * rare(b[0]) - a[1] * a[2] * rare(a[0])).map(([k]) => k);
    const title = (k) => {
      for (const [id, x] of keyOf) if (x === k) return String(cat.byId.get(id)[1]).replace(/\s*[([].*$/, "").replace(/ \/\/.*$/, "");
      return k;
    };
    let name = telling.slice(0, 2).map(title).join(" & ");
    for (let i = 2; names.has(name) && i < telling.length; i++) name = `${title(telling[0])} & ${title(telling[i])}`;
    names.add(name);
    g.id = telling.slice(0, 2).join("+").replace(/ /g, "-") || "other";
    g.name = name;
    for (const x of g.list) {
      let i = x.e.decks.findIndex((d) => d[0] === g.id);
      if (i < 0) i = x.e.decks.push([g.id, g.name]) - 1;
      x.w[2] = i;
    }
  });
  return groups.length;
}
function titles(decks) {
  const same3 = /* @__PURE__ */ new Map();
  for (const d of decks) if (d.name) same3.set(d.name, (same3.get(d.name) || 0) + 1);
  return (d) => d && d.name ? /^[A-Z0-9]+-\d+$/.test(d.id) && same3.get(d.name) > 1 ? `${d.name} (${d.id})` : d.name : "";
}
var LED = ["onepiece", "dragonball"];
var leadOf = (id, cat) => LED.includes(cat.game) ? cat.rows.filter((r) => !r[3] && cardKey2(cat.game, r[1]) === id) : [];
var DECKS = 40;
var RUNS = 8;
function analyse(events, { cat, facts, today: today2, k = "" }) {
  const by = /* @__PURE__ */ new Map(), get3 = (id, name) => {
    if (!by.has(id)) by.set(id, { id, name, u: 0, r: [0, 0, 0], top: 0, win: 0, now: 0, lists: 0, lr: [0, 0], vs: /* @__PURE__ */ new Map(), cards: /* @__PURE__ */ new Map(), runs: [] });
    return by.get(id);
  };
  const recent = dayBefore(today2, 8), other = (id) => !id || id === "other";
  let players = 0, seen = 0, lists = 0, matches = 0, newer = 0;
  const keyOf = /* @__PURE__ */ new Map(), key = (id) => {
    if (!keyOf.has(id)) {
      const row = cat.byId.get(id);
      keyOf.set(id, row ? sameKey(cat.game, row[1]) : "");
    }
    return keyOf.get(id);
  };
  events.forEach((e, ei) => {
    const deckOf = (i) => e.who[i] && e.who[i][2] >= 0 ? e.decks[e.who[i][2]][0] : "", own = e.who.map(() => ({ r: [0, 0, 0], k: [0, 0], m: [] })), fresh = e.d >= recent;
    for (let i = 0; i < e.m.length; i += 4) {
      const [round, a, b, won] = e.m.slice(i, i + 4);
      if (b < 0) {
        const w = won === 1 ? 1 : 0;
        own[a].r[1 - w]++;
        own[a].m.push([round, "", -1, w]);
        continue;
      }
      if (won === 3) {
        for (const [x, y] of [[a, b], [b, a]]) {
          own[x].r[1]++;
          own[x].m.push([round, e.who[y][0], deckOf(y), 0]);
        }
        continue;
      }
      const res = won === 1 ? 0 : won === 2 ? 1 : 2, back = [1, 0, 2][res], A2 = deckOf(a), B = deckOf(b);
      own[a].r[res]++;
      own[b].r[back]++;
      if (res < 2) {
        own[a].k[res]++;
        own[b].k[back]++;
      }
      own[a].m.push([round, e.who[b][0], B, [1, 0, 2][res]]);
      own[b].m.push([round, e.who[a][0], A2, [1, 0, 2][back]]);
      matches++;
      if (A2 === B) continue;
      for (const [x, y, z] of [[A2, B, res], [B, A2, back]]) if (x) {
        const d = get3(x, "");
        d.r[z]++;
        if (y) {
          if (!d.vs.has(y)) d.vs.set(y, [0, 0, 0]);
          d.vs.get(y)[z]++;
        }
      }
    }
    players += Math.max(e.p || 0, e.who.length);
    if (e.field) for (const [j, n] of e.field) {
      const d = get3(e.decks[j][0], "");
      d.name = e.decks[j][1];
      d.u += n;
      seen += n;
      if (fresh) {
        d.now += n;
        newer += n;
      }
    }
    e.who.forEach((w, i) => {
      const id = deckOf(i);
      if (!id) return;
      if (!e.field) {
        seen++;
        if (fresh) newer++;
      }
      const d = get3(id, ""), field = e.p || 64, place = w[3];
      d.name = e.decks[w[2]][1];
      if (!e.field) {
        d.u++;
        if (fresh) d.now++;
      }
      if (place && (!d.best || place < d.best)) d.best = place;
      if (place) d.sum = (d.sum || 0) + Math.max(0, Math.log2(Math.max(2, field) / place));
      if (place && place <= 8 && (e.p || 32) >= 16) d.top++;
      if (place === 1) d.win++;
      const list2 = w[4] >= 0 ? e.lists[w[4]] : null;
      if (list2) {
        lists++;
        d.lists++;
        const once = /* @__PURE__ */ new Map();
        for (let j = 0; j < list2.length; j += 2) {
          const c = key(list2[j]);
          if (c) once.set(c, [(once.get(c) || [0])[0] + list2[j + 1], list2[j]]);
        }
        const [won, lost] = own[i].k;
        d.lr[0] += won;
        d.lr[1] += lost;
        for (const [c, [n, printing]] of once) {
          if (!d.cards.has(c)) d.cards.set(c, { n: 0, copies: /* @__PURE__ */ new Map(), prints: /* @__PURE__ */ new Map(), w: 0, l: 0 });
          const x = d.cards.get(c);
          x.n++;
          x.w += won;
          x.l += lost;
          x.copies.set(n, (x.copies.get(n) || 0) + 1);
          x.prints.set(printing, (x.prints.get(printing) || 0) + 1);
        }
      }
      if (place) d.runs.push({ worth: Math.log2(Math.max(2, field) / place) + (list2 ? 3 : 0) + (fresh ? 0.5 : 0), w, e: ei, list: list2, side: list2 && e.sides ? e.sides[w[4]] : null, own: own[i] });
    });
  });
  const one = events.length && events.every((e) => e.one);
  const most = (m) => [...m].reduce((a, b) => b[1] > a[1] ? b : a)[0];
  const shown = [...by.values()].filter((d) => !other(d.id) && d.name && d.u >= Math.max(3, seen * 25e-4) && (!one || d.runs.length)).sort((a, b) => b.u - a.u).slice(0, DECKS);
  const title = titles([...by.values()]);
  const names = shown.map(title), index = new Map(shown.map((d, i) => [d.id, i]));
  const nameAt = (id) => {
    if (!id) return -1;
    if (!index.has(id)) index.set(id, names.push(title(by.get(id)) || id) - 1);
    return index.get(id);
  };
  const used = /* @__PURE__ */ new Map(), eventAt = (i) => {
    if (!used.has(i)) used.set(i, used.size);
    return used.get(i);
  };
  const decks = shown.map((d) => {
    const cards = [...d.cards].map(([, x]) => [most(x.prints), x.n, most(x.copies), x.w, x.l]).filter((c) => c[1] >= Math.max(d.lists > 12 ? 2 : 1, d.lists * 0.05)).sort((a, b) => b[1] - a[1] || b[2] - a[2]).slice(0, 70);
    const people = /* @__PURE__ */ new Set(), runs = d.runs.sort((a, b) => b.worth - a.worth).filter((r) => !people.has(r.w[0]) && people.add(r.w[0])).slice(0, RUNS);
    const lead = leadOf(d.id, cat);
    return {
      id: d.id,
      ...faceOf(d, cards, lead, cat, facts),
      ...cat.game === "magic" ? { c: coloursOf(cards, d.lists, cat, facts) } : {},
      u: d.u,
      r: d.r,
      top: d.top,
      win: d.win,
      ...one ? { best: d.best || 0, sum: Math.round((d.sum || 0) * 10) / 10 } : {},
      now: newer ? d.now / newer : 0,
      was: seen > newer ? (d.u - d.now) / (seen - newer) : 0,
      lists: d.lists,
      lr: d.lr,
      vs: [...d.vs].filter(([, r]) => r[0] + r[1] >= 8).sort((a, b) => b[1][0] + b[1][1] - a[1][0] - a[1][1]).slice(0, 24).map(([id, r]) => [nameAt(id), ...r]),
      cards,
      runs: runs.map((r) => ({ p: r.w[0], ...r.w[1] ? { c: r.w[1] } : {}, e: eventAt(r.e), at: r.w[3], ...recordOf(r.w, r.own, nameAt), ...r.list ? { cards: r.list } : {}, ...r.side && r.side.length ? { side: r.side } : {} }))
    };
  }).map((d) => ({ ...d, now: Math.round(d.now * 1e3) / 1e3, was: Math.round(d.was * 1e3) / 1e3 }));
  const days = events.map((e) => e.d).sort();
  return { k, players, seen, ...one ? { one: 1 } : {}, matches, lists, from: days[0], to: days[days.length - 1], count: events.length, events: [...used.keys()].map((i) => {
    const e = events[i];
    return [e.id, e.n, e.d, e.p, e.o, e.h, ...e.u ? [e.u] : []];
  }), names, decks };
}
var recordOf = (w, own, nameAt) => w[5] || own.m.length ? { r: w[5] || own.r, ...own.m.length ? { m: own.m.sort((a, b) => a[0] - b[0]).map(([round, name, id, res]) => [round, name, id === -1 ? -2 : nameAt(id), res]) } : {} } : {};
function faceOf(d, cards, lead, cat, facts) {
  const priced = (l) => l.filter((r) => r[7]).sort((a, b) => (a[4] || 1e9) - (b[4] || 1e9));
  const show = (r) => {
    if (!r) return { face: 0 };
    const k = r[7] ? "" : sameKey(cat.game, r[1]), x = r[7] ? r : priced(cat.rows.filter((y) => !y[3] && y[7] && sameKey(cat.game, y[1]) === k))[0] || r;
    return { face: +x[0], ...x[7] ? { img: x[7] } : {} };
  };
  if (lead.length) return show(priced(lead)[0] || lead[0]);
  const words = d.name.toLowerCase().split(/[^a-z']+/).filter((w) => w.length > 3), rows2 = cards.map((c) => cat.byId.get(c[0])).filter(Boolean);
  const named = words.map((w) => rows2.filter((r) => r[1].toLowerCase().includes(w))).find((l) => l.length) || [], kind = (r) => (factOf(facts, cat.game, r[1]) || {}).kind || "";
  const best = (l) => l.find((r) => / (?:ex|vmax|vstar|gx)\b/i.test(r[1])) || l[0];
  const pick = best(named) || rows2.find((r) => !/land|energy|trainer|item|supporter|stadium/.test(kind(r))) || rows2[0];
  return show(pick);
}
function coloursOf(cards, lists, cat, facts) {
  const n = {};
  for (const [id, seen, copies] of cards) {
    const row = cat.byId.get(id), f = row && factOf(facts, cat.game, row[1]);
    if (f && !/land/.test(f.kind)) for (const c of f.colours) n[c] = (n[c] || 0) + seen / lists * copies;
  }
  const all = Object.values(n).reduce((a, b) => a + b, 0);
  return ["W", "U", "B", "R", "G"].filter((c) => n[c] > all * 0.12).join("");
}
function wholeCups(formats, { cat, facts, latest = 24 }) {
  const decks = [], at2 = /* @__PURE__ */ new Map(), named = titles([...new Map(formats.flatMap((f) => f.ev.flatMap((e) => e.decks.map(([id, name]) => [id, { id, name }])))).values()]);
  const deckAt = (e, i, list2) => {
    if (i < 0) return -1;
    const [id, name] = e.decks[i];
    if (!at2.has(id)) at2.set(id, decks.push([id, named({ id, name }), 0]) - 1);
    const d = decks[at2.get(id)];
    if (!d[2] && (list2 || LED.includes(cat.game))) {
      const f = faceOf({ name }, list2 ? Array.from({ length: list2.length / 2 }, (_, j) => [list2[j * 2]]) : [], leadOf(id, cat), cat, facts);
      if (f.face) d.splice(2, 2, f.face, ...f.img ? [f.img] : []);
    }
    return at2.get(id);
  };
  const ev = formats.flatMap(({ k, ev: events }) => [...events].sort((a, b) => b.d.localeCompare(a.d) || b.p - a.p).filter((e) => e.who.some((w) => w[4] >= 0 && w[3])).slice(0, latest).map((e) => {
    const many = e.o === 0 ? 32 : 8, sorted = e.who.map((w, i) => ({ w, i })).filter(({ w }) => w[3]).sort((a, b) => a.w[3] - b.w[3]), shown = sorted.filter(({ w }, n) => n < 8 || w[4] >= 0).slice(0, Math.max(many, 12));
    const cut = sorted.slice(0, 8).filter(({ w }) => w[4] >= 0).length >= 6 ? shown.slice(0, many) : shown, own = new Map(cut.map(({ i }) => [i, []]));
    for (let i = 0; i < e.m.length; i += 4) {
      const [round, a, b, won] = e.m.slice(i, i + 4);
      if (own.has(a)) own.get(a).push(b < 0 ? [round, "", -2, won === 1 ? 1 : 0] : [round, e.who[b][0], deckAt(e, e.who[b][2]), won === 3 ? 0 : [2, 1, 0][won]]);
      if (b >= 0 && own.has(b)) own.get(b).push([round, e.who[a][0], deckAt(e, e.who[a][2]), won === 3 ? 0 : [2, 0, 1][won]]);
    }
    return { k, id: e.id, ...e.u ? { u: e.u } : {}, n: e.n, d: e.d, p: e.p, o: e.o, h: e.h, ...e.c ? { c: e.c } : {}, ...e.one ? { one: 1 } : {}, top: cut.map(({ w, i }) => {
      const list2 = w[4] >= 0 ? e.lists[w[4]] : null, side = list2 && e.sides && e.sides[w[4]], m = own.get(i).sort((a, b) => a[0] - b[0]);
      return [w[0], w[1], deckAt(e, w[2], list2), w[3], w[5] || (m.length ? [1, 0, 2].map((x) => m.filter((y) => y[3] === x).length) : 0), list2 || 0, side && side.length ? side : 0, m.length ? m : 0];
    }) };
  }));
  return { decks, ev };
}
var ENOUGH = { events: 3, players: 90 };
var LIVE = "live";
var LIVE_DAYS = { pokemon: 90, onepiece: 60, riftbound: 130, lorcana: 130 };
async function saveMeta({ read, magic, majors, games, out, before: before2, today: today2, log: log2 = console.log }) {
  const load4 = (f) => {
    try {
      return JSON.parse(fs7.readFileSync(path7.join(out, f), "utf8"));
    } catch {
      return null;
    }
  };
  for (const game of games) {
    if (!PLACES[game] && game !== "magic") continue;
    try {
      const got = await (game === "magic" ? magic : read), raw2 = game === "magic" ? got : (got || {})[game], big = game === "magic" ? null : (await majors || {})[game];
      const cat = prepareCatalog(load4(`catalog-${game}.json`)), facts = load4(`facts-${game}.json`);
      if (!cat || !raw2 && !big) continue;
      const find = finder(cat, facts), whole = [];
      let formats;
      if (game === "magic") {
        formats = MAGIC2.map((f) => {
          const ev = magicEvents(raw2, find, f);
          groupLists(ev, cat, facts);
          if (ev.length < ENOUGH.events) return null;
          whole.push({ k: f, ev });
          return analyse(ev, { cat, facts, today: today2, k: f });
        }).filter(Boolean);
      } else {
        const byDay2 = (l) => l.sort((a, b) => b.d.localeCompare(a.d) || b.p - a.p), ev = raw2 ? byDay2([...raw2.old, ...raw2.fresh.map((x) => digest(x, find))]) : [];
        if (ev.length) fs7.writeFileSync(path7.join(out, `meta-log-${game}.json.gz`), gzipSync2(JSON.stringify({ how: 1, ev })));
        formats = ev.length >= ENOUGH.events && ev.reduce((n, e) => n + e.p, 0) >= ENOUGH.players ? [analyse(ev, { cat, facts, today: today2 })] : [];
        if (formats.length) whole.push({ k: "", ev });
        if (big) {
          const all = byDay2([...big.old, ...big.fresh.map((x) => digestMajor(x, find, cat, facts))]), live = all.filter((e) => e.d >= dayBefore(all[0].d, LIVE_DAYS[game]));
          if (all.length || big.seen.length) fs7.writeFileSync(path7.join(out, `majors-log-${game}.json.gz`), gzipSync2(JSON.stringify({ how: 1, seen: big.seen, ev: live })));
          if (live.length >= 2) {
            formats.push(analyse(live, { cat, facts, today: today2, k: LIVE }));
            whole.push({ k: LIVE, ev: live });
          }
        }
      }
      if (!formats.length) {
        log2(`${game}: not enough tournaments to say which decks win`);
        if (game === "magic") throw new Error("nothing read");
        continue;
      }
      fs7.writeFileSync(path7.join(out, `meta-${game}.json`), JSON.stringify({ game, updated: today2, src: game === "magic" ? "mtgo" : "limitless", formats }));
      const cups = wholeCups(whole, { cat, facts, latest: game === "magic" ? 12 : 24 });
      fs7.writeFileSync(path7.join(out, `cups-${game}.json`), JSON.stringify({ game, updated: today2, ...cups }));
      log2(`${game}: ${formats.map((f) => `${f.k ? `${f.k} ` : ""}${f.count} tournaments, ${f.players} players, ${f.lists} lists, ${f.matches} matches, ${f.decks.length} decks`).join("; ")}${raw2 && raw2.fresh ? `, ${raw2.fresh.length} new tonight` : ""}${big ? `, ${big.fresh.length} big ones` : ""}; ${cups.ev.length} whole tournaments`);
    } catch (e) {
      log2(`${game}: tournament decks skipped: ${e.message}`);
      for (const file2 of [`meta-${game}.json`, `cups-${game}.json`]) {
        const was = before2(file2);
        if (was && was.updated >= dayBefore(today2, 14)) fs7.writeFileSync(path7.join(out, file2), JSON.stringify(was));
      }
    }
  }
  const lead = {};
  for (const game of games) {
    const m = load4(`meta-${game}.json`), f = m && m.formats[0];
    if (f) lead[game] = { k: f.k, to: f.to, n: f.count, players: f.players, top: sortDecks(f).slice(0, 8).map(({ d, name, share }) => ({ id: d.id, name, face: d.face, ...d.img ? { img: d.img } : {}, share: Math.round(share * 1e3) / 1e3, r: d.r, top: d.top, ...d.best ? { best: d.best } : {} })) };
  }
  if (Object.keys(lead).length) fs7.writeFileSync(path7.join(out, "meta.json"), JSON.stringify({ updated: today2, games: lead }));
}

// robot/offers.js
import fs9 from "node:fs";
import path9 from "node:path";
import { gzipSync as gzipSync3 } from "node:zlib";

// robot/conditions.js
import fs8 from "node:fs";
import path8 from "node:path";
var CONDS = [["NM", /^(?:mint|near\s*mint)/i], ["EX", /^slightly/i], ["GD", /^moderately/i], ["PL", /^heavily/i], ["LP", /^played/i], ["PO", /^poor/i]];
var condOf = (s) => (CONDS.find(([, re]) => re.test(String(s || "").trim())) || [""])[0];
var WORN = ["EX", "GD", "LP", "PL", "PO"];
var ENOUGH2 = 40;
var MEMORY = 3e3;
function fair(all, m) {
  const n = all.length;
  for (let i = 0, p = m / n, sum = 0; i < n; i++) {
    sum += p;
    if (sum >= 0.5 - 1e-9) return all[i];
    p *= (n - i - m) / (n - 1 - i);
  }
  return all[n - 1];
}
function compare(offers) {
  const mint = [...offers.NM || []].sort((a, b) => a - b), out = {};
  if (!mint.length) return null;
  for (const c of WORN) if (offers[c] && offers[c].length) {
    const worn = [...offers[c]].sort((a, b) => a - b), m = Math.min(mint.length, worn.length);
    out[c] = fair(worn, m) / fair(mint, m);
  }
  return Object.keys(out).length ? { NM: mint[0], ...out } : null;
}
function shares(lows) {
  const by = {};
  for (const x of lows) {
    if (!(x.NM >= 2)) continue;
    for (const c of WORN) if (x[c] > 0) ((by[x.game] ||= {})[c] ||= []).push(Math.min(1.5, x[c]));
  }
  const out = {};
  for (const [g, cs] of Object.entries(by)) for (const [c, l] of Object.entries(cs)) {
    l.sort((a, b) => a - b);
    (out[g] ||= {})[c] = [l[l.length >> 1], l.length];
  }
  return out;
}
var learned = (file2) => file2 && file2.how === 2 && file2.games || {};
function learnShares(before2, tonight) {
  const games = {};
  for (const g of /* @__PURE__ */ new Set([...Object.keys(learned(before2)), ...Object.keys(tonight)])) {
    const was = learned(before2)[g] || {}, now = tonight[g] || {};
    games[g] = {};
    for (const c of WORN) {
      const [a, n] = was[c] || [0, 0], [b, m] = now[c] || [0, 0], old = Math.min(n, MEMORY);
      if (old + m) games[g][c] = [Math.round((a * old + b * m) / (old + m) * 1e3) / 1e3, old + m];
    }
  }
  return games;
}
function usable(games) {
  const out = {};
  for (const [g, cs] of Object.entries(games || {})) {
    let top = 1;
    for (const c of WORN) if (cs[c] && cs[c][1] >= ENOUGH2 && cs[c][0] < 1) {
      top = Math.min(top, Math.max(0.05, cs[c][0]));
      (out[g] ||= {})[c] = Math.round(top * 100) / 100;
    }
  }
  return out;
}
function saveConditions({ res, before: before2, out, today: today2, log: log2 = console.log }) {
  const games = learnShares(before2("conditions.json"), shares(res.lows || []));
  if (!Object.keys(games).length) return null;
  fs8.writeFileSync(path8.join(out, "conditions.json"), JSON.stringify({ updated: today2, how: 2, games }));
  const use = usable(games);
  log2(`conditions seen: ${Object.entries(games).map(([g, c]) => `${g} ${Object.entries(c).map(([k, [v, n]]) => `${k} ${Math.round(v * 100)}% (${n})`).join(" ")}`).join(", ")}`);
  log2(`conditions used: ${Object.entries(use).map(([g, c]) => `${g} ${Object.entries(c).map(([k, v]) => `${k} ${Math.round(v * 100)}%`).join(" ")}`).join(", ") || "not enough seen yet"}`);
  return use;
}

// robot/offers.js
var GOOD = /^(mint|near\s*mint)/i;
function pictureOf(b) {
  const im = b && b.image || {}, all = [b && b.image_url, im.show && im.show.url, im.url, im.preview && im.preview.url];
  const u = all.map((x) => String(x || "")).find((x) => /\/uploads\/blueprints\/image\//.test(x) && /\.(?:jpe?g|png|webp)$/i.test(x));
  return !u ? "" : u.startsWith("/") ? `https://www.cardtrader.com${u}` : u.replace(/^http:/, "https:").replace("//cardtrader.com/", "//www.cardtrader.com/");
}
var isYes = (v) => v === true || v === "true" || v === 1 || v === "1";
var LANGS = { en: "EN", it: "IT", jp: "JP", ja: "JP", de: "DE", fr: "FR", es: "ES", kr: "KO", ko: "KO", "zh-cn": "ZH", "zh-tw": "ZH" };
var SLAB_FIELDS = ["card", "lang", "foil", "price", "company", "grade", "text"];
var FIELDS = ["card", "lang", "foil", "offers", "copies", "sellers", "low", "third", "tenth", "mintOffers", "mintLow"];
function sumOffers(card, items) {
  const groups = /* @__PURE__ */ new Map();
  let graded = 0;
  const slabs = [];
  for (const it of items || []) {
    if (!it || it.on_vacation === true || it.bundle_size != null && Number(it.bundle_size) > 1) continue;
    const eur = extractEurPrice(it);
    if (it.graded === true) graded++;
    if (eur == null) continue;
    let lang2 = "", foil = 0;
    const props = it.properties_hash || it.properties || {};
    for (const [k, v] of Object.entries(props)) {
      if (k === "language" || k.endsWith("_language")) lang2 = String(v || "").toLowerCase();
      else if ((k === "foil" || k.endsWith("_foil") || k === "pokemon_reverse") && isYes(v)) foil = 1;
    }
    if (it.graded === true) {
      const text2 = String(it.description || "").trim(), g2 = readGrade(text2);
      slabs.push([card, LANGS[lang2] || "", foil, eur, g2 ? g2.co : "", g2 ? g2.grade : "", g2 ? "" : text2.slice(0, 120)]);
      continue;
    }
    const key = `${lang2}|${foil}`;
    if (!groups.has(key)) groups.set(key, { lang: lang2, foil, all: [], mint: [], copies: 0, sellers: /* @__PURE__ */ new Set(), by: {} });
    const g = groups.get(key);
    g.all.push(eur);
    const cond = condOf(props.condition || it.condition);
    if (cond) (g.by[cond] ||= []).push(eur);
    if (GOOD.test(String(props.condition || it.condition || ""))) g.mint.push(eur);
    g.copies += Math.max(1, Math.round(+it.quantity || 1));
    if (it.user && it.user.id != null) g.sellers.add(it.user.id);
  }
  const rows2 = [...groups.values()].map((g) => {
    g.all.sort((a, b) => a - b);
    return [card, g.lang, g.foil, g.all.length, g.copies, g.sellers.size, g.all[0], g.all[2] ?? null, g.all[9] ?? null, g.mint.length, g.mint.length ? Math.min(...g.mint) : null];
  });
  const lows = [...groups.values()].map((g) => compare(g.by)).filter(Boolean);
  return { rows: rows2, graded, slabs, lows };
}
function setsForTonight(expansions, gameOf, nightly, today2) {
  const day2 = Math.floor(Date.parse(today2) / 864e5) % 7;
  const mine = expansions.filter((e) => gameOf.has(+e.game_id));
  const newest = (a, b) => +b.id - +a.id;
  const every = mine.filter((e) => nightly.includes(gameOf.get(+e.game_id))).sort(newest);
  const rest = mine.filter((e) => !nightly.includes(gameOf.get(+e.game_id)) && +e.id % 7 === day2).sort(newest);
  return [...every, ...rest];
}
async function saveOffers({ token, baseUrl, games = [], nightly = [], minutes = 6, pause: pause2 = 250, out, today: today2, log: log2 = console.log }) {
  const t0 = Date.now();
  const ask = ctClient({ token, baseUrl, pause: pause2, timeout: 3e4 });
  const gameOf = /* @__PURE__ */ new Map();
  for (const g of toArr(await ask("/games"))) {
    const label = `${g.name || ""} ${g.display_name || ""}`.trim();
    const mine = games.find((k) => CT_GAME_RE[k] && CT_GAME_RE[k].test(label));
    if (mine) gameOf.set(+g.id, mine);
  }
  const sets = setsForTonight(toArr(await ask("/expansions")), gameOf, nightly, today2);
  const res = { date: today2, fields: FIELDS, rows: [], graded: {}, slabFields: SLAB_FIELDS, slabs: [], cards: [], sets: {} };
  const pics = /* @__PURE__ */ new Map(), lows = [];
  let read = 0, failed = 0, inRow = 0, next = 0, stop = "", like = "";
  const readSet = async (e) => {
    const forSale = await ask(`/marketplace/products?expansion_id=${e.id}`);
    const cards = toArr(await ask(`/blueprints/export?expansion_id=${e.id}`));
    for (const [card, items] of Object.entries(forSale && !Array.isArray(forSale) ? forSale : {})) {
      if (!Array.isArray(items) || !items.length) continue;
      const s = sumOffers(+card, items);
      for (const r of s.rows) res.rows.push(r);
      for (const l of s.lows) lows.push({ game: gameOf.get(+e.game_id), ...l });
      if (s.graded) {
        res.graded[card] = s.graded;
        res.slabs.push(...s.slabs);
      }
    }
    for (const b of cards) {
      const cm = toArr(b.card_market_ids).map(Number), pic = cm.length ? pictureOf(b) : "";
      if (pic) pics.set(+b.id, [pic, b.name || ""]);
      else if (cm.length) like = like || String(b.image_url || JSON.stringify(b.image || ""));
      res.cards.push([+b.id, +e.id, cm, b.tcg_player_id != null ? +b.tcg_player_id : null, cm.length ? null : [b.name, b.version].filter(Boolean).join(" ")]);
    }
    res.sets[e.id] = [gameOf.get(+e.game_id), e.name || ""];
  };
  const worker = async () => {
    while (!stop && next < sets.length && Date.now() - t0 < minutes * 6e4) {
      const e = sets[next++];
      try {
        await readSet(e);
        read++;
        inRow = 0;
      } catch (err) {
        failed++;
        if (++inRow >= 6) stop = err.message;
      }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  if (stop) log2("offers: CardTrader is not answering, stopped for tonight:", stop);
  log2(`offers: ${pics.size} pictures, such as ${([...pics.values()][0] || ["none"])[0]}${pics.size ? "" : `, instead ${like.slice(0, 200)}`}`);
  const zipped = gzipSync3(JSON.stringify(res), { level: 9 });
  fs9.writeFileSync(path9.join(out, "offers.json.gz"), zipped);
  const named = res.slabs.filter((x) => x[4]).length;
  log2(`offers: ${read} of ${sets.length} sets, ${res.rows.length} rows for ${new Set(res.rows.map((r) => r[0])).size} cards${failed ? `, ${failed} sets failed` : ""}, ${Math.round(zipped.length / 1024)} KB, ${res.slabs.length} graded copies (${named} with a clear grade), ${Math.round((Date.now() - t0) / 1e3)} seconds`);
  return { ...res, pics, lows };
}

// robot/langs.js
import fs10 from "node:fs";
import path10 from "node:path";
var KEEP_DAYS = 10;
var WORTH = 1;
function langPrices(game, res, cat, before2, today2) {
  const byId = cat ? new Map(cat.rows.map((r) => [+r[0], r])) : /* @__PURE__ */ new Map(), langs = cat ? inferExpLangs(cat) : {};
  const fits4 = (id, lang2) => {
    const r = byId.get(id);
    return rowMatchesLangFilter(detectRowLang(r, (cat.exp || {})[r[2]] || "", langs[r[2]] || ""), lang2);
  };
  const info = new Map(res.cards.map((c) => [c[0], c])), found = /* @__PURE__ */ new Map();
  for (const [card, code, foil, offers, , , low] of res.rows || []) {
    const c = info.get(card), lang2 = LANGS[code];
    if (!c || !lang2 || !(low > 0) || (res.sets[c[1]] || [])[0] !== game) continue;
    const pages2 = c[2].filter((id2) => byId.has(id2)), own = pages2.filter((id2) => fits4(id2, lang2));
    if (own.length !== 1) continue;
    const id = own[0], one = byId.get(id);
    if (!found.has(id)) found.set(id, { s: c[1], top: 0, l: /* @__PURE__ */ new Map() });
    const f = found.get(id), k = `${lang2}|${foil}`, x = f.l.get(k);
    f.top = Math.max(f.top, one[3] ? WORTH : low, +one[4] || 0);
    if (!x) f.l.set(k, [lang2, foil, low, offers]);
    else {
      x[2] = Math.min(x[2], low);
      x[3] += offers;
    }
  }
  const cards = {};
  for (const [id, o] of Object.entries(before2 && before2.cards || {})) {
    if (!res.sets[o[0]] && byId.has(+id) && (Date.parse(today2) - Date.parse(o[1])) / 864e5 <= KEEP_DAYS) cards[id] = o;
  }
  for (const [id, { s, top, l }] of found) if (top >= WORTH) cards[id] = [s, today2, ...[...l.values()].sort((a, b) => b[3] - a[3])];
  return { game, updated: today2, cards };
}
function saveLangs({ res, catalogs, before: before2, out, today: today2, log: log2 = console.log }) {
  const said2 = [];
  for (const [game, cat] of catalogs) {
    const made = langPrices(game, res, cat, before2(`langs-${game}.json`), today2), n = Object.keys(made.cards).length;
    if (!n) continue;
    fs10.writeFileSync(path10.join(out, `langs-${game}.json`), JSON.stringify(made));
    said2.push(`${game} ${n}`);
  }
  log2(`languages: cards with a price per language: ${said2.join(", ") || "none"}`);
}
function entriesByNumber(offers, catalogs) {
  const out = /* @__PURE__ */ new Map(), pageOf4 = /* @__PURE__ */ new Map();
  if (!offers || !Array.isArray(offers.cards)) return out;
  for (const [game, cat] of catalogs || []) {
    const langs = inferExpLangs(cat);
    for (const r of cat.rows) pageOf4.set(`${game}:${r[0]}`, detectRowLang(r, (cat.exp || {})[r[2]] || "", langs[r[2]] || ""));
  }
  for (const [id, set2, pages2] of offers.cards) {
    const game = ((offers.sets || {})[set2] || [])[0];
    for (const p of pages2 || []) {
      const k = `${game}:${p}`, mine = pageOf4.get(k);
      const mixed = pages2.some((o) => o !== p && pageOf4.has(`${game}:${o}`) && pageOf4.get(`${game}:${o}`) === mine);
      const was = out.get(k);
      if (!was || was.mixed && !mixed) out.set(k, { id: +id, mixed });
    }
  }
  return out;
}

// robot/graded.js
import fs11 from "node:fs";
import path11 from "node:path";
var KEEP_DAYS2 = 10;
function gradedCards(game, res, cat, before2, today2) {
  const byId = cat ? new Map(cat.rows.map((r) => [+r[0], r])) : /* @__PURE__ */ new Map(), langs = cat ? inferExpLangs(cat) : {};
  const fits4 = (id, lang2) => {
    const r = byId.get(id);
    return !lang2 || rowMatchesLangFilter(detectRowLang(r, (cat.exp || {})[r[2]] || "", langs[r[2]] || ""), lang2);
  };
  const info = new Map(res.cards.map((c) => [c[0], c])), found = /* @__PURE__ */ new Map();
  for (const [card, lang2, foil, price2, co, grade] of res.slabs) {
    const c = info.get(card);
    if (!co || !c || (res.sets[c[1]] || [])[0] !== game) continue;
    const pages2 = c[2].filter((id) => byId.has(id)), own = pages2.filter((id) => fits4(id, lang2));
    const page = own.length === 1 ? own[0] : !own.length && pages2.length === 1 ? pages2[0] : null;
    if (!page) continue;
    if (!found.has(page)) found.set(page, { s: c[1], g: /* @__PURE__ */ new Map() });
    const g = found.get(page).g, k = [co, grade, lang2, foil].join("|"), x = g.get(k);
    if (!x) g.set(k, [co, grade, lang2, foil, price2, 1]);
    else {
      x[4] = Math.min(x[4], price2);
      x[5]++;
    }
  }
  const cards = {};
  for (const [id, o] of Object.entries(before2 && before2.cards || {})) {
    if (!res.sets[o.s] && byId.has(+id) && (Date.parse(today2) - Date.parse(o.d)) / 864e5 <= KEEP_DAYS2) cards[id] = o;
  }
  for (const [id, { s, g }] of found) cards[id] = { s, d: today2, l: [...g.values()].sort((a, b) => gradeWorth(b[1]) - gradeWorth(a[1]) || b[4] - a[4]) };
  return { game, updated: today2, cards };
}
function saveGraded({ res, catalogs, before: before2, out, today: today2, log: log2 = console.log }) {
  const said2 = [];
  for (const [game, cat] of catalogs) {
    const made = gradedCards(game, res, cat, before2(`graded-${game}.json`), today2), n = Object.keys(made.cards).length;
    if (!n) continue;
    fs11.writeFileSync(path11.join(out, `graded-${game}.json`), JSON.stringify(made));
    said2.push(`${game} ${n}`);
  }
  log2(`graded: cards with graded copies for sale: ${said2.join(", ") || "none"}`);
}

// robot/published.js
import { execFileSync } from "node:child_process";
import { gunzipSync as gunzipSync3 } from "node:zlib";
function lastPublished(root) {
  let ready = null;
  const git = (...a) => execFileSync("git", a, { cwd: root, maxBuffer: 1 << 28, timeout: 9e4, stdio: "pipe" });
  const raw2 = (file2) => {
    if (ready === null) for (let i = 0; i < 3 && !ready; i++) {
      try {
        git("fetch", "-q", "--depth=1", "origin", "market");
        ready = git("rev-parse", "FETCH_HEAD").toString().trim();
      } catch {
        ready = "";
      }
    }
    if (!ready) return null;
    try {
      return git("show", `${ready}:${file2}`);
    } catch {
      return null;
    }
  };
  const read = (file2) => {
    const b = raw2(file2);
    try {
      return b && JSON.parse((file2.endsWith(".gz") ? gunzipSync3(b) : b).toString());
    } catch {
      return null;
    }
  };
  read.raw = raw2;
  return read;
}

// robot/scan.js
import fs12 from "node:fs";
import path12 from "node:path";
import { createHash } from "node:crypto";

// src/core/fast.js
var I32 = 127;
var V128 = 123;
var leb = (n) => {
  const out = [];
  do {
    let b = n & 127;
    n >>>= 7;
    if (n) b |= 128;
    out.push(b);
  } while (n);
  return out;
};
var sized = (bytes) => [...leb(bytes.length), ...bytes];
var section = (id, bytes) => [id, ...sized(bytes)];
var simd = (op, ...more) => [253, ...leb(op), ...more];
var get2 = (i) => [32, i];
var set = (i) => [33, i];
var tee = (i) => [34, i];
var num = (n) => [65, n];
var SIXTYFOUR = [65, 192, 0];
var ADD = 106;
var text = (s) => sized([...s].map((c) => c.charCodeAt(0)));
var file = (name, takes, gives, locals, body) => new Uint8Array([
  0,
  97,
  115,
  109,
  1,
  0,
  0,
  0,
  ...section(1, [1, 96, ...sized(takes), ...sized(gives)]),
  ...section(2, [1, ...text("m"), ...text("m"), 2, 0, 1]),
  ...section(3, [1, 0]),
  ...section(7, [1, ...text(name), 0, 0]),
  ...section(10, [1, ...sized([locals.length, ...locals.flat(), ...body, 11])])
]);
var start = (bytes, m) => new WebAssembly.Instance(new WebAssembly.Module(bytes), { m: { m } }).exports;
var pages = (bytes) => new WebAssembly.Memory({ initial: Math.ceil(bytes / 65536) });
function measuring() {
  const load4 = (at2) => simd(0, 0, at2), plus = simd(228), times = simd(230), sums = [5, 6, 7, 8];
  const body = [
    3,
    64,
    // one column at a time
    ...sums.flatMap((k) => [...simd(12, ...new Array(16).fill(0)), ...set(k)]),
    ...num(0),
    ...set(4),
    3,
    64,
    // sixteen numbers at a time
    ...sums.flatMap((k, i) => [...get2(k), ...get2(4), ...load4(i * 16), ...get2(3), ...load4(i * 16), ...times, ...plus, ...set(k)]),
    ...get2(3),
    ...SIXTYFOUR,
    ADD,
    ...set(3),
    ...get2(4),
    ...SIXTYFOUR,
    ADD,
    ...tee(4),
    ...get2(2),
    73,
    13,
    0,
    11,
    ...get2(0),
    ...get2(5),
    ...get2(6),
    ...plus,
    ...get2(7),
    ...get2(8),
    ...plus,
    ...plus,
    ...set(5),
    ...[0, 1, 2, 3].flatMap((lane) => [...get2(5), ...simd(31, lane), ...lane ? [146] : []]),
    56,
    2,
    0,
    ...get2(0),
    ...num(4),
    ADD,
    ...tee(0),
    ...get2(1),
    73,
    13,
    0,
    11
  ];
  return file("project", [I32, I32, I32, I32], [], [[1, I32], [4, V128]], body);
}
function measurer(v, feats) {
  try {
    if (feats % 16) return null;
    const dim = v.length / feats, end = feats * 4, out = end, table = Math.ceil((out + dim * 4) / 64) * 64;
    const m = pages(table + v.length * 4), { project } = start(measuring(), m);
    new Float32Array(m.buffer, table, v.length).set(v);
    const x = new Float32Array(m.buffer, 0, feats), y = new Float32Array(m.buffer, out, dim);
    return (small, mu) => {
      for (let i = 0; i < feats; i++) x[i] = small[i] - mu[i];
      project(out, out + dim * 4, end, table);
      return y;
    };
  } catch {
    return null;
  }
}

// src/core/scan.js
var CELLS_X = 16;
var CELLS_Y = 22;
var RATIO = 63 / 88;
var FEATS = CELLS_X * CELLS_Y * 3;
function level(out) {
  const n = CELLS_X * CELLS_Y;
  for (let c = 0; c < 3; c++) {
    let s = 0, q = 0;
    for (let i = c; i < FEATS; i += 3) {
      s += out[i];
      q += out[i] * out[i];
    }
    const mean2 = s / n, sd = Math.sqrt(Math.max(0, q / n - mean2 * mean2)) + 8;
    for (let i = c; i < FEATS; i += 3) out[i] = (out[i] - mean2) / sd;
  }
  return out;
}
function describe(small, table) {
  const { dim, mu, v } = table;
  table.project ||= measurer(v, FEATS) || ((x) => {
    const y2 = new Float32Array(dim);
    for (let d = 0; d < dim; d++) {
      let s = 0;
      for (let i = 0, o = d * FEATS; i < FEATS; i++) s += (x[i] - mu[i]) * v[o + i];
      y2[d] = s;
    }
    return y2;
  });
  const y = table.project(small, mu);
  let len = 0;
  for (let d = 0; d < dim; d++) len += y[d] * y[d];
  len = Math.sqrt(len) || 1;
  const out = new Int8Array(dim);
  for (let d = 0; d < dim; d++) out[d] = Math.max(-127, Math.min(127, Math.round(y[d] / len * 300)));
  return out;
}
var MOVES = [[1, 0, 0, 0, 0], [0, 1, 0, 0, 0], [0, 0, 1, 0, 0], [0, 0, 0, 1, 0], [0, 0, 0, 0, 1]].flatMap((m) => [m, m.map((x) => -x)]);
var PITCH_X = 68 / 63;
var PITCH_Y = 94 / 88;
var PLACES2 = [[0, 0], [0.5, 0], [0, 0.5], [0.5, 0.5]].flatMap(([x, y], i) => (i ? [0.45, 0.31, 0.23] : [0.9, 0.68, 0.5, 0.38, 0.29, 0.22]).map((fill) => [fill, x, y]));

// robot/pictures.js
import zlib2 from "node:zlib";

// robot/vendor/webp.js
var Module = (() => {
  var _scriptDir = import.meta.url;
  return (function(Module2 = {}) {
    var Module2 = typeof Module2 != "undefined" ? Module2 : {};
    var readyPromiseResolve, readyPromiseReject;
    Module2["ready"] = new Promise(function(resolve, reject) {
      readyPromiseResolve = resolve;
      readyPromiseReject = reject;
    });
    const isServiceWorker = globalThis.ServiceWorkerGlobalScope !== void 0;
    const isRunningInCloudFlareWorkers = isServiceWorker && typeof self !== "undefined" && globalThis.caches && globalThis.caches.default !== void 0;
    const isRunningInNode = typeof process === "object" && process.release && process.release.name === "node";
    if (isRunningInCloudFlareWorkers || isRunningInNode) {
      if (!globalThis.ImageData) {
        globalThis.ImageData = class ImageData {
          constructor(data, width, height) {
            this.data = data;
            this.width = width;
            this.height = height;
          }
        };
      }
      if (import.meta.url === void 0) {
        import.meta.url = "https://localhost";
      }
      if (typeof self !== "undefined" && self.location === void 0) {
        self.location = { href: "" };
      }
    }
    var moduleOverrides = Object.assign({}, Module2);
    var arguments_ = [];
    var thisProgram = "./this.program";
    var quit_ = (status, toThrow) => {
      throw toThrow;
    };
    var ENVIRONMENT_IS_WEB = typeof window == "object";
    var ENVIRONMENT_IS_WORKER = typeof importScripts == "function";
    var ENVIRONMENT_IS_NODE = typeof process == "object" && typeof process.versions == "object" && typeof process.versions.node == "string";
    var scriptDirectory = "";
    function locateFile(path18) {
      if (Module2["locateFile"]) {
        return Module2["locateFile"](path18, scriptDirectory);
      }
      return scriptDirectory + path18;
    }
    var read_, readAsync, readBinary, setWindowTitle;
    if (ENVIRONMENT_IS_WEB || ENVIRONMENT_IS_WORKER) {
      if (ENVIRONMENT_IS_WORKER) {
        scriptDirectory = self.location.href;
      } else if (typeof document != "undefined" && document.currentScript) {
        scriptDirectory = document.currentScript.src;
      }
      if (_scriptDir) {
        scriptDirectory = _scriptDir;
      }
      if (scriptDirectory.indexOf("blob:") !== 0) {
        scriptDirectory = scriptDirectory.substr(0, scriptDirectory.replace(/[?#].*/, "").lastIndexOf("/") + 1);
      } else {
        scriptDirectory = "";
      }
      {
        read_ = (url) => {
          var xhr = new XMLHttpRequest();
          xhr.open("GET", url, false);
          xhr.send(null);
          return xhr.responseText;
        };
        if (ENVIRONMENT_IS_WORKER) {
          readBinary = (url) => {
            var xhr = new XMLHttpRequest();
            xhr.open("GET", url, false);
            xhr.responseType = "arraybuffer";
            xhr.send(null);
            return new Uint8Array(xhr.response);
          };
        }
        readAsync = (url, onload, onerror) => {
          var xhr = new XMLHttpRequest();
          xhr.open("GET", url, true);
          xhr.responseType = "arraybuffer";
          xhr.onload = () => {
            if (xhr.status == 200 || xhr.status == 0 && xhr.response) {
              onload(xhr.response);
              return;
            }
            onerror();
          };
          xhr.onerror = onerror;
          xhr.send(null);
        };
      }
      setWindowTitle = (title) => document.title = title;
    } else {
    }
    var out = Module2["print"] || console.log.bind(console);
    var err = Module2["printErr"] || console.warn.bind(console);
    Object.assign(Module2, moduleOverrides);
    moduleOverrides = null;
    if (Module2["arguments"]) arguments_ = Module2["arguments"];
    if (Module2["thisProgram"]) thisProgram = Module2["thisProgram"];
    if (Module2["quit"]) quit_ = Module2["quit"];
    var wasmBinary;
    if (Module2["wasmBinary"]) wasmBinary = Module2["wasmBinary"];
    var noExitRuntime = Module2["noExitRuntime"] || true;
    if (typeof WebAssembly != "object") {
      abort("no native wasm support detected");
    }
    var wasmMemory;
    var ABORT = false;
    var EXITSTATUS;
    function UTF8ArrayToString(heapOrArray, idx, maxBytesToRead) {
      var endIdx = idx + maxBytesToRead;
      var str = "";
      while (!(idx >= endIdx)) {
        var u0 = heapOrArray[idx++];
        if (!u0) return str;
        if (!(u0 & 128)) {
          str += String.fromCharCode(u0);
          continue;
        }
        var u1 = heapOrArray[idx++] & 63;
        if ((u0 & 224) == 192) {
          str += String.fromCharCode((u0 & 31) << 6 | u1);
          continue;
        }
        var u2 = heapOrArray[idx++] & 63;
        if ((u0 & 240) == 224) {
          u0 = (u0 & 15) << 12 | u1 << 6 | u2;
        } else {
          u0 = (u0 & 7) << 18 | u1 << 12 | u2 << 6 | heapOrArray[idx++] & 63;
        }
        if (u0 < 65536) {
          str += String.fromCharCode(u0);
        } else {
          var ch = u0 - 65536;
          str += String.fromCharCode(55296 | ch >> 10, 56320 | ch & 1023);
        }
      }
      return str;
    }
    function UTF8ToString(ptr, maxBytesToRead) {
      return ptr ? UTF8ArrayToString(HEAPU8, ptr, maxBytesToRead) : "";
    }
    function stringToUTF8Array(str, heap, outIdx, maxBytesToWrite) {
      if (!(maxBytesToWrite > 0)) return 0;
      var startIdx = outIdx;
      var endIdx = outIdx + maxBytesToWrite - 1;
      for (var i = 0; i < str.length; ++i) {
        var u = str.charCodeAt(i);
        if (u >= 55296 && u <= 57343) {
          var u1 = str.charCodeAt(++i);
          u = 65536 + ((u & 1023) << 10) | u1 & 1023;
        }
        if (u <= 127) {
          if (outIdx >= endIdx) break;
          heap[outIdx++] = u;
        } else if (u <= 2047) {
          if (outIdx + 1 >= endIdx) break;
          heap[outIdx++] = 192 | u >> 6;
          heap[outIdx++] = 128 | u & 63;
        } else if (u <= 65535) {
          if (outIdx + 2 >= endIdx) break;
          heap[outIdx++] = 224 | u >> 12;
          heap[outIdx++] = 128 | u >> 6 & 63;
          heap[outIdx++] = 128 | u & 63;
        } else {
          if (outIdx + 3 >= endIdx) break;
          heap[outIdx++] = 240 | u >> 18;
          heap[outIdx++] = 128 | u >> 12 & 63;
          heap[outIdx++] = 128 | u >> 6 & 63;
          heap[outIdx++] = 128 | u & 63;
        }
      }
      heap[outIdx] = 0;
      return outIdx - startIdx;
    }
    function stringToUTF8(str, outPtr, maxBytesToWrite) {
      return stringToUTF8Array(str, HEAPU8, outPtr, maxBytesToWrite);
    }
    function lengthBytesUTF8(str) {
      var len = 0;
      for (var i = 0; i < str.length; ++i) {
        var c = str.charCodeAt(i);
        if (c <= 127) {
          len++;
        } else if (c <= 2047) {
          len += 2;
        } else if (c >= 55296 && c <= 57343) {
          len += 4;
          ++i;
        } else {
          len += 3;
        }
      }
      return len;
    }
    var HEAP8, HEAPU8, HEAP16, HEAPU16, HEAP32, HEAPU32, HEAPF32, HEAPF64;
    function updateMemoryViews() {
      var b = wasmMemory.buffer;
      Module2["HEAP8"] = HEAP8 = new Int8Array(b);
      Module2["HEAP16"] = HEAP16 = new Int16Array(b);
      Module2["HEAP32"] = HEAP32 = new Int32Array(b);
      Module2["HEAPU8"] = HEAPU8 = new Uint8Array(b);
      Module2["HEAPU16"] = HEAPU16 = new Uint16Array(b);
      Module2["HEAPU32"] = HEAPU32 = new Uint32Array(b);
      Module2["HEAPF32"] = HEAPF32 = new Float32Array(b);
      Module2["HEAPF64"] = HEAPF64 = new Float64Array(b);
    }
    var wasmTable;
    var __ATPRERUN__ = [];
    var __ATINIT__ = [];
    var __ATPOSTRUN__ = [];
    var runtimeInitialized = false;
    function preRun() {
      if (Module2["preRun"]) {
        if (typeof Module2["preRun"] == "function") Module2["preRun"] = [Module2["preRun"]];
        while (Module2["preRun"].length) {
          addOnPreRun(Module2["preRun"].shift());
        }
      }
      callRuntimeCallbacks(__ATPRERUN__);
    }
    function initRuntime() {
      runtimeInitialized = true;
      callRuntimeCallbacks(__ATINIT__);
    }
    function postRun() {
      if (Module2["postRun"]) {
        if (typeof Module2["postRun"] == "function") Module2["postRun"] = [Module2["postRun"]];
        while (Module2["postRun"].length) {
          addOnPostRun(Module2["postRun"].shift());
        }
      }
      callRuntimeCallbacks(__ATPOSTRUN__);
    }
    function addOnPreRun(cb) {
      __ATPRERUN__.unshift(cb);
    }
    function addOnInit(cb) {
      __ATINIT__.unshift(cb);
    }
    function addOnPostRun(cb) {
      __ATPOSTRUN__.unshift(cb);
    }
    var runDependencies = 0;
    var runDependencyWatcher = null;
    var dependenciesFulfilled = null;
    function addRunDependency(id) {
      runDependencies++;
      if (Module2["monitorRunDependencies"]) {
        Module2["monitorRunDependencies"](runDependencies);
      }
    }
    function removeRunDependency(id) {
      runDependencies--;
      if (Module2["monitorRunDependencies"]) {
        Module2["monitorRunDependencies"](runDependencies);
      }
      if (runDependencies == 0) {
        if (runDependencyWatcher !== null) {
          clearInterval(runDependencyWatcher);
          runDependencyWatcher = null;
        }
        if (dependenciesFulfilled) {
          var callback = dependenciesFulfilled;
          dependenciesFulfilled = null;
          callback();
        }
      }
    }
    function abort(what) {
      if (Module2["onAbort"]) {
        Module2["onAbort"](what);
      }
      what = "Aborted(" + what + ")";
      err(what);
      ABORT = true;
      EXITSTATUS = 1;
      what += ". Build with -sASSERTIONS for more info.";
      var e = new WebAssembly.RuntimeError(what);
      readyPromiseReject(e);
      throw e;
    }
    var dataURIPrefix = "data:application/octet-stream;base64,";
    function isDataURI(filename) {
      return filename.startsWith(dataURIPrefix);
    }
    var wasmBinaryFile;
    if (Module2["locateFile"]) {
      wasmBinaryFile = "webp_dec.wasm";
      if (!isDataURI(wasmBinaryFile)) {
        wasmBinaryFile = locateFile(wasmBinaryFile);
      }
    } else {
      wasmBinaryFile = new URL("webp_dec.wasm", import.meta.url).href;
    }
    function getBinary(file2) {
      try {
        if (file2 == wasmBinaryFile && wasmBinary) {
          return new Uint8Array(wasmBinary);
        }
        if (readBinary) {
          return readBinary(file2);
        }
        throw "both async and sync fetching of the wasm failed";
      } catch (err2) {
        abort(err2);
      }
    }
    function getBinaryPromise(binaryFile) {
      if (!wasmBinary && (ENVIRONMENT_IS_WEB || ENVIRONMENT_IS_WORKER)) {
        if (typeof fetch == "function") {
          return fetch(binaryFile, { credentials: "same-origin" }).then(function(response) {
            if (!response["ok"]) {
              throw "failed to load wasm binary file at '" + binaryFile + "'";
            }
            return response["arrayBuffer"]();
          }).catch(function() {
            return getBinary(binaryFile);
          });
        }
      }
      return Promise.resolve().then(function() {
        return getBinary(binaryFile);
      });
    }
    function instantiateArrayBuffer(binaryFile, imports, receiver) {
      return getBinaryPromise(binaryFile).then(function(binary) {
        return WebAssembly.instantiate(binary, imports);
      }).then(function(instance) {
        return instance;
      }).then(receiver, function(reason) {
        err("failed to asynchronously prepare wasm: " + reason);
        abort(reason);
      });
    }
    function instantiateAsync(binary, binaryFile, imports, callback) {
      if (!binary && typeof WebAssembly.instantiateStreaming == "function" && !isDataURI(binaryFile) && typeof fetch == "function") {
        return fetch(binaryFile, { credentials: "same-origin" }).then(function(response) {
          var result = WebAssembly.instantiateStreaming(response, imports);
          return result.then(callback, function(reason) {
            err("wasm streaming compile failed: " + reason);
            err("falling back to ArrayBuffer instantiation");
            return instantiateArrayBuffer(binaryFile, imports, callback);
          });
        });
      } else {
        return instantiateArrayBuffer(binaryFile, imports, callback);
      }
    }
    function createWasm() {
      var info = { "a": wasmImports };
      function receiveInstance(instance, module) {
        var exports = instance.exports;
        Module2["asm"] = exports;
        wasmMemory = Module2["asm"]["s"];
        updateMemoryViews();
        wasmTable = Module2["asm"]["y"];
        addOnInit(Module2["asm"]["t"]);
        removeRunDependency("wasm-instantiate");
        return exports;
      }
      addRunDependency("wasm-instantiate");
      function receiveInstantiationResult(result) {
        receiveInstance(result["instance"]);
      }
      if (Module2["instantiateWasm"]) {
        try {
          return Module2["instantiateWasm"](info, receiveInstance);
        } catch (e) {
          err("Module.instantiateWasm callback failed with error: " + e);
          readyPromiseReject(e);
        }
      }
      instantiateAsync(wasmBinary, wasmBinaryFile, info, receiveInstantiationResult).catch(readyPromiseReject);
      return {};
    }
    function callRuntimeCallbacks(callbacks) {
      while (callbacks.length > 0) {
        callbacks.shift()(Module2);
      }
    }
    function ExceptionInfo(excPtr) {
      this.excPtr = excPtr;
      this.ptr = excPtr - 24;
      this.set_type = function(type) {
        HEAPU32[this.ptr + 4 >> 2] = type;
      };
      this.get_type = function() {
        return HEAPU32[this.ptr + 4 >> 2];
      };
      this.set_destructor = function(destructor) {
        HEAPU32[this.ptr + 8 >> 2] = destructor;
      };
      this.get_destructor = function() {
        return HEAPU32[this.ptr + 8 >> 2];
      };
      this.set_refcount = function(refcount) {
        HEAP32[this.ptr >> 2] = refcount;
      };
      this.set_caught = function(caught) {
        caught = caught ? 1 : 0;
        HEAP8[this.ptr + 12 >> 0] = caught;
      };
      this.get_caught = function() {
        return HEAP8[this.ptr + 12 >> 0] != 0;
      };
      this.set_rethrown = function(rethrown) {
        rethrown = rethrown ? 1 : 0;
        HEAP8[this.ptr + 13 >> 0] = rethrown;
      };
      this.get_rethrown = function() {
        return HEAP8[this.ptr + 13 >> 0] != 0;
      };
      this.init = function(type, destructor) {
        this.set_adjusted_ptr(0);
        this.set_type(type);
        this.set_destructor(destructor);
        this.set_refcount(0);
        this.set_caught(false);
        this.set_rethrown(false);
      };
      this.add_ref = function() {
        var value = HEAP32[this.ptr >> 2];
        HEAP32[this.ptr >> 2] = value + 1;
      };
      this.release_ref = function() {
        var prev = HEAP32[this.ptr >> 2];
        HEAP32[this.ptr >> 2] = prev - 1;
        return prev === 1;
      };
      this.set_adjusted_ptr = function(adjustedPtr) {
        HEAPU32[this.ptr + 16 >> 2] = adjustedPtr;
      };
      this.get_adjusted_ptr = function() {
        return HEAPU32[this.ptr + 16 >> 2];
      };
      this.get_exception_ptr = function() {
        var isPointer = ___cxa_is_pointer_type(this.get_type());
        if (isPointer) {
          return HEAPU32[this.excPtr >> 2];
        }
        var adjusted = this.get_adjusted_ptr();
        if (adjusted !== 0) return adjusted;
        return this.excPtr;
      };
    }
    var exceptionLast = 0;
    var uncaughtExceptionCount = 0;
    function ___cxa_throw(ptr, type, destructor) {
      var info = new ExceptionInfo(ptr);
      info.init(type, destructor);
      exceptionLast = ptr;
      uncaughtExceptionCount++;
      throw ptr;
    }
    function __embind_register_bigint(primitiveType, name, size, minRange, maxRange) {
    }
    function getShiftFromSize(size) {
      switch (size) {
        case 1:
          return 0;
        case 2:
          return 1;
        case 4:
          return 2;
        case 8:
          return 3;
        default:
          throw new TypeError("Unknown type size: " + size);
      }
    }
    function embind_init_charCodes() {
      var codes = new Array(256);
      for (var i = 0; i < 256; ++i) {
        codes[i] = String.fromCharCode(i);
      }
      embind_charCodes = codes;
    }
    var embind_charCodes = void 0;
    function readLatin1String(ptr) {
      var ret = "";
      var c = ptr;
      while (HEAPU8[c]) {
        ret += embind_charCodes[HEAPU8[c++]];
      }
      return ret;
    }
    var awaitingDependencies = {};
    var registeredTypes = {};
    var typeDependencies = {};
    var char_0 = 48;
    var char_9 = 57;
    function makeLegalFunctionName(name) {
      if (void 0 === name) {
        return "_unknown";
      }
      name = name.replace(/[^a-zA-Z0-9_]/g, "$");
      var f = name.charCodeAt(0);
      if (f >= char_0 && f <= char_9) {
        return "_" + name;
      }
      return name;
    }
    function createNamedFunction(name, body) {
      name = makeLegalFunctionName(name);
      return { [name]: function() {
        return body.apply(this, arguments);
      } }[name];
    }
    function extendError(baseErrorType, errorName) {
      var errorClass = createNamedFunction(errorName, function(message) {
        this.name = errorName;
        this.message = message;
        var stack = new Error(message).stack;
        if (stack !== void 0) {
          this.stack = this.toString() + "\n" + stack.replace(/^Error(:[^\n]*)?\n/, "");
        }
      });
      errorClass.prototype = Object.create(baseErrorType.prototype);
      errorClass.prototype.constructor = errorClass;
      errorClass.prototype.toString = function() {
        if (this.message === void 0) {
          return this.name;
        } else {
          return this.name + ": " + this.message;
        }
      };
      return errorClass;
    }
    var BindingError = void 0;
    function throwBindingError(message) {
      throw new BindingError(message);
    }
    var InternalError = void 0;
    function throwInternalError(message) {
      throw new InternalError(message);
    }
    function whenDependentTypesAreResolved(myTypes, dependentTypes, getTypeConverters) {
      myTypes.forEach(function(type) {
        typeDependencies[type] = dependentTypes;
      });
      function onComplete(typeConverters2) {
        var myTypeConverters = getTypeConverters(typeConverters2);
        if (myTypeConverters.length !== myTypes.length) {
          throwInternalError("Mismatched type converter count");
        }
        for (var i = 0; i < myTypes.length; ++i) {
          registerType(myTypes[i], myTypeConverters[i]);
        }
      }
      var typeConverters = new Array(dependentTypes.length);
      var unregisteredTypes = [];
      var registered = 0;
      dependentTypes.forEach((dt, i) => {
        if (registeredTypes.hasOwnProperty(dt)) {
          typeConverters[i] = registeredTypes[dt];
        } else {
          unregisteredTypes.push(dt);
          if (!awaitingDependencies.hasOwnProperty(dt)) {
            awaitingDependencies[dt] = [];
          }
          awaitingDependencies[dt].push(() => {
            typeConverters[i] = registeredTypes[dt];
            ++registered;
            if (registered === unregisteredTypes.length) {
              onComplete(typeConverters);
            }
          });
        }
      });
      if (0 === unregisteredTypes.length) {
        onComplete(typeConverters);
      }
    }
    function registerType(rawType, registeredInstance, options = {}) {
      if (!("argPackAdvance" in registeredInstance)) {
        throw new TypeError("registerType registeredInstance requires argPackAdvance");
      }
      var name = registeredInstance.name;
      if (!rawType) {
        throwBindingError('type "' + name + '" must have a positive integer typeid pointer');
      }
      if (registeredTypes.hasOwnProperty(rawType)) {
        if (options.ignoreDuplicateRegistrations) {
          return;
        } else {
          throwBindingError("Cannot register type '" + name + "' twice");
        }
      }
      registeredTypes[rawType] = registeredInstance;
      delete typeDependencies[rawType];
      if (awaitingDependencies.hasOwnProperty(rawType)) {
        var callbacks = awaitingDependencies[rawType];
        delete awaitingDependencies[rawType];
        callbacks.forEach((cb) => cb());
      }
    }
    function __embind_register_bool(rawType, name, size, trueValue, falseValue) {
      var shift = getShiftFromSize(size);
      name = readLatin1String(name);
      registerType(rawType, { name, "fromWireType": function(wt) {
        return !!wt;
      }, "toWireType": function(destructors, o) {
        return o ? trueValue : falseValue;
      }, "argPackAdvance": 8, "readValueFromPointer": function(pointer) {
        var heap;
        if (size === 1) {
          heap = HEAP8;
        } else if (size === 2) {
          heap = HEAP16;
        } else if (size === 4) {
          heap = HEAP32;
        } else {
          throw new TypeError("Unknown boolean type size: " + name);
        }
        return this["fromWireType"](heap[pointer >> shift]);
      }, destructorFunction: null });
    }
    var emval_free_list = [];
    var emval_handle_array = [{}, { value: void 0 }, { value: null }, { value: true }, { value: false }];
    function __emval_decref(handle) {
      if (handle > 4 && 0 === --emval_handle_array[handle].refcount) {
        emval_handle_array[handle] = void 0;
        emval_free_list.push(handle);
      }
    }
    function count_emval_handles() {
      var count = 0;
      for (var i = 5; i < emval_handle_array.length; ++i) {
        if (emval_handle_array[i] !== void 0) {
          ++count;
        }
      }
      return count;
    }
    function get_first_emval() {
      for (var i = 5; i < emval_handle_array.length; ++i) {
        if (emval_handle_array[i] !== void 0) {
          return emval_handle_array[i];
        }
      }
      return null;
    }
    function init_emval() {
      Module2["count_emval_handles"] = count_emval_handles;
      Module2["get_first_emval"] = get_first_emval;
    }
    var Emval = { toValue: (handle) => {
      if (!handle) {
        throwBindingError("Cannot use deleted val. handle = " + handle);
      }
      return emval_handle_array[handle].value;
    }, toHandle: (value) => {
      switch (value) {
        case void 0:
          return 1;
        case null:
          return 2;
        case true:
          return 3;
        case false:
          return 4;
        default: {
          var handle = emval_free_list.length ? emval_free_list.pop() : emval_handle_array.length;
          emval_handle_array[handle] = { refcount: 1, value };
          return handle;
        }
      }
    } };
    function simpleReadValueFromPointer(pointer) {
      return this["fromWireType"](HEAP32[pointer >> 2]);
    }
    function __embind_register_emval(rawType, name) {
      name = readLatin1String(name);
      registerType(rawType, { name, "fromWireType": function(handle) {
        var rv = Emval.toValue(handle);
        __emval_decref(handle);
        return rv;
      }, "toWireType": function(destructors, value) {
        return Emval.toHandle(value);
      }, "argPackAdvance": 8, "readValueFromPointer": simpleReadValueFromPointer, destructorFunction: null });
    }
    function floatReadValueFromPointer(name, shift) {
      switch (shift) {
        case 2:
          return function(pointer) {
            return this["fromWireType"](HEAPF32[pointer >> 2]);
          };
        case 3:
          return function(pointer) {
            return this["fromWireType"](HEAPF64[pointer >> 3]);
          };
        default:
          throw new TypeError("Unknown float type: " + name);
      }
    }
    function __embind_register_float(rawType, name, size) {
      var shift = getShiftFromSize(size);
      name = readLatin1String(name);
      registerType(rawType, { name, "fromWireType": function(value) {
        return value;
      }, "toWireType": function(destructors, value) {
        return value;
      }, "argPackAdvance": 8, "readValueFromPointer": floatReadValueFromPointer(name, shift), destructorFunction: null });
    }
    function runDestructors(destructors) {
      while (destructors.length) {
        var ptr = destructors.pop();
        var del = destructors.pop();
        del(ptr);
      }
    }
    function craftInvokerFunction(humanName, argTypes, classType, cppInvokerFunc, cppTargetFunc, isAsync) {
      var argCount = argTypes.length;
      if (argCount < 2) {
        throwBindingError("argTypes array size mismatch! Must at least get return value and 'this' types!");
      }
      var isClassMethodFunc = argTypes[1] !== null && classType !== null;
      var needsDestructorStack = false;
      for (var i = 1; i < argTypes.length; ++i) {
        if (argTypes[i] !== null && argTypes[i].destructorFunction === void 0) {
          needsDestructorStack = true;
          break;
        }
      }
      var returns = argTypes[0].name !== "void";
      var expectedArgCount = argCount - 2;
      var argsWired = new Array(expectedArgCount);
      var invokerFuncArgs = [];
      var destructors = [];
      return function() {
        if (arguments.length !== expectedArgCount) {
          throwBindingError("function " + humanName + " called with " + arguments.length + " arguments, expected " + expectedArgCount + " args!");
        }
        destructors.length = 0;
        var thisWired;
        invokerFuncArgs.length = isClassMethodFunc ? 2 : 1;
        invokerFuncArgs[0] = cppTargetFunc;
        if (isClassMethodFunc) {
          thisWired = argTypes[1]["toWireType"](destructors, this);
          invokerFuncArgs[1] = thisWired;
        }
        for (var i2 = 0; i2 < expectedArgCount; ++i2) {
          argsWired[i2] = argTypes[i2 + 2]["toWireType"](destructors, arguments[i2]);
          invokerFuncArgs.push(argsWired[i2]);
        }
        var rv = cppInvokerFunc.apply(null, invokerFuncArgs);
        function onDone(rv2) {
          if (needsDestructorStack) {
            runDestructors(destructors);
          } else {
            for (var i3 = isClassMethodFunc ? 1 : 2; i3 < argTypes.length; i3++) {
              var param = i3 === 1 ? thisWired : argsWired[i3 - 2];
              if (argTypes[i3].destructorFunction !== null) {
                argTypes[i3].destructorFunction(param);
              }
            }
          }
          if (returns) {
            return argTypes[0]["fromWireType"](rv2);
          }
        }
        return onDone(rv);
      };
    }
    function ensureOverloadTable(proto, methodName, humanName) {
      if (void 0 === proto[methodName].overloadTable) {
        var prevFunc = proto[methodName];
        proto[methodName] = function() {
          if (!proto[methodName].overloadTable.hasOwnProperty(arguments.length)) {
            throwBindingError("Function '" + humanName + "' called with an invalid number of arguments (" + arguments.length + ") - expects one of (" + proto[methodName].overloadTable + ")!");
          }
          return proto[methodName].overloadTable[arguments.length].apply(this, arguments);
        };
        proto[methodName].overloadTable = [];
        proto[methodName].overloadTable[prevFunc.argCount] = prevFunc;
      }
    }
    function exposePublicSymbol(name, value, numArguments) {
      if (Module2.hasOwnProperty(name)) {
        if (void 0 === numArguments || void 0 !== Module2[name].overloadTable && void 0 !== Module2[name].overloadTable[numArguments]) {
          throwBindingError("Cannot register public name '" + name + "' twice");
        }
        ensureOverloadTable(Module2, name, name);
        if (Module2.hasOwnProperty(numArguments)) {
          throwBindingError("Cannot register multiple overloads of a function with the same number of arguments (" + numArguments + ")!");
        }
        Module2[name].overloadTable[numArguments] = value;
      } else {
        Module2[name] = value;
        if (void 0 !== numArguments) {
          Module2[name].numArguments = numArguments;
        }
      }
    }
    function heap32VectorToArray(count, firstElement) {
      var array = [];
      for (var i = 0; i < count; i++) {
        array.push(HEAPU32[firstElement + i * 4 >> 2]);
      }
      return array;
    }
    function replacePublicSymbol(name, value, numArguments) {
      if (!Module2.hasOwnProperty(name)) {
        throwInternalError("Replacing nonexistant public symbol");
      }
      if (void 0 !== Module2[name].overloadTable && void 0 !== numArguments) {
        Module2[name].overloadTable[numArguments] = value;
      } else {
        Module2[name] = value;
        Module2[name].argCount = numArguments;
      }
    }
    function dynCallLegacy(sig, ptr, args) {
      var f = Module2["dynCall_" + sig];
      return args && args.length ? f.apply(null, [ptr].concat(args)) : f.call(null, ptr);
    }
    var wasmTableMirror = [];
    function getWasmTableEntry(funcPtr) {
      var func = wasmTableMirror[funcPtr];
      if (!func) {
        if (funcPtr >= wasmTableMirror.length) wasmTableMirror.length = funcPtr + 1;
        wasmTableMirror[funcPtr] = func = wasmTable.get(funcPtr);
      }
      return func;
    }
    function dynCall(sig, ptr, args) {
      if (sig.includes("j")) {
        return dynCallLegacy(sig, ptr, args);
      }
      var rtn = getWasmTableEntry(ptr).apply(null, args);
      return rtn;
    }
    function getDynCaller(sig, ptr) {
      var argCache = [];
      return function() {
        argCache.length = 0;
        Object.assign(argCache, arguments);
        return dynCall(sig, ptr, argCache);
      };
    }
    function embind__requireFunction(signature, rawFunction) {
      signature = readLatin1String(signature);
      function makeDynCaller() {
        if (signature.includes("j")) {
          return getDynCaller(signature, rawFunction);
        }
        return getWasmTableEntry(rawFunction);
      }
      var fp = makeDynCaller();
      if (typeof fp != "function") {
        throwBindingError("unknown function pointer with signature " + signature + ": " + rawFunction);
      }
      return fp;
    }
    var UnboundTypeError = void 0;
    function getTypeName(type) {
      var ptr = ___getTypeName(type);
      var rv = readLatin1String(ptr);
      _free(ptr);
      return rv;
    }
    function throwUnboundTypeError(message, types) {
      var unboundTypes = [];
      var seen = {};
      function visit(type) {
        if (seen[type]) {
          return;
        }
        if (registeredTypes[type]) {
          return;
        }
        if (typeDependencies[type]) {
          typeDependencies[type].forEach(visit);
          return;
        }
        unboundTypes.push(type);
        seen[type] = true;
      }
      types.forEach(visit);
      throw new UnboundTypeError(message + ": " + unboundTypes.map(getTypeName).join([", "]));
    }
    function __embind_register_function(name, argCount, rawArgTypesAddr, signature, rawInvoker, fn, isAsync) {
      var argTypes = heap32VectorToArray(argCount, rawArgTypesAddr);
      name = readLatin1String(name);
      rawInvoker = embind__requireFunction(signature, rawInvoker);
      exposePublicSymbol(name, function() {
        throwUnboundTypeError("Cannot call " + name + " due to unbound types", argTypes);
      }, argCount - 1);
      whenDependentTypesAreResolved([], argTypes, function(argTypes2) {
        var invokerArgsArray = [argTypes2[0], null].concat(argTypes2.slice(1));
        replacePublicSymbol(name, craftInvokerFunction(name, invokerArgsArray, null, rawInvoker, fn, isAsync), argCount - 1);
        return [];
      });
    }
    function integerReadValueFromPointer(name, shift, signed) {
      switch (shift) {
        case 0:
          return signed ? function readS8FromPointer(pointer) {
            return HEAP8[pointer];
          } : function readU8FromPointer(pointer) {
            return HEAPU8[pointer];
          };
        case 1:
          return signed ? function readS16FromPointer(pointer) {
            return HEAP16[pointer >> 1];
          } : function readU16FromPointer(pointer) {
            return HEAPU16[pointer >> 1];
          };
        case 2:
          return signed ? function readS32FromPointer(pointer) {
            return HEAP32[pointer >> 2];
          } : function readU32FromPointer(pointer) {
            return HEAPU32[pointer >> 2];
          };
        default:
          throw new TypeError("Unknown integer type: " + name);
      }
    }
    function __embind_register_integer(primitiveType, name, size, minRange, maxRange) {
      name = readLatin1String(name);
      if (maxRange === -1) {
        maxRange = 4294967295;
      }
      var shift = getShiftFromSize(size);
      var fromWireType = (value) => value;
      if (minRange === 0) {
        var bitshift = 32 - 8 * size;
        fromWireType = (value) => value << bitshift >>> bitshift;
      }
      var isUnsignedType = name.includes("unsigned");
      var checkAssertions = (value, toTypeName) => {
      };
      var toWireType;
      if (isUnsignedType) {
        toWireType = function(destructors, value) {
          checkAssertions(value, this.name);
          return value >>> 0;
        };
      } else {
        toWireType = function(destructors, value) {
          checkAssertions(value, this.name);
          return value;
        };
      }
      registerType(primitiveType, { name, "fromWireType": fromWireType, "toWireType": toWireType, "argPackAdvance": 8, "readValueFromPointer": integerReadValueFromPointer(name, shift, minRange !== 0), destructorFunction: null });
    }
    function __embind_register_memory_view(rawType, dataTypeIndex, name) {
      var typeMapping = [Int8Array, Uint8Array, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array];
      var TA = typeMapping[dataTypeIndex];
      function decodeMemoryView(handle) {
        handle = handle >> 2;
        var heap = HEAPU32;
        var size = heap[handle];
        var data = heap[handle + 1];
        return new TA(heap.buffer, data, size);
      }
      name = readLatin1String(name);
      registerType(rawType, { name, "fromWireType": decodeMemoryView, "argPackAdvance": 8, "readValueFromPointer": decodeMemoryView }, { ignoreDuplicateRegistrations: true });
    }
    function __embind_register_std_string(rawType, name) {
      name = readLatin1String(name);
      var stdStringIsUTF8 = name === "std::string";
      registerType(rawType, { name, "fromWireType": function(value) {
        var length = HEAPU32[value >> 2];
        var payload = value + 4;
        var str;
        if (stdStringIsUTF8) {
          var decodeStartPtr = payload;
          for (var i = 0; i <= length; ++i) {
            var currentBytePtr = payload + i;
            if (i == length || HEAPU8[currentBytePtr] == 0) {
              var maxRead = currentBytePtr - decodeStartPtr;
              var stringSegment = UTF8ToString(decodeStartPtr, maxRead);
              if (str === void 0) {
                str = stringSegment;
              } else {
                str += String.fromCharCode(0);
                str += stringSegment;
              }
              decodeStartPtr = currentBytePtr + 1;
            }
          }
        } else {
          var a = new Array(length);
          for (var i = 0; i < length; ++i) {
            a[i] = String.fromCharCode(HEAPU8[payload + i]);
          }
          str = a.join("");
        }
        _free(value);
        return str;
      }, "toWireType": function(destructors, value) {
        if (value instanceof ArrayBuffer) {
          value = new Uint8Array(value);
        }
        var length;
        var valueIsOfTypeString = typeof value == "string";
        if (!(valueIsOfTypeString || value instanceof Uint8Array || value instanceof Uint8ClampedArray || value instanceof Int8Array)) {
          throwBindingError("Cannot pass non-string to std::string");
        }
        if (stdStringIsUTF8 && valueIsOfTypeString) {
          length = lengthBytesUTF8(value);
        } else {
          length = value.length;
        }
        var base = _malloc(4 + length + 1);
        var ptr = base + 4;
        HEAPU32[base >> 2] = length;
        if (stdStringIsUTF8 && valueIsOfTypeString) {
          stringToUTF8(value, ptr, length + 1);
        } else {
          if (valueIsOfTypeString) {
            for (var i = 0; i < length; ++i) {
              var charCode = value.charCodeAt(i);
              if (charCode > 255) {
                _free(ptr);
                throwBindingError("String has UTF-16 code units that do not fit in 8 bits");
              }
              HEAPU8[ptr + i] = charCode;
            }
          } else {
            for (var i = 0; i < length; ++i) {
              HEAPU8[ptr + i] = value[i];
            }
          }
        }
        if (destructors !== null) {
          destructors.push(_free, base);
        }
        return base;
      }, "argPackAdvance": 8, "readValueFromPointer": simpleReadValueFromPointer, destructorFunction: function(ptr) {
        _free(ptr);
      } });
    }
    function UTF16ToString(ptr, maxBytesToRead) {
      var str = "";
      for (var i = 0; !(i >= maxBytesToRead / 2); ++i) {
        var codeUnit = HEAP16[ptr + i * 2 >> 1];
        if (codeUnit == 0) break;
        str += String.fromCharCode(codeUnit);
      }
      return str;
    }
    function stringToUTF16(str, outPtr, maxBytesToWrite) {
      if (maxBytesToWrite === void 0) {
        maxBytesToWrite = 2147483647;
      }
      if (maxBytesToWrite < 2) return 0;
      maxBytesToWrite -= 2;
      var startPtr = outPtr;
      var numCharsToWrite = maxBytesToWrite < str.length * 2 ? maxBytesToWrite / 2 : str.length;
      for (var i = 0; i < numCharsToWrite; ++i) {
        var codeUnit = str.charCodeAt(i);
        HEAP16[outPtr >> 1] = codeUnit;
        outPtr += 2;
      }
      HEAP16[outPtr >> 1] = 0;
      return outPtr - startPtr;
    }
    function lengthBytesUTF16(str) {
      return str.length * 2;
    }
    function UTF32ToString(ptr, maxBytesToRead) {
      var i = 0;
      var str = "";
      while (!(i >= maxBytesToRead / 4)) {
        var utf32 = HEAP32[ptr + i * 4 >> 2];
        if (utf32 == 0) break;
        ++i;
        if (utf32 >= 65536) {
          var ch = utf32 - 65536;
          str += String.fromCharCode(55296 | ch >> 10, 56320 | ch & 1023);
        } else {
          str += String.fromCharCode(utf32);
        }
      }
      return str;
    }
    function stringToUTF32(str, outPtr, maxBytesToWrite) {
      if (maxBytesToWrite === void 0) {
        maxBytesToWrite = 2147483647;
      }
      if (maxBytesToWrite < 4) return 0;
      var startPtr = outPtr;
      var endPtr = startPtr + maxBytesToWrite - 4;
      for (var i = 0; i < str.length; ++i) {
        var codeUnit = str.charCodeAt(i);
        if (codeUnit >= 55296 && codeUnit <= 57343) {
          var trailSurrogate = str.charCodeAt(++i);
          codeUnit = 65536 + ((codeUnit & 1023) << 10) | trailSurrogate & 1023;
        }
        HEAP32[outPtr >> 2] = codeUnit;
        outPtr += 4;
        if (outPtr + 4 > endPtr) break;
      }
      HEAP32[outPtr >> 2] = 0;
      return outPtr - startPtr;
    }
    function lengthBytesUTF32(str) {
      var len = 0;
      for (var i = 0; i < str.length; ++i) {
        var codeUnit = str.charCodeAt(i);
        if (codeUnit >= 55296 && codeUnit <= 57343) ++i;
        len += 4;
      }
      return len;
    }
    function __embind_register_std_wstring(rawType, charSize, name) {
      name = readLatin1String(name);
      var decodeString, encodeString, getHeap, lengthBytesUTF, shift;
      if (charSize === 2) {
        decodeString = UTF16ToString;
        encodeString = stringToUTF16;
        lengthBytesUTF = lengthBytesUTF16;
        getHeap = () => HEAPU16;
        shift = 1;
      } else if (charSize === 4) {
        decodeString = UTF32ToString;
        encodeString = stringToUTF32;
        lengthBytesUTF = lengthBytesUTF32;
        getHeap = () => HEAPU32;
        shift = 2;
      }
      registerType(rawType, { name, "fromWireType": function(value) {
        var length = HEAPU32[value >> 2];
        var HEAP = getHeap();
        var str;
        var decodeStartPtr = value + 4;
        for (var i = 0; i <= length; ++i) {
          var currentBytePtr = value + 4 + i * charSize;
          if (i == length || HEAP[currentBytePtr >> shift] == 0) {
            var maxReadBytes = currentBytePtr - decodeStartPtr;
            var stringSegment = decodeString(decodeStartPtr, maxReadBytes);
            if (str === void 0) {
              str = stringSegment;
            } else {
              str += String.fromCharCode(0);
              str += stringSegment;
            }
            decodeStartPtr = currentBytePtr + charSize;
          }
        }
        _free(value);
        return str;
      }, "toWireType": function(destructors, value) {
        if (!(typeof value == "string")) {
          throwBindingError("Cannot pass non-string to C++ string type " + name);
        }
        var length = lengthBytesUTF(value);
        var ptr = _malloc(4 + length + charSize);
        HEAPU32[ptr >> 2] = length >> shift;
        encodeString(value, ptr + 4, length + charSize);
        if (destructors !== null) {
          destructors.push(_free, ptr);
        }
        return ptr;
      }, "argPackAdvance": 8, "readValueFromPointer": simpleReadValueFromPointer, destructorFunction: function(ptr) {
        _free(ptr);
      } });
    }
    function __embind_register_void(rawType, name) {
      name = readLatin1String(name);
      registerType(rawType, { isVoid: true, name, "argPackAdvance": 0, "fromWireType": function() {
        return void 0;
      }, "toWireType": function(destructors, o) {
        return void 0;
      } });
    }
    var emval_symbols = {};
    function getStringOrSymbol(address2) {
      var symbol = emval_symbols[address2];
      if (symbol === void 0) {
        return readLatin1String(address2);
      }
      return symbol;
    }
    function emval_get_global() {
      if (typeof globalThis == "object") {
        return globalThis;
      }
      function testGlobal(obj) {
        obj["$$$embind_global$$$"] = obj;
        var success = typeof $$$embind_global$$$ == "object" && obj["$$$embind_global$$$"] == obj;
        if (!success) {
          delete obj["$$$embind_global$$$"];
        }
        return success;
      }
      if (typeof $$$embind_global$$$ == "object") {
        return $$$embind_global$$$;
      }
      if (typeof global == "object" && testGlobal(global)) {
        $$$embind_global$$$ = global;
      } else if (typeof self == "object" && testGlobal(self)) {
        $$$embind_global$$$ = self;
      }
      if (typeof $$$embind_global$$$ == "object") {
        return $$$embind_global$$$;
      }
      throw Error("unable to get global object.");
    }
    function __emval_get_global(name) {
      if (name === 0) {
        return Emval.toHandle(emval_get_global());
      } else {
        name = getStringOrSymbol(name);
        return Emval.toHandle(emval_get_global()[name]);
      }
    }
    function __emval_incref(handle) {
      if (handle > 4) {
        emval_handle_array[handle].refcount += 1;
      }
    }
    function requireRegisteredType(rawType, humanName) {
      var impl = registeredTypes[rawType];
      if (void 0 === impl) {
        throwBindingError(humanName + " has unknown type " + getTypeName(rawType));
      }
      return impl;
    }
    function craftEmvalAllocator(argCount) {
      var argsList = new Array(argCount + 1);
      return function(constructor, argTypes, args) {
        argsList[0] = constructor;
        for (var i = 0; i < argCount; ++i) {
          var argType = requireRegisteredType(HEAPU32[argTypes + i * 4 >> 2], "parameter " + i);
          argsList[i + 1] = argType["readValueFromPointer"](args);
          args += argType["argPackAdvance"];
        }
        var obj = new (constructor.bind.apply(constructor, argsList))();
        return Emval.toHandle(obj);
      };
    }
    var emval_newers = {};
    function __emval_new(handle, argCount, argTypes, args) {
      handle = Emval.toValue(handle);
      var newer = emval_newers[argCount];
      if (!newer) {
        newer = craftEmvalAllocator(argCount);
        emval_newers[argCount] = newer;
      }
      return newer(handle, argTypes, args);
    }
    function _abort() {
      abort("");
    }
    function _emscripten_memcpy_big(dest, src, num2) {
      HEAPU8.copyWithin(dest, src, src + num2);
    }
    function getHeapMax() {
      return 2147483648;
    }
    function emscripten_realloc_buffer(size) {
      var b = wasmMemory.buffer;
      try {
        wasmMemory.grow(size - b.byteLength + 65535 >>> 16);
        updateMemoryViews();
        return 1;
      } catch (e) {
      }
    }
    function _emscripten_resize_heap(requestedSize) {
      var oldSize = HEAPU8.length;
      requestedSize = requestedSize >>> 0;
      var maxHeapSize = getHeapMax();
      if (requestedSize > maxHeapSize) {
        return false;
      }
      let alignUp = (x, multiple) => x + (multiple - x % multiple) % multiple;
      for (var cutDown = 1; cutDown <= 4; cutDown *= 2) {
        var overGrownHeapSize = oldSize * (1 + 0.2 / cutDown);
        overGrownHeapSize = Math.min(overGrownHeapSize, requestedSize + 100663296);
        var newSize = Math.min(maxHeapSize, alignUp(Math.max(requestedSize, overGrownHeapSize), 65536));
        var replacement = emscripten_realloc_buffer(newSize);
        if (replacement) {
          return true;
        }
      }
      return false;
    }
    embind_init_charCodes();
    BindingError = Module2["BindingError"] = extendError(Error, "BindingError");
    InternalError = Module2["InternalError"] = extendError(Error, "InternalError");
    init_emval();
    UnboundTypeError = Module2["UnboundTypeError"] = extendError(Error, "UnboundTypeError");
    var wasmImports = { "n": ___cxa_throw, "o": __embind_register_bigint, "l": __embind_register_bool, "r": __embind_register_emval, "k": __embind_register_float, "c": __embind_register_function, "b": __embind_register_integer, "a": __embind_register_memory_view, "g": __embind_register_std_string, "f": __embind_register_std_wstring, "m": __embind_register_void, "d": __emval_decref, "e": __emval_get_global, "i": __emval_incref, "h": __emval_new, "j": _abort, "q": _emscripten_memcpy_big, "p": _emscripten_resize_heap };
    var asm = createWasm();
    var ___wasm_call_ctors = function() {
      return (___wasm_call_ctors = Module2["asm"]["t"]).apply(null, arguments);
    };
    var _malloc = function() {
      return (_malloc = Module2["asm"]["u"]).apply(null, arguments);
    };
    var _free = function() {
      return (_free = Module2["asm"]["v"]).apply(null, arguments);
    };
    var ___getTypeName = Module2["___getTypeName"] = function() {
      return (___getTypeName = Module2["___getTypeName"] = Module2["asm"]["w"]).apply(null, arguments);
    };
    var __embind_initialize_bindings = Module2["__embind_initialize_bindings"] = function() {
      return (__embind_initialize_bindings = Module2["__embind_initialize_bindings"] = Module2["asm"]["x"]).apply(null, arguments);
    };
    var ___errno_location = function() {
      return (___errno_location = Module2["asm"]["__errno_location"]).apply(null, arguments);
    };
    var ___cxa_is_pointer_type = function() {
      return (___cxa_is_pointer_type = Module2["asm"]["z"]).apply(null, arguments);
    };
    var calledRun;
    dependenciesFulfilled = function runCaller() {
      if (!calledRun) run2();
      if (!calledRun) dependenciesFulfilled = runCaller;
    };
    function run2() {
      if (runDependencies > 0) {
        return;
      }
      preRun();
      if (runDependencies > 0) {
        return;
      }
      function doRun() {
        if (calledRun) return;
        calledRun = true;
        Module2["calledRun"] = true;
        if (ABORT) return;
        initRuntime();
        readyPromiseResolve(Module2);
        if (Module2["onRuntimeInitialized"]) Module2["onRuntimeInitialized"]();
        postRun();
      }
      if (Module2["setStatus"]) {
        Module2["setStatus"]("Running...");
        setTimeout(function() {
          setTimeout(function() {
            Module2["setStatus"]("");
          }, 1);
          doRun();
        }, 1);
      } else {
        doRun();
      }
    }
    if (Module2["preInit"]) {
      if (typeof Module2["preInit"] == "function") Module2["preInit"] = [Module2["preInit"]];
      while (Module2["preInit"].length > 0) {
        Module2["preInit"].pop()();
      }
    }
    run2();
    return Module2.ready;
  });
})();
var WASM = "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AiABKAIMNgIMIAIgASgCEDYCECACIAEoAhQ2AhQgAiABKAIYNgIYIAIgASgCHDYCHCACIAEoAiA2AiAgAiABKAIkNgIkIAIgASgCKDYCKCACIAEoAiw2AiwgAiABKAIwNgIwIAIgASgCNDYCNCACIAEoAjg2AjggAiABKAI8NgI8IAFBQGshASACQUBrIgIgBU0NAAsLIAIgBE8NAQNAIAIgASgCADYCACABQQRqIQEgAkEEaiICIARJDQALDAELIANBBEkEQCAAIQIMAQsgACADQQRrIgRLBEAgACECDAELIAAhAgNAIAIgAS0AADoAACACIAEtAAE6AAEgAiABLQACOgACIAIgAS0AAzoAAyABQQRqIQEgAkEEaiICIARNDQALCyACIANJBEADQCACIAEtAAA6AAAgAUEBaiEBIAJBAWoiAiADRw0ACwsgAAvyAgICfwF+AkAgAkUNACAAIAE6AAAgACACaiIDQQFrIAE6AAAgAkEDSQ0AIAAgAToAAiAAIAE6AAEgA0EDayABOgAAIANBAmsgAToAACACQQdJDQAgACABOgADIANBBGsgAToAACACQQlJDQAgAEEAIABrQQNxIgRqIgMgAUH/AXFBgYKECGwiATYCACADIAIgBGtBfHEiBGoiAkEEayABNgIAIARBCUkNACADIAE2AgggAyABNgIEIAJBCGsgATYCACACQQxrIAE2AgAgBEEZSQ0AIAMgATYCGCADIAE2AhQgAyABNgIQIAMgATYCDCACQRBrIAE2AgAgAkEUayABNgIAIAJBGGsgATYCACACQRxrIAE2AgAgBCADQQRxQRhyIgRrIgJBIEkNACABrUKBgICAEH4hBSADIARqIQEDQCABIAU3AxggASAFNwMQIAEgBTcDCCABIAU3AwAgAUEgaiEBIAJBIGsiAkEfSw0ACwsgAAuXKQELfyMAQRBrIgskAAJAAkACQAJAAkACQAJAAkACQCAAQfQBTQRAQaDbACgCACIGQRAgAEELakF4cSAAQQtJGyIFQQN2IgB2IgFBA3EEQAJAIAFBf3NBAXEgAGoiAkEDdCIBQcjbAGoiACABQdDbAGooAgAiASgCCCIERgRAQaDbACAGQX4gAndxNgIADAELIAQgADYCDCAAIAQ2AggLIAFBCGohACABIAJBA3QiAkEDcjYCBCABIAJqIgEgASgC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A39BBCECAn8gACABckEDcUUEQEEAIAAoAgAgASgCAEYNARoLAkADQCAALQAAIgMgAS0AACIERw0BIAFBAWohASAAQQFqIQAgAkEBayICDQALQQAPCyADIARrCwt0AQF/IAJFBEAgACgCBCABKAIERg8LIAAgAUYEQEEBDwsgASgCBCICLQAAIQECQCAAKAIEIgMtAAAiAEUNACAAIAFHDQADQCACLQABIQEgAy0AASIARQ0BIAJBAWohAiADQQFqIQMgACABRg0ACwsgACABRgv/AwERfyABQQNsIQ5BACABayEPIAFBfWwhEEEAIAFBAnRrIRFBACABQQF0IhJrIRMgBEEBdEEBciEUA0AgAyEEAkAgACATaiIKLQAAIgggACABaiIMLQAAIgtrIhVB78kAai0AACAAIA9qIg0tAAAiAyAALQAAIglrQe/JAGotAABBAnRqIBRKDQAgACARai0AACAAIBBqLQAAIgdrQe/JAGotAAAgBUoNACAHIAhrQe/JAGotAAAgBUoNACAIIANrQe/JAGotAAAiFiAFSg0AIAAgDmotAAAgACASai0AACIHa0HvyQBqLQAAIAVKDQAgByALa0HvyQBqLQAAIAVKDQAgCyAJa0HvyQBqLQAAIhcgBUoNACAJIANrQQNsIQcCfyAGIBZOIAYgF05xRQRAIA0gAyAHIBVB/DdqLAAAaiIDQQNqQQN1QfDAAGosAABqQe/DAGotAAA6AAAgACEMIAkgA0EEakEDdUHwwABqLAAAawwBCyAKIAggB0EEakEDdUHwwABqLAAAIghBAWpBAXUiCmpB78MAai0AADoAACANIAdBA2pBA3VB8MAAaiwAACADakHvwwBqLQAAOgAAIAAgCSAIa0HvwwBqLQAAOgAAIAsgCmsLIQMgDCADQe/DAGotAAA6AAALIARBAWshAyAAIAJqIQAgBEEBSw0ACwv0AQEHfwJAIAFBAEwNACAAQUBrIQYDQCAGKAIAIAAoAjhIBEAgACgCGEEATA0CCyAAKAIEBEAgACAAKQJMQiCJNwJMCyAAIAJBhOEAQYDhACAAKAIAGygCABEDAAJAIAAoAgQNACAAKAI0IAAoAghsQQBMDQAgACgCTCEHIAAoAlAhCEEAIQUDQCAHIAVBAnQiCWoiCiAKKAIAIAggCWooAgBqNgIAIAVBAWoiBSAAKAI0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akG0AWogBSANIAogBhAnIANBAUYNAQNAIAAgAkEBayIDQRRsakG0AWogBSANIAYgBhAnIAJBAUshBCADIQIgBA0ACwwBCyAGIApGDQAgBiAKIAggCWxBAnQQFBoLIA8gEGohAwJAIA5BAEwNAEEAIQlBACECIA5BBE8EQCAOQXxxIQ8DQCACIANqIAYgAkECdGooAgBBCHY6AAAgAyACQQFyIgRqIAYgBEECdGooAgBBCHY6AAAgAyACQQJyIgRqIAYgBEECdGooAgBBCHY6AAAgAyACQQNyIgRqIAYgBEECdGooAgBBCHY6AAAgAkEEaiICIA9HDQALCyAOQQNxIgRFDQADQCACIANqIAYgAkECdGooAgBBCHY6AAAgAkEBaiECIAlBAWoiCSAERw0ACwsgCygCDCIEBEAgCygCjAEhAiAIQQFxBH8gAiADIAMgByAEQQJ0QbDgAGooAgARAQAgBUEBaiEFIAMiAiAHagUgAwshBCAIQQFHBEADQCACIAQgBCAHIAsoAgxBAnRBsOAAaigCABEBACAEIAQgB2oiAiACIAcgCygCDEECdEGw4ABqKAIAEQEAIAIgB2ohBCACIQMgBUECaiIFIA1HDQALCyALIAM2AowBCyAKIAAoAmQiCSAIbEECdGohCiANIQUgDCAIayIMQQBKDQALCyAAIAE2AmwgACABNgJ0C+IBAQR/IAAEfyAALQAABUEACyEAAkAgA0EATA0AIANBA3EhBQJAIANBBEkEQEEAIQMMAQsgA0F8cSEHQQAhAwNAIAIgA2ogASADai0AACAAaiIAOgAAIAIgA0EBciIEaiABIARqLQAAIABqIgA6AAAgAiADQQJyIgRqIAEgBGotAAAgAGoiADoAACACIANBA3IiBGogASAEai0AACAAaiIAOgAAIANBBGoiAyAHRw0ACwsgBUUNAANAIAIgA2ogASADai0AACAAaiIAOgAAIANBAWohAyAGQQFqIgYgBUcNAAsLC88CAQR/AkAgAARAIANBAEwNASADQQFHBEAgA0EBcSEFIANBfnEhBwNAIAIgBGogASAEai0AACAAIARqLQAAajoAACACIARBAXIiA2ogASADai0AACAAIANqLQAAajoAACAEQQJqIgQgB0cNAAsgBUUNAgsgAiAEaiABIARqLQAAIAAgBGotAABqOgAADwsgA0EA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AigCGCACKAIcajYCGCACIAIoAkQgAigCSGo2AkQgAiACKAJAQQFqNgJAIAEoAhwiAigCGEEATARAQYjhACEDAkACQCACKAIEDQBBjOEAIQMgAigCFA0AIAIoAjQgAigCCGxBAEwNASACKAJMIQRBACEDA0AgAigCRCADaiAEIANBAnQiCGooAgA6AAAgAigCTCIEIAhqQQA2AgAgA0EBaiIDIAIoAjQgAigCCGxIDQALDAELIAIgAygCABEAAAsgAiACKAIYIAIoAhxqNgIYIAIgAigCRCACKAJIajYCRCACIAIoAkBBAWo2AkALIAEoAiAiAigCGEEATARAQYjhACEDAkACQCACKAIEDQBBjOEAIQMgAigCFA0AIAIoAjQgAigCCGxBAEwNASACKAJMIQRBACEDA0AgAigCRCADaiAEIANBAnQiCGooAgA6AAAgAigCTCIEIAhqQQA2AgAgA0EBaiIDIAIoAjQgAigCCGxIDQALDAELIAIgAygCABEAAAsgAiACKAIYIAIoAhxqNgIYIAIgAigCRCACKAJIajYCRCACIAIoAkBBAWo2AkAgASgCICECCyABKAIYIgMoAkQgASgCHCgCRCACKAJEIAwgAygCNCAOEQIAIAZBAWohBiAMIAsoAhRqIQwgASgCGCICQUBrKAIAIAIoAjhIDQALCyAGIAlqIQkgByAKSA0ACyAJC+kCAQl/IAEoAgAiBCgCHCIGIAQoAiwiAyABKAIQIghsaiEFAkAgACgCaCIHBEAgACgCECICQQBMDQEgBCgCICEJIAEoAiQhAyAAKAIAIQYgBCgCECEKQQAhAANAIAcgAyACIAcgBhAbIgsgBmxqIQcgAxAkIABqIQAgAiALayICQQBKDQALIABBAEwNASAKIAggCWxqIAQoAiAgBSAEKAIsIAEoAiQoAjQgAEEBEDFBAA8LIAZFDQAgAkEATA0AIAAoAmAhASACQQhPBEAgAkF4cSEEQQAhAANAIAVB/wEgARAVIANqQf8BIAEQFSADakH/ASABEBUgA2pB/wEgARAVIANqQf8BIAEQFSADakH/ASABEBUgA2pB/wEgARAVIANqQf8BIAEQFSADaiEFIABBCGoiACAERw0ACwsgAkEHcSICRQ0AQQAhAANAIAVB/wEgARAVIANqIQUgAEEBaiIAIAJHDQALC0EAC7MCAQd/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6OcAKAIAIgAEQEHo5wAgACgCCDYCACAAKAIEIAAoAgARAAAgABASDAELC0Hh5wBBADoAAAsGAEGAggQLJAEBf0HE4gAoAgAiAARAA0AgACgCABEKACAAKAIEIgANAAsLC4UBAQN/AkAgACgCBCICIgBBA3EEQANAIAAtAABFDQIgAEEBaiIAQQNxDQALCwNAIAAiAUEEaiEAIAEoAgAiA0F/cyADQYGChAhrcUGAgYKEeHFFDQALA0AgASIAQQFqIQEgAC0AAA0ACwsgACACa0EBaiIAEBYiAQR/IAEgAiAAEBQFQQALC9MBAQF+IAAgAC0A3wEgAEEZay0AACAALQC/ASAAQRprLQAAIAAtAJ8BIABBG2stAAAgAC0AfyAAQRxrLQAAIAAtAF8gAEEday0AACAALQA/IABBHmstAAAgAC0AHyAAQR9rLQAAIABBIGstAAAgAEEBay0AAGpqampqampqampqampqakEIakEEdq1C/wGDQoGChIiQoMCAAX4iATcA4AEgACABNwDAASAAIAE3AKABIAAgATcAgAEgACABNwBgIAAgATcAQCAAIAE3ACAgACABNwAAC9cIARJ/IABB78MAIABBIWstAABrIgIgAEEBay0AAGoiASAAQSBrIgstAAAiA2otAAA6AAAgACABIABBH2siDC0AACIEai0AADoAASAAIAEgAEEeayINLQAAIgVqLQAAOgACIAAgASAAQR1rIg4tAAAiBmotAAA6AAMgACABIABBHGsiDy0AACIHai0AADoABCAAIAEgAEEbayIQLQAAIghqLQAAOgAFIAAgASAAQRprIhEtAAAiCWotAAA6AAYgACABIABBGWsiEi0AACIKai0AADoAByAAIAogAiAALQAfaiIBai0AADoAJyAAIAEgCWotAAA6ACYgACABIAhqLQAAOgAlIAAgASAHai0AADoAJCAAIAEgBmotAAA6ACMgACABIAVqLQAAOgAiIAAgASAEai0AADoAISAAIAEgA2otAAA6ACAgACAKIAIgAC0AP2oiAWotAAA6AEcgACABIAlqLQAAOgBGIAAgASAIai0AADoARSAAIAEgB2otAAA6AEQgACABIAZqLQAAOgBDIAAgASAFai0AADoAQiAAIAEgBGotAAA6AEEgACABIANqLQAAOgBAIAAgAiAALQBfaiIBIAstAAAiA2otAAA6AGAgACABIAwtAAAiBGotAAA6AGEgACABIA0tAAAiBWotAAA6AGIgACABIA4tAAAiBmotAAA6AGMgACABIA8tAAAiB2otAAA6AGQgACABIBAtAAAiCGotAAA6AGUgACABIBEtAAAiCWotAAA6AGYgACABIBItAAAiCmotAAA6AGcgACAKIAIgAC0Af2oiAWotAAA6AIcBIAAgASAJai0AADoAhgEgACABIAhqLQAAOgCFASAAIAEgB2otAAA6AIQBIAAgASAGai0AADoAgwEgACABIAVqLQAAOgCCASAAIAEgBGotAAA6AIEBIAAgASADai0AADoAgAEgACAKIAIgAC0AnwFqIgFqLQAAOgCnASAAIAEgCWotAAA6AKYBIAAgASAIai0AADoApQEgACABIAdqLQAAOgCkASAAIAEgBmotAAA6AKMBIAAgASAFai0AADoAogEgACABIARqLQAAOgChASAAIAEgA2otAAA6AKABIAAgAiAALQC/AWoiASALLQAAIgtqLQAAOgDAASAAIAEgDC0AACIDai0AADoAwQEgACABIA0tAAAiDGotAAA6AMIBIAAgASAOLQAAIgRqLQAAOgDDASAAIAEgDy0AACINai0AADoAxAEgACABIBAtAAAiBWotAAA6AMUBIAAgASARLQAAIg5qLQAAOgDGASAAIAEgEi0AACIGai0AADoAxwEgACAGIAIgAC0A3wFqIgJqLQAAOgDnASAAIAIgDmotAAA6AOYBIAAgAiAFai0AADoA5QEgACACIA1qLQAAOgDkASAAIAIgBGotAAA6AOMBIAAgAiAMai0AADoA4gEgACACIANqLQAAOgDhASAAIAIgC2otAAA6AOABC0gBAX4gACAAQSBrKQAAIgE3AOABIAAgATcAwAEgACABNwCgASAAIAE3AIABIAAgATcAYCAAIAE3AEAgACABNwAgIAAgATcAAAu0AQAgACAAMQAfQoGChIiQoMCAAX43ACAgACAAMQA/QoGChIiQoMCAAX43AEAgACAAMQBfQoGChIiQoMCAAX43AGAgACAAMQB/QoGChIiQoMCAAX43AIABIAAgADEAnwFCgYKEiJCgwIABfjcAoAEgACAAMQC/AUKBgoSIkKDAgAF+NwDAASAAIAAxAN8BQoGChIiQoMCAAX43AOABIAAgAEEBazEAAEKBgoSIkKDAgAF+NwAAC4sBAQF+IAAgAC0A3wEgAC0AvwEgAC0AnwEgAC0AfyAALQBfIAAtAD8gAEEBay0AACAALQAfampqampqakEEakEDdq1C/wGDQoGChIiQoMCAAX4iATcA4AEgACABNwDAASAAIAE3AKABIAAgATcAgAEgACABNwBgIAAgATcAQCAAIAE3ACAgACABNwAAC50BAQF+IAAgAEEZay0AACAAQRprLQAAIABBG2stAAAgAEEcay0AACAAQR1rLQAAIABBHmstAAAgAEEgay0AACAAQR9rLQAAampqampqakEEakEDdq1C/wGDQoGChIiQoMCAAX4iATcA4AEgACABNwDAASAAIAE3AKABIAAgATcAgAEgACABNwBgIAAgATcAQCAAIAE3ACAgACABNwAACwcAIAARDwALhgEAIABCgIGChIiQoMCAfzcA4AEgAEKAgYKEiJCgwIB/NwDAASAAQoCBgoSIkKDAgH83AKABIABCgIGChIiQoMCAfzcAgAEgAEKAgYKEiJCgwIB/NwBgIABCgIGChIiQoMCAfzcAQCAAQoCBgoSIkKDAgH83ACAgAEKAgYKEiJCgwIB/NwAAC48EAQF+IAAgAEERay0AACAALQDfAyAAQRJrLQAAIAAtAL8DIABBE2stAAAgAC0AnwMgAEEUay0AACAALQD/AiAAQRVrLQAAIAAtAN8CIABBFmstAAAgAC0AvwIgAEEXay0AACAALQCfAiAAQRhrLQAAIAAtAP8BIABBGWstAAAgAC0A3wEgAEEaay0AACAALQC/ASAAQRtrLQAAIAAtAJ8BIABBHGstAAAgAC0AfyAAQR1rLQAAIAAtAF8gAEEeay0AACAALQA/IABBH2stAAAgAC0AHyAAQQFrLQAAIABBIGstAABqampqampqampqampqampqampqampqampqampqampqQRBqQQV2rUL/AYNCgYKEiJCgwIABfiIBNwAIIAAgATcAACAAIAE3ACAgACABNwAoIAAgATcAQCAAIAE3AEggACABNwBgIAAgATcAaCAAIAE3AIABIAAgATcAiAEgACABNwCgASAAIAE3AKgBIAAgATcAwAEgACABNwDIASAAIAE3AOgBIAAgATcA4AEgACABNwCIAiAAIAE3AIACIAAgATcAqAIgACABNwCgAiAAIAE3AMgCIAAgATcAwAIgACABNwDoAiAAIAE3AOACIAAgATcAiAMgACABNwCAAyAAIAE3AKgDIAAgATcAoAMgACABNwDIAyAAIAE3AMADIAAgATcA6AMgACABNwDgAwukAwETfyAAQRFrIQMgAEESayEEIABBE2shBSAAQRRrIQYgAEEVayEHIABBFmshCCAAQRdrIQkgAEEYayEKIABBGWshCyAAQRprIQwgAEEbayENIABBHGshDiAAQR1rIQ8gAEEeayEQIABBH2shESAAQSBrIRJB78MAIABBIWstAABrIRMDQCAAIBMgAEEBay0AAGoiASASLQAAai0AADoAACAAIAEgES0AAGotAAA6AAEgACABIBAtAABqLQAAOgACIAAgASAPLQAAai0AADoAAyAAIAEgDi0AAGotAAA6AAQgACABIA0tAABqLQAAOgAFIAAgASAMLQAAai0AADoABiAAIAEgCy0AAGotAAA6AAcgACABIAotAABqLQAAOgAIIAAgASAJLQAAai0AADoACSAAIAEgCC0AAGotAAA6AAogACABIActAABqLQAAOgALIAAgASAGLQAAai0AADoADCAAIAEgBS0AAGotAAA6AA0gACABIAQtAABqLQAAOgAOIAAgASADLQAAai0AADoADyAAQSBqIQAgAkEBaiICQRBHDQALC5cCAgJ+AX8gACAAQSBrIgMpAAAiATcAACAAIAE3ACAgACABNwBAIAAgATcAYCAAIAE3AIABIAAgATcAoAEgACABNwDAASAAIAE3AOABIAAgAykACCIBNwAIIAAgATcAKCAAIAE3AEggACABNwBoIAAgATcAiAEgACABNwCoASAAIAE3AMgBIAAgATcA6AEgACADKQAIIgE3AIgCIAAgAykAACICNwCAAiAAIAE3AKgCIAAgAjcAoAIgACABNwDIAiAAIAI3AMACIAAgATcA6AIgACACNwDgAiAAIAI3AIADIAAgATcAiAMgACABNwCoAyAAIAI3AKADIAAgAjcAwAMgACABNwDIAyAAIAE3AOgDIAAgAjcA4AMLigQBAX4gACAAMQAfQoGChIiQoMCAAX4iATcAICAAIAE3ACggACAAMQA/QoGChIiQoMCAAX4iATcAQCAAIAE3AEggACAAMQBfQoGChIiQoMCAAX4iATcAYCAAIAE3AGggACAAMQB/QoGChIiQoMCAAX4iATcAgAEgACABNwCIASAAIAAxAJ8BQoGChIiQoMCAAX4iATcAqAEgACABNwCgASAAIABBAWsxAABCgYKEiJCgwIABfiIBNwAAIAAgATcACCAAIAAxAL8BQoGChIiQoMCAAX4iATcAyAEgACABNwDAASAAIAAxAN8BQoGChIiQoMCAAX4iATcA6AEgACABNwDgASAAIAAxAP8BQoGChIiQoMCAAX4iATcAiAIgACABNwCAAiAAIAAxAJ8CQoGChIiQoMCAAX4iATcAqAIgACABNwCgAiAAIAAxAL8CQoGChIiQoMCAAX4iATcAyAIgACABNwDAAiAAIAAxAN8CQoGChIiQoMCAAX4iATcA6AIgACABNwDgAiAAIAAxAP8CQoGChIiQoMCAAX4iATcAiAMgACABNwCAAyAAIAAxAJ8DQoGChIiQoMCAAX4iATcAqAMgACABNwCgAyAAIAAxAL8DQoGChIiQoMCAAX4iATcAyAMgACABNwDAAyAAIAAxAN8DQoGChIiQoMCAAX4iATcA6AMgACABNwDgAwv/AgEBfiAAIAAtAN8DIAAtAL8DIAAtAJ8DIAAtAP8CIAAtAN8CIAAtAL8CIAAtAJ8CIAAtAP8BIAAtAN8BIAAtAL8BIAAtAJ8BIAAtAH8gAC0AXyAALQA/IABBAWstAAAgAC0AH2pqampqampqampqampqakEIakEEdq1C/wGDQoGChIiQoMCAAX4iATcAACAAIAE3AAggACABNwAoIAAgATcAICAAIAE3AEggACABNwBAIAAgATcAaCAAIAE3AGAgACABNwCIASAAIAE3AIABIAAgATcAqAEgACABNwCgASAAIAE3AMgBIAAgATcAwAEgACABNwDoASAAIAE3AOABIAAgATcAiAIgACABNwCAAiAAIAE3AKgCIAAgATcAoAIgACABNwDIAiAAIAE3AMACIAAgATcA6AIgACABNwDgAiAAIAE3AIgDIAAgATcAgAMgACABNwCoAyAAIAE3AKADIAAgATcAyAMgACABNwDAAyAAIAE3AOgDIAAgATcA4AMLoQMBAX4gACAAQRFrLQAAIABBEmstAAAgAEETay0AACAAQRRrLQAAIABBFWstAAAgAEEWay0AACAAQRdrLQAAIABBGGstAAAgAEEZay0AACAAQRprLQAAIABBG2stAAAgAEEcay0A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IAIgAigC/BE2AqQBAkAgA0ECRgRAIAIoAoASIQMgAiACKAKwATYCgBIgAiADNgKwAQwBCyACICwQKwsgAQRAIAIoAtQRIQEgAiACKAKsATYC1BEgAiABNgKsAQsgAigChAEiAQRAIAIoAogBIAIoAowBIAERBQAhASACIAIoApABIAFFcjYCkAELIAIgAigCmAFBAWoiAUEAIAEgAigCnAFHGzYCmAEMAgsgAiABNgKoASACIAIoAvwRNgKkASACICwQKyACIAlBJGoQLw0BC0EAIQMgAigCAA0FIAJBgxE2AgggAkIGNwIADAULIAIgAigC/BFBAWoiGTYC/BEgGSACKAK0AkgNAAsLIAIoApQBQQBKBEBBACEDIAIoApABDQMLQQEhAwwCC0EAIQMgAigCAA0BIAJBthE2AgggAkIHNwIADAELQQAhAyACKAIADQAgAkG0EDYCCCACQgE3AgALQQEhASACKAKUAUEASgRAIAIoApABRSEBCyAJKAJYIgQEQCAJQSRqIAQRAAALIAEgA3ENAgsgAkEANgKAASACKAK4EhASIAJCADcCuBIgAigCqBIiAQRAIAEoAhQiAwRAIAMQHSADEBILIAEQEgsgAkEANgKoEiACKALwERASIAJCADcCDCACQgA3AvARIAJCADcCFCACQgA3AhwgAkEANgIkIAJBADYCBAsgAigCACEBDAELQQAhASACQQA2AgQLIAJBADYCgAEgAigCuBIQEiACQgA3ArgSIAIoAqgSIgMEQCADKAIUIgQEQCAEEB0gBBASCyADEBILIAJBADYCqBIgAigC8BEQEgsgAhASIAEEQCAMKAJgIgNFDQEgAygCDEEATARAIAMoAlAQEgsgA0EANgJQDAELQQAhASAMKAJ0IgNFDQAgAygCMEUNACAMKAJgIgNFBEBBAiEBDAELIAMoAghBAWshBiADKAIQIQgCQCADKAIAQQpNBEAgAyAIIAYgA0EUaiIEKAIAIgNsajYCEAwBCyADQQAgAygCICIEazYCICADQQAgAygCJCIKazYCJCADQQAgAygCKCIFazYCKCADIAggBCAGbGo2AhAgAyADKAIUIAogBkEBdSIEbGo2AhQgAyADKAIYIAQgBWxqNgIYIAMoAhwiCEUNASADIAggA0EsaiIEKAIAIgMgBmxqNgIcCyAEQQAgA2s2AgALIAlBsAFqJAAgAQ0AIAwoAhgiAUUNAAJAQaDfAC0AAA0AQaDfAEEBOgAAQZDfAEGACBAENgIAQQYQJkGU3wBB/QoQBDYCAEEHECZBoN8ALQAADQBBoN8AQQE6AABBkN8AQYAIEAQ2AgBBBhAmQZTfAEH9ChAENgIAQQcQJgsgDCABNgIMIAwgKiArbEECdDYCCEGQ3wAoAgBBAUG8EiAMQQhqIgQQByIDEAggDCArNgIYIAwgKjYCECAMIAM2AgggAEGU3wAoAgBBA0HAEiAEEAc2AgAgAxADIAEQEgwBCyAAQQI2AgALIAxBwAFqJAALvwIBB38gACAAQR9rLQAAIgVBAWoiASAAQR5rLQAAIgJqQQF2IgM6AEAgACABIABBIGstAAAiBmpBAXY6AAAgACACIABBHWstAAAiAWpBAWpBAXYiBDoAQSAAIAM6AAEgACABIABBHGstAAAiA2pBAWpBAXYiBzoAQiAAIAQ6AAIgACAHOgADIAAgBSABQQJqIgRqIAJBAXRqQQJ2Igc6AGAgACAGIAJBAmoiAmogBUEBdGpBAnY6ACAgACADIAIgAUEBdGpqQQJ2IgU6AGEgACAHOgAhIABBGWstAAAhBiAAQRprLQAAIQIgACAAQRtrLQAAIgEgBCADQQF0ampBAnYiBDoAYiAAIAU6ACIgACAGIAEgAkEBdGpqQQJqQQJ2OgBjIAAgAiADIAFBAXRqakECakECdjoAQyAAIAQ6ACMLsAIBCX8gACAALQAfIgMgAC0APyIEakEBakEBdiICOgBiIAAgBCAALQBfIgdqQQFqQQF2OgBgIAAgAjoAQCAAIABBAWstAAAiBkEBaiIBIABBIWstAAAiAmpBAXYiBToAIiAAIAEgA2pBAXYiAToAQiAAIAU6AAAgACABOgAgIAAgAEEgay0AACIBIAZBAmoiBSACQQF0ampBAnYiCDoAIyAAIABBHmstAAAgASAAQR9rLQAAIglBAXRqakECakECdjoAAyAAIAkgAiABQQF0ampBAmpBAnY6AAIgACACIANBAmoiASAGQQF0ampBAnYiAjoAQyAAIAg6AAEgACAEIAVqIANBAXRqQQJ2IgM6AGMgACACOgAhIAAgASAHaiAEQQF0akECdjoAYSAAIAM6AEEL2QEBBn8gACAALQBfIgE6AGMgACABOgBiIAAgAToAYSAAIAE6AGAgACAALQAfIgRBAWoiAyAALQA/IgJqQQF2IgU6ACAgACADIABBAWstAAAiBmpBAXY6AAAgACABIAJqQQFqQQF2IgM6AEAgACAFOgACIAAgAzoAIiAAIAEgBGogAkEBdGpBAmpBAnYiAzoAISAAIAYgAkECaiICaiAEQQF0akECdjoAASAAIAEgAmogAUEBdGpBAnYiAjoAQSAAIAM6AAMgACACOgAjIAAgAToAQyAAIAE6AEILbgEBfyAAIAAtAF8gAEEday0AACAALQA/IABBHmstAAAgAC0AHyAAQR9rLQAAIABBIGstAAAgAEEBay0AAGpqampqampBBGpBA3ZB/wFxQYGChAhsIgE2AGAgACABNgBAIAAgATYAICAAIAE2AAALpAIBBn8gAEHvwwAgAEEhay0AAGsiAiAAQQFrLQAAaiIBIABBIGstAAAiA2otAAA6AAAgACABIABBH2stAAAiBGotAAA6AAEgACABIABBHmstAAAiBWotAAA6AAIgACABIABBHWstAAAiBmotAAA6AAMgACAGIAIgAC0AH2oiAWotAAA6ACMgACABIAVqLQAAOgAiIAAgASAEai0AADoAISAAIAEgA2otAAA6ACAgACAGIAIgAC0AP2oiAWotAAA6AEMgACABIAVqLQAAOgBCIAAgASAEai0AADoAQSAAIAEgA2otAAA6AEAgACAGIAIgAC0AX2oiAmotAAA6AGMgACACIAVqLQAAOgBiIAAgAiAEai0AADoAYSAAIAIgA2otAAA6AGAL4gEBBn8gACAAQRxrLQAAIABBHmstAAAiAkECaiIDIABBHWstAAAiAUEBdGpqQQJ2IgQ6AGMgACABIABBH2stAAAiBUECaiIGIAJBAXRqakECdiICOgBiIAAgAyAAQSBrLQAAIgFqIAVBAXRqQQJ2IgM6AGEgACAGIABBIWstAABqIAFBAXRqQQJ2IgE6AGAgACAEOgBDIAAgAjoAQiAAIAM6AEEgACABOgBAIAAgBDoAIyAAIAI6ACIgACADOgAhIAAgAToAICAAIAQ6AAMgACACOgACIAAgAzoAASAAIAE6AAALpgIBBX8gACAALQBfIAAtAB8iAUECaiIDIAAtAD8iAkEBdGpqQQJ2OgBgIAAgAiAAQQFrLQAAIgRBAmoiBSABQQF0ampBAnYiAToAYSAAIAE6AEAgACAAQSFrLQAAIgIgAyAEQQF0ampBAnYiAToAYiAAIAE6AEEgACABOgAgIAAgBSAAQSBrLQAAIgNqIAJBAXRqQQJ2IgE6AGMgACABOgBCIAAgAToAISAAIAE6AAAgAEEday0AACEFIABBHmstAAAhASAAIAIgAEEfay0AACIEaiADQQF0akECakECdiICOgBDIAAgAjoAIiAAIAI6AAEgACABIANqIARBAXRqQQJqQQJ2IgI6ACMgACACOgACIAAgBCAFaiABQQF0akECakECdjoAAwujAgEFfyAAIABBHWstAAAiAkECaiIFIABBH2stAAAiA2ogAEEeay0AACIBQQF0akECdiIEOgAgIAAgAUECaiIBIABBIGstAABqIANBAXRqQQJ2OgAAIAAgAEEcay0AACIDIAEgAkEBdGpqQQJ2IgE6AEAgACAEOgABIAAgAToAISAAIABBG2stAAAiBCAFIANBAXRqakECdiICOgBgIAAgAToAAiAAIAI6AEEgACACOgAiIAAgAjoAAyAAIABBGmstAAAiAiADIARBAXRqakECakECdiIDOgBhIAAgAEEZay0AACIBIAQgAkEBdGpqQQJqQQJ2IgQ6AGIgACADOgAjIAAgAzoAQiAAIAEgAmogAUEBdGpBAmpBAnY6AGMgACAEOgBDCy8AIAAgARAhIABBIGogAUEEahAhIABBQGsgAUGAAWoQISAAQeAAaiABQYQBahAhC08BAX8gAC8BACICBEAgAiABECALIAAvASAiAgRAIAIgAUEEahAgCyAALwFAIgIEQCACIAFBgAFqECALIAAvAWAiAARAIAAgAUGEAWoQIAsLqQIBBH8jAEEQayICJAAgASgCACIEQfD///8HSQRAAkACQCAEQQtPBEAgBEEPckEBaiIFEDghAyACIAVBgICAgHhyNgIIIAIgAzYCACACIAQ2AgQgAyAEaiEFDAELIAIgBDoACyACIARqIQUgAiEDIARFDQELIAMgAUEEaiAEEBQaCyAFQQA6AAAgAkEMaiACIAARAwAgAigCDBAIIAIoAgwiABADIAIsAAtBAEgEQCACKAIAEBILIAJBEGokACAADwtB2AAQFkHQAGoiA0Hk2gA2AgAgA0GQ2QA2AgBBGRA4IgFBADYCCCABQoyAgIDAATcCACABQQxqIgBBlwopAAA3AAUgAUGSCikAADcADCADIAA2AgQgA0HA2QA2AgAgA0Hg2QBBPBANAAvkEgETfwJAIAEgACgCbCIDayICQQBMDQAgACgCCCIIKAIAIQsgACgCECAAKAJkIgUgA2xBAnRqIQYgACgCFCEJAkAgACgCsAEiBEEASgRAIAAgBEEBayICQRRsakG0AWogAyABIAYgCRAnIARBAUYNAQNAIAAgAkEBayIGQRRsakG0AWogAyABIAkgCRAnIAJBAUshBCAGIQIgBA0ACwwBCyAGIAlGDQAgCSAGIAIgBWxBAnQQFBoLIAgoAlgiBiABIAEgBkobIgYgCCgCVCICIAAoAmwiAyACIANKIgUbIgRMDQAgCCAGIARrIgY2AhAgCCAEIAJrNgIIIAggCCgCUCAIKAJMIgprIgQ2AgwgCSALQQJ0IhAgAiADa2xBACAFG2ogCkECdGohCyAAKAIMIgIoAgAiEUEKTQRAIAIoAhAgAigCFCINIAAoAnRsaiEKAkAgCCgCXARAIAZBAEwEQEEAIQgMAgtBACEJQQAhCANAIAsgCSAQbGoiAyAQIAAoAowCIgIoAiwgAigCICIEIAIoAhhqQQFrIARtIgQgBiAJayICIAIgBEobEEEgACgCjAIgAiADIBAQGyAJaiEJQQAhBQJAIAAoAowCIgNBQGsiDigCACADKAI4Tg0AIAogCCANbGohEyADKAI0IQwgAygCRCESA0AgAygCGEEASg0BQYjhACECAkACQCADKAIEDQBBjOEAIQIgAygCFA0AIAMoAjQgAygCCGxBAEwNASADKAJMIQdBACECA0AgAygCRCACaiAHIAJBAnQiBGooAgA6AAAgAygCTCIHIARqQQA2AgAgAkEBaiICIAMoAjQgAygCCGxIDQALDAELIAMgAigCABEAAAsgAyADKAIYIAMoAhxqNgIYIAMgAygCRCADKAJIajYCRCAOIA4oAgBBAWo2AgBBACECIAxBAEoEQANAIBIgAkECdGoiFCgCACIEQf///3dNBEBBACEHIBQgBEGAgIAITwR/IARBgICAeHFBgICAeCAEQRh2biIHIARB/wFxbEGAgIAEakEYdnIgByAEQQh2Qf8BcWxBgICABGpBEHZBgP4DcXIgByAEQRB2Qf8BcWxBgICABGpBCHZBgID8B3FyBUEACzYCAAsgAkEBaiICIAxHDQALCyASIAwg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b2wAZW1zY3JpcHRlbjo6dmFsAGJhZCBwYXJ0aXRpb24gbGVuZ3RoAHVuc2lnbmVkIGxvbmcAc3RkOjp3c3RyaW5nAGJhc2ljX3N0cmluZwBzdGQ6OnN0cmluZwBzdGQ6OnUxNnN0cmluZwBzdGQ6OnUzMnN0cmluZwBkb3VibGUAZGVjb2RlAEJhZCBjb2RlIHdvcmQAdm9pZABGcmFtZSBzZXR1cCBmYWlsZWQASW1hZ2VEYXRhAFZQOFgAV0VCUABWUDhMAE9LAEFMUEgAUklGRgBlbXNjcmlwdGVuOjptZW1vcnlfdmlldzxzaG9ydD4AZW1zY3JpcHRlbjo6bWVtb3J5X3ZpZXc8dW5zaWduZWQgc2hvcnQ+AGVtc2NyaXB0ZW46Om1lbW9yeV92aWV3PGludD4AZW1zY3JpcHRlbjo6bWVtb3J5X3ZpZXc8dW5zaWduZWQgaW50PgBlbXNjcmlwdGVuOjptZW1vcnlfdmlldzxmbG9hdD4AZW1zY3JpcHRlbjo6bWVtb3J5X3ZpZXc8dWludDhfdD4AZW1zY3JpcHRlbjo6bWVtb3J5X3ZpZXc8aW50OF90PgBlbXNjcmlwdGVuOjptZW1vcnlfdmlldzx1aW50MTZfdD4AZW1zY3JpcHRlbjo6bWVtb3J5X3ZpZXc8aW50MTZfdD4AZW1zY3JpcHRlbjo6bWVtb3J5X3ZpZXc8dWludDMyX3Q+AGVtc2NyaXB0ZW46Om1lbW9yeV92aWV3PGludDMyX3Q+AGVtc2NyaXB0ZW46Om1lbW9yeV92aWV3PGNoYXI+AGVtc2NyaXB0ZW46Om1lbW9yeV92aWV3PHVuc2lnbmVkIGNoYXI+AHN0ZDo6YmFzaWNfc3RyaW5nPHVuc2lnbmVkIGNoYXI+AGVtc2NyaXB0ZW46Om1lbW9yeV92aWV3PHNpZ25lZCBjaGFyPgBlbXNjcmlwdGVuOjptZW1vcnlfdmlldzxsb25nPgBlbXNjcmlwdGVuOjptZW1vcnlfdmlldzx1bnNpZ25lZCBsb25nPgBlbXNjcmlwdGVuOjptZW1vcnlfdmlldzxkb3VibGU+AEluY29ycmVjdCBrZXlmcmFtZSBwYXJhbWV0ZXJzLgBUcnVuY2F0ZWQgaGVhZGVyLgBubyBtZW1vcnkgZHVyaW5nIGZyYW1lIGluaXRpYWxpemF0aW9uLgBOb3QgYSBrZXkgZnJhbWUuAEZyYW1lIG5vdCBkaXNwbGF5YWJsZS4AT3V0cHV0IGFib3J0ZWQuAFByZW1hdHVyZSBlbmQtb2YtZmlsZSBlbmNvdW50ZXJlZC4AUHJlbWF0dXJlIGVuZC1vZi1wYXJ0aXRpb24wIGVuY291bnRlcmVkLgBDb3VsZCBub3QgZGVjb2RlIGFscGhhIGRhdGEuAG51bGwgVlA4SW8gcGFzc2VkIHRvIFZQOEdldEhlYWRlcnMoKQBWUDggAAAAwCgAAHwnAABpaWkA6CsAAGlpAAA4KQAAwCgAAOgrAADoKwAAAAAAAP///////////////////////////////////////////7D2////////////3/H8///////////5/f3////////////0/P//////////6v7+///////////9///////////////2/v//////////7/3+///////////+//7////////////4/v//////////+//+///////////////////////////9/v//////////+/7+///////////+//7////////////+/f/+////////+v/+//7////////+/////////////////////////////////////////////////////////9n/////////////4fzx/f///v/////q+vH6/f/9/v/////+////////////3/7+///////////u/f7+///////////4/v//////////+f7////////////////////////////9////////////9/7////////////////////////////9/v///////////P/////////////////////////////+/v///////////f/////////////////////////////+/f//////////+v/////////////+/////////////////////////////////////////////////////////7r7+v//////////6vv0/v/////////7+/P9/v/+///////9/v//////////7P3+///////////7/f3+/v/////////+/v///////////v7+///////////////////////////+/////////////v7////////////+/////////////////////////////v////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////j/////////////+v78/v/////////4/vn9///////////9/f//////////9v39///////////8/vv+/v/////////+/P//////////+P79///////////9//7+///////////7/v//////////9fv+///////////9/f7////////////7/f///////////P3+/////////////v/////////////8////////////+f/+//////////////7//////////////f//////////+v///////////////////////////////////////////v///////////////////////////4CAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgP2I/v/k24CAgICAvYHy/+PV/9uAgIBqfuP81tH//4CAgAFi+P/s4v//gICAtYXu/t3q/5qAgIBOhsr3xrT/24CAgAG5+f/z/4CAgICAuJb3/+zggICAgIBNbtj/7OaAgICAgAFl+//x/4CAgICAqovx/OzR//+AgIAldMTz5P///4CAgAHM/v/1/4CAgICAz6D6/+6AgICAgIBmZ+f/06uAgICAgAGY/P/w/4CAgICAsYfz/+rhgICAgIBQgdP/wuCAgICAgAEB/4CAgICAgICA9gH/gICAgICAgID/gICAgICAgICAgMYj7d/Bu6KgkZs+gy3G3ayw3J383QFEL5LQlafdov/fgAGV8f/d4P//gICAuI3q/d7c/8eAgIBRY7XysL75yv//gAGB6P3WxfLE//+AY3nS+snG/8qAgIAXW6Pyqrv30v//gAHI9v/q/4CAgICAbbLx/+f1//+AgIAsgsn9zcD//4CAgAGE7/vb0f+lgICAXojh+9q+//+AgIAWZK71uqH/x4CAgAG2+f/o64CAgICAfI/x/+PqgICAgIAjTbX7wdP/zYCAgAGd9//s5///gICAeY3r/+Hj//+AgIAtY7z7w9n/4ICAgAEB+//V/4CAgICAywH4//+AgICAgICJAbH/4P+AgICAgP0J+PvP0P/AgICArw3g88G5+cb//4BJEavdobPsp//qgAFf9/3Ut///gICA71r0+tPR//+AgICbTcP4vMP//4CAgAEY7/va2//NgICAyTPb/8S6gICAgIBFLr7vydr/5ICAgAG/+///gICAgICA36X5/9X/gICAgICNfPj//4CAgICAgAEQ+P//gICAgICAviTm/+z/gICAgICVAf+AgICAgICAgAHi/4CAgICAgICA98D/gICAgICAgIDwgP+AgICAgICAgAGG/P//gICAgICA1T76//+AgICAgIA3Xf+AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgMoY1eu6v9yg8K//fia26Km45K7/u4A9Lorbl7Lwqv/YgAFw5vrHv/ef//+Apm3k/NPX/66AgIAnTaLorLT1sv//gAE03PbGx/nc//+AfEq/87fB+t3//4AYR4Lbmqrztv//gAG24fnb8P/ggICAlZbi/NjN/6uAgIAcbKryt8L+3///gAFR5vzMy//AgICAe2bR97zE/+mAgIAUX5nzpK3/y4CAgAHe+P/Y1YCAgICAqK/2/OvN//+AgIAvdNf/09T//4CAgAF57P3U1v//gICAjVTV/MnK/9uAgIAqUKDworn/zYCAgAEB/4CAgICAgICA9AH/gICAgICAgIDuAf+AgICAgICAgOd4MFlzcXiYcJizQH6qdi5GX69Fj1BVUkibZzg6CqvavRENmHIaEaMswxUKrXkYUMMaPixAVZBHCiar1ZAiGqouNxOIoCHORz8UCHJy0AwJ4lEoC2C2VB0QJIa3WYliZWqllEi7ZIKdbyBLUEJmp2NKPijqgCk1CbLxjRoIa0orGpJJpjEXnUEmaaAzNB9zgGhPDBvZ/1cRB1dERyxyMw+6Fy8pDm62txURwkItGWbFvRcSFlhYk5YqLi3EzStht3VVJiOzPSc1yFcaFSvoqzgiM2hyZh1dTSccVas6pVpiQCIWdM4XIiumSWs2IBozAVErH0QZahZAqyThciITFWaEvBBMfD4STl9VOTIwM8FlI5/Xb1kubzyUH6zb5BUSb3BxTVWz/yZ4cigqAcT10QoZbVgrHYym1SUrmj0/HptDLUQB0WRQCCuaATMaR45OThD/gCLFqykoBWbTtwQB3TMyEajRwBcZUoofJKsbpiYs5UNXOqlScxo7sz87WrQ7pl1JmigoFXSP0SInry8PELci3zEtty4RIbcGYg8gtzkuFhiAATYRJUEgSXMcgBeAzSgDCXMzwBIG31clCXM7TUAVL2g3LNoJNjWC4kBaRs0oKRcaOTY5cLgFKSam1R4iGoWYdAoghicTNd0aciBJ/x8JQeoCDwF2SUsgDDPA/6ArM1gfI0NmVTe6VTgVF287zS0lwDcmRnxJZgEiYn1iKlhoVXWvUl9UNVmAZHFlLUtPey8zgFGrATkRBUdmOTUpMSYhDXk5SRoBVSkKQ4pNblovcnMVAgpm/6YXBmUdEApVgGXEGjkSCmZm1SIUK3UUDySjgEQBGmY9RyUiNR/zwEU8RyZJdxzeJUQtgCIBLwv1qz4RE0aSVTc+RiUrJZpko1WgAT8JXIgcQCDJVUsPCQlA/7h3EFYGHAVA/xn4ATgIEYSJ/zd0gDoPFFKHORp5KKQyH4mahRkj2jNnLIODex8GnlYoQIeU4C23gBYaEYPwmg4B0S0QFVtA3gcBxTgVJ5s8ihdm1VMMDTbA/0QvHFUaVVWAgCCSqxILBz+QqwQE9iMbCpKuqwwagL5QI2O0UH42LVV+L1ewMykUIGVLgIt2knSAVTgpD7DsVSUJPkceEXd2/xESimUmPIo3RisajpIkEx6r/2EbFIotPT7bAVG8QCApFHWXjhQVo3ATDD3DgDAEGABBoSoLEQH/Av4DBAb9Bfz7+gf5CPj3AEHAKgu1BQQFBgcICQoKCwwNDg8QERESExQUFRUWFhcXGBkZGhscHR4fICEiIyQlJSYnKCkqKywtLi4vMDEyMzQ1Njc4OTo7PD0+P0BBQkNERUZHSElKS0xMTU5PUFFSU1RVVldYWVtdX2BiZGVmaGpsbnBydHZ6fH6AgoSGiIqMj5GUl5qdBAAFAAYABwAIAAkACgALAAwADQAOAA8AEAARABIAEwAUABUAFgAXABgAGQAaABsAHAAdAB4AHwAgACEAIgAjACQAJQAmACcAKAApACoAKwAsAC0ALgAvADAAMQAyADMANAA1ADYANwA4ADkAOgA8AD4AQABCAEQARgBIAEoATABOAFAAUgBUAFYAWABaAFwAXgBgAGIAZABmAGgAagBsAG4AcAByAHQAdwB6AH0AgACDAIYAiQCMAI8AkgCVAJgAmwCeAKEApACnAKoArQCxALUAuQC9AMEAxQDJAM0A0QDVANkA3QDhAOUA6gDvAPUA+QD+AAMBCAENARIBFwEcAQgHBgQEAgICAQEBAQACCAAAAAQACAAMAIAAhACIAIwAAAEEAQgBDAGAAYQBiAGMAQABBAgFAgMGCQwNCgcLDg8QFwAAFBcAABkXAAAfFwAArZSMALCbjIcAtJ2NhoIA/v7z5sSxmYyFgoEAAAAAAACKC4wLjguSC5oLqgvKCwoMjAyMDYwPjBMAAAAAAAAAABESAAECAwQFEAYHCAkKCwwNDg8CAwcDAwsAAAAAAAAAGAcXGSgGJykWGiYqOAU3ORUbNjolK0gER0kUHDU7RkokLFhFSzQ8A1dZEx1WWiMtRExVWzM9aAJnaRIeZmoiLlRcQ01lazI+eAF3eVNdER9kbEJOdnohL3V7MT9jbVJeAHR8QU8QIGJuMHN9UV9Acn5hb1Bxf2BwAwQDBAQCAgQEBAIBAQBBgDAL4BGAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIGCg4SFhoeIiYqLjI2Oj5CRkpOUlZaXmJmam5ydnp+goaKjpKWmp6ipqqusra6vsLGys7S1tre4ubq7vL2+v8DBwsPExcbHyMnKy8zNzs/Q0dLT1NXW19jZ2tvc3d7f4OHi4+Tl5ufo6err7O3u7/Dx8vP09fb3+Pn6+/z9/v8AAQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyAhIiMkJSYnKCkqKywtLi8wMTIzNDU2Nzg5Ojs8PT4/QEFCQ0RFRkdISUpLTE1OT1BRUlNUVVZXWFlaW1xdXl9gYWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXp7fH1+f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f38AAAAAAAAAAPDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDx8vP09fb3+Pn6+/z9/v8AAQIDBAUGBwgJCgsMDQ4PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PAEHwwwAL4wgBAgMEBQYHCAkKCwwNDg8QERITFBUWFxgZGhscHR4fICEiIyQlJicoKSorLC0uLzAxMjM0NTY3ODk6Ozw9Pj9AQUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVpbXF1eX2BhYmNkZWZnaGlqa2xtbm9wcXJzdHV2d3h5ent8fX5/gIGCg4SFhoeIiYqLjI2Oj5CRkpOUlZaXmJmam5ydnp+goaKjpKWmp6ipqqusra6vsLGys7S1tre4ubq7vL2+v8DBwsPExcbHyMnKy8zNzs/Q0dLT1NXW19jZ2tvc3d7f4OHi4+Tl5ufo6err7O3u7/Dx8vP09fb3+Pn6+/z9/v////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////8AAP/+/fz7+vn49/b19PPy8fDv7u3s6+rp6Ofm5eTj4uHg397d3Nva2djX1tXU09LR0M/OzczLysnIx8bFxMPCwcC/vr28u7q5uLe2tbSzsrGwr66trKuqqainpqWko6KhoJ+enZybmpmYl5aVlJOSkZCPjo2Mi4qJiIeGhYSDgoGAf359fHt6eXh3dnV0c3JxcG9ubWxramloZ2ZlZGNiYWBfXl1cW1pZWFdWVVRTUlFQT05NTEtKSUhHRkVEQ0JBQD8+PTw7Ojk4NzY1NDMyMTAvLi0sKyopKCcmJSQjIiEgHx4dHBsaGRgXFhUUExIREA8ODQwLCgkIBwYFBAMCAQABAgMEBQYHCAkKCwwNDg8QERITFBUWFxgZGhscHR4fICEiIyQlJicoKSorLC0uLzAxMjM0NTY3ODk6Ozw9Pj9AQUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVpbXF1eX2BhYmNkZWZnaGlqa2xtbm9wcXJzdHV2d3h5ent8fX5/gIGCg4SFhoeIiYqLjI2Oj5CRkpOUlZaXmJmam5ydnp+goaKjpKWmp6ipqqusra6vsLGys7S1tre4ubq7vL2+v8DBwsPExcbHyMnKy8zNzs/Q0dLT1NXW19jZ2tvc3d7f4OHi4+Tl5ufo6err7O3u7/Dx8vP09fb3+Pn6+/z9/v8AAAAAAAEAAAADAAAABwAAAA8AAAAfAAAAPwAAAH8AAAD/AAAA/wEAAP8DAAD/BwAA/w8AAP8fAAD/PwAA/38AAP//AAD//wEA//8DAP//BwD//w8A//8fAP//PwD//38A////AEHgzAALjQ4wUuENhhizA8usX3dqYogcVVw4aCi4sxT4/oVKS7jdSZfz/GSJAlVcAAApStrBfg2rt0BZfVeSVHLKGU5pjNM4Ze4BDF91oTJS9jdUMiy7WrFXqg/nM/Vz2u5faOLMY3WDDplu7acwR8bZwE88FWtJ+gMUTwz7GlQyC5lzHMvXJgY3zG/Yd7ssKi92dd3MJWRhVLMkFYd9CqgUBCJnvx4UgxW0VuMC5XNvscpEQk0mKPuuunPt61AK+7ZqHQvUOg1oO9s1gx4IK5Vrznfw5YFRvDuFeJSUnwA87eUnTlN0M19fMjEyYmFzaWNfc3RyaW5nSWNOU18xMWNoYXJfdHJhaXRzSWNFRU5TXzlhbGxvY2F0b3JJY0VFRUUAAPQsAAA8JwAATlN0M19fMjEyYmFzaWNfc3RyaW5nSWhOU18xMWNoYXJfdHJhaXRzSWhFRU5TXzlhbGxvY2F0b3JJaEVFRUUAAPQsAACEJwAATlN0M19fMjEyYmFzaWNfc3RyaW5nSXdOU18xMWNoYXJfdHJhaXRzSXdFRU5TXzlhbGxvY2F0b3JJd0VFRUUAAPQsAADMJwAATlN0M19fMjEyYmFzaWNfc3RyaW5nSURzTlNfMTFjaGFyX3RyYWl0c0lEc0VFTlNfOWFsbG9jYXRvcklEc0VFRUUAAAD0LAAAFCgAAE5TdDNfXzIxMmJhc2ljX3N0cmluZ0lEaU5TXzExY2hhcl90cmFpdHNJRGlFRU5TXzlhbGxvY2F0b3JJRGlFRUVFAAAA9CwAAGAoAABOMTBlbXNjcmlwdGVuM3ZhbEUAAPQsAACsKAAATjEwZW1zY3JpcHRlbjExbWVtb3J5X3ZpZXdJY0VFAAD0LAAAyCgAAE4xMGVtc2NyaXB0ZW4xMW1lbW9yeV92aWV3SWFFRQAA9CwAAPAoAABOMTBlbXNjcmlwdGVuMTFtZW1vcnlfdmlld0loRUUAAPQsAAAYKQAATjEwZW1zY3JpcHRlbjExbWVtb3J5X3ZpZXdJc0VFAAD0LAAAQCkAAE4xMGVtc2NyaXB0ZW4xMW1lbW9yeV92aWV3SXRFRQAA9CwAAGgpAABOMTBlbXNjcmlwdGVuMTFtZW1vcnlfdmlld0lpRUUAAPQsAACQKQAATjEwZW1zY3JpcHRlbjExbWVtb3J5X3ZpZXdJakVFAAD0LAAAuCkAAE4xMGVtc2NyaXB0ZW4xMW1lbW9yeV92aWV3SWxFRQAA9CwAAOApAABOMTBlbXNjcmlwdGVuMTFtZW1vcnlfdmlld0ltRUUAAPQsAAAIKgAATjEwZW1zY3JpcHRlbjExbWVtb3J5X3ZpZXdJZkVFAAD0LAAAMCoAAE4xMGVtc2NyaXB0ZW4xMW1lbW9yeV92aWV3SWRFRQAA9CwAAFgqAABOMTBfX2N4eGFiaXYxMTZfX3NoaW1fdHlwZV9pbmZvRQAAAAA0LQAAgCoAACQtAABOMTBfX2N4eGFiaXYxMTdfX2NsYXNzX3R5cGVfaW5mb0UAAAA0LQAAsCoAAKQqAABOMTBfX2N4eGFiaXYxMTdfX3BiYXNlX3R5cGVfaW5mb0UAAAA0LQAA4CoAAKQqAABOMTBfX2N4eGFiaXYxMTlfX3BvaW50ZXJfdHlwZV9pbmZvRQA0LQAAECsAAAQrAAAAAAAAhCsAAGMAAABkAAAAZQAAAGYAAABnAAAATjEwX19jeHhhYml2MTIzX19mdW5kYW1lbnRhbF90eXBlX2luZm9FADQtAABcKwAApCoAAHYAAABIKwAAkCsAAGIAAABIKwAAnCsAAGMAAABIKwAAqCsAAGgAAABIKwAAtCsAAGEAAABIKwAAwCsAAHMAAABIKwAAzCsAAHQAAABIKwAA2CsAAGkAAABIKwAA5CsAAGoAAABIKwAA8CsAAGwAAABIKwAA/CsAAG0AAABIKwAACCwAAHgAAABIKwAAFCwAAHkAAABIKwAAICwAAGYAAABIKwAALCwAAGQAAABIKwAAOCwAAE4xMF9fY3h4YWJpdjEyMF9fc2lfY2xhc3NfdHlwZV9pbmZvRQAAAAA0LQAARCwAANQqAABTdDlleGNlcHRpb24AAAAAAAAAAKwsAAA8AAAAaAAAAGkAAABTdDExbG9naWNfZXJyb3IANC0AAJwsAABULQAAAAAAAOAsAAA8AAAAagAAAGkAAABTdDEybGVuZ3RoX2Vycm9yAAAAADQtAADMLAAArCwAAAAAAADUKgAAYwAAAGsAAABlAAAAZgAAAGwAAABtAAAAbgAAAG8AAABTdDl0eXBlX2luZm8AAAAA9CwAABQtAAAAAAAAbCwAAGMAAABwAAAAZQAAAGYAAABsAAAAcQAAAHIAAABzAAAA9CwAAHgsAAAAAAAAVC0AAHQAAAB1AAAAdgBB8NoACyrwMwEAdC0AAHgtAAB8LQAAgC0AAIQtAACILQAAjC0AAJAtAACULQAAmC0=";

// robot/pictures.js
function readPicture(buf) {
  if (buf[0] === 255 && buf[1] === 216) return readJpeg(buf);
  if (buf.length > 8 && buf.readUInt32BE(0) === 2303741511) return readPng(buf);
  if (buf.toString("latin1", 0, 4) === "RIFF" && buf.toString("latin1", 8, 12) === "WEBP") return readWebp(buf);
  throw new Error("unknown picture type");
}
var webp = null;
async function readWebp(buf) {
  webp ||= Module({ instantiateWasm(needs, ready) {
    const x = new WebAssembly.Instance(new WebAssembly.Module(Buffer.from(WASM, "base64")), needs);
    ready(x);
    return x.exports;
  } });
  const im = (await webp).decode(buf);
  if (!im) throw new Error("broken WebP");
  const { width: w, height: h, data } = im, px = new Uint8Array(w * h * 3);
  for (let i = 0, o = 0; i < data.length; i += 4) {
    const a = data[i + 3] / 255;
    for (let k = 0; k < 3; k++) px[o++] = data[i + k] * a + 255 * (1 - a);
  }
  return { w, h, ch: 3, px };
}
function readPng(b) {
  let w = 0, h = 0, depth = 8, type = 0, laced = 0, pal = null, tr = null;
  const data = [];
  for (let p = 8; p + 8 <= b.length; ) {
    const len = b.readUInt32BE(p), name = b.toString("latin1", p + 4, p + 8), d = b.subarray(p + 8, p + 8 + len);
    if (name === "IHDR") {
      w = d.readUInt32BE(0);
      h = d.readUInt32BE(4);
      depth = d[8];
      type = d[9];
      laced = d[12];
    } else if (name === "PLTE") pal = d;
    else if (name === "tRNS") tr = d;
    else if (name === "IDAT") data.push(d);
    else if (name === "IEND") break;
    p += 12 + len;
  }
  const n = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type];
  if (!w || !h || !n || depth === 16 || depth < 8 && type !== 0 && type !== 3) throw new Error("unsupported PNG");
  const raw2 = zlib2.inflateSync(Buffer.concat(data)), px = new Uint8Array(w * h * 3), bpp = Math.max(1, n * depth / 8);
  let at2 = 0;
  const pass = (x0, y0, dx, dy) => {
    const pw = Math.ceil((w - x0) / dx), ph = Math.ceil((h - y0) / dy);
    if (pw <= 0 || ph <= 0) return;
    const stride = Math.ceil(pw * n * depth / 8);
    let prev = new Uint8Array(stride);
    for (let y = 0; y < ph; y++) {
      const f = raw2[at2++], line = new Uint8Array(raw2.subarray(at2, at2 + stride));
      at2 += stride;
      for (let i = 0; i < stride; i++) {
        const a = i >= bpp ? line[i - bpp] : 0, u = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
        let add = 0;
        if (f === 1) add = a;
        else if (f === 2) add = u;
        else if (f === 3) add = a + u >> 1;
        else if (f === 4) {
          const q = a + u - c, da = Math.abs(q - a), du = Math.abs(q - u), dc = Math.abs(q - c);
          add = da <= du && da <= dc ? a : du <= dc ? u : c;
        }
        line[i] = line[i] + add;
      }
      for (let x = 0; x < pw; x++) {
        let r, g, bl, al = 255;
        if (n === 1) {
          const v = depth === 8 ? line[x] : line[x * depth >> 3] >> 8 - depth - (x * depth & 7) & (1 << depth) - 1;
          if (type === 3) {
            r = pal[v * 3];
            g = pal[v * 3 + 1];
            bl = pal[v * 3 + 2];
            if (tr && v < tr.length) al = tr[v];
          } else r = g = bl = depth === 8 ? v : v * 255 / ((1 << depth) - 1);
        } else {
          const i = x * n;
          r = line[i];
          g = n > 2 ? line[i + 1] : r;
          bl = n > 2 ? line[i + 2] : r;
          if (n === 4) al = line[i + 3];
          if (n === 2) al = line[i + 1];
        }
        const o = ((y0 + y * dy) * w + x0 + x * dx) * 3, k = al / 255;
        px[o] = r * k + 255 * (1 - k);
        px[o + 1] = g * k + 255 * (1 - k);
        px[o + 2] = bl * k + 255 * (1 - k);
      }
      prev = line;
    }
  };
  if (laced) for (const q of [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]]) pass(...q);
  else pass(0, 0, 1, 1);
  return { w, h, ch: 3, px };
}
var ZIG = [0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63];
var COS = Array.from({ length: 8 }, (_, x) => Array.from({ length: 8 }, (__, u) => (u ? 0.5 : Math.SQRT1_2 / 2) * Math.cos((2 * x + 1) * u * Math.PI / 16)));
function huffman(counts, symbols) {
  const map = /* @__PURE__ */ new Map();
  let code = 0, k = 0;
  for (let len = 1; len <= 16; len++) {
    for (let i = 0; i < counts[len - 1]; i++) map.set(len << 16 | code++, symbols[k++]);
    code <<= 1;
  }
  return map;
}
function readJpeg(b) {
  const quant = [], dc = [], ac = [];
  let frame = null, restart = 0, p = 2;
  while (p < b.length) {
    if (b[p] !== 255) {
      p++;
      continue;
    }
    const m = b[p + 1];
    if (m === 255) {
      p++;
      continue;
    }
    if (m === 217) break;
    if (m === 0 || m === 1 || m >= 208 && m <= 216) {
      p += 2;
      continue;
    }
    const len = b.readUInt16BE(p + 2), d = b.subarray(p + 4, p + 2 + len);
    p += 2 + len;
    if (m === 219) {
      for (let i = 0; i < d.length; ) {
        const wide = d[i] >> 4, q = new Uint16Array(64);
        const id = d[i++] & 15;
        for (let k = 0; k < 64; k++) {
          q[ZIG[k]] = wide ? d.readUInt16BE(i) : d[i];
          i += wide ? 2 : 1;
        }
        quant[id] = q;
      }
    } else if (m === 196) {
      for (let i = 0; i < d.length; ) {
        const id = d[i++], c = d.subarray(i, i + 16);
        i += 16;
        const n = c.reduce((x, y) => x + y, 0);
        (id >> 4 ? ac : dc)[id & 15] = huffman(c, d.subarray(i, i + n));
        i += n;
      }
    } else if (m === 221) restart = d.readUInt16BE(0);
    else if (m === 192 || m === 193 || m === 194) {
      frame = { late: m === 194, h: d.readUInt16BE(1), w: d.readUInt16BE(3), parts: [] };
      for (let i = 0; i < d[5]; i++) frame.parts.push({ id: d[6 + i * 3], sx: d[7 + i * 3] >> 4, sy: d[7 + i * 3] & 15, q: d[8 + i * 3], pred: 0 });
      frame.mx = Math.max(...frame.parts.map((c) => c.sx));
      frame.my = Math.max(...frame.parts.map((c) => c.sy));
      frame.cols = Math.ceil(frame.w / 8 / frame.mx);
      frame.rows = Math.ceil(frame.h / 8 / frame.my);
      for (const c of frame.parts) {
        c.bw = frame.cols * c.sx;
        c.bh = frame.rows * c.sy;
        c.blocks = new Int16Array(c.bw * c.bh * 64);
        c.ow = Math.ceil(Math.ceil(frame.w * c.sx / frame.mx) / 8);
        c.oh = Math.ceil(Math.ceil(frame.h * c.sy / frame.my) / 8);
      }
    } else if (m > 194 && m < 208 && m !== 200 && m !== 204) throw new Error("unsupported JPEG");
    else if (m === 218) {
      const scan = [];
      for (let i = 0; i < d[0]; i++) {
        const c = frame.parts.find((x) => x.id === d[1 + i * 2]);
        c.dc = dc[d[2 + i * 2] >> 4];
        c.ac = ac[d[2 + i * 2] & 15];
        scan.push(c);
      }
      const e = 1 + d[0] * 2;
      p = readScan(b, p, frame, scan, { from: d[e], to: d[e + 1], high: d[e + 2] >> 4, low: d[e + 2] & 15, restart });
    }
  }
  if (!frame) throw new Error("empty JPEG");
  return paint(frame, quant);
}
function readScan(b, p, frame, scan, { from, to, high, low, restart }) {
  let bits = 0, have = 0, run2 = 0, over = false;
  const bit = () => {
    if (!have) {
      let v = b[p];
      if (v === void 0) {
        over = true;
        return 0;
      }
      if (v === 255) {
        if (b[p + 1] === 0) p += 2;
        else {
          over = true;
          v = 0;
        }
      } else p++;
      bits = v;
      have = 8;
    }
    return bits >> --have & 1;
  };
  const take = (n) => {
    let v = 0;
    while (n--) v = v << 1 | bit();
    return v;
  };
  const signed = (n) => {
    if (!n) return 0;
    const v = take(n);
    return v < 1 << n - 1 ? v - (1 << n) + 1 : v;
  };
  const symbol = (table) => {
    let c = 0;
    for (let l = 1; l <= 16; l++) {
      c = c << 1 | bit();
      const s = table.get(l << 16 | c);
      if (s !== void 0) return s;
    }
    over = true;
    return 0;
  };
  const whole = (c, o) => {
    const z = c.blocks;
    c.pred += signed(symbol(c.dc));
    z[o] = c.pred;
    for (let k = 1; k < 64 && !over; ) {
      const s = symbol(c.ac), r = s >> 4, n = s & 15;
      if (!n) {
        if (r < 15) break;
        k += 16;
        continue;
      }
      k += r;
      z[o + ZIG[k & 63]] = signed(n);
      k++;
    }
  };
  const dcFirst = (c, o) => {
    c.pred += signed(symbol(c.dc));
    c.blocks[o] = c.pred * (1 << low);
  };
  const dcMore = (c, o) => {
    if (bit()) c.blocks[o] |= 1 << low;
  };
  const acFirst = (c, o) => {
    if (run2) {
      run2--;
      return;
    }
    for (let k = from; k <= to && !over; ) {
      const s = symbol(c.ac), r = s >> 4, n = s & 15;
      if (!n) {
        if (r < 15) {
          run2 = (1 << r) - 1 + (r ? take(r) : 0);
          break;
        }
        k += 16;
        continue;
      }
      k += r;
      c.blocks[o + ZIG[k & 63]] = signed(n) * (1 << low);
      k++;
    }
  };
  const acMore = (c, o) => {
    const z = c.blocks, one2 = 1 << low;
    const refine = (i) => {
      if (bit() && !(z[i] & one2)) z[i] += z[i] > 0 ? one2 : -one2;
    };
    let k = from;
    if (!run2) {
      while (k <= to && !over) {
        const s = symbol(c.ac);
        let r = s >> 4, v = 0;
        if (s & 15) v = bit() ? one2 : -one2;
        else if (r < 15) {
          run2 = (1 << r) + (r ? take(r) : 0);
          break;
        }
        for (; k <= to; k++) {
          const i = o + ZIG[k];
          if (z[i]) refine(i);
          else if (r-- === 0) {
            if (v) z[i] = v;
            k++;
            break;
          }
        }
      }
    }
    if (run2) {
      for (; k <= to; k++) {
        const i = o + ZIG[k];
        if (z[i]) refine(i);
      }
      run2--;
    }
  };
  const one = !frame.late ? whole : from === 0 ? high ? dcMore : dcFirst : high ? acMore : acFirst;
  const alone = scan.length === 1, c0 = scan[0];
  const total = alone ? c0.ow * c0.oh : frame.cols * frame.rows;
  for (const c of scan) c.pred = 0;
  for (let i = 0; i < total; i++) {
    if (restart && i && i % restart === 0) {
      have = 0;
      run2 = 0;
      over = false;
      while (p < b.length && !(b[p] === 255 && b[p + 1] >= 208 && b[p + 1] <= 215)) {
        if (b[p] === 255 && b[p + 1] && b[p + 1] !== 255) return p;
        p++;
      }
      p += 2;
      for (const c of scan) c.pred = 0;
    }
    if (alone) one(c0, (Math.floor(i / c0.ow) * c0.bw + i % c0.ow) * 64);
    else {
      const my = Math.floor(i / frame.cols), mx = i % frame.cols;
      for (const c of scan) for (let y = 0; y < c.sy; y++) for (let x = 0; x < c.sx; x++) one(c, ((my * c.sy + y) * c.bw + mx * c.sx + x) * 64);
    }
  }
  while (p < b.length && !(b[p] === 255 && b[p + 1] && !(b[p + 1] >= 208 && b[p + 1] <= 215))) p++;
  return p;
}
function paint(f, quant) {
  for (const c of f.parts) {
    const q = quant[c.q], out = c.out = new Uint8ClampedArray(c.bw * 8 * c.bh * 8), t2 = new Float32Array(64);
    for (let by = 0; by < c.bh; by++) for (let bx = 0; bx < c.bw; bx++) {
      const o = (by * c.bw + bx) * 64;
      for (let v = 0; v < 8; v++) for (let x = 0; x < 8; x++) {
        let s = 0;
        for (let u = 0; u < 8; u++) {
          const z = c.blocks[o + v * 8 + u];
          if (z) s += z * q[v * 8 + u] * COS[x][u];
        }
        t2[v * 8 + x] = s;
      }
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
        let s = 128;
        for (let v = 0; v < 8; v++) s += t2[v * 8 + x] * COS[y][v];
        out[(by * 8 + y) * c.bw * 8 + bx * 8 + x] = s;
      }
    }
  }
  const px = new Uint8ClampedArray(f.w * f.h * 3), [Y, B, R] = f.parts;
  if (f.parts.length === 4) throw new Error("unsupported JPEG colours");
  const at2 = (c, x, y) => c.out[(y * c.sy / f.my | 0) * c.bw * 8 + (x * c.sx / f.mx | 0)];
  for (let y = 0, o = 0; y < f.h; y++) for (let x = 0; x < f.w; x++, o += 3) {
    const l = at2(Y, x, y), cb = B ? at2(B, x, y) - 128 : 0, cr = R ? at2(R, x, y) - 128 : 0;
    px[o] = l + 1.402 * cr;
    px[o + 1] = l - 0.344136 * cb - 0.714136 * cr;
    px[o + 2] = l + 1.772 * cb;
  }
  return { w: f.w, h: f.h, ch: 3, px };
}

// robot/stamp.json
var stamp_default = { from: 26, to: 40, kinds: [[6, 9, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 10, 7, 0, 10, 0, 0, 0, 0, 8, 10, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 10, 8, 7, 9, 0, 0, 7, 53, 64, 64, 63, 32, 0, 0, 58, 63, 63, 61, 0, 0, 60, 63, 63, 24, 7, 63, 63, 62, 9, 29, 63, 63, 63, 61, 29, 0, 61, 64, 39, 0, 0, 62, 63, 63, 62, 21, 0, 0, 11, 9, 7, 9, 0, 0, 34, 63, 58, 28, 63, 63, 0, 0, 61, 63, 62, 63, 0, 0, 59, 62, 62, 37, 11, 62, 62, 62, 7, 28, 63, 62, 40, 63, 62, 0, 61, 63, 38, 0, 0, 62, 63, 60, 54, 15, 0, 0, 11, 10, 8, 10, 0, 0, 39, 63, 50, 0, 58, 59, 0, 0, 61, 62, 55, 62, 6, 0, 59, 62, 62, 49, 20, 61, 62, 61, 0, 26, 62, 62, 0, 59, 62, 0, 60, 63, 37, 0, 0, 62, 62, 33, 0, 0, 0, 0, 11, 12, 8, 10, 0, 0, 30, 63, 62, 25, 0, 0, 0, 7, 61, 59, 38, 61, 16, 0, 58, 61, 59, 58, 33, 57, 61, 60, 0, 24, 61, 61, 0, 58, 61, 0, 59, 62, 36, 0, 0, 60, 61, 34, 0, 0, 0, 0, 12, 11, 9, 10, 0, 0, 0, 52, 62, 61, 49, 0, 0, 17, 60, 48, 27, 60, 29, 0, 57, 60, 46, 60, 54, 44, 59, 59, 0, 22, 60, 60, 45, 60, 59, 0, 58, 60, 35, 0, 0, 58, 59, 60, 58, 0, 0, 0, 12, 11, 8, 9, 0, 0, 0, 0, 31, 60, 61, 56, 0, 28, 59, 35, 15, 59, 42, 0, 56, 59, 32, 59, 59, 28, 58, 58, 0, 20, 59, 59, 55, 50, 15, 0, 57, 60, 33, 0, 0, 56, 58, 52, 34, 0, 0, 0, 13, 11, 7, 9, 0, 0, 8, 22, 15, 11, 60, 59, 0, 40, 58, 44, 36, 58, 54, 0, 55, 58, 18, 58, 58, 12, 57, 57, 0, 18, 58, 58, 0, 0, 0, 0, 56, 59, 31, 0, 0, 56, 57, 26, 0, 0, 0, 0, 10, 9, 8, 10, 0, 0, 25, 60, 47, 0, 56, 58, 0, 50, 57, 56, 57, 57, 57, 0, 54, 57, 0, 57, 57, 0, 56, 56, 0, 16, 57, 57, 0, 0, 0, 0, 54, 57, 29, 0, 0, 54, 54, 24, 0, 0, 0, 0, 11, 10, 8, 9, 0, 0, 14, 59, 55, 14, 58, 57, 0, 53, 55, 30, 8, 55, 56, 0, 52, 55, 0, 47, 55, 0, 54, 54, 0, 13, 55, 56, 0, 0, 0, 0, 53, 56, 54, 47, 0, 53, 53, 53, 45, 15, 0, 0, 12, 10, 7, 9, 0, 0, 0, 36, 56, 57, 57, 28, 0, 51, 53, 8, 0, 53, 53, 0, 49, 53, 0, 29, 53, 0, 51, 52, 0, 11, 53, 54, 0, 0, 0, 0, 46, 47, 50, 48, 0, 48, 41, 48, 48, 14, 0, 0, 11, 10, 6, 9, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 10, 10, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 10, 9], [0, 0, 14, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 9, 0, 0, 0, 0, 7, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 37, 82, 86, 66, 0, 0, 75, 77, 76, 11, 0, 78, 77, 42, 33, 77, 77, 19, 53, 75, 75, 66, 19, 26, 76, 49, 0, 21, 76, 75, 70, 0, 0, 0, 0, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 88, 91, 63, 86, 46, 0, 95, 96, 91, 30, 0, 95, 96, 68, 54, 95, 94, 23, 64, 95, 72, 93, 75, 33, 96, 60, 0, 27, 95, 90, 67, 0, 0, 0, 0, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 91, 84, 24, 50, 26, 13, 94, 85, 93, 46, 0, 95, 95, 83, 71, 95, 94, 22, 64, 94, 38, 83, 80, 33, 96, 60, 0, 24, 92, 58, 0, 0, 0, 0, 0, 0, 9, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 74, 95, 85, 26, 0, 24, 92, 61, 93, 60, 0, 95, 88, 94, 88, 86, 95, 19, 63, 94, 65, 93, 77, 32, 95, 58, 0, 26, 94, 84, 59, 0, 0, 0, 0, 0, 10, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 55, 95, 91, 26, 35, 91, 36, 94, 74, 0, 94, 71, 95, 92, 72, 94, 16, 62, 95, 88, 80, 33, 28, 94, 58, 0, 24, 95, 89, 60, 0, 0, 0, 0, 0, 10, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 65, 60, 38, 92, 66, 51, 95, 77, 95, 85, 0, 94, 57, 92, 91, 56, 94, 17, 62, 94, 31, 0, 0, 25, 95, 57, 0, 23, 91, 57, 0, 0, 0, 0, 0, 0, 10, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 90, 90, 25, 92, 67, 63, 94, 72, 95, 91, 7, 94, 51, 77, 85, 42, 94, 13, 60, 94, 28, 0, 0, 23, 96, 74, 27, 24, 92, 74, 28, 0, 0, 0, 0, 0, 10, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 50, 95, 92, 92, 25, 76, 91, 10, 82, 91, 21, 93, 50, 57, 73, 37, 94, 12, 60, 94, 25, 0, 0, 21, 96, 96, 85, 25, 93, 95, 84, 0, 0, 0, 0, 0, 10, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 13, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 11, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 9, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 9, 0, 0, 0, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 9, 0, 0], [0, 0, 17, 12, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 12, 0, 0, 0, 0, 13, 6, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 13, 0, 0, 0, 0, 10, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 13, 0, 0, 0, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 12, 0, 0, 0, 0, 12, 7, 0, 0, 0, 0, 0, 0, 0, 15, 11, 0, 0, 0, 8, 8, 7, 0, 0, 7, 7, 0, 0, 8, 8, 0, 8, 8, 8, 0, 0, 0, 9, 0, 0, 6, 9, 11, 10, 0, 0, 0, 0, 11, 0, 0, 0, 0, 12, 0, 0, 0, 0, 0, 0, 13, 88, 93, 90, 48, 0, 25, 91, 92, 61, 0, 40, 91, 90, 16, 76, 91, 65, 0, 86, 91, 88, 64, 10, 64, 91, 18, 0, 59, 92, 92, 51, 0, 0, 0, 0, 12, 0, 0, 0, 0, 12, 0, 0, 0, 0, 0, 0, 37, 97, 61, 55, 89, 6, 40, 97, 93, 80, 0, 40, 97, 97, 38, 89, 97, 70, 6, 87, 93, 37, 97, 33, 63, 97, 18, 0, 57, 97, 50, 11, 0, 0, 0, 0, 13, 0, 0, 0, 0, 9, 0, 0, 0, 0, 0, 0, 24, 97, 52, 47, 9, 0, 53, 96, 73, 93, 0, 41, 97, 94, 64, 97, 93, 69, 7, 87, 88, 36, 97, 37, 62, 97, 16, 0, 56, 96, 14, 0, 0, 0, 0, 0, 14, 0, 0, 0, 0, 9, 6, 0, 0, 0, 0, 0, 0, 42, 96, 69, 16, 0, 66, 90, 52, 97, 14, 40, 97, 81, 88, 89, 80, 70, 0, 87, 93, 71, 97, 30, 62, 97, 14, 0, 56, 97, 76, 36, 0, 0, 0, 0, 13, 0, 0, 0, 0, 11, 0, 0, 0, 0, 0, 0, 0, 27, 43, 83, 84, 12, 78, 79, 54, 97, 28, 39, 97, 67, 97, 75, 72, 69, 0, 86, 97, 45, 20, 0, 62, 97, 14, 0, 55, 97, 53, 12, 0, 0, 0, 0, 12, 0, 0, 0, 0, 7, 7, 0, 0, 0, 0, 0, 23, 80, 40, 47, 94, 35, 90, 93, 90, 97, 44, 39, 97, 49, 97, 62, 70, 69, 0, 86, 88, 6, 0, 0, 63, 97, 14, 0, 56, 96, 13, 0, 0, 0, 0, 0, 12, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 7, 93, 49, 85, 97, 36, 97, 89, 16, 97, 57, 42, 97, 35, 91, 47, 69, 69, 7, 86, 87, 0, 0, 0, 62, 97, 55, 24, 56, 97, 56, 34, 0, 0, 0, 0, 12, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 19, 51, 54, 34, 6, 42, 43, 0, 44, 49, 25, 46, 17, 35, 20, 31, 47, 0, 40, 48, 0, 0, 0, 29, 45, 46, 29, 27, 47, 46, 46, 0, 0, 0, 0, 12, 0, 0, 0, 0, 11, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 11, 0, 0], [0, 0, 16, 17, 10, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 10, 10, 8, 7, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 12, 12, 10, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 7, 8, 8, 7, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 13, 0, 0, 0, 0, 7, 12, 9, 0, 0, 0, 61, 86, 75, 24, 0, 31, 72, 72, 49, 0, 41, 68, 66, 0, 69, 72, 61, 14, 72, 72, 68, 41, 0, 57, 68, 16, 0, 65, 66, 66, 39, 0, 0, 0, 0, 0, 0, 11, 0, 0, 0, 0, 0, 0, 8, 0, 0, 38, 97, 74, 97, 92, 0, 55, 97, 97, 78, 0, 61, 97, 97, 21, 97, 97, 81, 18, 97, 96, 87, 97, 22, 83, 97, 27, 0, 91, 97, 91, 55, 0, 0, 0, 0, 0, 0, 11, 0, 0, 0, 0, 10, 14, 0, 0, 0, 53, 97, 42, 62, 66, 0, 64, 96, 91, 91, 0, 62, 97, 97, 56, 97, 97, 80, 15, 97, 89, 39, 97, 32, 83, 97, 18, 0, 91, 97, 17, 0, 0, 0, 0, 0, 0, 0, 12, 0, 0, 0, 0, 10, 8, 7, 0, 0, 35, 97, 97, 52, 0, 0, 80, 91, 74, 97, 0, 61, 97, 93, 86, 91, 97, 80, 12, 97, 92, 63, 97, 29, 85, 97, 7, 0, 91, 97, 68, 23, 0, 0, 0, 0, 0, 0, 11, 0, 0, 0, 0, 9, 8, 10, 0, 0, 0, 43, 96, 97, 72, 0, 92, 84, 61, 97, 16, 60, 97, 81, 97, 79, 97, 79, 0, 97, 97, 97, 86, 10, 86, 97, 8, 0, 91, 97, 92, 40, 0, 0, 0, 0, 0, 0, 8, 0, 0, 0, 0, 8, 6, 8, 0, 0, 31, 58, 37, 93, 97, 14, 97, 89, 80, 97, 40, 65, 97, 66, 97, 66, 97, 80, 0, 97, 89, 7, 0, 0, 86, 97, 0, 0, 92, 97, 15, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 7, 0, 0, 0, 0, 47, 97, 33, 80, 97, 33, 97, 97, 91, 97, 56, 63, 97, 52, 97, 51, 97, 79, 0, 97, 89, 0, 0, 0, 86, 97, 35, 13, 92, 97, 35, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 21, 95, 92, 97, 86, 33, 97, 72, 37, 97, 71, 63, 97, 38, 97, 34, 97, 78, 0, 97, 90, 0, 0, 0, 82, 97, 97, 44, 92, 97, 97, 69, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 13, 37, 27, 0, 0, 14, 7, 0, 22, 17, 11, 19, 8, 16, 8, 17, 14, 0, 15, 19, 0, 0, 0, 8, 15, 17, 0, 8, 17, 16, 12, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 6, 7, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 7, 7, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 14, 9, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 8, 0, 0, 0, 0, 10, 6, 0, 0, 14, 18, 9, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 8, 0, 0, 0, 0, 8, 0, 18, 59, 69, 69, 69, 43, 0, 0, 65, 69, 69, 67, 0, 0, 66, 68, 68, 35, 16, 68, 68, 67, 19, 37, 68, 68, 67, 65, 38, 0, 66, 68, 47, 0, 0, 67, 68, 68, 68, 33, 0, 8, 0, 0, 0, 0, 0, 0, 44, 69, 64, 39, 69, 69, 7, 8, 68, 70, 70, 69, 11, 0, 66, 68, 68, 46, 24, 67, 67, 67, 18, 36, 68, 68, 48, 67, 67, 0, 66, 68, 47, 0, 0, 67, 68, 66, 61, 28, 0, 7, 0, 0, 0, 0, 10, 6, 48, 69, 58, 15, 66, 67, 12, 19, 69, 70, 64, 69, 22, 0, 66, 68, 68, 57, 33, 67, 67, 67, 17, 36, 67, 67, 0, 64, 67, 9, 65, 68, 47, 0, 0, 67, 68, 45, 0, 0, 0, 8, 0, 0, 0, 0, 9, 0, 41, 69, 69, 38, 0, 0, 0, 27, 69, 68, 52, 69, 32, 0, 66, 68, 66, 66, 45, 64, 66, 67, 18, 35, 67, 67, 0, 64, 67, 7, 65, 67, 46, 0, 0, 67, 68, 47, 0, 0, 0, 8, 0, 0, 0, 0, 9, 0, 11, 61, 69, 69, 59, 15, 0, 37, 70, 60, 44, 69, 44, 0, 66, 68, 57, 68, 64, 54, 66, 67, 17, 35, 67, 67, 54, 67, 66, 0, 65, 67, 45, 0, 0, 67, 68, 68, 66, 24, 0, 8, 0, 0, 0, 0, 7, 0, 0, 0, 44, 69, 70, 66, 6, 47, 69, 51, 37, 69, 55, 0, 66, 68, 47, 68, 68, 43, 67, 66, 16, 35, 67, 67, 63, 59, 30, 0, 65, 67, 45, 0, 0, 66, 67, 62, 49, 16, 0, 9, 0, 0, 0, 0, 6, 0, 24, 37, 32, 29, 69, 69, 22, 56, 69, 59, 53, 69, 65, 0, 66, 68, 37, 68, 68, 31, 66, 66, 15, 34, 66, 67, 0, 0, 0, 0, 64, 66, 44, 0, 0, 66, 67, 43, 0, 0, 0, 8, 0, 0, 0, 0, 8, 0, 40, 68, 59, 0, 66, 69, 27, 64, 69, 69, 69, 69, 68, 0, 66, 68, 27, 68, 67, 21, 66, 66, 15, 34, 66, 66, 0, 0, 0, 0, 64, 66, 45, 0, 0, 66, 66, 44, 0, 0, 0, 7, 0, 0, 0, 0, 0, 0, 32, 68, 66, 33, 68, 68, 29, 68, 69, 51, 35, 68, 68, 14, 66, 67, 21, 62, 68, 10, 66, 66, 16, 34, 66, 66, 0, 0, 0, 0, 64, 66, 65, 60, 20, 66, 66, 65, 61, 42, 0, 7, 0, 0, 0, 0, 0, 0, 6, 53, 68, 68, 68, 48, 17, 67, 68, 37, 17, 67, 67, 25, 65, 67, 20, 51, 67, 0, 65, 66, 16, 33, 65, 66, 0, 0, 0, 0, 64, 66, 66, 66, 22, 66, 66, 67, 67, 44, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 7, 14, 7, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 7, 0, 0, 0, 0, 7, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 7, 0, 0], [0, 0, 12, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 8, 0, 0, 0, 0, 9, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 8, 0, 0, 0, 0, 8, 0, 0, 0, 0, 10, 50, 57, 42, 0, 0, 15, 43, 42, 36, 0, 0, 41, 42, 29, 0, 43, 43, 42, 0, 43, 43, 42, 34, 7, 7, 46, 44, 0, 0, 30, 44, 44, 39, 7, 0, 0, 0, 7, 0, 0, 0, 0, 0, 0, 0, 0, 0, 72, 61, 61, 72, 41, 0, 37, 74, 74, 64, 0, 11, 74, 74, 58, 11, 74, 74, 71, 8, 72, 74, 55, 66, 71, 25, 74, 74, 0, 0, 40, 74, 70, 53, 0, 0, 0, 0, 7, 0, 0, 0, 0, 10, 0, 0, 0, 8, 75, 53, 21, 51, 35, 0, 52, 73, 69, 70, 14, 12, 75, 75, 67, 30, 74, 74, 71, 7, 72, 71, 28, 54, 74, 30, 75, 74, 6, 0, 41, 74, 49, 11, 0, 0, 0, 0, 9, 0, 0, 0, 0, 8, 0, 0, 0, 0, 64, 69, 35, 11, 0, 0, 65, 68, 59, 72, 24, 11, 75, 71, 72, 53, 70, 72, 71, 0, 71, 71, 22, 60, 74, 28, 75, 74, 0, 0, 40, 74, 31, 0, 0, 0, 0, 0, 9, 0, 0, 0, 0, 8, 0, 0, 0, 0, 36, 62, 72, 49, 6, 0, 73, 60, 45, 73, 34, 10, 74, 62, 74, 69, 62, 70, 71, 0, 71, 73, 64, 68, 64, 20, 74, 73, 0, 0, 40, 73, 71, 58, 0, 0, 0, 0, 9, 0, 0, 0, 0, 6, 0, 0, 0, 0, 0, 33, 67, 73, 43, 0, 74, 58, 29, 74, 47, 9, 74, 54, 72, 73, 50, 70, 71, 0, 70, 72, 53, 39, 18, 10, 74, 73, 0, 0, 39, 73, 64, 27, 0, 0, 0, 0, 9, 0, 0, 0, 0, 6, 0, 0, 0, 0, 51, 39, 28, 74, 58, 25, 74, 67, 62, 73, 56, 8, 73, 51, 62, 72, 36, 68, 71, 0, 69, 70, 16, 0, 0, 7, 73, 73, 0, 0, 38, 73, 29, 0, 0, 0, 0, 0, 9, 0, 0, 0, 0, 8, 0, 0, 0, 0, 71, 50, 19, 73, 53, 41, 73, 58, 50, 72, 65, 15, 73, 46, 47, 71, 21, 67, 71, 0, 69, 69, 15, 0, 0, 0, 73, 71, 23, 10, 38, 72, 48, 20, 0, 0, 0, 0, 9, 0, 0, 0, 0, 0, 0, 0, 0, 0, 48, 62, 65, 59, 30, 35, 61, 38, 0, 61, 61, 24, 61, 40, 28, 62, 10, 61, 61, 0, 60, 59, 12, 0, 0, 0, 65, 63, 60, 40, 35, 60, 60, 62, 0, 0, 0, 0, 10, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 24, 31, 17, 0, 0, 10, 0, 0, 12, 10, 0, 11, 0, 0, 11, 0, 12, 12, 0, 11, 12, 0, 0, 0, 0, 10, 11, 12, 0, 8, 11, 14, 13, 0, 0, 0, 0, 10, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 9, 0, 0, 0, 0, 7, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 10, 0, 0], [0, 0, 15, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 9, 0, 0, 0, 0, 11, 0, 0, 0, 10, 15, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 9, 0, 0, 0, 0, 9, 0, 15, 57, 67, 67, 67, 38, 0, 0, 62, 66, 67, 65, 0, 0, 64, 67, 68, 34, 16, 68, 68, 68, 23, 40, 69, 69, 69, 67, 40, 0, 67, 69, 50, 0, 0, 68, 69, 69, 69, 36, 0, 9, 0, 0, 0, 0, 0, 0, 41, 67, 62, 34, 67, 67, 0, 0, 64, 66, 66, 67, 0, 0, 64, 67, 67, 45, 25, 68, 68, 69, 23, 40, 69, 69, 50, 69, 69, 8, 67, 70, 50, 0, 0, 68, 69, 67, 62, 32, 0, 9, 0, 0, 0, 0, 10, 0, 46, 67, 55, 8, 62, 63, 6, 9, 65, 66, 59, 66, 15, 0, 64, 66, 67, 56, 34, 67, 68, 68, 22, 40, 69, 69, 10, 66, 69, 13, 67, 69, 49, 0, 0, 69, 69, 47, 0, 0, 0, 9, 0, 0, 0, 0, 9, 0, 38, 66, 66, 33, 0, 0, 0, 17, 65, 64, 45, 65, 26, 0, 64, 67, 65, 64, 45, 64, 67, 68, 21, 39, 68, 69, 11, 66, 69, 13, 67, 69, 49, 0, 0, 68, 69, 49, 0, 0, 0, 10, 0, 0, 0, 0, 9, 0, 11, 58, 66, 66, 54, 7, 0, 27, 65, 54, 36, 65, 38, 0, 63, 66, 55, 66, 62, 54, 66, 67, 20, 39, 68, 69, 57, 69, 68, 8, 67, 69, 48, 0, 0, 68, 68, 68, 67, 26, 0, 10, 0, 0, 0, 0, 7, 0, 0, 0, 40, 65, 65, 61, 0, 39, 65, 44, 27, 65, 50, 0, 63, 66, 45, 66, 67, 41, 66, 67, 20, 38, 68, 68, 65, 62, 35, 0, 67, 69, 48, 0, 0, 68, 68, 63, 51, 19, 0, 9, 0, 0, 0, 0, 6, 0, 18, 31, 26, 22, 64, 65, 10, 49, 64, 53, 46, 65, 61, 0, 63, 65, 33, 66, 66, 29, 66, 66, 18, 37, 68, 69, 7, 0, 0, 0, 67, 69, 48, 0, 0, 68, 68, 46, 0, 0, 0, 10, 0, 0, 0, 0, 8, 0, 34, 65, 55, 0, 62, 64, 15, 58, 64, 64, 65, 64, 65, 0, 63, 65, 23, 66, 66, 19, 65, 66, 16, 36, 67, 67, 0, 0, 0, 0, 66, 68, 49, 0, 0, 68, 68, 45, 0, 0, 0, 9, 0, 0, 0, 0, 0, 0, 26, 64, 62, 24, 63, 64, 16, 62, 63, 45, 27, 64, 65, 7, 63, 65, 15, 60, 66, 6, 65, 66, 15, 36, 67, 67, 0, 0, 0, 0, 66, 68, 67, 62, 23, 67, 67, 66, 62, 42, 0, 9, 0, 0, 0, 0, 0, 0, 7, 46, 64, 64, 63, 40, 8, 62, 63, 29, 8, 64, 64, 18, 62, 64, 14, 48, 65, 0, 64, 65, 15, 35, 66, 66, 0, 0, 0, 0, 64, 65, 66, 67, 24, 66, 65, 67, 67, 45, 0, 10, 0, 0, 0, 0, 0, 0, 0, 0, 0, 7, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 10, 0, 0, 0, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 9, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 40, 56, 58, 57, 20, 0, 0, 53, 60, 59, 58, 0, 0, 55, 59, 59, 15, 7, 59, 59, 60, 8, 25, 60, 60, 60, 56, 20, 0, 56, 58, 32, 0, 0, 56, 56, 55, 56, 14, 0, 0, 0, 0, 0, 0, 0, 0, 19, 57, 50, 17, 57, 57, 0, 0, 56, 59, 59, 59, 0, 0, 56, 58, 59, 28, 10, 58, 58, 60, 0, 23, 59, 60, 33, 59, 58, 0, 55, 57, 30, 0, 0, 54, 55, 52, 43, 0, 0, 0, 0, 0, 0, 0, 0, 0, 21, 56, 42, 0, 49, 53, 0, 0, 57, 59, 52, 58, 0, 0, 53, 57, 58, 44, 15, 58, 59, 59, 0, 19, 57, 58, 0, 55, 59, 0, 55, 57, 28, 0, 0, 52, 53, 15, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 14, 55, 55, 15, 0, 0, 0, 0, 57, 56, 33, 55, 6, 0, 52, 55, 54, 54, 28, 53, 56, 58, 0, 17, 56, 56, 0, 53, 56, 0, 54, 55, 25, 0, 0, 51, 51, 15, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 40, 54, 53, 36, 0, 0, 8, 56, 45, 21, 55, 19, 0, 50, 55, 40, 55, 50, 37, 55, 57, 0, 13, 55, 55, 39, 55, 55, 0, 52, 54, 21, 0, 0, 51, 50, 49, 47, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 14, 51, 51, 48, 0, 19, 55, 29, 0, 54, 34, 0, 48, 53, 24, 53, 54, 19, 54, 55, 0, 10, 53, 52, 50, 43, 0, 0, 50, 52, 20, 0, 0, 49, 47, 38, 15, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 48, 52, 0, 30, 52, 39, 29, 51, 45, 0, 46, 52, 0, 52, 51, 0, 52, 53, 0, 7, 52, 52, 0, 0, 0, 0, 49, 51, 19, 0, 0, 45, 46, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 48, 33, 0, 42, 47, 0, 39, 48, 48, 47, 47, 49, 0, 44, 50, 0, 52, 51, 0, 50, 50, 0, 6, 49, 50, 0, 0, 0, 0, 39, 37, 11, 0, 0, 40, 30, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 41, 38, 0, 42, 44, 0, 39, 43, 16, 0, 41, 44, 0, 40, 46, 0, 40, 48, 0, 46, 47, 0, 0, 46, 46, 0, 0, 0, 0, 13, 14, 15, 9, 0, 20, 15, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 16, 44, 48, 46, 14, 0, 42, 44, 0, 0, 39, 40, 0, 36, 43, 0, 16, 45, 0, 42, 43, 0, 6, 41, 42, 0, 0, 0, 0, 36, 35, 36, 35, 0, 35, 35, 32, 26, 0, 0, 0, 0, 0, 0, 0, 10, 37, 55, 56, 71, 76, 71, 57, 56, 62, 61, 19, 13, 17, 16, 16, 19, 19, 17, 18, 19, 15, 19, 18, 16, 19, 20, 19, 16, 16, 15, 14, 23, 54, 58, 58, 50, 60, 61, 56, 51, 41, 31, 23, 0, 0, 0, 0, 20, 64, 75, 74, 75, 73, 68, 69, 67, 69, 72, 71, 68, 69, 71, 72, 72, 73, 70, 72, 75, 75, 72, 72, 73, 72, 70, 71, 69, 67, 68, 65, 66, 68, 68, 70, 73, 73, 70, 66, 61, 54, 37, 22, 0, 0]] };

// robot/stamp.js
var W = 48;
var H = 66;
var SOLID = 0.72;
var LIKELY = 0.45;
var { from: A, to: Z } = stamp_default;
var N = Z - A;
function smaller({ w, h, ch, px }) {
  const out = new Float32Array(W * H * 3), n = new Float32Array(W * H);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = Math.floor(y * H / h) * W + Math.floor(x * W / w), i = (y * w + x) * ch;
    for (let k = 0; k < 3; k++) out[c * 3 + k] += px[i + k];
    n[c]++;
  }
  for (let c = 0; c < n.length; c++) for (let k = 0; k < 3; k++) out[c * 3 + k] /= n[c] || 1;
  return { w: W, h: H, ch: 3, px: out };
}
function fits3(p, q) {
  const mean2 = (a) => a.reduce((s, x) => s + x, 0) / a.length, mp = mean2(p), mq = mean2(q);
  let pq = 0, pp = 0, qq = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[i] - mp, b = q[i] - mq;
    pq += a * b;
    pp += a * a;
    qq += b * b;
  }
  return pq / (Math.sqrt(pp * qq) + 1e-9);
}
function unstamped(picture) {
  const small = picture.w === W && picture.h === H ? picture : smaller(picture), { px } = small;
  const grey = (y, x) => (px[(y * W + x) * 3] + px[(y * W + x) * 3 + 1] + px[(y * W + x) * 3 + 2]) / 3;
  const pattern = new Float32Array(N * W);
  for (let x = 0; x < W; x++) {
    const up = (grey(A - 3, x) + grey(A - 2, x) + grey(A - 1, x)) / 3, down = (grey(Z, x) + grey(Z + 1, x) + grey(Z + 2, x)) / 3;
    for (let r = 0; r < N; r++) {
      const k = r / (N - 1);
      pattern[r * W + x] = grey(A + r, x) - up * (1 - k) - down * k;
    }
  }
  const [score, a] = stamp_default.kinds.map((k) => {
    const s = k.map((x) => x / 100);
    return [fits3(pattern, s), s];
  }).sort((x, y) => y[0] - x[0])[0];
  if (score <= LIKELY) return small;
  const out = Float32Array.from(px), at2 = (r, x, k) => ((A + r) * W + x) * 3 + k;
  for (let i = 0; i < a.length; i++) for (let k = 0; k < 3; k++) {
    const o = at2(i / W | 0, i % W, k);
    out[o] = Math.max(0, Math.min(255, (px[o] - 255 * a[i]) / (1 - Math.min(a[i], SOLID))));
  }
  for (let x = 0; x < W; x++) for (let r = 0; r < N; r++) {
    if (a[r * W + x] <= SOLID) continue;
    let up = r - 1, down = r + 1;
    while (up >= 0 && a[up * W + x] > SOLID) up--;
    while (down < N && a[down * W + x] > SOLID) down++;
    for (let k = 0; k < 3; k++) out[at2(r, x, k)] = (out[at2(up, x, k)] * (down - r) + out[at2(down, x, k)] * (r - up)) / (down - up);
  }
  return { w: W, h: H, ch: 3, px: out };
}
function placeholder(picture) {
  const { px } = picture.w === W ? picture : smaller(picture);
  let white = 0, colour = 0;
  for (let i = 0; i < px.length; i += 3) {
    const hi = Math.max(px[i], px[i + 1], px[i + 2]), lo = Math.min(px[i], px[i + 1], px[i + 2]);
    if (lo > 235) white++;
    colour += hi - lo;
  }
  return white > W * H * 0.45 && colour / (W * H) < 3;
}

// robot/scan.js
var STAMPED = "onepiece";
var RETRY_DAYS = 14;
function cells({ w, h, ch, px }) {
  const out = new Float32Array(CELLS_X * CELLS_Y * 3), n = new Float32Array(CELLS_X * CELLS_Y);
  for (let y = 0; y < h; y++) {
    const cy = Math.floor(y * CELLS_Y / h);
    for (let x = 0; x < w; x++) {
      const c = cy * CELLS_X + Math.floor(x * CELLS_X / w), i = (y * w + x) * ch;
      out[c * 3] += px[i];
      out[c * 3 + 1] += px[i + 1];
      out[c * 3 + 2] += px[i + 2];
      n[c]++;
    }
  }
  for (let c = 0; c < n.length; c++) for (let k = 0; k < 3; k++) out[c * 3 + k] /= n[c] || 1;
  return level(out);
}
var address = (code) => code.startsWith("0:") ? `https://assets.tcgdex.net/${code.slice(2)}/low.jpg` : code.startsWith("2:") ? `https://images.pokemontcg.io/${code.slice(2)}.png` : code.startsWith("3:") ? `https://tcgplayer-cdn.tcgplayer.com/product/${code.slice(2)}_200w.jpg` : code.startsWith("4:") ? `https://optcgapi.com/media/static/Card_Images/${code.slice(2)}.jpg` : code.startsWith("5:") ? `https://cards.scryfall.io/small/front/${code[2]}/${code[3]}/${code.slice(2)}.jpg` : /^https:/.test(code) ? code : "";
async function scanNight(catalogs, o, wait = 45e3) {
  for (let n = 1; ; n++) {
    try {
      await updateScan(catalogs, o);
      return true;
    } catch (e) {
      if (n < 3) {
        o.log(`card scanning data: ${e.message}, once more`);
        await new Promise((r) => setTimeout(r, wait));
        continue;
      }
      let kept = 0;
      for (const game of catalogs.keys()) {
        const first2 = o.before(`scan-${game}.json`);
        if (!first2) continue;
        for (const [f, x] of [[`scan-${game}.json`, first2], ...(first2.more || []).map((m) => [m, o.before(m)])]) if (x) {
          fs12.writeFileSync(path12.join(o.out, f), JSON.stringify(x));
          kept += x.codes.length;
        }
      }
      o.log(`card scanning data stays as it was (${kept} cards): ${e.message}`);
      return false;
    }
  }
}
async function updateScan(catalogs, { app, hist, out, today: today2, log: log2, before: before2 = () => null, limit = 12e3, seconds = 150, chunk = 4e3, get: get3 = fetch }) {
  const headers = { "User-Agent": "sleeved-price-robot/1.0 (personal collection tracker)" };
  const load4 = async (url, extra = {}) => {
    const r = await get3(url, { headers: { ...headers, ...extra }, signal: AbortSignal.timeout(2e4) });
    if (!r.ok) throw Object.assign(new Error(`${r.status} for ${url}`), { status: r.status });
    return { status: r.status, buf: Buffer.from(await r.arrayBuffer()) };
  };
  const index = JSON.parse((await load4(`${app}/scan/index.json`)).buf.toString("utf8"));
  const tb = (await load4(`${app}/scan/${index.table}`)).buf;
  const raw2 = new Float32Array(tb.buffer.slice(tb.byteOffset, tb.byteOffset + tb.length)), feats = CELLS_X * CELLS_Y * 3;
  const table = { dim: index.dim, mu: raw2.subarray(0, feats), v: raw2.subarray(feats) };
  if (raw2.length !== feats * (index.dim + 1)) throw new Error("the picture data does not fit this robot");
  const file2 = path12.join(hist, "scan.json");
  let mem = null;
  try {
    mem = JSON.parse(fs12.readFileSync(file2, "utf8"));
  } catch {
  }
  mem ||= {};
  const same3 = mem.table === index.table, miss = same3 ? mem.miss || {} : {}, missed2 = {};
  const until2 = Date.now() + seconds * 1e3, old = addDays(today2, -RETRY_DAYS);
  const games = [], todo = [];
  for (const [game, cat] of catalogs) {
    const base = /* @__PURE__ */ new Set();
    for (const p of index.games[game] || []) {
      const { status, buf } = await load4(`${app}/scan/${p.f}`, { Range: `bytes=0-${p.c + 3}` });
      const len = buf.readUInt32LE(0);
      if (status !== 206 && buf.length < len + 4) throw new Error(`short file ${p.f}`);
      for (const c of JSON.parse(buf.toString("utf8", 4, 4 + len))) base.add(c);
    }
    const want = /* @__PURE__ */ new Map();
    for (const r of cat.rows) if (r[3] === 0 && r[7] && !base.has(r[7])) want.set(r[7], Math.max(want.get(r[7]) || 0, +r[0]));
    const loose = /* @__PURE__ */ new Map(), whole = [], first2 = before2(`scan-${game}.json`), has = /* @__PURE__ */ new Set();
    const take = (f) => {
      const p = Buffer.from(f.p, "base64");
      f.codes.forEach((c, i) => {
        if (want.has(c) && !has.has(c)) {
          has.add(c);
          loose.set(c, p.subarray(i * index.dim, (i + 1) * index.dim));
        }
      });
    };
    const fine = (f) => f && f.table === index.table && (game !== STAMPED || f.clean);
    if (fine(first2)) {
      for (const name of first2.more || []) {
        const f = before2(name);
        if (!fine(f)) continue;
        if (f.codes.filter((c) => want.has(c) && !has.has(c)).length > f.codes.length * 0.75) {
          whole.push([name, f]);
          for (const c of f.codes) has.add(c);
        } else take(f);
      }
      take(first2);
    }
    const g = { game, loose, whole, added: 0, left: 0 };
    games.push(g);
    for (const [c, id] of want) {
      if (has.has(c)) continue;
      if (miss[c] > old) missed2[c] = miss[c];
      else if (address(c)) todo.push({ c, id, g });
    }
  }
  todo.sort((a, b) => a.id - b.id);
  for (const x of todo.splice(0, Math.max(0, todo.length - limit))) x.g.left++;
  const work = async () => {
    while (todo.length && Date.now() < until2) {
      const { c, g } = todo.pop();
      try {
        const p = await readPicture((await load4(address(c))).buf), shape = p.w / p.h, small = smaller(p);
        if (shape < 0.64 || shape > 0.78 || placeholder(small)) throw new Error("not a picture of just a card");
        g.loose.set(c, Buffer.from(describe(cells(g.game === STAMPED ? unstamped(small) : small), table).buffer));
        g.added++;
      } catch (e) {
        if (/abort|timeout|fetch failed/i.test(`${e.name} ${e.message}`)) g.left++;
        else missed2[c] = today2;
      }
    }
  };
  await Promise.all(Array.from({ length: 8 }, work));
  for (const x of todo) x.g.left++;
  const pack = (codes, loose, game) => ({ table: index.table, ...game === STAMPED ? { clean: 1 } : {}, codes, p: Buffer.concat(codes.map((c) => loose.get(c))).toString("base64") });
  for (const { game, loose, whole, added, left } of games) {
    while (loose.size >= chunk * 1.25) {
      const f = pack([...loose.keys()].slice(0, chunk), loose, game);
      whole.push([`scan-${game}-${createHash("sha1").update(f.p).digest("hex").slice(0, 8)}.json`, f]);
      for (const c of f.codes) loose.delete(c);
    }
    for (const [name, f] of whole) fs12.writeFileSync(path12.join(out, name), JSON.stringify(f));
    if (loose.size || whole.length) fs12.writeFileSync(path12.join(out, `scan-${game}.json`), JSON.stringify({ ...pack([...loose.keys()], loose, game), ...whole.length ? { more: whole.map((x) => x[0]) } : {} }));
    if (added || left) log2(`${game}: ${added} more cards can be scanned${left ? `, ${left} left for the next nights` : ""}`);
  }
  fs12.writeFileSync(file2, JSON.stringify({ table: index.table, miss: missed2 }));
}

// robot/finds.js
var RANK = ["M", "NM", "EX", "GD", "LP", "PL", "PO"];
var yes = (v) => v === true || v === "true" || v === 1 || v === "1";
function wishOf(w, p) {
  const c = w.copy || {}, g = p && p.kind === "graded" && p.grade ? p.grade : {};
  const co = c.co || g.co || "", grade = String(c.grade || g.grade || "").replace(",", ".").trim();
  const wish = { co, grade, cond: co ? "" : c.cond || "", lang: c.lang || p && p.lang || "", foil: !!(p && p.cm && p.cm.foil), max: +w.target || 0 };
  return co || wish.cond ? wish : null;
}
function copiesFor(items, wish) {
  const out = [];
  for (const it of items || []) {
    if (!it || it.on_vacation === true || it.bundle_size != null && Number(it.bundle_size) > 1) continue;
    const eur = extractEurPrice(it), props = it.properties_hash || it.properties || {};
    if (eur == null) continue;
    let lang2 = "", foil = null;
    for (const [k, v] of Object.entries(props)) {
      if (k === "language" || k.endsWith("_language")) lang2 = LANGS[String(v || "").toLowerCase()] || "";
      else if (k === "foil" || k.endsWith("_foil") || k === "pokemon_reverse") foil = foil || yes(v);
    }
    if (wish.lang && lang2 && lang2 !== wish.lang) continue;
    if (foil !== null && foil !== wish.foil) continue;
    if (wish.co) {
      const g = it.graded === true && readGrade(it.description);
      if (!g || wish.co !== "any" && g.co !== wish.co) continue;
      if (wish.grade && parseFloat(g.grade) < parseFloat(wish.grade)) continue;
      out.push({ price: eur, what: `${g.co} ${g.grade}`, lang: lang2 });
    } else {
      const c = condOf(props.condition || it.condition);
      if (it.graded === true || !c || RANK.indexOf(c) > RANK.indexOf(wish.cond === "M" ? "NM" : wish.cond)) continue;
      out.push({ price: eur, what: c, lang: lang2 });
    }
  }
  return out.sort((a, b) => a.price - b.price);
}
async function findCopies(state, { ask, entries, bpCache = {}, log: log2 = console.log }) {
  const finds = {}, memo = /* @__PURE__ */ new Map();
  let looked = 0;
  for (const w of list(state, "watch")) {
    const p = get(state, "products", w.pid), wish = p && wishOf(w, p);
    if (!wish || !p.cm || !p.cm.id) continue;
    const k = `${p.game}:${p.cm.id}`, id = (entries && entries.get(k) || {}).id || (bpCache[k] || {}).bpId;
    if (!id) continue;
    try {
      if (!memo.has(id)) {
        const r = await ask(`/marketplace/products?blueprint_id=${id}`);
        memo.set(id, Array.isArray(r) ? r : r && (r[String(id)] || Object.values(r).find(Array.isArray)) || []);
      }
    } catch (e) {
      log2(`finds: ${k} skipped:`, e.message);
      continue;
    }
    looked++;
    const all = copiesFor(memo.get(id), wish), best = all[0];
    finds[w.id] = best ? [best.price, wish.max ? all.filter((x) => x.price <= wish.max).length : all.length, best.what, best.lang, `https://www.cardtrader.com/cards/${id}`] : [0, 0, "", "", `https://www.cardtrader.com/cards/${id}`];
  }
  if (looked) log2(`finds: ${looked} wanted copies looked for, ${Object.values(finds).filter((x) => x[0]).length} on sale`);
  return finds;
}

// robot/push.js
import crypto from "node:crypto";
import fs13 from "node:fs";
import path13 from "node:path";
var b64 = (b) => Buffer.from(b).toString("base64url");
var raw = (s) => Buffer.from(String(s || ""), "base64url");
var N2 = BigInt("0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551");
function keysFrom(secret) {
  if (!secret) return null;
  const seed = Buffer.from(crypto.hkdfSync("sha256", secret, "sleeved", "push notifications v1", 48));
  const d = BigInt(`0x${seed.toString("hex")}`) % (N2 - 1n) + 1n;
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.setPrivateKey(Buffer.from(d.toString(16).padStart(64, "0"), "hex"));
  const pub = ecdh.getPublicKey();
  const key = crypto.createPrivateKey({ key: { kty: "EC", crv: "P-256", d: b64(Buffer.from(d.toString(16).padStart(64, "0"), "hex")), x: b64(pub.subarray(1, 33)), y: b64(pub.subarray(33)) }, format: "jwk" });
  return { pub: b64(pub), key };
}
var SERVICES = /^https:\/\/(?:fcm\.googleapis\.com|(?:[\w-]+\.)*push\.apple\.com|(?:[\w-]+\.)*push\.services\.mozilla\.com|(?:[\w-]+\.)*notify\.windows\.com)\//;
var allowed = (endpoint) => SERVICES.test(String(endpoint || ""));
function signFor(endpoint, keys, now = Date.now()) {
  const part = (o) => b64(JSON.stringify(o));
  const body = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1e3) + 12 * 3600, sub: "mailto:robot@example.com" })}`;
  return `vapid t=${body}.${b64(crypto.sign("sha256", Buffer.from(body), { key: keys.key, dsaEncoding: "ieee-p1363" }))}, k=${keys.pub}`;
}
function seal(text2, { p256dh, auth }, { salt = crypto.randomBytes(16), mine = null } = {}) {
  const ecdh = crypto.createECDH("prime256v1");
  if (mine) ecdh.setPrivateKey(mine);
  else ecdh.generateKeys();
  const theirs = raw(p256dh), pub = ecdh.getPublicKey(), shared = ecdh.computeSecret(theirs);
  const hkdf = (key, s, info, n) => Buffer.from(crypto.hkdfSync("sha256", key, s, info, n));
  const ikm = hkdf(shared, raw(auth), Buffer.concat([Buffer.from("WebPush: info\0"), theirs, pub]), 32);
  const cek = hkdf(ikm, salt, "Content-Encoding: aes128gcm\0", 16), nonce = hkdf(ikm, salt, "Content-Encoding: nonce\0", 12);
  const c = crypto.createCipheriv("aes-128-gcm", cek, nonce);
  const sealed = Buffer.concat([c.update(Buffer.concat([Buffer.from(text2), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const head = Buffer.alloc(5);
  head.writeUInt32BE(4096, 0);
  head[4] = pub.length;
  return Buffer.concat([salt, head, pub, sealed]);
}
async function pushAll(phones, news, { keys, hist, today: today2, title = "Bindered", log: log2 = console.log, send = fetch }) {
  const file2 = path13.join(hist, "push.json");
  let mem = {};
  try {
    mem = JSON.parse(fs13.readFileSync(file2, "utf8")) || {};
  } catch {
  }
  mem.said ||= {};
  mem.gone ||= {};
  mem.maybe ||= {};
  const old = (d, n) => (Date.parse(today2) - Date.parse(d)) / 864e5 > n;
  let sent = 0;
  for (const ph of phones) {
    if (!allowed(ph.endpoint) || !ph.p256dh || !ph.auth || mem.gone[ph.id] === ph.endpoint) continue;
    const said2 = mem.said[ph.id] ||= {};
    const mine = news.filter((n) => (!n.who || !n.who.length || !ph.member || n.who.includes(ph.member)) && !said2[n.key] && !(ph.off || []).includes(n.kind));
    if (!mine.length) continue;
    const lines = mine.map((n) => n.text(ph.lang || "en"));
    const body = [...lines.slice(0, 4), ...lines.length > 4 ? [`+${lines.length - 4}`] : []].join("\n");
    try {
      const r = await send(ph.endpoint, {
        method: "POST",
        signal: AbortSignal.timeout(2e4),
        headers: { Authorization: signFor(ph.endpoint, keys), "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: "64800", Urgency: "normal" },
        body: seal(JSON.stringify({ title, body, go: mine.length === 1 ? mine[0].go || "" : "" }), ph)
      });
      if (r.status === 404 && mem.maybe[ph.id] !== ph.endpoint) {
        mem.maybe[ph.id] = ph.endpoint;
        log2("push: one phone not found, asked again next time");
        continue;
      }
      if (r.status === 404 || r.status === 410) {
        mem.gone[ph.id] = ph.endpoint;
        log2("push: a phone no longer wants messages");
        continue;
      }
      if (!r.ok) throw new Error(`${r.status} ${String(await r.text()).slice(0, 120)}`);
      for (const n of mine) said2[n.key] = today2;
      delete mem.maybe[ph.id];
      sent++;
    } catch (e) {
      log2("push: one phone not reached:", e.message);
    }
  }
  const here = new Set(phones.map((p) => p.id));
  for (const id of Object.keys(mem.said)) {
    if (!here.has(id)) {
      delete mem.said[id];
      continue;
    }
    for (const [k, d] of Object.entries(mem.said[id])) if (old(d, 45) || /^(?:price|copy):/.test(k) && old(d, 7) && !news.some((n) => n.key === k)) delete mem.said[id][k];
  }
  for (const m of [mem.gone, mem.maybe]) for (const id of Object.keys(m)) if (!here.has(id)) delete m[id];
  if (phones.length || fs13.existsSync(file2)) fs13.writeFileSync(file2, JSON.stringify(mem));
  if (phones.length) log2(`push: ${news.length} things to say, ${sent} of ${phones.length} phones told`);
  return { sent, gone: Object.keys(mem.gone) };
}

// src/core/calendar.js
var gradingsDue = (state) => list(state, "gradings").filter((g) => g.eta && g.status !== "graded" && g.status !== "cancelled").map((g) => ({ id: g.id, grading: g, date: g.eta, title: shortName((get(state, "products", g.pid) || {}).name || g.name || "") }));
function calendarItemsByDate(state, gridDates, { type = "all", showOrders = true } = {}) {
  const map = /* @__PURE__ */ new Map();
  const dateSet = new Set(gridDates || []);
  const addItem = (d, item) => {
    if (!dateSet.has(d)) return;
    let arr = map.get(d);
    if (!arr) {
      arr = [];
      map.set(d, arr);
    }
    arr.push(item);
  };
  const events = list(state, "events");
  for (const ev of events) {
    if (!ev || !ev.date) continue;
    if (type !== "all" && (ev.type || "meetup") !== type) continue;
    const end = ev.endDate && ev.endDate >= ev.date ? ev.endDate : ev.date;
    for (const d of dateSet) {
      if (d >= ev.date && d <= end) {
        addItem(d, {
          kind: "event",
          id: ev.id,
          title: ev.title || "",
          type: ev.type || "meetup",
          game: ev.game || "",
          date: ev.date,
          endDate: end !== ev.date ? end : "",
          time: ev.time || "",
          location: ev.location || "",
          notes: ev.notes || "",
          ev
        });
      }
    }
  }
  if (showOrders && (type === "all" || type === "order")) {
    for (const p of pendingDeliveries(state)) {
      const eta = p.line && p.line.eta;
      if (!eta || !dateSet.has(eta)) continue;
      addItem(eta, {
        kind: "order",
        orderId: p.order.id,
        lineId: p.line.id,
        title: shortName(p.line.name || p.product && p.product.name || ""),
        shop: p.order.shop || "",
        date: eta,
        time: "",
        type: "order"
      });
    }
    for (const g of gradingsDue(state)) addItem(g.date, { kind: "grading", time: "", type: "order", ...g });
  }
  for (const arr of map.values()) {
    arr.sort((a, b) => {
      const ta = a.time || "99:99";
      const tb = b.time || "99:99";
      if (ta !== tb) return ta < tb ? -1 : 1;
      if (a.kind === "event" !== (b.kind === "event")) return a.kind === "event" ? -1 : 1;
      return (a.title || "").localeCompare(b.title || "");
    });
  }
  return map;
}

// robot/tell.js
var LATE_AFTER = 3;
function newsFor(state, { book: book2, finds = {}, today: today2 = isoDate(), IT: IT2 = {} }) {
  const out = [], cur = settings(state).currency || "EUR";
  const say = (f) => (lang2) => {
    const was = getLang(), it = lang2 === "it";
    setLang(it ? "it" : "en", it ? IT2 : {});
    try {
      return f((n) => new Intl.NumberFormat(it ? "it-IT" : "en-IE", { style: "currency", currency: cur }).format(n));
    } finally {
      setLang(was, was === "it" ? IT2 : {});
    }
  };
  const add = (kind, key, who, go, f) => out.push({ kind, key: `${kind}:${key}`, who, go, text: say(f) });
  for (const { alert: a, price: price2, product } of triggeredAlerts(state, book2)) {
    const w = a.watch ? get(state, "watch", a.id) : null, name = shortName(product.name);
    add("price", `${a.id}:${a.price}`, w && w.who || [], `product-${a.pid}`, (m) => a.dir === "below" ? t("{name} now costs {price}", { name, price: m(price2) }) : t("{name} is up to {price}", { name, price: m(price2) }));
  }
  for (const w of list(state, "watch")) {
    const f = finds[w.id], p = get(state, "products", w.pid);
    if (!p || !f || !(f[0] > 0) || +w.target > 0 && f[0] > +w.target) continue;
    add("copy", `${w.id}:${w.target || 0}:${Math.round(f[0])}`, w.who || [], `product-${w.pid}`, (m) => t("{name}, {what}: on sale for {price}", { name: shortName(p.name), what: f[2], price: m(f[0]) }));
  }
  const due = calendarItemsByDate(state, [today2]).get(today2) || [];
  for (const x of due) {
    if (x.kind === "event") {
      if (x.date === today2) add("day", x.id, [], "insights", () => t("Today: {title}", { title: [x.title, x.time, x.location].filter(Boolean).join(", ") }));
    } else add("parcel", `${x.lineId || x.id}:${x.date}`, [], x.orderId ? `order-${x.orderId}` : "insights", () => t("Should arrive today: {title}", { title: x.title }));
  }
  const day2 = addDays(today2, -LATE_AFTER);
  for (const x of calendarItemsByDate(state, [day2], { type: "order" }).get(day2) || []) add("parcel", `late:${x.lineId || x.id}:${x.date}`, [], x.orderId ? `order-${x.orderId}` : "insights", () => t("Not here yet: {title}", { title: x.title }));
  return out;
}

// robot/releases.js
var HEADERS8 = { "User-Agent": "sleeved-price-robot/1.0 (personal collection tracker)" };
var BACK = 30;
var AHEAD = 700;
var same = (s) => plain5(s).toLowerCase().normalize("NFD").replace(/[^a-z0-9]+/g, "");
var daysApart = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5;
function wizardsPage(html) {
  const lines = linesOf2(html), at2 = lines.findIndex((l) => /^upcoming sets$/i.test(l)), out = [];
  for (let i = at2 + 1; at2 >= 0 && i < Math.min(lines.length - 1, at2 + 60); i++) {
    const d = lines[i].length < 24 && readDay(lines[i]), name = lines[i + 1];
    if (d && name.length > 3 && name.length < 90 && !readDay(name) && !/^learn more$/i.test(name)) out.push({ name: name.replace(/^Magic: The Gathering(?:®)?\s*[|–-]\s*/, ""), code: "", d, own: true });
  }
  return out;
}
async function second(game, get3, names = []) {
  const load4 = async (u) => {
    const r = await get3(u, { headers: HEADERS8, signal: AbortSignal.timeout(3e4) });
    if (!r.ok) throw new Error(`${r.status} for ${u}`);
    return r;
  };
  if (game === "magic") {
    const list2 = (await (await load4("https://api.scryfall.com/sets")).json()).data.filter((x) => x.released_at).map((x) => ({ name: x.name, code: "", d: x.released_at }));
    try {
      const known = new Set(list2.map((x) => same(x.name)));
      list2.push(...wizardsPage(await (await load4("https://magic.wizards.com/en/products")).text()).filter((x) => !known.has(same(x.name))));
    } catch {
    }
    return list2;
  }
  if (game === "yugioh") return (await (await load4("https://db.ygoprodeck.com/api/v7/cardsets.php")).json()).filter((x) => x.tcg_date).map((x) => ({ name: x.set_name, code: "", d: x.tcg_date }));
  if (game === "onepiece") return bandaiPage(await (await load4("https://en.onepiece-cardgame.com/products/")).text()).map((x) => ({ ...x, own: true }));
  if (game === "dragonball") return bandaiPage(await (await load4("https://www.dbs-cardgame.com/fw/en/products/")).text()).map((x) => ({ ...x, own: true }));
  if (game === "lorcana") {
    const out = [];
    for (const n of names) {
      try {
        const l = linesOf2(await (await load4(`https://disneylorcana.com/en/product/${plain5(n).toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}/`)).text()).find((x) => /^everywhere:/i.test(x)), d = l && readDay(l);
        if (d) out.push({ name: n, code: "", d, own: true });
      } catch {
      }
    }
    return out;
  }
  return [];
}
var isCard = (p) => (p.extendedData || []).some((e) => e.name === "Number" || e.name === "Rarity");
var isCarton = (n) => /\bcase$/i.test(n.replace(/\s*[[(][^\])]*[\])]\s*$/, "")) && !/\b(card|deck|carrying|storage|display stand) case$/i.test(n);
var family = (n) => plain5(n).replace(/\s*\[[^\]]*\]|\s*\([^)]*\)/g, "").replace(/\s+(?:display|booster box|booster pack|sleeved booster pack|pack|box)$/i, "").trim();
var calm = (n) => (/[a-z]/.test(n) ? n : n.toLowerCase().replace(/(^|[^a-z'])([a-z])/g, (m, a, b) => a + b.toUpperCase())).replace(/\s*-(\S.*\S)-$/, ": $1").replace(/(?<=[a-z\d] )(?:Of|The|And|A|In|To)\b/g, (w) => w.toLowerCase());
var vague = (d) => /-(?:03-31|06-30|09-30|12-31|01-01)$/.test(d);
function releasesOf({ groups, byGroup, today: today2, own = /* @__PURE__ */ new Map(), others = [] }) {
  const from = addDays(today2, -BACK), to = addDays(today2, AHEAD), inside = (d) => d >= from && d <= to;
  const sets = [], used = /* @__PURE__ */ new Set();
  const byCode = new Map(others.filter((x) => x.code).map((x) => [codeKey(x.code), x])), byName = new Map(others.map((x) => [same(x.name), x]));
  for (const g of groups) {
    const gd = String(g.publishedOn || "").slice(0, 10), list2 = (byGroup.get(g.groupId) || []).map((p) => ({ p, name: plain5(p.name), d: String((p.presaleInfo || {}).releasedOn || "").slice(0, 10) }));
    const sealed = list2.filter((x) => !isCard(x.p) && !isCarton(x.name)), dated = sealed.filter((x) => inside(x.d));
    const main2 = inside(gd) && (gd > today2 || dated.length > sealed.length / 2);
    const item = (x, d) => [x.name, x.p.productId, x.d && inside(x.d) && x.d !== d ? x.d : "", own.get(`3:${x.p.productId}`) || 0];
    if (main2) {
      const n = {};
      for (const x of dated) n[x.d] = (n[x.d] || 0) + 1;
      const d = Object.keys(n).sort((a, b) => n[b] - n[a] || (a < b ? 1 : -1))[0] || gd;
      const early = [gd, ...Object.keys(n)].filter((x) => x < d && daysApart(x, d) <= 14).sort()[0];
      sets.push({ k: `g${g.groupId}`, n: plain5(g.name).replace(/^[A-Z]{1,4}-?\d{0,3}:\s+/, ""), c: plain5(g.abbreviation), d, sure: vague(d) && !dated.length ? 0 : 1, ...early ? { pre: early } : {}, items: sealed.map((x) => item(x, d)), cards: sealed.length ? 0 : list2.filter((x) => isCard(x.p)).length });
    } else {
      const fam = /* @__PURE__ */ new Map();
      for (const x of dated) {
        const k = `${family(x.name)}|${x.d}`;
        if (!fam.has(k)) fam.set(k, []);
        fam.get(k).push(x);
      }
      const days = {};
      for (const k of fam.keys()) {
        const d = k.split("|")[1];
        (days[d] ||= []).push(k);
      }
      for (const [d, ks] of Object.entries(days)) {
        const lots = ks.length > 4 ? [[plain5(g.name), `s${g.groupId}-${d}`, ks.flatMap((k) => fam.get(k))]] : ks.map((k) => [fam.get(k).length > 1 ? k.split("|")[0] : fam.get(k)[0].name, "", fam.get(k)]);
        for (const [n, id, xs] of lots) sets.push({ k: id || `p${Math.min(...xs.map((x) => x.p.productId))}`, n, c: "", d, sure: 1, items: xs.map((x) => item(x, d)), cards: 0 });
      }
    }
  }
  for (const s of sets) {
    const o = byCode.get(codeKey(s.c)) || byName.get(same(s.n)) || byName.get(same(s.n.replace(/^Commander: (.*)$/, "$1 Commander"))) || /^Commander: /.test(s.n) && byName.get(same(s.n.replace(/^Commander: (?:Marvel: )?(.*)$/, "$1 Commander")));
    if (!o || daysApart(o.d, s.d) > 45) continue;
    used.add(o);
    if (daysApart(o.d, s.d) <= 1 || s.pre && daysApart(o.d, s.pre) <= 1) s.sure = 2;
    else if (o.own) {
      s.alt = s.d;
      s.d = o.d;
      s.sure = 1;
    } else s.alt = o.d;
  }
  for (const o of others) if (o.own && !used.has(o) && inside(o.d) && o.name) sets.push({ k: `o${codeKey(o.code) || same(o.name)}`, n: calm(o.name), c: o.code, d: o.d, sure: 2, items: [], cards: 0 });
  return sets.sort(byDay);
}
var byDay = (a, b) => a.d < b.d ? -1 : a.d > b.d ? 1 : a.n < b.n ? -1 : 1;
function withRegions(game, sets, regions, { groups = [], today: today2 }) {
  const from = addDays(today2, -BACK), to = addDays(today2, AHEAD);
  const codes = new Map(sets.filter((s) => s.c).map((s) => [codeKey(s.c), s])), names = new Map(sets.flatMap((s) => [[same(s.n.replace(/\s*\([^)]*\)/g, "")), s], [same(s.n), s]]));
  const english = new Map(groups.filter((g) => g.abbreviation).map((g) => [codeKey(g.abbreviation), plain5(g.name).replace(/^[A-Z]{1,4}-?\d{0,3}:\s+/, "")]));
  for (const x of regions) if (x.code && x.langs[0] === "EN-ASIA") english.set(codeKey(x.code), english.get(codeKey(x.code)) || calm(x.name).replace(/^(?:booster pack|extra booster|premium extra booster|starter deck(?: ex)?|booster)\s*[-:]?\s*(?=\S)/i, (m) => /premium|extra|starter/i.test(m) ? m : ""));
  const mine = /* @__PURE__ */ new Map(), alone = [];
  for (const x of regions) {
    const s = x.code && codes.get(codeKey(x.code)) || names.get(same(x.name));
    if (s && daysApart(s.d, x.d) <= 400) {
      if (!mine.has(s)) mine.set(s, []);
      mine.get(s).push(x);
      continue;
    }
    const like = alone.find((xs) => xs.some((o) => x.code && codeKey(o.code) === codeKey(x.code) || same(x.name).length > 3 && same(o.name) === same(x.name)) && daysApart(xs[0].d, x.d) <= 400);
    if (like) like.push(x);
    else alone.push([x]);
  }
  for (const s of sets) {
    const other = mine.get(s) || [], west2 = other.filter((x) => x.west)[0];
    if (west2 && west2.d !== s.d) {
      s.us = s.d;
      s.d = west2.d;
    }
    if (west2) s.sure = 2;
    s.on = byDays([...west2 ? [west2] : [], { langs: westLangs(game, s.k[0] !== "p" && !/^s\d/.test(s.k)), d: s.d, rough: !s.sure }, ...other.filter((x) => !x.west)]);
  }
  const more = [];
  for (const xs of alone) {
    const ahead = xs.filter((x) => x.d >= from && x.d <= to);
    if (!ahead.length) continue;
    const k = codeKey((ahead.find((x) => x.code) || {}).code) || same(ahead[0].name) || ahead[0].name, on = byDays(ahead), first2 = ahead.find((x) => x.d === on[0][1]), latin = ahead.find((x) => /[a-z]{3}/i.test(x.name) && !/[\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]/.test(x.name));
    const n = english.get(k) || latin && calm(latin.name) || first2.name || first2.code;
    if (n) more.push({ k: `r${k}`, n, c: (ahead.find((x) => x.code) || {}).code || "", d: on[0][1], sure: on[0][2] ? 2 : 0, on, items: [], cards: 0 });
  }
  return { sets: sets.sort(byDay), more: more.sort(byDay) };
}
function keepOld(sets, more, had, langs, today2) {
  const now = new Map([...sets, ...more].map((s) => [s.k, s]));
  for (const o of [...(had || {}).sets || [], ...(had || {}).more || []]) {
    const kept = (o.on || []).map(([l, d, sure]) => [l.filter((x) => langs.includes(x)), d, sure]).filter((x) => x[0].length && x[1] >= addDays(today2, -400));
    if (!kept.length) continue;
    const s = now.get(o.k);
    if (s) s.on = byDays([...s.on, ...kept].map(([l, d, sure]) => ({ langs: l, d, rough: !sure })));
    else if (o.k[0] === "r" && kept.at(-1)[1] >= addDays(today2, -BACK)) more.push({ ...o, d: kept[0][1], on: kept });
  }
  more.sort(byDay);
}
async function findReleases({ games, catalogs = /* @__PURE__ */ new Map(), before: before2 = null, today: today2, tcgcsvBase, getJson: getJson2, get: get3 = fetch, log: log2 = () => {
} }) {
  const had = before2 && before2.games || {}, out = { updated: today2, games: {} }, said2 = [];
  for (const game of games) {
    try {
      const other = otherRegions(game, { get: get3, today: today2, log: log2 }), groups = [], byGroup = /* @__PURE__ */ new Map(), own = /* @__PURE__ */ new Map();
      for (const cat of WEST_CATS[game] || []) {
        const x = await fetchTcgcsvCategory(tcgcsvBase, cat, getJson2);
        groups.push(...x.groups);
        for (const [k, v] of x.byGroup) byGroup.set(k, v);
      }
      if (!groups.length) throw new Error("the US list is empty");
      for (const r of (catalogs.get(game) || { rows: [] }).rows) if (r[3] === 1 && r[7]) own.set(r[7], +r[0]);
      let others = [];
      const ahead = groups.filter((g) => String(g.publishedOn || "").slice(0, 10) > today2).map((g) => g.name).slice(0, 6);
      try {
        others = await second(game, get3, ahead);
      } catch (e) {
        log2(`releases: no second list for ${game}: ${e.message}`);
      }
      const { list: list2, read, failed } = await other;
      const { sets, more } = withRegions(game, releasesOf({ groups, byGroup, today: today2, own, others }), list2, { groups, today: today2 });
      if (failed.length) keepOld(sets, more, had[game], failed, today2);
      const old = new Map([...(had[game] || {}).sets || [], ...(had[game] || {}).more || []].map((s) => [s.k, s]));
      for (const s of [...sets, ...more]) {
        const o = old.get(s.k);
        if (o && o.d !== s.d) s.was = [o.d, today2];
        else if (o && o.was && daysApart(o.was[1], today2) <= 30) s.was = o.was;
      }
      out.games[game] = { read: today2, langs: [...new Set([...sets, ...more].flatMap((s) => s.on.flatMap((x) => x[0])).concat(read))], ...failed.length ? { failed } : {}, sets, more };
      said2.push(`${game} ${sets.filter((s) => s.d > today2).length} (${sets.filter((s) => s.d > today2 && s.sure === 2).length} confirmed) + ${more.filter((s) => s.d > today2).length} elsewhere`);
    } catch (e) {
      log2(`releases: ${game} not read tonight: ${e.message}`);
      if (had[game]) out.games[game] = had[game];
    }
  }
  log2(`releases to come: ${said2.join(", ")}`);
  return out;
}
async function releasePictures(list2, { pubs = /* @__PURE__ */ new Map(), get: get3 = fetch, log: log2 = () => {
} } = {}) {
  const sets = Object.entries(list2.games).flatMap(([g, x]) => [...x.sets, ...x.more || []].map((s) => [g, s])), todo = sets.flatMap(([, s]) => s.items.filter((i) => i[1]));
  let gone = 0, theirs = 0;
  await Promise.all(Array.from({ length: 12 }, async () => {
    while (todo.length) {
      const i = todo.shift();
      try {
        const r = await get3(`https://tcgplayer-cdn.tcgplayer.com/product/${i[1]}_200w.jpg`, { method: "HEAD", headers: HEADERS8, signal: AbortSignal.timeout(1e4) });
        if (r.status === 403 || r.status === 404) {
          i[1] = 0;
          gone++;
        }
      } catch {
      }
    }
  }));
  for (const [g, s] of sets) {
    delete s.img;
    const hit = s.c && !s.items.some((i) => i[1]) && (pubs.get(g) || []).find((x) => x[0] && x[0] === codeKey(s.c));
    if (hit) {
      s.img = hit[3];
      theirs++;
    }
  }
  log2(`releases: ${gone} products without a picture yet, ${theirs} sets with the publisher's`);
  return list2;
}

// robot/upcoming.js
var UA3 = { "User-Agent": "sleeved-price-robot/1.0 (personal collection tracker)", Accept: "text/html" };
var until = Infinity;
var load3 = async (url, get3, wait = 3e3) => {
  for (let n = 1; ; n++) {
    const left = until - Date.now();
    if (left < 1e3) throw new Error("no time left tonight");
    try {
      const r = await get3(url, { headers: UA3, signal: AbortSignal.timeout(Math.min(3e4, left)) });
      if (!r.ok) throw Object.assign(new Error(`${r.status} for ${url}`), { no: r.status < 500 && r.status !== 429 });
      return await r.text();
    } catch (e) {
      if (e.no || n > 2) throw e;
      await pause(wait * n);
    }
  }
};
var MONTHS2 = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
var iso = (y, m, d) => {
  const x = new Date(Date.UTC(y, m, d));
  return x.getUTCMonth() === m && x.getUTCDate() === d ? x.toISOString().slice(0, 10) : "";
};
function readDays(text2) {
  const s = plain4(text2).replace(/[‐-―−~]/g, "-").replace(/\u200b/g, "");
  const m = /([a-z]{3,9})\.?\s*(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(20\d\d))?(?:\s*[-/]\s*(?:([a-z]{3,9})\.?\s*)?(\d{1,2})(?:st|nd|rd|th)?)?,?\s*(20\d\d)?/i.exec(s);
  if (!m) return null;
  const a = MONTHS2.indexOf(m[1].slice(0, 3).toLowerCase()), b = m[4] ? MONTHS2.indexOf(m[4].slice(0, 3).toLowerCase()) : a, y2 = +(m[6] || m[3] || 0);
  if (a < 0 || b < 0 || !y2) return null;
  const y1 = m[3] ? +m[3] : a > b ? y2 - 1 : y2, d = iso(y1, a, +m[2]), e = m[5] ? iso(y2, b, +m[5]) : "";
  return d && (!e || e >= d) ? [d, e === d ? "" : e] : null;
}
var NAMES = new Intl.DisplayNames(["en"], { type: "region" });
var COUNTRY = /* @__PURE__ */ new Map();
for (let i = 0; i < 676; i++) {
  const c = String.fromCharCode(65 + Math.floor(i / 26), 65 + i % 26);
  let n = c;
  try {
    n = NAMES.of(c);
  } catch {
  }
  if (n !== c && !/unknown/i.test(n) && !["UK", "FX"].includes(c)) COUNTRY.set(n.toLowerCase(), c);
}
for (const [n, c] of Object.entries({ usa: "US", us: "US", "united states of america": "US", uk: "GB", england: "GB", scotland: "GB", wales: "GB", "czech republic": "CZ", "the netherlands": "NL", holland: "NL", deutschland: "DE", schweiz: "CH", "espa\xF1a": "ES", italia: "IT", korea: "KR", uae: "AE" })) COUNTRY.set(n, c);
var STATE = /^(?:A[KLRZ]|C[AOT]|D[CE]|FL|GA|HI|I[ADLN]|K[SY]|LA|M[ADEINOST]|N[CDEHJMVY]|O[HKR]|PA|RI|S[CD]|T[NX]|UT|V[AT]|W[AIVY])$/;
var PROVINCE = /^(?:ON|QC|BC|AB|MB|SK|NS|NB)$/;
var OZ = /^(?:VIC|NSW|QLD|TAS|ACT)$/;
function placeOf2(text2) {
  const parts = plain4(text2).replace(/\u200b/g, "").split(",").map((x) => x.trim()).filter(Boolean);
  let c = "";
  const bare2 = (x) => x.replace(/\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b|\b[A-Z]\d[A-Z]\s*\d[A-Z]\d\b|\b\d{3,5}(?:[ -]\d{2,4})?(?:\s?[A-Z]{2}\b)?/g, " ").replace(/\s+/g, " ").trim();
  while (parts.length) {
    const x = bare2(parts.at(-1)), words = x.split(" "), tail = words.at(-1), land = COUNTRY.get(x.toLowerCase()), code = STATE.test(tail) ? "US" : PROVINCE.test(tail) ? "CA" : OZ.test(tail) ? "AU" : "";
    if (!x) {
      parts.pop();
      continue;
    }
    if (land && (!c || land === c) && !(c && parts.length === 1)) {
      c = land;
      parts.pop();
      continue;
    }
    if (code && (!c || c === code)) {
      c = code;
      parts.pop();
      if (words.length > 1) return { p: words.slice(0, -1).join(" "), c };
      continue;
    }
    return { p: /\d/.test(x) ? "" : x.replace(/\s*\(.*\)$/, ""), c };
  }
  return { p: "", c };
}
var slug2 = (s) => String(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
var attr2 = (tag, k) => plain4((new RegExp(`\\b${k}="([^"]*)"`).exec(tag) || [])[1]);
function limitlessNext(html, base, g) {
  return [...String(html).matchAll(/<tr data-date="[\s\S]*?<\/tr>/g)].map(([tr]) => {
    const head = tr.slice(0, tr.indexOf(">")), n = attr2(head, "data-name"), m = /^(Regional|Special Event|Champions League|Treasure Cup|Championship Finals)\s+(.+)$/.exec(n), city = m ? m[2] : (/,\s*(.+)$/.exec(n) || [])[1] || "";
    const own = [...tr.matchAll(/href="(https:\/\/[^"]+)"/g)].map((x) => x[1]).find((u) => !u.includes("limitlesstcg")), id = (/\/tournaments\/(\d+)/.exec(tr) || [])[1];
    return { g, n, d: attr2(head, "data-date"), e: "", c: attr2(head, "data-country").slice(0, 2), p: city.replace(/,\s*[A-Z]{2}$/, ""), u: own || `${base}/tournaments/${id || "upcoming"}`, t: m ? m[1] : "International" };
  }).filter((x) => x.n && /^\d{4}-\d\d-\d\d$/.test(x.d));
}
var BANDAI = { onepiece: "https://en.onepiece-cardgame.com/events/", dragonball: "https://www.dbs-cardgame.com/fw/en/events/" };
var SHOPS = /store|release|pirates-party|malltour|shop|ultimate|limited-battle/i;
var bandaiLinks = (html, base) => [...new Set([...String(html).matchAll(/href="([^"#]*\/events\/[^"#]+\.html)"/g)].map((m) => new URL(m[1], base).href))].filter((u) => !SHOPS.test(u.split("/").at(-1)) && u.startsWith(new URL(base).origin));
var HALLS = [[/excel\b/i, "London", "GB"], [/orange county convention/i, "Orlando", "US"]];
function bandaiEvents(html, u, g) {
  const l = linesOf(html).map((x) => x.replace(/\u200b/g, "").trim()).filter(Boolean), out = [], title = plain4((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html) || [])[1]).split(/\s*[｜|]\s*/)[0].replace(/\u200b/g, "").trim();
  if (!title || SHOPS.test(title) || /^events$/i.test(title)) return [];
  const text2 = l.join("\n").replace(/(\S)(?=(?:Link|Registration|Venue|Dates?):)/g, "$1\n").replace(/\b(Dates?|Venue)\s*:?\s*\n\s*:?\s*/g, "$1: ");
  for (const m of text2.matchAll(/\bDates?:\s*([^\n]+?)\s*(?:\n|(?=Venue:))\s*Venue:\s*((?:(?!\b(?:Link|Dates?|Registration)\b)[^\n]*\n?){1,2})/g)) {
    const days = readDays(m[1]);
    if (!days) continue;
    const venue = m[2].replace(/\s*\b(?:Link|Registration|ADMISSION|Address)\b[\s\S]*$/i, "").replace(/\n/g, ", "), hall = HALLS.find(([re]) => re.test(venue)), at2 = hall ? { p: hall[1], c: hall[2] } : placeOf2(venue);
    if (Date.parse(days[1] || days[0]) - Date.parse(days[0]) > 6 * 864e5) continue;
    out.push({ g, n: title, d: days[0], e: days[1], ...at2, u, t: /fest/i.test(title) ? "Fest" : /treasure/i.test(title) ? "Treasure Cup" : /final/i.test(title) ? "Finals" : /regional/i.test(title) ? "Regional" : "Event" });
  }
  return out;
}
function bandaiPeriods(html, u, g) {
  const l = linesOf(html).map((x) => x.replace(/\u200b/g, "").trim()).filter(Boolean), out = [];
  l.forEach((x, i) => {
    const m = /^(?:Event )?Period:?\s*(.+)$/i.exec(x), n = l[i + 1] || "", days = m && readDays(m[1].replace(/([a-z])(\d)/i, "$1 $2"));
    if (days && /grand finals/i.test(n)) out.push({ g, n, d: days[0], e: days[1], c: "", p: "", u, t: "Finals" });
  });
  return out;
}
var RIOT2 = "https://playriftbound.com/en-us/news/organizedplay/";
var riotNext = (html) => [...new Set([...String(html).matchAll(/\/en-us\/news\/organizedplay\/([a-z0-9-]*(?:premier-play|events|calendar|dates)[a-z0-9-]*)/g)].map((m) => m[1]))];
function riotEvents(html, u) {
  const l = linesOf(html), out = [];
  l.forEach((x, i) => {
    const days = x.length < 40 && readDays(x), n = l[i + 1] || "";
    if (!days || !/^Riftbound (?:Regional|Continental|World)/i.test(n)) return;
    const where = l.slice(i + 2, i + 5).find((y) => /,/.test(y)) || "";
    out.push({ g: "riftbound", n, d: days[0], e: days[1], ...placeOf2(where), u, t: /continental|world/i.test(n) ? "International" : "Regional" });
  });
  return out;
}
var DISNEY2 = "https://disneylorcana.com/en/play/lorcana-challenge/";
function lorcanaEvents(html, u = DISNEY2) {
  const l = linesOf(html).map((x) => x.replace(/feburary/i, "February")), out = [], seen = /* @__PURE__ */ new Set(), add = (x) => {
    const k = `${x.d}|${x.p}`;
    if (!seen.has(k)) {
      seen.add(k);
      out.push(x);
    }
  };
  l.forEach((x, i) => {
    const q = /^([A-Z][a-z]+ \d[^:]*20\d\d):\s*(.+)$/.exec(x), days = readDays(q ? q[1] : x);
    if (!days) return;
    if (q) {
      const at3 = placeOf2(q[2].split(/\s+[–-]\s+/)[0]);
      add({ g: "lorcana", n: `Championship Qualifier ${at3.p}`.trim(), d: days[0], e: days[1], ...at3, u, t: "Qualifier" });
      return;
    }
    const at2 = x.length < 40 && l[i - 1] && l[i - 1].length < 40 && /,/.test(l[i - 1]) ? placeOf2(l[i - 1].replace(/\bfl$/, "FL").replace(/ ON Canada$/, " ON, Canada")) : null;
    if (at2 && at2.c) add({ g: "lorcana", n: `Disney Lorcana Challenge ${at2.p}`, d: days[0], e: days[1], ...at2, u, t: "Regional" });
  });
  return out;
}
var WIKI = "https://mtg.wiki/page/";
var EVENTS = "https://magic.gg/events";
var CITY = {
  "Washington, D.C.": "US",
  "Mexico City": "MX",
  "S\xE3o Paulo": "BR",
  "Buenos Aires": "AR",
  Santiago: "CL",
  Bangkok: "TH",
  Singapore: "SG",
  Manila: "PH",
  "Kuala Lumpur": "MY",
  Melbourne: "AU",
  Sydney: "AU",
  Brisbane: "AU",
  Auckland: "NZ",
  "Taipei City": "TW",
  Taipei: "TW",
  Bilbao: "ES",
  Madrid: "ES",
  Barcelona: "ES",
  Valencia: "ES",
  Ghent: "BE",
  Brussels: "BE",
  Bologna: "IT",
  Milan: "IT",
  Rome: "IT",
  Turin: "IT",
  Naples: "IT",
  Lyon: "FR",
  Paris: "FR",
  Lille: "FR",
  Prague: "CZ",
  Utrecht: "NL",
  Amsterdam: "NL",
  Hamburg: "DE",
  Frankfurt: "DE",
  Berlin: "DE",
  Dortmund: "DE",
  London: "GB",
  Birmingham: "GB",
  Athens: "GR",
  Sofia: "BG",
  Vienna: "AT",
  Warsaw: "PL",
  Zagreb: "HR",
  Copenhagen: "DK",
  Stockholm: "SE",
  Lisbon: "PT"
};
var REGION = { USA: "US", Canada: "CA", Japan: "JP", China: "CN", Taipei: "TW" };
function magicEvents2(html) {
  const l = linesOf(html), text2 = l.join(" "), out = [], add = (x) => out.push({ g: "magic", u: EVENTS, ...x });
  const land = (city) => {
    for (let i = text2.indexOf(`${city}, `); i >= 0; i = text2.indexOf(`${city}, `, i + 1)) {
      const m = /^(?:the )?([A-Z][A-Za-z]+(?: [A-Z][A-Za-z]+)?)/.exec(text2.slice(i + city.length + 2));
      const c = m && (COUNTRY.get(m[1].toLowerCase()) || COUNTRY.get(m[1].split(" ")[0].toLowerCase()));
      if (c) return c;
    }
    return CITY[city] || "";
  };
  l.forEach((x, i) => {
    const days = /^Date:/.test(l[i + 1] || "") && readDays(l[i + 1]);
    if (days) {
      const rc = /^RC (.+?) \(([^)]+)\)/.exec(x), sp = /^Spotlight:? (.+?)\s*,\s*(.+)$/.exec(x), f = (/^Format: (.+)/.exec(l[i + 2] || "") || [])[1] || "";
      if (rc) add({ n: `Regional Championship ${rc[2]}`, d: days[0], e: days[1], p: rc[2], c: REGION[rc[1].replace(/ \d+$/, "")] || CITY[rc[2]] || "", t: "Regional" });
      else if (sp) add({ n: `Magic Spotlight${sp[1] === "TBA" ? /Team/.test(f) ? ": Team Limited" : "" : `: ${sp[1]}`}`, d: days[0], e: days[1], p: sp[2].replace("D.C.", "DC"), c: land(sp[2]), u: SPOT, t: (/(Limited|Modern|Pioneer|Standard)/.exec(f) || [])[1] || "" });
      return;
    }
    const m = /takes place (?:on )?([A-Z][a-z]+ [^,]+, 20\d\d),? at MagicCon ([A-Z][\w. ]+?)(?:, | in (?:the )?)([A-Z][A-Za-z ]+)/.exec(x), when = m && readDays(m[1]);
    if (!when) return;
    const pt = [l[i - 1], l[i - 2]].find((y) => /^Pro Tour /.test(y || ""));
    add({ n: /^World Championship/.test(x) ? "Magic World Championship" : pt || "Pro Tour", d: when[0], e: when[1], p: m[2], c: COUNTRY.get(m[3].trim().toLowerCase()) || "", t: "International" });
  });
  return out;
}
var SPOT = "https://magic.gg/spotlight";
var YCS = "https://www.yugioh-card.com/eu/events/";
var NA = "https://www.yugioh-card.com/en/events/";
var HAND = {
  magic: ["2026-12-29", [
    ["Magic Spotlight: Star Trek", "2027-01-09", "2027-01-10", "FR", "Lille", SPOT, "Limited"],
    ["Magic Spotlight: Star Trek", "2027-01-09", "2027-01-10", "US", "Minneapolis", SPOT, "Limited"],
    ["Pro Tour Nauctis", "2027-02-26", "2027-02-28", "US", "Detroit", "https://magic.gg/events", "International"],
    ["Magic Spotlight: Nauctis", "2027-03-13", "2027-03-14", "HR", "Zagreb", SPOT, "Limited"],
    ["Magic Spotlight: Nauctis", "2027-03-20", "2027-03-21", "CA", "Toronto", SPOT, "Limited"],
    ["Magic Spotlight: Marvel Darkhold Destiny", "2027-04-24", "2027-04-25", "US", "Seattle", SPOT, "Modern"],
    ["Magic Spotlight: Marvel Darkhold Destiny", "2027-05-22", "2027-05-23", "CN", "Beijing", SPOT, "Modern"],
    ["Magic Spotlight: Kamigawa Titanbreach", "2027-06-12", "2027-06-13", "US", "Hartford", SPOT, "Limited"],
    ["Magic Spotlight: Kamigawa Titanbreach", "2027-07-24", "2027-07-25", "JP", "Shizuoka", SPOT, "Limited"],
    ["Magic Spotlight: Kamigawa Titanbreach", "2027-07-24", "2027-07-25", "CA", "Montreal", SPOT, "Limited"],
    ["Magic Spotlight: Team Limited", "2027-08-14", "2027-08-15", "US", "Washington, DC", SPOT, "Limited"],
    ["Magic Spotlight: Team Limited", "2027-09-04", "2027-09-05", "NL", "Utrecht", SPOT, "Limited"],
    ["Magic Spotlight: Team Limited", "2027-09-04", "2027-09-05", "AU", "Sydney", SPOT, "Limited"],
    ["Magic Spotlight: Zhalfir", "2027-10-16", "2027-10-17", "ES", "Valencia", SPOT, "Pioneer"],
    ["Magic Spotlight: Zhalfir", "2027-10-23", "2027-10-24", "US", "Dallas-Fort Worth", SPOT, "Pioneer"]
  ]],
  yugioh: ["2026-12-29", [
    ["Spain OPEN", "2027-01-16", "", "ES", "Bormujos (Sevilla)", YCS, "Event"],
    ["Yu-Gi-Oh! Championship Series Utrecht", "2027-02-05", "2027-02-07", "NL", "Utrecht", YCS, "Regional"],
    ["Yu-Gi-Oh! Championship Series Sydney", "2027-02-05", "", "AU", "Sydney", YCS, "Regional"],
    ["Yu-Gi-Oh! Championship Series Lima", "2027-02-05", "2027-02-07", "PE", "Lima", NA, "Regional"],
    ["Yu-Gi-Oh! Championship Series Santo Domingo", "2027-02-26", "2027-02-28", "DO", "Santo Domingo", NA, "Regional"],
    ["Team Yu-Gi-Oh! Championship Series Veracruz", "2027-03-26", "2027-03-28", "MX", "Veracruz", NA, "Regional"],
    ["European World Championship Qualifier", "2027-07-01", "", "", "", YCS, "International", 1]
  ]]
};
var byHand = (g) => HAND[g][1].map(([n, d, e, c, p, u, t2, m]) => ({ g, n, d, e, c, p, u, t: t2, ...m ? { m } : {} }));
var neat = (n, p) => n.replace(/^BANDAI CARD GAMES Fest.*$/i, "Bandai Card Games Fest").replace(/^CHAMPIONSHIP (\d\d-\d\d) (GRAND )?FINALS/, (x, y, g) => `Championship ${y} ${g ? "Grand " : ""}Finals`).replace(/^(Treasure Cup) .*$/, "$1").replace(new RegExp(`^(Regional|Special Event|Champions League) .*$`), (x, k) => p ? `${k} ${p}` : x);
function folded(list2) {
  const fests = list2.filter((x) => x.t === "Fest"), out = [];
  for (const x of list2) {
    const f = x.t !== "Fest" && x.p && fests.find((y) => y.g === x.g && y.p === x.p && x.d >= y.d && (x.e || x.d) <= (y.e || y.d));
    if (f) {
      if (!(f.w = f.w || []).includes(x.n)) f.w.push(x.n);
    } else out.push(x);
  }
  return out;
}
function tidy(list2, today2) {
  const seen = /* @__PURE__ */ new Set(), out = [];
  for (const y of list2) {
    const x = { ...y, n: neat(y.n, y.p) };
    if ((x.e || (x.m ? `${x.d.slice(0, 7)}-31` : x.d)) < today2 || x.d > `${+today2.slice(0, 4) + 2}-01-01`) continue;
    const k = `${x.g}-${slug2(x.n)}-${x.d}-${slug2(x.p)}`, near2 = `${x.g}|${x.d}|${slug2(x.p)}|${x.t}`;
    if (seen.has(k) || x.p && seen.has(near2)) continue;
    seen.add(k);
    seen.add(near2);
    out.push({ k, ...x });
  }
  return folded(out).sort((a, b) => a.d < b.d ? -1 : a.d > b.d ? 1 : a.n.localeCompare(b.n));
}
async function findUpcoming({ games, before: before2, today: today2, get: get3 = fetch, log: log2 = console.log, wait = 700, minutes = 5 }) {
  until = Date.now() + minutes * 6e4;
  const old = before2("upcoming.json") || { ev: [], read: {} }, read = { ...old.read || {} }, all = [], part = /* @__PURE__ */ new Set();
  const jobs = {
    pokemon: async () => limitlessNext(await load3("https://limitlesstcg.com/tournaments/upcoming", get3, wait * 4), "https://limitlesstcg.com", "pokemon"),
    onepiece: async () => [...await bandai("onepiece"), ...limitlessNext(await load3("https://onepiece.limitlesstcg.com/tournaments/upcoming", get3, wait * 4).catch((e) => {
      log2("onepiece: upcoming tournaments:", e.message);
      return "";
    }), "https://onepiece.limitlesstcg.com", "onepiece")],
    dragonball: () => bandai("dragonball"),
    riftbound: async () => {
      const out = [];
      for (const s of riotNext(await load3(RIOT2, get3, wait * 4)).slice(0, 6)) {
        await pause(wait);
        out.push(...riotEvents(await load3(RIOT2 + s, get3, wait * 4), RIOT2 + s));
      }
      return out;
    },
    magic: async () => {
      const y = +today2.slice(0, 4), out = [];
      for (const a of [y - 1, y, y + 1]) {
        const b = String(a + 1).slice(2), page = (dash) => load3(`${WIKI}${encodeURIComponent(`${a}${dash}${b}`)}_Premier_Play_Season`, get3, wait * 4);
        try {
          out.push(...magicEvents2(await page("\u2013").catch((e) => {
            if (e.no) return page("-");
            throw e;
          })));
        } catch (e) {
          if (!e.no) throw e;
        }
        await pause(wait);
      }
      if (tidy(out, today2).length < 3) throw new Error("hardly any dates on the page");
      return out;
    },
    lorcana: async () => lorcanaEvents(await load3(DISNEY2, get3, wait * 4))
  };
  async function bandai(g) {
    const html = await load3(BANDAI[g], get3, wait * 4), out = bandaiPeriods(html, BANDAI[g], g);
    for (const u of bandaiLinks(html, BANDAI[g]).slice(0, 16)) {
      await pause(wait);
      try {
        out.push(...bandaiEvents(await load3(u, get3, wait * 4), u, g));
      } catch (e) {
        const kept = (old.ev || []).filter((x) => x.g === g && x.u === u).map(({ k, ...x }) => x);
        out.push(...kept);
        part.add(g);
        log2(`${g}: upcoming tournaments: ${e.message}, ${kept.length} kept`);
      }
    }
    return out;
  }
  await Promise.all(games.map(async (g) => {
    if (HAND[g] && !jobs[g]) {
      all.push(...byHand(g));
      return;
    }
    if (!jobs[g]) return;
    let found = [];
    try {
      found = await jobs[g]();
    } catch (e) {
      log2(`${g}: upcoming tournaments:`, e.message);
    }
    if (tidy(found, today2).length) {
      if (!part.has(g) || !read[g]) read[g] = today2;
      all.push(...found);
    } else if (HAND[g] && !read[g]) all.push(...byHand(g));
    else all.push(...(old.ev || []).filter((x) => x.g === g).map(({ k, ...x }) => x));
  }));
  const ev = tidy(all, today2), n = {};
  for (const x of ev) n[x.g] = (n[x.g] || 0) + 1;
  log2("upcoming tournaments:", Object.entries(n).map(([g, c]) => `${g} ${c}`).join(", ") || "none");
  return { updated: today2, read, hand: Object.fromEntries(games.filter((g) => HAND[g] && !read[g]).map((g) => [g, HAND[g][0]])), ev };
}

// src/core/fairs.js
var FAIRS_CHECKED = "2026-12-29";
var ALL = ["pokemon", "magic", "yugioh", "onepiece"];
var FAIRS = [
  { k: "roma-card-show", x: 1, n: "Roma Card Show", c: "IT", p: "Roma", v: "iH Hotels Roma Z3", d: "2027-01-23", e: "2027-01-24", u: "https://www.corrierenerd.it/roma-card-show-2027/", off: 1, g: ALL, h: "10:00\u201319:00", i: ["Only cards: singles, graded cards, sealed boxes and supplies. First edition.", "Solo carte: singole, gradate, box sigillati e accessori. Prima edizione."] },
  { k: "nerd-show", n: "Nerd Show", c: "IT", p: "Bologna", d: "2027-01-23", e: "2027-01-24", u: "https://www.nerdshow.it/", g: ["onepiece"], i: ["Comics and games. One Piece Card Game tournaments were on the 2025 programme.", "Fumetti e giochi. Nel programma 2025 c'erano tornei di One Piece Card Game."] },
  { k: "cerea-comics", n: "Cerea Comics & Games", c: "IT", p: "Cerea", v: "Area Exp", d: "2027-02-13", e: "2027-02-14", u: "https://www.fieredelfumetto.it/cerea-comics-games", i: ["Comics fair with stands selling collectible cards.", "Fiera del fumetto con stand di carte collezionabili."] },
  { k: "cardfest-milano", x: 1, n: "CardFest Milano", c: "IT", p: "Milano", v: "Parco Esposizioni Novegro", d: "2027-02-19", e: "2027-02-20", u: "https://cardfest.it/", page: "https://cardfest.it/?lang=it", i: ["Only cards: over a hundred tables to buy, sell and trade, and a trade night. Private collectors can book a table.", "Solo carte: oltre cento tavoli per comprare, vendere e scambiare, pi\xF9 una serata di scambi. Anche i privati possono prenotare un tavolo."] },
  { k: "cannes-jeux", n: "Festival International des Jeux", c: "FR", p: "Cannes", d: "2027-02-26", e: "2027-02-28", u: "https://www.festivaldesjeux-cannes.com/", i: ["Big games festival, collectible cards included.", "Grande festival del gioco, carte collezionabili comprese."] },
  { k: "udine-comics", n: "Udine Comics & Games", c: "IT", p: "Udine", d: "2027-03-06", e: "2027-03-07", u: "https://www.fieredelfumetto.it/udine-comics-games", i: ["Comics fair with stands selling collectible cards.", "Fiera del fumetto con stand di carte collezionabili."] },
  { k: "lucca-collezionando", n: "Lucca Collezionando", c: "IT", p: "Lucca", d: "2027-03-13", e: "2027-03-14", u: "https://www.luccacollezionando.com/", i: ["For collectors: comics, vintage toys and eleven stands only for trading cards at the last count.", "Per collezionisti: fumetti, giocattoli d'epoca e undici stand dedicati alle carte, secondo il sito."] },
  { k: "romics-spring", n: "Romics", c: "IT", p: "Roma", v: "Fiera Roma", d: "2027-04-08", e: "2027-04-11", u: "https://www.romics.it/it", page: "https://www.romics.it/it/diventa-espositore-romics-38", g: ["pokemon", "onepiece"], i: ["Comics and games. Card game sellers take part; Pok\xE9mon and One Piece had many stands last time.", "Fumetti e giochi. Ci sono venditori di giochi di carte; l'ultima volta molti stand di Pok\xE9mon e One Piece."] },
  { k: "london-card-show-xl", x: 1, n: "London Card Show XL", c: "GB", p: "London", v: "ExCeL", d: "2027-04-16", e: "2027-04-18", u: "https://www.excel.london/visitor/whats-on/london-card-show-xl", hand: 1, i: ["Only cards: sellers, a trade area and grading companies that take cards on the spot.", "Solo carte: venditori, area scambi e aziende di gradazione che ritirano le carte sul posto."] },
  { k: "ancona-comics", n: "Ancona Comics & Games", c: "IT", p: "Ancona", v: "Mole Vanvitelliana", d: "2027-04-17", e: "2027-04-18", u: "https://www.fieredelfumetto.it/ancona-comics-games", i: ["Comics fair with stands selling collectible cards.", "Fiera del fumetto con stand di carte collezionabili."] },
  { k: "play-bologna", n: "Play \u2013 Festival del Gioco", c: "IT", p: "Bologna", d: "2027-04-23", e: "2027-04-25", u: "https://www.play-festival.it/", g: ["yugioh"], i: ["Italy's big games festival. In 2025 it had a large area for card games and hosted the Yu-Gi-Oh! Italian Open.", "Il grande festival italiano del gioco. Nel 2025 aveva una grande area per i giochi di carte e ospitava l'Italian Open di Yu-Gi-Oh!"] },
  { k: "comicon-napoli", n: "Comicon Napoli", c: "IT", p: "Napoli", v: "Mostra d'Oltremare", d: "2027-04-29", e: "2027-05-02", u: "https://napoli.comicon.it/", i: ["Pop culture festival with an area for board and card games.", "Festival di cultura pop con un'area per giochi da tavolo e di carte."] },
  { k: "milano-comics", n: "Milano Comics & Games", c: "IT", p: "Busto Arsizio", v: "Malpensa Fiere", d: "2027-05-08", e: "2027-05-09", u: "https://www.fieredelfumetto.it/milano-comics-games", i: ["Comics fair with stands selling collectible cards.", "Fiera del fumetto con stand di carte collezionabili."] },
  { k: "fantasy-basel", n: "Fantasy Basel", c: "CH", p: "Basel", d: "2027-05-15", e: "2027-05-17", u: "https://www.fantasybasel.ch/en/brettspiele-tcg-tabletop", g: ["magic"], i: ["Comic Con with its own area for trading card games.", "Comic Con con un'area apposta per i giochi di carte collezionabili."] },
  { k: "cardvention", x: 1, n: "Cardvention 6", c: "DE", p: "Karlsruhe", v: "Messe Karlsruhe", d: "2027-05-22", e: "", u: "https://gs-grading.com/pages/cardvention6", h: "10:00\u201318:00", i: ["Only cards: collectors' tables, box breaks, grading by GSG on the spot. Free trade night the evening before.", "Solo carte: tavoli di collezionisti, box break, gradazione GSG sul posto. La sera prima, scambi con ingresso gratuito."] },
  { k: "cardfest-roma", x: 1, n: "CardFest Roma", c: "IT", p: "Roma", d: "2027-05-28", e: "2027-05-29", u: "https://cardfest.it/", page: "https://cardfest.it/?lang=it", i: ["Only cards: tables to buy, sell and trade. Announced, details still to come.", "Solo carte: tavoli per comprare, vendere e scambiare. Annunciata, i dettagli devono ancora uscire."] },
  { k: "etna-comics", n: "Etna Comics", c: "IT", p: "Catania", v: "Le Ciminiere", d: "2027-06-02", e: "2027-06-06", u: "https://etnacomics.com/", hand: 1, g: ["magic"], i: ["Comics and games, with a games area. Magic had guests there in 2026.", "Fumetti e giochi, con area games. Nel 2026 c'erano ospiti dal mondo di Magic."] },
  { k: "uk-games-expo", n: "UK Games Expo", c: "GB", p: "Birmingham", v: "NEC", d: "2027-06-04", e: "2027-06-06", u: "https://www.ukgamesexpo.co.uk/", g: ["lorcana", "onepiece", "dragonball"], i: ["Big games fair. In 2026 there were Lorcana, One Piece and Dragon Ball tournaments.", "Grande fiera del gioco. Nel 2026 c'erano tornei di Lorcana, One Piece e Dragon Ball."] },
  { k: "comicon-bergamo", n: "Comicon Bergamo", c: "IT", p: "Bergamo", d: "2027-06-25", e: "2027-06-27", u: "https://bergamo.comicon.it/", page: "https://www.comicon.it/", i: ["Pop culture festival with card games. In 2026 there was a talk on grading and collecting cards.", "Festival di cultura pop con giochi di carte. Nel 2026 c'era un incontro su gradazione e collezionismo."] },
  { k: "dokomi", n: "DoKomi", c: "DE", p: "D\xFCsseldorf", d: "2027-07-09", e: "2027-07-11", u: "https://www.dokomi.de/en/", g: [...ALL, "lorcana"], i: ["Anime and Japan expo with a card game area and tournaments.", "Fiera di anime e Giappone con un'area per i giochi di carte e tornei."] },
  { k: "cardfest-napoli", x: 1, n: "CardFest Napoli", c: "IT", p: "Napoli", d: "2027-09-24", e: "2027-09-25", u: "https://cardfest.it/", page: "https://cardfest.it/?lang=it", i: ["Only cards: tables to buy, sell and trade. Announced, details still to come.", "Solo carte: tavoli per comprare, vendere e scambiare. Annunciata, i dettagli devono ancora uscire."] },
  { k: "spiel-essen", n: "SPIEL Essen", c: "DE", p: "Essen", v: "Messe Essen", d: "2027-10-21", e: "2027-10-24", u: "https://www.spiel-essen.de/en/", g: ["onepiece"], i: ["The biggest games fair. In 2026 One Piece Card Game had its own shop and demos there.", "La fiera del gioco pi\xF9 grande. Nel 2026 One Piece Card Game aveva l\xEC il suo negozio e le demo."] },
  { k: "lucca-comics", n: "Lucca Comics & Games", c: "IT", p: "Lucca", d: "2027-10-28", e: "2027-11-01", u: "https://www.luccacomicsandgames.com/", g: ["pokemon", "magic", "onepiece", "dragonball"], i: ["Italy's biggest. In 2026: Bandai tournaments (One Piece, Dragon Ball), a Pok\xE9mon hall and Magic artists.", "La pi\xF9 grande in Italia. Nel 2026: tornei Bandai (One Piece, Dragon Ball), uno spazio Pok\xE9mon e artisti di Magic."] },
  { k: "collect-it", x: 1, n: "Collect IT", c: "IT", p: "Milano", d: "", e: "", u: "https://www.instagram.com/collectit.cardshow/", i: ["Only cards. In 2026 it was in Rome in May and in Milan in September.", "Solo carte. Nel 2026 era a Roma a maggio e a Milano a settembre."] }
];
var OWN = Object.fromEntries(FAIRS.map((f) => [f.k, f]));
var TOWN = { milan: "milano", rome: "roma", naples: "napoli", turin: "torino", florence: "firenze", venice: "venezia", londra: "london", cologne: "koln", munich: "munchen", basle: "basel", basilea: "basel", colonia: "koln", francoforte: "frankfurt", "frankfurt am main": "frankfurt" };
var town = (s) => {
  const x = String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
  return TOWN[x] || x;
};

// robot/fairs.js
var UA4 = { "User-Agent": "sleeved-price-robot/1.0 (personal collection tracker)" };
var DAY = 864e5;
var EVERY = 3;
var MONTHS3 = ["jan|gen|ene", "feb|fev|f\xE9v", "mar|m\xE4r|maer", "apr|avr|abr", "may|mai|mag", "jun|giu|juin", "jul|lug|juil", "aug|ago|ao\xFB|aou", "sep|set", "oct|ott|okt", "nov", "dec|dic|dez|d\xE9c"].map((x) => new RegExp(`^(?:${x})`, "i"));
var MON = "(jan|gen|ene|feb|fev|f\xE9v|mar|m\xE4r|maer|apr|avr|abr|may|mai|mag|jun|giu|juin|jul|lug|juil|aug|ago|ao\xFB|aou|sep|set|oct|ott|okt|nov|dec|dic|dez|d\xE9c)[a-z\xE0-\xFF]*";
var month = (s) => MONTHS3.findIndex((re) => re.test(s));
var iso2 = (y, m, d) => {
  const x = new Date(Date.UTC(y, m, d));
  return m >= 0 && x.getUTCMonth() === m && x.getUTCDate() === d ? x.toISOString().slice(0, 10) : "";
};
var WEEKDAYS = /(?<![\p{L}])(?:luned[iì]|marted[iì]|mercoled[iì]|gioved[iì]|venerd[iì]|sabato|domenica|monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|wed|thu|fri|sat|sun|montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag|sa|so|fr|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)\.?,?(?![\p{L}])/giu;
function spans(text2) {
  const s = plain4(text2).replace(WEEKDAYS, " ").replace(/(\d)\s*[°º]/g, "$1").replace(/(\d)(?:st|nd|rd|th)\b/gi, "$1").replace(/[‐-―−~/&]/g, "-").replace(/(?<=[\p{L}\d.\s])\s(?:e|al|all'|au|to|bis|und|and|et|a|until)\s+(?=\d)/giu, " - ").replace(/\s+/g, " "), out = [];
  const add = (y, m1, d1, m2, d2) => {
    const e = iso2(y, m2, d2), d = iso2(m1 > m2 ? y - 1 : y, m1, d1);
    if (d && e && e >= d && Date.parse(e) - Date.parse(d) < 11 * DAY) out.push([d, e === d ? "" : e]);
  };
  for (const m of s.matchAll(new RegExp(`(?<![\\d.])(\\d{1,2})\\.?\\s*(?:${MON}\\.?\\s*)?-\\s*(?:\\d{1,2}\\s*-\\s*)?(\\d{1,2})\\.?\\s*${MON}\\.?,?\\s*(20\\d\\d)`, "gi"))) add(+m[5], month(m[2] || m[4]), +m[1], month(m[4]), +m[3]);
  for (const m of s.matchAll(new RegExp(`\\b${MON}\\.?\\s*(\\d{1,2})\\s*-\\s*(?:${MON}\\.?\\s*)?(\\d{1,2}),?\\s*(20\\d\\d)`, "gi"))) add(+m[5], month(m[1]), +m[2], month(m[3] || m[1]), +m[4]);
  for (const m of s.matchAll(/(?<![\d.])(\d{1,2})\.\s*(?:(\d{1,2})\.\s*)?-\s*(\d{1,2})\.\s?(\d{1,2})\.\s?(20\d\d)/g)) add(+m[5], +(m[2] || m[4]) - 1, +m[1], +m[4] - 1, +m[3]);
  for (const m of s.matchAll(new RegExp(`(?<![\\d.-])(?<!-\\s)(\\d{1,2})\\.?\\s*${MON}\\.?,?\\s*(20\\d\\d)`, "gi"))) add(+m[3], month(m[2]), +m[1], month(m[2]), +m[1]);
  for (const m of s.matchAll(new RegExp(`(20\\d\\d)\\s+(\\d{1,2})\\s+${MON}\\s*(\\d{1,2})\\s+${MON}`, "gi"))) add(+m[1], month(m[3]), +m[2], month(m[5]), +m[4]);
  return out;
}
var long = (d, e) => (e ? (Date.parse(e) - Date.parse(d)) / DAY : 0) + 1;
var dayOfYear = (d) => (Date.parse(d) - Date.UTC(+d.slice(0, 4), 0, 1)) / DAY;
function daysOf(fair2, text2, today2) {
  if (!fair2.d) return null;
  const fits4 = (x) => {
    const gap = Math.abs(dayOfYear(x[0]) - dayOfYear(fair2.d));
    return (x[1] || x[0]) >= today2 && Date.parse(x[0]) - Date.parse(today2) < 550 * DAY && Math.abs(long(...x) - long(fair2.d, fair2.e)) <= 1 && long(fair2.d, fair2.e) === 1 === (long(...x) === 1) && Math.min(gap, 365 - gap) <= 45;
  };
  const n = /* @__PURE__ */ new Map();
  for (const x of spans(text2).filter(fits4)) {
    const k = x.join("|");
    n.set(k, (n.get(k) || 0) + 1);
  }
  if (n.has(`${fair2.d}|${fair2.e || ""}`)) return [fair2.d, fair2.e || ""];
  const best = [...n].sort((a, b) => a[0].slice(0, 4) - b[0].slice(0, 4) || b[1] - a[1])[0];
  return best ? best[0].split("|") : null;
}
var CARDS = /\btcg\b|trading.?card|card.?(?:show|fest|vention|mad|con\b)|sammelkarten|kartenmesse|pok[eé]mon.?karten/i;
var GAME = { pokemon: /pok[eé]mon/i, magic: /magic/i, yugioh: /yu-?gi/i, onepiece: /one piece/i, lorcana: /lorcana/i, dragonball: /dragon ?ball/i, riftbound: /riftbound/i };
var LIST = "https://retrofinder.de/api/events";
var web = (u) => /^https:\/\/[^\s"'<>]+$/.test(u || "") ? u : "";
function showOf(x) {
  const about = `${x.titel} ${x.beschreibung || ""}`, day2 = (s) => String(s || "").slice(0, 10), hour = (s) => String(s || "").slice(11, 16), d = day2(x.start_at), e = day2(x.end_at), l = x.location || {};
  if (!x.slug || !/^\d{4}-\d\d-\d\d$/.test(d)) return null;
  return {
    k: `r-${x.slug}`,
    x: 1,
    n: plain4(x.titel).replace(/\s+[–-]\s+(?:Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember)\s+20\d\d$/, "").replace(/\s+[–-]\s+(?=[^–-]+$)/, " ").slice(0, 70),
    c: l.land || "DE",
    p: plain4(l.stadt || x.stadt || "").replace(/ am Main$/, ""),
    v: plain4(l.name || x.location_name || ""),
    d,
    e: e > d ? e : "",
    u: web(x.quelle_url) || web((x.veranstalter || {}).webseite) || `https://retrofinder.de/event/${x.slug}/`,
    g: Object.keys(GAME).filter((g) => GAME[g].test(about)),
    h: hour(x.start_at) && hour(x.end_at) ? `${hour(x.start_at)}\u2013${hour(x.end_at)}` : "",
    ...+x.eintritt_eur > 0 ? { eur: +x.eintritt_eur } : {},
    by: "retrofinder"
  };
}
async function findFairs({ before: before2, today: today2, get: get3 = fetch, log: log2 = console.log, wait = 400 }) {
  const old = before2("fairs.json") || { ev: [], read: {}, tried: {} }, was = Object.fromEntries((old.ev || []).map((x) => [x.k, x])), read = { ...old.read || {} }, tried = { ...old.tried || {} };
  if (old.updated === today2) return old;
  const load4 = async (u, json) => {
    const r = await get3(u, { headers: UA4, signal: AbortSignal.timeout(2e4) });
    if (!r.ok) throw new Error(`${r.status} for ${u}`);
    return json ? r.json() : r.text();
  };
  const pages2 = /* @__PURE__ */ new Map(), silent = [], due = (k) => !tried[k] || Date.parse(today2) - Date.parse(tried[k]) >= EVERY * DAY;
  const sites = /* @__PURE__ */ new Map();
  for (const f of FAIRS) {
    const u = f.page || f.u;
    if (f.d && !f.off && !f.hand && due(f.k)) {
      const h = new URL(u).host;
      sites.set(h, /* @__PURE__ */ new Set([...sites.get(h) || [], u]));
    }
  }
  await Promise.all([...sites.values()].map(async (us) => {
    for (const u of us) {
      try {
        pages2.set(u, await load4(u));
      } catch (e) {
        log2("fairs:", e.message);
      }
      await pause(wait);
    }
  }));
  const own = FAIRS.map((f) => {
    const html = pages2.get(f.page || f.u), kept = was[f.k];
    let { d, e } = f;
    if (kept && kept.d && read[f.k] && read[f.k] >= FAIRS_CHECKED) ({ d, e } = kept);
    if (html) {
      tried[f.k] = today2;
      const x = daysOf({ ...f, d, e }, html, today2);
      if (x) {
        [d, e] = x;
        read[f.k] = today2;
      } else silent.push(f.k);
    }
    const { page, off, hand, i, ...rest } = f;
    return { ...rest, d, e: e || "" };
  });
  let shows;
  try {
    const all = await load4(LIST, true), next = (Array.isArray(all) ? all : []).filter((x) => x && x.status !== "abgesagt" && String(x.end_at || x.start_at).slice(0, 10) >= today2 && CARDS.test(`${x.titel} ${x.reihe_name || ""} ${x.veranstalter_name || ""}`));
    if (!Array.isArray(all) || !all.length) throw new Error("the list of card shows is empty");
    shows = [];
    for (const x of next.slice(0, 40)) {
      await pause(wait);
      shows.push(showOf(await load4(`${LIST}/${encodeURIComponent(x.slug)}`, true).catch(() => x)));
    }
    shows = shows.filter(Boolean);
  } catch (e) {
    log2("fairs:", e.message);
    shows = (old.ev || []).filter((x) => x.by === "retrofinder" && (x.e || x.d) >= today2);
  }
  shows = shows.filter((x) => !own.some((f) => f.d && f.d <= (x.e || x.d) && (f.e || f.d) >= x.d && town(f.p) === town(x.p) && f.x));
  log2(`fairs: ${own.length} known, ${pages2.size} pages read, ${shows.length} card shows from the open list${silent.length ? `, no days found for ${silent.join(", ")}` : ""}`);
  return { updated: today2, read, tried, ev: [...own, ...shows] };
}

// robot/graders.js
import fs14 from "node:fs";
import path14 from "node:path";

// src/core/graders.js
var RATES = { EUR: 1, USD: 1 / 1.0677, GBP: 1 / 0.83538 };
var COMPANIES2 = [
  {
    id: "PSA",
    sale: 5416,
    at: "DE",
    city: ["Frankfurt", "Francoforte"],
    cur: "EUR",
    seen: 0,
    url: "https://www.psacard.com/services/tradingcardgrading",
    ask: null,
    back: () => null,
    tiers: [["Value", 39.99, 90, 100, 450, 1], ["Standard", 59.99, 70, 80, 900, 1], ["Priority", 79.99, 50, 60, 1300, 1], ["Express", 199, 25, 30, 2500, 1], ["Super Express", 349, 25, 30, 5e3, 1], ["Premier", 599, 25, 30, 1e4, 1]],
    best: ["Easiest to sell again", "La pi\xF9 facile da rivendere"],
    good: [["The best known: most buyers, and the price others are measured by", "La pi\xF9 conosciuta: pi\xF9 compratori, ed \xE8 il prezzo con cui si confrontano le altre"], ["Grades in Frankfurt since September 2026: no customs", "Da settembre 2026 grada a Francoforte: niente dogana"]],
    bad: [["Slow and dear", "Lenta e cara"], ["Reviews complain about long waits and support that does not answer", "Nelle recensioni ci si lamenta di attese lunghe e di un'assistenza che non risponde"], ["No separate grades for corners, edges, surface and centering", "Nessun voto separato per angoli, bordi, superficie e centratura"]],
    rules: [["Soft sleeve and semi-rigid holder. No toploaders", "Bustina morbida e custodia semirigida. Niente toploader"], ["If the graded card is worth more than the level allows, you pay the difference", "Se la carta gradata vale pi\xF9 del limite del livello, paghi la differenza"], ["Does not take English Mega Hyper Rare Pok\xE9mon cards", "Non accetta le Mega Hyper Rare Pok\xE9mon in inglese"], ["For a 10: about 55/45 on the front, 75/25 on the back", "Per un 10: circa 55/45 sul fronte, 75/25 sul retro"]]
  },
  {
    id: "CGC",
    sale: 845,
    at: "DE",
    city: ["Munich", "Monaco"],
    cur: "EUR",
    seen: 1,
    url: "https://www.cgccards.com/submit/services-fees/cgc-grading/",
    ask: [0.8, 89],
    back: (n) => n <= 5 ? 38.08 : 41.65,
    tiers: [["Bulk", 20.23, 85, 85, 500, 25], ["Economy", 22.61, 45, 50, 1e3, 1], ["Standard", 61.88, 10, 50, 3e3, 1], ["Express", 113.05, 5, 50, 1e4, 1]],
    best: ["Known everywhere, for less than PSA", "Conosciuta ovunque, a meno di PSA"],
    good: [["Grades in Munich, every language, VAT included", "Grada a Monaco, tutte le lingue, IVA inclusa"], ["Has half grades and two kinds of 10 (Pristine is the rarer one)", "Ha i mezzi voti e due tipi di 10 (Pristine \xE8 il pi\xF9 raro)"]],
    bad: [["Sending back costs about 38 \u20AC even for one card: worth it from about ten", "La rispedizione costa circa 38 \u20AC anche per una carta: conviene da una decina in su"], ["A 10 is asked for less than a PSA 10", "Un 10 \xE8 in vendita a meno di un PSA 10"]],
    rules: [["Soft sleeve and semi-rigid holder", "Bustina morbida e custodia semirigida"], ['Mega Hyper Rare Pok\xE9mon cards only get "Authentic", without a grade', 'Le Mega Hyper Rare Pok\xE9mon ricevono solo "Authentic", senza voto'], ["Pristine 10 wants 50/50, Gem Mint 10 about 55/45", "Il Pristine 10 vuole 50/50, il Gem Mint 10 circa 55/45"]]
  },
  {
    id: "BGS",
    sale: 3522,
    name: "Beckett (BGS)",
    at: "DE",
    city: ["Lage", "Lage"],
    cur: "EUR",
    seen: 0,
    url: "https://www.beckett.com/grading",
    ask: [1.23, 92],
    back: () => null,
    tiers: [["Base", 22.95, 75, 120, 0, 1, "p"], ["Express", 89.95, 15, 15, 0, 1]],
    best: ["For a card that looks perfect", "Per una carta che sembra perfetta"],
    good: [["Four separate grades on the label", "Quattro voti separati sull'etichetta"], ["The Black Label (four times 10) is worth more than any other 10", "La Black Label (quattro volte 10) vale pi\xF9 di ogni altro 10"]],
    bad: [["The cheap level is often closed: check before you pack", "Il livello economico \xE8 spesso chiuso: controlla prima di imballare"], ["A 9.5 usually sells for less than a PSA 10", "Un 9.5 di solito si vende a meno di un PSA 10"], ["Reviews complain about long waits", "Nelle recensioni ci si lamenta delle attese lunghe"]],
    rules: [["Soft sleeve and semi-rigid holder", "Bustina morbida e custodia semirigida"], ["For a 10: 50/50 on the front, 60/40 on the back", "Per un 10: 50/50 sul fronte, 60/40 sul retro"]]
  },
  {
    id: "GRAAD",
    sale: 2139,
    at: "IT",
    city: ["Milan", "Milano"],
    cur: "EUR",
    seen: 1,
    url: "https://www.graad.eu/en/services-and-prices/graad-standard",
    ask: [0.71, 273],
    back: () => null,
    tiers: [["15 days", 20, 15, 15, 0, 1], ["15 days, 10+", 18, 15, 15, 0, 10], ["15 days, 31+", 16.81, 15, 15, 0, 31], ["10 days", 25, 10, 10, 0, 1], ["5 days", 32, 5, 5, 0, 1], ["1 day", 42, 1, 1, 0, 1], ["Same day", 54, 0, 0, 0, 1]],
    best: ["Fast, in Italy, one price whatever the card is worth", "Veloce, in Italia, un prezzo unico qualunque sia il valore"],
    good: [["Weeks instead of months", "Settimane invece di mesi"], ["The best known Italian one: many on sale at Italian sellers", "La pi\xF9 conosciuta tra le italiane: molte in vendita dai venditori italiani"], ["Free return in Italy above 200 \u20AC", "Rispedizione gratuita in Italia sopra i 200 \u20AC"]],
    bad: [["Little known outside Italy", "Poco conosciuta fuori dall'Italia"], ["A 10 is asked for clearly less than a PSA 10", "Un 10 \xE8 in vendita a molto meno di un PSA 10"]],
    rules: [["Takes toploaders and gives your sleeves back", "Accetta i toploader e ti restituisce le bustine"], ["Separate grades only in your account, not on the label", "Voti separati solo nella tua area, non sull'etichetta"]]
  },
  {
    id: "AiGrading",
    sale: 785,
    at: "IT",
    city: ["Padua", "Padova"],
    cur: "EUR",
    seen: 0,
    url: "https://aigrading.com/",
    ask: [0.88, 106],
    back: () => null,
    tiers: [["Basic", 20, 20, 60, 0, 1], ["Smart", 22, 20, 60, 0, 1], ["Fast / Pro", 45, 5, 5, 0, 1]],
    best: ["Hand it in at a shop in Italy", "Si consegna in negozio, in Italia"],
    good: [["Many shops in Italy take your cards", "Molti negozi in Italia ritirano le carte"], ["A chip in the label shows the certificate on the phone", "Un chip nell'etichetta mostra il certificato sul telefono"]],
    bad: [["Can take from a few weeks to three months", "Pu\xF2 metterci da poche settimane a tre mesi"], ["Little known abroad", "Poco conosciuta all'estero"]],
    rules: [["Cardboard box only: a padded envelope cancels the order", "Solo scatola di cartone: con una busta imbottita l'ordine viene annullato"], ["Its shipping protection is not an insurance", "La sua protezione della spedizione non \xE8 un'assicurazione"]]
  },
  {
    id: "Vertex",
    sale: 0,
    at: "IT",
    city: ["Trieste", "Trieste"],
    cur: "EUR",
    seen: 1,
    url: "https://vertexgrading.com/",
    ask: null,
    back: () => null,
    tiers: [["Grading", 18, 10, 20, 0, 1]],
    best: ["Cheap, with four separate grades", "Economica, con quattro voti separati"],
    good: [["A code on the label shows every flaw it found", "Un codice sull'etichetta mostra ogni difetto trovato"], ["Label that continues the picture of the card", "Etichetta che continua il disegno della carta"]],
    bad: [["Very new: hardly any on sale, so hard to say what they sell for", "Molto recente: quasi nessuna in vendita, difficile dire a quanto si vendono"]],
    rules: [["Takes toploaders", "Accetta i toploader"], ["Its best 10 (Pristine-V) wants 51/49 on the front", "Il suo 10 migliore (Pristine-V) vuole 51/49 sul fronte"]]
  },
  {
    id: "AP Grading",
    sale: 11,
    at: "DE",
    city: null,
    cur: "EUR",
    seen: 1,
    url: "https://www.apgrading.net/",
    ask: null,
    back: (n) => n * 19.9 >= 79 ? 0 : 15.99,
    tiers: [["Standard", 19.9, 3, 5, 0, 1]],
    best: ["The quickest at a normal price", "La pi\xF9 rapida a un prezzo normale"],
    good: [["About a week, one price for every card", "Circa una settimana, un prezzo unico per ogni carta"], ["Insured return is free from four cards", "Rispedizione assicurata gratuita da quattro carte"]],
    bad: [["Small: few on sale, so few buyers look for it", "Piccola: poche in vendita, quindi pochi la cercano"]],
    rules: [["Soft sleeve and semi-rigid holder", "Bustina morbida e custodia semirigida"]]
  },
  {
    id: "CCC",
    sale: 5,
    at: "FR",
    city: ["Paris", "Parigi"],
    cur: "EUR",
    seen: 1,
    url: "https://cccgrading.com/en/prices",
    ask: null,
    back: () => null,
    tiers: [["Up to 50 \u20AC", 20, 20, 25, 50, 1], ["Up to 100 \u20AC", 23, 20, 25, 100, 1], ["Up to 500 \u20AC", 27, 20, 25, 500, 1], ["Above 500 \u20AC", 31, 20, 25, 0, 1], ["Express, up to 50 \u20AC", 25, 10, 10, 50, 1], ["Express, up to 100 \u20AC", 28, 10, 10, 100, 1], ["Express, up to 500 \u20AC", 32, 10, 10, 500, 1], ["Express, above 500 \u20AC", 36, 10, 10, 0, 1]],
    best: ["Explains the grade in detail", "Spiega il voto nei dettagli"],
    good: [["A full report on why the card got its grade (free above 100 \u20AC)", "Un rapporto completo sul perch\xE9 del voto (gratis sopra i 100 \u20AC)"], ["Puts cards from other companies into its own case for 20 \u20AC", "Trasferisce nella sua custodia le carte di altre aziende per 20 \u20AC"]],
    bad: [["Mostly known in France", "Conosciuta soprattutto in Francia"], ["When it is full, only the express level can be ordered", "Quando \xE8 piena si pu\xF2 ordinare solo il livello express"]],
    rules: [["The price goes by the value you declare", "Il prezzo dipende dal valore che dichiari"], ["Insurance is extra: 2% of the value", "L'assicurazione \xE8 a parte: 2% del valore"]]
  },
  {
    id: "PCA",
    sale: 23,
    at: "FR",
    city: ["Paris", "Parigi"],
    cur: "EUR",
    seen: 0,
    url: "https://www.pcagrade.com/",
    ask: null,
    back: () => null,
    tiers: [["Standard", 19.9, 10, 20, 0, 1]],
    best: ["The best known French one", "La pi\xF9 conosciuta tra le francesi"],
    good: [["Two to four weeks, no customs", "Da due a quattro settimane, niente dogana"], ["Has a 9.5 and a 10+", "Ha il 9.5 e il 10+"]],
    bad: [["Few on sale outside France", "Poche in vendita fuori dalla Francia"]],
    rules: [["Its own price list could not be read: check it before you send", "Il suo listino non si \xE8 potuto leggere: controllalo prima di spedire"]]
  },
  {
    id: "ACE",
    sale: 26,
    at: "GB",
    city: null,
    cur: "GBP",
    seen: 1,
    url: "https://acegrading.com/pricing",
    ask: null,
    back: () => null,
    tiers: [["Core", 12, 75, 75, 0, 1, "m"], ["Value", 14, 60, 60, 0, 1, "m"], ["Basic", 18, 30, 30, 0, 1], ["Standard", 22, 15, 15, 0, 1], ["Premier", 28, 10, 10, 0, 1], ["Ultra", 50, 5, 5, 0, 1], ["Luxury", 100, 2, 2, 0, 1]],
    best: ["Coloured labels, liked in Britain", "Etichette colorate, apprezzata nel Regno Unito"],
    good: [["About 4.5 out of 5 on Trustpilot from 1,350 reviews: quick, and tells you where your cards are", "Circa 4,5 su 5 su Trustpilot con 1.350 recensioni: rapida, e dice a che punto sono le carte"], ["Labels made to match the card", "Etichette abbinate alla carta"]],
    bad: [["Outside the EU: customs papers both ways, and tax when they come back", "Fuori dall'UE: documenti doganali all'andata e al ritorno, e tasse al rientro"], ["The bad reviews are about delays", "Le recensioni negative parlano di ritardi"]],
    rules: [["The two cheapest levels are for members", "I due livelli pi\xF9 economici sono per gli iscritti"]]
  },
  {
    id: "TAG",
    sale: 6,
    at: "US",
    city: null,
    cur: "USD",
    seen: 0,
    url: "https://taggrading.com/pages/pricing",
    ask: null,
    back: () => null,
    tiers: [["Value", 29.95, 90, 90, 0, 10], ["Base", 34.95, 60, 60, 0, 1], ["Standard", 49.95, 45, 45, 0, 1], ["Priority", 63.95, 30, 30, 0, 1], ["Express", 149.95, 10, 10, 0, 1], ["Premier", 299.95, 3, 5, 0, 1]],
    best: ["Measured by machine, with a full report", "Misurata da una macchina, con rapporto completo"],
    good: [["A score up to 1000 and pictures of every flaw", "Un punteggio fino a 1000 e le foto di ogni difetto"], ["Never charges more because a card is worth more", "Non fa mai pagare di pi\xF9 perch\xE9 la carta vale di pi\xF9"]],
    bad: [["In America: customs, tax and dear shipping", "In America: dogana, tasse e spedizione cara"], ["Levels sell out for months", "I livelli restano esauriti per mesi"], ["Fewer buyers than PSA", "Meno compratori di PSA"]],
    rules: [["No Yu-Gi-Oh! and nothing from before 1989", "Niente Yu-Gi-Oh! e niente di prima del 1989"]]
  },
  {
    id: "SGC",
    sale: 5,
    at: "US",
    city: null,
    cur: "USD",
    seen: 0,
    url: "https://www.gosgc.com/",
    ask: null,
    back: () => null,
    tiers: [["Standard", 50, 40, 40, 1500, 1], ["Standard, up to $3,500", 85, 40, 40, 3500, 1], ["Expedited", 150, 2, 3, 3500, 1], ["Expedited, up to $7,500", 250, 2, 3, 7500, 1]],
    best: ["For old cards and sports cards", "Per carte vecchie e carte sportive"],
    good: [["Two or three days if you pay for it", "Due o tre giorni, se li paghi"], ["Black frame that suits old cards", "Cornice nera che sta bene sulle carte vecchie"]],
    bad: [["In America: customs, tax and dear shipping", "In America: dogana, tasse e spedizione cara"], ["Rarely used for card games in Europe", "Poco usata in Europa per i giochi di carte"]],
    rules: [["Soft sleeve and semi-rigid holder", "Bustina morbida e custodia semirigida"]]
  }
];
var WRITTEN = COMPANIES2.map((c) => ({ sale: c.sale, ask: c.ask, tiers: c.tiers.map((x) => [...x]) }));
var RATED = { ...RATES };

// robot/graders.js
var UA5 = { "User-Agent": "sleeved-price-robot/1.0 (personal collection tracker)", Accept: "text/html,application/xml" };
var ECB = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml";
var PAGES2 = {
  CGC: "https://www.cgccards.de/submit/services-fees/cgc-grading/",
  ACE: "https://acegrading.com/pricing",
  GRAAD: "https://www.graad.eu/en/services-and-prices/graad-standard",
  CCC: "https://cccgrading.com/en/prices",
  Vertex: "https://vertexgrading.com/",
  PSA: "https://slabbed.eu/grading/prices"
};
var amount = (s) => {
  const x = String(s).replace(/[^\d.,]/g, "").replace(/[.,]$/, ""), m = /^(.*)[.,](\d{2})$/.exec(x);
  return m ? +`${m[1].replace(/[.,]/g, "")}.${m[2]}` : +x.replace(/[.,]/g, "");
};
var flat = (html) => linesOf(html).join(" ").replace(/\s+/g, " ");
var cents = (n) => Math.round(n * 100) / 100;
var READ = {
  CGC(html) {
    const s = flat(html), out = {}, tiers = COMPANIES2.find((c) => c.id === "CGC").tiers;
    for (const k of ["Bulk", "Economy", "Standard", "Express"]) {
      const m = new RegExp(`\\b${k}\\b(?:(?!Durchlaufzeit).)*?Max\\. Wert pro Karte \\(EUR\\) ([\\d.,]+) ?\u20AC Geb\xFChr pro Karte \\(EUR; inkl\\. MwSt\\) ([\\d.,]+) ?\u20AC.*?Durchlaufzeit \\(Arbeitstage\\) (\\d+) Tage`).exec(s);
      if (m) out[k] = [amount(m[2]), Math.min(tiers.find((x) => x[0] === k)[2], +m[3]), +m[3], amount(m[1])];
    }
    return out;
  },
  ACE(html) {
    const s = flat(html), out = {};
    for (const k of ["Core", "Value", "Basic", "Standard", "Premier", "Ultra", "Luxury"]) {
      const m = new RegExp(`\\b${k} (?:(?!\xA3).){5,90}\xA3 ?([\\d.,]+)(?:(?!\xA3).){0,40}?(\\d+) days`).exec(s);
      if (m) out[k] = [amount(m[1]), +m[2], +m[2]];
    }
    return out;
  },
  GRAAD(html) {
    const all = flat(html), s = all.slice(Math.max(0, all.search(/Standard Grading QNT/))).split(/\bComics\b/)[0], row = (a) => {
      const m = new RegExp(`${a} ((?:[\\d.,]+ ?\u20AC ?){5})`).exec(s);
      return m ? m[1].split("\u20AC").map(amount).slice(0, 5) : [];
    };
    const one = row("1 - 9"), ten = row("10 - 30"), many = row("31 - \u221E"), out = {};
    if (!/15 (?:working |business )?days.*10 (?:working |business )?days.*5 (?:working |business )?days.*same day/i.test(s)) return {};
    [["15 days", one[0]], ["15 days, 10+", ten[0]], ["15 days, 31+", many[0]], ["10 days", one[1]], ["5 days", one[2]], ["1 day", one[3]], ["Same day", one[4]]].forEach(([k, n]) => {
      if (n) out[k] = [n];
    });
    return out;
  },
  CCC(html) {
    const s = flat(html), out = {}, base = {}, plus = /Express Processing in 10 business days \+ ?([\d.,]+) ?(?:€|&euro;)/.exec(s);
    for (const [k, a] of [["p to 50 \u20AC", "1 to 50\u20AC"], ["p to 100 \u20AC", "51 to 100\u20AC"], ["p to 500 \u20AC", "101 to 500\u20AC"], ["bove 500 \u20AC", "501\u20AC and more"]]) {
      const m = new RegExp(`${a}.*?([\\d.,]+) ?\u20AC ?/ Card`).exec(s);
      if (m) base[k] = amount(m[1]);
    }
    for (const [k, n] of Object.entries(base)) {
      const b = k[0] === "p";
      out[(b ? "U" : "A") + k] = [n];
      if (plus) out[`Express, ${b ? "u" : "a"}${k}`] = [cents(n + amount(plus[1]))];
    }
    return out;
  },
  Vertex(html) {
    const m = /costa ([\d.,]+) ?€ per carta/i.exec(flat(html));
    return m ? { Grading: [amount(m[1])] } : {};
  },
  // A shop that adds 5% to PSA's own list.
  PSA(html) {
    const s = flat(html), out = {};
    for (const k of ["Value", "Standard", "Priority", "Express", "Super Express", "Premier"]) {
      const m = new RegExp(`\\bPSA ${k} (\\d+)-(\\d+) business days \u20AC([\\d.,]+)`).exec(s);
      if (m) out[k] = [cents(amount(m[3]) / 1.05), +m[1], +m[2]];
    }
    return out;
  }
};
function checked(id, got, was = {}) {
  const c = COMPANIES2.find((x) => x.id === id), ok = {}, moves = [];
  for (const [k, x] of Object.entries(got)) {
    const tier = c.tiers.find((y) => y[0] === k), old = was[k] && was[k][0] || tier && tier[1];
    if (!tier || !(x[0] >= old / 2 && x[0] <= old * 2)) continue;
    const days = x.slice(1, 3).every((d) => Number.isInteger(d) && d >= 0 && d <= 400);
    ok[k] = days ? x : [x[0]];
    moves.push(x[0] / old);
  }
  const n = Object.keys(ok).length;
  if (n * 3 < c.tiers.length * 2) return null;
  if (id === "PSA" && n > 2 && Math.abs(moves[0] - 1) > 4e-3 && moves.every((m) => Math.abs(m - moves[0]) < 4e-3)) return null;
  return ok;
}
async function findGraders({ before: before2, today: today2, get: get3 = fetch, log: log2 = console.log }) {
  const old = before2("graders.json") || {}, out = { ...old, updated: today2, c: { ...old.c || {} } };
  if (old.updated === today2 && old.done) return old;
  const load4 = async (u) => {
    const r = await get3(u, { headers: UA5, signal: AbortSignal.timeout(3e4) });
    if (!r.ok) throw new Error(String(r.status));
    return r.text();
  };
  const texts = /* @__PURE__ */ new Map(), missed2 = [];
  await Promise.all([ECB, ...new Set(Object.values(PAGES2))].map(async (u) => {
    try {
      texts.set(u, await load4(u));
    } catch (e) {
      log2(`grading: ${new URL(u).host}: ${e.message}`);
    }
  }));
  const x = texts.get(ECB) || "", rate = (k) => +(new RegExp(`currency='${k}' rate='([\\d.]+)'`).exec(x) || [])[1], usd = rate("USD"), gbp = rate("GBP");
  if (usd > 0.5 && usd < 2.5 && gbp > 0.4 && gbp < 1.6) {
    out.rates = { USD: usd, GBP: gbp };
    out.rateDay = (/time='([\d-]+)'/.exec(x) || [])[1] || today2;
  }
  for (const [id, u] of Object.entries(PAGES2)) {
    let t2 = null;
    try {
      t2 = texts.has(u) ? checked(id, READ[id](texts.get(u)), ((old.c || {})[id] || {}).t) : null;
    } catch (e) {
      log2(`grading: ${id}: ${e.message}`);
    }
    if (t2) out.c[id] = { at: today2, t: t2 };
    else missed2.push(id);
  }
  out.done = missed2.length ? 0 : 1;
  log2(`grading companies: ${Object.keys(PAGES2).length - missed2.length} read${missed2.length ? `, as before: ${missed2.join(", ")}` : ""}, 1 \u20AC = ${out.rates ? `${out.rates.USD} $` : "as before"}`);
  return out;
}
function market(files) {
  const sale = {}, ratio = {};
  for (const f of files) for (const { l } of Object.values(f && f.cards || {})) {
    const tens = /* @__PURE__ */ new Map();
    for (const [co, grade, lang2, foil, price2, copies] of l) {
      sale[co] = (sale[co] || 0) + copies;
      if (/^10\b/.test(String(grade)) && price2 > 0) {
        const k = `${lang2}|${foil}`, m = tens.get(k) || tens.set(k, {}).get(k);
        m[co] = Math.min(m[co] || Infinity, price2);
      }
    }
    for (const m of tens.values()) if (m.PSA) {
      for (const [co, p] of Object.entries(m)) if (co !== "PSA") (ratio[co] ||= []).push(p / m.PSA);
    }
  }
  const ask = {};
  for (const [co, r] of Object.entries(ratio)) if (r.length >= 40) {
    r.sort((a, b) => a - b);
    ask[co] = [cents(r[Math.floor(r.length / 2)]), r.length];
  }
  return { sale, ask };
}
function saveGraders(list2, { out, games = [], log: log2 = console.log }) {
  if (!list2) return;
  const files = games.map((g) => {
    try {
      return JSON.parse(fs14.readFileSync(path14.join(out, `graded-${g}.json`), "utf8"));
    } catch {
      return null;
    }
  }).filter(Boolean);
  const m = files.length ? market(files) : null;
  if (m && (m.sale.PSA || 0) > 500) {
    list2.sale = m.sale;
    list2.ask = m.ask;
    log2(`grading: ${Object.entries(m.ask).map(([k, [r, n]]) => `${k} ${r} (${n})`).join(", ") || "no comparison"}, ${m.sale.PSA} PSA on sale`);
  }
  fs14.writeFileSync(path14.join(out, "graders.json"), JSON.stringify(list2));
}

// robot/keep.js
import fs15 from "node:fs";
import path15 from "node:path";
var MAPS = ["exp", "expLang", "expCode", "expTotal", "expDate", "expIt"];
function keepGame(game, before2, catalogs, log2) {
  const old = before2(`catalog-${game}.json`);
  if (!old || !Array.isArray(old.rows) || !old.rows.length) return null;
  catalogs.set(game, { game, rows: old.rows, exp: old.exp || {}, expLang: old.expLang || {}, expIt: old.expIt || {}, cats: old.cats || {}, like: old.like || {} });
  log2(`${game}: list of ${old.rows.length} products kept from ${old.updated}`);
  return old;
}
function keepKind(kind, old, guide) {
  return (old && old.rows || []).filter((r) => !!r[3] === !!kind).map((r) => {
    const g = guide.get(r[0]), x = [...r];
    if (g) {
      x[4] = g.trend ?? g.avg7 ?? g.trendF ?? g.avg7F ?? null;
      x[5] = g.low ?? g.lowF ?? null;
      x[6] = g.trendF ?? null;
    }
    return x;
  });
}
function keepDetails({ rows: rows2, maps }, old) {
  const was = new Map((old && old.rows || []).map((r) => [r[0], r])), n = { pictures: 0, numbers: 0, sets: 0 };
  for (const r of rows2) {
    const o = was.get(r[0]);
    if (!o) continue;
    if (!r[7] && o[7]) {
      r[7] = o[7];
      n.pictures++;
    }
    if (o[1] !== r[1] && /\(#/.test(o[1]) && !/\(#/.test(r[1]) && o[1].replace(/\s*\(#[^)]*\)/, "") === r[1]) {
      r[1] = o[1];
      n.numbers++;
    }
  }
  for (const k of MAPS) if (maps[k] && old && old[k]) {
    for (const [id, v] of Object.entries(old[k])) if (maps[k][id] == null || maps[k][id] === "") {
      maps[k][id] = v;
      if (k === "exp") n.sets++;
    }
  }
  return n;
}
var PER_GAME = ["catalog-?.json", "facts-?.json", "artists-?.json", "artists-log-?.json.gz", "meta-log-?.json.gz", "majors-log-?.json.gz"];
var FOR_SALE = ["langs-?.json", "graded-?.json"];
function carryOver({ out, raw: raw2, games, offers = false, log: log2 }) {
  if (!raw2) return [];
  const want = [...games.flatMap((g) => [...PER_GAME, ...offers ? FOR_SALE : []].map((f) => f.replace("?", g))), "releases.json", "upcoming.json", "graders.json", "fairs.json", ...offers ? ["conditions.json", "offers.json.gz"] : []], kept = [];
  for (const f of want) {
    const to = path15.join(out, f);
    if (fs15.existsSync(to)) continue;
    const b = raw2(f);
    if (b && b.length) {
      fs15.writeFileSync(to, b);
      kept.push(f);
    }
  }
  if (kept.length) log2("kept from last night, as tonight brought nothing new:", kept.join(", "));
  return kept;
}

// robot/setnames.js
import fs16 from "node:fs";
import path16 from "node:path";
var same2 = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
function nameSets({ rows: rows2, exp }, of) {
  const sets = /* @__PURE__ */ new Map(), of1 = /* @__PURE__ */ new Map(), taken = new Set(Object.values(exp).filter(Boolean).map(same2)), found = {};
  for (const r of rows2) {
    const called = of.get(+r[0]);
    if (called) of1.set(called, (of1.get(called) || 0) + 1);
    if (!r[2] || exp[r[2]]) continue;
    const s = sets.get(r[2]) || { all: 0, hit: 0, by: /* @__PURE__ */ new Map() };
    sets.set(r[2], s);
    s.all++;
    if (called) {
      s.hit++;
      s.by.set(called, (s.by.get(called) || 0) + 1);
    }
  }
  for (const [id, s] of sets) {
    const [name, n] = [...s.by].sort((a, b) => b[1] - a[1])[0] || [];
    if (!name || s.hit < Math.min(3, s.all) || n < s.hit * 0.9) continue;
    if (s.hit < s.all * 0.25 && (taken.has(same2(name)) || n < of1.get(name) * 0.8)) continue;
    exp[id] = found[id] = String(name).trim().slice(0, 60);
  }
  return found;
}
var fileOf4 = (hist) => path16.join(hist, "setnames.json");
function knownNames(hist) {
  try {
    return JSON.parse(fs16.readFileSync(fileOf4(hist), "utf8")) || {};
  } catch {
    return {};
  }
}
function useNames(exp, rows2, known) {
  let n = 0;
  for (const id of new Set(rows2.map((r) => r[2]))) if (id && !exp[id] && known[id]) {
    exp[id] = known[id];
    n++;
  }
  return n;
}
function learnNames(hist, res, catalogs) {
  const known = knownNames(hist), done = /* @__PURE__ */ new Map();
  let n = 0;
  for (const [game, cat] of catalogs) {
    const of = /* @__PURE__ */ new Map();
    for (const [, set2, ids] of res.cards || []) {
      const s = (res.sets || {})[set2];
      if (s && s[0] === game && s[1]) for (const id of ids || []) of.set(+id, s[1]);
    }
    if (!of.size) continue;
    const found = nameSets(cat, of);
    for (const [id, name] of Object.entries(found)) {
      known[id] = name;
      n++;
    }
    if (Object.keys(found).length) done.set(game, Object.keys(found).length);
  }
  if (n) fs16.writeFileSync(fileOf4(hist), JSON.stringify(known));
  return done;
}

// robot/update.src.mjs
var BEGAN = Date.now();
var ROOT = process.env.DATA_DIR || ".";
var OUT = path17.join(ROOT, "_market");
var HIST = path17.join(ROOT, "history");
var BASE = process.env.CM_BASE || "https://downloads.s3.cardmarket.com/productCatalog";
var TCGCSV = process.env.TCGCSV_BASE || "https://tcgcsv.com/tcgplayer";
var APP = process.env.APP_BASE || "https://edus1898.github.io/sleeved";
var KEEP_DAYS3 = 400;
var today = process.env.ROBOT_DATE || isoDate(/* @__PURE__ */ new Date());
var before = lastPublished(ROOT);
var readJson = (p, fallback) => {
  try {
    return JSON.parse(fs17.readFileSync(p, "utf8"));
  } catch {
    return fallback;
  }
};
var log = (...a) => console.log("[robot]", ...a);
var CM_GAMES = { pokemon: 6, onepiece: 18, riftbound: 22, dragonball: 13, lorcana: 19, magic: 1, yugioh: 3, cyberpunk: 23 };
function gamesFor(config) {
  const chosen = config && config.games || {};
  const out = {};
  for (const g of /* @__PURE__ */ new Set([...Object.keys(CM_GAMES), ...Object.keys(chosen)])) {
    if (chosen[g] === false) continue;
    const id = chosen[g] || (process.env.CM_BASE ? 0 : CM_GAMES[g]);
    if (id) out[g] = id;
  }
  return out;
}
var missed = 0;
async function getJson(url, optional = false) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": "sleeved-price-robot/1.0 (personal collection tracker)" }, signal: AbortSignal.timeout(9e4) });
      if (res.status === 404 || res.status === 403) {
        if (res.status === 403) missed++;
        if (optional) return null;
        throw new Error(`${res.status} for ${url}`);
      }
      if (!res.ok) throw new Error(`${res.status} for ${url}`);
      return await res.json();
    } catch (e) {
      if (attempt === 3) {
        missed++;
        if (optional) {
          log("skipped", url, e.message);
          return null;
        }
        throw e;
      }
      await new Promise((r) => setTimeout(r, 2e3 * attempt));
    }
  }
}
var rows = (j) => Array.isArray(j) ? j : j ? j.priceGuides || j.products || j.results || Object.values(j).find(Array.isArray) || [] : [];
var val = (x) => typeof x === "number" && x > 0 ? Math.round(x * 100) / 100 : null;
function parseGuide(j) {
  const out = /* @__PURE__ */ new Map();
  for (const r of rows(j)) {
    const id = r.idProduct;
    if (id == null) continue;
    const f = (k) => val(r[`${k}-foil`] ?? r[`${k}-holo`]);
    out.set(id, {
      trend: val(r.trend),
      low: val(r.low),
      avg: val(r.avg),
      avg1: val(r.avg1),
      avg7: val(r.avg7),
      avg30: val(r.avg30),
      trendF: f("trend"),
      lowF: f("low"),
      avg1F: f("avg1"),
      avg7F: f("avg7"),
      avg30F: f("avg30")
    });
  }
  return out;
}
function cleanCmCategory(rawName) {
  let s = decodeHtml(rawName).trim();
  const prefixRe = /^(?:pok[eé]mon|one\s+piece|riftbound|dragon\s+ball\s+super|magic|mtg|yu-?gi-?oh|lorcana|cyberpunk)\s+/i;
  while (prefixRe.test(s)) s = s.replace(prefixRe, "").trim();
  if (/^(?:PCG|DBS|RB|OP|TCG)\s+Set$/i.test(s)) return "Complete Sets";
  if (/^Display$/i.test(s)) return "Booster Box (Display)";
  if (/^Singles?$/i.test(s)) return "Single";
  if (/^Boosters?$/i.test(s)) return "Booster";
  if (/^Box\s+Sets?$/i.test(s)) return "Box Sets";
  if (/^Lots?$/i.test(s)) return "Lots";
  return s;
}
function expansionLabels(sealed) {
  const by = /* @__PURE__ */ new Map();
  for (const p of sealed) {
    if (p.idExpansion == null) continue;
    if (!by.has(p.idExpansion)) by.set(p.idExpansion, []);
    by.get(p.idExpansion).push(String(p.name || ""));
  }
  const out = {};
  const tail = /\s+(booster box|booster display|display|booster pack|booster|elite trainer box|etb|bundle|collection|tin|starter deck|deck|box|case|blister|pack)\b.*$/i;
  for (const [id, names] of by) {
    let label = "";
    if (names.length > 1) {
      const split = names.map((n) => n.split(/\s+/));
      const first2 = split[0];
      let k = 0;
      while (k < first2.length && split.every((w) => w[k] === first2[k])) k++;
      label = first2.slice(0, k).join(" ");
    }
    if (!label) label = names.sort((a, b) => a.length - b.length)[0].replace(tail, "");
    label = label.replace(/[\s:,-]+$/, "").trim();
    if (label.length >= 2) out[id] = label.slice(0, 60);
  }
  return out;
}
function loadHistory() {
  const all = {};
  if (!fs17.existsSync(HIST)) return all;
  for (const f of fs17.readdirSync(HIST).filter((x) => /^\d{4}-\d{2}\.json$/.test(x)).sort()) {
    const j = readJson(path17.join(HIST, f), {});
    for (const key of Object.keys(j)) Object.assign(all[key] ||= {}, j[key]);
  }
  return all;
}
var CATEGORY = { pokemon: /^pok[eé]mon$/i, onepiece: /one piece/i, riftbound: /riftbound/i, dragonball: /dragon ball super/i, cyberpunk: /cyberpunk/i, lorcana: /lorcana/i, magic: /^magic/i, yugioh: /yu-?gi-?oh/i };
var sleep2 = (ms) => new Promise((r) => setTimeout(r, ms));
async function findImages(products, cache, catalogImgs = /* @__PURE__ */ new Map(), catalogs = /* @__PURE__ */ new Map()) {
  const strict = !process.env.CM_BASE;
  const need = [];
  let found = 0;
  for (const p of products) {
    if (p.noimg || p.img && !p.img.auto) continue;
    const cmId = p.cm && p.cm.id ? +p.cm.id : null;
    if (cmId && catalogImgs.has(`${p.game}:${cmId}`)) {
      cache[p.id] = { name: p.name, cmId, u: catalogImgs.get(`${p.game}:${cmId}`), tried: today };
      found++;
      continue;
    }
    const cat = p.kind === "sealed" && cmId && catalogs.get(p.game);
    if (cat && cat.like && cat.rows.some((r) => +r[0] === cmId)) {
      cache[p.id] = { name: p.name, cmId, u: null, tried: today };
      continue;
    }
    const c = cache[p.id];
    const staleCm = cmId && (!c || (c.cmId ? c.cmId !== cmId : strict && p.kind === "single"));
    if (!c || c.name !== p.name || staleCm) {
      need.push(p);
      continue;
    }
    if (c.u) continue;
    if ((Date.parse(today) - Date.parse(c.tried || "2000-01-01")) / 864e5 >= 1) need.push(p);
  }
  if (!need.length) return found;
  const cats = rows(await getJson(`${TCGCSV}/categories`, true));
  if (!cats.length) {
    log("picture catalogue not reachable, will try again tomorrow");
    return found;
  }
  let fetched = 0;
  const memo = /* @__PURE__ */ new Map();
  const groupProducts = async (cat, gid) => {
    const k = `${cat}/${gid}`;
    if (memo.has(k)) return memo.get(k);
    if (fetched >= 60) return [];
    fetched++;
    await sleep2(120);
    const r = rows(await getJson(`${TCGCSV}/${cat}/${gid}/products`, true));
    memo.set(k, r);
    return r;
  };
  const findTcgcsvCat = (game, p) => {
    const re = CATEGORY[game];
    if (!re) return null;
    if (game === "dragonball") {
      const fw = /fusion world|\bfb\d{2}-|\bfs\d{2}-/i.test(String(p.name || ""));
      return cats.find((c) => (fw ? /fusion world/i : /dragon ball super ccg/i).test(String(c.name || "") + " " + String(c.displayName || "")));
    }
    return cats.find((c) => re.test(String(c.name || "")) || re.test(String(c.displayName || "")));
  };
  const games = [...new Set(need.map((p) => p.game))];
  for (const game of games) {
    const catByGame = CATEGORY[game] && cats.find((c) => CATEGORY[game].test(String(c.name || "")) || CATEGORY[game].test(String(c.displayName || "")));
    if (!catByGame) {
      for (const p of need.filter((x) => x.game === game)) cache[p.id] = { name: p.name, cmId: p.cm?.id ? +p.cm.id : null, u: null, tried: today };
      continue;
    }
    const groupsByCat = /* @__PURE__ */ new Map();
    for (const p of need.filter((x) => x.game === game)) {
      const cat = findTcgcsvCat(game, p) || catByGame;
      if (!groupsByCat.has(cat.categoryId)) groupsByCat.set(cat.categoryId, rows(await getJson(`${TCGCSV}/${cat.categoryId}/groups`, true)));
      const groups = groupsByCat.get(cat.categoryId);
      const cmId = p.cm && p.cm.id ? +p.cm.id : null;
      const numM = String(p.name || "").match(/#([A-Za-z]*\d+[A-Za-z]*)\b|\b([A-Za-z]*\d+)\s*\/\s*\d+\b|\b(?:OP|EB|ST|PRB)\d{2}-(\d{3})\b|\b((?:FB|FS|SB|ST|BT|TB|DB|EB|EX|SD|FP|PR)\d{0,2}-\d{2,3}[A-Z]?)\b/i);
      const wantNum = numM ? (numM[1] || numM[2] || numM[3] || numM[4]).replace(/^0+/, "").toLowerCase() : null;
      if (strict && p.kind === "single" && cmId && !wantNum) {
        cache[p.id] = { name: p.name, cmId, u: null, tried: today };
        continue;
      }
      const want = String(p.name).replace(/\b(PSA|BGS|CGC|SGC)\s*\d+(\.\d)?\b/i, " ");
      const ranked = groups.map((g) => ({ g, s: Math.max(p.set ? coverage(p.set, g.name) : 0, coverage(g.name, `${p.name} ${p.set || ""}`)) })).filter((x) => x.s > 0.34).sort((a, b) => b.s - a.s).slice(0, 4).map((x) => x.g);
      const pool = ranked.length ? ranked : groups.length <= 30 ? groups : [];
      let best = null, bs = 0.55;
      for (const g of pool) {
        for (const c of await groupProducts(cat.categoryId, g.groupId)) {
          if (!c.imageUrl) continue;
          const cname = c.cleanName || c.name;
          if (p.kind === "sealed" && !compatibleSealed(want, cname)) continue;
          if (strict && p.kind === "single" && cmId && wantNum) {
            const numExt = (c.extendedData || []).find((e) => e.name === "Number");
            const rawC = numExt ? String(numExt.value).trim().toLowerCase() : "";
            const cNum = rawC.includes("-") && !wantNum.includes("-") ? rawC.split("-").pop().replace(/^0+/, "") : rawC.includes("/") ? rawC.split("/")[0].replace(/^0+/, "") : rawC.replace(/^0+/, "");
            if (cNum && cNum !== wantNum) continue;
          }
          const sc = p.kind === "sealed" ? Math.max(nameScore(want, cname), sealedNameScore(want, cname)) : nameScore(want, cname);
          if (sc > bs) {
            bs = sc;
            best = c;
          }
        }
        if (bs >= 0.99) break;
      }
      cache[p.id] = { name: p.name, cmId, u: best ? best.imageUrl : null, tried: today };
      if (best) found++;
    }
  }
  log(`pictures: looked for ${need.length}, found ${found}, ${fetched} catalogue requests`);
  return found;
}
function pagesOf(products, catalogs) {
  const out = {};
  for (const [game, cat] of catalogs) {
    const mine = new Set(products.filter((p) => p.game === game && p.cm && p.cm.id).map((p) => +p.cm.id));
    if (!mine.size) continue;
    const langs = inferExpLangs(cat);
    for (const r of cat.rows) if (mine.has(+r[0])) out[`${game}:${r[0]}`] = detectRowLang(r, (cat.exp || {})[r[2]] || "", langs[r[2]] || "");
  }
  return out;
}
function japaneseOnes(products, page, langsOf2) {
  const out = {}, seen = {};
  for (const p of products) {
    if (!JP_GAMES.includes(p.game) || p.kind !== "single" || !p.cm || page[`${p.game}:${p.cm.id}`] !== "ALL") continue;
    const list2 = seen[p.game] ??= langsOf2(p.game) || {}, how = cheapestIsJapanese(list2.cards && list2.cards[p.cm.id], p.cm.foil, p.game);
    if (how) out[cmKey(p)] = how;
  }
  return out;
}
function buildTracked(history, quotes, updated) {
  const from = addDays(today, -(KEEP_DAYS3 - 1));
  const dates = /* @__PURE__ */ new Set();
  for (const key of Object.keys(history)) for (const d2 of Object.keys(history[key])) if (d2 >= from && d2 <= today) dates.add(d2);
  const d = [...dates].sort();
  const idx = new Map(d.map((x, i) => [x, i]));
  const p = {};
  for (const key of Object.keys(history)) {
    const t2 = new Array(d.length).fill(null), l = new Array(d.length).fill(null);
    let any = false;
    for (const [day2, v] of Object.entries(history[key])) {
      const i = idx.get(day2);
      if (i == null) continue;
      t2[i] = v[0] ?? null;
      l[i] = v[1] ?? null;
      if (v[0] != null) any = true;
    }
    if (any || quotes[key]) p[key] = { t: t2, l, q: quotes[key] || null };
  }
  return { updated, d, p };
}
async function notify(text2) {
  const { DISCORD_WEBHOOK, TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID } = process.env;
  if (!DISCORD_WEBHOOK && !(TELEGRAM_BOT_TOKEN && TELEGRAM_CHAT_ID)) {
    log("no chat configured, message not sent:\n" + text2);
    return;
  }
  try {
    if (DISCORD_WEBHOOK) {
      for (let i = 0; i < text2.length; i += 1900) await fetch(DISCORD_WEBHOOK, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content: text2.slice(i, i + 1900) }) });
    }
    if (TELEGRAM_BOT_TOKEN && TELEGRAM_CHAT_ID) {
      await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: TELEGRAM_CHAT_ID, text: text2.slice(0, 4e3) }) });
    }
  } catch (e) {
    log("could not send the message:", e.message);
  }
}
function resolveOrderImages(state, catalogsByGame, checkDate = today) {
  const out = {};
  for (const o of list(state, "orders")) {
    if (o.direct) continue;
    const cat = o.game ? catalogsByGame.get(o.game) : null;
    if (!cat || !cat.rows || !cat.rows.length) continue;
    for (const l of o.lines || []) {
      if (!l || l.state === "cancelled" || l.pid || !l.name) continue;
      const hit = strictMatchCatalogRow(l.name, o.kind || "other", cat.rows, cat.exp || {});
      if (!hit) continue;
      const im = hit[7] ? expandImg(hit[7], hit[0]) : null, near2 = im ? null : pictureFor(hit, cat);
      out[l.id] = {
        q: l.name,
        game: o.game,
        kind: o.kind || "other",
        cmId: hit[0],
        cmName: hit[1],
        u: im ? im.u : null,
        h: im ? im.h : null,
        ...near2 ? { like: expandImg(near2.code, near2.id).u } : {},
        checked: checkDate
      };
    }
  }
  return out;
}
async function main() {
  const config = readJson(path17.join(ROOT, "robot", "config.json"), {});
  const games = gamesFor(config);
  const state = normalize(readJson(path17.join(ROOT, "data.json"), {}));
  const allProducts = list(state, "products");
  const products = allProducts.filter((p) => p.cm && p.cm.id && p.kind !== "graded");
  setLang(config.language === "it" ? "it" : "en", config.language === "it" ? IT : {});
  fs17.mkdirSync(OUT, { recursive: true });
  fs17.mkdirSync(HIST, { recursive: true });
  const month2 = today.slice(0, 7);
  const shardPath = path17.join(HIST, `${month2}.json`);
  const shard = readJson(shardPath, {});
  const quotes = {};
  let priced = 0;
  const failed = [];
  const catalogImgs = /* @__PURE__ */ new Map();
  const catalogsByGame = /* @__PURE__ */ new Map();
  const usLists = /* @__PURE__ */ new Map(), saveCatalog = /* @__PURE__ */ new Map();
  const shouldEnrich = !process.env.CM_BASE || process.env.CATALOG_ENRICH === "1";
  const chosen = Object.keys(games).filter((g) => games[g]);
  const tournaments = process.env.CM_BASE || config.tournaments === false || config.catalog === false ? null : { read: readTournaments({ games: chosen, before, hist: HIST, today, log }), magic: chosen.includes("magic") ? readMagicOnline({ today, log }) : null, majors: readMajors({ games: chosen, before, hist: HIST, today, log }) };
  const coming = process.env.CM_BASE || config.tournaments === false || config.catalog === false ? null : findUpcoming({ games: chosen, before, today, log }).catch((e) => {
    log("upcoming tournaments skipped:", e.message);
    return before("upcoming.json");
  });
  const grading = process.env.CM_BASE || config.catalog === false ? null : findGraders({ before, today, log }).catch((e) => {
    log("grading companies skipped:", e.message);
    return before("graders.json");
  });
  const fairs = process.env.CM_BASE || config.catalog === false ? null : findFairs({ before, today, log }).catch((e) => {
    log("fairs skipped:", e.message);
    return before("fairs.json");
  });
  const last = before("tracked.json") || {}, again = last.full === today;
  const drawn = process.env.CM_BASE || config.catalog === false ? {} : readArtists({ games: chosen, before, hist: HIST, out: OUT, today, log });
  for (const [game, id] of Object.entries(games)) {
    if (!id) continue;
    let guide;
    try {
      guide = parseGuide(await getJson(`${BASE}/priceGuide/price_guide_${id}.json`));
    } catch (e) {
      failed.push(game);
      log(`price guide for ${game} failed: ${e.message}`);
      if (config.catalog !== false) keepGame(game, before, catalogsByGame, log);
      continue;
    }
    log(`${game}: ${guide.size} prices`);
    for (const p of products.filter((x) => x.game === game)) {
      const g = guide.get(+p.cm.id);
      if (!g) continue;
      const foil = !!p.cm.foil;
      const pick = (a, b) => foil ? b ?? a : a ?? b;
      const q = { trend: pick(g.trend, g.trendF), low: pick(g.low, g.lowF), avg1: pick(g.avg1, g.avg1F), avg7: pick(g.avg7, g.avg7F), avg30: pick(g.avg30, g.avg30F), d: today };
      if (q.trend == null) q.trend = q.avg7 ?? q.avg30 ?? q.low ?? null;
      if (q.trend == null) continue;
      const key = cmKey(p);
      quotes[key] = q;
      (shard[key] ||= {})[today] = [q.trend, q.low, q.avg1, q.avg7, q.avg30];
      priced++;
    }
    if (config.catalog !== false) {
      const singles = rows(await getJson(`${BASE}/productList/products_singles_${id}.json`, true));
      const sealed = rows(await getJson(`${BASE}/productList/products_nonsingles_${id}.json`, true));
      const had = missed;
      let old;
      const lastNight = () => old === void 0 ? old = before(`catalog-${game}.json`) : old;
      if (!singles.length && !sealed.length) {
        failed.push(game);
        log(`${game}: no product list tonight`);
        keepGame(game, before, catalogsByGame, log);
      }
      if (singles.length || sealed.length) {
        const exp = expansionLabels(sealed);
        const cats = {};
        const expIt = {};
        const out = [];
        const add = (arr, kind) => {
          for (const r of arr) {
            if (r.idProduct == null || !r.name) continue;
            const g = guide.get(r.idProduct) || {};
            const cid = r.idCategory != null ? +r.idCategory : 0;
            if (cid && r.categoryName && !cats[cid]) cats[cid] = cleanCmCategory(r.categoryName);
            out.push([r.idProduct, decodeHtml(r.name), r.idExpansion ?? 0, kind, g.trend ?? g.avg7 ?? g.trendF ?? g.avg7F ?? null, g.low ?? g.lowF ?? null, g.trendF ?? null, "", cid]);
          }
        };
        add(sealed, 1);
        add(singles, 0);
        const expLang = {}, expCode = {}, expTotal = {}, expDate = {}, west2 = /* @__PURE__ */ new Set(), facts = new Facts(game);
        if (shouldEnrich) {
          const complete = (last2) => completeCatalog(game, out, exp, { tcgcsvBase: TCGCSV, getJson, log, expLang, expCode, expTotal, expDate, west: west2, last: last2 });
          if (game !== "pokemon") await complete(false);
          if (game === "pokemon") await enrichPokemonCatalog(out, exp, { tcgcsvBase: TCGCSV, getJson, log, trouble: () => {
            missed++;
          }, expLang, expIt, expDate, west: west2, facts });
          else if (game === "onepiece") await enrichOnePieceCatalog(out, exp, { tcgcsvBase: TCGCSV, getJson, log, expLang });
          else if (game === "riftbound") await enrichRiftboundCatalog(out, exp, { tcgcsvBase: TCGCSV, getJson, log });
          else if (game === "dragonball") await enrichDragonBallCatalog(out, exp, { tcgcsvBase: TCGCSV, getJson, log });
          await complete(true);
        }
        const like = {}, names = /* @__PURE__ */ new Map();
        if (shouldEnrich) {
          try {
            const us = await usCards(game, { tcgcsvBase: TCGCSV, getJson });
            usLists.set(game, us);
            const missing = readMissing(HIST), gone = dropEmpty(out, us) + dropMissing({ rows: out }, missing);
            let more = 0;
            const lists = await boxLists(game, { tcgcsvBase: TCGCSV, getJson });
            let weak = {};
            if (lists.west) {
              let known = {};
              if (game === "magic") try {
                known = await mtgjsonBoxes();
              } catch (e) {
                missed++;
                log("magic: MTGJSON did not answer:", e.message);
              }
              const b = findBoxes({ rows: out, exp, expLang, like }, { ...lists, known });
              weak = b.weak;
              dropMissing({ rows: out, like }, missing);
              log(`${game}: ${b.own} boxes with their own picture (${b.corrected} corrected), ${b.like} with a similar one`);
            }
            if (game === "magic") {
              try {
                more += fillPictures(out, await scryfallLinks(us, { facts, names }), us);
              } catch (e) {
                missed++;
                log("magic: Scryfall did not answer:", e.message);
              }
            }
            const links = readLinks(HIST);
            more += fillPictures(out, links, us);
            dropMissing({ rows: out, like }, missing);
            const pub = addPublisher({ game, rows: out, exp, expLang, expCode, like }, await readPublisher(game, { hist: HIST, today, log }), { west: lists.west });
            if (pub.own || pub.like) log(`${game}: ${pub.own} Japanese products with the publisher's picture, ${pub.like} boxes with that of their pack`);
            const similar = likeBoxes({ rows: out, exp, expLang, like }, weak), cards = likeCards({ game, rows: out, exp, expLang, like }), small = likeSmall({ game, rows: out, exp, expLang, like }, us);
            if (small) log(`${game}: ${small} tokens and code cards with a similar one`);
            log(`${game}: ${similar} more boxes with a similar picture, ${cards} with a card instead`);
            log(`${game}: ${more} more pictures by number, ${gone} that do not exist left out, ${out.filter((r) => !r[7]).length} of ${out.length} still without`);
          } catch (e) {
            missed++;
            log(`${game}: no more pictures tonight:`, e.message);
          }
        }
        for (const [kind, got, what] of [[0, singles, "cards"], [1, sealed, "boxes"]]) if (!got.length && lastNight()) {
          const kept = keepKind(kind, lastNight(), guide);
          if (!kept.length) continue;
          out.push(...kept);
          missed++;
          for (const r of kept) if (!r[7] && (old.like || {})[r[0]]) like[r[0]] = old.like[r[0]];
          log(`${game}: no list of ${what} tonight, ${kept.length} kept from ${old.updated}`);
        }
        if (missed > had && lastNight()) {
          const k = keepDetails({ rows: out, maps: { exp, expLang, expCode, expTotal, expDate, expIt } }, old);
          dropMissing({ rows: out, like }, readMissing(HIST));
          log(`${game}: ${missed - had} downloads failed, so ${k.pictures} pictures, ${k.numbers} numbers and ${k.sets} set names are last night's`);
        }
        const called = Object.keys(nameSets({ rows: out, exp }, names)).length + useNames(exp, out, knownNames(HIST)), nameless = new Set(out.filter((r) => r[2] && !exp[r[2]]).map((r) => r[2])).size;
        if (called || nameless) log(`${game}: ${called} more sets with a name, ${nameless} still without`);
        if (shouldEnrich) try {
          await saveFacts(facts, { rows: out, tcgcsvBase: TCGCSV, getJson, before, out: OUT, today, expCode, expLang, drawn: drawn[game], log });
        } catch (e) {
          log(`${game}: no card facts tonight:`, e.message);
        }
        catalogsByGame.set(game, { game, rows: out, exp, expLang, expIt, cats, like });
        for (const r of out) {
          if (!r[7]) continue;
          const im = expandImg(r[7], r[0]);
          if (im && im.u) catalogImgs.set(`${game}:${r[0]}`, im.u);
        }
        const catPayload = { game, updated: today, exp, rows: out };
        if (Object.keys(expLang).length) catPayload.expLang = expLang;
        if (Object.keys(expIt).length) catPayload.expIt = expIt;
        if (Object.keys(cats).length) catPayload.cats = cats;
        if (Object.keys(expCode).length) catPayload.expCode = expCode;
        if (Object.keys(expTotal).length) catPayload.expTotal = expTotal;
        if (Object.keys(expDate).length) catPayload.expDate = expDate;
        if (Object.keys(like).length) catPayload.like = like;
        saveCatalog.set(game, () => fs17.writeFileSync(path17.join(OUT, `catalog-${game}.json`), JSON.stringify(catPayload)));
        saveCatalog.get(game)();
        log(`${game}: catalog with ${out.length} products`);
      }
    }
  }
  const ctToken = process.env.CARDTRADER_TOKEN || "";
  const ctBase = process.env.CT_BASE || "https://api.cardtrader.com/api/v2";
  let asks = null, finds = {};
  if (ctToken) {
    const bpPath = path17.join(HIST, "ct-blueprints.json");
    const bpCache = readJson(bpPath, {});
    try {
      const entries = entriesByNumber(before("offers.json.gz"), catalogsByGame);
      const ct = await fetchCardTraderLangQuotes(state, { token: ctToken, baseUrl: ctBase, bpCache, today, log, catalogsByGame, baseQuotes: quotes, entries, wanted: list(state, "watch").map((w) => [w, get(state, "products", w.pid)]).filter(([w, p]) => p && wishOf(w, p)).map((x) => x[1]) });
      asks = ct.asks;
      for (const [k, q] of Object.entries(ct.quotes)) {
        quotes[k] = q;
        (shard[k] ||= {})[today] = [q.trend, q.low, null, null, null];
      }
      fs17.writeFileSync(bpPath, JSON.stringify(bpCache));
      finds = await findCopies(state, { ask: ctClient({ token: ctToken, baseUrl: ctBase }), entries, bpCache, log });
    } catch (e) {
      log("cardtrader lookup failed:", e.message);
    }
  }
  fs17.writeFileSync(shardPath, JSON.stringify(shard));
  const history = loadHistory();
  const updated = (/* @__PURE__ */ new Date()).toISOString();
  const tracked = buildTracked(history, quotes, updated);
  tracked.page = pagesOf(allProducts, catalogsByGame);
  if (asks) tracked.ask = asks;
  tracked.finds = finds;
  tracked.cond = usable(learned(before("conditions.json")));
  const pushKeys = keysFrom(ctToken);
  if (pushKeys) tracked.push = { key: pushKeys.pub };
  try {
    tracked.likelyJp = japaneseOnes(allProducts, tracked.page, (g) => before(`langs-${g}.json`));
  } catch (e) {
    log("japanese prices skipped:", e.message);
  }
  if (config.pictures !== false) {
    const imgPath = path17.join(HIST, "images.json");
    const cache = readJson(imgPath, {});
    try {
      await findImages(allProducts, cache, catalogImgs, catalogsByGame);
    } catch (e) {
      log("picture lookup failed:", e.message);
    }
    fs17.writeFileSync(imgPath, JSON.stringify(cache));
    tracked.img = {};
    for (const p of allProducts) {
      const c = cache[p.id];
      const cmId = p.cm && p.cm.id ? +p.cm.id : null;
      const key = cmKey(p);
      if (c && c.u && c.name === p.name && (!cmId || c.cmId === cmId || process.env.CM_BASE && !c.cmId)) {
        tracked.img[p.id] = c.u;
        if (key) tracked.img[key] = c.u;
      }
    }
  }
  tracked.like = {};
  for (const p of allProducts) {
    if (!p.cm || !p.cm.id || p.noimg || tracked.img && tracked.img[p.id]) continue;
    const cat = catalogsByGame.get(p.game), near2 = cat && pictureFor(cat.rows.find((r) => +r[0] === +p.cm.id), cat);
    const im = near2 && near2.alike && expandImg(near2.code, near2.id);
    if (im) tracked.like[p.id] = im.u;
  }
  if (!process.env.CM_BASE) {
    const [gone] = await Promise.all([
      checkPictures(catalogsByGame, { hist: HIST, today, log }).catch((e) => {
        log("picture check skipped:", e.message);
        return [];
      }),
      config.scan === false ? null : scanNight(catalogsByGame, { app: APP, hist: HIST, out: OUT, today, log, before }).catch((e) => log("card scanning data skipped:", e.message))
    ]);
    if (gone.length) {
      const missing = Object.fromEntries(gone.map((id) => [id, today]));
      for (const [game, cat] of catalogsByGame) if (dropMissing(cat, missing)) {
        likeBoxes(cat);
        likeCards(cat);
        saveCatalog.get(game)();
      }
    }
  }
  if (config.releases !== false && !process.env.CM_BASE) {
    try {
      const list2 = await findReleases({ games: [...catalogsByGame.keys()], catalogs: catalogsByGame, before: before("releases.json"), today, tcgcsvBase: TCGCSV, getJson, log }), pubs = /* @__PURE__ */ new Map();
      for (const g of catalogsByGame.keys()) pubs.set(g, await readPublisher(g, { hist: HIST, today }));
      fs17.writeFileSync(path17.join(OUT, "releases.json"), JSON.stringify(await releasePictures(list2, { pubs, log })));
    } catch (e) {
      log("releases skipped:", e.message);
    }
  }
  tracked.orderImg = resolveOrderImages(state, catalogsByGame, today);
  tracked.orderChecked = today;
  if (again) tracked.full = today;
  fs17.writeFileSync(path17.join(OUT, "tracked.json"), JSON.stringify(tracked));
  log(`${priced} of ${products.length} tracked products priced for ${today}`);
  const s = settings(state);
  const nf = new Intl.NumberFormat(config.language === "it" ? "it-IT" : "en-IE", { style: "currency", currency: s.currency || "EUR" });
  const money = (n) => nf.format(n);
  const book2 = buildBook(state, tracked, s.basis);
  const lines = [];
  const yesterday = addDays(today, -1);
  for (const a of triggeredAlerts(state, book2)) {
    const b = book2.get(a.alert.pid);
    const before2 = b ? priceAt(b.series, yesterday) : null;
    const was = before2 != null && (a.alert.dir === "below" ? before2 <= +a.alert.price : before2 >= +a.alert.price);
    if (!was) lines.push(t(a.alert.dir === "below" ? "{name} is down to {price}, your alert was {target}" : "{name} is up to {price}, your alert was {target}", { name: a.product ? a.product.name : t("Item"), price: money(a.price), target: money(+a.alert.price) }));
  }
  for (const p of positions(state, book2, today)) {
    const b = book2.get(p.pid);
    const old = new Set(signals(b.series.filter((x) => x.d <= yesterday), null, yesterday).map((x) => x.type));
    for (const sg of p.signals) if (sg.sev === "alert" && !old.has(sg.type)) lines.push(`${p.product.name}: ${signalText(sg, t, money).title}`);
  }
  const news = newsFor(state, { book: book2, finds, today, IT });
  for (const n of news) if (n.kind === "copy") lines.push(n.text(config.language === "it" ? "it" : "en"));
  const told = String(last.updated || "").slice(0, 10) === (/* @__PURE__ */ new Date()).toISOString().slice(0, 10) && Array.isArray(last.told) ? last.told : [], fresh = lines.filter((x) => !told.includes(x));
  tracked.told = [...told, ...fresh].slice(-200);
  fs17.writeFileSync(path17.join(OUT, "tracked.json"), JSON.stringify(tracked));
  if (fresh.length) await notify(fresh.join("\n"));
  if (pushKeys) {
    try {
      const { gone } = await pushAll(list(state, "phones"), news, { keys: pushKeys, hist: HIST, today, title: s.groupName || "Bindered", log });
      if (gone.length) {
        tracked.push.gone = gone;
        fs17.writeFileSync(path17.join(OUT, "tracked.json"), JSON.stringify(tracked));
      }
    } catch (e) {
      log("push skipped:", e.message);
    }
  }
  const reportDay = Number(process.env.REPORT_WEEKDAY ?? 1);
  const [y, m, dd] = today.split("-").map(Number);
  if (new Date(Date.UTC(y, m - 1, dd)).getUTCDay() === reportDay && !again && list(state, "orders").length) {
    await notify(reportText(weeklyReport(state, book2, today), state, money, t));
  }
  const next = await coming;
  if (next) fs17.writeFileSync(path17.join(OUT, "upcoming.json"), JSON.stringify(next));
  const where = await fairs;
  if (where) fs17.writeFileSync(path17.join(OUT, "fairs.json"), JSON.stringify(where));
  if (tournaments) try {
    await saveMeta({ ...tournaments, games: [...catalogsByGame.keys()], out: OUT, before, today, log });
  } catch (e) {
    log("tournament decks skipped:", e.message);
  }
  if (!config.offers || !ctToken) {
    tracked.full = today;
    fs17.writeFileSync(path17.join(OUT, "tracked.json"), JSON.stringify(tracked));
  }
  if (config.offers && ctToken) {
    let res = { slabs: [], cards: [], sets: {} };
    const left = 12.5 - (Date.now() - BEGAN) / 6e4, minutes = Math.min(config.offers.minutes || 6, left);
    try {
      if (again) throw new Error("already read today");
      if (left < 0.5) throw new Error("no time left tonight");
      res = await saveOffers({ ...config.offers, minutes, token: ctToken, baseUrl: ctBase, games: Object.keys(games), out: OUT, today, log });
      tracked.full = today;
      fs17.writeFileSync(path17.join(OUT, "tracked.json"), JSON.stringify(tracked));
    } catch (e) {
      log("offers skipped:", e.message);
    }
    try {
      const learned2 = learnLinks(HIST, res.cards, catalogsByGame, { pics: res.pics, usLists }), links = learned2 ? readLinks(HIST) : {};
      let more = 0;
      if (learned2) for (const [game, us] of usLists) {
        const cat = catalogsByGame.get(game), n = fillPictures(cat.rows, links, us);
        if (n) {
          likeBoxes(cat);
          likeCards(cat);
          saveCatalog.get(game)();
          more += n;
        }
      }
      log(`pictures: ${learned2} new links from CardTrader, ${more} more pictures`);
    } catch (e) {
      log("picture links skipped:", e.message);
    }
    try {
      const named = learnNames(HIST, res, catalogsByGame);
      for (const game of named.keys()) if (saveCatalog.has(game)) saveCatalog.get(game)();
      if (named.size) log("set names from CardTrader:", [...named].map(([g, n]) => `${g} ${n}`).join(", "));
    } catch (e) {
      log("set names skipped:", e.message);
    }
    try {
      const cond = saveConditions({ res, before, out: OUT, today, log });
      if (cond) {
        tracked.cond = cond;
        fs17.writeFileSync(path17.join(OUT, "tracked.json"), JSON.stringify(tracked));
      }
    } catch (e) {
      log("conditions skipped:", e.message);
    }
    try {
      saveLangs({ res, catalogs: catalogsByGame, before, out: OUT, today, log });
    } catch (e) {
      log("language prices skipped:", e.message);
    }
    try {
      saveGraded({ res, catalogs: catalogsByGame, before, out: OUT, today, log });
    } catch (e) {
      log("graded list skipped:", e.message);
    }
  }
  if (grading) try {
    saveGraders(await grading, { out: OUT, games: Object.keys(games), log });
  } catch (e) {
    log("grading companies skipped:", e.message);
  }
  if (config.catalog !== false) try {
    carryOver({ out: OUT, raw: before.raw, games: Object.keys(games).filter((g) => games[g]), offers: !!(config.offers && ctToken), log });
  } catch (e) {
    log("nothing kept from last night:", e.message);
  }
  if (failed.length) {
    log("failed games:", failed.join(", "));
    if (failed.length === Object.keys(games).length) process.exitCode = 1;
  }
}
if (process.argv[1] && (import.meta.url === new URL(`file://${process.argv[1]}`).href || import.meta.url === new URL(`file://${fs17.realpathSync(process.argv[1])}`).href)) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
export {
  buildTracked,
  cleanCmCategory,
  expansionLabels,
  findImages,
  gamesFor,
  japaneseOnes,
  main,
  pagesOf,
  parseGuide,
  resolveOrderImages
};
// end of the robot
