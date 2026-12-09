// eascend Agents panel (the right-hand panel of the eascend-mix layout). Two views:
// Overview: one headline with one action (agents that need you, else finished, else working),
// a count strip that filters the lists (Needs you counts every space), the shown space's planner
// and what it delegated (its `hc run` children and Claude subagents), question cards you can answer
// in place, finished agents, up-next plan items and idle tabs. Machines: this computer and every
// herdr-core machine (spaces, plain-shell tabs, health, versions, one button each), then services
// (Claude usage, OpenRouter, fal, ElevenLabs). A status line while something works, and a footer
// with the git state of the focused folder.
//
// Reads agents(), terminals(), spaces(), machines(), focused(), updates() and the shared state the
// other ea-* mods keep: ea.info (ea-tabs), ea.tasks (ea-tasks), ea.usage, ea.openrouter, ea.fal,
// ea.eleven, ea.health, ea.machines (ea-sidebar), plus data/ea-roles.json and data/ea-settings.json
// (read only). Runs `hc --version`, `claude --version` and `scutil --get ComputerName` once,
// `hc read` on agents that need you (every 3 s while any do) and `hc keys` when you answer,
// `git status` on the focused folder every 20 s. Only while the window is active. Publishes
// shared("ea.questions") like ea-inbox. Start the day, restart all and log in go through
// `herdr-app do ea-sidebar.*`. No network.
import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { spaces, agents, terminals, machines, focused, updates, run, hc, exec, appHome, theme, shared, setShared, window, readTextFile, notify, checking } from "herdr";
import { parseDialog, typed, keysFor } from "./dialog.js";

