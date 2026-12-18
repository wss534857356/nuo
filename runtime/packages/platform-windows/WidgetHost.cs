using System.Globalization;
using System.IO;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using WpfPath = System.Windows.Shapes.Path;

namespace NativeUI;

// A persistent native control per host token. Styling never reconstructs a TextBox.
internal sealed class WidgetHost : Grid, IDisposable
{
    private static readonly DrawingBrush Dots = CreateDots();
    private readonly MainWindow host;
    private readonly Border shadow = new() { IsHitTestVisible=false };
    private readonly Border face = new() { IsHitTestVisible=false };
    private WidgetBackdrop? glass;
    internal bool GlassReady => glass?.Ready == true;
    private readonly Border focus = new() { Visibility=Visibility.Hidden,IsHitTestVisible=false,
        BorderThickness=new Thickness(2),BorderBrush=Brush("#654F40") };
    private readonly TextBlock? text;
    internal ParagraphView? Paragraph { get; private set; }
    private readonly Image? image;
    private readonly VectorLayer? path;
    private TranslateTransform? offset;
    private double dragX,dragY,motionX,motionY;
    private string? pathOverride;
    private readonly TextBlock? placeholder;
    private string lastText="";
    private bool composing;
    private bool dead;
    internal Widget Node { get; private set; }
    // Node is the last full layout. Keep offsets relative to that baseline;
    // drawing, hit testing and automation all follow the WPF RenderTransform.
    internal double VisibleX => Node.X+(offset?.X ?? 0);
    internal double VisibleY => Node.Y+(offset?.Y ?? 0);
    internal string? VisiblePath => pathOverride ?? Node.D;
    internal Button? Button { get; }
    internal TextBox? Input { get; }
    internal SceneView? Scene { get; }
    internal bool Composing => composing;
    internal FrameworkElement Target => (FrameworkElement?)Button ?? Input ?? (FrameworkElement?)Scene ?? (FrameworkElement?)Paragraph ?? this;

    public WidgetHost(MainWindow host, Widget n)
    {
        this.host=host;
        Node=n;
        Children.Add(shadow);
        Children.Add(face);
        switch (n.Kind)
        {
            case "box": break;
            case "path":
                path=new VectorLayer {IsHitTestVisible=false};
                Children.Add(path);
                break;
            case "drag":
                Background=Brushes.Transparent;
                break;
            case "text":
                text=new TextBlock { VerticalAlignment=VerticalAlignment.Center,
                    TextTrimming=TextTrimming.CharacterEllipsis, IsHitTestVisible=false };
                Children.Add(text);
                break;
            case "button":
                Button=new Button { Style=(Style)host.FindResource("SurfaceButton") };
                Button.Click += (_,_) => {
                    if (!dead && IsEnabled) host.Runtime?.Send(new {kind="button", token=Node.Token});
                };
                Children.Add(Button);
                break;
            case "input":
                Input=new TextBox {
                    Background=Brushes.Transparent, Padding=default,BorderThickness=default,
                    TextWrapping=TextWrapping.NoWrap,VerticalContentAlignment=VerticalAlignment.Center,
                    AcceptsReturn=false
                };
                Children.Add(Input);
                placeholder=new TextBlock { VerticalAlignment=VerticalAlignment.Center, Margin=new Thickness(2,0,2,0),
                    IsHitTestVisible=false,TextTrimming=TextTrimming.CharacterEllipsis,Opacity=.7 };
                Children.Add(placeholder);
                Input.TextChanged += (_,_) => Publish();
                Input.PreviewTextInput += (_,e) => {
                    if (!Node.Multiline && Node.Numeric && e.Text.Any(c => !char.IsAsciiDigit(c))) e.Handled=true;
                    EndComposition();
                };
                TextCompositionManager.AddPreviewTextInputStartHandler(Input,(_,_) => composing=true);
                Input.LostKeyboardFocus += (_,_) => EndComposition();
                break;
            case "image":
                image=new Image { Stretch=Stretch.Fill,IsHitTestVisible=false };
                Children.Add(image);
                break;
            case "scene":
                Scene=new SceneView(host,n.Token);
                Children.Add(Scene);
                break;
            default: throw new InvalidDataException("Unknown host primitive: "+n.Kind);
        }
        if (Input!=null || Button!=null)
        {
            Children.Add(focus);
            IsKeyboardFocusWithinChanged += (_,_) => {
                focus.Visibility=IsKeyboardFocusWithin?Visibility.Visible:Visibility.Hidden;
                Placeholder();
            };
        }
        Apply(n);
    }

