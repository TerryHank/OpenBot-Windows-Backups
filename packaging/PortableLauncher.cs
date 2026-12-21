using System;
using System.IO;
using System.Diagnostics;
using System.Windows.Forms;
using System.Reflection;
[assembly:AssemblyTitle("OpenBot")]
[assembly:AssemblyProduct("OpenBot")]
[assembly:AssemblyDescription("OpenBot desktop with channel blueprints")]
[assembly:AssemblyVersion("9.0.3.0")]
[assembly:AssemblyFileVersion("9.0.3")]
[assembly:AssemblyInformationalVersion("9.0.3")]
class OpenBot {
  static string Full(params string[] parts) {return Path.GetFullPath(Path.Combine(parts));}
  static void Require(string path) {if (!File.Exists(path)) throw new FileNotFoundException("Missing OpenBot dependency: "+path);}
  [STAThread] static int Main(string[] args) {
    bool check=args.Length==1 && args[0]=="--verify";
    try {
      string root=AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
      string locator=Full(root,"profile.path");
      string profile=Full(root,"profile");
      if (File.Exists(locator)) {
        string selected=File.ReadAllText(locator).Trim();
        if (!Path.IsPathRooted(selected)) throw new InvalidDataException("OpenBot profile path must be absolute.");
        profile=Full(selected);
      } else {
        Directory.CreateDirectory(Full(profile,"home"));
        Directory.CreateDirectory(Full(profile,"user-data"));
        File.WriteAllText(locator,profile+Environment.NewLine);
      }
      if (!Directory.Exists(Full(profile,"user-data")) || !Directory.Exists(Full(profile,"home")))
        throw new DirectoryNotFoundException("Cannot find the existing OpenBot profile.");
      string src=Full(root,"app"), home=Full(profile,"home"), data=Full(profile,"user-data");
      string electron=Full(root,"runtime","electron.exe");
      foreach(string file in new string[]{electron,Full(src,"out","main","start.js"),Full(src,"out","renderer","index.html"),Full(root,"node.exe"),Full(root,"dsh","node_modules","@deepseek-ai","dsh","lib","bin.js")})Require(file);
      var pi=new ProcessStartInfo(electron,"\""+src+"\" --user-data-dir=\""+data+"\"");
      pi.UseShellExecute=false;
      pi.WorkingDirectory=src;
      var env=pi.EnvironmentVariables;
      env.Clear();
      foreach(string key in new string[]{"OS","WINDIR","SYSTEMROOT","SYSTEMDRIVE","COMSPEC","PATHEXT","NUMBER_OF_PROCESSORS","PROCESSOR_ARCHITECTURE","USERNAME","USERDOMAIN","PROGRAMFILES","PROGRAMFILES(X86)","PROGRAMDATA","PUBLIC","COMMONPROGRAMFILES","SYSTEMDIRECTORY"}) {
        string val=Environment.GetEnvironmentVariable(key); if(!String.IsNullOrEmpty(val))env[key]=val;
      }
      env["PATH"]=string.Join(";",new string[]{root,Full(root,"cli","pi","bin"),Full(root,"cli","opencode","bin"),Full(root,"dsh","node_modules",".bin"),Environment.GetEnvironmentVariable("PATH")});
      env["OPENBOT_LOCAL_ROOT"]=root;
      env["OPENBOT_CHANNEL_BLUEPRINT"]="1";
      env["OPENBOT_BETA_HOME"]=home;
      env["OPENBOT_BOARD_WORKER"]=Full(src,"out","board","worker.py");
      env["OPENBOT_BOARD_PYTHON"]=Full(root,"python","python.exe");
      if(check){
        Require(env["OPENBOT_BOARD_WORKER"]);
        Require(env["OPENBOT_BOARD_PYTHON"]);
      }
            string openCode=Full(root,"cli","opencode","bin","opencode.exe");
      if (File.Exists(openCode)) env["OPENBOT_OPENCODE_PATH"]=openCode;
      string gitHome=Environment.GetEnvironmentVariable("OPENBOT_PI_GIT_BIN");
      if (!String.IsNullOrEmpty(gitHome) && File.Exists(Full(gitHome,"bash.exe"))) env["OPENBOT_PI_GIT_BIN"]=gitHome;
      else {
        string gitBin=Full(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),"Git","bin");
        if (File.Exists(Full(gitBin,"bash.exe"))) env["OPENBOT_PI_GIT_BIN"]=gitBin;
      }
      env["OPENBOT_LOCAL_DSH_HOME"]=Full(profile,"harness");
      env["OPENBOT_AUTH_API_URL"]="https://api.openbot.run";
      env["HOME"]=home;env["USERPROFILE"]=home;
      env["APPDATA"]=Full(home,"AppData","Roaming");env["LOCALAPPDATA"]=Full(home,"AppData","Local");
      env["TMP"]=Full(home,"Temp");env["TEMP"]=env["TMP"];env["CODEX_HOME"]=Full(home,".codex");
      env["DSH_HOME"]=Full(home,".dsh");env["OPENBOT_AUTOMATION_DIR"]=Full(data,"automation");
      env["OPENBOT_MCP_DIR"]=Full(data,"mcp");env["DO_NOT_TRACK"]="1";
      foreach(string k in new string[]{"HOME","APPDATA","LOCALAPPDATA","TEMP","CODEX_HOME","DSH_HOME","OPENBOT_AUTOMATION_DIR","OPENBOT_MCP_DIR"})if(!check) Directory.CreateDirectory(env[k]);
      if(!check) Directory.CreateDirectory(Full(home,"Desktop"));
      if (check) {
        File.WriteAllText(Full(AppDomain.CurrentDomain.BaseDirectory,"verified.txt"),"OpenBot 9.0.3\n"+electron+"\n"+pi.Arguments+"\n"+home+"\n");
        return 0;
      }
      Process.Start(pi);
      return 0;
    } catch(Exception e) {
      if(check)File.WriteAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"verify-error.log"),e.Message);
      else MessageBox.Show(e.Message,"OpenBot");
      return 1;
    }
  }
}
