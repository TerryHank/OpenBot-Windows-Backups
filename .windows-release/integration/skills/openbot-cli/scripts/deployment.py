"""Resolve the selected OpenBot deployment and the original host resources."""
import json
import os
from pathlib import Path

CONNECTION = Path(__file__).resolve().parent.parent / 'references/connection.json'


def connection():
    return json.loads(CONNECTION.read_text(encoding='utf-8-sig')) if CONNECTION.exists() else {}


def source_home():
    return Path(connection().get('host_home', str(Path(__file__).resolve().parents[4])))


def layout():
    config = connection().get('deployment', {})
    candidates = [
        os.environ.get('OPENBOT_INSTALL_ROOT'), config.get('root'),
        str(Path(__file__).resolve().parents[3]),
        str(Path(os.environ.get('LOCALAPPDATA', str(Path.home()))) / 'Programs' / 'OpenBot-Windows'),
    ]
    root = next((Path(p).resolve() for p in candidates if p and
                 (Path(p) / 'app/resources/cli/openbot-cli.mjs').is_file()), None)
    if root is None:
        return None
    locator = root / 'profile.path'
    if not locator.is_file():
        return None
    profile = Path(locator.read_text(encoding='utf-8-sig').strip())
    if not profile.is_absolute() or not profile.is_dir():
        raise ValueError('The selected OpenBot profile is unavailable')
    return {'root': root, 'profile': profile, 'home': profile / 'home',
            'user_data': profile / 'user-data',
            'automation': profile / 'user-data/automation',
            'cli': root / 'app/resources/cli/openbot-cli.mjs'}


def external_environment():
    """External installed CLIs keep their original host configuration and login."""
    env = os.environ.copy()
    host = source_home()
    selected = layout()
    env.update(HOME=str(host), USERPROFILE=str(host),
               APPDATA=str(host / 'AppData/Roaming'), LOCALAPPDATA=str(host / 'AppData/Local'))
    if os.name == 'nt':
        drive, path = os.path.splitdrive(str(host))
        env.update(HOMEDRIVE=drive, HOMEPATH=path)
    if selected:
        for key in ('CODEX_HOME', 'CLAUDE_CONFIG_DIR', 'GEMINI_CLI_HOME', 'DSH_HOME', 'DSH_AGENTS_HOME'):
            value = env.get(key)
            if value and Path(value).resolve().is_relative_to(selected['home'].resolve()):
                env.pop(key)
    return env