    internal void Apply(Widget n)
    {
        Widget old=Node;
        bool initial=ReferenceEquals(n,old);
        Node=n;
        Width=Math.Max(0,n.Width);
        Height=Math.Max(0,n.Height);
        Canvas.SetLeft(this,n.X);
        Canvas.SetTop(this,n.Y);
        double radius=Math.Clamp(n.Radius,0,Math.Min(Width,Height)/2);
        var rounded=new CornerRadius(radius);
        Opacity=Math.Clamp(n.Opacity,0,1);
        face.CornerRadius=shadow.CornerRadius=rounded;
        if(n.Backdrop is {} effect) {
            Materials.Validate(effect);
            if(glass==null) Children.Insert(1,glass=new WidgetBackdrop());
            face.Background=glass.Ready ? null : Brush(effect.Fallback);
        } else {
            if(glass!=null) {
                glass.Clear();
                Children.Remove(glass);
                glass=null;
            }
            face.Background=n.EndColor==null?Brush(n.Background):
                new LinearGradientBrush(ColorOf(n.Background),ColorOf(n.EndColor),new Point(.5,0),new Point(.5,1));
        }
        face.BorderThickness=new Thickness(Math.Max(0,n.BorderWidth));
        face.BorderBrush=Brush(n.BorderColor);
        shadow.Visibility=n.Shadow==null?Visibility.Collapsed:Visibility.Visible;
        shadow.Background=Brush(n.Shadow);
        shadow.RenderTransform=new TranslateTransform(0,n.ShadowY);
        focus.Margin=new Thickness(-3);
        focus.CornerRadius=new CornerRadius(radius+3);
        var color=Brush(n.Color??"#252525");
        if (n.Kind=="box")
        {
            if (!n.Grid) face.Child=null;
            else
            {
                var dotted=face.Child as Border ?? new Border {Background=Dots, IsHitTestVisible=false};
                dotted.CornerRadius=rounded;
                // The tile phase starts at the outer box, independent of the border.
                dotted.Margin=new Thickness(-Math.Max(0,n.BorderWidth));
                face.Child=dotted;
            }
        }
        if (path!=null) path.SetStyle(n,color);
        if (n.Kind=="drag") Cursor=n.Cursor=="crosshair"?Cursors.Cross:Cursors.Hand;
        var weight=FontWeightsFor(n.Weight);
        var align=n.TextAlign switch { "right"=>TextAlignment.Right,"center"=>TextAlignment.Center,_=>TextAlignment.Left };
        var fontSize=Math.Max(1,n.FontSize);
        if (Button!=null)
        {
            Button.Tag=rounded;
            Button.FontWeight=weight;
            Button.FontSize=fontSize;
            Button.Foreground=color;
            Button.IsTabStop=!string.IsNullOrEmpty(n.Label) || !string.IsNullOrEmpty(n.Text);
            Button.Focusable=Button.IsTabStop;
            if (initial || old.Text!=n.Text || old.Icon!=n.Icon || old.Src!=n.Src || old.IconSize!=n.IconSize ||
                old.IconFill!=n.IconFill || old.Color!=n.Color || old.Pixelated!=n.Pixelated)
                Button.Content=ButtonLabel(n,color);
            if (string.IsNullOrEmpty(n.Text)) Button.ToolTip=n.Label;
            AutomationProperties.SetItemStatus(Button,n.Selected?"已选中":"");
        }
        if (Input!=null)
        {
            Input.FontWeight=weight;
            Input.FontSize=fontSize;
            Input.Foreground=color;
            Input.MaxLength=Math.Max(0,n.MaxLength);
            Input.TextAlignment=align;
            placeholder!.Text=n.Placeholder??"";
            if (Input.AcceptsReturn!=n.Multiline)
            {
                Input.AcceptsReturn=n.Multiline;
                Input.TextWrapping=n.Multiline?TextWrapping.Wrap:TextWrapping.NoWrap;
                Input.VerticalContentAlignment=n.Multiline?VerticalAlignment.Top:VerticalAlignment.Center;
                Input.VerticalScrollBarVisibility=n.Multiline?ScrollBarVisibility.Auto:ScrollBarVisibility.Hidden;
                Input.Padding=n.Multiline?new Thickness(8):default;
                placeholder.TextWrapping=Input.TextWrapping;
                placeholder.VerticalAlignment=Input.VerticalContentAlignment;
                placeholder.Margin=n.Multiline?new Thickness(10,8,10,8):new Thickness(2,0,2,0);
            }
            placeholder.TextAlignment=align;
            placeholder.FontSize=fontSize;
            placeholder.FontWeight=weight;
            placeholder.Foreground=color;
            // Never clobber a text composition or reset an unchanged selection.
            if (!composing && (initial || n.Text!=old.Text || n.Multiline!=old.Multiline))
            {
                lastText=n.Text??"";
                if (EditorText(Input)!=lastText)
                {
                    int start=Input.SelectionStart, length=Input.SelectionLength;
                    Input.Text=n.Multiline?lastText.Replace("\n","\r\n"):lastText;
                    Input.Select(Math.Min(start,Input.Text.Length),length);
                }
            }
            Placeholder();
        }
        if (text!=null)
        {
            if (n.Paragraph!=null)
            {
                if (Paragraph==null)
                {
                    Children.Remove(text);
                    Paragraph=new ParagraphView(host);
                    Children.Add(Paragraph);
                }
                Paragraph.Set(n,color);
                AutomationProperties.SetHelpText(Paragraph,n.Text??"");
            }
            else
            {
                if (Paragraph!=null)
                {
                    Children.Remove(Paragraph);
                    Paragraph=null;
                    Children.Add(text);
                }
                text.Text=n.Text??"";
                text.Foreground=color;
                text.FontSize=fontSize;
                text.FontWeight=weight;
                text.TextAlignment=align;
            }
        }
        if (image!=null) SetImage(image,n);
        if (Scene!=null) Scene.StyleFrom(n);
        var target=Target;
        AutomationProperties.SetName(target,n.Label??(n.Kind=="input"?n.Placeholder:n.Text)??"");
        AutomationProperties.SetAutomationId(target,n.TestId??"host-"+n.Token);
        AutomationProperties.SetLiveSetting(target,n.Live?
            System.Windows.Automation.AutomationLiveSetting.Polite:System.Windows.Automation.AutomationLiveSetting.Off);
    }

