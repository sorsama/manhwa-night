// Run by `npm version`: copies the new version from package.json into extension/manifest.json.
// With --check <version>, only verifies that both files carry that version (used by the release workflow).
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const manifestPath = path.join(root, 'extension', 'manifest.json');
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

const check = process.argv.indexOf('--check');
if (check !== -1) {
  const want = process.argv[check + 1];
  if (version !== want || manifest.version !== want) {
    console.error(`Tag is ${want}, but package.json has ${version} and manifest.json has ${manifest.version}`);
    process.exit(1);
  }
} else if (manifest.version !== version) {
  manifest.version = version;
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
  console.log(`extension/manifest.json -> ${version}`);
}
