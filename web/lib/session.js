// Snapshots and live EXP: building a snapshot from captured pages, comparing two, and EXP/min from
// live readings. Follows src/grindcap/snapshot.py (build_snapshot, exp_gained, compare, live_series).
import { expToNext } from './gamedata.js';
import { mergePages, restitchTab, totals } from './inventory.js';
import { withStatFixes } from './stats.js';

export const COUNTED_TABS = ['Equip', 'Use', 'Setup', 'Etc'];
export const SKIP_TABS = ['Cash', 'Deco'];

/** EXP from (level a, exp a) to (level b, exp b), adding whole levels in between. */
export function expBetween(l0, e0, l1, e1) {
  if (e0 == null || e1 == null || l0 == null || l1 == null) return null;
  if (l1 < l0) return null;                   // level went down: one of the two is a misread
  if (l1 === l0 && e1 < e0) l1 = l0 + 1;      // EXP went down: one level-up
  if (l1 === l0) return e1 - e0;
  let total = (expToNext(l0) || 0) - e0;
  for (let lv = l0 + 1; lv < l1; lv++) total += expToNext(lv) || 0;
  return total + e1;
}

/** pages: {tab: [page, ...]} -> snapshot. status = {level, exp, pct}; mesosReads = values read per page.
 * pick: which reading wins when the total changed during the scan (a pet looting mesos): 'first' for
 * End (its time is when End was pressed), 'last' for Start (its time is the last page); null = most common. */
export function buildSnapshot(time, status, pages, mesosReads, extra = {}, pick = null) {
  const tabs = {}, mergeLog = {};
  for (const [tab, list] of Object.entries(pages)) { mergeLog[tab] = []; tabs[tab] = mergePages(list, mergeLog[tab]); }
  const c = new Map();
  for (const v of mesosReads) if (v != null) c.set(v, (c.get(v) || 0) + 1);
  let mesos = null, n = 0;
  for (const [v, k] of c) if (k > n) { n = k; mesos = v; }
  const valid = mesosReads.filter((v) => v != null);
  if (pick && valid.length) mesos = pick === 'first' ? valid[0] : valid.at(-1);
  return {
    time, when: new Date(time).toLocaleString(),
    level: status.level, exp: status.exp, exp_pct: status.pct, exp_checked: status.checked,
    mesos, mesos_checked: (c.get(mesos) || 0) >= 2 || valid.length === 1, mesos_changed: c.size > 1, mesos_reads: mesosReads,
    // every slot keeps its picture, what was read and which look it was, for the review panel
    tabs: Object.fromEntries(Object.entries(tabs).map(([t, rows]) => [t, rows.map((r) => r.map((s) => ({ ...s })))])),
    items: totals(tabs), merge_log: mergeLog, ...extra,
  };
}

/** A snapshot saved before the 2026-12-09 page-stitching fix, stitched again (inventory.restitchTab). Returns the
 * number of rows that were counted twice and are now dropped; 0 = unchanged. Marks the snapshot so it runs once. */
export function restitchSnapshot(snap) {
  if (!snap || !snap.tabs || snap.restitched) return 0;
  let dropped = 0;
  for (const [t, rows] of Object.entries(snap.tabs)) {
    const r = restitchTab(rows, snap.merge_log?.[t]);
    if (!r || !r.changed) continue;
    dropped += rows.length - r.rows.length;
    snap.tabs[t] = r.rows;
    snap.merge_log[t] = r.log;
  }
  snap.restitched = true;
  if (dropped) snap.items = totals(snap.tabs);
  return dropped;
}

/** A snapshot with your corrections applied. fixes = {looks: {lookKey: itemId}, qty: {"<kind>|<ref>": n},
 * status: {start|end: {level, exp, mesos, map, stats: {field: n}}}}; statValues = the stat window's
 * numbers (stats.flat) with your fixes, or null; kind = "start" or "end". nameOf(id) names an item id. */
