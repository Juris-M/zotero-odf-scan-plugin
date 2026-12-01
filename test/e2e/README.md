# End-to-end tests

These tests run the plugin inside a real Zotero, against a fixture library, and then
let Zotero itself refresh the results (in memory, in Word, and in LibreOffice).
They are driven by hand or by Claude Code through the
[`@introfini/mcp-server-zotero-dev`](https://www.npmjs.com/package/@introfini/mcp-server-zotero-dev) MCP server. They are not part of `npm test`.

## Prerequisites

- Zotero running with the **Develop** profile. Its data directory must contain "dev"
  (e.g. `~/Zotero-dev-data`). The harness refuses to run against any other library.
- The **MCP Bridge for Zotero** plugin (`mcp-rdp@zotero.org`) enabled in that profile (port 6100).
- Your normal Zotero closed. Two Zotero instances compete for ports 23116/23119, and
  LibreOffice then talks to the wrong one.
- Word with `Zotero.dotm` and/or LibreOffice with the Zotero extension, for layer 3 only.
- Python 3 for `make_docs.py`.

## Files

| File | Runs in | Purpose |
|---|---|---|
| `zotero-harness.js` | Zotero (via MCP `execute_js`) | `E2E.seed()`, `reloadPlugin()`, `convert()`, `checkDocument()`, `runAll()`, `wordRefresh()`, `captureBegin/End()` |
| `make_docs.py` | Python | Writes `testDocuments/e2e/{markers,pandoc}.{docx,odt}` citing the fixtures; `add-odt-prefs FILE` |
| `word.ps1` | PowerShell | `open` / `close` a document in a dedicated Word instance (close = save + PDF + quit) |
| `lo_refresh.py` | LibreOffice's Python | Opens an .odt in an isolated LibreOffice profile, triggers Zotero → Refresh, saves, exports PDF |

## Running

Load the harness in each `execute_js` call:

```js
(async () => {
  const s = {};
  Services.scriptloader.loadSubScript("file:///C:/Users/karch/Documents/gits/zotero-odf-scan-plugin/test/e2e/zotero-harness.js?" + Date.now(), s);
  return JSON.stringify(await s.E2E.runAll(), null, 1);
})()
```

1. **Once:** run `E2E.seed()`. This creates four fixture items (three in My Library,
   one in a local-only group with ID 900001) with fixed keys and citation keys.
2. **Documents:** run `python test/e2e/make_docs.py`. Each generated document already
   carries Zotero document preferences (APA), so a refresh never opens the
   document-preferences dialog.
3. **Layers 1 and 2:** run `E2E.runAll()`.
   - It reloads the plugin from the working tree as a temporary add-on.
   - It converts each document through the real ODF Scan dialog, in both directions.
   - For every converted file, it lets Zotero refresh an in-memory copy and reports
     the citation text Zotero produces, the item URIs and locators, and any
     alerts or errors.
   - It also converts back to markers and to pandoc.
4. **Layer 3, Word:**
   ```powershell
   Copy-Item testDocuments\e2e\markers.cited.docx testDocuments\e2e\markers.word.docx
   test\e2e\word.ps1 open  testDocuments\e2e\markers.word.docx
   # execute_js: await E2E.wordRefresh("C:\\...\\markers.word.docx")
   test\e2e\word.ps1 close testDocuments\e2e\markers.word.docx   # → markers.word.pdf
   ```
5. **Layer 3, LibreOffice:**
   - One-time setup: install the Zotero extension into the isolated profile (see the
     docstring of `lo_refresh.py`).
   - The ODF converter strips Zotero document preferences, so add them back to the
     copy first:
   ```powershell
   Copy-Item testDocuments\e2e\markers.cited.odt testDocuments\e2e\markers.lo.odt
   python test\e2e\make_docs.py add-odt-prefs testDocuments\e2e\markers.lo.odt
   # execute_js: E2E.captureBegin()
   & "C:\Program Files\LibreOffice\program\python.exe" test\e2e\lo_refresh.py testDocuments\e2e\markers.lo.odt
   # execute_js: E2E.captureEnd()   → alerts/errors Zotero raised during the refresh
   ```

Generated files go to `testDocuments/e2e/`, which is git-ignored.

## Notes

- Alerts are recorded instead of shown. Yes/No/Cancel prompts are answered "No", so
  a missing item leaves its citation as plain text, exactly as clicking "No" would.
- If a document-preferences dialog ever appears, it means a document lacks
  `ZOTERO_PREF_n`. Check with MCP `zotero_list_windows` and cancel the dialog through
  `execute_js`.
- The in-memory refresh uses HTML output, so `&` appears as `&#38;` in its citation texts.
