const ext = globalThis.browser || globalThis.chrome;
const DEFAULTS = {
  sites: [], threshold: 232, bubbles: true, grayPages: true, pageBg: true,
  darkColor: '#121212', bubbleColor: '#26262c', textColor: '#e8e8e8'
};

(async () => {
  const [tab] = await ext.tabs.query({ active: true, currentWindow: true });
  let host = '';
  try { host = new URL(tab.url).hostname; } catch { /* chrome:// pages */ }
  document.getElementById('host').textContent = host || '—';

  const s = await ext.storage.sync.get(DEFAULTS);
  const $ = id => document.getElementById(id);

  $('site').checked = !!host && s.sites.includes(host);
  $('site').disabled = !host;
  $('threshold').value = s.threshold;
  $('thv').textContent = s.threshold;
  $('bubbles').checked = s.bubbles;
  $('grayPages').checked = s.grayPages;
  $('pageBg').checked = s.pageBg;
  $('darkColor').value = s.darkColor;
  $('bubbleColor').value = s.bubbleColor;
  $('textColor').value = s.textColor;

  $('site').addEventListener('change', async e => {
    const { sites } = await ext.storage.sync.get(DEFAULTS);
    const i = sites.indexOf(host);
    if (e.target.checked && i < 0) sites.push(host);
    if (!e.target.checked && i >= 0) sites.splice(i, 1);
    ext.storage.sync.set({ sites });
  });
  $('threshold').addEventListener('input', e => { $('thv').textContent = e.target.value; });
  $('threshold').addEventListener('change', e => ext.storage.sync.set({ threshold: +e.target.value }));
  for (const k of ['bubbles', 'grayPages', 'pageBg']) $(k).addEventListener('change', e => ext.storage.sync.set({ [k]: e.target.checked }));
  for (const k of ['darkColor', 'bubbleColor', 'textColor']) $(k).addEventListener('change', e => ext.storage.sync.set({ [k]: e.target.value }));
})();
