# Retention v2: runtime locks during boot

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
