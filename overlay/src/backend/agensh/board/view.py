import math
import re
import sqlite3


def bounded_text(text):
    return text.encode("utf-16-le")[:1280].decode("utf-16-le", errors="ignore")


def read_board(path, args):
    if not path.is_file():
        return {"exists": False, "entries": []}
    db = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, timeout=1)
    db.row_factory = sqlite3.Row
    try:
        return snapshot(db, args)
    finally:
        db.close()


def snapshot(db, args):
    db.execute("BEGIN")
    hidden = set(args["hidden"])
    if hidden and any(
        row["author"] in hidden
        for row in db.execute("SELECT DISTINCT author FROM notes")
    ):
        return {"exists": False, "entries": []}
    has_handoffs = db.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='handoffs'"
    ).fetchone()
    handoff = (
        "coalesce(h.sender, previous.author)" if has_handoffs else "previous.author"
    )
    join = "LEFT JOIN handoffs h ON h.note=n.id" if has_handoffs else ""
    rows = db.execute(
        f"""SELECT n.id, n.author, n.kind, n.label, n.stamp,
                   substr(coalesce(nullif(n.detail,''),n.content),1,640) AS text,
                   n.content, {handoff} AS sender, p.state AS merge
            FROM notes n
            {join}
            LEFT JOIN notes previous ON n.kind='CLAIM' AND previous.id=(
                SELECT prior.id FROM notes prior
                WHERE prior.id<n.id AND prior.kind='CLAIM' AND prior.label=n.label
                ORDER BY prior.id DESC LIMIT 1
            ) AND previous.author<>n.author AND abs(n.stamp-previous.expires)<0.25
            LEFT JOIN proposals p ON p.patch=n.id
            WHERE n.id<? AND n.kind IN ('CLAIM','FACT','OBSERVED','FAIL','PATCH_SUMMARY','SUGGESTION')
            ORDER BY n.id DESC LIMIT ?""",
        (args.get("beforeEntry", 9223372036854775807), args["limit"] + 1),
    ).fetchall()
    entries = []
    for row in rows[: args["limit"]]:
        text = row["text"] or ""
        note_kind = row["kind"]
        kind = {
            "CLAIM": "handoff" if row["sender"] else "claim",
            "FACT": "result",
            "PATCH_SUMMARY": "review",
        }.get(note_kind, "progress")
        decision = re.match(
            r"change=(G[1-9][0-9]*) ([A-Za-z_]+) \| evidence=", row["content"] or ""
        )
        if note_kind == "SUGGESTION" and decision:
            kind = "review"
            text = row["content"]
        if note_kind == "FAIL":
            kind = "progress"
        stamp = row["stamp"] or 0
        entry = {
            "id": row["id"],
            "agent": row["author"],
            "kind": kind,
            "text": bounded_text(text),
            "at": stamp if math.isfinite(stamp) else 0,
        }
        if row["sender"]:
            entry["from"] = row["sender"]
        if row["label"]:
            entry["label"] = bounded_text(row["label"])
        if row["merge"]:
            entry["label"] = ("G" + str(row["id"]) + " · " + row["merge"])[:640]
        entries.append(entry)
    result = {"exists": True, "entries": entries}
    if len(rows) > args["limit"]:
        result["beforeEntry"] = entries[-1]["id"]
    return result
