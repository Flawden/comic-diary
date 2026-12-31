# PR88 — isolated control lane and proposed operating window

## Authorization

The owner authorized preparation of this new lane, PR and CI. Merge, immutable publication and production deployment are NOT authorized. Reader OFF and the main RELEASE HOLD remain.

Frozen production base: `ddc7c9f640c015c1ab5953ba9720cecc741e1a6b`. Frozen reviewed product checkpoint: `7a8097a0d48db73dffc0c97677113b644b1ee743`; all application/browser/performance sources are identical to the already locally tested e84faf7 checkpoint. The additional product commit contains evidence/documentation only. Exact repository `Flawden/comic-diary`, PR88, head `codex/holiday-hotfix-03`, base master.

## Admission and preservation

New `deploy/holiday_hotfix03/policy.py` admits only descendants of the frozen base/product with a clean checkout, unchanged product blobs and a closed explicit list of regular control files. New CI, QA/publication workflows, source/build helpers, image-QA schema adaptation and the legacy snapshot test are exact deterministic renderings from frozen files. Arbitrary application/dependency/media/schema/workflow edits, deletion, symlink/executable substitution, untracked or dirty source fail closed.

The legacy workflow snapshot test retains every prior assertion: it checks exact PR86→PR87→PR88 composition, plus byte equality of ordinary publish/deploy/deploy-staging and previous acceptance jobs. Previous policies and publication workflows are unchanged. Classification still executes the trusted base classifier; UNKNOWN and requiresDeployment=true are not reclassified or waived. The existing required Staging release gate adds only a finite PR88 branch requiring fresh same-run image QA. The new job result check explicitly exits on non-success. No skipped required job is treated as PASS. The ordinary staging path stays unchanged and no false staging deployment record is created.

Same-run QA receipt `HOLIDAY03_LANE_QA_V1` binds exact head/tree/base/product/image/run/attempt, current master still at frozen base, freshness ≤2h (future skew ≤60s), 12 executed browser scenarios,98 visits,58 existing migrations,12 performance scenarios and240 samples/state. Strict safety booleans, exact keys/types and false publication/deployment authority are required. Old PR87 and local-only receipts fail. Missing/cancelled/failed/skipped or substituted evidence fails closed. Product browser and performance checks are frozen; no assertion or threshold is relaxed.

QA uses contents:read only, no inherited secrets, SSH or package write. Exact Git archive image and unprivileged runtime run in an isolated synthetic PostgreSQL network without host ports. Only explicit public evidence files are uploaded; no connection files, tokens, DB payloads or working data.

## Future publication (not dispatched)

Separate `holiday-hotfix03.yml` is workflow_dispatch only on master by Flawden. It requires exact normal two-parent merge on frozen base, second-parent tree equal to merge tree, actual GitHub PR88 merged metadata with matching head/repository, exact complete successful push/master CI and current master identity before registry access. Missing, duplicate, skipped or truncated required CI jobs reject. It preserves immutable tag absence verification (only authenticated404), exact SHA tag, no moving tag or overwriting. Rechecking requires an exact existing digest. After pull, full image QA repeats on the canonical digest and is verified before attestation. QA/publication artifacts do not authorize deployment. No deployment job or production environment record is added.

## Future operating sequence, requires separate approval

1. Review exact final control HEAD and all mandatory CI including actual same-run gate. Recheck master/base and live production/config/image/backup pins; STOP on drift. Ensure no concurrent/old release operation can act.
2. Obtain explicit owner merge/release approval. Normal protected GitHub merge only; no admin override, squash/rebase or direct master push. Wait for successful exact merge CI and validate actual PR metadata.
3. Owner dispatch publication for exact merge SHA and CI run. Verify fresh pulled-digest evidence. Do not treat PR-head images or historical local receipts as registry/deployment acceptance.
4. Agree production window: read back fresh DB/media backups; preserve current immutable image, Compose, existing source/authority image bindings, protected env files, hashes and owner/mode. No migration. Use the existing reviewed app-only operator and locks, preserving actual flag values, Reader OFF, roles, secrets, DB/proxy, schedules and retention. Only exact image/build revision and matching existing backup identity pins may change. Unexpected infrastructure/data/application divergence means STOP.
5. Verify installed receipt/hash/digest/schema/data identity, health, catalogue, full-card decoration and panel, storage failure behaviour; owner public login/library/browser check. Measure actual observed downtime. Confirm new independent cloud and PC copies by complete SHA/DB/media readback.
6. Rollback restores the preserved immutable image/config/bindings with prior hashes/owner/mode under the same locks. Never roll back DB/media or disable guards. Old application ignores darkSnow and understands existing palette IDs and synchronized legacy snow pause.

Current action ends at PR/CI. No merge, workflow_dispatch, registry write, VPS/config installation or deployment is included.
