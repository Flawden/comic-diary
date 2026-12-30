# Holiday production operator window — NOT EXECUTED

Requires explicit owner approval of the final protected merge SHA, registry digest, genuine successful publication/QA run, and this live window. General RELEASE HOLD remains. Do not copy staging configuration or use its branch/image/DB. No DNS, workers, reader, roles, secrets, authority activation/target or timers are changed. Only the already-active authority marker's approved image binding is coordinated with the two source pins below.

## P0: Admission and recovery material (no downtime)

1. Confirm exact current master/production baseline, approved PR/required CI and normal merge tree. Download `holiday-published-candidate-RUN-ATTEMPT` from the exact successful workflow via authenticated GitHub tooling. Check run actor/ref/HEAD, all required master CI jobs, source/tree/base/product, 12scenarios/84visits/58migrations and canonical registry digest. Candidate JSON is evidence, not owner approval.
2. Verify fresh production cloud and independent PC generations/readback, media and quota reserve; no retention/backup deletion. Stop if backups are not healthy. Preserve the old image, data and all backups.
3. Pull `ghcr.io/flawden/comic-diary@sha256:APPROVED_DIGEST` using an already authorized registry identity. If missing, STOP and obtain a scoped read-only package credential through protected local input; never put tokens in chat/Git/command arguments. Do not grant the existing probe-only SSH identity deployment or shell access.
4. Inspect the pulled image's canonical RepoDigest, image ID, OCI revision/source and runtime USER; match the candidate artifact. Reject tag-only or mismatched identities. Schema/dependencies/source guard must confirm no migrations needed; do not invoke migration commands on production.
5. Create a private root:root0700 rollback directory under `/opt/dracoteka-production/preserved/holiday-TIMESTAMP` with original Compose (owner/mode preserved), both backup source files and their owner/mode, the existing `/etc/dracoteka-backup/PRODUCTION_AUTHORITY_APPROVED.json`, protected env-file identity/copies, old running container/image identity, and approved candidate metadata. Never print/render/upload secret environment contents. Review/accept the documented deferred storage-quota pause limitation, or resolve it through a separately approved product patch before this window.
6. Read-only inspection found stream locks under `/run/dracoteka-stream-locks`, root0700, files `{kind}-{channel}.lock`, root0600, `LOCK_EX|LOCK_NB` and `O_NOFOLLOW`. Reconfirm active production channels and acquire their **existing** operation lock(s) exclusively for the short app/pin change. Do not guess/create a replacement lock, stop timers or force-kill an active generation. If a generation is running, wait outside downtime. Verify no competing operator/deployment is active. The forced-command production identity must remain probe-only throughout.

## P1: Prepare protected candidates (still no downtime)

Use the reviewed pure functions in `deploy/holiday_hotfix/operator_patch.py` from the exact accepted source, in a root process. Inputs never leave the VPS. This module has no Docker/SSH/filesystem side effects.

- `compose_candidate(current_mapping, EXPECTED_OLD_REF, APPROVED_CANONICAL_REF, False, revision=EXACT_MERGE_SHA)` preserves all db/proxy fields, all volume bindings, env_file order, AUTH/worker values and other app settings. It changes app.image, the two holiday strings (initially false), and explicitly overrides COMIC_DIARY_BUILD_SHA with the exact image label SHA. The existing protected env file pins the old build SHA; this override is required for honest readiness identity and avoids editing that file. Requires Reader already OFF and exactly the known db/app/proxy services. Enable/disable calls preserve the accepted explicit revision.
- `pin_candidate(source, EXPECTED_OLD_IMAGE_ID, VERIFIED_NEW_IMAGE_ID)` modifies only the literal APP (adapter) or APP['production'] (stream) selected by Python AST. Other occurrences, staging and code stay unchanged. Ambiguous/nonliteral/stale definitions reject. The manifest digest and image ID are different values: do not substitute one for the other.
- `authority_candidate(marker, EXPECTED_OLD_IMAGE_ID, VERIFIED_NEW_IMAGE_ID, actual_machine_id)` changes only the existing marker.image. It requires already-active approved=true, production kind/project, the exact local machine ID and the exact old image binding; every other field and original approval metadata is preserved. It cannot activate an inactive authority or change target/host. The owner approves this image rebinding as part of this specific window, not a new general backup authority.
- Write candidates to **new** root:root0600 files in the protected window directory; do not overwrite live files while preparing. Preserve original owner/mode for installation. Validate Compose with the exact existing project/working directory/env-file contract, capture any rendered config privately, and compare parsed before/after mappings to prove only the permitted differences. Never send `docker compose config` output to logs/chat.
- Compile candidate Python files without executing backup jobs; compare AST/code to prove only the two expected pins changed. Recheck all live file hashes/container identity immediately under the operation lock before install. Any drift means STOP.

