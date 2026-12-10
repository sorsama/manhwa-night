// Benchmark: per-bubble detection, glare removed, art safety and speed over a corpus of real strips.
// usage: node tools/eval/bench.js <listfile> <outdir> [--ref other/processor.js] [--sheets N] [--only substr] [--reps N]
//   MN_PROCESSOR=path/to/processor.js tests another version (default: extension/processor.js)
//   MN_OPTS='{"panelBox":"all"}' passes processor options to the run under test, as JSON (panelBox: 'auto' | 'all' |
//             'off', the user's setting; noOpen: no opening of soft-edged pages, which only exists to measure that stage)
//   --ref     also runs a second processor and reports, per slice, the pixels where the two outputs differ
//   --sheets  writes crops (original | result) of the N largest missed bubbles, and with --ref the N slices
//             that differ most (original | ref | new)
//   --reps    time each slice N times and keep the fastest (default 1)
// list lines: <imagePath>#y0-y1[\t<bubbleMask>#y0-y1[\t<info.json>]]
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
sharp.cache(false);

const OPTS = process.env.MN_OPTS ? JSON.parse(process.env.MN_OPTS) : {};   // processor options for this run, as JSON
const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf('--' + name); if (i < 0) return def; const v = args[i + 1]; args.splice(i, 2); return v; };
const refPath = opt('ref', null), nSheets = +opt('sheets', 0), only = opt('only', null), reps = +opt('reps', 1);
const [listFile, outDir] = args;
if (!listFile || !outDir) { console.error('usage: bench.js <listfile> <outdir> [--ref processor.js] [--sheets N] [--only substr] [--reps N]'); process.exit(1); }
const MN = require(path.resolve(process.env.MN_PROCESSOR || path.join(__dirname, '../../extension/processor.js')));
const REF = refPath ? require(path.resolve(refPath)) : null;
fs.mkdirSync(outDir, { recursive: true });

// whole strips are decoded once and sliced in memory
const stripCache = new Map();
async function strip(file, channels) {
  const key = file + ':' + channels;
  if (!stripCache.has(key)) {
    if (stripCache.size >= 4) stripCache.delete(stripCache.keys().next().value);
    let s = sharp(file, { limitInputPixels: false });
    s = channels === 1 ? s.extractChannel(0) : s.removeAlpha().toColourspace('srgb');
    const { data, info } = await s.raw().toBuffer({ resolveWithObject: true });
    stripCache.set(key, { data, w: info.width, h: info.height, ch: info.channels });
  }
  return stripCache.get(key);
}
async function loadRGBA(spec) {
  const [file, range] = spec.split('#');
  const s = await strip(file, 3);
  const [y0, y1] = range ? range.split('-').map(Number) : [0, s.h];
  const h = Math.min(y1, s.h) - y0, w = s.w, out = new Uint8ClampedArray(w * h * 4);
  for (let i = 0, p = y0 * w * s.ch, q = 0; i < w * h; i++, p += s.ch, q += 4) { out[q] = s.data[p]; out[q + 1] = s.data[p + 1]; out[q + 2] = s.data[p + 2]; out[q + 3] = 255; }
  return { data: out, w, h, y0 };
}
async function loadGray(spec, w, h) {
  const [file, range] = spec.split('#');
  const s = await strip(file, 1);
  const y0 = range ? +range.split('-')[0] : 0;
  return s.data.subarray(y0 * w, (y0 + h) * w);
}
const infoCache = new Map();
function textBoxes(file, y0, h) {
  if (!infoCache.has(file)) infoCache.set(file, JSON.parse(fs.readFileSync(file, 'utf8')).text_boxes || []);
  return infoCache.get(file).filter(b => b.y2 > y0 && b.y1 < y0 + h).map(b => [b.x1, b.y1 - y0, b.x2, b.y2 - y0]);
}

const lum = (a, p) => (a[p] * 77 + a[p + 1] * 150 + a[p + 2] * 29) >> 8;
const sat = (a, p) => Math.max(a[p], a[p + 1], a[p + 2]) - Math.min(a[p], a[p + 1], a[p + 2]);

