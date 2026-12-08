# Flight deck readout for one Claude Code transcript, read from byte `offset` on.
# Counts only this process's run (lines stamped at or after `started`, ms) on the main thread:
# tool calls, tokens sent and received (each API reply once, by message id), and the last
# reply's input and output. Stops at the last complete line so the next call resumes there.
# usage: python3 -I scan.py <transcript> <started_ms> <offset> <last_message_id>
import json, sys
from datetime import datetime

path, started, offset, last_id = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), sys.argv[4]
out = {"offset": offset, "lastId": last_id, "tools": 0, "total": 0, "io": None}
with open(path, "rb") as f:
    f.seek(offset)
    data = f.read()
end = data.rfind(b"\n") + 1
out["offset"] = offset + end
for raw in data[:end].split(b"\n"):
    if b'"assistant"' not in raw:
        continue
    try:
        j = json.loads(raw)
    except ValueError:
        continue
    if j.get("type") != "assistant" or j.get("isSidechain"):
        continue
    ts = j.get("timestamp")
    try:
        ms = int(datetime.fromisoformat(ts.replace("Z", "+00:00")).timestamp() * 1000)
    except Exception:
        continue
    if ms < started:
        continue
    m = j.get("message") or {}
    content = m.get("content") if isinstance(m.get("content"), list) else []
    out["tools"] += sum(1 for c in content if isinstance(c, dict) and c.get("type") == "tool_use")
    u = m.get("usage") or {}
    inp = (u.get("input_tokens") or 0) + (u.get("cache_read_input_tokens") or 0) + (u.get("cache_creation_input_tokens") or 0)
    outp = u.get("output_tokens") or 0
    if inp or outp:
        out["io"] = {"input": inp, "output": outp}
        mid = m.get("id") or ""
        if mid != out["lastId"]:
            out["total"] += inp + outp
            out["lastId"] = mid
print(json.dumps(out))
