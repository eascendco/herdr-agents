// eascend Agents Timeline panel: one timeline per Claude agent in the shown space, each one folds.
// Per agent: what is waiting on you (a question or decision it asked, pinned in red with its options
// and its recommendation until a later reply settles it or you answer it), a card (next step, commits it named,
// links), then a newest-first track: your messages, its replies (a one or two line summary, full
// text on click), screenshots and pages it opened, took or linked, idle gaps folded into a squiggle,
// and agent-to-agent messages folded into one grey row. Shows only what came after the agent's
// Claude process started (startedAt in its session file), so restarting agents clears it.
//
// Acts only when you press a button (Dec 12): an option on a pinned question types "A: <option>"
// into that agent with `hc send`, only while it is idle or done; an agent blocked on a Claude Code
// dialog (permission, question, plan) shows its options, answered with `hc keys` after the screen is
// read again; an agent working with nothing new in its transcript for 15 minutes (30 inside a
// subagent) gets a Stuck? card: Interrupt (Esc), Ask for status, Go to, It's fine. Dismiss hides a
// question for good. These action cards show even when the agent is folded.
// Reads Claude Code's own files
// (~/.claude/sessions/<pid>.json and the session transcript, via scan.py from where it last stopped)
// and runs `hc get` to learn an agent's pid. Summaries come from Haiku through the claude CLI on
// your subscription (summarize.sh): only for finished replies it shows, oldest first per agent so
// each call knows which questions were still open, at most two at a time, each cached by reply in
// data/ea-timeline/sum, so nothing is summarized twice. Off with
// "timeline": { "summaries": false } in data/ea-settings.json. Thumbnails: thumb.sh, cached by
// file and change time. Clicking a row goes to that agent; a link or thumbnail opens it with `open`.
// Publishes shared("ea.timeline"): { waiting } for the tab bar's badge.
import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { spaces, agents, terminals, run, hc, exec, home, appHome, readTextFile, writeTextFile, theme, shared, setShared, window, checking, notify } from "herdr";
import { parseDialog, typed, keysFor } from "./dialog.js";

const DIR = "mods/ea-timeline";
const DATA = "data/ea-timeline";
const EVERY = 8000;
const SHOW = 12;          // track rows shown before "earlier"
const GAP = 10 * 60000;   // idle gaps from 10 minutes fold into a squiggle
const PARALLEL = 2;       // Haiku calls at once
const OPEN_N = 8, FOLDED_N = 3; // replies read for open questions: open agent, folded agent
const TIME_W = 40, RAIL_X = 50, TEXT_X = 66;
const STUCK = 15 * 60000, STUCK_SUB = 30 * 60000; // no transcript change while working
const STATUS_MSG = "Status check: are you stuck? Reply in one line with where you are.";
const KIND = { question: "Question", permission: "Permission", plan: "Plan approval" };
// A question you can answer with Yes or No.
const yesNo = (q) => /^(should|shall|want|do you want|would you like|can|could|ok to|okay to|is it ok|are you ok|go ahead)\b/i.test(String(q ?? "").trim());

