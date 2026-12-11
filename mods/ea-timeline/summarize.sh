#!/bin/sh
# One Haiku summary of one agent reply, through the claude CLI on your subscription (no API key).
# The reply is read from data/ea-timeline/in/<id>.txt (written by ea-timeline, removed here) and
# the JSON answer goes to data/ea-timeline/sum/<id>.json. No tools, no settings files, no MCP
# servers, nothing saved as a session. Run only by ea-timeline, once per reply.
# usage: summarize.sh <id> <agent name>     exit 0 written, 2 bad args, 1 failed
id="$1"; who="$2"
case "$id" in ''|*[!A-Za-z0-9_-]*) exit 2;; esac
case "$who" in ''|*[!A-Za-z0-9\ ._-]*) exit 2;; esac
here=$(cd "$(dirname "$0")" && pwd)
out="$here/../../data/ea-timeline/sum"
src="$here/../../data/ea-timeline/in/$id.txt"
[ -f "$src" ] || exit 2
mkdir -p "$out" || exit 1
cd "$out" || exit 1
command -v claude >/dev/null 2>&1 || PATH="$HOME/.local/bin:$PATH"
tmp="$out/.$id.$$"
{ printf 'Agent: %s\n\n' "$who"; head -c 12000 "$src"; } | claude -p --model haiku --no-session-persistence --setting-sources "" --strict-mcp-config --tools "" --system-prompt "$(cat "$here/summary-prompt.txt")" > "$tmp" 2>/dev/null
rc=$?
rm -f "$src"
if [ $rc -eq 0 ] && [ -s "$tmp" ]; then mv "$tmp" "$out/$id.json"; exit 0; fi
rm -f "$tmp"; exit 1
