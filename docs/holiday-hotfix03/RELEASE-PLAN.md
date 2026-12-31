# HOLIDAY-HOTFIX-03 — proposed isolated release lane

## Scope and pins

Current origin/master read-only check: ddc7c9f640c015c1ab5953ba9720cecc741e1a6b. This is the base of codex/holiday-hotfix-03. No staging functionality or schema changes.
Local full-image candidate: e84faf7 (full SHA and image identity in built-image.json). The accepted visual product commits are 86f3b24 and 17aa94f; e84faf7 adds isolated QA only.
Changes: whole-card garlands; twelve palettes with retired original migrated to Cozy Christmas; panel discoverability; hidden Severus snow-colour toggle; relaxed wire and varied bulb directions.

## Existing lane verdict

The PR87 policy is intentionally pinned to PR87, codex/holiday-hotfix-02, old base 1c94c6f and frozen product 62bed50. Its closed list does not admit new card-component changes. It MUST NOT be reused or changed in place to make this candidate pass. Existing workflows, classifications, authority, branch protections and operator logic remain unchanged.
The local QA schema HOLIDAY03_LOCAL_ONLY_QA_V1 is expressly not admission evidence. It grants no publication or deployment authority. Previous QA receipts are not substituted.

## Proposed separately reviewed control change

After product/image review, prepare a new finite lane tied to a new exact PR number, codex/holiday-hotfix-03, frozen base ddc7c9f and reviewed product SHA/tree. Closed explicit product/control path lists; exact ordinary job preservation; same-run mandatory image/browser/performance acceptance. Require exact head/base/tree/run/attempt/image/freshness, fail closed for absent/skipped/failed checks. Publication workflow owner-dispatched only after normal merge and complete exact-merge CI, actual PR metadata and current master checks. Pull the immutable digest and repeat full-image QA before attestation. Do not broaden ordinary master deployment or alter staging gates.
No workflow/control implementation or GitHub push has been performed for this proposal. Preparing that new control lane is the next reviewable operation. No merge or deployment approval is inferred from visual acceptance.

## Operating window after explicit release approval

1. Verify current production SHA/digest/config still match the known PR87 release; STOP on drift. Complete required CI for the new exact head and inspect its classification without weakening it.
2. Full readback of current DB/media backups, save old immutable image/config plus existing source-pin/authority bindings with hashes, owner/mode and rollback receipt. No new migrations. Verify no competing release/backup operation.
3. Normal GitHub merge only, then successful exact merge CI and immutable publication through the new reviewed lane. Verify canonical digest/source identity and same digest QA. No moving tags or reused PR87 authority.
4. Separately approved app-only operator window under existing locks: only agreed image/build revision and matching existing backup identity pins; unchanged flags, Reader OFF, secrets, roles, DB, proxy, schedules and retention. Record installed hashes, health, schema/data identity and observed downtime.
5. Public owner acceptance of catalogue/card edges, panel/palettes, snow toggle, persistence, login/library; strict browser acceptance of the released image. New independent cloud and PC full readbacks. No success claim for unexecuted steps.
6. Rollback restores preserved image/config/bindings with prior owner/mode under the same locks; never rolls back DB/media. Main RELEASE HOLD stays in force.

## Rollback compatibility

Prior PR87 ignores darkSnow and uses the same legacy snow-pause key. Stored supported palette IDs remain valid. Future image rollback may re-expose its original option; this is old application behaviour, not a destructive data rollback. No account data or schema is involved.