    internal void RefreshGlass(Widget[] order,int index)
    {
        if (glass==null || Node.Backdrop==null) return;
        try { glass.Update(this,order,index,host.Nodes); }
        catch(Exception e) when(e is InvalidOperationException or OutOfMemoryException or ArgumentException) {
            glass.Clear();
            System.Diagnostics.Trace.TraceWarning(e.Message);
        }
        face.Background=glass.Ready ? null : Brush(Node.Backdrop.Fallback);
    }

    internal void Interact(bool modal)
    {
        IsEnabled=!Node.Disabled && (!modal || Node.Modal);
        IsHitTestVisible=IsEnabled && (Input!=null || Button!=null || Scene?.Interactive==true || Node.Kind=="drag");
    }

    internal void Shift(double x,double y)
    {
        dragX=x;
        dragY=y;
        UpdateOffset();
    }

    internal void Motion(double x,double y,double? opacity)
    {
        motionX=x;
        motionY=y;
        Opacity=opacity??Math.Clamp(Node.Opacity,0,1);
        UpdateOffset();
    }

    private void UpdateOffset()
    {
        if (offset==null) RenderTransform=offset=new TranslateTransform();
        offset.X=dragX+motionX;
        offset.Y=dragY+motionY;
    }

    internal void ReplacePath(string d,Geometry geometry)
    {
        path!.Draw(geometry);
        pathOverride=d;
    }

    internal void RestorePlacement()
    {
        if (offset!=null) Shift(0,0);
        if (pathOverride!=null)
        {
            path!.Draw(path.Original);
            pathOverride=null;
        }
    }

    // The visual owns only drawing commands. Replacing a curve does not
    // invalidate the measure/arrange pass of the enclosing controls.
    private sealed class VectorLayer : FrameworkElement
    {
        private readonly DrawingVisual ink=new();
        private Pen? pen;
        private Brush? fill;
        internal Geometry Original { get; private set; } = Geometry.Empty;

        public VectorLayer() => AddVisualChild(ink);
        protected override int VisualChildrenCount => 1;
        protected override Visual GetVisualChild(int index) => index==0?ink:throw new ArgumentOutOfRangeException(nameof(index));

