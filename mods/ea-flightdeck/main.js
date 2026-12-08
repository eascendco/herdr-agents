// eascend Agents Flight deck panel: the flight-deck plugin's readout (github.com/kedarvyas/
// claude-flight-deck) for every Claude agent on this computer at once. Per agent: a status word
// from context fill (NOMINAL under 50%, CAUTION from 50%, ALERT over 80%, CONTEXT CRITICAL over
// 90%), the context bar, the last reply's tokens in and out, tool calls, time since the session
// started (T+) and every token sent and received this run (Σ). Fullest first; click one to go there.
//
// Context tokens and model come from shared("ea.info") (kept by ea-tabs). The rest is read from
// Claude Code's own files: ~/.claude/sessions/<pid>.json (session id, start time) and the
// session's transcript, scanned by scan.py from where it last stopped, so a big transcript is
// read once. Runs `hc get` to learn an agent's pid. No network.
// Window size: 1M (current Claude models); override with "flightDeck": { "window": n } in
// data/ea-settings.json.
import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, run, hc, exec, home, appHome, readTextFile, theme, shared, window } from "herdr";

const DIR = "mods/ea-flightdeck";
const EVERY = 8000;
const GREEN = "#3fb950", AMBER = "#d29922", RED = "#f85149";
const MONO = "Menlo";

