#!/bin/bash
set -euo pipefail
sha=$1 digest=$2 mode=${3:-}
[[ $sha =~ ^[a-f0-9]{40}$ && $digest =~ ^sha256:[a-f0-9]{64}$ ]] || { echo "неверный sha или digest"; exit 1; }
docker pull "ghcr.io/flawden/comic-diary-stage@$digest"
python3 - "$sha" "$digest" "$mode" <<'PY'
import json, sys
root = '/opt/dracoteka-staging/'
sha, digest, mode = sys.argv[1:]
value = {'sha': sha, 'digest': digest, 'schemaMigrationsAllowed': mode == 'migrate'}
if mode == 'migrate':
    value['schemaUpgradeFrom'] = json.load(open(root + 'release.json'))['sha']
with open(root + 'approved.json', 'w') as f:
    json.dump(value, f)
print(value)
PY
