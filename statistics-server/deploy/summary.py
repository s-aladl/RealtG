"""Renders update.py's status file as a Markdown table (the GitHub Actions job summary).

    python3 statistics-server/deploy/summary.py statistics-server/data/status.json >> "$GITHUB_STEP_SUMMARY"
"""
import json
import sys
from pathlib import Path


def main(argv):
    status = json.loads(Path(argv[0]).read_text(encoding='utf-8'))
    print('| Dataset | Outcome | Version | Areas | Observations | Months | Files | Size | Last success | Error |')
    print('|---|---|---|---|---|---|---|---|---|---|')
    for name, result in sorted(status.get('sources', {}).items()):
        coverage, release = result.get('coverage') or {}, result.get('release') or {}
        areas = sum((coverage.get('areas') or {}).values()) if isinstance(coverage.get('areas'), dict) else coverage.get('municipalities', '')
        # MKTIQ's table: its tax years instead of months.
        months = ', '.join(coverage['taxYears']) if coverage.get('taxYears') else f'{coverage.get("firstDate", "")}–{coverage.get("lastDate", "")}' if coverage else ''
        size = f'{release["bytes"] / 2**20:.0f} MB' if release.get('bytes') else ''
        print(f'| {name} | {result.get("outcome")} | {result.get("version") or ""} | {areas} | {coverage.get("observations", "")} | {months} '
              f'| {release.get("files", "")} | {size} | {result.get("lastSuccess") or ""} | {(result.get("error") or "").replace("|", "/")[:200]} |')
    warnings = [(name, w) for name, r in status.get('sources', {}).items() for w in r.get('warnings') or []]
    if warnings:
        print('\n**Warnings**\n')
        for name, warning in warnings:
            print(f'- {name}: {warning}')


if __name__ == '__main__':
    main(sys.argv[1:])
