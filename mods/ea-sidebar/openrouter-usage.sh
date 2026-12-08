#!/bin/sh
# Prints OpenRouter's credits JSON ({"data":{"total_credits","total_usage"}}) and exits.
# The key is the macOS Keychain's (service "openrouter"), else ~/.config/openrouter/key, else OpenCode 1.x's
# ~/.local/share/opencode/auth.json (OpenCode 2.x keeps logins in its database instead). It goes to curl on stdin, so it isn't in any
# process's arguments, and is never written anywhere. Only network call: openrouter.ai.
# Exit: 0 = printed, 3 = no key found, 1 = request failed.
auth="${XDG_DATA_HOME:-$HOME/.local/share}/opencode/auth.json"
key=$(security find-generic-password -s openrouter -w 2>/dev/null) || key=
[ -n "$key" ] || { [ -r "$HOME/.config/openrouter/key" ] && key=$(cat "$HOME/.config/openrouter/key"); }
[ -n "$key" ] || key=$(plutil -extract openrouter.key raw -o - "$auth" 2>/dev/null) || exit 3
[ -n "$key" ] || exit 3
printf 'Authorization: Bearer %s\n' "$key" | curl -s -f -m 15 -H @- https://openrouter.ai/api/v1/credits || exit 1
