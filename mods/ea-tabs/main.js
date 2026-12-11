// eascend Agents tab bar: the shown space's tabs as detail cards (agent, status and time,
// task, its last message, model and context) or as compact pills. `ea-tabs:fold` (cmd-shift-t)
// switches between them and resizes the bar. On the right, in one row: that switch, new tab, and the
// Files ± / Inbox / Tasks / Flight deck / Timeline switch for the side panel (Roundup's tab-bar switch).
//
// It also keeps `shared("ea.info")`: per agent, its task (Claude's session title), last reply,
// model and context tokens, which the sidebar and inbox read too. Read from Claude Code's own
// files on this computer: ~/.claude/sessions/<pid>.json and the session's transcript (only its
// last 600 KB, via `tail`) and the session's subagents/ folder (one meta.json per Claude subagent). Runs `hc get` to learn an agent's pid. No network.
//
// Built on Herdr's shipped `tabs` mod (Apache-2.0).
import { View, div, svg, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { spaces, panes, agents, terminals, run, hc, exec, home, readTextFile, openOverlay, theme, window, shared, setShared, layout, settings, nextCommand, props } from "herdr";

const DIR = "mods/ea-tabs";
const TALL = 128, SHORT = 42;
const EVERY = 8000;

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

function ago(ms) {
  if (!ms) return "";
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)}d`;
}
const kTokens = (n) => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
function modelName(id) {
  const m = /claude-([a-z]+)-(\d+)(?:-(\d+))?/.exec(id ?? "");
  if (!m) return id ?? null;
  return `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] && m[3].length <= 2 ? "." + m[3] : ""}`;
}
const oneLine = (s) => (s ?? "").replace(/\s+/g, " ").trim();
// "opus" -> "Opus", a full id -> "Opus 5.5". Aliases carry no version; the transcript fills it in.
const shortModel = (m) => (!m ? null : /^claude-/.test(m) ? modelName(m) : m.replace(/\[.*\]$/, "").replace(/^./, (c) => c.toUpperCase()));
const argFlag = (argv, flag) => { const i = (argv ?? []).indexOf(flag); return i > 0 ? argv[i + 1] ?? null : null; };
// `model:` / `effort:` out of an agent file's front matter. Pure.
export function frontMatter(text) {
  const m = /^---\n([\s\S]*?)\n---/.exec(text ?? "");
  const get = (k) => (m ? new RegExp(`^${k}:\\s*["']?([^"'\\n]+?)["']?\\s*$`, "m").exec(m[1])?.[1] ?? null : null);
  return { model: get("model"), effort: get("effort") };
}

// One line for what a tool call is doing: "Editing main.js", "Running the tests". Pure.
const base = (p) => String(p ?? "").split("/").filter(Boolean).pop() ?? "";
export function describe(c) {
  const i = c.input ?? {};
  switch (c.name) {
    case "Edit": case "MultiEdit": case "NotebookEdit": return `Editing ${base(i.file_path ?? i.notebook_path)}`;
    case "Write": return `Writing ${base(i.file_path)}`;
    case "Read": return `Reading ${base(i.file_path)}`;
    case "Bash": return i.description ? oneLine(i.description) : `Running ${oneLine(i.command).slice(0, 60)}`;
    case "Grep": case "Glob": return `Searching ${oneLine(i.pattern).slice(0, 40)}`;
    case "WebSearch": return `Searching the web: ${oneLine(i.query).slice(0, 50)}`;
    case "WebFetch": return "Reading a web page";
    case "Agent": case "Task": return `Delegating: ${oneLine(i.description ?? "a subagent")}`;
    case "AskUserQuestion": return "Asking you a question";
    case "TodoWrite": {
      const doing = (i.todos ?? []).find((t) => t.status === "in_progress");
      return doing ? oneLine(doing.activeForm ?? doing.content) : "Updating its to-do list";
    }
    default: {
      const m = /^mcp__(?:claude_ai_)?([^_]+(?:_[^_]+)*?)__(.+)$/.exec(c.name ?? "");
      return m ? `Using ${m[1].replace(/_/g, " ")}: ${m[2].replace(/[-_]/g, " ")}` : `Using ${c.name}`;
    }
  }
}

// Task, last reply, model and context out of a transcript's tail. Pure.
export function readTail(text) {
  const out = { task: null, prompt: null, ask: null, last: null, model: null, modelAt: null, tokens: null, now: null, nowAt: null };
  const touched = new Map(); // path -> { path, kind, at }, newest last
  // Claude's own subagents (Agent tool): started by a tool_use, ended by its tool_result, or for one
  // in the background (result "async_launched") by a <task-notification> naming its tool-use id.
  const subs = new Map();
  const when = (j) => (j.timestamp ? Date.parse(j.timestamp) : null);
  const lines = (text ?? "").split("\n");
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    let j;
    try { j = JSON.parse(line); } catch { continue; }
    if (line.includes("<task-notification>")) {
      const id = /<tool-use-id>([^<]+)<\/tool-use-id>/.exec(line)?.[1];
      const st = /<status>([^<]+)<\/status>/.exec(line)?.[1];
      const sub = id && subs.get(id);
      if (sub && st && st !== "running") { sub.end = when(j) ?? Date.now(); sub.failed = st !== "completed"; }
    }
    const content = Array.isArray(j.message?.content) ? j.message.content : [];
    if (!j.isSidechain) for (const c of content) {
      if (c.type === "tool_use" && (c.name === "Agent" || c.name === "Task")) {
        subs.set(c.id, { id: c.id, task: oneLine(c.input?.description ?? c.input?.prompt ?? "Subagent").slice(0, 80), kind: c.input?.subagent_type ?? "agent", start: when(j), end: null });
      } else if (c.type === "tool_result" && subs.has(c.tool_use_id)) {
        const r = j.toolUseResult;
        if (!(r && typeof r === "object" && r.status === "async_launched")) { const sub = subs.get(c.tool_use_id); sub.end = when(j) ?? Date.now(); sub.failed = Boolean(c.is_error); }
      }
    }
    if (j.type === "ai-title" && j.aiTitle) out.task = j.aiTitle;
    else if (j.type === "last-prompt" && j.lastPrompt) {
      out.prompt = j.lastPrompt;
      // The latest prompt with some substance ("yes", "go ahead" keep the one before).
      if (oneLine(j.lastPrompt).split(" ").length >= 4) out.ask = j.lastPrompt;
    }
    else if (j.type === "assistant" && !j.isSidechain) {
      const m = j.message ?? {};
      if (m.model && !m.model.startsWith("<")) { out.model = m.model; out.modelAt = when(j); }
      const u = m.usage;
      if (u) {
        const n = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
        if (n > 0) out.tokens = n;
      }
      const text = Array.isArray(m.content) ? m.content.filter((c) => c.type === "text").map((c) => c.text).join(" ") : null;
      if (text && text.trim()) out.last = oneLine(text).slice(0, 220);
      // The latest action: its last tool call, else that it is writing a reply.
      const tools = Array.isArray(m.content) ? m.content.filter((c) => c.type === "tool_use") : [];
      if (tools.length) { out.now = describe(tools[tools.length - 1]).slice(0, 90); out.nowAt = when(j); }
      else if (text && text.trim()) { out.now = "Writing a reply"; out.nowAt = when(j); }
      for (const c of tools) {
        const path = c.input?.file_path ?? c.input?.notebook_path;
        if (typeof path !== "string" || !path.startsWith("/")) continue;
        const kind = c.name === "Read" ? "read" : /^(Edit|MultiEdit|Write|NotebookEdit)$/.test(c.name) ? "edit" : null;
        if (!kind) continue;
        const was = touched.get(path);
        touched.delete(path);
        touched.set(path, { path, kind: was?.kind === "edit" ? "edit" : kind, at: when(j) });
      }
    }
  }
  out.touched = [...touched.values()].reverse().slice(0, 8);
  // Running ones, then those that ended in the last 10 minutes; at most 6.
  const now = Date.now();
  out.subs = [...subs.values()].filter((x) => !x.end || now - x.end < 600000)
    .sort((a, b) => Number(Boolean(a.end)) - Number(Boolean(b.end)) || (b.start ?? 0) - (a.start ?? 0)).slice(0, 6);
  return out;
}

// Transcript subagents plus the subagents/ folder's, by tool-use id (the folder wins on state).
// Running ones, then those that ended in the last 10 minutes; at most 6.
export function mergeSubs(fromTail, fromFiles) {
  const all = new Map((fromTail ?? []).map((x) => [x.id, x]));
  for (const f of fromFiles ?? []) {
    const was = all.get(f.id);
    all.set(f.id, { ...f, task: was?.task ?? f.task, start: was?.start ?? f.start, failed: was?.failed ?? false, end: f.end ?? null });
  }
  const now = Date.now();
  return [...all.values()].filter((x) => !x.end || now - x.end < 600000)
    .sort((a, b) => Number(Boolean(a.end)) - Number(Boolean(b.end)) || (b.start ?? 0) - (a.start ?? 0)).slice(0, 6);
}

// The transcript's model is exact, but a reply from before this process started (a resume after
// a model change) is stale: show the configured model until the session replies again. Pure.
export function pickModel(t, configured, startedAt) {
  const stale = configured && startedAt && t.modelAt && t.modelAt < startedAt;
  return (stale ? null : modelName(t.model)) ?? shortModel(configured);
}

export default class Tabs extends View {
  init(_props, cx) {
    this.pressed = null;
    this.pids = {}; // address -> claude's pid
    this.paths = {}; // session id -> transcript path
    this.conf = {}; // address -> { pid, model, effort } from argv, agent file, settings
    this.info = shared("ea.info") ?? {};
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "fold") this.fold();
        cx.notify();
      }
    });
    this.refresh(cx);
    cx.timer.every(EVERY, (cx) => { if (window()?.active) this.refresh(cx); });
  }

  compact() { return Boolean(shared("ea.tabs.compact")); }

  fold() {
    const next = !this.compact();
    setShared("ea.tabs.compact", next);
    run("layout.resize", { id: "tabs", px: next ? SHORT : TALL });
  }

  refresh(cx) {
    if (this.busy) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      try {
        const next = {};
        for (const a of agents()) {
          if (a.address.includes("/") || (a.app && a.app !== "claude-code")) continue;
          const got = await this.read(a.address).catch(() => null);
          if (got) next[a.address] = got;
        }
        if (JSON.stringify(next) !== JSON.stringify(this.info)) { this.info = next; setShared("ea.info", next); }
      } finally { this.busy = false; cx.notify(); }
    });
  }

  async read(address) {
    let pid = this.pids[address];
    let session = pid ? await readTextFile(`${home()}/.claude/sessions/${pid}.json`) : null;
    if (!session) {
      const r = await hc(["get", "--json", address]);
      if (r.code !== 0) return null;
      const got = JSON.parse(r.stdout);
      pid = got.foreground?.pid;
      if (!pid) return null;
      this.pids[address] = pid;
      this.conf[address] = { pid, ...(await this.configured(got.foreground?.argv, got.cwd)) };
      session = await readTextFile(`${home()}/.claude/sessions/${pid}.json`);
      if (!session) return null;
    }
    const sess = JSON.parse(session);
    const id = sess.sessionId;
    if (!id || !/^[0-9a-zA-Z-]+$/.test(id)) return null;
    let path = this.paths[id];
    if (!path) {
      const r = await exec("sh", ["-c", 'for f in "$HOME"/.claude/projects/*/"$1".jsonl; do [ -f "$f" ] && printf %s "$f" && exit 0; done; exit 1', "ea-tabs", id]);
      if (r.code !== 0) return { task: null, last: null, model: shortModel(this.conf[address]?.model), effort: this.conf[address]?.effort ?? null, tokens: null };
      path = this.paths[id] = r.stdout;
    }
    const r = await exec("tail", ["-c", "600000", path]);
    if (r.code !== 0) return null;
    const t = readTail(r.stdout);
    const subs = mergeSubs(t.subs, await this.subagentFiles(path));
    const conf = this.conf[address] ?? {};
    return { task: t.task ?? (t.prompt ? oneLine(t.prompt).slice(0, 80) : null), last: t.last, model: pickModel(t, conf.model, sess.startedAt), effort: conf.effort ?? null, tokens: t.tokens, subs, now: t.now, nowAt: t.nowAt, touched: t.touched, ask: t.ask ? oneLine(t.ask).slice(0, 80) : null };
  }

  // The model and effort a Claude tab was started with: --model/--effort, else the --agent
  // file's front matter (project .claude/agents, then ~/.claude/agents), else settings.json.
  async configured(argv, cwd) {
    const json = async (f) => { try { return JSON.parse((await readTextFile(f)) ?? "{}"); } catch { return {}; } };
    const user = await json(`${home()}/.claude/settings.json`);
    const proj = cwd ? { ...(await json(`${cwd}/.claude/settings.json`)), ...(await json(`${cwd}/.claude/settings.local.json`)) } : {};
    let fm = {};
    const role = argFlag(argv, "--agent");
    if (role && /^[\w.-]+$/.test(role)) {
      for (const f of [cwd && `${cwd}/.claude/agents/${role}.md`, `${home()}/.claude/agents/${role}.md`].filter(Boolean)) {
        const text = await readTextFile(f).catch(() => null);
        if (text) { fm = frontMatter(text); break; }
      }
    }
    const pick = (...v) => v.find((x) => x && x !== "inherit") ?? null;
    const model = pick(argFlag(argv, "--model"), fm.model, proj.model, user.model);
    // Per-model effort: modelSettings["claude-opus-5-5"].effortLevel, matched by id or alias.
    const per = (o) => Object.entries(o?.modelSettings ?? {}).find(([id]) => model && (id === model || id.includes(`-${model}-`)))?.[1]?.effortLevel;
    return { model, effort: pick(argFlag(argv, "--effort"), fm.effort, proj.effortLevel, per(proj), user.effortLevel, per(user)) };
  }

  // Claude Code keeps one `<session>/subagents/agent-<id>.meta.json` per Agent-tool subagent
  // (agentType, description, toolUseId, finished) beside its own transcript. The parent's
  // transcript is often far too big for its Agent call to still be in the tail we read.
  async subagentFiles(path) {
    const dir = path.replace(/\.jsonl$/, "") + "/subagents";
    const r = await exec("sh", ["-c", 'cd "$1" 2>/dev/null || exit 0; for m in agent-*.meta.json; do [ -f "$m" ] || continue; j="${m%.meta.json}.jsonl"; [ -f "$j" ] || j="$m"; printf "%s\t%s\t%s\n" "$(stat -f %B "$j")" "$(stat -f %m "$j")" "$(tr -d "\n" < "$m")"; done', "ea-tabs", dir]).catch(() => null);
    if (!r || r.code !== 0) return [];
    return r.stdout.split("\n").filter(Boolean).map((l) => {
      const [born, mod, json] = l.split("\t");
      try {
        const m = JSON.parse(json);
        const modMs = Number(mod) * 1000;
        // `finished` is set when it ends; without it, call it done once its transcript goes quiet.
        const done = m.finished === true || (m.finished === undefined && Date.now() - modMs > 120000);
        return { id: m.toolUseId, task: oneLine(m.description ?? "Subagent").slice(0, 80), kind: m.agentType ?? "agent", start: Number(born) * 1000 || null, end: done ? modMs : null, failed: false };
      } catch { return null; }
    }).filter(Boolean);
  }

  status(tab, a, t) {
    const st = a?.status ?? tab.status;
    if (st === "working") return [t.working, `Working · ${ago(tab.working_since)}`];
    if (st === "blocked") return [t.blocked, "Needs you"];
    if (st === "done") return [t.done, `Done · ${ago(tab.changed_at)} ago`];
    if (st === "idle") return [t.dim, tab.changed_at ? `Idle · ${ago(tab.changed_at)} ago` : "Idle"];
    return [t.dim, ""];
  }

  icon(program, t, size = 14) {
    if (!program?.icon) return div().size(size).flex_none();
    return program.tint ? svg(program.icon).size(size).flex_none().text_color(t.muted) : image(program.icon).size(size).flex_none();
  }

  press(c, i, shown, space) {
    return (el) => el
      .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); this.pressed = i; if (e.click_count === 2) run("tab.rename", { id: c.id }); })
      .on_mouse_up("left", () => {
        const from = this.pressed; this.pressed = null;
        if (from !== null && from !== i) run("tab.move", { id: shown[from].id, index: space.tabs.findIndex((x) => x.id === c.id) + 1 });
        else run("tab.select", { id: c.id });
      })
      .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: c.id, space: space.id } } }); });
  }

  card(c, i, shown, space, t) {
    const a = agents().find((x) => x.tab === c.id);
    const program = a?.program ?? panes().find((p) => p.tab === c.id)?.program;
    const info = a ? this.info[a.address] : null;
    const [tone, label] = this.status(c, a, t);
    const st = a?.status ?? c.status;
    const idle = !st || st === "idle";
    const task = idle ? "No task running" : info?.task ?? (st === "working" ? "Working…" : "");
    const chip = (text) => div().flex_none().px(5).py(1).rounded(4).bg(t.hover).text_size(10).text_color(t.muted).child(text);
    const plan = a ? (shared("ea.tasks") ?? {})[a.address] : null;
    const pct = plan?.total ? Math.round((plan.done / plan.total) * 100) : 0;
    return v_flex().id(`tab-${c.id}`).w(232).flex_none().h(TALL - 18).px(10).py(7).gap(3).rounded(9).overflow_hidden()
      .border(1).border_color(c.active ? t.accent + "aa" : t.border).bg(c.active ? t.raised : t.surface)
      .when(st === "working", (el) => el.border_t(2).border_color(c.active ? t.accent : t.working))
      .hover((s) => s.bg(t.hover))
      .map(this.press(c, i, shown, space))
      .child(h_flex().gap(6).items_center()
        .child(this.icon(program, t, 13))
        .child(div().flex_1().min_w(0).truncate().text_size(13).font_semibold().text_color(t.foreground).child(c.name))
        .when(st === "working", (el) => el.child(svg(`${DIR}/spinner.svg`).size(10).flex_none().text_color(t.working).spin(900)))
        .when(st !== "working" && Boolean(st), (el) => el.child(div().size(6).flex_none().rounded(3).when(idle, (d) => d.border(1).border_color(t.dim)).when(!idle, (d) => d.bg(tone))))
        .child(div().flex_none().text_size(10.5).text_color(tone).child(label)))
      .child(div().truncate().text_size(12).font_semibold().text_color(idle ? t.muted : t.foreground).child(task))
      .when(st === "working" && Boolean(info?.now), (el) => el.child(div().truncate().text_size(11.5).text_color(t.working).child(`▸ ${info.now}`)))
      .child(div().h(st === "working" && info?.now ? 15 : 30).overflow_hidden().whitespace_normal().text_size(11).line_height(1.35).text_color(t.dim).child(info?.last ?? (a ? "" : "No agent in this tab")))
      .child(h_flex().gap(4).items_center()
        .when(Boolean(plan), (el) => el.child(h_flex().flex_1().min_w(0).gap(5).items_center()
          .child(div().flex_1().min_w(20).h(4).rounded(2).bg(t.border).child(div().h(4).rounded(2).w(`${Math.max(pct ? 4 : 0, pct)}%`).bg(pct === 100 ? t.done : t.accent)))
          .child(div().flex_none().text_size(10).text_color(t.muted).child(`${plan.task} ${plan.done}/${plan.total}`))))
        .when(Boolean(info?.model), (el) => el.child(chip([info.model, info.effort].filter(Boolean).join(" · "))))
        .when(Boolean(info?.tokens) && !plan, (el) => el.child(chip(`${kTokens(info.tokens)} ctx`))));
  }

  pill(c, i, shown, space, t) {
    const a = agents().find((x) => x.tab === c.id);
    const program = a?.program ?? panes().find((p) => p.tab === c.id)?.program;
    const st = a?.status ?? c.status;
    const info = a ? this.info[a.address] : null;
    const model = info?.model ? [info.model, info.effort].filter(Boolean).join(" · ") : null;
    return h_flex().id(`tab-${c.id}`).h(29).px(10).gap(7).rounded(7).items_center().flex_none().text_size(12.8)
      .border(1).border_color(c.active ? t.border : t.chrome).bg(c.active ? t.raised : t.chrome).text_color(c.active ? t.foreground : t.muted)
      .hover((s) => s.bg(t.hover))
      .map(this.press(c, i, shown, space))
      .child(this.icon(program, t))
      .child(div().max_w(170).truncate().child(c.zoomed ? `${c.name} Z` : c.name))
      .when(Boolean(model), (el) => el.child(div().flex_none().px(5).py(1).rounded(4).bg(c.active ? t.hover : t.raised).text_size(10).text_color(t.dim).child(model)))
      .when(st === "working", (el) => el.child(svg(`${DIR}/spinner.svg`).size(12).flex_none().text_color(t.working).spin(900)))
      .when(st === "blocked" || st === "done", (el) => el.child(div().size(6).rounded(3).bg(t[st])));
  }

  // eascend-mix layout (props.variant "mix"): one 48 px row of pills, the model chip only on the
  // shown tab and the planner, and on the right a tool switch for the side panel's stack
  // (Agents, Tasks, Deck, Files, Git). The other layout never passes the variant.
  mix(t) {
    const space = spaces().find((p) => p.active);
    const shown = space?.tabs ?? [];
    const stop = (_e, cx) => cx.stop_propagation();
    const root = layout(), sidebar = find(root, "sidebar"), w = window();
    const lights = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights && sidebar?.hidden
      ? Math.max(10, (root.traffic_lights[0] + 64) / settings().zoom) : 10;
    const panel = find(root, "panel"), body = find(root, "panel-body");
    const needs = agents().filter((a) => a.status === "blocked").length;
    const argv = new Map(terminals().map((k) => [k.address, k.foreground?.argv ?? []]));
    const isPlanner = (a, c) => c.name === "planner" || (a && (argv.get(a.address) ?? []).join(" ").includes("--agent planner"));
    const pill = (c, i) => {
      const a = agents().find((x) => x.tab === c.id);
      const program = a?.program ?? panes().find((p) => p.tab === c.id)?.program;
      const st = a?.status ?? c.status;
      const info = a ? this.info[a.address] : null;
      const model = (c.active || isPlanner(a, c)) && info?.model ? [info.model, info.effort].filter(Boolean).join(" · ") : null;
      return h_flex().id(`tab-${c.id}`).h(32).px(10).gap(7).rounded(8).items_center().flex_none().text_size(13)
        .border(1).border_color(c.active ? t.border : t.chrome).bg(c.active ? t.raised : t.chrome)
        .text_color(c.active ? t.foreground : st && st !== "idle" ? t.muted : t.dim)
        .hover((s) => s.bg(t.hover))
        .map(this.press(c, i, shown, space))
        .child(this.icon(program, t))
        .child(div().max_w(160).truncate().child(c.zoomed ? `${c.name} Z` : c.name))
        .when(Boolean(model), (el) => el.child(div().flex_none().px(6).py(1).rounded(5).bg(c.active ? t.hover : t.raised).border(1).border_color(t.border).text_size(10.5).text_color(t.muted).child(model)))
        .when(st === "working", (el) => el.child(svg(`${DIR}/spinner.svg`).size(11).flex_none().text_color(t.working).spin(900)))
        .when(st === "blocked" || st === "done", (el) => el.child(div().size(7).rounded(4).bg(t[st])));
    };
    const tool = (id, icon, label, badge) => {
      const on = panel && !panel.hidden && body?.active === id;
      return h_flex().id(`tool-${id}`).h(28).px(10).gap(6).flex_none().items_center().rounded(6).text_size(12.5)
        .bg(on ? t.hover : t.chrome).text_color(on ? t.foreground : t.muted)
        .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_mouse_down("left", stop)
        .on_click(() => {
          if (on) run("layout.hide", { id: "panel" });
          else { run("layout.select", { stack: "panel-body", child: id }); run("layout.show", { id: "panel" }); }
        })
        .child(svg(icon).size(14).flex_none())
        .child(label)
        .when(badge > 0, (el) => el.child(div().px(5).rounded(7).bg(t.blocked).text_size(10).font_semibold().text_color("#ffffff").child(String(badge))));
    };
    const tools = h_flex().flex_none().gap(2).p(3).items_center().rounded(9).border(1).border_color(t.border).bg(t.background)
      .child(tool("agents", `${DIR}/agents.svg`, "Agents", needs))
      .child(tool("tasks", `${DIR}/tasks.svg`, "Tasks", 0))
      .child(tool("deck", `${DIR}/deck.svg`, "Deck", 0))
      .child(tool("timeline", `${DIR}/timeline.svg`, "Timeline", shared("ea.timeline")?.waiting ?? 0))
      .child(tool("files", "mods/workspace-chrome/files.svg", "Files", 0))
      .child(tool("git", "mods/workspace-chrome/git-branch.svg", "Git", 0));
    const add = div().id("tab-new").size(28).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.dim)
      .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_mouse_down("left", stop)
      .on_click(() => openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 }))
      .child(svg("mods/workspace-chrome/plus.svg").size(14));
    const strip = h_flex().id("tab-scroll").flex_1().min_w(0).h_full().items_center().gap(3).overflow_x_scrollbar()
      .children(shown.map((c, i) => pill(c, i))).child(add);
    return h_flex().size_full().min_w(0).px(10).pl(lights).gap(10).items_center().bg(t.chrome).border_b(1).border_color(t.border)
      .on_mouse_up("left", () => { this.pressed = null; })
      .child(strip)
      .child(tools);
  }

  render() {
    const t = theme();
    if (props()?.variant === "mix") return this.mix(t);
    const compact = this.compact();
    const space = spaces().find((p) => p.active);
    const shown = space?.tabs ?? [];
    const stop = (_e, cx) => cx.stop_propagation();
    const button = (id, label, action) => div().id(id).h(26).px(7).flex_none().flex().items_center().justify_center().rounded(6).text_size(11.5).text_color(t.dim)
      .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_mouse_down("left", stop).on_click(action).child(label);
    const root = layout(), sidebar = find(root, "sidebar"), w = window();
    const lights = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights
      ? Math.max(10, (root.traffic_lights[0] + 64) / settings().zoom - (sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0))
      : 10;
    const panel = find(root, "panel"), body = find(root, "panel-body");
    const needs = agents().filter((a) => a.status === "blocked" || a.status === "done").length;
    const panelButton = (id, label, badge) => {
      const on = panel && !panel.hidden && body?.active === id;
      return h_flex().id(`panel-${id}`).h(26).px(9).gap(6).flex_none().items_center().rounded(6).text_size(12)
        .border(1).border_color(on ? t.accent + "88" : t.chrome).bg(on ? t.selected : t.chrome).text_color(on ? t.foreground : t.muted)
        .hover((s) => s.bg(t.hover)).on_mouse_down("left", stop)
        .on_click(() => {
          if (on) run("layout.hide", { id: "panel" });
          else { run("layout.select", { stack: "panel-body", child: id }); run("layout.show", { id: "panel" }); }
        })
        .child(label)
        .when(badge > 0, (el) => el.child(div().px(5).rounded(7).bg(t.blocked).text_size(10).text_color("#ffffff").child(String(badge))));
    };
    const controls = [
      button("fold", compact ? "▤ Details ⌘⇧T" : "▭ Compact ⌘⇧T", () => this.fold()),
      button("tab-new", "+", () => openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 })),
      panelButton("files", "Files ±", 0),
      panelButton("inbox", "Inbox", needs),
      panelButton("tasks", "Tasks", 0),
      panelButton("deck", "Flight deck", 0),
      panelButton("timeline", "Timeline", shared("ea.timeline")?.waiting ?? 0),
    ];
    // One row in both modes: Compact/Details, +, then the panel switch.
    const side = h_flex().flex_none().gap(4).items_center().children(controls);
    const strip = h_flex().id("tab-scroll").flex_1().min_w(0).h_full().items_center().gap(compact ? 3 : 8).overflow_x_scrollbar()
      .children(shown.map((c, i) => (compact ? this.pill(c, i, shown, space, t) : this.card(c, i, shown, space, t))));
    return h_flex().size_full().min_w(0).px(10).pl(lights).gap(8).items_center().bg(t.chrome).border_b(1).border_color(t.border)
      .on_mouse_up("left", () => { this.pressed = null; })
      .child(strip)
      .child(side);
  }
}
