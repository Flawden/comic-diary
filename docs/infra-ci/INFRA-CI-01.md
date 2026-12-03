# INFRA-CI-01 — source-only infrastructure releases

## Decision boundary

The planner reads the complete local Git object diff, never the truncated PR
files API. Checkout fetches full history. A PR uses its actual synthetic merge
tree against the current base SHA, verifies its second parent, and checks the
same-repository identity. A push uses its exact before/after pair; forced,
deleted, missing and shallow histories cannot authorize skipping. Renames are
examined as deletion plus addition, so both paths and file modes are checked.
Symlinks/submodules/unknown statuses, invalid paths and any uncertainty fail
closed. No label, commit text, manual input or skip-ci marker grants exemption.

| Category | Meaning | Application release |
|---|---|---|
| APPLICATION | Known product, build or release-control inputs | Required |
| INFRASTRUCTURE | Allowlisted independent host tooling and its scoped docs/tests | May be skipped after all evidence checks |
| DOCUMENTATION | README.md or Markdown under docs/ | May be skipped after all evidence checks |
| MIXED | More than one category, including global docs plus infrastructure | Required |
| UNKNOWN | Unknown paths, incomplete facts, API/diff/history errors | Required |

The infrastructure allowlist uses exact known module/script/unit/config names
in `HOST_FILES`, root-level `test_[a-z0-9_]+.py` and scoped Markdown documents
under `deploy/disk-guard/` and `deploy/keeper/`. Arbitrary Python modules are not
allowed: a new `json.py` could otherwise shadow stdlib imports in release CI.
New nested modules or host configuration paths require explicit policy review.
Scoped host
documentation, such as BOOT-LOCKS.md, belongs to INFRASTRUCTURE. The two receipt
dependencies `release_receipt.py` and `retention_policy.py` are explicitly
APPLICATION even within that directory. Everything under `deploy/ci/`,
`.github/`, `deploy/staging/`, `deploy/postdeploy/` is release-sensitive.
Dockerfile, .dockerignore, dependencies, migrations, runtime source/assets and
build configuration cannot receive exemption. Unlisted paths stay UNKNOWN.

Docker's existing `COPY . .` is accounted for: `.dockerignore` explicitly
excludes all three independent trees: disk-guard, keeper and docs, plus README.md. A planner
refuses exemption if an exclusion is missing or any negation is present.
Changing .dockerignore itself is APPLICATION. These exclusions are installed
by the initial normal release before source-only merges can rely on them.

## Trust and prior undeployed changes

The classification job extracts its single, self-contained planner from the
protected PR base commit (protected-branch push: before SHA). For feature-branch
pushes, policy is extracted from the fetched protected `origin/staging` tip,
never from the feature's unreviewed previous commit. The diff still uses the
actual event before/after pair and deployed baseline; a first push with no known
before commit stays UNKNOWN/full checks. The wrapper selects a protected source
before extracting or executing any planner. It never executes a planner contributed by
the PR to authorize that PR. Missing trusted code selects UNKNOWN/full release.
Changes to that planner, CI or promotion gate are themselves APPLICATION and
remain non-exempt even after bootstrap.

Passing the PR diff alone is insufficient. Every exempt candidate is compared
against the last **actual accepted application deployment** for its target
environment. Promotion to master checks both production and staging baselines.
Earlier undeployed application or unknown changes force the standard release
even when the newest PR only changes documentation. Nonancestor/missing
deployed commits cannot be substituted with a convenient Git branch tip.

Deployment evidence uses read-only GitHub APIs and the existing actual-deploy
receipts. It requires the latest receipt's exact environment, revision, source,
repository, accepted flag, image digest and Actions bot creator, successful
status, and a completed successful exact-SHA push CI with a successful real
Deploy job. A source-only CI with a skipped Deploy job cannot establish a
deployed baseline. Newer pending/failed/unrecognized records block fallback to
older success. GitHub sometimes marks a staging receipt inactive when its
automatic environment record completes: this is accepted only with its success
history and a successful same-SHA automatic environment record, followed by the
same successful real Deploy job check. A different old SHA is never substituted.

These records attest the version observed by the controlled deployment and its
smoke. They are not a live container probe. Unrecorded out-of-band manual changes
cannot be detected by GitHub alone; they require reconciliation and source-only
merges must be suspended until the actual deployment evidence is restored.
No new manual deployment/rollback route is introduced or authorized here.

