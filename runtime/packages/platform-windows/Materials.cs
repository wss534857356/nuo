using System.IO;
using System.Windows;
using SkiaSharp;

namespace NativeUI;

internal static class Materials
{
    internal static void Validate(Backdrop b)
    {
        if (!double.IsFinite(b.Sigma) || b.Sigma is <0 or >128 ||
            !double.IsFinite(b.Saturation) || b.Saturation is <0 or >4 ||
            b.Tint==null || b.Fallback==null || b.Fallback.Length!=7)
            throw new InvalidDataException("Invalid backdrop");
        _=WidgetHost.ColorOf(b.Tint);
        _=WidgetHost.ColorOf(b.Fallback);
    }

    internal static void Validate(SceneBackdrop[] effects,int count)
    {
        if(effects.Length>64) throw new InvalidDataException("Too many backdrop filters");
        int prior=0;
        foreach(var b in effects)
        {
            Validate(b);
            if(b.At<prior || b.At>count || !(Math.Abs(b.X)<=1e6 && Math.Abs(b.Y)<=1e6 &&
                b.Width>0 && b.Width<=1e6 && b.Height>0 && b.Height<=1e6 && b.Radius>=0 && b.Radius<=1e6))
                throw new InvalidDataException("Invalid backdrop bounds or paint order");
            prior=b.At;
        }
    }

    // Same order as CanvasKit. The filter initializes a temporary layer from
    // previously painted content. Never filter the sharp foreground.
    internal static void Draw(SKCanvas c, SKRect rect, double radius, Backdrop b, double scale)
    {
        float r=(float)Math.Min(radius,Math.Min(rect.Width,rect.Height)/2);
        c.Save();
        try
        {
            using var clip=new SKRoundRect(rect,r,r);
            c.ClipRoundRect(clip,SKClipOperation.Intersect,true);
            bool reduced=SystemParameters.HighContrast;
            if (!reduced && (b.Sigma>0 || b.Saturation!=1)) {
                float sigma=(float)(b.Sigma*scale), s=(float)b.Saturation;
                float red=.213f*(1-s), green=.715f*(1-s), blue=.072f*(1-s);
                using var blur=sigma>0 ? SKImageFilter.CreateBlur(sigma,sigma,SKShaderTileMode.Mirror) : null;
                using var color=s!=1 ? SKColorFilter.CreateColorMatrix(new float[] {
                    red+s,green,blue,0,0, red,green+s,blue,0,0, red,green,blue+s,0,0, 0,0,0,1,0
                }) : null;
                using var combined=color!=null ? SKImageFilter.CreateColorFilter(color,blur) : null;
                var filter=combined??blur;
                if (filter!=null) {
                    var layer=new SKCanvasSaveLayerRec {Bounds=rect,Backdrop=filter};
                    c.SaveLayer(layer);
                    c.Restore();
                } else reduced=true;
            }
            var tint=WidgetHost.ColorOf(reduced?b.Fallback:b.Tint);
            using var paint=new SKPaint { Color=new SKColor(tint.R,tint.G,tint.B,tint.A) };
            c.DrawRect(rect,paint);
        }
        finally { c.Restore(); }
    }
}
