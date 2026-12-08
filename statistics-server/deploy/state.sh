#!/usr/bin/env bash
# Moves the Statistics Canada and ACS databases between the statistics server and this machine, around
# an import (used by .github/workflows/statistics-data.yml; also runs from any Linux or macOS shell).
#
#   state.sh fetch <dataset>...   # the server's database into data/<dataset>/, and the live manifest into
#                                 # data/<dataset>/public/, so an import that finds nothing new publishes nothing
#   state.sh save <dataset>...    # data/<dataset>/<dataset>.sqlite back to the server (the copy it replaces
#                                 # is kept as <dataset>.sqlite.previous)
#
# Only the datasets that keep a database (statcan, acs) are handled; other names are skipped. The workflow
# saves only after the new versions are deployed, so the server's database always matches what is live.
#
# Environment:
#   DEPLOY_HOST, DEPLOY_USER, DEPLOY_PORT   as for deploy.sh
#   DEPLOY_STATE   the databases' folder on the server (default: state, in DEPLOY_USER's home); never a
#                  folder the web server serves
#   PUBLIC_URL     the public statistics URL (fetch reads the live manifests there)
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd "$here/.." && pwd)"
: "${DEPLOY_HOST:?set DEPLOY_HOST}" "${DEPLOY_USER:?set DEPLOY_USER}"
target="$DEPLOY_USER@$DEPLOY_HOST"
ssh_command="ssh -p ${DEPLOY_PORT:-22} -o BatchMode=yes -o ConnectTimeout=30 -o ServerAliveInterval=30"
state="${DEPLOY_STATE:-state}"
command="${1:?usage: state.sh fetch|save <dataset>...}"
shift

for dataset in "$@"; do
  case "$dataset" in
    statcan|acs) ;;
    *) continue ;;
  esac
  local_dir="$root/data/$dataset"
  case "$command" in
    fetch)
      : "${PUBLIC_URL:?set PUBLIC_URL}"
      mkdir -p "$local_dir/public"
      echo "== $dataset: fetching the database"
      rsync -a -z --stats -e "$ssh_command" "$target:$state/$dataset/$dataset.sqlite" "$local_dir/"
      if curl -fsS -H 'Cache-Control: no-cache' "$PUBLIC_URL/$dataset/manifest.json" -o "$local_dir/public/manifest.json.incoming"; then
        mv "$local_dir/public/manifest.json.incoming" "$local_dir/public/manifest.json"
      else
        rm -f "$local_dir/public/manifest.json.incoming"
        echo "$dataset: no live manifest, so the import publishes a new version"
      fi
      ;;
    save)
      echo "== $dataset: saving the database"
      $ssh_command "$target" mkdir -p "$state/$dataset"
      rsync -a -z --stats --backup --suffix=.previous -e "$ssh_command" "$local_dir/$dataset.sqlite" "$target:$state/$dataset/"
      ;;
    *)
      echo "unknown command '$command' (fetch or save)" >&2
      exit 2
      ;;
  esac
done