const pad2 = (n) => String(n).padStart(2, "0");
const clock = (ms) => { const d = new Date(ms); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
const dayKey = (ms) => new Date(ms).toDateString();
function dayLabel(ms) {
  const k = dayKey(ms), now = Date.now();
  if (k === dayKey(now)) return "Today";
  if (k === dayKey(now - 86400000)) return "Yesterday";
  return new Date(ms).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}
function dur(ms) {
  const m = Math.round(ms / 60000);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
  return `${Math.round(h / 24)}d`;
}
const plain = (s) => (s ?? "").replace(/```[\s\S]*?```/g, " ").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/[*_`#>]+/g, "").replace(/\s+/g, " ").trim();
const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const safeId = (s) => String(s).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 80);
function hash(s) { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return h.toString(36); }
// Drop a leading "<agent> says" that repeats the row's own label.
const lead = (s, name) => {
  const esc = String(name ?? "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const out = esc ? (s ?? "").replace(new RegExp(`^(the )?([a-z0-9.-]+ )?${esc}( agent)?('s)?( says| reports| has| is)?:?\\s*`, "i"), "") : (s ?? "");
  return out.replace(/^./, (c) => c.toUpperCase());
};

// The last question in a reply, when it ends on one: used until Haiku has read it.
function guessAsk(text) {
  const lines = (text ?? "").split("\n").map((l) => plain(l)).filter(Boolean);
  const last = lines[lines.length - 1] ?? "";
  return /\?\s*$/.test(last) ? { question: cut(last, 140), options: [], recommended: null, due: null } : null;
}
// Haiku's options, kept only when the reply itself has their words.
function realOptions(ask, text) {
  const low = (text ?? "").toLowerCase();
  return (ask?.options ?? []).filter((o) => {
    const words = String(o).replace(/^[A-Z]\s*[:.)]\s*/, "").toLowerCase().match(/[a-z0-9']{4,}/g) ?? [];
    if (!words.length) return false;
    return words.filter((w) => low.includes(w)).length >= Math.ceil(words.length / 2);
  });
}

export default class Timeline extends View {
  init(_props, cx) {
    this.pids = {};     // address -> claude pid
    this.paths = {};    // session id -> transcript
    this.data = {};     // address -> { sid, title, events, open }
    this.sums = new Map();   // summary key -> { summary, next, ask } | "none" | "busy" | "fail"
    this.thumbs = new Map(); // thumb name -> "ready" | "busy" | "fail"
    this.queue = [];
    this.running = 0;
    this.expanded = new Set();
    this.more = {};
    this.summaries = true;
    this.dialogs = {};  // address -> { dialog, kind, msg, at } for agents blocked on a dialog
    this.sending = new Set();
    this.sent = {};     // question id -> { text, at }
    this.okStuck = {};  // address -> transcript mtime you said is fine
    try { this.folded = JSON.parse(localStorage.getItem("folded") ?? "{}"); } catch { this.folded = {}; }
    try { this.dismissed = new Set(JSON.parse(localStorage.getItem("dismissed") ?? "[]")); } catch { this.dismissed = new Set(); }
    if (checking()) return;
    cx.spawn(async (cx) => {
      try {
        const s = JSON.parse((await readTextFile(`${appHome()}/data/ea-settings.json`)) ?? "{}");
        if (s?.timeline?.summaries === false) this.summaries = false;
      } catch {}
      this.refresh(cx);
    });
    cx.timer.every(EVERY, (cx) => { if (window()?.active) this.refresh(cx); });
    cx.timer.every(30000, (cx) => cx.notify()); // Now and gaps move on
  }

  space() { return spaces().find((s) => s.active) ?? null; }

  list() {
    const sp = this.space();
    if (!sp) return [];
    const order = new Map(sp.tabs.map((t, i) => [t.id, i]));
    return agents()
      .filter((a) => a.space === sp.id && !a.address.includes("/") && (!a.app || a.app === "claude-code"))
      .sort((x, y) => (order.get(x.tab) ?? 0) - (order.get(y.tab) ?? 0));
  }

  nameOf(a) { return a.pane_name || a.tab_name || a.address; }
  nameByAddress(addr) {
    const a = agents().find((x) => x.address === addr);
    return a ? this.nameOf(a) : addr;
  }
  isFolded(a) {
    const k = this.nameOf(a);
    if (k in this.folded) return this.folded[k];
    return !/planner/i.test(k);
  }
  fold(a, v) { this.folded[this.nameOf(a)] = v; localStorage.setItem("folded", JSON.stringify(this.folded)); }

  refresh(cx) {
    if (this.busy) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      try {
        for (const a of this.list()) await this.read(a).catch(() => null);
        await this.readDialogs().catch(() => null);
        this.publish();
        this.plan(cx);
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

  async read(a) {
    const s = await this.session(a.address);
    const id = s?.sessionId;
    if (!id || !/^[0-9a-zA-Z-]+$/.test(id)) return;
    let path = this.paths[id];
    if (!path) {
      const r = await exec("sh", ["-c", 'for f in "$HOME"/.claude/projects/*/"$1".jsonl; do [ -f "$f" ] && printf %s "$f" && exit 0; done; exit 1', "ea-timeline", id]);
      if (r.code !== 0) { this.data[a.address] = { sid: id, title: null, events: [], open: false }; return; }
      path = this.paths[id] = r.stdout;
    }
    await exec("mkdir", ["-p", `${appHome()}/${DATA}/scan`]);
    const r = await exec("python3", ["-I", `${appHome()}/${DIR}/scan.py`, path, `${appHome()}/${DATA}/scan/${id}.json`, s.cwd ?? home()], { timeout: 60000 });
    if (r.code !== 0) return;
    const got = JSON.parse(r.stdout);
    // Only what happened since this Claude process started: a restart (even one that resumes the
    // same conversation) starts the timeline clear. Reopening Herdr alone keeps it.
    const since = Number(s.startedAt) || 0;
    const events = since ? (got.events ?? []).filter((e) => e.at >= since) : (got.events ?? []);
    this.data[a.address] = { sid: id, ...got, events, title: events.length ? got.title : null };
  }

  // The dialog on screen for each agent blocked on one (permission, question, plan approval).
  async readDialogs() {
    const reports = new Map(terminals().map((k) => [k.address, k.report]));
    const next = {};
    for (const a of this.list().filter((x) => x.status === "blocked")) {
      const r = await hc(["read", a.address]).catch(() => null);
      const rep = reports.get(a.address) ?? {};
      const old = this.dialogs[a.address];
      next[a.address] = { dialog: r?.code === 0 ? parseDialog(r.stdout) : null, kind: rep.kind ?? null, msg: rep.msg ?? null, at: old?.at ?? Date.now() };
    }
    this.dialogs = next;
  }

  // ---- actions (only on a button press) ----

  // Answer a blocked dialog with option i, after checking the screen still shows the same one.
  answerDialog(a, i, cx) {
    const seen = this.dialogs[a.address]?.dialog;
    if (!seen || this.sending.has(a.address)) return;
    this.sending.add(a.address);
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const r = await hc(["read", a.address]);
        const now = r.code === 0 ? parseDialog(r.stdout) : null;
        if (!now || now.sig !== seen.sig) {
          notify({ title: "That prompt changed", body: `${this.nameOf(a)}: look again before answering.`, level: "warning" });
          return;
        }
        const k = await hc(["keys", a.address, ...keysFor(now, i)]);
        if (k.code !== 0) notify({ title: "Couldn't answer", body: (k.stderr || k.stdout || "").slice(0, 200), level: "error" });
        else delete this.dialogs[a.address];
      } finally {
        this.sending.delete(a.address);
        cx.timer.after(1000, (cx) => this.refresh(cx));
        cx.notify();
      }
    });
  }

  // Type a message into an agent and press Enter. For answers (q set): only while the agent is idle
  // or done and the question is still its newest reply's or still open.
  say(a, text, q, cx) {
    if (this.sending.has(a.address)) return;
    const live = agents().find((x) => x.address === a.address) ?? a;
    if (q && !["idle", "done"].includes(live.status)) {
      notify({ title: `${this.nameOf(a)} is ${live.status}`, body: "Nothing sent. Answer in its terminal, or wait until it stops.", level: "warning" });
      return;
    }
    this.sending.add(a.address);
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const r = await hc(["send", a.address, text]);
        if (r.code !== 0) notify({ title: "Couldn't send", body: (r.stderr || r.stdout || "").slice(0, 200), level: "error" });
        else if (q) this.sent[q.id] = { text, at: Date.now() };
        else notify({ title: `Sent to ${this.nameOf(a)}`, body: cut(text, 120), level: "info" });
      } finally {
        this.sending.delete(a.address);
        cx.timer.after(1500, (cx) => this.refresh(cx));
        cx.notify();
      }
    });
  }

  interrupt(a, cx) {
    cx.spawn(async (cx) => {
      const r = await hc(["keys", a.address, "esc"]).catch(() => ({ code: 1, stderr: "hc failed" }));
      if (r.code !== 0) notify({ title: "Couldn't interrupt", body: (r.stderr || r.stdout || "").slice(0, 200), level: "error" });
      cx.timer.after(1500, (cx) => this.refresh(cx));
    });
  }

  dismiss(q, cx) {
    this.dismissed.add(q.id);
    localStorage.setItem("dismissed", JSON.stringify([...this.dismissed].slice(-300)));
    this.publish();
    cx.notify();
  }

  // Working with nothing new in its transcript for a while (longer inside a subagent).
  stuck(a) {
    const d = this.data[a.address];
    if (a.status !== "working" || !d?.mtime) return null;
    const idle = Date.now() - d.mtime;
    const sub = /^(Agent|Task)$/.test(d.last?.tool ?? "");
    if (idle < (sub ? STUCK_SUB : STUCK) || this.okStuck[a.address] === d.mtime) return null;
    return { idle, since: d.mtime, last: d.last };
  }

  needs(a) {
    return (a.status === "blocked" ? 1 : 0) + (this.stuck(a) ? 1 : 0) + this.waitingFor(a).length;
  }

  // A reply is finished once something came after it, or its agent stopped working.
  finished(a, ev, i) {
    return i < ev.length - 1 || a.status !== "working";
  }
  key(e) { return safeId(`${e.id}-${e.text.length}`); }

  windowN(a) { return this.isFolded(a) ? FOLDED_N : OPEN_N; }

  // Replay the last n replies: which questions are open after each one. A summary that read the
  // open list keeps only those it says are still open (and none past two of your later messages);
  // without one, anything you typed clears them. Each reply that asks adds its question. `stop` returns the state just before that reply.
  walk(ev, n, stop = -1) {
    const idx = ev.map((e, i) => (e.kind === "reply" ? i : -1)).filter((i) => i >= 0);
    const from = idx.length > n ? idx[idx.length - n] : 0;
    let open = [], you = [];
    for (let i = from; i < ev.length; i++) {
      const e = ev[i];
      if (e.kind === "you") { you.push(e); continue; }
      if (e.kind !== "reply") continue;
      if (i === stop) return { open, you };
      const s = this.sum(e);
      if (s && Array.isArray(s.open)) open = open.filter((_, k) => s.open.includes(k + 1));
      else if (you.length) open = [];
      // A question not asked again is dropped after two more of your messages.
      if (you.length) open = open.map((q) => ({ ...q, past: (q.past ?? 0) + 1 })).filter((q) => q.past < 2);
      const q = this.ask(e);
      if (q) open.push({ ...q, at: e.at, id: e.id, past: 0 });
      you = [];
    }
    return { open, you };
  }

  // What to summarize: per agent, the replies it reads for open questions, oldest first and one at
  // a time (each needs the open list before it); then the other replies an open agent shows.
  plan(cx) {
    if (!this.summaries) return;
    for (const a of this.list()) {
      const ev = this.data[a.address]?.events ?? [];
      const n = this.windowN(a);
      const idx = ev.map((e, i) => (e.kind === "reply" ? i : -1)).filter((i) => i >= 0);
      const inWin = idx.slice(-n);
      for (const i of inWin) {
        const e = ev[i], k = this.key(e), st = this.sums.get(k);
        if (st === "busy") break;
        if (st) continue;
        if (!this.finished(a, ev, i)) break;
        const before = this.walk(ev, n, i);
        this.enqueue({ k, e, who: this.nameOf(a), open: before.open.map((q) => q.question), you: before.you.map((y) => y.text) });
        break;
      }
      if (!this.isFolded(a)) {
        const shown = idx.slice(-(Math.ceil((SHOW + (this.more[a.address] ?? 0)) / 2))).filter((i) => !inWin.includes(i));
        for (const i of shown.reverse()) {
          const e = ev[i], k = this.key(e);
          if (!this.sums.has(k)) this.enqueue({ k, e, who: this.nameOf(a), open: [], you: [] });
        }
      }
    }
    this.pump(cx);
  }
  enqueue(w) { if (!this.queue.some((q) => q.k === w.k)) this.queue.push(w); }

  pump(cx) {
    while (this.running < PARALLEL && this.queue.length) {
      const w = this.queue.shift();
      if (this.sums.has(w.k)) continue;
      this.sums.set(w.k, "busy");
      this.running++;
      cx.spawn(async (cx) => {
        try {
          const f = `${appHome()}/${DATA}/sum/${w.k}.json`;
          let text = await readTextFile(f).catch(() => null);
          if (!text) {
            await exec("mkdir", ["-p", `${appHome()}/${DATA}/in`, `${appHome()}/${DATA}/sum`]);
            let input = w.e.text;
            if (w.you.length) input += `\n\n---\nThe user wrote just before this message:\n${w.you.map((y) => `- ${cut(plain(y), 800)}`).join("\n")}`;
            if (w.open.length) input += `\n\n---\nQuestions open before this message:\n${w.open.map((q, i) => `${i + 1}. ${q}`).join("\n")}`;
            await writeTextFile(`${appHome()}/${DATA}/in/${w.k}.txt`, input, null).catch(() => null);
            const who = w.who.replace(/[^A-Za-z0-9 ._-]/g, "").trim() || "agent";
            const r = await exec("sh", [`${appHome()}/${DIR}/summarize.sh`, w.k, who], { timeout: 90000 });
            if (r.code === 0) text = await readTextFile(f).catch(() => null);
          }
          let j = null;
          try { j = text ? JSON.parse(text.replace(/^```(json)?|```$/g, "").trim()) : null; } catch {}
          this.sums.set(w.k, j && typeof j.summary === "string" ? j : "fail");
        } finally {
          this.running--;
          this.publish();
          cx.notify();
          this.plan(cx);
        }
      });
    }
  }

  sum(e) { const s = this.sums.get(this.key(e)); return s && typeof s === "object" ? s : null; }
  ask(e) {
    const s = this.sum(e);
    if (s) return s.ask && s.ask.question ? { ...s.ask, options: realOptions(s.ask, e.text) } : null;
    return guessAsk(e.text);
  }

  // Open questions for an agent, oldest first.
  waitingFor(a) { return this.walk(this.data[a.address]?.events ?? [], this.windowN(a)).open.filter((q) => !this.dismissed.has(q.id)); }

  publish() {
    let n = 0;
    for (const a of this.list()) if (this.needs(a)) n++;
    const was = shared("ea.timeline")?.waiting ?? 0;
    if (n !== was) setShared("ea.timeline", { waiting: n });
  }

  thumb(src, cx) {
    const name = `t${hash(src)}`;
    const st = this.thumbs.get(name);
    if (st === "ready") return `${DATA}/thumbs/${name}.png`;
    if (st) return null;
    this.thumbs.set(name, "busy");
    cx.spawn(async (cx) => {
      // Named by path and change time, so a changed page gets a new thumbnail.
      const m = await exec("stat", ["-f", "%m", src]).catch(() => null);
      const real = `t${hash(`${src}@${m?.stdout?.trim() ?? ""}`)}`;
      let ok = (await exec("test", ["-s", `${appHome()}/${DATA}/thumbs/${real}.png`]).catch(() => ({ code: 1 }))).code === 0;
      if (!ok) ok = (await exec("sh", [`${appHome()}/${DIR}/thumb.sh`, src, real], { timeout: 30000 }).catch(() => ({ code: 1 }))).code === 0;
      this.thumbs.set(name, ok ? "ready" : "fail");
      this.alias = this.alias ?? {};
      this.alias[name] = real;
      cx.notify();
    });
    return null;
  }
  thumbPath(src) {
    const name = `t${hash(src)}`;
    return this.thumbs.get(name) === "ready" ? `${DATA}/thumbs/${this.alias?.[name] ?? name}.png` : null;
  }

  go(a) { run("tab.select", { id: a.tab }); run("agent.focus", { terminal: a.address }); }
  open(target) { exec("open", ["--", target]).catch(() => null); }

  // ---- rendering ----

  // Every open question (newest first, up to three) gets its own card with its buttons.
  pinned(a, t) {
    return this.waitingFor(a).slice(-3).reverse().map((q) => this.qCard(a, q, t));
  }

  qCard(a, q, t) {
    const rec = String(q.recommended ?? "").slice(0, 1).toUpperCase();
    const name = this.nameOf(a);
    const busy = this.sending.has(a.address);
    const sent = this.sent[q.id];
    // An option is a button: it types "A: <option>" into the agent.
    const opt = (o, i) => {
      const k = /^([A-Z])\s*[:.)]/.exec(o)?.[1] ?? String.fromCharCode(65 + i);
      const label = o.replace(/^[A-Z]\s*[:.)]\s*/, "");
      const on = k === rec;
      return h_flex().id(`opt-${a.address}-${safeId(q.id)}-${i}`).gap(8).items_center().px(9).py(6).rounded(7).cursor_pointer()
        .bg(on ? t.selected ?? t.surface : t.surface).border(1).border_color(on ? t.accent + "99" : t.border)
        .hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => this.say(a, `${k}: ${label}`, q, cx))
        .child(div().flex_none().w(12).text_size(12).font_semibold().text_color(t.foreground).child(k))
        .child(div().flex_1().min_w(0).whitespace_normal().text_size(12).text_color(on ? t.foreground : t.muted).child(label))
        .when(on, (el) => el.child(div().flex_none().px(6).rounded(6).border(1).border_color(t.accent + "66").text_size(10.5).text_color(t.accent).child("Recommended")))
        .child(div().flex_none().text_size(10.5).text_color(t.dim).child("Send ↵"));
    };
    const opts = (q.options ?? []).slice(0, 4);
    const yn = !opts.length && yesNo(q.question);
    const btn = (id, label, onClick, strong) => div().id(id).flex_none().px(9).py(3).rounded(6).border(1).cursor_pointer()
      .border_color(strong ? t.accent + "99" : t.border).bg(strong ? t.selected ?? t.surface : t.surface)
      .text_size(11.5).text_color(strong ? t.foreground : t.muted)
      .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(onClick).child(label);
    return v_flex().gap(6).px(12).py(10).rounded(10).border(1).border_color(t.blocked + "77").bg(t.blocked + "14")
      .child(h_flex().gap(8).items_center().text_size(11.5)
        .child(div().flex_none().font_semibold().text_color(t.blocked).child("Waiting on you"))
        .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(`asked ${this.when(q.at)}`))
        .when(Boolean(q.due), (el) => el.child(div().flex_none().max_w(160).truncate().text_color(t.ansi3 ?? t.muted).child(`due ${q.due}`))))
      .child(div().whitespace_normal().text_size(13).text_color(t.foreground).child(q.question))
      .when(!sent, (el) => el.children(opts.map(opt)))
      .when(Boolean(sent), (el) => el.child(div().text_size(12).text_color(t.working).child(`✓ Sent to ${name}: "${cut(sent.text, 80)}" · ${clock(sent.at)}`)))
      .child(h_flex().pt(2).gap(6).flex_wrap()
        .when(yn && !sent, (el) => el.child(btn(`yes-${a.address}-${safeId(q.id)}`, "Yes", (_e, cx) => this.say(a, "Yes", q, cx), true))
          .child(btn(`no-${a.address}-${safeId(q.id)}`, "No", (_e, cx) => this.say(a, "No", q, cx))))
        .child(btn(`go-${a.address}-${safeId(q.id)}`, opts.length || yn ? "Reply in terminal" : `Go to ${name}`, () => this.go(a)))
        .child(btn(`dis-${safeId(q.id)}`, "Dismiss", (_e, cx) => this.dismiss(q, cx)))
        .when(busy, (el) => el.child(div().text_size(11).text_color(t.dim).child("Sending…"))));
  }

  // An agent blocked on a Claude Code dialog: its options as buttons.
  dialogCard(a, t) {
    if (a.status !== "blocked") return null;
    const q = this.dialogs[a.address];
    const d = q?.dialog;
    const name = this.nameOf(a);
    const busy = this.sending.has(a.address);
    const choices = d ? d.options.map((o, i) => ({ ...o, i })).filter((o) => !typed(o.label)) : [];
    const text = d?.question?.length ? d.question : [q?.msg ?? "Waiting for you in the terminal."];
    const opt = (o, n) => h_flex().id(`dlg-${a.address}-${o.i}`).gap(8).items_center().px(9).py(6).rounded(7).cursor_pointer()
      .bg(n === 0 ? t.selected ?? t.surface : t.surface).border(1).border_color(n === 0 ? t.accent + "99" : t.border)
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => this.answerDialog(a, o.i, cx))
      .child(div().flex_none().w(12).text_size(12).font_semibold().text_color(t.foreground).child(String(o.i + 1)))
      .child(v_flex().flex_1().min_w(0)
        .child(div().whitespace_normal().text_size(12).text_color(t.foreground).child(o.label))
        .when(Boolean(o.desc), (el) => el.child(div().truncate().text_size(10.5).text_color(t.dim).child(o.desc))))
      .child(div().flex_none().text_size(10.5).text_color(t.dim).child("Send ↵"));
    return v_flex().gap(6).px(12).py(10).rounded(10).border(1).border_color(t.blocked + "77").bg(t.blocked + "14")
      .child(h_flex().gap(8).items_center().text_size(11.5)
        .child(div().flex_none().font_semibold().text_color(t.blocked).child(KIND[q?.kind] ?? "Needs you"))
        .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(q?.at ? `since ${clock(q.at)}` : "")))
      .child(v_flex().max_h(90).overflow_hidden().gap(1).children(text.map((l) =>
        div().whitespace_normal().line_height(1.4).text_size(12.5).text_color(t.foreground).child(l))))
      .children(choices.map(opt))
      .child(h_flex().pt(2).gap(6)
        .child(div().id(`dlg-go-${a.address}`).px(9).py(3).rounded(6).border(1).border_color(t.border).bg(t.surface).cursor_pointer()
          .text_size(11.5).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(() => this.go(a))
          .child(d && choices.length < d.options.length ? "Type an answer in the terminal" : `Go to ${name}`))
        .when(busy, (el) => el.child(div().text_size(11).text_color(t.dim).child("Answering…"))));
  }

  // Working, but nothing new in its transcript for a while.
  stuckCard(a, t) {
    const s = this.stuck(a);
    if (!s) return null;
    const name = this.nameOf(a);
    const amber = t.ansi3 ?? "#e0a84e";
    const btn = (id, label, onClick, warn) => div().id(id).flex_none().px(9).py(3).rounded(6).border(1).cursor_pointer()
      .border_color(warn ? amber + "88" : t.border).bg(t.surface).text_size(11.5).text_color(warn ? amber : t.muted)
      .hover((x) => x.bg(t.hover)).on_click(onClick).child(label);
    return v_flex().gap(6).px(12).py(10).rounded(10).border(1).border_color(amber + "77").bg(amber + "12")
      .child(h_flex().gap(8).items_center().text_size(11.5)
        .child(div().flex_none().font_semibold().text_color(amber).child("Stuck?"))
        .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(`no progress for ${dur(s.idle)}`)))
      .child(div().text_size(12).text_color(t.muted).child(`Working, but nothing new in its log since ${clock(s.since)}.${s.last ? " Last step:" : ""}`))
      .when(Boolean(s.last), (el) => el.child(div().px(8).py(5).rounded(6).bg(t.surface).border(1).border_color(t.border)
        .truncate().font_family("Geist Mono").text_size(11.5).text_color(t.muted).child(`${s.last.tool} · ${s.last.detail || "(no detail)"}`)))
      .child(h_flex().pt(2).gap(6).flex_wrap()
        .child(btn(`int-${a.address}`, "Interrupt (Esc)", (_e, cx) => this.interrupt(a, cx), true))
        .child(btn(`ask-${a.address}`, "Ask for status", (_e, cx) => this.say(a, STATUS_MSG, null, cx)))
        .child(btn(`sgo-${a.address}`, `Go to ${name}`, () => this.go(a)))
        .child(btn(`ok-${a.address}`, "It's fine", (_e, cx) => { this.okStuck[a.address] = s.since; this.publish(); cx.notify(); })));
  }
  when(ms) { return dayKey(ms) === dayKey(Date.now()) ? clock(ms) : `${dayLabel(ms)} ${clock(ms)}`; }

  card(a, d, t) {
    const ev = d.events;
    const replies = ev.filter((e) => e.kind === "reply");
    const next = [...replies].reverse().map((e) => this.sum(e)?.next).find(Boolean) ?? null;
    const commits = [], seenC = new Set();
    for (const e of [...replies].reverse()) for (const c of e.commits ?? []) if (!seenC.has(c.hash) && commits.length < 3) { seenC.add(c.hash); commits.push(c); }
    const links = [], seenL = new Set();
    for (const e of [...replies].reverse()) for (const l of e.links ?? []) if (!seenL.has(l.url) && links.length < 5) { seenL.add(l.url); links.push(l); }
    if (!next && !commits.length && !links.length && !d.title) return null;
    const line = (icon, color, label, body) => h_flex().gap(10).items_start()
      .child(div().size(22).flex_none().rounded(6).bg(t.raised).flex().items_center().justify_center().text_size(12).text_color(color).child(icon))
      .child(v_flex().flex_1().min_w(0).gap(1).child(div().text_size(10.5).text_color(t.dim).child(label)).child(body));
    return v_flex().gap(8).px(12).py(10).rounded(10).bg(t.surface).border(1).border_color(t.border)
      .when(Boolean(d.title), (el) => el.child(div().truncate().text_size(13).font_semibold().text_color(t.foreground).child(d.title)))
      .when(Boolean(next), (el) => el.child(line("→", t.accent, "Next", div().whitespace_normal().text_size(12.5).text_color(t.foreground).child(next))))
      .when(commits.length > 0, (el) => el.child(line("✓", t.working, "Done", v_flex().children(commits.map((c) =>
        h_flex().gap(6).min_w(0).child(div().flex_none().font_family("Geist Mono").text_size(11).text_color(t.dim).child(c.hash))
          .child(div().flex_none().text_size(11).text_color(t.dim).child(this.when(c.at)))
          .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.muted).child(c.subject)))))))
      .when(links.length > 0, (el) => el.child(line("↗", t.muted, "Links", h_flex().flex_wrap().gap(5).children(links.map((l, i) =>
        div().id(`link-${a.address}-${i}`).max_w(220).truncate().px(7).py(1).rounded(6).bg(t.raised).border(1).border_color(t.border).text_size(11.5).text_color(t.muted).cursor_pointer()
          .hover((s) => s.text_color(t.foreground)).tooltip(l.url).on_click(() => this.open(l.url.replace(/^file:\/\//, "")))
          .child(l.label))))));
  }

  // One track row: time on the left, the rail with its dot, then the content.
  trow(id, time, dot, rail, content, onClick) {
    const t = this.t;
    return div().id(id).relative().w_full().pl(TEXT_X).pr(4).py(5)
      .when(Boolean(onClick), (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click(onClick))
      .child(div().absolute().top(0).bottom(0).left(RAIL_X).w(1.5).bg(rail))
      .child(div().absolute().top(7).left(0).w(TIME_W).text_right().text_size(10.5).text_color(t.dim).child(time))
      .when(Boolean(dot), (el) => el.child(dot))
      .child(content);
  }
  dot(kind) {
    const t = this.t;
    const base = div().absolute().left(RAIL_X - 4).top(9).size(9.5).rounded(5);
    if (kind === "you" || kind === "now") return base.bg(t.foreground);
    if (kind === "ask") return base.bg(t.blocked);
    if (kind === "small") return div().absolute().left(RAIL_X - 3).top(10).size(7).rounded(4).bg(t.background).border(1.5).border_color(t.border);
    return base.bg(t.background).border(2).border_color(t.dim);
  }

  track(a, d, t, cx) {
    const ev = d.events;
    const name = this.nameOf(a);
    const open = new Set(this.waitingFor(a).map((q) => q.id));
    // Fold runs of agent-to-agent messages into one row.
    const items = [];
    for (const e of ev) {
      if (e.kind === "in" || e.kind === "out") {
        const p = items[items.length - 1];
        if (p?.kind === "traffic") { p.list.push(e); p.at = e.at; }
        else items.push({ kind: "traffic", id: `tr-${e.id}`, at: e.at, list: [e] });
      } else items.push(e);
    }
    const newest = items.reverse();
    const limit = SHOW + (this.more[a.address] ?? 0);
    const rows = [];
    const working = a.status === "working";
    rows.push(this.trow(`now-${a.address}`, "", this.dot("now"), t.border,
      h_flex().gap(6).items_baseline().child(div().text_size(12.5).text_color(t.foreground).child(working ? "Working" : "Now")).child(div().text_size(11).text_color(t.dim).child(clock(Date.now())))));
    let prev = Date.now(), prevDay = dayKey(Date.now()), red = open.size > 0;
    for (const it of newest.slice(0, limit)) {
      const gap = prev - it.at;
      if (gap >= GAP) {
        rows.push(div().relative().w_full().h(32)
          .child(div().absolute().top(9).left(0).w(TIME_W + 2).text_right().text_size(10.5).text_color(t.dim).child(`(${dur(gap)})`))
          .child(svg(`${DIR}/squiggle.svg`).absolute().left(RAIL_X - 6).top(2).w(14).h(28).text_color(t.dim)));
      }
      if (dayKey(it.at) !== prevDay) {
        rows.push(div().relative().w_full().pl(TEXT_X).py(3).child(div().absolute().top(0).bottom(0).left(RAIL_X).w(1.5).bg(red ? t.blocked : t.border))
          .child(div().text_size(11.5).text_color(t.dim).child(dayLabel(it.at))));
        prevDay = dayKey(it.at);
      }
      prev = it.at;
      const rail = red ? t.blocked : t.border;
      const exp = this.expanded.has(it.id);
      const toggle = (_e, cx) => { if (this.expanded.has(it.id)) this.expanded.delete(it.id); else this.expanded.add(it.id); cx.notify(); };
      if (it.kind === "you") {
        const text = plain(it.text);
        rows.push(this.trow(`r-${it.id}`, clock(it.at), this.dot("you"), rail,
          v_flex().gap(4).min_w(0)
            .child(div().when(!exp, (el) => el.h(18).overflow_hidden()).whitespace_normal().text_size(12.5).text_color(t.foreground)
              .child(`You  ${exp ? text : cut(text, 160)}`))
            .children(this.shots(it.imgs ?? [], [], it.id, cx)),
          toggle));
        red = false;
      } else if (it.kind === "traffic") {
        const ins = it.list.filter((x) => x.kind === "in").length, outs = it.list.length - ins;
        const who = [...new Set(it.list.map((x) => this.nameByAddress(x.who)))].join(", ");
        const what = [ins ? `${ins} message${ins > 1 ? "s" : ""} in` : "", outs ? `${outs} out` : ""].filter(Boolean).join(", ");
        rows.push(this.trow(`r-${it.id}`, clock(it.at), this.dot("small"), rail,
          v_flex().gap(2).min_w(0)
            .child(div().truncate().text_size(11.5).text_color(t.dim).child(`⇄ ${who}: ${what} ${exp ? "‹" : "›"}`))
            .when(exp, (el) => el.children([...it.list].reverse().map((x) =>
              div().whitespace_normal().text_size(11.5).text_color(t.muted).child(`${clock(x.at)} ${x.kind === "in" ? `${this.nameByAddress(x.who)} →` : `→ ${this.nameByAddress(x.who)}`}  ${cut(plain(x.text).replace(/^From [^.:]+[.:]\s*/, ""), exp ? 600 : 140)}`)))),
          toggle));
      } else if (it.kind === "reply") {
        const s = this.sum(it);
        const asking = open.has(it.id);
        const was = !asking && Boolean(this.ask(it));
        const short = s ? lead(s.summary, name) : cut(plain(it.text), 200);
        const label = asking ? `${name} asked` : name;
        const pages = (it.links ?? []).map((l) => l.url).filter((u) => /^file:\/\/.+\.html?$/i.test(u)).map((u) => decodeURI(u.replace(/^file:\/\//, "")));
        rows.push(this.trow(`r-${it.id}`, clock(it.at), this.dot(asking ? "ask" : "reply"), rail,
          v_flex().gap(3).min_w(0)
            .child(h_flex().gap(6).items_baseline().min_w(0)
              .child(div().flex_none().text_size(12.5).font_medium().text_color(asking ? t.blocked : t.muted).child(label))
              .when(was, (el) => el.child(div().flex_none().text_size(10.5).text_color(t.done).child("✓ answered")))
              .when(!s && this.sums.get(this.key(it)) === "busy", (el) => el.child(div().flex_none().text_size(10.5).text_color(t.dim).child("summarizing…"))))
            .child(div().when(!exp, (el) => el.max_h(36).overflow_hidden()).whitespace_normal().line_height(1.4).text_size(12.5).text_color(asking ? t.foreground : t.muted).child(short))
            .when(exp, (el) => el.child(div().id(`full-${it.id}`).mt(4).px(10).py(8).rounded(8).bg(t.surface).border(1).border_color(t.border)
              .max_h(320).overflow_y_scroll().whitespace_normal().text_size(12).line_height(1.45).text_color(t.muted).child(it.text)))
            .child(div().text_size(11).text_color(t.dim).child(exp ? "Less" : "Full reply"))
            .children(this.shots(it.imgs ?? [], pages, it.id, cx)),
          toggle));
        if (asking) red = false;
      }
    }
    const rest = newest.length - limit;
    if (rest > 0) rows.push(div().id(`more-${a.address}`).pl(TEXT_X).py(6).text_size(11.5).text_color(t.dim).cursor_pointer().hover((s) => s.text_color(t.foreground))
      .on_click((_e, cx) => { this.more[a.address] = (this.more[a.address] ?? 0) + SHOW; this.plan(cx); cx.notify(); })
      .child(`${rest} earlier ▾`));
    if (!newest.length) rows.push(div().pl(TEXT_X).py(6).text_size(12).text_color(t.dim).child("Nothing yet this session."));
    return v_flex().w_full().children(rows);
  }

  // Up to two thumbnails: images first, then pages it linked.
  shots(imgs, pages, id, cx) {
    const t = this.t;
    const out = [];
    for (const src of [...imgs, ...pages].slice(0, 2)) {
      this.thumb(src, cx);
      const p = this.thumbPath(src);
      if (this.thumbs.get(`t${hash(src)}`) === "fail") continue;
      const file = src.split("/").slice(-2).join("/");
      out.push(h_flex().id(`shot-${id}-${hash(src)}`).gap(10).mt(4).items_start().cursor_pointer().on_click(() => this.open(src))
        .child(p ? image(p).w(120).h(75).flex_none().rounded(6).border(1).border_color(t.border)
          : div().w(120).h(75).flex_none().rounded(6).bg(t.surface).border(1).border_color(t.border))
        .child(v_flex().flex_1().min_w(0).pt(2)
          .child(div().truncate().text_size(12).text_color(t.foreground).child(src.split("/").pop()))
          .child(div().truncate().text_size(11).text_color(t.dim).child(file))));
    }
    return out;
  }

  agentBlock(a, t, cx) {
    const d = this.data[a.address] ?? { events: [] };
    const ev = d.events ?? [];
    const folded = this.isFolded(a);
    const waiting = this.needs(a);
    const lastReply = [...ev].reverse().find((e) => e.kind === "reply");
    const s = lastReply ? this.sum(lastReply) : null;
    const one = lastReply ? (s ? lead(s.summary, this.nameOf(a)) : cut(plain(lastReply.text), 160)) : "No reply yet this session.";
    const st = a.status;
    const head = h_flex().id(`head-${a.address}`).gap(8).items_center().px(12).py(9).cursor_pointer().hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { this.fold(a, !folded); this.plan(cx); cx.notify(); })
      .child(svg(`mods/ea-agents/${folded ? "chevron-right" : "chevron-down"}.svg`).size(12).flex_none().text_color(t.dim))
      .child(div().size(7).flex_none().rounded(4).bg(t[st] ?? t.dim))
      .child(div().flex_none().text_size(13).font_semibold().text_color(t.foreground).child(this.nameOf(a)))
      .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(st))
      .when(waiting > 0, (el) => el.child(div().flex_none().px(7).rounded(8).bg(t.blocked).text_size(10.5).font_semibold().text_color("#ffffff").child(`${waiting} waiting`)));
    const block = v_flex().w_full().border_b(1).border_color(t.border).child(head);
    // Cards that need you show even when the agent is folded.
    const acts = [this.dialogCard(a, t), this.stuckCard(a, t), ...this.pinned(a, t)].filter(Boolean);
    if (folded) {
      return acts.length ? block.child(v_flex().gap(8).px(10).pb(10).children(acts))
        : block.child(div().px(12).pl(39).pb(9).mt(-3).truncate().text_size(11.5).text_color(t.dim).child(one));
    }
    const card = this.card(a, d, t);
    return block.child(v_flex().gap(10).px(10).pb(12)
      .children(acts)
      .when(Boolean(card), (el) => el.child(card))
      .child(this.track(a, d, t, cx)));
  }

  render(cx) {
    const t = this.t = theme();
    const list = this.list();
    const sp = this.space();
    const allFolded = list.length > 0 && list.every((a) => this.isFolded(a));
    return v_flex().id("ea-timeline").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground)
      .child(h_flex().h(42).flex_none().px(14).gap(10).items_center().border_b(1).border_color(t.border)
        .child(div().flex_none().font_semibold().text_size(13).child("Timeline"))
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child(sp?.name ?? ""))
        .when(list.length > 0, (el) => el.child(div().id("fold-all").flex_none().px(7).py(3).rounded(6).text_size(11.5).text_color(t.dim).cursor_pointer()
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => { for (const a of list) this.fold(a, !allFolded); this.plan(cx); cx.notify(); })
          .child(allFolded ? "Open all" : "Fold all"))))
      .child(v_flex().id("tl-list").flex_1().min_h(0).overflow_y_scrollbar().children(
        list.length ? list.map((a) => this.agentBlock(a, t, cx))
          : [div().p(14).text_size(12).text_color(t.dim).child("No Claude agents in this space on this computer.")]));
  }
}
