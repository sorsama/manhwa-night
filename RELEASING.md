# Releasing

A release is a git tag. Pushing `v1.6.1` runs [`.github/workflows/release.yml`](.github/workflows/release.yml), which:

1. checks that the tag, `package.json` and `extension/manifest.json` carry the same version, then runs the unit tests, the Firefox lint and the Chromium E2E test;
2. creates a GitHub release with `manhwa-night-<version>-chrome.zip` and the unsigned `.xpi`, using that version's section of `CHANGELOG.md` as the notes;
3. submits the Firefox package to addons.mozilla.org (AMO) as a listed version.

Step 3 is skipped while its secrets are not set. Mozilla reviews the submission before users get it; the workflow does not wait for that.

The extension is not on the Chrome Web Store. Chrome, Edge, Brave and the other Chromium browsers install it from the release's `.zip` with **Load unpacked**.

## Cutting a release

```bash
# 1. add a "## 1.6.1" section to CHANGELOG.md and commit it
npm version patch          # or minor / major: bumps package.json + manifest.json, commits, tags v1.6.1
git push --follow-tags
```

If the AMO job fails (for example an expired key), fix the secret and re-run only that job from the Actions page.

## One-time setup

### Firefox Add-ons (AMO)

1. Sign in at addons.mozilla.org and create API credentials at <https://addons.mozilla.org/developers/addon/api/key/>.
2. Set the secrets `AMO_JWT_ISSUER` and `AMO_JWT_SECRET` under **Settings → Secrets and variables → Actions**, or with `gh secret set NAME`.

The first release with these secrets creates the listing from [`amo-metadata.json`](amo-metadata.json) (summary, category, license). Add the description and screenshots on AMO afterwards. The summary and category in that file are sent with every release.

AMO accepts each version number once per add-on. If a version was already signed with `npm run sign:firefox` (unlisted), bump the version before the first listed release.
