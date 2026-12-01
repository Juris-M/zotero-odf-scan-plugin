# Word automation for the ODF Scan end-to-end tests (Windows PowerShell 5.1).
#
#   word.ps1 open  <doc.docx>   Start a dedicated, visible Word instance and open the document.
#                               Leaves it open so Zotero can refresh it (E2E.wordRefresh(path)).
#   word.ps1 close <doc.docx>   Save the open document, export <doc>.pdf next to it, close it, and
#                               quit Word if this script started it and nothing else is open there.
#
# Never touches other Word windows: documents are looked up by full path.
param(
    [Parameter(Mandatory = $true)][ValidateSet("open", "close")][string]$Action,
    [Parameter(Mandatory = $true)][string]$Path
)
$ErrorActionPreference = "Stop"
$Path = (Resolve-Path $Path).Path

function Release($o) { if ($o) { [void][Runtime.InteropServices.Marshal]::ReleaseComObject($o) } }

if ($Action -eq "open") {
    $w = New-Object -ComObject Word.Application
    $w.Visible = $true
    $w.DisplayAlerts = 0          # wdAlertsNone
    $d = $w.Documents.Open($Path, $false, $false, $false)
    $d.Activate()
    $wordPid = (Get-Process WINWORD | Sort-Object StartTime -Descending | Select-Object -First 1).Id
    Write-Output "opened $Path (Word pid $wordPid, fields: $($d.Fields.Count))"
    Release $d; Release $w
}
else {
    $d = [Runtime.InteropServices.Marshal]::BindToMoniker($Path)
    $w = $d.Application
    $d.Save()
    $pdf = [IO.Path]::ChangeExtension($Path, ".pdf")
    $d.ExportAsFixedFormat($pdf, 17)   # wdExportFormatPDF
    $fields = @(); foreach ($f in $d.Fields) { $fields += $f.Result.Text }
    $d.Close([ref]0)
    Write-Output "saved $Path, exported $pdf"
    $fields | ForEach-Object { Write-Output "  field: $_" }
    Release $d
    $left = $w.Documents.Count
    if ($left -eq 0) {
        $w.Quit([ref]0)
        Write-Output "quit Word"
    } else {
        Write-Output "Word left running ($left other document(s) open)"
    }
    Release $w
    [GC]::Collect(); [GC]::WaitForPendingFinalizers()
}