        internal void SetStyle(Widget n,Brush stroke)
        {
            pen=new Pen(stroke,Math.Max(0,n.StrokeWidth)) {
                LineJoin=PenLineJoin.Round, StartLineCap=PenLineCap.Round, EndLineCap=PenLineCap.Round
            };
            pen.Freeze();
            fill=string.IsNullOrEmpty(n.Fill)?null:Brush(n.Fill);
            Original=string.IsNullOrEmpty(n.D)?Geometry.Empty:Geometry.Parse(n.D);
            Draw(Original);
        }

        internal void Draw(Geometry g)
        {
            using var context=ink.RenderOpen();
            context.DrawGeometry(fill,pen,g);
        }
    }

    private object ButtonLabel(Widget n, Brush color)
    {
        if (n.Icon==null && n.Src==null) return n.Text??"";
        var row=new StackPanel { Orientation=Orientation.Horizontal, IsHitTestVisible=false };
        double size=Math.Max(1,n.IconSize);
        if (n.Src!=null)
        {
            var img=new Image { Width=size,Height=size,Stretch=Stretch.Fill };
            SetImage(img,n);
            row.Children.Add(img);
        }
        else
        {
            var vector=new Canvas { Width=24, Height=24 };
            vector.Children.Add(new WpfPath {
                Data=Geometry.Parse(n.Icon!), Stroke=n.IconFill?null:color,Fill=n.IconFill?color:null,
                StrokeThickness=1.9, StrokeLineJoin=PenLineJoin.Round,StrokeStartLineCap=PenLineCap.Round,
                StrokeEndLineCap=PenLineCap.Round
            });
            row.Children.Add(new Viewbox { Width=size,Height=size, Child=vector });
        }
        if (!string.IsNullOrEmpty(n.Text)) row.Children.Add(new TextBlock {
            Text=n.Text,Margin=new Thickness(8,0,0,0), VerticalAlignment=VerticalAlignment.Center
        });
        return row;
    }

    private void SetImage(Image item,Widget n)
    {
        item.Source=n.Src==null?null:host.ImageFor(n.Src);
        RenderOptions.SetBitmapScalingMode(item,n.Pixelated?BitmapScalingMode.NearestNeighbor:BitmapScalingMode.HighQuality);
    }

    private void Placeholder()
    {
        if (placeholder!=null && Input!=null)
            placeholder.Visibility=Input.Text.Length==0 && !Input.IsKeyboardFocused?
                Visibility.Visible:Visibility.Collapsed;
    }
    private void EndComposition()
    {
        if (!composing) return;
        composing=false;
        Dispatcher.BeginInvoke(System.Windows.Threading.DispatcherPriority.Input,Publish);
    }
    // Keep WPF's native CRLF and selection offsets in the control. A React
    // echo of the same LF value must not replace text or clear undo history.
    private string EditorText(TextBox input) =>
        Node.Multiline?input.Text.Replace("\r\n","\n").Replace('\r','\n'):input.Text;

    private void Publish()
    {
        Placeholder();
        if (dead || composing || Input==null) return;
        var value=EditorText(Input);
        if (lastText==value) return;
        lastText=value;
        host.Runtime?.Send(new {kind="input",token=Node.Token,value=lastText});
    }

    public void Dispose()
    {
        dead=true;
        glass?.Clear();
        Scene?.Dispose();
    }

    internal static FontWeight FontWeightsFor(int weight) => FontWeight.FromOpenTypeWeight(Math.Clamp(weight,1,999));

    internal static Color ColorOf(string? css)
    {
        if (string.IsNullOrEmpty(css) || css=="transparent") return Colors.Transparent;
        if (!css.StartsWith('#') || css.Length is not (7 or 9))
            throw new InvalidDataException("Expected #rrggbb or #rrggbbaa.");
        var rgb=Convert.FromHexString(css.AsSpan(1));
        return Color.FromArgb(rgb.Length==4?rgb[3]:(byte)255,rgb[0],rgb[1],rgb[2]);
    }
    private static SolidColorBrush Brush(string? css)
    {
        var brush=new SolidColorBrush(ColorOf(css));
        brush.Freeze();
        return brush;
    }
    private static DrawingBrush CreateDots()
    {
        var tile=new Rect(0,0,22,22);
        var dots=new DrawingBrush(new GeometryDrawing(Brush("#CDD6D3"),null,
            new EllipseGeometry(new Point(11,11),1,1))) {
            Viewport=tile,Viewbox=tile,TileMode=TileMode.Tile,
            ViewportUnits=BrushMappingMode.Absolute,ViewboxUnits=BrushMappingMode.Absolute
        };
        dots.Freeze();
        return dots;
    }
}
