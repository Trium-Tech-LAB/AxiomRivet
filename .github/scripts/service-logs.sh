#!/usr/bin/env bash
# After a failed suite: the local Supabase services' logs (native runtime) copied to a folder for
# the run's artifact, JSON Web Tokens and key-like values blanked, and a short summary printed in the
# job's log: the auth server's errors, the HTTP 5xx answers, and the database's fatal
# errors, timeouts and connection refusals. The tests' own expected errors (permission denied,
# raised exceptions) are not in the summary. Usage: service-logs.sh <output folder>
set -uo pipefail
out=${1:?output folder}
mkdir -p "$out"
logs=$(ls -d "$HOME"/.supabase/stacks/*/logs 2>/dev/null | head -1)
if [ -z "$logs" ]; then
	echo "service-logs: no native stack logs under $HOME/.supabase/stacks"
	exit 0
fi
redact() {
	sed -E -e 's/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/<jwt>/g' \
		-e 's/((key|secret|token|password|apikey)[^A-Za-z0-9]{1,4})[A-Za-z0-9+\/_=.-]{16,}/\1<hidden>/Ig'
}
for service in "$logs"/*/; do
	name=$(basename "$service")
	cat "$service"*/*.log 2>/dev/null | redact >"$out/$name.log"
done
summary() {
	local name=$1 pattern=$2
	[ -s "$out/$name.log" ] || return 0
	echo "== $name"
	grep -aE "$pattern" "$out/$name.log" | tail -n 40 | cut -c1-400
}
summary auth '"level":"(error|fatal|panic)"|"status":5[0-9]{2}'
summary rest 'HTTP/[0-9.]+" 5[0-9]{2} '
summary gateway 'HTTP/[0-9.]+" 5[0-9]{2} '
# Storage logs one JSON object per line (pino: level 50 is an error): the failed requests,
# grouped by error, bucket and status, with their first and last time.
if [ -s "$out/storage.log" ]; then
	echo "== storage"
	grep -a '"level":[56]0' "$out/storage.log" | sed 's/^[^{]*//' |
		jq -rR 'fromjson? | [(.time / 1000 | todate),
			((.req.url // "") | split("/")[2:3][0] // ""), (.res.statusCode // ""),
			(.error.message // .msg // "")] | @tsv' |
		sort | awk -F'\t' '{key = $2 "\t" $3 "\t" $4; n[key]++; if (!(key in first)) first[key] = $1;
			last[key] = $1} END {for (k in n) print n[k] "\t" first[k] "\t" last[k] "\t" k}' |
		sort -k2 | sed 's/^/count, first, last, bucket, status, error: /' | head -n 20
fi
# Only the server's own lines (with its log prefix), not the text of statements it logs.
summary database 'UTC \[[0-9]+\] .*((FATAL|PANIC):|canceling statement due to|remaining connection slots|too many clients|out of memory|deadlock detected|terminating)'
exit 0
