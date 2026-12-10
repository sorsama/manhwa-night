// Times the processor inside a real browser engine (the one users run it in), per stage.
// usage: node tools/eval/browser-bench.js <listfile> [--every N] [--reps N] [--ref other/processor.js] [--channel msedge|chrome]
//   CHROME_PATH=... uses that binary instead of an installed channel. Default: Playwright's Chromium, else Edge, else Chrome.
//   MN_PROCESSOR=path tests another version; --ref times a second one on the same slices.
const fs = require('fs');
const path = require('path');
const http = require('http');
const sharp = require('sharp');
const { chromium } = require('playwright-core');
sharp.cache(false);

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf('--' + name); if (i < 0) return def; const v = args[i + 1]; args.splice(i, 2); return v; };
const every = +opt('every', 8), reps = +opt('reps', 3), refPath = opt('ref', null), channel = opt('channel', null);
const [listFile] = args;
if (!listFile) { console.error('usage: browser-bench.js <listfile> [--every N] [--reps N] [--ref processor.js] [--channel msedge|chrome]'); process.exit(1); }
const procA = path.resolve(process.env.MN_PROCESSOR || path.join(__dirname, '../../extension/processor.js'));
const procB = refPath ? path.resolve(refPath) : null;

const strips = new Map();
async function slice(spec) {
  const [file, range] = spec.split('#');
  if (!strips.has(file)) {
    strips.clear();
    const { data, info } = await sharp(file, { limitInputPixels: false }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    strips.set(file, { data, w: info.width, h: info.height });
  }
  const s = strips.get(file), [y0, y1] = range ? range.split('-').map(Number) : [0, s.h], h = Math.min(y1, s.h) - y0;
  return { w: s.w, h, buf: s.data.subarray(y0 * s.w * 4, (y0 + h) * s.w * 4) };
}

const PAGE = `<!doctype html><meta charset="utf-8"><script>
window.load = src => new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = () => { const m = globalThis.MN; res(m); }; s.onerror = rej; document.head.appendChild(s); });
window.runSlice = async (k, reps, procs) => {
  const r = await fetch('/slice/' + k), w = +r.headers.get('x-w'), h = +r.headers.get('x-h');
  const orig = new Uint8ClampedArray(await r.arrayBuffer()), out = [];
  for (const name of procs) {
    const MN = window[name];
    let best = Infinity, stages = null;
    for (let n = 0; n < reps; n++) {
      const d = orig.slice(), st = {};
      let last = null, lt = 0;
      const prof = { mark(s) { const t = performance.now(); if (last !== null) st[last] = (st[last] || 0) + t - lt; last = s; lt = t; } };
      const t0 = performance.now();
      MN.processPixels(d, w, h, { prof });
      const t1 = performance.now();
      if (last !== null) st[last] = (st[last] || 0) + t1 - lt;
      if (t1 - t0 < best) { best = t1 - t0; stages = st; }
    }
    out.push({ ms: best, stages });
  }
  return { w, h, out };
};
</script>`;

(async () => {
  const lines = fs.readFileSync(listFile, 'utf8').trim().split(/\r?\n/).filter((_, i) => i % every === 0);
  const server = http.createServer(async (req, res) => {
    try {
      if (req.url === '/') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(PAGE); }
      if (req.url === '/a.js' || req.url === '/b.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(fs.readFileSync(req.url === '/a.js' ? procA : procB)); }
      const m = /^\/slice\/(\d+)$/.exec(req.url);
      if (m) {
        const s = await slice(lines[+m[1]].split('\t')[0]);
        res.writeHead(200, { 'content-type': 'application/octet-stream', 'x-w': s.w, 'x-h': s.h });
        return res.end(Buffer.from(s.buf));
      }
      res.writeHead(404); res.end();
    } catch (e) { res.writeHead(500); res.end(String(e)); }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;

  let browser = null;
  const tries = process.env.CHROME_PATH ? [{ executablePath: process.env.CHROME_PATH }] : channel ? [{ channel }] : [{}, { channel: 'msedge' }, { channel: 'chrome' }];
  for (const t of tries) { try { browser = await chromium.launch({ headless: true, ...t }); break; } catch (_) { /* next */ } }
  if (!browser) { console.error('no browser found: install Playwright\'s Chromium, or pass --channel / CHROME_PATH'); process.exit(1); }
  const page = await browser.newPage();
  await page.goto(base + '/');
  await page.evaluate(async hasB => { window.A = await window.load('/a.js'); if (hasB) window.B = await window.load('/b.js'); }, !!procB);
  const procs = procB ? ['A', 'B'] : ['A'];
  const tot = procs.map(() => ({ ms: 0, perMp: [], stages: {} }));
  let mp = 0;
  for (let k = 0; k < lines.length; k++) {
    if (k === 0) await page.evaluate(([k2, p]) => window.runSlice(k2, 2, p), [0, procs]);   // warm-up
    const r = await page.evaluate(([k2, n, p]) => window.runSlice(k2, n, p), [k, reps, procs]);
    const m = r.w * r.h / 1e6;
    mp += m;
    r.out.forEach((o, i) => { tot[i].ms += o.ms; tot[i].perMp.push(o.ms / m); for (const s in o.stages) tot[i].stages[s] = (tot[i].stages[s] || 0) + o.stages[s]; });
    process.stdout.write('.');
  }
  const version = browser.version();
  await browser.close(); server.close();
  console.log(`\n${lines.length} slices, ${mp.toFixed(0)} MP, best of ${reps}, Chromium ${version}`);
  tot.forEach((t, i) => {
    t.perMp.sort((a, b) => a - b);
    console.log(`${procs[i]} ${path.relative(process.cwd(), i ? procB : procA)}: ${(t.ms / mp).toFixed(1)} ms/MP mean, ${t.perMp[t.perMp.length >> 1].toFixed(1)} median, ${t.perMp[Math.floor(t.perMp.length * 0.95)].toFixed(1)} p95, ${t.perMp[t.perMp.length - 1].toFixed(1)} worst`);
    console.log('   ' + Object.entries(t.stages).sort((a, b) => b[1] - a[1]).filter(e => e[1] / mp >= 0.05).map(([s, v]) => `${s} ${(v / mp).toFixed(1)}`).join('  '));
  });
  if (procB) console.log(`A is ${(tot[1].ms / tot[0].ms).toFixed(2)}x the speed of B`);
})();
