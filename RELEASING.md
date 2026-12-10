# Releasing

A release is a git tag. Pushing `v1.6.1` runs [`.github/workflows/release.yml`](.github/workflows/release.yml), which:

1. checks that the tag, `package.json` and `extension/manifest.json` carry the same version, then runs the unit tests, the Firefox lint and the Chromium E2E test;
2. creates a GitHub release with `manhwa-night-<version>-chrome.zip` and the unsigned `.xpi`, using that version's section of `CHANGELOG.md` as the notes;
3. uploads the Chrome package to the Chrome Web Store and submits it for review;
4. submits the Firefox package to addons.mozilla.org (AMO) as a listed version.

Steps 3 and 4 are skipped while their secrets are not set. Both stores review the submission before users get it; the workflow does not wait for that.

## Cutting a release

```bash
# 1. add a "## 1.6.1" section to CHANGELOG.md and commit it
npm version patch          # or minor / major: bumps package.json + manifest.json, commits, tags v1.6.1
git push --follow-tags
```

If a store job fails (for example an expired key), fix the secret and re-run only that job from the Actions page.

## One-time setup

Add the secrets under **Settings → Secrets and variables → Actions**, or with `gh secret set NAME`.

### Chrome Web Store

The API cannot create an item, so the first version is published by hand.

1. Register at the [Developer Dashboard](https://chrome.google.com/webstore/devconsole/) (one-time fee, 2-step verification required).
2. Run `npm run build`, upload `dist/manhwa-night-chrome.zip` as a new item, fill in the **Store listing** and **Privacy** tabs, and submit it. The Privacy tab asks why the extension needs each permission; [PRIVACY.md](PRIVACY.md) has the wording for host access.
3. In the [Google Cloud Console](https://console.cloud.google.com/), create a project, enable the **Chrome Web Store API**, create a **service account** (no roles needed) and a **JSON key** for it.
4. In the Developer Dashboard, open **Account** and add the service account's email address.
5. Set the secrets:

   | Secret | Value |
   |---|---|
   | `CWS_PUBLISHER_ID` | Developer Dashboard → Account → Publisher ID |
   | `CWS_EXTENSION_ID` | the item's 32-character ID |
   | `CWS_SERVICE_ACCOUNT_JSON` | the whole JSON key file: `gh secret set CWS_SERVICE_ACCOUNT_JSON < key.json` |

   If you cannot create a service account key, set `CWS_CLIENT_ID`, `CWS_CLIENT_SECRET` and `CWS_REFRESH_TOKEN` instead (see [Use the Chrome Web Store API](https://developer.chrome.com/docs/webstore/using-api)). Move the OAuth consent screen out of "Testing" first, or the refresh token expires after a week.

### Firefox Add-ons (AMO)

1. Sign in at addons.mozilla.org and create API credentials at <https://addons.mozilla.org/developers/addon/api/key/>.
2. Set the secrets `AMO_JWT_ISSUER` and `AMO_JWT_SECRET`.

The first release with these secrets creates the listing from [`amo-metadata.json`](amo-metadata.json) (summary, category, license). Add the description and screenshots on AMO afterwards. The summary and category in that file are sent with every release.

AMO accepts each version number once per add-on. If a version was already signed with `npm run sign:firefox` (unlisted), bump the version before the first listed release.
