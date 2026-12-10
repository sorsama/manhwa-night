// Checks extension/_locales against the manifest and the popup, so a language cannot ship half done.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ext = path.join(__dirname, '..', 'extension');
const localesDir = path.join(ext, '_locales');
const read = file => fs.readFileSync(path.join(ext, file), 'utf8');
const manifest = JSON.parse(read('manifest.json'));
const locales = Object.fromEntries(fs.readdirSync(localesDir).map(code =>
  [code, JSON.parse(fs.readFileSync(path.join(localesDir, code, 'messages.json'), 'utf8'))]));
const base = locales[manifest.default_locale];

test('the default locale exists', () => {
  assert.ok(base, `_locales/${manifest.default_locale}/messages.json is missing`);
});

test('every locale has the same keys as the default one, with text in each', () => {
  const keys = Object.keys(base).sort();
  for (const [code, messages] of Object.entries(locales)) {
    assert.deepStrictEqual(Object.keys(messages).sort(), keys, `${code}: keys differ from ${manifest.default_locale}`);
    for (const key of keys) {
      assert.ok(typeof messages[key].message === 'string' && messages[key].message.trim(), `${code}: ${key} is empty`);
    }
  }
});

test('the description fits the 132 characters the stores allow', () => {
  for (const [code, messages] of Object.entries(locales)) {
    assert.ok(messages.extDescription.message.length <= 132, `${code}: ${messages.extDescription.message.length} characters`);
  }
});

test('every message the manifest and the popup use is defined', () => {
  const used = new Set();
  for (const m of JSON.stringify(manifest).matchAll(/__MSG_(\w+?)__/g)) used.add(m[1]);
  for (const m of read('popup.html').matchAll(/data-i18n(?:-label)?="(\w+)"/g)) used.add(m[1]);
  assert.ok(used.size > 0);
  for (const key of used) assert.ok(base[key], `${key} is not in _locales/${manifest.default_locale}`);
});

test('the language list in the popup matches the locale folders', () => {
  const block = read('popup.js').match(/const LANGS = \{([\s\S]*?)\};/);
  assert.ok(block, 'LANGS not found in popup.js');
  const listed = [...block[1].matchAll(/(\w+):\s*'/g)].map(m => m[1]).sort();
  assert.deepStrictEqual(listed, Object.keys(locales).sort());
});
