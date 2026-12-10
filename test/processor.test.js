// Unit tests for the pixel processor. Run: node --test test/
const test = require('node:test');
const assert = require('node:assert/strict');
const MN = require('../extension/processor.js');

// ---------- tiny raster helpers ----------
function canvas(w, h, rgb = [255, 255, 255]) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) d.set([...rgb, 255], i * 4);
  return { w, h, d };
}
function rect(c, x0, y0, x1, y1, rgb) {
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) c.d.set(rgb, (y * c.w + x) * 4);
}
function ellipse(c, cx, cy, rx, ry, rgb, ring = 0) {
  for (let y = Math.floor(cy - ry); y <= cy + ry; y++) for (let x = Math.floor(cx - rx); x <= cx + rx; x++) {
    const v = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2;
    const inner = ring ? ((x - cx) / (rx - ring)) ** 2 + ((y - cy) / (ry - ring)) ** 2 : 2;
    if (v <= 1 && inner > 1) c.d.set(rgb, (y * c.w + x) * 4);
  }
}
// fake text: a row of letter-like shapes (bars and "O" rings with holes)
function text(c, x, y, n = 6, size = 18) {
  for (let k = 0; k < n; k++) {
    const lx = x + k * (size + 6);
    if (k % 2) ellipse(c, lx + size / 2, y + size / 2, size / 2, size / 2, [0, 0, 0], 4);
    else rect(c, lx, y, lx + 5, y + size, [0, 0, 0]);
  }
}
const px = (c, x, y) => Array.from(c.d.slice((y * c.w + x) * 4, (y * c.w + x) * 4 + 3));
const run = (c, o) => MN.processPixels(c.d, c.w, c.h, o);
const DARK = MN.hexToRgb(MN.DEFAULTS.darkColor);
const BUB = MN.hexToRgb(MN.DEFAULTS.bubbleColor);
const lum = ([r, g, b]) => (r * 77 + g * 150 + b * 29) >> 8;

// a typical page: white gutter, colored panel with a face, white eye highlight,
// white shirt cut by the slice bottom, and a speech bubble with text
function page() {
  const c = canvas(400, 600);
  rect(c, 20, 40, 380, 560, [0, 0, 0]);                 // panel border
  rect(c, 23, 43, 377, 557, [110, 160, 210]);           // panel fill (sky blue)
  ellipse(c, 200, 300, 60, 70, [0, 0, 0]);              // face outline
  ellipse(c, 200, 300, 57, 67, [248, 214, 186]);        // skin
  ellipse(c, 180, 290, 10, 10, [0, 0, 0]);
  ellipse(c, 180, 290, 8, 8, [255, 255, 255]);          // eye white (enclosed, no text)
  ellipse(c, 290, 120, 80, 45, [0, 0, 0]);              // bubble outline
  ellipse(c, 290, 120, 77, 42, [255, 255, 255]);        // bubble inside
  text(c, 230, 110, 5, 16);
  return c;
}

test('gutter spanning the image becomes the dark color', () => {
  const c = page();
  const r = run(c);
  assert.equal(r.changed, true);
  assert.deepEqual(px(c, 5, 5), DARK);
  assert.deepEqual(px(c, 395, 580), DARK);
});

test('colored artwork is bit-identical', () => {
  const c = page(), before = page();
  run(c);
  for (const [x, y] of [[50, 500], [200, 330], [370, 60 + 300], [100, 200]]) {
    assert.deepEqual(px(c, x, y), px(before, x, y), `pixel ${x},${y}`);
  }
});

test('white highlight inside the art is kept', () => {
  const c = page();
  run(c);
  assert.deepEqual(px(c, 180, 290), [255, 255, 255]);
});

test('speech bubble gets the bubble color and its text turns light', () => {
  const c = page();
  const r = run(c);
  assert.equal(r.bubbles, 1);
  assert.deepEqual(px(c, 290, 155), BUB);         // bubble background
  assert.ok(lum(px(c, 232, 118)) > 200, 'bar glyph should be light');
});

test('holes inside letters follow the bubble background', () => {
  const c = page();
  run(c);
  // second glyph is an "O" ring centred at (230+22+8, 110+8)
  assert.deepEqual(px(c, 260, 118), BUB);
});

test('text written directly on the gutter is inverted', () => {
  const c = page();
  text(c, 40, 10, 6, 18);
  run(c);
  assert.deepEqual(px(c, 5, 5), DARK);
  assert.ok(lum(px(c, 42, 18)) > 200);
});

test('white area touching only one edge (e.g. shirt cut by the slice) is kept', () => {
  const c = canvas(300, 300, [90, 60, 120]);
  rect(c, 100, 150, 200, 300, [255, 255, 255]);   // touches bottom edge only
  const r = run(c);
  assert.equal(r.changed, false);
  assert.deepEqual(px(c, 150, 299), [255, 255, 255]);
});

test('bubbles option off leaves bubbles white', () => {
  const c = page();
  run(c, { bubbles: false });
  assert.deepEqual(px(c, 290, 155), [255, 255, 255]);
  assert.deepEqual(px(c, 5, 5), DARK);
});

test('image without white reports unchanged and is not touched at all', () => {
  const c = canvas(300, 200, [40, 90, 150]);
  ellipse(c, 150, 100, 60, 40, [220, 80, 60]);
  const copy = c.d.slice();
  const r = run(c);
  assert.equal(r.changed, false);
  assert.deepEqual(c.d, copy);
});

test('light gray below the threshold is not treated as white', () => {
  const c = canvas(200, 200, [220, 220, 220]);
  rect(c, 50, 50, 150, 150, [200, 60, 60]);
  assert.equal(run(c).changed, false);
  const c2 = canvas(200, 200, [220, 220, 220]);
  rect(c2, 50, 50, 150, 150, [200, 60, 60]);
  assert.equal(run(c2, { threshold: 210 }).changed, true);
});

