// Corpus harness: process every image, compute quality metrics, write side-by-side review sheets.
// usage: node tools/eval/run.js <listfile> <outdir>   (MN_PROCESSOR=path/to/processor.js to test another version)
// list lines: <imagePath>[\t<gtMaskPath>]   (a slice is written as path#y0-y1)
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const MN = require(path.resolve(process.env.MN_PROCESSOR || path.join(__dirname, '../../extension/processor.js')));
sharp.cache(false);

const [, , listFile, outDir] = process.argv;
fs.mkdirSync(outDir, { recursive: true });
const DARK = MN.hexToRgb(MN.DEFAULTS.darkColor), BUB = MN.hexToRgb(MN.DEFAULTS.bubbleColor);

async function load(spec) {
  const [file, range] = spec.split('#');
  let img = sharp(file, { limitInputPixels: false });
  if (range) {
    const [y0, y1] = range.split('-').map(Number);
    const meta = await sharp(file, { limitInputPixels: false }).metadata();
    img = img.extract({ left: 0, top: y0, width: meta.width, height: Math.min(y1, meta.height) - y0 });
  }
  const { data, info } = await img.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.length), w: info.width, h: info.height };
}

function metrics(orig, out, w, h, gt) {
  const N = w * h;
  const L = (a, p) => (a[p] * 77 + a[p + 1] * 150 + a[p + 2] * 29) >> 8;
  let changed = 0, lighter = 0, seam = 0, gtWhite = 0, gtConverted = 0, gtWhiteLeft = 0, fpBub = 0;
  const isBub = p => out[p] === BUB[0] && out[p + 1] === BUB[1] && out[p + 2] === BUB[2];
  const isGutter = p => out[p] === DARK[0] && out[p + 1] === DARK[1] && out[p + 2] === DARK[2];
  for (let i = 0, p = 0; i < N; i++, p += 4) {
    const lo = L(orig, p), ln = L(out, p);
    if (orig[p] !== out[p] || orig[p + 1] !== out[p + 1] || orig[p + 2] !== out[p + 2]) changed++;
    if (lo < 150 && ln > lo + 80) lighter++;              // dark things turned light (text, or wrongly art)
    // bright white left directly next to new gutter black: patchy / half-converted areas
    if (ln >= 245 && i % w > 0 && i % w < w - 1 && i >= w && i < N - w) {
      if (isGutter(p - 4) || isGutter(p + 4) || isGutter(p - 4 * w) || isGutter(p + 4 * w)) seam++;
    }
    if (gt && gt[i] < 128 && lo >= 235 && isBub(p)) fpBub++;   // bubble paint where the ground truth has no bubble
    if (gt && gt[i] >= 128 && lo >= 235) {
      gtWhite++;
      if (ln < 80) gtConverted++; else if (ln >= 235) gtWhiteLeft++;
    }
  }
  return { changed: +(changed / N).toFixed(4), lighter, seam, gtWhite, gtRecall: gtWhite ? +(gtConverted / gtWhite).toFixed(3) : null, gtWhiteLeft, fpBub };
}

(async () => {
  const lines = fs.readFileSync(listFile, 'utf8').trim().split('\n');
  const results = [];
  let k = 0;
  for (const line of lines) {
    const [spec, gtSpec] = line.split('\t');
    const id = String(k++).padStart(4, '0');
    try {
      const im = await load(spec);
      const gt = gtSpec ? (await (async () => {
        const [file, range] = gtSpec.split('#');
        let g = sharp(file, { limitInputPixels: false });
        if (range) { const [y0, y1] = range.split('-').map(Number); g = g.extract({ left: 0, top: y0, width: im.w, height: im.h }); }
        const { data } = await g.extractChannel(0).raw().toBuffer({ resolveWithObject: true });
        return data;
      })()) : null;
      const orig = Uint8ClampedArray.from(im.data);
      const t = performance.now();
      const r = MN.processPixels(im.data, im.w, im.h, {});
      const ms = Math.round(performance.now() - t);
      const m = metrics(orig, im.data, im.w, im.h, gt);
      results.push({ id, spec, w: im.w, h: im.h, ms, ...r, ...m });
      // review sheet: before | after, scaled to 300 px wide each
      const sw = 300, sh = Math.round(im.h * sw / im.w);
      const a = await sharp(Buffer.from(orig.buffer), { raw: { width: im.w, height: im.h, channels: 4 } }).resize(sw, sh).png().toBuffer();
      const b = await sharp(Buffer.from(im.data.buffer, im.data.byteOffset, im.data.length), { raw: { width: im.w, height: im.h, channels: 4 } }).resize(sw, sh).png().toBuffer();
      await sharp({ create: { width: sw * 2 + 6, height: sh, channels: 3, background: '#ff0000' } })
        .composite([{ input: a, left: 0, top: 0 }, { input: b, left: sw + 6, top: 0 }]).jpeg({ quality: 80 }).toFile(path.join(outDir, id + '.jpg'));
      // full-resolution output for zooming
      await sharp(Buffer.from(im.data.buffer, im.data.byteOffset, im.data.length), { raw: { width: im.w, height: im.h, channels: 4 } }).png({ compressionLevel: 3 }).toFile(path.join(outDir, id + '_out.png'));
      process.stdout.write('.');
    } catch (e) {
      results.push({ id, spec, error: String(e) });
      process.stdout.write('x');
    }
  }
  fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(results, null, 1));
  const ok = results.filter(r => !r.error);
  const gtR = ok.filter(r => r.gtRecall != null && r.gtWhite > 2000);
  console.log('\nimages', ok.length, 'errors', results.length - ok.length,
    'avg ms', Math.round(ok.reduce((s, r) => s + r.ms, 0) / ok.length), 'max ms', Math.max(...ok.map(r => r.ms)));
  if (gtR.length) console.log('false bubble paint (px outside GT bubbles, per GT bubble px):',
    (ok.reduce((s, r) => s + (r.fpBub || 0), 0) / Math.max(1, ok.reduce((s, r) => s + (r.gtWhite || 0), 0))).toFixed(4));
  if (gtR.length) console.log('bubble recall (GT): mean', (gtR.reduce((s, r) => s + r.gtRecall, 0) / gtR.length).toFixed(3),
    'worst', gtR.sort((a, b) => a.gtRecall - b.gtRecall).slice(0, 8).map(r => r.id + ':' + r.gtRecall).join(' '));
})();
