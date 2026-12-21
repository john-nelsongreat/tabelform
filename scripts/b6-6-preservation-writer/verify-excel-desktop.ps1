param(
    [string]$PackDirectory = $PSScriptRoot,
    [string]$ResultsDirectory = (Join-Path $PSScriptRoot "results"),
    [switch]$Interactive
)

$ErrorActionPreference = "Stop"

if (-not $Interactive) {
    throw "Owner visual/recovery confirmation is required. Rerun with -Interactive; a non-interactive run cannot be accepted."
}
$PackDirectory = [System.IO.Path]::GetFullPath($PackDirectory)
$ResultsDirectory = [System.IO.Path]::GetFullPath($ResultsDirectory)
$manifestPath = Join-Path $PackDirectory "manifest.json"
if (-not (Test-Path -LiteralPath $manifestPath)) {
    throw "Desktop pack manifest not found: $manifestPath"
}
$manifest = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
if (-not $manifest.workbooks -or $manifest.workbooks.Count -eq 0) {
    throw "Desktop pack contains no workbook pairs."
}

$roundTripDirectory = Join-Path $ResultsDirectory "roundtrip"
New-Item -ItemType Directory -Force -Path $roundTripDirectory | Out-Null
$results = [System.Collections.Generic.List[object]]::new()
$excel = $null