test('near-white with color tint (light sky) is not treated as white', () => {
  const c = canvas(200, 200, [215, 235, 255]);
  assert.equal(run(c).changed, false);
});

test('transparent pixels are left alone', () => {
  const c = canvas(200, 200);
  rect(c, 0, 0, 200, 50, [0, 0, 0]);
  for (let i = 0; i < 200 * 50; i++) c.d[i * 4 + 3] = 0;
  run(c);
  assert.equal(c.d[3], 0);
  assert.deepEqual(px(c, 10, 10), [0, 0, 0]);
  assert.deepEqual(px(c, 10, 150), DARK);
});

test('custom colors are applied', () => {
  const c = page();
  run(c, { darkColor: '#000000', bubbleColor: '#101820', textColor: '#ffffff' });
  assert.deepEqual(px(c, 5, 5), [0, 0, 0]);
  assert.deepEqual(px(c, 290, 155), [16, 24, 32]);
});

test('anti-aliased edge pixels next to the gutter are darkened smoothly', () => {
  const c = canvas(300, 300);
  rect(c, 50, 50, 250, 250, [0, 0, 0]);
  rect(c, 52, 52, 248, 248, [100, 140, 200]);
  rect(c, 49, 50, 50, 250, [200, 200, 200]); // light-gray AA column left of the border
  run(c);
  const v = px(c, 49, 100);
  assert.ok(lum(v) <= lum(DARK), `AA pixel should not be brighter than background, got ${v}`);
});

test('empty and tiny inputs do not throw', () => {
  assert.equal(MN.processPixels(new Uint8ClampedArray(0), 0, 0).changed, false);
  const c = canvas(1, 1);
  assert.doesNotThrow(() => run(c));
});

test('performance: 800x8400 strip under 1s and output is deterministic', () => {
  const c = canvas(800, 8400, [120, 80, 160]);
  for (let i = 0; i < 6; i++) {
    rect(c, 0, i * 1400, 800, i * 1400 + 120, [255, 255, 255]);
    ellipse(c, 560, i * 1400 + 380, 200, 80, [0, 0, 0]);
    ellipse(c, 560, i * 1400 + 380, 197, 77, [255, 255, 255]);
    text(c, 420, i * 1400 + 370, 10, 20);
  }
  const a = c.d.slice();
  const t = performance.now();
  const r = run(c);
  const ms = performance.now() - t;
  assert.equal(r.gutters, 6);
  assert.equal(r.bubbles, 6);
  assert.ok(ms < 1000, `took ${ms.toFixed(0)}ms`);
  MN.processPixels(a, 800, 8400, {});
  assert.deepEqual(a, c.d);
});

// ---------- regressions found on real webtoon panels ----------

test('touching letters (a whole word as one blob) are still inverted', () => {
  const c = page();
  // a word of 6 letters joined by a baseline stroke, 110px wide (> single-glyph size)
  rect(c, 236, 128, 346, 131, [0, 0, 0]);
  text(c, 236, 113, 5, 16);
  run(c);
  assert.ok(lum(px(c, 300, 129)) > 200, 'joined baseline should be light');
});

test('text touching the bubble outline is inverted, the outline is not', () => {
  const c = canvas(400, 300);
  rect(c, 60, 60, 340, 240, [0, 0, 0]);          // square bubble outline 3px
  rect(c, 63, 63, 337, 237, [255, 255, 255]);
  text(c, 120, 140, 6, 18);
  rect(c, 300, 140, 337, 146, [0, 0, 0]);        // a stroke that runs into the right outline
  run(c);
  assert.ok(lum(px(c, 320, 143)) > 200, 'stroke joined to outline should be light');
  assert.ok(lum(px(c, 61, 150)) < 60, 'left outline stays dark');
  assert.ok(lum(px(c, 200, 61)) < 60, 'top outline stays dark');
});

test('gutter with a 1px frame line at the image edge is still a gutter', () => {
  const c = page();
  rect(c, 0, 0, 1, 600, [20, 20, 20]);           // frame line on the left edge
  run(c);
  assert.deepEqual(px(c, 10, 10), DARK);
});

test('gutter split in two by a bubble is darkened on both sides', () => {
  const c = canvas(400, 400, [110, 160, 210]);
  rect(c, 0, 0, 400, 120, [255, 255, 255]);       // white strip at the top
  ellipse(c, 200, 110, 70, 60, [0, 0, 0]);        // bubble crossing the strip's bottom edge
  ellipse(c, 200, 110, 67, 57, [255, 255, 255]);
  text(c, 150, 100, 4, 16);
  run(c);
  assert.deepEqual(px(c, 20, 20), DARK);
  assert.deepEqual(px(c, 380, 20), DARK);
  assert.deepEqual(px(c, 200, 150), BUB);
});

test('white-to-color gradient blends smoothly instead of a hard cut', () => {
  const c = canvas(200, 300);
  for (let y = 100; y < 300; y++) {                // gray ramp 255 -> 100 below the white band
    const v = Math.round(255 - (y - 100) * 0.775);
    rect(c, 0, y, 200, y + 1, [v, v, v + 10]);
  }
  run(c);
  const L = y => lum(px(c, 100, y));
  // no jump bigger than 25 levels between neighbouring rows in the transition
  for (let y = 95; y < 220; y++) assert.ok(Math.abs(L(y + 1) - L(y)) <= 25, `jump at row ${y}: ${L(y)} -> ${L(y + 1)}`);
});

