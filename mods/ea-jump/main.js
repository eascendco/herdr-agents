// eascend Agents jump palette (cmd-k in the eascend-agents layout). Type a few letters to go to
// any agent, on this computer or another machine, or any space; or run an action: relaunch agent
// tabs that came back as plain shells, log in to a machine, open the inbox, fold the tab bar.
// ↑/↓ and Enter, Esc to leave. Reads agents(), spaces(), terminals() and the shared state the
// ea-* mods keep (ea.info, ea.questions, ea.machines); actions go to ea-sidebar through
// `herdr-app do`. Based on Herdr's shipped picker mod (Apache-2.0).
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { agents, spaces, terminals, run, exec, theme, settings, props, closeOverlay, shared, appHome, readTextFile } from "herdr";

const RANK = { blocked: 0, done: 1, working: 2, idle: 3 };
const ROW = 40, HEAD = 26;

export default class Jump extends View {
  init(_props, cx) {
    this.filter = "";
    this.at = 0;
    this.scroll = 0;
    this.input = InputState.new({ placeholder: "Go to an agent or space, or run an action…" });
    this.input.on("change", (_e, cx) => { this.filter = this.input.value(); this.at = 0; this.scroll = 0; cx.notify(); });
    this.input.on("submit", () => this.go(this.picks()[this.at]));
    this.input.focus();
    cx.timer.after(400, () => this.input.focus());
    this.handle = cx.focus_handle();
    this.bareCount = 0;
    cx.spawn(async (cx) => {
      const text = await readTextFile(`${appHome()}/data/ea-roles.json`).catch(() => null);
      let roles = {};
      try { roles = text ? JSON.parse(text) : {}; } catch {}
      this.bareCount = terminals().filter((k) => k.state === "live" && roles[k.labels?.where]
        && /(^|\/)-?(zsh|bash|sh|fish)$/.test(k.foreground?.argv?.[0] ?? "")).length;
      cx.notify();
    });
  }

  close() { closeOverlay(props().overlay); }

  rows() {
    const f = this.filter.trim().toLowerCase();
    const hit = (...parts) => !f || parts.join(" ").toLowerCase().includes(f);
    const info = shared("ea.info") ?? {};
    const qs = shared("ea.questions") ?? {};
    const out = [];

    const list = agents().filter((a) => hit(a.tab_name, a.space_name, info[a.address]?.task ?? ""))
      .sort((a, b) => (RANK[a.status] ?? 9) - (RANK[b.status] ?? 9));
    if (list.length) out.push({ kind: "head", label: "Agents" });
    for (const a of list) {
      const note = a.status === "blocked" ? (qs[a.address]?.msg ?? "needs you")
        : a.status === "working" ? (info[a.address]?.now ?? info[a.address]?.task ?? "working")
        : a.status === "done" ? "finished" : (info[a.address]?.task ?? "");
      out.push({ kind: "agent", a, note });
    }

    const sp = spaces().filter((s) => hit(s.name, s.machine ?? "this computer"));
    if (sp.length) out.push({ kind: "head", label: "Spaces" });
    for (const s of sp) out.push({ kind: "space", s });

    const actions = [];
    if (this.bareCount) actions.push({ id: "relaunch", label: `Relaunch agents`, note: `${this.bareCount} tab${this.bareCount > 1 ? "s" : ""} back as a plain shell` });
    for (const [m, st] of Object.entries(shared("ea.machines") ?? {})) {
      if (st === "needs_login") actions.push({ id: `login=${m}`, label: `Log in to ${m}`, note: "opens a tab with the login" });
    }
    actions.push({ id: "inbox", label: "Open the inbox", note: "agents that need you" });
    actions.push({ id: "fold", label: "Fold or unfold the tab bar", note: "⌘⇧T" });
    actions.push({ id: "tab", label: "New tab", note: "⌘T" });
    actions.push({ id: "space", label: "New space", note: "⌘N" });
    const acts = actions.filter((x) => hit(x.label, x.note));
    if (acts.length) out.push({ kind: "head", label: "Actions" });
    for (const x of acts) out.push({ kind: "action", x });
    return out;
  }

  picks() { return this.rows().filter((r) => r.kind !== "head"); }

  go(r) {
    if (!r) return;
    this.close();
    if (r.kind === "agent") { run("space.select", { id: r.a.space }); run("tab.select", { id: r.a.tab }); run("agent.focus", { terminal: r.a.address }); }
    else if (r.kind === "space") run("space.select", { id: r.s.id });
    else if (r.x.id === "relaunch" || r.x.id.startsWith("login=")) exec("herdr-app", ["do", `ea-sidebar.${r.x.id}`]);
    else if (r.x.id === "inbox") { run("layout.select", { stack: "panel-body", child: "inbox" }); run("layout.show", { id: "panel" }); }
    else if (r.x.id === "fold") exec("herdr-app", ["do", "ea-tabs.fold"]);
    else if (r.x.id === "tab") run("tab.new");
    else if (r.x.id === "space") run("space.new");
  }

