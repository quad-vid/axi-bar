// axi-appbar.exe: re-sends the AppBar reservation (ABM_QUERYPOS + ABM_SETPOS) for the sidebar window
// and checks that the monitor work area really shrank.
//
// `axi.ps1 sync` compiles it once into bin\axi-appbar.exe (Add-Type -OutputType ConsoleApplication) and
// allows it for the sidebar widget. Measured on Windows: ~30 ms per call, against ~0.6 s for PowerShell
// plus Add-Type on every open (core/overlays/reserve-script.ts, kept as the fallback).
//
// Usage:  axi-appbar.exe reserve <packId>
// Output: "L,T,R,B" of the reserved strip (physical px) on stdout.
// Exit:   0 ok · 2 usage · 3 window not found · 4 GetWindowRect failed · 5 ABM_SETPOS failed ·
//         6 the work area did not shrink (the reservation did not take effect).
//
// C# 5 only: Windows PowerShell 5.1 compiles it with the .NET Framework CodeDom compiler.
using System;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Threading;

public static class AxiAppBar
{
    const uint ABM_QUERYPOS = 2;
    const uint ABM_SETPOS = 3;
    const uint ABE_RIGHT = 2;
    const uint MONITOR_DEFAULTTONEAREST = 2;
    static readonly IntPtr PerMonitorAwareV2 = new IntPtr(-4);

    [StructLayout(LayoutKind.Sequential)]
    struct Rect { public int L, T, R, B; }

    [StructLayout(LayoutKind.Sequential)]
    struct AppBarData { public int cb; public IntPtr h; public uint msg; public uint edge; public Rect rc; public IntPtr lp; }

    [StructLayout(LayoutKind.Sequential)]
    struct MonitorInfo { public int cb; public Rect monitor; public Rect work; public uint flags; }

    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindow(string c, string t);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out Rect r);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h, uint flags);
    [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr m, ref MonitorInfo info);
    [DllImport("shell32.dll")] static extern IntPtr SHAppBarMessage(uint m, ref AppBarData d);

    public static int Main(string[] args)
    {
        if (args.Length != 2 || args[0] != "reserve" || !Regex.IsMatch(args[1], "^[A-Za-z0-9._-]{1,64}$"))
        {
            Console.Error.WriteLine("usage: axi-appbar reserve <packId>");
            return 2;
        }
        SetThreadDpiAwarenessContext(PerMonitorAwareV2);
        IntPtr h = FindWindow("Tauri Window", "Zebar - " + args[1] + " / sidebar");
        if (h == IntPtr.Zero)
        {
            Console.Error.WriteLine("window not found");
            return 3;
        }
        Rect window;
        if (!GetWindowRect(h, out window)) return 4;

        AppBarData data = new AppBarData();
        data.cb = Marshal.SizeOf(typeof(AppBarData));
        data.h = h;
        data.edge = ABE_RIGHT;
        data.rc = window;
        SHAppBarMessage(ABM_QUERYPOS, ref data);
        data.rc.L = data.rc.R - (window.R - window.L);
        if (SHAppBarMessage(ABM_SETPOS, ref data) == IntPtr.Zero) return 5;
        Console.WriteLine("{0},{1},{2},{3}", data.rc.L, data.rc.T, data.rc.R, data.rc.B);

        // The shell may apply the new work area a moment later: look for up to ~200 ms.
        IntPtr monitor = MonitorFromWindow(h, MONITOR_DEFAULTTONEAREST);
        for (int i = 0; i < 10; i++)
        {
            MonitorInfo info = new MonitorInfo();
            info.cb = Marshal.SizeOf(typeof(MonitorInfo));
            if (GetMonitorInfo(monitor, ref info) && info.work.R <= data.rc.L) return 0;
            Thread.Sleep(20);
        }
        Console.Error.WriteLine("the work area did not shrink");
        return 6;
    }
}
