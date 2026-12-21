import asyncio
import json
import os
import sqlite3
import sys
import time
import unicodedata
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
os.environ["MCP_BOARD"] = "channel_"
import gquery
import unfold
from arbitration import assess
from channel_runtime import dispatch
from integration import IntegrationError, integrate, propose
from shared_lessons import MAX_BOARD_ENTRIES, VALID_TYPES, SharedLessons
from skills.library.backlog_sync import live_claims
from skills.library.ci_gate import check_state
from skills.library.peer_review import review_status
from verifier import verify_note
from view import read_board


def schema(db):
    db.executescript("""
        CREATE TABLE IF NOT EXISTS notes(
          id INTEGER PRIMARY KEY, author TEXT, kind TEXT, content TEXT,
          label TEXT, stamp REAL, expires REAL, detail TEXT, generation TEXT);
        CREATE TABLE IF NOT EXISTS claims(
          label TEXT PRIMARY KEY, owner TEXT, generation TEXT, expires REAL);
        CREATE TABLE IF NOT EXISTS sessions(
          agent TEXT PRIMARY KEY, generation TEXT, active INTEGER, seen INTEGER, offered INTEGER);
        CREATE TABLE IF NOT EXISTS calls(
          generation TEXT, operation TEXT, result TEXT, PRIMARY KEY(generation,operation));
        CREATE TABLE IF NOT EXISTS notices(
          generation TEXT PRIMARY KEY, delivery TEXT, through_id INTEGER, deadline REAL);
        CREATE TABLE IF NOT EXISTS checkpoints(name TEXT PRIMARY KEY,body TEXT);
        CREATE TABLE IF NOT EXISTS triggers(hook TEXT,event TEXT,stamp REAL,outcome TEXT);
        CREATE TABLE IF NOT EXISTS reminders(agent TEXT,skill TEXT,body TEXT,PRIMARY KEY(agent,skill));
        CREATE TABLE IF NOT EXISTS deliveries(label TEXT PRIMARY KEY,owner TEXT,task TEXT,receipt TEXT);
        CREATE TABLE IF NOT EXISTS usage(generation TEXT PRIMARY KEY,agent TEXT,tokens INTEGER);
        CREATE TABLE IF NOT EXISTS decisions(id INTEGER PRIMARY KEY,patch INTEGER,actor TEXT,kind TEXT,state TEXT,evidence TEXT);
        CREATE TABLE IF NOT EXISTS revisions(event_id TEXT PRIMARY KEY,source TEXT,kind TEXT);
        CREATE TABLE IF NOT EXISTS arbitration(agent TEXT,operation TEXT,verdict TEXT,matched TEXT,blocked INTEGER,stamp REAL);
        CREATE TABLE IF NOT EXISTS proposals(patch INTEGER PRIMARY KEY,folder INTEGER,root TEXT,base TEXT,head TEXT,branch TEXT,existed INTEGER,state TEXT,merged TEXT);
        CREATE TABLE IF NOT EXISTS activity(agent TEXT PRIMARY KEY,generation TEXT,updated REAL,state TEXT);
        CREATE TABLE IF NOT EXISTS handoffs(note INTEGER PRIMARY KEY,sender TEXT);
        CREATE INDEX IF NOT EXISTS by_generation ON notes(generation,kind);
        CREATE INDEX IF NOT EXISTS by_claim ON notes(kind,id DESC);
        CREATE INDEX IF NOT EXISTS by_patch ON decisions(patch,id);
    """)


def clean_label(raw):
    return " ".join(unicodedata.normalize("NFKC", raw or "").casefold().split())[:128]


def query_where(node, values):
    if node[0] == "term":
        values.append(node[1])
        return "instr(lower(content),lower(?))>0"
    joiner = " AND " if node[0] == "and" else " OR "
    return "(" + joiner.join(query_where(child, values) for child in node[1]) + ")"


def project(board, row):
    return {
        "thread_id": row["author"],
        "type": row["kind"],
        "ts": row["stamp"],
        "content": row["content"],
        "delegation_id": row["label"],
        "_expires_at": row["expires"],
        "_label": f"G{row['id']}",
        "_has_detail": bool(row["has_detail"]),
    }


