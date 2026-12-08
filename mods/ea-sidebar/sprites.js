// 8x8 pixel sprites for space avatars. "." clear, "x" the space's color, "o" white, "k" near-black.
// From pilmokim/herdr-pixel-spaces (Apache-2.0), with a headphones sprite added.

export const SPRITES = {
  headphones: ["..xxxx..", ".x....x.", "x......x", "x......x", "xx....xx", "xxx..xxx", "xox..xox", "xxx..xxx"],
  slime: ["........", "...xx...", "..xxxx..", ".xxxxxx.", ".xokxok.", "xxxxxxxx", "xxxxxxxx", ".xxxxxx."],
  terminal: ["xxxxxxxx", "xkkkkkkx", "xokkkkkx", "xkokkkkx", "xokkookx", "xkkkkkkx", "xxxxxxxx", "..xxxx.."],
  ghost: ["..xxxx..", ".xxxxxx.", "xxxxxxxx", "xokxxokx", "xxxxxxxx", "xxxxxxxx", "xxxxxxxx", "xx.xx.xx"],
  cat: [".x....x.", ".xx..xx.", ".xxxxxx.", "xxoxxoxx", "xxxxxxxx", "xxxkkxxx", ".xxxxxx.", "..xxxx.."],
  robot: ["...xx...", ".xxxxxx.", ".xoxxox.", ".xxxxxx.", ".xkkkkx.", ".xxxxxx.", "..x..x..", ".xx..xx."],
  mushroom: ["..xxxx..", ".xoxxox.", "xxxxxxxx", "xoxxxxox", "xxxxxxxx", ".oooooo.", ".okooko.", "..oooo.."],
  octopus: ["..xxxx..", ".xxxxxx.", "xxxxxxxx", "xokxxokx", "xxxxxxxx", ".xxxxxx.", "x.x..x.x", ".x.xx.x."],
  heart: ["........", ".xx..xx.", "xoxxxxxx", "xxxxxxxx", "xxxxxxxx", ".xxxxxx.", "..xxxx..", "...xx..."],
  potion: ["...oo...", "...xx...", "...xx...", "..xxxx..", ".xxxxxx.", ".xoxxxx.", ".xxxxxx.", "..xxxx.."],
  frog: [".xx..xx.", "xokxxokx", "xxxxxxxx", "xkxxxxkx", "xxkkkkxx", "xxxxxxxx", ".xxxxxx.", "xx....xx"],
  rocket: ["...xx...", "..xxxx..", "..xoox..", "..xxxx..", ".xxxxxx.", "xxxxxxxx", "x.xxxx.x", "...oo..."],
  coffee: [".o..o...", "..o..o..", "xxxxxx..", "xxxxxxxx", "xxxxxx.x", "xxxxxxxx", "xxxxxx..", ".xxxx..."],
  star: ["...xx...", "...xx...", "xxxxxxxx", ".xxxxxx.", "..xxxx..", ".xxxxxx.", ".xx..xx.", ".x....x."],
};
export const NAMES = Object.keys(SPRITES);

// Picked by name first (a side-project space gets headphones, eascend the slime, the lab a terminal).
export function defaultSprite(space) {
  const n = (space.name ?? "").toLowerCase();
  if (n.includes("side-project")) return "headphones";
  if (n.includes("eascend")) return "slime";
  if (space.machine || n.includes("lab")) return "terminal";
  let h = 0;
  for (const ch of space.id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return NAMES[3 + (h % (NAMES.length - 3))];
}

function runs(row) {
  const out = [];
  for (let i = 0; i < row.length;) {
    let j = i;
    while (j < row.length && row[j] === row[i]) j++;
    out.push([row[i], j - i]);
    i = j;
  }
  return out;
}

export function sprite(name, fill, { div, v_flex, h_flex }, px = 2) {
  const rows = SPRITES[name] ?? SPRITES.slime;
  const ink = { x: fill, o: "#ffffff", k: "#17181c" };
  return v_flex().flex_none().w(px * 8).h(px * rows.length).children(
    rows.map((row) => h_flex().flex_none().h(px).children(
      runs(row).map(([c, n]) => {
        const cell = div().flex_none().w(px * n).h(px);
        return c === "." ? cell : cell.bg(ink[c]);
      }),
    )),
  );
}
