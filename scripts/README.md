# scripts

| Script | Used by | What it does |
|---|---|---|
| `python.mjs` | `npm run stats` | Runs a Python script with the project's `.venv` interpreter (else `python`/`python3`, or `PYTHON`). |

Listing collection no longer uses a Python or Playwright browser: the Chrome extension opens the result pages in a window of your own Chrome (`src/integrations/extensionTab`). The census imports and the statistics server are in [statistics-server/](../statistics-server/README.md).