function Get-Sha256([string]$Path) {
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

function Get-SheetSignature($Workbook) {
    $items = @()
    for ($index = 1; $index -le $Workbook.Sheets.Count; $index++) {
        $sheet = $Workbook.Sheets.Item($index)
        $items += [pscustomobject]@{
            name = [string]$sheet.Name
            visibility = [int]$sheet.Visible
        }
    }
    return ,$items
}

function Assert-WorkbookPair($Workbook, $Entry, [string]$Label, [bool]$ExpectEdited) {
    $signature = Get-SheetSignature $Workbook
    $sheetNames = @($signature | ForEach-Object { $_.name })
    if ($sheetNames -notcontains [string]$Entry.sheet) {
        throw "$Label is missing target worksheet '$($Entry.sheet)'"
    }
    $sheet = $Workbook.Worksheets.Item([string]$Entry.sheet)
    $actual = [string]$sheet.Range([string]$Entry.cell).Value2
    if ($ExpectEdited -and $actual -cne [string]$Entry.expectedValue) {
        throw "$Label target $($Entry.sheet)!$($Entry.cell) has '$actual', expected '$($Entry.expectedValue)'"
    }
    return [pscustomobject]@{
        sheetSignature = $signature
        target = "$($Entry.sheet)!$($Entry.cell)"
        targetValue = $actual
    }
}

function Open-Xlsx([string]$Path, [bool]$ReadOnly) {
    # Excel COM is more reliable with a canonical absolute path.
    $absolutePath = [System.IO.Path]::GetFullPath($Path)
    # CorruptLoad=0 is xlNormalLoad. Do not request Excel's repair or data-extraction modes.
    return $excel.Workbooks.Open(
        $absolutePath,
        0,
        $ReadOnly,
        5,
        "",
        "",
        $true,
        2,
        "",
        $false,
        $false,
        0,
        $false,
        $true,
        0
    )
}

try {
    $excel = New-Object -ComObject Excel.Application
    $excel.Visible = $true
    $excel.DisplayAlerts = $true
    $excel.AskToUpdateLinks = $false
    $excel.EnableEvents = $false
    $excel.AutomationSecurity = 3

    $environment = [pscustomobject]@{
        excelVersion = [string]$excel.Version
        excelBuild = [string]$excel.Build
        operatingSystem = [string]$excel.OperatingSystem
        computerName = [Environment]::MachineName
        userName = [Environment]::UserName
        powershellVersion = $PSVersionTable.PSVersion.ToString()
        startedAtUtc = [DateTime]::UtcNow.ToString("o")
    }

    foreach ($entry in $manifest.workbooks) {
        $sourcePath = Join-Path $PackDirectory ([string]$entry.sourceFile)
        $outputPath = Join-Path $PackDirectory ([string]$entry.outputFile)
        $roundTripPath = Join-Path $roundTripDirectory ("{0}.excel-roundtrip.xlsx" -f $entry.id)
        $sourceWorkbook = $null
        $outputWorkbook = $null
        $roundTripWorkbook = $null
        $record = [ordered]@{
            id = [string]$entry.id
            status = "failed"
            sourceSha256Before = $null
            outputSha256Before = $null
            sourceSha256After = $null
            outputSha256After = $null
            roundTripSha256 = $null
            sourceCheck = $null
            outputCheck = $null
            roundTripCheck = $null
            ownerVisualReview = "not-requested"
            error = $null
            errorType = $null
            errorHResult = $null
        }

        try {
            if (-not (Test-Path -LiteralPath $sourcePath) -or -not (Test-Path -LiteralPath $outputPath)) {
                throw "Source or output file is missing from the pack."
            }
            $record.sourceSha256Before = Get-Sha256 $sourcePath
            $record.outputSha256Before = Get-Sha256 $outputPath
            if ($record.sourceSha256Before -ne [string]$entry.sourceSha256) {
                throw "Pinned source SHA-256 does not match the pack manifest."
            }
            if ($record.outputSha256Before -ne [string]$entry.outputSha256) {
                throw "Writer output SHA-256 does not match the pack manifest."
            }

            $sourceWorkbook = Open-Xlsx $sourcePath $true
            $outputWorkbook = Open-Xlsx $outputPath $false
            $sourceCheck = Assert-WorkbookPair $sourceWorkbook $entry "Source workbook" $false
            $outputCheck = Assert-WorkbookPair $outputWorkbook $entry "Writer output" $true
            if ((ConvertTo-Json -InputObject $sourceCheck.sheetSignature -Compress -Depth 5) -cne
                (ConvertTo-Json -InputObject $outputCheck.sheetSignature -Compress -Depth 5)) {
                throw "Worksheet names/order/visibility differ between source and writer output."
            }
            $record.sourceCheck = $sourceCheck
            $record.outputCheck = $outputCheck

            $outputWorkbook.Activate()
            $targetSheetInfo = @($outputCheck.sheetSignature | Where-Object { $_.name -ceq [string]$entry.sheet })[0]
            if ($targetSheetInfo.visibility -eq -1) {
                $outputWorkbook.Worksheets.Item([string]$entry.sheet).Activate()
                $outputWorkbook.Worksheets.Item([string]$entry.sheet).Range([string]$entry.cell).Select()
            }
            else {
                Write-Host ("Target worksheet {0} is hidden (visibility={1}); it will not be forcibly unhidden." -f $entry.sheet, $targetSheetInfo.visibility)
            }
            if ($Interactive) {
                $answer = Read-Host "Review $($entry.id) in Excel. Confirm no repair/recovery warning and no unexpected visual change? Enter Y to accept"
                if ($answer -notmatch "^(Y|YES)$") {
                    throw "Owner did not accept the visual/recovery review for this workbook."
                }
                $record.ownerVisualReview = "accepted"
            }

            if (Test-Path -LiteralPath $roundTripPath) {
                Remove-Item -LiteralPath $roundTripPath -Force
            }
            $outputWorkbook.SaveCopyAs($roundTripPath)
            $outputWorkbook.Close($false)
            $outputWorkbook = $null
            $sourceWorkbook.Close($false)
            $sourceWorkbook = $null

            $roundTripWorkbook = Open-Xlsx $roundTripPath $true
            $roundTripCheck = Assert-WorkbookPair $roundTripWorkbook $entry "Excel round-trip copy" $true
            if ((ConvertTo-Json -InputObject $outputCheck.sheetSignature -Compress -Depth 5) -cne
                (ConvertTo-Json -InputObject $roundTripCheck.sheetSignature -Compress -Depth 5)) {
                throw "Worksheet names/order/visibility changed after Excel save/reopen."
            }
            $record.roundTripCheck = $roundTripCheck
            $record.roundTripSha256 = Get-Sha256 $roundTripPath
            $roundTripWorkbook.Close($false)
            $roundTripWorkbook = $null

            $record.sourceSha256After = Get-Sha256 $sourcePath
            $record.outputSha256After = Get-Sha256 $outputPath
            if ($record.sourceSha256After -ne $record.sourceSha256Before) {
                throw "Source workbook was modified during desktop verification."
            }
            if ($record.outputSha256After -ne $record.outputSha256Before) {
                throw "Supplied writer output was modified during desktop verification."
            }
            $record.status = "passed"
        }
        catch {
            $record.error = $_.Exception.Message
            $record.errorType = $_.Exception.GetType().FullName
            $record.errorHResult = ("0x{0:X8}" -f ($_.Exception.HResult -band 0xffffffff))
            $record.status = "failed"
        }
        finally {
            if ($roundTripWorkbook -ne $null) { $roundTripWorkbook.Close($false) }
            if ($outputWorkbook -ne $null) { $outputWorkbook.Close($false) }
            if ($sourceWorkbook -ne $null) { $sourceWorkbook.Close($false) }
        }
        $results.Add([pscustomobject]$record)
        Write-Host ("[{0}] {1}: {2}" -f $record.status.ToUpperInvariant(), $entry.id, $record.error)
    }
}
finally {
    if ($excel -ne $null) {
        $excel.DisplayAlerts = $false
        $excel.Quit()
        [void][System.Runtime.InteropServices.Marshal]::FinalReleaseComObject($excel)
        $excel = $null
    }
    [GC]::Collect()
    [GC]::WaitForPendingFinalizers()
}

$report = [pscustomobject]@{
    status = if (@($results | Where-Object { $_.status -ne "passed" }).Count -eq 0) { "pass" } else { "fail" }
    environment = $environment
    packWorkbookCount = $manifest.workbooks.Count
    passed = @($results | Where-Object { $_.status -eq "passed" }).Count
    failed = @($results | Where-Object { $_.status -ne "passed" }).Count
    results = $results
    note = "Microsoft Excel desktop open/save-copy/reopen evidence. Original source and supplied writer output hashes must remain unchanged. This does not enable production write-back."
}
$reportPath = Join-Path $ResultsDirectory "excel-desktop-report.json"
$report | ConvertTo-Json -Depth 12 | Set-Content -LiteralPath $reportPath -Encoding UTF8
Write-Host "Excel desktop report: $reportPath"
if ($report.status -ne "pass") { exit 1 }
