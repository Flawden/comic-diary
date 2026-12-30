# HOLIDAY-HOTFIX-02 — release lane assessment

## Verified read-only baseline

Fetched master and actual running production OCI revision both equal `1c94c6fffef472bc37c17c07213a1eb585bb80d3` (PR86 merge). Running app image ID and canonical registry digest: `sha256:e25bc3fa971380b118cdf70f282fa6ddea693d7de06c765d42d6043dfc4f6263`. No VPS files, configuration, container, database or production setting was changed. No environment contents were read or printed.

## Actual restriction

PR86 policy pins base `e7642d7`, frozen product `e8eb690`, exact storage correction and branch `codex/holiday-production-hotfix`. It rejects this new product scope. Existing required `Staging release gate` has no exception for `codex/holiday-hotfix-02` and otherwise requires exact staging promotion. Bringing staging functionality into production to satisfy it is prohibited by this task.

**PR86 authorization is not reused.** `.github/workflows/ci.yml`, the old holiday release workflow, classifier, old admission/registry/operator policy and ordinary publish/deploy jobs remain byte-identical to current production master. No gate outcome is replaced or fabricated; UNKNOWN/requiresDeployment is not changed to source-only.

## What this candidate does

Adds an isolated **read-only QA workflow**, not a release lane. It builds the exact clean Git archive, verifies bounded cosmetic source paths, runs the actual immutable image against a new PostgreSQL17 database in a private `network none` namespace and tests Chromium/Firefox. No package-write/deploy permissions, SSH, production credentials or working data. Public artifacts exclude private session/connection/env files. `HOLIDAY02_ISOLATED_QA_V1` explicitly records publication/deployment authorization false and is not accepted as a PR86 receipt.

This permits genuine CI evidence for the new product without pretending the existing required release gate is satisfied. Mandatory gate may remain HOLD/failed; merge and production release are not authorized by green functional checks alone.

## Concrete next approval required

After the candidate's exact product diff, tests and screenshots are reviewed, agree a **new one-off frozen exception** for this hotfix, on base `1c94c6f` (or STOP/rebase if master or actual production moves). Before implementing the control change, review its exact plan:

1. Freeze accepted product/source tree and explicit changed blobs, branch and base; schema/dependencies/roles/staging/product features excluded. Keep normal publish/deploy HOLD, required check names and branch protections.
2. Admit only fresh genuine current-run immutable-image QA of the accepted new scope, full ON/OFF/legacy storage/resource/performance matrix and source/image/run binding. The read-only QA helper in this candidate does not grant that authority.
3. Use a separately reviewed owner-dispatched immutable publication path bound to exact normal merge SHA/digest, successful mandatory CI and current master; no automatic deployment and no assumption the old dispatch accepts this product.
4. Revalidate the existing operator window against the exact new image/config and current backup pins/authority image binding. No migrations, staging configuration, secrets/roles/reader/authority activation or scheduler changes. New cloud and independent PC verification and public owner acceptance remain release steps.
5. Owner approves merge and the later exact merge SHA/digest/live window separately. If the agreed policy cannot be installed without weakening protections, STOP with a report; do not bypass the gate or forge staging acceptance.

Until this control-phase approval, product preparation and isolated CI can complete, but **release admission remains HOLD**. RELEASE HOLD for 1.0 remains independently in force.
