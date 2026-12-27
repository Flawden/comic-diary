# REWARDS-UX-02: hydration diagnosis and candidate fix

Status: candidate only; RELEASE HOLD. No new merge or deployment authorized.

## Root cause and regression comparison

The exact released image at `7bcabed324d3ead25b6e446e96e495607dea7313`
reproduces React #418 on a full load/reload of `/admin/frames` when its initial
audit events are nonempty and the browser timezone differs from the server.
`FrameManager` used `toLocaleString('ru-RU')` without a timezone in its render.
For the same event, SSR emitted `27.12.2026, 11:38:15` while a Moscow browser
initially rendered `27.12.2026, 14:38:15`. Hydration replaces this mismatched
tree; the original acceptance's two errors corresponded to its two admin reloads.
The React error was not an authorization or reward-ownership failure.

`FrameCollection` has the same issue for `received_at` via `toLocaleDateString`:
in the exact image a UTC+14 browser shows the following day and raises #418 on
`/account/frames`. A date-only display is therefore not safe merely because it
happens to match during a Moscow daytime test. `FrameVersions` formats dates
after a client fetch; it is not the initial SSR trigger, but uses the same fixed
format for consistency after an editor opens.

The previous exact image, SHA `4dbc9db9f4bcdf838ec1ec1038663f8bacc11d0a`,
reproduced the admin failure with identical isolated DB/env and browser settings.
This is a pre-existing defect, not a new PR82 regression. No previous image was
rebuilt or installed on live staging for comparison.

Controlled exact-image observations:

| Variable | Observation |
| --- | --- |
| Browser timezone UTC | SSR/client audit text equal; no #418 |
| Browser Europe/Moscow | #418 on load and reload; exact three-hour text difference |
| Browser Pacific/Kiritimati | collection received date differs by a day; #418 |
| ru-RU / en-US locale | same failure; render explicitly requested ru-RU |
| Classic / Next; tea / paper / night | same failure in all 12 admin combinations |
| Anonymous | redirect to login; no protected audit tree and no #418 |
| Authenticated localhost / 127.0.0.1 QA origin | same failure with valid session cookies on each hostname |

QA was an internal-network clone using the immutable released image, separate
DB/media and HTTPS with a trusted, hostname-valid QA certificate. Live staging
was not changed. The origin comparison kept the application's canonical
Host/Origin checks intact; changing browser origin did not remove the error.
CI's UTC browser/server settings had hidden this existing defect.

## Minimal change

Only cosmetics display code changes: a shared explicit ru-RU/UTC formatter is
used for received dates, audit timestamps and version timestamps. Event/version
times include a visible `UTC` suffix. The initial server and client render use
the same timezone. No suppression, console filtering, delayed rendering or
weakened assertion is used. No data, entitlement, selection, permissions,
migrations, reader settings or deployment contracts change.

The synthetic HTTPS fixture now deliberately uses a UTC server and source dates
near UTC midnight. The mandatory browser regression checks SSR text against the
hydrated DOM under Moscow and Los Angeles browser zones, both design systems,
all three themes and admin/reader identities, plus anonymous/forbidden access.
Every page error and console error fails acceptance. The old production build
failed this test before the change with the expected SSR/client date diff.

Local validation of the fixed candidate:

- 2 formatter tests PASS, including four real process timezones, UTC midnight,
  offset-equivalent instants and DST.
- TypeScript and production build PASS; lint has zero errors and two existing
  warnings outside this change (reader effect cleanup and storage test variable).
- 26 HTTPS hydration/authorization scenarios PASS without browser errors.
- Existing real HTTPS rewards acceptance PASS: operations, explicit design
  rollback, security and 24 responsive Classic/Next/theme layouts.
- 31 PostgreSQL integration tests PASS, zero skipped; real restore includes
  grants, selections, audit and historical images.

Required CI runs the formatter test and the HTTPS regression before the existing
rewards browser acceptance, without weakening checks or release classification.
Only synthetic browser results/screenshots enter CI artifacts; fixture tokens,
database credentials and private evidence remain excluded.

## Backup acceptance closure

The already-running staging cloud cycle completed with
`DIRECT_REPOSITORY_READBACK_PASS`. Its new complete archive was downloaded and
independently SHA-256 verified against its receipt: database.dump and all 11
media entries matched the manifest and the exact released application digest.
The downloaded database was actually restored into a separate local PostgreSQL
17 database: 74 migrations, one frame/version, zero unvalidated constraints.
The fresh independent PC archive had already passed full readback. Live has no
dynamic historical frame images; the beta asset is in its verified immutable
image, and historical-image restore is covered by the isolated integration test.

No schedules, retry, producer or retention policy changed. No existing backup
was deleted. Detailed receipts, checksums and private diagnostic evidence remain
in the owner's local release report, outside Git.

## Remaining release boundary

Live staging remains on the accepted deployment SHA `7bcabed`; the fixed
candidate must pass Draft PR CI and receive separate merge/deployment approval.
It is not correct to call the deployed image's hydration acceptance PASS. After
an approved release, repeat the same strict HTTPS acceptance on that exact image.
Production remains unchanged; Reader OFF; RELEASE HOLD remains active.