test('colorful art floating in the gutter is not treated as text', () => {
  const c = page();
  ellipse(c, 300, 20, 12, 12, [200, 40, 40]);    // red blob in the gutter (e.g. SFX)
  run(c);
  assert.deepEqual(px(c, 300, 20), [200, 40, 40]);
});

// ---------- art protection (pale skin, haze, overflow out of panels, gaps in line art) ----------

function noisy(c, x0, y0, x1, y1, base, amp, seed = 1) {
  let s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const v = Math.round(base + (rnd() - 0.5) * 2 * amp);
    c.d.set([v, v, v], (y * c.w + x) * 4);
  }
}

test('pale face with eyes and mouth is not mistaken for a speech bubble', () => {
  const c = canvas(400, 400, [90, 70, 60]);
  ellipse(c, 200, 200, 120, 150, [0, 0, 0]);
  for (let y = 53; y < 348; y++) for (let x = 83; x < 318; x++) {        // shaded pale skin, ~246 mean
    const v = ((x - 200) / 117) ** 2 + ((y - 200) / 147) ** 2;
    if (v < 1) { const L = Math.round(252 - 12 * v); c.d.set([L, L, L - 1], (y * 400 + x) * 4); }
  }
  ellipse(c, 160, 170, 14, 8, [20, 20, 20]); ellipse(c, 240, 170, 14, 8, [20, 20, 20]);  // eyes
  rect(c, 175, 260, 225, 266, [30, 20, 20]);                                           // mouth
  const before = c.d.slice();
  run(c);
  assert.deepEqual(px(c, 200, 120), Array.from(before.slice((120 * 400 + 200) * 4, (120 * 400 + 200) * 4 + 3)));
  assert.deepEqual(px(c, 160, 170), [20, 20, 20]);
});

test('soft white haze/clouds reaching two edges are not a gutter', () => {
  const c = canvas(300, 300, [120, 160, 210]);
  for (let y = 0; y < 300; y++) for (let x = 0; x < 300; x++) {          // haze fading softly into the sky
    const t = Math.min(1, Math.hypot(x, y) / 200);
    const L = Math.round(255 - t * 100);
    if (t < 1) c.d.set([L, Math.min(255, L + 3), Math.min(255, L + 8)], (y * 300 + x) * 4);
  }
  assert.equal(run(c).changed, false);
});

test('black art spilling out of a panel stays as drawn; "!!" and gutter text are inverted', () => {
  const c = canvas(400, 500);
  rect(c, 40, 200, 360, 460, [0, 0, 0]); rect(c, 43, 203, 357, 457, [100, 150, 210]);   // panel
  for (const [x, y] of [[150, 120], [220, 90], [290, 130]]) rect(c, x, y, x + 6, y + 30, [20, 20, 25]); // loose hair strands
  rect(c, 180, 150, 230, 260, [25, 22, 30]);                                           // hair crossing the panel border
  for (const x of [60, 80]) { rect(c, x, 470, x + 6, 488, [0, 0, 0]); rect(c, x, 492, x + 6, 498, [0, 0, 0]); } // "!!"
  text(c, 120, 20, 8, 18);                                                             // narration in the gutter
  run(c);
  assert.deepEqual(px(c, 153, 135), [20, 20, 25], 'hair strand untouched');
  assert.deepEqual(px(c, 200, 170), [25, 22, 30], 'overflowing hair untouched');
  assert.ok(lum(px(c, 62, 478)) > 200, '"!" bar inverted');
  assert.ok(lum(px(c, 62, 495)) > 200, '"!" dot inverted');
  assert.ok(lum(px(c, 122, 28)) > 200, 'gutter text inverted');
});

test('white shirt leaking into the gutter through a small gap in its outline stays white', () => {
  const c = canvas(400, 500);
  rect(c, 40, 40, 360, 300, [0, 0, 0]); rect(c, 43, 43, 357, 297, [100, 150, 210]);   // panel
  rect(c, 117, 197, 283, 403, [0, 0, 0]); rect(c, 120, 200, 280, 400, [252, 252, 252]); // shirt over the panel edge
  rect(c, 198, 400, 202, 403, [255, 255, 255]);                                        // 4px gap at the bottom
  run(c);
  assert.deepEqual(px(c, 200, 350), [252, 252, 252]);
  assert.deepEqual(px(c, 10, 480), DARK);
});

test('large lettering: the big hole of an O follows the bubble background', () => {
  const c = canvas(500, 400, [100, 150, 210]);
  ellipse(c, 250, 200, 200, 120, [0, 0, 0]); ellipse(c, 250, 200, 197, 117, [255, 255, 255]);
  rect(c, 120, 170, 140, 240, [0, 0, 0]); rect(c, 150, 170, 170, 240, [0, 0, 0]);
  ellipse(c, 230, 205, 36, 36, [0, 0, 0], 12);                                         // big "O", hole radius 24
  rect(c, 290, 170, 310, 240, [0, 0, 0]); rect(c, 320, 170, 340, 240, [0, 0, 0]);
  const r = run(c);
  assert.equal(r.bubbles, 1);
  assert.deepEqual(px(c, 230, 205), BUB, 'hole of the O');
  assert.ok(lum(px(c, 200, 205)) > 200, 'ring of the O');
});

// ---------- cases from a real reader page (burst bubble over a panel border, bubble cut by the image edge) ----------

function burst(c, cx, cy, r, len, n) {
  for (let k = 0; k < n; k++) {
    const t = 2 * Math.PI * k / n, dx = Math.cos(t), dy = Math.sin(t);
    for (let s = r; s < r + len; s++) for (let o = -1; o <= 1; o++) {
      const x = Math.round(cx + dx * s - dy * o * 0.5), y = Math.round(cy + dy * s + dx * o * 0.5);
      if (x >= 0 && y >= 0 && x < c.w && y < c.h) c.d.set([0, 0, 0], (y * c.w + x) * 4);
    }
  }
}

