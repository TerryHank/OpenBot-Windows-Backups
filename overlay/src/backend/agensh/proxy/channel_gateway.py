import hmac
import json
import os
import sys
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
for name in list(os.environ):
    if name.startswith("UPSTREAM_"):
        del os.environ[name]
options = json.loads(sys.stdin.readline())
upstream = "https://api-maas.teleai.com.cn"
if "loopback" in options:
    port = int(options["loopback"])
    if not 1 <= port <= 65535:
        raise ValueError("Invalid test port")
    upstream = f"http://127.0.0.1:{port}"
os.environ["UPSTREAM"] = upstream
os.environ["UPSTREAM_RETRY_ATTEMPTS"] = "1"
os.environ["UPSTREAM_REQUEST_TIMEOUT_SECONDS"] = "90"
os.environ["UPSTREAM_USAGE_LOG"] = options["usage"]
import model_proxy as proxy

proxy.log = lambda _message: None
normalize = proxy.normalize_usage


def usage_with_presence(path, usage):
    values = normalize(path, usage)
    if values is not None and path == "/v1/responses":
        raw = (usage.get("output_tokens_details") or {}).get("reasoning_tokens")
        values["reasoning_reported"] = (
            isinstance(raw, int) and not isinstance(raw, bool) and raw >= 0
        )
    return values


proxy.normalize_usage = usage_with_presence
proxy.UPSTREAM_AUTH_TOKEN = options.pop("key")
identity = options["identity"]
run = options["run"]
if not proxy.UPSTREAM_AUTH_TOKEN or not identity or not run:
    raise ValueError("Missing configuration")
meter = Path(options["meter"])
lock = threading.Lock()
requests = []
limit = 6


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


opener = urllib.request.build_opener(
    urllib.request.ProxyHandler({}),
    proxy._ConnectTimedHTTPHandler(),
    proxy._ConnectTimedHTTPSHandler(),
    NoRedirect(),
)


def persist():
    with meter.open("w", encoding="utf-8") as stream:
        json.dump(requests, stream)
        stream.flush()
        os.fsync(stream.fileno())


def send(req, timeout):
    if req.full_url != upstream + "/v1/responses" or req.get_method() != "POST":
        raise ValueError("Route refused")
    body = json.loads(req.data)
    if (
        body.get("model") != "Xing4.1-Preview"
        or body.get("reasoning", {}).get("effort") != "none"
    ):
        raise ValueError("Wrong model")
    with lock:
        if len(requests) >= limit:
            raise ValueError("Request budget exhausted")
        item = {
            "number": len(requests) + 1,
            "start": time.time(),
            "bytes": len(req.data),
            "instructions_chars": len(body.get("instructions") or ""),
            "tools_chars": len(json.dumps(body.get("tools"), ensure_ascii=False)),
            "input_chars": len(json.dumps(body.get("input"), ensure_ascii=False)),
            "effort": body["reasoning"]["effort"],
            "protocol": "responses",
        }
        requests.append(item)
        persist()
    try:
        res = opener.open(req, timeout=timeout)
        status = res.status
        return res
    except urllib.error.HTTPError as exc:
        status = exc.code
        raise
    finally:
        with lock:
            item.update(status=locals().get("status", 0), headersAt=time.time())
            persist()


proxy.open_upstream = send


class ChannelHandler(proxy.Handler):
    def _proxy(self):
        if (
            self.command != "POST"
            or self.path != "/v1/responses"
            or not hmac.compare_digest(
                self.headers.get("Authorization", ""), "Bearer " + identity
            )
        ):
            return self._refuse(403, "forbidden", "Invalid trial request.")
        with lock:
            exhausted = len(requests) >= limit
        if exhausted:
            return self._refuse(403, "budget", "The shared model budget is spent.")
        return super()._proxy()


with meter.open("x", encoding="utf-8") as initial:
    initial.write("[]")
with proxy.ProxyServer(("127.0.0.1", 0), ChannelHandler) as server:
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    print(server.server_port, flush=True)
    sys.stdin.readline()
    server.shutdown()
    thread.join()
