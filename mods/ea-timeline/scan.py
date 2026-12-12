# Timeline events for one Claude Code transcript, read from where the last call stopped.
# Keeps its state (byte offset, the open turn, the last 300 events) in a JSON file per session.
# Events: you (what you typed), in (an hc message from another agent), out (an `hc send` this
# agent ran), reply (the agent's text for one turn, with images it opened or took, pages it
# linked and commits it named). Also reports the last tool step and the transcript's change time
# (for the Stuck? card). Reads only; runs `git show -s` to check a named commit.
# usage: python3 -I scan.py <transcript> <state.json> <cwd>
import json, os, re, subprocess, sys
from datetime import datetime

path, state_path, cwd = sys.argv[1], sys.argv[2], sys.argv[3]
KEEP = 300
IMG = re.compile(r"(/[^\s\"'`()<>]+\.(?:png|jpe?g|webp|gif))", re.I)
SHOT = re.compile(r"herdr-app shot|screencapture|--screenshot|screenshot|playwright|sips ")
LINK = re.compile(r"\[([^\]\n]{1,80})\]\(((?:file|https?)://[^)\s]+)\)")
BARE = re.compile(r"(?<![(\[])\b((?:https?|file)://[^\s)<>\]`'\"]+)")
HASH = re.compile(r"(?<![0-9a-zA-Z/#.-])([0-9a-f]{7,12})(?![0-9a-zA-Z-])")
HC_SEND = re.compile(r"\bhc send\s+([A-Za-z0-9/_-]+)\s+(?:\"((?:[^\"\\]|\\.)*)\"?|'([^']*)'?)", re.S)

try:
    st = json.load(open(state_path))
    if st.get("path") != path:
        raise ValueError
except Exception:
    st = {"path": path, "offset": 0, "events": [], "turn": None, "title": None, "commits": {}}

def ms(ts):
    try:
        return int(datetime.fromisoformat(ts.replace("Z", "+00:00")).timestamp() * 1000)
    except Exception:
        return 0

def clean(s):
    s = re.sub(r"<system-reminder>[\s\S]*?</system-reminder>", "", s)
    s = re.sub(r"</?pasted_content[^>]*>", "", s)
    return s.strip()

def commit(h):
    if h in st["commits"]:
        return st["commits"][h]
    r = subprocess.run(["git", "-C", cwd, "show", "-s", "--format=%h%x09%ct%x09%s", h, "--"], capture_output=True, text=True, timeout=10)
    got = None
    if r.returncode == 0 and r.stdout.strip():
        p = r.stdout.strip().split("\n")[0].split("\t")
        if len(p) == 3:
            got = {"hash": p[0], "at": int(p[1]) * 1000, "subject": p[2]}
    st["commits"][h] = got
    return got

events = st["events"]
turn = st["turn"]  # {"reply": index of the open reply in events or None, "imgs": [...]}

def close():
    global turn
    if turn and turn.get("reply") is not None and 0 <= turn["reply"] < len(events):
        r = events[turn["reply"]]
        text = r["text"]
        links, seen = [], set()
        for label, url in LINK.findall(text):
            if url not in seen:
                seen.add(url); links.append({"label": label, "url": url})
        for url in BARE.findall(text):
            url = url.rstrip(".,;:")
            if url not in seen:
                seen.add(url); links.append({"label": url.split("/")[-1] or url, "url": url})
        r["links"] = links[:8]
        hs = []
        for h in dict.fromkeys(HASH.findall(text)):
            if re.search(r"[a-f]", h) and re.search(r"\d", h):
                c = commit(h)
                if c:
                    hs.append(c)
        r["commits"] = hs[:6]
        r["closed"] = True
    turn = None

def add(e):
    events.append(e)

with open(path, "rb") as f:
    f.seek(st["offset"])
    data = f.read()
