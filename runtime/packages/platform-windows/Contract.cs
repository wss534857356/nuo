using System.Text.Json;
using System.IO;

namespace NativeUI;

// Mirrors packages/runtime/host.ts. The native layer receives the final
// absolute DIP rectangles. These are data contracts, not platform layout rules.
internal record Manifest(string Id, string Title, double Width, double Height,
    double MinWidth, double MinHeight, string? Icon, string? StorageKey)
{
    internal static Manifest Read()
    {
        var manifest = JsonSerializer.Deserialize<Manifest>(
            File.ReadAllText(Path.Combine(AppContext.BaseDirectory,"app.json")), RuntimeHost.Json)
            ?? throw new InvalidDataException("Invalid app.json");
        if (string.IsNullOrWhiteSpace(manifest.Id) || string.IsNullOrWhiteSpace(manifest.Title)
            || manifest.MinHeight<=0 || manifest.MinWidth<=0 || manifest.Width<manifest.MinWidth
            || manifest.Height<manifest.MinHeight)
            throw new InvalidDataException("Invalid application id or window dimensions.");
        return manifest;
    }
}

internal sealed record Widget
{
    public required string Kind { get; init; }
    public required int Token { get; init; }
    public double X { get; init; }
    public double Y { get; init; }
    public double Width { get; init; }
    public double Height { get; init; }
    public string? Background { get; init; }
    public Backdrop? Backdrop { get; init; }
    public string? EndColor { get; init; }
    public string? BorderColor { get; init; }
    public string? Shadow { get; init; }
    public string? Color { get; init; }
    public string? Placeholder { get; init; }
    public string? Text { get; init; }
    public Paragraph? Paragraph { get; init; }
    public string? Label { get; init; }
    public string? TestId { get; init; }
    public string? Icon { get; init; }
    public string? D { get; init; }
    public string? Fill { get; init; }
    public string? Cursor { get; init; }
    public string? Src { get; init; }
    public string? TextAlign { get; init; }
    public double Opacity { get; init; } = 1;
    public double FontSize { get; init; } = 16;
    public int Weight { get; init; } = 400;
    public double BorderWidth { get; init; }
    public double StrokeWidth { get; init; } = 1;
    public double Radius { get; init; }
    public double ShadowY { get; init; } = 3;
    public double IconSize { get; init; } = 20;
    public int MaxLength { get; init; }
    public bool IconFill { get; init; }
    public bool Numeric { get; init; }
    public bool Multiline { get; init; }
    public bool Disabled { get; init; }
    public bool Selected { get; init; }
    public bool Pixelated { get; init; }
    public bool ShowIds { get; init; }
    public bool Grid { get; init; }
    public bool Modal { get; init; }
    public bool Live { get; init; }
}
internal record TextRequest(string Text, double FontSize=16, int Weight=400);
internal record Paragraph(double LineHeight,bool Truncated,ParagraphLine[] Lines,string? Engine=null);
internal record ParagraphLine(string Text,double X,double Y,double Width,ParagraphRun[]? Runs);
internal record ParagraphRun(string Text,double X);
internal record HostFrame(string Title, Widget[] Nodes, double? Progress, bool Paused, bool Modal);
internal record DragPatch(int[] Tokens, double Dx, double Dy, DragPath[] Paths);
internal record DragPath(int Token, string D);
internal record Semantic(uint Id, string Label, string Action);
internal record Backdrop(double Sigma,double Saturation,string Tint,string Fallback);
internal record SceneBackdrop(int At,double X,double Y,double Width,double Height,double Radius,
    double Sigma,double Saturation,string Tint,string Fallback) : Backdrop(Sigma,Saturation,Tint,Fallback);
internal record MotionPatch(int Token,double Dx,double Dy,double? Opacity);
