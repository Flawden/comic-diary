# INFRA-RETENTION-01

## Scope and rollout

This extends the existing Disk Guard and Keeper. It never cleans foreign
applications, Docker volumes, full backups, historical exports, build cache or
unidentified directories. It does not change application access, mail, recovery,
database gates, DNS, Cloudflare or SSH. No product UI changes are included.

The host upgrade and app deployments are separate operations. Test the host
upgrade in an isolated Linux filesystem, pass the feature PR checks, install the
exact reviewed host scripts in **audit only** mode, then merge through staging
and production. `manager.py` is pinned by staging acceptance: install its reviewed
bytes immediately before the matching staging merge, not with a different app
release. The installer never deploys/restarts an application.

The first installation forces `autoPruneEnabled=false` and clears
`destructiveApproval`, including on a server that opted into v1 cleanup. Review
the actual dry-run with the owner before setting the separate destructive gate.
An old consent or `--manual-clean` cannot grant this approval. No test Telegram
message or restore drill is sent/run during installation.

## Image decisions

| Resource | Protection |
| --- | --- |
| Production | Current + 2 distinct successful previous local images with the same migration fingerprint |
| Staging | Current + 1 distinct successful previous local image with the same migration fingerprint |
| Any container | Its image, including stopped containers and another project's containers |
| Explicit pins | Engine ID or exact ref in root-private config `pins` |
| Moving branch refs | `:master` and `:staging` stay protected |
| Foreign/unknown refs, cross-repository aliases | Keep the entire engine image ID |
| Legacy images without verified OCI provenance | Keep; no adoption by name/age |
| Missing current/schema/history/rollback evidence | Keep the whole affected environment and warn |

Only engine IDs deduplicate local resources. Registry manifest, platform
manifest and config digests are separate receipt fields, not interchangeable
IDs. Every reference removal refreshes the complete local plan, current schema
and explicit pins. New aliases, container references, disabled consent or a
changed candidate stop the pass. Docker's non-force `image rm` is the final
independent in-use check. There is no broad prune fallback.

New release images carry source/revision/created/version OCI labels. CI prepares
manifest/config/schema evidence while its existing transient GHCR login is
available; it publishes accepted evidence only after the existing stage
acceptance or production HTTPS smoke. These public, non-secret GitHub deployment
receipts use exact SHA refs and `auto_inactive=false`, preserving the separate
staging promotion gate's branch-ref deployment record.

The public repository needs no server credential. Requests use fixed HTTPS API
endpoints, no redirects/proxy/token, bounded bytes and request count. Previously
confirmed immutable receipts survive pagination in a root-private cache. A
failed refresh/rate limit blocks deletion; cached evidence is not an outage
bypass. Old automatic deployment payloads `{}` do not prove schema compatibility.
Conservative exact fingerprint equality can keep extra images after migrations;
do not weaken this to an age heuristic to reclaim space.

Nominal `Size` is not freed space. Docker's `Size-SharedSize` is only an estimate
when available; missing estimates are null. Reports measure filesystem free
bytes before/after and state that other host writes can affect the delta.

## Locks

Cleanup takes these existing producer flocks exclusively, nonblocking and in a
fixed order:

1. `/opt/comic-diary/backups/automatic/.lock`
2. `/opt/comic-diary-staging/operation.lock`
3. `/run/lock/comic-diary-artifacts.lock`
4. `/run/lock/comic-diary-deploy.lock`

The production deployment holds its existing lock through its existing automatic
rollback path. Stage deploy/probe/watch hold their original stage operation
lock. Backup retains its existing lock and retention policy. Restore drills
hold a shared artifacts lock through creation, use and container/network
teardown. Disk Guard also serializes itself with its existing private lock.
Missing, linked, insecure or busy locks forbid deletion. Read-only previews do
not create locks; a lock failure may return a clearly non-atomic preview with
execution blocked. Post-deploy hooks run only after releasing deployment locks.

## Temporary operations and restore drills

Registry: `/var/lib/comic-diary-disk-guard/operations/<UUID>.json`.
Scratch: `/var/lib/comic-diary-disk-guard/scratch/<UUID>/`.
Both root-private; scratch is visible under the existing service's `PrivateTmp`
and `ReadWritePaths` restrictions. Each operation records purpose, UUID, boot
ID/PID/start ticks, created time, state, expiry, keep flag, allocated resource IDs
and allowed cleanup method. PID reuse does not mean the original process lives.

Use the installed managed full-restore script for future drills:

```sh
sudo bash /usr/local/lib/comic-diary/disk-guard/CHECK_COMIC_DIARY_FULL_RESTORE.sh
```

Only its explicitly allocated containers/networks/anonymous DB volume are
removed by the producer's existing teardown. Labels bind them to the operation.
Interrupted or unknown Docker resources are **reported for review**, never
adopted by a global volume/container/network prune. Other test producers can
register checkout/export/load-test resources using `retention_registry.py
resource`; these kinds are report-only until a separately reviewed cleaner
exists. Existing local CI tests already use disposable/`--rm` resources.

