using System.Buffers.Binary;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows;
using System.Windows.Media;
using System.Windows.Threading;
using Microsoft.ClearScript;
using Microsoft.ClearScript.JavaScript;
using Microsoft.ClearScript.V8;

namespace NativeUI;

// All callbacks and calls to the shared C++ module run on the UI dispatcher.
// No host callback synchronously re-enters V8. Only the adjacent, built-in
// bundle is executed; the bridge is not a sandbox for third-party scripts.
public sealed class RuntimeHost : IDisposable
{
    private readonly MainWindow window;
    private readonly Dispatcher dispatcher;
    private readonly V8ScriptEngine engine = new();
    private readonly Dictionary<int, DispatcherTimer> timers = [];
    private readonly HashSet<uint> slots = [];
    private readonly SessionStore session;
    private bool closing;
    private bool frameRequested;
    private bool listeningForFrames;
    private TimeSpan lastRenderTime=TimeSpan.MinValue;
    private readonly Stopwatch clock=Stopwatch.StartNew();
    internal int MotionFrames { get; private set; }
    internal bool PendingMotion => frameRequested;
    private byte[]? dragOutput;

    internal static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    internal int LiveSlots => slots.Count;
    internal int TimerCount => timers.Count;
    internal int FrameBytes { get; private set; }
    internal int LayoutCalls { get; private set; }
    internal int MeasureCalls { get; private set; }
    internal int MeasureRunsCalls { get; private set; }
    internal int MeasuredRuns { get; private set; }
    internal int GraphemeCalls { get; private set; }
    internal int TextLayoutCalls { get; private set; }
    internal int MountCalls { get; private set; }
    internal int PatchCalls { get; private set; }
    internal int DragMoves { get; private set; }
    internal bool DragActive => dragOutput!=null;
    internal Action<string>? Observe { get; set; }

    internal RuntimeHost(MainWindow window, SessionStore session)
    {
        this.window = window;
        this.session = session;
        dispatcher = window.Dispatcher;
        engine.AddHostObject("native", this);
    }

    internal void Start()
    {
        foreach (string name in new[]{"host.js","app.js"})
            engine.Execute(name,File.ReadAllText(Path.Combine(AppContext.BaseDirectory,name)));
    }

    public uint Version() => Core.rsc_version();
    public uint Capabilities() => Core.rsc_capabilities();
    public uint Create(uint session, uint view)
    {
        uint slot = Core.rsc_create(session, view);
        if (slot != 0) slots.Add(slot);
        return slot;
    }

    public void Destroy(uint slot)
    {
        if (slots.Remove(slot)) Core.rsc_destroy(slot);
    }

    public int Stage(uint slot, ITypedArray<byte> bytes, bool semanticsOK)
    {
        if (!slots.Contains(slot)) return -2;
        if (bytes.Size > 131072) return -1;
        var buffer = Core.rsc_input(slot);
        if (buffer == IntPtr.Zero) return -2;
        // Copy the exact view, not a possibly larger backing ArrayBuffer.
        var packet = bytes.GetBytes();
        if (packet.Length > 131072) return -1;
        FrameBytes = packet.Length;
        Marshal.Copy(packet, 0, buffer, packet.Length);
        return Core.rsc_stage(slot, (uint)packet.Length, semanticsOK ? 1u : 0u);
    }

    public int Layout(ITypedArray<byte> input, ITypedArray<byte> output)
    {
        if (input.Size > 360464 || output.Size > 65536) return 4;
        if (output.Size % 16 != 0 || input.Size != 16 + output.Size / 16 * 88) return 1;
        var bytes = input.GetBytes();
        if ((ulong)bytes.Length != input.Size) return 1;
        Marshal.Copy(bytes,0,Core.pui_input(),bytes.Length);
        int result=Core.pui_layout((uint)bytes.Length);
        if (result!=0) return result;
        var data = new byte[output.Size];
        Marshal.Copy(Core.pui_output(),data,0,data.Length);
        if (output.WriteBytes(data,0,output.Size,0) != output.Size) return 1;
        LayoutCalls++;
        return 0;
    }

    public double Width() => window.Page.ActualWidth;
    public double Height() => window.Page.ActualHeight;

    // PTX1 uses separate scratch buffers from PUI1, PDG1 and the scene cache.
    // Validate the typed array views before entering the native writer. Copy
    // only the encoded lines on success and leave any output tail untouched.
    public int TextLayout(ITypedArray<byte> input, ITypedArray<byte> output)
    {
        const int limit=16384;
        if (input.Size>32+8*limit) return 4;
        if (input.Size<32) return 1;
        var bytes=input.GetBytes();
        if ((ulong)bytes.Length!=input.Size || !bytes.AsSpan(0,4).SequenceEqual("PTX1"u8)) return 1;
        uint count=BinaryPrimitives.ReadUInt32LittleEndian(bytes.AsSpan(4));
        if (count>limit) return 4;
        if (bytes.Length!=32+8*count || output.Size!=16+24*(count+1)) return 1;
        Marshal.Copy(bytes,0,Core.ptx_input(),bytes.Length);
        int status=Core.ptx_layout((uint)bytes.Length);
        if (status!=0) return status;
        var source=Core.ptx_output();
        uint lines=(uint)Marshal.ReadInt32(source);
        if (lines>count+1) return 1;
        var result=new byte[16+24*lines];
        Marshal.Copy(source,result,0,result.Length);
        if (output.WriteBytes(result,0,(ulong)result.Length,0)!=(ulong)result.Length) return 1;
        TextLayoutCalls++;
        return 0;
    }

