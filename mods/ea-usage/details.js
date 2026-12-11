// details.js: the OpenRouter, fal and ElevenLabs details views of the Agent Usage dialog (eascend, Dec 11, 2026).
// Clicking a spend card swaps the dialog's body for one of these; "‹ Agent Usage" or Esc goes back.
// load() fetches through three read-only scripts in ea-sidebar, next to the cards' own:
//   openrouter-activity.sh  30 finished UTC days, per model (management key, Keychain "openrouter-management")
//   fal-details.sh          daily usage per model in local days, and each model's newest requests ("fal-history")
//   elevenlabs-details.sh   daily credits by voice, model and product (UTC days), and the newest generations
// render*() only read what load() made.

import { div, svg, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { MONTHS } from "./reduce.js";
import { clock } from "./limits.js";

const MONO = "Geist Mono";
const DAY_MS = 86_400_000;
const CH = 120, AXIS = 38, ROW = 27, DAYS_MOST = 10, TOP_MOST = 7, RECENT_MOST = 6;
const PALETTE = ["#5b8def", "#e3814f", "#8b7cf6", "#22a99a", "#b08d1e", "#d9649a", "#7c8088"];

export const SERVICES = {
  or: { name: "OpenRouter", ranges: [["7", "7 days"], ["30", "30 days"]] },
  fal: { name: "fal", ranges: [["7", "7 days"], ["30", "30 days"], ["month", "This month"]] },
  el: { name: "ElevenLabs", ranges: [["7", "7 days"], ["30", "30 days"], ["period", "This period"]] },
};

// ---------------------------------------------------------------- words

const usd = (v) => (v > 0 && v < 0.005 ? "<$0.01" : `$${(v ?? 0).toFixed(2)}`);
const usdAxis = (v) => (v >= 1 ? `$${Math.round(v)}` : `$${v.toFixed(2)}`);
const kilo = (v) => (v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 1e4 ? `${Math.round(v / 1e3)}k` : v >= 1e3 ? `${(v / 1e3).toFixed(1)}k` : String(Math.round(v)));
const share = (f) => (f > 0 && f < 0.005 ? "<1%" : `${Math.round(f * 100)}%`);
const dayLabel = (d) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;
const when = (ms) => { const d = new Date(ms); return `${MONTHS[d.getMonth()]} ${d.getDate()} ${clock(ms)}`; };
const pad = (n) => String(n).padStart(2, "0");
const localDate = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const utcDate = (ms) => new Date(ms).toISOString().slice(0, 10);
const noOrg = (m) => String(m ?? "?").replace(/^[^/]+\//, "");
const arabic = (s) => /[؀-ۿ]/.test(String(s ?? "").slice(0, 24));
const firstLine = (s) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, 160);

// The days a range keeps, from a list of { d } (oldest first).
function inRange(days, range, from) {
  if (range === "7") return days.slice(-7);
  if (range === "30") return days.slice(-30);
  return from ? days.filter((x) => x.d >= from) : days.slice(-30);
}

// Sums a range's days into [{ name, v, ... }] by their `by` maps, biggest first.
function totals(days) {
  const m = new Map();
  for (const x of days) for (const [k, b] of Object.entries(x.by)) {
    const a = m.get(k) ?? { name: k, v: 0, req: 0, tok: 0, q: 0, unit: b.unit ?? null };
    a.v += b.v; a.req += b.req ?? 0; a.tok += b.tok ?? 0; a.q += b.q ?? 0;
    m.set(k, a);
  }
  return [...m.values()].sort((a, b) => b.v - a.v);
}

// ---------------------------------------------------------------- load

async function run(exec, dir, script, args) {
  const r = await exec("sh", [`${dir}/${script}`, ...args], { timeout: 40_000 });
  if (r.code === 3) return { missing: true };
  if (r.code !== 0) return { error: true };
  try { return { json: JSON.parse(r.stdout) }; } catch { return { error: true }; }
}

export async function load(kind, { exec, dir, tz }) {
  try {
    if (kind === "or") return await loadOR(exec, dir);
    if (kind === "fal") return await loadFal(exec, dir, tz);
    return await loadEL(exec, dir);
  } catch (e) { return { error: String(e), at: Date.now() }; }
}

async function loadOR(exec, dir) {
  const r = await run(exec, dir, "openrouter-activity.sh", []);
  if (r.missing) return { missing: "Add a management key to the Keychain (service openrouter-management).", at: Date.now() };
  if (r.error) return { error: "Couldn't read OpenRouter's activity.", at: Date.now() };
  const by = new Map();
  for (const x of r.json.data ?? []) {
    const d = String(x.date).slice(0, 10);
    const day = by.get(d) ?? {};
    const k = x.model ?? "?";
    const a = day[k] ?? { v: 0, req: 0, tok: 0 };
    a.v += Number(x.usage ?? 0); a.req += Number(x.requests ?? 0);
    a.tok += Number(x.prompt_tokens ?? 0) + Number(x.completion_tokens ?? 0) + Number(x.reasoning_tokens ?? 0);
    day[k] = a; by.set(d, day);
  }
  // The 30 finished UTC days, oldest first.
  const days = [];
  for (let i = 30; i >= 1; i--) {
    const d = utcDate(Date.now() - i * DAY_MS);
    const b = by.get(d) ?? {};
    const vals = Object.values(b);
    days.push({ d, by: b, v: vals.reduce((s, x) => s + x.v, 0), req: vals.reduce((s, x) => s + x.req, 0) });
  }
  return { days, utc: true, at: Date.now() };
}

async function loadFal(exec, dir, tz) {
  const start = localDate(Date.now() - 30 * DAY_MS);
  const u = await run(exec, dir, "fal-details.sh", ["usage", start, tz || "UTC"]);
  if (u.missing) return { missing: "Add a fal key to the Keychain (service fal-history).", at: Date.now() };
  if (u.error) return { error: "Couldn't read fal's usage.", at: Date.now() };
  const unitOf = {}, price = {};
  for (const s of u.json.summary ?? []) {
    const cost = Number(s.cost ?? s.cost_total ?? 0), q = Number(s.quantity ?? 0);
    unitOf[s.endpoint_id] = s.unit ?? null;
    price[s.endpoint_id] = q > 0 ? cost / q : 0;
  }
  const days = (u.json.time_series ?? []).map((b) => {
    const by = {};
    for (const x of b.results ?? []) {
      const a = by[x.endpoint_id] ?? { v: 0, q: 0, unit: x.unit ?? unitOf[x.endpoint_id] ?? null };
      a.v += Number(x.cost ?? 0); a.q += Number(x.quantity ?? 0);
      by[x.endpoint_id] = a;
    }
    const vals = Object.values(by);
    return { d: String(b.bucket).slice(0, 10), by, v: vals.reduce((s, x) => s + x.v, 0),
      img: vals.filter((x) => x.unit === "images").reduce((s, x) => s + x.q, 0) };
  }).sort((a, b) => (a.d < b.d ? -1 : 1));
  // Each model's newest requests, in parallel, merged newest first.
  const eps = Object.keys(unitOf);
  const got = await Promise.all(eps.map((ep) => run(exec, dir, "fal-details.sh", ["requests", ep, start])));
  let recent = [], note = null;
  if (got.some((g) => g.missing)) note = "Recent requests need a key in the Keychain's service fal-history.";
  else if (got.length && got.every((g) => g.error)) note = "Couldn't read fal's request history.";
  for (const g of got) for (const it of g.json?.items ?? []) {
    const inp = it.json_input ?? {}, out = it.json_output ?? {};
    const text = firstLine(inp.prompt ?? inp.text ?? inp.input ?? "");
    const unit = unitOf[it.endpoint_id];
    const imgs = Array.isArray(out.images) ? out.images.length : 0;
    const p = price[it.endpoint_id] ?? 0;
    const cost = unit === "images" ? p * Math.max(1, imgs) : /character/.test(unit ?? "") ? p * text.length / 1000 : null;
    const kind = unit === "images" ? (imgs > 1 ? `${imgs} images` : "image") : /character/.test(unit ?? "") ? "speech" : unit ?? "request";
    recent.push({ at: Date.parse(it.started_at ?? it.sent_at), name: noOrg(it.endpoint_id), kind, dur: Number(it.duration ?? 0),
      failed: it.status_code && it.status_code !== 200, cost, text });
  }
  recent = recent.filter((x) => Number.isFinite(x.at)).sort((a, b) => b.at - a.at).slice(0, RECENT_MOST);
  return { days, recent, note, at: Date.now() };
}

async function loadEL(exec, dir) {
  const end = Date.now(), start = end - 31 * DAY_MS;
  const [v, m, p, h] = await Promise.all([
    run(exec, dir, "elevenlabs-details.sh", ["stats", "voice", String(start), String(end)]),
    run(exec, dir, "elevenlabs-details.sh", ["stats", "model", String(start), String(end)]),
    run(exec, dir, "elevenlabs-details.sh", ["stats", "product_type", String(start), String(end)]),
    run(exec, dir, "elevenlabs-details.sh", ["history"]),
  ]);
  if (v.missing) return { missing: "Add a key to the Keychain (service elevenlabs).", at: Date.now() };
  if (v.error) return { error: "Couldn't read ElevenLabs' usage. The key needs usage read access.", at: Date.now() };
  const split = (r, i, rename) => {
    const by = {};
    for (const [k, xs] of Object.entries(r.json?.usage ?? {})) {
      const n = Number(xs[i] ?? 0);
      if (n > 0) by[rename ? rename(k) : k] = { v: n };
    }
    return by;
  };
  const days = (v.json.time ?? []).map((ms, i) => {
    const by = split(v, i, (k) => (k === "None" ? "no voice" : k.split(" - ")[0]));
    return { d: utcDate(ms), by, models: split(m, i), products: split(p, i),
      v: Object.values(by).reduce((s, x) => s + x.v, 0) };
  });
  let recent = [], note = null;
  if (h.error) note = "Recent generations need the key's History read permission.";
  for (const it of h.json?.history ?? []) {
    const line = Array.isArray(it.dialogue) && it.dialogue.length ? it.dialogue[0] : null;
    recent.push({ at: Number(it.date_unix) * 1000, name: String(it.voice_name ?? line?.voice_name ?? "?").split(" - ")[0],
      kind: `${String(it.model_id ?? "").replace(/^eleven_/, "")} · ${it.source ?? ""}`,
      cr: Number(it.character_count_change_to ?? 0) - Number(it.character_count_change_from ?? 0),
      text: firstLine(it.text || line?.text || "") });
  }
  return { days, recent: recent.slice(0, RECENT_MOST), note, utc: true, at: Date.now() };
}

// ---------------------------------------------------------------- render

// One details body (the dialog keeps its own header). `ctx`: { t, kind, data, range, colors, card }.
export function body(ctx) {
  const { t, kind, data } = ctx;
  const name = SERVICES[kind].name;
  if (!data) return message(t, `Reading ${name}…`);
  if (data.missing) return message(t, `${name}: no key for the details.`, data.missing);
  if (data.error) return message(t, `${name}: couldn't read the details.`, data.error);
  const left = v_flex().w("57.45%").flex_none().min_w(0).px(24).pt(20).pb(22).border_r(1).border_color(t.border);
  const right = v_flex().flex_1().min_w(0).px(22).pt(16).pb(20);
  if (kind === "or") orView(ctx, left, right);
  else if (kind === "fal") falView(ctx, left, right);
  else elView(ctx, left, right);
  return h_flex().flex_none().items_stretch().child(left).child(right);
}

function message(t, one, two) {
  return v_flex().flex_none().px(24).py(28).gap(6)
    .child(div().text_size(15).font_semibold().child(one))
    .when(Boolean(two), (d) => d.child(div().text_size(13).text_color(t.muted).child(two)));
}

function headline(t, color, one, two) {
  return v_flex().flex_none().gap(6)
    .child(h_flex().gap(14).items_center()
      .child(div().w(3).h(32).flex_none().rounded(1.5).bg(color))
      .child(div().min_w(0).text_size(26).line_height(1.15).font_bold().child(one)))
    .when(Boolean(two), (d) => d.child(div().pl(17).whitespace_normal().line_height(1.4).text_size(13.5).text_color(t.muted).child(two)));
}

function title(t, text, note, top) {
  return h_flex().flex_none().h(22).mt(top ?? 22).mb(8).gap(8).items_center()
    .child(div().text_size(13.5).font_semibold().child(text))
    .when(Boolean(note), (d) => d.child(div().text_size(12).text_color(t.muted).child(note)));
}

// Day bars over the range, the peak and half marked on the axis.
function chart(t, id, days, color, fmt) {
  const max = Math.max(0, ...days.map((x) => x.v));
  const top = max > 0 ? max : 1;
  const y = (f) => CH - Math.round(f * CH * 0.92);
  const axis = div().w(AXIS).h(CH).flex_none().relative();
  const area = div().flex_1().min_w(0).h(CH).relative();
  for (const f of [1, 0.5]) {
    if (max > 0) axis.child(div().absolute().left(0).top(y(f) - 7).w(AXIS - 8).text_right().text_size(11).text_color(t.dim).child(fmt(top * f)));
    area.child(div().absolute().left(0).top(y(f)).w_full().h(1).bg(t.border));
  }
  area.child(div().absolute().left(0).top(CH - 1).w_full().h(1).bg(t.border));
  const bars = h_flex().id(id).absolute().left(0).top(0).size_full().items_end().gap(days.length > 10 ? 3 : 8);
  for (const x of days) {
    const h = x.v > 0 ? Math.max(3, Math.round((x.v / top) * CH * 0.92)) : 2;
    bars.child(div().flex_1().h(h).rounded_t(3).bg(x.v > 0 ? color : t.hover));
  }
  area.child(bars);
  const picks = days.length > 10 ? [0, 7, 14, 21, days.length - 1].filter((i) => i < days.length) : days.map((_, i) => i);
  const labels = h_flex().flex_none().pl(AXIS).mt(6).justify_between().text_size(11).text_color(t.dim)
    .children(picks.map((i) => div().child(dayLabel(days[i].d))));
  return v_flex().flex_none().child(h_flex().flex_none().child(axis).child(area)).child(labels);
}

function line(t, id, cols) {
  const r = h_flex().id(id).flex_none().h(ROW).gap(10).items_center().text_size(13).border_b(1).border_color(t.border);
  for (const c of cols) r.child(c);
  return r;
}
const cell = (w, text, color, mono) => {
  const d = div().w(w).flex_none().text_right().whitespace_nowrap().child(text);
  if (color) d.text_color(color);
  if (mono) d.font_family(MONO).text_size(12);
  return d;
};
const grow = (text, color) => div().flex_1().min_w(0).truncate().text_color(color).child(text);
const dot = (c) => div().size(9).rounded(4.5).flex_none().bg(c);
const track = (f, c, t, w = 90) => div().w(w).h(6).flex_none().rounded(3).bg(t.hover).relative()
  .child(div().absolute().left(0).top(0).h(6).rounded(3).w(Math.max(f > 0 ? 3 : 0, Math.min(1, f) * w)).bg(c));

function dayList(t, id, days, sub, value) {
  const el = v_flex().flex_none();
  const shown = days.filter((x) => x.v > 0).reverse().slice(0, DAYS_MOST);
  if (!shown.length) return el.child(div().h(ROW).text_size(13).text_color(t.dim).child("Nothing in this range."));
  shown.forEach((x, i) => el.child(line(t, `${id}-${i}`, [
    div().w(58).flex_none().text_color(t.muted).child(dayLabel(x.d)),
    grow(sub(x), t.foreground),
    ...value(x),
  ])));
  return el;
}

function topList(t, id, list, extra, value) {
  const el = v_flex().flex_none();
  const sum = list.reduce((s, x) => s + x.v, 0) || 1;
  if (!list.length) return el.child(div().h(ROW).text_size(13).text_color(t.dim).child("Nothing in this range."));
  list.slice(0, TOP_MOST).forEach((x, i) => {
    const c = PALETTE[Math.min(i, PALETTE.length - 1)];
    el.child(line(t, `${id}-${i}`, [dot(c), grow(x.label ?? x.name, t.foreground), track(x.v / sum, c, t),
      ...(extra ? [cell(84, extra(x), t.dim, true)] : []), cell(64, value(x), null, true), cell(40, share(x.v / sum), t.muted, true)]));
  });
  return el;
}

function recentList(t, id, items, note, value) {
  const el = v_flex().flex_none();
  if (note) el.child(div().py(6).text_size(12.5).text_color(t.dim).child(note));
  if (!items.length && !note) el.child(div().h(ROW).text_size(13).text_color(t.dim).child("Nothing yet."));
  items.forEach((x, i) => {
    const rtl = arabic(x.text);
    el.child(v_flex().id(`${id}-${i}`).flex_none().py(7).gap(3).border_b(1).border_color(t.border)
      .child(h_flex().gap(10).items_center().text_size(13)
        .child(div().w(92).flex_none().text_size(12).text_color(t.dim).child(when(x.at)))
        .child(h_flex().flex_1().min_w(0).gap(0).items_center()
          .child(div().flex_none().child(x.name))
          .child(div().min_w(0).truncate().text_color(t.dim).child(` · ${x.kind}${x.dur ? ` · ${x.dur.toFixed(1)}s` : ""}${x.failed ? " · failed" : ""}`)))
        .child(cell(62, value(x), null, true)))
      .when(Boolean(x.text), (d) => d.child(div().pl(102).min_w(0).truncate().text_size(13).text_color(t.muted)
        .when(rtl, (e) => e.text_right()).child(x.text))));
  });
  return el;
}

function note(t, text) {
  return div().flex_none().mt(16).px(12).py(10).rounded(9).bg(t.hover).border(1).border_color(t.border)
    .whitespace_normal().line_height(1.45).text_size(12.5).text_color(t.muted).child(text);
}

function rangeWords(range) { return range === "7" ? "7 days" : range === "30" ? "30 days" : range === "month" ? "this month" : "this period"; }

function orView({ t, data, range, card }, left, right) {
  const days = inRange(data.days, range);
  const total = days.reduce((s, x) => s + x.v, 0);
  const peak = days.reduce((a, x) => (x.v > (a?.v ?? 0) ? x : a), null);
  const models = totals(days).map((x) => ({ ...x, label: noOrg(x.name) }));
  let two = "";
  if (peak) {
    const top = totals([peak])[0];
    two = `${usd(peak.v)} of it on ${dayLabel(peak.d)}, ${peak.req} requests, mostly ${noOrg(top?.name)}.`;
  }
  if (card && Number.isFinite(card.left)) two += ` ${usd(card.left)} left on the account.`;
  left.child(headline(t, t.accent, total > 0 ? `OpenRouter: ${usd(total)} in ${rangeWords(range)}.` : `OpenRouter: nothing spent in ${rangeWords(range)}.`, two.trim()))
    .child(title(t, "Day by day", "whole account, UTC days"))
    .child(chart(t, "or-chart", days, t.accent, usdAxis))
    .child(title(t, "Days with spend", "newest first"))
    .child(dayList(t, "or-day", days, (x) => noOrg(totals([x])[0]?.name), (x) => [cell(64, `${x.req} req`, t.dim, true), cell(64, usd(x.v), null, true)]));
  right.child(title(t, "Top models", rangeWords(range), 2))
    .child(topList(t, "or-model", models, null, (x) => usd(x.v)))
    .child(title(t, "Requests and tokens", "top three"));
  const rt = v_flex().flex_none();
  models.slice(0, 3).forEach((x, i) => rt.child(line(t, `or-tok-${i}`, [dot(PALETTE[i]), grow(x.label, t.foreground), cell(70, `${x.req} req`, t.dim, true), cell(80, `${kilo(x.tok)} tok`, null, true)])));
  right.child(rt);
  if (models.length && total > 0) {
    const m = models[0];
    right.child(note(t, `Where it went: ${m.label} took ${share(m.v / total)} of ${rangeWords(range)}. Only finished UTC days are counted, so today shows up tomorrow.`));
  }
}

function falView({ t, data, range, card }, left, right) {
  const from = range === "month" ? localDate(Date.now()).slice(0, 8) + "01" : null;
  const days = inRange(data.days, range, from);
  const total = days.reduce((s, x) => s + x.v, 0);
  const img = days.reduce((s, x) => s + x.img, 0);
  const peak = days.reduce((a, x) => (x.v > (a?.v ?? 0) ? x : a), null);
  const bits = [];
  if (img > 0) bits.push(`${Math.round(img)} images.`);
  if (peak) bits.push(`Busiest day ${dayLabel(peak.d)}, ${usd(peak.v)}.`);
  if (card && Number.isFinite(card.left)) bits.push(`${usd(card.left)} left.`);
  const color = t.ansi1;
  left.child(headline(t, color, total > 0 ? `fal: ${usd(total)} in ${rangeWords(range)}.` : `fal: nothing spent in ${rangeWords(range)}.`, bits.join(" ")))
    .child(title(t, "Day by day", "spend, local days"))
    .child(chart(t, "fal-chart", days, color, usdAxis))
    .child(title(t, "Days with spend", "newest first"))
    .child(dayList(t, "fal-day", days, (x) => noOrg(totals([x])[0]?.name), (x) => [cell(64, x.img ? `${Math.round(x.img)} img` : "", t.dim, true), cell(64, usd(x.v), null, true)]));
  const models = totals(days).map((x) => ({ ...x, label: noOrg(x.name) }));
  const units = (x) => (x.unit === "images" ? `${Math.round(x.q)} img` : /character/.test(x.unit ?? "") ? `${kilo(x.q * 1000)} chars` : `${kilo(x.q)} ${x.unit ?? ""}`.trim());
  right.child(title(t, "Top models", rangeWords(range), 2))
    .child(topList(t, "fal-model", models, units, (x) => usd(x.v)))
    .child(title(t, "Recent requests", "newest first · cost is the model's average"))
    .child(recentList(t, "fal-req", data.recent ?? [], data.note, (x) => (x.cost == null ? "" : usd(x.cost))));
}

function elView({ t, data, range, card }, left, right) {
  let from = null;
  if (range === "period" && card?.reset) { const d = new Date(card.reset); d.setMonth(d.getMonth() - 1); from = utcDate(d.getTime()); }
  const days = inRange(data.days, range, from);
  const total = days.reduce((s, x) => s + x.v, 0);
  const last = [...data.days].reverse().find((x) => x.v > 0);
  const bits = [];
  if (card && Number.isFinite(card.used)) {
    let s = `${kilo(card.used)} used of ${kilo(card.limit)} this period`;
    if (card.reset) { const d = new Date(card.reset); s += `, resets ${MONTHS[d.getMonth()]} ${d.getDate()}`; }
    bits.push(`${s}.`);
  }
  if (last) bits.push(`Last used ${dayLabel(last.d)}.`);
  const color = t.ansi5;
  left.child(headline(t, color, `ElevenLabs: ${kilo(total)} credits in ${rangeWords(range)}.`, bits.join(" ")))
    .child(title(t, "Day by day", "credits, UTC days"))
    .child(chart(t, "el-chart", days, color, (v) => kilo(Math.round(v))))
    .child(title(t, "Days with credits", "newest first"))
    .child(dayList(t, "el-day", days, (x) => { const p = Object.entries(x.products).sort((a, b) => b[1].v - a[1].v)[0]; return p ? `mostly ${p[0]}` : ""; }, (x) => [cell(64, kilo(x.v), null, true)]));
  const products = new Map();
  for (const x of days) for (const [k, b] of Object.entries(x.products)) products.set(k, (products.get(k) ?? 0) + b.v);
  const chips = h_flex().flex_none().flex_wrap().gap(6);
  [...products].sort((a, b) => b[1] - a[1]).forEach(([k, v], i) => chips.child(h_flex().id(`el-prod-${i}`).gap(5).px(9).py(4).rounded(6).bg(t.hover).text_size(12)
    .child(div().text_color(t.muted).child(k)).child(div().font_family(MONO).child(kilo(v)))));
  left.child(title(t, "Products", null)).child(chips);
  right.child(title(t, "Top voices", rangeWords(range), 2))
    .child(topList(t, "el-voice", totals(days), null, (x) => kilo(x.v)))
    .child(title(t, "Recent generations", "newest first"))
    .child(recentList(t, "el-gen", data.recent ?? [], data.note, (x) => `${x.cr} cr`));
}
