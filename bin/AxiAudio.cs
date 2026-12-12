// axi-audio.exe: captures what the default playback device is playing (WASAPI loopback, shared mode) and
// prints one spectrum frame per line on stdout, for the `spectrum` provider (core/runtime/spectrum.ts).
//
// `axi.ps1 sync` compiles it once into bin\axi-audio.exe (Add-Type -OutputType ConsoleApplication) and allows
// `axi-audio.exe capture` for the module widgets. Nothing is recorded or kept: each frame is analysed in memory
// and only band levels leave the process.
//
// Usage:  axi-audio.exe capture [fps] [watch]   fps 10..120, default 60
//         watch: exit when stdin stays quiet for 8 s. The widget writes a line every 2 s, so a helper whose
//         page reloaded or crashed (Zebar keeps its children) never keeps running on its own.
// Output: {"t":<ms>,"sr":<Hz>,"r":<rms 0..255>,"p":<peak 0..255>,"s":<0|1 silent>,"b":[48 levels 0..255]}
//         48 log-spaced bands from 30 Hz to 16 kHz, -72..-6 dBFS mapped to 0..255. While nothing plays for
//         2 s the rate drops to 4 frames per second ("s":1).
// Exit:   0 stdout closed (the widget went away) · 2 usage · 3 no playback device after retries.
//
// The default device is re-read every 2 s and on AUDCLNT_E_DEVICE_INVALIDATED, so switching headphones and
// speakers keeps working. C# 5 only: Windows PowerShell 5.1 compiles it with the .NET Framework CodeDom compiler.
using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class AxiAudio
{
    const int FftSize = 2048;
    const int Bands = 48;
    const double MinHz = 30.0;
    const double MaxHz = 16000.0;
    const double FloorDb = -72.0;
    const double CeilDb = -6.0;
    const long BufferHns = 2000000; // 200 ms
    const int AUDCLNT_STREAMFLAGS_LOOPBACK = 0x00020000;
    const uint AUDCLNT_BUFFERFLAGS_SILENT = 0x2;
    const int CLSCTX_ALL = 23;
    const int eRender = 0;
    const int eConsole = 0;
    const double SilentRms = 0.0004;

    static readonly Guid IID_IAudioClient = new Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2");
    static readonly Guid IID_IAudioCaptureClient = new Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317");
    static readonly Guid FloatSubtype = new Guid("00000003-0000-0010-8000-00aa00389b71");
    static readonly Guid PcmSubtype = new Guid("00000001-0000-0010-8000-00aa00389b71");

    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
    class MMDeviceEnumeratorCom { }

    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDeviceEnumerator
    {
        [PreserveSig] int EnumAudioEndpoints(int dataFlow, int stateMask, out IntPtr devices);
        [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice endpoint);
    }

    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDevice
    {
        [PreserveSig] int Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object iface);
        [PreserveSig] int OpenPropertyStore(int access, out IntPtr store);
        [PreserveSig] int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
        [PreserveSig] int GetState(out int state);
    }

    [ComImport, Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioClient
    {
        [PreserveSig] int Initialize(int shareMode, int streamFlags, long bufferDuration, long periodicity, IntPtr format, IntPtr sessionGuid);
        [PreserveSig] int GetBufferSize(out uint frames);
        [PreserveSig] int GetStreamLatency(out long latency);
        [PreserveSig] int GetCurrentPadding(out uint padding);
        [PreserveSig] int IsFormatSupported(int shareMode, IntPtr format, out IntPtr closest);
        [PreserveSig] int GetMixFormat(out IntPtr format);
        [PreserveSig] int GetDevicePeriod(out long defaultPeriod, out long minimumPeriod);
        [PreserveSig] int Start();
        [PreserveSig] int Stop();
        [PreserveSig] int Reset();
        [PreserveSig] int SetEventHandle(IntPtr handle);
        [PreserveSig] int GetService(ref Guid iid, [MarshalAs(UnmanagedType.IUnknown)] out object service);
    }

    [ComImport, Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioCaptureClient
    {
        [PreserveSig] int GetBuffer(out IntPtr data, out uint frames, out uint flags, out ulong devicePosition, out ulong qpcPosition);
        [PreserveSig] int ReleaseBuffer(uint frames);
        [PreserveSig] int GetNextPacketSize(out uint frames);
    }

    enum SampleKind { Float32, Pcm16, Pcm24, Pcm32 }

    sealed class Capture : IDisposable
    {
        public IAudioClient Client;
        public IAudioCaptureClient Reader;
        public string DeviceId;
        public int Channels;
        public int SampleRate;
        public int BlockAlign;
        public SampleKind Kind;

        public void Dispose()
        {
            if (Client != null) { try { Client.Stop(); } catch (COMException) { } }
            if (Reader != null) Marshal.ReleaseComObject(Reader);
            if (Client != null) Marshal.ReleaseComObject(Client);
            Reader = null;
            Client = null;
        }
    }

    // Mono ring buffer of the last FftSize samples.
    static readonly float[] Ring = new float[FftSize];
    static int ringPos;
    static readonly double[] Window = new double[FftSize];
    static readonly double[] Re = new double[FftSize];
    static readonly double[] Im = new double[FftSize];
    static readonly double[] Mag = new double[FftSize / 2];
    static int[] bandLo = new int[Bands];
    static int[] bandHi = new int[Bands];
    static double peakSinceFrame;
    static Stream stdout;

    [MTAThread]
    public static int Main(string[] args)
    {
        if (args.Length < 1 || args.Length > 3 || args[0] != "capture") return Usage();
        int fps = 60;
        if (args.Length >= 2 && (!int.TryParse(args[1], NumberStyles.None, CultureInfo.InvariantCulture, out fps) || fps < 10 || fps > 120)) return Usage();
        bool watch = args.Length == 3;
        if (watch && args[2] != "watch") return Usage();

        for (int i = 0; i < FftSize; i++) Window[i] = 0.5 - 0.5 * Math.Cos(2 * Math.PI * i / (FftSize - 1));
        stdout = Console.OpenStandardOutput();

        Stopwatch clock = Stopwatch.StartNew();
        if (watch) StartWatch(clock);
        Capture capture = null;
        int failures = 0;
        double frameMs = 1000.0 / fps;
        double nextFrame = 0;
        double lastSound = 0;
        double nextDeviceCheck = 2000;
        bool silentMode = false;

        try
        {
            while (true)
            {
                double now = clock.Elapsed.TotalMilliseconds;
                if (watch && now - Interlocked.Read(ref lastPingMs) > WatchMs) return 0;
                if (capture == null)
                {
                    capture = Open();
                    if (capture == null)
                    {
                        failures++;
                        if (failures > 60) { Console.Error.WriteLine("axi-audio: no playback device"); return 3; }
                        // Keep the widget fed with silent frames while there is no device.
                        if (!Emit(now, 48000, 0, true)) return 0;
                        Thread.Sleep(1000);
                        continue;
                    }
                    failures = 0;
                    SetupBands(capture.SampleRate);
                }

                int hr = Drain(capture);
                if (hr < 0)
                {
                    Console.Error.WriteLine("axi-audio: capture lost (0x" + hr.ToString("X8") + "), reopening");
                    capture.Dispose();
                    capture = null;
                    Thread.Sleep(500);
                    continue;
                }

                if (now >= nextDeviceCheck)
                {
                    nextDeviceCheck = now + 2000;
                    string id = DefaultDeviceId();
                    if (id != null && id != capture.DeviceId)
                    {
                        capture.Dispose();
                        capture = null;
                        continue;
                    }
                }

                if (now >= nextFrame)
                {
                    double rms = Analyse();
                    if (rms > SilentRms) lastSound = now;
                    silentMode = now - lastSound > 2000;
                    if (!Emit(now, capture.SampleRate, rms, silentMode)) return 0;
                    nextFrame += silentMode ? 250 : frameMs;
                    if (nextFrame < now) nextFrame = now + (silentMode ? 250 : frameMs);
                }
                Thread.Sleep(silentMode ? 20 : 2);
            }
        }
        finally
        {
            if (capture != null) capture.Dispose();
        }
    }

    static int Usage()
    {
        Console.Error.WriteLine("usage: axi-audio.exe capture [fps 10..120] [watch]");
        return 2;
    }

    const long WatchMs = 8000;
    static long lastPingMs;

    /// Every stdin line (or byte) counts as a heartbeat; EOF stops reading and lets the timeout end the process.
    static void StartWatch(Stopwatch clock)
    {
        Thread reader = new Thread(delegate ()
        {
            Stream input = Console.OpenStandardInput();
            byte[] buffer = new byte[256];
            try
            {
                while (input.Read(buffer, 0, buffer.Length) > 0)
                    Interlocked.Exchange(ref lastPingMs, (long)clock.Elapsed.TotalMilliseconds);
            }
            catch (IOException) { }
        });
        reader.IsBackground = true;
        reader.Start();
    }

    static string DefaultDeviceId()
    {
        IMMDeviceEnumerator enumerator = null;
        IMMDevice device = null;
        try
        {
            enumerator = (IMMDeviceEnumerator)new MMDeviceEnumeratorCom();
            if (enumerator.GetDefaultAudioEndpoint(eRender, eConsole, out device) != 0 || device == null) return null;
            string id;
            return device.GetId(out id) == 0 ? id : null;
        }
        catch (COMException) { return null; }
        finally
        {
            if (device != null) Marshal.ReleaseComObject(device);
            if (enumerator != null) Marshal.ReleaseComObject(enumerator);
        }
    }

    static Capture Open()
    {
        IMMDeviceEnumerator enumerator = null;
        IMMDevice device = null;
        Capture capture = new Capture();
        IntPtr format = IntPtr.Zero;
        try
        {
            enumerator = (IMMDeviceEnumerator)new MMDeviceEnumeratorCom();
            if (enumerator.GetDefaultAudioEndpoint(eRender, eConsole, out device) != 0 || device == null) return null;
            string id;
            if (device.GetId(out id) == 0) capture.DeviceId = id;
            Guid iid = IID_IAudioClient;
            object client;
            if (device.Activate(ref iid, CLSCTX_ALL, IntPtr.Zero, out client) != 0) return null;
            capture.Client = (IAudioClient)client;
            if (capture.Client.GetMixFormat(out format) != 0) { capture.Dispose(); return null; }

            ushort tag = (ushort)Marshal.ReadInt16(format, 0);
            capture.Channels = Marshal.ReadInt16(format, 2);
            capture.SampleRate = Marshal.ReadInt32(format, 4);
            capture.BlockAlign = Marshal.ReadInt16(format, 12);
            int bits = Marshal.ReadInt16(format, 14);
            bool isFloat = tag == 3;
            if (tag == 0xFFFE)
            {
                byte[] sub = new byte[16];
                Marshal.Copy(new IntPtr(format.ToInt64() + 24), sub, 0, 16);
                Guid subtype = new Guid(sub);
                isFloat = subtype == FloatSubtype;
                if (!isFloat && subtype != PcmSubtype) { capture.Dispose(); return null; }
            }
            if (isFloat && bits == 32) capture.Kind = SampleKind.Float32;
            else if (!isFloat && bits == 16) capture.Kind = SampleKind.Pcm16;
            else if (!isFloat && bits == 24) capture.Kind = SampleKind.Pcm24;
            else if (!isFloat && bits == 32) capture.Kind = SampleKind.Pcm32;
            else { capture.Dispose(); return null; }

            if (capture.Client.Initialize(0, AUDCLNT_STREAMFLAGS_LOOPBACK, BufferHns, 0, format, IntPtr.Zero) != 0) { capture.Dispose(); return null; }
            Guid captureIid = IID_IAudioCaptureClient;
            object reader;
            if (capture.Client.GetService(ref captureIid, out reader) != 0) { capture.Dispose(); return null; }
            capture.Reader = (IAudioCaptureClient)reader;
            if (capture.Client.Start() != 0) { capture.Dispose(); return null; }
            return capture;
        }
        catch (COMException)
        {
            capture.Dispose();
            return null;
        }
        catch (InvalidCastException)
        {
            capture.Dispose();
            return null;
        }
        finally
        {
            if (format != IntPtr.Zero) Marshal.FreeCoTaskMem(format);
            if (device != null) Marshal.ReleaseComObject(device);
            if (enumerator != null) Marshal.ReleaseComObject(enumerator);
        }
    }

    /// Reads every pending packet into the ring. Returns a negative HRESULT when the device is gone.
    static int Drain(Capture c)
    {
        uint packet;
        int hr = c.Reader.GetNextPacketSize(out packet);
        if (hr < 0) return hr;
        while (packet > 0)
        {
            IntPtr data;
            uint frames;
            uint flags;
            ulong devicePosition;
            ulong qpcPosition;
            hr = c.Reader.GetBuffer(out data, out frames, out flags, out devicePosition, out qpcPosition);
            if (hr < 0) return hr;
            bool silent = (flags & AUDCLNT_BUFFERFLAGS_SILENT) != 0;
            for (int f = 0; f < frames; f++)
            {
                double sum = 0;
                if (!silent)
                {
                    long frameBase = data.ToInt64() + (long)f * c.BlockAlign;
                    for (int ch = 0; ch < c.Channels; ch++) sum += ReadSample(c, frameBase, ch);
                    sum /= c.Channels;
                }
                float s = (float)sum;
                Ring[ringPos] = s;
                ringPos = (ringPos + 1) % FftSize;
                double a = Math.Abs(sum);
                if (a > peakSinceFrame) peakSinceFrame = a;
            }
            hr = c.Reader.ReleaseBuffer(frames);
            if (hr < 0) return hr;
            hr = c.Reader.GetNextPacketSize(out packet);
            if (hr < 0) return hr;
        }
        return 0;
    }

    static double ReadSample(Capture c, long frameBase, int channel)
    {
        switch (c.Kind)
        {
            case SampleKind.Float32:
                {
                    int bits = Marshal.ReadInt32(new IntPtr(frameBase + channel * 4));
                    return BitConverter.ToSingle(BitConverter.GetBytes(bits), 0);
                }
            case SampleKind.Pcm16:
                return Marshal.ReadInt16(new IntPtr(frameBase + channel * 2)) / 32768.0;
            case SampleKind.Pcm24:
                {
                    long p = frameBase + channel * 3;
                    int v = Marshal.ReadByte(new IntPtr(p)) | (Marshal.ReadByte(new IntPtr(p + 1)) << 8) | ((sbyte)Marshal.ReadByte(new IntPtr(p + 2)) << 16);
                    return v / 8388608.0;
                }
            default:
                return Marshal.ReadInt32(new IntPtr(frameBase + channel * 4)) / 2147483648.0;
        }
    }

    static void SetupBands(int sampleRate)
    {
        double binHz = (double)sampleRate / FftSize;
        double ratio = Math.Pow(MaxHz / MinHz, 1.0 / Bands);
        for (int b = 0; b < Bands; b++)
        {
            double lo = MinHz * Math.Pow(ratio, b);
            double hi = lo * ratio;
            int l = (int)Math.Floor(lo / binHz);
            int h = (int)Math.Ceiling(hi / binHz);
            if (l < 1) l = 1;
            if (h <= l) h = l + 1;
            if (h > FftSize / 2) h = FftSize / 2;
            if (l >= h) l = h - 1;
            bandLo[b] = l;
            bandHi[b] = h;
        }
    }

    static readonly int[] Levels = new int[Bands];

    /// Windowed FFT of the ring; fills Levels and returns the RMS of the window.
    static double Analyse()
    {
        double energy = 0;
        for (int i = 0; i < FftSize; i++)
        {
            double s = Ring[(ringPos + i) % FftSize];
            energy += s * s;
            Re[i] = s * Window[i];
            Im[i] = 0;
        }
        Fft(Re, Im);
        // A full-scale sine through a Hann window peaks at FftSize / 4.
        double norm = 4.0 / FftSize;
        for (int k = 0; k < FftSize / 2; k++) Mag[k] = Math.Sqrt(Re[k] * Re[k] + Im[k] * Im[k]) * norm;
        for (int b = 0; b < Bands; b++)
        {
            double m = 0;
            for (int k = bandLo[b]; k < bandHi[b]; k++) if (Mag[k] > m) m = Mag[k];
            double db = m > 1e-9 ? 20 * Math.Log10(m) : -200;
            double v = (db - FloorDb) / (CeilDb - FloorDb);
            Levels[b] = v <= 0 ? 0 : v >= 1 ? 255 : (int)Math.Round(v * 255);
        }
        return Math.Sqrt(energy / FftSize);
    }

    static void Fft(double[] re, double[] im)
    {
        int n = re.Length;
        for (int i = 1, j = 0; i < n; i++)
        {
            int bit = n >> 1;
            for (; (j & bit) != 0; bit >>= 1) j ^= bit;
            j ^= bit;
            if (i < j)
            {
                double t = re[i]; re[i] = re[j]; re[j] = t;
                t = im[i]; im[i] = im[j]; im[j] = t;
            }
        }
        for (int len = 2; len <= n; len <<= 1)
        {
            double ang = -2 * Math.PI / len;
            double wr = Math.Cos(ang);
            double wi = Math.Sin(ang);
            for (int i = 0; i < n; i += len)
            {
                double cr = 1, ci = 0;
                for (int k = 0; k < len / 2; k++)
                {
                    int a = i + k;
                    int b = a + len / 2;
                    double xr = re[b] * cr - im[b] * ci;
                    double xi = re[b] * ci + im[b] * cr;
                    re[b] = re[a] - xr; im[b] = im[a] - xi;
                    re[a] += xr; im[a] += xi;
                    double nr = cr * wr - ci * wi;
                    ci = cr * wi + ci * wr;
                    cr = nr;
                }
            }
        }
    }

    static int Level(double linear)
    {
        double v = linear * 255 * 2.5;
        return v <= 0 ? 0 : v >= 255 ? 255 : (int)Math.Round(v);
    }

    static readonly StringBuilder Line = new StringBuilder(512);

    /// Writes one frame. Returns false when stdout is closed (the widget went away).
    static bool Emit(double now, int sampleRate, double rms, bool silent)
    {
        Line.Length = 0;
        Line.Append("{\"t\":").Append(((long)now).ToString(CultureInfo.InvariantCulture));
        Line.Append(",\"sr\":").Append(sampleRate.ToString(CultureInfo.InvariantCulture));
        Line.Append(",\"r\":").Append(Level(rms).ToString(CultureInfo.InvariantCulture));
        Line.Append(",\"p\":").Append(Level(peakSinceFrame / 2.5).ToString(CultureInfo.InvariantCulture));
        Line.Append(",\"s\":").Append(silent ? '1' : '0');
        Line.Append(",\"b\":[");
        for (int b = 0; b < Bands; b++)
        {
            if (b > 0) Line.Append(',');
            Line.Append((silent ? 0 : Levels[b]).ToString(CultureInfo.InvariantCulture));
        }
        Line.Append("]}\n");
        peakSinceFrame = 0;
        byte[] bytes = Encoding.ASCII.GetBytes(Line.ToString());
        try
        {
            stdout.Write(bytes, 0, bytes.Length);
            stdout.Flush();
            return true;
        }
        catch (IOException) { return false; }
    }
}