const DIR = "mods/ea-agents";
const ICON = (n) => `${DIR}/${n}.svg`;
const TEN_MIN = 10 * 60 * 1000;
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// A theme color with alpha, only when it is a plain #rrggbb.
const tint = (c, a) => (typeof c === "string" && /^#[0-9a-fA-F]{6}$/.test(c) ? c + a : c);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const firstLine = (s) => (s ?? "").split("\n").map((l) => l.trim()).find(Boolean) ?? "";
const termStatus = (k) => (typeof k?.status === "string" ? k.status : k?.status?.state ?? null);
const roleOf = (k) => { const v = k?.foreground?.argv ?? []; const i = v.indexOf("--agent"); return i >= 0 ? v[i + 1] ?? null : (v.find((a) => a.startsWith("--agent="))?.slice(8) ?? null); };
const shell = (k) => /(^|\/)-?(zsh|bash|sh|fish)$/.test(k?.foreground?.argv?.[0] ?? "");

function ago(ms) {
  if (!ms) return "";
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)}d`;
}
function clock(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const p = (n) => String(n).padStart(2, "0");
  return h ? `${p(h)}:${p(m)}:${p(r)}` : `${p(m)}:${p(r)}`;
}
const when = (v) => (v == null ? NaN : typeof v === "number" ? (v < 1e12 ? v * 1000 : v) : Date.parse(v));
const money = (n) => (Number.isFinite(n) ? `$${n.toFixed(2)}` : "…");
const kilo = (n) => `${Math.round((n ?? 0) / 1000)}k`;

// Sub-agent titles, as ea-sidebar shows them.
const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}]+/u, "").trim();
function subTitle(k) {
  const prog = k.program?.name;
  const folder = (k.cwd ?? "").split("/").pop();
  let live = clean(k.title);
  if (folder && live.endsWith(` | ${folder}`)) live = live.slice(0, -(folder.length + 3)).trim();
  const telling = live && live !== prog && !/^[~/]|^[A-Za-z]:\\/.test(live) && !live.includes("@") && live.toLowerCase() !== k.program?.key;
  return (telling ? live : null) || k.name || k.labels?.name || k.template || prog || k.address;
}
// A space's own bot from ea-sidebar, matched by name.
function ownBot(name) {
  const n = (name ?? "").toLowerCase();
  if (n.includes("eascend")) return "eascend";
  if (n.includes("lab")) return "lab";
  return null;
}
// `git status --porcelain=v1 -b`: changed files, ahead, behind.
function parseGit(text) {
  const lines = (text ?? "").split("\n").filter(Boolean);
  const head = lines[0]?.startsWith("## ") ? lines.shift() : "";
  return { changed: lines.length, ahead: Number(/ahead (\d+)/.exec(head)?.[1] ?? 0), behind: Number(/behind (\d+)/.exec(head)?.[1] ?? 0) };
}

export default class Agents extends View {
  init(_props, cx) {
    this.view = localStorage.getItem("view") === "machines" ? "machines" : "overview";
    this.scope = localStorage.getItem("scope") === "all" ? "all" : "space";
    this.filter = null;
    this.idleOpen = false;
    this.q = {}; // address -> { kind, msg, dialog, at }
    this.sending = new Set();
    this.onCall = {}; // address -> [subagent names]
    this.roles = null;
    this.git = null; // { dir, changed, ahead, behind } or { dir, none: true }
    this.ask = {}; // confirm key -> until
    this.tick = 0;
    if (checking()) return;
    cx.spawn(async (cx) => {
      const v = await exec("hc", ["--version"]).catch(() => null);
      this.hcVersion = /(\d+(\.\d+)+)/.exec(v?.stdout ?? "")?.[1] ?? null;
      const c = await exec("claude", ["--version"]).catch(() => null);
      this.claudeVersion = c?.code === 0 ? /(\d+(\.\d+)+)/.exec(c.stdout)?.[1] ?? null : null;
      const n = await exec("scutil", ["--get", "ComputerName"]).catch(() => null);
      this.computer = n?.code === 0 ? n.stdout.trim() || null : null;
      cx.notify();
    });
    this.learn(cx);
    this.poll(cx);
    cx.timer.every(3000, (cx) => { if (window()?.active) this.poll(cx); });
    cx.timer.every(20000, (cx) => { if (window()?.active) this.fetchGit(cx, this.gitDir()); });
    cx.timer.every(60000, (cx) => { if (window()?.active) this.learn(cx); });
    // T+ on the status line counts seconds; everything else ("2m ago") needs a redraw twice a minute.
    cx.timer.every(1000, (cx) => {
      if (!window()?.active) return;
      this.tick++;
      if (this.ticking || this.tick % 30 === 0) cx.notify();
    });
  }

  // ---------- data ----------

  // Roles (to spot agent tabs that came back as a plain shell) and on-call subagents per tab.
  learn(cx) {
    if (this.learning) return;
    this.learning = true;
    cx.spawn(async (cx) => {
      try {
        const roles = await readTextFile(`${appHome()}/data/ea-roles.json`).catch(() => null);
        try { this.roles = roles ? JSON.parse(roles) : {}; } catch { this.roles = {}; }
        const st = await readTextFile(`${appHome()}/data/ea-settings.json`).catch(() => null);
        let map = {};
        try { map = (st ? JSON.parse(st) : {}).onCall ?? {}; } catch {}
        const next = {};
        for (const k of terminals()) {
          if (k.state !== "live" || k.address.includes("/") || !k.cwd) continue;
          const names = map[roleOf(k)];
          if (!Array.isArray(names)) continue;
          const have = [];
          for (const n of names) {
            if (!/^[\w.-]+$/.test(n)) continue;
            if (await readTextFile(`${k.cwd}/.claude/agents/${n}.md`).catch(() => null)) have.push(n);
          }
          if (have.length) next[k.address] = have;
        }
        this.onCall = next;
        this.checked = Date.now();
      } finally { this.learning = false; cx.notify(); }
    });
  }

  // Read the screen of every agent that needs you (ea-inbox's way). Quiet when none do.
  poll(cx) {
    if (this.busy) return;
    const blocked = agents().filter((a) => a.status === "blocked");
    if (!blocked.length && !Object.keys(this.q).length) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      try {
        const reports = new Map(terminals().map((k) => [k.address, k.report]));
        const next = {};
        for (const a of blocked) {
          const r = await hc(["read", a.address]).catch(() => null);
          const dialog = r?.code === 0 ? parseDialog(r.stdout) : null;
          const rep = reports.get(a.address) ?? {};
          next[a.address] = { kind: rep.kind ?? null, msg: rep.msg ?? null, dialog, at: this.q[a.address]?.at ?? Date.now() };
        }
        this.q = next;
        const summary = Object.fromEntries(Object.entries(next).map(([k, v]) => [k, { kind: v.kind, msg: v.msg ?? v.dialog?.question?.slice(-1)[0] ?? null }]));
        if (JSON.stringify(summary) !== JSON.stringify(shared("ea.questions") ?? {})) setShared("ea.questions", summary);
      } finally { this.busy = false; cx.notify(); }
    });
  }

  // Answer with option i, after checking the screen still shows the same question.
  answer(a, i, cx) {
    const seen = this.q[a.address]?.dialog;
    if (!seen || this.sending.has(a.address)) return;
    this.sending.add(a.address);
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const r = await hc(["read", a.address]);
        const now = r.code === 0 ? parseDialog(r.stdout) : null;
        if (!now || now.sig !== seen.sig) {
          notify({ title: "That question changed", body: `${a.space_name} / ${a.tab_name}: look again before answering.`, level: "warning" });
          return;
        }
        const k = await hc(["keys", a.address, ...keysFor(now, i)]);
        if (k.code !== 0) notify({ title: "Couldn't answer", body: (k.stderr || k.stdout || "").slice(0, 200), level: "error" });
        else delete this.q[a.address];
      } finally {
        this.sending.delete(a.address);
        cx.timer.after(800, (cx) => this.poll(cx));
        cx.notify();
      }
    });
  }

  gitDir() {
    const f = focused()?.cwd;
    if (f) return f;
    const s = spaces().find((x) => x.active);
    return s && !s.machine ? s.folder || null : null;
  }

  fetchGit(cx, dir) {
    if (!dir || this.gitBusy) return;
    this.gitBusy = true;
    this.gitAsked = dir;
    cx.spawn(async (cx) => {
      try {
        const r = await exec("git", ["-C", dir, "status", "--porcelain=v1", "-b"], { timeout: 10000 }).catch(() => null);
        this.git = r?.code === 0 ? { dir, ...parseGit(r.stdout) } : { dir, none: true };
      } finally { this.gitBusy = false; cx.notify(); }
    });
  }

  focus(a) {
    run("space.select", { id: a.space });
    run("tab.select", { id: a.tab });
    run("agent.focus", { terminal: a.address });
  }

  // First click asks, a second within 5 s runs.
  confirm(key, action) {
    return (_e, cx) => {
      if (this.ask[key] && Date.now() < this.ask[key]) { this.ask[key] = 0; action(); cx.notify(); return; }
      this.ask[key] = Date.now() + 5000;
      cx.timer.after(5100, (cx) => cx.notify());
      cx.notify();
    };
  }
  asking(key) { return Boolean(this.ask[key] && Date.now() < this.ask[key]); }

  // ---------- small pieces ----------

  btn(id, label, action, t, primary = false) {
    return div().id(id).flex_none().px(primary ? 12 : 9).py(primary ? 5 : 3).rounded(7).cursor_pointer().text_size(primary ? 12 : 11.5)
      .border(1).border_color(primary ? t.solid : t.border).bg(primary ? t.solid : t.raised)
      .text_color(primary ? t.solid_foreground : t.foreground).when(primary, (el) => el.font_semibold())
      .hover((s) => s.bg(primary ? tint(t.solid, "dd") : t.hover))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click(action).child(label);
  }

  dot(color, size = 7) { return div().size(size).flex_none().rounded(size / 2).bg(color); }

  spinner(t, size = 12) { return svg(ICON("spinner")).size(size).flex_none().text_color(t.working).spin(900); }

  progIcon(p, size, t) {
    return p?.icon ? (p.tint ? svg(p.icon).size(size).flex_none().text_color(t.muted) : image(p.icon).size(size).flex_none()) : div().size(size).flex_none();
  }

  spaceIcon(a, size, t) {
    const b = ownBot(a.space_name);
    return b ? image(`mods/ea-sidebar/bots/${b}.svg`).size(size).flex_none().rounded(4) : this.progIcon(a.program, size, t);
  }

  sec(label, color, t) {
    return div().pt(14).pb(8).text_size(10.5).font_semibold().text_color(color ?? t.muted).child(label.toUpperCase());
  }

  // ---------- header, tabs, footer ----------

  header(shown, t) {
    const where = [shown?.name, shown?.machine ?? "this computer"].filter(Boolean).join(" · ");
    return h_flex().h(46).flex_none().px(14).gap(9).items_center()
      .child(image("mods/ea-sidebar/logo.svg").size(18).flex_none())
      .child(div().flex_none().text_size(14).font_semibold().text_color(t.foreground).child("Agents"))
      .child(div().flex_shrink(1).min_w(0).truncate().px(10).py(3).rounded(999).bg(t.raised).text_size(11.5).text_color(t.muted).child(where))
      .child(div().flex_1())
      .when(Boolean(this.hcVersion), (el) => el.child(div().flex_none().text_size(12).text_color(t.dim).child(`hc ${this.hcVersion}`)))
      .child(div().id("close").size(22).flex_none().flex().items_center().justify_center().rounded(6).cursor_pointer().text_color(t.muted)
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click(() => run("layout.hide", { id: "panel" }))
        .child(svg(ICON("x")).size(14)));
  }

  tabs(t) {
    const tab = (id, label) => {
      const on = this.view === id;
      return div().id(`view-${id}`).flex_none().pb(8).cursor_pointer().text_size(13.5)
        .text_color(on ? t.foreground : t.muted).when(on, (el) => el.font_semibold().border_b(2).border_color(t.foreground))
        .when(!on, (el) => el.border_b(2).border_color(tint(t.foreground, "00")).hover((s) => s.text_color(t.foreground)))
        .on_click((_e, cx) => { this.view = id; localStorage.setItem("view", id); cx.notify(); })
        .child(label);
    };
    const seg = (id, label) => {
      const on = this.scope === id;
      return div().id(`scope-${id}`).px(8).py(2).rounded(5).cursor_pointer().text_size(11.5)
        .bg(on ? t.raised : tint(t.raised, "00")).text_color(on ? t.foreground : t.muted).when(on, (el) => el.font_semibold())
        .hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => { this.scope = id; localStorage.setItem("scope", id); cx.notify(); })
        .child(label);
    };
    const health = Object.values(shared("ea.health") ?? {}).map((h) => h?.at ?? 0);
    const checked = Math.max(this.checked ?? 0, ...health, 0);
    return h_flex().h(36).flex_none().px(14).gap(18).items_end().border_b(1).border_color(t.border)
      .child(tab("overview", "Overview"))
      .child(tab("machines", "Machines"))
      .child(div().flex_1())
      .when(this.view === "overview", (el) => el.child(h_flex().mb(6).p(2).gap(2).rounded(7).border(1).border_color(t.border).bg(t.chrome)
        .child(seg("space", "Space")).child(seg("all", "All"))))
      .when(this.view === "machines", (el) => el.child(div().pb(9).text_size(12).text_color(t.dim)
        .child(checked ? `Checked ${Date.now() - checked < 60000 ? "just now" : `${ago(checked)} ago`}` : "Not checked yet")));
  }

  statusLine(list, t) {
    const working = list.filter((a) => a.status === "working");
    const a = working.find((x) => x.focused) ?? working.sort((x, y) => (y.since ?? 0) - (x.since ?? 0))[0];
    this.ticking = Boolean(a);
    const info = a ? (shared("ea.info") ?? {})[a.address] : null;
    const text = a ? [a.tab_name, info?.now ?? info?.task].filter(Boolean).join(" · ") : "";
    return h_flex().id("statusline").flex_none().h(a ? 34 : 0).overflow_hidden().px(14).gap(9).items_center()
      .transition("height", { duration: 160, easing: "ease-out" })
      .when(Boolean(a), (el) => el.border_t(1).border_color(t.border))
      .when(Boolean(a), (el) => el
        .child(this.spinner(t, 12))
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.foreground).child(text))
        .when(Boolean(a.since), (e) => e.child(div().flex_none().text_size(12).text_color(t.muted).child(`T+ ${clock(Date.now() - a.since)}`))));
  }

  footer(t, cx) {
    const dir = this.gitDir();
    if (dir && dir !== this.gitAsked && window()?.active) this.fetchGit(cx, dir);
    const g = this.git && this.git.dir === dir ? this.git : null;
    const name = dir ? dir.split("/").filter(Boolean).pop() ?? dir : "";
    let text = null, hot = false;
    if (g && !g.none) {
      hot = g.changed > 0 || g.ahead > 0;
      const parts = [name];
      if (g.changed) parts.push(`${g.changed} changed`);
      const ab = [g.ahead ? `↑${g.ahead}` : "", g.behind ? `↓${g.behind}` : ""].filter(Boolean).join(" ");
      if (ab) parts.push(ab);
      if (!g.changed && !ab) parts.push("up to date");
      text = parts.join(" · ");
    }
    return h_flex().h(42).flex_none().px(12).gap(8).items_center().border_t(1).border_color(t.border).text_size(12)
      .when(Boolean(text), (el) => el
        .child(svg(ICON("branch")).size(14).flex_none().text_color(hot ? t.working : t.dim))
        .child(div().flex_1().min_w(0).truncate().text_color(hot ? t.working : t.dim).child(text)))
      .when(!text, (el) => el.child(div().flex_1()))
      .child(h_flex().id("review-git").flex_none().gap(6).px(9).py(3).items_center().rounded(7).cursor_pointer().text_size(11.5)
        .border(1).border_color(t.border).bg(t.raised).text_color(t.foreground).hover((s) => s.bg(t.hover))
        .on_click(() => { run("layout.select", { stack: "panel-body", child: "git" }); run("layout.show", { id: "panel" }); })
        .child(svg(ICON("git")).size(12)).child("Review in Git"));
  }

  // ---------- overview ----------

  planner(shown, all) {
    if (!shown) return null;
    const byAddr = new Map(terminals().map((k) => [k.address, k]));
    const mine = all.filter((a) => a.space === shown.id);
    return mine.find((a) => roleOf(byAddr.get(a.address)) === "planner") ?? mine.find((a) => a.tab_name === "planner") ?? null;
  }

  headline(blocked, done, working, t) {
    const qs = shared("ea.questions") ?? {};
    let icon, title, sub = null, action = null;
    if (blocked.length) {
      const a = blocked[0];
      const msg = qs[a.address]?.msg ?? this.q[a.address]?.msg;
      icon = svg(ICON("alert")).size(20).flex_none().text_color(t.blocked);
      title = `${blocked.length} agent${blocked.length === 1 ? " needs" : "s need"} you`;
      sub = `${a.space_name} ${a.tab_name} ${msg ? `asks: ${firstLine(msg)}` : "is waiting for you"}`;
      action = this.btn("headline-answer", "Answer", () => this.focus(a), t, true);
    } else if (done.length) {
      const a = done[0];
      icon = svg(ICON("check")).size(20).flex_none().text_color(t.done);
      title = `${done.length} finished`;
      sub = done.length === 1 ? `${a.tab_name} is done` : done.map((x) => x.tab_name).join(", ");
      action = this.btn("headline-open", "Open", () => this.focus(a), t, true);
    } else if (working.length) {
      icon = this.spinner(t, 18);
      title = `${working.length} working`;
      sub = working.map((x) => x.tab_name).join(", ");
    } else {
      icon = div().size(20).flex_none().flex().items_center().justify_center().child(div().size(9).rounded(5).border(1.5).border_color(t.dim));
      title = "All quiet";
      sub = "Nothing needs you right now.";
    }
    return h_flex().gap(11).items_start().pb(14)
      .child(div().pt(1).flex_none().child(icon))
      .child(v_flex().flex_1().min_w(0).gap(3)
        .child(div().text_size(16).font_semibold().text_color(t.foreground).child(title))
        .when(Boolean(sub), (el) => el.child(div().truncate().text_size(12).text_color(t.muted).child(sub))))
      .when(Boolean(action), (el) => el.child(action));
  }

  counts(cells, t) {
    return h_flex().w_full().rounded(10).overflow_hidden().border(1).border_color(t.border)
      .children(cells.map(([id, label, n, color], i) => {
        const on = this.filter === id;
        return v_flex().id(`count-${id}`).flex_1().min_w(0).pt(9).pb(8).items_center().cursor_pointer()
          .when(i < cells.length - 1, (el) => el.border_r(1).border_color(t.border))
          .bg(on ? t.selected : tint(t.selected, "00")).hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => { this.filter = on ? null : id; cx.notify(); })
          .child(div().text_size(17).font_semibold().text_color(n > 0 && color ? color : t.foreground).child(String(n)))
          .child(div().truncate().text_size(11).text_color(n > 0 && color ? color : t.muted).child(label));
      }));
  }

  // The planner and each thing it delegated: `hc run` children and Claude subagents.
  map(p, all, t) {
    const kids = terminals().filter((k) => k.parent === p.address && k.state === "live");
    const listed = new Map(all.map((a) => [a.address, a]));
    const subs = ((shared("ea.info") ?? {})[p.address]?.subs ?? []);
    const lines = [];
    for (const k of kids) {
      const a = listed.get(k.address);
      const st = a?.status ?? (termStatus(k) === "error" ? "blocked" : termStatus(k));
      const since = a?.since ?? (typeof k.status === "object" ? k.status?.since : null) ?? null;
      const name = k.name || k.labels?.name || roleOf(k) || k.program?.name || k.address;
      const task = subTitle(k);
      lines.push({ id: `map-${k.address}`, st, name, task: task !== name ? task : "", program: k.program,
        recent: st !== "working" && st !== "blocked" && since && Date.now() - since < TEN_MIN, since: since ?? k.created_ms,
        open: () => (a ? this.focus(a) : run("terminal.peek", { terminal: k.address })) });
    }
    subs.forEach((c, i) => {
      const st = c.end ? (c.failed ? "blocked" : "done") : "working";
      lines.push({ id: `map-cc-${i}`, st, name: c.kind ?? "agent", task: c.task ?? "", program: null,
        recent: Boolean(c.end) && Date.now() - c.end < TEN_MIN, since: c.start, open: () => this.focus(p) });
    });
    if (!lines.length) return null;
    const row = (l) => {
      const working = l.st === "working", blocked = l.st === "blocked";
      const lead = div().w(44).h(0).flex_none().border_t(1.5)
        .border_color(working ? t.working : blocked ? t.blocked : l.recent ? t.accent : t.border)
        .when(working || blocked, (el) => el.border_dashed());
      const color = working ? t.working : blocked ? t.blocked : l.recent ? t.accent : t.ansi2 ?? t.done;
      const right = working ? div().text_size(12).text_color(t.working).child(`working${l.since ? ` · ${ago(l.since)}` : ""}`)
        : blocked ? div().text_size(12).text_color(t.blocked).child("needs you")
          : l.recent ? div().text_size(12).text_color(t.accent).child("report in")
            : svg(ICON("check")).size(13).text_color(t.dim);
      return h_flex().id(l.id).h(31).flex_none().gap(8).items_center().cursor_pointer().rounded(6).pr(4)
        .hover((s) => s.bg(t.hover)).on_click(l.open)
        .child(lead)
        .child(this.dot(color))
        .when(Boolean(l.program?.icon), (el) => el.child(this.progIcon(l.program, 13, t)))
        .child(div().flex_none().max_w(120).truncate().text_size(13).text_color(t.foreground).child(l.name))
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.muted).child(l.task))
        .child(div().flex_none().child(right));
    };
    return v_flex()
      .child(h_flex().id("map-head").pt(10).pb(6).gap(7).items_center().cursor_pointer().on_click(() => this.focus(p))
        .child(this.progIcon(p.program, 14, t))
        .child(div().flex_none().text_size(12.5).font_semibold().text_color(t.foreground).child(p.tab_name))
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.muted).child(`delegated ${lines.length}`)))
      .child(v_flex().ml(16).pt(2).border_l(1.5).border_color(t.border).children(lines.map(row)));
  }

  card(a, t) {
    const q = this.q[a.address];
    const d = q?.dialog;
    const busy = this.sending.has(a.address);
    const choices = d ? d.options.map((o, i) => ({ ...o, i })).filter((o) => !typed(o.label)) : [];
    const msg = (shared("ea.questions") ?? {})[a.address]?.msg ?? q?.msg;
    const text = d?.question?.length ? d.question : [msg ?? "Waiting for you in the terminal."];
    return v_flex().id(`card-${a.address}`).flex_none().mb(8).px(11).py(10).gap(8).rounded(10)
      .border(1).border_color(tint(t.blocked, "66")).bg(t.hover)
      .child(h_flex().gap(8).items_center()
        .child(this.spaceIcon(a, 16, t))
        .child(div().flex_1().min_w(0).truncate().text_size(12.5).font_semibold().text_color(t.foreground).child(`${a.space_name} / ${a.tab_name}`))
        .child(div().flex_none().text_size(11.5).text_color(t.dim).child(q?.at ? ago(q.at) : a.since ? ago(a.since) : "")))
      .child(v_flex().max_h(96).overflow_hidden().gap(1).children(text.map((l) =>
        div().whitespace_normal().line_height(1.45).text_size(12.5).text_color(t.foreground).child(l))))
      .child(h_flex().gap(6).items_start()
        .child(h_flex().flex_1().min_w(0).flex_wrap().gap(6).children(choices.map((o, n) =>
          div().id(`ans-${a.address}-${o.i}`).flex_none().max_w(300).truncate().px(9).py(3).rounded(7).cursor_pointer().text_size(11.5)
            .border(1).border_color(n === 0 ? t.solid : t.border).bg(n === 0 ? t.solid : t.raised)
            .text_color(n === 0 ? t.solid_foreground : t.foreground).when(n === 0, (el) => el.font_semibold())
            .hover((s) => s.bg(n === 0 ? tint(t.solid, "dd") : t.hover))
            .on_click((_e, cx) => this.answer(a, o.i, cx))
            .child(`${o.i + 1} · ${o.label}`)))
          .when(!choices.length || (d && choices.length < d.options.length), (el) => el.child(this.btn(`open-${a.address}`, choices.length ? "Type in the terminal" : "Open", () => this.focus(a), t)))
          .when(busy, (el) => el.child(div().py(3).text_size(11).text_color(t.dim).child("Answering…"))))
        .when(choices.length > 0, (el) => el.child(div().id(`peek-${a.address}`).flex_none().size(22).flex().items_center().justify_center().rounded(6)
          .cursor_pointer().text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(() => this.focus(a))
          .child(svg(ICON("chevron-right")).size(13)))));
  }

  finished(a, t) {
    const info = (shared("ea.info") ?? {})[a.address];
    const line = firstLine(info?.last);
    return h_flex().id(`done-${a.address}`).flex_none().py(7).gap(10).items_center()
      .child(this.dot(t.done))
      .child(v_flex().flex_1().min_w(0)
        .child(div().truncate().text_size(13).text_color(t.foreground).child(a.tab_name))
        .when(Boolean(line), (el) => el.child(div().truncate().text_size(11.5).text_color(t.dim).child(line))))
      .child(this.btn(`read-${a.address}`, "Mark read", () => this.focus(a), t))
      .child(div().id(`go-${a.address}`).flex_none().size(22).flex().items_center().justify_center().rounded(6).cursor_pointer()
        .text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(() => this.focus(a))
        .child(svg(ICON("chevron-right")).size(13)));
  }

  plainRow(id, a, right, rightColor, t, lead = null) {
    return h_flex().id(id).h(30).flex_none().px(4).gap(9).items_center().rounded(6).cursor_pointer()
      .hover((s) => s.bg(t.hover)).on_click(() => this.focus(a))
      .child(lead ?? this.progIcon(a.program, 13, t))
      .child(div().flex_none().max_w(150).truncate().text_size(13).text_color(t.foreground).child(a.tab_name))
      .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(rightColor ?? t.dim).child(right ?? ""));
  }

  upNext(inScope, t) {
    const tasks = shared("ea.tasks") ?? {};
    const byAddr = new Map(agents().map((a) => [a.address, a]));
    const kids = new Map(terminals().filter((k) => k.parent).map((k) => [k.address, k]));
    const items = [];
    for (const [addr, x] of Object.entries(tasks)) {
      const a = byAddr.get(addr);
      const k = kids.get(addr);
      const owner = a ?? (k ? byAddr.get(k.parent) : null);
      if (!owner || !inScope(owner)) continue;
      if (x.total && x.done >= x.total) continue;
      const stage = a?.status === "blocked" ? "blocked" : x.doing ? "doing" : "next";
      const who = a ? a.tab_name : k.name || roleOf(k) || addr;
      const title = x.doing ?? x.title ?? x.task;
      if (!title) continue;
      const detail = [`@${who}`, x.doing && x.title !== x.doing ? x.title : null, x.total ? `${x.done}/${x.total}` : null].filter(Boolean).join(" · ");
      items.push({ addr, stage, title, detail, agent: a ?? owner });
    }
    const rank = { blocked: 0, doing: 1, next: 2 };
    return items.sort((x, y) => rank[x.stage] - rank[y.stage]).slice(0, 4);
  }

  tag(stage, t) {
    const c = stage === "doing" ? t.working : stage === "blocked" ? t.blocked : t.dim;
    return div().flex_none().px(6).py(1).rounded(4).text_size(10).font_semibold()
      .bg(stage === "next" ? t.raised : tint(c, "22")).text_color(c).child(stage);
  }

  overview(all, scoped, shown, t) {
    const blockedAll = all.filter((a) => a.status === "blocked");
    const done = scoped.filter((a) => a.status === "done").sort((x, y) => (y.since ?? 0) - (x.since ?? 0));
    const working = scoped.filter((a) => a.status === "working");
    const idle = scoped.filter((a) => a.status === "idle");
    const info = shared("ea.info") ?? {};
    const inScope = (a) => this.scope === "all" || a.space === shown?.id;
    // On-call subagents of agents in scope that aren't running now.
    const onCall = [];
    for (const a of scoped) {
      const busy = new Set((info[a.address]?.subs ?? []).filter((c) => !c.end).map((c) => c.kind));
      for (const n of this.onCall[a.address] ?? []) if (!busy.has(n)) onCall.push({ a, n });
    }
    const body = [this.headline(blockedAll, done, working, t),
      this.counts([["blocked", "Needs you", blockedAll.length, t.blocked], ["working", "Working", working.length, t.working],
        ["done", "Done", done.length, t.done], ["idle", "Idle", idle.length, null], ["oncall", "On call", onCall.length, null]], t)];
    const f = this.filter;

    if (!f) {
      const p = this.planner(shown, all);
      const m = p ? this.map(p, all, t) : null;
      if (m) body.push(m);
    }
    if (!f || f === "blocked") {
      if (blockedAll.length) {
        body.push(this.sec(`Needs you · ${blockedAll.length}`, t.blocked, t));
        for (const a of blockedAll) body.push(this.card(a, t));
      } else if (f) body.push(this.empty("Nothing needs you.", t));
    }
    if (f === "working") {
      body.push(this.sec(`Working · ${working.length}`, t.working, t));
      for (const a of working) body.push(this.plainRow(`work-${a.address}`, a, info[a.address]?.now ?? info[a.address]?.task, null, t, this.spinner(t, 12)));
      if (!working.length) body.push(this.empty("Nothing is working.", t));
    }
    if (!f || f === "done") {
      if (done.length) {
        body.push(this.sec(`Finished · ${done.length}`, t.done, t));
        for (const a of done) body.push(this.finished(a, t));
      } else if (f) body.push(this.empty("Nothing finished while you were away.", t));
    }
    if (!f) {
      const next = this.upNext(inScope, t);
      if (next.length) {
        const p = this.planner(shown, all);
        const owner = this.scope === "all" ? "all spaces" : p?.tab_name ?? shown?.name ?? "";
        body.push(this.sec(`Up next · ${owner}`, t.muted, t));
        next.forEach((x, i) => body.push(h_flex().id(`next-${i}`).flex_none().py(6).gap(10).items_center().rounded(6).cursor_pointer()
          .hover((s) => s.bg(t.hover)).on_click(() => this.focus(x.agent))
          .child(this.tag(x.stage, t))
          .child(v_flex().flex_1().min_w(0)
            .child(div().truncate().text_size(13).text_color(t.foreground).child(x.title))
            .child(div().truncate().text_size(11.5).text_color(t.muted).child(x.detail)))));
      }
    }
    if (!f || f === "idle") {
      if (idle.length) {
        const open = f === "idle" || this.idleOpen;
        body.push(h_flex().id("idle-toggle").pt(14).pb(open ? 6 : 0).gap(5).items_center().cursor_pointer()
          .text_size(10.5).font_semibold().text_color(t.dim).hover((s) => s.text_color(t.muted))
          .on_click((_e, cx) => { this.idleOpen = !this.idleOpen; cx.notify(); })
          .child(`IDLE · ${idle.length}`)
          .child(svg(ICON(open ? "chevron-down" : "chevron-right")).size(11)));
        if (open) for (const a of idle) body.push(this.plainRow(`idle-${a.address}`, a, a.since ? ago(a.since) : "", null, t));
      } else if (f) body.push(this.empty("No idle agents.", t));
    }
    if (f === "oncall") {
      body.push(this.sec(`On call · ${onCall.length}`, t.muted, t));
      onCall.forEach(({ a, n }, i) => body.push(this.plainRow(`oncall-${i}`, a, n.replace(/^[^-]+-/, ""), t.muted, t)));
      if (!onCall.length) body.push(this.empty("No on-call subagents here.", t));
    }
    return body;
  }

  empty(text, t) { return div().py(10).text_size(12).text_color(t.dim).child(text); }

  // ---------- machines ----------

  mline(id, label, value, right, t, { warn = false, rightColor = null, sub = null } = {}) {
    return v_flex().id(id).flex_none().px(12).py(6)
      .child(h_flex().gap(9).items_center().text_size(12.5)
        .child(div().w(56).flex_none().text_color(t.muted).child(label))
        .child(div().w(38).h(0).flex_none().border_t(1.5).border_color(warn ? t.working : t.border).when(warn, (el) => el.border_dashed()))
        .child(this.dot(warn ? t.working : t.ansi2 ?? t.done))
        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(value))
        .when(Boolean(right), (el) => el.child(div().flex_none().text_size(12).text_color(rightColor ?? (warn ? t.working : t.muted)).child(right))))
      .when(Boolean(sub), (el) => el.child(div().pl(56 + 38 + 7 + 27).truncate().text_size(11.5).text_color(t.dim).child(sub)));
  }

  healthLine(key, id, t) {
    const h = shared("ea.health")?.[key];
    if (!h || Date.now() - h.at > 5 * 60 * 1000) return this.mline(id, "Health", "No reading yet", null, t);
    return this.mline(id, "Health", `CPU ${h.cpu}% · ${h.used}/${h.total} GB`, `disk ${h.disk}%`, t, { warn: h.disk >= 90 || h.cpu >= 90 });
  }

  spacesLine(m, list, t) {
    const sp = spaces().filter((s) => (s.machine ?? null) === m);
    const mine = list.filter((a) => (m ? a.address.startsWith(`${m}/`) : !a.address.includes("/")));
    const bare = this.roles ? terminals().filter((k) => k.state === "live" && !k.parent && this.roles[k.labels?.where] && shell(k)
      && (m ? k.address.startsWith(`${m}/`) : !k.address.includes("/"))) : [];
    const names = sp.map((s) => s.name).join(", ") || "No spaces shown";
    if (bare.length) {
      const tabs = bare.map((k) => k.labels.where.split(" / ").pop()).join(" · ");
      return this.mline(`spaces-${m ?? "here"}`, "Spaces", names, `${bare.length} bare shell`, t, { warn: true, sub: tabs });
    }
    return this.mline(`spaces-${m ?? "here"}`, "Spaces", names, plural(mine.length, "agent"), t);
  }

  machineCard(m, list, t) {
    const here = m === null;
    const states = shared("ea.machines") ?? {};
    const layoutState = machines().find((x) => x.name === m)?.layout;
    const state = here ? "connected" : states[m] ?? (layoutState === "ready" ? "connected" : layoutState);
    const color = state === "connected" ? t.ansi2 ?? t.done : state === "needs_login" || state === "loading" ? t.working : t.blocked;
    const up = here ? updates() : null;
    const right = here
      ? (up?.app?.version ? `Herdr ${up.app.version}${up.app.ready ? ` · ${up.app.ready} ready` : up.app.available ? ` · ${up.app.available} out` : ""}` : "")
      : state === "connected" ? "hc logged in" : state === "needs_login" ? "needs login" : state ?? "away";
    const rows = [this.spacesLine(m, list, t)];
    if (here) rows.push(this.mline("claude-here", "Claude", this.claudeVersion ?? "…", null, t));
    if (here || state === "connected") rows.push(this.healthLine(m ?? "here", `health-${m ?? "here"}`, t));
    const foot = [];
    if (here) {
      foot.push(this.btn("restart-all", this.asking("restart-all") ? "Update and restart every agent?" : "Update and restart all",
        this.confirm("restart-all", () => exec("herdr-app", ["do", "ea-sidebar.restart-all"])), t, true));
      foot.push(this.btn("start-day", this.asking("start-day") ? "Compact or clear big idle agents?" : "Start the day",
        this.confirm("start-day", () => exec("herdr-app", ["do", "ea-sidebar.start-day"])), t));
    } else if (state === "needs_login") {
      foot.push(this.btn(`login-${m}`, "Log in", () => exec("herdr-app", ["do", `ea-sidebar.login=${m}`]), t, true));
    }
    return v_flex().id(`machine-${m ?? "here"}`).flex_none().mb(12).rounded(11).overflow_hidden().border(1).border_color(t.border).bg(t.hover)
      .child(h_flex().px(12).pt(11).pb(6).gap(8).items_center()
        .child(this.dot(color, 8))
        .child(div().flex_shrink(1).min_w(0).truncate().text_size(14).font_semibold().text_color(t.foreground).child(here ? this.computer ?? "This computer" : m))
        .when(here, (el) => el.child(div().flex_none().text_size(12).text_color(t.muted).child("this computer")))
        .child(div().flex_1())
        .when(Boolean(right), (el) => el.child(div().flex_none().text_size(12)
          .text_color(here ? (up?.app?.ready || up?.app?.available ? t.working : t.muted) : state === "connected" ? t.muted : color).child(right))))
      .children(rows)
      .when(foot.length > 0, (el) => el.child(h_flex().px(12).py(9).gap(7).items_center().flex_wrap().border_t(1).border_color(t.border).children(foot)));
  }

  service(id, name, text, right, warn, t, action = null) {
    return h_flex().id(id).flex_none().py(6).gap(10).items_center().rounded(6)
      .when(Boolean(action), (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click(action))
      .child(this.dot(warn ? t.working : t.ansi2 ?? t.done))
      .child(v_flex().flex_1().min_w(0)
        .child(div().text_size(13).text_color(t.foreground).child(name))
        .child(div().truncate().text_size(11.5).text_color(t.muted).child(text)))
      .when(Boolean(right), (el) => el.child(div().flex_none().text_size(12).text_color(warn ? t.working : t.muted).child(right)));
  }

  services(t) {
    const out = [this.sec("Services", t.muted, t)];
    const u = shared("ea.usage");
    let ut = "Checking…", uw = false;
    if (u?.error) ut = u.error;
    else if (u?.five || u?.week) {
      const r = when(u.week?.resets ?? u.five?.resets);
      const d = Number.isFinite(r) ? new Date(r) : null;
      const reset = d ? ` · resets ${DAYS[d.getDay()]} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}` : "";
      ut = `5h ${Math.round(u.five?.pct ?? 0)}% · week ${Math.round(u.week?.pct ?? 0)}%${reset}`;
      uw = (u.five?.pct ?? 0) >= 85 || (u.week?.pct ?? 0) >= 85;
    }
    out.push(this.service("svc-claude", "Claude usage", ut, null, uw, t, () => run("mod.open", { name: "ea-usage" })));
    const o = shared("ea.openrouter");
    if (o && !o.missing) out.push(this.service("svc-openrouter", "OpenRouter", o.error ?? `${money(o.left)} left of ${money(o.total)}`, null, Boolean(o.error) || o.left < 1, t));
    const f = shared("ea.fal");
    if (f && !f.missing) out.push(this.service("svc-fal", "fal", f.error ?? `${money(f.left)} left${f.month != null ? ` · ${money(f.month)} this month` : ""}`, null, Boolean(f.error) || f.left < 1, t));
    const e = shared("ea.eleven");
    if (e && !e.missing) {
      const pct = e.limit > 0 ? (e.used / e.limit) * 100 : 0;
      const d = e.reset ? new Date(e.reset) : null;
      const text = e.error ?? `${kilo(e.left)} of ${kilo(e.limit)} credits${d ? ` · resets ${MONTHS[d.getMonth()]} ${d.getDate()}` : ""}`;
      out.push(this.service("svc-eleven", "ElevenLabs", text, pct > 85 ? `${Math.round(pct)}%` : null, Boolean(e.error) || pct > 85, t));
    }
    return out;
  }

  machinesView(list, t) {
    const names = new Set([...machines().map((m) => m.name).filter(Boolean), ...Object.keys(shared("ea.machines") ?? {})]);
    return [this.machineCard(null, list, t), ...[...names].sort().map((m) => this.machineCard(m, list, t)), ...this.services(t)];
  }

  // ---------- render ----------

  render(cx) {
    const t = theme();
    const all = agents();
    const shown = spaces().find((s) => s.active) ?? spaces()[0] ?? null;
    const scoped = this.scope === "all" ? all : all.filter((a) => a.space === shown?.id);
    const body = this.view === "machines" ? this.machinesView(all, t) : this.overview(all, scoped, shown, t);
    return v_flex().id("ea-agents").size_full().min_h(0).overflow_hidden().rounded(12).border(1).border_color(t.border)
      .bg(t.background).text_color(t.foreground)
      .child(this.header(shown, t))
      .child(this.tabs(t))
      .child(v_flex().id(`body-${this.view}`).flex_1().min_h(0).p(14).overflow_y_scrollbar().children(body))
      .child(this.statusLine(scoped, t))
      .child(this.footer(t, cx));
  }
}
