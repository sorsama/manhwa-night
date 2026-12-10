// Builds browser-specific packages from extension/:
//   dist/chrome/   + dist/manhwa-night-chrome.zip    (Chrome, Edge, Brave, Arc, Opera)
//   dist/firefox/  + dist/manhwa-night-firefox.xpi   (Firefox, Zen, Floorp, LibreWolf, Waterfox)
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const src = path.join(root, 'extension');
const dist = path.join(root, 'dist');
const base = JSON.parse(fs.readFileSync(path.join(src, 'manifest.json'), 'utf8'));

const targets = {
  chrome: m => {
    m.background = { service_worker: 'background.js' };
    delete m.browser_specific_settings;
    return m;
  },
  firefox: m => {
    // Gecko has no background service worker: event-page scripts, with the processor loaded first
    m.background = { scripts: ['processor.js', 'background.js'] };
    m.browser_specific_settings = {
      gecko: {
        id: 'manhwa-night@soursama',
        strict_min_version: '140.0',
        data_collection_permissions: { required: ['none'] }
      },
      // Firefox for Android only understands data_collection_permissions from 142.
      gecko_android: { strict_min_version: '142.0' }
    };
    return m;
  }
};

fs.rmSync(dist, { recursive: true, force: true });
for (const [name, patch] of Object.entries(targets)) {
  const out = path.join(dist, name);
  fs.cpSync(src, out, { recursive: true });
  const manifest = patch(JSON.parse(JSON.stringify(base)));
  fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  const pkg = path.join(dist, name === 'chrome' ? 'manhwa-night-chrome.zip' : 'manhwa-night-firefox.xpi');
  execFileSync('zip', ['-qr', '-X', pkg, '.'], { cwd: out });
  console.log(`${name}: ${path.relative(root, pkg)} (${fs.statSync(pkg).size} bytes)`);
}