    public string MeasureRuns(string texts,double fontSize,int weight)
    {
        var runs=JsonSerializer.Deserialize<string[]>(texts)
            ?? throw new InvalidDataException("Invalid run batch");
        var style=new RunStyle(window,fontSize,weight);
        var widths=new double[runs.Length];
        var known=new Dictionary<string,double>(StringComparer.Ordinal);
        for (int i=0;i<runs.Length;i++)
        {
            var text=runs[i];
            if (!known.TryGetValue(text,out var width))
            {
                width=text.Length==0 ? 0 : style.Shape(text).WidthIncludingTrailingWhitespace;
                known.Add(text,width);
            }
            widths[i]=width;
        }
        MeasureRunsCalls++;
        MeasuredRuns+=runs.Length;
        return JsonSerializer.Serialize(widths);
    }

    public string Graphemes(string text)
    {
        var starts=StringInfo.ParseCombiningCharacters(text);
        var clusters=new string[starts.Length];
        for (int i=0;i<starts.Length;i++)
            clusters[i]=text[starts[i]..(i+1<starts.Length ? starts[i+1] : text.Length)];
        GraphemeCalls++;
        return JsonSerializer.Serialize(clusters);
    }

    // PDG1 uses one live gesture per module. A buffer is retained for the
    // duration of the gesture only. Never read or write past a typed array view.
    public int DragBegin(ITypedArray<byte> input)
    {
        DragEnd();
        const int header=52, stride=28, maxEdges=4096;
        if (input.Size<header || input.Size>header+stride*maxEdges) return 1;
        var data=input.GetBytes();
        if ((ulong)data.Length!=input.Size || !data.AsSpan(0,4).SequenceEqual("PDG1"u8)) return 1;
        uint count=BinaryPrimitives.ReadUInt32LittleEndian(data.AsSpan(4));
        if (count>maxEdges) return 4;
        if (header+stride*count!=data.Length) return 1;
        var buffer=new byte[8+96*count];
        Marshal.Copy(data,0,Core.pdg_input(),data.Length);
        int status=Core.pdg_begin((uint)data.Length);
        if (status==0) dragOutput=buffer;
        return status;
    }

    public int DragMove(double x,double y,ITypedArray<byte> output)
    {
        if (dragOutput is not {} data) return 3;
        if ((ulong)data.Length!=output.Size) { DragEnd(); return 1; }
        int status=Core.pdg_move((float)x,(float)y);
        if (status!=0) { DragEnd(); return status; }
        Marshal.Copy(Core.pdg_output(),data,0,data.Length);
        if (output.WriteBytes(data,0,(ulong)data.Length,0)!=(ulong)data.Length) { DragEnd(); return 1; }
        DragMoves++;
        return 0;
    }

    public void DragEnd()
    {
        if (dragOutput==null) return;
        dragOutput=null;
        Core.pdg_end();
    }

    public void PatchDrag(string json)
    {
        if (closing) return;
        window.PatchDrag(JsonSerializer.Deserialize<DragPatch>(json,Json)
            ?? throw new InvalidDataException("Invalid drag update"));
        PatchCalls++;
    }
    public string Measure(string json)
    {
        var req=JsonSerializer.Deserialize<TextRequest>(json, Json)
            ?? throw new InvalidDataException("Invalid text request");
        MeasureCalls++;
        return window.MeasureText(req);
    }

    public int Activate(uint slot, uint revision) => Core.rsc_activate(slot, revision);
    public int Abort(uint slot, uint revision) => Core.rsc_abort(slot, revision);
    public uint Hit(uint slot, uint revision, double x, double y)
        => Core.rsc_hit(slot, revision, (float)x, (float)y);

    public void Schedule(int id, int ms)
    {
        if (closing) return;
        if (ms <= 0)
        {
            dispatcher.BeginInvoke(DispatcherPriority.Background, () => Run("__timer", id));
            return;
        }
        var timer = new DispatcherTimer(DispatcherPriority.Background, dispatcher)
        {
            Interval = TimeSpan.FromMilliseconds(ms)
        };
        timers.Add(id, timer);
        timer.Tick += (_, _) => {
            timer.Stop();
            timers.Remove(id);
            Run("__timer", id);
        };
        timer.Start();
    }

    public void Cancel(int id)
    {
        if (timers.Remove(id, out var timer)) timer.Stop();
    }

    internal void Send(object payload)
    {
        if (closing) return;
        string json = JsonSerializer.Serialize(payload, Json);
        dispatcher.BeginInvoke(DispatcherPriority.Normal, () => Run("__event", json));
    }

