using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Shell;
using System.Windows.Threading;

namespace NativeUI;

public partial class MainWindow : Window
{
    internal readonly SessionStore Store;
    internal readonly Dictionary<int,WidgetHost> Nodes=[];
    internal RuntimeHost? Runtime;
    internal HostFrame? Frame;
    internal int BellRequests;
    internal long TestClock = new DateTimeOffset(DateTime.Today.AddHours(10)).ToUnixTimeMilliseconds();
    internal long CurrentTime => Store.Sandbox ? TestClock : DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
    internal Action<SceneView>? BeforePresent { get; set; }
    internal readonly List<object> ScenePackets=[];
    internal long ScenePacketBytes;
    private readonly Dictionary<string,BitmapImage> images=[];
    private readonly HashSet<WidgetHost> patched=[];
    private readonly HashSet<WidgetHost> animated=[];
    private bool hasGlass,glassQueued;
    private HwndSource? source;
    private bool resizing,closing;
    private int textEpoch;
    private (SceneView Tile,Snapshot Frame,Point ScenePoint)? pointer;
    // Drag identity is independent of the painted layer and its current bounds.
    // A React commit may move it or change its z-order at every pointer sample.
    private (int Token, Point Last)? drag;
    internal int? CapturedDragToken => drag?.Token;
    private IInputElement? returnFocus;
    private Size last;

    internal MainWindow(Manifest app, bool verify)
    {
        InitializeComponent();
        Store = new SessionStore(app,verify);
        Title=app.Title;
        Width=app.Width; Height=app.Height;
        MinWidth=app.MinWidth; MinHeight=app.MinHeight;
        if (verify)
        {
            WindowStartupLocation=WindowStartupLocation.Manual;
            Left=-22000; Top=-22000;
            ShowActivated=false;
            ShowInTaskbar=false;
        }
        else
        {
            Width=Math.Min(Width,SystemParameters.WorkArea.Width);
            Height=Math.Min(Height,SystemParameters.WorkArea.Height);
            TaskbarItemInfo=new TaskbarItemInfo();
        }
        SourceInitialized += (_,_) => {
            source=(HwndSource)PresentationSource.FromVisual(this)!;
            source.AddHook(PointerMessage);
        };
        Loaded += (_,_) => {
            if (Runtime!=null) return;
            if (!string.IsNullOrEmpty(app.Icon)) Icon=ImageFor(app.Icon);
            Boot();
        };
        Page.SizeChanged += (_,_)=>Resize();
        SystemParameters.StaticPropertyChanged += Preferences;
        DpiChanged += (_,_)=> { textEpoch++; Resize(force:true); };
        PreviewKeyDown += HandleKey;
        StateChanged += (_,_)=> {
            if (!closing && WindowState!=WindowState.Minimized) Runtime?.Send(new {kind="wake"});
        };
        Deactivated += (_,_)=>CancelPointer();
        Dismiss.Click += (_,_)=>Problem.Visibility=Visibility.Collapsed;
        Retry.Click += (_,_)=> {
            Problem.Visibility=Visibility.Collapsed;
            if (Runtime==null || Frame==null) Boot();
            else Runtime.Send(new {kind="retry"});
        };
        Closed += (_,_)=> {
            closing=true;
            SystemParameters.StaticPropertyChanged -= Preferences;
            CancelPointer();
            source?.RemoveHook(PointerMessage);
            Stop();
        };
    }

    internal void Boot()
    {
        Stop();
        try
        {
            last=Page.RenderSize;
            Runtime=new RuntimeHost(this,Store);
            Runtime.Start();
        }
        catch (Exception e)
        {
            Report(RuntimeHost.Details(e));
            Stop();
        }
    }
    private void Stop()
    {
        CancelPointer();
        returnFocus=null;
        Runtime?.Dispose();
        Runtime=null;
        Frame=null;
        hasGlass=false;
        patched.Clear();
        animated.Clear();
        foreach (var item in Nodes.Values) item.Dispose();
        Layer.Children.Clear();
        Nodes.Clear();
    }
    private void Resize(bool force=false)
    {
        if (force) last=default;
        if (Runtime==null || resizing || closing) return;
        resizing=true;
        Dispatcher.BeginInvoke(DispatcherPriority.Loaded,()=> {
            resizing=false;
            if (last==Page.RenderSize || Page.ActualWidth<1 || Page.ActualHeight<1) return;
            last=Page.RenderSize;
            Runtime?.Send(new {kind="resize",width=last.Width,height=last.Height,textEpoch});
        });
    }

