# Community publishing: local verification and release handoff

The local app on `localhost` owns sign-in, private sketches, publications,
hearts and reports. The renderer on `127.0.0.1` receives an editor snapshot
from the app and runs it only on request. It has no account API or database
binding. Public account enrollment stays closed.

## Publish and withdraw a sketch

1. Open a private sketch from **My Sketches**. Save the draft, run the whole
   sketch, and return to the sketch output if you were inspecting an output.
   In Current, use **Run whole sketch**. In Original, use **Run**.
2. Select **Publish sketch**. Check the saved revision, license and source
   credits. Select **Capture preview**, check the still, then select **Publish**.
3. Open the public link in a signed-out browser. The gallery card shows the
   captured frame, title, author and heart count. The public sketch shows the
   same credit and license. Its code waits for Run. Further private saves do
   not change the public revision or preview.
4. Sign in to heart or fork. A fork keeps the published source revision and
   credits while saving your edits as a separate private draft.
5. The owner can open **Publish sketch** again to unpublish. A visitor can use
   **Report sketch**, including while signed out. A maintainer can open
   **Review reports**, inspect the sketch, and confirm removal.

Both types of withdrawal remove the card and deny the old public link, public
API and preview image. Private drafts, checkpoints and existing private forks
remain. An owner who unpublishes can publish again at a new link. A removal by
a maintainer prevents the same sketch from being republished. Withdrawal cannot
recall a copy a visitor already downloaded.

## Run the local checks

Use Node 22.13 or later and the Chromium build for the locked Playwright
version. Install Chromium with `npx playwright install chromium` if needed.

```bash
npm ci
npm test
npm run lint
npm run typecheck
git diff --check
node scripts/site/build-phase-two-site.mjs
node scripts/smoke/phase-two-routing.mjs
node scripts/smoke/phase-three-api.mjs
node scripts/smoke/browser-phase-three-sketches.mjs
node scripts/smoke/phase-four-api.mjs
node scripts/smoke/browser-phase-four-publications.mjs
node scripts/smoke/browser-phase-four-original.mjs
npm run ci:check
```

The Phase 4 smoke scripts use an in-process SQLite adapter for the app's D1
interface and synthetic GitHub identities for owner, visitor and maintainer.
The browser scripts exercise signed-out desktop and phone-sized Chromium
viewports. No OAuth secrets or hosted D1 database are needed.

For a manual internal account setup, see [Contributing](../CONTRIBUTING.md).
To enable the maintainer view, set `TRIODE_PHASE_FOUR_MAINTAINER_ALLOWLIST` to a
JSON array of provider issuer and subject pairs. Each maintainer must also be
on the existing internal account allowlist. It is empty by default.

## Before a hosted release

- The current handlers accept only the two loopback origins. Prepare separate
  app and renderer Worker entry points with explicit HTTPS origins and bindings
  before attempting the hosted checks below.
- With a staging environment available, back up staging D1 and apply
  `site/accounts/migrations/0003_publications.sql` after the account and
  private-sketch migrations. Check that existing account, heart and sketch
  rows still load. Do not drop the publication tables during an app rollback.
- Keep the app and renderer on separate sites. Bind D1 and set the approved
  provider callback settings only on the app. Check the real GitHub and Google
  callbacks, configured maintainer access and closed enrollment over HTTPS.
- On staging, check desktop and physical phones, WebGPU and WebGL 2, the
  media permissions and the execution boundary across current, archived and
  versioned editors. Repeat publish, report and both withdrawals; verify
  the preview response cannot be served from a shared cache after withdrawal.
  Set report traffic limits before exposing the app widely.
- Check legacy links, versioned docs and archived routes. Get a separate
  release decision before changing production or DNS. Local Chromium,
  synthetic OAuth and SQLite checks do not qualify any hosted environment.
