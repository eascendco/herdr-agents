// Plan files, read and written exactly as eascend-dev does (Tools/eascend-dev/hooks/plans.ts):
// one markdown file per task in `plans/`, a front matter header, and `## Work items` lines
// `- [ ] Title \`stage\`` with indented details. Pure.

export const STAGES = ["spec", "design", "build", "track", "test", "ship"];
const MARK = { todo: " ", doing: "~", done: "x", draft: "?" };
const FROM_MARK = { " ": "todo", "~": "doing", x: "done", X: "done", "?": "draft" };
const HEAD = "## Work items";
const STATUSES = ["open", "done", "parked", "superseded"];

function readFront(text) {
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  const out = {};
  if (!m) return out;
  for (const line of m[1].split("\n")) {
    const kv = /^(\w+):\s*(.*)$/.exec(line);
    if (!kv) continue;
    const raw = kv[2].trim();
    try { out[kv[1]] = raw.startsWith('"') ? JSON.parse(raw) : raw; } catch { out[kv[1]] = raw; }
  }
  return out;
}

export function parseItems(text) {
  const start = text.indexOf(HEAD);
  if (start < 0) return [];
  const rest = text.slice(start + HEAD.length);
  const stop = rest.search(/\n## /);
  const block = stop < 0 ? rest : rest.slice(0, stop);
  const items = [];
  for (const line of block.split("\n")) {
    const m = /^\s*[-*] \[( |x|X|~|\?)\]\s+(.+?)\s*$/.exec(line);
    if (m) {
      let title = m[2], stage = "build", owner = null;
      // Optional owner tag after the stage: "- [~] Tester pass `test` @tester".
      const ow = /\s+@([\w-]+)$/.exec(title);
      if (ow) { owner = ow[1]; title = title.slice(0, ow.index).trim(); }
      const st = /\s*`(\w+)`\s*$/.exec(title);
      if (st && STAGES.includes(st[1].toLowerCase())) { stage = st[1].toLowerCase(); title = title.slice(0, st.index).trim(); }
      else if (ow) { title = `${title} @${owner}`; owner = null; }
      items.push({ title, stage, status: FROM_MARK[m[1]] ?? "todo", ...(owner ? { owner } : {}) });
      continue;
    }
    const last = items[items.length - 1];
    const detail = /^\s{2,}(\S.*)$/.exec(line);
    if (last && detail) last.details = last.details ? `${last.details} ${detail[1].trim()}` : detail[1].trim();
  }
  return items;
}

export const renderItems = (items) => items.map((i) => `- [${MARK[i.status]}] ${i.title} \`${i.stage}\`${i.owner ? ` @${i.owner}` : ""}${i.details ? `\n  ${i.details}` : ""}`).join("\n");

// Replaces the work items block, keeping everything else as written.
export function setItems(text, items) {
  const body = renderItems(items);
  const start = text.indexOf(HEAD);
  if (start < 0) return text.replace(/\s*$/, "") + `\n\n${HEAD}\n\n${body}\n`;
  const after = start + HEAD.length;
  const rest = text.slice(after);
  const stop = rest.search(/\n## /);
  return text.slice(0, after) + "\n\n" + (body ? body + "\n" : "") + (stop < 0 ? "" : rest.slice(stop));
}

// Sets one header field in place (status), keeping every other line.
export function setStatus(text, status) {
  return text.replace(/^(---\n[\s\S]*?)^status:.*$/m, `$1status: ${status}`);
}

export function parsePlan(text, file) {
  const f = readFront(text);
  if (!f.task || !f.title || !f.date) return null;
  return {
    file, task: f.task, project: f.project ?? "", short: f.short ?? f.project ?? "", title: f.title,
    date: f.date, end: f.end || f.date, size: f.size || null,
    status: STATUSES.includes(f.status) ? f.status : "open",
    // Optional "owner:" header, one role or a comma-separated list.
    owners: String(f.owner ?? "").split(",").map((s) => s.trim()).filter(Boolean),
    items: parseItems(text),
  };
}

export const allDone = (items) => items.length > 0 && items.every((i) => i.status === "done");

// The current task: the one picked with /dev switch while it is open, else the earliest open plan.
export function snapshot(plans, picked) {
  const open = plans.filter((p) => p.status === "open")
    .sort((a, b) => a.date.localeCompare(b.date) || a.task.localeCompare(b.task));
  const cur = open.find((p) => p.task === picked) ?? open[0] ?? null;
  return { cur, next: open.filter((p) => p !== cur).slice(0, 4), earliest: open[0] ?? null };
}

// Whether any plan in a folder names an owner. Folders without owners keep one task per folder.
export const owned = (plans) => plans.some((p) => p.owners?.length);

// One agent's current task in a folder with owners. In order: the earliest open plan with a doing
// item tagged @role; the earliest open plan with a doing item that the role owns; the earliest open
// plan the role owns. eascend-dev's pick wins only when it is open and owned by the role.
// No role: no current task (the panel shows every agent instead).
export function snapshotFor(plans, role, picked) {
  if (!owned(plans)) return snapshot(plans, picked);
  const open = plans.filter((p) => p.status === "open")
    .sort((a, b) => a.date.localeCompare(b.date) || a.task.localeCompare(b.task));
  if (!role) return { cur: null, next: [], earliest: null };
  const mine = (p) => p.owners.includes(role);
  const doing = (p) => p.items.some((i) => i.status === "doing");
  const auto = open.find((p) => p.items.some((i) => i.status === "doing" && i.owner === role))
    ?? open.find((p) => mine(p) && doing(p)) ?? open.find(mine) ?? null;
  const cur = open.find((p) => p.task === picked && mine(p)) ?? auto;
  return { cur, next: open.filter((p) => mine(p) && p !== cur).slice(0, 4), earliest: auto };
}

// The doing item a role is on: tagged for it, else the first doing item.
export const doingFor = (items, role) =>
  items.find((i) => i.status === "doing" && role && i.owner === role) ?? items.find((i) => i.status === "doing") ?? null;

// The item the band names: in progress, else the next to do.
export const focusItem = (items) => items.find((i) => i.status === "doing") ?? items.find((i) => i.status === "todo") ?? null;

export const NEXT = { draft: "todo", todo: "doing", doing: "done", done: "todo" };

// "stage: title" or a bare title.
export function newItem(input) {
  const m = /^\s*(\w+)\s*:\s*(.+)$/.exec(input);
  if (m && STAGES.includes(m[1].toLowerCase())) return { title: m[2].trim(), stage: m[1].toLowerCase(), status: "todo" };
  return { title: input.trim(), stage: "build", status: "todo" };
}
