// eascend Agents sidebar. One mod, three parts (props.part): "head" (logo and name),
// "body" (Claude usage, then spaces as cards with their agents inside, grouped by status),
// "foot" (settings, add machine).
//
// Pieces from: pilmokim/herdr-pixel-spaces (sprites, Apache-2.0), VladTemp27/herdr-orca
// (projects-with-agents cards; usage via its claude-usage.sh, Apache-2.0), Herdr's shipped
// spaces and workspace-chrome mods (Apache-2.0).
//
// Runs: `sh claude-usage.sh` every 5 minutes (your claude CLI's own get_usage request: no
// prompt, no turn), and `sh openrouter-usage.sh` (credits from openrouter.ai, with the key
// from the macOS Keychain, else OpenCode 1.x's auth.json), plus each key's own spend on this Mac and
// on every herdr-core machine (run there with exec({ on })).
// And `sh fal-usage.sh` (fal balance plus this month's spend by model, key from the Keychain's service "fal"),
// and `sh elevenlabs-usage.sh` (ElevenLabs credits this billing period, key from the Keychain's service "elevenlabs").
// Settings (optional): data/ea-settings.json, e.g. { "machineLabels": { "my-server": "Lab" } }.
// "onCall": { "<--agent role>": ["<subagent name>", ...] } lists on-demand subagents under the tab
// running that role, greyed out while idle; a name shows only if <tab cwd>/.claude/agents/<name>.md exists.
// "pinTop": ["<--agent role or tab name>", ...] keeps those agents at the top of their space, whatever their status.
// "startDay": { "minTokens": 150000, "compact": ["planner"] } tunes the footer's "Start the day": idle local Claude
// agents at or over minTokens of context get /compact (roles in "compact", and sessions with no --agent such as a
// master agent and the workspace) or /clear (every other role). Lab agents and busy ones are left alone.
// Machines: `hc machine ls` every 30 s (a login card when one is logged out), a CPU / memory /
// disk line per machine (`top`, `vm_stat`, `df`, every 30 s here and 60 s on each connected machine).
// Roles: remembers what each agent tab runs (`hc get`, kept in data/ea-roles.json) so a tab that
// came back as a plain shell after a restart can be relaunched with one click (`hc send`).
import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { spaces, agents, terminals, machines, run, hc, home, openOverlay, closeOverlay, exec, appHome, theme, props, shared, setShared, window, setAgentOrder, nextCommand, readTextFile, writeTextFile, notify } from "herdr";
import { sprite, NAMES } from "./sprites.js";
import { pace as weekPace, usableMsBetween, WEEK_MS } from "./pace.js";

const DIR = "mods/ea-sidebar";
const ICON = (n) => `${DIR}/${n}.svg`;
const USAGE_EVERY = 5 * 60 * 1000;
// One strong color per stored space color (as pixel-spaces draws them).
const MARK = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };
// One machine's own key spend (OpenRouter /api/v1/key): run there with exec({ on }).
// Key from that machine's Keychain (service openrouter), else ~/.config/openrouter/key (mode 600; for the
// headless lab, whose Keychain is locked to background sessions), else OpenCode 1.x's auth.json. Sent to curl on stdin.
const KEY_SPEND = 'f="${XDG_DATA_HOME:-$HOME/.local/share}/opencode/auth.json"; ' +
  'k=$(security find-generic-password -s openrouter -w 2>/dev/null) || k=; ' +
  '[ -n "$k" ] || { [ -r "$HOME/.config/openrouter/key" ] && k=$(cat "$HOME/.config/openrouter/key"); }; ' +
  '[ -n "$k" ] || k=$(plutil -extract openrouter.key raw -o - "$f" 2>/dev/null) || exit 3; [ -n "$k" ] || exit 3; ' +
  'printf "Authorization: Bearer %s\\n" "$k" | curl -s -f -m 15 -H @- https://openrouter.ai/api/v1/key || exit 1';
const ORDER = ["blocked", "done", "working", "idle"];
// Space avatars: the DiceBear bot (bottts-neutral, seed 4, circuits texture; bot.svg, Bottts by
// Pablo Stanley, free for personal and commercial use) with its background in the space's color,
// then the pixel sprites. Option-click cycles. Picks live in shared("ea.avatars").
const AVATARS = ["bot", ...NAMES];
const BOT_BG = 'fill="#15a594"';
// A space's own bot (bots/<key>.svg, drawn in its own colors), matched by space name.
// Other spaces get bot.svg in their space color.
function ownBot(space) {
  const n = (space.name ?? "").toLowerCase();
  if (n.includes("eascend")) return "eascend";
  if (n.includes("lab")) return "lab";
  return null;
}
// CPU (user + sys), memory in use (active + wired + compressed) and total, data-disk use. macOS.
const HEALTH = "c=$(top -l 2 -n 0 -s 1 | awk -F'[:,%]' '/CPU usage/{u=$2;s=$4} END{printf \"%d\", u+s}'); " +
  "ps=$(sysctl -n hw.pagesize); tot=$(sysctl -n hw.memsize); " +
  "m=$(vm_stat | awk -v ps=$ps -v tot=$tot '/Pages active/{a=$3}/Pages wired down/{w=$4}/occupied by compressor/{c=$5} END{gsub(\"[.]\",\"\",a);gsub(\"[.]\",\"\",w);gsub(\"[.]\",\"\",c);printf \"%.0f %.0f\", (a+w+c)*ps/1073741824, tot/1073741824}'); " +
  "d=$(df -k /System/Volumes/Data 2>/dev/null || df -k /); d=$(printf '%s' \"$d\" | awk 'NR==2{gsub(\"%\",\"\",$5);print $5}'); echo $c $m $d";
const AGENT_PROGRAMS = /(^|\/)(claude|opencode|codex)$/;
const quote = (a) => (/^[\w@%+=:,./-]+$/.test(a) ? a : `'${a.replace(/'/g, "'\\''")}'`);
// A relaunch starts the role fresh: Claude drops a resumed session (--resume/--continue/--session-id)
// and the per-run flags the desktop app adds (--model, --effort, --allowed-tools), so the agent's
// own frontmatter picks the model. Other programs (OpenCode) relaunch exactly as recorded.
const TAKES_VALUE = new Set(["--resume", "-r", "--session-id", "--model", "--effort", "--allowed-tools", "--allowedTools"]);
function freshArgv(argv) {
  if (!/(^|\/)claude$/.test(argv[0] ?? "")) return argv;
  const out = [argv[0]];
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--continue" || a === "-c") continue;
    if (TAKES_VALUE.has(a)) { if (argv[i + 1] && !argv[i + 1].startsWith("-")) i++; continue; }
    if (/^--(resume|session-id|model|effort|allowed-tools|allowedTools)=/.test(a)) continue;
    out.push(a);
  }
  return out;
}
// `effort:` in an agent file is ignored when that agent is the main session (`claude --agent x`):
// the saved modelSettings effort wins (checked Nov 16 with /effort). So when a tab starts an agent,
// read the effort from its file (start folder up to home, then ~/.claude/agents) and pass --effort.
async function withEffort(argv, cwd) {
  if (!/(^|\/)claude$/.test(argv[0] ?? "") || argv.includes("--effort")) return argv;
  const i = argv.indexOf("--agent");
  const name = i >= 0 ? argv[i + 1] : null;
  if (!name || !/^[\w.-]+$/.test(name)) return argv;
  const dirs = [];
  for (let d = cwd ?? ""; d && d.startsWith(home()) && d !== home(); d = d.replace(/\/[^/]+$/, "")) dirs.push(d);
  dirs.push(home());
  for (const d of dirs) {
    const text = await readTextFile(`${d}/.claude/agents/${name}.md`).catch(() => null);
    if (text == null) continue;
    const m = /^---\n([\s\S]*?)\n---/.exec(text)?.[1]?.match(/^effort:\s*([a-z]+)\s*$/m);
    return m ? [...argv, "--effort", m[1]] : argv;
  }
  return argv;
}
// Context tokens of the Claude session running as `pid`: the last assistant turn's input + cache
// tokens, from the tail of its transcript. 0 when a compact boundary comes after that turn (just
// compacted) or the session has no turn yet (just cleared), so a second "Start the day" skips it.
async function sessionTokens(pid) {
  const sess = JSON.parse(await readTextFile(`${home()}/.claude/sessions/${pid}.json`));
  if (!/^[0-9a-zA-Z-]+$/.test(sess.sessionId ?? "")) return null;
  const r = await exec("sh", ["-c", 'for f in "$HOME"/.claude/projects/*/"$1".jsonl; do [ -f "$f" ] && exec tail -c 600000 "$f"; done; exit 1', "ea-sidebar", sess.sessionId]);
  if (r.code !== 0) return 0;
  const lines = r.stdout.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i];
    if (l.includes('"compact_boundary"')) return 0;
    if (!l.includes('"usage"')) continue;
    try {
      const u = JSON.parse(l).message?.usage;
      if (!u) continue;
      const n = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
      if (n > 0) return n;
    } catch {}
  }
  return 0;
}
const GROUP = { blocked: "Needs you", done: "Done", working: "Working", idle: "Idle" };

