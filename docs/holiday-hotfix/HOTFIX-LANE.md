# Frozen holiday hotfix lane

## Scope and trust boundary

This is a one-off path for the approved e8eb690 holiday product, based on e7642d7 master. It is not a general hotfix framework, an unlock for candidate1.0, or a release authorization for later product changes. Application source/public files, Compose template, Dockerfile, schema and dependencies must remain byte-identical to the approved holiday product. Only the reviewed control/QA/documentation paths may differ.

The owner reviews the final exact PR HEAD before authorizing a normal merge. CI/workflow definitions are reviewed privileged source, not a sandbox against a malicious repository administrator who can replace them. No self-issued JSON, branch name, draft status or local test result alone grants release authority.

Four master protections remain required with the same names: Verify, Windows backup client, PostgreSQL release checks, Staging release gate. Strict up-to-date checks and enforce-admins stay enabled; settings are not changed. The repository currently requires zero formal approving reviews, so the operator additionally waits for explicit owner approval of this policy change. No admin bypass, direct master push, force push or historical G4 exception is used.

## Normal promotion and HOLD

The ordinary publish, deploy-staging and deploy jobs are byte-identical to e8eb690. Master automatic image publication stays unavailable; ordinary production deploy retains literal false. Existing staging promotion continues to require the exact staging source/deployment plus fresh probe. The new isolated gate is labelled `FROZEN_HOLIDAY_ISOLATED_QA`; it never creates or claims a staging deployment receipt.

The trusted existing classifier is unchanged. This is a deployment-requiring application change, not safe-source-only infrastructure. Any UNKNOWN result remains conservative, not recategorized to merge.

## Bootstrap through the protected PR

1. Publish the reviewed branch `codex/holiday-production-hotfix`, Draft PR targeting master. CI owns a new read-only `Holiday immutable image acceptance` job; it has no package-write permission, deploy secrets, SSH or working data.
2. Freeze check requires exact production-equivalent base and ancestry, pinned product commit, only allowlisted control paths, no source/schema/dependency/Dockerfile drift, no new symlink/executable/deletion paths, clean tracked/untracked checkout. CI modifications must match the exact generated extension; unrelated edits fail.
3. Build from `git archive` of the exact PR head, not ignored local files. Record image ID and source labels. Build a disposable Linux Playwright controller from its own reviewed Dockerfile; it is not deployed to production.
4. PostgreSQL17 runs in a network-none namespace. The candidate ON/OFF apps, migrator and controller share only that namespace; no published host ports, Docker socket or provider keys. Apps retain image USER nextjs/1001, read-only filesystem, dropped capabilities, no-new-privileges, read-only synthetic media. Reader/mail/worker switches are explicitly OFF in QA.
5. TCP readiness checks the final PostgreSQL listener, exact database and version before image migrations and fixture writes. All58 migration hashes are checked against the exact source. The controller seeds one synthetic beta user, two comics, one library entry and generated media, then exercises12 Chromium/Firefox × theme/viewport scenarios (84real page visits), login page, beta restrictions, admin exclusion, flags ON/OFF, reduced motion and pause persistence. A valid session is synthetic; full authentication regressions remain in mandatory CI.
6. Only a genuine successful job output is consumed by the existing required gate. Strict receipt binds source SHA/tree, base/product, image ID, current GitHub run/attempt, complete counts and safety flags, UTC time within2hours (future skew≤60s). Failed/skipped jobs, mismatches, malformed types, stale receipt or incomplete browser acceptance reject. Head and synthetic merge trees must match exactly.
7. Final review and owner approval precede a **normal merge commit**, not squash/rebase. Frozen base and identical head/merge tree are rechecked. This bootstrap is an explicitly reviewed extension of admission policy, not a waived check. No deployment follows the merge automatically.

## Separate manual publication, no live deployment

After the owner separately authorizes merge/publication and exact merge push/master CI is green, dispatch `Frozen holiday candidate publication` on master as repository owner Flawden with `expected_sha`, `ci_run_id`, `mode=publish_new`. That workflow is unavailable from a feature branch/default branch until merged.

It requires the expected current master SHA, normal two-parent merge on frozen base, identical accepted head tree, source guard, and actual successful same-repository push/master CI. Verify, Windows backup, PostgreSQL and classifier jobs must each be present exactly once and succeed (skipped is not success). Registry authority is package-write only; no production SSH/deploy secrets and no production environment deployment record is used.

The workflow builds the exact merge, verifies authenticated absence of the new SHA tag (only404 counts; auth/network/server uncertainty stops), publishes **only** that commit tag, pulls its canonical repository digest, and repeats isolated acceptance against that exact pulled digest. It does not update a moving master tag. Current master is checked again before registry effects and before writing candidate evidence. QA failure prevents usable candidate authorization even if an image was already uploaded.

SHA tags are not a provider-enforced write-once primitive; canonical registry digests are authoritative. The dedicated workflow concurrency and general release HOLD exclude other normal publishers. The operator must exclude other privileged manual publication during this window. Unexpected existing SHA tags stop; none are overwritten.