test('burst bubble over a panel border: white inside the panel is not pulled into the gutter', () => {
  const c = canvas(800, 900);
  rect(c, 0, 400, 800, 404, [0, 0, 0]);                       // panel top border (gutter above)
  rect(c, 0, 404, 800, 900, [90, 140, 200]);                  // panel art
  rect(c, 500, 404, 800, 700, [255, 255, 255]);               // white area inside the panel (hair / background)
  ellipse(c, 450, 380, 170, 120, [255, 255, 255]);            // bubble interior over the border
  burst(c, 450, 380, 170, 30, 120);                           // radial burst lines, open gaps everywhere
  for (let line = 0; line < 3; line++) text(c, 360, 340 + line * 30, 8, 18);
  const r = run(c);
  assert.ok(r.openBubbles >= 1, 'burst bubble found');
  assert.deepEqual(px(c, 700, 600), [255, 255, 255], 'white inside the panel kept');
  assert.deepEqual(px(c, 20, 20), DARK, 'gutter dark');
  assert.deepEqual(px(c, 450, 300), BUB, 'bubble interior');
  assert.ok(lum(px(c, 362, 348)) > 200, 'text inverted');
});

test('bubble cut by the image edge with its tail opening into the panel stays a bubble', () => {
  const c = canvas(600, 700);
  rect(c, 0, 150, 600, 154, [0, 0, 0]);                       // panel border
  rect(c, 0, 154, 600, 700, [200, 235, 215]);                 // light panel background
  rect(c, 0, 300, 600, 700, [60, 70, 120]);
  ellipse(c, 60, 200, 140, 90, [0, 0, 0]);                    // bubble crossing the left edge and the border
  ellipse(c, 60, 200, 137, 87, [255, 255, 255]);
  rect(c, 150, 270, 175, 300, [255, 255, 255]);               // tail gap opening downwards into the panel
  for (let line = 0; line < 3; line++) text(c, 10, 160 + line * 28, 7, 16);
  run(c);
  assert.deepEqual(px(c, 400, 200), [200, 235, 215], 'panel background untouched');
  assert.deepEqual(px(c, 40, 260), BUB, 'bubble interior');
});

// ---------- v1.6 ----------

// a black & white manga page: paper, ink outlines, screentone dots, a bubble
function mangaPage() {
  const c = canvas(600, 800);
  rect(c, 20, 20, 580, 24, [0, 0, 0]); rect(c, 20, 20, 24, 780, [0, 0, 0]);
  rect(c, 576, 20, 580, 780, [0, 0, 0]); rect(c, 20, 776, 580, 780, [0, 0, 0]);
  for (let y = 300; y < 700; y++) for (let x = 60; x < 540; x++) if (x % 4 === 0 && y % 4 === 0) c.d.set([0, 0, 0], (y * c.w + x) * 4);
  for (let y = 420; y < 560; y++) for (let x = 100; x < 400; x++) c.d.set((x + y) % 3 ? [150, 150, 150] : [40, 40, 40], (y * c.w + x) * 4);
  ellipse(c, 300, 150, 120, 70, [0, 0, 0]); ellipse(c, 300, 150, 117, 67, [255, 255, 255]);
  text(c, 220, 140, 6, 16);
  return c;
}

test('black & white manga page: the whole page is inverted (paper dark, ink light)', () => {
  const c = mangaPage();
  const r = run(c);
  assert.equal(r.inverted, true);
  assert.deepEqual(px(c, 5, 5), DARK, 'paper');
  assert.ok(lum(px(c, 21, 400)) > 200, 'ink border turns light');
});

test('grayscale page with smooth shading is not treated as manga', () => {
  const c = canvas(600, 800);
  for (let y = 200; y < 700; y++) for (let x = 0; x < 600; x++) { const v = 60 + Math.round(120 * x / 600); c.d.set([v, v, v], (y * c.w + x) * 4); }
  const r = run(c);
  assert.notEqual(r.inverted, true);
});

test('colored page is never inverted, and grayPages:false turns inversion off', () => {
  const c = page();
  assert.notEqual(run(c).inverted, true);
  const m = mangaPage();
  assert.notEqual(run(m, { grayPages: false }).inverted, true);
});

test('art overlapping a bubble (a head drawn over its edge): hatching pockets keep their white', () => {
  const c = canvas(500, 500, [255, 255, 255]);
  rect(c, 0, 300, 500, 500, [80, 110, 160]);                  // panel below (gutter above)
  rect(c, 0, 296, 500, 300, [0, 0, 0]);
  ellipse(c, 250, 140, 160, 100, [0, 0, 0]); ellipse(c, 250, 140, 157, 97, [255, 255, 255]);
  for (let line = 0; line < 2; line++) text(c, 160, 80 + line * 26, 7, 16);
  // head over the bubble's lower edge: outline circle with hair strokes inside
  ellipse(c, 250, 215, 45, 45, [0, 0, 0], 3);
  for (let k = 0; k < 7; k++) rect(c, 218 + k * 10, 180, 221 + k * 10, 230, [0, 0, 0]);
  run(c);
  assert.deepEqual(px(c, 224, 205), [255, 255, 255], 'pocket between hair strokes stays white');
  assert.deepEqual(px(c, 250, 60), BUB, 'bubble itself is dark');
});

