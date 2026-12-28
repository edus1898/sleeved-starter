// sleeved price robot
// robot/update.src.mjs
import fs5 from "node:fs";
import path5 from "node:path";

// src/core/model.js
var GAME_ORDER = ["riftbound", "onepiece", "dragonball", "lorcana", "pokemon", "cyberpunk", "magic", "yugioh", "other"];
var CARD_LANGS = { EN: "English", IT: "Italian", JP: "Japanese", DE: "German", FR: "French", ES: "Spanish", KO: "Korean", ZH: "Chinese" };
var COLLS = ["members", "products", "orders", "payments", "sales", "watch", "alerts", "manual", "log", "settings", "gradings", "trades", "events", "notes"];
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
    for (const c of COLLS) if (s[c] && typeof s[c] === "object") out[c] = s[c];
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
  const cents = Math.round(total * 100);
  let used = 0;
  const parts = ids.map((k) => {
    const exact = cents * weights[k] / sum;
    const fl = Math.floor(exact);
    used += fl;
    return { k, fl, rem: exact - fl };
  });
  parts.sort((a, b) => b.rem - a.rem || (a.k < b.k ? -1 : 1));
  let left = cents - used;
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
    const titles = [];
    for (const { line, amount } of orderLineAmounts(o)) {
      if (!amount && line.unit === void 0) continue;
      const meta = lineMeta(state, o, line);
      if (game !== "all" && meta.game !== game) continue;
      if (kind !== "all" && meta.kind !== kind) continue;
      amt = r2(amt + amount);
      const prod = line.pid && state.products && !state.products[line.pid]?.del ? state.products[line.pid] : null;
      const nm = line.name || (prod ? prod.name : "");
      titles.push(`${+line.qty || 1}\xD7 ${nm || o.shop || "Order"}`);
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
      title: titles.join(", ") || o.shop || "Order",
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
    const first = tr.got && tr.got[0] || tr.gave && tr.gave[0] || null;
    const prod = first && first.pid && state.products && !state.products[first.pid]?.del ? state.products[first.pid] : null;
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
      link: prod ? `#product-${first.pid}` : ""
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
  const at = priceAt(s, date), old = b.earlier || [];
  if (at != null || !old.length) return at ?? s[0].v;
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
function effectiveProductLang(p, lots = []) {
  if (p && p.lang) return p.lang;
  const active = (lots || []).filter((l) => l && l.left > 0 && l.lang);
  if (!active.length) return "";
  const uniq = [...new Set(active.map((l) => l.lang))];
  return uniq.length === 1 ? uniq[0] : "";
}
function buildBook(state, market, basis = "trend") {
  const book = /* @__PURE__ */ new Map();
  const manualBy = {};
  for (const m of list(state, "manual")) (manualBy[m.pid] ||= []).push({ d: m.date, v: +m.price });
  const lotLangsByPid = /* @__PURE__ */ new Map();
  for (const o of list(state, "orders")) {
    for (const l of o.lines || []) {
      if (!l || l.state === "cancelled" || !l.pid || !l.lang) continue;
      let set2 = lotLangsByPid.get(l.pid);
      if (!set2) {
        set2 = /* @__PURE__ */ new Set();
        lotLangsByPid.set(l.pid, set2);
      }
      set2.add(l.lang);
    }
  }
  const readSeries = (mk) => {
    const out = [];
    if (!mk || !market || !Array.isArray(market.d)) return out;
    const main2 = basis === "low" ? mk.l : mk.t, alt = mk.t;
    for (let i = 0; i < market.d.length; i++) {
      const v = main2 && main2[i] != null ? main2[i] : alt ? alt[i] : null;
      if (v != null) out.push({ d: market.d[i], v });
    }
    return out;
  };
  for (const p of list(state, "products")) {
    const baseKey = cmKey(p);
    const lset = lotLangsByPid.get(p.id);
    const pLang = p.lang || (lset && lset.size === 1 ? [...lset][0] : "");
    const langKey = pLang ? cmLangKey(p, pLang) : null;
    const mkBase = baseKey && market && market.p ? market.p[baseKey] : null;
    const mkLang = langKey && market && market.p ? market.p[langKey] : null;
    let series = [], quote = null, cmQuote = null, langQuote = null, source = "none", priceLang = "", updated = null, earlier = [];
    if (p.kind !== "graded") {
      const langSeries = mkLang ? readSeries(mkLang) : [];
      if (mkLang && (langSeries.length || mkLang.q)) {
        series = langSeries;
        quote = mkLang.q || null;
        langQuote = quote;
        cmQuote = mkBase && mkBase.q || p.q || null;
        source = "cardtrader";
        priceLang = pLang;
        updated = market.updated || null;
      } else if (mkBase) {
        series = readSeries(mkBase);
        quote = mkBase.q || null;
        cmQuote = quote;
        source = "cardmarket";
        updated = market.updated || null;
      } else if (p.q) {
        const v = basis === "low" && p.q.low ? p.q.low : p.q.trend;
        if (v != null) series.push({ d: p.q.d, v });
        quote = p.q;
        cmQuote = quote;
        source = "cardmarket";
      }
    }
    if (source !== "none") {
      earlier = mkBase ? readSeries(mkBase) : [];
      const seen = p.q ? +(basis !== "low" ? p.q.trend : p.cm && p.cm.foil ? 0 : p.q.low) || 0 : 0;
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
    book.set(p.id, { series, quote, cmQuote, langQuote, source, priceLang, updated, earlier });
  }
  return book;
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
        lang: l.lang || "",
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
    const shares = {};
    for (const l of byPid[s.pid] || []) {
      if (need <= 0) break;
      if (l.left <= 0) continue;
      const take = Math.min(l.left, need);
      l.left -= take;
      need -= take;
      cost += take * l.unitCost;
      l.outs.push({ d: s.date, qty: take, sale: s.id });
      for (const k of Object.keys(l.shares)) shares[k] = (shares[k] || 0) + take * l.shares[k];
    }
    const net = s.type && s.type !== "sold" ? 0 : saleNet(s);
    realized.push({ sale: s, cost: round2(cost), net, pl: round2(net - cost), shares });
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
function positions(state, book, today2 = isoDate(), lotData = null) {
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
    const b = book.get(p.pid) || { series: [], quote: null, source: "none" };
    const stats = seriesStats(b.series, today2);
    const price = stats ? stats.last : null;
    const value = price != null ? price * p.qty : p.cost;
    const memberValue = {};
    for (const k of Object.keys(p.memberQty)) memberValue[k] = (price != null ? price : p.cost / p.qty) * p.memberQty[k];
    let pulledQty = 0, pulledStart = 0;
    if (price != null) {
      for (const l of p.lots) if (l.sourceOpenId) {
        pulledQty += l.left;
        pulledStart += l.left * startPrice(b, l.date);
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
      price,
      unpriced: price == null,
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
  return out.sort((a, b) => (a.line.eta || "9999") < (b.line.eta || "9999") ? -1 : 1);
}
function triggeredAlerts(state, book) {
  const out = [];
  const targets = list(state, "watch").filter((w) => +w.target > 0).map((w) => ({ id: w.id, pid: w.pid, dir: "below", price: +w.target, note: w.note || "", watch: true }));
  for (const a of [...list(state, "alerts"), ...targets]) {
    if (!get(state, "products", a.pid)) continue;
    if (a.watch && out.some((x) => x.alert.pid === a.pid && x.alert.dir === "below")) continue;
    const b = book.get(a.pid);
    const price = b && b.series.length ? b.series[b.series.length - 1].v : null;
    if (price == null) continue;
    const hit = a.dir === "below" ? price <= +a.price : price >= +a.price;
    if (hit) out.push({ alert: a, price, product: get(state, "products", a.pid) });
  }
  return out;
}
function totals(pos) {
  const value = pos.reduce((s, p) => s + p.value, 0), cost = pos.reduce((s, p) => s + p.cost, 0);
  return { value, cost, pl: value - cost, plPct: cost ? (value / cost - 1) * 100 : null };
}
function openedSummary(state, book, today2 = isoDate(), lotData = null) {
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
      const b = book.get(p.id);
      const marketPrice = b && b.series.length ? b.series[b.series.length - 1].v : null;
      const unitPrice = marketPrice != null ? marketPrice : 0;
      const sold = soldFrom.get(l.id) || { qty: 0, value: 0 };
      const kept = Math.max(0, +l.qty - sold.qty);
      const val2 = round2(unitPrice * kept + sold.value);
      const start2 = startPrice(b, o.date), unpriced = marketPrice == null && kept > 1e-9;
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
    const b = book.get(p.id);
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
    for (const { line, amount } of orderLineAmounts(o)) {
      if (added.has(`${o.id}|${line.id}`) || game !== "all" && lineMeta(state, o, line).game !== game) continue;
      waiting += amount * part;
    }
  }
  waiting = round2(waiting);
  const spent = one ? m.memberExpenses : m.expenses;
  const received = round2(one ? m.memberSales + m.memberTradeReceived : m.sales + m.tradeReceived);
  return { spent, received, waiting, value: round2(value), result: round2(value + waiting + received - spent) };
}
function weeklyReport(state, book, today2 = isoDate(), lotData = null) {
  const start2 = addDays(today2, -7);
  const lotsInfo = lotData || buildLots(state, { onlyDirect: true });
  const pos = positions(state, book, today2, lotsInfo);
  const tot = totals(pos);
  let valueThen = 0, marketMove = 0, added = 0;
  const moveBy = {};
  for (const l of lotsInfo.lots) {
    const b = book.get(l.pid);
    const qThen = qtyOn(l, start2), qNow = qtyOn(l, today2);
    const pThen = b ? priceAt(b.series, start2) : null, pNow = b ? priceAt(b.series, today2) : null;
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
  const openedNow = openedSummary(state, book, today2, lotsInfo).items.filter((x) => x.sale.date > start2 && x.sale.date <= today2);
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
    alerts: triggeredAlerts(state, book),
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
  const x = String(s || "");
  return x.replace(/\s*\[[^\]]*\]/g, "").trim() || x;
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
  const day = (d) => String(d || "").split("-").reverse().slice(0, 2).map(Number).join("/");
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
    for (const a of r.upcoming) L.push(`  ${item(a)}, ${day(a.line.eta)}`);
  }
  if (r.overdue.length) {
    L.push("");
    L.push(t2("Overdue"));
    for (const a of r.overdue) L.push(`  ${item(a)}, ${day(a.line.eta)}${a.order.shop ? " (" + a.order.shop + ")" : ""}`);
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
  "{lang} price on CardTrader, {date}": "Prezzo {lang} su CardTrader, {date}",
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
  "{name} was due {date} from {shop}": "{name} era previsto per il {date} da {shop}",
  "{name} was due back from grading on {date}": "{name} doveva tornare dalla gradazione il {date}",
  "{name}: now {price}": "{name}: ora {price}",
  "{name}. You hold {n}.": "{name}. Ne hai {n}.",
  "{names} still owe {amount}": "{names} devono ancora {amount}",
  "{pack} per pack, {card} per card.": "{pack} a bustina, {card} a carta.",
  "{pack} per pack.": "{pack} a bustina.",
  "{pct}% above target": "{pct}% sopra l'obiettivo",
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
  "Add to watchlist": "Aggiungi agli osservati",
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
  "Cardmarket price, {date}": "Prezzo Cardmarket, {date}",
  "Cardmarket price, all languages together, {date}": "Prezzo Cardmarket, tutte le lingue insieme, {date}",
  "Cardmarket says {price} for all languages together. Enter what the {lang} one is worth, or look it up:": "Cardmarket dice {price} per tutte le lingue insieme. Inserisci quanto vale la versione {lang}, o cercala:",
  "Cardmarket, all languages": "Cardmarket, tutte le lingue",
  "Cardmarket, local store\u2026": "Cardmarket, negozio\u2026",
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
  "Change target": "Cambia obiettivo",
  "Change the target or stop watching": "Cambia l'obiettivo o smetti di osservare",
  "Change who owns what came out of it too": "Cambia anche di chi \xE8 quello che ne \xE8 uscito",
  "changed the group settings": "ha cambiato le impostazioni del gruppo",
  "Chart": "Grafico",
  "Cheapest {lang} copy": "La pi\xF9 economica in {lang}",
  "Cheapest {lang} copy on CardTrader, {date}": "La pi\xF9 economica in {lang} su CardTrader, {date}",
  "Cheapest copy on sale": "Copia pi\xF9 economica in vendita",
  "Cheapest on Cardmarket, {date}": "Il pi\xF9 economico su Cardmarket, {date}",
  "Cheapest on Cardmarket, any language, {date}": "Il pi\xF9 economico su Cardmarket, qualsiasi lingua, {date}",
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
  "Condition, language & storage (optional)": "Condizione, lingua e posizione (facoltativo)",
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
  "Edit": "Modifica",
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
  "Follow the price before you buy": "Segui il prezzo prima di comprare",
  "Follow the price of something you might buy. Set a target and Home tells you when it gets there.": "Segui il prezzo di qualcosa che potresti comprare. Metti un obiettivo e la Home ti avvisa quando ci arriva.",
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
  "Local shop, friend\u2026": "Negozio di fiducia, amico\u2026",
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
  "No target set": "Nessun obiettivo",
  "Nobody owes anything for it any more.": "Nessuno deve pi\xF9 niente per questo ordine.",
  "Nobody sells it at the usual price any more": "Nessuno lo vende pi\xF9 al prezzo di sempre",
  "Non-English / Asian": "Non inglese / Asiatico",
  "none left": "finito",
  "Not decided": "Da decidere",
  "Not here? Search everywhere": "Non c'\xE8? Cerca ovunque",
  "Not linked to Cardmarket": "Non collegato a Cardmarket",
  "Not linked to Cardmarket, so you enter its price by hand.": "Non collegato a Cardmarket, quindi il prezzo lo inserisci tu.",
  "not paid yet": "non ancora pagato",
  "Not paid yet": "Non ancora pagato",
  "Not set": "Non indicata",
  "Note": "Nota",
  "Notes": "Note",
  "Nothing here yet": "Ancora niente qui",
  "Nothing is out for grading right now.": "Al momento non c'\xE8 niente in gradazione.",
  "Nothing matches": "Nessun risultato",
  "Nothing matches these filters.": "Niente corrisponde a questi filtri.",
  "Nothing on the watchlist": "Nessun prodotto osservato",
  "Nothing on this day.": "Niente in questo giorno.",
  "Nothing opened yet": "Nessun articolo ancora aperto",
  "Nothing out for grading": "Niente in gradazione",
  "Often it is a worn copy, or one in another language.": "Spesso \xE8 una copia rovinata, o in un'altra lingua.",
  "On average it comes back worth {ev}. After the {fee} grading cost, that is {diff} compared with selling it as it is.": "In media torna con un valore di {ev}. Tolti {fee} di gradazione, sono {diff} rispetto a venderla cos\xEC com'\xE8.",
  "On centering alone, this {side} would pass for {grade}.": "Per la sola centratura, questo {side} andrebbe bene per un {grade}.",
  "On your watchlist": "Tra gli osservati",
  "On your watchlist, target {price}": "Tra gli osservati, obiettivo {price}",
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
  "Search your collection": "Cerca nella collezione",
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
  "Stop watching": "Smetti di osservare",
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
  "Target {price}": "Obiettivo {price}",
  "Tell me when it costs less than": "Avvisami quando costa meno di",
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
  "the shop": "il negozio",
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
  "This price mixes all languages. If the {lang} one is worth something else, enter it yourself.": "Questo prezzo mescola tutte le lingue. Se la versione {lang} vale altro, inseriscilo tu.",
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
  "Under your target": "Sotto il tuo obiettivo",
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
  "Watch a product": "Osserva un prodotto",
  "Watch it": "Osserva",
  "Watchlist": "Osservati",
  "Watchlist and target price": "Osservati e prezzo obiettivo",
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
  "Not found yet. Fill the frame, keep it straight and check the game.": "Non l'ho ancora trovata. Riempi la cornice, tieni la carta dritta e controlla il gioco.",
  "Added {name}": "Aggiunta: {name}",
  "No {game} card found in this photo. Try one taken straight from above, with the card filling most of it.": "In questa foto non trovo nessuna carta di {game}. Prova con una scattata dritta dall'alto, con la carta che la riempie quasi tutta.",
  "Settings": "Impostazioni",
  "What do you want to add?": "Cosa vuoi aggiungere?",
  "Point the camera at it": "Inquadrala con la fotocamera",
  "Add a card or box": "Aggiungi una carta o un box",
  "Search by name or number": "Cercala per nome o numero",
  "Opened a box": "Box aperto",
  "Sold": "Venduto",
  "Price to watch": "Prezzo da seguire",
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
  "Everything else": "Tutto il resto",
  "The same for the whole group": "Uguali per tutto il gruppo",
  "Centering, grading and price per pack": "Centratura, gradazione e prezzo a bustina",
  "Spreadsheet, save, restore or erase": "Foglio di calcolo, salva, ripristina o cancella",
  "Who shares the cash": "Chi divide i contanti",
  "Pulled from {name}": "Trovata in {name}",
  "From a box, since it was pulled": "Da un box, da quando \xE8 stata trovata",
  "From a box: the % starts from what the card was worth when it was pulled.": "Da un box: la % parte da quanto valeva la carta quando \xE8 stata trovata.",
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
  "Watching it": "La stai osservando",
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
  "Picture of something similar: there is none of this exact one yet.": "Foto simile: quella esatta non c'\xE8 ancora.",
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
  "Nothing found yet. Fit the page inside the lines and check the game.": "Ancora niente. Fai stare la pagina dentro le linee e controlla il gioco.",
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
  "The last {n} updates": "Gli ultimi {n} aggiornamenti"
};

// src/core/match.js
var STOP = /* @__PURE__ */ new Set(["the", "of", "and", "tcg", "card", "game", "trading", "pokemon", "pok\xE9mon", "one", "piece", "en", "english", "sv", "swsh"]);
function tokens(s) {
  return String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\[[^\]]*\]|\([^0-9)]*\)/g, " ").replace(/[^a-z0-9]+/g, " ").split(" ").filter((x) => x && !STOP.has(x));
}
function coverage(needle, hay) {
  const A = tokens(needle), B = new Set(tokens(hay));
  if (!A.length) return 0;
  return A.filter((x) => B.has(x)).length / A.length;
}
function nameScore(want, cand) {
  want = String(want || "").replace(/\(V\.\d+\)/g, " ");
  const W = new Set(tokens(want)), C = new Set(tokens(cand).filter((x) => !/^\d+$/.test(x)));
  if (!W.size || !C.size) return 0;
  let hit = 0;
  for (const x of C) if (W.has(x)) hit++;
  return 0.5 * hit / C.size + 0.5 * hit / W.size;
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
  const W = sealedTokens(cmName);
  const C = sealedTokens(candName);
  if (!W.length || !C.length) return 0;
  const scoreSide = (src, dst) => {
    let hits = 0;
    for (const a of src) {
      if (dst.some((b) => a === b)) hits += 1;
      else if (dst.some((b) => damerau1(a, b))) hits += 0.92;
    }
    return hits / src.length;
  };
  return 0.5 * scoreSide(W, C) + 0.5 * scoreSide(C, W);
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
    const id = code.slice(2), at = (size) => `https://cards.scryfall.io/${size}/front/${id[0]}/${id[1]}/${id}.jpg`;
    u = at("small");
    h = at("large");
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
var MIXED_SET = "Promos and special products";
var setOf = (row, cat) => {
  const x = cat && cat.exp && cat.exp[row[2]] || "";
  return x === MIXED_SET ? "" : x;
};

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
  ["AP Grading", /\bap grading/i]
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
  const after = s.slice(best.end, best.end + 40), near = s.slice(0, best.at).slice(-14);
  const m = GRADE.exec(after) || /(?:^|[^\d#€$.,/])(10|[1-9](?:[.,]5)?)(?:[.,]0)?\s*[-:|[(]?\s*$/.exec(near);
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
var setsOf = /* @__PURE__ */ new WeakMap();
function allSets(cat) {
  if (!cat || !Array.isArray(cat.rows)) return /* @__PURE__ */ new Map();
  if (setsOf.has(cat)) return setsOf.get(cat);
  const langs = inferExpLangs(cat), by = /* @__PURE__ */ new Map(), at = (k, id) => cat[k] && cat[k][id] || "";
  for (const r of cat.rows) {
    const id = String(r[2] ?? 0), name = at("exp", id);
    if (!name || name === MIXED_SET) continue;
    let s = by.get(id);
    if (!s) by.set(id, s = { id, name, nameIt: at("expIt", id), code: at("expCode", id), lang: langs[id] || "EU", cards: [], sealed: [] });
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
  const near = cat && cat.like && cat.like[row[0]];
  if (near) return { code: near, id: row[0], alike: true };
  const r = standIn(row, cat);
  return r ? { code: r[7], id: r[0], alike: true } : null;
}
function standIn(row, cat) {
  if (!row || row[7] || !cat || !Array.isArray(cat.rows)) return null;
  let by = likeOf.get(cat);
  if (!by) {
    by = /* @__PURE__ */ new Map();
    const put = (k, r) => {
      const a = by.get(k);
      if (a) a.push(r);
      else by.set(k, [r]);
    };
    for (const r of cat.rows) if (r[7]) {
      if (r[3]) put(boxKey(r), r);
      else {
        put(cardKey(r), r);
        put(nameKey(r), r);
      }
    }
    likeOf.set(cat, by);
  }
  const set2 = setOf(row, cat), price = rowPrice(row);
  const far = (r) => {
    const p = rowPrice(r);
    return (r[2] === row[2] ? 0 : set2 && setOf(r, cat) === set2 ? 1 : 3) + (p && price ? Math.min(3, Math.abs(Math.log(p / price))) : 2);
  };
  const best = (rows2) => (rows2 || []).reduce((a, r) => {
    const d = far(r);
    return !a || d < a.d ? { r, d } : a;
  }, null);
  if (!row[3]) return (best(by.get(cardKey(row))) || best(by.get(nameKey(row))) || {}).r || null;
  const same = best(by.get(boxKey(row)));
  if (same) return same.r;
  if (!set2) return null;
  const sets = allSets(cat), own = sets.get(String(row[2])), near = [own, ...[...sets.values()].filter((s) => s !== own && s.name === set2)].filter(Boolean);
  const boxes = near.flatMap((s) => [s.box, ...s.sealed]).filter((r) => r && r[7]);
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
  let s = n, before;
  do {
    before = s;
    s = s.replace(PRODUCT_WORD, "");
  } while (s !== before);
  return s.replace(/[\s:,-]+$/, "").trim();
};
var ZH_CODE = /^(?:CS|CSM|CSV|CBB|CSVH|CSVL|CSVE|CSVM|CSNC|151C)[\w.]*:/;
var SPECIAL = "Promos and special products";
function labelFromSealed(names) {
  const clean = names.map((raw) => decodeHtml(raw).replace(LANG_TAIL, "").replace(/\s*\[Fusion World\]/i, "").replace(/""/g, '"').replace(/\s+/g, " ").trim()).filter(Boolean);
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
function identifySets(rows2, { exp, expLang = {}, expCode = {}, expTotal = {}, refs, west = /* @__PURE__ */ new Set(), game = "" }) {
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
      const T = tokens(ref.name), N = new Set(tokens(names));
      const named = T.length ? T.filter((x) => N.has(x)).length / T.length : 0;
      const westOk = west.has(+e.id) ? ref.lang === "EU" ? 0.15 : -0.3 : game === "pokemon" && +e.id >= 3200 && ref.lang === "JP" ? 0.15 : 0;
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
      if (west.has(+e.id)) lang2 = "EU";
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
    if (!west.has(+e.id)) {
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
        const same = cands.filter((c) => codeOf2(c.num) === code && c.pid);
        if (code && same.length === 1 && group.filter((x) => codeOf2(x[1]) === code).length === 1) {
          r[7] = `3:${same[0].pid}`;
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
  let s = decodeHtml(name).replace(/\(\s*[A-Z]{2,4}-20\d\d\s*\)/g, " ").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\[[^\]]*(?:edition|unlimited|english|fusion world)[^\]]*\]/g, " ").replace(LANG_WORD, " ").replace(/['\u2018\u2019\u00b4`]/g, "").replace(/\bone piece(?: card game)?\b|\bdragon ball super\b|\bmagic:? the gathering\b|\byu-?gi-?oh\b/g, " ").replace(/\bpre-?release\b/g, "prerelease").replace(/\bsingle[- ]pack\b/g, "1 pack").replace(/\bset boosters?\b/g, "setbooster booster").replace(/\belite trainer box\b/g, "etb").replace(/\bfat pack(?: bundle)?\b/g, "fatpack").replace(/\bbooster (?:packs? box|packs? display|display box|display)\b/g, "booster box").replace(/\bbooster packs?\b/g, "booster");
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
function findBoxes(cat, { west, asia = null, known = {} }) {
  const byId = new Map([...west.boxes, ...asia ? asia.boxes : []].map((b) => [b.id, b]));
  const how = (w) => (west.by.get(w) || []).length + (asia && asia.by.get(w) || []).length;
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
    const before = r[7] || "", abroad = lang2 !== "EU" && lang2 !== "EN", list2 = ASIA.has(lang2) && asia ? asia : west;
    const hit = byId.has(known[r[0]]) ? { id: known[r[0]], sure: true } : sameBox(r[1], set2, list2);
    const exact = hit && hit.sure && (list2 === asia ? lang2 === "JP" || lang2 === "NON_EN" : !abroad);
    if (exact) {
      r[7] = `3:${hit.id}`;
      n.own++;
      if (before && before !== r[7]) n.corrected++;
      continue;
    }
    if (before && !/^3:/.test(before)) {
      n.own++;
      continue;
    }
    const near = hit ? `3:${hit.id}` : before;
    r[7] = "";
    const fit = !near ? 0 : hit ? 2 : related(r, near);
    if (fit === 2) {
      like[r[0]] = near;
      n.like++;
    } else if (fit) n.weak[r[0]] = near;
  }
  return n;
}
var typeOf = (r) => {
  const s = boxWords(r[1]), has = (w) => s.includes(w);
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
var INSTEAD = { box: ["box", "etb", "bundle", "booster"], case: ["case", "box", "etb", "booster"], booster: ["booster", "blister", "box"], etb: ["etb", "box", "gift"], bundle: ["bundle", "box", "booster"], blister: ["blister", "booster"], gift: ["gift", "etb", "box"], tin: ["tin"], deck: ["deck"], other: [] };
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
  const bySet = /* @__PURE__ */ new Map(), family = /* @__PURE__ */ new Map(), line = /* @__PURE__ */ new Map(), named = /* @__PURE__ */ new Map();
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
      push(family, kin(r), r);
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
    let hit = nearest(family.get(kin(r)), r);
    if (!hit) {
      const e = String(r[2]), home = twins.has(e) ? e : (cat.exp && cat.exp[e] && named.get(`${cat.exp[e]}|${ASIA.has(langOf(r))}`) || [])[0];
      const mine = ASIA.has(langOf(r)), types = INSTEAD[typeOf(r)];
      const from = (set2, type) => {
        const same = (bySet.get(set2) || []).filter((x) => x[7] && typeOf(x) === type);
        return same.find((x) => ASIA.has(langOf(x)) === mine) || same[0];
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
function parseCmName(raw) {
  const traits = [];
  const br = /\[([^\]]+)\]/g;
  let m;
  while ((m = br.exec(raw)) !== null) {
    const inside = m[1].trim();
    if (inside.includes("|") || inside.length > 3) {
      for (const p of inside.split("|")) {
        const tr = norm(p);
        if (tr) traits.push(tr);
      }
    }
  }
  const base = norm(
    raw.replace(/\[[^\]]*\]|\([^)]*\)/g, " ").replace(/\bLv\.\s*(\d+|X)\b/gi, (_, lv) => lv.toUpperCase() === "X" ? " lv x" : " ").replace(/\b(PSA|BGS|CGC|SGC)\s*\d+(\.\d)?\b/gi, " ")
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
  const load = async (lang2) => {
    const groups = [], byGroup = /* @__PURE__ */ new Map();
    for (const [cat, l] of REF_CATS[game] || []) {
      if (l !== lang2) continue;
      const x = await fetchTcgcsvCategory(tcgcsvBase, cat, getJson2);
      groups.push(...x.groups);
      for (const [k, v] of x.byGroup) byGroup.set(k, v);
    }
    return groups.length ? usBoxes(groups, byGroup) : null;
  };
  return { west: await load("EU"), asia: await load("JP") };
}
async function completeCatalog(game, rows2, exp, { tcgcsvBase, getJson: getJson2, log: log2, expLang, expCode, expTotal, west, last = true }) {
  try {
    const refs = [];
    for (const [cat, lang2] of REF_CATS[game] || []) {
      const { groups, byGroup } = await fetchTcgcsvCategory(tcgcsvBase, cat, getJson2);
      refs.push(...buildRefs(groups, byGroup, { cat, lang: lang2 }));
    }
    const match = identifySets(rows2, { exp, expLang, expCode, expTotal, refs, west, game });
    if (!last) return;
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
async function enrichPokemonCatalog(rows2, exp, { tcgcsvBase, getJson: getJson2, log: log2, expLang = null, expIt = null, west = null }) {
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
    for (const [p, raw] of ptcgFiles) {
      const setId = p.slice(9, -5).toLowerCase();
      for (const c of JSON.parse(raw)) {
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
        if (!isAsia && west) west.add(cmExp);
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
      const nameEn = nameEnRaw ? norm(nameEnRaw) : "";
      const nameIt = extractLangName(nb && nb[1], "it");
      const traits = [];
      for (const b of txt.matchAll(/name\s*:\s*\{([\s\S]*?)\}/g)) {
        if (nb && b.index === nb.index) continue;
        const m = extractLangName(b[1], "en");
        if (m) traits.push(norm(m));
      }
      const imgCode = buildImgCode({ isAsia: setInfo.isAsia, serieId: setInfo.serieId, setId: setInfo.setId, localId, txt, datas, ptcgImg });
      const cardObj = { localId, rarity, nameEn, nameIt, traits, setId: setInfo.setId, cmExp: setInfo.cmExp, imgCode };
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
  const A = tokens(decodeHtml(needle));
  const B = tokens(decodeHtml(hay));
  if (!A.length || !B.length) return 0;
  let hits = 0;
  for (const a of A) {
    if (B.some((b) => a === b)) hits += 1;
    else if (a.length >= 5 && B.some((b) => b.length >= 5 && damerau1(a, b))) hits += 0.92;
  }
  return hits / A.length;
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

// robot/links.js
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { Readable } from "node:stream";
import { createGunzip } from "node:zlib";
var HEADERS2 = { "User-Agent": "sleeved-price-robot/1.0 (personal collection tracker)", Accept: "application/json" };
var plain4 = (s) => String(s).replace(/\([^)]*\)|\[[^\]]*\]/g, " ");
var codeOf = (s) => (String(s).match(/\(([A-Z]{1,5}\d{0,3}-\d{2,3}[A-Z]?)\b/i) || [])[1] || "";
function fits(row, us) {
  if (!us || !us.seen) return false;
  const code = codeOf(row[1]);
  if (code && us.number && us.number.toUpperCase() !== code.toUpperCase()) return false;
  return Math.max(coverage(plain4(row[1]), us.name), coverage(plain4(us.name), row[1])) >= 0.5;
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
    else if (fits(r, usList.get(to))) r[7] = `3:${to}`;
    else continue;
    n++;
  }
  return n;
}
async function scryfallLinks(usList, { get: get3 = fetch } = {}) {
  const load = async (url, ms) => {
    const r = await get3(url, { headers: HEADERS2, signal: AbortSignal.timeout(ms) });
    if (!r.ok) throw new Error(`${r.status} for ${url}`);
    return r;
  };
  const files = (await (await load("https://api.scryfall.com/bulk-data", 2e4)).json()).data || [];
  const file2 = files.find((f) => f.type === "default_cards");
  if (!file2 || !file2.jsonl_download_uri) throw new Error("Scryfall has no card list");
  const res = await load(file2.jsonl_download_uri, 12e4), links = {};
  for await (const line of readline.createInterface({ input: Readable.fromWeb(res.body).pipe(createGunzip()), crlfDelay: Infinity })) {
    if (line.length < 10) continue;
    const c = JSON.parse(line), us = c.tcgplayer_id && usList.get(+c.tcgplayer_id);
    if (!c.cardmarket_id) continue;
    if (us && us.seen) links[c.cardmarket_id] = +c.tcgplayer_id;
    else if (/^(?:highres_scan|lowres)$/.test(c.image_status) && /^[0-9a-f-]{36}$/.test(c.id)) links[c.cardmarket_id] = `5:${c.id}`;
  }
  return links;
}
var fileOf = (hist) => path.join(hist, "links.json");
function readLinks(hist) {
  try {
    return JSON.parse(fs.readFileSync(fileOf(hist), "utf8")) || {};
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
      const at = empty.get(+id), had = links[id];
      if (!had && !at) continue;
      const own = pic && at && boxLangs.size < 2 && Math.max(coverage(plain4(at.r[1]), pic[1]), coverage(plain4(pic[1]), at.r[1])) >= 0.5 ? pic[0] : "";
      const useful = us && (!at || !at.us || fits(at.r, at.us.get(us)));
      const want = useful ? us : own || (typeof had === "string" ? had : us) || had;
      if (want && want !== had) {
        links[id] = want;
        n++;
      }
    }
  }
  if (n) fs.writeFileSync(fileOf(hist), JSON.stringify(links));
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
function isReliableCtQuote(ctQuote, cmQuote, lang2 = "") {
  if (!ctQuote || !(ctQuote.trend > 0)) return false;
  const count = +ctQuote.count || 0;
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
function ctClient({ token, baseUrl = "https://api.cardtrader.com/api/v2", pause = 110, timeout = 15e3 }) {
  const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(baseUrl);
  return async (endpoint) => {
    const url = `${baseUrl.replace(/\/$/, "")}${endpoint}`;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        if (!isLocal) await sleep(pause);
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
async function fetchCardTraderLangQuotes(state, { token, baseUrl = "https://api.cardtrader.com/api/v2", bpCache = {}, today: today2, log: log2 = console.log, catalogsByGame = null, baseQuotes = null }) {
  if (!token) {
    log2("cardtrader: CARDTRADER_TOKEN not set, skipping per-language quotes");
    return { quotes: {}, fetched: 0, mapped: 0 };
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
  const lotLangsByPid = /* @__PURE__ */ new Map();
  for (const o of list(state, "orders")) {
    for (const l of o.lines || []) {
      if (!l || l.state === "cancelled" || !l.pid || !l.lang) continue;
      let set2 = lotLangsByPid.get(l.pid);
      if (!set2) {
        set2 = /* @__PURE__ */ new Set();
        lotLangsByPid.set(l.pid, set2);
      }
      set2.add(l.lang);
    }
  }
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
    if (rowLang === lang2 || rowLang === "NON_EN" && lang2 === "JP") {
      log2(`cardtrader skip dedicated ${lang2} CM product: ${p.game}:${p.cm.id} (${p.name})`);
      continue;
    }
    const key = cmLangKey(p, lang2);
    if (!key || targetMap.has(key)) continue;
    targetMap.set(key, { key, product: p, lang: lang2 });
  }
  const targets = [...targetMap.values()];
  if (!targets.length) return { quotes: {}, fetched: 0, mapped: 0 };
  const ctGet = ctClient({ token, baseUrl });
  const needsDiscovery = targets.some(({ product: p }) => {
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
  for (const { product: p } of targets) {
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
  const quotes = {};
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
      const cmQ = baseQuotes ? baseQuotes[cmKey(p)] : null;
      if (!isReliableCtQuote(q, cmQ, lang2)) {
        log2(`cardtrader skipped inflated/thin ${key} (CT \u20AC${q.trend} x${q.count} vs CM \u20AC${cmQ && (cmQ.trend || cmQ.low) || "?"})`);
        continue;
      }
      quotes[key] = { ...q, bpId: usedBpId };
      fetched++;
    }
  }
  log2(`cardtrader: priced ${fetched}/${targets.length} language-specific products (${mapped} mapped)`);
  return { quotes, fetched, mapped };
}

// robot/offers.js
import fs2 from "node:fs";
import path2 from "node:path";
import { gzipSync } from "node:zlib";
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
    if (!groups.has(key)) groups.set(key, { lang: lang2, foil, all: [], mint: [], copies: 0, sellers: /* @__PURE__ */ new Set() });
    const g = groups.get(key);
    g.all.push(eur);
    if (GOOD.test(String(props.condition || it.condition || ""))) g.mint.push(eur);
    g.copies += Math.max(1, Math.round(+it.quantity || 1));
    if (it.user && it.user.id != null) g.sellers.add(it.user.id);
  }
  const rows2 = [...groups.values()].map((g) => {
    g.all.sort((a, b) => a - b);
    return [card, g.lang, g.foil, g.all.length, g.copies, g.sellers.size, g.all[0], g.all[2] ?? null, g.all[9] ?? null, g.mint.length, g.mint.length ? Math.min(...g.mint) : null];
  });
  return { rows: rows2, graded, slabs };
}
function setsForTonight(expansions, gameOf, nightly, today2) {
  const day = Math.floor(Date.parse(today2) / 864e5) % 7;
  const mine = expansions.filter((e) => gameOf.has(+e.game_id));
  const newest = (a, b) => +b.id - +a.id;
  const every = mine.filter((e) => nightly.includes(gameOf.get(+e.game_id))).sort(newest);
  const rest = mine.filter((e) => !nightly.includes(gameOf.get(+e.game_id)) && +e.id % 7 === day).sort(newest);
  return [...every, ...rest];
}
async function saveOffers({ token, baseUrl, games = [], nightly = [], minutes = 6, pause = 250, out, today: today2, log: log2 = console.log }) {
  const t0 = Date.now();
  const ask = ctClient({ token, baseUrl, pause, timeout: 3e4 });
  const gameOf = /* @__PURE__ */ new Map();
  for (const g of toArr(await ask("/games"))) {
    const label = `${g.name || ""} ${g.display_name || ""}`.trim();
    const mine = games.find((k) => CT_GAME_RE[k] && CT_GAME_RE[k].test(label));
    if (mine) gameOf.set(+g.id, mine);
  }
  const sets = setsForTonight(toArr(await ask("/expansions")), gameOf, nightly, today2);
  const res = { date: today2, fields: FIELDS, rows: [], graded: {}, slabFields: SLAB_FIELDS, slabs: [], cards: [], sets: {} };
  const pics = /* @__PURE__ */ new Map();
  let read = 0, failed = 0, inRow = 0, next = 0, stop = "", like = "";
  const readSet = async (e) => {
    const forSale = await ask(`/marketplace/products?expansion_id=${e.id}`);
    const cards = toArr(await ask(`/blueprints/export?expansion_id=${e.id}`));
    for (const [card, items] of Object.entries(forSale && !Array.isArray(forSale) ? forSale : {})) {
      if (!Array.isArray(items) || !items.length) continue;
      const s = sumOffers(+card, items);
      for (const r of s.rows) res.rows.push(r);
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
  const zipped = gzipSync(JSON.stringify(res), { level: 9 });
  fs2.writeFileSync(path2.join(out, "offers.json.gz"), zipped);
  const named = res.slabs.filter((x) => x[4]).length;
  log2(`offers: ${read} of ${sets.length} sets, ${res.rows.length} rows for ${new Set(res.rows.map((r) => r[0])).size} cards${failed ? `, ${failed} sets failed` : ""}, ${Math.round(zipped.length / 1024)} KB, ${res.slabs.length} graded copies (${named} with a clear grade), ${Math.round((Date.now() - t0) / 1e3)} seconds`);
  return { ...res, pics };
}

// robot/graded.js
import fs3 from "node:fs";
import path3 from "node:path";
import { execFileSync } from "node:child_process";
var KEEP_DAYS = 10;
function lastPublished(root, log2 = () => {
}) {
  let ready = false;
  return (game) => {
    try {
      if (!ready) {
        execFileSync("git", ["fetch", "-q", "--depth=1", "origin", "market"], { cwd: root, timeout: 9e4, stdio: "pipe" });
        ready = true;
      }
      return JSON.parse(execFileSync("git", ["show", `FETCH_HEAD:graded-${game}.json`], { cwd: root, maxBuffer: 1 << 28, stdio: "pipe" }).toString());
    } catch (e) {
      log2(`graded: no earlier list for ${game}`);
      return null;
    }
  };
}
function gradedCards(game, res, cat, before, today2) {
  const byId = cat ? new Map(cat.rows.map((r) => [+r[0], r])) : /* @__PURE__ */ new Map(), langs = cat ? inferExpLangs(cat) : {};
  const fits2 = (id, lang2) => {
    const r = byId.get(id);
    return !lang2 || rowMatchesLangFilter(detectRowLang(r, (cat.exp || {})[r[2]] || "", langs[r[2]] || ""), lang2);
  };
  const info = new Map(res.cards.map((c) => [c[0], c])), found = /* @__PURE__ */ new Map();
  for (const [card, lang2, foil, price, co, grade] of res.slabs) {
    const c = info.get(card);
    if (!co || !c || (res.sets[c[1]] || [])[0] !== game) continue;
    const pages2 = c[2].filter((id) => byId.has(id)), own = pages2.filter((id) => fits2(id, lang2));
    const page = own.length === 1 ? own[0] : !own.length && pages2.length === 1 ? pages2[0] : null;
    if (!page) continue;
    if (!found.has(page)) found.set(page, { s: c[1], g: /* @__PURE__ */ new Map() });
    const g = found.get(page).g, k = [co, grade, lang2, foil].join("|"), x = g.get(k);
    if (!x) g.set(k, [co, grade, lang2, foil, price, 1]);
    else {
      x[4] = Math.min(x[4], price);
      x[5]++;
    }
  }
  const cards = {};
  for (const [id, o] of Object.entries(before && before.cards || {})) {
    if (!res.sets[o.s] && byId.has(+id) && (Date.parse(today2) - Date.parse(o.d)) / 864e5 <= KEEP_DAYS) cards[id] = o;
  }
  for (const [id, { s, g }] of found) cards[id] = { s, d: today2, l: [...g.values()].sort((a, b) => gradeWorth(b[1]) - gradeWorth(a[1]) || b[4] - a[4]) };
  return { game, updated: today2, cards };
}
function saveGraded({ res, catalogs, before, out, today: today2, log: log2 = console.log }) {
  const said2 = [];
  for (const [game, cat] of catalogs) {
    const made = gradedCards(game, res, cat, before(game), today2), n = Object.keys(made.cards).length;
    if (!n) continue;
    fs3.writeFileSync(path3.join(out, `graded-${game}.json`), JSON.stringify(made));
    said2.push(`${game} ${n}`);
  }
  log2(`graded: cards with graded copies for sale: ${said2.join(", ") || "none"}`);
}

// robot/scan.js
import fs4 from "node:fs";
import path4 from "node:path";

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
  const load = (at) => simd(0, 0, at), plus = simd(228), times = simd(230), sums = [5, 6, 7, 8];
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
    ...sums.flatMap((k, i) => [...get2(k), ...get2(4), ...load(i * 16), ...get2(3), ...load(i * 16), ...times, ...plus, ...set(k)]),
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

// robot/pictures.js
import zlib2 from "node:zlib";
function readPicture(buf) {
  if (buf[0] === 255 && buf[1] === 216) return readJpeg(buf);
  if (buf.length > 8 && buf.readUInt32BE(0) === 2303741511) return readPng(buf);
  throw new Error("unknown picture type");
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
  const raw = zlib2.inflateSync(Buffer.concat(data)), px = new Uint8Array(w * h * 3), bpp = Math.max(1, n * depth / 8);
  let at = 0;
  const pass = (x0, y0, dx, dy) => {
    const pw = Math.ceil((w - x0) / dx), ph = Math.ceil((h - y0) / dy);
    if (pw <= 0 || ph <= 0) return;
    const stride = Math.ceil(pw * n * depth / 8);
    let prev = new Uint8Array(stride);
    for (let y = 0; y < ph; y++) {
      const f = raw[at++], line = new Uint8Array(raw.subarray(at, at + stride));
      at += stride;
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
  let bits = 0, have = 0, run = 0, over = false;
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
    if (run) {
      run--;
      return;
    }
    for (let k = from; k <= to && !over; ) {
      const s = symbol(c.ac), r = s >> 4, n = s & 15;
      if (!n) {
        if (r < 15) {
          run = (1 << r) - 1 + (r ? take(r) : 0);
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
    if (!run) {
      while (k <= to && !over) {
        const s = symbol(c.ac);
        let r = s >> 4, v = 0;
        if (s & 15) v = bit() ? one2 : -one2;
        else if (r < 15) {
          run = (1 << r) + (r ? take(r) : 0);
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
    if (run) {
      for (; k <= to; k++) {
        const i = o + ZIG[k];
        if (z[i]) refine(i);
      }
      run--;
    }
  };
  const one = !frame.late ? whole : from === 0 ? high ? dcMore : dcFirst : high ? acMore : acFirst;
  const alone = scan.length === 1, c0 = scan[0];
  const total = alone ? c0.ow * c0.oh : frame.cols * frame.rows;
  for (const c of scan) c.pred = 0;
  for (let i = 0; i < total; i++) {
    if (restart && i && i % restart === 0) {
      have = 0;
      run = 0;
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
  const at = (c, x, y) => c.out[(y * c.sy / f.my | 0) * c.bw * 8 + (x * c.sx / f.mx | 0)];
  for (let y = 0, o = 0; y < f.h; y++) for (let x = 0; x < f.w; x++, o += 3) {
    const l = at(Y, x, y), cb = B ? at(B, x, y) - 128 : 0, cr = R ? at(R, x, y) - 128 : 0;
    px[o] = l + 1.402 * cr;
    px[o + 1] = l - 0.344136 * cb - 0.714136 * cr;
    px[o + 2] = l + 1.772 * cb;
  }
  return { w: f.w, h: f.h, ch: 3, px };
}

// robot/scan.js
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
var address = (code) => code.startsWith("0:") ? `https://assets.tcgdex.net/${code.slice(2)}/low.jpg` : code.startsWith("2:") ? `https://images.pokemontcg.io/${code.slice(2)}.png` : code.startsWith("3:") ? `https://tcgplayer-cdn.tcgplayer.com/product/${code.slice(2)}_200w.jpg` : code.startsWith("4:") ? `https://optcgapi.com/media/static/Card_Images/${code.slice(2)}.jpg` : /^https:/.test(code) ? code : "";
async function updateScan(catalogs, { app, hist, out, today: today2, log: log2, limit = 1500, seconds = 180, get: get3 = fetch }) {
  const headers = { "User-Agent": "sleeved-price-robot/1.0 (personal collection tracker)" };
  const load = async (url, extra = {}) => {
    const r = await get3(url, { headers: { ...headers, ...extra }, signal: AbortSignal.timeout(2e4) });
    if (!r.ok) throw Object.assign(new Error(`${r.status} for ${url}`), { status: r.status });
    return { status: r.status, buf: Buffer.from(await r.arrayBuffer()) };
  };
  const index = JSON.parse((await load(`${app}/scan/index.json`)).buf.toString("utf8"));
  const tb = (await load(`${app}/scan/${index.table}`)).buf;
  const raw = new Float32Array(tb.buffer.slice(tb.byteOffset, tb.byteOffset + tb.length)), feats = CELLS_X * CELLS_Y * 3;
  const table = { dim: index.dim, mu: raw.subarray(0, feats), v: raw.subarray(feats) };
  if (raw.length !== feats * (index.dim + 1)) throw new Error("the picture data does not fit this robot");
  const file2 = path4.join(hist, "scan.json");
  let mem = null;
  try {
    mem = JSON.parse(fs4.readFileSync(file2, "utf8"));
  } catch {
  }
  if (!mem || mem.table !== index.table) mem = { table: index.table, p: {}, miss: {} };
  const until = Date.now() + seconds * 1e3, missed = {};
  const old = new Date(Date.parse(today2) - RETRY_DAYS * 864e5).toISOString().slice(0, 10);
  for (const [game, cat] of catalogs) {
    const base = /* @__PURE__ */ new Set();
    for (const p of index.games[game] || []) {
      const { status, buf } = await load(`${app}/scan/${p.f}`, { Range: `bytes=0-${p.c + 3}` });
      const len = buf.readUInt32LE(0);
      if (status !== 206 && buf.length < len + 4) throw new Error(`short file ${p.f}`);
      for (const c of JSON.parse(buf.toString("utf8", 4, 4 + len))) base.add(c);
    }
    const codes = [...new Set(cat.rows.filter((r) => r[3] === 0 && r[7] && !base.has(r[7]) && !(cat.noScan && cat.noScan.has(r[7]))).map((r) => r[7]))];
    const had = mem.p[game] || {}, now = {};
    for (const c of codes) if (had[c]) now[c] = had[c];
    const todo = codes.filter((c) => !now[c] && !(mem.miss[c] > old) && address(c)).slice(-limit);
    for (const c of codes) if (!now[c] && mem.miss[c] > old) missed[c] = mem.miss[c];
    let added = 0;
    const work = async () => {
      while (todo.length && Date.now() < until) {
        const c = todo.pop();
        try {
          const { buf } = await load(address(c));
          now[c] = Buffer.from(describe(cells(readPicture(buf)), table).buffer).toString("base64");
          added++;
        } catch (e) {
          if (!/abort|timeout|fetch failed/i.test(`${e.name} ${e.message}`)) missed[c] = today2;
        }
      }
    };
    await Promise.all(Array.from({ length: 8 }, work));
    mem.p[game] = now;
    const all = Object.keys(now);
    if (all.length) fs4.writeFileSync(path4.join(out, `scan-${game}.json`), JSON.stringify({ table: index.table, codes: all, p: Buffer.concat(all.map((c) => Buffer.from(now[c], "base64"))).toString("base64") }));
    if (added || todo.length) log2(`${game}: ${added} new cards can be scanned${todo.length ? `, ${todo.length} left for tomorrow` : ""}`);
  }
  mem.miss = missed;
  fs4.writeFileSync(file2, JSON.stringify(mem));
}

// robot/update.src.mjs
var ROOT = process.env.DATA_DIR || ".";
var OUT = path5.join(ROOT, "_market");
var HIST = path5.join(ROOT, "history");
var BASE = process.env.CM_BASE || "https://downloads.s3.cardmarket.com/productCatalog";
var TCGCSV = process.env.TCGCSV_BASE || "https://tcgcsv.com/tcgplayer";
var APP = process.env.APP_BASE || "https://edus1898.github.io/sleeved";
var KEEP_DAYS2 = 400;
var today = process.env.ROBOT_DATE || isoDate(/* @__PURE__ */ new Date());
var readJson = (p, fallback) => {
  try {
    return JSON.parse(fs5.readFileSync(p, "utf8"));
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
async function getJson(url, optional = false) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": "sleeved-price-robot/1.0 (personal collection tracker)" } });
      if (res.status === 404 || res.status === 403) {
        if (optional) return null;
        throw new Error(`${res.status} for ${url}`);
      }
      if (!res.ok) throw new Error(`${res.status} for ${url}`);
      return await res.json();
    } catch (e) {
      if (attempt === 3) {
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
      const first = split[0];
      let k = 0;
      while (k < first.length && split.every((w) => w[k] === first[k])) k++;
      label = first.slice(0, k).join(" ");
    }
    if (!label) label = names.sort((a, b) => a.length - b.length)[0].replace(tail, "");
    label = label.replace(/[\s:,-]+$/, "").trim();
    if (label.length >= 2) out[id] = label.slice(0, 60);
  }
  return out;
}
function loadHistory() {
  const all = {};
  if (!fs5.existsSync(HIST)) return all;
  for (const f of fs5.readdirSync(HIST).filter((x) => /^\d{4}-\d{2}\.json$/.test(x)).sort()) {
    const j = readJson(path5.join(HIST, f), {});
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
function buildTracked(history, quotes, updated) {
  const from = addDays(today, -(KEEP_DAYS2 - 1));
  const dates = /* @__PURE__ */ new Set();
  for (const key of Object.keys(history)) for (const d2 of Object.keys(history[key])) if (d2 >= from && d2 <= today) dates.add(d2);
  const d = [...dates].sort();
  const idx = new Map(d.map((x, i) => [x, i]));
  const p = {};
  for (const key of Object.keys(history)) {
    const t2 = new Array(d.length).fill(null), l = new Array(d.length).fill(null);
    let any = false;
    for (const [day, v] of Object.entries(history[key])) {
      const i = idx.get(day);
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
      const im = hit[7] ? expandImg(hit[7], hit[0]) : null, near = im ? null : pictureFor(hit, cat);
      out[l.id] = {
        q: l.name,
        game: o.game,
        kind: o.kind || "other",
        cmId: hit[0],
        cmName: hit[1],
        u: im ? im.u : null,
        h: im ? im.h : null,
        ...near ? { like: expandImg(near.code, near.id).u } : {},
        checked: checkDate
      };
    }
  }
  return out;
}
async function main() {
  const config = readJson(path5.join(ROOT, "robot", "config.json"), {});
  const games = gamesFor(config);
  const state = normalize(readJson(path5.join(ROOT, "data.json"), {}));
  const allProducts = list(state, "products");
  const products = allProducts.filter((p) => p.cm && p.cm.id && p.kind !== "graded");
  setLang(config.language === "it" ? "it" : "en", config.language === "it" ? IT : {});
  fs5.mkdirSync(OUT, { recursive: true });
  fs5.mkdirSync(HIST, { recursive: true });
  const month = today.slice(0, 7);
  const shardPath = path5.join(HIST, `${month}.json`);
  const shard = readJson(shardPath, {});
  const quotes = {};
  let priced = 0;
  const failed = [];
  const catalogImgs = /* @__PURE__ */ new Map();
  const catalogsByGame = /* @__PURE__ */ new Map();
  const usLists = /* @__PURE__ */ new Map(), saveCatalog = /* @__PURE__ */ new Map();
  const shouldEnrich = !process.env.CM_BASE || process.env.CATALOG_ENRICH === "1";
  for (const [game, id] of Object.entries(games)) {
    if (!id) continue;
    let guide;
    try {
      guide = parseGuide(await getJson(`${BASE}/priceGuide/price_guide_${id}.json`));
    } catch (e) {
      failed.push(game);
      log(`price guide for ${game} failed: ${e.message}`);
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
        const expLang = {}, expCode = {}, expTotal = {}, west = /* @__PURE__ */ new Set();
        if (shouldEnrich) {
          const complete = (last) => completeCatalog(game, out, exp, { tcgcsvBase: TCGCSV, getJson, log, expLang, expCode, expTotal, west, last });
          if (game !== "pokemon") await complete(false);
          if (game === "pokemon") await enrichPokemonCatalog(out, exp, { tcgcsvBase: TCGCSV, getJson, log, expLang, expIt, west });
          else if (game === "onepiece") await enrichOnePieceCatalog(out, exp, { tcgcsvBase: TCGCSV, getJson, log, expLang });
          else if (game === "riftbound") await enrichRiftboundCatalog(out, exp, { tcgcsvBase: TCGCSV, getJson, log });
          else if (game === "dragonball") await enrichDragonBallCatalog(out, exp, { tcgcsvBase: TCGCSV, getJson, log });
          await complete(true);
        }
        const noScan = /* @__PURE__ */ new Set(), like = {};
        if (shouldEnrich) {
          try {
            const us = await usCards(game, { tcgcsvBase: TCGCSV, getJson });
            usLists.set(game, us);
            const gone = dropEmpty(out, us);
            let more = 0;
            const lists = await boxLists(game, { tcgcsvBase: TCGCSV, getJson });
            let weak = {};
            if (lists.west) {
              let known = {};
              if (game === "magic") try {
                known = await mtgjsonBoxes();
              } catch (e) {
                log("magic: MTGJSON did not answer:", e.message);
              }
              const b = findBoxes({ rows: out, exp, expLang, like }, { ...lists, known });
              weak = b.weak;
              log(`${game}: ${b.own} boxes with their own picture (${b.corrected} corrected), ${b.like} with a similar one`);
            }
            if (game === "magic") {
              const had = new Set(out.map((r) => r[7]));
              try {
                more += fillPictures(out, await scryfallLinks(us), us);
              } catch (e) {
                log("magic: Scryfall did not answer:", e.message);
              }
              for (const r of out) if (r[7] && !had.has(r[7])) noScan.add(r[7]);
            }
            const links = readLinks(HIST);
            more += fillPictures(out, links, us);
            for (const x of Object.values(links)) if (/^https:/.test(x)) noScan.add(x);
            const similar = likeBoxes({ rows: out, exp, expLang, like }, weak);
            log(`${game}: ${similar} more boxes with a similar picture, ${out.filter((r) => r[3] === 1 && !r[7] && !like[r[0]]).length} of ${sealed.length} without any`);
            log(`${game}: ${more} more pictures by number, ${gone} that do not exist left out, ${out.filter((r) => !r[7]).length} of ${out.length} still without`);
          } catch (e) {
            log(`${game}: no more pictures tonight:`, e.message);
          }
        }
        catalogsByGame.set(game, { game, rows: out, exp, expLang, expIt, cats, noScan, like });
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
        if (Object.keys(like).length) catPayload.like = like;
        saveCatalog.set(game, () => fs5.writeFileSync(path5.join(OUT, `catalog-${game}.json`), JSON.stringify(catPayload)));
        saveCatalog.get(game)();
        log(`${game}: catalog with ${out.length} products`);
      }
    }
  }
  const ctToken = process.env.CARDTRADER_TOKEN || "";
  const ctBase = process.env.CT_BASE || "https://api.cardtrader.com/api/v2";
  if (ctToken) {
    const bpPath = path5.join(HIST, "ct-blueprints.json");
    const bpCache = readJson(bpPath, {});
    try {
      const ct = await fetchCardTraderLangQuotes(state, { token: ctToken, baseUrl: ctBase, bpCache, today, log, catalogsByGame, baseQuotes: quotes });
      for (const [k, q] of Object.entries(ct.quotes)) {
        quotes[k] = q;
        (shard[k] ||= {})[today] = [q.trend, q.low, null, null, null];
      }
      fs5.writeFileSync(bpPath, JSON.stringify(bpCache));
    } catch (e) {
      log("cardtrader lookup failed:", e.message);
    }
  }
  fs5.writeFileSync(shardPath, JSON.stringify(shard));
  const history = loadHistory();
  const updated = (/* @__PURE__ */ new Date()).toISOString();
  const tracked = buildTracked(history, quotes, updated);
  if (config.pictures !== false) {
    const imgPath = path5.join(HIST, "images.json");
    const cache = readJson(imgPath, {});
    try {
      await findImages(allProducts, cache, catalogImgs, catalogsByGame);
    } catch (e) {
      log("picture lookup failed:", e.message);
    }
    fs5.writeFileSync(imgPath, JSON.stringify(cache));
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
    const cat = catalogsByGame.get(p.game), near = cat && pictureFor(cat.rows.find((r) => +r[0] === +p.cm.id), cat);
    const im = near && near.alike && expandImg(near.code, near.id);
    if (im) tracked.like[p.id] = im.u;
  }
  if (config.scan !== false && !process.env.CM_BASE) {
    try {
      await updateScan(catalogsByGame, { app: APP, hist: HIST, out: OUT, today, log });
    } catch (e) {
      log("card scanning data skipped:", e.message);
    }
  }
  tracked.orderImg = resolveOrderImages(state, catalogsByGame, today);
  tracked.orderChecked = today;
  fs5.writeFileSync(path5.join(OUT, "tracked.json"), JSON.stringify(tracked));
  log(`${priced} of ${products.length} tracked products priced for ${today}`);
  const s = settings(state);
  const nf = new Intl.NumberFormat(config.language === "it" ? "it-IT" : "en-IE", { style: "currency", currency: s.currency || "EUR" });
  const money = (n) => nf.format(n);
  const book = buildBook(state, tracked, s.basis);
  const lines = [];
  const yesterday = addDays(today, -1);
  for (const a of triggeredAlerts(state, book)) {
    const b = book.get(a.alert.pid);
    const before = b ? priceAt(b.series, yesterday) : null;
    const was = before != null && (a.alert.dir === "below" ? before <= +a.alert.price : before >= +a.alert.price);
    if (!was) lines.push(t(a.alert.dir === "below" ? "{name} is down to {price}, your alert was {target}" : "{name} is up to {price}, your alert was {target}", { name: a.product ? a.product.name : t("Item"), price: money(a.price), target: money(+a.alert.price) }));
  }
  for (const p of positions(state, book, today)) {
    const b = book.get(p.pid);
    const old = new Set(signals(b.series.filter((x) => x.d <= yesterday), null, yesterday).map((x) => x.type));
    for (const sg of p.signals) if (sg.sev === "alert" && !old.has(sg.type)) lines.push(`${p.product.name}: ${signalText(sg, t, money).title}`);
  }
  if (lines.length) await notify(lines.join("\n"));
  const reportDay = Number(process.env.REPORT_WEEKDAY ?? 1);
  const [y, m, dd] = today.split("-").map(Number);
  if (new Date(Date.UTC(y, m - 1, dd)).getUTCDay() === reportDay && list(state, "orders").length) {
    await notify(reportText(weeklyReport(state, book, today), state, money, t));
  }
  if (config.offers && ctToken) {
    let res = { slabs: [], cards: [], sets: {} };
    try {
      res = await saveOffers({ ...config.offers, token: ctToken, baseUrl: ctBase, games: Object.keys(games), out: OUT, today, log });
    } catch (e) {
      log("offers skipped:", e.message);
    }
    try {
      const learned = learnLinks(HIST, res.cards, catalogsByGame, { pics: res.pics, usLists }), links = learned ? readLinks(HIST) : {};
      let more = 0;
      if (learned) for (const [game, us] of usLists) {
        const cat = catalogsByGame.get(game), n = fillPictures(cat.rows, links, us);
        if (n) {
          likeBoxes(cat);
          saveCatalog.get(game)();
          more += n;
        }
      }
      log(`pictures: ${learned} new links from CardTrader, ${more} more pictures`);
    } catch (e) {
      log("picture links skipped:", e.message);
    }
    try {
      saveGraded({ res, catalogs: catalogsByGame, before: lastPublished(ROOT, log), out: OUT, today, log });
    } catch (e) {
      log("graded list skipped:", e.message);
    }
  }
  if (failed.length) {
    log("failed games:", failed.join(", "));
    if (failed.length === Object.keys(games).length) process.exitCode = 1;
  }
}
if (process.argv[1] && (import.meta.url === new URL(`file://${process.argv[1]}`).href || import.meta.url === new URL(`file://${fs5.realpathSync(process.argv[1])}`).href)) {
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
  main,
  parseGuide,
  resolveOrderImages
};
// end of the robot