  glyph(t, st) {
    if (st === "working") return svg("mods/ea-tabs/spinner.svg").size(12).flex_none().text_color(t.working).spin(900);
    return div().w(12).flex_none().text_size(11).text_color(t[st] ?? t.dim).child(st === "idle" ? "○" : "●");
  }

  render() {
    const t = theme();
    const rows = this.rows();
    const picks = rows.filter((r) => r.kind !== "head");
    this.at = Math.max(0, Math.min(this.at, picks.length - 1));
    const sel = picks[this.at];
    const tops = [];
    let y = 0;
    rows.forEach((r) => { tops.push(y); y += r.kind === "head" ? HEAD : ROW; });
    const height = Math.min(this.listHeight ?? 420, 420);
    const maxScroll = Math.max(0, y - height);
    const si = rows.indexOf(sel);
    if (si >= 0) {
      if (tops[si] < this.scroll) this.scroll = tops[si];
      if (tops[si] + ROW > this.scroll + height) this.scroll = tops[si] + ROW - height;
    }
    this.scroll = Math.max(0, Math.min(this.scroll, maxScroll));

    const line = (r, i) => {
      const top = tops[i] - this.scroll, h = r.kind === "head" ? HEAD : ROW;
      if (top + h < 0 || top > height) return null;
      const place = (el) => el.absolute().left(0).right(0).top(top).h(h);
      if (r.kind === "head") return place(div().px(12).pt(9).text_size(11).text_color(t.dim).child(r.label));
      const on = r === sel;
      const base = place(h_flex().id(`j-${i}`).mx(4).px(10).gap(10).items_center().rounded(8).cursor_pointer()
        .when(on, (el) => el.bg(t.hover)).hover((s) => s.bg(t.hover)).on_click(() => this.go(r)));
      if (r.kind === "agent") {
        const where = r.a.address.includes("/") ? `${r.a.space_name} · ${r.a.address.split("/")[0]}` : r.a.space_name;
        return base.child(this.glyph(t, r.a.status))
          .child(div().flex_none().max_w(150).truncate().font_semibold().text_color(t.foreground).child(r.a.tab_name))
          .child(div().flex_none().max_w(140).truncate().text_size(11.5).text_color(t.dim).child(where))
          .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_right()
            .text_color(r.a.status === "blocked" ? t.blocked : t.muted).child(r.note));
      }
      if (r.kind === "space") {
        return base.child(div().w(12).flex_none().text_size(11).text_color(t.dim).child("▣"))
          .child(div().flex_none().font_semibold().text_color(t.foreground).child(r.s.name))
          .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(r.s.machine ?? "this computer"));
      }
      return base.child(div().w(12).flex_none().text_size(11).text_color(t.dim).child("→"))
        .child(div().flex_none().text_color(t.foreground).child(r.x.label))
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_right().text_color(t.dim).child(r.x.note));
    };

    return v_flex().id("ea-jump").track_focus(this.handle).w_full().min_h(0).p(14).gap(10).bg(t.popover).text_size(13)
      .on_key_down((e, cx) => {
        const k = e.key;
        if (k === "escape") return this.close();
        if (k === "down") this.at = Math.min(picks.length - 1, this.at + 1);
        else if (k === "up") this.at = Math.max(0, this.at - 1);
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .child(h_flex().h(38).flex_none().px(10).gap(8).items_center().rounded(9).border_1().border_color(t.accent).bg(t.background)
        .child(svg("mods/ea-sidebar/search.svg").size(15).text_color(t.dim))
        .child(Input.new(this.input).flex_1().h_full().text_size(13).text_color(t.foreground))
        .child(div().text_size(11).text_color(t.dim).child("esc")))
      .child(div().id("j-list").relative().h(Math.min(420, y)).min_h(0).overflow_hidden()
        .on_size_change((size, cx) => { this.listHeight = size.height / settings().zoom; cx.notify(); })
        .on_scroll_wheel((e, cx) => { this.scroll = Math.max(0, Math.min(this.scroll - e.delta.y, maxScroll)); cx.notify(); })
        .children(rows.map(line).filter(Boolean)))
      .child(h_flex().gap(14).pt(2).text_size(11).text_color(t.dim).child("↑↓ move").child("↵ open").child("esc close"));
  }
}