test('a pale face with one small mark is not a tiny "!" bubble', () => {
  const c = canvas(500, 500, [255, 255, 255]);
  rect(c, 30, 30, 470, 470, [0, 0, 0]); rect(c, 33, 33, 467, 467, [235, 200, 180]);
  ellipse(c, 250, 250, 80, 90, [0, 0, 0]); ellipse(c, 250, 250, 77, 87, [255, 255, 255]);   // white cheek area
  rect(c, 300, 300, 304, 306, [0, 0, 0]);                       // a speck near its edge
  run(c);
  assert.deepEqual(px(c, 240, 240), [255, 255, 255]);
});

test('narration on the gutter between two close panels is gutter text, not an open bubble', () => {
  const c = canvas(800, 700);
  rect(c, 40, 40, 760, 300, [0, 0, 0]); rect(c, 43, 43, 757, 297, [120, 170, 220]);
  rect(c, 40, 360, 760, 660, [0, 0, 0]); rect(c, 43, 363, 757, 657, [60, 40, 80]);
  text(c, 230, 320, 14, 18);
  const r = run(c);
  assert.ok(!r.openBubbles, 'no open bubble');
  assert.deepEqual(px(c, 400, 312), DARK, 'gutter around the text stays the gutter color');
  assert.ok(lum(px(c, 232, 328)) > 200, 'text inverted');
});

// ---------- bubbles with a soft drop shadow on a white page ----------

// soft shadow around an ellipse: full strength on the ellipse, fading to nothing `spread` px further out
function shadow(c, cx, cy, rx, ry, spread, rgb) {
  const ox = rx + spread, oy = ry + spread;
  for (let y = Math.max(0, Math.floor(cy - oy)); y <= Math.min(c.h - 1, cy + oy); y++) for (let x = Math.max(0, Math.floor(cx - ox)); x <= Math.min(c.w - 1, cx + ox); x++) {
    const vi = Math.hypot((x - cx) / rx, (y - cy) / ry), vo = Math.hypot((x - cx) / ox, (y - cy) / oy);
    if (vo >= 1) continue;
    const a = vi <= 1 ? 1 : 1 - (vi - 1) / (vi - vo), p = (y * c.w + x) * 4;
    for (let ch = 0; ch < 3; ch++) c.d[p + ch] = Math.round(c.d[p + ch] + (rgb[ch] - c.d[p + ch]) * a);
  }
}
const CREAM = [244, 226, 178], GOLD = [212, 175, 55];
const SHADOW_BUBBLES = [[250, 220, 170, 105], [540, 560, 180, 110], [270, 880, 165, 100]];
// gold-outlined bubble whose cream shadow falls down and to the right
function shadowBubble(c, cx, cy, rx, ry, lines = 3) {
  shadow(c, cx + 8, cy + 12, rx, ry, 28, CREAM);
  ellipse(c, cx, cy, rx, ry, GOLD);
  ellipse(c, cx, cy, rx - 3, ry - 3, [255, 255, 255]);
  for (let line = 0; line < lines; line++) text(c, cx - 95, cy - 40 + line * 30, 8, 18);
}
// a white page reaching all four image edges, three such bubbles, a small art panel cut by the bottom edge
function shadowPage() {
  const c = canvas(800, 1282);
  for (const b of SHADOW_BUBBLES) shadowBubble(c, ...b);
  rect(c, 480, 1080, 760, 1282, [0, 0, 0]); rect(c, 483, 1083, 757, 1282, [90, 140, 200]);
  return c;
}

test('white page around bubbles with a soft drop shadow is a gutter', () => {
  const c = shadowPage(), before = shadowPage();
  const r = run(c);
  assert.equal(r.bubbles, 3);
  assert.equal(r.gutters, 1);
  for (const [x, y] of [[5, 5], [795, 5], [5, 1277], [795, 1277], [650, 300], [100, 1100]]) assert.deepEqual(px(c, x, y), DARK, `page at ${x},${y}`);
  for (const [cx, cy, , ry] of SHADOW_BUBBLES) assert.deepEqual(px(c, cx, cy - ry + 20), BUB, 'bubble interior');
  assert.ok(lum(px(c, 157, 189)) > 200, 'bubble text inverted');
  // artwork: the panel, the gold outline and the deep part of the shadow keep their exact pixels
  for (const [x, y] of [[600, 1200], [250, 324], [250, 330], [425, 232]]) assert.deepEqual(px(c, x, y), px(before, x, y), `art pixel ${x},${y}`);
  assert.deepEqual(px(before, 250, 324), GOLD);
  assert.deepEqual(px(before, 250, 330), CREAM);
});

test('a soft drop shadow fades into the dark page without a hard cut', () => {
  const c = shadowPage();
  run(c);
  const L = y => lum(px(c, 250, y));
  assert.deepEqual(px(c, 250, 420), DARK);
  // straight down from the first bubble: outline at 325, shadow until 365, then page
  for (let y = 327; y < 420; y++) assert.ok(Math.abs(L(y + 1) - L(y)) <= 64, `jump at row ${y}: ${L(y)} -> ${L(y + 1)}`);
});

test('one bubble on the page is not recognised: the page still turns dark', () => {
  const c = canvas(800, 1282);
  SHADOW_BUBBLES.forEach((b, i) => shadowBubble(c, ...b, i < 2 ? 3 : 0));   // the third has no text: not a bubble
  const r = run(c);
  assert.equal(r.bubbles, 2);
  assert.equal(r.gutters, 1);
  assert.deepEqual(px(c, 5, 5), DARK);
  assert.deepEqual(px(c, 270, 880), [255, 255, 255], 'the empty oval is left alone');
});

// ---------- the bare page: blank bands of printed white from side to side, whatever fades into it ----------

