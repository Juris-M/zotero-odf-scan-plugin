"""Generate end-to-end test documents (.docx and .odt) that cite the fixture items
seeded by zotero-harness.js (E2E.seed()).

    python test/e2e/make_docs.py [OUTPUT_DIR]      (default: testDocuments/e2e)

Every document carries Zotero document preferences (APA, fields) so a Zotero
refresh never opens the document-preferences dialog.
"""
import os
import random
import string
import sys
import zipfile
from xml.sax.saxutils import escape

# Keep in sync with E2E.FIXTURES in zotero-harness.js
LOCAL_KEY = "0"           # zu:0:KEY = local (unsynced) user library
GROUP_ID = "900001"
SMITH, JONES, BROWN = "E2ESMTH2", "E2EJNES2", "E2EBRWN2"
DOE = "E2EGRPD2"          # in the group library

zu = lambda k: f"zu:{LOCAL_KEY}:{k}"
zg = lambda k: f"zg:{GROUP_ID}:{k}"

# Each case is a list of (text, italic) runs forming one paragraph
MARKER_CASES = [
    ("single", [(f"Single {{ | Smith, A Great Paper (2020) | | |{zu(SMITH)}}}.", False)]),
    ("locator-prefix-suffix", [(f"Locator {{see | Smith (2020) | p. 45 | for an example |{zu(SMITH)}}}.", False)]),
    ("page-range", [(f"Range {{ | Smith (2020) | pp. 33-35 | |{zu(SMITH)}}}.", False)]),
    ("chapter", [(f"Chapter {{ | Smith (2020) | ch. 3 | |{zu(SMITH)}}}.", False)]),
    ("suppress-author", [(f"Smith {{ | -Smith (2020) | | |{zu(SMITH)}}} says.", False)]),
    ("mixed-user-group", [(f"Mixed {{ | Smith (2020) | | |{zu(SMITH)}}}{{ | Doe (2018) | | |{zg(DOE)}}}.", False)]),
    ("group-only", [(f"Group {{ | Doe (2018) | | |{zg(DOE)}}}.", False)]),
    ("random-text", [(f"Random {{ | whatever text & \"quotes\" | | |{zu(JONES)}}}.", False)]),
    ("stray-brace-before", [("Stray {brace} and { open. ", False), (f"Then {{ | Smith | | |{zu(SMITH)}}}.", False)]),
    ("split-formatting", [("Split { | Smith, ", False), ("A Great Paper", True), (f" (2020) | p. 7 | |{zu(SMITH)}}}.", False)]),
    ("no-citekey-item", [(f"Brown {{ | Brown (2018) | | |{zu(BROWN)}}}.", False)]),
    ("missing-item", [(f"Missing {{ | Nobody (1900) | | |{zu('E2EMSSNG')}}}.", False)]),
]

PANDOC_CASES = [
    ("single", [("Single [@smith2020].", False)]),
    ("group", [("Group [see @smith2020, p. 4; -@jones2019, ch. 2].", False)]),
    ("braced-range", [("Braced [@smith2020, {pp. 33-35}].", False)]),
    ("plain-range", [("Plain [@smith2020, pp. 33-35].", False)]),
    ("forced-locator", [("Forced [@smith2020{ii, A-D}] and [@smith2020, pp. {iv, vi-xi}].", False)]),
    ("split-runs", [("Split [@smith2020, {", False), ("33", True), ("-35}].", False)]),
    ("author-in-text", [("Inline @smith2020 [p. 33] says.", False)]),
    ("group-library-key", [("Group lib [@doe2018].", False)]),
    ("unknown-key", [("Unknown [@nosuchkey2000].", False)]),
]


def doc_data():
    sid = "".join(random.choice(string.ascii_letters + string.digits) for _ in range(8))
    return (f'<data data-version="3" zotero-version="11.0"><session id="{sid}"/>'
            '<style id="http://www.zotero.org/styles/apa" locale="en-US" hasBibliography="1" '
            'bibliographyStyleHasBeenSet="0"/><prefs><pref name="fieldType" value="{ft}"/>'
            '<pref name="automaticJournalAbbreviations" value="false"/></prefs></data>')


def chunks(s, n=255):
    return [s[i:i + n] for i in range(0, len(s), n)]


# ------------------------------------------------------------------ DOCX

W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"


def docx_para(label, runs):
    out = f'<w:p><w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">[{escape(label)}] </w:t></w:r>'
    for text, italic in runs:
        rpr = "<w:rPr><w:i/></w:rPr>" if italic else ""
        out += f'<w:r>{rpr}<w:t xml:space="preserve">{escape(text)}</w:t></w:r>'
    return out + "</w:p>"


