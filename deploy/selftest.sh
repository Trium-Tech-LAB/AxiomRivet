#!/usr/bin/env bash
# sudo axr selftest: checks on the running server what docs/DEPLOY.md promises. Prints one line
# per check and exits 1 if any fails. Reads the secrets to test with them; prints none.
set -uo pipefail

APP=/opt/axiomrivet/app
ETC=/etc/axiomrivet
set -a
# shellcheck source=/dev/null
. "$ETC/axiomrivet.conf"
# shellcheck source=/dev/null
. "$ETC/stack.env"
# shellcheck source=/dev/null
. "$ETC/app.env"
set +a

failed=0
pass() { echo "ok    $*"; }
fail() {
	echo "FAIL  $*"
	failed=1
}
check() {
	local label=$1
	shift
	if "$@"; then pass "$label"; else fail "$label"; fi
}

gateway="http://127.0.0.1:$AXR_SUPABASE_PORT"
qdrant="http://127.0.0.1:$AXR_QDRANT_PORT"
site="https://$AXR_SITE_NAME:$AXR_HTTPS_PORT"
root_ca="$AXR_DATA/caddy/caddy/pki/authorities/local/root.crt"
curl_site() {
	local tls=()
	[ "$AXR_TLS" = internal ] && tls=(--cacert "$root_ca")
	[ "$AXR_HTTPS_BIND" != 0.0.0.0 ] && tls+=(--resolve "$AXR_SITE_NAME:$AXR_HTTPS_PORT:$AXR_HTTPS_BIND")
	curl -sS --max-time 10 "${tls[@]}" "$@"
}
loopback_only() {
	[ -n "$1" ] || return 1
	local address
	for address in $1; do
		case "$address" in 127.0.0.1 | "[::1]") ;; *) return 1 ;; esac
	done
}
status() { curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$@"; }

# 1. The application answers over HTTPS, with a certificate the client can verify.
check "HTTPS: $site/login answers 200 with a verified certificate" \
	test "$(curl_site -o /dev/null -w '%{http_code}' "$site/login")" = 200

# 2. Only loopback listeners for every port of the deployment (unless a domain is configured).
for port in "$AXR_HTTPS_PORT" "$AXR_APP_PORT" "$AXR_SUPABASE_PORT" "$AXR_QDRANT_PORT" $((AXR_QDRANT_PORT + 1)); do
	addresses=$(ss -Htln "sport = :$port" | awk '{print $4}' | sed 's/:[0-9]*$//' | sort -u | tr '\n' ' ')
	if [ "$port" = "$AXR_HTTPS_PORT" ] && [ "$AXR_HTTPS_BIND" != 127.0.0.1 ]; then
		check "port $port listens on $AXR_HTTPS_BIND (domain option)" test -n "$addresses"
	else
		check "port $port listens on the loopback only ($addresses)" loopback_only "$addresses"
	fi
done
published=$(docker ps --filter label=com.docker.compose.project=axiomrivet --format '{{.Ports}}' | tr ',' '\n' | grep -- '->' | grep -v '127.0.0.1:' || true)
check "no container of the deployment publishes a port outside 127.0.0.1" test -z "$published"

# 3. Sign-up is refused; an administrator creates accounts.
signup=$(curl -s --max-time 10 -X POST "$gateway/auth/v1/signup" -H 'content-type: application/json' \
	-d "{\"email\":\"selftest-$RANDOM@example.test\",\"password\":\"selftest-$RANDOM-$RANDOM\"}")
check "sign-up refused by Auth ($(echo "$signup" | head -c 80))" \
	grep -qi 'signups not allowed' <<<"$signup"

# 4. Nothing of Supabase but signed downloads behind the HTTPS proxy.
check "Auth settings not reachable through HTTPS" \
	bash -c '! grep -q disable_signup <<<"$1"' _ "$(curl_site "$site/auth/v1/settings")"
check "Auth admin endpoint not reachable through HTTPS" \
	bash -c '! grep -q "\"users\"" <<<"$1"' _ "$(curl_site -H "apikey: $SERVICE_ROLE_KEY" -H "authorization: Bearer $SERVICE_ROLE_KEY" "$site/auth/v1/admin/users")"
check "PostgREST not reachable through HTTPS" \
	bash -c '! grep -q swagger <<<"$1"' _ "$(curl_site "$site/rest/v1/")"

# 5. Qdrant refuses a request without its key.
check "Qdrant without the API key refused ($(status "$qdrant/collections"))" \
	bash -c 'case "$1" in 401 | 403) true ;; *) false ;; esac' _ "$(status "$qdrant/collections")"
check "Qdrant with the API key answers" \
	test "$(status -H "api-key: $QDRANT_API_KEY" "$qdrant/collections")" = 200

# 6. No key or secret in what the browser downloads.
leaked=$(grep -rlF -e "$SERVICE_ROLE_KEY" -e "$JWT_SECRET" -e "$ANON_KEY" -e "$QDRANT_API_KEY" \
	"$APP/dist/client" 2>/dev/null || true)
check "no key or secret in the client bundle" test -z "$leaked"

# 7. The rule engine and Lean run confined: no network, no write outside their directory.
check "engine and Lean tests in bubblewrap: network refused, writes confined, refusal without sandbox" \
	axr pnpm -s exec vitest run tests/unit/sandbox.test.ts tests/unit/engine.test.ts tests/unit/lean.test.ts

[ "$failed" = 0 ] && echo "selftest: all checks passed" || echo "selftest: some checks FAILED"
exit "$failed"
