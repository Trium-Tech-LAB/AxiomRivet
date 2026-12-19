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
summary storage '"level":"?(warn|error|fatal)|"statusCode":5[0-9]{2}'
summary database 'FATAL:|PANIC:|timeout|could not|too many|out of memory|deadlock|terminating'
exit 0
