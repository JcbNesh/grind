# Moves or closes the small Codeforces window, found by the one-time title the
# Grind helper gives it. Chrome does not let a page close or resize such a window.
#
# "corner" is started before Chrome and says "ready". A new window carries $First
# as its title for some 15 ms while it is still hidden; caught then, it is small
# from the first moment you see it. That is too quick for a PowerShell loop, so
# the waiting is done in C#.
param([string]$Title, [string]$Action, [string]$First)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;
public static class GrindWin {
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindow(string cls, string title);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int height, uint flags);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr h);
  [StructLayout(LayoutKind.Sequential)] struct Rect { public int L, T, R, B; }
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out Rect r);
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
  [StructLayout(LayoutKind.Sequential)] struct Placement { public int Size, Flags, Show, MinX, MinY, MaxX, MaxY; public Rect Normal; }
  [DllImport("user32.dll")] static extern bool SetWindowPlacement(IntPtr h, ref Placement p);
  [DllImport("winmm.dll")] static extern uint timeBeginPeriod(uint ms);

  static IntPtr Find(string title) {
    return string.IsNullOrEmpty(title) ? IntPtr.Zero : FindWindow("Chrome_WidgetWin_1", title);
  }
  public static IntPtr Wait(string title, string first, int ms) {
    timeBeginPeriod(1);
    for (var w = Stopwatch.StartNew(); ; Thread.Sleep(1)) {
      var h = Find(first);
      if (h == IntPtr.Zero) h = Find(title);
      if (h != IntPtr.Zero || w.ElapsedMilliseconds > ms) return h;
    }
  }
  public static void Close(IntPtr h) { PostMessage(h, 0x10, IntPtr.Zero, IntPtr.Zero); }

  // Bottom right corner of the work area (left, top, right, bottom), kept there
  // for a moment: Chrome may put its own size back while it shows the window.
  // 0x10: do not take the focus. Always on top (-1), because Cloudflare's check
  // does not run in a window that is covered; a window left for you is then
  // released (-2), so it can go behind others again.
  public static void Place(IntPtr h, int left, int top, int right, int bottom, int width, int height, int keep, bool release) {
    double k = Math.Max(96, GetDpiForWindow(h)) / 96.0;
    int w = Math.Min(right - left, (int)(width * k)), t = Math.Min(bottom - top, (int)(height * k)), m = (int)(16 * k);
    int x = Math.Max(left, right - w - m), y = Math.Max(top, bottom - t - m);
    var clock = Stopwatch.StartNew();
    do {
      Rect r;
      if (!GetWindowRect(h, out r)) return;
      // With a maximized Chrome this window starts maximized too, and then
      // keeps its size whatever it is told. 4: restore, without the focus.
      if (IsZoomed(h)) {
        var p = new Placement { Show = 4, Normal = new Rect { L = x, T = y, R = x + w, B = y + t } };
        p.Size = Marshal.SizeOf(p);
        SetWindowPlacement(h, ref p);
      }
      if (r.L != x || r.T != y || r.R - r.L != w || r.B - r.T != t) SetWindowPos(h, (IntPtr)(-1), x, y, w, t, 0x10);
      Thread.Sleep(1);
    } while (clock.ElapsedMilliseconds < keep);
    SetWindowPos(h, (IntPtr)(-1), x, y, w, t, 0x10);
    if (release) SetWindowPos(h, (IntPtr)(-2), x, y, w, t, 0x10);
  }
}
'@
[void][GrindWin]::SetProcessDPIAware()
$a = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
# Once for nothing, so the first real call does not lose time on loading.
[GrindWin]::Place([IntPtr]::Zero, 0, 0, 9, 9, 1, 1, 0, $false)
$corner = $Action -eq 'corner'
if ($corner) { [Console]::Out.WriteLine('ready') }
$h = [GrindWin]::Wait($Title, $First, $(if ($corner) { 20000 } else { 1000 }))
if ($h -eq [IntPtr]::Zero) { 'not found'; exit 0 }
if ($Action -eq 'close') { [GrindWin]::Close($h) }
elseif ($corner) { [GrindWin]::Place($h, $a.Left, $a.Top, $a.Right, $a.Bottom, 300, 260, 1500, $false) }
else { [GrindWin]::Place($h, $a.Left, $a.Top, $a.Right, $a.Bottom, 900, 800, 0, $true) }
$Action
