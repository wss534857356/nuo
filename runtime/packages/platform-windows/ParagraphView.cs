using System.Globalization;
using System.IO;
using System.Windows;
using System.Windows.Automation.Peers;
using System.Windows.Media;

namespace NativeUI;

// Both the bridge and the painter use the identical WPF font, fallback and
// fractional advance. Line breaking and justification are already in PTX1.
internal readonly struct RunStyle(MainWindow window,double fontSize,int weight,double? dpi=null)
{
    private readonly Typeface face=new(window.FontFamily,FontStyles.Normal,
        WidgetHost.FontWeightsFor(weight),FontStretches.Normal);
    private readonly double pixelsPerDip=dpi ?? VisualTreeHelper.GetDpi(window.Page).PixelsPerDip;
    private readonly double size=Math.Max(1,fontSize);

    internal FormattedText Shape(string text,Brush? ink=null) => new(
        text,CultureInfo.CurrentUICulture,FlowDirection.LeftToRight,face,size,
        ink??Brushes.Black,pixelsPerDip) {MaxLineCount=1,Trimming=TextTrimming.None};
}

internal record PaintedRun(string Text,double X,double Width,double LocalX,double Top);
internal record PaintedLine(string Text,double X,double Y,double Width,double Height,
    double Baseline,PaintedRun[] Runs);

internal sealed class ParagraphView : FrameworkElement
{
    private readonly DrawingVisual content=new();
    private readonly MainWindow host;
    private Widget? current;
    private Brush ink=Brushes.Black;
    private double dpi;
    internal List<PaintedLine>? VisibleLines { get; private set; }

    internal ParagraphView(MainWindow window)
    {
        host=window;
        IsHitTestVisible=false;
        ClipToBounds=true;
        AddVisualChild(content);
    }
    protected override int VisualChildrenCount => 1;
    protected override Visual GetVisualChild(int index) =>
        index==0 ? content : throw new ArgumentOutOfRangeException(nameof(index));

    // Publish one semantic node for the original content, including any part
    // that was truncated. Visual line fragments must not become separate stops.
    protected override AutomationPeer OnCreateAutomationPeer() => new ParagraphPeer(this);
    private sealed class ParagraphPeer(ParagraphView owner) : FrameworkElementAutomationPeer(owner)
    {
        protected override string GetClassNameCore() => nameof(ParagraphView);
        protected override AutomationControlType GetAutomationControlTypeCore() => AutomationControlType.Text;
    }

    protected override void OnDpiChanged(DpiScale oldDpi,DpiScale newDpi)
    {
        base.OnDpiChanged(oldDpi,newDpi);
        if (current!=null && dpi!=newDpi.PixelsPerDip) Set(current,ink,newDpi.PixelsPerDip);
    }

    internal void Set(Widget node,Brush color,double? newDpi=null)
    {
        var p=node.Paragraph!;
        if (p.LineHeight<=0 || p.Lines==null) throw new InvalidDataException("Invalid paragraph");
        current=node;
        ink=color;
        dpi=newDpi??VisualTreeHelper.GetDpi(host.Page).PixelsPerDip;
        var style=new RunStyle(host,node.FontSize,node.Weight,dpi);
        VisibleLines=host.Store.Sandbox?[]:null;
        var cache=new Dictionary<string,FormattedText>(StringComparer.Ordinal);
        FormattedText Shape(string value)
        {
            if (!cache.TryGetValue(value,out var t))
                cache[value]=t=style.Shape(value,color);
            return t;
        }

        using var drawing=content.RenderOpen();
        foreach (var line in p.Lines)
        {
            // Preserve whole-line shaping unless the caller specified gap positions.
            var runs=line.Runs is {Length:>0} ? line.Runs : [new ParagraphRun(line.Text,0)];
            double ascent=0,descent=0,width=0;
            foreach (var run in runs)
            {
                var t=Shape(run.Text);
                ascent=Math.Max(ascent,t.Baseline);
                descent=Math.Max(descent,t.Height-t.Baseline);
                width=Math.Max(width,run.X+t.WidthIncludingTrailingWhitespace);
            }
            double baseline=line.Y+(p.LineHeight-ascent-descent)/2+ascent;
            PaintedRun[]? painted=VisibleLines==null?null:new PaintedRun[runs.Length];
            for (int i=0;i<runs.Length;i++)
            {
                var run=runs[i];
                var t=Shape(run.Text);
                var point=new Point(line.X+run.X,baseline-t.Baseline);
                drawing.DrawText(t,point);
                if (painted!=null) painted[i]=new PaintedRun(run.Text,run.X,t.WidthIncludingTrailingWhitespace,point.X,point.Y);
            }
            if (painted!=null)
                VisibleLines!.Add(new PaintedLine(line.Text,line.X,line.Y,width,p.LineHeight,baseline,painted));
        }
    }
}
