// Scripted check for plans.js: node plans.test.mjs (exits 1 on a failure).
import { parseItems, setItems, parsePlan, snapshotFor } from "./plans.js";
let bad = 0;
const ok = (c, m) => { if (!c) { bad++; console.log("FAIL", m); } };
const plan = (task, date, owner, items) => `---\ntask: ${task}\ntitle: ${task} title\ndate: ${date}\nstatus: open\n${owner ? `owner: ${owner}\n` : ""}---\n\n## Work items\n\n${items}\n`;
const text = plan("t1", "2026-11-01", "side-project-tester, side-project-architect",
  "- [~] Tester pass `test` @side-project-tester\n  check the player\n- [ ] Plain item `build`\n- [x] Email @alex `ship`");
const loose = parseItems("## Work items\n\n- [ ] Note about @team");
const items = parseItems(text);
ok(items[0].owner === "side-project-tester" && items[0].title === "Tester pass" && items[0].stage === "test", "tag read and stripped");
ok(!items[1].owner, "untagged item has no owner");
ok(items[2].title === "Email @alex" && items[2].stage === "ship" && !items[2].owner, "@ inside a title before the stage stays");
ok(loose[0].title === "Note about @team" && !loose[0].owner, "@ with no stage stays in the title");
ok(setItems(text, items) === text, "round trip writes the file back unchanged");
const p1 = parsePlan(text, "a.md");
ok(p1.owners.join("|") === "side-project-tester|side-project-architect", "owner list");
const p0 = parsePlan(plan("t0", "2026-10-01", "side-project-app-builder", "- [~] App work `build`"), "b.md");
const p2 = parsePlan(plan("t2", "2026-11-05", "side-project-architect", "- [~] Review `design` @side-project-architect"), "c.md");
const all = [p0, p1, p2];
ok(snapshotFor(all, "side-project-tester").cur?.task === "t1", "tester gets its tagged doing plan");
ok(snapshotFor(all, "side-project-architect").cur?.task === "t2", "tagged doing beats an earlier owned plan");
ok(snapshotFor(all, "side-project-app-builder").cur?.task === "t0", "owned plan with a doing item");
ok(snapshotFor(all, "side-project-series").cur === null, "unowned role gets nothing");
ok(snapshotFor(all, null).cur === null, "no role, no task");
ok(snapshotFor(all, "side-project-architect", "t1").cur?.task === "t1", "pick wins when owned");
ok(snapshotFor(all, "side-project-app-builder", "t1").cur?.task === "t0", "pick ignored when not owned");
const legacy = [parsePlan(plan("e1", "2026-11-02", null, "- [ ] x `build`"), "d.md"), parsePlan(plan("e0", "2026-11-01", null, "- [ ] y `build`"), "e.md")];
ok(snapshotFor(legacy, "eascend-web").cur?.task === "e0" && snapshotFor(legacy, null).cur?.task === "e0", "folders without owners keep one task per folder");
console.log(bad ? `${bad} failed` : "all passed"); process.exit(bad ? 1 : 0);
