// Summary of a bench.js run; with two runs, a side-by-side comparison.
// usage: node tools/eval/summary.js <run> [<otherRun>]
const fs = require('fs');
const path = require('path');

function totals(results) {
  const t = { slices: results.length, bubbles: 0, found: 0, partial: 0, missed: 0, light: 0, conv: 0, whiteIn: 0, whiteOut: 0, changed: 0, px: 0,
    artLight: 0, artSlices: 0, colorChanged: 0, fpBub: 0, lighter: 0, ms: 0, mpx: 0, maxMs: 0, inverted: 0, untouched: 0 };
  const perMp = [];
  for (const r of results) {
    t.px += r.w * r.h; t.whiteIn += r.whiteIn; t.whiteOut += r.whiteOut; t.changed += r.changed; t.lighter += r.lighter;
    if (r.artLight != null) { t.artLight += r.artLight; t.artSlices++; }
    t.colorChanged += r.colorChanged; t.fpBub += r.fpBub; t.ms += r.ms; t.maxMs = Math.max(t.maxMs, r.ms);
    perMp.push(r.ms / (r.w * r.h / 1e6));
    if (r.inverted) t.inverted++; if (!r.changed) t.untouched++;
    for (const b of r.gt || []) {
      t.bubbles++; t.light += b.light; t.conv += b.conv;
      if (b.frac >= 0.7) t.found++; else if (b.frac >= 0.2) t.partial++; else t.missed++;
    }
  }
  perMp.sort((a, b) => a - b);
  t.msPerMp = perMp.length ? perMp[perMp.length >> 1] : 0;
  t.p95PerMp = perMp.length ? perMp[Math.floor(perMp.length * 0.95)] : 0;
  return t;
}
const pct = (a, b) => b ? (100 * a / b).toFixed(2) + '%' : '-';

function summarize(results) {
  const t = totals(results);
  return [
    `slices ${t.slices}  (${(t.px / 1e6).toFixed(0)} MP)   untouched ${t.untouched}   whole-page inverted ${t.inverted}`,
    `bubbles (ground truth, white, >= 1500 px): ${t.bubbles}   found ${t.found} (${pct(t.found, t.bubbles)})   partial ${t.partial}   missed ${t.missed}`,
    `bubble paper darkened (pixel recall): ${pct(t.conv, t.light)}`,
    `glare: white pixels ${pct(t.whiteIn, t.px)} of the page before, ${pct(t.whiteOut, t.px)} after  (removed ${pct(t.whiteIn - t.whiteOut, t.whiteIn)})`,
    `safety: colored pixels changed ${t.colorChanged}   dark->light outside text and bubbles ${t.artLight} px   bubble paint outside the masks ${t.fpBub} px`,
    `speed: ${(t.ms / t.slices).toFixed(1)} ms per slice, median ${t.msPerMp.toFixed(1)} ms/MP, p95 ${t.p95PerMp.toFixed(1)} ms/MP, slowest slice ${t.maxMs.toFixed(0)} ms`
  ].join('\n');
}

function compare(a, b) {
  const A = totals(a), B = totals(b), rows = [];
  const row = (name, x, y, better) => rows.push([name, x, y, better || '']);
  const d = (x, y, lowerIsBetter) => x === y ? '' : ((y < x) === !!lowerIsBetter ? 'better' : 'worse');
  row('bubbles found', `${A.found}/${A.bubbles} (${pct(A.found, A.bubbles)})`, `${B.found}/${B.bubbles} (${pct(B.found, B.bubbles)})`, d(A.found, B.found));
  row('bubbles missed', A.missed, B.missed, d(A.missed, B.missed, true));
  row('bubble paper darkened', pct(A.conv, A.light), pct(B.conv, B.light), d(A.conv, B.conv));
  row('glare removed', pct(A.whiteIn - A.whiteOut, A.whiteIn), pct(B.whiteIn - B.whiteOut, B.whiteIn), d(A.whiteOut, B.whiteOut, true));
  row('white left on the page', pct(A.whiteOut, A.px), pct(B.whiteOut, B.px), d(A.whiteOut, B.whiteOut, true));
  row('colored pixels changed', A.colorChanged, B.colorChanged, d(A.colorChanged, B.colorChanged, true));
  row('dark->light outside text', A.artLight, B.artLight, d(A.artLight, B.artLight, true));
  row('bubble paint outside masks', A.fpBub, B.fpBub, d(A.fpBub, B.fpBub, true));
  row('ms per slice', (A.ms / A.slices).toFixed(1), (B.ms / B.slices).toFixed(1), d(A.ms, B.ms, true));
  row('median ms/MP', A.msPerMp.toFixed(1), B.msPerMp.toFixed(1), d(A.msPerMp, B.msPerMp, true));
  row('p95 ms/MP', A.p95PerMp.toFixed(1), B.p95PerMp.toFixed(1), d(A.p95PerMp, B.p95PerMp, true));
  row('slowest slice ms', A.maxMs.toFixed(0), B.maxMs.toFixed(0), d(A.maxMs, B.maxMs, true));
  const w = [0, 1, 2].map(c => Math.max(...rows.map(r => String(r[c]).length), c ? 6 : 0));
  const lines = [['', 'A', 'B', ''], ...rows].map(r => `${String(r[0]).padEnd(w[0])}  ${String(r[1]).padStart(w[1])}  ${String(r[2]).padStart(w[2])}  ${r[3]}`);
  // bubbles whose state changed
  const key = (r, g) => r.id + ':' + g.box.join(',');
  const fa = new Map();
  for (const r of a) for (const g of r.gt || []) fa.set(key(r, g), g.frac);
  const lost = [], won = [];
  for (const r of b) for (const g of r.gt || []) {
    const f = fa.get(key(r, g));
    if (f == null) continue;
    if (f >= 0.7 && g.frac < 0.7) lost.push(`${r.id} [${g.box}] ${f}->${g.frac}`);
    if (f < 0.7 && g.frac >= 0.7) won.push(`${r.id} [${g.box}] ${f}->${g.frac}`);
  }
  lines.push('', `bubbles gained: ${won.length}   lost: ${lost.length}`);
  if (lost.length) lines.push('lost:', ...lost.slice(0, 40).map(s => '  ' + s));
  return lines.join('\n');
}

module.exports = { totals, summarize, compare };

if (require.main === module) {
  const load = d => JSON.parse(fs.readFileSync(fs.statSync(d).isDirectory() ? path.join(d, 'results.json') : d, 'utf8'));
  const [a, b] = process.argv.slice(2);
  if (!a) { console.error('usage: summary.js <run> [<otherRun>]'); process.exit(1); }
  console.log(b ? compare(load(a), load(b)) : summarize(load(a)));
}
