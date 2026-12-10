// End-to-end tests: loads the real extension into Chromium and reads pixels back.
// Run: npx playwright-core install chromium (once), then node --test test/e2e.test.js
// Branded Google Chrome and Edge no longer accept --load-extension, so the tests use Playwright's
// Chromium. CHROME_PATH can point at another Chromium or Chrome for Testing binary.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright-core');

const EXT = path.resolve(__dirname, '../extension');
const FIX = path.resolve(__dirname, 'fixtures');
const CHROME = process.env.CHROME_PATH;
const SITE = 'http://127.0.0.1:8801';
const CDN_CORS = 'http://localhost:8802';   // sends Access-Control-Allow-Origin: *
const CDN_HOTLINK = 'http://localhost:8803'; // no CORS, 403 unless Referer is the reader site

const pages = {
  '/reader.html': `<!doctype html><body style="margin:0;background:#fff">
    <img id="same" src="/f/page.jpg" width="800">
    <img id="cors" src="${CDN_CORS}/f/page.jpg?c" width="800">
    <img id="hot" src="${CDN_HOTLINK}/f/page.jpg?h" width="800">
    <img id="nowhite" src="/f/nowhite.jpg" width="800">
    <img id="icon" src="/f/icon.png">
    <img id="lazy" data-src="/f/page.jpg?lazy" width="800" style="min-height:10px">
    <img id="tall" src="/f/tall.jpg" width="800">
    <script>setTimeout(()=>{const i=document.getElementById('lazy');i.src=i.dataset.src},800)</script>
  </body>`,
  '/manga.html': `<!doctype html><body style="margin:0"><img id="manga" src="/f/manga.png" width="600"></body>`,
  '/notch.html': `<!doctype html><body style="margin:0"><img id="notch" src="/f/notch.png" width="800"></body>`,
  '/csp.html': `<!doctype html><body><img id="same" src="/f/page.jpg" width="800"></body>`,
  '/strip.html': `<!doctype html><body style="margin:0">
    <img id="t1" src="/f/tall.jpg?1" width="800"><img id="t2" src="/f/tall.jpg?2" width="800"><img id="t3" src="/f/tall.jpg?3" width="800">
    <script>
      window.maxGap = 0; let last = performance.now();
      (function f(now){ window.maxGap = Math.max(window.maxGap, now - last); last = now; requestAnimationFrame(f); })(last);
    </script></body>`
};

