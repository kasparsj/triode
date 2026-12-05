# Contributing

## Development setup

```bash
npm ci
npm run dev
```

## Local app and renderer

On Node 22.13 or later, build the separate app and renderer packages and start
both loopback servers.

```bash
node scripts/site/build-phase-two-site.mjs
node scripts/site/serve-phase-two-site.mjs
```

Open the printed app URL on `localhost`. Its renderer uses `127.0.0.1`,
so the browser treats the two origins as separate sites. Restart the server after
rebuilding. Accounts are closed by default.

To try internal sign-in, register a local callback for each approved provider
you want to use. For app port `8788`, the callback URLs are
`http://localhost:8788/api/auth/callback/github` and
`http://localhost:8788/api/auth/callback/google`. Set the matching client ID
and secret in your local shell. A Google setup uses
`TRIODE_PHASE_TWO_GOOGLE_CLIENT_ID` and `TRIODE_PHASE_TWO_GOOGLE_CLIENT_SECRET`.
Use an allowlist of provider issuer and subject pairs. GitHub subjects are
numeric user IDs written as strings. Google subjects are the `sub` claim.

```bash
export TRIODE_PHASE_TWO_APP_PORT=8788
export TRIODE_PHASE_TWO_INTERNAL_ACCOUNTS=1
export TRIODE_PHASE_TWO_GITHUB_CLIENT_ID='your-local-client-id'
export TRIODE_PHASE_TWO_GITHUB_CLIENT_SECRET='your-local-client-secret'
export TRIODE_PHASE_TWO_ACCOUNT_ALLOWLIST='[{"issuer":"https://github.com","subject":"123456"}]'
node scripts/site/serve-phase-two-site.mjs
```

Use `https://accounts.google.com` as the issuer for Google subjects. The local
server keeps accounts, hearts, and private sketches in `.omx/data/phase-two-accounts.sqlite` across
restarts. The SQLite adapter runs the same queries and migrations as the app's D1
binding. For local D1 testing, pass `appEnv: { DB }` when starting
`startPhaseTwoSite()` with the app API handler. The renderer receives only its
asset binding.

Use **New sketch** and **Save sketch** to start a private draft, or use
**Fork** to save a copy of the current code and parameter values. **My Sketches**
opens your saved drafts. **Save draft** updates the working copy. **Save checkpoint**
records an independent snapshot, and **Checkpoints** lets you restore one as
the working draft. Saved code waits for **Run** when you open or restore it.

For publishing, reporting and moderation, see the
[community publishing guide](docs/community-publishing.md).

```bash
node scripts/smoke/phase-two-routing.mjs
node scripts/smoke/phase-two-accounts.mjs
node scripts/smoke/phase-three-api.mjs
node scripts/smoke/browser-phase-three-sketches.mjs
```

## Required checks before opening a PR

Run this exact sequence:

```bash
npm run release:verify-meta
npm run docs:verify-sync
npm run docs:verify-coverage
npm run docs:check-links
npm run build
npm run site:build
npm run test:smoke
npm run pack:check
npx playwright install chromium firefox
npm run test:smoke:browser
```

Or run all with:

```bash
npm run ci:check
```

## What maintainers expect in PRs

- Keep changes additive unless a breaking change is unavoidable.
- Avoid public API changes unless there is a concrete correctness or safety reason.
- Update docs when behavior changes.
- Add a changelog entry under `## [Unreleased]` for user-visible changes.
- If API surface changes, run `npm run docs:generate` and commit updated `docs/.generated/*` and `docs/api.md`.

## Commit and release hygiene

- Keep commits reviewable and scoped to a single concern.
- Ensure `dist/triode.js` is regenerated when source changes affect the bundle.
- Release tags must use `vX.Y.Z` format and point to a green CI commit.