    private void Run(string function, object arg)
    {
        if (closing) return;
        try
        {
            if (function == "__event") Observe?.Invoke((string)arg);
            engine.Invoke(function, arg);
        }
        catch (Exception error) { Report(Details(error)); }
    }

    public string Load()
    {
        try { return session.Read(); }
        catch (Exception e) { Report("未能读取上次的进度。"+e.Message); return ""; }
    }

    public void Save(string json)
    {
        try { session.Write(json); }
        catch (Exception e) { Report("未能保存本次的进度。"+e.Message); }
    }

    public double Now() => window.CurrentTime;
    public double MotionNow() => clock.Elapsed.TotalMilliseconds;
    public bool ReduceMotion() => !SystemParameters.ClientAreaAnimation;
    public void RequestFrame()
    {
        if (closing || frameRequested) return;
        frameRequested=true;
        if(listeningForFrames) return;
        listeningForFrames=true;
        CompositionTarget.Rendering+=FrameTick;
    }
    public void CancelFrame()
    {
        frameRequested=false;
        if(!listeningForFrames) return;
        listeningForFrames=false;
        CompositionTarget.Rendering-=FrameTick;
    }
    private void FrameTick(object? sender, EventArgs args)
    {
        if (!frameRequested || closing) return;
        // WPF may raise Rendering repeatedly for the same display time.
        // Keep one subscription over an uninterrupted animation.
        if(args is RenderingEventArgs e) {
            if(e.RenderingTime==lastRenderTime) return;
            lastRenderTime=e.RenderingTime;
        }
        frameRequested=false;
        MotionFrames++;
        Run("__frame",0);
        if(!frameRequested) CancelFrame();
    }
    public void PatchMotion(string json)
    {
        if (!closing) window.PatchMotion(JsonSerializer.Deserialize<MotionPatch[]>(json,Json)
            ?? throw new InvalidDataException("Missing motion data"));
    }
    public void Ring() { if (!closing) window.Ring(); }

    public void Mount(string json)
    {
        if (closing) return;
        window.Mount(JsonSerializer.Deserialize<HostFrame>(json, Json)
            ?? throw new InvalidDataException("Invalid host frame"));
        MountCalls++;
    }

    public void Present(int token, ITypedArray<byte> bytes, string semanticsJson, string backdropsJson)
    {
        if (closing) return;
        if (bytes.Size > 131072) throw new InvalidDataException("Frame too large");
        var labels = JsonSerializer.Deserialize<Semantic[]>(semanticsJson, Json)
            ?? throw new InvalidDataException("Missing semantics");
        var effects = JsonSerializer.Deserialize<SceneBackdrop[]>(backdropsJson, Json)
            ?? throw new InvalidDataException("Missing backdrop list");
        window.Present(token,bytes.GetBytes(),labels,effects);
    }

    public void Report(string message)
    {
        Trace.TraceError(message);
        if (!closing) window.Report(message);
    }

    internal static string Details(Exception error) => error is ScriptEngineException js
        ? js.ErrorDetails ?? js.Message : error.ToString();

    public void Dispose()
    {
        if (closing) return;
        closing = true;
        CancelFrame();
        foreach (var timer in timers.Values) timer.Stop();
        timers.Clear();
        try { engine.Invoke("__dispose"); }
        catch (Exception error) { window.Report(Details(error)); }
        DragEnd();
        foreach (var slot in slots) Core.rsc_destroy(slot);
        slots.Clear();
        engine.Dispose();
    }

    private static class Core
    {
        private const string Dll = "scene.dll";
        [DllImport(Dll)] internal static extern IntPtr pui_input();
        [DllImport(Dll)] internal static extern IntPtr pui_output();
        [DllImport(Dll)] internal static extern int pui_layout(uint length);
        [DllImport(Dll)] internal static extern IntPtr ptx_input();
        [DllImport(Dll)] internal static extern IntPtr ptx_output();
        [DllImport(Dll)] internal static extern int ptx_layout(uint length);
        [DllImport(Dll)] internal static extern IntPtr pdg_input();
        [DllImport(Dll)] internal static extern IntPtr pdg_output();
        [DllImport(Dll)] internal static extern int pdg_begin(uint length);
        [DllImport(Dll)] internal static extern int pdg_move(float x,float y);
        [DllImport(Dll)] internal static extern void pdg_end();
        [DllImport(Dll)] internal static extern uint rsc_version();
        [DllImport(Dll)] internal static extern uint rsc_capabilities();
        [DllImport(Dll)] internal static extern uint rsc_create(uint session, uint view);
        [DllImport(Dll)] internal static extern void rsc_destroy(uint slot);
        [DllImport(Dll)] internal static extern IntPtr rsc_input(uint slot);
        [DllImport(Dll)] internal static extern int rsc_stage(uint slot, uint length, uint semanticsOK);
        [DllImport(Dll)] internal static extern int rsc_activate(uint slot, uint revision);
        [DllImport(Dll)] internal static extern int rsc_abort(uint slot, uint revision);
        [DllImport(Dll)] internal static extern uint rsc_hit(uint slot, uint revision, float x, float y);
    }
}

