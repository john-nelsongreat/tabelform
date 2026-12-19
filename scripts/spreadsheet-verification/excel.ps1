param(
  [Parameter(Mandatory = $true)][string]$CsvPath,
  [Parameter(Mandatory = $true)][string]$OutputJson
)

# P13b: opens one generated CSV in a fresh Excel instance and writes the used range as JSON.
# The workbook is closed without saving and only EXCEL processes started by this run are
# stopped. Run with -NoProfile by analyze-excel.mjs.

$ErrorActionPreference = 'Stop'
$before = @(Get-Process EXCEL -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id)
$excel = $null
$workbook = $null
$sheet = $null

try {
  $excel = New-Object -ComObject Excel.Application
  $excel.Visible = $false
  $excel.DisplayAlerts = $false
  $excel.EnableEvents = $false
  $excel.AutomationSecurity = 3

  # Default Open arguments: CSV parsing and the system locale are left to Excel, as when a
  # person double-clicks the file in Explorer.
  $workbook = $excel.Workbooks.Open($CsvPath)
  $sheet = $workbook.Worksheets.Item(1)
  $sheet.Columns.AutoFit() | Out-Null

  $used = $sheet.UsedRange
  $rowCount = [int]$used.Rows.Count
  $columnCount = [int]$used.Columns.Count
  $cells = New-Object System.Collections.Generic.List[object]

  for ($row = 1; $row -le $rowCount; $row++) {
    for ($column = 1; $column -le $columnCount; $column++) {
      $cell = $sheet.Cells.Item($row, $column)
      $value2 = $cell.Value2
      $nativeValue = $cell.Value
      $text = ''
      try { $text = [string]$cell.Text } catch { $text = '' }
      $hasFormula = [bool]$cell.HasFormula
      $formula = ''
      if ($hasFormula) { $formula = [string]$cell.Formula }

      $value2Json = $null
      if ($null -ne $value2) {
        if ($value2 -is [string] -or $value2 -is [double] -or $value2 -is [int] -or $value2 -is [long] -or $value2 -is [decimal] -or $value2 -is [bool]) {
          $value2Json = $value2
        } else {
          $value2Json = [string]$value2
        }
      }

      $cells.Add([pscustomobject]@{
        row = $row
        column = $column
        hasFormula = $hasFormula
        formula = $formula
        text = $text
        value2 = $value2Json
        value2Type = if ($null -eq $value2) { 'null' } else { $value2.GetType().Name }
        valueType = if ($null -eq $nativeValue) { 'null' } else { $nativeValue.GetType().Name }
        numberFormat = [string]$cell.NumberFormat
      }) | Out-Null
    }
  }

  $result = [pscustomobject]@{
    version = [string]$excel.Version
    build = [string]$excel.Build
    path = $CsvPath
    usedRange = [pscustomobject]@{ rows = $rowCount; columns = $columnCount }
    cells = $cells
  }
  $result | ConvertTo-Json -Depth 6 -Compress | Set-Content -Path $OutputJson -Encoding UTF8

  $workbook.Close($false)
  $workbook = $null
  $sheet = $null
} finally {
  if ($null -ne $excel) {
    $excel.Quit()
    [System.Runtime.InteropServices.Marshal]::ReleaseComObject($excel) | Out-Null
    $excel = $null
  }
  [GC]::Collect()
  [GC]::WaitForPendingFinalizers()

  $deadline = (Get-Date).AddSeconds(10)
  do {
    Start-Sleep -Milliseconds 200
    $after = @(Get-Process EXCEL -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id)
  } while ((Get-Date) -lt $deadline -and $after.Count -gt $before.Count)

  $started = @($after | Where-Object { $before -notcontains $_ })
  foreach ($processId in $started) {
    Stop-Process -Id $processId -Force -ErrorAction SilentlyContinue
  }
}

Write-Output 'OK'
