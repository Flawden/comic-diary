# Holiday lane validation history

- CI737, head1e8154b: original hotfix branch checks PASS before the admission extension. It is not evidence that the final lane passed.
- CI738, headcce3fb1 push: cancelled only as a duplicate after PR86 CI739 existed. No failed conclusion was replaced by a retry; not counted as PASS.
- CI739, headcce3fb1 PR86: **unsuccessful**. Verify failed at the pinned historical fixture because its checkout was shallow; image acceptance failed before fixture writes at Linux private fixture access; its dependent Staging release gate failed closed. Full source/adversarial tests and image builds ran, but no image-QA/admission PASS is claimed.
- Fixes: Verify fetch-depth0, owner UID/GID for the caps-dropped controller; independent RED→GREEN contracts. No code/assertion/permission/scope weakening, no hidden errors, no production changes. The next distinct HEAD needs its own full mandatory CI and immutable-image receipt.

Intermediate local actual-image acceptance abccbb2 is retained separately with its own image ID, SHA and environment. No registry publication or deployment has occurred. Final CI run/result is recorded in the PR and final handoff, not backfilled into old evidence.
