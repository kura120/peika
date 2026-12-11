// The desktop behind Peika (component 8:2, "Backdrop · desktop") and the
// full-screen video of the Quiet screen (10:655), both drawn from the file's
// numbers.

import { h, figmaLinear } from "./dom";

// Code lines of the editor (8:13 … 8:77): x, y, width, colour; 7 px high, radius 3, 55 %.
const CODE = `250,62,30,c792ea 264,83,61,82aaff 335,83,78,c3e88d 423,83,95,f78c6c 528,83,112,89ddff
278,104,92,c3e88d 380,104,109,f78c6c 499,104,126,89ddff 292,125,123,f78c6c 425,125,140,89ddff
306,146,34,89ddff 250,167,65,676e95 325,167,82,c792ea 417,167,99,82aaff 526,167,116,c3e88d
264,188,96,c792ea 370,188,113,82aaff 493,188,130,c3e88d 278,209,127,82aaff 415,209,144,c3e88d
292,230,38,c3e88d 306,251,69,f78c6c 385,251,86,89ddff 481,251,103,676e95 594,251,120,c792ea
250,272,100,89ddff 360,272,117,676e95 487,272,134,c792ea 264,293,131,676e95 405,293,148,c792ea
278,314,42,c792ea 292,335,73,82aaff 375,335,90,c3e88d 475,335,107,f78c6c 592,335,124,89ddff
306,356,104,c3e88d 420,356,121,f78c6c 551,356,138,89ddff 250,377,135,f78c6c 395,377,32,89ddff
264,398,46,89ddff 278,419,77,676e95 365,419,94,c792ea 469,419,111,82aaff 590,419,128,c3e88d
292,440,108,c792ea 410,440,125,82aaff 545,440,142,c3e88d 306,461,139,82aaff 455,461,36,c3e88d
250,482,50,c3e88d 264,503,81,f78c6c 355,503,98,89ddff 463,503,115,676e95 588,503,132,c792ea
278,524,112,89ddff 400,524,129,676e95 539,524,146,c792ea 292,545,143,676e95 445,545,40,c792ea
306,566,54,c792ea 250,587,85,82aaff 345,587,102,c3e88d 457,587,119,f78c6c 586,587,136,89ddff`;
// The sidebar (8:78 … 8:89): x 24, every 24 px from y 62.
const SIDE = [90, 113, 136, 159, 112, 135, 158, 111, 134, 157, 110, 133];

const rgba = (hex: string, a: number): string =>
  `rgba(${parseInt(hex.slice(0, 2), 16)},${parseInt(hex.slice(2, 4), 16)},${parseInt(hex.slice(4, 6), 16)},${a})`;

/** A blurred ellipse (Figma layer blur r → CSS blur r / 2). */
function blob(x: number, y: number, d: number, color: string, blur: number): HTMLElement {
  // Figma cuts the blur r px beyond the shape (the filter region of its SVG
  // export), so the light ends a little sooner than in CSS: the same box clips it.
  return h(
    "i",
    { class: "abs", style: `left:${x - blur}px;top:${y - blur}px;width:${d + 2 * blur}px;height:${d + 2 * blur}px;overflow:hidden` },
    h("i", { class: "blob", style: `left:${blur}px;top:${blur}px;width:${d}px;height:${d}px;background:${color};filter:blur(${blur / 2}px)` }),
  );
}

export function buildWall(): HTMLElement {
  const win = h(
    "div",
    { class: "win stroke" },
    h("i", { class: "abs", style: "left:0;top:0;width:1000px;height:38px;background:#1e2130" }),
    h("i", { class: "abs", style: "left:16px;top:14px;width:10px;height:10px;border-radius:50%;background:rgba(248,113,113,0.8)" }),
    h("i", { class: "abs", style: "left:34px;top:14px;width:10px;height:10px;border-radius:50%;background:rgba(251,191,36,0.8)" }),
    h("i", { class: "abs", style: "left:52px;top:14px;width:10px;height:10px;border-radius:50%;background:rgba(74,222,128,0.8)" }),
    h("i", { class: "abs", style: "left:0;top:38px;width:220px;height:582px;background:#141620" }),
    h("div", { class: "t m12", style: "left:420px;top:12px;color:#8a8fa3" }, "summer-site — index.html"),
  );
  for (const item of CODE.split(/\s+/)) {
    const [x, y, w, c] = item.split(",");
    win.append(h("i", { class: "code", style: `left:${x}px;top:${y}px;width:${w}px;background:${rgba(c, 0.55)}` }));
  }
  SIDE.forEach((w, i) => win.append(h("i", { class: "code", style: `left:24px;top:${62 + 24 * i}px;width:${w}px;background:${rgba("8a8fa3", 0.35)}` })));

  const bar = h(
    "div",
    { class: "taskbar" },
    ...[
      ["5b8def", 0.75],
      ["f4f5fa", 0.25],
      ["7c5cff", 0.75],
      ["2dd4bf", 0.75],
      ["fdba8c", 0.75],
      ["f87171", 0.75],
    ].map(([c, a], i) => h("i", { style: `left:${620 + 38 * i}px;background:${rgba(String(c), Number(a))}` })),
    h("div", { class: "t m12", style: "left:1360px;top:16px;color:#d6d8e2" }, "7:22 PM"),
  );

  return h(
    "div",
    { id: "wall" },
    blob(820, -60, 620, "rgba(124,92,255,0.45)", 160),
    blob(-80, 520, 520, "rgba(45,212,191,0.22)", 160),
    blob(1080, 560, 480, "rgba(253,186,140,0.2)", 160),
    win,
    bar,
  );
}

export interface Video {
  readonly el: HTMLElement;
  readonly fill: HTMLElement;
  readonly time: HTMLElement;
}

export function buildVideo(): Video {
  const fill = h("i", { class: "abs", style: "left:48px;top:830px;width:520px;height:4px;border-radius:2px;background:rgba(255,255,255,0.9)" });
  const time = h("div", { class: "t m13 num", style: "left:48px;top:846px;color:rgba(255,255,255,0.8)" }, "18:04 / 47:12");
  const el = h(
    "div",
    { id: "video", style: `background:${figmaLinear([0.6, 0.8, 0], 1440, 900, [["#0d1f33", 0], ["#1f3347", 0.5], ["#523324", 1]])}` },
    blob(200, 120, 700, "rgba(30,122,140,0.55)", 120),
    blob(820, 300, 620, "rgba(232,161,92,0.45)", 120),
    blob(400, 560, 520, "rgba(11,34,51,0.8)", 120),
    h("i", { class: "abs", style: "left:0;top:600px;width:1440px;height:300px;background:linear-gradient(180deg, rgba(0,0,0,0) 0%, rgba(0,0,0,0.75) 100%)" }),
    h("div", { class: "t sb22", style: "left:48px;top:786px;color:#fff" }, "The coast at dusk"),
    h("i", { class: "abs", style: "left:48px;top:830px;width:1344px;height:4px;border-radius:2px;background:rgba(255,255,255,0.25)" }),
    fill,
    time,
  );
  return { el, fill, time };
}
