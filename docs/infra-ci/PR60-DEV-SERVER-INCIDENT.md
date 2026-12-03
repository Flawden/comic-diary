# PR #60 — browser dev-server incident

Observed in CI run 47026447423, attempt 1, 2026-12-03 03:23 UTC.
The failing check was the unchanged ADMIN-CORE browser journey inside
PostgreSQL release checks, stage `metadata edit and reload`.

The log records:

* `SyntaxError: Unexpected end of JSON input` while serving a synthetic cover;
* `Error: Manifest file is empty` on `/admin/comics`;
* HTTP 500 for the cover and admin page, followed by successful responses;
* a native GET `/admin/comics?title=...&description=...` carrying the form
  fields, rather than the expected client-side save request;
* the database retaining the original title and description, so the existing
  persistence assertion correctly failed.

This establishes an intermittent dev compilation/manifest failure and a form
submission that did not follow the hydrated application's save handler. It does
not establish the lower-level cause of the empty manifest. Shared build-output
interference or a hydration timing race remain hypotheses, not confirmed facts.
No application defect or production corruption can be inferred from this log.

The same SHA 11000c3f7eec9e3193c9169a0e3ea77b1ccc5ce8 passed the full
independent push CI 47026416447, including this scenario. Only the failed PR CI
job was retried; attempt 2 of 47026447423 also completed SUCCESS. Tests were not
disabled, assertions/timeouts were not weakened, no product source was changed
to obtain SUCCESS, and neither run performed deployment.

The new CI mechanism retains this full browser journey. A repeat failure should
retain the browser diagnostics, full dev-server log and runner process/output
directory evidence before considering any targeted harness change. There is no
automatic retry loop masking the failure. The accepted Retention source remains
independent of this browser fixture.

Sources:

* https://github.com/Flawden/comic-diary/actions/runs/47026447423/attempts/1
* https://github.com/Flawden/comic-diary/actions/runs/47026447423/attempts/2
* https://github.com/Flawden/comic-diary/actions/runs/47026416447
