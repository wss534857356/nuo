using System.IO;
using System.Windows;
using SkiaSharp;

namespace NativeUI;

internal record Shape(uint Id, Rect Box, SKColor Color, string? Label);

// Read only presentation data. The shared C++ engine has already accepted
// the geometry. It remains the sole authority for hit testing.
internal record Snapshot(uint Session, uint View, uint Revision, Rect Box, Shape[] Shapes,
    uint BaseRevision, int Removed, int Puts, Rect? Damage)
{
    internal SceneBackdrop[] Backdrops { get; init; } = [];
    public static Snapshot Decode(byte[] b, Semantic[] semantics, Snapshot? active)
    {
        using var input = new BinaryReader(new MemoryStream(b, writable: false));
        if (b.Length is <24 or >131072 || input.ReadUInt32()!=0x32435352)
            throw new InvalidDataException("Invalid scene frame");
        uint kind=input.ReadUInt32(); // kind:u16 followed by a zero reserved field
        if (kind is not (1 or 6) || input.ReadUInt32()!=b.Length-24)
            throw new InvalidDataException("Invalid presentation header");
        uint session = input.ReadUInt32(), view = input.ReadUInt32(), rev = input.ReadUInt32();
        bool same=active!=null && active.Session==session && active.View==view;
        if (session==0 || view==0 || rev==0 || (same && rev<=active!.Revision) || semantics.Length>4096)
            throw new InvalidDataException("Invalid presentation stamp or semantics");
        var names = semantics.ToDictionary(s => s.Id);

        Rect ReadBox()
        {
            float x=input.ReadSingle(),y=input.ReadSingle(),w=input.ReadSingle(),h=input.ReadSingle();
            if (!(Math.Abs(x)<=1e6 && Math.Abs(y)<=1e6 && w>0 && h>0 && w<=1e6 && h<=1e6))
                throw new InvalidDataException("Invalid rectangle");
            return new Rect(x,y,w,h);
        }
        string? Label(uint id,bool interactive)
        {
            names.Remove(id, out var semantic);
            if (interactive != (semantic is not null) ||
                (semantic is not null && (semantic.Action != "press" || string.IsNullOrWhiteSpace(semantic.Label))))
                throw new InvalidDataException("Inconsistent semantics");
            return semantic?.Label;
        }
        var changed=new HashSet<uint>();
        Shape ReadShape()
        {
            uint id=input.ReadUInt32();
            if (id==0 || !changed.Add(id)) throw new InvalidDataException("Invalid or duplicate ID");
            var bounds=ReadBox();
            var color=new SKColor(input.ReadByte(),input.ReadByte(),input.ReadByte(),input.ReadByte());
            uint flags=input.ReadUInt32();
            if (flags>1) throw new InvalidDataException("Invalid rectangle flags");
            return new Shape(id,bounds,color,Label(id,flags==1));
        }
        if (kind==1)
        {
            var box=ReadBox();
            uint count=input.ReadUInt32();
            if (count>4096 || b.Length!=44+28*count) throw new InvalidDataException("Invalid shape count");
            var shapes=new Shape[count];
            for (int i=0;i<shapes.Length;i++) shapes[i]=ReadShape();
            if (names.Count!=0) throw new InvalidDataException("Unused semantics");
            return new Snapshot(session,view,rev,box,shapes,0,0,0,null);
        }

        uint basis=input.ReadUInt32(),final=input.ReadUInt32(),removed=input.ReadUInt32(),puts=input.ReadUInt32();
        if (active==null || !same || basis!=active.Revision ||
            final>4096 || removed>active.Shapes.Length || puts>final || b.Length!=40+removed*4+puts*32)
            throw new InvalidDataException("Invalid mutation base or length");

        // Build a candidate only. A put may replace or move an existing item.
        // Survivors keep their relative order and fill the remaining positions.
        var next=new Shape[final];
        var damage=Rect.Empty;
        void Include(Shape shape) { if (shape.Color.Alpha!=0) damage.Union(shape.Box); }
        for (int i=0;i<removed;i++)
        {
            var id=input.ReadUInt32();
            if (id==0 || !changed.Add(id)) throw new InvalidDataException("Invalid removal");
        }
        int prior=-1;
        for (int i=0;i<puts;i++)
        {
            uint index=input.ReadUInt32();
            if (index>=final || index<=prior) throw new InvalidDataException("Invalid put index");
            prior=(int)index;
            next[index]=ReadShape();
            Include(next[index]);
        }
        int hole=0;
        foreach (var old in active.Shapes)
        {
            if (changed.Remove(old.Id)) { Include(old);continue; }
            while (hole<next.Length && next[hole]!=null) hole++;
            if (hole==next.Length) throw new InvalidDataException("Too many survivors");
            string? label=Label(old.Id,old.Label!=null);
            next[hole++]=label==old.Label ? old : old with {Label=label};
        }
        // Remaining changed IDs are inserts. Any that are not in a put slot
        // identify an attempted deletion of a nonexistent node.
        if (changed.Count!=0)
            foreach(var item in next)
                if (item!=null) changed.Remove(item.Id);
        if (changed.Count!=0 || Array.IndexOf(next,null)>=0)
            throw new InvalidDataException("Missing removal or inconsistent final count");
        if (names.Count != 0) throw new InvalidDataException("Unused semantics");
        return new Snapshot(session,view,rev,active.Box,next,basis,(int)removed,(int)puts,damage);
    }
}

