# Holiday hotfix — release admission STOP

**Historical stop, followed by approved preparation:** the owner subsequently authorized preparing the bounded lane. Its implementation and operator handoff are now described in [HOTFIX-LANE.md](HOTFIX-LANE.md). Existing master/live production remain held until that policy/candidate is accepted and a live window authorized; statements below describe the pre-extension baseline.

## Current state

The requested visual hotfix is implemented and local full-application QA is now PASS. Production and staging remain unchanged, both effects remain OFF in production. No merge, publication, deployment or server configuration change has occurred. General RELEASE HOLD remains active.

Original code commit `e8eb690221316ab9dea179ed4d1051073156afe5`; the next commit adds only full-app QA/evidence and this admission decision. No product/schema/dependency change in this closure.

## Full application QA closure

- Newly created, labelled local PostgreSQL17 container, synthetic DB `holiday_qa`, loopback15479 only, all58 existing production-baseline migrations applied. Working DBs, backups and VPS not accessed for QA.
- One synthetic USER with beta participation, one valid synthetic session, two published test comics, one generated WebP served by the existing media handler, one library entry. App uses a separate PostgreSQL role with no superuser/createdb/createrole. No real credentials or user data copied.
- Exact already-built Next16.4.5 application, same build with runtime flags ON on3198 and OFF on3199. Twelve scenarios: Chromium/Firefox ×390/1280px ×night/paper/tea. Five public routes plus admin exclusion and flag-OFF catalogue per scenario =84page visits. Real catalogue, library, updates, work detail and login pages; generated cover media, missing-cover fallback and the original garland asset.
- No console/page/hydration errors, no external browser requests. User snow toggle persists across reload; reduced-motion transitions work. Both effects absent on admin; both OFF without rebuilding. Unauthenticated beta access still redirects to beta-wait, including non-API/non-media holiday paths; login remains accessible. User/comic/library counts unchanged after QA.
- Results: `fullapp-acceptance.json`; actual app screenshots: `actual-mobile.png`, `actual-desktop.png` (synthetic data, real application layout). The earlier unavailable-DB smoke remains preserved as failed historical evidence, superseded by this complete local run. Component-only screenshots/results remain labelled as such.
- First Docker port55679 was blocked by Windows reserved port ranges; failed owned container retained, fresh fixture used allowed loopback15479. No OS exclusions were altered. First browser attempt expected a403 for the new asset; existing access contract correctly redirects non-API/non-media paths. Test was corrected to assert the exact307 and beta-wait Location with redirects disabled; server policy unchanged.
- Reproduction uses `scripts/holiday-fullapp-setup.mjs` and `scripts/holiday-fullapp-browser.mjs`. Setup refuses non-local/wrong-role/wrong-port/wrong-DB or a non-empty DB and verifies the owned container label. Private connection/session files stay ignored under `.qa/holiday/fullapp`. Local app processes and owned PostgreSQL are stopped after acceptance; synthetic data retained.

## Why production cannot be enabled through the current procedure

1. `.github/workflows/ci.yml`, job `staging-release-gate`, always runs for PRs targeting master and invokes the trusted promotion verifier for application changes.
2. `deploy/staging/promotion.py::validate_event` permits only a head branch literally named `staging`, in the same repository, targeting master. It then requires the exact staged source tree, successful deployment for the exact SHA and a fresh server probe.
3. This hotfix intentionally starts from production-equivalent master, not the current unfinished staging tree. A read-only local call with its actual branch name confirms rejection: `Promote the staging branch through a PR to master`. No receipt was fabricated and the change is not source-only.
4. The CI publication job accepts only pushes to staging. Production deployment additionally contains literal `false`; comments explicitly require a separately reviewed workflow change before reopening production releases. Both conditions remain unchanged in this candidate.

Therefore creating a PR and rerunning CI cannot legitimately authorize this production release. The previous high-level suggestion of a hotfix branch omitted this repository-specific release-policy constraint. A branch is useful for source isolation, but it does not itself create a permitted release path.

## Proposed next decision — design authorization required

Prepare a **separately reviewed hotfix admission design/PR** rather than executing an ad-hoc deployment. Its acceptance criteria must include:

- Keep ordinary master publication/deployment literally held; no branch-protection/required-check weakening, no mutable global release switch and no reuse of the historical G4 exception.
- Admit only an explicit approved hotfix SHA/tree based on the verified current production-equivalent base. Exact delta/allowed paths, unchanged schema/migrations/dependencies, no staging product changes; unknown/drift fails closed.
- Run all mandatory Linux CI and full isolated application acceptance for that exact tree. Bind a genuine acceptance artifact to the immutable image digest and source/build identity; no fabricated staging deployment record.
- Define how the trusted base promotion check gains this additional, narrowly constrained admission path. This **is a release-policy extension**, not an already authorized ordinary deployment. Its bootstrap/required-check handling must be explicitly reviewed; no admin bypass or direct master push is assumed.
- Separate controlled owner-approved production publication/deployment, preserved Compose/env/image rollback bundle and existing health/identity/backups/reader-OFF safeguards. Only the two holiday mappings and exact image change, flags default OFF. Enable both after acceptance; disable later without DB rollback.
- Negative tests must reject unapproved SHA/digest, stale evidence, broad/unexpected source diff, staging features, schema changes and any ordinary release while HOLD is active. Preserve current successful promotion contracts.

No such gate/workflow/receipt protocol has been implemented in this task. No production timer, authority, worker, DNS, access or backup setting is changed. The owner must agree to this additional release-policy work before production enablement can proceed. Remote branch CI, if run, is validation evidence only, not release admission.
