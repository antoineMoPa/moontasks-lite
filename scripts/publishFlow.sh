#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
if [[ $# -gt 1 ]]; then
    echo 'Usage: scripts/publishFlow.sh [patch|minor|major|x.y.z]' >&2
    exit 2
fi
if ! command -v node >/dev/null 2>&1; then
    echo 'Node 20+ is required.' >&2
    exit 1
fi
exec node scripts/release/prepare_release.mjs "$@"
