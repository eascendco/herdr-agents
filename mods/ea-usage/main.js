// NOTICE
// ea-usage: the "Agent Usage" dialog of the eascend Agents layout. Derived from Power Tools'
// agent-usage mod (its main.js, and reduce.js, collect.mjs, pace.js, limits.js, alias.js,
// remote-run.js and model-rules.js, copied into this folder on Dec 9, 2026), under the license
// Power Tools ships its mods with (Apache License 2.0, as Herdr's own:
// https://www.apache.org/licenses/LICENSE-2.0). Changed for eascend:
//   - this file is rewritten around the eascend layout's render; the drawing of the week chart,
//     the ruler, the palette, the collection and the snapshot follow agent-usage's code
//   - Claude's limits come from shared `ea.usage` (kept by ea-sidebar), not the statusline's cache
//   - OpenRouter, fal and ElevenLabs cards from shared `ea.openrouter`, `ea.fal`, `ea.eleven`
//   - By agent, Burning now and "Where it went" per Herdr tab, from agents.mjs (new)
//   - reduce.js: "This week" is the Claude week, and shares are weighted by token type
// collect.mjs, pace.js, limits.js, alias.js, remote-run.js and model-rules.js are unchanged.
//
// Opened as a dialog (`mod.open {name: "ea-usage"}`): from ea-sidebar's usage card, ea-status's
// usage figure and ea-agents' Services row. Top to bottom:
//   header      "Agent Usage", agents working, Hide names, updated, refresh, close
//   top         the verdict and the Claude week ruler | the three spend cards
//   middle      the Claude week chart | Burning now, By agent, Where it went
//   bottom      the period switch with the projects | Models | Token mix and machines
// Clicking a spend card swaps the body for that service's details (details.js); ‹ Agent Usage or Esc goes back.
//
// render() only reads what collect() and the tasks made; every shape is made in a task (build()).
// A task waits with `cx.sleep(0)`, never `await null` (agent-usage's note: a continuation queued in
// a draw can run under another mod).

import { View, div, svg, image, PathBuilder, Background } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { exec, hc, readTextFile, writeTextFile, home, appHome, checking, machines, spaces, panes, agents, terminals, theme, settings, shared, setShared, run, props, nextCommand, closeOverlay, window as app } from "herdr";
import { prepare, weekView, rangeView, burning, RANGES, WEEKDAYS, MONTHS, SCRATCH_KEY, COLORS, TOP, WEIGHTS } from "./reduce.js";
import { HOUR_MS, localMidnight, nextLocalMidnight, usableStart, WEEK_MS, formatBudget, formatRate } from "./pace.js";
import { limitBlock, paceWords, levelColor, dayWord, clock, dryAt, perDay, shortWhen as whenShort } from "./limits.js";
import * as alias from "./alias.js";
import { runRemote } from "./remote-run.js";
import { RULES, PRICES, cleanRules, cleanPrices, rulesSig } from "./model-rules.js";
import { SERVICES, load as loadDetails, body as detailsBody } from "./details.js";

const DIR = "mods/ea-usage";
const HERE = () => `${appHome()}/${DIR}`;
const STATE = () => `${home()}/.local/state/herdr-usage`;
const SNAPSHOT = () => `${STATE()}/ea-view.json`;
const SNAPSHOT_V = 1;
const collectDevcontainers = () => shared("agent-usage.collectDevcontainers") !== false;
const modelRules = () => cleanRules(shared(RULES));
const modelPrices = () => cleanPrices(shared(PRICES));
const SPINNER = "mods/workspace-chrome/spinner.svg";
const CLAUDE_ICON = "icons/claude.svg";
// Collected again while open, only while Herdr is the active app (agent-usage's timing).
const EVERY = 5 * 60_000;
const EVERY_BUSY = 2 * 60_000;
const TICK = 30_000;
const COLLECT_TIMEOUT = 120_000;
const STALE_DIM = 6 * HOUR_MS;

// Project colors (agent-usage's palette()): a space's avatar color for the project that is that
// space; the rest from PALETTE, skipping every space's color. Green is the "spare" level's.
const PALETTE = ["#5b8def", "#e3814f", "#8b7cf6", "#22a99a", "#b08d1e", "#d9649a"];
const MARK = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };
const GREEN = "#3fae6a";

// Type and spacing, px at zoom 1 (the render's).
const MONO = "Geist Mono";
const LABEL = 11.5, SMALL = 12, BODY = 13, SECTION = 13.5, CARD = 15, FIGURE = 19, HEADLINE = 30;
const HEAD_H = 50, PAD = 24, PADR = 22;
const LEFT_W = "57.45%"; // the render's 1.35fr : 1fr
const BAR_H = 28, TICKS_H = 16;
const AXIS_W = 40, AXIS_B = 26, CHART_T = 12, CHART_R = 12, CHART_H = 250;
const ROW_H = 25, BURN_H = 27, TRACK_W = 70;
const BURN_MOST = 3, AGENTS_MOST = 5, PROJECTS_MOST = 4, MODELS_MOST = 4;

// ---------------------------------------------------------------- words

