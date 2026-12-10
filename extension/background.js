// Background: fetches images the page's CORS rules block, and (Firefox/Zen) processes images
// in the extension process. In Firefox this runs as a background script after processor.js.
const ext = globalThis.browser || globalThis.chrome;
const DEFAULTS = { sites: [] };

function ruleIdFor(host) {
  let h = 0;
  for (let i = 0; i < host.length; i++) h = (h * 31 + host.charCodeAt(i)) | 0;
  return (Math.abs(h) % 1000000) + 1;
}

function toBase64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = '';
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  return btoa(bin);
}

async function fetchBlob(url, referrer) {
  const host = new URL(url).hostname;
  const id = ruleIdFor(host);
  // Many manga CDNs check the Referer header (hotlink protection)
  if (referrer) {
    await ext.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [id],
      addRules: [{
        id, priority: 1,
        action: { type: 'modifyHeaders', requestHeaders: [{ header: 'Referer', operation: 'set', value: referrer }] },
        condition: { requestDomains: [host], tabIds: [ext.tabs.TAB_ID_NONE], resourceTypes: ['xmlhttprequest', 'other'] }
      }]
    });
  }
  const r = await fetch(url, { credentials: 'include' });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.blob();
}

async function fetchImage(url, referrer) {
  const blob = await fetchBlob(url, referrer);
  return { ok: true, b64: toBase64(await blob.arrayBuffer()), type: blob.type || 'image/jpeg' };
}

// Firefox/Zen only: messages carry Blobs (structured clone), so the whole pipeline runs here
async function processImage(msg) {
  const blob = msg.blob || await fetchBlob(msg.url, msg.referrer);
  const res = await globalThis.MN.runPipeline(await createImageBitmap(blob), msg.opts);
  return { changed: res.changed, blob: res.blob || null };
}

ext.runtime.onMessage.addListener((msg, _sender, send) => {
  if (msg && msg.type === 'mn-fetch') {
    fetchImage(msg.url, msg.referrer).then(send, e => send({ ok: false, error: String(e && e.message || e) }));
    return true;
  }
  if (msg && msg.type === 'mn-process') {
    if (!globalThis.MN) { send({ error: 'no processor' }); return false; }
    processImage(msg).then(send, e => send({ error: String(e && e.message || e) }));
    return true;
  }
});

ext.commands.onCommand.addListener(async cmd => {
  if (cmd !== 'toggle-site') return;
  const [tab] = await ext.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.url) return;
  let host;
  try { host = new URL(tab.url).hostname; } catch { return; }
  const { sites } = await ext.storage.sync.get(DEFAULTS);
  const i = sites.indexOf(host);
  if (i >= 0) sites.splice(i, 1); else sites.push(host);
  await ext.storage.sync.set({ sites });
});
