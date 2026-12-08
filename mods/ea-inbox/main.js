// eascend Agents inbox: agents that need you, then those that finished while you weren't
// looking, then the ones working, each with its last reply. Click one to go to it.
// An agent waiting on a choice (a permission, a question, plan approval) shows it as a card:
// press an option to answer it from here. Reads agents(), terminals() and shared("ea.info")
// (kept by ea-tabs); runs `hc read` on agents that need you (every 3 s while any do) and
// `hc keys` when you answer. Publishes shared("ea.questions") for the sidebar.
// The idea follows johnny4young/herdr-relevo's Inbox (Apache-2.0); no code is taken from it.
import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, spaces, terminals, run, hc, theme, shared, setShared, notify } from "herdr";
import { parseDialog, typed, keysFor } from "./dialog.js";

const KIND = { question: "Question", permission: "Permission", plan: "Plan approval" };

const SECTIONS = [["blocked", "Needs you"], ["done", "Finished"], ["working", "Working"]];

function ago(ms) {
  if (!ms) return "";
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)}d`;
}

export default class Inbox extends View {
  init(_props, cx) {
    this.filter = localStorage.getItem("filter") ?? "all";
    this.q = {}; // address -> { kind, msg, dialog, at }
    this.sending = new Set();
    cx.timer.every(15000, (cx) => cx.notify());
    cx.timer.every(3000, (cx) => this.poll(cx));
    this.poll(cx);
  }

  // Read the screen of every agent that needs you. Quiet when none do.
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
          const old = this.q[a.address];
          next[a.address] = { kind: rep.kind ?? null, msg: rep.msg ?? null, dialog, at: old?.at ?? Date.now() };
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

  card(a, t) {
    const q = this.q[a.address];
    const d = q?.dialog;
    const open = () => { run("tab.select", { id: a.tab }); run("agent.focus", { terminal: a.address }); };
    const busy = this.sending.has(a.address);
    const label = KIND[q?.kind] ?? "Needs you";
    const choices = d ? d.options.map((o, i) => ({ ...o, i })).filter((o) => !typed(o.label)) : [];
    const text = d?.question?.length ? d.question : [q?.msg ?? "Waiting for you in the terminal."];
    const btn = (o, first) => h_flex().id(`ans-${a.address}-${o.i}`).w_full().min_w(0).px(9).py(6).rounded(6).cursor_pointer()
      .border(1).border_color(first ? t.accent + "aa" : t.border).bg(first ? t.selected : t.raised)
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => this.answer(a, o.i, cx))
      .child(v_flex().flex_1().min_w(0)
        .child(div().truncate().text_size(12).text_color(t.foreground).child(o.label))
        .when(Boolean(o.desc), (el) => el.child(div().truncate().text_size(10.5).text_color(t.dim).child(o.desc))));
    return v_flex().id(`card-${a.address}`).flex_none().px(10).py(9).gap(7).rounded(8)
      .border(1).border_color(t.blocked + "88").bg(t.surface)
      .child(h_flex().gap(7).items_center()
        .child(div().flex_none().text_size(11).font_semibold().text_color(t.blocked).child(label))
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.muted).child(`${a.space_name} / ${a.tab_name}`))
        .child(div().flex_none().text_size(10.5).text_color(t.dim).child(q?.at ? `${ago(q.at)}` : "")))
      .child(v_flex().max_h(80).overflow_hidden().gap(1).children(text.map((l) =>
        div().whitespace_normal().line_height(1.4).text_size(12).text_color(t.foreground).child(l))))
      .when(choices.length > 0, (el) => el.child(v_flex().gap(4).children(choices.map((o, n) => btn(o, n === 0)))))
      .child(h_flex().gap(8).items_center()
        .child(div().id(`open-${a.address}`).px(8).py(4).rounded(6).cursor_pointer().text_size(11.5).text_color(t.muted)
          .border(1).border_color(t.border).hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(open)
          .child(d && choices.length < d.options.length ? "Type an answer in the terminal" : "Open"))
        .when(busy, (el) => el.child(div().text_size(11).text_color(t.dim).child("Answering…"))));
  }

  row(a, t) {
    const info = (shared("ea.info") ?? {})[a.address];
    const tab = spaces().flatMap((s) => s.tabs).find((x) => x.id === a.tab);
    const when = a.status === "working" ? tab?.working_since : tab?.changed_at;
    const icon = a.program?.icon;
    return v_flex().id(`inbox-${a.address}`).flex_none().px(10).py(8).gap(3).rounded(8).cursor_pointer()
      .border(1).border_color(a.status === "blocked" ? t.blocked + "66" : t.border).bg(t.surface)
      .hover((s) => s.bg(t.hover))
      .on_click(() => { run("tab.select", { id: a.tab }); run("agent.focus", { terminal: a.address }); })
      .child(h_flex().gap(7).items_center()
        .child(icon ? (a.program.tint ? svg(icon).size(13).text_color(t.muted) : image(icon).size(13)) : div().size(13))
        .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.foreground)
          .child(`${a.space_name} / ${a.tab_name}`))
        .child(div().flex_none().text_size(10.5).text_color(t.dim).child(when ? `${ago(when)} ago` : "")))
      .when(Boolean(info?.task), (el) => el.child(div().truncate().text_size(11.5).font_semibold().text_color(t.muted).child(info.task)))
      .child(div().h(30).overflow_hidden().whitespace_normal().line_height(1.35).text_size(11).text_color(t.dim)
        .child(info?.last ?? "No reply yet"));
  }

  render(cx) {
    const t = theme();
    const list = agents();
    const shown = SECTIONS.filter(([st]) => this.filter === "all" || st === "blocked");
    const pill = (id, label) => div().id(`filter-${id}`).px(8).py(3).rounded(6).text_size(11.5).cursor_pointer()
      .bg(this.filter === id ? t.selected : t.background).text_color(this.filter === id ? t.foreground : t.muted)
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { this.filter = id; localStorage.setItem("filter", id); cx.notify(); }).child(label);
    const body = [];
    for (const [st, label] of shown) {
      const mine = list.filter((a) => a.status === st);
      if (!mine.length) continue;
      body.push(h_flex().pt(6).pb(2).gap(6).items_center().text_size(11).text_color(t[st])
        .child(div().size(6).rounded(3).bg(t[st])).child(`${label} · ${mine.length}`));
      for (const a of mine) body.push(st === "blocked" ? this.card(a, t) : this.row(a, t));
    }
    if (!body.length) body.push(div().p(10).text_size(12).text_color(t.dim).child("Nothing needs you. Agents that finish or ask for input show up here."));
    return v_flex().id("ea-inbox").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground)
      .child(h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().flex_1().font_semibold().text_size(13).child("Inbox"))
        .child(pill("all", "All")).child(pill("needs", "Needs you")))
      .child(v_flex().id("inbox-list").flex_1().min_h(0).p(8).gap(6).overflow_y_scrollbar().children(body));
  }
}
