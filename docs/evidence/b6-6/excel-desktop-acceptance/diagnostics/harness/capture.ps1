param([Parameter(Mandatory=$true)][string]$Label)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type @'
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class CaptureApi {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdcBlt, uint nFlags);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  public class WinInfo {
    public IntPtr Hwnd;
    public uint Pid;
    public string ClassName;
    public string Title;
    public bool Visible;
    public RECT Rect;
  }
  public static List<WinInfo> GetWindows(uint targetPid) {
    var list = new List<WinInfo>();
    EnumWindows((h,l) => {
      uint pid; GetWindowThreadProcessId(h, out pid);
      if (pid == targetPid) {
        var t = new StringBuilder(1024); GetWindowText(h, t, 1024);
        var c = new StringBuilder(256); GetClassName(h, c, 256);
        RECT r; GetWindowRect(h, out r);
        list.Add(new WinInfo { Hwnd = h, Pid = pid, ClassName = c.ToString(), Title = t.ToString(), Visible = IsWindowVisible(h), Rect = r });
      }
      return true;
    }, IntPtr.Zero);
    return list;
  }
  public static bool BringToFront(IntPtr hwnd) {
    keybd_event(0x12, 0, 0, UIntPtr.Zero);
    keybd_event(0x12, 0, 2, UIntPtr.Zero);
    ShowWindow(hwnd, 3);
    uint fgPid;
    uint fgThread = GetWindowThreadProcessId(GetForegroundWindow(), out fgPid);
    uint curThread = GetCurrentThreadId();
    AttachThreadInput(curThread, fgThread, true);
    BringWindowToTop(hwnd);
    SetForegroundWindow(hwnd);
    AttachThreadInput(curThread, fgThread, false);
    return GetForegroundWindow() == hwnd;
  }
  public static bool CaptureWindow(IntPtr hwnd, string path) {
    RECT r;
    if (!GetWindowRect(hwnd, out r)) return false;
    int w = Math.Max(1, r.Right - r.Left);
    int h = Math.Max(1, r.Bottom - r.Top);
    using (var bmp = new System.Drawing.Bitmap(w, h)) {
      using (var g = System.Drawing.Graphics.FromImage(bmp)) {
        IntPtr hdc = g.GetHdc();
        bool ok = PrintWindow(hwnd, hdc, 2);
        g.ReleaseHdc(hdc);
        if (!ok) {
          g.CopyFromScreen(r.Left, r.Top, 0, 0, new System.Drawing.Size(w, h));
        }
      }
      bmp.Save(path, System.Drawing.Imaging.ImageFormat.Png);
    }
    return true;
  }
}
'@ -ReferencedAssemblies System.Drawing

$root = 'C:\Users\great\Music\BUGPILOT-2\B66-EXCEL-MAINLINE-20261222'
$shotDir = Join-Path $root 'evidence\screenshots'
New-Item -ItemType Directory -Force -Path $shotDir | Out-Null
$excelProcs = @(Get-Process EXCEL -ErrorAction SilentlyContinue)
$lines = @()
$lines += "Label=$Label"
$lines += "TimestampUtc=$([DateTime]::UtcNow.ToString('o'))"
$lines += "ExcelProcesses=$($excelProcs.Count)"
foreach ($p in $excelProcs) {
  $lines += "ExcelPid=$($p.Id) MainWindowTitle=$($p.MainWindowTitle) MainWindowHandle=$($p.MainWindowHandle)"
  $wins = [CaptureApi]::GetWindows([uint32]$p.Id)
  $vis = @($wins | Where-Object { $_.Visible })
  foreach ($w in $vis) {
    $lines += ("Window Hwnd={0} Class={1} Title={2} Rect={3},{4},{5},{6}" -f $w.Hwnd,$w.ClassName,$w.Title,$w.Rect.Left,$w.Rect.Top,$w.Rect.Right,$w.Rect.Bottom)
  }
  $main = $vis | Where-Object { $_.ClassName -eq 'XLMAIN' -and $_.Title -ne '' } | Select-Object -First 1
  if (-not $main) { $main = $vis | Where-Object { $_.ClassName -eq 'XLMAIN' } | Select-Object -First 1 }
  if ($main) {
    $frontOk = [CaptureApi]::BringToFront($main.Hwnd)
    $lines += "BringToFront=$frontOk Foreground=$([CaptureApi]::GetForegroundWindow()) MainHwnd=$($main.Hwnd)"
    Start-Sleep -Milliseconds 700
    $mainShot = Join-Path $shotDir ("{0}-excel-main.png" -f $Label)
    $ok = [CaptureApi]::CaptureWindow($main.Hwnd, $mainShot)
    $lines += "MainCapture=$ok Path=$mainShot"
  }
  $idx = 0
  foreach ($w in $vis) {
    if ($w.Hwnd -eq $main.Hwnd) { continue }
    $idx++
    $safeClass = ($w.ClassName -replace '[^A-Za-z0-9_.-]','_')
    $outPath = Join-Path $shotDir ("{0}-win-{1}-{2}.png" -f $Label,$idx,$safeClass)
    $ok = [CaptureApi]::CaptureWindow($w.Hwnd, $outPath)
    $lines += "OtherCapture=$ok Path=$outPath Title=$($w.Title) Class=$($w.ClassName)"
  }
}
$bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$screenPath = Join-Path $shotDir ("{0}-screen.png" -f $Label)
$bmp = New-Object System.Drawing.Bitmap $bounds.Width,$bounds.Height
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($bounds.Location,[System.Drawing.Point]::Empty,$bounds.Size)
$bmp.Save($screenPath,[System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
$lines += "ScreenCapture=$screenPath"
$lines += "ForegroundAtEnd=$([CaptureApi]::GetForegroundWindow())"
$metaPath = Join-Path $shotDir ("{0}-windows.txt" -f $Label)
$lines | Set-Content -LiteralPath $metaPath -Encoding UTF8
$lines
