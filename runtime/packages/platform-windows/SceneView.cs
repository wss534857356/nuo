using System.IO;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using SkiaSharp;
using SkiaSharp.Views.Desktop;
using SkiaSharp.Views.WPF;

namespace NativeUI;

// Use the same centered, uniform fit for raster, pointer inversion and UIA bounds.
internal readonly record struct Mapping(Rect Box, double K, double X, double Y)
{
    internal static Mapping Fit(Rect box,double w,double h)
    {
        double k=Math.Min(w/box.Width,h/box.Height);
        return new Mapping(box,k,(w-box.Width*k)/2,(h-box.Height*k)/2);
    }
    public Point Project(Point p) => new(X+(p.X-Box.X)*K, Y+(p.Y-Box.Y)*K);
    public Point Inverse(Point p) => new((p.X-X)/K+Box.X, (p.Y-Y)/K+Box.Y);
}

internal sealed class SceneView : Grid, IDisposable
{
    private readonly SKElement surface=new();
    private readonly Canvas controls=new() {IsHitTestVisible=false,ClipToBounds=true};
    private readonly MainWindow host;
    internal readonly int Token;
    internal Snapshot? Frame { get; private set; }
    internal bool Interactive => controls.Children.Count>0;
    internal int PaintCount { get; private set; }
    internal Mapping Map => Mapping.Fit(Frame!.Box, ActualWidth,ActualHeight);
    private Widget node=null!;
    private SKImage? image;
    private Size prepared;
    private bool disposed;
    internal SceneView(MainWindow host,int token)
    {
        this.host=host; Token=token;
        Background=Brushes.Transparent;
        Children.Add(surface);
        Children.Add(controls);
        surface.PaintSurface+=Paint;
        SizeChanged += (_,_) => {
            if (Frame!=null) Position(controls.Children.OfType<Button>(),Frame);
        };
    }

    internal void StyleFrom(Widget next)
    {
        bool changed=node==null || node.Grid!=next.Grid || node.ShowIds!=next.ShowIds || node.Pixelated!=next.Pixelated;
        node=next;
        Clip=next.Radius>0?new RectangleGeometry(new Rect(0,0,next.Width,next.Height),next.Radius,next.Radius):null;
        if (changed) { prepared=default; surface.InvalidateVisual(); }
    }

    private void Position(IEnumerable<Button> actions,Snapshot next)
    {
        if (ActualWidth<=0 || ActualHeight<=0) return;
        var transform=Mapping.Fit(next.Box,ActualWidth,ActualHeight);
        var boxes=next.Shapes.Where(s=>s.Label!=null).ToDictionary(s=>s.Id,s=>s.Box);
        foreach (var b in actions)
        {
            var r=Rect.Intersect(next.Box,boxes[(uint)b.Tag]);
            if (r.IsEmpty) { b.Visibility=Visibility.Collapsed; continue; }
            Point p=transform.Project(r.TopLeft);
            Canvas.SetTop(b,p.Y); Canvas.SetLeft(b,p.X);
            b.Width=r.Width*transform.K;
            b.Height=r.Height*transform.K;
        }
    }
    internal Button ActionFor(uint id) => controls.Children.OfType<Button>().Single(b=>(uint)b.Tag==id);
    private Button ActionButton(Shape item,Snapshot frame)
    {
        var b=new Button { Tag=item.Id,Style=(Style)FindResource("SceneAction") };
        AutomationProperties.SetName(b,item.Label);
        AutomationProperties.SetAutomationId(b,(node.TestId??Token.ToString())+"-"+item.Id);
        void Send(int source)
        {
            if (IsEnabled && !disposed && ReferenceEquals(Frame,frame))
                host.Runtime?.Send(new {kind="press",token=Token,frame.Session,frame.View,frame.Revision,id=item.Id,source});
        }
        b.PreviewKeyDown += (_,e) => {
            if (e.Key is not (Key.Space or Key.Enter)) return;
            e.Handled=true;
            if (!e.IsRepeat) Send(2);
        };
        b.Click += (_,_)=>Send(3);
        return b;
    }

