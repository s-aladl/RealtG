#!/usr/bin/env bash
# Deploys published datasets to the statistics server over SSH and rsync
# (used by .github/workflows/statistics-data.yml; also runs from any Linux or macOS shell).
#
#   deploy.sh <dataset>... [--status <status.json>]
#
# Environment:
#   DEPLOY_HOST, DEPLOY_USER   SSH login on the statistics server (key-based; BatchMode)
#   DEPLOY_PATH                the server folder the statistics are served from (see DEPLOY_LAYOUT)
#   DEPLOY_LAYOUT              static (default): a web server serves DEPLOY_PATH as the statistics URL as-is
#                              (<dataset>/manifest.json, health.json); data: DEPLOY_PATH is the server's
#                              statistics-server/data folder, served by serve.py (<dataset>/public/…)
#   DEPLOY_PORT                SSH port (default 22)
#   DEPLOY_KEEP_VERSIONS       versions kept per dataset (default 2; the previous live one is always kept)
#   PUBLIC_URL                 optional: the public statistics URL; each new version is checked through
#                              it and rolled back when it does not answer correctly
#
# For each dataset: the new version folder is uploaded as v/<version>.partial (unchanged files are
# hard-linked to the live version's, so they take no new space and are not transferred), then
# deploy/remote.py renames it and swaps manifest.json atomically under a lock. Readers keep the
# previous version until that rename; an interrupted upload leaves the live version untouched.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd "$here/.." && pwd)"
: "${DEPLOY_HOST:?set DEPLOY_HOST}" "${DEPLOY_USER:?set DEPLOY_USER}" "${DEPLOY_PATH:?set DEPLOY_PATH}"
target="$DEPLOY_USER@$DEPLOY_HOST"
ssh_command="ssh -p ${DEPLOY_PORT:-22} -o BatchMode=yes -o ConnectTimeout=30 -o ServerAliveInterval=30"
keep="${DEPLOY_KEEP_VERSIONS:-2}"
layout="${DEPLOY_LAYOUT:-static}"
case "$layout" in
  static) below="" ;;
  data) below="/public" ;;
  *) echo "DEPLOY_LAYOUT must be static or data, not '$layout'" >&2; exit 2 ;;
esac

remote() { $ssh_command "$target" python3 - --layout "$layout" "$@" < "$here/remote.py"; }

status_file=""
datasets=()
while [ $# -gt 0 ]; do
  case "$1" in
    --status) status_file="$2"; shift 2 ;;
    *) datasets+=("$1"); shift ;;
  esac
done

failed=0
for dataset in "${datasets[@]}"; do
  local_dir="$root/data/$dataset/public"
  version="$(python3 -c 'import json, sys; print(json.load(open(sys.argv[1]))["version"])' "$local_dir/manifest.json")"
  echo "== $dataset: deploying version $version"
  live="$(remote prepare "$DEPLOY_PATH" "$dataset")"
  destination="$DEPLOY_PATH/$dataset$below"
  link=()
  if [ -n "$live" ] && [ "$live" != "$version" ]; then
    link=(--link-dest="$destination/v/$live/")
  fi
  rsync -a --checksum --delete --stats "${link[@]}" -e "$ssh_command" \
    "$local_dir/v/$version/" "$target:$destination/v/$version.partial/"
  previous="$(remote activate "$DEPLOY_PATH" "$dataset" "$version" "$keep")"
  echo "$dataset: $version is live (was ${previous:-nothing})"
  if [ -n "${PUBLIC_URL:-}" ] && ! python3 "$here/verify.py" "$PUBLIC_URL" "$dataset" "$version"; then
    if [ -n "$previous" ] && [ "$previous" != "$version" ]; then
      remote rollback "$DEPLOY_PATH" "$dataset" "$previous"
    fi
    echo "::error::$dataset $version did not answer correctly at $PUBLIC_URL; rolled back to ${previous:-nothing}"
    failed=1
  fi
done

if [ -n "$status_file" ]; then
  rsync -a -e "$ssh_command" "$status_file" "$target:$DEPLOY_PATH/.status-upload.json"
  remote install-status "$DEPLOY_PATH" "$DEPLOY_PATH/.status-upload.json"
fi
exit "$failed"