## Required CI, promotion and separation from VPS

Verify, Windows backup client and PostgreSQL release checks still run with their
existing names. Verify depends on successful classification. Product and mixed
changes retain Docker verification build, publication, exact stage acceptance,
fresh stage SSH probe, production deployment and HTTPS smoke.

Verify runs with `always()` and explicitly rejects failed classification or
inconsistent decision outputs before checking out or testing the source. A
broken classification job therefore fails a required check instead of turning
it into a skipped dependency. The master gate likewise rejects classification
failure before stage credential setup. Both deployment jobs also have explicit
decision guards, in addition to their dependency on a successful Publish job.

Only an explicit `requires_deployment=false` suppresses the Docker verification
build and Publish job. With Publish skipped, both downstream Deploy jobs are
skipped without runner/SSH/provider-token setup or VPS connection. Dependency
or runner failure cannot grant exemption. Node build, lint, typecheck, unit,
PostgreSQL and browser tests remain mandatory. Prebuilt disposable test images
and test containers are still used; no application image is built in this path.

Master's required Staging release gate still executes. Source-only promotion
retains the same-repository staging → master rule and identical merge tree
check. Its independently validated diff/evidence permits a source-only success
without installing the SSH identity or probing a nonexistent new stage image.
All product promotion retains the original exact-SHA receipt and fresh probe.
Branch protection, required contexts and Actions app identities are unchanged.

`release-plan` artifacts and job summaries distinguish:

* `gitSha`: tested source tree;
* `deployedApplications`: existing actual-deploy SHA/digest/receipt IDs;
* `installedInfrastructure`: NOT_OBSERVED_BY_CI; SEPARATE_CONTROLLED_INSTALLATION.

Source-only success creates no GitHub deployment record or new application
version. Source merges do not install host scripts, units or configuration,
restart services, enable cleanup or modify retention policy. Actual installed
infrastructure remains governed by the existing reviewed file-hash installation
report, independently of newer repository source. CI cannot claim it updated.

## Safe initial rollout — separate owner consent required

1. Review this PR and pass current feature → staging PR CI. The trusted base
   lacks the new planner, so classification must report UNKNOWN/full release.
   This PR is also intrinsically APPLICATION/MIXED because it changes CI,
   release gate and build context. It cannot exempt itself.
2. Obtain explicit owner authorization for the **normal initial staging and
   production release cycle**. Do not merge before that consent. No force push,
   skipped check, changed protection or hand-written deployment receipt.
3. Standard merge to staging; let the existing release pipeline build/publish,
   deploy and accept the exact staging SHA. Do not install host infrastructure.
4. Open ordinary staging → master promotion; require all four existing contexts
   and the real fresh stage probe. After acceptance, standard merge and one
   ordinary production deployment with backup/migrator/HTTPS smoke. Stop on
   deployment/smoke failure without rerun or manual rollback.
5. Confirm protection unchanged, real stage/production receipts updated only by
   actual deployment, and installed host hashes/Retention gates unchanged.
6. Update PR #60 onto the new base. Its workflow addition is now supplied here;
   remove only that duplicate CI edit, retaining the exact accepted tmpfiles
   bytes, both test files and recovery documentation. Run fresh PR CI, expecting
   INFRASTRUCTURE/source-only. Merge through staging, then staging → master.
   Prove Publish/Deploy skipped, no new image/receipt/VPS deployment, and actual
   application SHAs unchanged while Git advances. Only then close
   INFRA-RETENTION-01-SYNC and INFRA-CI-01.

This procedure requires one normal bootstrap deployment per environment. It is
not authorized merely by permission to implement the mechanism. Until separately
approved, keep both PRs unmerged and the running VPS untouched.

## Validation

`python3 -m unittest discover -s deploy/ci -p 'test*.py' -v` creates disposable
Git repositories and real merge/shallow-clone fixtures. It covers the requested
path matrix, additions/deletions/rename sides, mixed/unknown changes, missing
history/diff errors, symlinks, bypass attempts, undeployed product changes,
preserved deployed SHA, receipt authenticity/failed/skipped deployment jobs,
and source-only promotion without API/SSH while keeping branch/tree rules.
The existing full CI continues to validate product behavior.
