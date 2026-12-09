#!/bin/sh
# Prints fal's balance and this month's spend as {"billing":{...},"usage":{...}} and exits.
# billing: GET api.fal.ai/v1/account/billing?expand=credits (credits.current_balance, credits.currency).
# usage:   GET api.fal.ai/v1/models/usage?expand=summary from the 1st of this month (summary[].endpoint_id, cost_total);
#          null when the key can't read usage (needs the BILLING preset; READONLY reads only the balance).
# The key is the macOS Keychain's (service "fal"), else ~/.config/fal/key (mode 600). It goes to curl on stdin,
# so it isn't in any process's arguments, and is never written anywhere. Only network call: api.fal.ai.
# Exit: 0 = printed, 3 = no key found, 1 = request failed.
key=$(security find-generic-password -s fal -w 2>/dev/null) || key=
[ -n "$key" ] || { [ -r "$HOME/.config/fal/key" ] && key=$(cat "$HOME/.config/fal/key"); }
[ -n "$key" ] || exit 3
b=$(printf 'Authorization: Key %s\n' "$key" | curl -s -f -m 15 -H @- 'https://api.fal.ai/v1/account/billing?expand=credits') || exit 1
u=$(printf 'Authorization: Key %s\n' "$key" | curl -s -f -m 20 -H @- -G 'https://api.fal.ai/v1/models/usage' \
  --data-urlencode "start=$(date -u +%Y-%m-01)" --data-urlencode 'expand=summary' --data-urlencode 'limit=200') || u=null
[ -n "$u" ] || u=null
printf '{"billing":%s,"usage":%s}\n' "$b" "$u"