function serve(port, handler) {
  return new Promise(r => { const s = http.createServer(handler).listen(port, () => r(s)); });
}
function sendFixture(req, res, headers = {}) {
  const file = path.join(FIX, path.basename(new URL(req.url, 'http://x').pathname));
  if (!fs.existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': file.endsWith('.png') ? 'image/png' : 'image/jpeg', 'cache-control': 'max-age=3600', ...headers });
  res.end(fs.readFileSync(file));
}

let servers = [], ctx, sw;
const hotlinkReferers = [];

test.before(async () => {
  servers.push(await serve(8801, (req, res) => {
    const p = new URL(req.url, SITE).pathname;
    if (pages[p]) {
      const h = { 'content-type': 'text/html' };
      if (p === '/csp.html') h['content-security-policy'] = "worker-src 'none'; img-src 'self' blob: data:";
      res.writeHead(200, h); return res.end(pages[p]);
    }
    if (p.startsWith('/f/')) return sendFixture(req, res);
    res.writeHead(404); res.end();
  }));
  servers.push(await serve(8802, (req, res) => sendFixture(req, res, { 'access-control-allow-origin': '*' })));
  servers.push(await serve(8803, (req, res) => {
    hotlinkReferers.push(req.headers.referer || '');
    if (!(req.headers.referer || '').startsWith(SITE)) { res.writeHead(403); return res.end(); }
    sendFixture(req, res);
  }));

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'mn-'));
  ctx = await chromium.launchPersistentContext(profile, {
    ...(CHROME ? { executablePath: CHROME } : { channel: 'chromium' }),
    headless: true,
    args: ['--headless=new', `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
    viewport: { width: 900, height: 1000 }
  });
  sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
  await sw.evaluate(() => chrome.storage.sync.set({ sites: ['127.0.0.1'] }));
});

test.after(async () => {
  if (ctx) await ctx.close();
  servers.forEach(s => s.close());
});

// Reads pixels of an <img> as displayed and of its original file, inside the page.
async function compare(page, id, original) {
  return page.evaluate(async ({ id, original }) => {
    const img = document.getElementById(id);
    const read = async src => {
      const b = await createImageBitmap(await (await fetch(src)).blob());
      const c = new OffscreenCanvas(b.width, b.height), x = c.getContext('2d');
      x.drawImage(b, 0, 0);
      return { w: b.width, d: x.getImageData(0, 0, b.width, b.height).data };
    };
    const out = await read(img.src), org = await read(original);
    const at = (im, x, y) => Array.from(im.d.slice((y * im.w + x) * 4, (y * im.w + x) * 4 + 3));
    // art region of page.jpg: inside the blue panel, away from the bubble
    let artDiff = 0;
    for (let y = 300; y < 590; y++) for (let x = 60; x < 280; x++) {
      const i = (y * out.w + x) * 4;
      if (out.d[i] !== org.d[i] || out.d[i + 1] !== org.d[i + 1] || out.d[i + 2] !== org.d[i + 2]) artDiff++;
    }
    return { src: img.src, gutter: at(out, 5, 5), bubble: at(out, 610, 200), art: artDiff };
  }, { id, original });
}

async function waitProcessed(page, ids) {
  // images are processed lazily, so bring each one near the viewport first
  for (const id of ids) await page.locator('#' + id).scrollIntoViewIfNeeded();
  await page.waitForFunction(ids => ids.every(id => document.getElementById(id).src.startsWith('blob:')), ids, { timeout: 15000 });
}

test('processes same-origin, CORS CDN and hotlink-protected CDN images', async () => {
  const page = await ctx.newPage();
  await page.goto(SITE + '/reader.html');
  await waitProcessed(page, ['same', 'cors', 'hot']);
  for (const id of ['same', 'cors', 'hot']) {
    const r = await compare(page, id, '/f/page.jpg');
    assert.deepEqual(r.gutter, [18, 18, 18], `${id} gutter`);
    assert.deepEqual(r.bubble, [38, 38, 44], `${id} bubble`);
    assert.equal(r.art, 0, `${id}: artwork must be pixel-identical (lossless)`);
  }
  assert.ok(hotlinkReferers.some(r => r.startsWith(SITE)), 'background fetch must send the reader site as Referer');
  await page.close();
});

test('lazy-loaded image is processed after its src is set', async () => {
  const page = await ctx.newPage();
  await page.goto(SITE + '/reader.html');
  await page.locator('#lazy').scrollIntoViewIfNeeded();
  await waitProcessed(page, ['lazy']);
  await page.close();
});

test('tall webtoon strip below the fold is processed when scrolled to', async () => {
  const page = await ctx.newPage();
  await page.goto(SITE + '/reader.html');
  await page.locator('#tall').scrollIntoViewIfNeeded();
  await waitProcessed(page, ['tall']);
  await page.close();
});

test('images that need no change and small icons are never replaced', async () => {
  const page = await ctx.newPage();
  await page.goto(SITE + '/reader.html');
  await waitProcessed(page, ['same']);
  await page.locator('#nowhite').scrollIntoViewIfNeeded();
  await page.waitForTimeout(1500);
  const srcs = await page.evaluate(() => [document.getElementById('nowhite').src, document.getElementById('icon').src]);
  assert.ok(srcs[0].endsWith('/f/nowhite.jpg'));
  assert.ok(srcs[1].endsWith('/f/icon.png'));
  await page.close();
});

test('page background is darkened', async () => {
  const page = await ctx.newPage();
  await page.goto(SITE + '/reader.html');
  await waitProcessed(page, ['same']);
  const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  assert.equal(bg, 'rgb(18, 18, 18)');
  await page.close();
});

test('works when the page CSP blocks workers (main-thread fallback)', async () => {
  const page = await ctx.newPage();
  await page.goto(SITE + '/csp.html');
  await waitProcessed(page, ['same']);
  const r = await compare(page, 'same', '/f/page.jpg');
  assert.equal(r.art, 0);
  await page.close();
});

test('turning the site off restores every original image', async () => {
  const page = await ctx.newPage();
  await page.goto(SITE + '/reader.html');
  await waitProcessed(page, ['same', 'cors', 'hot']);
  await sw.evaluate(() => chrome.storage.sync.set({ sites: [] }));
  await page.waitForFunction(() => !document.getElementById('same').src.startsWith('blob:'), null, { timeout: 5000 });
  const srcs = await page.evaluate(() => ['same', 'cors', 'hot'].map(id => document.getElementById(id).src));
  assert.ok(srcs[0].endsWith('/f/page.jpg'));
  assert.ok(srcs[1].startsWith('http://localhost:8802/'));
  assert.ok(srcs[2].startsWith('http://localhost:8803/'));
  const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  assert.equal(bg, 'rgb(255, 255, 255)');
  await sw.evaluate(() => chrome.storage.sync.set({ sites: ['127.0.0.1'] }));
  await page.close();
});

test('changing a setting reprocesses with the new colors', async () => {
  const page = await ctx.newPage();
  await page.goto(SITE + '/reader.html');
  await waitProcessed(page, ['same']);
  await sw.evaluate(() => chrome.storage.sync.set({ darkColor: '#000000' }));
  await page.waitForFunction(async () => {
    const img = document.getElementById('same');
    if (!img.src.startsWith('blob:')) return false;
    const b = await createImageBitmap(await (await fetch(img.src)).blob());
    const c = new OffscreenCanvas(10, 10), x = c.getContext('2d');
    x.drawImage(b, 0, 0);
    return x.getImageData(5, 5, 1, 1).data[0] === 0;
  }, null, { timeout: 8000, polling: 300 });
  await sw.evaluate(() => chrome.storage.sync.remove('darkColor'));
  await page.close();
});

test('the protection box setting of the popup changes what is kept white', async () => {
  // notch.png: a borderless blue panel with a wide white notch in its top edge, on a white page
  const page = await ctx.newPage();
  await page.goto(SITE + '/notch.html');
  await waitProcessed(page, ['notch']);
  const notchIs = (r, g, b) => page.waitForFunction(async rgb => {
    const img = document.getElementById('notch');
    if (!img.src.startsWith('blob:')) return false;
    const bm = await createImageBitmap(await (await fetch(img.src)).blob());
    const c = new OffscreenCanvas(bm.width, bm.height), x = c.getContext('2d');
    x.drawImage(bm, 0, 0);
    const page = x.getImageData(400, 200, 1, 1).data, notch = x.getImageData(400, 550, 1, 1).data;
    return page[0] === 18 && notch[0] === rgb[0] && notch[1] === rgb[1] && notch[2] === rgb[2];
  }, [r, g, b], { timeout: 8000, polling: 300 });
  await notchIs(18, 18, 18);                                          // auto: the panel has hard edges, the page runs into the notch
  await sw.evaluate(() => chrome.storage.sync.set({ panelBox: 'all' }));
  await notchIs(255, 255, 255);                                       // all: the box of the panel keeps it
  await sw.evaluate(() => chrome.storage.sync.set({ panelBox: 'off' }));
  await notchIs(18, 18, 18);
  await sw.evaluate(() => chrome.storage.sync.remove('panelBox'));
  await page.close();
});

test('processing runs off the main thread: no long frame drops', async () => {
  const page = await ctx.newPage();
  await page.goto(SITE + '/strip.html');
  await page.waitForFunction(() => document.getElementById('t1').src.startsWith('blob:'), null, { timeout: 15000 });
  await page.evaluate(() => { window.maxGap = 0; });
  for (const id of ['t2', 't3']) {
    await page.locator('#' + id).scrollIntoViewIfNeeded();
    await page.waitForFunction(id => document.getElementById(id).src.startsWith('blob:'), id, { timeout: 15000 });
  }
  const gap = await page.evaluate(() => window.maxGap);
  console.log(`  longest frame while processing 2 x 800x8400 strips: ${gap.toFixed(0)}ms`);
  assert.ok(gap < 100, `main thread was blocked for ${gap.toFixed(0)}ms`);
  await page.close();
});

test('black & white manga page is inverted as a whole', async () => {
  const page = await ctx.newPage();
  await page.goto(SITE + '/manga.html');
  await waitProcessed(page, ['manga']);
  const px = await page.evaluate(async () => {
    const b = await createImageBitmap(await (await fetch(document.getElementById('manga').src)).blob());
    const c = new OffscreenCanvas(b.width, b.height), x = c.getContext('2d');
    x.drawImage(b, 0, 0);
    return { paper: Array.from(x.getImageData(5, 5, 1, 1).data.slice(0, 3)), ink: Array.from(x.getImageData(21, 400, 1, 1).data.slice(0, 3)) };
  });
  assert.deepEqual(px.paper, [18, 18, 18]);
  assert.ok(px.ink[0] > 200, 'ink turns light');
  await page.close();
});
