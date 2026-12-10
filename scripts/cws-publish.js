// Uploads the Chrome package to the Chrome Web Store (API v2) and submits it for review.
//   node scripts/cws-publish.js [path/to/package.zip]
//
// Environment:
//   CWS_PUBLISHER_ID, CWS_EXTENSION_ID          required
//   CWS_SERVICE_ACCOUNT_JSON                    a service account key (JSON text), or
//   CWS_CLIENT_ID, CWS_CLIENT_SECRET, CWS_REFRESH_TOKEN   an OAuth client and refresh token
// The API cannot create an item: the first version is uploaded by hand in the Developer Dashboard.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const env = process.env;
const zip = process.argv[2] || path.join(__dirname, '..', 'dist', 'manhwa-night-chrome.zip');
const SCOPE = 'https://www.googleapis.com/auth/chromewebstore';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const API = 'https://chromewebstore.googleapis.com';

async function request(url, init) {
  const res = await fetch(url, init);
  const text = await res.text();
  if (!res.ok) throw new Error(`${init.method || 'GET'} ${new URL(url).pathname} -> ${res.status}\n${text}`);
  return text ? JSON.parse(text) : {};
}

async function accessToken() {
  let form;
  if (env.CWS_SERVICE_ACCOUNT_JSON) {
    const key = JSON.parse(env.CWS_SERVICE_ACCOUNT_JSON);
    const now = Math.floor(Date.now() / 1000);
    const part = o => Buffer.from(JSON.stringify(o)).toString('base64url');
    const unsigned = part({ alg: 'RS256', typ: 'JWT' }) + '.' +
      part({ iss: key.client_email, scope: SCOPE, aud: TOKEN_URL, iat: now, exp: now + 600 });
    const signature = crypto.sign('RSA-SHA256', Buffer.from(unsigned), key.private_key).toString('base64url');
    form = { grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: unsigned + '.' + signature };
  } else if (env.CWS_CLIENT_ID && env.CWS_CLIENT_SECRET && env.CWS_REFRESH_TOKEN) {
    form = {
      grant_type: 'refresh_token',
      client_id: env.CWS_CLIENT_ID,
      client_secret: env.CWS_CLIENT_SECRET,
      refresh_token: env.CWS_REFRESH_TOKEN
    };
  } else {
    throw new Error('Set CWS_SERVICE_ACCOUNT_JSON, or CWS_CLIENT_ID + CWS_CLIENT_SECRET + CWS_REFRESH_TOKEN');
  }
  const { access_token } = await request(TOKEN_URL, { method: 'POST', body: new URLSearchParams(form) });
  return access_token;
}

async function main() {
  for (const name of ['CWS_PUBLISHER_ID', 'CWS_EXTENSION_ID']) {
    if (!env[name]) throw new Error(`${name} is not set`);
  }
  const item = `publishers/${env.CWS_PUBLISHER_ID}/items/${env.CWS_EXTENSION_ID}`;
  const auth = { Authorization: `Bearer ${await accessToken()}` };

  const upload = await request(`${API}/upload/v2/${item}:upload`, {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/zip' },
    body: fs.readFileSync(zip)
  });
  let state = upload.uploadState;
  for (let i = 0; state === 'IN_PROGRESS' && i < 60; i++) {
    await new Promise(r => setTimeout(r, 5000));
    state = (await request(`${API}/v2/${item}:fetchStatus`, { headers: auth })).lastAsyncUploadState;
  }
  if (state !== 'SUCCEEDED') throw new Error(`Upload did not succeed: ${state}\n${JSON.stringify(upload)}`);
  console.log(`Uploaded ${path.basename(zip)}${upload.crxVersion ? ' (version ' + upload.crxVersion + ')' : ''}`);

  const published = await request(`${API}/v2/${item}:publish`, {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: '{}'
  });
  console.log(`Submitted for review: ${published.state}`);
  for (const w of published.warningInfo?.warnings || []) console.log(`warning: ${w.reason}: ${w.description}`);
}

main().catch(e => {
  console.error(e.message);
  process.exit(1);
});
