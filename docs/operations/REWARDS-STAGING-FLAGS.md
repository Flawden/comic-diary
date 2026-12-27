# REWARDS staging runtime flags

Staging-only contract adaptation after PR82. Both gates default false, including empty values. Enable only with STAGE_PERSONAL_SPACE_ENABLED=true and STAGE_ACHIEVEMENTS_ENABLED=true in the protected staging env file. Unscoped host values do not enable them. Production Compose, roles, reader, secrets, manager and release gates are unchanged.

The personal gate exposes existing own-profile bio/genres/favorites, favorites in the library, reading history/statistics and personal data in own export. Achievements also requires the personal gate. Confirmed progress can now evaluate existing rules and award cosmetics. It does not grant application roles or turn on reader/annotations: those retain their independent gates. Existing active/verified session, authority lock, ownership and ADMIN checks remain in place.

Mandatory Verify renders both Compose contracts with synthetic values: absent/empty OFF, independent explicit values, env-file propagation, reader/mail remaining OFF, and byte-equivalent production config despite staging variables. Existing PostgreSQL and browser acceptance covers enabled personal/achievement behavior, forbidden self-grants, account lifecycle and own-data isolation.

## Installation and release

Drain all older staging deploy jobs. Preserve private copies of installed compose.yml and stage.env with hashes, owner/mode, then hold the existing operation.lock. Atomically install the exact merge-tree Compose, preserving metadata; append/replace only the two non-secret STAGE_* settings in stage.env. Do not output its contents. Validate rendered app gates and unchanged remaining environment. Do not restart the old app during preparation.

The final merge pipeline must publish its immutable image. Verify host Compose bytes match that merge tree, and unchanged manager/helper hashes. Approve only that merge SHA/digest using approve-stage migrate; the helper binds schemaUpgradeFrom to current live SHA. Standard CI deployment and verify_receipt.py remain authoritative. There are 74 migration entries (0072/0073 included).

Before any deployment, rollback of this preparation restores both preserved files under the same lock with original metadata. After migrations or persistent new writes, do not perform a destructive schema rollback; follow manager STOP protocol and retain backups.

Acceptance must inspect the actual running container gates. Global issuance is exercised in a closed staging copy so test rewards cannot spread to existing users. Preserve live frame/source/appearance/achievement baseline, check migrations/receipt and create/read back new cloud and independent PC copies. No forget/prune or schedule changes.
