#!/bin/sh
# fal details for ea-usage, read-only. Two modes:
#   fal-details.sh usage START TZ          GET api.fal.ai/v1/models/usage, daily time series and summary per
#                                          endpoint from START (ISO date) in timezone TZ (e.g. Europe/London)
#   fal-details.sh requests ENDPOINT START  GET api.fal.ai/v1/models/requests/by-endpoint, the 6 newest
#                                          requests of ENDPOINT since START, with their input and output
# The key is the macOS Keychain's service "fal-history" (a read-only key that may read request history);
# usage falls back to service "fal". It goes to curl on stdin, so it isn't in any process's arguments, and
# is never written anywhere. Only network call: api.fal.ai.
# Exit: 0 = printed, 3 = no key found, 2 = bad arguments, 1 = request failed.
safe() { case "$1" in ''|*[!A-Za-z0-9/_.:+-]*) exit 2 ;; esac; }
mode=$1; safe "$mode"; safe "$2"; safe "$3"
key=$(security find-generic-password -s fal-history -w 2>/dev/null) || key=
if [ -z "$key" ] && [ "$mode" = usage ]; then key=$(security find-generic-password -s fal -w 2>/dev/null) || key=; fi
[ -n "$key" ] || exit 3
case "$mode" in
  usage)
    printf 'Authorization: Key %s\n' "$key" | curl -s -f -m 25 -H @- -G 'https://api.fal.ai/v1/models/usage' \
      --data-urlencode "start=$2" --data-urlencode "timezone=$3" --data-urlencode 'timeframe=day' \
      --data-urlencode 'expand=time_series' --data-urlencode 'expand=summary' --data-urlencode 'limit=200' || exit 1 ;;
  requests)
    printf 'Authorization: Key %s\n' "$key" | curl -s -f -m 25 -H @- -G 'https://api.fal.ai/v1/models/requests/by-endpoint' \
      --data-urlencode "endpoint_id=$2" --data-urlencode "start=$3" --data-urlencode 'limit=6' --data-urlencode 'expand=payloads' || exit 1 ;;
  *) exit 2 ;;
esac