// ground-truth bubbles: connected areas of the mask, with how much of their light paper was darkened
function bubbles(orig, out, gt, w, h) {
  const N = w * h, lab = new Int32Array(N), q = new Int32Array(N), list = [];
  for (let s = 0; s < N; s++) {
    if (gt[s] < 128 || lab[s]) continue;
    const id = list.length + 1;
    let head = 0, tail = 0, x0 = w, x1 = 0, y0 = h, y1 = 0, light = 0, white = 0, conv = 0, sumL = 0, sumL2 = 0;
    q[tail++] = s; lab[s] = id;
    while (head < tail) {
      const i = q[head++], y = (i / w) | 0, x = i - y * w, p = i * 4;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      const L = lum(orig, p), S = sat(orig, p);
      if (L >= 200 && S <= 40) { light++; sumL += L; sumL2 += L * L; if (lum(out, p) < 90) conv++; if (L >= 235 && S <= 24) white++; }
      if (x > 0 && gt[i - 1] >= 128 && !lab[i - 1]) { lab[i - 1] = id; q[tail++] = i - 1; }
      if (x < w - 1 && gt[i + 1] >= 128 && !lab[i + 1]) { lab[i + 1] = id; q[tail++] = i + 1; }
      if (y > 0 && gt[i - w] >= 128 && !lab[i - w]) { lab[i - w] = id; q[tail++] = i - w; }
      if (y < h - 1 && gt[i + w] >= 128 && !lab[i + w]) { lab[i + w] = id; q[tail++] = i + w; }
    }
    const mean = light ? sumL / light : 0;
    list.push({ box: [x0, y0, x1, y1], area: tail, light, white, conv, meanL: +mean.toFixed(1), stdL: +Math.sqrt(Math.max(0, light ? sumL2 / light - mean * mean : 0)).toFixed(1),
      cut: x0 === 0 || y0 === 0 || x1 === w - 1 || y1 === h - 1 });
  }
  return { list, lab };
}

function measure(orig, out, w, h, gt, gtLab, boxes) {
  const N = w * h;
  // text allowed to turn light: inside a detected text box (grown a little) or inside a ground-truth bubble
  let textOK = null;
  if (boxes) {
    textOK = new Uint8Array(N);
    for (const [bx0, by0, bx1, by1] of boxes) {
      const g = 6, xa = Math.max(0, bx0 - g), xb = Math.min(w - 1, bx1 + g), ya = Math.max(0, by0 - g), yb = Math.min(h - 1, by1 + g);
      for (let y = ya; y <= yb; y++) textOK.fill(1, y * w + xa, y * w + xb + 1);
    }
  }
  let whiteIn = 0, whiteOut = 0, changed = 0, lighter = 0, artLight = 0, colorChanged = 0, fpBub = 0, darkened = 0;
  const bub = MN.hexToRgb(MN.DEFAULTS.bubbleColor);
  for (let i = 0, p = 0; i < N; i++, p += 4) {
    const lo = lum(orig, p), ln = lum(out, p), so = sat(orig, p);
    if (lo >= 235 && so <= 24) whiteIn++;
    if (ln >= 235 && sat(out, p) <= 24) whiteOut++;
    if (orig[p] === out[p] && orig[p + 1] === out[p + 1] && orig[p + 2] === out[p + 2]) continue;
    changed++;
    if (so > 60) colorChanged++;                                    // a clearly colored pixel was touched
    if (lo >= 200 && ln < 90) darkened++;
    if (lo < 150 && ln > lo + 80) {
      lighter++;
      if (textOK && !textOK[i] && !(gt && gt[i] >= 128)) artLight++;   // dark turned light where no text was detected
    }
    if (gt && gt[i] < 128 && lo >= 235 && out[p] === bub[0] && out[p + 1] === bub[1] && out[p + 2] === bub[2]) fpBub++;
  }
  return { whiteIn, whiteOut, changed, darkened, lighter, artLight: textOK ? artLight : null, colorChanged, fpBub };
}

const sheetJobs = [];
function crop(buf, w, h, box, pad) {
  const x0 = Math.max(0, box[0] - pad), y0 = Math.max(0, box[1] - pad), x1 = Math.min(w - 1, box[2] + pad), y1 = Math.min(h - 1, box[3] + pad);
  const cw = x1 - x0 + 1, ch = y1 - y0 + 1, o = Buffer.alloc(cw * ch * 3);
  for (let y = 0, q = 0; y < ch; y++) for (let x = 0, p = ((y0 + y) * w + x0) * 4; x < cw; x++, p += 4, q += 3) { o[q] = buf[p]; o[q + 1] = buf[p + 1]; o[q + 2] = buf[p + 2]; }
  return { data: o, w: cw, h: ch };
}
async function tile(crops, file, cell) {
  // crops: [{data,w,h}] placed side by side, scaled to fit cell x cell each
  const parts = [];
  let x = 0, H = 0;
  for (const c of crops) {
    const s = Math.min(cell / c.w, cell / c.h, 2), tw = Math.max(1, Math.round(c.w * s)), th = Math.max(1, Math.round(c.h * s));
    parts.push({ input: await sharp(c.data, { raw: { width: c.w, height: c.h, channels: 3 } }).resize(tw, th).png().toBuffer(), left: x, top: 0 });
    x += tw + 4; H = Math.max(H, th);
  }
  await sharp({ create: { width: x - 4, height: H, channels: 3, background: '#ff0000' } }).composite(parts).jpeg({ quality: 82 }).toFile(file);
}

