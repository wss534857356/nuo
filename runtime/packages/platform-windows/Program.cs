using System.IO;
using System.Windows;

namespace NativeUI;

internal static class Program
{
    [STAThread]
    static int Main(string[] args)
    {
        bool verify=args.Length>0 && args[0]=="--verify";
        if (verify && args.Length!=3) return 2;
        string? output=verify? Path.GetFullPath(args[1]):null;
        if (output != null) Directory.CreateDirectory(output);
        try
        {
            var app=new Application();
            var win=new MainWindow(Manifest.Read(),verify);
            if (output!=null)
            {
                app.ShutdownMode=ShutdownMode.OnExplicitShutdown;
                bool started=false;
                win.ContentRendered += async (_,_) => {
                    if (started) return;
                    started=true;
                    try
                    {
                        await new Verification(win,output).Run(args[2]);
                        app.Shutdown(0);
                    }
                    catch(Exception e)
                    {
                        File.WriteAllText(Path.Combine(output,"failure.log"),e.ToString());
                        app.Shutdown(1);
                    }
                };
            }
            return app.Run(win);
        }
        catch(Exception e)
        {
            if (output!=null) File.WriteAllText(Path.Combine(output,"failure.log"),e.ToString());
            else MessageBox.Show(e.Message,"应用启动失败",MessageBoxButton.OK,MessageBoxImage.Error);
            return 1;
        }
    }
}