test('soft-edged cream shapes on a white page: the page turns dark, the shapes keep their color', () => {
  const mk = () => { const c = canvas(800, 1282); for (const [cx, cy, rx, ry] of SHADOW_BUBBLES) shadow(c, cx, cy, rx, ry, 20, CREAM); return c; };
  const c = mk(), before = mk();
  const r = run(c);
  assert.equal(r.gutters, 1);
  assert.equal(r.bubbles, 0);
  for (const [x, y] of [[5, 5], [795, 1277], [650, 300]]) assert.deepEqual(px(c, x, y), DARK, `page at ${x},${y}`);
  for (const [cx, cy, , ry] of SHADOW_BUBBLES) {
    assert.deepEqual(px(c, cx, cy), CREAM, 'the middle of a shape');
    assert.deepEqual(px(c, cx, cy + ry - 5), px(before, cx, cy + ry - 5), 'a shape near its rim');
  }
  const L = y => lum(px(c, 250, y));
  for (let y = 220; y < 420; y++) assert.ok(Math.abs(L(y + 1) - L(y)) <= 64, `jump at row ${y}: ${L(y)} -> ${L(y + 1)}`);
});

test('soft shapes far from the one bubble of a white page: page dark, bubble found, shapes kept', () => {
  const c = canvas(800, 1282);
  ellipse(c, 400, 160, 130, 80, [0, 0, 0]); ellipse(c, 400, 160, 127, 77, [255, 255, 255]);   // one plain bubble, no shadow
  for (let line = 0; line < 2; line++) text(c, 305, 135 + line * 30, 8, 18);
  for (const [cx, cy, rx, ry] of [[250, 520, 170, 105], [540, 860, 180, 110], [270, 1130, 165, 90]]) shadow(c, cx, cy, rx, ry, 20, CREAM);
  const r = run(c);
  assert.equal(r.gutters, 1);
  assert.equal(r.bubbles, 1);
  assert.deepEqual(px(c, 5, 5), DARK, 'page');
  assert.deepEqual(px(c, 400, 100), BUB, 'bubble');
  assert.deepEqual(px(c, 250, 520), CREAM, 'haze');
  assert.deepEqual(px(c, 250, 700), DARK, 'page next to the haze');
});

test('soft haze running down the whole image leaves no blank band: nothing is touched', () => {
  const c = canvas(800, 600);
  for (let y = 0; y < 600; y++) for (let x = 300; x < 500; x++) {
    const t = 1 - Math.abs(x - 400) / 100;
    c.d.set([Math.round(255 - t * 120), Math.round(255 - t * 80), Math.round(255 - t * 30)], (y * 800 + x) * 4);
  }
  const copy = c.d.slice();
  assert.equal(run(c).changed, false);
  assert.deepEqual(c.d, copy);
});

test('the soft blend never climbs back up: a lighter middle inside a soft shape is kept', () => {
  const mk = () => { const c = canvas(800, 1000); shadow(c, 400, 500, 250, 180, 30, CREAM); shadow(c, 400, 500, 120, 60, 80, [255, 255, 255]); return c; };
  const c = mk(), before = mk();
  run(c);
  assert.deepEqual(px(c, 5, 5), DARK);
  assert.notDeepEqual(px(c, 400, 705), px(before, 400, 705), 'the outer rim fades into the dark page');
  for (const [x, y] of [[400, 500], [400, 620], [560, 500], [400, 560]]) assert.deepEqual(px(c, x, y), px(before, x, y), `inside the shape at ${x},${y}`);
});

// ---------- a panel drawn without a border still ends on a straight line ----------

// sky-blue panel without a border on a white page
function barePanel() {
  const c = canvas(800, 1200);
  rect(c, 100, 300, 700, 800, [90, 140, 200]);
  return c;
}

test('white art touching the edge of a borderless panel is walled off from the page and stays white', () => {
  const c = barePanel();
  ellipse(c, 400, 300, 110, 90, [255, 255, 255]); rect(c, 0, 0, 800, 300, [255, 255, 255]);   // a cloud at the panel's top edge
  const r = run(c);
  assert.equal(r.gutters, 1);
  for (const [x, y] of [[5, 5], [400, 250], [400, 1000], [50, 500]]) assert.deepEqual(px(c, x, y), DARK, `page at ${x},${y}`);
  for (const [x, y] of [[400, 340], [400, 305], [320, 320]]) assert.deepEqual(px(c, x, y), [255, 255, 255], `cloud at ${x},${y}`);
  assert.deepEqual(px(c, 200, 500), [90, 140, 200]);
});

test('a bubble standing on the edge of a borderless panel is still a bubble, with no white seam', () => {
  const c = barePanel();
  ellipse(c, 400, 370, 160, 100, [255, 255, 255]);                // no outline: its top opens into the page
  for (let l = 0; l < 3; l++) text(c, 305, 320 + l * 30, 8, 18);
  const r = run(c);
  assert.equal(r.bubbles, 1);
  assert.deepEqual(px(c, 400, 285), DARK, 'the part on the page');
  for (let y = 300; y <= 304; y++) assert.ok(lum(px(c, 400, y)) < 60, `seam at row ${y}`);
  assert.deepEqual(px(c, 400, 450), BUB, 'the part in the panel');
  assert.ok(lum(px(c, 307, 325)) > 200, 'its text is inverted');
});

