# Private staging on lab

Flow: feature PR → **staging** → complete CI → immutable stage image → migration,
private TLS and authenticated acceptance → staging PR → **master** → existing
production pipeline. Never push experiments directly to master.

`Staging release gate` requires a same-repository staging PR, a successful GitHub
staging deployment at the exact head, identical staged/merge Git trees and a fresh
SSH probe of that exact running stage. If master advanced independently, integrate
master into staging and repeat acceptance. GitHub branch protection must require
Verify, Windows backup client, PostgreSQL release checks and Staging release gate
on master; staging requires the first three. Do not weaken these checks.
Both deployment and promotion also verify hashes of the installed host Compose,
proxy, seed and gate/installer sources. Host infrastructure edits require reviewed
operator installation before acceptance; publishing only a new app cannot claim
that those infrastructure changes were tested.

Stage publishes to the separate package `ghcr.io/flawden/comic-diary-stage`, with
the `staging` convenience tag. Production keeps `ghcr.io/flawden/comic-diary:master`.
Thus the existing production image-retention code cannot classify an experimental
image as a previous production release. Deployment uses the digest and verifies
the baked SHA. The master merge
is rebuilt and independently tested by the existing production pipeline: source
trees are matched, but this is not byte-identical binary promotion.

## Isolation and capacity

Project `comic-diary-stage`, database/user `comic_diary_stage`/`comic_stage`, own
named media/PG volumes and internal backend network. The proxy alone has an
ingress network and binds **127.0.0.1:18084**, never a public interface. Nothing
mounts production files, Docker socket or production volumes. All 18 mail flags
are literal false, keys absent, and backend egress is disabled. Production AUTH,
recovery, dispatch gates and closed pilot are not copied or modified.

Synthetic ADMIN and USER, demo story and chapters are created once without
overwriting existing experiments/passwords. No production database, sessions,
email addresses or uploads are copied. `reader@stage.invalid` is also the private
acceptance account; changing its password requires updating the protected stage
credential file intentionally, otherwise acceptance fails closed.

Limits: app 320 MiB / 0.25 CPU, PostgreSQL 128 MiB / 0.10 CPU (32 MiB buffers,
20 connections), nginx 24 MiB / 0.05 CPU; no extra swap. Old stage app stops before
migration so its memory does not overlap the migrator. Starts require safe host
headroom and 4 GiB free disk. A 30-second guard pauses **stage only** below 250 MiB
available host RAM or 2 GiB free disk. No automatic restart loops or rollback.
This is a shared VPS, not physical isolation: it is for light functional work,
not production-scale stress tests. Move to a separate VPS as resources grow.
Database readiness executes SELECT 1 over TCP against the actual staging database;
the temporary Unix-only server during initdb is never accepted as deployment-ready.

## Browser access through the stage hostname

`stage.dracoteka.com` uses a separate **HTTP Basic Auth** front door. It is not
application registration or a production account. No Cloudflare Access/email
allowlist is required. Only the stage proxy adds a second loopback binding,
`127.0.0.1:18085` (HTTP for the local encrypted Tunnel connector). The existing
host nginx and production hostname are not modified. Never expose this HTTP port
publicly or send its password over an unencrypted public URL.

After reviewing/testing this change, install the host files with
`--public-origin https://stage.dracoteka.com`. This updates **only stage.env**;
the next normal stage deployment applies the origin. Do not rewrite incoming
Origin headers or weaken the application's same-origin checks. The installer
creates an independent random front-door password once, with a SHA-512 crypt hash
for nginx. Plaintext is root-only `access-credentials.json`, separate from app
credentials; reinstalling preserves both. Never commit or print either password.

Only after successful stage deployment/acceptance, add a published application
route in the existing Cloudflare Tunnel: hostname **stage.dracoteka.com**, service
**http://127.0.0.1:18085**. No path, no production route edits, no A record pointing
to the origin IP. The route normally creates its own DNS record. Keep end-user
HTTPS redirection and avoid cache rules overriding `private, no-store`.
Check public HTTPS before sharing credentials: anonymous/wrong password must get
401 for pages, API and assets; correct password must allow a real app login.

