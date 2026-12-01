"""Refresh an .odt with the Zotero LibreOffice plugin, save it and export a PDF.

Run with LibreOffice's bundled Python (it has the `uno` module):

    "C:\\Program Files\\LibreOffice\\program\\python.exe" test/e2e/lo_refresh.py DOC.odt

Uses a dedicated LibreOffice profile (%TEMP%\\odfscan-e2e-lo-profile) so the user's own
LibreOffice is never touched. One-time setup of that profile:

    unopkg.com add -s "-env:UserInstallation=file:///C:/Users/<you>/AppData/Local/Temp/odfscan-e2e-lo-profile" \\
        "C:\\Program Files\\Zotero\\integration\\libreoffice\\Zotero_LibreOffice_Integration.oxt"

Zotero (Develop profile) must be running. To record Zotero alerts instead of having
them pop up, call E2E.captureBegin() before and E2E.captureEnd() after this script.
"""
import os
import subprocess
import sys
import time

import uno
from com.sun.star.beans import PropertyValue

SOFFICE = r"C:\Program Files\LibreOffice\program\soffice.exe"
PROFILE = os.path.join(os.environ["TEMP"], "odfscan-e2e-lo-profile")
PIPE = "odfscane2e"
REFRESH = "service:org.zotero.integration.ooo.ZoteroOpenOfficeIntegration?refresh"


def prop(name, value):
    p = PropertyValue()
    p.Name, p.Value = name, value
    return p


def connect(timeout=60):
    local = uno.getComponentContext()
    resolver = local.ServiceManager.createInstanceWithContext("com.sun.star.bridge.UnoUrlResolver", local)
    t0 = time.time()
    while True:
        try:
            return resolver.resolve(f"uno:pipe,name={PIPE};urp;StarOffice.ComponentContext")
        except Exception:
            if time.time() - t0 > timeout:
                raise
            time.sleep(0.5)


def marks_text(doc):
    """Text of every Zotero reference mark, in document order."""
    marks = doc.getReferenceMarks()
    out = []
    for name in marks.getElementNames():
        if "ZOTERO_ITEM" in name:
            out.append(marks.getByName(name).getAnchor().getString())
    return out


def main(path):
    path = os.path.abspath(path)
    proc = subprocess.Popen([SOFFICE, "-env:UserInstallation=" + uno.systemPathToFileUrl(PROFILE),
                             f"--accept=pipe,name={PIPE};urp;", "--norestore", "--nologo", "--nodefault"])
    try:
        ctx = connect()
        desktop = ctx.ServiceManager.createInstanceWithContext("com.sun.star.frame.Desktop", ctx)
        url = uno.systemPathToFileUrl(path)
        doc = desktop.loadComponentFromURL(url, "_blank", 0, (prop("Hidden", False),))
        before = marks_text(doc)
        print("before:", before)

        frame = doc.getCurrentController().getFrame()
        dispatcher = ctx.ServiceManager.createInstanceWithContext("com.sun.star.frame.DispatchHelper", ctx)
        res = dispatcher.executeDispatch(frame, REFRESH, "", 0, ())
        print("dispatch result:", getattr(res, "State", None), getattr(res, "Result", res))

        # The refresh runs asynchronously (LO plugin <-> Zotero); wait until the
        # citation texts stop changing
        last, stable, t0 = None, 0, time.time()
        while time.time() - t0 < 90:
            time.sleep(1)
            cur = marks_text(doc)
            stable = stable + 1 if cur == last and cur != before else 0
            last = cur
            if stable >= 3:
                break
        print("after:", last)

        doc.store()
        pdf = os.path.splitext(path)[0] + ".pdf"
        doc.storeToURL(uno.systemPathToFileUrl(pdf), (prop("FilterName", "writer_pdf_Export"),))
        print("saved", path, "exported", pdf)
        doc.close(True)
        try:
            desktop.terminate()
        except Exception:
            pass
    finally:
        try:
            proc.wait(timeout=30)
        except subprocess.TimeoutExpired:
            proc.kill()


if __name__ == "__main__":
    main(sys.argv[1])