test('large lettering on the page is not taken for a panel edge: no white is left between the letters', () => {
  // every letter of a line starts on the same straight line, like the top of a panel
  const bigText = (c, x0, y, n) => {
    for (let k = 0; k < n; k++) {
      const x = x0 + k * 44;
      rect(c, x, y, x + 36, y + 7, [0, 0, 0]);
      if (k % 2) rect(c, x + 14, y, x + 22, y + 48, [0, 0, 0]);
      else { rect(c, x, y, x + 8, y + 48, [0, 0, 0]); rect(c, x, y + 41, x + 36, y + 48, [0, 0, 0]); }
    }
  };
  const mk = () => { const c = canvas(800, 1000); rect(c, 100, 500, 700, 900, [90, 140, 200]); bigText(c, 30, 200, 17); bigText(c, 52, 270, 16); return c; };
  const c = mk(), before = mk();
  run(c);
  for (let y = 180; y < 340; y++) for (let x = 0; x < 800; x++) {
    const ink = px(before, x, y)[0] === 0;
    if (ink !== (lum(px(c, x, y)) > 200)) assert.fail(`${x},${y}: ${ink ? 'ink not inverted' : 'page left light'}`);
  }
});

// ---------- content boxes: where the page ends softly in a panel, the panel's box keeps its white ----------

// a panel as wide as the strip whose top fades into the page, with a blown-out white corridor opening onto the fade
function fadingPanel(corridor = true) {
  const c = canvas(800, 1400);
  for (let y = 400; y < 520; y++) {
    const t = (y - 400) / 120;
    rect(c, 0, y, 800, y + 1, [Math.round(255 - 165 * t), Math.round(255 - 115 * t), Math.round(255 - 55 * t)]);
  }
  rect(c, 0, 520, 800, 1000, [90, 140, 200]);
  if (corridor) rect(c, 340, 400, 460, 900, [255, 255, 255]);
  return c;
}

test('a panel fading into the page: the page is cut along the box of the panel, white art in it stays white', () => {
  const c = fadingPanel(), before = fadingPanel(), dbg = {};
  const r = run(c, { debug: dbg });
  assert.equal(r.changed, true);
  for (const [x, y] of [[5, 5], [400, 200], [400, 1100], [795, 1395]]) assert.deepEqual(px(c, x, y), DARK, `page at ${x},${y}`);
  assert.equal(dbg.boxes.length, 1);
  const [x0, y0, x1, y1] = dbg.boxes[0];
  assert.deepEqual([x0, x1, y1], [0, 799, 999]);
  assert.ok(y0 > 400 && y0 < 440, 'the box starts where the fade leaves white');
  for (const [x, y] of [[400, 450], [400, 700], [345, 895], [455, 600]]) assert.deepEqual(px(c, x, y), [255, 255, 255], `corridor at ${x},${y}`);
  for (let y = 520; y < 1000; y += 7) for (let x = 3; x < 800; x += 7) assert.deepEqual(px(c, x, y), px(before, x, y), `art at ${x},${y}`);
});

test('panelBox off: the page runs into the fading panel as far as its white goes', () => {
  const c = fadingPanel(), dbg = {};
  run(c, { panelBox: 'off', debug: dbg });
  assert.equal(dbg.boxes, undefined);
  for (const [x, y] of [[400, 200], [400, 450], [400, 700]]) assert.deepEqual(px(c, x, y), DARK, `at ${x},${y}`);
  assert.deepEqual(px(c, 100, 700), [90, 140, 200]);
});

// a hard-edged panel without a border, with a white notch in its top edge too wide to be a gap in that edge
function notchedPanel() {
  const c = canvas(800, 1400);
  rect(c, 0, 400, 800, 1000, [90, 140, 200]);
  rect(c, 200, 400, 600, 700, [255, 255, 255]);
  return c;
}

test('panelBox all: a hard-edged panel keeps its white too; auto and off let the page in', () => {
  for (const mode of ['auto', 'off']) {
    const c = notchedPanel();
    run(c, { panelBox: mode });
    assert.deepEqual(px(c, 400, 550), DARK, mode);
  }
  const c = notchedPanel(), dbg = {};
  run(c, { panelBox: 'all', debug: dbg });
  assert.deepEqual(dbg.boxes, [[0, 400, 799, 999]]);
  for (const [x, y] of [[400, 550], [205, 405], [595, 695]]) assert.deepEqual(px(c, x, y), [255, 255, 255], `notch at ${x},${y}`);
  for (const [x, y] of [[400, 200], [400, 399], [400, 1000], [400, 1300]]) assert.deepEqual(px(c, x, y), DARK, `page at ${x},${y}`);
  assert.deepEqual(px(c, 100, 700), [90, 140, 200]);
});

test('a caption standing on the edge of a borderless panel, over a wide white part of it, is still inverted', () => {
  // the letters used to split the wide notch into narrow gaps, which were walled: black letters on a dark page
  for (const mode of ['auto', 'all', 'off']) {
    const c = notchedPanel();
    text(c, 250, 389, 8, 20);
    const r = run(c, { panelBox: mode });
    assert.ok(r.glyphs > 500, `${mode}: the caption is text`);
    assert.ok(lum(px(c, 252, 392)) > 150 && lum(px(c, 252, 405)) > 150, `${mode}: its letters are light`);
    assert.deepEqual(px(c, 400, 200), DARK, mode);
    assert.deepEqual(px(c, 230, 395), DARK, mode);
    assert.deepEqual(px(c, 230, 405), DARK, `${mode}: no white behind the letters`);
    assert.deepEqual(px(c, 100, 700), [90, 140, 200], mode);
  }
});

test('panelBox all: bubbles and the text of the page are still found', () => {
  const c = canvas(800, 1400);
  rect(c, 0, 500, 800, 1100, [90, 140, 200]);
  ellipse(c, 400, 800, 150, 90, [0, 0, 0]);
  ellipse(c, 400, 800, 146, 86, [255, 255, 255]);
  for (let line = 0; line < 3; line++) text(c, 334, 762 + line * 28, 6, 16);
  text(c, 300, 200, 8, 18);   // narration on the bare page
  const before = px(c, 300, 205);
  const r = run(c, { panelBox: 'all', debug: {} });
  assert.equal(r.bubbles, 1);
  assert.deepEqual(px(c, 400, 875), BUB);
  assert.deepEqual(px(c, 100, 300), DARK);
  assert.ok(lum(px(c, 302, 205)) > 150 && lum(before) < 50, 'the narration is inverted');
  assert.deepEqual(px(c, 100, 800), [90, 140, 200]);
});

