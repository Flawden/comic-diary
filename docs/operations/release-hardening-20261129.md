# Closed-beta release hardening, 29 November 2026

## Application changes

- Login performs the configured Argon2 work for unknown accounts too, using a
  public dummy PHC hash with the same parameters as normal password hashes. It
  never creates a user/session from the dummy result. Wrong credentials, inactive
  accounts and pending accounts retain the generic refusal.
- Covers are fully decoded with a 16-million-pixel cap, reject animation and
  malformed raster data, apply EXIF orientation and are re-encoded as metadata-free
  WebP before storage. Existing JPEG/PNG/WebP files and URLs remain supported.
  Multipart buffering is capped at 7 MiB even without Content-Length; file cap is
  still 6 MiB. Authorization precedes reading the body.
- Migration `0055_invitation_email_redaction` adds a nullable redaction timestamp
  and a narrow exception to the write-once invitation trigger. An address can
  become only its deterministic non-personal tombstone; IDs, secret hash, claimed
  account and activation history stay immutable. A linked account must already be
  deleted/inert, or an unclaimed invitation must be revoked in the same change.
  Reversing redaction or changing an address arbitrarily remains prohibited.
- Account deletion redacts bound invitations and other invitations to the same
  address in its existing transaction. Unclaimed invitations are also revoked.
  The migration fixes historically bound invitations for already deleted accounts.
  Historical unbound invitations cannot be attributed to an already anonymized
  account by guessing an old address. Backup and encrypted outbox retention are
  separate from live invitation redaction; this does not rewrite old backups.
- Review threads, account tombstones, pilot pin/spent budget, AUTH flags, recovery
  configuration and both dispatch gate generations are preserved.

## Infrastructure change

`deploy/nginx/harden_dracoteka.py` defaults to a read-only plan and prints the
current vhost SHA. Application requires `--apply --expected-sha256 <reviewed SHA>`.
This host also runs cloudflared and requires the explicit `--trust-local-tunnel`
choice. The installer refuses a mismatch with the detected active cloudflared
service. Tunnel mode adds only 127.0.0.1/32 and ::1/128, not broad private networks.
It backs up the vhost, installs reviewed Cloudflare IPv4/IPv6 trust and a `geo`
check of the unchanged **$remote_addr**, adds one-day HSTS without includeSubDomains or
preload, validates nginx configuration, then reloads nginx only.

Only the two dracoteka HTTPS server blocks use the snippets. HTTP ACME validation,
SSH, deployment, localhost app health and other VPS vhosts are not changed.
The socket address is never rewritten. Only after a published Cloudflare peer
passes the gate is CF-Connecting-IP copied into both upstream IP headers.
Incoming X-Forwarded-For is not used as authority.
The peer gate rejects direct-origin HTTPS requests even with spoofed headers.
`deploy/nginx/integration.py` exercises actual nginx and a separate HTTP backend:
two trusted visitor addresses stay distinct, untrusted direct requests are denied,
forwarded headers are overwritten, and HSTS is present. It exercises the same
explicit tunnel mode as the host: loopback models the existing local cloudflared
connection; non-loopback direct traffic remains denied. Local processes were
already trusted to reach the loopback-only app port and remain in that boundary.

The Cloudflare **Minimum TLS Version** setting is separate from nginx. The owner
set it to TLS 1.2 during this task; external handshakes verified TLS 1.0/1.1 fail
and TLS 1.2/1.3 succeed. Certificates/private keys are not changed or copied.

Sources: [Cloudflare IPv4](https://www.cloudflare.com/ips-v4),
[IPv6](https://www.cloudflare.com/ips-v6),
[visitor IP restoration](https://developers.cloudflare.com/support/troubleshooting/restoring-visitor-ips/restoring-original-visitor-ips/),
[minimum TLS](https://developers.cloudflare.com/ssl/edge-certificates/additional-options/minimum-tls/).
Ranges were checked 29 November; update the reviewed list if Cloudflare changes it.

The first host attempt combined realip address rewriting with an original-peer
variable check and returned 403 for a legitimate public request despite its lab
test passing. Deployment was stopped and diagnostics retained. Keeping the peer
untouched alone also refused the request: the confirmed actual ingress was a
local cloudflared agent, not a public edge address. The missing loopback trust
was the topology error. The final explicit tunnel mode retains the socket peer
and trusts only its reviewed sources. A separate owner approval is required
after each failed production smoke; do not automatically retry or roll back.

## Clock diagnosis and validation

The audit's intermittent mail failures coincided with local Docker wall-clock
regressions: tracing showed time moving from 16:14:56.316Z to 16:14:48.996Z between
queries. An independent process with no database/provider observed multiple
roughly five-second advances and six-second regressions while monotonic time
advanced only about 10ms per sample. Strict future-timestamp checks correctly
fail closed in that environment. We do not relax token TTL/fences or retry rules
to mask this. `scripts/clock-health.mjs` detects runner discontinuities before
the existing tests; full mail/provider concurrency tests stay unchanged and must
pass on the independent CI runner.

Additional regressions cover malformed/pixel-heavy covers, metadata stripping,
case-sensitive multipart boundaries, chunked body limits, login cost and generic
refusals, deletion/rollback, historical migration redaction and continued trigger
immutability. The full restore drill is now beta-policy-aware, explicitly turns
all mail workers/intakes OFF in the isolated app, retains the copied access policy
and caps the temporary containers' CPU/memory. It creates only transient sessions
in `restore_probe` on an internal no-egress network; no production DB writes.

## Remaining hardening outside the blocking fixes

Conservative lockfile updates remove known high-severity dev-graph findings.
Remaining legacy drizzle-kit/esbuild advisories are development-only; do not use
`audit fix --force` to downgrade the migration tool. Production dependency audit
must remain clear. CSP rollout and production container resource quotas require
separate compatibility/capacity work and are not represented as completed fixes.
