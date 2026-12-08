// eascend Agents activity, above the Files tree: what the focused agent is doing right now, and
// the files it read or edited most recently (purple read, orange edited). Click a file to open
// it in its app, option-click to show it in Finder. Reads shared("ea.info") (kept by ea-tabs from
// Claude's transcripts); runs only `open` when you click.
import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, terminals, focused, exec, home, theme, shared, notify } from "herdr";

function ago(ms) {
  if (!ms) return "";
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)}d`;
}

export default class Activity extends View {
  init(_props, cx) {
    this.last = null;
    cx.timer.every(15000, (cx) => cx.notify());
  }

  open(path, reveal) {
    exec("open", reveal ? ["-R", "--", path] : ["--", path]).then((r) => {
      if (r.code !== 0) notify({ title: "Couldn't open the file", body: (r.stderr || path).slice(0, 200), level: "warning" });
    });
  }

  render() {
    const t = theme();
    const list = agents();
    const f = focused();
    if (f?.terminal && list.some((a) => a.address === f.terminal)) this.last = f.terminal;
    if (!this.last || !list.some((a) => a.address === this.last)) this.last = list.find((a) => !a.address.includes("/"))?.address ?? null;
    const a = list.find((x) => x.address === this.last);
    const info = a ? (shared("ea.info") ?? {})[a.address] : null;
    const k = a ? terminals().find((x) => x.address === a.address) : null;
    const cwd = (k?.foreground?.cwd ?? k?.cwd ?? "").replace(/\/+$/, "");
    const rel = (p) => {
      const dir = p.slice(0, p.lastIndexOf("/"));
      if (cwd && (dir === cwd)) return "";
      if (cwd && dir.startsWith(cwd + "/")) return dir.slice(cwd.length + 1);
      return dir.replace(home(), "~");
    };

    const working = a?.status === "working";
    const now = working ? info?.now ?? "Working…" : a?.status === "blocked" ? "Waiting for you" : "Idle";
    const touched = info?.touched ?? [];
    const dot = (kind) => div().size(7).flex_none().rounded(4).bg(kind === "edit" ? t.ansi3 : t.ansi5);

    return v_flex().id("ea-activity").size_full().min_h(0).px(12).pt(10).pb(8).gap(5).bg(t.background).border_b(1).border_color(t.border).text_color(t.foreground)
      .child(h_flex().gap(6).items_center().text_size(11).text_color(t.dim)
        .child(div().flex_1().child("Right now"))
        .child(div().truncate().child(a ? `${a.space_name} / ${a.tab_name}` : "")))
      .child(h_flex().gap(7).items_center().px(8).py(6).rounded(7).bg(working ? t.working + "14" : t.surface).border(1).border_color(working ? t.working + "66" : t.border)
        .child(div().flex_none().text_size(11).text_color(working ? t.working : t.dim).child(working ? "▸" : "·"))
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(working ? t.foreground : t.muted).child(now))
        .when(working && Boolean(info?.nowAt), (el) => el.child(div().flex_none().text_size(10.5).text_color(t.dim).child(ago(info.nowAt)))))
      .child(h_flex().pt(4).gap(10).items_center().text_size(11).text_color(t.dim)
        .child(div().flex_1().child("Claude touched"))
        .child(h_flex().gap(4).items_center().child(dot("read")).child("read"))
        .child(h_flex().gap(4).items_center().child(dot("edit")).child("edited")))
      .child(v_flex().id("touched").flex_1().min_h(0).overflow_y_scrollbar().children(
        touched.length ? touched.slice(0, 5).map((x, i) => {
          const name = x.path.split("/").pop();
          return h_flex().id(`t-${i}`).h(24).flex_none().px(6).gap(7).items_center().rounded(6).cursor_pointer()
            .hover((s) => s.bg(t.hover))
            .on_click((e) => this.open(x.path, Boolean(e?.modifiers?.alt)))
            .child(dot(x.kind))
            .child(div().flex_none().max_w(150).truncate().text_size(12).text_color(t.foreground).child(name))
            .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(rel(x.path)))
            .child(div().flex_none().text_size(10.5).text_color(t.dim).child(ago(x.at)));
        }) : [div().px(6).py(4).text_size(11.5).text_color(t.dim).child("No files yet this session.")]));
  }
}