After success, expanded media expire immediately. Failed/interrupted scratch
has a seven-day diagnostic review TTL. Expiry is necessary but insufficient for
deletion: a preserved independent PASS report and bundle verification remain
mandatory. Unique failed diagnostics are kept and warned about rather than
deleted merely because their TTL elapsed. Small registry/marker records remain
as evidence; already-clean operations do not count as expired media backlog.

Protected bundle files remain in `/opt/comic-diary/backups/cd07-full-restore-*`:
`database.dump`, `media.tar.gz`, `media-manifest.json`, `restore-report.json`,
`SHA256SUMS`, existing log and archive listing. The report records app/DB engine
IDs and checks passed. It explicitly requires no expanded directories. Cleanup
checks hashes, tar membership, actual bytes/EOF, absence of unique files,
symlinks/hardlinks, mounts, Docker bind use, process FDs/cwd/exe/maps; then
rechecks identity, contents and the preserved bundle before/after deletion.
Only `captured-media` and `restored-media` under the exact UUID are executable
delete targets. Repeating after a partial pass is safe.

Unknown historical directories, seven historical image exports and anonymous
volumes are never automatically registered. Full-backup retention (14),
production pre-deploy dumps (5), and staging pre-deploy dumps (3) are unchanged.

## New image exports

Do not delete the seven existing historical exports in this task. Registry
presence is unconfirmed; anonymous GHCR 401 does not prove absence. A separate
external transfer plan is: copy unchanged archive, compare source/destination
SHA-256 and length, test archive readability on the destination, retain signed
copy receipt, then seek separate archival-retention approval. No deletion here.

For new `docker image save` exports, hold the shared artifacts lease and register
the operation/resource. `export_metadata.py` attaches a new, exclusively created
`.metadata.json` using an accepted receipt, actual exported config bytes and the
archive hash. It records Git SHA/repo/tag, registry/platform/config digest,
separate local engine ID, platform, archive SHA/bytes, reason and review TTL.
It refuses ambiguous/mismatched archives. Exports remain `keep:true`; the review
date is not automatic deletion consent.

## Operations

```sh
# Pure previews; no report/cache/lock files created and no Telegram sends:
sudo python3 /usr/local/lib/comic-diary/disk-guard/guard.py --check
sudo python3 /usr/local/lib/comic-diary/disk-guard/guard.py --dry-run
sudo python3 /usr/local/lib/comic-diary/disk-guard/guard.py --audit --scope staging

# Existing scheduled monitor. Images respect 75% used OR <8 GiB free.
# Approved successful expanded-copy cleanup does not wait for disk pressure.
sudo python3 /usr/local/lib/comic-diary/disk-guard/guard.py --run

# Manual bypasses pressure only; still requires separate approval + every guard:
sudo python3 /usr/local/lib/comic-diary/disk-guard/guard.py --manual-clean --scope staging
sudo python3 /usr/local/lib/comic-diary/disk-guard/guard.py --disable-auto-prune
sudo python3 /usr/local/lib/comic-diary/keeper/keeper.py --resources
sudo python3 /usr/local/lib/comic-diary/disk-guard/retention_registry.py list
sudo python3 /usr/local/lib/comic-diary/disk-guard/retention_registry.py pin --id UUID --keep true
```

Only after separate owner approval, set root-private config field
`destructiveApproval` to `INFRA-RETENTION-01-APPROVED`, then invoke the existing
`--enable-auto-prune` command. Do not copy secret configurations into tickets.
`--test-alert` uses the existing Keeper channel and is an explicit live send;
notification tests use mocks instead.

Metrics in `last-run.json`, `metrics.json`, `last-cleanup.json`: disk/free/used,
unique owned/protected/candidate counts, managed scratch/backups bytes, expired
operations, last cleanup result and measured freed bytes. 24h/7d changes are null
until a sufficiently close historical sample exists. Keeper consumes this report
with a one-hour freshness requirement. No second daemon/bot. Existing channel
warnings are deduplicated by cause, severity and six-hour repeat window. Offsite
backup is UNKNOWN without a confirmed external copy receipt; local backup
health is not evidence that a Windows copy exists.

## Installation and rollback

`sudo bash deploy/disk-guard/install.sh --plan` checks exact audited host script
hashes without changes. `--install-audit` takes producer locks, stores previous
scripts/config/units and modes in a private installation bundle, disables both
cleanup gates before replacing modules, installs matching stage manager and
Keeper, removes only the exact old broad image-prune tail from the deployment
script and adds the scoped hook. It preserves all SSH/Compose/mail settings,
backup schedules and unit restrictions. No app/container restarts occur.

Record `ROLLBACK_BUNDLE` from its output. Explicit rollback command:

```sh
sudo python3 /usr/local/lib/comic-diary/disk-guard/retention_install.py \
  --rollback /var/lib/comic-diary-disk-guard/installations/RECORDED-BUNDLE
```

Rollback verifies installed and saved hashes, refuses subsequent host edits,
restores saved scripts/config/units and removes only new installed module files.
It keeps old automatic pruning OFF so the weaker legacy policy is not silently
reactivated. Evidence/scratch/backups remain. A partial failed installation is
marked PREPARED and requires inspection against its private manifest; do not
blindly retry it or invoke an application deployment. After any failed
production deployment/HTTPS smoke, retain diagnostics and stop without retry or
manual app rollback.
