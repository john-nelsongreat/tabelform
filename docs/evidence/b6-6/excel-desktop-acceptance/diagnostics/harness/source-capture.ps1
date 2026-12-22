param(
  [Parameter(Mandatory=$true)][string]$Label,
  [Parameter(Mandatory=$true)][string]$TitleLike,
  [string]$Keys = '^{PGUP}',
  [switch]$SkipKeys
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type @'
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class SrcApi {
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
  public static bool BringToFront(IntPtr hwnd) {
    keybd_event(0x12, 0, 0, UIntPtr.Zero); keybd_event(0x12, 0, 2, UIntPtr.Zero);
    ShowWindow(hwnd, 3);
    uint fgPid; uint fgThread = GetWindowThreadProcessId(GetForegroundWindow(), out fgPid); uint curThread = GetCurrentThreadId();
    AttachThreadInput(curThread, fgThread, true); BringWindowToTop(hwnd); SetForegroundWindow(hwnd); AttachThreadInput(curThread, fgThread, false);
    return GetForegroundWindow() == hwnd;
  }
  public static bool CaptureWindow(IntPtr hwnd, string path) {
    RECT r; if (!GetWindowRect(hwnd, out r)) return false;
    int w = Math.Max(1, r.Right - r.Left); int h = Math.Max(1, r.Bottom - r.Top);
    using (var bmp = new System.Drawing.Bitmap(w, h)) {
      using (var g = System.Drawing.Graphics.FromImage(bmp)) {
        IntPtr hdc = g.GetHdc(); bool ok = PrintWindow(hwnd, hdc, 2); g.ReleaseHdc(hdc);
        if (!ok) g.CopyFromScreen(r.Left, r.Top, 0, 0, new System.Drawing.Size(w, h));
      }
      bmp.Save(path, System.Drawing.Imaging.ImageFormat.Png);
    }
    return true;
  }
  public static string[] ListVisible(uint targetPid) {
    var lines = new List<string>();
    EnumWindows((h,l) => {
      uint pid; GetWindowThreadProcessId(h, out pid);
      if (pid == targetPid && IsWindowVisible(h)) {
        var t = new StringBuilder(1024); GetWindowText(h, t, 1024);
        var c = new StringBuilder(256); GetClassName(h, c, 256);
        lines.Add(h + "|" + c + "|" + t);
      }
      return true;
    }, IntPtr.Zero);
    return lines.ToArray();
  }
}
'@ -ReferencedAssemblies System.Drawing

$root = 'C:\Users\great\Music\BUGPILOT-2\B66-EXCEL-MAINLINE-20261222'
$shotDir = Join-Path $root 'evidence\screenshots'
$excel = Get-Process EXCEL -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $excel) { throw 'No Excel process' }
$match = $null
foreach ($line in [SrcApi]::ListVisible([uint32]$excel.Id)) {
  $parts = $line.Split('|', 3)
  if ($parts[1] -eq 'XLMAIN' -and $parts[2] -like $TitleLike) { $match = $parts; break }
}
if (-not $match) { throw "No XLMAIN window matching $TitleLike" }
$hwnd = [IntPtr][int64]$match[0]
"Matched=$($match[2]) Hwnd=$hwnd"
$ok = [SrcApi]::BringToFront($hwnd)
"BringToFront=$ok Foreground=$([SrcApi]::GetForegroundWindow())"
Start-Sleep -Milliseconds 500
if (-not $SkipKeys -and $Keys) { [System.Windows.Forms.SendKeys]::SendWait($Keys); Start-Sleep -Milliseconds 900 }
$out = Join-Path $shotDir ("{0}-source-target.png" -f $Label)
$cap = [SrcApi]::CaptureWindow($hwnd, $out)
"Captured=$cap Path=$out"
$bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$screenPath = Join-Path $shotDir ("{0}-source-target-screen.png" -f $Label)
$bmp = New-Object System.Drawing.Bitmap $bounds.Width,$bounds.Height
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($bounds.Location,[System.Drawing.Point]::Empty,$bounds.Size)
$bmp.Save($screenPath,[System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
"Screen=$screenPath"