// Same thresholds and formats as the plugin's readout.ts. Pure.
export const level = (pct) => (pct > 90 ? "critical" : pct > 80 ? "alert" : pct >= 50 ? "caution" : "nominal");
export const color = (pct) => (pct > 80 ? RED : pct >= 50 ? AMBER : GREEN);
export const callout = (lvl) => ({ nominal: "NOMINAL", caution: "CAUTION", alert: "ALERT", critical: "CONTEXT CRITICAL" })[lvl];
export const tok = (n) => {
  if (n < 1000) return String(Math.round(n));
  if (n < 1e6) return `${(n / 1e3).toFixed(n < 1e4 ? 1 : 0)}k`;
  return `${(n / 1e6).toFixed(n < 1e7 ? 2 : 1)}M`;
};
const pad2 = (n) => String(n).padStart(2, "0");
export const clock = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${pad2(Math.floor(s / 3600))}:${pad2(Math.floor(s / 60) % 60)}:${pad2(s % 60)}`;
};
export const bar = (pct, segments) => {
  const n = Math.max(0, Math.min(segments, Math.round((pct / 100) * segments)));
  return { filled: "▰".repeat(n), empty: "▱".repeat(segments - n) };
};

export default class FlightDeck extends View {
  init(_props, cx) {
    this.pids = {};   // address -> claude's pid
    this.paths = {};  // session id -> transcript path
    this.runs = {};   // address -> { key, offset, lastId, tools, total, io, startedAt }
    this.win = 1000000;
    cx.spawn(async (cx) => {
      try {
        const s = JSON.parse((await readTextFile(`${appHome()}/data/ea-settings.json`)) ?? "{}");
        if (Number(s?.flightDeck?.window) > 0) this.win = Number(s.flightDeck.window);
      } catch {}
      this.refresh(cx);
    });
    cx.timer.every(EVERY, (cx) => { if (window()?.active) this.refresh(cx); });
    cx.timer.every(1000, (cx) => { if (window()?.active) cx.notify(); }); // T+ ticks
  }

  list() {
    return agents().filter((a) => !a.address.includes("/") && (!a.app || a.app === "claude-code"));
  }

  refresh(cx) {
    if (this.busy) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      try {
        const live = new Set();
        for (const a of this.list()) {
          live.add(a.address);
          await this.read(a.address).catch(() => null);
        }
        for (const k of Object.keys(this.runs)) if (!live.has(k)) delete this.runs[k];
      } finally { this.busy = false; cx.notify(); }
    });
  }

  async session(address) {
    let pid = this.pids[address];
    let text = pid ? await readTextFile(`${home()}/.claude/sessions/${pid}.json`) : null;
    if (!text) {
      const r = await hc(["get", "--json", address]);
      if (r.code !== 0) return null;
      pid = JSON.parse(r.stdout).foreground?.pid;
      if (!pid) return null;
      this.pids[address] = pid;
      text = await readTextFile(`${home()}/.claude/sessions/${pid}.json`);
    }
    return text ? JSON.parse(text) : null;
  }

  async read(address) {
    const s = await this.session(address);
    const id = s?.sessionId;
    if (!id || !/^[0-9a-zA-Z-]+$/.test(id)) return;
    let path = this.paths[id];
    if (!path) {
      const r = await exec("sh", ["-c", 'for f in "$HOME"/.claude/projects/*/"$1".jsonl; do [ -f "$f" ] && printf %s "$f" && exit 0; done; exit 1', "ea-flightdeck", id]);
      if (r.code !== 0) return;
      path = this.paths[id] = r.stdout;
    }
    const startedAt = Number(s.startedAt) || 0;
    const key = `${path}@${startedAt}`;
    let run = this.runs[address];
    if (!run || run.key !== key) run = this.runs[address] = { key, offset: 0, lastId: "", tools: 0, total: 0, io: null, startedAt };
    const r = await exec("python3", ["-I", `${appHome()}/${DIR}/scan.py`, path, String(startedAt), String(run.offset), run.lastId || "-"], { timeout: 60000 });
    if (r.code !== 0) return;
    const got = JSON.parse(r.stdout);
    if (got.offset < run.offset) return;
    run.offset = got.offset;
    run.lastId = got.lastId;
    run.tools += got.tools;
    run.total += got.total;
    if (got.io) run.io = got.io;
  }

  row(a, t) {
    const info = (shared("ea.info") ?? {})[a.address] ?? {};
    const r = this.runs[a.address];
    const has = Number.isFinite(info.tokens);
    const pct = has ? Math.round((info.tokens / this.win) * 100) : 0;
    const hue = color(pct), lvl = level(pct), critical = lvl === "critical";
    const b = bar(pct, 14);
    const icon = a.program?.icon;
    const stat = (label, value) => h_flex().gap(4).items_center()
      .child(div().text_size(10).text_color(t.dim).child(label))
      .child(div().text_size(11).text_color(t.foreground).child(value));
    return v_flex().id(`deck-${a.address}`).flex_none().px(10).py(8).gap(5).rounded(8).cursor_pointer()
      .border(1).border_color(critical ? RED + "aa" : t.border).bg(t.surface).font_family(MONO)
      .hover((s) => s.bg(t.hover))
      .on_click(() => { run("tab.select", { id: a.tab }); run("agent.focus", { terminal: a.address }); })
      .child(h_flex().gap(7).items_center()
        .child(icon ? (a.program.tint ? svg(icon).size(12).flex_none().text_color(t.muted) : image(icon).size(12).flex_none()) : div().size(12).flex_none())
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.foreground).child(`${a.space_name} / ${a.tab_name}`))
        .child(div().flex_none().px(5).rounded(4).text_size(10.5).font_semibold().text_color(critical ? "#ffffff" : hue).when(critical, (d) => d.bg(RED))
          .child(has ? `◉ ${callout(lvl)}` : "◉ --")))
      .child(h_flex().gap(6).items_center()
        .child(div().text_size(10).text_color(t.dim).child("CTX"))
        .child(h_flex().child(div().text_size(11).text_color(hue).child(b.filled)).child(div().text_size(11).text_color(t.dim).child(b.empty)))
        .child(div().text_size(11).font_semibold().text_color(hue).child(has ? `${pct}%` : "--%"))
        .child(div().flex_1().min_w(0).truncate().text_size(10.5).text_color(t.dim).child(`${has ? tok(info.tokens) : "--"}/${tok(this.win)}`))
        .when(Boolean(info.model), (el) => el.child(div().flex_none().px(5).py(1).rounded(4).bg(t.hover).text_size(9.5).text_color(t.muted).child(info.model))))
      .child(h_flex().gap(12).items_center()
        .child(stat("I/O", r?.io ? `${tok(r.io.input)}↓ ${tok(r.io.output)}↑` : "--"))
        .child(stat("TOOLS", r ? String(r.tools) : "--"))
        .child(stat("T+", r?.startedAt ? clock(Date.now() - r.startedAt) : "--:--:--"))
        .child(stat("Σ", r ? tok(r.total) : "--")));
  }

  render() {
    const t = theme();
    const list = this.list();
    const pctOf = (a) => ((shared("ea.info") ?? {})[a.address]?.tokens ?? -1);
    const sorted = [...list].sort((x, y) => pctOf(y) - pctOf(x));
    const sum = Object.values(this.runs).reduce((n, r) => n + r.total, 0);
    const worst = sorted.length && pctOf(sorted[0]) >= 0 ? Math.round((pctOf(sorted[0]) / this.win) * 100) : 0;
    const body = sorted.length
      ? sorted.map((a) => this.row(a, t))
      : [div().p(10).text_size(12).text_color(t.dim).child("No Claude agents running on this computer.")];
    return v_flex().id("ea-flightdeck").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground)
      .child(h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().flex_1().font_semibold().text_size(13).child("Flight deck"))
        .child(div().flex_none().font_family(MONO).text_size(11).text_color(sorted.length ? color(worst) : t.dim).child(`◉ ${sorted.length} agents`))
        .child(div().flex_none().font_family(MONO).text_size(11).text_color(t.muted).child(`Σ ${tok(sum)}`)))
      .child(v_flex().id("deck-list").flex_1().min_h(0).p(8).gap(6).overflow_y_scrollbar().children(body));
  }
}