## P2: Controlled application replacement (brief interruption)

1. Install the prepared Compose, both pin candidates and marker-image candidate through atomic individual replacements from the protected directory, retaining owner/mode and rollback originals. The existing operation locks span this multi-file transition; no claim of a multi-file atomic filesystem transaction is made. No environment file or credential is edited. Keep the existing locks held until app/pins/marker agree and health passes.
2. Run only the existing project app replacement: `docker compose --project-name dracoteka-production -f /opt/dracoteka-production/compose.yml up -d --no-deps app`, using its verified working/env context. Do not use `down`, recreate db/proxy, start mail workers or run migrations. Capture stop/ready timestamps for actual downtime; safety overrides an estimate.
3. Verify new container image ID/canonical digest/source SHA, readiness, DB identity and unchanged migration hashes/count, media volume, runtime roles and all non-holiday environment settings using redacted comparison. Reader remains OFF. If not ready within the bounded acceptance timeout, STOP and follow R1; never keep retrying an unready image indefinitely.
4. Probe backup source identity through its existing read-only contract; new app image ID, both pins and existing marker.image must agree. Release the existing locks only after consistency and health PASS. Do not toggle authority or alter schedules/retry/retention.

## P3: Enable and public acceptance

1. Owner accepts the deployed flags-OFF app. Prepare `compose_candidate(current, APPROVED_CANONICAL_REF, APPROVED_CANONICAL_REF, True)` and verify only the two holiday values change. Apply through the same controlled app-only procedure; backup pins/image stay unchanged.
2. In an ordinary authenticated browser check real catalogue covers and placeholders, work details, library, updates, login/session continuity, mobile and all themes. Verify snow click-through, pause/persistence, reduced motion, admin and reader exclusion. No WAF/TLS weakening; if automated public clients are blocked, combine normal browser confirmation with exact origin/image readiness.
3. Create a fresh production generation through the existing producer, confirm cloud and independent PC delivery/readback (including DB/media) and unchanged source identity. Timers, authority, quota thresholds and retention stay unchanged. If backup identity fails, STOP; do not disable its source-drift protection.
4. Record exact SHA/digest/image ID, permitted config/pin changes, CI/QA links, integrity/backup evidence and actual interruption. No database or user write is rolled back.

## R1: App/config rollback

With the same existing locks and verified expected current identities, restore the preserved Compose, two backup source files and original authority marker through atomic individual replacements, retaining modes/owners; recreate **only app** on the preserved old image. Do not restore an old DB or media volume: the schema/product state is unchanged, and all user writes remain in the current DB. Verify old image, both old pins and marker.image, health, media and real backup readback. Never perform a DNS-only rollback or delete newer backups/data. Keep all preserved material.

## P4: End of holidays

Prepare the same-image Compose with both holiday flags false; controlled app-only recreation and health/public check. No version/DB rollback is necessary. Retain the hotfix source and carry it into staging via a separately reviewed adaptation, not a merge of unfinished staging into production. General release HOLD and probe-only identity remain unchanged.

## STOP conditions

Wrong/stale SHA/digest, failed/skipped required CI or QA, changed master/base/tree, unexpected services/config/reader/worker settings, missing root-protected recovery material, inability to acquire the actual operation lock, unhealthy backups/quota, unknown image-source pin, missing pull authority, schema drift, integrity/app regression or any need to change neighboring projects/settings. No automatic cleanup or broader privilege grant is authorized by this runbook.
