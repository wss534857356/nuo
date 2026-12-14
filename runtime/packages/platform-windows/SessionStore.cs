using System.IO;
using System.Text;

namespace NativeUI;

internal sealed class SessionStore
{
    private readonly string path;
    internal SessionStore(Manifest manifest, bool verify)
    {
        Sandbox = verify;
        string key = manifest.StorageKey ?? manifest.Id;
        if (string.IsNullOrWhiteSpace(key) || key is "." or ".." ||
            key.IndexOfAny(Path.GetInvalidFileNameChars()) != -1)
            throw new InvalidDataException("Storage key must be one directory name.");
        var directory = verify
            ? Path.Combine(Path.GetTempPath(),"nativeui-"+Guid.NewGuid().ToString("N"))
            : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), key);
        path = Path.Combine(directory, "session.json");
    }

    internal bool Sandbox { get; }
    internal int Writes { get; private set; }

    internal string Read()
    {
        if (!File.Exists(path)) return "";
        if (new FileInfo(path).Length > 1048576) throw new InvalidDataException("存档大小异常。");
        return File.ReadAllText(path, Encoding.UTF8);
    }
    internal void Write(string json)
    {
        var bytes = Encoding.UTF8.GetBytes(json);
        if (bytes.Length > 1048576) throw new InvalidDataException("存档大小超限。");
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        string tmp = path + "." + Environment.ProcessId + ".new";
        using (var file = new FileStream(tmp, FileMode.Create, FileAccess.Write, FileShare.None))
        {
            file.Write(bytes);
            file.Flush(flushToDisk:true);
        }
        File.Move(tmp,path,overwrite:true);
        Writes++;
    }
}
