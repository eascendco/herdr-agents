#!/bin/sh
# A 240x150 thumbnail (top of the picture) of an image an agent opened or took, or of a local
# HTML page it linked (rendered by headless Chrome in its own throwaway profile). Writes only
# data/ea-timeline/thumbs/<name>.png.
# usage: thumb.sh <source file> <name>     exit 0 written, 2 bad args, 1 failed
src="$1"; name="$2"
case "$name" in ''|*[!A-Za-z0-9_-]*) exit 2;; esac
[ -f "$src" ] || exit 2
here=$(cd "$(dirname "$0")" && pwd)
out="$here/../../data/ea-timeline/thumbs"
mkdir -p "$out" || exit 1
work=$(mktemp -d "${TMPDIR:-/tmp}/ea-timeline.XXXXXX") || exit 1
trap 'rm -rf "$work"' EXIT
case "$src" in
  *.html|*.htm)
    chrome="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
    [ -x "$chrome" ] || exit 1
    "$chrome" --headless=new --disable-gpu --hide-scrollbars --mute-audio --no-first-run --user-data-dir="$work/profile" \
      --window-size=1280,800 --virtual-time-budget=3000 --screenshot="$work/page.png" "file://$src" >/dev/null 2>&1
    pic="$work/page.png" ;;
  *) pic="$src" ;;
esac
[ -s "$pic" ] || exit 1
sips -s format png --resampleWidth 240 "$pic" --out "$work/w.png" >/dev/null 2>&1 || exit 1
h=$(sips -g pixelHeight "$work/w.png" 2>/dev/null | awk '/pixelHeight/ {print $2}')
if [ "${h:-0}" -gt 150 ]; then sips -c 150 240 --cropOffset 0 0 "$work/w.png" --out "$work/w.png" >/dev/null 2>&1 || exit 1; fi
mv "$work/w.png" "$out/$name.png"