    internal void Present(Snapshot next)
    {
        if (disposed) return;
        var buttons=next.Shapes.Where(s=>s.Label!=null).Select(s=>ActionButton(s,next)).ToArray();
        Position(buttons,next);
        var retained=controls.Children.OfType<Button>().FirstOrDefault(b=>b.IsKeyboardFocused)?.Tag;
        double w=Math.Max(1,node.Width), h=Math.Max(1,node.Height);
        var dpi=VisualTreeHelper.GetDpi(surface);
        var ready=Draw(next,w,h,Math.Max(1,(int)(w*dpi.DpiScaleX)),Math.Max(1,(int)(h*dpi.DpiScaleY)));
        var previous=image;
        controls.Children.Clear();
        foreach (var button in buttons) controls.Children.Add(button);
        image=ready;
        prepared=new Size(w,h);
        Frame=next;
        Cursor=Interactive ? Cursors.Hand : Cursors.Arrow;
        surface.InvalidateVisual();
        previous?.Dispose();
        if (retained!=null) buttons.FirstOrDefault(b=>b.Tag.Equals(retained))?.Focus();
    }

    internal SKImage Draw(Snapshot frame,double w,double h,int pw,int ph)
    {
        using var target=SKSurface.Create(new SKImageInfo(pw,ph,SKColorType.Bgra8888,SKAlphaType.Premul))
            ?? throw new InvalidOperationException("No drawing surface.");
        var c=target.Canvas;
        c.Clear(SKColors.Transparent);
        c.Scale((float)(pw/w),(float)(ph/h));
        using var paint=new SKPaint {IsAntialias=true,Color=new SKColor(211,222,214)};
        if (node.Grid)
            for (int x=10;x<w;x+=19) for(int y=10;y<h;y+=19) c.DrawCircle(x,y,.9f,paint);
        var map=Mapping.Fit(frame.Box,w,h);
        SKRect Bounds(Rect r)
        {
            Point a=map.Project(r.TopLeft), b=map.Project(r.BottomRight);
            float X(double x)=>(float)(node.Pixelated?Math.Round(x*pw/w)*w/pw:x);
            float Y(double y)=>(float)(node.Pixelated?Math.Round(y*ph/h)*h/ph:y);
            return new SKRect(X(a.X),Y(a.Y),X(b.X),Y(b.Y));
        }
        c.ClipRect(Bounds(frame.Box));
        paint.IsAntialias=!node.Pixelated;
        using var family=node.ShowIds?SKTypeface.FromFamilyName("Segoe UI",SKFontStyle.Bold):null;
        using var font=family!=null?new SKFont(family,18):null;
        var ink=new SKColor(22,60,52);
        foreach(var item in frame.Shapes)
        {
            if (item.Color.Alpha==0) continue;
            paint.Color=item.Color;
            paint.Style=SKPaintStyle.Fill;
            var rect=Bounds(item.Box);
            c.DrawRect(rect,paint);
            if (font==null) continue;
            paint.Style=SKPaintStyle.Stroke;
            paint.StrokeWidth=1.5f;
            paint.Color=ink.WithAlpha(150);
            c.DrawRect(rect,paint);
            if (Math.Min(rect.Width,rect.Height)<45) continue;
            paint.Style=SKPaintStyle.Fill;
            paint.Color=ink;
            font.Size=Math.Clamp(Math.Min(rect.Width,rect.Height)*.15f, 14f, 24f);
            c.Save();
            c.ClipRect(rect);
            c.DrawText(item.Id.ToString(),rect.Right-11,rect.Bottom-10,SKTextAlign.Right,font,paint);
            c.Restore();
        }
        return target.Snapshot() ?? throw new InvalidOperationException("Cannot snapshot surface.");
    }
    private void Paint(object? _,SKPaintSurfaceEventArgs e)
    {
        if (disposed || Frame==null || ActualWidth<=0 || ActualHeight<=0) return;
        try
        {
            if (image==null || image.Width!=e.Info.Width || image.Height!=e.Info.Height || prepared!=RenderSize)
            {
                var updated=Draw(Frame,ActualWidth,ActualHeight,e.Info.Width,e.Info.Height);
                image?.Dispose();
                image=updated;
                prepared=RenderSize;
            }
            e.Surface.Canvas.Clear(SKColors.Transparent);
            e.Surface.Canvas.DrawImage(image,0,0,default(SKSamplingOptions));
            PaintCount++;
        }
        catch(Exception ex) { host.Report(ex.Message); }
    }
    public void Dispose()
    {
        disposed=true;
        surface.PaintSurface-=Paint;
        controls.Children.Clear();
        Frame=null;
        image?.Dispose();
        image=null;
    }
}