export function withFixes(snap, kind, fixes, nameOf) {
  if (!snap) return snap;
  const st = (fixes.status || {})[kind] || {};
  const tabs = {};
  for (const [t, rows] of Object.entries(snap.tabs || {})) {
    tabs[t] = rows.map((r) => r.map((s) => {
      if (!s.id || s.id === '?') return s;
      const id = fixes.looks?.[s.look] ?? s.id;
      if (id === 'ignore') return { ...s, id: null, qty: 0, ignored: true };
      const q = fixes.qty?.[`${kind}|${s.ref}`];
      return { ...s, id, name: typeof id === 'number' ? nameOf(id) : s.name, qty: q ?? s.qty, fixedQty: q != null, fixedName: fixes.looks?.[s.look] != null };
    }));
  }
  const pick = (k) => (st[k] != null && st[k] !== '' ? Number(st[k]) : snap[k]);
  const map = st.map ? { ...(snap.map || {}), name: st.map, fixed: true } : snap.map;
  return { ...snap, tabs, items: totals(tabs), level: pick('level'), exp: pick('exp'), mesos: pick('mesos'), map, statValues: withStatFixes(snap.stats, st.stats) };
}

/** Milliseconds between a and b that weren't paused. pauses: [[t0, t1|null], ...] (null = still paused). */
export function activeMs(a, b, pauses = []) {
  let ms = b - a;
  for (const [p0, p1] of pauses || []) ms -= Math.max(0, Math.min(b, p1 ?? b) - Math.max(a, p0));
  return Math.max(0, ms);
}
export const isPaused = (pauses) => !!(pauses && pauses.length && pauses.at(-1)[1] == null);

/** Before vs after. prices: item id -> mesos each (or null). Paused time is left out of every rate. */
export function compare(start, end, priceOf, pauses = []) {
  const hours = activeMs(start.time, end.time, pauses) / 3.6e6;
  const perHr = (v) => (hours > 0 && v != null ? Math.round(v / hours) : null);
  const tabsS = new Set(Object.keys(start.tabs || {})), tabsE = new Set(Object.keys(end.tabs || {}));
  const both = [...tabsS].filter((t) => tabsE.has(t));
  const where = {};
  for (const snap of [start, end]) for (const [t, rows] of Object.entries(snap.tabs || {})) for (const r of rows) for (const s of r) if (s.id) where[s.id] = t;
  const ids = [...new Set([...Object.keys(start.items), ...Object.keys(end.items)])];
  const leftOut = [], rows = [];
  for (const id of ids) {
    if (where[id] && !both.includes(where[id])) { leftOut.push(id); continue; }
    const a = start.items[id]?.qty || 0, b = end.items[id]?.qty || 0;
    if (a === b) continue;
    const price = priceOf(id);
    rows.push({ id, name: (end.items[id] || start.items[id]).name || id, before: a, after: b, change: b - a,
                per_hr: perHr(b - a), price, value: price != null ? (b - a) * price : null });
  }
  rows.sort((x, y) => (y.value || 0) - (x.value || 0) || y.change - x.change);
  const exp = expBetween(start.level, start.exp, end.level, end.exp);
  const mesos = start.mesos != null && end.mesos != null ? end.mesos - start.mesos : null;
  const gained = rows.filter((r) => r.value && r.change > 0).reduce((a, r) => a + r.value, 0);
  const used = rows.filter((r) => r.value && r.change < 0).reduce((a, r) => a - r.value, 0);
  const net = (mesos || 0) + gained - used;
  return {
    minutes: +(hours * 60).toFixed(1), paused_minutes: +((end.time - start.time) / 6e4 - hours * 60).toFixed(1), exp, exp_per_hr: perHr(exp), pct_per_hr: hours > 0 && levelPct(start.level, start.exp, end.level, end.exp) != null ? +(levelPct(start.level, start.exp, end.level, end.exp) / hours).toFixed(2) : null, levels: (end.level || 0) - (start.level || 0),
    mesos, mesos_per_hr: perHr(mesos), items_gained_value: gained, items_used_value: used,
    net_mesos_incl_items: net, net_per_hr: perHr(net), revenue_per_hr: perHr((mesos || 0) + gained), cost_per_hr: perHr(used), items: rows,
    unpriced: rows.filter((r) => r.price == null).map((r) => r.name),
    tabs_left_out: [...new Set([...tabsS, ...tabsE])].filter((t) => !both.includes(t)),
    items_left_out: leftOut.map((id) => (end.items[id] || start.items[id]).name || id),
  };
}

