#!/bin/sh
# Prints ElevenLabs' subscription (credits used and left this billing period) and exits.
# GET api.elevenlabs.io/v1/user/subscription: character_count, character_limit,
# next_character_count_reset_unix, tier, current_overage. Read-only; needs only the key's User read access.
# The key is the macOS Keychain's (service "elevenlabs"), else ~/.config/elevenlabs/key (mode 600). It goes to
# curl on stdin, so it isn't in any process's arguments, and is never written anywhere. Only network call: api.elevenlabs.io.
# Exit: 0 = printed, 3 = no key found, 1 = request failed.
key=$(security find-generic-password -s elevenlabs -w 2>/dev/null) || key=
[ -n "$key" ] || { [ -r "$HOME/.config/elevenlabs/key" ] && key=$(cat "$HOME/.config/elevenlabs/key"); }
[ -n "$key" ] || exit 3
printf 'xi-api-key: %s\n' "$key" | curl -s -f -m 15 -H @- 'https://api.elevenlabs.io/v1/user/subscription' || exit 1
