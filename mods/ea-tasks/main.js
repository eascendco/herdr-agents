// eascend Agents Tasks panel: the focused agent's current task from its project's plans/ folder
// (the same plan files eascend-dev reads), with work items you can move along, an add box,
// Up next (press one to switch to it) and every other agent's task and progress.
//
// Reads plans/*.md under each agent's folder (found by walking up from its cwd), and
// eascend-dev's own store (~/.claude/plugins/store/eascend-dev_*.json, its "picks") so the
// current task matches the Claude Code pane. Writes: the plan file when you change an item
// (only if it hasn't changed since it was read), and that store's "picks" when you switch.
// Planner updates stay with eascend-dev (its /dev push, sync, or its next edit).
// Publishes shared("ea.tasks"): per agent, its task, title and progress, for ea-tabs.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { agents, terminals, focused, run, exec, home, theme, shared, setShared, window, readTextFile, writeTextFile, watchFolder, notify } from "herdr";
import { parsePlan, snapshotFor, owned, doingFor, setItems, setStatus, allDone, focusItem, NEXT, newItem } from "./plans.js";

const FIND = 'd="$1"; while [ -n "$d" ] && [ "$d" != "$HOME" ] && [ "$d" != / ]; do [ -d "$d/plans" ] && { printf %s "$d/plans"; exit 0; }; d="${d%/*}"; done; exit 1';
const LIST = 'cd "$1" 2>/dev/null || exit 1; for f in *.md; do [ -f "$f" ] && printf "%s\\n" "$f"; done';
const PICK = 'import json,os,sys\np,f,k=sys.argv[1:4]\nd=json.load(open(p))\npk=d.get("picks") or {}\nif k: pk[f]=k\nelse: pk.pop(f,None)\nd["picks"]=pk\nt=p+".ea-tmp"\njson.dump(d,open(t,"w"))\nos.replace(t,p)';
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (iso) => { const [, m, d] = (iso ?? "").split("-").map(Number); return m ? `${MONTHS[m - 1]} ${d}` : ""; };
const STAGE_COLOR = { spec: "ansi4", design: "ansi5", build: "ansi3", track: "ansi6", test: "ansi2", ship: "ansi1" };

export default class Tasks extends View {
  init(_props, cx) {
    this.dirs = {};     // cwd -> plans dir, or "" when none
    this.folders = {};  // plans dir -> { plans }
    this.watching = new Set();
    this.picks = {};
    this.last = null;   // last focused agent address
    this.input = InputState.new({ placeholder: "Add a work item (stage: title)" });
    this.input.on("submit", (_e, cx) => this.add(cx));
    cx.spawn(async (cx) => {
      const r = await exec("sh", ["-c", 'ls "$HOME"/.claude/plugins/store/eascend-dev_*.json 2>/dev/null | head -1']).catch(() => null);
      this.store = r?.stdout.trim() || null;
      this.refresh(cx);
    });
    cx.timer.every(5000, (cx) => { if (window()?.active) this.refresh(cx); });
  }

  cwdOf(address) {
    const k = terminals().find((x) => x.address === address);
    return k?.foreground?.cwd ?? k?.cwd ?? null;
  }

  // An agent's role: the value after --agent in what it runs (side-project-builder), else null.
  roleOf(address) {
    const argv = terminals().find((x) => x.address === address)?.foreground?.argv ?? [];
    const i = argv.indexOf("--agent");
    if (i >= 0 && argv[i + 1]) return argv[i + 1];
    const eq = argv.find((a) => a.startsWith("--agent="));
    return eq ? eq.slice(8) : null;
  }

  // Everyone with a status on this machine: agents() plus the paneless ones another agent started
  // with `hc run` (architect, designer, ... under a master tab), which agents() leaves out.
  members() {
    const list = agents().filter((a) => !a.address.includes("/"));
    const byAddr = new Map(list.map((a) => [a.address, a]));
    const out = list.map((a) => ({ address: a.address, space: a.space, name: a.tab_name, status: a.status, agent: a }));
    for (const k of terminals()) {
      if (k.state !== "live" || !k.parent || byAddr.has(k.address) || k.address.includes("/")) continue;
      const p = byAddr.get(k.parent);
      if (!p) continue;
      const s = typeof k.status === "object" ? k.status?.state : k.status;
      out.push({ address: k.address, space: p.space, name: k.name || this.roleOf(k.address) || k.address, status: s, agent: null });
    }
    return out;
  }

