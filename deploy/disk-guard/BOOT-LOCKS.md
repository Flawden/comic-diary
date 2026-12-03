# Retention v2: runtime locks during boot

## Fresh VPS recovery (before enabling producers or cleanup)

Use a checkout/archive of the reviewed repository commit on the new Linux VPS.
Run the following from the repository root as root, **only on that new host**.
Keep both cleanup gates OFF throughout recovery; restoring the configuration
file is not permission to reactivate cleanup. Do not copy volatile lock files
from an old machine or enable deployment/backup/restore jobs before preparing
their locks. Restore persistent backup/staging locks through their respective
producers' installation procedures; this rule covers only the two runtime locks.

```bash
set -euo pipefail
test "$(id -u)" = 0
command -v systemd-tmpfiles >/dev/null
source_file=deploy/disk-guard/comic-diary-retention.conf
target_file=/etc/tmpfiles.d/comic-diary-retention.conf
test -f "$source_file" && test ! -L "$source_file"
test -d /etc/tmpfiles.d && test ! -L /etc/tmpfiles.d
# Refuse an existing target, including a dangling symlink. Existing hosts use
# the separately reviewed locked installation procedure below instead.
test ! -e "$target_file" && test ! -L "$target_file"
install -o root -g root -m 0644 "$source_file" "$target_file"
cmp "$source_file" "$target_file"
test "$(stat -c '%u:%g:%a:%h' "$target_file")" = '0:0:644:1'
systemd-tmpfiles --create "$target_file"
test "$(stat -c '%u:%g:%a:%h' /run/lock/comic-diary-deploy.lock)" = '0:0:644:1'
test "$(stat -c '%u:%g:%a:%h' /run/lock/comic-diary-artifacts.lock)" = '0:0:600:1'
systemctl show systemd-tmpfiles-setup.service --property=Before
```

Verify that setup precedes `sysinit.target` and the normal Disk Guard service
ordering. Do not add `f+`, an age/removal rule, or run the global tmpfiles setup
service. A real reboot is not required for this check. On subsequent normal
boots, the existing systemd setup service reads this `/etc/tmpfiles.d` file.
Missing or unsafe locks must continue to block cleanup. Finish the full
recovery/dry-run/backup/health review before requesting activation separately.

The isolated CI boot test below performs these file creation semantics using
real systemd-tmpfiles as root under a disposable filesystem, including simulated
runtime loss. It never writes the runner's `/run/lock` or `/etc/tmpfiles.d`.

## Accepted live-host installation

This host-only activation prerequisite adds exactly one file:
`/etc/tmpfiles.d/comic-diary-retention.conf`.
It uses the existing `systemd-tmpfiles-setup.service`, which runs before
`sysinit.target` and the existing Disk Guard service. No new daemon, app
release, service restart, network/SSH change or storage-policy change is needed.

The two plain `f` rules create only missing runtime files. There is no `f+`,
truncation, removal directive, cleanup age or broad glob. Modes match the
accepted producers: deploy root:root 0644, artifacts root:root 0600.
Persistent backup/staging locks remain untouched.

Before installation compare accepted runtime/script/unit hashes, require
both cleanup gates OFF, validate the fixed target path and ensure it is absent
(or byte-identical root-owned regular file). Take the existing producer and
guard locks. Install the exact tested bytes and run only:

    systemd-tmpfiles --create /etc/tmpfiles.d/comic-diary-retention.conf

Recheck both runtime files' device/inode/bytes/modes/owner before releasing locks.
This command neither reboots the VPS nor restarts tmpfiles globally. Boot order
is confirmed from the installed setup unit; its normal boot invocation discovers
the new /etc/tmpfiles.d file automatically.

Tests: `test_retention_boot_locks.py` with the real systemd-tmpfiles binary in a
root-isolated disposable filesystem. Tests prove creation, repeated execution,
active flock preservation and recreation after simulated volatile-file loss;
a persistent backup sentinel remains byte-identical. Dedicated redaction tests
are in `test_retention_no_secrets.py` and use fake senders, never real mail/chat.

Removing this configuration after separately authorised rollback only removes
the future boot rule; never unlink or replace live lock files. Existing missing
or unsafe locks continue to block cleanup as in the accepted Retention v2.
