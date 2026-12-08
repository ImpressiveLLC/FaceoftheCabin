#!/usr/bin/env bash
# Both generated ontology artifacts must equal a full regeneration of their sources (R1b). Run by
# pin-build-source.sh on the exported commit, before the deploy checkout moves. A container, so the host needs no
# Python packages.  Usage: check-parity.sh <exported repository root>
set -euo pipefail
ROOT=${1:?exported repository root}
docker build -q -f "$ROOT/scripts/ontology/Dockerfile.parity" -t ontology-parity:check "$ROOT"
for generator in generate_catalog.py generate_attention_profiles.py; do
  docker run --rm --network none ontology-parity:check "scripts/ontology/$generator" --check
done
