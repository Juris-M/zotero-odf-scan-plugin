/* End-to-end test harness, loaded INSIDE a running Zotero (Develop profile) via the
 * MCP bridge's execute_js:
 *
 *   const s = {};
 *   Services.scriptloader.loadSubScript("file:///C:/.../test/e2e/zotero-harness.js?" + Date.now(), s);
 *   return JSON.stringify(await s.E2E.seed());
 *
 * Never run this against a real library: seed() creates/overwrites fixture items and
 * a local-only group in whatever data directory Zotero is using. It refuses to run
 * unless the data directory path contains "dev".
 */

/* global Zotero, Services, Components, ChromeUtils */

var E2E = {
    REPO: "C:\\Users\\karch\\Documents\\gits\\zotero-odf-scan-plugin",
    GROUP_ID: 900001,

    /** Fixture items. Keys use Zotero's key alphabet (no 0, 1, O). */
    FIXTURES: [
        { lib: "user", key: "E2ESMTH2", itemType: "journalArticle", citationKey: "smith2020",
            title: "A Great Paper", date: "2020", publicationTitle: "Journal of Tests", pages: "1-50",
            creators: [{ lastName: "Smith", firstName: "John", creatorType: "author" }] },
        { lib: "user", key: "E2EJNES2", itemType: "book", citationKey: "jones2019",
            title: "Cats & Dogs: A <Comparative> \"Study\"", date: "2019", publisher: "Test Press",
            creators: [{ lastName: "Jones", firstName: "Ann", creatorType: "author" },
                { lastName: "Lee", firstName: "Bo", creatorType: "author" }] },
        { lib: "user", key: "E2EBRWN2", itemType: "book", citationKey: "",
            title: "No Citation Key Here", date: "2018", publisher: "Test Press",
            creators: [{ lastName: "Brown", firstName: "Cy", creatorType: "author" }] },
        { lib: "group", key: "E2EGRPD2", itemType: "journalArticle", citationKey: "doe2018",
            title: "Group Paper", date: "2018", publicationTitle: "Group Journal",
            creators: [{ lastName: "Doe", firstName: "Jane", creatorType: "author" }] },
    ],

    log(msg) { Zotero.debug("ODFScan E2E: " + msg); },

    assertDevData() {
        const dir = Zotero.DataDirectory.dir;
        if (!/dev/i.test(dir)) throw new Error(`Refusing to run: data directory ${dir} is not a dev directory`);
    },

    // ---------------------------------------------------------------- fixtures

    async ensureGroup() {
        let libraryID = Zotero.Groups.getLibraryIDFromGroupID(this.GROUP_ID);
        if (libraryID) return libraryID;
        const group = new Zotero.Group();
        group.id = this.GROUP_ID;
        group.name = "ODF Scan E2E Group";
        group.description = "Local-only fixture group for ODF Scan end-to-end tests";
        group.editable = true;
        group.filesEditable = true;
        group.version = 1;
        group.archived = false;
        await group.saveTx();
        return Zotero.Groups.getLibraryIDFromGroupID(this.GROUP_ID);
    },

    /** Create or update all fixture items. Idempotent. */
    async seed() {
        this.assertDevData();
        const groupLibraryID = await this.ensureGroup();
        const out = [];
        for (const f of this.FIXTURES) {
            const libraryID = f.lib === "group" ? groupLibraryID : Zotero.Libraries.userLibraryID;
            let item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, f.key);
            const isNew = !item;
            if (isNew) {
                item = new Zotero.Item(f.itemType);
                item.libraryID = libraryID;
                // Setting a fixed key makes Zotero treat the object as an existing,
                // unloaded one; mark its data as loaded so fields can be set
                item.key = f.key;
                item._markAllDataTypeLoadStates(true);
            } else if (item.itemType !== f.itemType) {
                item.setType(Zotero.ItemTypes.getID(f.itemType));
            }
            for (const [field, value] of Object.entries(f)) {
                if (["lib", "key", "itemType", "creators"].includes(field)) continue;
                item.setField(field, value);
            }
            item.setCreators(f.creators);
            await item.saveTx();
            out.push({ key: f.key, libraryID, uri: Zotero.URI.getItemURI(item), citationKey: f.citationKey });
        }
        return { groupID: this.GROUP_ID, groupLibraryID, localUserKey: Zotero.Users.getLocalUserKey(), items: out };
    },

    /** Serialized Zotero document preferences (what ZOTERO_PREF_n holds) so refresh never opens the doc-prefs dialog. */
    docData(style = "http://www.zotero.org/styles/apa", fieldType = "Field") {
        const d = new Zotero.Integration.DocumentData();
        d.sessionID = Zotero.Utilities.randomString(8);
        d.style = { styleID: style, locale: "en-US", hasBibliography: true, bibliographyStyleHasBeenSet: false };
        d.prefs = { fieldType, automaticJournalAbbreviations: false, noteType: 0 };
        d.dataVersion = 3;
        return d.serialize();
    },

    // ---------------------------------------------------------------- plugin

    /** (Re)load the plugin from the repo working tree as a temporary add-on. */
    async reloadPlugin() {
        const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
        const addon = await AddonManager.installTemporaryAddon(Zotero.File.pathToFile(this.REPO));
        return { id: addon.id, version: addon.version, active: addon.isActive, uri: addon.getResourceURI().spec };
    },

    /** Load the converter scripts into a private scope (for helpers like findZoteroFields). */
    converters() {
        const s = { Zotero, Components, Services, ChromeUtils };
        s.window = s;
        const bust = "?" + Date.now();
        Services.scriptloader.loadSubScript("chrome://odf-scan/content/citationUtils.js" + bust, s);
        Services.scriptloader.loadSubScript("chrome://odf-scan/content/docxConverter.js" + bust, s);
        return s;
    },

    // ---------------------------------------------------------------- conversion via the real dialog

    /**
     * Run a conversion exactly as a user would: open the ODF Scan dialog, set the
     * files and direction, press Process, and wait for the status box.
     * mode: tocitations | tomarkers | pandoctocitations | topandoc
     */
    async convert(input, output, mode) {
        const win = Zotero.getMainWindow();
        const dlg = win.openDialog("chrome://odf-scan/content/odfScan.xhtml", "odfScanE2E", "chrome,centerscreen,resizable=yes");
        try {
            await new Promise((resolve, reject) => {
                const t0 = Date.now();
                (function wait() {
                    if (dlg.document && dlg.document.readyState === "complete" && dlg.Zotero_ODFScanDialog
                        && dlg.document.getElementById("process-button")) return resolve();
                    if (Date.now() - t0 > 10000) return reject(new Error("dialog did not load"));
                    win.setTimeout(wait, 100);
                })();
            });
            await Zotero.Promise.delay(300); // let init() finish restoring prefs
            const D = dlg.Zotero_ODFScanDialog;
            D.inputFile = Zotero.File.pathToFile(input);
            D.outputFile = Zotero.File.pathToFile(output);
            const radio = dlg.document.querySelector(`#conversion-direction radio[value="${mode}"]`);
            if (!radio) throw new Error("unknown mode " + mode);
            dlg.document.getElementById("conversion-direction").selectedItem = radio;
            await D.updateUI();

            const t0 = Date.now();
            await D.processDocument();
            const msg = dlg.document.getElementById("status-message");
            const details = dlg.document.getElementById("status-details");
            while (Date.now() - t0 < 30000) {
                const m = msg && msg.value;
                if (m && m !== "Processing...") break;
                await Zotero.Promise.delay(200);
            }
            const outFile = Zotero.File.pathToFile(output);
            return {
                mode, status: msg && msg.value, details: details && details.textContent,
                outputExists: outFile.exists(), outputSize: outFile.exists() ? outFile.fileSize : 0,
                ms: Date.now() - t0,
            };
        } finally {
            dlg.close();
        }
    },

    // ---------------------------------------------------------------- reading documents

    readZipEntry(path, entry) {
        const zr = Components.classes["@mozilla.org/libjar/zip-reader;1"].createInstance(Components.interfaces.nsIZipReader);
        zr.open(Zotero.File.pathToFile(path));
        try {
            if (!zr.hasEntry(entry)) return null;
            const stream = zr.getInputStream(entry);
            const cis = Components.classes["@mozilla.org/intl/converter-input-stream;1"].createInstance(Components.interfaces.nsIConverterInputStream);
            cis.init(stream, "UTF-8", 0, 0);
            let s = "", str = {};
            while (cis.readString(65536, str) !== 0) s += str.value;
            cis.close();
            return s;
        } finally { zr.close(); }
    },

    /**
     * Extract Zotero citation fields from a .docx or .odt as
     * [{ code: "ITEM CSL_CITATION {...}", text, noteIndex }].
     */
    extractFields(path) {
        const conv = this.converters();
        const unesc = conv.CitationUtils.unescapeXml;
        const fields = [];
        if (/\.docx$/i.test(path)) {
            for (const part of ["word/document.xml", "word/footnotes.xml", "word/endnotes.xml"]) {
                const xml = this.readZipEntry(path, part);
                if (!xml) continue;
                for (const f of conv.DOCXConverter.findZoteroFields(xml)) {
                    const span = xml.substring(f.start, f.end);
                    const sep = span.search(/w:fldCharType="separate"/);
                    const text = sep < 0 ? "" : unesc((span.substring(sep).match(/<w:t(?:\s[^>]*)?>[^<]*<\/w:t>/g) || [])
                        .map(t => t.replace(/<[^>]+>/g, "")).join(""));
                    fields.push({ code: "ITEM CSL_CITATION " + JSON.stringify(f.citationData), text,
                        noteIndex: part === "word/document.xml" ? 0 : fields.length + 1 });
                }
            }
        } else {
            const xml = this.readZipEntry(path, "content.xml");
            const re = /<text:reference-mark-start text:name="ZOTERO_(ITEM [^"]*?)(?: RND\w+)?"\/>([\s\S]*?)<text:reference-mark-end/g;
            let m;
            while ((m = re.exec(xml)) !== null) {
                fields.push({ code: unesc(m[1]).replace(/^ITEM (?!CSL_CITATION)/, "ITEM CSL_CITATION "),
                    text: unesc(m[2].replace(/<[^>]+>/g, "")), noteIndex: 0 });
            }
        }
        return fields;
    },

    // ---------------------------------------------------------------- Zotero refresh

    /** Wrap a document so alerts are recorded instead of shown, answering "No"/"OK". */
    _captureAlerts(doc, alerts) {
        doc.displayAlert = async (text, icon, buttons) => {
            alerts.push(String(text));
            E2E.log("alert: " + text);
            // DIALOG_BUTTONS_OK=0 → 0; YES_NO=2 → 0 (No); YES_NO_CANCEL=3 → 1 (No, keep going)
            return buttons === 3 ? 1 : 0;
        };
        return doc;
    },

    /**
     * Start recording alerts/errors for integration commands, whoever triggers them
     * (also commands sent by LibreOffice). Must be paired with captureEnd().
     * State lives on Zotero so it survives reloading this harness between MCP calls.
     */
    captureBegin(makeApplication) {
        if (Zotero._odfScanE2E) this.captureEnd();
        const cap = Zotero._odfScanE2E = { alerts: [], errors: [],
            origGetApplication: Zotero.Integration.getApplication,
            origHandle: Zotero.Integration._handleCommandError };
        Zotero.Integration.getApplication = function (a, c, d) {
            const app = makeApplication ? makeApplication() : cap.origGetApplication.call(this, a, c, d);
            for (const fn of ["getDocument", "getActiveDocument"]) {
                if (!app[fn]) continue;
                const o = app[fn].bind(app);
                app[fn] = async (...args) => E2E._captureAlerts(await o(...args), cap.alerts);
            }
            return app;
        };
        Zotero.Integration._handleCommandError = async function (document, e) {
            cap.errors.push(String(e && (e.message || e)) + (e && e.stack ? "\n" + e.stack.split("\n").slice(0, 4).join("\n") : ""));
        };
    },

    captureEnd() {
        const cap = Zotero._odfScanE2E;
        if (!cap) return { alerts: [], errors: [] };
        Zotero.Integration.getApplication = cap.origGetApplication;
        Zotero.Integration._handleCommandError = cap.origHandle;
        delete Zotero._odfScanE2E;
        return { alerts: cap.alerts, errors: cap.errors };
    },

    /** Run an integration command with alerts captured. */
    async _runIntegration(agent, command, docId, makeApplication) {
        this.captureBegin(makeApplication);
        try {
            await Zotero.Integration.execCommand(agent, command, docId, 1);
        } finally {
            var res = this.captureEnd();
        }
        return res;
    },

    /**
     * Refresh an in-memory document with Zotero's real integration code (no word
     * processor involved). fields: output of extractFields(). Returns the fields as
     * Zotero left them, the bibliography, and any alerts/errors Zotero raised.
     */
    async dummyRefresh(fields, { style = "http://www.zotero.org/styles/apa", outputFormat = "html" } = {}) {
        const state = {
            data: this.docData(style),
            fields: fields.map((f, i) => ({ code: f.code, text: f.text, noteIndex: f.noteIndex || 0, id: i, deleted: false })),
            bibliographyStyle: null,
        };
        const Field = function (f) { this.f = f; };
        Field.prototype = {
            async getCode() { return this.f.code; },
            async setCode(c) { this.f.code = c; },
            async getText() { return this.f.text; },
            async setText(t) { this.f.text = t; },
            async delete() { this.f.deleted = true; },
            async removeCode() { this.f.code = ""; },
            async select() {},
            async getNoteIndex() { return this.f.noteIndex; },
            async isAdjacentToNextField() { return false; },
            async equals(other) { return other && other.f === this.f; },
        };
        const Doc = function () {};
        Doc.prototype = {
            async displayAlert() { return 0; },
            async activate() {},
            async canInsertField() { return true; },
            async cursorInField() { return null; },
            async getDocumentData() { return state.data; },
            async setDocumentData(d) { state.data = d; },
            async insertField(fieldType, noteType) {
                const f = { code: "TEMP", text: "", noteIndex: noteType ? state.fields.length + 1 : 0, id: state.fields.length, deleted: false, inserted: true };
                state.fields.push(f);
                return new Field(f);
            },
            async getFields() { return state.fields.filter(f => !f.deleted).map(f => new Field(f)); },
            async convert() {},
            async setBibliographyStyle(...args) { state.bibliographyStyle = args; },
            async cleanup() {},
            async complete() {},
            async insertText() {},
            async convertPlaceholdersToFields() { return []; },
        };
        const App = function () {};
        App.prototype = {
            async getActiveDocument() { return new Doc(); },
            primaryFieldType: "Field",
            secondaryFieldType: "Bookmark",
            supportedNotes: ["footnote", "endnote"],
            supportsImportExport: false,
            supportsTextInsertion: false,
            outputFormat,
            processorName: "ODFScanE2E",
        };
        const res = await this._runIntegration("ODFScanE2E", "refresh", null, () => new App());
        const live = state.fields.filter(f => !f.deleted);
        return {
            ...res,
            citations: live.filter(f => /^ITEM/.test(f.code)).map(f => {
                let items = null;
                try {
                    const json = JSON.parse(f.code.substring(f.code.indexOf("{"), f.code.lastIndexOf("}") + 1));
                    items = json.citationItems.map(ci => ({ uri: (ci.uris || [])[0], locator: ci.locator, label: ci.label,
                        prefix: ci.prefix, suffix: ci.suffix, suppress: ci["suppress-author"], hasItemData: !!ci.itemData }));
                } catch (e) { items = "unparseable: " + e; }
                return { text: f.text, items };
            }),
            bibliography: live.filter(f => /^BIBL/.test(f.code)).map(f => f.text),
        };
    },

    /** extractFields + dummyRefresh in one call. */
    async checkDocument(path, opts) {
        const fields = this.extractFields(path);
        return { path, fieldCount: fields.length, original: fields.map(f => f.text), ...(await this.dummyRefresh(fields, opts)) };
    },

    /**
     * Full Layer 1+2 run over the documents from make_docs.py:
     *   markers.X  → tocitations       → markers.cited.X   → check
     *   pandoc.X   → pandoctocitations → pandoc.cited.X    → check
     *   *.cited.X  → tomarkers / topandoc → *.back-*.X     (round trip text)
     * Returns a compact summary per step.
     */
    async runAll(dir = this.REPO + "\\testDocuments\\e2e\\", { reload = true } = {}) {
        this.assertDevData();
        const out = { plugin: reload ? await this.reloadPlugin() : null, steps: [] };
        const short = u => (u || "").replace(/^https?:\/\/zotero\.org\//, "").replace(/\/items\//, ":");
        for (const ext of ["docx", "odt"]) {
            for (const [name, mode] of [["markers", "tocitations"], ["pandoc", "pandoctocitations"]]) {
                const cited = `${dir}${name}.cited.${ext}`;
                const conv = await this.convert(`${dir}${name}.${ext}`, cited, mode);
                const step = { file: `${name}.${ext}`, mode, status: conv.status, details: conv.status === "Success!" ? undefined : conv.details };
                if (conv.outputExists) {
                    const chk = await this.checkDocument(cited);
                    step.fields = chk.fieldCount;
                    step.alerts = chk.alerts;
                    step.errors = chk.errors;
                    step.citations = chk.citations.map((c, i) => `${chk.original[i]}  =>  ${c.text}   `
                        + c.items.map(x => [short(x.uri), x.locator && `${x.label || "-"}:${x.locator}`, x.prefix && `pre:${x.prefix}`,
                            x.suffix && `suf:${x.suffix}`, x.suppress && "suppress"].filter(Boolean).join(" ")).join(" | "));
                    for (const [back, bmode] of [["back-markers", "tomarkers"], ["back-pandoc", "topandoc"]]) {
                        const bpath = `${dir}${name}.${back}.${ext}`;
                        const b = await this.convert(cited, bpath, bmode);
                        step[back] = b.status === "Success!" ? this.documentText(bpath) : `${b.status}: ${b.details}`;
                    }
                }
                out.steps.push(step);
            }
        }
        return out;
    },

    /** Plain paragraph text of a .docx/.odt (one string per paragraph). */
    documentText(path) {
        const unesc = this.converters().CitationUtils.unescapeXml;
        const docx = /\.docx$/i.test(path);
        const xml = this.readZipEntry(path, docx ? "word/document.xml" : "content.xml") || "";
        const paras = xml.match(docx ? /<w:p[ >][\s\S]*?<\/w:p>/g : /<text:p[ >][\s\S]*?<\/text:p>/g) || [];
        return paras.map(p => {
            if (docx) p = (p.match(/<w:t(?:\s[^>]*)?>[^<]*<\/w:t>/g) || []).join("");
            return unesc(p.replace(/<text:s\/>/g, " ").replace(/<[^>]+>/g, ""));
        });
    },

    /** Refresh a document that is open in Word, exactly like Word's Zotero → Refresh button. */
    async wordRefresh(path) {
        return this._runIntegration("WinWord", "refresh", path);
    },
};