The private TLS port stays separate for SSH/CI. In public-origin mode the probe
connects to pinned loopback TLS with canonical Host/Origin and authenticates a
synthetic app user, then checks the Basic Auth bridge independently. Browsing the
old loopback URL is not the supported login flow after changing the canonical
origin. The deployment receipt requires both checks. AUTH/recovery/mail flags,
resource limits, databases and all production ingress remain unchanged.

## Operator-only private access (before public-origin activation)

```powershell
ssh -N -L 127.0.0.1:18084:127.0.0.1:18084 lab
```

Open **https://127.0.0.1:18084**. A separate self-signed stage certificate keeps
normal Secure cookies intact. The browser will initially ask to trust this local
stage certificate; only do so for this SSH-forwarded loopback endpoint. Do not
disable TLS checking for production. No DNS/Cloudflare/production nginx changes
are needed. The page displays STAGE; the ingress and metadata disallow indexing.
Credentials are generated into root-only `/opt/comic-diary-staging/credentials.json`;
they never belong in Git, logs, screenshots or PR bodies. Use synthetic addresses
on stage, not personal passwords. Private certificate expires after one year.

## Installation / operator boundary

Copy reviewed files here to a new operator directory on lab. Install with:

When preparing a host bundle from Windows, preserve exact Git bytes:

```bash
git -c core.autocrlf=false archive --format=tar -o stage-host.tar COMMIT deploy/staging
```

The directory's `.gitattributes` also pins LF, and CI tests the Windows-autocrlf
archive case. Do not normalize receipts or waive mismatches. Verify the installed
files against that exact commit before release. If an operator-only packaging
mistake is found, preserve the failed run and diagnose it; do not blindly rerun
deployment or rollback. Installing corrected reviewed host files does not restart
the app. A new reviewed release must pass the normal chain before promotion.

```bash
sudo python3 install.py --public-key stage-deploy.pub
```

The installer appends a separate restricted deployment public key to the existing
operator account (`--ssh-user flawden`), preserving its other authorized keys.
This accommodates lab's existing SSH AllowUsers policy without changing sshd.
It creates a root-owned forced-command gate, narrow stage-only sudo rule and guard
timer, and starts no app. The forced key cannot invoke the operator's ordinary
shell/sudo privileges. Existing deployment keys, firewall and services stay intact.
The SSH key can only `probe [SHA]` or `deploy SHA sha256:DIGEST`; it cannot execute
a shell, forward ports, replace gate code or select arbitrary paths/repositories.
Changing host-side gate/Compose code requires separate reviewed operator install;
application deployment cannot overwrite this boundary.

Configure repo secrets `STAGING_DEPLOY_SSH_PRIVATE_KEY` and
`STAGING_DEPLOY_KNOWN_HOSTS`, vars `STAGING_DEPLOY_HOST`/`STAGING_DEPLOY_PORT`/
`STAGING_DEPLOY_USER`, and
GitHub environment `staging` restricted to the staging branch. Reuse no production
private key. Host public key must be obtained through the existing trusted lab
connection. Registry credentials travel via stdin and live only in a temporary
root-only Docker config, removed after pull.

Every stage deployment saves a pre-migration DB dump and SHA-256, retaining three
stage dumps. Media persists separately; a stage reset is never automatic. These
synthetic backups are not production backups and are not claimed as off-host
copies. If deployment/acceptance fails: preserve diagnosis, stop, no automatic
retry, rollback or change to production. Production keeps its existing chain.
Stage images are outside production retention; review unused stage-image storage
periodically. The free-disk guard pauses staging rather than pruning broadly.

## Bootstrap

For this first bootstrap only, create the new staging branch at the reviewed
infrastructure commit after local validation. Its full CI must pass before image
publication/deployment. Only after real stage acceptance enable required branch
protections and open staging → master. The master PR must then verify staging
proof before merge. Production has no bootstrap bypass. Future features use normal
PRs into the protected staging branch. Install reviewed host helper files before
initial deployment; keep their installed hashes in the handoff report.
