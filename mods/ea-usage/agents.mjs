// agents.mjs: this Claude week's usage per Claude Code session, for ea-usage's By agent, Burning
// now and "Where it went". Written for ea-usage (not part of Power Tools' agent-usage).
//
//   node agents.mjs --since <ms> [--now <ms>] [--state <file>] [--home <dir>]
//
// Reads ~/.claude/projects/**/*.jsonl changed since `since` (the Claude week's start): each
// session's main transcript and its sub-agents' (<session>/subagents/agent-*.jsonl). Prints one
// JSON document:
//   { v, since, now, total: { w, tok }, sessions: [{ sid, cwd, agent, entry, w, tok, w60, tok60, last,
//     sub: { n, w, tok, light, known } }] }
// w: weighted tokens (input x1, output x5, cache write x1.25, cache read x0.1), the share unit of
// the dialog; tok: plain tokens. w60/tok60: the last 60 minutes. agent: the session's --agent
// (its `agent-setting` lines), null without one. cwd: where it started. entry: Claude Code's
// entrypoint ("cli" for a terminal; "claude-vscode" and others are no Herdr tab).
// sub.light: sub-agents that ran as light workers: Opus at effort low, or Haiku. Transcripts record
// each reply's effort (`effort`); a sub-agent without one is judged by its model alone (Haiku
// light, anything else not), and `known` says how many had it.
//
// Incremental: what was read is kept in the state file (default
// ~/.local/state/herdr-usage/ea-agents.json, beside agent-usage's own files, which it never
// touches), each file from where the last run stopped. A big file seen for the first time is
// entered by a binary search on its timestamps: transcripts are appended in time order.
// One copy of each reply: a resumed session repeats earlier replies, and the copy kept is the one
// in the file whose last reply is earliest (collect.mjs's rule).

import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const V = 1;
const CHUNK = 8 << 20;
const BIG = 16 << 20; // a new file larger than this is entered by binary search
const HEAD = 512 << 10; // bytes read from a file's start for its cwd, entrypoint and agent
const RECENT_IDS = 64;
const HOUR = 3_600_000;

function args(argv) {
  const o = { since: null, now: Date.now(), state: null, home: os.homedir() };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--since") o.since = Number(argv[++i]);
    else if (a === "--now") o.now = Number(argv[++i]);
    else if (a === "--state") o.state = argv[++i];
    else if (a === "--home") o.home = argv[++i];
  }
  if (!Number.isFinite(o.since)) throw new Error("--since <ms> is required");
  o.state ??= path.join(o.home, ".local", "state", "herdr-usage", "ea-agents.json");
  return o;
}

const weight = (u) => num(u.input_tokens) + 5 * num(u.output_tokens) + 1.25 * num(u.cache_creation_input_tokens) + 0.1 * num(u.cache_read_input_tokens);
const plain = (u) => num(u.input_tokens) + num(u.output_tokens) + num(u.cache_creation_input_tokens) + num(u.cache_read_input_tokens);
function num(x) { return typeof x === "number" && Number.isFinite(x) ? x : 0; }

function walk(dir, out) {
  let list;
  try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of list) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.isFile() && e.name.endsWith(".jsonl")) out.push(p);
  }
}

function readAt(fd, pos, len) {
  const b = Buffer.alloc(len);
  const n = fs.readSync(fd, b, 0, len, pos);
  return b.subarray(0, n);
}

const TS = /"timestamp":"([^"]+)"/;
// The time of the first whole line after `pos` that carries one, or null.
function tsAfter(fd, pos, size) {
  for (let len = 256 << 10; len <= 8 << 20; len *= 4) {
    const s = readAt(fd, pos, Math.min(len, size - pos)).toString("utf8");
    const nl = pos === 0 ? -1 : s.indexOf("\n");
    if (pos !== 0 && nl < 0) { if (pos + len >= size) return null; continue; }
    const lines = s.slice(nl + 1).split("\n");
    // The last piece may be cut short: only whole lines count, unless the file ends there.
    const whole = pos + len >= size ? lines : lines.slice(0, -1);
    for (const l of whole) { const m = TS.exec(l); if (m) { const t = Date.parse(m[1]); if (Number.isFinite(t)) return t; } }
    if (pos + len >= size) return null;
  }
  return null;
}

