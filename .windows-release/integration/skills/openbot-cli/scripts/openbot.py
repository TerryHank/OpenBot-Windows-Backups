"""Durable OpenBot tasks using the installed official CLI and its retry keys."""
import argparse
import hashlib
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import time
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from deployment import layout

GENERAL_CHAT_ID = 'openbot-general-chat'


def fresh_mcp(tool, arguments):
    app = layout()
    if not app:
        raise ValueError('OpenBot deployment is not configured')
    if not isinstance(arguments, dict):
        raise ValueError('The tool arguments must be a JSON object')
    node = app['root'] / 'node.exe'
    bridge = app['cli'].with_name('openbot-mcp.mjs')
    env = dict(os.environ, OPENBOT_MCP_DIR=str(app['user_data'] / 'mcp'))
    request = {'jsonrpc': '2.0', 'id': 1, 'method': 'tools/call',
               'params': {'name': tool, 'arguments': arguments}}
    try:
        result = subprocess.run([str(node), str(bridge), 'serve', 'codex-workspaces'],
                                input=(json.dumps(request) + '\n').encode('utf-8'),
                                capture_output=True, timeout=55, env=env, check=False)
    except subprocess.TimeoutExpired:
        return 4, {'ok': False, 'error': 'MCP timeout. Check the original request before retrying.'}
    for line in result.stdout.splitlines():
        reply = json.loads(line)
        if reply.get('id') != request['id']:
            continue
        if 'error' in reply:
            return 5, {'ok': False, 'error': reply['error'].get('message', 'MCP unavailable')}
        outcome = reply['result']
        if outcome.get('isError'):
            return 1, {'ok': False, 'error': outcome.get('content')}
        return 0, {'ok': True, 'result': outcome.get('structuredContent', outcome.get('content'))}
    return 5, {'ok': False, 'error': 'No OpenBot MCP reply. Check the local app and grant.'}


def cli_path():
    override = os.environ.get('OPENBOT_CLI_PATH')
    if override:
        return Path(override)
    selected = layout()
    return selected['cli'] if selected else Path(os.environ.get('LOCALAPPDATA', str(Path.home() / 'AppData/Local'))) / 'Programs/OpenBot/resources/cli/openbot-cli.mjs'


def call(arguments, task=None, timeout=45):
    cli = cli_path()
    selected_root = layout()
    node = str(selected_root['root'] / 'node.exe') if selected_root else shutil.which('node')
    if not node or not cli.is_file():
        return 5, {'ok': False, 'exitCode': 5, 'error': 'Installed OpenBot CLI or Node.js is unavailable'}
    try:
        env = os.environ.copy()
        selected = layout()
        if selected and cli.resolve() == selected['cli'].resolve() and 'OPENBOT_AUTOMATION_DIR' not in env:
            env['OPENBOT_AUTOMATION_DIR'] = str(selected['automation'])
        result = subprocess.run([node, str(cli), *arguments, '--json'], input=task.encode('utf8') if task is not None else None,
                                capture_output=True, env=env, check=False, timeout=timeout)
    except subprocess.TimeoutExpired:
        return 4, {'ok': False, 'exitCode': 4, 'state': 'transport-timeout',
                   'error': 'CLI response timed out; use the same job ID to retry or inspect. Work may continue.'}
    try:
        response = json.loads(result.stdout)
        if not isinstance(response, dict) or response.get('exitCode') != result.returncode:
            raise ValueError('Unexpected native CLI response')
    except (ValueError, TypeError):
        return 1, {'ok': False, 'exitCode': 1, 'error': 'Official CLI returned an incomplete or invalid JSON response'}
    return result.returncode, response


def connect(state):
    state.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(state / 'jobs.sqlite3', timeout=10)
    db.execute('''CREATE TABLE IF NOT EXISTS jobs (
        id TEXT PRIMARY KEY, agent TEXT NOT NULL, workspace TEXT NOT NULL,
        task TEXT NOT NULL, task_hash TEXT NOT NULL, retry_key TEXT NOT NULL,
        delivery_id TEXT, response TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)''')
    db.row_factory = sqlite3.Row
    return db


def default_state_dir():
    result = Path(os.environ.get('CODEX_HOME') or (Path.home() / '.codex')) / 'openbot-cli'
    selected = layout()
    if selected:
        identity = hashlib.sha256(str(selected['automation']).casefold().encode()).hexdigest()[:12]
        result = result / 'deployments' / identity
    return result


def prepare(db, job_id, agent, workspace, task):
    project = Path(workspace).resolve()
    if not project.is_dir():
        raise ValueError('The actual project workspace does not exist')
    if not task.strip():
        raise ValueError('The task file is empty')
    packet = 'Codex task ' + job_id + '\nProject workspace: ' + str(project) + '\n\n' + task
    signature = hashlib.sha256(packet.encode('utf-8')).hexdigest()
    retry_key = 'codex-' + hashlib.sha256(job_id.encode('utf-8')).hexdigest()
    with db:
        db.execute('INSERT OR IGNORE INTO jobs (id,agent,workspace,task,task_hash,retry_key) VALUES (?,?,?,?,?,?)',
                   (job_id, agent, str(project), packet, signature, retry_key))
        row = db.execute('SELECT * FROM jobs WHERE id=?', (job_id,)).fetchone()
        if row['task_hash'] != signature or row['agent'] != agent:
            raise ValueError('This job ID already belongs to a different task or agent; use a new ID for new work')
    return row


def get_job(db, job_id):
    row = db.execute('SELECT * FROM jobs WHERE id=?', (job_id,)).fetchone()
    if row is None:
        raise ValueError('Unknown local job ID')
    return row


