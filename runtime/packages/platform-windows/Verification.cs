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
using System.Windows.Threading;
using SkiaSharp;

namespace NativeUI;

// Opt-in, silent sandbox. The test plan is a sequence of generic host operations.
// No app IDs, strings or business-state expectations are compiled into this binary.
internal sealed class Verification(MainWindow window,string output)
{
    [DllImport("user32.dll",CharSet=CharSet.Unicode)]
    private static extern IntPtr SendMessage(IntPtr hwnd,int msg,IntPtr w,IntPtr l);
    private readonly List<JsonElement> events=[];
    private readonly List<object> states=[];
    private readonly List<object> samples=[];
    private readonly List<object> dragTraces=[];
    private int priorLayouts,priorMeasures,priorTextLayouts,priorBatches,priorRuns,priorSegments;
    private IntPtr hwnd;
    private static void Require(bool result,string message)
    {
        if (!result) throw new InvalidOperationException(message);
    }
    private async Task Idle()
    {
        await Dispatcher.Yield(DispatcherPriority.ApplicationIdle);
        window.UpdateLayout();
        await Dispatcher.Yield(DispatcherPriority.ApplicationIdle);
    }
    private WidgetHost Find(string id) => window.Nodes.Values.SingleOrDefault(x=>x.Node.TestId==id)
        ?? throw new InvalidDataException("Unavailable element "+id);
    private void Observe()
    {
        if (window.Runtime!=null)
            window.Runtime.Observe=json=>events.Add(JsonSerializer.Deserialize<JsonElement>(json));
    }
    private async Task Automation(string id,string? value)
    {
        await Task.Run(()=>{
            var root=AutomationElement.FromHandle(hwnd);
            var item=root.FindFirst(TreeScope.Descendants,new PropertyCondition(AutomationElement.AutomationIdProperty,id));
            Require(item!=null && item.Current.IsEnabled,"Not available to UI Automation: "+id);
            if (value==null)
                ((InvokePattern)item!.GetCurrentPattern(InvokePattern.Pattern)).Invoke();
            else
                ((ValuePattern)item!.GetCurrentPattern(ValuePattern.Pattern)).SetValue(value);
        });
    }
    private void SendPointer(SceneView s,double x,double y,int kind)
    {
        SendMouse(s.TranslatePoint(s.Map.Project(new Point(x,y)),window),kind);
    }
    private void SendMouse(Point local,int kind)
    {
        var p=PresentationSource.FromVisual(window)!.CompositionTarget!.TransformToDevice.Transform(local);
        int packed=((int)Math.Round(p.Y)<<16) | ((int)Math.Round(p.X)&0xffff);
        SendMessage(hwnd,kind,kind is 0x201 or 0x200 ? 1 : 0,packed);
    }
    private async Task Drag(string id,JsonElement step)
    {
        Point Center(string target)
        {
            var control=Find(target);
            return new Point(control.VisibleX+control.Node.Width/2,control.VisibleY+control.Node.Height/2);
        }
        var target=Find(id);
        var token=target.Node.Token;
        var runtime=window.Runtime!;
        object Trace(Point p)
        {
            window.Nodes.TryGetValue(token,out var current);
            var hit=window.InputHitTest(window.Layer.TranslatePoint(p,window)) as DependencyObject;
            while (hit is Visual && hit is not WidgetHost) hit=VisualTreeHelper.GetParent(hit);
            var origin=current?.TranslatePoint(new Point(0,0),window.Layer);
            var paths=window.Nodes.Values.Where(n=>n.Node.TestId!=null && n.VisiblePath!=n.Node.D)
                .ToDictionary(n=>n.Node.TestId!,n=>n.VisiblePath);
            return new {
                runtime.LayoutCalls,runtime.MountCalls,runtime.PatchCalls,runtime.DragMoves,runtime.DragActive,
                x=current?.VisibleX,y=current?.VisibleY,visualX=origin?.X,visualY=origin?.Y,
                hitToken=(hit as WidgetHost)?.Node.Token,capturedToken=window.CapturedDragToken,
                retained=ReferenceEquals(target,current),paths
            };
        }
        var start=Center(id);
        var end=step.TryGetProperty("to",out var to) ? Center(to.GetString()!) :
            start+new Vector(step.GetProperty("dx").GetDouble(),step.GetProperty("dy").GetDouble());
        void Dispatch(Point p,int msg)=>SendMouse(window.Layer.TranslatePoint(p,window),msg);
        Dispatch(start,0x201);
        await Idle();
        var down=Trace(start);
        var moves=new List<object>();
        bool check=step.TryGetProperty("retained",out var flag) && flag.GetBoolean();
        int layouts=runtime.LayoutCalls,mounts=runtime.MountCalls,patches=runtime.PatchCalls;
        for(int i=1;i<=4;i++)
        {
            var p=start+(end-start)*(i/4.0);
            Dispatch(p,0x200);
            await Idle();
            moves.Add(Trace(p));
            if(check)
            {
                Require(runtime.LayoutCalls==layouts && runtime.MountCalls==mounts && runtime.PatchCalls==patches+i,
                    "Expected a retained patch without a full layout or mount");
                Require(ReferenceEquals(target,Find(id)) && window.CapturedDragToken==token,
                    "Drag identity or capture changed");
                var visual=target.TranslatePoint(new Point(0,0),window.Layer);
                Require((visual-new Point(target.VisibleX,target.VisibleY)).Length<.01,
                    "Visual placement differs from reported placement");
            }
        }
        if (step.TryGetProperty("preview",out var preview)) Shot(preview.GetString()!);
        if(step.TryGetProperty("cancel",out var cancel) && cancel.GetBoolean())
        {
            SendMessage(hwnd,0x1F,0,0);
            await Idle();
        }
        Dispatch(end,0x202);
        await Idle();
        dragTraces.Add(new {id,token,start=down,moves,end=Trace(end)});
        if(check) Require(!runtime.DragActive && window.CapturedDragToken==null,"Gesture not released");
    }
    private void Shot(string name)
    {
        Require(name.Length>0 && name.All(c=>char.IsAsciiLetterOrDigit(c) || c is '-' or '_'),"Invalid screenshot name");
        var page=window.Page;
        var dpi=VisualTreeHelper.GetDpi(page);
        var bmp=new RenderTargetBitmap((int)Math.Ceiling(page.ActualWidth*dpi.DpiScaleX),
            (int)Math.Ceiling(page.ActualHeight*dpi.DpiScaleY),dpi.PixelsPerInchX,dpi.PixelsPerInchY,PixelFormats.Pbgra32);
        bmp.Render(page);
        var png=new PngBitmapEncoder();
        png.Frames.Add(BitmapFrame.Create(bmp));
        using var f=File.Create(Path.Combine(output,name+".png"));
        png.Save(f);
    }
    private async Task Compose(string id,string final)
    {
        var input=Find(id).Input!;
        int before=events.Count;
        void Route(RoutedEvent e,string text)
        {
            var composition=new TextComposition(InputManager.Current,input,text);
            input.RaiseEvent(new TextCompositionEventArgs(Keyboard.PrimaryDevice,composition){RoutedEvent=e});
        }
        Route(TextCompositionManager.PreviewTextInputStartEvent,"");
        input.Text="preedit";
        Route(TextCompositionManager.PreviewTextInputUpdateEvent,"preedit");
        await Idle();
        Require(events.Count==before,"IME preedit leaked");
        Route(TextCompositionManager.PreviewTextInputEvent,final);
        input.Text=final;
        await Idle();
        Require(events.Count==before+1,"Expected one IME commit");
    }
    private void SaveState(string name)
    {
        var nodes=window.Nodes.Values.Where(v=>v.Node.TestId!=null).ToDictionary(v=>v.Node.TestId!,
            v=>new {
                v.Node.Token,v.Node.Kind,v.Node.Text,v.Node.Label,x=v.VisibleX,y=v.VisibleY,v.Node.Width,v.Node.Height,
                v.GlassReady,v.Node.Backdrop,
                d=v.VisiblePath,v.Node.Color,v.Node.Fill,v.Node.StrokeWidth,v.Node.Cursor,v.Node.Grid,
                v.Node.Selected,v.Node.Modal,enabled=v.IsEnabled, focused=v.IsKeyboardFocusWithin,
                v.Node.Paragraph,visibleLines=v.Paragraph?.VisibleLines,
                accessibleName=AutomationProperties.GetName(v.Target),
                textValue=v.Input?.Text,scene=v.Scene is {} s ? new {
                    session=s.Frame?.Session,view=s.Frame?.View,revision=s.Frame?.Revision,paints=s.PaintCount,
                    shapes=s.Frame?.Shapes.Length,s.FullDraws,s.DirtyDraws,s.Reuses,
                    actions=s.Frame?.Shapes.Where(x=>x.Label!=null).Select(x=>new {x.Id,x.Box.X,x.Box.Y,x.Label})
                }:null
            });
        states.Add(new {name, nodes,at=events.Count,window.Title,modal=window.Frame?.Modal,
            width=window.Page.ActualWidth,height=window.Page.ActualHeight,window.BellRequests,slots=window.Runtime?.LiveSlots,
            motionFrames=window.Runtime?.MotionFrames,pendingMotion=window.Runtime?.PendingMotion,
            layoutCalls=window.Runtime?.LayoutCalls,reducedMotion=window.Runtime?.ReduceMotion(),
            timerCount=window.Runtime?.TimerCount,scroll=window.Viewport.VerticalOffset,problem=window.Problem.IsVisible});
    }
    private void Sample(string id,double x,double y,double scale)
    {
        var tile=Find(id).Scene!;
        int w=(int)Math.Round(tile.ActualWidth*scale), h=(int)Math.Round(tile.ActualHeight*scale);
        Require(scale>0 && scale<=4 && w>0 && h>0 && w<=8192 && h<=8192,"Invalid raster size");
        using var image=tile.Draw(tile.Frame!,tile.ActualWidth,tile.ActualHeight,w,h);
        using var pixels=SKBitmap.FromImage(image);
        var dip=tile.Map.Project(new Point(x,y));
        int i=(int)Math.Round(dip.X*w/tile.ActualWidth),j=(int)Math.Round(dip.Y*h/tile.ActualHeight);
        var point=tile.Map.Inverse(new Point(i*tile.ActualWidth/w,j*tile.ActualHeight/h));
        samples.Add(new {id,x,y,scale,color=pixels.GetPixel(i,j).ToString(),error=(point-new Point(x,y)).Length});
    }

