// Reads a choice dialog off a terminal screen (Claude Code's permission prompts, AskUserQuestion,
// plan approval, folder trust): the question above it, its options, and which one the cursor is on.
// Pure. An answer moves the cursor with up/down and presses Enter, so numbered and unnumbered lists
// both work.

const RULE = /^[\s─━╌-]{8,}$/;
const FOOTER = /(Enter to (select|confirm)|Esc to (cancel|exit)|↑\/↓ to navigate)/;
const NUMBERED = /^\s{0,4}(❯)?\s*(\d+)\.\s+(.+)$/;
const BARE = /^\s?(❯|\s)\s(\S.*)$/;
const DESC = /^\s{4,}\S/;

// Side panes drawn inside the terminal (a mod's box on the right) end each line with "│".
function clip(line) {
  const i = line.search(/│\s*(│|╭|╰|$)/);
  const cut = i > 40 ? line.slice(0, i) : line;
  return cut.replace(/\s+$/, "");
}

export function parseDialog(screen) {
  const lines = (screen ?? "").split("\n").map(clip);
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  let end = -1;
  for (let i = lines.length - 1; i >= Math.max(0, lines.length - 12); i--) {
    if (FOOTER.test(lines[i])) { end = i; break; }
  }
  if (end < 0) return null;

  // Walk up from the footer. A description line sits under its option, so it is held until
  // the option above it turns up. A rule is the top of the dialog. Once a numbered option has
  // turned up, an unnumbered line is the question or its header ("Ask · Date library"), not
  // another option.
  const options = [];
  let desc = null, numbered = false, i = end - 1;
  for (; i >= 0 && i > end - 40; i--) {
    const l = lines[i];
    if (RULE.test(l)) break;
    if (!l.trim()) continue;
    const num = NUMBERED.exec(l);
    if (num) { options.unshift({ label: num[3].trim(), on: Boolean(num[1]), desc }); desc = null; numbered = true; continue; }
    if (DESC.test(l) && !/^\s*❯/.test(l)) { desc = l.trim(); continue; }
    const bare = numbered ? null : BARE.exec(l);
    if (bare) { options.unshift({ label: bare[2].trim(), on: bare[1] === "❯", desc }); desc = null; continue; }
    break;
  }
  if (options.length < 2 || options.filter((o) => o.on).length !== 1) return null;

  // The question: the text lines just above the options, up to a rule or 6 lines.
  const question = [];
  for (; i >= 0 && question.length < 6; i--) {
    const l = lines[i];
    if (RULE.test(l)) break;
    if (!l.trim()) continue;
    question.unshift(l.trim().replace(/^[☐│]\s*/, ""));
  }
  return {
    question,
    options: options.map((o) => ({ label: o.label, desc: o.desc })),
    selected: options.findIndex((o) => o.on),
    sig: options.map((o) => o.label).join("|"),
  };
}

// Options the terminal has to handle itself (free text, chat): offered as "Open" instead.
export const typed = (label) => /^(Type something|Chat about this|No, and tell Claude)/i.test(label);

// The keys that move from the selected option to option `to` and press Enter.
export function keysFor(d, to) {
  const delta = to - d.selected;
  return [...Array(Math.abs(delta)).fill(delta > 0 ? "down" : "up"), "enter"];
}
