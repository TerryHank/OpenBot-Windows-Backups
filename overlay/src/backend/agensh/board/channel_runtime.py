import json
import os
import tempfile
import time
from pathlib import Path

from skills.infra.config import SkillConfig
from skills.infra.host import Host
from skills.infra.runtime import Runtime
from skills.library.deadline import register_deadline
from skills.library.idle_watchdog import register_idle_watchdog
from skills.library.publish_nudge import register_publish_nudge
from skills.library.silence_watchdog import register_silence_watchdog
from skills.library.token_budget import register_token_budget


class ChannelHost(Host):
    board_id = "channel"
    seconds = float("inf")

    def __init__(self, db, events):
        self.seconds = int(os.environ.get("OPENBOT_BLUEPRINT_SECONDS") or 0) or float(
            "inf"
        )
        self.tool_prefixes = {"MCP_BOARD": "channel_"}
        self.db = db
        self.events = events
        self.start = (
            db.execute("SELECT min(stamp) FROM notes").fetchone()[0] or time.time()
        )

    def now(self):
        return max(0, time.time() - self.start)

    def slots(self):
        return [row[0] for row in self.db.execute("SELECT agent FROM sessions")]

    def poll_events(self):
        events, self.events = self.events, []
        restored = [
            {
                "agent": agent,
                "session": generation,
                "event": "turn.begin" if state in ("running", "silent") else "turn.end",
                "at": updated - self.start,
                "replay": True,
            }
            for agent, generation, updated, state in self.db.execute(
                "SELECT agent,generation,updated,state FROM activity"
            )
        ]
        return restored + events

    def is_retired(self, agent):
        row = self.db.execute(
            "SELECT active FROM sessions WHERE agent=?", (agent,)
        ).fetchone()
        return not row or not row[0]

    def interrupt(self, agent):
        self.db.execute(
            "UPDATE activity SET state='silent' WHERE agent=? AND state='running'",
            (agent,),
        )
        return False

    def queue_depth(self, agent):
        return self.db.execute(
            "SELECT count(*) FROM notices n JOIN sessions s ON n.generation=s.generation WHERE s.agent=? AND n.deadline>?",
            (agent, time.time()),
        ).fetchone()[0]

    def newest_note(self, agent):
        return self.db.execute(
            "SELECT coalesce(max(id),0) FROM notes WHERE author=? AND kind NOT IN ('ONBOARD','RETIRE')",
            (agent,),
        ).fetchone()[0]

    def post_board(
        self, text, headline, *, pinned=False, title=None, kind="FACT", skill=None
    ):
        if skill == "deadline" and pinned:
            self.db.execute(
                "INSERT OR REPLACE INTO checkpoints VALUES('phase',?)",
                (json.dumps(text),),
            )

    def usage(self):
        return {
            "agents": {
                row[0]: {"input_tokens": row[1], "output_tokens": 0}
                for row in self.db.execute(
                    "SELECT agent,sum(tokens) FROM usage GROUP BY agent"
                )
            }
        }

    def request_stop(self, mode, reason):
        request = {"mode": mode, "reason": reason}
        self.db.execute(
            "INSERT OR REPLACE INTO checkpoints VALUES('stop',?)",
            (json.dumps(request),),
        )
        return request

    def send_dm(
        self, recipients, text, event_id, *, kind="skill", prompt=False, skill=None
    ):
        for agent, _ in recipients:
            self.db.execute(
                "INSERT OR REPLACE INTO reminders(agent,skill,body) VALUES(?,?,?)",
                (agent, skill, text),
            )


class ChannelRuntime(Runtime):
    def save_state(self):
        self.host.db.execute(
            "INSERT OR REPLACE INTO checkpoints VALUES('state',?)",
            (json.dumps(self.state, ensure_ascii=False),),
        )

    def _save_schedule(self):
        self.host.db.execute(
            "INSERT OR REPLACE INTO checkpoints VALUES('schedule',?)",
            (json.dumps(self.schedule),),
        )


def dispatch(db, events):
    if not events:
        return
    config = SkillConfig("channel")
    if int(os.environ.get("OPENBOT_BLUEPRINT_SECONDS") or 0) > 0:
        register_deadline(config)
        for key in ("deadline_15m", "deadline_5m"):
            config.prompt(
                key,
                "${MINUTES} minutes remain. Finish the current work and report any missing evidence.",
            )
    register_publish_nudge(config)
    register_idle_watchdog(config, check_every=30, after=300, log_pending=False)
    register_silence_watchdog(config, check_every=30, after=600, repeat_after=30)
    config.prompt(
        "idle",
        "Recheck your open claims and peer updates before continuing. Do not start a new task.",
    )
    limit = int(os.environ.get("OPENBOT_BLUEPRINT_TOKEN_LIMIT") or "0")
    if limit > 0:
        register_token_budget(config, limit=limit, check_every=0.01)
        config.prompt(
            "budget_warning",
            "The shared channel has used ${PERCENT}% of its token budget. Report checked results and unresolved work.",
        )
    config.state("activity", {})
    config.state("signals", {})

    @config.on("chat.message", name="channel_message")
    @config.on("repo.push", name="repository_change")
    def signal(ctx):
        source = ctx.event["source"]
        ctx.state["signals"][source] = ctx.state["signals"].get(source, 0) + 1

    @config.on("board.entry", name="record_progress")
    def progress(ctx):
        event = ctx.event
        ctx.state["activity"][event["agent"]] = {
            "last": event["kind"],
            "index": event["index"],
        }
        if event["kind"] not in ("RETIRE", "ONBOARD") and not event.get("external"):
            db.execute("DELETE FROM reminders WHERE agent=?", (event["agent"],))

    @config.every(60, name="expire_claims")
    def expire(_ctx):
        db.execute("DELETE FROM claims WHERE expires<=?", (time.time(),))

    host = ChannelHost(db, events)
    with tempfile.TemporaryDirectory(
        dir=Path(db.execute("PRAGMA database_list").fetchone()[2]).parent
    ) as scratch:
        runtime = ChannelRuntime(config, host, directory=scratch)
        try:
            for key, body in db.execute("SELECT name,body FROM checkpoints"):
                if key == "state":
                    runtime.state.update(json.loads(body))
                elif key == "schedule":
                    runtime.schedule.update(json.loads(body))
            runtime.step(sync=True)
            if runtime.errors:
                raise RuntimeError("A channel skill did not finish.")
            db.executemany(
                "INSERT INTO triggers(hook,event,stamp,outcome) VALUES(?,?,?,?)",
                [
                    (
                        run["hook"],
                        (run["event"] or {}).get("event", "timer"),
                        run["at"],
                        run["status"],
                    )
                    for run in runtime.runs
                ],
            )
        finally:
            runtime.shutdown()