/** Progress from (l0, e0) to (l1, e1) in % of a level (a level-up counts 100%), like snapshot._level_pct. */
export function levelPct(l0, e0, l1, e1) {
  const f = (l, e) => { const n = expToNext(l); return n ? l + e / n : null; };
  if ([l0, e0, l1, e1].some((v) => v == null)) return null;
  const a = f(l0, e0), b = f(l1, e1);
  return a == null || b == null ? null : (b - a) * 100;
}

/** Live readings [{t (ms), level, exp}] -> per-reading EXP/min, a 5-minute EMA and the session average.
 * pct = level %/hr since the first reading; emaPct = the 5-min EXP/hr as % of the current level per hour. */
export function liveSeries(rows, tauMin = 5, pauses = []) {
  rows = plausibleRows(rows, pauses);
  const out = [];
  if (rows.length < 2) return out;
  const t0 = rows[0].t, act = (t) => activeMs(t0, t, pauses) / 60000;   // x = active minutes
  let ema = null, total = 0, covered = 0;
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1], b = rows[i], dt = act(b.t) - act(a.t);
    // a pause between two readings: no rate from that pair (the reading after Resume came seconds into active time,
    // so any EXP between them made a spike; 2026-11-14). The next pair starts from the reading after the pause.
    if ((pauses || []).some(([p0, p1]) => p0 < b.t && (p1 ?? Infinity) > a.t)) continue;
    const g = expBetween(a.level, a.exp, b.level, b.exp);
    if (g == null || dt <= 0) continue;
    total += g; covered += dt;
    const rate = g / dt;
    const k = 1 - Math.exp(-dt / tauMin);
    ema = ema == null ? rate : ema + k * (rate - ema);
    const p = levelPct(rows[0].level, rows[0].exp, b.level, b.exp), need = expToNext(b.level);
    out.push({ min: act(b.t), rate, ema, cum: total / covered, gained: total, level: b.level,
      pct: p == null ? null : p / (act(b.t) / 60), emaPct: need ? (ema * 60 / need) * 100 : null });
  }
  return out;
}

/** Readings that can be real. Level progress (level + EXP/needed) only goes up, so a reading above both
 * neighbours or below both (a level or EXP misread around a level-up) is dropped, then any reading
 * still below the one before it. The newest reading has no later neighbour: it is held back when it
 * would be over 4x the rate so far, until the next reading shows whether it was real. */
export function plausibleRows(rows, pauses = []) {
  const f = (r) => { const n = expToNext(r.level); return n && r.exp != null ? r.level + r.exp / n : null; };
  let xs = rows.filter((r) => f(r) != null);
  xs = xs.filter((r, i) => {
    if (i === 0 || i === xs.length - 1) return true;
    const a = f(xs[i - 1]), x = f(r), b = f(xs[i + 1]);
    return !((x > a && x > b) || (x < a && x < b)) || b < a;   // neighbours disagree too: decide below
  });
  const out = [];
  for (const r of xs) if (!out.length || f(r) >= f(out.at(-1))) out.push(r);
  if (out.length >= 3) {
    const [a, b, c] = out.slice(-3), dt = (x, y) => Math.max(1, activeMs(x.t, y.t, pauses));   // active time: a pause made the rate before it look slow
    const before = (f(b) - f(out[0])) / dt(out[0], b), now = (f(c) - f(b)) / dt(b, c);
    if (before > 0 && now > 4 * before && now > 4 * (f(b) - f(a)) / dt(a, b)) out.pop();
  }
  return out;
}