(async () => {
  let lines = fs.readFileSync(listFile, 'utf8').trim().split(/\r?\n/);
  if (only) lines = lines.filter(l => l.includes(only));
  const results = [], misses = [], diffs = [];
  let k = 0;
  for (const line of lines) {
    const [spec, gtSpec, infoFile] = line.split('\t');
    const id = String(k++).padStart(4, '0');
    const im = await loadRGBA(spec);
    const { w, h } = im, orig = Uint8ClampedArray.from(im.data);
    const gt = gtSpec ? await loadGray(gtSpec, w, h) : null;
    let best = Infinity, r;
    for (let n = 0; n < Math.max(1, reps); n++) {
      if (n) im.data.set(orig);
      const t = performance.now();
      r = MN.processPixels(im.data, w, h, Object.assign({}, OPTS));
      best = Math.min(best, performance.now() - t);
    }
    const out = im.data;
    const bb = gt ? bubbles(orig, out, gt, w, h) : null;
    const m = measure(orig, out, w, h, gt, bb && bb.lab, infoFile ? textBoxes(infoFile, im.y0, h) : null);
    const row = { id, spec: path.basename(path.dirname(spec)) === 'eval-data' ? path.basename(spec) : path.relative(path.dirname(listFile), spec), w, h, ms: +best.toFixed(1),
      gutters: r.gutters, bubbles: r.bubbles, glyphs: r.glyphs, inverted: !!r.inverted, open: r.openBubbles || 0, ...m };
    if (bb) {
      // white speech bubbles big enough to matter; dark or colored bubbles are not this tool's job
      const tgt = bb.list.filter(b => b.area >= 1500 && b.light >= 0.5 * b.area);
      row.gt = tgt.map(b => ({ ...b, frac: +(b.conv / b.light).toFixed(3) }));
      for (const b of row.gt) if (b.frac < 0.7) misses.push({ id, b, orig, out: Uint8ClampedArray.from(out), w, h });
    }
    if (REF) {
      const ref = Uint8ClampedArray.from(orig);
      const t = performance.now();
      REF.processPixels(ref, w, h, {});
      row.refMs = +(performance.now() - t).toFixed(1);
      let d = 0, nowDark = 0, nowKept = 0, x0 = w, y0 = h, x1 = 0, y1 = 0;
      for (let i = 0, p = 0; i < w * h; i++, p += 4) {
        if (ref[p] === out[p] && ref[p + 1] === out[p + 1] && ref[p + 2] === out[p + 2]) continue;
        d++;
        const lr = lum(ref, p), ln = lum(out, p), lo = lum(orig, p);
        if (lo >= 200 && ln < 90 && lr >= 200) nowDark++; else if (lo >= 200 && lr < 90 && ln >= 200) nowKept++;
        const x = i % w, y = (i / w) | 0;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
      row.diff = d; row.nowDark = nowDark; row.nowKept = nowKept;
      if (d) diffs.push({ id, d, nowDark, nowKept, box: [x0, y0, x1, y1], orig, ref, out: Uint8ClampedArray.from(out), w, h });
      if (diffs.length > Math.max(nSheets, 1) * 3) { diffs.sort((a, b) => b.d - a.d); diffs.length = Math.max(nSheets, 1); }
    }
    if (misses.length > Math.max(nSheets, 1) * 4) { misses.sort((a, b) => b.b.light - a.b.light); misses.length = Math.max(nSheets, 1); }
    results.push(row);
    process.stdout.write(k % 50 ? '.' : '.\n');
  }
  fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(results));

  if (nSheets) {
    misses.sort((a, b) => b.b.light - a.b.light);
    let n = 0;
    for (const ms of misses.slice(0, nSheets)) {
      const pad = 40;
      await tile([crop(ms.orig, ms.w, ms.h, ms.b.box, pad), crop(ms.out, ms.w, ms.h, ms.b.box, pad)], path.join(outDir, `miss_${String(n++).padStart(2, '0')}_${ms.id}.jpg`), 420);
    }
    diffs.sort((a, b) => b.d - a.d);
    n = 0;
    for (const df of diffs.slice(0, nSheets)) {
      const pad = 30;
      await tile([crop(df.orig, df.w, df.h, df.box, pad), crop(df.ref, df.w, df.h, df.box, pad), crop(df.out, df.w, df.h, df.box, pad)], path.join(outDir, `diff_${String(n++).padStart(2, '0')}_${df.id}.jpg`), 600);
    }
  }
  console.log('\n' + require('./summary.js').summarize(results));
})();