// Sub-agents. From Lakris2407/herdr-mods agents-plus (a changed copy of Herdr's agents mod,
// Apache-2.0): a terminal an agent started with `hc run` records it as `parent`; its own title is
// its task; a paneless one isn't in agents(), so its status is its raw word (error = blocked, and
// never done: it reports to its parent). Claude's own subagents (the Agent tool) come from the
// parent's transcript via shared("ea.info"), kept by ea-tabs; they are read-only.
const RANK = { blocked: 4, done: 3, working: 2, idle: 1 };
const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}]+/u, "").trim();
function subTitle(k) {
  const prog = k.program?.name;
  const folder = (k.cwd ?? "").split("/").pop();
  let live = clean(k.title);
  if (folder && live.endsWith(` | ${folder}`)) live = live.slice(0, -(folder.length + 3)).trim();
  const telling = live && live !== prog && !/^[~/]|^[A-Za-z]:\\/.test(live) && !live.includes("@") && live.toLowerCase() !== k.program?.key;
  return (telling ? live : null) || k.name || k.labels?.name || k.template || prog || k.address;
}
const kidStatus = (k, listed) => {
  const s = listed.get(k.address) ?? k.status;
  return s === "error" ? "blocked" : s === "done" ? "idle" : s;
};
function tree(all, addr, lead = []) {
  const kids = all.filter((k) => k.parent === addr && k.state === "live");
  return kids.flatMap((k, i) => {
    const last = i === kids.length - 1;
    return [{ t: k, lines: [...lead, last ? "└" : "├"] }, ...tree(all, k.address, [...lead, last ? "" : "│"])];
  });
}
function duration(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

function ago(ms) {
  if (!ms) return "";
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.round(s / 60)}m`;
  return `${Math.round(s / 3600)}h`;
}

// Claude's limits out of the CLI's control_response (as Orca's usage-limits reads it).
function parseUsage(text) {
  for (const line of (text ?? "").split("\n")) {
    let m;
    try { m = JSON.parse(line); } catch { continue; }
    if (m?.type !== "control_response") continue;
    const res = m.response ?? {};
    if (res.subtype !== "success") return { error: String(res.error ?? "no usage") };
    const rl = res.response?.rate_limits ?? {};
    const out = {};
    if (Array.isArray(rl.limits)) {
      for (const l of rl.limits) {
        if (l?.percent == null) continue;
        if (l.kind === "session") out.five = { pct: l.percent, resets: l.resets_at };
        if (l.kind === "weekly_all") out.week = { pct: l.percent, resets: l.resets_at };
      }
    } else {
      if (rl.five_hour?.utilization != null) out.five = { pct: rl.five_hour.utilization, resets: rl.five_hour.resets_at };
      if (rl.seven_day?.utilization != null) out.week = { pct: rl.seven_day.utilization, resets: rl.seven_day.resets_at };
    }
    return out.five || out.week ? out : { error: "no subscription limits" };
  }
  return { error: "no reply from claude" };
}

export default class Sidebar extends View {
  init(_props, cx) {
    if (props()?.subMenu) return;
    this.part = props()?.part ?? "body";
    this.folded = new Set(JSON.parse(localStorage.getItem("folded") ?? "[]"));
    if (this.part === "body") {
      // `herdr-app do ea-sidebar.color=<space name>=<ansiN or #rrggbb>`: a space's sprite color.
      cx.spawn(async (cx) => {
        for (;;) {
          const c = await nextCommand();
          // `herdr-app do ea-sidebar.theme-dump`: the live theme's colors to data/ea-theme.json.
          if (c === "theme-dump") {
            const path = `${appHome()}/data/ea-theme.json`;
            const old = await readTextFile(path).catch(() => null);
            await writeTextFile(path, JSON.stringify(theme(), null, 2), old).catch(() => null);
            continue;
          }
          // `herdr-app do ea-sidebar.relaunch` and `ea-sidebar.login=<machine>` (from ea-jump).
          if (c === "relaunch") { this.relaunch(this.bare(), cx); continue; }
          // `herdr-app do ea-sidebar.restart-all` (the footer's "Restart all agents"): update Claude, then restart every local space.
          if (c === "restart-all") { this.restartAll(cx); continue; }
          // `herdr-app do ea-sidebar.start-day` (the footer's "Start the day"): compact or clear big idle agents.
          if (c === "start-day") { this.startDay(cx); continue; }
          // `herdr-app do ea-sidebar.refresh-usage`: same as clicking the Usage "ago" link (Claude, OpenRouter, fal, ElevenLabs).
          if (c === "refresh-usage") { this.fetchUsage(cx); continue; }
          if (c.startsWith("login=")) { this.login(c.slice(6)); continue; }
          // `herdr-app do ea-sidebar.restart=<space name or id>`: same as the space's restart button.
          if (c.startsWith("restart=")) {
            const sp = spaces().find((x) => x.name === c.slice(8) || x.id === c.slice(8));
            if (sp) this.restartSpace(sp, cx);
            continue;
          }
          // `herdr-app do ea-sidebar.roles-dump`: what the relaunch card knows, to data/ea-roles-debug.json.
          if (c === "roles-dump") {
            const path = `${appHome()}/data/ea-roles-debug.json`;
            const old = await readTextFile(path).catch(() => null);
            const dump = { roles: this.roles, error: this.rolesError ?? null,
              terminals: terminals().map((k) => ({ address: k.address, where: k.labels?.where, fg: k.foreground?.argv })) };
            await writeTextFile(path, JSON.stringify(dump, null, 2), old).catch(() => null);
            continue;
          }
          const m = /^color=(.+)=(ansi\d+|#[0-9a-fA-F]{6})$/.exec(c);
          const s = m && spaces().find((x) => x.name === m[1] || x.id === m[1]);
          if (s) setShared("space.colors", { ...(shared("space.colors") ?? {}), [s.id]: m[2] });
          cx.notify();
        }
      });
      this.roles = null;
        this.fetchMachines(cx);
      this.fetchHealth(cx, null);
      this.learnRoles(cx);
      this.learnOnCall(cx);
      cx.timer.every(30 * 1000, (cx) => {
        if (!window()?.active) return;
        this.fetchMachines(cx);
        this.fetchHealth(cx, null);
        for (const [m, state] of Object.entries(shared("ea.machines") ?? {}))
          if (state === "connected" && Date.now() - (shared("ea.health")?.[m]?.at ?? 0) > 55000) this.fetchHealth(cx, m);
        this.learnRoles(cx);
        this.learnOnCall(cx);
      });
      this.fetchUsage(cx);
      cx.timer.every(60 * 1000, (cx) => {
        const u = shared("ea.usage");
        if (window()?.active && (!u?.at || Date.now() - u.at > USAGE_EVERY)) this.fetchUsage(cx);
        cx.notify();
      });
    }
  }

  fetchUsage(cx) {
    if (this.fetching) return;
    this.fetching = true;
    cx.spawn(async (cx) => {
      try {
        const r = await exec("sh", [`${appHome()}/${DIR}/claude-usage.sh`]);
        const u = r.code === 127 ? { error: "claude CLI not found" } : parseUsage(r.stdout);
        setShared("ea.usage", { ...u, at: Date.now() });
        setShared("ea.openrouter", await this.openRouter());
        setShared("ea.fal", await this.fal());
        setShared("ea.eleven", await this.eleven());
      } catch (e) {
        setShared("ea.usage", { error: String(e), at: Date.now() });
      } finally { this.fetching = false; cx.notify(); }
    });
  }

  fetchMachines(cx) {
    cx.spawn(async (cx) => {
      const r = await hc(["machine", "ls", "--json"]).catch(() => null);
      if (r?.code !== 0) return;
      const states = Object.fromEntries((JSON.parse(r.stdout).machines ?? []).map((m) => [m.name, m.state]));
      if (JSON.stringify(states) !== JSON.stringify(shared("ea.machines") ?? {})) setShared("ea.machines", states);
      cx.notify();
    });
  }

  fetchHealth(cx, on) {
    const key = on ?? "here";
    this.healthBusy ??= new Set();
    if (this.healthBusy.has(key)) return;
    this.healthBusy.add(key);
    cx.spawn(async (cx) => {
      try {
        const r = await exec("sh", ["-c", HEALTH], { on, timeout: 20000 });
        const [cpu, used, total, disk] = r.stdout.trim().split(/\s+/).map(Number);
        if (r.code === 0 && [cpu, used, total, disk].every((n) => Number.isFinite(n))) {
          setShared("ea.health", { ...(shared("ea.health") ?? {}), [key]: { cpu, used, total, disk, at: Date.now() } });
        }
      } catch {} finally { this.healthBusy.delete(key); cx.notify(); }
    });
  }

  // What each agent tab runs, keyed by "space / tab", so it survives a restart.
  learnRoles(cx) {
    if (this.rolesBusy) return;
    this.rolesBusy = true;
    cx.spawn(async (cx) => {
      try {
        const path = `${appHome()}/data/ea-roles.json`;
        if (!this.roles) {
          const text = await readTextFile(path).catch(() => null);
          this.rolesText = text;
          try { this.roles = text ? JSON.parse(text) : {}; } catch { this.roles = {}; }
        }
        let changed = false;
        for (const k of terminals()) {
          const where = k.labels?.where, argv = k.foreground?.argv;
          // Sub-agents started with `hc run` share their parent tab's "space / tab" label; learning
          // from them overwrote the tab's own role (a master agent came back as its tester).
          if (k.state !== "live" || k.parent || !where || !Array.isArray(argv) || !AGENT_PROGRAMS.test(argv[0] ?? "")) continue;
          const role = { argv, machine: k.address.includes("/") ? k.address.split("/")[0] : null };
          if (JSON.stringify(this.roles[where]) !== JSON.stringify(role)) { this.roles[where] = role; changed = true; }
        }
        if (changed) {
          const text = JSON.stringify(this.roles, null, 2);
          await writeTextFile(path, text, this.rolesText ?? null);
          this.rolesText = text;
        }
      } catch (e) { this.rolesError = String(e); this.roles = null; } finally { this.rolesBusy = false; cx.notify(); }
    });
  }

  // On-demand subagents per agent tab (settings "onCall"), kept in this.onCall[address].
  learnOnCall(cx) {
    if (this.onCallBusy) return;
    this.onCallBusy = true;
    cx.spawn(async (cx) => {
      try {
        const settings = await this.settings();
        const pins = Array.isArray(settings.pinTop) ? settings.pinTop : [];
        if (JSON.stringify(pins) !== JSON.stringify(this.pinTop ?? [])) { this.pinTop = pins; cx.notify(); }
        const map = settings.onCall ?? {};
        const next = {};
        for (const k of terminals()) {
          if (k.state !== "live" || k.address.includes("/") || !k.cwd) continue;
          const argv = k.foreground?.argv ?? [];
          const i = argv.indexOf("--agent");
          const names = i >= 0 ? map[argv[i + 1]] : null;
          if (!Array.isArray(names)) continue;
          const have = [];
          for (const n of names) {
            if (!/^[\w.-]+$/.test(n)) continue;
            if (await readTextFile(`${k.cwd}/.claude/agents/${n}.md`).catch(() => null)) have.push(n);
          }
          if (have.length) next[k.address] = have;
        }
        if (JSON.stringify(next) !== JSON.stringify(this.onCall ?? {})) { this.onCall = next; cx.notify(); }
      } catch {} finally { this.onCallBusy = false; }
    });
  }

  // Tabs that had an agent and now hold a plain shell.
  bare() {
    if (!this.roles) return [];
    const shell = (k) => { const a = k.foreground?.argv?.[0] ?? ""; return /(^|\/)-?(zsh|bash|sh|fish)$/.test(a); };
    return terminals().filter((k) => k.state === "live" && !k.parent && this.roles[k.labels?.where] && shell(k))
      .map((k) => ({ k, where: k.labels.where, role: this.roles[k.labels.where] }));
  }

  // On another machine `hc send` always wraps the text in <hc from=...> tags, which a bare shell
  // can't parse, and `hc keys` only types unshifted characters (no ~ _ : $, uppercase comes out
  // lowercase). So: `hc put` a script beside the terminal, then type `cd` and
  // `source <its path relative to home>`, which is lowercase letters, digits, - . / only.
  async relaunchRemote(k, line) {
    const local = `${appHome()}/data/ea-relaunch.sh`;
    const old = await readTextFile(local).catch(() => null);
    const cwd = k.foreground?.cwd ?? k.cwd;
    await writeTextFile(local, `${cwd ? `cd ${quote(cwd)}\n` : ""}${line}\n`, old);
    const put = await exec("env", ["-u", "HC_TERMINAL_ID", "hc", "put", "--json", k.address, local]);
    if (put.code !== 0) return put;
    const path = JSON.parse(put.stdout).path ?? "";
    const rel = path.replace(/^\/(Users|home)\/[^/]+\//, "");
    if (rel === path || !/^[a-z0-9./-]+$/.test(rel)) return { code: 1 };
    const keys = (s) => [...s].map((c) => (c === " " ? "space" : c));
    return exec("env", ["-u", "HC_TERMINAL_ID", "hc", "keys", k.address, "--", "ctrl+u", "c", "d", "enter", ...keys(`source ${rel}`), "enter"]);
  }

  relaunch(list, cx) {
    cx.spawn(async (cx) => {
      const failed = [];
      for (const { k, where, role } of list) {
        const fresh = k.address.includes("/") ? freshArgv(role.argv) : await withEffort(freshArgv(role.argv), k.foreground?.cwd ?? k.cwd);
        const line = fresh.map(quote).join(" ");
        const r = k.address.includes("/")
          ? await this.relaunchRemote(k, line).catch(() => ({ code: 1 }))
          : await exec("env", ["-u", "HC_TERMINAL_ID", "hc", "send", k.address, line]).catch(() => ({ code: 1 }));
        if (r.code !== 0) failed.push(where);
      }
      if (failed.length) notify({ title: "Some agents didn't relaunch", body: failed.join(", "), level: "warning" });
      cx.notify();
    });
  }

  // Restart every agent in a space on this computer, sub-agents included: quit it and start it
  // again on the same conversation (Claude: --resume <its session id from
  // ~/.claude/sessions/<pid>.json>), so a Claude update or a settings change takes effect.
  // Agents that are working or waiting on you are left alone. The tab survives the quit: tabs run
  // their program inside a shell, and `hc keep` turns a kept terminal into a shell otherwise.
  restartSpace(space, cx) {
    if (space.machine || this.restarting?.has(space.id)) return;
    (this.restarting ??= new Set()).add(space.id);
    cx.notify();
    cx.spawn(async (cx) => {
      let r = { failed: [], skipped: [] };
      try { r = await this.restartIn(space); }
      finally {
        this.restarting.delete(space.id);
        if (r.failed.length) notify({ title: `Some ${space.name} agents didn't restart`, body: r.failed.join(", "), level: "warning" });
        else notify({ title: `${space.name} agents restarted`, body: r.skipped.length ? `Left alone (busy): ${r.skipped.join(", ")}` : "All on their last conversation." });
        cx.notify();
      }
    });
  }

  // The local agents of a space (tabs plus their `hc run` sub-agents), restarted; busy ones skipped.
  async restartIn(space) {
    const failed = [], skipped = [];
    // From terminals(), not agents(): an agent that hasn't reported in yet (stuck on a startup
    // prompt) is missing from agents() but still has to be restartable.
    const st = (k) => (typeof k.status === "string" ? k.status : k.status?.state);
    const tabs = terminals().filter((k) => k.state === "live" && !k.parent && !k.address.includes("/") && k.labels?.["herdr.space"] === space.id)
      .map((k) => ({ address: k.address, tab_name: k.labels?.where?.split(" / ").pop() ?? k.address, status: st(k) }));
    const ids = new Set(tabs.map((a) => a.address));
    // Sub-agents (`hc run` under a tab's agent) have no pane, so agents() leaves them out.
    const subs = terminals().filter((k) => k.state === "live" && k.parent && ids.has(k.parent))
      .map((k) => ({ address: k.address, tab_name: k.name ?? k.address, status: st(k) }));
    const mine = [...tabs, ...subs];
    const busy = (a) => a.status === "working" || a.status === "blocked";
    for (const a of mine.filter(busy)) skipped.push(a.tab_name ?? a.address);
    await Promise.all(mine.filter((a) => !busy(a)).map(async (a) => {
      const ok = await this.restartOne(a.address).catch(() => false);
      if (!ok) failed.push(a.tab_name ?? a.address);
    }));
    return { failed, skipped };
  }

  // Footer "Restart all agents": for "Auto-update failed" and other Claude updates. Runs
  // `claude update` once (3 min cap), then restarts every local space's idle agents on their
  // same conversation, so they all pick up the new version. Lab spaces are left alone.
  restartAll(cx) {
    if (shared("ea.restartAll")) return;
    const phase = (p) => setShared("ea.restartAll", p ? { phase: p, at: Date.now() } : null);
    phase("update");
    cx.spawn(async (cx) => {
      const ver = async () => ((await exec("claude", ["--version"]).catch(() => null))?.stdout ?? "").trim().split(" ")[0] || "?";
      const failed = [], skipped = [];
      let before = "?", after = "?", upd = null;
      try {
        before = await ver();
        // perl's alarm is the timeout: a stuck update can't hold the restart forever.
        upd = await exec("perl", ["-e", "alarm 180; exec @ARGV", "claude", "update"]).catch(() => null);
        after = await ver();
        phase("restart");
        for (const sp of spaces().filter((x) => !x.machine)) {
          if (this.restarting?.has(sp.id)) continue;
          (this.restarting ??= new Set()).add(sp.id);
          cx.notify();
          try {
            const r = await this.restartIn(sp);
            failed.push(...r.failed.map((n) => `${sp.name}/${n}`));
            skipped.push(...r.skipped.map((n) => `${sp.name}/${n}`));
          } finally { this.restarting.delete(sp.id); }
        }
      } finally {
        phase(null);
        const updLine = !upd || upd.code !== 0
          ? `claude update failed (${((upd?.stderr || upd?.stdout || "no output").trim().split("\n").pop() ?? "").slice(0, 120)}). Run claude doctor in a tab.`
          : before !== after ? `Claude ${before} → ${after}.` : `Claude ${after}, already current.`;
        const busyLine = skipped.length ? ` Left alone (busy): ${skipped.join(", ")}.` : "";
        if (failed.length) notify({ title: "Some agents didn't restart", body: `${updLine} Failed: ${failed.join(", ")}.${busyLine}`, level: "warning" });
        else notify({ title: "All agents restarted", body: `${updLine}${busyLine}`, level: upd?.code === 0 ? "info" : "warning" });
        cx.notify();
      }
    });
  }

  // Footer "Start the day". For each idle local Claude agent (tabs and their `hc run` sub-agents) whose
  // context is at or over startDay.minTokens: /compact for planners and plain sessions (they keep a
  // summary of their thread), /clear for every other role (its state lives in files, the planner and git).
  // Sent with `hc send`, checked Nov 22: both run like typed commands. Status is re-read right
  // before each send, so an agent that started working in the meantime is skipped.
  startDay(cx) {
    if (shared("ea.startDay")) return;
    setShared("ea.startDay", { at: Date.now() });
    cx.spawn(async (cx) => {
      const r = { compacted: [], cleared: [], busy: [], failed: [] };
      try {
        const conf = (await this.settings()).startDay ?? {};
        const min = Number.isFinite(conf.minTokens) ? conf.minTokens : 150000;
        const keepRoles = Array.isArray(conf.compact) ? conf.compact : ["planner"];
        for (const a of this.startDayTargets()) {
          const tokens = await sessionTokens(a.pid).catch(() => null);
          if (tokens == null || tokens < min) continue;
          const fresh = await exec("env", ["-u", "HC_TERMINAL_ID", "hc", "get", "--json", a.address]).catch(() => null);
          let st = null;
          try { const k = JSON.parse(fresh?.stdout ?? "{}"); st = typeof k.status === "string" ? k.status : k.status?.state; } catch {}
          if (st === "working" || st === "blocked") { r.busy.push(a.name); continue; }
          const keep = a.role == null || keepRoles.includes(a.role);
          const sent = await exec("env", ["-u", "HC_TERMINAL_ID", "hc", "send", a.address, keep ? "/compact" : "/clear"]).catch(() => null);
          if (sent?.code !== 0) r.failed.push(a.name);
          else (keep ? r.compacted : r.cleared).push(a.name);
        }
      } finally {
        setShared("ea.startDay", null);
        const parts = [];
        if (r.compacted.length) parts.push(`Compacted ${r.compacted.length}: ${r.compacted.join(", ")}.`);
        if (r.cleared.length) parts.push(`Cleared ${r.cleared.length}: ${r.cleared.join(", ")}.`);
        if (r.busy.length) parts.push(`Left alone (busy): ${r.busy.join(", ")}.`);
        if (r.failed.length) parts.push(`Failed: ${r.failed.join(", ")}.`);
        notify({ title: r.failed.length ? "Start the day: some agents failed" : "Start the day",
          body: parts.join(" ") || "Every agent is already small. Nothing to do.", level: r.failed.length ? "warning" : "info" });
        cx.notify();
      }
    });
  }

  // Local Claude agents for "Start the day": tabs in local spaces plus their `hc run` sub-agents.
  startDayTargets() {
    const local = new Set(spaces().filter((x) => !x.machine).map((x) => x.id));
    const live = terminals().filter((k) => k.state === "live" && !k.address.includes("/"));
    const tabs = live.filter((k) => !k.parent && local.has(k.labels?.["herdr.space"]));
    const ids = new Set(tabs.map((k) => k.address));
    return [...tabs, ...live.filter((k) => k.parent && ids.has(k.parent))]
      .filter((k) => /(^|\/)claude$/.test(k.foreground?.argv?.[0] ?? "") && k.foreground?.pid)
      .map((k) => {
        const argv = k.foreground.argv, i = argv.indexOf("--agent");
        const tab = k.labels?.where ?? k.address;
        return { address: k.address, pid: k.foreground.pid, role: i >= 0 ? argv[i + 1] ?? null : null,
          name: k.parent ? `${tab.split(" / ")[0]}/${k.name ?? k.address}` : tab.replace(" / ", "/") };
      });
  }

  async restartOne(address) {
    const hcx = (args) => exec("env", ["-u", "HC_TERMINAL_ID", "hc", ...args]);
    const get = async () => { const r = await hcx(["get", "--json", address]); return r.code === 0 ? JSON.parse(r.stdout) : null; };
    const k = await get();
    const fg = k?.foreground;
    if (!fg?.pid || !AGENT_PROGRAMS.test(fg.argv?.[0] ?? "")) return true; // nothing running to restart
    let argv = fg.argv;
    if (/(^|\/)claude$/.test(argv[0])) {
      const sess = await readTextFile(`${home()}/.claude/sessions/${fg.pid}.json`).catch(() => null);
      let id = null;
      try { id = JSON.parse(sess ?? "{}").sessionId ?? null; } catch {}
      argv = freshArgv(argv);
      if (id && /^[0-9a-zA-Z-]+$/.test(id)) argv = [...argv, "--resume", id];
    }
    const cwd = fg.cwd ?? k.cwd;
    argv = await withEffort(argv, cwd);
    // A sub-agent runs its program with no shell around it, so quitting ends the terminal:
    // remove it and start it again under the same parent, name and folder.
    if (k.parent && !/(^|\/)-?(zsh|bash|sh|fish)$/.test(k.argv?.[0] ?? "")) {
      await exec("kill", [String(fg.pid)]);
      let gone = false;
      for (let i = 0; i < 40 && !gone; i++) {
        await exec("sleep", ["0.5"]);
        gone = (await get())?.state !== "live";
        if (i === 20 && !gone) await exec("kill", ["-9", String(fg.pid)]);
      }
      if (!gone) return false;
      await hcx(["rm", address]);
      const run = ["run", "--bg", "--keep", "--no-notify", "--parent", k.parent, ...(cwd ? ["--cwd", cwd] : []), ...(k.name ? ["--name", k.name] : []), "--", ...argv];
      return (await hcx(run)).code === 0;
    }
    const shell = (x) => /(^|\/)-?(zsh|bash|sh|fish)$/.test(x?.foreground?.argv?.[0] ?? "");
    await hcx(["keep", address]);
    await exec("kill", [String(fg.pid)]);
    let now = null;
    for (let i = 0; i < 40; i++) {
      await exec("sleep", ["0.5"]);
      now = await get();
      if (shell(now)) break;
      if (i === 20) await exec("kill", ["-9", String(fg.pid)]); // still up after 10 s
    }
    if (!shell(now)) return false;
    const line = `${cwd ? `cd ${quote(cwd)} && ` : ""}${argv.map(quote).join(" ")}`;
    return (await hcx(["send", address, line])).code === 0;
  }

  login(machine) {
    const local = spaces().filter((s) => !s.machine);
    const space = local.find((s) => s.active) ?? local[0];
    run("tab.new", { name: `${machine} login`, space: space?.id, folder: home(), argv: ["hc", "machine", "login", machine] });
  }

  healthText(key) {
    const h = shared("ea.health")?.[key];
    if (!h || Date.now() - h.at > 5 * 60 * 1000) return "";
    return `CPU ${h.cpu}% · ${h.used}/${h.total} GB · disk ${h.disk}%`;
  }

  notice(id, tone, title, body, label, action, t) {
    return v_flex().id(id).flex_none().p(9).gap(7).rounded(8).border(1).border_color(tone + "88").bg(tone + "18")
      .child(div().text_size(12).font_semibold().text_color(t.foreground).child(title))
      .child(div().whitespace_normal().line_height(1.35).text_size(11.5).text_color(t.muted).child(body))
      .child(h_flex().child(div().id(`${id}-go`).px(10).py(5).rounded(6).cursor_pointer().bg(tone).text_size(12).font_semibold()
        .text_color("#ffffff").hover((s) => s.bg(t.foreground).text_color(t.background)).on_click(action).child(label)));
  }

  async openRouter() {
    try {
      const r = await exec("sh", [`${appHome()}/${DIR}/openrouter-usage.sh`]);
      if (r.code === 3) return { missing: true, at: Date.now() };
      if (r.code !== 0) return { error: "couldn't reach OpenRouter", at: Date.now() };
      const d = JSON.parse(r.stdout).data ?? {};
      const total = Number(d.total_credits ?? 0), used = Number(d.total_usage ?? 0);
      const split = {};
      const settings = await this.settings();
      const label = (m) => settings.machineLabels?.[m] ?? m;
      split.Mac = await this.keySpend(null);
      for (const m of Object.keys(shared("ea.machines") ?? {})) split[label(m)] = await this.keySpend(m);
      return { total, used, left: total - used, split, at: Date.now() };
    } catch (e) { return { error: String(e), at: Date.now() }; }
  }

  // fal: balance left, and this month's spend split by model (top two, then "other").
  async fal() {
    try {
      const r = await exec("sh", [`${appHome()}/${DIR}/fal-usage.sh`]);
      if (r.code === 3) return { missing: true, at: Date.now() };
      if (r.code !== 0) return { error: "couldn't reach fal", at: Date.now() };
      const d = JSON.parse(r.stdout);
      const left = Number(d.billing?.credits?.current_balance ?? NaN);
      if (!Number.isFinite(left)) return { error: "no balance in fal's reply", at: Date.now() };
      let month = null, models = null;
      if (Array.isArray(d.usage?.summary)) {
        const by = {};
        for (const x of d.usage.summary) {
          const name = String(x.endpoint_id ?? "?").split("/").filter((p) => p !== "fal-ai").slice(0, 1)[0] ?? "?";
          by[name] = (by[name] ?? 0) + Number(x.cost_total ?? x.cost ?? 0);
        }
        month = Object.values(by).reduce((a, b) => a + b, 0);
        models = Object.entries(by).sort((a, b) => b[1] - a[1]);
      }
      return { left, month, models, at: Date.now() };
    } catch (e) { return { error: String(e), at: Date.now() }; }
  }

  // ElevenLabs: credits used and left this billing period, reset date, and any usage-based overage.
  async eleven() {
    try {
      const r = await exec("sh", [`${appHome()}/${DIR}/elevenlabs-usage.sh`]);
      if (r.code === 3) return { missing: true, at: Date.now() };
      if (r.code !== 0) return { error: "couldn't reach ElevenLabs", at: Date.now() };
      const d = JSON.parse(r.stdout);
      const used = Number(d.character_count ?? NaN), limit = Number(d.character_limit ?? NaN);
      if (!Number.isFinite(used) || !Number.isFinite(limit)) return { error: "no credits in ElevenLabs' reply", at: Date.now() };
      const reset = d.next_character_count_reset_unix ? d.next_character_count_reset_unix * 1000 : null;
      const over = Number(d.current_overage?.amount ?? 0);
      return { used, limit, left: Math.max(0, limit - used), reset, tier: d.tier ?? null, over, at: Date.now() };
    } catch (e) { return { error: String(e), at: Date.now() }; }
  }

  async settings() {
    const text = await readTextFile(`${appHome()}/data/ea-settings.json`).catch(() => null);
    try { return text ? JSON.parse(text) : {}; } catch { return {}; }
  }

  async keySpend(on) {
    try {
      const r = await exec("sh", ["-c", KEY_SPEND], { on });
      if (r.code === 3) return { missing: true };
      if (r.code !== 0) return { error: true };
      return { usage: Number(JSON.parse(r.stdout).data?.usage ?? 0) };
    } catch { return { error: true }; }
  }

  head(t) {
    const mac = window()?.platform === "macos" && !window()?.fullscreen;
    return h_flex().size_full().bg(t.chrome).pl(mac ? 80 : 14).pr(10).gap(9).items_center()
      .child(h_flex().size(24).flex_none().rounded(6).items_center().justify_center().bg("#09afb920").child(image(`${DIR}/logo.svg`).size(16)))
      .child(v_flex().flex_1().min_w(0)
        .child(div().text_size(13.5).font_semibold().text_color(t.foreground).truncate().child("eascend Agents"))
        .child(div().text_size(10.5).text_color(t.dim).child("Herdr")))
      .child(this.button("search", svg(ICON("search")).size(14), () => run("mod.open", { name: "picker" }), t));
  }

  // ↻ in a space's header. First click asks ("Restart 7?"), a second click within 5 s restarts.
  restartButton(s, n, t) {
    const busy = this.restarting?.has(s.id);
    const asking = this.asking?.id === s.id && Date.now() < this.asking.until;
    const el = h_flex().id(`restart-${s.id}`).h(20).px(asking ? 6 : 3).gap(4).flex_none().items_center().rounded(5).text_size(10.5)
      .text_color(asking ? t.foreground : t.dim).when(asking, (e) => e.bg(t.working + "33"))
      .hover((st) => st.bg(t.border).text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation());
    if (busy) return el.child(svg(ICON("spinner")).size(11).spin(900)).child("Restarting");
    return el.on_click((_e, cx) => {
      if (asking) { this.asking = null; this.restartSpace(s, cx); return; }
      this.asking = { id: s.id, until: Date.now() + 5000 };
      cx.spawn(async (cx) => { await exec("sleep", ["5.1"]); cx.notify(); });
      cx.notify();
    })
      .child(svg(ICON("restart")).size(11))
      .when(asking, (e) => e.child(`Restart ${n} agent${n > 1 ? "s" : ""}?`));
  }

  button(id, label, action, t) {
    return div().id(id).size(24).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.muted)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(action).child(label);
  }

  foot(t) {
    const row = (id, icon, label, action) => h_flex().id(id).h(26).px(8).gap(9).items_center().rounded(7)
      .text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
      .on_click(action).child(svg(ICON(icon)).size(13)).child(label);
    return v_flex().size_full().bg(t.chrome).border_t(1).border_color(t.border).px(8).pt(4).text_size(12.5)
      .child(this.startDayRow(t))
      .child(this.restartAllRow(t))
      .child(row("settings", "settings", "Settings", () => run("app.settings")))
      .child(row("machine", "plus", "Add machine", () => run("mod.open", { name: "machine-add" })));
  }

  // Footer row "Start the day". First click asks, a second click within 5 s runs startDay (in the
  // body part, through `herdr-app do`, like restartAll; progress comes back through shared ea.startDay).
  startDayRow(t) {
    const job = shared("ea.startDay");
    const asking = this.askingDay && Date.now() < this.askingDay;
    const el = h_flex().id("start-day").h(26).px(8).gap(9).items_center().rounded(7)
      .text_color(asking ? t.foreground : t.muted).when(asking, (e) => e.bg(t.working + "33"))
      .hover((s) => s.bg(t.hover).text_color(t.foreground)).cursor_pointer();
    if (job) return el.child(svg(ICON("spinner")).size(13).spin(900)).child("Compacting agents…");
    return el.on_click((_e, cx) => {
      if (asking) { this.askingDay = 0; exec("herdr-app", ["do", "ea-sidebar.start-day"]); return; }
      this.askingDay = Date.now() + 5000;
      cx.spawn(async (cx) => { await exec("sleep", ["5.1"]); cx.notify(); });
      cx.notify();
    })
      .child(svg(ICON("sun")).size(13))
      .child(asking ? "Compact or clear big idle agents?" : "Start the day");
  }

  // Footer row. First click asks with the count, a second click within 5 s runs restartAll (in
  // the body part, which owns the restart state; progress comes back through shared ea.restartAll).
  restartAllRow(t) {
    const job = shared("ea.restartAll");
    const asking = this.askingAll && Date.now() < this.askingAll;
    const n = terminals().filter((k) => k.state === "live" && !k.address.includes("/") && AGENT_PROGRAMS.test(k.foreground?.argv?.[0] ?? "")
      && spaces().some((s) => !s.machine && s.id === k.labels?.["herdr.space"])).length;
    const el = h_flex().id("restart-all").h(26).px(8).gap(9).items_center().rounded(7)
      .text_color(asking ? t.foreground : t.muted).when(asking, (e) => e.bg(t.working + "33"))
      .hover((s) => s.bg(t.hover).text_color(t.foreground)).cursor_pointer();
    if (job) return el.child(svg(ICON("spinner")).size(13).spin(900))
      .child(job.phase === "update" ? "Updating Claude…" : "Restarting agents…");
    return el.on_click((_e, cx) => {
      if (asking) { this.askingAll = 0; exec("herdr-app", ["do", "ea-sidebar.restart-all"]); return; }
      this.askingAll = Date.now() + 5000;
      cx.spawn(async (cx) => { await exec("sleep", ["5.1"]); cx.notify(); });
      cx.notify();
    })
      .child(svg(ICON("restart")).size(13))
      .child(asking ? `Update and restart ${n} agent${n === 1 ? "" : "s"}?` : "Restart all agents");
  }

  bar(pct, t) {
    const p = Math.max(0, Math.min(100, Math.round(pct)));
    const color = p >= 90 ? t.blocked : p >= 70 ? t.working : t.accent;
    return v_flex().flex_1().gap(3)
      .child(div().h(4).rounded(2).bg(t.border).child(div().h(4).rounded(2).w(`${Math.max(3, p)}%`).bg(color)));
  }

  usage(t) {
    const u = shared("ea.usage");
    const cell = (label, w) => v_flex().flex_1().min_w(0).gap(4)
      .child(this.bar(w?.pct ?? 0, t))
      .child(div().text_size(11).text_color(t.muted).child(w ? `${label} ${Math.round(w.pct)}%` : `${label} …`));
    return v_flex().w_full().min_w(0).overflow_hidden().px(14).pt(8).pb(10).gap(7).border_b(1).border_color(t.border)
      .child(h_flex().items_center().text_size(11).text_color(t.dim).child(div().flex_1().child("Usage"))
        .child(div().id("usage-refresh").cursor_pointer().hover((s) => s.text_color(t.foreground))
          .on_click((_e, cx) => this.fetchUsage(cx)).child(u?.at ? `${ago(u.at)} ago` : "…")))
      .child(h_flex().w_full().min_w(0).gap(10).items_center().text_size(12.5)
        .child(h_flex().w(96).flex_none().gap(6).items_center().text_color(t.foreground)
          .child(svg("icons/claude.svg").size(13).flex_none().text_color("#d97757")).child("Claude"))
        .when(Boolean(u?.error), (el) => el.child(div().flex_1().truncate().text_size(11).text_color(t.dim).child(u.error)))
        .when(!u?.error, (el) => el.child(cell("5h", u?.five)).child(cell("7d", u?.week))))
      .child(this.rule(t))
      .child(h_flex().w_full().min_w(0).gap(10).items_center().text_size(12.5)
        .child(h_flex().w(96).flex_none().gap(6).items_center().text_color(t.foreground)
          .child(h_flex().size(13).flex_none().items_center().justify_center().child(svg(`${DIR}/openrouter.svg`).w(14).h(10).text_color("#c8ff00"))).child("OpenRouter"))
        .child(this.orCell(t)))
      .child(this.rule(t))
      .child(h_flex().w_full().min_w(0).gap(10).items_center().text_size(12.5)
        .child(h_flex().w(96).flex_none().gap(6).items_center().text_color(t.foreground)
          .child(svg(`${DIR}/fal.svg`).size(13).flex_none().text_color("#ec0648")).child("fal"))
        .child(this.falCell(t)))
      .child(this.rule(t))
      .child(h_flex().w_full().min_w(0).gap(10).items_center().text_size(12.5)
        .child(h_flex().w(96).flex_none().gap(6).items_center().text_color(t.foreground)
          .child(svg(`${DIR}/elevenlabs.svg`).size(13).flex_none().text_color(t.foreground)).child("ElevenLabs"))
        .child(this.elCell(t)));
  }

  // Thin centered line between the usage rows.
  rule(t) {
    return h_flex().w_full().justify_center().py(2).child(div().h(1).w("70%").bg(t.border));
  }

  // Bar = this month's spend against (spend + balance left), so it fills as the month eats the balance.
  falCell(t) {
    const f = shared("ea.fal");
    if (!f) return div().flex_1().text_size(11).text_color(t.dim).child("…");
    if (f.missing) return div().flex_1().text_size(11).text_color(t.dim).child("no key (Keychain service fal)");
    if (f.error) return div().flex_1().truncate().text_size(11).text_color(t.dim).child(f.error);
    const money = (v) => (v < 0.005 ? "$0" : "$" + v.toFixed(2));
    const pct = f.month != null && f.month + f.left > 0 ? (f.month / (f.month + f.left)) * 100 : 0;
    const top = f.models ? f.models.slice(0, 2).map(([n, v]) => `${n} ${money(v)}`) : [];
    const rest = f.models ? f.models.slice(2).reduce((a, [, v]) => a + v, 0) : 0;
    if (rest >= 0.01) top.push(`other ${money(rest)}`);
    const head = `$${f.left.toFixed(2)} left` + (f.month == null ? "" : ` · ${money(f.month)} this month`);
    const line = f.month == null ? "spend needs a BILLING key" : top.join(" · ");
    return v_flex().flex_1().min_w(0).gap(4).child(this.bar(pct, t))
      .child(div().text_size(11).text_color(f.left < 1 ? t.blocked : t.muted).child(head))
      .when(Boolean(line), (el) => el.child(div().text_size(10.5).text_color(t.dim).w_full().min_w(0).truncate().child(line)));
  }

  // Bar = credits used against this period's limit. "1.2M" style counts.
  elCell(t) {
    const e = shared("ea.eleven");
    if (!e) return div().flex_1().text_size(11).text_color(t.dim).child("…");
    if (e.missing) return div().flex_1().text_size(11).text_color(t.dim).child("no key (Keychain service elevenlabs)");
    if (e.error) return div().flex_1().truncate().text_size(11).text_color(t.dim).child(e.error);
    const n = (v) => (v >= 1e6 ? (v / 1e6).toFixed(v >= 1e7 ? 0 : 1) + "M" : v >= 1e3 ? Math.round(v / 1e3) + "k" : String(v));
    const pct = e.limit > 0 ? (e.used / e.limit) * 100 : 100;
    const parts = [];
    if (e.tier) parts.push(e.tier.replace(/_/g, " "));
    if (e.reset) { const d = new Date(e.reset); parts.push(`resets ${"Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")[d.getMonth()]} ${d.getDate()}`); }
    if (e.over >= 0.01) parts.push(`overage $${e.over.toFixed(2)}`);
    return v_flex().flex_1().min_w(0).gap(4).child(this.bar(pct, t))
      .child(div().text_size(11).text_color(e.left < e.limit * 0.05 ? t.blocked : t.muted).child(`${n(e.left)} left of ${n(e.limit)} credits`))
      .when(parts.length > 0, (el) => el.child(div().text_size(10.5).text_color(t.dim).w_full().min_w(0).truncate().child(parts.join(" · "))));
  }

  orCell(t) {
    const o = shared("ea.openrouter");
    if (!o) return div().flex_1().text_size(11).text_color(t.dim).child("…");
    if (o.missing) return div().flex_1().text_size(11).text_color(t.dim).child("no key (OpenCode or Keychain)");
    if (o.error) return div().flex_1().truncate().text_size(11).text_color(t.dim).child(o.error);
    const pct = o.total > 0 ? (o.used / o.total) * 100 : 100;
    return v_flex().flex_1().min_w(0).gap(4).child(this.bar(pct, t))
      .child(div().text_size(11).text_color(o.left < 1 ? t.blocked : t.muted).child(`$${o.left.toFixed(2)} left of $${o.total.toFixed(0)}`))
      .when(Boolean(o.split), (el) => el.child(div().text_size(10.5).text_color(t.dim).w_full().min_w(0).truncate().child(this.splitText(o))));
  }

  // "Mac $0.00 · lab $0.00 · other $30.20 spent": other = the account's spend no listed key explains.
  splitText(o) {
    const money = (v) => (v < 0.005 ? "$0" : "$" + v.toFixed(2));
    const parts = Object.entries(o.split).map(([n, k]) => [n, k.usage != null ? money(k.usage) : k.missing ? "no key" : "away"]);
    const known = Object.values(o.split).every((k) => k.usage != null);
    if (known) {
      const other = o.used - Object.values(o.split).reduce((sum, k) => sum + k.usage, 0);
      if (other >= 0.01) parts.push(["Other", money(other)]);
    }
    return parts.map(([n, v]) => `${n} ${v}`).join(" · ");
  }

  // An `hc run` sub-agent's right-click menu (Lakris's): peek, open as tab, stop (asks first unless idle).
  subMenu(t) {
    const all = terminals();
    const k = all.find((x) => x.address === props().subMenu);
    const close = () => closeOverlay(props().overlay);
    if (!k) return div().size_full().bg(t.popover);
    const st = kidStatus(k, new Map(agents().map((a) => [a.address, a.status])));
    const kids = tree(all, k.address).length;
    const stop = () => {
      close();
      if (st === "idle") return run("terminal.kill", { terminal: k.address });
      const also = kids ? ` Its ${kids} sub-agent${kids > 1 ? "s" : ""} stop too.` : "";
      openOverlay({ mod: "confirm", kind: "dialog", width: 400, height: 170, props: {
        title: "Stop this agent?",
        detail: `"${subTitle(k)}" is ${st === "blocked" ? "waiting for you" : "still working"}. Its terminal closes and its work stops.${also}`,
        command: { name: "terminal.kill", args: { terminal: k.address } },
      } });
    };
    const items = [
      ["Peek", "search", () => { close(); run("terminal.peek", { terminal: k.address }); }],
      ["Open as tab", "panel-right", () => { close(); run("terminal.keep", { terminal: k.address }); }],
      [kids ? "Stop with its sub-agents" : "Stop", "x", stop, true],
    ];
    return v_flex().w_full().p(5).bg(t.popover).text_size(12.8)
      .child(div().px(8).pt(4).pb(6).text_size(11).text_color(t.dim).truncate().child(subTitle(k)))
      .children(items.map(([label, glyph, act, danger]) => h_flex().id(`sub-menu-${glyph}`).h(31).px(8).gap(9).rounded(7).items_center()
        .text_color(danger ? t.blocked : t.foreground).hover((el) => el.bg(t.hover)).on_click(act)
        .child(svg(ICON(glyph)).size(14).flex_none().text_color(danger ? t.blocked : t.muted))
        .child(div().flex_1().child(label))));
  }

  // The parent's sub-agents as rows: `hc run` terminals (with their own sub-agents), then Claude's own.
  subRows(a, all, listed, info, t) {
    const hc = tree(all, a.address);
    const cc = (info?.subs ?? []).map((c) => ({ c }));
    // On-call subagents not running right now (a running one already shows as Claude's own row).
    const busy = new Set(cc.filter(({ c }) => !c.end).map(({ c }) => c.kind));
    const oncall = (this.onCall?.[a.address] ?? []).filter((n) => !busy.has(n));
    const tops = hc.filter((n) => n.lines.length === 1).length + cc.length + oncall.length;
    let top = 0;
    const lineText = (lines) => lines.map((l) => (l === "└" ? "└─" : l === "├" ? "├─" : l === "│" ? "│ " : "  ")).join("");
    const dot = (st) => (st === "working"
      ? svg(ICON("spinner")).size(10).flex_none().text_color(t.working).spin(900)
      : div().size(6).flex_none().rounded(3).when(st === "idle", (el) => el.border(1).border_color(t.dim)).when(st !== "idle", (el) => el.bg(t[st] ?? t.dim)));
    const base = (id, lines) => h_flex().id(id).h(23).flex_none().pl(16).pr(8).gap(5).items_center().rounded(6).text_size(11.5)
      .hover((s) => s.bg(t.hover))
      .child(div().flex_none().font_family("JetBrains Mono").text_size(11).text_color(t.dim).child(lineText(lines)));
    const rows = [];
    for (const n of hc) {
      // A top-level `hc` row with Claude's own coming after it isn't the last branch.
      const lines = n.lines.length === 1 ? [++top === tops ? "└" : "├"] : n.lines;
      const k = n.t, st = kidStatus(k, listed), icon = k.program?.icon;
      rows.push(base(`sub-${k.address}`, lines).cursor_pointer()
        .on_click(() => run("terminal.peek", { terminal: k.address }))
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "ea-sidebar", kind: "popup", width: 220, height: 10 + 27 + 3 * 31, props: { subMenu: k.address } }); })
        .child(icon ? (k.program.tint ? svg(icon).size(12).flex_none().text_color(t.muted) : image(icon).size(12).flex_none()) : div().size(12))
        .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(subTitle(k)))
        .when(Boolean(k.created_ms), (el) => el.child(div().flex_none().text_size(10.5).text_color(t.dim).child(duration(Date.now() - k.created_ms))))
        .child(dot(st)));
    }
    cc.forEach(({ c }, i) => {
      const lines = [++top === tops ? "└" : "├"];
      const st = c.end ? (c.failed ? "blocked" : "idle") : "working";
      rows.push(base(`cc-${a.address}-${i}`, lines).cursor_pointer()
        .on_click(() => { run("tab.select", { id: a.tab }); run("agent.focus", { terminal: a.address }); })
        .child(div().w(12).flex_none().text_size(10.5).text_color(t.dim).child("◇"))
        .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(c.task))
        .child(div().flex_none().text_size(10.5).text_color(t.dim).child(c.start ? duration((c.end ?? Date.now()) - c.start) : ""))
        .child(dot(st)));
    });
    for (const n of oncall) {
      rows.push(base(`oncall-${a.address}-${n}`, [++top === tops ? "└" : "├"]).cursor_pointer()
        .on_click(() => { run("tab.select", { id: a.tab }); run("agent.focus", { terminal: a.address }); })
        .child(div().w(12).flex_none().text_size(10.5).text_color(t.dim).child("◇"))
        .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(n.replace(/^[^-]+-/, "")))
        .child(div().flex_none().text_size(10.5).text_color(t.dim).child("on call")));
    }
    return rows;
  }

  // An agent's group: its own status or its most urgent sub-agent's, whichever is more urgent.
  urgency(a, all, listed, info) {
    const own = a.status;
    const kids = [...tree(all, a.address).map((n) => kidStatus(n.t, listed)), ...(info?.subs ?? []).map((c) => (c.end ? (c.failed ? "blocked" : "idle") : "working"))];
    return [own, ...kids].reduce((m, s) => ((RANK[s] ?? 0) > (RANK[m] ?? 0) ? s : m), own);
  }

  agentRow(a, info, t) {
    const working = a.status === "working";
    const task = working ? info?.task : null;
    const icon = a.program?.icon;
    const q = a.status === "blocked" ? (shared("ea.questions") ?? {})[a.address] : null;
    const line = q ? (q.msg ?? "Waiting for you") : working ? info?.now : null;
    const row = this.agentLine(a, task, icon, working, t);
    if (!line) return row;
    return v_flex().id(`agent2-${a.address}`).flex_none().rounded(7).pb(4)
      .when(a.focused, (el) => el.bg(t.selected))
      .child(row)
      .child(div().pl(31).pr(8).mt(-3).truncate().text_size(11).text_color(q ? t.blocked : t.muted).child(line));
  }

  agentLine(a, task, icon, working, t) {
    return h_flex().id(`agent-${a.address}`).h(28).flex_none().pl(10).pr(8).gap(8).items_center().rounded(7)
      .when(a.focused, (el) => el.bg(t.selected))
      .when(!a.focused, (el) => el.hover((s) => s.bg(t.hover)))
      .cursor_pointer()
      .on_click(() => { run("tab.select", { id: a.tab }); run("agent.focus", { terminal: a.address }); })
      .child(icon ? (a.program.tint ? svg(icon).size(13).text_color(t.muted) : image(icon).size(13)) : div().size(13))
      .child(div().flex_shrink(0).max_w(110).truncate().text_size(12.5).text_color(a.quiet ? t.muted : t.foreground).child(a.tab_name))
      .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(a.quiet ? "quiet, no status" : (task ?? "")))
      .child(working
        ? svg(ICON("spinner")).size(11).flex_none().text_color(t.working).spin(900)
        : div().size(7).flex_none().rounded(4).when(a.status === "idle", (el) => el.border(1).border_color(t.dim))
          .when(a.status !== "idle", (el) => el.bg(t[a.status] ?? t.dim)));
  }

  // The bot recolored to `fill`, written once per color to data/ea-bot-<hex>.svg (image() takes a
  // file). Until that file exists, a plain tile in the same color.
  bot(fill) {
    const cx = this.rcx;
    const hex = String(fill).replace(/[^0-9a-fA-F]/g, "").toLowerCase();
    const path = `${appHome()}/data/ea-bot-${hex}.svg`;
    this.bots ??= new Map();
    const state = this.bots.get(hex);
    if (state === "ready") return image(`data/ea-bot-${hex}.svg`).size(18).flex_none().rounded(5);
    if (!state && cx && /^[0-9a-f]{6}$/.test(hex)) {
      this.bots.set(hex, "busy");
      cx.spawn(async (cx) => {
        try {
          const src = await readTextFile(`${appHome()}/${DIR}/bot.svg`);
          const want = src.replace(BOT_BG, `fill="#${hex}"`);
          const have = await readTextFile(path).catch(() => null);
          if (have !== want) await writeTextFile(path, want, have);
          this.bots.set(hex, "ready");
        } catch { this.bots.set(hex, "failed"); }
        cx.notify();
      });
    }
    return div().size(16).flex_none().rounded(4).bg(fill);
  }

  card(s, list, t, order) {
    const folded = this.folded.has(s.id);
    const colors = shared("space.colors") ?? {};
    const color = colors[s.id] ?? "ansi6";
    const fill = color.startsWith("#") ? color : (MARK[color] ?? t[color] ?? t.accent);
    const picks = shared("ea.avatars") ?? {};
    const name = picks[s.id] ?? "bot";
    const all = terminals(), listed = new Map(list.map((a) => [a.address, a.status]));
    // An agent started by another one shows under its parent, not as its own row.
    const parents = new Map(all.map((k) => [k.address, k.parent]));
    const mine = list.filter((a) => a.space === s.id && !(parents.get(a.address) && listed.has(parents.get(a.address))));
    const info = shared("ea.info") ?? {};
    const tabsHere = all.filter((k) => k.state === "live" && !k.parent && k.labels?.["herdr.space"] === s.id).length;
    const groupOf = new Map(mine.map((a) => [a.address, this.urgency(a, all, listed, info[a.address])]));
    const counts = ORDER.map((st) => [st, mine.filter((a) => groupOf.get(a.address) === st).length]).filter(([, n]) => n);
    const toggle = (_e, cx) => {
      cx.stop_propagation();
      folded ? this.folded.delete(s.id) : this.folded.add(s.id);
      localStorage.setItem("folded", JSON.stringify([...this.folded]));
      cx.notify();
    };
    const header = h_flex().id(`space-${s.id}`).h(34).px(8).gap(8).items_center().rounded(8).cursor_pointer()
      .when(s.active, (el) => el.bg(t.hover))
      .hover((st) => st.bg(t.hover))
      .on_click(() => run("space.select", { id: s.id }))
      .on_mouse_down("right", () => openOverlay({ mod: "menu", kind: "popup", width: 200, height: 260, props: { tab: "space", target: { id: s.id } } }))
      .child(div().id(`fold-${s.id}`).size(16).flex_none().flex().items_center().justify_center().rounded(4).text_color(t.dim)
        .hover((st) => st.bg(t.border)).on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(toggle)
        .child(svg(ICON(folded ? "chevron-right" : "chevron-down")).size(11)))
      .child(h_flex().size(18).flex_none().items_center().justify_center()
        .on_mouse_down("left", (e, cx) => {
          if (!e.modifiers.alt) return;
          cx.stop_propagation();
          setShared("ea.avatars", { ...picks, [s.id]: AVATARS[(AVATARS.indexOf(name) + 1) % AVATARS.length] });
          cx.notify();
        })
        .child(name === "bot" && ownBot(s) ? image(`${DIR}/bots/${ownBot(s)}.svg`).size(18).flex_none().rounded(5)
          : name === "bot" ? this.bot(fill) : sprite(name, fill, { div, v_flex, h_flex })))
      .child(div().flex_1().min_w(0).truncate().text_size(13).font_semibold().text_color(t.foreground).child(s.name))
      .when(!folded && Boolean(s.branch), (el) => el.child(div().flex_none().max_w(70).truncate().text_size(11).text_color(t.dim).child(`⑂ ${s.branch}`)))
      .when(!s.machine && tabsHere > 0, (el) => el.child(this.restartButton(s, tabsHere, t)))
      .when(!folded, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(String(mine.length))))
      .when(folded, (el) => el.children(counts.map(([st, n]) => h_flex().flex_none().gap(3).items_center().text_size(11)
        .text_color(st === "idle" ? t.dim : t[st]).child(div().size(6).rounded(3).bg(st === "idle" ? t.dim : t[st])).child(String(n)))));
    const body = [];
    if (!folded) {
      // Pinned roles (settings "pinTop") first, in the order listed, outside the status groups.
      const roleOf = (a) => { const v = all.find((k) => k.address === a.address)?.foreground?.argv ?? []; const i = v.indexOf("--agent"); return i >= 0 ? v[i + 1] : null; };
      // A pin matches the --agent role or the tab name, so a tab started with plain `claude` still pins.
      const pins = this.pinTop ?? [];
      const pinAt = (a) => { const i = pins.indexOf(roleOf(a)); return i >= 0 ? i : pins.indexOf(a.tab_name); };
      const pinned = mine.filter((a) => pinAt(a) >= 0).sort((x, y) => pinAt(x) - pinAt(y));
      for (const a of pinned) {
        order.push(a.address);
        body.push(this.agentRow(a, info[a.address], t));
        body.push(...this.subRows(a, all, listed, info[a.address], t));
      }
      for (const st of ORDER) {
        const group = mine.filter((a) => groupOf.get(a.address) === st && !pinned.includes(a));
        if (!group.length) continue;
        body.push(div().pl(12).pt(4).pb(1).text_size(10.5).text_color(st === "idle" ? t.dim : t[st]).child(GROUP[st]));
        for (const a of group) {
          order.push(a.address);
          body.push(this.agentRow(a, info[a.address], t));
          body.push(...this.subRows(a, all, listed, info[a.address], t));
        }
      }
      if (!mine.length) body.push(div().pl(12).py(4).text_size(11).text_color(t.dim).child("No agents"));
    }
    return v_flex().flex_none().p(4).rounded(10).border(1).border_color(s.active ? t.accent + "66" : t.border).bg(t.background + "80")
      .child(header).when(!folded, (el) => el.child(v_flex().pb(2).children(body)));
  }

  body(t) {
    const sp = spaces(), order = [];
    // A Claude tab that stopped reporting its status (seen when a session parks while a background
    // worker runs) drops out of agents() and would vanish. List it anyway, dimmed, as "quiet".
    const live = agents(), known = new Set(live.map((a) => a.address));
    const quiet = terminals().filter((k) => k.state === "live" && !k.parent && !known.has(k.address)
      && /(^|\/)claude$/.test(k.foreground?.argv?.[0] ?? "") && k.labels?.["herdr.space"] && k.labels?.["herdr.tab"])
      .map((k) => ({ address: k.address, space: k.labels["herdr.space"], tab: k.labels["herdr.tab"],
        tab_name: k.labels.where?.split(" / ").pop() ?? k.address, status: "idle", quiet: true,
        program: k.program, focused: false }));
    const list = [...live, ...quiet];
    const states = shared("ea.machines") ?? {};
    // Every machine gets a section, also one whose spaces are hidden because Herdr is logged out
    // of it: that is when its login card (and what it will relaunch) matters most.
    const groups = [null, ...[...new Set([...sp.map((s) => s.machine), ...Object.keys(states)].filter(Boolean))].sort()];
    const ready = new Map(machines().map((m) => [m.name, m.layout]));
    // Agent tabs we know by role on a machine we can't see right now.
    const unseen = (m) => Object.entries(this.roles ?? {}).filter(([, r]) => r.machine === m).map(([w]) => w.split(" / ").pop());
    const away = Object.keys(states).filter((m) => states[m] !== "connected" && unseen(m).length);
    const sections = groups.map((m) => {
      const mine = sp.filter((s) => (s.machine ?? null) === m);
      const state = m ? states[m] : null;
      const health = state && state !== "connected" ? "" : this.healthText(m ?? "here");
      return v_flex().gap(6)
        .child(h_flex().h(22).px(4).gap(6).items_center().text_size(11).text_color(t.dim)
          .child(svg(ICON(m ? "server" : "monitor")).size(12)).child(div().flex_shrink(1).min_w(0).truncate().child(m ?? "This computer"))
          .child(div().flex_1())
          .when(Boolean(health), (el) => el.child(div().flex_none().text_size(10.5).child(health)))
          .when(Boolean(m) && !health && (state ?? ready.get(m)) !== "connected" && ready.get(m) !== "ready", (el) =>
            el.child(div().flex_none().text_color(state === "needs_login" ? t.blocked : t.dim).child(state === "needs_login" ? "needs login" : (state ?? ready.get(m) ?? "away")))))
        .when(state === "needs_login", (el) => el.child(this.notice(`login-${m}`, t.ansi5 ?? t.accent, `Herdr is logged out of ${m}`,
          `The machine is up and its tabs keep running. Log in to see them here again${unseen(m).length ? ` and to relaunch its agents (${unseen(m).join(", ")}) if they came back as a shell` : ""}.`,
          "Log in", () => this.login(m), t)))
        .children(mine.map((s) => this.card(s, list, t, order)));
    });
    const bare = this.bare();
    setAgentOrder(order);
    return v_flex().size_full().min_h(0).bg(t.chrome)
      .child(this.usage(t))
      .child(h_flex().h(30).pl(14).pr(8).items_center().text_size(11).text_color(t.dim)
        .child(div().flex_1().child("Spaces"))
        .child(this.button("space-new", svg(ICON("plus")).size(13), () => run("space.new"), t)))
      .child(v_flex().id("ea-spaces").flex_1().min_h(0).px(8).pb(10).gap(10).overflow_y_scrollbar()
        .when(bare.length > 0, (el) => el.child(this.notice("relaunch", t.working, `${bare.length} agent tab${bare.length > 1 ? "s are" : " is"} a plain shell`,
          bare.map((b) => b.where).join(", ") + (away.length ? `. Not checked: ${away.join(", ")} (log in first).` : ""),
          "Relaunch agents", (_e, cx) => this.relaunch(bare, cx), t)))
        .children(sections));
  }

  // ---- eascend-mix layout (props.variant "mix") -------------------------------------------
  // Power Tools' sidebar shape with our data: a usage card with a weekly pace forecast (click
  // opens Power Tools' Agent Usage dialog), spaces as compact rows with an agent count on the
  // bot, then agents by status for the shown space (Needs you lists every space). The
  // eascend-agents layout never passes the variant and keeps head/body/foot above.

  // Where the week's usage lands at this pace, with the Agent Usage dialog's rule (pace.js: only
  // 08:00 to midnight counts as usable time), so the card and the dialog give the same number.
  pace(w) {
    const end = w?.resets ? Date.parse(w.resets) : NaN;
    if (!w || Number.isNaN(end)) return null;
    const now = Date.now(), start = end - WEEK_MS;
    const total = usableMsBetween(start, end);
    const elapsed = total > 0 ? Math.min(1, usableMsBetween(start, now) / total) : 0;
    const p = weekPace(w.pct, end, now);
    return { elapsed, heading: p?.state === "ok" ? Math.round(p.projected) : p?.state === "out" ? 100 : null };
  }

  usageMix(t) {
    const u = shared("ea.usage");
    const p = this.pace(u?.week);
    const row = (label, w, tick) => h_flex().h(20).gap(8).items_center().text_size(12)
      .child(h_flex().w(66).flex_none().gap(6).items_center().text_color(t.foreground)
        .child(svg("icons/claude.svg").size(12).flex_none().text_color("#d97757")).child(label))
      .child(div().flex_1().relative().h(5).rounded(3).bg(t.border)
        .child(div().h(5).rounded(3).w(`${Math.max(3, Math.min(100, Math.round(w?.pct ?? 0)))}%`).bg((w?.pct ?? 0) >= 90 ? t.blocked : (w?.pct ?? 0) >= 70 ? t.working : "#d9c08a"))
        .when(tick != null, (el) => el.child(div().absolute().top(-3).left(`${Math.round(tick * 100)}%`).w(2).h(11).rounded(1).bg(t.foreground))))
      .child(div().w(34).flex_none().text_right().text_color(t.muted).child(w ? `${Math.round(w.pct)}%` : "…"));
    const tone = !p?.heading ? t.dim : p.heading > 100 ? t.blocked : p.heading > 85 ? t.working : t.ansi2;
    const line = u?.error ? u.error : !p?.heading ? "week just started" : p.heading > 100 ? `over pace · heading for ${p.heading}%` : p.heading > 85 ? `tight · heading for ${p.heading}%` : `on pace · week heading for ${p.heading}%`;
    const o = shared("ea.openrouter"), f = shared("ea.fal"), e = shared("ea.eleven");
    const n = (v) => (v >= 1e6 ? (v / 1e6).toFixed(1) + "M" : v >= 1e3 ? Math.round(v / 1e3) + "k" : String(v));
    const chip = (id, icon, color, text, low) => h_flex().id(id).flex_1().min_w(0).h(22).px(6).gap(5).items_center().rounded(6).bg(t.raised)
      .text_size(11).text_color(low ? t.blocked : t.muted)
      .child(svg(icon).size(11).flex_none().text_color(color)).child(div().truncate().child(text));
    return v_flex().id("usage-card").mx(12).mt(4).mb(2).px(11).py(9).gap(2).rounded(10).border(1).border_color(t.border).bg(t.background)
      .cursor_pointer().hover((s) => s.border_color(t.input)).on_click(() => run("mod.open", { name: "ea-usage" }))
      .child(row("5 hour", u?.five, null))
      .child(row("Week", u?.week, p ? p.elapsed : null))
      .child(div().pt(2).text_size(11.5).text_color(tone).truncate().child(line))
      // A chip per spend service with a key; no row at all for someone who uses none of them.
      .when(![o, f, e].every((x) => x?.missing), (el) => el.child(h_flex().pt(6).gap(5)
        .when(!o?.missing, (r) => r.child(chip("spend-or", `${DIR}/openrouter.svg`, "#c8ff00", o?.left != null ? `$${o.left.toFixed(2)}` : "…", o?.left != null && o.left < 1)))
        .when(!f?.missing, (r) => r.child(chip("spend-fal", `${DIR}/fal.svg`, "#ec0648", f?.left != null ? `$${f.left.toFixed(2)}` : "…", f?.left != null && f.left < 1)))
        .when(!e?.missing, (r) => r.child(chip("spend-el", `${DIR}/elevenlabs.svg`, t.foreground, e?.left != null ? n(e.left) : "…", e?.limit && e.left < e.limit * 0.05)))));
  }

  spaceRow(s, mine, groupOf, t) {
    const colors = shared("space.colors") ?? {};
    const color = colors[s.id] ?? "ansi6";
    const fill = color.startsWith("#") ? color : (MARK[color] ?? t[color] ?? t.accent);
    const picks = shared("ea.avatars") ?? {};
    const name = picks[s.id] ?? "bot";
    const top = mine.reduce((m, a) => ((RANK[groupOf.get(a.address)] ?? 0) > (RANK[m] ?? 0) ? groupOf.get(a.address) : m), "idle");
    const badge = top === "blocked" ? t.blocked : top === "done" ? t.done : top === "working" ? t.working : t.dim;
    const health = s.machine ? this.healthText(s.machine).replace(/ · disk.*$/, "") : "";
    const tabsHere = terminals().filter((k) => k.state === "live" && !k.parent && k.labels?.["herdr.space"] === s.id).length;
    return h_flex().id(`mspace-${s.id}`).h(34).mx(8).px(9).gap(10).items_center().rounded(8).cursor_pointer()
      .when(s.active, (el) => el.bg(t.selected)).hover((st) => st.bg(t.hover))
      .on_click(() => run("space.select", { id: s.id }))
      .on_mouse_down("right", () => openOverlay({ mod: "menu", kind: "popup", width: 200, height: 260, props: { tab: "space", target: { id: s.id } } }))
      .child(div().relative().size(20).flex_none()
        .child(name === "bot" && ownBot(s) ? image(`${DIR}/bots/${ownBot(s)}.svg`).size(20).rounded(6)
          : name === "bot" ? this.bot(fill) : sprite(name, fill, { div, v_flex, h_flex }))
        .when(mine.length > 0, (el) => el.child(h_flex().absolute().top(-5).left(12).h(14).min_w(14).px(3).rounded(7).items_center().justify_center()
          .border(2).border_color(t.chrome).bg(badge).text_size(9).font_semibold().text_color("#111111").child(String(mine.length)))))
      .child(div().flex_1().min_w(0).truncate().text_size(13.5).text_color(s.active ? t.foreground : t.muted).child(s.name))
      .when(Boolean(health), (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(health)))
      .when(!health && Boolean(s.branch), (el) => el.child(div().flex_none().max_w(80).truncate().text_size(11.5).text_color(t.dim).child(s.branch)))
      .when(s.active && !s.machine && tabsHere > 0, (el) => el.child(this.restartButton(s, tabsHere, t)));
  }

  bodyMix(t) {
    const sp = spaces(), order = [];
    const live = agents(), known = new Set(live.map((a) => a.address));
    const quiet = terminals().filter((k) => k.state === "live" && !k.parent && !known.has(k.address)
      && /(^|\/)claude$/.test(k.foreground?.argv?.[0] ?? "") && k.labels?.["herdr.space"] && k.labels?.["herdr.tab"])
      .map((k) => ({ address: k.address, space: k.labels["herdr.space"], tab: k.labels["herdr.tab"],
        tab_name: k.labels.where?.split(" / ").pop() ?? k.address, status: "idle", quiet: true, program: k.program, focused: false }));
    const list = [...live, ...quiet];
    const all = terminals(), listed = new Map(list.map((a) => [a.address, a.status]));
    const parents = new Map(all.map((k) => [k.address, k.parent]));
    const tops = list.filter((a) => !(parents.get(a.address) && listed.has(parents.get(a.address))));
    // The row shows the latest real prompt, not the session title (set once, early).
    const info = Object.fromEntries(Object.entries(shared("ea.info") ?? {}).map(([k, v]) => [k, v?.ask ? { ...v, task: v.ask } : v]));
    const groupOf = new Map(tops.map((a) => [a.address, this.urgency(a, all, listed, info[a.address])]));
    const active = sp.find((s) => s.active);
    const scope = localStorage.getItem("scope") ?? "space";
    const inScope = tops.filter((a) => scope === "all" || a.space === active?.id);
    const spaceName = new Map(sp.map((s) => [s.id, s.name]));
    const states = shared("ea.machines") ?? {};
    const roleOf = (a) => { const v = all.find((k) => k.address === a.address)?.foreground?.argv ?? []; const i = v.indexOf("--agent"); return i >= 0 ? v[i + 1] : null; };
    const pins = this.pinTop ?? [];
    const pinAt = (a) => { const i = pins.indexOf(roleOf(a)); return i >= 0 ? i : pins.indexOf(a.tab_name); };
    const head = (label, color, extra) => h_flex().pl(17).pr(12).pt(9).pb(2).gap(6).items_center().text_size(11.5).font_semibold().text_color(color)
      .child(label).when(Boolean(extra), (el) => el.child(div().font_normal().text_color(t.dim).child(extra)));
    const rows = [];
    const push = (a, other) => {
      order.push(a.address);
      rows.push(other ? v_flex().child(this.agentRow(a, info[a.address], t)).child(div().pl(31).mt(-4).pb(2).text_size(10.5).text_color(t.dim).child(spaceName.get(a.space) ?? ""))
        : this.agentRow(a, info[a.address], t));
      rows.push(...this.subRows(a, all, listed, info[a.address], t));
    };
    const blocked = tops.filter((a) => groupOf.get(a.address) === "blocked");
    if (blocked.length) { rows.push(head(`Needs you ${blocked.length}`, t.blocked, "· all spaces")); for (const a of blocked) push(a, a.space !== active?.id); }
    const pinned = inScope.filter((a) => pinAt(a) >= 0 && !blocked.includes(a)).sort((x, y) => pinAt(x) - pinAt(y));
    if (pinned.length) { rows.push(head("Pinned", t.muted)); for (const a of pinned) push(a, scope === "all"); }
    const idleOpen = localStorage.getItem("idleOpen") !== "0";
    for (const st of ["working", "done", "idle"]) {
      const group = inScope.filter((a) => groupOf.get(a.address) === st && !pinned.includes(a));
      if (!group.length) continue;
      const label = `${GROUP[st]} ${group.length}`;
      if (st === "idle") {
        rows.push(h_flex().id("idle-fold").cursor_pointer().on_click((_e, cx) => { localStorage.setItem("idleOpen", idleOpen ? "0" : "1"); cx.notify(); })
          .child(head(label, t.dim)).child(svg(ICON(idleOpen ? "chevron-down" : "chevron-right")).size(11).mt(7).text_color(t.dim)));
        if (!idleOpen) continue;
      } else rows.push(head(label, t[st]));
      for (const a of group) push(a, scope === "all");
    }
    if (!rows.length) rows.push(div().pl(17).py(6).text_size(11.5).text_color(t.dim).child("No agents here"));
    setAgentOrder(order);
    const seg = (id, label) => div().id(`scope-${id}`).px(8).py(2).rounded(5).text_size(11.5).cursor_pointer()
      .bg(scope === id ? t.selected : t.chrome).text_color(scope === id ? t.foreground : t.muted)
      .on_click((_e, cx) => { localStorage.setItem("scope", id); cx.notify(); }).child(label);
    const bare = this.bare();
    const away = Object.keys(states).filter((m) => states[m] !== "connected" && Object.values(this.roles ?? {}).some((r) => r.machine === m));
    const logins = Object.keys(states).filter((m) => states[m] === "needs_login");
    return v_flex().size_full().min_h(0).bg(t.chrome)
      .child(this.usageMix(t))
      .child(v_flex().id("ea-mix").flex_1().min_h(0).pb(10).overflow_y_scrollbar()
        .child(h_flex().h(32).pl(17).pr(10).items_center().text_size(12).text_color(t.muted)
          .child(div().flex_1().child("Spaces"))
          .child(this.button("space-new", svg(ICON("plus")).size(13), () => run("space.new"), t)))
        .children(logins.map((m) => div().px(10).pb(6).child(this.notice(`login-${m}`, t.ansi5 ?? t.accent, `Herdr is logged out of ${m}`,
          "Its tabs keep running. Log in to see them here again.", "Log in", () => this.login(m), t))))
        .when(bare.length > 0, (el) => el.child(div().px(10).pb(6).child(this.notice("relaunch", t.working, `${bare.length} agent tab${bare.length > 1 ? "s are" : " is"} a plain shell`,
          bare.map((b) => b.where).join(", ") + (away.length ? `. Not checked: ${away.join(", ")}.` : ""), "Relaunch agents", (_e, cx) => this.relaunch(bare, cx), t))))
        .children(sp.map((s) => this.spaceRow(s, tops.filter((a) => a.space === s.id), groupOf, t)))
        .child(h_flex().h(32).mt(8).pl(17).pr(10).gap(6).items_center().text_size(12).text_color(t.muted)
          .child("Agents").child(div().text_color(t.dim).child(String(inScope.length))).child(div().flex_1())
          .child(h_flex().p(2).gap(2).rounded(7).border(1).border_color(t.border).bg(t.background)
            .child(seg("space", active?.name ?? "Space")).child(seg("all", "All"))))
        .child(v_flex().px(0).children(rows.map((r) => div().px(8).child(r)))));
  }

  footMix(t) {
    const row = (id, icon, label, action) => h_flex().id(id).h(26).flex_1().px(8).gap(8).items_center().rounded(7)
      .text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
      .on_click(action).child(svg(ICON(icon)).size(13)).child(label);
    return v_flex().size_full().bg(t.chrome).border_t(1).border_color(t.border).px(8).pt(5).text_size(12.5)
      .child(this.startDayRow(t))
      .child(this.restartAllRow(t))
      .child(h_flex().gap(2)
        .child(row("settings", "settings", "Settings", () => run("app.settings")))
        .child(row("machine", "plus", "Add machine", () => run("mod.open", { name: "machine-add" }))));
  }

  render(cx) {
    this.rcx = cx;
    const t = theme();
    if (props()?.subMenu) return this.subMenu(t);
    const mix = props()?.variant === "mix";
    if (this.part === "head") return this.head(t);
    if (this.part === "foot") return mix ? this.footMix(t) : this.foot(t);
    return mix ? this.bodyMix(t) : this.body(t);
  }
}
