using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using SkiaSharp;

namespace NativeUI;

// WPF has no sibling backdrop filter. Collect only the earlier intersecting
// visuals, in paint order, into a bounded offscreen surface. Do not sample the
// window or our own subtree. Text, controls and focus rings are drawn later.
internal sealed class WidgetBackdrop : FrameworkElement
{
    private RenderTargetBitmap? source;
    private WriteableBitmap? output;
    private Rect destination;
    private double corner;
    internal bool Ready { get; private set; }

    internal WidgetBackdrop() => IsHitTestVisible=false;

    internal void Clear()
    {
        Ready=false;
        source=null;
        output=null;
        InvalidateVisual();
    }

    internal void Update(WidgetHost owner,Widget[] order,int index,Dictionary<int,WidgetHost> nodes)
    {
        var node=owner.Node;
        var b=node.Backdrop!;
        if(SystemParameters.HighContrast || node.Width<=0 || node.Height<=0) { Clear(); return; }
        var region=new Rect(owner.VisibleX,owner.VisibleY,node.Width,node.Height);
        var dpi=VisualTreeHelper.GetDpi(owner);
        // Blur suppresses high spatial frequencies. Limit the intermediate
        // resolution, retaining native density for very small radii.
        double pad=Math.Ceiling(b.Sigma*3);
        region.Inflate(pad,pad);
        double density=Math.Min(dpi.DpiScaleX,Math.Min(2048/Math.Max(region.Width,region.Height),
            b.Sigma>=8 ? .5 : 2));
        int w=Math.Max(1,(int)Math.Ceiling(region.Width*density));
        int h=Math.Max(1,(int)Math.Ceiling(region.Height*density));
        if(source==null || source.PixelWidth!=w || source.PixelHeight!=h) {
            source=new RenderTargetBitmap(w,h,96,96,PixelFormats.Pbgra32);
            output=new WriteableBitmap(w,h,96,96,PixelFormats.Pbgra32,null);
        }
        var sample=new DrawingVisual();
        using(var drawing=sample.RenderOpen()) {
            drawing.PushTransform(new ScaleTransform(density,density));
            for(int i=0;i<index;i++) {
                var view=nodes[order[i].Token];
                if (view.Node.Kind=="drag" || view.ActualWidth<=0 || view.ActualHeight<=0) continue;
                var local=VisualTreeHelper.GetDescendantBounds(view);
                if(local.IsEmpty || local.Width<=0 || local.Height<=0) continue;
                // A VisualBrush includes the visual's placement transform.
                // Its absolute viewbox must use the same space as the layer.
                var viewbox=local;
                viewbox.Offset(view.VisibleX,view.VisibleY);
                var bounds=viewbox;
                if(!bounds.IntersectsWith(region)) continue;
                bounds.Offset(-region.X,-region.Y);
                var brush=new VisualBrush(view) {
                    ViewboxUnits=BrushMappingMode.Absolute,Viewbox=viewbox,Stretch=Stretch.Fill,
                    AutoLayoutContent=false,TileMode=TileMode.None
                };
                drawing.DrawRectangle(brush,null,bounds);
            }
            drawing.Pop();
        }
        source.Clear();
        source.Render(sample);
        var pixels=output!;
        pixels.Lock();
        try {
            int stride=pixels.BackBufferStride;
            source.CopyPixels(new Int32Rect(0,0,w,h),pixels.BackBuffer,stride*h,stride);
            using var surface=SKSurface.Create(new SKImageInfo(w,h,SKColorType.Bgra8888,SKAlphaType.Premul),
                pixels.BackBuffer,stride) ?? throw new InvalidOperationException("Unable to allocate material surface");
            Materials.Draw(surface.Canvas,new SKRect(0,0,w,h),0,b,density);
            surface.Canvas.Flush();
            pixels.AddDirtyRect(new Int32Rect(0,0,w,h));
        }
        finally { pixels.Unlock(); }
        destination=new Rect(-pad,-pad,w/density,h/density);
        corner=Math.Clamp(node.Radius,0,Math.Min(node.Width,node.Height)/2);
        Ready=true;
        InvalidateVisual();
    }

    protected override void OnRender(DrawingContext dc)
    {
        if(!Ready || output==null) return;
        dc.PushClip(new RectangleGeometry(new Rect(RenderSize),corner,corner));
        dc.DrawImage(output,destination);
        dc.Pop();
    }
}
