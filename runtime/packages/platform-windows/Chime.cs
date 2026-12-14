using System.IO;
using System.Media;
using System.Text;

namespace NativeUI;

// A brief major chord with staggered attacks. Generated PCM stays in memory.
internal static class Chime
{
    internal static readonly byte[] Wave = Synthesize();
    private static byte[] Synthesize()
    {
        const int sampleRate = 44100, samples = sampleRate * 2;
        using var memory = new MemoryStream();
        using var w = new BinaryWriter(memory, Encoding.ASCII, leaveOpen:true);
        w.Write("RIFF"u8);
        w.Write(36 + samples*2);
        w.Write("WAVEfmt "u8);
        w.Write(16);
        w.Write((short)1);
        w.Write((short)1);
        w.Write(sampleRate);
        w.Write(sampleRate*2);
        w.Write((short)2);
        w.Write((short)16);
        w.Write("data"u8);
        w.Write(samples*2);
        static double Bell(double time, double hz)
        {
            if (time <= 0) return 0;
            double gain = (1 - Math.Exp(-time*145)) * Math.Exp(-time*3.8);
            double phase = Math.Tau*hz*time;
            return gain * (Math.Sin(phase) + .14 * Math.Sin(2.01*phase)*Math.Exp(-time*6));
        }
        for (int i=0; i<samples; i++)
        {
            double t = (double)i / sampleRate;
            double sample = Bell(t,523.251) + .83*Bell(t-.18,659.255) + .72*Bell(t-.36,783.991);
            w.Write((short)(sample * 9200 * Math.Min(1,(2-t)*30)));
        }
        w.Flush();
        return memory.ToArray();
    }

    public static async Task PlayAsync()
    {
        await Task.Run(() => {
            using var stream = new MemoryStream(Wave,writable:false);
            using var player = new SoundPlayer(stream);
            player.PlaySync();
        });
    }
}
