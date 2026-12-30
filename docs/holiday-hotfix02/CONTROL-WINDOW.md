# PR87 limited lane — proposed control and operating window

## Authorization and boundaries

The owner authorized preparation of this lane after reviewing the HOLIDAY-HOTFIX-02 plan. This document does not approve merge, image publication or deployment. Main RELEASE HOLD and Reader OFF remain. No VPS, DB, secrets, roles, schedules or branch protections are changed by preparation.

Frozen production base: `1c94c6fffef472bc37c17c07213a1eb585bb80d3`; verified running image/digest `sha256:e25bc3fa971380b118cdf70f282fa6ddea693d7de06c765d42d6043dfc4f6263`.
Frozen accepted product: `62bed50e8b17692b3ae2b3dc9708b12ad8dd02d1`; branch `codex/holiday-hotfix-02`, repository `Flawden/comic-diary`, PR number87 only.

`policy.py verify_source` requires this product ancestor, a clean Git archive, unchanged product blobs and a closed explicit list of control files. No wildcard application/dependency/schema/media allowance remains. Workflow changes must equal deterministic renderings from frozen files. Ordinary publish/deploy jobs and the old PR86 acceptance job remain byte-identical. Classifier, branch protections, old policy/registry/operator and old publication workflow are unchanged.

The legacy workflow snapshot test now checks the original PR86 contract on the immutable product snapshot, plus exact composition of PR87 and direct byte equality of the current ordinary/PR86 jobs. Existing assertions remain; none are skipped or replaced by weaker substring-only checks. Other legacy tests are unchanged.

## Admission protocol

The existing required `Staging release gate` keeps its name and all other branch paths. For PR87 it waits for `holiday02-acceptance`, a reusable same-commit workflow with contents:read only, no inherited secrets, SSH or package-write. The separate duplicate PR QA trigger is removed.

Gate admission requires successful classification, successful actual-image QA, exact same repository/PR/head/base, current master still at the frozen base, identical tested head/synthetic-merge tree, fresh receipt (≤2h, future skew≤60s), matching run ID/attempt/source SHA/tree/product/image ID, 12 scenarios,98 visits,58 existing migrations,12 performance scenarios and240 samples/state. Missing/skipped/failed/cancelled or substituted evidence fails closed. Receipt schema is `HOLIDAY02_LANE_QA_V1`; old QA/PR86 receipts cannot satisfy it. Publication/deployment authorization in QA remains false. No staging deployment is claimed.

Application and browser test implementations are sealed to the accepted product; only the exact receipt-schema/count-field adaptation is allowed. The QA source helper has an exact checked delegation to the new frozen guard. Before/after performance evidence and thresholds remain unchanged; this control phase does not invent a looser performance criterion.

## Proposed owner-dispatched publication, not executed

New workflow `holiday-hotfix02.yml` has only workflow_dispatch; actor must be Flawden on master. It preserves the proven registry absence check (authenticated404 only), immutable SHA tag and pulled-digest actual-image QA. It cannot deploy, create a production deployment record, use SSH or open ordinary master publication.

Before registry access it requires:

- Exact current master SHA, normal two-parent merge with first parent frozen base, second-parent tree equal to the merge tree.
- GitHub PR87 API record: actually merged/closed, exact merge SHA, expected head branch/repository and second-parent head SHA.
- Genuine completed successful push/master CI for that exact SHA and workflow, all four required test/classification jobs individually successful, unique and present. A truncated jobs response fails closed.
- Strict dispatch inputs and no moving tag. A pre-existing SHA tag cannot be overwritten; recheck_existing requires an exact digest.

After pull it repeats full isolated catalogue/browser/performance QA. Attestation binds exact digest, source, run and attempt and verifies freshness and all safety/count fields before producing `HOLIDAY02_PUBLISHED_CANDIDATE_V1`. This record explicitly authorizes no deployment.

No dispatch or registry write has been performed. Positive release validation is covered by isolated temporary Git/API fixtures; genuine publication acceptance remains a later authorized operation.

## Sequence after separate owner approvals

1. Review exact final control HEAD, diff and successful required CI including the real PR87 gate. STOP on any unexpected product/control drift. Confirm actual production/base still match the pins above.
2. Obtain explicit merge approval; use normal GitHub merge, preserving the protected checks. Squash/rebase, admin override and direct master push are not accepted by this lane.
3. Wait for successful push/master CI on the actual resulting merge SHA. Recheck current master, exact PR87 merge metadata, all required checks and unchanged production. Obtain separate image publication approval.
4. Owner dispatches the new workflow with exact merge SHA and CI run ID. Review the pulled digest QA artifact and source/digest bindings. Do not treat PR-head image IDs or historical QA receipts as registry/deployment approval.
5. Agree a separate production operator window. Verify fresh DB/media backups by independent readback and prepare rollback copies with hashes, owner/mode and prior image/config/backup pins/authority image binding. No migrations are involved. Confirm no old release/deploy job is running. Ordinary master publication remains held; old PR86 source/current-master guards reject reuse for this product. New publication attempts are serialized.
6. Compare sanitized live configuration with the proposed candidate. Retain all current flags, Reader OFF, roles, secrets, DB and schedules. Allow only the agreed image/build revision and necessary existing image-pin/authority bindings. Do not blindly reuse the old operator helper that sets holiday flags; preserve actual existing flag values. Any unplanned config/infrastructure discrepancy means STOP and a new review.
7. On separately approved deployment, use the existing controlled operator procedure, exact immutable digest and normal receipt. Verify actual source/image/config hashes, health, catalogue, storage fallback and manual public Firefox/Chromium/mobile acceptance. No fake staging acceptance.
8. Confirm new cloud and independent PC copies by full SHA-256/DB/media readback. Record actual unavailability. After acceptance, return to the agreed roadmap; main 1.0 RELEASE HOLD is not lifted.

Rollback: restore the saved prior immutable image/config and corresponding existing pins/authority image binding with original owner/mode under the same approved operator procedure. No destructive DB rollback. New local JSON is ignored by the former application; the legacy snow-pause preference remains synchronized. If data integrity or authority/config equivalence cannot be proven, STOP rather than improvise.

## Verification record

Local new-lane suite:21 PASS (including inherited source scenarios), legacy suite:28 PASS, zero skipped. The legacy workflow test is adapted by exact composition as described above; all its existing assertions remain. YAML parsing, JavaScript/Python syntax and six exact control renderings also pass. Hosted CI links and the actual gate result are reported in PR87. The runtime product remains identical to62bed50. No passed result is inferred from a skipped job or from an earlier SHA. Actual same-run gate admission is verified through the final PR CI; publication/deployment are not exercised during preparation.

Reusable output/permission semantics follow [GitHub workflow syntax](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax) and [reuse workflow documentation](https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows).