def save(db, job_id, response):
    delivery = response.get('deliveryId') or response.get('id')
    with db:
        db.execute('UPDATE jobs SET delivery_id=COALESCE(?,delivery_id),response=?,updated_at=CURRENT_TIMESTAMP WHERE id=?',
                   (delivery, json.dumps(response, ensure_ascii=False), job_id))


def general_mcp_enabled():
    selected = layout()
    if not selected or os.environ.get('OPENBOT_CLI_PATH'):
        return False
    result = subprocess.run([str(selected['root'] / 'node.exe'), str(selected['cli'].with_name('openbot-mcp.mjs')),
                             'general-chat', 'codex-workspaces', 'status'], capture_output=True, check=False,
                            timeout=10, env=dict(os.environ, OPENBOT_MCP_DIR=str(selected['user_data'] / 'mcp')))
    if result.returncode:
        return False
    status_data = json.loads(result.stdout)
    return status_data.get('target') == GENERAL_CHAT_ID and status_data.get('enabled') is True


def mcp_job(db, row, wait=None):
    receipt = row['delivery_id']
    base = {'via': 'mcp', 'agent': {'id': GENERAL_CHAT_ID}, 'jobId': row['id']}
    if not receipt:
        save(db, row['id'], base)
        code, packet = fresh_mcp('send_chat_message', {'text': row['task'], 'requestId': row['retry_key']})
        if code:
            return code, {**base, **packet}
        receipt = packet['result'].get('receipt')
        if not receipt:
            return 1, {**base, 'ok': False, 'error': 'Missing MCP receipt'}
    base['deliveryId'] = receipt
    save(db, row['id'], base)
    deadline = time.monotonic() + (wait or 0)
    while True:
        args = {'receipt': receipt}
        if wait:
            args['seconds'] = min(25, max(1, int(deadline - time.monotonic())))
        code, packet = fresh_mcp('wait_for_task' if wait else 'get_task_result', args)
        if code:
            return code, {**base, **packet}
        state = packet['result']['state']
        active = state in ('queued', 'starting', 'running')
        if not active or not wait or time.monotonic() >= deadline:
            break
    code = (4 if wait else 0) if active else {'completed': 0, 'waiting_for_person': 3}.get(state, 1)
    response = {**base, 'status': state, 'ok': code == 0, 'exitCode': code, 'answer': packet['result'].get('answer')}
    save(db, row['id'], response)
    return code, response


def submit(db, row, wait=None):
    prior = json.loads(row['response'] or '{}')
    if prior.get('via') == 'mcp' or (not prior and not row['delivery_id'] and row['agent'] == GENERAL_CHAT_ID and general_mcp_enabled()):
        return mcp_job(db, row, wait)
    arguments = ['run', row['agent'], '-', '--id', row['retry_key']]
    if wait is not None:
        arguments += ['--wait', '--timeout', str(wait) + 's']
    code, response = call(arguments, row['task'], timeout=(wait + 45) if wait is not None else 45)
    save(db, row['id'], response)
    return code, {'jobId': row['id'], **response}


def status(db, row):
    if not row['delivery_id']:
        return 5, {'ok': False, 'exitCode': 5, 'jobId': row['id'],
                   'error': 'No delivery receipt yet; retry submit with this exact job ID after OpenBot is ready',
                   'lastResponse': json.loads(row['response']) if row['response'] else None}
    if json.loads(row['response'] or '{}').get('via') == 'mcp':
        return mcp_job(db, row)
    code, response = call(['status', row['agent'], row['delivery_id']])
    save(db, row['id'], response)
    return code, {'jobId': row['id'], **response}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--state-dir', type=Path, default=default_state_dir())
    subs = parser.add_subparsers(dest='command', required=True)
    subs.add_parser('agents')
    subs.add_parser('general')
    direct = subs.add_parser('mcp')
    direct.add_argument('tool')
    direct.add_argument('--input', type=Path)
    subs.add_parser('jobs')
    p = subs.add_parser('submit')
    p.add_argument('--agent', default=GENERAL_CHAT_ID)
    p.add_argument('--workspace', required=True)
    p.add_argument('--task-file', type=Path, required=True)
    p.add_argument('--job-id', required=True)
    for command in ('status', 'wait'):
        p = subs.add_parser(command)
        p.add_argument('--job-id', required=True)
        if command == 'wait':
            p.add_argument('--seconds', type=int, default=45)
    args = parser.parse_args()
    if args.command == 'agents':
        return call(['list'])
    if args.command == 'general':
        if general_mcp_enabled():
            return 0, {'ok': True, 'via': 'mcp', 'agent': {'id': GENERAL_CHAT_ID}, 'grantEnabled': True}
        return call(['general'])
    if args.command == 'mcp':
        data = json.loads(args.input.read_text(encoding='utf-8-sig')) if args.input else {}
        return fresh_mcp(args.tool, data)
    with connect(args.state_dir) as db:
        if args.command == 'jobs':
            rows = db.execute('SELECT id,agent,workspace,delivery_id,response,created_at,updated_at FROM jobs ORDER BY created_at').fetchall()
            return 0, {'ok': True, 'exitCode': 0, 'jobs': [dict(row) for row in rows]}
        if args.command == 'submit':
            row = prepare(db, args.job_id, args.agent, args.workspace, args.task_file.read_text(encoding='utf-8-sig'))
            return submit(db, row)
        row = get_job(db, args.job_id)
        if args.command == 'status':
            return status(db, row)
        if args.seconds < 1:
            raise ValueError('Wait duration must be positive')
        return submit(db, row, wait=args.seconds)


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    try:
        exit_code, output = main()
    except (OSError, ValueError, sqlite3.Error) as exc:
        exit_code, output = 2, {'ok': False, 'exitCode': 2, 'error': str(exc)}
    print(json.dumps(output, ensure_ascii=False))
    sys.exit(exit_code)
