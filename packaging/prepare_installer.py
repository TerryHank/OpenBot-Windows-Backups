import hashlib
import json
import re
import shutil
from pathlib import Path

work = Path(__file__).parent
payload = work / "payload"
snapshot = work / "snapshot"
pkg = work / "packaging"
pkg.mkdir(exist_ok=True)
launcher = (snapshot / "overlay/OpenBot901.cs").read_text(encoding="utf-8-sig")


def change(source, old, new):
    if source.count(old) != 1:
        raise RuntimeError(f"Launcher anchor changed: {old}")
    return source.replace(old, new)


launcher = change(launcher,
                  '      string profile=Full(File.ReadAllText(Full(root,"profile.path")).Trim());',
                  '''      string locator=Full(root,"profile.path");
      string profile=Full(root,"profile");
      if (File.Exists(locator)) {
        string selected=File.ReadAllText(locator).Trim();
        if (!Path.IsPathRooted(selected)) throw new InvalidDataException("OpenBot profile path must be absolute.");
        profile=Full(selected);
      } else {
        Directory.CreateDirectory(Full(profile,"home"));
        Directory.CreateDirectory(Full(profile,"user-data"));
        File.WriteAllText(locator,profile+Environment.NewLine);
      }''')
launcher = change(launcher, 'env["PATH"]=root+";"+Full(root,"dsh","node_modules",".bin")+";"+Environment.GetEnvironmentVariable("PATH");',
                  'env["PATH"]=string.Join(";",new string[]{root,Full(root,"cli","pi","bin"),Full(root,"cli","opencode","bin"),Full(root,"dsh","node_modules",".bin"),Environment.GetEnvironmentVariable("PATH")});')
launcher = change(launcher, r'env["OPENBOT_BOARD_PYTHON"]=@"D:\ProgramData\forgeconda\python.exe";',
                  'env["OPENBOT_BOARD_PYTHON"]=Full(root,"python","python.exe");')
launcher = change(launcher, r'if(File.Exists(@"D:\Program Files\Git\bin\bash.exe"))env["OPENBOT_PI_GIT_BIN"]=@"D:\Program Files\Git\bin";',
                  '''      string openCode=Full(root,"cli","opencode","bin","opencode.exe");
      if (File.Exists(openCode)) env["OPENBOT_OPENCODE_PATH"]=openCode;
      string gitHome=Environment.GetEnvironmentVariable("OPENBOT_PI_GIT_BIN");
      if (!String.IsNullOrEmpty(gitHome) && File.Exists(Full(gitHome,"bash.exe"))) env["OPENBOT_PI_GIT_BIN"]=gitHome;
      else {
        string gitBin=Full(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),"Git","bin");
        if (File.Exists(Full(gitBin,"bash.exe"))) env["OPENBOT_PI_GIT_BIN"]=gitBin;
      }''')
(pkg / "PortableLauncher.cs").write_text(launcher, encoding="utf-8-sig")

deployment = payload / "skills/openbot-cli/scripts/deployment.py"
original = deployment.read_text(encoding="utf-8")
portable = change(original,
                  """    if not config.get('root'):
        return None
    root = Path(config['root']).resolve()""",
                  """    candidates = [
        os.environ.get('OPENBOT_INSTALL_ROOT'), config.get('root'),
        str(Path(__file__).resolve().parents[3]),
        str(Path(os.environ.get('LOCALAPPDATA', str(Path.home()))) / 'Programs' / 'OpenBot-Windows'),
    ]
    root = next((Path(p).resolve() for p in candidates if p and
                 (Path(p) / 'app/resources/cli/openbot-cli.mjs').is_file()), None)
    if root is None:
        return None""")
deployment.write_text(portable, encoding="utf-8")
wrapper = payload / "skills/openbot-cli/scripts/openbot.py"
original = wrapper.read_text(encoding="utf-8")
wrapper.write_text(change(original, "    node = shutil.which('node')",
                          "    selected_root = layout()\n    node = str(selected_root['root'] / 'node.exe') if selected_root else shutil.which('node')"), encoding="utf-8")
for name in ("openbot-cli", "openbot-mcp"):
    (payload / (name + ".cmd")).write_text(
        f'@echo off\n"%~dp0node.exe" "%~dp0app\\resources\\cli\\{name}.mjs" %*\n', encoding="ascii", newline="\r\n")

for name in ("OPENBOT_INSTALL_ROOT",):
    assert name in deployment.read_text(encoding="utf-8")

binary_dirs = [p for p in payload.rglob("*") if p.is_dir()]
binary_files = [p for p in payload.rglob("*") if p.is_file()]


def nsis_path(path):
    result = str(path.relative_to(payload))
    if any(c in result for c in ('$', '"', '\r', '\n')):
        raise RuntimeError(f"Unsupported NSIS path: {result}")
    return result


def uninstall_commands():
    lines = [f'Delete "$INSTDIR\\{nsis_path(p)}"' for p in sorted(binary_files)]
    for relative in ("OpenBot.exe", "README.txt", "skills\\openbot-cli\\SKILL.md", "Uninstall.exe"):
        lines.append(f'Delete "$INSTDIR\\{relative}"')
    lines += [f'RMDir "$INSTDIR\\{nsis_path(p)}"' for p in sorted(binary_dirs, key=lambda p: (-len(p.parts), str(p)))]
    return "\n".join(lines)


(pkg / "remove-program-files.nsh").write_text(uninstall_commands() + "\n", encoding="utf-8-sig")
