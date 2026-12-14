using System.IO;
using System.Windows;
using SkiaSharp;

namespace NativeUI;

internal record Shape(uint Id, Rect Box, SKColor Color, string? Label);

// Read only presentation data. The shared C++ engine has already accepted
// the geometry. It remains the sole authority for hit testing.
internal record Snapshot(uint Session, uint View, uint Revision, Rect Box, Shape[] Shapes)
{
    public static Snapshot Decode(byte[] b, Semantic[] semantics)
    {
        using var input = new BinaryReader(new MemoryStream(b, writable: false));
        if (input.ReadUInt32() != 0x32435352 || input.ReadUInt32() != 1 ||
            input.ReadUInt32() != b.Length - 24) throw new InvalidDataException("Invalid Replace header");
        uint session = input.ReadUInt32(), view = input.ReadUInt32(), rev = input.ReadUInt32();
        Rect ReadBox() => new(input.ReadSingle(), input.ReadSingle(), input.ReadSingle(), input.ReadSingle());
        var box = ReadBox();
        uint count = input.ReadUInt32();
        if (count > 4096 || b.Length != 44 + 28 * count) throw new InvalidDataException("Invalid shape count");
        var names = semantics.ToDictionary(s => s.Id);
        var shapes = new Shape[count];
        for (int i = 0; i < count; i++)
        {
            uint id = input.ReadUInt32();
            var bounds = ReadBox();
            var color = new SKColor(input.ReadByte(), input.ReadByte(), input.ReadByte(), input.ReadByte());
            uint flags = input.ReadUInt32();
            names.Remove(id, out var semantic);
            if ((flags == 1) != (semantic is not null) ||
                (semantic is not null && (semantic.Action != "press" || string.IsNullOrWhiteSpace(semantic.Label))))
                throw new InvalidDataException("Inconsistent semantics");
            shapes[i] = new Shape(id, bounds, color, semantic?.Label);
        }
        if (names.Count != 0) throw new InvalidDataException("Unused semantics");
        return new Snapshot(session, view, rev, box, shapes);
    }
}

