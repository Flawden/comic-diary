# HOLIDAY-HOTFIX-02 — candidate report

## Scope and release decision

Product preparation only. Draft PR [#87](https://github.com/Flawden/comic-diary/pull/87), based on exact released production/master `1c94c6fffef472bc37c17c07213a1eb585bb80d3`. Read-only live OCI revision and canonical digest matched this base: `sha256:e25bc3fa971380b118cdf70f282fa6ddea693d7de06c765d42d6043dfc4f6263`.

**Release admission HOLD.** No merge, registry publication, deployment, production configuration/DB/VPS modification or staging feature transfer. Main 1.0 RELEASE HOLD and Reader OFF remain. See [LANE-ASSESSMENT.md](LANE-ASSESSMENT.md) for the frozen PR86 incompatibility and the proposed separate approval/control phase. Green functional QA is not release authorization.

## Implemented behavior

- Compact popover above the existing bottom button; outside pointer, Escape, close and repeat-click dismissal. Keyboard controls and focus return. Mobile internal scrolling and navigation clearance.
- Independent snow on/off, density 0.25–2 and speed 0.5–2. One existing snow engine updated in place.
- Independent garland on/off, spacing 38–90 (60 default), glow 2–14 (8), size 5–13 in 0.5 steps (8), pause/resume. Twelve exact owner palettes with names, swatches, repeated colours and source order preserved. [REFERENCES.json](REFERENCES.json) records file hashes and exact palette manifest; tests compare the whole manifest.
- Original unchanged PNG remains the default/selectable option. Its bulb settings are disabled with an explanation because it is a static image. No duplicate PNG/palette overlays.
- Instant changes and shared external preference store, strict finite bounds, stable SSR snapshot, legacy snow-OFF migration, malformed storage recovery, successful-read/failed-write and fully unavailable storage memory fallback. Reset is explicit.
- Server runtime flags independently remain fail-closed and authoritative. Local preferences cannot enable a server-disabled effect.
- Existing admin/reader route exclusions; no cover click interception; no logo, business, auth/role, schema, dependencies or production configuration changes.

## Resource and accessibility limits

Snow retains the previous stricter 52 mobile / 125 desktop particle cap, DPR ≤2 and draw rate ≤30 FPS. Palette overlays exist only on visible covers: at most 12 overlays, 64 bulbs per cover and 384 bulbs total; wire bitmap DPR ≤1.5 and path sampling ≤1024 steps. Budgets may reduce decorations if an unusual viewport shows more covers; hidden covers consume no animated DOM.

Hidden tabs stop RAF and CSS animation. Reduced motion hides snow and keeps static lights; stored preferences survive. Routes/unmount tear down observers, listeners and overlays. Source demo HTML was treated as reference data: injected third-party scripts and embedded demo content were not executed or copied.

## Verification

- Holiday unit suite: 9 PASS, zero skipped.
- Node storage/image isolation contracts: 6 PASS, zero skipped.
- New QA scope contracts: 2 PASS; unchanged old release-policy suite: 28 PASS.
- TypeScript, scoped ESLint and exact clean-Git production image build: PASS.
- Actual production catalogue code, 12 synthetic books, fresh private PostgreSQL17, non-owner/non-superuser app role, no host ports/external traffic or working data.
- Chromium/Firefox × 390/1280 × tea/paper/night = 12 scenarios and 98 page visits. All twelve palettes, five min/max controls, combined maxima, actual halo pixels, persistence, legacy OFF, storage failures, global ON/OFF on the same image, hidden tabs/reduced motion, route transitions/admin exclusion, click-through and unchanged business row counts. No hydration, console or page errors allowed.

Evidence and the final post-optimization measurements are appended below. Local image IDs are not registry digests or deployment receipts.

## Earlier runs and limitations

Earlier browser harness runs failed on a desktop/mobile geometry assumption and on checking an intentionally offscreen cover, including after Firefox reload. The assertions were corrected to use actual trigger geometry and scroll the tested cover into view. Offscreen optimization and assertions were retained. Superseded CI failures were not presented as PASS.

The initial short ON/OFF frame samples had a panel-open asymmetry and are retained as preliminary data. A separate paired test closes the panel, uses the same catalogue/image/browser, alternates ON/OFF order and preserves raw observations. This exposed a real Firefox desktop interaction at maximum combined settings. Isolated component probes found snow and garland each near 17ms P95, but combined rendering near 33ms. Will-change, containment and grouping probes did not fix it and were not committed. A shadow-only diagnostic localized animated external CSS blur; removing it was diagnostic only, never the delivered visual solution.

The candidate instead pre-renders stationary halos into the existing wire canvas when configuration/geometry changes. Filament opacity still animates; glow is retained and a browser regression compares actual halo pixel coverage at min/max. No extra canvas/engine, lower settings, weakened motion rules or concealed errors were used.

Headless Linux Playwright on local Docker Desktop and GitHub runners does not establish a physical-device/GPU capacity guarantee. Raw outliers must remain visible; no new performance SLO replaces the owner's requirements. Production public/manual acceptance and current backups still belong to a separately approved release window.

## Remaining controlled release work

1. Review the exact product diff, screenshots, performance evidence and the proposed one-off lane in LANE-ASSESSMENT.md.
2. Separately authorize the tightly frozen control-phase implementation. Keep existing protections/required checks and main RELEASE HOLD; never reuse PR86 permission or import staging to satisfy promotion.
3. Obtain genuine successful checks/admission for the exact accepted source and immutable image. Revalidate current production/base; STOP on drift.
4. Separately approve merge/publication and exact resulting merge SHA/digest/operator window. Verify backups, image/config/receipt bindings and public acceptance; no migrations or destructive DB rollback.
5. After a successful authorized release, verify new independent cloud and PC backup readback. Record hotfix02 alongside hotfix01 for later staging parity before 1.0; do not transfer either now.

## Post-optimization evidence

Runtime source: `d3205cfccef11a09d1e1bb651a61393b5917c573`. Local clean archive image `sha256:a5f82ede7a3af8b946f0bbaf91bbcc27b4c60e3cb0d439782e4e93567866bea5`. [QA receipt](QA-d3205cf.json) and [acceptance results](ACCEPTANCE-d3205cf.json) record 12 PASS scenarios, 98 visits, unchanged 58 baseline migrations, no business writes and no external requests. This is synthetic QA, not deployment authority.

Paired maximum settings: density2/speed2/spacing38/glow14/size13, dragon palette, closed panel, four alternating cycles, 240 frame intervals per state per scenario. Raw [before](PERFORMANCE-BEFORE.json) and [after](PERFORMANCE-AFTER.json) preserve every sample. All values below are milliseconds.

| Browser | Width | Theme | Before ON P95 | After ON P95 | After OFF P95 | After ON max |
|---|---:|---|---:|---:|---:|---:|
| chromium | 390 | night | 16.80 | 16.70 | 16.70 | 16.80 |
| chromium | 390 | paper | 16.70 | 16.80 | 16.80 | 16.80 |
| chromium | 390 | tea | 16.70 | 16.70 | 16.80 | 16.80 |
| chromium | 1280 | night | 16.70 | 16.70 | 16.70 | 50.10 |
| chromium | 1280 | paper | 16.70 | 16.80 | 16.70 | 33.30 |
| chromium | 1280 | tea | 16.80 | 16.80 | 16.70 | 16.80 |
| firefox | 390 | night | 17.24 | 17.20 | 17.22 | 17.28 |
| firefox | 390 | paper | 17.22 | 17.24 | 17.22 | 17.30 |
| firefox | 390 | tea | 17.24 | 17.24 | 17.24 | 49.62 |
| firefox | 1280 | night | 33.40 | 17.24 | 17.24 | 17.36 |
| firefox | 1280 | paper | 33.40 | 17.22 | 17.24 | 17.32 |
| firefox | 1280 | tea | 33.42 | 17.22 | 17.28 | 17.28 |

**Isolated functional/performance review: PASS within the measured sample. Release admission: HOLD.** The repeat shows no sustained P95 deterioration at maximum combined settings. Isolated ON outliers up to 50.10ms remain in the raw evidence; none were filtered out. This is a short headless comparison, not a long-duration physical-device guarantee. Hidden-tab visibility handlers are tested through dispatched visibility events; reduced motion is browser-emulated.

The final candidate also adds `scripts/holiday02-performance.mjs` to mandatory isolated QA, keeping raw ON/OFF samples bound to the exact candidate SHA/image. It records observations rather than inventing or weakening a performance threshold. The current PR check and artifact list are authoritative for its later documentation/QA-only commit.

CI snapshot for source `978c5a1`: [Verify/PostgreSQL/Windows/classification](https://github.com/Flawden/comic-diary/actions/runs/52776718609) PASS; [actual-image QA](https://github.com/Flawden/comic-diary/actions/runs/52776718645) PASS. The unchanged Staging release gate FAILS; old Holiday immutable acceptance/publish/deploy are SKIPPED, not PASS. Release-plan is UNKNOWN, requiresDeployment=true, safeSourceOnly=false, reason STANDARD_RELEASE_REQUIRED; unclassified new QA/provenance paths are one source of UNKNOWN, and actual application changes require a real release. No classification exception was introduced. The release-plan gitSha is GitHub synthetic PR test merge `5372d43`, not an operator merge or released SHA.

## Screenshots

Synthetic catalogue, unchanged production design:

![Visible covers](catalog-desktop.png)

![Mobile controls](panel-mobile.png)

![All twelve palettes and original option](palettes-mobile.png)