def render(board, notes, history=False):
    return (
        board.format_for_prompt(notes, history=history)
        + "\n"
        + unfold.render_index(notes)
    )[:24000]


async def execute(db, command):
    actor, gen, action = command["agent"], command["generation"], command["action"]
    events = []

    def event(name, **data):
        events.append(
            {"event": name, "agent": actor, "account": actor, "session": gen, **data}
        )

    args = command.get("args", {})
    now = time.time()
    board = SharedLessons("channel")
    board._start_time = db.execute("SELECT min(stamp) FROM notes").fetchone()[0] or now
    fields = "id,author,kind,content,label,stamp,expires,length(detail)>0 AS has_detail"
    session = db.execute("SELECT * FROM sessions WHERE agent=?", (actor,)).fetchone()

    def record(kind, content, label=None, detail="", owner=actor):
        checked, _ = verify_note({"type": kind, "content": content})
        if not checked:
            raise ValueError(
                "A note needs content and a patch or suggestion needs concrete evidence=."
            )
        entry = board.prepare(owner, kind, checked["content"], label)
        if not entry:
            raise ValueError("A note needs content.")
        if len(detail.encode()) > 1048576:
            raise ValueError("Detail exceeds 1 MiB.")
        result = db.execute(
            "INSERT INTO notes(author,kind,content,label,stamp,expires,detail,generation) VALUES(?,?,?,?,?,?,?,?)",
            (
                owner,
                kind,
                entry["content"],
                label,
                entry["ts"],
                entry["_expires_at"],
                detail,
                gen,
            ),
        )
        event(
            "board.entry",
            kind=kind,
            index=result.lastrowid,
            external=owner.startswith("external:"),
        )
        return "G" + str(result.lastrowid)

    def release():
        db.execute("DELETE FROM notices WHERE generation=?", (gen,))
        db.execute("DELETE FROM claims WHERE generation=?", (gen,))
        db.execute(
            "UPDATE notes SET expires=? WHERE generation=? AND kind='CLAIM' AND expires>?",
            (now, gen, now),
        )

    op = command["operation"]
    if action != "start" and (not session or session["generation"] != gen):
        return {"accepted": False, "reason": "Session no longer active."}
    if action == "pulse":
        if not session["active"]:
            return {"accepted": False}
        state = "running" if args["running"] else "idle"
        db.execute(
            "UPDATE activity SET updated=?,state=? WHERE agent=? AND generation=?",
            (now - args["idleMs"] / 1000, state, actor, gen),
        )
        dispatch(
            db,
            [
                {
                    "event": "heartbeat",
                    "agent": actor,
                    "replay": True,
                    "at": now - board._start_time - args["idleMs"] / 1000,
                }
            ],
        )
        return {"accepted": True}
    for revision in command.get("events", []):
        accepted = db.execute(
            "INSERT OR IGNORE INTO revisions VALUES(?,?,?)",
            (revision["key"], revision["source"], revision["kind"]),
        )
        if not accepted.rowcount:
            continue
        source = revision["source"]
        event(
            "chat.message"
            if source == "mattermost"
            else "repo.push"
            if revision["kind"] == "push"
            else "repo.notification",
            source=source,
        )
        text = f"[{source}/{revision['kind']}] {revision['text']}"
        record(
            "OBSERVED",
            text[:100],
            None,
            text if len(text) > 100 else "",
            owner=f"external:{source}",
        )
    if events:
        dispatch(db, events)
        events.clear()
    if action == "pending" or action == "shown":
        if not session["active"]:
            return {"accepted": False}
        lease = db.execute(
            "SELECT * FROM notices WHERE generation=?", (gen,)
        ).fetchone()
        if action == "shown":
            if not lease or lease["delivery"] != op:
                return {"accepted": False}
            db.execute(
                "UPDATE sessions SET seen=max(seen,?),offered=max(offered,?) WHERE generation=?",
                (lease["through_id"], lease["through_id"], gen),
            )
            db.execute("DELETE FROM notices WHERE generation=?", (gen,))
            return {"accepted": True}
        if lease and lease["deadline"] > now:
            return {"accepted": True}
        rows = db.execute(
            f"SELECT {fields} FROM notes WHERE id>? AND author<>? AND (expires IS NULL OR expires>?) ORDER BY id LIMIT 32",
            (session["offered"], actor, now),
        ).fetchall()
        if not rows:
            return {"accepted": True}
        for row in rows:
            await board.admit(project(board, row))
        db.execute(
            "INSERT OR REPLACE INTO notices VALUES(?,?,?,?)",
            (gen, op, rows[-1]["id"], now + 30),
        )
        return {"accepted": True, "rendered": render(board, await board.read())}
    cached = db.execute(
        "SELECT result FROM calls WHERE generation=? AND operation=?", (gen, op)
    ).fetchone()
    if cached:
        return json.loads(cached[0])
    if action == "start":
        cap = int(os.environ.get("OPENBOT_BLUEPRINT_TOKEN_LIMIT") or "0")
        if (
            cap > 0
            and db.execute("SELECT coalesce(sum(tokens),0) FROM usage").fetchone()[0]
            >= cap
        ):
            return {
                "accepted": False,
                "reason": "The blueprint reached its token budget.",
            }
        if session and session["generation"] == gen and not session["active"]:
            return {"accepted": False, "reason": "Session closed."}
        if not session or session["generation"] != gen:
            if session:
                db.execute(
                    "DELETE FROM notices WHERE generation=?", (session["generation"],)
                )
                db.execute(
                    "DELETE FROM claims WHERE generation=?", (session["generation"],)
                )
                db.execute(
                    "UPDATE notes SET expires=? WHERE generation=? AND kind='CLAIM' AND expires>?",
                    (now, session["generation"], now),
                )
            db.execute(
                "INSERT OR REPLACE INTO sessions VALUES(?,?,1,0,0)", (actor, gen)
            )
            db.execute(
                "UPDATE claims SET generation=? WHERE owner=? AND generation=?",
                (gen, actor, command["task"]),
            )
            db.execute(
                "UPDATE notes SET generation=? WHERE author=? AND generation=? AND kind='CLAIM'",
                (gen, actor, command["task"]),
            )
            event("session.begin")
            db.execute(
                "INSERT OR REPLACE INTO activity VALUES(?,?,?,?)",
                (actor, gen, now, "running"),
            )
            record("ONBOARD", "Joined the task.")
            event("turn.begin")
    elif not session or not session["active"] or session["generation"] != gen:
        return {"accepted": False, "reason": "Session no longer active."}

    result = {"accepted": True}
    if action in ("finish", "retire"):
        if "tokens" in args:
            db.execute(
                "INSERT OR IGNORE INTO usage VALUES(?,?,?)",
                (gen, actor, args["tokens"]),
            )
            result["tokens"] = db.execute("SELECT sum(tokens) FROM usage").fetchone()[0]
        release()
        state = args.get("state", "retired")
        db.execute(
            "UPDATE activity SET state=?,updated=? WHERE generation=?",
            (state, now, gen),
        )
        event("turn.end", stop="end_turn" if state == "completed" else state)
        record("RETIRE", state)
        event(
            "session.end",
            reason="retire" if state in ("retired", "completed") else "shutdown",
        )
        db.execute("UPDATE sessions SET active=0,seen=offered WHERE agent=?", (actor,))
    elif action == "publish":
        label = clean_label(args["label"])
        content = args["content"]
        if not label:
            raise ValueError("Provide a work label.")
        delivered = db.execute(
            "SELECT d.label,d.receipt,n.content,n.detail FROM deliveries d JOIN notes n ON d.receipt='G'||n.id WHERE d.task=?",
            (command["task"],),
        ).fetchone()
        if delivered:
            if (
                delivered[0] != label
                or (delivered["detail"] or delivered["content"]) != content
            ):
                return {
                    "accepted": False,
                    "reason": "This task already has a different result.",
                }
            return {"accepted": True, "label": delivered["receipt"]}
        prior = db.execute(
            "SELECT owner,task,receipt FROM deliveries WHERE label=?", (label,)
        ).fetchone()
        live = db.execute(
            "SELECT owner FROM claims WHERE label=? AND expires>?", (label, now)
        ).fetchone()
        if prior or (live and live[0] != actor):
            return {
                "accepted": False,
                "owner": (prior or live)[0],
                "reason": "Already covered. Choose another part.",
            }
        if not live:
            decision = assess(db, command, label, label, now)
            if decision:
                return decision
            record("CLAIM", label[:100], label)
        receipt = record(
            "FACT", content[:100], label, content if len(content) > 100 else ""
        )
        db.execute(
            "INSERT INTO deliveries VALUES(?,?,?,?)",
            (label, actor, command["task"], receipt),
        )
        db.execute("DELETE FROM claims WHERE label=?", (label,))
        db.execute(
            "UPDATE notes SET expires=? WHERE label=? AND kind='CLAIM' AND expires>?",
            (now, label, now),
        )
        result["label"] = receipt
    elif action == "patch":
        result.update(propose(db, command, record))
    elif action in ("review", "check", "status"):
        result["progress"] = [
            {
                "agent": a["agent"],
                "state": a["state"],
                "idleMs": max(0, round((now - a["updated"]) * 1000))
                if a["state"] in ("running", "idle", "silent")
                else 0,
                "claims": a["claims"],
                "facts": a["facts"],
                "tokens": a["tokens"],
            }
            for a in db.execute(
                """SELECT a.*,
              (SELECT count(*) FROM claims c WHERE c.owner=a.agent AND c.expires>?) AS claims,
              (SELECT count(*) FROM notes n WHERE n.author=a.agent AND n.kind='FACT') AS facts,
              (SELECT coalesce(sum(u.tokens),0) FROM usage u WHERE u.agent=a.agent) AS tokens
              FROM activity a ORDER BY a.agent""",
                (now,),
            )
        ]
        if action != "status":
            patch = unfold.parse_label(args["receipt"])
            proposal = db.execute(
                "SELECT head,merged FROM proposals WHERE patch=?", (patch,)
            ).fetchone()
            if proposal and (
                proposal["head"] != args.get("commit") or proposal["merged"]
            ):
                return {
                    "accepted": False,
                    "reason": "A Git decision needs the exact unmerged commit.",
                }
            candidate = db.execute(
                "SELECT author FROM notes WHERE id=? AND kind='PATCH_SUMMARY'", (patch,)
            ).fetchone()
            if not candidate or (action == "review" and candidate[0] == actor):
                return {
                    "accepted": False,
                    "reason": "Choose an existing patch from another peer for review.",
                }
            state = args["verdict"] if action == "review" else args["status"]
            evidence = args["evidence"].strip()
            summary = f"change=G{patch} {state} | evidence={evidence}"
            result["label"] = record("SUGGESTION", summary, None, evidence)
            db.execute(
                "INSERT INTO decisions(patch,actor,kind,state,evidence) VALUES(?,?,?,?,?)",
                (patch, actor, action, state, evidence),
            )
            if proposal:
                outcome = integrate(db, command, patch)
                db.execute(
                    "UPDATE proposals SET state=? WHERE patch=?", (outcome, patch)
                )
                result.update(
                    dict(
                        db.execute(
                            "SELECT branch,base,head AS 'commit',state AS 'merge',merged FROM proposals WHERE patch=?",
                            (patch,),
                        ).fetchone()
                    )
                )
        changes = []
        for row in db.execute(
            f"SELECT {fields} FROM notes ORDER BY id DESC LIMIT ?", (MAX_BOARD_ENTRIES,)
        ).fetchall()[::-1]:
            await board.admit(project(board, row))
        notes = await board.read()
        team = [r[0] for r in db.execute("SELECT agent FROM sessions")]
        result["issues"] = {
            str(k): sorted(v) for k, v in live_claims(notes, team, now).items()
        }
        for note in notes:
            if note["type"] != "PATCH_SUMMARY":
                continue
            reviews = []
            statuses = []
            for row in db.execute(
                "SELECT * FROM decisions WHERE patch=? ORDER BY id",
                (unfold.parse_label(note["_label"]),),
            ):
                if row["kind"] == "review":
                    reviews.append(
                        {
                            "id": row["id"],
                            "state": row["state"],
                            "user": {"login": row["actor"]},
                        }
                    )
                else:
                    statuses.append(
                        {"id": row["id"], "state": row["state"], "context": "channel"}
                    )
            verdict, _ = review_status(
                [note["_label"]], reviews, note["thread_id"], ["**"]
            )
            changes.append(
                {
                    "receipt": note["_label"],
                    "author": note["thread_id"],
                    "review": verdict,
                    "check": check_state(statuses, "channel"),
                    "invalidated": bool(note.get("_invalidated_by_fail")),
                }
            )
            link = db.execute(
                "SELECT branch,base,head AS 'commit',state AS 'merge',merged FROM proposals WHERE patch=?",
                (unfold.parse_label(note["_label"]),),
            ).fetchone()
            if link:
                changes[-1].update(dict(link))
        result["changes"] = changes
    elif action == "write":
        kind = args["type"].upper()
        if kind not in VALID_TYPES or kind in ("ONBOARD", "RETIRE"):
            raise ValueError("Invalid type.")
        label = clean_label(args.get("label")) or None
        if kind == "CLAIM":
            label = label or clean_label(args["content"])
            description = clean_label(args["content"])
            identical = next(
                (
                    r
                    for r in db.execute(
                        "SELECT author,content,label FROM notes WHERE kind='CLAIM' AND author<>? AND expires>? ORDER BY id DESC LIMIT 200",
                        (actor, now),
                    )
                    if clean_label(r["content"]) == description
                ),
                None,
            )
            if identical:
                return {
                    "accepted": False,
                    "owner": identical[0],
                    "reason": "Another peer is already working on this claim. Choose a different part.",
                }
            prior = db.execute(
                "SELECT owner FROM deliveries WHERE label=?", (label,)
            ).fetchone()
            if prior:
                return {
                    "accepted": False,
                    "owner": prior[0],
                    "reason": "Already delivered. Choose another part.",
                }
            live = db.execute(
                "SELECT owner FROM claims WHERE label=? AND expires>?", (label, now)
            ).fetchone()
            if live and live[0] != actor:
                return {
                    "accepted": False,
                    "owner": live[0],
                    "reason": "Already claimed. Choose a different part.",
                }
            if not live:
                decision = assess(db, command, label, args["content"], now)
                if decision:
                    return decision
            if live:
                db.execute(
                    "UPDATE notes SET expires=? WHERE label=? AND generation=? AND kind='CLAIM'",
                    (now, label, gen),
                )
            db.execute(
                "INSERT OR REPLACE INTO claims VALUES(?,?,?,?)",
                (label, actor, gen, now + 3600),
            )
        result["label"] = record(kind, args["content"], label, args.get("detail", ""))
    elif action == "handoff":
        label = clean_label(args["label"])
        target = args["target"]
        if target == actor or target not in command["members"]:
            raise ValueError("Choose another participant.")
        changed = db.execute(
            "UPDATE claims SET owner=?,generation=?,expires=? WHERE label=? AND owner=? AND generation=? AND expires>?",
            (target, command["members"][target], now + 3600, label, actor, gen, now),
        )
        if not changed.rowcount:
            return {
                "accepted": False,
                "reason": "Only the current holder can hand off a live claim.",
            }
        db.execute(
            "UPDATE notes SET expires=? WHERE label=? AND generation=? AND kind='CLAIM'",
            (now, label, gen),
        )
        result["label"] = record(
            "CLAIM", args["content"], label, args.get("detail", ""), target
        )
        note_id = int(result["label"][1:])
        db.execute(
            "UPDATE notes SET generation=? WHERE id=?",
            (command["members"][target], note_id),
        )
        db.execute("INSERT INTO handoffs VALUES(?,?)", (note_id, actor))
    elif action == "unfold":
        labels = args["labels"][:100]
        ids = [
            i for v in labels if (i := unfold.parse_label(v)) is not None and i < 2**63
        ]
        details = {}
        remaining = 1048576
        for index in dict.fromkeys(ids):
            row = db.execute("SELECT detail FROM notes WHERE id=?", (index,)).fetchone()
            if row and row[0] and remaining > 0:
                details[index] = row[0][:remaining]
                remaining -= len(details[index])
        result.update(unfold.unfold(labels, details))
    elif action == "grep":
        values = []
        where = query_where(gquery.parse(args["query"]), values)
        types = gquery.parse_type_list(args.get("types", ""), VALID_TYPES)
        if types:
            where += " AND kind IN (" + ",".join("?" for _ in types) + ")"
            values.extend(types)
        rows = db.execute(
            f"SELECT {fields} FROM notes WHERE {where} ORDER BY id DESC LIMIT 500",
            values,
        ).fetchall()
        result["total"] = db.execute(
            f"SELECT count(*) FROM notes WHERE {where}", values
        ).fetchone()[0]
        result["rendered"] = render(
            board, [project(board, r) for r in reversed(rows)], True
        )
    elif action not in ("read", "start", "unread"):
        raise ValueError("Unknown board operation.")
    if action in ("read", "start", "unread", "write", "handoff"):
        low = session["offered"] if action == "unread" else 0
        rows = db.execute(
            f"SELECT {fields} FROM notes WHERE id>? ORDER BY id DESC LIMIT ?",
            (low, MAX_BOARD_ENTRIES),
        ).fetchall()
        supplied = set(command.get("inputs", [])) if action == "start" else set()
        mirrored = (
            {
                row[0]
                for row in db.execute("SELECT receipt,task FROM deliveries")
                if row[1] in supplied
            }
            if supplied
            else set()
        )
        for row in reversed(rows):
            if f"G{row['id']}" in mirrored:
                continue
            await board.admit(project(board, row))
        if rows:
            db.execute(
                "UPDATE sessions SET offered=max(offered,?) WHERE agent=?",
                (rows[0]["id"], actor),
            )
        result["rendered"] = render(board, await board.read())
        result["claims"] = [
            dict(row)
            for row in db.execute(
                "SELECT label,owner FROM claims WHERE expires>? ORDER BY label LIMIT 2000",
                (now,),
            )
        ]
    dispatch(db, events)
    phase = db.execute("SELECT body FROM checkpoints WHERE name='phase'").fetchone()
    if phase and "rendered" in result:
        result["rendered"] = json.loads(phase[0]) + "\n" + result["rendered"]
    if action == "start":
        reminders = db.execute(
            "SELECT body FROM reminders WHERE agent=?", (actor,)
        ).fetchall()
        if reminders:
            result["rendered"] = "\n".join(
                [row[0] for row in reminders] + [result["rendered"]]
            )
    if action not in ("start", "read", "grep", "unfold", "unread", "status"):
        db.execute(
            "INSERT INTO calls VALUES(?,?,?)",
            (gen, op, json.dumps(result, ensure_ascii=False)),
        )
    return result


def run(path, request):
    if request["action"] == "snapshot":
        return read_board(path, request["args"])
    if request["action"] != "start" and not path.exists():
        return {"accepted": False, "reason": "No active board."}
    path.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(path, timeout=6)
    db.row_factory = sqlite3.Row
    try:
        schema(db)
        with db:
            db.execute("BEGIN IMMEDIATE")
            return asyncio.run(execute(db, request))
    finally:
        db.close()


def respond(path, request):
    try:
        return json.dumps(run(Path(path), request), ensure_ascii=False)
    except IntegrationError as error:
        return json.dumps({"accepted": False, "reason": str(error)})
    except (ValueError, KeyError, TypeError):
        return json.dumps(
            {
                "accepted": False,
                "reason": "Invalid board input. Check labels, text and evidence.",
            }
        )


if sys.argv[1] == "--serve":
    for line in sys.stdin:
        envelope = json.loads(line)
        try:
            answer = respond(envelope["path"], json.loads(envelope["payload"]))
        except (sqlite3.Error, OSError, RuntimeError, OverflowError, UnicodeError):
            answer = "null"
        print(envelope["id"], answer, sep="\t", flush=True)
else:
    print(respond(sys.argv[1], json.load(sys.stdin)))