    internal BitmapImage ImageFor(string name)
    {
        if (images.TryGetValue(name,out var current)) return current;
        string root=Path.GetFullPath(Path.Combine(AppContext.BaseDirectory,"assets"))+Path.DirectorySeparatorChar;
        string path=Path.GetFullPath(Path.Combine(root,name));
        if (!path.StartsWith(root,StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("Image outside assets.");
        var result=new BitmapImage();
        result.BeginInit();
        result.CacheOption=BitmapCacheOption.OnLoad;
        result.UriSource=new Uri(path);
        result.EndInit();
        result.Freeze();
        return images[name]=result;
    }
    internal string MeasureText(TextRequest req)
    {
        var type=new Typeface(FontFamily,FontStyles.Normal,WidgetHost.FontWeightsFor(req.Weight),FontStretches.Normal);
        double size=Math.Max(1,req.FontSize);
        var text=new FormattedText(req.Text??"",CultureInfo.CurrentUICulture,FlowDirection.LeftToRight,
            type,size,Brushes.Black,VisualTreeHelper.GetDpi(Page).PixelsPerDip);
        return JsonSerializer.Serialize(new {width=Math.Ceiling(text.WidthIncludingTrailingWhitespace),height=Math.Ceiling(size*1.3)});
    }
    internal void Report(string message)
    {
        ErrorText.Text=message;
        Problem.Visibility=Visibility.Visible;
    }
    internal async void Ring()
    {
        BellRequests++;
        if (Store.Sandbox) return;
        if (!IsActive) FlashWindow(new WindowInteropHelper(this).Handle,true);
        try { await Chime.PlayAsync(); }
        catch(Exception) { Report("无法播放声音，请检查音频设备。"); }
    }

    private void Preferences(object? sender,System.ComponentModel.PropertyChangedEventArgs args)
    {
        if(args.PropertyName!=nameof(SystemParameters.HighContrast)) return;
        foreach(var node in Nodes.Values) node.Scene?.RefreshMaterial();
        QueueGlass();
    }

    private void QueueGlass()
    {
        if (!hasGlass || glassQueued || closing) return;
        glassQueued=true;
        Dispatcher.BeginInvoke(DispatcherPriority.Loaded,()=>{
            glassQueued=false;
            if(!hasGlass || Frame==null || closing) return;
            var order=Frame.Nodes;
            for(int i=0;i<order.Length;i++)
                if(order[i].Backdrop!=null) Nodes[order[i].Token].RefreshGlass(order,i);
        });
    }
    internal void PatchMotion(MotionPatch[] patches)
    {
        if(patches.Length>Nodes.Count) throw new InvalidDataException("Invalid motion count");
        foreach(var p in patches)
            if(!Nodes.ContainsKey(p.Token) || !double.IsFinite(p.Dx) || !double.IsFinite(p.Dy) ||
                p.Opacity is <0 or >1) throw new InvalidDataException("Invalid motion patch");
        foreach(var p in patches) {
            var item=Nodes[p.Token];
            item.Motion(p.Dx,p.Dy,p.Opacity);
            animated.Add(item);
        }
        QueueGlass();
    }

    internal void PatchDrag(DragPatch patch)
    {
        if (Frame==null || !double.IsFinite(patch.Dx) || !double.IsFinite(patch.Dy) ||
            patch.Tokens==null || patch.Paths==null || patch.Tokens.Length>Nodes.Count || patch.Paths.Length>Nodes.Count)
            throw new InvalidDataException("Invalid drag patch.");
        // Validate and parse everything before touching the live drawing.
        foreach (int token in patch.Tokens)
            if (!Nodes.ContainsKey(token)) throw new InvalidDataException("Missing drag node.");
        var curves=new Geometry[patch.Paths.Length];
        for (int i=0;i<curves.Length;i++)
        {
            var vector=patch.Paths[i];
            if (vector?.D==null || !Nodes.TryGetValue(vector.Token,out var host) || host.Node.Kind!="path")
                throw new InvalidDataException("Invalid path target.");
            curves[i]=vector.D.Length==0?Geometry.Empty:Geometry.Parse(vector.D);
        }
        foreach (int token in patch.Tokens)
        {
            var host=Nodes[token];
            host.Shift(patch.Dx,patch.Dy);
            patched.Add(host);
        }
        for (int i=0;i<curves.Length;i++)
        {
            var vector=patch.Paths[i];
            var host=Nodes[vector.Token];
            host.ReplacePath(vector.D,curves[i]);
            patched.Add(host);
        }
        QueueGlass();
    }

    internal void Mount(HostFrame next)
    {
        var live=next.Nodes.Select(n=>n.Token).ToHashSet();
        if (live.Count!=next.Nodes.Length) throw new InvalidDataException("Duplicate node token");
        // Always clear even if a cancelled drag returns the exact same frame.
        foreach (var node in patched) node.RestorePlacement();
        patched.Clear();
        foreach (var node in animated) node.Motion(0,0,null);
        animated.Clear();
        bool wasModal=Frame?.Modal==true;
        if (!wasModal && next.Modal) returnFocus=Keyboard.FocusedElement;
        foreach (var id in Nodes.Keys.Where(k=>!live.Contains(k)).ToArray()) Remove(id);
        var tabTargets=new List<FrameworkElement>();
        double bottom=Page.ActualHeight;
        int order=0;
        foreach (Widget n in next.Nodes)
        {
            if (Nodes.TryGetValue(n.Token,out var node) && n.Kind!=node.Node.Kind)
            {
                Remove(n.Token);
                node=null;
            }
            if (node==null)
            {
                node=new WidgetHost(this,n);
                Nodes.Add(n.Token,node);
                Layer.Children.Add(node);
            }
            else if (node.Node!=n) node.Apply(n);
            node.Interact(next.Modal);
            Panel.SetZIndex(node,order);
            KeyboardNavigation.SetTabIndex(node.Target,order++);
            if (node.IsEnabled && node.Target.Focusable) tabTargets.Add(node.Target);
            if (!next.Modal && n.Kind is "button" or "input" or "scene" or "text" or "drag")
                bottom=Math.Max(bottom,n.Y+n.Height);
        }
        Layer.Width=Page.ActualWidth;
        Layer.Height=bottom;
        if (wasModal!=next.Modal) CancelPointer();
        Frame=next;
        hasGlass=next.Nodes.Any(n=>n.Backdrop!=null);
        QueueGlass();
        if (Title!=next.Title) Title=next.Title;
        if (TaskbarItemInfo is {} bar)
        {
            bar.ProgressValue=Math.Clamp(next.Progress??0,0,1);
            bar.ProgressState=next.Progress==null ? TaskbarItemProgressState.None
                : next.Paused ? TaskbarItemProgressState.Paused : TaskbarItemProgressState.Normal;
        }
        if (next.Modal && !wasModal)
        {
            Viewport.ScrollToHome();
            var target=tabTargets.OfType<TextBox>().FirstOrDefault() ?? tabTargets.FirstOrDefault();
            Dispatcher.BeginInvoke(DispatcherPriority.Loaded,()=> {
                if (Frame?.Modal!=true || target?.IsEnabled!=true) return;
                target.Focus();
                if (target is TextBox box) box.SelectAll();
            });
        }
        if (!next.Modal && wasModal)
        {
            if (returnFocus is UIElement {IsEnabled:true,IsVisible:true} prior) prior.Focus();
            else Page.Focus();
            returnFocus=null;
        }
    }
    private void Remove(int token)
    {
        var item=Nodes[token];
        if (pointer is {} held && held.Tile==item.Scene) CancelPointer();
        item.Dispose();
        Layer.Children.Remove(item);
        Nodes.Remove(token);
    }
    internal void Present(int token,byte[] packet,Semantic[] semantics,SceneBackdrop[] effects)
    {
        if (!Nodes.TryGetValue(token,out var item) || item.Scene is not { } scene)
            throw new InvalidOperationException("Inactive scene token");
        Snapshot? next=null;
        RasterStats stats=default;
        try
        {
            next=Snapshot.Decode(packet,semantics,scene.Frame);
            Materials.Validate(effects,next.Shapes.Length);
            next=next with {Backdrops=effects};
            if (Store.Sandbox) BeforePresent?.Invoke(scene);
            stats=scene.Present(next);
            QueueGlass();
            item.Interact(Frame?.Modal==true);
        }
        finally
        {
            if (Store.Sandbox)
            {
                uint? Header(int offset)=>packet.Length>=offset+4?BitConverter.ToUInt32(packet,offset):null;
                ScenePacketBytes+=packet.Length;
                ScenePackets.Add(new {
                    token,item.Node.TestId,session=Header(12),view=Header(16),revision=Header(20),
                    kind=Header(4),bytes=packet.Length,baseRevision=next?.BaseRevision,
                    count=next?.Shapes.Length,removed=next?.Removed,puts=next?.Puts,
                    backdrops=next?.Backdrops.Length,
                    accepted=stats.Kind!=null,raster=stats.Kind??"rejected",
                    stats.DirtyPixels,stats.TotalPixels,stats.Drawn,stats.MatchedFull
                });
            }
        }
    }
    private void HandleKey(object sender,KeyEventArgs e)
    {
        if (e.Key==Key.Escape && drag!=null)
        {
            e.Handled=true;
            CancelPointer();
            return;
        }
        if (e.Key==Key.ImeProcessed || Nodes.Values.Any(n=>n.Composing)) return;
        var current=Keyboard.FocusedElement;
        string? key=e.Key switch {
            Key.Escape=>"Escape",
            Key.Space when current is not (Button or TextBox)=>"Space",
            Key.Enter when current is not (Button or TextBox { AcceptsReturn:true })=>"Enter",
            _=>null
        };
        if (key==null) return;
        e.Handled=true;
        if (e.IsRepeat) return;
        if (e.Key==Key.Enter && current is TextBox) Page.Focus();
        Runtime?.Send(new {kind="key",key});
    }

    [DllImport("user32.dll")] private static extern bool FlashWindow(IntPtr hwnd,bool invert);
    [DllImport("user32.dll")] private static extern IntPtr SetCapture(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern IntPtr GetCapture();
    [DllImport("user32.dll")] private static extern bool ReleaseCapture();
    private void EmitDrag(int token,string phase,Point p) =>
        Runtime?.Send(new {kind="drag",token,phase,x=p.X,y=p.Y});

    private void ReleasePointer()
    {
        if (!Store.Sandbox && source is {IsDisposed:false} && GetCapture()==source.Handle)
            ReleaseCapture();
    }
    private void CancelPointer(bool release=true)
    {
        if (drag==null && pointer==null) return;
        var held=drag;
        drag=null;
        pointer=null;
        // Clear ownership before ReleaseCapture sends WM_CAPTURECHANGED.
        if (release) ReleasePointer();
        if (held is {} d && !closing) EmitDrag(d.Token,"cancel",d.Last);
    }
    private IntPtr PointerMessage(IntPtr hwnd,int msg,IntPtr wParam,IntPtr lParam,ref bool handled)
    {
        const int Move=0x200, Down=0x201, Up=0x202, Double=0x203, Cancel=0x1F, CaptureChanged=0x215;
        if (msg is Cancel or CaptureChanged)
        {
            CancelPointer(release:msg!=CaptureChanged);
            return 0;
        }
        if (msg is not (Down or Up or Double) && !(msg==Move && drag!=null)) return 0;
        if (source?.CompositionTarget==null) return 0;
        long packed=lParam.ToInt64();
        Point point=source.CompositionTarget.TransformFromDevice.Transform(new Point((short)packed,(short)(packed>>16)));
        if (drag is {} active && msg is Move or Up)
        {
            var p=TranslatePoint(point,Layer);
            if (msg==Up)
            {
                drag=null;
                ReleasePointer();
            }
            else drag=(active.Token,p);
            EmitDrag(active.Token,msg==Up?"up":"move",p);
            handled=true;
            return 0;
        }
        if (msg is Down or Double)
        {
            CancelPointer();
            // Respect clipping, stacking and modal blockers, including native scroll bars.
            var hit=InputHitTest(point) as DependencyObject;
            while(hit is Visual && hit is not (SceneView or WidgetHost)) hit=VisualTreeHelper.GetParent(hit);
            if (hit is WidgetHost {Node.Kind:"drag",IsEnabled:true} zone)
            {
                var p=TranslatePoint(point,Layer);
                drag=(zone.Node.Token,p);
                Page.Focus();
                EmitDrag(zone.Node.Token,"down",p);
                handled=true;
            }
            else if (hit is SceneView {Frame:{} f, IsEnabled:true, Interactive:true} scene)
            {
                pointer=(scene,f,scene.Map.Inverse(TranslatePoint(point,scene)));
                handled=true;
            }
            if (handled && !Store.Sandbox)
            {
                SetCapture(hwnd);
                if (GetCapture()!=hwnd) CancelPointer(false);
            }
        }
        else if (pointer is { } down)
        {
            pointer=null;
            ReleasePointer();
            handled=true;
            var scene=down.Tile;
            if (!ReferenceEquals(scene.Frame,down.Frame) || !scene.IsVisible || !scene.IsEnabled) return 0;
            var local=TranslatePoint(point,scene);
            if (!new Rect(scene.RenderSize).Contains(local)) return 0;
            var p=scene.Map.Inverse(local);
            var f=down.Frame;
            Runtime?.Send(new {kind="press",token=scene.Token,f.Session,f.View,f.Revision,
                source=1,downX=down.ScenePoint.X,downY=down.ScenePoint.Y,x=p.X,y=p.Y});
        }
        return 0;
    }
}