// Where to start reading a big file for replies at or after `since`: a line start at most a
// megabyte before the first such line.
function startOf(fd, size, since) {
  let lo = 0, hi = size;
  while (hi - lo > 1 << 20) {
    const mid = Math.floor((lo + hi) / 2);
    const t = tsAfter(fd, mid, size);
    if (t === null || t >= since) hi = mid; else lo = mid;
  }
  if (lo === 0) return 0;
  const s = readAt(fd, lo, Math.min(8 << 20, size - lo));
  const nl = s.indexOf(10);
  return nl < 0 ? size : lo + nl + 1;
}

function headInfo(fd, size, st) {
  const s = readAt(fd, 0, Math.min(HEAD, size)).toString("utf8");
  for (const l of s.split("\n")) {
    if (!st.cwd) { const m = /"cwd":"((?:[^"\\]|\\.)*)"/.exec(l); if (m) { try { st.cwd = JSON.parse(`"${m[1]}"`); } catch {} } }
    if (!st.entry) { const m = /"entrypoint":"([^"]+)"/.exec(l); if (m) st.entry = m[1]; }
    if (!st.agent && l.includes('"type":"agent-setting"')) { try { const o = JSON.parse(l); if (typeof o.agentSetting === "string") st.agent = o.agentSetting; } catch {} }
    if (st.cwd && st.entry) break;
  }
}

function line(st, l, since) {
  if (l.includes('"type":"agent-setting"')) {
    try { const o = JSON.parse(l); if (typeof o.agentSetting === "string" && o.agentSetting) st.agent = o.agentSetting; } catch {}
    return;
  }
  if (!l.includes('"type":"assistant"') || !l.includes('"usage"')) return;
  let o;
  try { o = JSON.parse(l); } catch { return; }
  if (o?.type !== "assistant") return;
  const m = o.message;
  const u = m?.usage;
  if (!u || typeof u !== "object") return;
  const model = typeof m.model === "string" ? m.model : "unknown";
  if (model === "<synthetic>") return;
  if (!st.cwd && typeof o.cwd === "string") st.cwd = o.cwd;
  if (!st.entry && typeof o.entrypoint === "string") st.entry = o.entrypoint;
  const ts = Date.parse(o.timestamp);
  if (!Number.isFinite(ts)) return;
  const id = String(m.id || o.requestId || o.uuid || "");
  if (!id) return;
  // A reply is one line a content block, each with the same usage: one copy.
  if (st.ids.includes(id)) return;
  st.ids.push(id);
  if (st.ids.length > RECENT_IDS) st.ids.shift();
  const effort = typeof o.effort === "string" ? o.effort : "";
  const k = `${model}|${effort}`;
  st.kinds[k] = (st.kinds[k] ?? 0) + 1;
  if (ts < since) return;
  st.msgs.push([id, Math.round(ts / 1000), Math.round(weight(u)), plain(u)]);
}

function scan(file, st, since) {
  let fd;
  try { fd = fs.openSync(file, "r"); } catch { return; }
  try {
    const size = fs.fstatSync(fd).size;
    if (st.off === 0 && !st.cwd) headInfo(fd, size, st);
    if (st.off === 0 && size > BIG) st.off = startOf(fd, size, since);
    let pos = st.off, carry = Buffer.alloc(0);
    while (pos < size) {
      const b = readAt(fd, pos, Math.min(CHUNK, size - pos));
      if (!b.length) break;
      pos += b.length;
      const buf = carry.length ? Buffer.concat([carry, b]) : b;
      const nl = buf.lastIndexOf(10);
      if (nl < 0) { carry = buf; continue; }
      const text = buf.subarray(0, nl).toString("utf8");
      carry = buf.subarray(nl + 1);
      for (const l of text.split("\n")) if (l) line(st, l, since);
    }
    // A last line still being written is read again next time.
    st.off = pos - carry.length;
    st.size = size;
  } finally { fs.closeSync(fd); }
}

