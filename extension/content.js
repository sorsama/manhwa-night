(() => {
  if (window.__manhwaNight) return;
  window.__manhwaNight = true;

  const MN = globalThis.MN;
  const ext = globalThis.browser || globalThis.chrome;
  // Firefox / Zen and other Gecko browsers
  const GECKO = typeof cloneInto === 'function' || ext.runtime.getURL('').startsWith('moz-extension:');
  const host = location.hostname;
  const DEFAULTS = {
    sites: [],
    threshold: 232,
    bubbles: true,
    grayPages: true,
    panelBox: 'auto',
    pageBg: true,
    darkColor: '#121212',
    bubbleColor: '#26262c',
    textColor: '#e8e8e8',
    minWidth: 300,
    minHeight: 120
  };
  const CACHE_MAX = 60;          // processed images kept as blob URLs
  const PRELOAD_MARGIN = '1500px 0px';

  let S = { ...DEFAULTS };
  let active = false;
  let gen = 0;                   // bumps on every settings change, invalidates in-flight work
  let state = new WeakMap();     // img -> { orig, origSrcset, out, src }
  const touched = new Set();
  const queue = new Set();
  const cache = new Map();       // src -> { out: blobURL } | { skip: true }   (insertion-ordered LRU)
  let running = false;
  let io = null, mo = null;

  // ---------- worker (falls back to the main thread if the page's CSP blocks blob workers) ----------
  let worker = null, workerReady = null, workerBroken = false, reqId = 0;
  const pending = new Map();
  // Resolves to a live worker, or null when the page's CSP blocks it.
  // A ping round-trip is required first: under a blocking CSP the constructor succeeds
  // and only fails later, which would otherwise lose the transferred bitmap.
  function getWorker() {
    if (workerBroken) return Promise.resolve(null);
    if (workerReady) return workerReady;
    workerReady = new Promise(resolve => {
      let w;
      const fail = () => { workerBroken = true; if (w) w.terminate(); worker = null; resolve(null); };
      try {
        const url = URL.createObjectURL(new Blob([MN.workerSource], { type: 'text/javascript' }));
        w = new Worker(url);
        URL.revokeObjectURL(url);
      } catch (_) { return fail(); }
      const timer = setTimeout(fail, 3000);
      w.onerror = () => { clearTimeout(timer); fail(); };
      w.onmessage = e => {
        if (e.data && e.data.pong) { clearTimeout(timer); worker = w; resolve(w); return; }
        const p = pending.get(e.data.id);
        if (p) { pending.delete(e.data.id); p(e.data); }
      };
      w.postMessage({ ping: true });
    });
    return workerReady;
  }
  function killWorker() {
    if (worker) worker.terminate();
    worker = null; workerReady = null;
    for (const p of pending.values()) p({ error: 'worker stopped' });
    pending.clear();
  }
  async function pipeline(bitmap, opts) {
    const w = await getWorker();
    if (w) {
      const id = ++reqId;
      const res = await new Promise(resolve => {
        pending.set(id, resolve);
        try { w.postMessage({ id, bitmap, opts }, [bitmap]); }
        catch (err) { pending.delete(id); resolve({ error: String(err) }); }
      });
      if (res.error) throw new Error(res.error);
      return res;
    }
    return MN.runPipeline(bitmap, opts);
  }

  // ---------- styles ----------
  const style = document.createElement('style');
  style.id = 'manhwa-night-style';
  function updateStyle() {
    let css = 'img.mn-pending{filter:brightness(.25)!important}';
    if (S.pageBg) css += `html,body{background:${S.darkColor}!important}`;
    style.textContent = css;
  }

  // ---------- loading pixels without downloading twice ----------
  function b64ToBlob(b64, type) {
    const bin = atob(b64);
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return new Blob([u8], { type });
  }

  async function loadBitmap(img, url) {
    // same-origin or CORS-enabled images: use the already-decoded <img>, no network
    let sameOrigin = false;
    try { sameOrigin = new URL(url, location.href).origin === location.origin; } catch (_) {}
    if (sameOrigin || img.crossOrigin != null || url.startsWith('data:') || url.startsWith('blob:')) {
      try { return await createImageBitmap(img); } catch (_) { /* fall through */ }
    }
    // cross-origin: usually served from the HTTP cache
    try {
      const r = await fetch(url, { mode: 'cors', credentials: 'omit', referrer: location.href });
      if (r.ok) return await createImageBitmap(await r.blob());
    } catch (_) { /* CORS blocked */ }
    // last resort: extension background (bypasses CORS, sets Referer)
    const res = await ext.runtime.sendMessage({ type: 'mn-fetch', url, referrer: location.href });
    if (!res || !res.ok) throw new Error((res && res.error) || 'fetch failed');
    return createImageBitmap(b64ToBlob(res.b64, res.type));
  }

  // ---------- object URLs ----------
  // In Gecko a blob: URL made by a content script belongs to the extension and the page's <img> may
  // refuse it, so the URL is created in the page's own context instead.
  const pageURL = GECKO && window.wrappedJSObject ? window.wrappedJSObject.URL : null;
  function makeURL(blob) {
    if (pageURL) {
      try { return pageURL.createObjectURL(cloneInto(blob, window.wrappedJSObject)); } catch (_) { /* fall back */ }
    }
    return URL.createObjectURL(blob);
  }
  function revokeURL(u) {
    if (!u || !u.startsWith('blob:')) return;
    try { (pageURL || URL).revokeObjectURL(u); } catch (_) {}
    try { URL.revokeObjectURL(u); } catch (_) {}
  }
  const blobToDataURL = blob => new Promise((res, rej) => {
    const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob);
  });

  // ---------- cache ----------
  function cacheGet(src) {
    const v = cache.get(src);
    if (v) { cache.delete(src); cache.set(src, v); }
    return v;
  }
  function inUse(out) {
    for (const img of touched) if (img.isConnected && img.src === out) return true;
    return false;
  }
  function cachePut(src, v) {
    cache.set(src, v);
    for (const [k, old] of cache) {
      if (cache.size <= CACHE_MAX) break;
      if (old.out && inUse(old.out)) continue;
      cache.delete(k);
      revokeURL(old.out);
    }
  }
  function clearCache() {
    for (const v of cache.values()) revokeURL(v.out);
    cache.clear();
  }

  // ---------- processing ----------
  const currentSrc = img => img.currentSrc || img.src || '';
  function isOurs(img) {
    const st = state.get(img);
    return !!(st && st.out && img.src === st.out);
  }
  function eligible(img) {
    return img.complete && img.naturalWidth >= S.minWidth && img.naturalHeight >= S.minHeight &&
      img.naturalWidth * img.naturalHeight <= 40e6;
  }

  function apply(img, src, out) {
    const prev = state.get(img);
    const orig = prev && prev.orig !== undefined ? prev.orig : img.getAttribute('src');
    const origSrcset = prev && prev.origSrcset !== undefined ? prev.origSrcset : img.getAttribute('srcset');
    state.set(img, { orig, origSrcset, out, src });
    touched.add(img);
    if (img.hasAttribute('srcset')) img.removeAttribute('srcset');
    img.decoding = 'async'; // decode the new image off the main thread
    img.src = out;
  }

  // if the page refuses our blob: URL (CSP img-src or browser rules), retry once as a data: URL
  function watchLoad(img, src, entry) {
    if (!entry.out.startsWith('blob:')) return;
    img.addEventListener('error', async () => {
      if (!active || img.src !== entry.out || !entry.blob) return;
      try {
        const data = await blobToDataURL(entry.blob);
        revokeURL(entry.out);
        entry.out = data; entry.blob = null;
        if (active) apply(img, src, data);
      } catch (_) { /* leave the original image */ }
    }, { once: true });
  }

  // Gecko: the background page fetches and processes in its own process (no CORS limits,
  // no page CSP, never blocks the page). Returns null when unavailable.
  async function processInBackground(src) {
    if (!GECKO) return null;
    const msg = { type: 'mn-process', url: src, referrer: location.href, opts: S };
    if (src.startsWith('data:') || src.startsWith('blob:')) msg.blob = await (await fetch(src)).blob();
    try {
      const res = await ext.runtime.sendMessage(msg);
      return res && !res.error ? res : null;
    } catch (_) { return null; }
  }

  async function processImg(img) {
    if (!active || !img.isConnected || isOurs(img)) return;
    const src = currentSrc(img);
    if (!src) return;
    const hit = cacheGet(src);
    if (hit) { if (hit.out) { apply(img, src, hit.out); watchLoad(img, src, hit); } return; }

    const myGen = gen;
    img.classList.add('mn-pending');
    try {
      let res = await processInBackground(src);
      if (!res) res = await pipeline(await loadBitmap(img, src), S);
      if (myGen !== gen) return;
      if (!res.changed) { cachePut(src, { skip: true }); return; }
      const entry = { out: makeURL(res.blob), blob: res.blob };
      cachePut(src, entry);
      if (active && currentSrc(img) === src) { apply(img, src, entry.out); watchLoad(img, src, entry); }
    } catch (e) {
      if (myGen === gen) cachePut(src, { skip: true });
      console.debug('[Manhwa Night] skipped', src, e);
    } finally {
      img.classList.remove('mn-pending');
    }
  }

  function enqueue(img) {
    if (!active || isOurs(img)) return;
    if (!img.complete || !img.naturalWidth) {
      img.addEventListener('load', () => enqueue(img), { once: true });
      return;
    }
    if (!eligible(img)) return;
    queue.add(img);
    pump();
  }

  // closest to the viewport first
  function nextImg() {
    let best = null, bestD = Infinity;
    const vh = innerHeight;
    for (const img of queue) {
      if (!img.isConnected) { queue.delete(img); continue; }
      const r = img.getBoundingClientRect();
      const d = r.bottom < 0 ? -r.bottom : r.top > vh ? r.top - vh : 0;
      if (d < bestD) { bestD = d; best = img; }
    }
    if (best) queue.delete(best);
    return best;
  }

  async function pump() {
    if (running) return;
    running = true;
    try {
      let img;
      while (active && (img = nextImg())) await processImg(img);
    } finally { running = false; }
  }

  function watch(img) {
    if (img.__mnWatched) return;
    img.__mnWatched = true;
    io.observe(img);
  }
  function scan(root) {
    if (root.tagName === 'IMG') watch(root);
    else if (root.querySelectorAll) root.querySelectorAll('img').forEach(watch);
  }

  // ---------- enable / disable ----------
  function enable() {
    if (active) return;
    active = true;
    updateStyle();
    (document.head || document.documentElement).appendChild(style);
    io = new IntersectionObserver(entries => {
      for (const e of entries) {
        if (e.isIntersecting) enqueue(e.target);
        else queue.delete(e.target); // scrolled far away before we got to it
      }
    }, { rootMargin: PRELOAD_MARGIN });
    mo = new MutationObserver(muts => {
      for (const m of muts) {
        if (m.type === 'childList') { m.addedNodes.forEach(n => n.nodeType === 1 && scan(n)); continue; }
        const img = m.target;
        if (img.tagName !== 'IMG' || isOurs(img)) continue;
        // the site (lazy loader) swapped the image: forget our version and redo
        const st = state.get(img);
        if (st && st.out) state.set(img, { orig: img.getAttribute('src'), origSrcset: img.getAttribute('srcset') });
        img.__mnWatched = false;
        io.unobserve(img);
        watch(img);
      }
    });
    const start = () => {
      if (!active) return;
      scan(document);
      mo.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'srcset'] });
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
    else start();
  }

  function disable() {
    if (!active) return;
    active = false;
    gen++;
    if (mo) mo.disconnect();
    if (io) io.disconnect();
    queue.clear();
    for (const img of touched) {
      const st = state.get(img);
      if (!st) continue;
      if (st.origSrcset) img.setAttribute('srcset', st.origSrcset);
      if (st.orig != null) img.setAttribute('src', st.orig);
    }
    touched.clear();
    state = new WeakMap();
    clearCache();
    killWorker();
    style.remove();
    document.querySelectorAll('img').forEach(i => { i.__mnWatched = false; i.classList.remove('mn-pending'); });
  }

  function refresh() {
    disable();
    if (S.sites.includes(host)) enable();
  }

  let t = null;
  ext.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync') return;
    for (const k in changes) S[k] = changes[k].newValue;
    clearTimeout(t);
    t = setTimeout(refresh, 250);
  });

  // free memory when the tab is hidden for a while
  let hideTimer = null;
  document.addEventListener('visibilitychange', () => {
    clearTimeout(hideTimer);
    if (document.hidden) hideTimer = setTimeout(() => { if (!running) killWorker(); }, 60000);
  });

  ext.storage.sync.get(DEFAULTS).then(v => {
    S = { ...DEFAULTS, ...v };
    if (S.sites.includes(host)) enable();
  });

})();
