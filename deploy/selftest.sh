#!/usr/bin/env bash
# sudo axr selftest: checks on the running server what docs/DEPLOY.md promises. Prints one line
# per check and exits 1 if any fails. Reads the secrets to test with them; prints none.
set -uo pipefail

APP=${AXR_APP:-/opt/axiomrivet/app}
ETC=${AXR_ETC:-/etc/axiomrivet}
set -a
# shellcheck source=/dev/null
. "$ETC/axiomrivet.conf"
# shellcheck source=/dev/null
. "$ETC/stack.env"
# shellcheck source=/dev/null
. "$ETC/app.env"
set +a
export AXR_APP="$APP" AXR_ETC="$ETC"
# The installed command on a server; the checkout's own for an evaluation.
axr() { "$APP/deploy/axr" "$@"; }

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
# Commands inside the application container, as its account (axr pnpm, axr compose).
in_app() { axr compose exec -T "$@"; }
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
# The addresses a TCP port listens on: ss on Linux, lsof where there is no ss (macOS).
listeners() {
	if command -v ss >/dev/null; then
		ss -Htln "sport = :$1" | awk '{print $4}'
	else
		lsof -nP -iTCP:"$1" -sTCP:LISTEN | awk 'NR > 1 {print $9}'
	fi | sed 's/:[0-9]*$//' | sort -u | tr '\n' ' '
}
status() { curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$@"; }

# 1. The application answers over HTTPS, with a certificate the client can verify.
check "HTTPS: $site/login answers 200 with a verified certificate" \
	test "$(curl_site -o /dev/null -w '%{http_code}' "$site/login")" = 200
stylesheet=$(curl_site "$site/login" | grep -o '/assets/styles-[A-Za-z0-9_-]*\.css' | head -n 1)
check "HTTPS: the stylesheet the login page names (${stylesheet:-none}) answers 200" \
	test -n "$stylesheet" -a "$(curl_site -o /dev/null -w '%{http_code}' "$site$stylesheet")" = 200

# 2. Only loopback listeners for every port of the deployment (unless a domain is configured).
for port in "$AXR_HTTPS_PORT" "$AXR_APP_PORT" "$AXR_SUPABASE_PORT"; do
	addresses=$(listeners "$port")
	if [ "$port" = "$AXR_HTTPS_PORT" ] && [ "$AXR_HTTPS_BIND" != 127.0.0.1 ]; then
		check "port $port listens on $AXR_HTTPS_BIND (domain option)" test -n "$addresses"
	else
		check "port $port listens on the loopback only ($addresses)" loopback_only "$addresses"
	fi
done
published=$(docker ps --filter label=com.docker.compose.project=axiomrivet --format '{{.Ports}}' | tr ',' '\n' | grep -- '->' | grep -v '127.0.0.1:' || true)
check "no container of the deployment publishes a port outside 127.0.0.1" test -z "$published"

# A key as request headers, from a file descriptor: never on curl's command line (printf is a
# builtin, so no process lists it either).
key_headers() { printf 'apikey: %s\nauthorization: Bearer %s\n' "$1" "$1"; }

# 3. The gateway answers only a caller that holds one of the API keys, but for signed downloads:
# an account of this server without them reaches neither Auth nor PostgREST nor Storage, and so
# signs in only through the application and its attempt limits.
for path in /auth/v1/settings /auth/v1/token?grant_type=password /rest/v1/ /storage/v1/status; do
	code=$(status "$gateway$path")
	check "gateway without a key refuses $path ($code)" test "$code" = 401
done
code=$(status -H 'apikey: not-a-key-of-this-server' "$gateway/auth/v1/settings")
check "gateway with another key refuses Auth ($code)" test "$code" = 401
code=$(status -H @<(key_headers "$ANON_KEY") "$gateway/auth/v1/settings")
check "gateway with the publishable key reaches Auth ($code)" test "$code" = 200

# 3a. Sign-up is refused; an administrator creates accounts.
signup=$(curl -s --max-time 10 -X POST "$gateway/auth/v1/signup" -H 'content-type: application/json' \
	-H @<(key_headers "$ANON_KEY") \
	-d "{\"email\":\"selftest-$RANDOM@example.test\",\"password\":\"selftest-$RANDOM-$RANDOM\"}")
check "sign-up refused by Auth ($(echo "$signup" | head -c 80))" \
	grep -qi 'signups not allowed' <<<"$signup"

# 3b. Nor directly from the host: the internal networks give the host no address (isolated gateway
# mode), so Auth, PostgREST and Storage refuse a connection from the host on their containers'
# addresses.
for upstream in auth:9999 rest:3000 storage:5000; do
	service=${upstream%:*} port=${upstream#*:}
	container=$(axr compose ps -q "$service" 2>/dev/null | head -n 1)
	# Every IPv4 and global IPv6 address of the container (Docker prints an empty one as text).
	addresses=$([ -n "$container" ] &&
		docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{.GlobalIPv6Address}} {{end}}' "$container" |
		tr ' ' '\n' | sed -nE 's/^([0-9.]+)$/\1/p; s/^([0-9a-fA-F:]*:[0-9a-fA-F:]*)$/[\1]/p' | tr '\n' ' ')
	if [ -z "${addresses// /}" ]; then
		fail "$service: no container address found to test from the host"
		continue
	fi
	for address in $addresses; do
		code=$(status --connect-timeout 3 "http://$address:$port/")
		check "$service on its container address $address refuses a connection from the host ($code)" test "$code" = 000
	done
done

# 4. Nothing of Supabase but signed downloads behind the HTTPS proxy.
check "Auth settings not reachable through HTTPS" \
	bash -c '! grep -q disable_signup <<<"$1"' _ "$(curl_site "$site/auth/v1/settings")"
check "Auth admin endpoint not reachable through HTTPS" \
	bash -c '! grep -q "\"users\"" <<<"$1"' _ "$(curl_site -H @<(key_headers "$SERVICE_ROLE_KEY") "$site/auth/v1/admin/users")"
check "PostgREST not reachable through HTTPS" \
	bash -c '! grep -q swagger <<<"$1"' _ "$(curl_site "$site/rest/v1/")"
# A stored file is served as data: no script of it runs on the application's origin.
check "signed downloads answer with a sandboxing Content-Security-Policy" \
	grep -qi '^content-security-policy: sandbox' <<<"$(curl_site -o /dev/null -D - "$site/storage/v1/object/sign/documents/selftest")"

# 5. Qdrant: on the application's loopback only, refused without its key.
qdrant_status() { in_app app curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$@" http://127.0.0.1:6333/collections; }
check "Qdrant publishes no port on the host" test -z "$(docker ps --filter label=com.docker.compose.service=qdrant --format '{{.Ports}}')"
own=$(in_app app sh -c 'curl -s -o /dev/null -w "%{http_code}" --max-time 5 "http://$(hostname -i | cut -d" " -f1):6333/"' || true)
check "Qdrant does not answer on the application's network address ($own)" test "$own" = 000
code=$(qdrant_status)
check "Qdrant without the API key refused ($code)" \
	bash -c 'case "$1" in 401 | 403) true ;; *) false ;; esac' _ "$code"
check "Qdrant with the API key answers" \
	test "$(in_app -e QDRANT_API_KEY app sh -c 'curl -s -o /dev/null -w "%{http_code}" --max-time 10 -H "api-key: $QDRANT_API_KEY" http://127.0.0.1:6333/collections')" = 200

# 6. No key or secret in what the browser downloads (the build inside the image). The grep runs
# in a one-shot container of the image, the secrets on its standard input: never on a command
# line, never in the running application.
secrets() { printf '%s\n' "$SERVICE_ROLE_KEY" "$JWT_SECRET" "$ANON_KEY" "$QDRANT_API_KEY"; }
secrets | axr compose run --rm --no-deps -T --entrypoint grep app -rlFf /dev/stdin /app/dist/client >/dev/null
check "no key or secret in the client bundle" test "$?" = 1

# 6a. The signing secret of the database's tokens reaches only the one-shot digest command (R42):
# never app.env, never the running application's environment. Compared on the host, the secret
# given to grep as a pattern file (printf is a builtin: no command line holds it).
app_id=$(axr compose ps -q app)
no_secret_in() { ! grep -qFf <(printf '%s\n' "$JWT_SECRET") "$@"; }
app_environment() { docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$app_id"; }
check "the database's signing secret is not in app.env" no_secret_in "$ETC/app.env"
env_now=$(app_environment) && test -n "$env_now"
check "the running application's environment is readable" test "$?" = 0
check "the database's signing secret is not in the running application's environment" \
	no_secret_in <<<"$env_now"

# 6b. The application container: never root, no capability, never privileged, read-only.
check "application runs as uid $(in_app app id -u), not root" test "$(in_app app id -u)" != 0
check "application container has no capability, is not privileged and its root is read-only" \
	test "$(docker inspect -f '{{.HostConfig.Privileged}} {{.HostConfig.CapDrop}} {{.HostConfig.CapAdd}} {{.HostConfig.ReadonlyRootfs}}' "$app_id")" = "false [ALL] [] true"
check "application has no Docker socket" test "$(in_app app sh -c 'test -e /var/run/docker.sock && echo yes || echo no')" = no

# 7. The rule engine and Lean run confined: no network, no write outside their directory and a
#    small /tmp, the toolchain found through the links on PATH.
check "engine and Lean tests in bubblewrap in the container: network refused, writes confined, refusal without sandbox" \
	axr pnpm -s exec vitest run --configLoader runner --project main \
	tests/unit/sandbox.test.ts tests/unit/engine.test.ts tests/unit/lean.test.ts tests/unit/lean-shim.test.ts

# 7b. The drawing around a remark is read by the image's own Tesseract (French and English data).
check "local OCR in the container: a drawing zone rendered and read in bubblewrap with the French and English data" \
	axr pnpm -s exec vitest run --configLoader runner --project main \
	tests/unit/ocr-local.test.ts tests/unit/ocr-sandbox.test.ts
check "production build: the zone renderer sits beside every server module that starts it" \
	in_app app sh -c 'set -- $(grep -rlF "./render-worker.mjs" dist/server); [ $# -gt 0 ] &&
		for f; do test -f "$(dirname "$f")/render-worker.mjs" || exit 1; done'

# 8. Every part answers, at its pinned version (the status page's checks).
check "status: every part healthy at its pinned version" axr pnpm -s status

[ "$failed" = 0 ] && echo "selftest: all checks passed" || echo "selftest: some checks FAILED"
exit "$failed"