    private async Task Step(JsonElement step)
    {
        string op=step.GetProperty("op").GetString()!;
        string id=step.TryGetProperty("id",out var raw)?raw.GetString()!:"";
        string Str(string key)=>step.GetProperty(key).GetString()!;
        double Num(string key)=>step.GetProperty(key).GetDouble();
        switch(op)
        {
            case "state": SaveState(id); break;
            case "drag": await Drag(id,step); break;
            case "sample": Sample(id,Num("x"),Num("y"),Num("scale")); break;
            case "shot": Shot(id); SaveState(id); break;
            case "settle":
                var deadline=Environment.TickCount64+6000;
                while(window.Runtime!.PendingMotion && Environment.TickCount64<deadline)
                    await Task.Delay(16);
                Require(!window.Runtime.PendingMotion,"Motion did not settle");
                break;
            case "wait": await Task.Delay((int)Math.Clamp(Num("ms"),0,3000)); break;
            case "hit":
                var button=Find(id);
                var center=button.TranslatePoint(new Point(button.ActualWidth/2,button.ActualHeight/2),window);
                var hit=window.InputHitTest(center) as DependencyObject;
                while (hit is Visual && hit is not WidgetHost) hit=VisualTreeHelper.GetParent(hit);
                Require(ReferenceEquals(hit,button),"Hit test missed "+id);
                break;
            case "invoke": await Automation(id,null); break;
            case "input": await Automation(id,Str("value")); break;
            case "compose": await Compose(id,Str("value")); break;
            case "focus": Find(id).Target.Focus(); break;
            case "tab": Require(Find(id).Target.MoveFocus(new TraversalRequest(FocusNavigationDirection.Next)),"tab"); break;
            case "key":
                var target=Keyboard.FocusedElement as UIElement ?? window.Page;
                var key=Enum.Parse<Key>(Str("value"));
                target.RaiseEvent(new KeyEventArgs(Keyboard.PrimaryDevice,PresentationSource.FromVisual(target),
                    Environment.TickCount,key){RoutedEvent=Keyboard.PreviewKeyDownEvent});
                break;
            case "click":
                Find(id).Button!.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
                break;
            case "pointer": case "down": case "up":
                var tile=Find(id).Scene!;
                if (op!="up") SendPointer(tile,Num("x"),Num("y"),0x201);
                if (op!="down") SendPointer(tile,Num("x"),Num("y"),0x202);
                break;
            case "advance": window.TestClock+=(long)Num("ms"); window.Runtime!.Send(new {kind="wake"}); break;
            case "background":
                window.Hide();
                window.TestClock+=(long)Num("ms");
                await Task.Delay(1300);
                window.Show();
                break;
            case "reopen":
                var old=window.Runtime!;
                priorLayouts+=old.LayoutCalls;
                priorMeasures+=old.MeasureCalls;
                priorTextLayouts+=old.TextLayoutCalls;
                priorBatches+=old.MeasureRunsCalls;
                priorRuns+=old.MeasuredRuns;
                priorSegments+=old.GraphemeCalls;
                window.Boot();
                Require(old.LiveSlots==0 && old.TimerCount==0,"runtime shutdown failure");
                Observe();
                break;
            case "resize": window.Width=Num("width");window.Height=Num("height");break;
            case "wheel":
                window.Viewport.RaiseEvent(new MouseWheelEventArgs(Mouse.PrimaryDevice,Environment.TickCount,(int)Num("delta"))
                    { RoutedEvent=Mouse.MouseWheelEvent }); break;
            case "failNext":
                window.BeforePresent=tile=>{
                    if (Find(id).Scene!=tile) return;
                    window.BeforePresent=null;
                    throw new InvalidOperationException("Test presentation failure");
                };break;
            default: throw new InvalidOperationException("Unsupported verification action "+op);
        }
        await Idle();
        if (window.Problem.IsVisible && !step.TryGetProperty("allowError",out _))
            throw new InvalidOperationException(window.ErrorText.Text);
    }
    internal async Task Run(string plan)
    {
        await Idle();
        hwnd=new WindowInteropHelper(window).Handle;
        Require(window.Store.Sandbox,"Only an isolated test window may run this script");
        Observe();
        using var doc=JsonDocument.Parse(File.ReadAllText(plan));
        int index=0;
        foreach(var step in doc.RootElement.EnumerateArray())
        {
            try { await Step(step); }
            catch(Exception e)
            {
                Shot("failure");
                throw new InvalidOperationException($"Step {index} {step}: {e.Message}",e);
            }
            index++;
        }
        var runtime=window.Runtime!;
        var report=new {
            states,events,samples,dragTraces,window.Store.Writes,window.BellRequests,
            window.ScenePackets,window.ScenePacketBytes,scenePacketCount=window.ScenePackets.Count,
            layoutCalls=priorLayouts+runtime.LayoutCalls,measureCalls=priorMeasures+runtime.MeasureCalls,
            textLayoutCalls=priorTextLayouts+runtime.TextLayoutCalls,measureRunsCalls=priorBatches+runtime.MeasureRunsCalls,
            measuredRuns=priorRuns+runtime.MeasuredRuns,graphemeCalls=priorSegments+runtime.GraphemeCalls,
            dpi=VisualTreeHelper.GetDpi(window).DpiScaleX, isolated=window.Store.Sandbox,
            silent=true, waveformBytes=Chime.Wave.Length, storage=window.Store.Read()
        };
        window.Close();
        Require(runtime.LiveSlots==0 && runtime.TimerCount==0,"final shutdown failure");
        File.WriteAllText(Path.Combine(output,"verification.json"),JsonSerializer.Serialize(report,
            new JsonSerializerOptions(RuntimeHost.Json){WriteIndented=true}));
    }
}