const short = (ms) => WEEKDAYS[new Date(ms).getDay()].slice(0, 3);
function ago(ms, now) {
  const m = Math.floor((now - ms) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  if (m < 24 * 60) return `${Math.floor(m / 60)} h ago`;
  return `on ${dayWord(ms, now)} ${clock(ms)}`;
}
function share(f) {
  if (f === null || f === undefined) return "";
  if (f > 0 && f < 0.005) return "<1%";
  return `${Math.round(f * 100)}%`;
}
// Tokens in millions, as the render says them: "0.4M", "6.3M", "164M", "1.2B"; under 50k in k.
function mtok(v) {
  if (!(v > 0)) return "0";
  if (v >= 1e9) return `${(v / 1e9).toFixed(v >= 1e10 ? 0 : 1)}B`;
  if (v >= 5e4) { const m = v / 1e6; return `${m < 10 ? Math.round(m * 10) / 10 : Math.round(m)}M`; }
  return `${Math.max(1, Math.round(v / 1e3))}k`;
}
const usd = (v) => `$${(v ?? 0).toFixed(2)}`;
const usd0 = (v) => (v < 0.005 ? "$0" : usd(v));
const credits = (v) => (v >= 1e6 ? `${(v / 1e6).toFixed(v >= 1e7 ? 0 : 1)}M` : v >= 1e3 ? `${Math.round(v / 1e3)}k` : String(v));
const rate = (v) => (v === null ? "" : v < 0.05 ? "<0.1%/h" : `${v < 10 ? v.toFixed(1) : Math.round(v)}%/h`);
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const PLANS = { claude_max: "Max", claude_pro: "Pro", claude_team: "Team", claude_enterprise: "Enterprise" };
// About how wide a text is, px, in the UI font at `size`.
const textW = (s, size) => s.length * size * 0.56;
// A color with its alpha multiplied: "#rrggbb" or "#rrggbbaa".
function fade(c, a) {
  if (typeof c !== "string" || !c.startsWith("#") || (c.length !== 7 && c.length !== 9)) return c;
  const base = c.length === 9 ? parseInt(c.slice(7), 16) / 255 : 1;
  const v = Math.round(Math.max(0, Math.min(1, base * a)) * 255).toString(16);
  return c.slice(0, 7) + (v.length < 2 ? "0" + v : v);
}
const pulse = { from: 0.35, to: 1, period: 1600 };
const isClaude = (argv) => /(^|\/)claude$/.test(argv?.[0] ?? "");
function flag(argv, name) {
  if (!Array.isArray(argv)) return null;
  const i = argv.indexOf(name);
  if (i >= 0) return argv[i + 1] ?? null;
  const eq = argv.find((a) => typeof a === "string" && a.startsWith(`${name}=`));
  return eq ? eq.slice(name.length + 1) : null;
}
const trimSlash = (p) => String(p ?? "").replace(/\/+$/, "");

// A rectangle w by h, its right corners cut by `cut` (agent-usage's hatch shape).
function rect(w, h, cut) {
  const pts = cut > 0
    ? [[0, 0], [w - cut, 0], [w, cut], [w, h - cut], [w - cut, h], [0, h]]
    : [[0, 0], [w, 0], [w, h], [0, h]];
  return PathBuilder.fill().add_polygon(pts, true).build();
}

// ea-sidebar's `ea.usage` ({ five, week: { pct, resets }, at, error? }) as the collector's Claude
// limits ({ at, fiveHour, week, weeks }), with the readings this dialog kept of the same week.
function claudeLimits(u, trail) {
  if (!u || u.error || !Number.isFinite(u.at)) return null;
  const ms = (x) => (x === null || x === undefined ? null : typeof x === "number" ? (x < 1e12 ? x * 1000 : x) : Date.parse(x));
  const five = u.five && Number.isFinite(u.five.pct) ? { pct: u.five.pct, resets: ms(u.five.resets) } : null;
  const resets = u.week ? ms(u.week.resets) : null;
  const week = u.week && Number.isFinite(u.week.pct) && Number.isFinite(resets)
    ? { pct: u.week.pct, resets, samples: [], trail: trail?.resets === resets ? trail.pts.filter((p) => p[0] < u.at) : [], restarts: [] }
    : null;
  return { at: u.at, fiveHour: five, week, weeks: [] };
}

// ---------------------------------------------------------------- the view

export default class Usage extends View {
  init(_props, cx) {
    this.overlay = props()?.overlay ?? null;
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.range = "week";
    this.snap = null;       // what is shown (collect())
    this.data = null;       // the rows of the last collection
    this.cache = new Map();
    this.version = 0;
    this.shapes = new Map();
    this.wanted = new Map();
    this.building = false;
    this.rulerW = null;
    this.chartSize = null;
    this.links = new Map();
    this.linkSig = null;
    this.tabOf = new Map(); // project key → its one tab's name, for a project that isn't a space
    this.paint = null;
    this.tabs = [];         // Claude tabs (mapTabs())
    this.tabSig = "";
    this.busy = false;
    this.failed = null;
    this.lastCollect = 0;
    this.usageAt = null;
    this.plan = null;
    this.detail = null;     // "or" | "fal" | "el" while a details view shows
    this.details = {};      // kind → what details.js's load() made
    this.detailBusy = {};
    this.detailRange = { or: "30", fal: "30", el: "30" };
    if (checking()) return;
    cx.timer.after(300, () => this.handle.focus());
    cx.spawn(async (cx) => {
      const text = await readTextFile(`${home()}/.claude.json`).catch(() => null);
      try { this.plan = PLANS[JSON.parse(text ?? "{}")?.oauthAccount?.organizationType] ?? null; } catch {}
      cx.notify();
    });
    cx.spawn(async (cx) => {
      await this.restore(cx);
      cx.notify();
      await this.mapTabs(cx);
      await this.collect(cx);
    });
    cx.timer.every(TICK, (cx) => this.tick(cx));
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "refresh") await this.collect(cx);
        else if (RANGES.some((r) => r.id === c)) this.range = c;
        else if (c === "names") this.flipNames();
        else if (c === "dump") await this.dump();
        else if (c.startsWith("details-") && SERVICES[c.slice(8)]) this.openDetail(c.slice(8), cx);
        else if (c === "back") this.detail = null;
        cx.notify();
      }
    });
  }

  // `herdr-app do ea-usage.dump`: what the attribution saw, for debugging.
  async dump() {
    const path = `${STATE()}/ea-usage-debug.json`;
    const old = await readTextFile(path).catch(() => null);
    const body = { tabs: this.tabs.map((x) => ({ ...x, sids: [...x.sids] })), rows: this.attribute()?.rows ?? null, theme: theme(),
      terminals: terminals().slice(0, 4), links: [...this.links], tabOf: [...this.tabOf],
      spaces: spaces().map((x) => ({ id: x.id, name: x.name, folder: x.folder, machine: x.machine })), avatars: shared("space.colors") ?? null,
      projects: Object.values(this.snap?.projects ?? {}).map((x) => ({ key: x.key, path: x.path, machine: x.machine })), colors: [...(this.colors ?? [])] };
    await writeTextFile(path, JSON.stringify(body, null, 2), old).catch(() => null);
  }

  tick(cx) {
    if (app()?.active === false) return;
    const every = agents().some((a) => a.status === "working") ? EVERY_BUSY : EVERY;
    if (!this.busy && Date.now() - this.lastCollect >= every) { cx.spawn(async (cx) => { await this.mapTabs(cx); await this.collect(cx); }); return; }
    cx.notify();
  }

  // The snapshot of the last collection, so the dialog shows something at once.
  async restore(cx) {
    try {
      const text = await readTextFile(SNAPSHOT());
      this.snapText = text;
      const s = text ? JSON.parse(text) : null;
      if (s?.v !== SNAPSHOT_V || !s.weeks || !s.ranges) return;
      if ((s.collectDevcontainers !== false) !== collectDevcontainers()) return;
      if ((s.rules ?? "[]") !== rulesSig(modelRules(), modelPrices())) return;
      this.snap = s;
      this.version++;
    } catch { /* none yet: the first collection writes it */ }
  }

  async save(snap) {
    const text = JSON.stringify(snap);
    try { await writeTextFile(SNAPSHOT(), text, this.snapText ?? null); this.snapText = text; }
    catch {
      try { const now = await readTextFile(SNAPSHOT()); await writeTextFile(SNAPSHOT(), text, now ?? null); this.snapText = text; } catch {}
    }
  }

  // The readings of this Claude week seen while the dialog was open: the chart's curve passes
  // through them (weekView). Kept in localStorage, one week at a time.
  keepReading(u) {
    const c = claudeLimits(u, null);
    if (!c?.week) return;
    let trail = null;
    try { trail = JSON.parse(localStorage.getItem("trail") ?? "null"); } catch {}
    if (trail?.resets !== c.week.resets) trail = { resets: c.week.resets, pts: [] };
    const last = trail.pts[trail.pts.length - 1];
    if (!last || (c.at > last[0] && (c.week.pct !== last[1] || c.at - last[0] > HOUR_MS))) {
      trail.pts.push([c.at, c.week.pct]);
      if (trail.pts.length > 400) trail.pts.splice(0, trail.pts.length - 400);
      localStorage.setItem("trail", JSON.stringify(trail));
    }
  }
  trail() { try { return JSON.parse(localStorage.getItem("trail") ?? "null"); } catch { return null; } }

  async collect(cx) {
    if (this.busy) return;
    this.busy = true;
    this.failed = null;
    cx.notify();
    try {
      const dir = HERE();
      const tz = this.snap?.tz ?? null;
      const withDevcontainers = collectDevcontainers();
      const rules = modelRules(), prices = modelPrices();
      const flags = withDevcontainers ? [] : ["--no-devcontainers"];
      const u = shared("ea.usage");
      this.keepReading(u);
      const lim = claudeLimits(u, this.trail());
      const weekFrom = lim?.week?.resets ? lim.week.resets - WEEK_MS : null;
      const local = exec("node", [`${dir}/collect.mjs`, ...flags], { timeout: COLLECT_TIMEOUT })
        .then((r) => ({ machine: null, r }), (e) => ({ machine: null, error: String(e?.message ?? e) }));
      const scan = exec("node", [`${dir}/agents.mjs`, "--since", String(weekFrom ?? Date.now() - WEEK_MS)], { timeout: COLLECT_TIMEOUT })
        .then((r) => (r.code === 0 ? JSON.parse(r.stdout) : null), () => null).catch(() => null);
      // Other machines as agent-usage reads them (collect.mjs run there).
      const others = machines().filter((m) => m.name !== null);
      let script = null;
      const remote = others.map(async (m) => {
        if (m.layout !== "ready") return { machine: m.name, error: "unreachable" };
        try {
          script ??= readTextFile(`${dir}/collect.mjs`);
          const text = await script;
          if (app()?.platform === "windows") return { machine: m.name, r: await runRemote(exec, m.name, text, flags, { tz, timeout: COLLECT_TIMEOUT }) };
          const args = ["--input-type=module", "-e", text, "--", ...flags];
          const r = tz ? await exec("env", [`TZ=${tz}`, "node", ...args], { on: m.name, timeout: COLLECT_TIMEOUT })
            : await exec("node", args, { on: m.name, timeout: COLLECT_TIMEOUT });
          return { machine: m.name, r };
        } catch (e) { return { machine: m.name, error: String(e?.message ?? e) }; }
      });
      const answers = await Promise.all([local, ...remote]);
      const docs = [];
      const status = [];
      let failed = null;
      for (const a of answers) {
        let doc = null, error = a.error ?? null;
        if (!error && a.r.code !== 0) error = (a.r.stderr || `exit code ${a.r.code}`).trim().split("\n")[0];
        if (!error) { try { doc = JSON.parse(a.r.stdout); } catch (e) { error = `unreadable answer: ${e.message}`; } }
        await cx.sleep(0);
        if (doc) docs.push({ machine: a.machine, doc });
        if (a.machine === null) { if (error) failed = error; }
        else status.push({ name: a.machine, ok: Boolean(doc), error });
      }
      if (failed) { this.failed = failed; return; }
      const now = Date.now();
      const data = prepare(docs, now, rules, prices);
      // Claude's limits are ea-sidebar's reading, never the statusline's file.
      data.claude = lim;
      data.weekFrom = weekFrom;
      await cx.sleep(0);
      const weeks = { claude: weekView(data, now, "claude") };
      const w = weeks.claude;
      const claims = (w.none ? w.top : w.pts.filter(([, v]) => v >= 0.05).slice(0, TOP).map(([k]) => k)).slice(0, COLORS);
      const ranges = {};
      for (const r of RANGES.slice(0, 3)) { ranges[r.id] = rangeView(data, r.id, null, now, claims); await cx.sleep(0); }
      const used = new Set(claims);
      for (const k of w.top ?? []) used.add(k);
      for (const [k] of w.pts ?? []) used.add(k);
      for (const r of Object.values(ranges)) for (const p of r.projects) used.add(p.key);
      const projects = {};
      for (const k of used) if (data.projects[k]) projects[k] = data.projects[k];
      const agentsDoc = await scan;
      const snap = {
        v: SNAPSHOT_V, at: now, tz: data.tz, collectDevcontainers: withDevcontainers, rules: rulesSig(rules, prices),
        weeks, claims, ranges, projects, machines: status, agents: agentsDoc,
      };
      this.data = data;
      this.cache = new Map(RANGES.slice(0, 3).map((r) => [r.id, ranges[r.id]]));
      this.snap = snap;
      this.version++;
      this.shapes.clear();
      this.linkSig = null;
      this.usageAt = u?.at ?? null;
      this.lastCollect = Date.now();
      await this.save(snap);
    } catch (e) {
      this.failed = String(e?.message ?? e).split("\n")[0];
    } finally {
      this.busy = false;
      cx.notify();
    }
  }

  // ea-sidebar read Claude's limits again: the week is worked out again on the rows at hand.
  // Begun in a draw: the task sleeps first, so its notify isn't refused.
  followUsage(cx) {
    const u = shared("ea.usage");
    if (!this.data || !this.snap || !u?.at || u.at === this.usageAt) return;
    this.usageAt = u.at;
    cx.spawn(async (cx) => {
      await cx.sleep(0);
      this.keepReading(u);
      const lim = claudeLimits(u, this.trail());
      if (!lim) return;
      this.data.claude = lim;
      const now = Date.now();
      this.snap = { ...this.snap, weeks: { claude: weekView(this.data, now, "claude") } };
      this.version++;
      this.shapes.clear();
      cx.notify();
    });
  }

  // The live Claude tabs: their `space / tab` label, --agent, folder and session (by the pid's
  // ~/.claude/sessions/<pid>.json, as ea-tabs reads it); then the tabs ea-sidebar learned
  // (data/ea-roles.json) that have no live Claude now, by their --agent alone.
  async mapTabs(cx) {
    const tabs = [];
    const live = terminals().filter((k) => k.state === "live" && !String(k.address).includes("/") && k.labels?.where);
    for (const k of live) {
      let fg = k.foreground ?? null;
      if (!fg?.argv || (isClaude(fg.argv) && !fg.pid)) {
        const r = await hc(["get", "--json", k.address]).catch(() => null);
        try { if (r?.code === 0) fg = JSON.parse(r.stdout).foreground ?? fg; } catch {}
      }
      if (!fg?.argv || !isClaude(fg.argv)) continue;
      const sids = new Set();
      if (fg.pid) {
        const text = await readTextFile(`${home()}/.claude/sessions/${fg.pid}.json`).catch(() => null);
        try { const s = JSON.parse(text ?? "null"); if (s?.sessionId) sids.add(s.sessionId); } catch {}
      }
      tabs.push({ where: k.labels.where, agent: flag(fg.argv, "--agent"), cwd: fg.cwd ?? k.cwd ?? null, sids, live: true });
    }
    const known = new Set(tabs.map((x) => x.where));
    const names = new Set();
    for (const s of spaces()) for (const tb of s.tabs ?? []) names.add(`${s.name} / ${tb.name}`);
    const text = await readTextFile(`${appHome()}/data/ea-roles.json`).catch(() => null);
    let roles = {};
    try { roles = JSON.parse(text ?? "{}") ?? {}; } catch {}
    for (const [where, role] of Object.entries(roles)) {
      if (known.has(where) || !names.has(where) || role?.machine || !isClaude(role?.argv)) continue;
      tabs.push({ where, agent: flag(role.argv, "--agent"), cwd: null, sids: new Set(), live: false });
    }
    const sig = JSON.stringify(tabs.map((x) => [x.where, x.agent, x.cwd, [...x.sids]]));
    if (sig !== this.tabSig) { this.tabs = tabs; this.tabSig = sig; this.attrMemo = null; }
    cx.notify();
  }

  // The week's sessions given to the Herdr tab they ran in: its session file (live), else the one
  // tab with its --agent (and, when two tabs have it, its starting folder), else for a session
  // without --agent the one plain-Claude tab in its starting folder. Sessions that match no tab, or
  // more than one, stay unattributed: fewer rows rather than wrong ones. Not a terminal's (Claude
  // desktop, VS Code) never match.
  attribute() {
    const doc = this.snap?.agents;
    if (!doc?.sessions) return null;
    const key = `${this.version}|${this.tabSig}`;
    if (this.attrMemo?.key === key) return this.attrMemo.v;
    const bySid = new Map();
    for (const tb of this.tabs) for (const s of tb.sids) bySid.set(s, tb);
    const same = (a, b) => a !== null && b !== null && trimSlash(a) === trimSlash(b);
    const rows = new Map();
    let rest = { w: 0, w60: 0, tok60: 0 };
    for (const s of doc.sessions) {
      let tab = bySid.get(s.sid) ?? null;
      if (!tab && s.entry === "cli") {
        let c = this.tabs.filter((tb) => (tb.agent ?? null) === (s.agent ?? null));
        const wheres = () => new Set(c.map((tb) => tb.where));
        if (!s.agent || wheres().size > 1) c = c.filter((tb) => same(tb.cwd, s.cwd));
        if (wheres().size === 1) tab = c[0];
      }
      if (!tab) { rest.w += s.w; rest.w60 += s.w60; rest.tok60 += s.tok60; continue; }
      let r = rows.get(tab.where);
      if (!r) {
        const [space, ...more] = tab.where.split(" / ");
        r = { where: tab.where, space, tab: more.join(" / ") || space, cwd: tab.cwd ?? s.cwd, w: 0, w60: 0, tok60: 0, last: 0, sub: { n: 0, w: 0, light: 0, known: 0 } };
        rows.set(tab.where, r);
      }
      r.w += s.w; r.w60 += s.w60; r.tok60 += s.tok60; r.last = Math.max(r.last, s.last);
      r.sub.n += s.sub.n; r.sub.w += s.sub.w; r.sub.light += s.sub.light; r.sub.known += s.sub.known;
    }
    const v = { rows: [...rows.values()].sort((a, b) => b.w - a.w), rest, total: doc.total };
    this.attrMemo = { key, v };
    return v;
  }

  ensure() { return this.cache.get(this.range) ?? this.snap?.ranges?.[this.range] ?? null; }

  // Which projects are open spaces (agent-usage's relink): by the live folders of the panes; and
  // the one Claude tab started in the folder of a project that is no space, which names it
  // (a workspace tab in a home-level folder, say).
  relink(cx) {
    const sp = spaces(), pn = panes();
    const sig = `${this.version}|${this.tabSig}|` + pn.map((p) => `${p.pane}\t${p.tab}\t${p.cwd ?? ""}`).join("\n");
    if (sig === this.linkSig || !this.snap) return;
    this.linkSig = sig;
    cx.spawn(async (cx) => {
      await cx.sleep(0);
      if (sig !== this.linkSig) return;
      const tabSpace = new Map();
      for (const s of sp) for (const t of s.tabs) tabSpace.set(t.id, s);
      const links = new Map();
      for (const p of pn) {
        const s = tabSpace.get(p.tab);
        if (!s || !p.cwd) continue;
        const k = this.projectOf(s.machine ?? null, p.cwd);
        if (!k) continue;
        if (!links.has(k)) links.set(k, s.id);
      }
      const tabOf = new Map();
      for (const pr of Object.values(this.snap?.projects ?? {})) {
        if (!pr?.path || pr.machine || this.spaceOf(pr.key)) continue;
        const here = new Set(this.tabs.filter((tb) => tb.cwd && trimSlash(tb.cwd) === trimSlash(pr.path)).map((tb) => tb.where));
        if (here.size === 1) { const w = [...here][0]; tabOf.set(pr.key, w.split(" / ").slice(1).join(" / ") || w); }
      }
      this.links = links;
      this.tabOf = tabOf;
      this.paint = null;
      this.attrMemo = null;
      cx.notify();
    });
  }

  projectOf(machine, cwd) {
    let best = null, len = 0;
    const dir = trimSlash(cwd);
    for (const pr of Object.values(this.snap?.projects ?? {})) {
      if (!pr?.path || pr.key === SCRATCH_KEY || (pr.machine ?? null) !== machine) continue;
      const pp = trimSlash(pr.path);
      if ((dir === pp || dir.startsWith(pp + "/")) && pp.length > len) { best = pr.key; len = pp.length; }
    }
    return best;
  }

  // The space whose folder is this project's.
  spaceOf(key) {
    const pr = this.snap?.projects?.[key];
    if (!pr?.path) return null;
    return spaces().find((s) => (s.machine ?? null) === (pr.machine ?? null) && trimSlash(s.folder) === trimSlash(pr.path)) ?? null;
  }

  palette(rv) {
    const keys = [...new Set([...(this.snap?.claims ?? []), ...(rv?.segKeys ?? [])])].filter((k) => k !== SCRATCH_KEY).slice(0, COLORS);
    const avatars = shared("space.colors") ?? {};
    const sig = `${this.version}|${keys.join("|")}|${JSON.stringify(avatars)}|${spaces().map((s) => s.folder).join(",")}`;
    if (this.paint?.key === sig) return this.paint.colors;
    const hexOf = (c) => (c ? (c.startsWith("#") ? c : MARK[c] ?? null) : null);
    const taken = new Set(Object.values(avatars).map(hexOf).filter(Boolean));
    const colors = new Map();
    for (const k of keys) {
      const s = this.spaceOf(k);
      const hex = s ? hexOf(avatars[s.id]) : null;
      if (hex && hex !== GREEN) colors.set(k, hex);
    }
    for (const k of keys) {
      if (colors.has(k)) continue;
      const used = new Set(colors.values());
      const pick = PALETTE.find((x) => !taken.has(x) && !used.has(x)) ?? PALETTE.find((x) => !used.has(x));
      if (pick) colors.set(k, pick);
    }
    this.paint = { key: sig, colors };
    return colors;
  }

  color(key, t) { return (key && this.colors?.get(key)) ?? t.dim; }

  // ---------------------------------------------------------------- names

  hidden() { return shared("names.hidden") === true; }
  flipNames() { setShared("names.hidden", !this.hidden()); }
  name(key) {
    if (key === SCRATCH_KEY) return "Other folders";
    const real = this.tabOf.get(key) ?? this.snap?.projects?.[key]?.name ?? "";
    return this.hidden() ? alias.project(real) : real;
  }
  machineName(m) {
    if (m === "" || m === null) return { windows: "PC", linux: "This computer" }[app()?.platform] ?? "Mac";
    return this.hidden() ? alias.machine(m) : m;
  }
  // A tab's row: "space · tab", or the project's name when the tab is the project's own (a
  // workspace tab), with that project's color.
  agentLabel(r) {
    const key = r.cwd ? this.projectOf(null, r.cwd) : null;
    const pname = key ? (this.tabOf.get(key) ?? this.snap?.projects?.[key]?.name ?? null) : null;
    const space = this.hidden() ? alias.project(r.space) : r.space;
    const tab = this.hidden() ? alias.label(r.tab) : r.tab;
    const own = key && !this.spaceOf(key) && pname === r.tab;
    return { key, text: own ? tab : `${space} · ${tab}`, possessive: own ? `the ${tab}'s` : `the ${space} ${tab}'s`, plain: own ? tab : `${space} · ${tab}` };
  }

  choose(id, cx) { this.range = id; cx.notify(); }

  // ---------------------------------------------------------------- details

  openDetail(kind, cx) {
    this.detail = kind;
    const d = this.details[kind];
    if (!d || d.error || Date.now() - d.at > EVERY) this.fetchDetail(kind, cx);
    cx.notify();
  }

  fetchDetail(kind, cx) {
    if (this.detailBusy[kind]) return;
    this.detailBusy[kind] = true;
    cx.notify();
    cx.spawn(async (cx) => {
      const data = await loadDetails(kind, { exec, dir: `${appHome()}/mods/ea-sidebar`, tz: this.snap?.tz ?? null });
      this.details[kind] = data;
      this.detailBusy[kind] = false;
      cx.notify();
    });
  }

  detailKey(e, cx) {
    const kind = this.detail;
    if (e.key === "escape" || e.key === "backspace" || e.key === "left") { cx.stop_propagation(); this.detail = null; cx.notify(); return; }
    if (e.modifiers?.control || e.modifiers?.alt || e.modifiers?.platform || e.modifiers?.shift) return;
    const r = SERVICES[kind].ranges[["1", "2", "3"].indexOf(e.key)];
    if (r) { cx.stop_propagation(); this.detailRange[kind] = r[0]; cx.notify(); return; }
    if (e.key === "r") { cx.stop_propagation(); this.fetchDetail(kind, cx); }
  }

  detailHeader(t) {
    const kind = this.detail, svc = SERVICES[kind], d = this.details[kind];
    const icon = kind === "or" ? image(`${DIR}/openrouter.svg`).w(18).h(12) : kind === "fal" ? image(`${DIR}/fal.svg`).size(16)
      : svg(`${DIR}/elevenlabs.svg`).size(16).text_color(t.foreground);
    const el = h_flex().flex_none().h(HEAD_H).px(PADR).gap(10).items_center().border_b(1).border_color(t.border)
      .child(div().id("usage-back").px(6).py(3).rounded(4).cursor_pointer().text_size(BODY).text_color(t.muted)
        .hover((st) => st.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => { cx.stop_propagation(); this.detail = null; cx.notify(); })
        .child("‹ Agent Usage"))
      .child(div().text_color(t.dim).child("/"))
      .child(h_flex().gap(8).items_center().child(icon).child(div().text_size(CARD).font_bold().child(svc.name)))
      .child(div().flex_1())
      .child(h_flex().gap(4).items_center().children(svc.ranges.map(([id, label]) => {
        const on = this.detailRange[kind] === id;
        return div().id(`detail-range-${id}`).px(9).py(4).rounded(6).text_size(12.5).cursor_pointer()
          .text_color(on ? t.foreground : t.muted)
          .when(on, (x) => x.bg(t.selected))
          .when(!on, (x) => x.hover((st) => st.bg(t.hover).text_color(t.foreground)))
          .on_click((_e, cx) => { this.detailRange[kind] = id; cx.notify(); })
          .child(label);
      })))
      .child(div().ml(6).text_size(12.5).text_color(t.muted).child(d?.at ? `updated ${ago(d.at, Date.now())}` : this.detailBusy[kind] ? "reading…" : ""))
      .child(div().id("detail-refresh").p(4).rounded(4).cursor_pointer().text_color(t.muted)
        .hover((st) => st.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => this.fetchDetail(kind, cx))
        .child(this.detailBusy[kind] ? svg(SPINNER).size(13).spin(900) : svg(`${DIR}/refresh.svg`).size(13)));
    if (this.overlay) {
      el.child(div().id("usage-close").p(4).rounded(4).cursor_pointer().text_color(t.muted)
        .hover((st) => st.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => { cx.stop_propagation(); closeOverlay(this.overlay); })
        .child(svg("mods/pane/close.svg").size(14)));
    }
    return el;
  }

  key(e, cx) {
    if (this.detail) { this.detailKey(e, cx); return; }
    if (e.key === "escape") {
      cx.stop_propagation();
      if (this.overlay) closeOverlay(this.overlay);
      return;
    }
    if (e.modifiers?.control || e.modifiers?.alt || e.modifiers?.platform || e.modifiers?.shift) return;
    const i = ["1", "2", "3"].indexOf(e.key);
    if (i >= 0) { this.choose(RANGES[i].id, cx); cx.stop_propagation(); return; }
    if (e.key === "r") { cx.stop_propagation(); cx.spawn(async (cx) => { await this.mapTabs(cx); await this.collect(cx); }); }
    if (e.key === "h") { cx.stop_propagation(); this.flipNames(); }
  }

  zoom() { return Number(settings()?.zoom) || 1; }

  // Claude's week as a block (limits.js), at the snapshot's moment.
  week() {
    const w = this.snap?.weeks?.claude;
    if (!w || w.none) return null;
    const now = this.snap.at;
    const b = limitBlock(w.pct, w.end, WEEK_MS, now);
    return b ? { w, b, now } : null;
  }

  // The weighted tokens one point of the week costs (agents.mjs's unit), or null.
  perPoint() {
    const k = this.week();
    const tw = this.snap?.agents?.total?.w;
    return k && k.b.pct > 0 && tw > 0 ? tw / k.b.pct : null;
  }

  // ---------------------------------------------------------------- header

  header(t) {
    const now = Date.now();
    const s = this.snap;
    const working = agents().filter((a) => a.status === "working").length;
    const el = h_flex().flex_none().h(HEAD_H).px(PADR).gap(12).items_center().border_b(1).border_color(t.border)
      .child(div().text_size(CARD).font_bold().child("Agent Usage"));
    if (working > 0) {
      el.child(h_flex().gap(8).items_center().text_size(BODY).text_color(t.muted)
        .child(div().size(7).rounded(3.5).flex_none().bg(t.working).loop("opacity", pulse))
        .child(div().child(`${working} ${working === 1 ? "agent" : "agents"} working`)));
    }
    el.child(div().flex_1());
    const hidden = this.hidden();
    el.child(div().id("usage-names").px(6).py(3).rounded(4).cursor_pointer().text_size(12.5).text_color(hidden ? t.foreground : t.muted)
      .when(hidden, (d) => d.bg(t.selected))
      .hover((st) => st.bg(t.hover).text_color(t.foreground))
      .on_click(() => this.flipNames())
      .child(hidden ? "Show names" : "Hide names"));
    el.child(div().text_size(12.5).text_color(t.muted).child(s ? `updated ${ago(s.at, now)}` : this.busy ? "reading…" : ""))
      .child(div().id("usage-refresh").p(4).rounded(4).cursor_pointer().text_color(t.muted)
        .hover((st) => st.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => cx.spawn(async (cx) => { await this.mapTabs(cx); await this.collect(cx); }))
        .child(this.busy ? svg(SPINNER).size(13).spin(900) : svg(`${DIR}/refresh.svg`).size(13)));
    if (this.overlay) {
      el.child(div().id("usage-close").p(4).rounded(4).cursor_pointer().text_color(t.muted)
        .hover((st) => st.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => { cx.stop_propagation(); closeOverlay(this.overlay); })
        .child(svg("mods/pane/close.svg").size(14)));
    }
    return el;
  }

  // ---------------------------------------------------------------- top: the verdict and the ruler

  // "Claude is heading for 47%." and "Using 6.8% a day. 14% a day would last. The 5-hour window
  // is at 2% and resets 16:49." (limits.js's verdict(), in the render's words.)
  verdictWords() {
    const k = this.week();
    const u = shared("ea.usage");
    if (!k) {
      if (!this.snap) return { one: this.failed ? "No figures yet." : "Reading transcripts…", two: null, level: "none" };
      return { one: "No weekly limit reading yet.", two: u?.error ? `Claude's limits: ${u.error}.` : "ea-sidebar reads Claude's limits every few minutes.", level: "none" };
    }
    const { b, w, now } = k;
    const p = b.pace;
    let one, two;
    if (p.state === "out") {
      one = "Claude's week is dry.";
      two = `Resets ${dayWord(b.resets, now)} ${clock(b.resets)}.`;
    } else {
      const r = formatRate(perDay(b.pct, b.resets, now));
      // On the week's first day limits.js counts what is used as a whole day's (perDay()).
      two = `Using ${r}% a day.`;
      if (p.budgetPerDay != null) two += ` ${formatBudget(p.budgetPerDay)}% a day would last.`;
      if (p.runsOutAt) {
        const dry = dryAt(p.runsOutAt);
        one = `Claude runs dry ${whenShort(dry, now)}.`;
      } else one = `Claude is heading for ${Math.round(p.projected)}%.`;
    }
    const fh = w.fiveHour;
    if (fh && Number.isFinite(fh.pct) && fh.resets > Date.now()) two += ` The 5-hour window is at ${Math.round(fh.pct)}% and resets ${clock(fh.resets)}.`;
    return { one, two, level: b.level };
  }

  // The verdict's tone: sand while it lasts, as the sidebar's week bar; the level's color when not.
  tone(level, t) { return level === "ok" ? t.ansi3 : level === "none" ? t.dim : levelColor(level, t); }

  verdict(t) {
    const v = this.verdictWords();
    const stale = (this.age() ?? 0) > STALE_DIM;
    return v_flex().flex_none().gap(6)
      .child(h_flex().gap(14).items_center()
        .child(div().w(3).h(36).flex_none().rounded(1.5).bg(stale ? t.dim : this.tone(v.level, t)))
        .child(div().min_w(0).text_size(HEADLINE).line_height(1.15).font_bold().text_color(stale ? t.dim : t.foreground).child(v.one)))
      .when(Boolean(v.two), (d) => d.child(div().pl(17).text_size(SECTION).text_color(t.muted).child(v.two)));
  }

  age() { const at = this.snap?.weeks?.claude?.at; return at ? Date.now() - at : null; }

  // The Claude week ruler: its row, the bar (what each project ate, the hatched projection, the
  // even-pace tick), the days, the legend. agent-usage's ruler() with the render's row and legend.
  ruler(t) {
    const el = v_flex().id("usage-ruler").flex_none().mt(20)
      .on_size_change((size, cx) => {
        const w = size.width / this.zoom();
        if (Math.abs((this.rulerW ?? 0) - w) > 1) { this.rulerW = w; cx.notify(); }
      });
    const k = this.week();
    if (!k) return el;
    const { b, w, now } = k;
    const W = this.rulerW;
    const p = b.pace;
    const out = p?.state === "out";
    const end = out ? 100 : Math.min(100, p?.projected ?? b.pct);
    const row = h_flex().flex_none().h(24).gap(10).items_center().text_size(BODY)
      .child(image(CLAUDE_ICON).w(15).h(15).flex_none())
      .child(div().font_semibold().child("Claude week"))
      .when(Boolean(this.plan), (d) => d.child(div().text_color(t.muted).child(this.plan)))
      .child(div().flex_1())
      .child(div().text_color(t.muted).child(out ? "dry" : paceWords(b)))
      .child(div().text_size(FIGURE).font_semibold().child(`${Math.round(b.pct)}%`))
      .when(!out && Boolean(p), (d) => d.child(div().text_color(t.muted).child(`ends at ${Math.round(p.projected)}%`)))
      .child(div().text_color(t.muted).child(`${out ? "until" : "resets"} ${whenShort(b.resets, now)}`));
    el.child(row);
    if (!W) return el.child(div().h(BAR_H + TICKS_H + 40));
    const x = (v) => Math.max(0, Math.min(100, v)) / 100 * W;
    const bar = div().relative().mt(7).w(W).h(BAR_H).flex_none().rounded(5).bg(t.hover);
    // The colored projects, by the points they ate, then the rest.
    const segs = [];
    let rest = w.ptsRest ?? 0;
    for (const [key, v] of w.pts ?? []) { if (this.colors?.has(key)) segs.push([key, v]); else rest += v; }
    const sum = segs.reduce((a, s) => a + s[1], 0) + rest;
    const f = sum > 0 ? b.pct / sum : 0;
    for (const s of segs) s[1] *= f;
    if (rest * f > 0.05) segs.push([null, rest * f]);
    let at = 0;
    segs.forEach(([key, v], i) => {
      const w0 = x(at), w1 = x(at + v);
      at += v;
      if (w1 - w0 < 0.5) return;
      bar.child(div().absolute().left(w0).top(0).w(w1 - w0).h(BAR_H)
        .bg(key === null ? t.dim : this.color(key, t)).when(i === 0, (d) => d.rounded_l(5)));
    });
    // What this pace burns, hatched; "ends at" beside it.
    const hatchW = x(end) - x(b.pct);
    if (!out && hatchW >= 2) {
      const hp = this.shape(`hatch|${Math.round(hatchW)}`, () => rect(Math.round(hatchW), BAR_H, end >= 100 ? 3 : 0));
      const hatch = div().absolute().left(x(b.pct)).top(0).w(Math.round(hatchW)).h(BAR_H);
      if (hp) hatch.child(window.paint_path(hp, Background.pattern_slash(fade(b.level === "ok" ? t.muted : this.tone(b.level, t), 0.6), 1.5, 7)).absolute().top(0).left(0).size_full());
      bar.child(hatch);
    }
    const endWords = !out && p ? `ends at ${Math.round(p.projected)}%` : null;
    if (endWords && W - x(end) >= textW(endWords, LABEL) + 16) {
      bar.child(div().absolute().left(x(end) + 14).top(0).h(BAR_H).flex().items_center()
        .text_size(LABEL).text_color(t.muted).whitespace_nowrap().child(endWords));
    }
    bar.child(div().absolute().left(x(b.even) - 1).top(-3).w(2).h(BAR_H + 6).bg(t.foreground));
    el.child(bar);
    el.child(this.ticks(t, b, W, now));
    // The legend: each colored project's points, the hatch, the tick.
    const legend = h_flex().flex_none().mt(10).gap(16).items_center().text_size(SMALL);
    for (const [key, v] of segs) {
      if (key === null) continue;
      legend.child(h_flex().gap(6).items_center()
        .child(div().size(9).rounded(4.5).flex_none().bg(this.color(key, t)))
        .child(div().child(`${this.name(key)} ${v.toFixed(1)}`)));
    }
    const sw = this.shape("hatch-key", () => rect(14, 9, 0));
    legend.child(h_flex().gap(6).items_center()
      .child(div().w(14).h(9).flex_none().relative()
        .when(Boolean(sw), (d) => d.child(window.paint_path(sw, Background.pattern_slash(fade(t.muted, 0.7), 1.5, 4)).absolute().top(0).left(0).size_full())))
      .child(div().text_color(t.muted).child("at this pace")));
    legend.child(h_flex().gap(6).items_center()
      .child(div().w(2).h(11).flex_none().bg(t.foreground))
      .child(div().text_color(t.muted).child("even pace now")));
    el.child(legend);
    return el;
  }

  // The ruler's days as the render sets them: the week's start day to its reset day, spread
  // evenly; today bright.
  ticks(t, b, W, now) {
    const el = h_flex().w(W).h(TICKS_H).flex_none().mt(5).justify_between();
    const today = localMidnight(now);
    for (let d = localMidnight(b.start); d < b.resets; d = nextLocalMidnight(d)) {
      el.child(div().text_size(LABEL - 0.5).text_color(d === today ? t.foreground : t.dim).child(short(d + 12 * HOUR_MS)));
    }
    return el;
  }

  // ---------------------------------------------------------------- top: the spend cards

  card(t, { id, icon, title, low, sub, pct, color, last, open }) {
    return h_flex().id(id).flex_none().gap(12).items_start().py(10).when(!last, (d) => d.border_b(1).border_color(t.border))
      .when(Boolean(open), (d) => d.cursor_pointer().rounded(6).hover((st) => st.bg(t.hover))
        .on_click((_e, cx) => { cx.stop_propagation(); this.openDetail(open, cx); }))
      .child(h_flex().w(20).h(20).mt(1).flex_none().items_center().justify_center().child(icon))
      .child(v_flex().flex_1().min_w(0)
        .child(div().text_size(CARD).font_semibold().text_color(low ? t.blocked : t.foreground).truncate().child(title))
        .child(div().mt(2).text_size(SMALL).text_color(t.muted).truncate().child(sub ?? ""))
        .child(div().mt(8).h(6).w_full().rounded(3).bg(t.hover)
          .when(pct !== null, (d) => d.child(div().h(6).rounded(3).w(`${Math.max(3, Math.min(100, pct))}%`).bg(color)))))
      .when(Boolean(open), (d) => d.child(div().flex_none().mt(1).pr(2).text_size(CARD).text_color(t.dim).child("›")));
  }

  spend(t) {
    const or = shared("ea.openrouter"), fal = shared("ea.fal"), el = shared("ea.eleven");
    const col = v_flex().flex_1().min_w(0).px(PADR).pt(8).pb(8);
    // OpenRouter: ea-sidebar's orCell and splitText, in sentences.
    let c;
    if (!or) c = { title: "OpenRouter: reading…", sub: "", pct: null };
    else if (or.missing) c = { title: "OpenRouter: no key.", sub: "Add one to the Keychain (service openrouter).", pct: null };
    else if (or.error) c = { title: "OpenRouter: couldn't read.", sub: String(or.error), pct: null };
    else {
      const parts = [`${usd(or.used)} used of ${usd(or.total)}`];
      for (const [n, k] of Object.entries(or.split ?? {})) {
        const name = this.hidden() ? alias.machine(n) : n;
        parts.push(k.usage != null ? `${name} key ${usd0(k.usage)}` : k.missing ? `${name}: no key` : `${name} key unreadable`);
      }
      const known = Object.values(or.split ?? {}).every((k) => k.usage != null);
      const other = known ? or.used - Object.values(or.split ?? {}).reduce((a, k) => a + k.usage, 0) : 0;
      if (other >= 0.01) parts.push(`other ${usd(other)}`);
      c = { title: `OpenRouter has ${usd(or.left)} left.`, low: or.left < 1, sub: parts.join(" · "), pct: or.total > 0 ? (or.used / or.total) * 100 : 100 };
    }
    col.child(this.card(t, { id: "spend-or", icon: image(`${DIR}/openrouter.svg`).w(20).h(14), color: t.accent, open: "or", ...c }));
    // fal: falCell's balance and this month's spend.
    if (!fal) c = { title: "fal: reading…", sub: "", pct: null };
    else if (fal.missing) c = { title: "fal: no key.", sub: "Add one to the Keychain (service fal).", pct: null };
    else if (fal.error) c = { title: "fal: couldn't read.", sub: String(fal.error), pct: null };
    else {
      const top = (fal.models ?? []).slice(0, 2).map(([n, v]) => `${n} ${usd0(v)}`);
      const sub = fal.month == null ? "Spend needs a BILLING key." : [`${usd0(fal.month)} spent this month`, ...top].join(" · ");
      c = { title: `fal has ${usd(fal.left)} left.`, low: fal.left < 1, sub, pct: fal.month != null && fal.month + fal.left > 0 ? (fal.month / (fal.month + fal.left)) * 100 : 0 };
    }
    col.child(this.card(t, { id: "spend-fal", icon: image(`${DIR}/fal.svg`).size(18), color: t.ansi1, open: "fal", ...c }));
    // ElevenLabs: elCell's credits, tier and reset.
    if (!el) c = { title: "ElevenLabs: reading…", sub: "", pct: null };
    else if (el.missing) c = { title: "ElevenLabs: no key.", sub: "Add one to the Keychain (service elevenlabs).", pct: null };
    else if (el.error) c = { title: "ElevenLabs: couldn't read.", sub: String(el.error), pct: null };
    else {
      const parts = [`${credits(el.used)} used of ${credits(el.limit)}`];
      if (el.tier) parts.push(cap(String(el.tier).replace(/_/g, " ")));
      if (el.reset) { const d = new Date(el.reset); parts.push(`resets ${MONTHS[d.getMonth()]} ${d.getDate()}`); }
      if (el.over >= 0.01) parts.push(`overage ${usd(el.over)}`);
      c = { title: `ElevenLabs: ${credits(el.left)} credits left.`, low: el.left < el.limit * 0.05, sub: parts.join(" · "), pct: el.limit > 0 ? (el.used / el.limit) * 100 : 100 };
    }
    col.child(this.card(t, { id: "spend-el", icon: svg(`${DIR}/elevenlabs.svg`).size(18).text_color(t.foreground), color: t.ansi5, last: true, open: "el", ...c }));
    return col;
  }

  // ---------------------------------------------------------------- middle: the week chart

  scales(w, size) {
    const x0 = AXIS_W, x1 = Math.max(x0 + 10, size.width - CHART_R);
    const y0 = CHART_T, y1 = Math.max(y0 + 10, size.height - AXIS_B);
    const x = (ms) => x0 + (ms - w.start) / (w.end - w.start) * (x1 - x0);
    const y = (v) => y1 - Math.max(0, Math.min(100, v)) / 100 * (y1 - y0);
    return { x0, x1, y0, y1, x, y };
  }

  shape(key, build) {
    const s = this.shapes.get(key);
    if (s !== undefined) return s;
    this.wanted.set(key, build);
    return null;
  }

  build(cx) {
    if (!this.wanted.size || this.building) return;
    const jobs = [...this.wanted];
    this.wanted.clear();
    this.building = true;
    cx.spawn(async (cx) => {
      await cx.sleep(0);
      try {
        for (const [k, f] of jobs) {
          if (!this.shapes.has(k)) this.shapes.set(k, f());
          await cx.sleep(0);
        }
        if (this.shapes.size > 300) this.shapes.clear();
      } finally {
        this.building = false;
        cx.notify();
      }
    });
  }

  // agent-usage's chartShapes(), with the render's grid (0, 50, 100) and dashes.
  chartShapes(w, size) {
    const { x0, x1, y, x } = this.scales(w, size);
    const line = (pts, width, dash) => {
      const b = PathBuilder.stroke(width).move_to(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) b.line_to(pts[i][0], pts[i][1]);
      if (dash) b.dash_array(dash);
      return b.build();
    };
    const xs = w.times.map(x);
    const bands = w.tops.map((top, b) => {
      const pts = top.map((v, i) => [xs[i], y(v)]);
      const under = b === 0 ? top.map((_v, i) => [xs[i], y(0)]) : w.tops[b - 1].map((v, i) => [xs[i], y(v)]);
      for (let i = under.length - 1; i >= 0; i--) pts.push(under[i]);
      return PathBuilder.fill().add_polygon(pts, true).build();
    });
    const last = w.tops[w.tops.length - 1];
    const grid = PathBuilder.stroke(1);
    for (const v of [0, 50, 100]) grid.move_to(x0, y(v) + 0.5).line_to(x1, y(v) + 0.5);
    return {
      bands,
      top: line(last.map((v, i) => [xs[i], y(v)]), 1.2),
      even: line(w.even.map(([tm, v]) => [x(tm), y(v)]), 1.3),
      projection: w.projection && w.projection.length > 1 ? line(w.projection.map(([tm, v]) => [x(tm), y(v)]), 1.4, [4, 4]) : null,
      grid: grid.build(),
    };
  }

  readingAt(w, at) {
    const lerp = (pts, tm) => {
      for (let i = 1; i < pts.length; i++) {
        if (tm <= pts[i][0]) { const [ta, va] = pts[i - 1], [tb, vb] = pts[i]; return tb > ta ? va + (vb - va) * (tm - ta) / (tb - ta) : vb; }
      }
      return pts.length ? pts[pts.length - 1][1] : 0;
    };
    return { even: lerp(w.even, at) };
  }

  chart(t) {
    const box = div().id("usage-chart").w_full().h(CHART_H).flex_none().relative()
      .on_size_change((size, cx) => {
        const z = this.zoom();
        const next = { width: size.width / z, height: size.height / z };
        const was = this.chartSize;
        if (!was || Math.abs(was.width - next.width) > 0.5 || Math.abs(was.height - next.height) > 0.5) { this.chartSize = next; cx.notify(); }
      });
    const w = this.snap?.weeks?.claude;
    const size = this.chartSize;
    if (!w || w.none || !size) {
      if (this.snap && (!w || w.none)) box.child(div().size_full().flex().items_center().justify_center().text_size(BODY).text_color(t.muted).child("No weekly reading yet."));
      return box;
    }
    const { x0, x1, y0, y1, x, y } = this.scales(w, size);
    const p = this.shape(`chart|${this.version}|${Math.round(size.width)}|${Math.round(size.height)}`, () => this.chartShapes(w, size));
    if (!p) return box;
    const now = w.now;
    const tone = this.tone(w.verdict?.level ?? "ok", t);
    const full = (path, color) => window.paint_path(path, color).absolute().top(0).left(0).size_full();
    const last = w.tops[w.tops.length - 1];
    const usedNow = last[last.length - 1];
    // Nights, 00:00 to the usable day's start: the even pace and the projection rest there.
    for (let d = localMidnight(w.start); d < w.end; d = nextLocalMidnight(d)) {
      const a = Math.max(d, w.start), b = Math.min(usableStart(d), w.end);
      if (b > a) box.child(div().absolute().left(x(a)).top(y0).w(Math.max(1, x(b) - x(a))).h(y1 - y0).bg(fade(t.foreground, 0.035)));
    }
    box.child(full(p.grid, t.border));
    const axis = (v, text) => box.child(div().absolute().left(0).top(y(v) - 8).w(AXIS_W - 8).whitespace_nowrap().text_right().text_size(LABEL - 0.5).text_color(t.dim).child(text));
    axis(100, "100%");
    axis(50, "50%");
    axis(0, "0%");
    // The day names, at each midnight; today's bright.
    const today = localMidnight(this.snap.at);
    const dayName = (ms, at, align) => {
      const text = short(ms);
      const tw = textW(text, LABEL);
      const left = align === "start" ? at : align === "end" ? at - tw : at - tw / 2;
      box.child(div().absolute().left(left).top(y1 + 8).text_size(LABEL).text_color(localMidnight(ms) === today ? t.foreground : t.dim).whitespace_nowrap().child(text));
    };
    for (let d = localMidnight(w.start); d < w.end; d = nextLocalMidnight(d)) {
      const a = Math.max(d, w.start), e = Math.min(nextLocalMidnight(d), w.end);
      if (x(e) - x(a) < 24) continue;
      const mid = (x(a) + x(e)) / 2;
      dayName(d + 12 * HOUR_MS, mid, mid - x0 < 14 ? "start" : x1 - mid < 14 ? "end" : "middle");
    }
    // Used so far, by project.
    const order = [...w.top, null];
    p.bands.forEach((band, b) => {
      const key = order[b];
      const own = key && this.colors?.has(key) ? this.color(key, t) : t.dim;
      box.child(full(band, Background.solid(own).opacity(key ? 0.85 : 0.6)));
    });
    box.child(full(p.even, t.muted));
    if (p.projection) box.child(full(p.projection, tone));
    box.child(full(p.top, fade(t.foreground, 0.5)));
    // "heading for N%" above the projection's end; "even pace" above the even line near its end.
    if (w.projection && w.projection.length > 1 && w.pace?.state === "ok") {
      const [te, ve] = w.projection[w.projection.length - 1];
      const words = w.pace.runsOutAt ? `dry ${whenShort(dryAt(w.pace.runsOutAt), Date.now())}` : `heading for ${Math.round(w.pace.projected)}%`;
      box.child(div().absolute().right(size.width - x(te) + 12).top(y(ve) - 24).text_size(LABEL).text_color(tone).whitespace_nowrap().child(words));
    }
    const ex = x0 + (x1 - x0) * 0.89;
    const at = w.start + (ex - x0) / (x1 - x0) * (w.end - w.start);
    box.child(div().absolute().right(size.width - ex).top(y(this.readingAt(w, at).even) - 26).text_size(LABEL).text_color(t.muted).whitespace_nowrap().child("even pace"));
    // Now: a hairline, the dot at the reading, its words.
    box.child(div().absolute().left(x(now)).top(y0).w(1).h(y1 - y0).bg(fade(t.foreground, 0.5)));
    const busy = agents().some((a) => a.status === "working");
    box.child(div().absolute().left(x(now) - 3.5).top(y(usedNow) - 3.5).size(7).rounded(3.5).bg(t.foreground).when(busy, (d) => d.loop("opacity", pulse)));
    box.child(div().absolute().left(x(now) + 7).top(y(usedNow) - 24).text_size(LABEL).text_color(t.foreground).whitespace_nowrap().child(`now · ${Math.round(usedNow)}%`));
    return box;
  }

  // ---------------------------------------------------------------- middle: Burning now, By agent

  dot(color) { return div().size(9).rounded(4.5).flex_none().bg(color); }

  mini(share, color, t) {
    return div().w(TRACK_W).h(6).flex_none().rounded(3).bg(t.hover).relative()
      .child(div().absolute().left(0).top(0).h(6).rounded(3).w(Math.max(share > 0 ? 3 : 0, Math.min(1, share) * TRACK_W)).bg(color));
  }

  title(t, text, note, right) {
    const el = h_flex().flex_none().h(22).gap(8).items_center()
      .child(div().text_size(SECTION).font_semibold().child(text))
      .when(Boolean(note), (d) => d.child(div().text_size(SMALL).text_color(t.muted).child(note)))
      .child(div().flex_1());
    if (right) el.child(right);
    return el;
  }

  burnNow(t, at) {
    const el = v_flex().flex_none();
    const pp = this.perPoint();
    const ph = (w60) => (pp ? w60 / pp : null);
    const totalH = at ? ph(at.rows.reduce((a, r) => a + r.w60, 0) + at.rest.w60) : null;
    el.child(this.title(t, "Burning now", "last hour", totalH === null ? null : div().font_family(MONO).text_size(SMALL).child(rate(totalH))));
    const rows = at ? at.rows.filter((r) => r.w60 > 0).sort((a, b) => b.w60 - a.w60) : [];
    if (!at) return el.child(h_flex().h(BURN_H).items_center().text_size(BODY).text_color(t.dim).child(this.snap ? "No session scan yet." : "Reading transcripts…"));
    if (!rows.length && !(at.rest.w60 > 0)) return el.child(h_flex().h(BURN_H).items_center().text_size(BODY).text_color(t.dim).child("Nothing in the last hour."));
    const line = (id, color, name, tok, w60) => h_flex().id(id).flex_none().h(BURN_H).gap(9).items_center().text_size(BODY)
      .child(this.dot(color))
      .child(div().flex_1().min_w(0).truncate().child(name))
      .child(div().w(70).flex_none().text_right().font_family(MONO).text_size(SMALL).child(mtok(tok)))
      .child(div().w(70).flex_none().text_right().font_family(MONO).text_size(SMALL).text_color(t.muted).child(rate(ph(w60))));
    rows.slice(0, BURN_MOST).forEach((r, i) => {
      const lab = this.agentLabel(r);
      el.child(line(`burn-${i}`, this.color(lab.key, t), lab.text, r.tok60, r.w60));
    });
    const more = rows.slice(BURN_MOST);
    const rest = { tok60: at.rest.tok60 + more.reduce((a, r) => a + r.tok60, 0), w60: at.rest.w60 + more.reduce((a, r) => a + r.w60, 0) };
    if (rest.w60 > 0 && (!rows.length || rest.w60 >= 0.05 * (rows[0]?.w60 ?? 0))) el.child(line("burn-rest", t.dim, rows.length ? "other sessions" : "sessions outside Herdr tabs", rest.tok60, rest.w60));
    return el;
  }

  byAgent(t, at) {
    const el = v_flex().flex_none().mt(16).child(this.title(t, "By agent", "this week"));
    if (!at || !at.rows.length) return el.child(h_flex().h(ROW_H).items_center().text_size(BODY).text_color(t.dim).child(at ? "No Herdr tab used Claude this week." : "…"));
    const total = at.total?.w || 1;
    at.rows.slice(0, AGENTS_MOST).forEach((r, i) => {
      const lab = this.agentLabel(r);
      const f = r.w / total;
      const c = this.color(lab.key, t);
      el.child(h_flex().id(`agent-${i}`).flex_none().h(ROW_H).gap(9).items_center().text_size(BODY)
        .child(this.dot(c))
        .child(h_flex().flex_1().min_w(0).gap(0).items_center()
          .child(div().flex_none().child(lab.text))
          .when(r.sub.n >= 5, (d) => d.child(div().min_w(0).truncate().text_color(t.muted).child(` · ${r.sub.n} sub-agents`))))
        .child(this.mini(f, c, t))
        .child(div().w(40).flex_none().text_right().font_family(MONO).text_size(SMALL).text_color(t.muted).child(share(f))));
    });
    return el;
  }

  // Where it went: the tab whose sub-agents used the most of the week, and how many of them were
  // light workers; else the biggest tab.
  where(t, at) {
    if (!at || !at.rows.length) return null;
    const total = at.total?.w || 1;
    const subs = [...at.rows].sort((a, b) => b.sub.w - a.sub.w)[0];
    let text;
    if (subs && subs.sub.w / total >= 0.01) {
      const lab = this.agentLabel(subs);
      const n = subs.sub.n;
      const unjudged = n - subs.sub.known;
      text = `${lab.possessive} sub-agents used ${share(subs.sub.w / total)} of this week's Claude so far. `
        + `${subs.sub.light} of the ${n} ${n === 1 ? "was a light worker" : "were light workers"}`
        + (unjudged > 0 ? ` (${unjudged} judged by model alone, no effort on record).` : ".");
    } else {
      const top = at.rows[0];
      text = `${this.agentLabel(top).plain} used ${share(top.w / total)} of this week's Claude so far.`;
    }
    return div().id("usage-where").flex_none().mt(14).px(12).py(10).rounded(9).bg(t.hover).border(1).border_color(t.border)
      .child(this.prose(t, "Where it went:", text));
  }

  // A paragraph with a bold lead-in. TextView draws no bold in this font, so the words wrap as
  // their own boxes.
  prose(t, lead, text) {
    const el = h_flex().w_full().flex_wrap().gap_x(3.6).text_size(12.5).line_height(1.45).text_color(t.foreground);
    lead.split(" ").forEach((w) => el.child(div().flex_none().font_bold().child(w)));
    text.split(/\s+/).filter(Boolean).forEach((w) => el.child(div().flex_none().child(w)));
    return el;
  }

  // ---------------------------------------------------------------- bottom

  periods(t, rv) {
    const sw = h_flex().gap(4).items_center().children(RANGES.slice(0, 3).map((r) => {
      const on = r.id === this.range;
      return div().id(`usage-range-${r.id}`).px(9).py(4).rounded(6).text_size(12.5).cursor_pointer()
        .text_color(on ? t.foreground : t.muted)
        .when(on, (d) => d.bg(t.selected))
        .when(!on, (d) => d.hover((st) => st.bg(t.hover).text_color(t.foreground)))
        .on_click((_e, cx) => this.choose(r.id, cx))
        .child(r.label);
    }));
    return h_flex().flex_none().mb(10).gap(14).items_center().child(sw).child(div().flex_1())
      .when(Boolean(rv) && !rv.empty, (d) => d.child(h_flex().gap(5).items_baseline()
        .child(div().text_size(CARD).font_bold().child(mtok(rv.T)))
        .child(div().text_size(12.5).child("tokens"))));
  }

  row(t, { id, color, name, nameColor, share: f, bar, value }) {
    const r = h_flex().id(id).flex_none().h(ROW_H).gap(9).items_center().text_size(12.8);
    if (color !== undefined) r.child(this.dot(color));
    r.child(div().flex_1().min_w(0).truncate().text_color(nameColor ?? t.foreground).child(name));
    if (bar !== undefined) r.child(this.mini(bar, color ?? t.muted, t));
    if (value !== undefined) r.child(div().w(56).flex_none().text_right().font_family(MONO).text_size(SMALL).whitespace_nowrap().child(value));
    if (f !== undefined) r.child(div().w(40).flex_none().text_right().font_family(MONO).text_size(SMALL).text_color(t.muted).child(share(f)));
    return r;
  }

  projects(t, rv) {
    const el = v_flex().flex_1().min_w(0).child(this.periods(t, rv));
    if (!rv) return el;
    if (rv.empty) return el.child(div().h(ROW_H).text_size(BODY).text_color(t.dim).child(RANGES.find((r) => r.id === this.range)?.empty ?? ""));
    const list = [...rv.projects].sort((a, b) => (b.wshare ?? 0) - (a.wshare ?? 0));
    const shown = list.length > PROJECTS_MOST ? list.slice(0, PROJECTS_MOST - 1) : list;
    const rest = list.slice(shown.length);
    shown.forEach((p, i) => {
      const other = p.key === SCRATCH_KEY;
      el.child(this.row(t, { id: `proj-${i}`, color: other ? t.dim : this.color(p.key, t), name: other ? "other" : this.name(p.key), bar: p.wshare ?? 0, value: mtok(p.T), share: p.wshare ?? 0 }));
    });
    if (rest.length) {
      const T = rest.reduce((a, p) => a + p.T, 0), f = rest.reduce((a, p) => a + (p.wshare ?? 0), 0);
      el.child(this.row(t, { id: "proj-rest", color: t.dim, name: "other", bar: f, value: mtok(T), share: f }));
    }
    return el;
  }

  // A model's color: the families as the render draws them, from the theme.
  modelColor(id, t) {
    if (/sonnet/i.test(id)) return t.ansi3;
    if (/opus/i.test(id)) return MARK.ansi3;
    if (/fable/i.test(id)) return t.ansi5;
    if (/haiku/i.test(id)) return t.muted;
    return t.dim;
  }

  models(t, rv) {
    const el = v_flex().flex_1().min_w(0).child(div().flex_none().h(22).mb(8).flex().items_center().text_size(SECTION).font_semibold().child("Models"));
    if (!rv || rv.empty) return el;
    const all = [...(rv.claude ?? []), ...(rv.codex ?? []), ...(rv.other ?? [])].sort((a, b) => (b.wshare ?? 0) - (a.wshare ?? 0));
    all.slice(0, MODELS_MOST).forEach((m, i) => {
      el.child(this.row(t, { id: `model-${i}`, color: this.modelColor(m.id, t), name: m.name, bar: m.wshare ?? 0, share: m.wshare ?? 0 }));
    });
    const [i, o, cw, cr] = WEIGHTS;
    el.child(div().flex_none().mt(8).text_size(LABEL).text_color(t.muted)
      .child(`Share weighted by token type: output ×${o}, cache write ×${cw}, cache read ×${cr}`));
    return el;
  }

  mix(t, rv) {
    const el = v_flex().w("26%").flex_none().min_w(0).child(div().flex_none().h(22).mb(8).flex().items_center().text_size(SECTION).font_semibold().child("Token mix"));
    if (!rv || rv.empty) return el;
    const [, out, cw, cr] = rv.tokens;
    el.child(this.row(t, { id: "mix-out", name: "output", nameColor: t.muted, value: mtok(out) }));
    el.child(this.row(t, { id: "mix-cw", name: "cache write", nameColor: t.muted, value: mtok(cw) }));
    el.child(this.row(t, { id: "mix-cr", name: "cache read", nameColor: t.muted, value: mtok(cr) }));
    const hosts = (rv.machines ?? []).filter((m) => m.box === null && m.T > 0);
    const away = (this.snap?.machines ?? []).filter((m) => !m.ok).map((m) => this.machineName(m.name));
    const said = hosts.length <= 1 ? `${this.machineName(hosts[0]?.m ?? "")} only` : hosts.map((m) => `${this.machineName(m.m)} ${share(m.share)}`).join(" · ");
    el.child(h_flex().id("mix-machines").flex_none().h(ROW_H).gap(9).items_center().text_size(12.8)
      .child(div().flex_none().text_color(t.muted).child("machines"))
      .child(div().flex_1().min_w(0).truncate().text_right().font_family(MONO).text_size(SMALL).child(said)));
    if (away.length) el.child(div().flex_none().text_size(LABEL).text_color(t.dim).text_right().child(`${away.join(", ")} unreachable`));
    return el;
  }

  // ---------------------------------------------------------------- render

  render(cx) {
    const t = theme();
    this.followUsage(cx);
    this.relink(cx);
    const rv = this.snap ? this.ensure() : null;
    this.colors = this.palette(rv);
    const at = this.attribute();
    const root = v_flex().id("usage").size_full().min_h(0).bg(t.surface).text_color(t.foreground).text_size(BODY)
      .track_focus(this.handle)
      .on_key_down((e, cx) => this.key(e, cx));
    if (this.detail) {
      const card = this.detail === "or" ? shared("ea.openrouter") : this.detail === "fal" ? shared("ea.fal") : shared("ea.eleven");
      return root.child(this.detailHeader(t)).child(v_flex().id(`detail-body-${this.detail}`).flex_1().min_h(0).overflow_y_scroll()
        .child(detailsBody({ t, kind: this.detail, data: this.details[this.detail], range: this.detailRange[this.detail], card })));
    }
    root.child(this.header(t));
    const body = v_flex().id("usage-body").flex_1().min_h(0).overflow_y_scroll();
    if (this.failed) {
      body.child(h_flex().flex_none().px(PAD).py(8).gap(12).items_center().border_b(1).border_color(t.border).text_size(BODY)
        .child(div().flex_1().min_w(0).truncate().text_color(t.ansi1).child(this.failed))
        .child(div().id("usage-retry").px(8).py(3).rounded(5).cursor_pointer().text_color(t.muted)
          .hover((st) => st.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => cx.spawn(async (cx) => this.collect(cx)))
          .child("Try again")));
    }
    // Top: will it last, and the spend.
    body.child(h_flex().flex_none().items_stretch().border_b(1).border_color(t.border)
      .child(v_flex().w(LEFT_W).flex_none().min_w(0).px(PAD).pt(20).pb(22).border_r(1).border_color(t.border)
        .child(this.verdict(t))
        .child(this.ruler(t)))
      .child(this.spend(t)));
    // Middle: the week, and who burns it.
    const tz = String(this.snap?.tz ?? "").split("/").pop()?.replace(/_/g, " ");
    body.child(h_flex().flex_none().items_stretch().border_b(1).border_color(t.border)
      .child(v_flex().w(LEFT_W).flex_none().min_w(0).px(PAD).pt(16).pb(14).border_r(1).border_color(t.border)
        .child(h_flex().flex_none().h(22).mb(6).gap(8).items_center()
          .child(image(CLAUDE_ICON).w(15).h(15).flex_none())
          .child(div().text_size(SECTION).font_semibold().child("Claude week"))
          .child(div().flex_1())
          .child(div().text_size(SMALL).text_color(t.muted).child(`shaded: 00–08${tz ? ` ${tz}` : ""}`)))
        .child(this.chart(t)))
      .child(v_flex().flex_1().min_w(0).px(PADR).pt(16).pb(16)
        .child(this.burnNow(t, at))
        .child(this.byAgent(t, at))
        .when(Boolean(at?.rows?.length), (d) => d.child(this.where(t, at)))));
    // Bottom: where it went, by the period.
    body.child(h_flex().flex_none().items_start().gap(30).px(PAD).pt(16).pb(20)
      .child(this.projects(t, rv))
      .child(this.models(t, rv))
      .child(this.mix(t, rv)));
    this.build(cx);
    return root.child(body);
  }
}