end = data.rfind(b"\n") + 1
proj = os.path.basename(os.path.dirname(path))
sid = os.path.basename(path)[:-6]
for raw in data[:end].split(b"\n"):
    if not raw or (b'"user"' not in raw and b'"assistant"' not in raw and b'"ai-title"' not in raw):
        continue
    try:
        j = json.loads(raw)
    except ValueError:
        continue
    t = j.get("type")
    if t == "ai-title":
        st["title"] = j.get("aiTitle") or st["title"]
        continue
    if j.get("isSidechain") or j.get("isMeta") or j.get("isCompactSummary") or j.get("isVisibleInTranscriptOnly"):
        continue
    at = ms(j.get("timestamp", ""))
    uid = j.get("uuid") or ""
    m = j.get("message") or {}
    c = m.get("content")
    if t == "user":
        if isinstance(c, str):
            text, imgs = c, 0
        elif isinstance(c, list):
            tb = [b.get("text", "") for b in c if isinstance(b, dict) and b.get("type") == "text"]
            imgs = sum(1 for b in c if isinstance(b, dict) and b.get("type") == "image")
            if not tb and not imgs:
                continue  # tool results
            text = "\n".join(tb)
        else:
            continue
        s = text.strip()
        if s.startswith("<task-notification") or "<agent-message" in s or s.startswith("Another Claude session"):
            close(); continue
        if s.startswith(("<command-", "<local-command", "Caveat:", "[Request interrupted")) or re.match(r"^(\S*/)?claude(\s|$)", s):
            continue
        if "<hc from=" in s:
            close()
            pre = clean(s.split("<hc from=")[0])
            if pre:
                add({"id": uid + "-you", "at": at, "kind": "you", "text": pre[:2000]})
            for frm, body in re.findall(r'<hc from="([^"]+)">([\s\S]*?)(?:</hc>|$)', s):
                add({"id": uid + "-" + frm, "at": at, "kind": "in", "who": frm, "text": clean(body)[:1200]})
            continue
        s = clean(s)
        if not s and not imgs:
            continue
        close()
        pics = []
        for n in re.findall(r"\[Image #(\d+)\]", s):
            p = f"/private/tmp/claude-{os.getuid()}/{proj}/{sid}/images/{n}.png"
            if os.path.isfile(p):
                pics.append(p)
        add({"id": uid, "at": at, "kind": "you", "text": s[:2000], "imgs": pics})
        continue
    if t != "assistant" or not isinstance(c, list):
        continue
    for b in c:
        if not isinstance(b, dict):
            continue
        if b.get("type") == "text" and b.get("text", "").strip():
            if turn is None:
                turn = {"reply": None, "imgs": []}
            if turn["reply"] is None:
                add({"id": uid, "at": at, "kind": "reply", "text": b["text"].strip(), "imgs": turn["imgs"][:4]})
                turn["reply"] = len(events) - 1
            else:
                r = events[turn["reply"]]
                r["text"] = (r["text"] + "\n\n" + b["text"].strip())[:20000]
                r["at"] = at
        elif b.get("type") == "tool_use":
            i = b.get("input") or {}
            detail = str(i.get("command") or i.get("file_path") or i.get("description") or i.get("pattern") or i.get("url") or i.get("prompt") or "").strip().split("\n")[0]
            st["last"] = {"tool": b.get("name") or "tool", "detail": detail[:160], "at": at}
            found = []
            if b.get("name") == "Read" and IMG.search(i.get("file_path") or ""):
                found.append(i["file_path"])
            if b.get("name") == "Bash":
                cmd = i.get("command") or ""
                for to, a, q in HC_SEND.findall(cmd):
                    add({"id": f"{uid}-out-{to}", "at": at, "kind": "out", "who": to, "text": (a or q)[:1200]})
                if SHOT.search(cmd):
                    found += IMG.findall(cmd)
            for p in found:
                if not os.path.isfile(p):
                    continue
                if turn is None:
                    turn = {"reply": None, "imgs": []}
                if turn["reply"] is None:
                    if p not in turn["imgs"]:
                        turn["imgs"].append(p)
                else:
                    r = events[turn["reply"]]
                    if p not in r["imgs"]:
                        r["imgs"] = (r["imgs"] + [p])[-4:]

# Trim, keeping the open reply's index right.
if len(events) > KEEP:
    cut = len(events) - KEEP
    del events[:cut]
    if turn and turn.get("reply") is not None:
        turn["reply"] -= cut
        if turn["reply"] < 0:
            turn["reply"] = None
st["offset"] += end
st["turn"] = turn
st["events"] = events
if len(st["commits"]) > 500:
    st["commits"] = {}
tmp = state_path + ".tmp"
with open(tmp, "w") as f:
    json.dump(st, f)
os.replace(tmp, state_path)
print(json.dumps({"title": st["title"], "events": events[-200:], "open": bool(turn and turn.get("reply") is not None), "last": st.get("last"), "mtime": int(os.path.getmtime(path) * 1000)}))
