using System.Buffers.Binary;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using System.Windows;
using System.Windows.Threading;

namespace NativeUI;

// Compiled only into build/windows/src. This partial class can read the
// production host's own V8 instance without replacing its text methods.
public sealed partial class RuntimeHost
{
    private readonly long benchStart=Stopwatch.GetTimestamp();
    private readonly Dictionary<uint,int> capacities=[];
    private string config="{}";
    private bool portLoaded;

    public double BenchNow() => (Stopwatch.GetTimestamp()-benchStart)*(1000d/Stopwatch.Frequency);
    public string BenchConfig() => config;
    public string BenchBase64(string value)
    {
        string text=value.Replace("\t","").Replace("\n","").Replace("\r","").Replace("\f","").Replace(" ","");
        if (!text.Contains('=') && text.Length%4 is 2 or 3) text=text.PadRight(text.Length+4-text.Length%4,'=');
        return Encoding.Latin1.GetString(Convert.FromBase64String(text));
    }

    // Call only outside timed regions. Process private committed bytes include
    // some of both other values; the three counters are not additive.
    public string BenchMemory()
    {
        engine.CollectGarbage(true);
        GC.Collect(GC.MaxGeneration,GCCollectionMode.Forced,blocking:true,compacting:true);
        long managedBytes=GC.GetTotalMemory(false);
        var jsBytes=engine.GetRuntimeHeapInfo().UsedHeapSize;
        using var process=Process.GetCurrentProcess();
        long processBytes=process.PrivateMemorySize64;
        return JsonSerializer.Serialize(new {jsBytes,processBytes,managedBytes});
    }

    private const int MaxSegments=16384,MaxGraphemes=65536,MaxBytes=24+48*MaxSegments+16*MaxGraphemes;

    public uint PretextPrepare(Microsoft.ClearScript.JavaScript.ITypedArray<byte> input)
    {
        if(input.Size is <24 or >MaxBytes) return 0;
        byte[] data=input.GetBytes();
        if((ulong)data.Length!=input.Size || BinaryPrimitives.ReadUInt32LittleEndian(data)!=0x31425450u) return 0;
        uint segments=BinaryPrimitives.ReadUInt32LittleEndian(data.AsSpan(4));
        uint glyphs=BinaryPrimitives.ReadUInt32LittleEndian(data.AsSpan(8));
        if(segments>MaxSegments || glyphs>MaxGraphemes || data.Length!=24+48*segments+16*glyphs) return 0;
        var address=Port.pt_input();
        if(address==IntPtr.Zero) return 0;
        portLoaded=true;
        Marshal.Copy(data,0,address,data.Length);
        uint handle=Port.pt_prepare((uint)data.Length);
        if(handle!=0) capacities[handle]=(int)(24*(segments+glyphs));
        return handle;
    }

    public int PretextCount(uint handle,double width)
        => capacities.ContainsKey(handle) ? Port.pt_walk(handle,width) : -1;

    public int PretextWalk(uint handle,double width,Microsoft.ClearScript.JavaScript.ITypedArray<byte> output)
    {
        if(!capacities.TryGetValue(handle,out int capacity)) return -1;
        if(output.Size!=(ulong)capacity) return -2;
        int lines=Port.pt_walk(handle,width);
        if(lines<=0) return lines;
        if(lines>MaxSegments+MaxGraphemes || lines>capacity/24)
            throw new InvalidDataException("Pretext emitted too many lines.");
        int used=24*lines;
        var data=new byte[used];
        Marshal.Copy(Port.pt_output(),data,0,used);
        if(output.WriteBytes(data,0,(ulong)used,0)!=(ulong)used)
            throw new InvalidDataException("Short Pretext result write.");
        return lines;
    }

    public void PretextRelease(uint handle)
    {
        if(capacities.Remove(handle)) Port.pt_release(handle);
    }
    public void PretextReset()
    {
        if(portLoaded) Port.pt_reset();
        capacities.Clear();
    }

    internal void Setup()
    {
        engine.Execute("bench-bootstrap.js",
            "globalThis.__event=()=>{}; globalThis.__dispose=()=>{}; "+
            "globalThis.atob??=(value)=>native.BenchBase64(String(value));");
    }

    internal string RunSuite(string suite,string json)
    {
        using var parsed=JsonDocument.Parse(json);
        config=json;
        engine.Execute(Path.GetFileName(suite),File.ReadAllText(suite));
        var result=engine.Evaluate(@"(()=>{
            if (typeof globalThis.runSuite!=='function') throw Error('Expected globalThis.runSuite(config)');
            const data=globalThis.runSuite(JSON.parse(native.BenchConfig()));
            if (data && typeof data.then==='function') throw Error('runSuite must be synchronous');
            return JSON.stringify(data);
        })()");
        return result as string ?? throw new InvalidDataException("runSuite returned no serializable value.");
    }

    private static class Port
    {
        private const string Dll="pretext.dll";
        [DllImport(Dll,CallingConvention=CallingConvention.Cdecl)] internal static extern IntPtr pt_input();
        [DllImport(Dll,CallingConvention=CallingConvention.Cdecl)] internal static extern IntPtr pt_output();
        [DllImport(Dll,CallingConvention=CallingConvention.Cdecl)] internal static extern uint pt_prepare(uint length);
        [DllImport(Dll,CallingConvention=CallingConvention.Cdecl)] internal static extern int pt_walk(uint handle,double width);
        [DllImport(Dll,CallingConvention=CallingConvention.Cdecl)] internal static extern void pt_release(uint handle);
        [DllImport(Dll,CallingConvention=CallingConvention.Cdecl)] internal static extern void pt_reset();
    }
}

internal static class Program
{
    [STAThread]
    static int Main(string[] args)
    {
        if(args.Length!=4) return 2;
        string resultPath=args[2],errorPath=args[2]+".log";
        try
        {
            var module=new Lazy<IntPtr>(()=>NativeLibrary.Load(Path.GetFullPath(args[3])));
            NativeLibrary.SetDllImportResolver(typeof(RuntimeHost).Assembly,
                (name,assembly,where)=>name=="pretext.dll"?module.Value:IntPtr.Zero);
            var app=new Application { ShutdownMode=ShutdownMode.OnExplicitShutdown };
            // The same offscreen verification window and SessionStore used by
            // PaperHost. Construct Runtime before Loaded to suppress app boot.
            var window=new MainWindow(new Manifest("text-bench","Text benchmark",1000,600,300,200,null,null),true)
                {Opacity=0};
            var runtime=new RuntimeHost(window,window.Store);
            window.Runtime=runtime;
            runtime.Setup();
            bool started=false;
            window.ContentRendered += (_,_)=> {
                if(started) return;
                started=true;
                int code=0;
                try
                {
                    string answer=runtime.RunSuite(args[0],File.ReadAllText(args[1]));
                    File.WriteAllText(resultPath,answer,new UTF8Encoding(false));
                }
                catch(Exception e)
                {
                    File.WriteAllText(errorPath,RuntimeHost.Details(e));
                    code=1;
                }
                finally
                {
                    runtime.PretextReset();
                    window.Close();
                    app.Shutdown(code);
                }
            };
            return app.Run(window);
        }
        catch(Exception e)
        {
            File.WriteAllText(errorPath,RuntimeHost.Details(e));
            return 1;
        }
    }
}
