#!/bin/sh
# Prints OpenRouter's account activity for the last 30 finished UTC days and exits:
# GET openrouter.ai/api/v1/activity, rows of {date, model, usage, requests, prompt_tokens, completion_tokens, ...}.
# Needs a management (provisioning) key, read from the macOS Keychain's service "openrouter-management" only.
# That key can also create and delete keys; this script only ever sends it to this one GET.
# The key goes to curl on stdin, so it isn't in any process's arguments, and is never written anywhere.
# Only network call: openrouter.ai. Exit: 0 = printed, 3 = no key found, 1 = request failed.
key=$(security find-generic-password -s openrouter-management -w 2>/dev/null) || exit 3
[ -n "$key" ] || exit 3
printf 'Authorization: Bearer %s\n' "$key" | curl -s -f -m 20 -H @- https://openrouter.ai/api/v1/activity || exit 1
