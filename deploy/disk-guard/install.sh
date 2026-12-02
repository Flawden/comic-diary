#!/usr/bin/env bash
# Managed by comic-diary-disk-guard-v1; v2 is installed in AUDIT ONLY mode.
set -Eeuo pipefail
umask 077
[[ $EUID -eq 0 ]] || { echo 'Run with sudo bash deploy/disk-guard/install.sh'; exit 1; }
cd "$(dirname "${BASH_SOURCE[0]}")"
export PYTHONDONTWRITEBYTECODE=1
python3 -m unittest discover -s . -p 'test*.py' -v
# Default is a read-only installation plan. Explicit --install-audit is required.
if [[ $# -eq 0 ]]; then set -- --plan; fi
exec python3 retention_install.py "$@"
