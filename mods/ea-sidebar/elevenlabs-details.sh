#!/bin/sh
# ElevenLabs details for ea-usage, read-only. Two modes:
#   elevenlabs-details.sh stats BREAKDOWN START_MS END_MS   GET /v1/usage/character-stats, daily credits
#                                     split by BREAKDOWN (voice, model or product_type); needs usage read
#   elevenlabs-details.sh history                           GET /v1/history, the 8 newest generations;
#                                     needs speech_history_read
# The key is the macOS Keychain's (service "elevenlabs"), else ~/.config/elevenlabs/key (mode 600). It goes
# to curl on stdin, so it isn't in any process's arguments, and is never written anywhere.
# Only network call: api.elevenlabs.io. Exit: 0 = printed, 3 = no key found, 2 = bad arguments, 1 = request failed.
key=$(security find-generic-password -s elevenlabs -w 2>/dev/null) || key=
[ -n "$key" ] || { [ -r "$HOME/.config/elevenlabs/key" ] && key=$(cat "$HOME/.config/elevenlabs/key"); }
[ -n "$key" ] || exit 3
case "$1" in
  stats)
    case "$2" in voice|model|product_type) ;; *) exit 2 ;; esac
    case "$3$4" in ''|*[!0-9]*) exit 2 ;; esac
    printf 'xi-api-key: %s\n' "$key" | curl -s -f -m 20 -H @- -G 'https://api.elevenlabs.io/v1/usage/character-stats' \
      --data-urlencode "start_unix=$3" --data-urlencode "end_unix=$4" --data-urlencode 'aggregation_interval=day' \
      --data-urlencode "breakdown_type=$2" || exit 1 ;;
  history)
    printf 'xi-api-key: %s\n' "$key" | curl -s -f -m 20 -H @- 'https://api.elevenlabs.io/v1/history?page_size=8' || exit 1 ;;
  *) exit 2 ;;
esac