function load(file, since) {
  try {
    const s = JSON.parse(fs.readFileSync(file, "utf8"));
    if (s?.v === V && s.since <= since && s.files && typeof s.files === "object") return s;
  } catch {}
  return { v: V, since, files: {} };
}

function save(file, s) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(s));
  fs.renameSync(tmp, file);
}

function main() {
  const o = args(process.argv.slice(2));
  const root = path.join(o.home, ".claude", "projects");
  const state = load(o.state, o.since);
  state.since = o.since;
  const files = [];
  walk(root, files);
  const live = new Set();
  for (const f of files) {
    let stat;
    try { stat = fs.statSync(f); } catch { continue; }
    if (stat.mtimeMs < o.since && !state.files[f]) continue;
    live.add(f);
    let st = state.files[f];
    if (!st || st.ino !== stat.ino || stat.size < (st.off ?? 0)) {
      st = state.files[f] = { ino: stat.ino, off: 0, size: 0, cwd: null, entry: null, agent: null, ids: [], kinds: {}, msgs: [] };
    }
    st.msgs = st.msgs.filter((x) => x[1] * 1000 >= o.since);
    if (stat.size > st.off) scan(f, st, o.since);
  }
  for (const f of Object.keys(state.files)) if (!live.has(f)) delete state.files[f];
  // Whole files gone quiet before the week keep only their offset (they may grow again).
  for (const st of Object.values(state.files)) if (!st.msgs.length) st.kinds = st.kinds ?? {};

  // One copy of each reply: in the file whose last reply is earliest.
  const order = Object.entries(state.files).map(([f, st]) => [f, st, st.msgs.length ? st.msgs[st.msgs.length - 1][1] : Infinity]).sort((a, b) => a[2] - b[2] || (a[0] < b[0] ? -1 : 1));
  const owner = new Set();
  const sessions = new Map();
  let W = 0, T = 0;
  for (const [f, st] of order) {
    const rel = path.relative(root, f).split(path.sep);
    const sub = rel.length >= 4 && rel[rel.length - 2] === "subagents";
    const sid = sub ? rel[rel.length - 3] : path.basename(f, ".jsonl");
    let s = sessions.get(sid);
    if (!s) { s = { sid, cwd: null, agent: null, entry: null, w: 0, tok: 0, w60: 0, tok60: 0, last: 0, sub: { n: 0, w: 0, tok: 0, light: 0, known: 0 } }; sessions.set(sid, s); }
    if (!sub) { s.cwd = st.cwd; s.agent = st.agent; s.entry = st.entry; }
    let w = 0, tok = 0;
    for (const [id, t, mw, mt] of st.msgs) {
      if (owner.has(id)) continue;
      owner.add(id);
      w += mw; tok += mt;
      if (t * 1000 >= o.now - HOUR) { s.w60 += mw; s.tok60 += mt; }
      if (t * 1000 > s.last) s.last = t * 1000;
    }
    s.w += w; s.tok += tok; W += w; T += tok;
    if (sub && w > 0) {
      s.sub.n++; s.sub.w += w; s.sub.tok += tok;
      // The sub-agent's kind: the model and effort most of its replies ran with.
      let best = null, most = -1;
      for (const [k, n] of Object.entries(st.kinds ?? {})) if (n > most) { most = n; best = k; }
      const [model, effort] = (best ?? "|").split("|");
      if (effort) s.sub.known++;
      if (/haiku/i.test(model) || (/opus/i.test(model) && effort === "low")) s.sub.light++;
    }
  }
  save(o.state, state);
  const list = [...sessions.values()].filter((s) => s.w > 0).sort((a, b) => b.w - a.w);
  process.stdout.write(JSON.stringify({ v: V, since: o.since, now: o.now, total: { w: W, tok: T }, sessions: list }));
}

try { main(); } catch (e) { process.stderr.write(`agents: ${e?.message ?? e}\n`); process.exit(1); }