// a panel that fades into the page above and below, with a white room in it behind a narrow door onto the page
function roomBehindDoor() {
  const c = canvas(800, 1400);
  const fade = (y, t) => rect(c, 0, y, 800, y + 1, [Math.round(255 - 165 * t), Math.round(255 - 115 * t), Math.round(255 - 55 * t)]);
  for (let y = 400; y < 520; y++) fade(y, (y - 400) / 120);
  rect(c, 0, 520, 800, 1000, [90, 140, 200]);
  for (let y = 1000; y < 1120; y++) fade(y, (1120 - y) / 120);
  rect(c, 388, 400, 412, 560, [255, 255, 255]);   // the door, 24 px wide
  rect(c, 300, 540, 500, 740, [255, 255, 255]);   // the room, 200 px wide
  return c;
}

test('a soft-edged page does not pour through a narrow door into a wide white room (boxes off)', () => {
  const c = roomBehindDoor();
  const r = run(c, { panelBox: 'off' });
  assert.equal(r.changed, true);
  for (const [x, y] of [[400, 200], [5, 5], [400, 1300]]) assert.deepEqual(px(c, x, y), DARK, `page at ${x},${y}`);
  for (const [x, y] of [[400, 640], [310, 730], [490, 550], [400, 500]]) assert.deepEqual(px(c, x, y), [255, 255, 255], `room at ${x},${y}`);
  // without the opening it does: this is what the stage is for
  const d = roomBehindDoor();
  run(d, { panelBox: 'off', noOpen: true });
  assert.deepEqual(px(d, 400, 640), DARK);
});

test('ink that fades out softly (a fuzzy outline, a shadow) does not make a box: the page around it is dark', () => {
  const c = canvas(800, 1200);
  shadow(c, 400, 600, 200, 150, 40, [0, 0, 0]);   // a black blot with a soft rim
  const dbg = {};
  run(c, { debug: dbg });
  assert.equal((dbg.boxes || []).length, 0);
  for (const [x, y] of [[5, 5], [400, 380], [130, 600], [400, 1000]]) assert.deepEqual(px(c, x, y), DARK, `page at ${x},${y}`);
  assert.deepEqual(px(c, 400, 600), [0, 0, 0]);
});

// ---------- bubbles on light gray paper (a second pass around the gray tone of the page) ----------

// black page, one art panel, and a light gray bubble with three lines of text
function grayPage(tone = 230) {
  const c = canvas(800, 1200, [0, 0, 0]);
  rect(c, 100, 500, 700, 900, [90, 140, 200]);
  ellipse(c, 400, 200, 200, 110, [40, 40, 40]); ellipse(c, 400, 200, 197, 107, [tone, tone, tone]);
  for (let l = 0; l < 3; l++) text(c, 305, 160 + l * 30, 8, 18);
  return c;
}

test('a light gray bubble on a dark page gets the bubble color and its text turns light', () => {
  const c = grayPage();
  const r = run(c);
  assert.equal(r.bubbles, 1);
  assert.equal(r.toneBubbles, 1);
  assert.deepEqual(px(c, 400, 280), BUB);
  assert.ok(lum(px(c, 307, 165)) > 200, 'text inverted');
  assert.deepEqual(px(c, 400, 700), [90, 140, 200]);
  assert.deepEqual(px(c, 5, 5), [0, 0, 0]);
});

test('light gray bubbles of two different tones on one page are both found', () => {
  const c = grayPage(230);
  ellipse(c, 400, 1050, 200, 110, [40, 40, 40]); ellipse(c, 400, 1050, 197, 107, [213, 213, 213]);
  for (let l = 0; l < 3; l++) text(c, 305, 1010 + l * 30, 8, 18);
  assert.equal(run(c).toneBubbles, 2);
  assert.deepEqual(px(c, 400, 280), BUB);
  assert.deepEqual(px(c, 400, 1130), BUB);
});

test('flat gray art and gray boxes with white-stroked lettering are not gray bubbles', () => {
  const c = grayPage();
  rect(c, 150, 950, 450, 1150, [230, 230, 230]);                                           // a gray door with two marks on it
  rect(c, 200, 1000, 204, 1060, [30, 30, 30]); rect(c, 330, 1050, 336, 1056, [30, 30, 30]);
  rect(c, 480, 1000, 780, 1150, [230, 230, 230]);                                          // a caption: black letters, white stroke
  for (let l = 0; l < 2; l++) for (let k = 0; k < 8; k++) {
    const x = 510 + k * 30, y = 1040 + l * 40;
    rect(c, x - 3, y - 3, x + 11, y + 23, [255, 255, 255]); rect(c, x, y, x + 8, y + 20, [0, 0, 0]);
  }
  const before = c.d.slice();
  assert.equal(run(c).toneBubbles, 1);
  const same = (x0, y0, x1, y1) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) for (let ch = 0; ch < 3; ch++) if (c.d[(y * 800 + x) * 4 + ch] !== before[(y * 800 + x) * 4 + ch]) return false; return true; };
  assert.ok(same(140, 940, 460, 1160), 'door');
  assert.ok(same(470, 990, 790, 1160), 'caption');
});

test('a light gray bubble is left alone when bubbles are off', () => {
  const c = grayPage(), copy = c.d.slice();
  run(c, { bubbles: false });
  assert.deepEqual(c.d, copy);
});
