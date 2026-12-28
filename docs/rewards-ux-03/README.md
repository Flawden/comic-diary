# REWARDS-UX-03 — scoped modal and upload-error polish

Base: staging `12f234840794314cc4b4e7e6b34f6b17dc2aa1b5`. RELEASE HOLD.
No merge, deployment, VPS, production or working-database changes.

## Changes

`FrameDialog` reuses `ReviewDialog`, but the positioning declarations were in
`reviews.css`, imported only by review/rating components. On a direct frame-page
visit the scoped `.reward-dialog` had no positioning/margins. The baseline
production build reproduced x=0, y=0 for a 920x900 dialog in a 1440x1000 viewport.
The fix adds only fixed viewport insets, auto margins and contained scrolling to
the existing reward-dialog rule. Native modal focus, Escape, nesting and colours
remain unchanged; no site redesign or global review-style change.

Upload errors now appear immediately below the file control, with an accessible
field association, a Russian heading, concrete reason and existing file limits.
Successful upload clears the error; a rejected replacement retains the previous
valid preview. Title, public description and administrator note stay intact.

Existing HTTP error codes/statuses remain unchanged. An optional safe `reason`
code distinguishes format/MIME, animation, dimensions, aspect ratio, transparency,
corruption and size failures. Unknown diagnostics and network messages are never
echoed into the UI; typed client errors retain code/status/reason for diagnostics.
Errors without a reason retain their previous JSON response shape.

Accepted-file predicates are unchanged: PNG/WebP, correct MIME/content, no
animation, 64–2048 pixels, square and partially transparent frames, 5 MiB limit,
4,194,304 input-pixel limit and five-second processing timeout. No ownership,
achievement, permissions, persistence or migration logic changes.

## Verification

- Baseline centring assertion fails on the previous production build; corrected
  positioning passes the same viewport geometry checks.
- Rejection-reason assertion fails before the change and passes afterward.
- 5 standalone tests: safe diagnostics, limits/boundaries, unchanged HTTP codes,
  non-JSON/network failures and no raw-code leakage.
- 31 PostgreSQL integration tests, zero skipped; actual restore and historical
  media tests preserved.
- 54 production HTTPS browser checks in Chromium/Firefox: Classic/Next, all three
  colour themes, 390/1440 layouts; creation, editor, personal grants, achievement
  links, global availability, archive, preview and nested rollback. Includes
  viewport centring/bounds, reachable scrolling footer, Escape/focus return,
  field-local errors, retained form/preview and successful error reset.
- 24 additional native browser-zoom checks: 2 browsers x 2 designs x 2 viewport
  widths x 100/110/125%. Chromium 131.0.6778.33 and Firefox 162.0.2. Mobile base
  viewport 390 CSS pixels; zoomed widths reach 312 CSS pixels. All passed.
- Existing 26-case hydration suite and full rewards functional/24-layout visual
  acceptance pass. Production build and TypeScript pass; lint has zero errors
  and two existing unrelated reader/storage-test warnings.

Mandatory CI runs the standalone tests and the dedicated Chromium/Firefox HTTPS
suite using new synthetic databases and separate browser actors. No test skips
are counted as passes. Browser artifacts contain synthetic screenshots/results
only; private session/database fixtures are not uploaded.

## Native zoom evidence

These are real browser zoom checks, not CSS `zoom` or merely resized viewports:
Chromium used [`tabs.setZoom`](https://developer.chrome.com/docs/extensions/reference/api/tabs#method-setZoom)
in a temporary QA extension/profile; Firefox used full browser zoom through
[WebDriver's chrome context](https://www.selenium.dev/documentation/webdriver/browsers/firefox/#context).
Firefox's 500px minimum native window was avoided with the BiDi viewport API;
zoom is reset before changing viewport, then the requested native zoom applied.
Measured zoom, CSS viewport, dialog bounds and screenshots are retained in the
owner's local QA report. Browser-profile/system access was limited to disposable
QA browsers; no user's normal profile or application security setting changed.

Native-zoom checks are additional local acceptance evidence; the mandatory CI
browser suite checks the fixed layouts, scrolling and upload behaviour in both
engines. Merge/deployment remain subject to separate owner approval.

CI #734 stopped before the new browser tests: Playwright 1.56.1 cannot install
Firefox on the Ubuntu 26.04 image selected by `ubuntu-latest`. The database/browser
job is pinned to supported Ubuntu 24.04. No tests, assertions or gates are skipped.
