# Holiday production hotfix — local candidate

**Update:** full isolated application QA is now PASS; production enablement is STOP on the existing release policy. See [RELEASE-STOP.md](RELEASE-STOP.md) for current evidence and the required next decision. Earlier unavailable-DB attempts below are retained chronologically, not counted as current acceptance.

## Scope and base

Branch `codex/holiday-production-hotfix`, based on fetched `origin/master` `e7642d7` (PR75 infrastructure merge). Read-only production Docker image labels report revision `02190952774e1a0cb9c37d66951adcb98c130008`. Before implementation, `git diff 0219095 e7642d7 -- src drizzle package.json package-lock.json` was empty. This preserves the current production product baseline without bringing in staging features, rewards UX or achievements02. No working tree from those tasks was changed.

The production image was inspected read-only; no container, configuration, file, DB, credentials or scheduler on either VPS was changed. No push, PR, merge, image publication or deployment performed. RELEASE HOLD remains in force.

## Implementation

- Original owner-supplied PNG copied byte-for-byte to `public/holiday/garland.png`, SHA256 `db508f097b7431dda5eb9decad22e762419b7d5a317619410d5a83a4b9e1ea1a`. RGBA480x720, transparent centre. It is an overlay, not a destructive rewrite of uploaded covers. Applies to shared non-decorative cover components in catalogue/library/updates/detail pages, including missing-cover fallbacks. Decorative background art is excluded.
- Snow adapted from owner-supplied `dracoteka-snow-code.txt` into a lifecycle-managed client component. No global mutable API, external script, dependencies or arbitrary runtime configuration. At most125flakes desktop/52mobile, DPR≤2, drawing≤30FPS. Pointer events disabled on canvas, hidden from assistive technology.
- Respects `prefers-reduced-motion`, pauses in hidden tabs, removes listeners and animation on unmount. Accessible user toggle; preference stored only in this browser (storage failure is tolerated). Mobile button raised above the bottom navigation area.
- No effects in admin/read/reader/chapters route segments. Existing tea logo, navigation, reader, roles and business logic unchanged.
- Independent **runtime**, exact-string opt-in flags: `HOLIDAY_SNOW_ENABLED=true` and `HOLIDAY_GARLAND_ENABLED=true`. Unset/false/malformed means OFF. Root server layout passes booleans to the shell; no NEXT_PUBLIC/build-time activation. Root layout already uses cookies/dynamic rendering.
- Repository production Compose forwards both flags with `false` defaults; example environment records OFF. Installed production Compose has not been edited and must be inspected separately before a release. No CI HOLD, publication/deployment conditions or gate protections changed; only mandatory unit-test step added.

## Verification

PASS: exact lockfile `npm ci`; production `next build` on Next16.4.5, TypeScript, targeted ESLint,3unit tests/0skips. Build uses an unreachable synthetic loopback DATABASE_URL as the existing Dockerfile does; no working database connection. Schema and dependency manifests have no diff.

PASS:12 database-free production-mode React SSR/hydration component scenarios, Chromium (Edge) and Firefox,390/1280px,night/paper/tea. Actual `CoverImage`, `HolidaySnow`, snow engine and holiday stylesheet are bundled into a synthetic fixture. Verified garland/no-garland flags, click-through, pause/persistence/re-enable, reduced-motion changes, and no console/page errors. Screenshots `mobile.png` and `desktop.png` use **synthetic covers and fixture layout**, not a clone of the production catalogue. Raw results `browser-results.json`;12 full screenshots retained locally under `.qa/holiday`.

Unit tests cover independent fail-closed flags, excluded routes, reduced-motion startup, visibility pause/resume, DPR bound and cleanup of every registered listener/animation. Both flag/route and lifecycle tests are explicitly wired into existing mandatory verify CI. Remote CI has not run (no push authorized).

Existing Compose auth contract:5PASS/0skip. Existing CI policy suite:21executed PASS,3platform skips out of24; skipped cases are not counted as PASS. The first policy attempt failed because the test's environment mocking interacted with inherited GIT_CONFIG_COUNT/KEY/VALUE entries. Repeated in a child shell without those injected config entries (no repository/global Git config changed):0failures. Linux-only checks still require remote Linux CI after authorized push. No tests/assertions or release classifications were weakened.

