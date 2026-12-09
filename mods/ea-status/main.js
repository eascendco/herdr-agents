// eascend Agents status bar: Claude usage (from shared("ea.usage"), kept by ea-sidebar),
// the palette key, CPU and memory of Herdr's terminals, working agents, the machine.
// CPU and memory follow VladTemp27/herdr-orca's resources mod (Apache-2.0): `ps` every 5 s
// and `hc get` once per terminal for its pid. No network.
import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { spaces, agents, terminals, hc, exec, theme, run, window, keys, shared, props } from "herdr";

function hint() {
  const mac = window()?.platform === "macos";
  const mod = { cmd: mac ? "⌘" : "Ctrl+", ctrl: mac ? "⌃" : "Ctrl+", shift: mac ? "⇧" : "Shift+", alt: mac ? "⌥" : "Alt+" };
  const b = keys().find((k) => k.section === "global" && k.action === "app.palette");
  const key = b?.keys.split("-").map((p) => mod[p.toLowerCase()] ?? p.toUpperCase()).join("");
  return key ? `${key} commands` : "commands";
}

export default class Status extends View {
  init(_props, cx) {
    this.pids = {};
    this.load = null;
    this.measure(cx);
    cx.timer.every(5000, (cx) => { if (window()?.active) this.measure(cx); });
  }

  measure(cx) {
    if (this.busy) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      try {
        const live = terminals().filter((x) => !x.address.includes("/") && (x.state ?? "live") === "live");
        for (const x of live) {
          if (this.pids[x.address]) continue;
          const r = await hc(["get", "--json", x.address]).catch(() => null);
          if (r?.code === 0) try { this.pids[x.address] = JSON.parse(r.stdout).pid; } catch {}
        }
        const ps = await exec("ps", ["-axo", "pid=,ppid=,pcpu=,rss="]);
        const procs = new Map(), kids = new Map();
        for (const line of ps.stdout.split("\n")) {
          const m = line.trim().split(/\s+/);
          if (m.length < 4) continue;
          const p = { pid: +m[0], ppid: +m[1], cpu: +m[2], rss: +m[3] };
          procs.set(p.pid, p);
          if (!kids.has(p.ppid)) kids.set(p.ppid, []);
          kids.get(p.ppid).push(p.pid);
        }
        let cpu = 0, rss = 0;
        const seen = new Set();
        const stack = live.map((x) => this.pids[x.address]).filter(Boolean);
        while (stack.length) {
          const pid = stack.pop();
          const p = procs.get(pid);
          if (!p || seen.has(pid)) continue;
          seen.add(pid); cpu += p.cpu; rss += p.rss;
          for (const k of kids.get(pid) ?? []) stack.push(k);
        }
        this.load = { cpu: Math.round(cpu), gb: rss / 1024 / 1024 };
      } catch {} finally { this.busy = false; cx.notify(); }
    });
  }

  // eascend-mix layout (props.variant "mix"): where you are on the left (machine, branch, agents,
  // how many need you), usage, load and the palette key on the right.
  mix(t, space, list) {
    const needs = list.filter((a) => a.status === "blocked").length;
    // Same count as the sidebar's "Agents n": the shown space's top-level agents (an agent
    // started by another listed agent counts under its parent, not on its own).
    const parents = new Map(terminals().map((k) => [k.address, k.parent]));
    const listed = new Set(list.map((a) => a.address));
    const here = list.filter((a) => a.space === space?.id && !(parents.get(a.address) && listed.has(parents.get(a.address)))).length;
    const u = shared("ea.usage");
    const pct = (w) => (w ? `${Math.round(w.pct)}%` : "…");
    const icon = (name) => svg(`mods/ea-status/${name}.svg`).size(12);
    return h_flex().size_full().px(14).gap(16).items_center().bg(t.chrome).border_t(1).border_color(t.border).text_size(11.8).text_color(t.muted)
      .child(h_flex().gap(6).items_center().child(icon(space?.machine ? "server" : "monitor")).child(space?.machine ?? "This computer"))
      .when(Boolean(space?.branch), (el) => el.child(h_flex().gap(5).items_center().child(svg("mods/workspace-chrome/git-branch.svg").size(12)).child(space.branch)))
      .child(h_flex().gap(5).items_center()
        .child(div().size(6).rounded(3).bg(t.dim))
        .child(`${here} agent${here === 1 ? "" : "s"}`)
        .when(needs > 0, (el) => el.child(div().text_color(t.dim).child("·")).child(div().text_color(t.blocked).child(`${needs} need${needs === 1 ? "s" : ""} you`))))
      .child(div().flex_1())
      .child(div().id("usage").cursor_pointer().hover((s) => s.text_color(t.foreground)).on_click(() => run("mod.open", { name: "ea-usage" }))
        .child(u?.error ? "Claude: no reading" : `Used 5h ${pct(u?.five)} · wk ${pct(u?.week)}`))
      .when(Boolean(this.load), (el) => el.child(div().child(`CPU ${this.load.cpu}% · ${this.load.gb.toFixed(1)} GB`)))
      .child(div().id("palette").text_color(t.dim).cursor_pointer().on_click(() => run("app.palette")).child(hint()));
  }

  render() {
    const t = theme();
    const space = spaces().find((s) => s.active);
    const list = agents();
    if (props()?.variant === "mix") return this.mix(t, space, list);
    const working = list.filter((a) => a.status === "working").length;
    const needs = list.filter((a) => a.status === "blocked").length;
    const u = shared("ea.usage");
    const pct = (w) => (w ? `${Math.round(w.pct)}%` : "…");
    return h_flex().size_full().px(14).gap(16).items_center().bg(t.chrome).border_t(1).border_color(t.border).text_size(11.8).text_color(t.muted)
      .child(h_flex().gap(6).items_center().child(div().text_color(t.dim).child("Used"))
        .child(div().child(u?.error ? "Claude: no reading" : `✳ 5h ${pct(u?.five)} · wk ${pct(u?.week)}`))
        .when(shared("ea.openrouter")?.left != null, (el) => el.child(div().child(`· OpenRouter $${shared("ea.openrouter").left.toFixed(2)}`)))
        .when(shared("ea.fal")?.left != null, (el) => el.child(div().child(`· fal $${shared("ea.fal").left.toFixed(2)}`))))
      .when(needs > 0, (el) => el.child(div().text_color(t.blocked).child(`${needs} needs you`)))
      .child(div().flex_1())
      .child(div().id("palette").text_color(t.dim).cursor_pointer().on_click(() => run("app.palette")).child(hint()))
      .when(Boolean(this.load), (el) => el.child(div().child(`CPU ${this.load.cpu}% · ${this.load.gb.toFixed(1)} GB`)))
      .child(h_flex().gap(5).items_center().child(svg("mods/ea-status/spinner.svg").size(11).text_color(working ? t.working : t.dim)).child(String(working)))
      .child(h_flex().gap(6).items_center().child(svg(`mods/ea-status/${space?.machine ? "server" : "monitor"}.svg`).size(12)).child(space?.machine ?? "This computer"));
  }
}
