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

## Recurrence during initial rollout

The first staging push after merging PR #61 (Git SHA
4f861d3e3afbcee0dd9be74647e9b358841f4228, run 47035832071) reproduced
the same metadata persistence failure with JSON manifest parse errors, cover
and admin HTTP 500 responses, and native GET form navigation. Verify, Windows
and classification passed. The PostgreSQL/browser job failed; Publish and both
Deploy jobs were skipped. No application deployment or image publication took
place. The owner-requested stop was respected; that failed run was not retried.
The owner subsequently requested continuation of this same task.

The correction replaces only the reader/admin phase's dev compiler with the
real production standalone build, retaining both complete browser journeys and
all their existing assertions and timeouts. A disposable loopback TLS front door
is necessary because production correctly rejects HTTP origins. The fixture
does not change application origin policy, roles, auth/recovery code, gates or
host configuration. It rejects non-disposable database targets and provider
credentials/enabled workers; its upstream is fixed to loopback. Foreign Host
is rejected, Origin is preserved, and forwarded headers are sanitized. A fresh
one-day test certificate is private to the runner; no system CA store is changed.
Only browser contexts for the exact loopback fixture accept its self-signed
certificate. Readiness probes validate the generated certificate explicitly.

New boundary tests exercise real TLS and verify foreign Host/Origin rejection,
canonical forwarded headers, remote target refusal and credential refusal.
The admin journey now additionally rejects any server 5xx or native GET save
navigation and verifies that the real production API rejects a foreign Origin.
Diagnostics contain only URL paths/statuses, never cookies, headers or query
data. Test certificates are not uploaded or committed.

Local validation used fresh PostgreSQL 17 and a production build on an internal
Docker network with no published ports. Both full reader/admin journeys passed
twice consecutively, including original mobile/theme/persistence/permissions
assertions and the new negative Origin check. No server 5xx/native GET saves
were observed; all 796 inspected production manifest files stayed byte-identical.
An initial HTTP control failed closed as expected; production CSRF protection
was kept intact by introducing TLS rather than weakening that protection.

This removes mutable dev compilation/HMR artifacts from this release acceptance
phase. It does not claim to repair Next.js' underlying dev compiler, whose exact
internal race remains unproven. No framework dependency upgrade, automatic test
retry or relaxed timeout/assertion is used. Other fixture purposes are unchanged.

Failed rollout evidence:
https://github.com/Flawden/comic-diary/actions/runs/47035832071