  async dirOf(cwd) {
    if (!cwd) return "";
    if (this.dirs[cwd] === undefined) {
      const r = await exec("sh", ["-c", FIND, "ea-tasks", cwd]).catch(() => null);
      this.dirs[cwd] = r?.code === 0 ? r.stdout : "";
    }
    return this.dirs[cwd];
  }

  async load(dir) {
    const r = await exec("sh", ["-c", LIST, "ea-tasks", dir]).catch(() => null);
    if (r?.code !== 0) return;
    const plans = [];
    for (const name of r.stdout.split("\n").filter(Boolean)) {
      const text = await readTextFile(`${dir}/${name}`).catch(() => null);
      const p = text && parsePlan(text, `${dir}/${name}`);
      if (p) plans.push(p);
    }
    this.folders[dir] = { plans };
  }

  watch(dir, cx) {
    if (this.watching.has(dir)) return;
    this.watching.add(dir);
    cx.spawn(async (cx) => {
      for (;;) {
        await watchFolder(dir).catch(() => null);
        await this.load(dir);
        this.publish();
        cx.notify();
      }
    });
  }

  refresh(cx) {
    if (this.busy) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      try {
        if (this.store) {
          const text = await readTextFile(this.store).catch(() => null);
          try { this.picks = (text && JSON.parse(text).picks) || {}; } catch {}
        }
        for (const a of this.members()) {
          const dir = await this.dirOf(this.cwdOf(a.address));
          if (dir && !this.folders[dir]) { await this.load(dir); this.watch(dir, cx); }
        }
        this.publish();
      } finally { this.busy = false; cx.notify(); }
    });
  }

  // The plans folder, snapshot and project folder for an agent.
  view(address) {
    const cwd = this.cwdOf(address);
    const dir = cwd ? this.dirs[cwd] : undefined;
    if (!dir) return { dir, cwd };
    const folder = dir.slice(0, -"/plans".length);
    const plans = this.folders[dir]?.plans ?? [];
    const role = this.roleOf(address);
    // In a folder whose plans name owners, an agent that no plan names (master, planner) has no task
    // of its own: its panel is Working now alone.
    const detail = !owned(plans) || Boolean(role && plans.some((p) => p.owners.includes(role) || p.items.some((i) => i.owner === role)));
    return { dir, cwd, folder, role, detail, ...snapshotFor(plans, role, this.picks[folder]) };
  }

  publish() {
    const out = {};
    for (const a of this.members()) {
      const v = this.view(a.address);
      if (!v.cur) continue;
      const items = v.cur.items, f = focusItem(items);
      out[a.address] = { task: v.cur.task, title: v.cur.title, done: items.filter((i) => i.status === "done").length,
        total: items.filter((i) => i.status !== "draft").length, stage: f?.stage ?? null, doing: doingFor(items, v.role)?.title ?? null };
    }
    if (JSON.stringify(out) !== JSON.stringify(shared("ea.tasks") ?? {})) setShared("ea.tasks", out);
  }

  // Rewrite a plan's items, only if the file is unchanged since it was read.
  edit(plan, change, cx) {
    cx.spawn(async (cx) => {
      const old = await readTextFile(plan.file).catch(() => null);
      const fresh = old && parsePlan(old, plan.file);
      if (!fresh) return notify({ title: "Couldn't read the plan", body: plan.file, level: "error" });
      const items = change(fresh.items.map((i) => ({ ...i })));
      let text = setItems(old, items);
      if (allDone(items) && fresh.status !== "done") text = setStatus(text, "done");
      try { await writeTextFile(plan.file, text, old); } catch (e) {
        return notify({ title: "The plan changed while saving", body: "Try again.", level: "warning" });
      }
      if (allDone(items)) notify({ title: `${fresh.title}: done`, body: "The Planner updates on eascend-dev's next push or sync (/dev push).", level: "info" });
      const dir = plan.file.slice(0, plan.file.lastIndexOf("/"));
      await this.load(dir);
      this.publish();
      cx.notify();
    });
  }

  step(plan, index, to, cx) {
    this.edit(plan, (items) => { if (items[index]) items[index].status = to ?? NEXT[items[index].status]; return items; }, cx);
  }

  add(cx) {
    const text = this.input.value().trim();
    const v = this.view(this.last);
    if (!text || !v.cur) return;
    this.input.set_value("");
    this.edit(v.cur, (items) => [...items, newItem(text)], cx);
  }

  pick(v, plan, cx) {
    if (!this.store) return;
    const key = plan === v.earliest ? "" : plan.task;
    cx.spawn(async (cx) => {
      const r = await exec("python3", ["-I", "-c", PICK, this.store, v.folder, key]).catch(() => null);
      if (r?.code !== 0) notify({ title: "Couldn't switch tasks", body: (r?.stderr ?? "").slice(0, 200), level: "error" });
      this.refresh(cx);
    });
  }

  bar(done, total, color, t, h = 5) {
    const pct = total ? Math.round((done / total) * 100) : 0;
    return div().flex_1().h(h).rounded(3).bg(t.border).child(div().h(h).rounded(3).w(`${Math.max(pct ? 3 : 0, pct)}%`).bg(color));
  }

  chip(stage, t) {
    const c = t[STAGE_COLOR[stage]] ?? t.muted;
    return div().flex_none().px(6).py(1).rounded(4).bg(c + "22").text_size(10.5).text_color(c).child(stage);
  }

  box(item, plan, index, t) {
    const st = item.status;
    const tone = t[STAGE_COLOR[item.stage]] ?? t.accent;
    return div().id(`sq-${plan.task}-${index}`).size(16).flex_none().flex().items_center().justify_center().rounded(4).cursor_pointer()
      .when(st === "done", (el) => el.bg(t.done).text_color(t.background).text_size(10).child("✓"))
      .when(st === "doing", (el) => el.border(1).border_color(tone).bg(tone + "33"))
      .when(st === "todo", (el) => el.border(1).border_color(t.input ?? t.border))
      .when(st === "draft", (el) => el.border(1).border_color(t.dim).text_size(10).text_color(t.dim).child("?"))
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => this.step(plan, index, null, cx));
  }

  // One agent in Working now: name, task id and title, done/total; then the item in progress and a bar.
  // Working agents are marked; idle ones with an open task are dimmed. Two short lines, so seven fit.
  nowRow(m, k, self, t) {
    const on = m.status === "working";
    const tone = t.working ?? t.accent;
    return v_flex().id(`now-${m.address}`).gap(2).px(6).py(4).rounded(6).border(1)
      .border_color(on ? tone + "88" : self ? t.border : "#00000000").bg(on ? tone + "14" : "#00000000")
      .when(Boolean(m.agent), (el) => el.cursor_pointer().hover((s) => s.bg(t.hover))
        .on_click(() => { run("tab.select", { id: m.agent.tab }); run("agent.focus", { terminal: m.address }); }))
      .child(h_flex().gap(6).items_center()
        .child(div().size(6).flex_none().rounded(3).bg(on ? tone : t.dim))
        .child(div().w(72).flex_none().truncate().text_size(12).font_semibold().text_color(on ? t.foreground : t.muted).child(m.name))
        .child(div().flex_none().text_size(10.5).text_color(t.dim).child(k.task))
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(on ? t.foreground : t.muted).child(k.title))
        .child(div().flex_none().text_size(10.5).text_color(k.total && k.done === k.total ? t.done : t.dim)
          .child(k.total && k.done === k.total ? "done" : `${k.done}/${k.total}`)))
      .child(h_flex().gap(8).items_center().pl(12)
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(on ? t.muted : t.dim).child(k.doing ? `◐ ${k.doing}` : "Nothing in progress"))
        .child(h_flex().w(64).flex_none().child(this.bar(k.done, k.total, on ? tone : t.dim, t, 4))));
  }

  render() {
    const t = theme();
    const f = focused();
    const list = agents();
    if (f?.terminal && list.some((a) => a.address === f.terminal)) this.last = f.terminal;
    if (!this.last || !list.some((a) => a.address === this.last)) this.last = list.find((a) => !a.address.includes("/"))?.address ?? null;
    const a = list.find((x) => x.address === this.last);
    const v = a ? this.view(a.address) : {};
    const cur = v.cur;

    const head = h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
      .child(div().flex_1().font_semibold().text_size(13).child("Tasks"))
      .child(div().text_size(11).text_color(t.dim).truncate().child(a ? `${a.space_name} / ${a.tab_name}` : ""));

    const body = [];
    // Working now: every agent in this space with a current task, working ones first, on every tab.
    const tasks = shared("ea.tasks") ?? {};
    const crew = a ? this.members().filter((m) => m.space === a.space && tasks[m.address])
      .sort((x, y) => (y.status === "working") - (x.status === "working")) : [];
    if (crew.length) {
      body.push(div().pb(2).text_size(11).text_color(t.dim).child("Working now"));
      for (const m of crew) body.push(this.nowRow(m, tasks[m.address], m.address === a.address, t));
      if (v.detail && v.cur) body.push(div().mt(8).pt(8).border_t(1).border_color(t.border));
    }
    if (!a) body.push(div().p(10).text_size(12).text_color(t.dim).child("No agent to follow yet."));
    else if (v.dir === undefined) body.push(div().p(10).text_size(12).text_color(t.dim).child("Looking for plans…"));
    else if (v.dir && !v.detail) { if (!crew.length) body.push(div().p(10).text_size(12).text_color(t.dim).child("No agent in this space has an open task.")); }
    else if (!v.dir) body.push(div().p(10).whitespace_normal().line_height(1.4).text_size(12).text_color(t.dim)
      .child(`No plans/ folder for ${(v.cwd ?? "").replace(home(), "~")}. Add a plans/<task>.md there (front matter and a ## Work items list), or run eascend-dev's /dev sync.`));
    else if (!cur) body.push(div().p(10).text_size(12).text_color(t.dim).child("No open tasks in this project."));
    else {
      const items = cur.items;
      const done = items.filter((i) => i.status === "done").length, total = items.filter((i) => i.status !== "draft").length;
      const fi = focusItem(items);
      const color = t[STAGE_COLOR[fi?.stage]] ?? t.accent;
      body.push(v_flex().gap(5)
        .child(div().whitespace_normal().text_size(15).font_semibold().text_color(t.foreground).child(cur.title))
        .child(div().text_size(11.5).text_color(t.dim).child([cur.short, cur.date === cur.end ? day(cur.date) : `${day(cur.date)} to ${day(cur.end)}`, cur.task].filter(Boolean).join(" · ")))
        .child(h_flex().gap(8).items_center().child(this.bar(done, total, color, t, 6))
          .child(div().flex_none().text_size(11.5).text_color(t.muted).child(`${total ? Math.round((done / total) * 100) : 0}% · ${done} of ${total}`))));

      const doing = items.map((it, i) => ({ it, i })).filter((x) => x.it.status === "doing");
      if (doing.length) {
        body.push(div().pt(6).text_size(11).text_color(t.dim).child("In progress"));
        for (const { it, i } of doing) {
          const tone = t[STAGE_COLOR[it.stage]] ?? t.accent;
          body.push(h_flex().id(`doing-${i}`).gap(8).px(8).py(7).items_center().rounded(7).border(1).border_color(tone + "88").bg(tone + "14")
            .child(div().flex_none().text_color(tone).child("◐"))
            .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.foreground).child(it.title))
            .child(this.chip(it.stage, t))
            .child(div().id(`done-${i}`).flex_none().px(8).py(3).rounded(5).cursor_pointer().border(1).border_color(t.border).bg(t.raised)
              .text_size(11).text_color(t.foreground).hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.step(cur, i, "done", cx)).child("Done")));
        }
      }

      body.push(div().pt(6).text_size(11).text_color(t.dim).child("Work items"));
      items.forEach((it, i) => {
        body.push(h_flex().id(`item-${i}`).gap(8).px(4).py(4).items_center().rounded(6).hover((s) => s.bg(t.hover))
          .child(this.box(it, cur, i, t))
          .child(div().flex_1().min_w(0).truncate().text_size(12.5)
            .text_color(it.status === "done" ? t.dim : it.status === "draft" ? t.muted : t.foreground)
            .when(it.status === "done", (el) => el.line_through()).child(it.title))
          .when(it.status === "draft", (el) => el.child(div().flex_none().text_size(10.5).text_color(t.dim).child("draft")))
          .child(this.chip(it.stage, t)));
      });
      body.push(h_flex().h(32).mt(4).px(8).items_center().rounded(7).border(1).border_color(t.border).bg(t.background)
        .child(Input.new(this.input).flex_1().h_full().text_size(12).text_color(t.foreground)));

      if (v.next.length) {
        body.push(div().pt(8).text_size(11).text_color(t.dim).child("Up next"));
        v.next.forEach((p, n) => body.push(h_flex().id(`next-${p.task}`).gap(8).px(4).py(5).items_center().rounded(6).cursor_pointer()
          .hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.pick(v, p, cx))
          .child(div().w(12).flex_none().text_size(11).text_color(t.dim).child(String(n + 1)))
          .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.foreground).child(p.title))
          .child(div().flex_none().text_size(11).text_color(t.dim).child(day(p.date)))));
        if (cur !== v.earliest) body.push(div().id("back").px(4).py(3).cursor_pointer().text_size(11).text_color(t.muted)
          .hover((s) => s.text_color(t.foreground)).on_click((_e, cx) => this.pick(v, v.earliest, cx)).child("Back to the earliest task by date"));
      }
    }

    return v_flex().id("ea-tasks").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground)
      .child(head)
      .child(v_flex().id("tasks-list").flex_1().min_h(0).p(12).gap(3).overflow_y_scrollbar().children(body));
  }
}
