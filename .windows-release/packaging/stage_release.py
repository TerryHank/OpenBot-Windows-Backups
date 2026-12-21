import hashlib
import json
import os
import re
import shutil
import subprocess
import zipfile
from pathlib import Path, PurePosixPath

work = Path(__file__).parent
installed = Path(r"D:\ProgramData\OpenBot")
repo = Path(r"D:\Workspace\OpenBot")
skill = Path.home() / ".codex" / "skills" / "openbot-cli"
build = repo / ".openbot-build" / "general-mcp-start"
payload = work / "payload"
source = work / "snapshot"
expected_entry = "./out-general-mcp-start/main/start.js"


def hash_file(path):
    with path.open("rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()


def write_json(path, value):
    path.write_text(json.dumps(value, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def git(*args):
    return subprocess.check_output(["git", "-C", str(repo), *args])


def require_directory(path):
    if not path.is_dir() or path.is_junction() or path.is_symlink():
        raise RuntimeError(f"Not a physical directory: {path}")


assert os.name == "nt" and work.drive.upper() == "F:"
pkg = json.loads((installed / "app/package.json").read_bytes())
assert pkg["version"] == "9.0.3" and pkg["main"] == expected_entry
assert json.loads((build / "live-verification.json").read_bytes())["passed"]
manifest = json.loads((build / "next.json").read_bytes())
sources = json.loads((build / "sources.json").read_bytes())
assert len(manifest) == 629 and len(sources) == 145
for name, digest in manifest.items():
    if name in ("OpenBot.exe", "app/package.json"):
        continue
    actual_name = name.replace("app/out/", "app/out-general-mcp-start/", 1)
    assert hash_file(installed / actual_name) == digest, f"Installed output differs: {name}"
for name, digest in sources.items():
    assert hash_file(repo / name) == digest, f"Verified source changed: {name}"

payload.mkdir(exist_ok=False)
source.mkdir(exist_ok=False)


def copy_directory(relative, destination=None, exclusions=()):
    start = installed / relative
    require_directory(start)
    end = payload / (destination or relative)
    for entry in start.rglob("*"):
        if entry.is_junction() or entry.is_symlink():
            raise RuntimeError(f"Runtime file is linked: {entry}")
        if not entry.is_file():
            continue
        rel = entry.relative_to(start)
        if rel.as_posix() in exclusions or entry.suffix.lower() in (".log", ".pyc"):
            continue
        out = end / rel
        out.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(entry, out)


for tree in ("runtime", "app/node_modules", "app/resources", "app/rust", "cli/pi", "cli/opencode", "dsh"):
    if (installed / tree).is_dir():
        copy_directory(tree)
copy_directory("app/out-general-mcp-start", "app/out")
for name in ("node.exe", "app/LICENSE", "app/NOTICE", "app/build/icon.ico", "app/build/icon-production.ico"):
    (payload / name).parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(installed / name, payload / name)
pkg["main"] = "./out/main/start.js"
write_json(payload / "app/package.json", pkg)

python_zip = work / "python-3.14.10-embed-amd64.zip"
assert hash_file(python_zip) == "90905e64a840557d8c1bc4f5b74db3d7ee85e3ffb217611cac1c7813acea4159"
with zipfile.ZipFile(python_zip) as archive:
    assert all(PurePosixPath(name).name == name for name in archive.namelist())
    archive.extractall(payload / "python")

names = set(git("ls-files", "-m", "-o", "--exclude-standard", "-z").decode("utf-8").strip("\0").split("\0"))
prefixes = ("src/", "packages/", "resources/", "local-windows/", "rust/", "scripts/", "changelog.d/", "docs/", "apps/")
extensions = {".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".css", ".html", ".md", ".json", ".rs", ".toml",
              ".py", ".ps1", ".sh", ".cmd", ".lock", ".yml", ".yaml", ".svg", ".nsh"}
root_names = {"package.json", "bun.lock", "electron.vite.config.ts", "OpenBot901.cs"}
excluded = {"rust/skill-frontmatter-rs/recorded-from.json", "rust/skill-frontmatter-rs/rust-anything.json"}
chosen = set(sources)
for name in names:
    path = PurePosixPath(name)
    if name not in excluded and (name in root_names or (name.startswith(prefixes) and path.suffix.lower() in extensions)):
        if not any(part in {".git", "node_modules", "target", "dist", "cache"} or part.startswith(".env") for part in path.parts):
            chosen.add(name)

overlay = source / "overlay"
source_hashes = {}
for name in sorted(chosen):
    original = repo / name
    if not original.is_file() or original.is_symlink():
        raise RuntimeError(f"Review non-file source changes: {name}")
    assert original.stat().st_size <= 16 * 1024 * 1024, name
    target = overlay / name
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(original, target)
    source_hashes[name] = hash_file(target)
base_commit = git("rev-parse", "HEAD").decode().strip()
write_json(source / "source-manifest.json", {
    "version": pkg["version"], "baseCommit": base_commit, "baseRepo": "https://github.com/openbot-hub/openbot.git",
    "liveEntry": expected_entry, "overlayFileCount": len(source_hashes), "overlayFiles": source_hashes,
    "verifiedBuildSources": len(sources)
})
for name in ("LICENSE", "NOTICE"):
    shutil.copy2(repo / name, source / name)

dest = payload / "skills/openbot-cli"
(dest / "scripts").mkdir(parents=True)
for name in ("openbot.py", "deployment.py"):
    shutil.copy2(skill / "scripts" / name, dest / "scripts" / name)
print(json.dumps({"sourceFiles":len(source_hashes),"packageFiles":sum(1 for x in payload.rglob("*") if x.is_file())}))