def write_docx(path, title, cases):
    body = docx_para("title", [(title, False)]) + "".join(docx_para(l, r) for l, r in cases)
    document = (f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="{W_NS}">'
                f'<w:body>{body}<w:sectPr/></w:body></w:document>')
    props = "".join(
        f'<property fmtid="{{D5CDD505-2E9C-101B-9397-08002B2CF9AE}}" pid="{i + 2}" name="ZOTERO_PREF_{i + 1}">'
        f'<vt:lpwstr>{escape(c)}</vt:lpwstr></property>'
        for i, c in enumerate(chunks(doc_data().replace("{ft}", "Field"))))
    custom = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
              '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" '
              f'xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">{props}</Properties>')
    ct = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
          '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
          '<Default Extension="xml" ContentType="application/xml"/>'
          '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
          '<Override PartName="/docProps/custom.xml" ContentType="application/vnd.openxmlformats-officedocument.custom-properties+xml"/>'
          '</Types>')
    rels = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
            '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties" Target="docProps/custom.xml"/>'
            '</Relationships>')
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", ct)
        z.writestr("_rels/.rels", rels)
        z.writestr("word/document.xml", document)
        z.writestr("docProps/custom.xml", custom)


# ------------------------------------------------------------------ ODT

def odt_para(label, runs):
    out = f'<text:p><text:span text:style-name="B">[{escape(label)}] </text:span>'
    for text, italic in runs:
        t = escape(text)
        out += f'<text:span text:style-name="I">{t}</text:span>' if italic else t
    return out + "</text:p>"


def write_odt(path, title, cases):
    ns = ('xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" '
          'xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" '
          'xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" '
          'xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" '
          'xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0"')
    body = odt_para("title", [(title, False)]) + "".join(odt_para(l, r) for l, r in cases)
    content = (f'<?xml version="1.0" encoding="UTF-8"?><office:document-content {ns} office:version="1.3">'
               '<office:automatic-styles>'
               '<style:style style:name="B" style:family="text"><style:text-properties fo:font-weight="bold"/></style:style>'
               '<style:style style:name="I" style:family="text"><style:text-properties fo:font-style="italic"/></style:style>'
               f'</office:automatic-styles><office:body><office:text>{body}</office:text></office:body></office:document-content>')
    prefs = "".join(f'<meta:user-defined meta:name="ZOTERO_PREF_{i + 1}">{escape(c)}</meta:user-defined>'
                    for i, c in enumerate(chunks(doc_data().replace("{ft}", "ReferenceMark"))))
    meta = (f'<?xml version="1.0" encoding="UTF-8"?><office:document-meta {ns} office:version="1.3">'
            f'<office:meta>{prefs}</office:meta></office:document-meta>')
    manifest = ('<?xml version="1.0" encoding="UTF-8"?>'
                '<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3">'
                '<manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/>'
                '<manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>'
                '<manifest:file-entry manifest:full-path="meta.xml" manifest:media-type="text/xml"/>'
                '</manifest:manifest>')
    with zipfile.ZipFile(path, "w") as z:
        z.writestr(zipfile.ZipInfo("mimetype"), "application/vnd.oasis.opendocument.text")  # stored, first
        z.writestr("content.xml", content, zipfile.ZIP_DEFLATED)
        z.writestr("meta.xml", meta, zipfile.ZIP_DEFLATED)
        z.writestr("META-INF/manifest.xml", manifest, zipfile.ZIP_DEFLATED)


def add_odt_prefs(path):
    """Insert ZOTERO_PREF_n into an existing .odt's meta.xml (the ODF converter strips
    them, and without them a Zotero refresh opens the document-preferences dialog)."""
    import re
    with zipfile.ZipFile(path) as z:
        entries = [(i, z.read(i.filename)) for i in z.infolist()]
    prefs = "".join(f'<meta:user-defined meta:name="ZOTERO_PREF_{i + 1}">{escape(c)}</meta:user-defined>'
                    for i, c in enumerate(chunks(doc_data().replace("{ft}", "ReferenceMark"))))
    tmp = path + ".tmp"
    with zipfile.ZipFile(tmp, "w") as z:
        for info, data in entries:
            if info.filename == "meta.xml":
                s = re.sub(r'<meta:user-defined meta:name="ZOTERO_PREF_\d+">[^<]*</meta:user-defined>', "", data.decode("utf-8"))
                s = s.replace("<office:meta/>", "<office:meta></office:meta>").replace("</office:meta>", prefs + "</office:meta>", 1)
                data = s.encode("utf-8")
            z.writestr(info, data, zipfile.ZIP_STORED if info.filename == "mimetype" else zipfile.ZIP_DEFLATED)
    os.replace(tmp, path)


if __name__ == "__main__":
    if len(sys.argv) > 2 and sys.argv[1] == "add-odt-prefs":
        for p in sys.argv[2:]:
            add_odt_prefs(p)
            print("added Zotero document prefs to", p)
        sys.exit(0)
    here = os.path.dirname(os.path.abspath(__file__))
    out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(here, "..", "..", "testDocuments", "e2e")
    os.makedirs(out, exist_ok=True)
    for name, title, cases in [("markers", "Scannable Cite markers", MARKER_CASES),
                               ("pandoc", "Pandoc citations", PANDOC_CASES)]:
        for ext, writer in [("docx", write_docx), ("odt", write_odt)]:
            p = os.path.normpath(os.path.join(out, f"{name}.{ext}"))
            writer(p, title, cases)
            print(p)