Not PASS: optional actual Next production-build login smoke with deliberately unavailable QA DB. Page200, runtime flags and snow mount/toggle/persistence worked, but strict no-console-errors assertion failed on existing access-gate503 responses for DB-dependent requests. No errors were filtered to turn this into PASS. Isolated Docker engine was unavailable; no DB or infrastructure was started to mask the issue. This does not establish full catalogue/application acceptance. Repeat against a disposable migrated synthetic DB before production approval, then do public acceptance after release. The diagnostic remains reproducible as `scripts/holiday-app-smoke.mjs`; it expects loopback3198 and a configured disposable DB.

Initial build failed because a temporary node_modules junction pointed outside the Turbopack root and used a mismatched Next16.3.3; corrected by removing only the owned junction and installing the unmodified lockfile. Initial Firefox QA failed with a mismatched Playwright/protocol. Isolated Playwright1.57.0 with explicit HOLIDAY_FIREFOX pointing to installed Firefox1538 completed all scenarios; its default Firefox1497 was not installed, so the explicit executable override is required on this machine. These unsuccessful startup attempts do not count as successful tests.

`npm ci` reported7 inherited dependency audit findings (1low/5moderate/1critical). Dependencies unchanged; findings have not been independently triaged in this cosmetic patch. No automatic audit fix or security gate weakening performed.

## Remaining release checkpoints

1. Review exact diff and local screenshots. Repeat full application catalogue/library/detail/login acceptance on a disposable migrated DB, including user with beta access and logged-out public gating, real generated cover media and no hydration errors. Existing guards remain active.
2. Obtain owner authorization for push/Draft PR and production-only release plan. Do not merge staging into master. Preserve CI HOLD and required checks; current literal-HOLD workflows will not magically publish this image. Any production publication path requires a separately approved bounded procedure, not a bypass in this patch.
3. Before release re-read production image revision/digest, current master, protected parameters, actual installed Compose and backup/readback health. If baseline drifted, STOP/rebase narrowly and recheck. Review/admit only this hotfix, no migrations expected.
4. Preserve installed Compose/env/image digest (protected copies; no secrets in Git). Add only the two runtime mappings, default false, to the actual production Compose under separate authorization. Validate rendered config without printing secrets. Build/publish exact approved SHA and pin digest through agreed release procedure. No automatic release action is present here.
5. Initially deploy flags OFF, check health/receipt/image identity and existing data. Enable garland/snow independently only after owner acceptance. This requires controlled app recreation/restart, not image rebuild or DB changes. Check all catalogue covers, library, details, missing media, mobile readability, login, reduced motion, pause persistence and no admin/reader effects.
6. After holidays set both flags `false` and recreate only the app using the same pinned image/config. No version rollback, DB rollback, source/media deletion or retention change needed. If hotfix itself fails, use preserved configuration and exact previous image via the approved release path; never restore an old DB to remove decoration.
7. Carry this small patch separately into staging via a reviewed cherry-pick/adaptation. Do not merge unfinished staging functionality into production, and do not silently overwrite the newer AppShell. Staging compatibility is not claimed or deployed by this branch.

## Reproduction

```powershell
npm ci
node --import tsx --test src/shared/holiday/config.test.ts src/shared/holiday/snow.test.ts
npx tsc --noEmit
npx eslint src/shared/holiday src/shared/components/media/CoverImage.tsx src/shared/components/shell/AppShell.tsx src/app/layout.tsx scripts/holiday-browser.mjs scripts/holiday-fixture.tsx scripts/holiday-app-smoke.mjs
$env:DATABASE_URL='postgresql://holiday_qa:unused@127.0.0.1:1/holiday_build_only'
npm run build
npm install --prefix .qa/browser --no-save --ignore-scripts playwright-core@1.57.0
# Requires a compatible installed Firefox and Chromium/Edge; paths can be supplied
# through HOLIDAY_FIREFOX/HOLIDAY_CHROMIUM and WD_BROWSER_ROOT.
# This machine used the existing firefox-1538 executable via HOLIDAY_FIREFOX.
$env:NODE_ENV='production'
node --import tsx scripts/holiday-browser.mjs
```

No live release is implied by these commands. Real full-app QA requires its own disposable database; never substitute a working DSN.