To recover after publication plus a QA infrastructure failure, dispatch `mode=recheck_existing` with the exact known `existing_digest`. It rebuilds only the controller, pulls the immutable digest, validates its source/image identity and repeats QA; it never retags/overwrites/rebuilds the application image. Changed source, stale master or failed required CI still reject.

Artifacts contain only public identity/QA metadata and synthetic screenshots. Connection files, sessions, env files and media fixture state are never uploaded. `HOLIDAY_PUBLISHED_CANDIDATE_V1` explicitly says `productionDeploymentAuthorized:false`; it is not a deployment receipt. Before the live operator step the owner approves the exact merge SHA/digest plus the operator window below.

## Actual production dependencies

Read-only inspection confirmed root:root0600 `/opt/dracoteka-production/compose.yml`, project dracoteka-production, services db/app/proxy; the app references protected `/etc/dracoteka-production/app.live.pending.env` and `/etc/dracoteka-production/activation.approved.env`, preserving existing AUTH values. Current image revision0219095, local image ID `sha256:59eecc8955a6a38422eb093e50e8ba9e2edcbe98f0861104f42edc1983fd3a5c`.

The installed production SSH forced command `/usr/local/lib/dracoteka-deploy/entry.py` allows only probe, explicitly denies deploy, and stays unchanged. Live work is an owner-approved manual operation through existing administration; no new deployment user/SSH capability or sudo grant is introduced.

Both `/opt/dracoteka-production/bin/backup_adapter.py` APP and `/opt/dracoteka-backup/stream-v1/stream.py` APP['production'] pin the old **image ID**, not the registry manifest digest. The adapter additionally requires `/etc/dracoteka-backup/PRODUCTION_AUTHORITY_APPROVED.json` image to equal APP. The future window must therefore coordinate **three** existing image bindings, not only the two source constants. The marker patch preserves approved=true, original approval metadata, hostMachineId, kind and project; it cannot activate, retarget or expand authority. Only the image binding is updated under the separately approved live window.

`operator_patch.py` constructs the permitted Compose changes, exact APP literal replacements and pure marker-image patch in memory; no filesystem/network/live side effect. Missing/ambiguous/stale pin, wrong marker host/project, inactive authority or reader ON rejects. Staging, producer algorithms, existing locks, timers, retry and retention are unchanged. The future operator must acquire actual existing production operation locks before changing app/pins/marker; no replacement lock is created by this preparation.

See [OPERATOR-WINDOW.md](OPERATOR-WINDOW.md). No live operation, publication dispatch, merge, settings change or backup pin change has been executed by this preparation.

## Executed local evidence

Intermediate implementation abccbb2 built image `sha256:4103a1259f4bd0a049b5714f1a522e962fc9b344f0d9c786f184ca3d7869d201` and Linux controller `sha256:46bd05c5d2692f7fbb4918285173f0729a0b5de18950677d49ac108ab6b0094e` from its clean Git archive. Actual-image QA passed12scenarios/84visits/58migration hashes with the private namespace and unprivileged application/database role; both ON/OFF apps and owned DB were stopped afterward, synthetic state retained. This is labelled local/intermediate evidence, not a registry digest, a staging deployment or final-head CI. The final Draft PR must generate its own fresh genuine current-run receipt for its own SHA/tree/image before the required gate can pass.

Initial published-port attempts failed as isolated QA environment diagnostics; they are not counted as PASS. The final harness has no host ports and checks the exact target through loopback inside the shared private namespace. Old failed containers/data are retained. The Linux controller is QA tooling only and carries no production credentials or Docker socket.

## Independent review closure

## CI environment corrections (retained failures)

CI739 for cce3fb1 is not PASS. Verify could not read pinned e8eb690 because that existing checkout was shallow; a new failing workflow contract now requires fetch-depth0, and the exact generated extension provides it without weakening tests. Image QA built both images but failed at private fixture access in the Linux controller. The controller now explicitly uses the host fixture owner's UID/GID (Windows Docker Desktop fallback0:0), retaining mode0600, cap-dropALL and network isolation. New owner-mapping negative/positive tests pin this requirement. Final current-head CI is required to confirm the correction; the old failed jobs are not rerun or relabelled as successful. Safe Docker diagnostics emit only operation/status and known errno codes, never fixture contents.

### Review findings

One fresh read-only review of e7642d7..7480590 found no Critical issue and two Important defects: upload-artifact excluded hidden .qa files, and OFF catalogue acceptance could pass after a redirect. Both received failing regression tests and fixes: explicitly allow hidden files on the exact public-artifact allowlist, fail missing artifacts, and require HTTP200, exact catalogue URL and both synthetic titles for ON/OFF. Negative redirect/missing-content cases run in mandatory Node contracts. The author also closed the independently acknowledged third authority-marker image binding with pure patch tests. Final-head remote CI must still exercise the corrected image/receipt path.

Deferred Minor in the frozen product: if localStorage.getItem succeeds but setItem fails (e.g. quota exceeded), the snow pause button may not persist/apply its in-memory preference. Normal storage, fully unavailable storage, reduced-motion and global server switches are separate cases. No product-source change was silently made in this release-policy task. Record this limitation for owner acceptance or a separately reviewed minimal product fix before live release; no claim that the corner case was fixed.
