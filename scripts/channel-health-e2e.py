import json
import sqlite3
import subprocess
import sys
import tempfile
from pathlib import Path
from uuid import uuid4

root=Path(__file__).resolve().parents[1]
out=root/".openbot-build/organization/beta6"
out.mkdir(exist_ok=True,parents=True)
worker=root/"src/backend/agensh/board/worker.py"
with tempfile.TemporaryDirectory(dir=out) as temp:
    board=Path(temp)/"test.sqlite"
    def call(action,agent="one",generation="current",**args):
        packet={"task":"task-"+agent,"operation":str(uuid4()),"agent":agent,"generation":generation,"action":action,"args":args,"members":{}}
        result=subprocess.run([sys.executable,"-I","-S","-B","-X","utf8",str(worker),str(board)],input=json.dumps(packet).encode(),stdout=subprocess.PIPE,check=True,timeout=15)
        return json.loads(result.stdout)

    assert call("start")["accepted"]
    assert call("start","two","peer")["accepted"]
    with sqlite3.connect(board) as fixture:
        fixture.execute("UPDATE notes SET stamp=stamp-900")
    fixture.close()
    assert call("pulse",idleMs=650000,running=True)["accepted"]
    snapshot=call("status","two","peer")
    assert any(p["agent"]=="one" and p["state"]=="silent" for p in snapshot["progress"])
    assert call("pulse",idleMs=0,running=True)["accepted"]
    assert any(p["agent"]=="one" and p["state"]=="running" for p in call("status")["progress"])
    assert call("write",type="CLAIM",label="work",content="Review work")["accepted"]
    assert not call("write","two","peer",type="CLAIM",label="other",content="review  WORK")["accepted"]
    assert call("finish",state="interrupted")["accepted"]
    assert call("start",generation="next")["accepted"]
    assert not call("pulse",idleMs=800000,running=True)["accepted"]
    assert call("write","two","peer",type="CLAIM",label="work",content="Review work")["accepted"]
    assert len(call("status","two","peer")["progress"])==2
    report={"silenceDetected":True,"resumed":True,"staleSessionRejected":True,"duplicateWorkAvoided":True,"reassigned":True}
    (out/"health.json").write_text(json.dumps(report,indent=2),encoding="utf8")
    print(report)
