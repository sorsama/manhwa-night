// Compare two eval runs slice by slice (bubble recall and runtime).
// usage: node tools/eval/compare.js <runA> <runB>
const fs = require('fs');
const path = require('path');
const load = d => Object.fromEntries(JSON.parse(fs.readFileSync(path.join(d, 'results.json'))).map(r => [r.id, r]));
const [a, b] = process.argv.slice(2).map(load);
const rows = [];
for (const id in a) {
  if (!b[id] || a[id].gtRecall == null || b[id].gtRecall == null) continue;
  rows.push({ id, spec: path.basename(b[id].spec), a: a[id].gtRecall, b: b[id].gtRecall, d: +(b[id].gtRecall - a[id].gtRecall).toFixed(3) });
}
const mean = k => (rows.reduce((s, r) => s + r[k], 0) / Math.max(1, rows.length)).toFixed(3);
const ms = (x) => Math.round(Object.values(x).filter(r => r.ms != null).reduce((s, r) => s + r.ms, 0) / Object.keys(x).length);
console.log(`recall A ${mean('a')}  B ${mean('b')}   avg ms A ${ms(a)}  B ${ms(b)}`);
rows.sort((p, q) => p.d - q.d);
console.log('worse:', rows.filter(r => r.d < -0.01).slice(0, 10).map(r => `${r.id} ${r.spec} ${r.a}->${r.b}`).join('\n       ') || '-');
console.log('better:', rows.filter(r => r.d > 0.01).slice(-10).map(r => `${r.id} ${r.spec} ${r.a}->${r.b}`).join('\n        ') || '-');
