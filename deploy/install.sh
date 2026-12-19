#!/usr/bin/env bash
# Installs, or upgrades, AxiomRivet in one command (docs/DEPLOY.md):
#
#   sudo /opt/axiomrivet/app/deploy/install.sh [--demo [EMAIL]]
#
# On a Linux server, from the checkout at /opt/axiomrivet/app, as root. It builds the application
# image from pinned inputs only (deploy/image/Dockerfile), starts every part in Docker, applies the
# migrations, checks that every part answers at its pinned version, and, with --demo, loads the
# fabricated demonstration project into a new account. Safe to run again: a second run on the same
# commit changes nothing, but the first account's link until it is used. It touches nothing it did
# not create: no package, no firewall rule, no other proxy site, no other container, no port outside
# 127.0.0.1 unless /etc/axiomrivet/axiomrivet.conf says so.
#
# With --evaluation, on a workstation (Linux, or macOS with Docker Desktop or colima) and without
# root: the settings and data go to ~/.axiomrivet, and the site to https://localhost:8443, or the
# port given with --port (docs/DEPLOY.md, "Evaluation on a workstation"). The install stops before
# starting anything if a port it needs is already used by another program.
set -euo pipefail

started=$(date +%s)
say() { printf '\n== %s\n' "$*"; }
die() {
	echo "install: $*" >&2
	exit 1
}

APP=$(cd "$(dirname "$0")/.." && pwd -P)
mode=server
demo=
port=
while [ $# -gt 0 ]; do
	case "$1" in
	--demo)
		demo=demo@axiomrivet.test
		if [ $# -gt 1 ] && [ "${2#--}" = "$2" ]; then
			demo=$2
			shift
		fi
		;;
	--evaluation) mode=evaluation ;;
	--port)
		[ $# -gt 1 ] && [ "$2" -ge 1024 ] 2>/dev/null && [ "$2" -le 65535 ] ||
			die "--port needs a port number from 1024 to 65535"
		port=$2
		shift
		;;
	*) die "unknown option $1 (usage: install.sh [--evaluation [--port PORT]] [--demo [EMAIL]])" ;;
	esac
	shift
done

if [ "$mode" = server ]; then
	ETC=/etc/axiomrivet
	[ "$(id -u)" = 0 ] || die "run as root (sudo deploy/install.sh), or use --evaluation on a workstation"
	[ "$APP" = /opt/axiomrivet/app ] || die "the repository must be checked out at /opt/axiomrivet/app"
	# Never beside an upgrade from the status page: the agent holds this lock, and runs this script
	# itself with the lock inherited. Its timer also takes the lock each minute for under a second
	# to look for a request, so wait a little before saying an upgrade is running.
	if [ -z "${AXR_UPGRADE_LOCKED:-}" ]; then
		exec 9>/run/axiomrivet-upgrade.lock
		flock -w 30 9 || die "an upgrade requested on the status page is running (journalctl -u axiomrivet-upgrade)"
	fi
else
	[ "$(id -u)" != 0 ] || die "--evaluation runs as your own account, not root"
	ETC=$HOME/.axiomrivet/etc
fi
[ -z "$port" ] || [ "$mode" = evaluation ] ||
	die "--port is for --evaluation; on a server, set AXR_HTTPS_PORT and AXR_PUBLIC_URL in $ETC/axiomrivet.conf"
export AXR_APP="$APP" AXR_ETC="$ETC"
axr() { "$APP/deploy/axr" "$@"; }

say "prerequisites"
command -v docker >/dev/null || die "Docker is required (docs/DEPLOY.md, Prerequisites)"
docker compose version >/dev/null 2>&1 || die "the Docker compose plugin is required"
docker buildx version >/dev/null 2>&1 || die "the Docker buildx plugin is required (it builds the image)"
command -v openssl >/dev/null || die "openssl is required"
docker info >/dev/null 2>&1 || die "Docker is not running, or this account may not use it"
# The internal networks are created in the isolated gateway mode, which Docker Engine has from
# 28.0: an earlier one would let the server's host reach Auth directly (docs/DEPLOY.md).
docker_version=$(docker version -f '{{.Server.Version}}')
docker_major=${docker_version%%.*}
case "$docker_major" in '' | *[!0-9]*) die "cannot read Docker Engine's version ('$docker_version'); 28.0 or later is required (docs/DEPLOY.md, Prerequisites)" ;; esac
[ "$docker_major" -ge 28 ] ||
	die "Docker Engine 28.0 or later is required, this server runs $docker_version (docs/DEPLOY.md, Prerequisites)"
echo "docker $docker_version, compose $(docker compose version --short)"

if [ "$mode" = server ]; then
	say "account axiomrivet"
	id axiomrivet >/dev/null 2>&1 ||
		useradd --system --home-dir /var/lib/axiomrivet --create-home --shell /usr/sbin/nologin axiomrivet
fi

say "settings in $ETC"
install -d -m 755 "$ETC"
if [ ! -f "$ETC/axiomrivet.conf" ]; then
	if [ "$mode" = server ]; then
		install -m 644 "$APP/deploy/axiomrivet.conf.example" "$ETC/axiomrivet.conf"
	else
		# The workstation's own data directories and account, nothing outside the home folder.
		sed -e "s|^AXR_DATA=.*|AXR_DATA=$HOME/.axiomrivet/data|" \
			-e "s|^AXR_BACKUP_DIR=.*|AXR_BACKUP_DIR=$HOME/.axiomrivet/backups|" \
			"$APP/deploy/axiomrivet.conf.example" >"$ETC/axiomrivet.conf"
		{
			printf 'AXR_UID=%s\nAXR_GID=%s\n' "$(id -u)" "$(id -g)"
			# The proxy publishes its port instead of using the host's network, which Docker
			# Desktop does not give.
			echo "AXR_COMPOSE_OVERRIDE=$APP/deploy/compose.evaluation.yml"
		} >>"$ETC/axiomrivet.conf"
	fi
fi
# --port, at the first install or later: the HTTPS port and the address shown to the user.
if [ -n "$port" ]; then
	sed -i.bak -e "s|^AXR_HTTPS_PORT=.*|AXR_HTTPS_PORT=$port|" \
		-e "s|^AXR_PUBLIC_URL=https://localhost:[0-9]*$|AXR_PUBLIC_URL=https://localhost:$port|" \
		"$ETC/axiomrivet.conf"
	rm -f "$ETC/axiomrivet.conf.bak"
fi
set -a
# shellcheck source=/dev/null
. "$ETC/axiomrivet.conf"
set +a

# On a workstation, every port the deployment publishes must be free, or already this deployment's.
# Otherwise its address would lead to another program (an SSH tunnel to a server on the same port,
# say) while the install reports success. A server's ports are the operator's (and an upgrade from
# the R1 layout finds its own services on them until it stops them below).
if [ "$mode" = evaluation ]; then
	ours=$(docker ps --filter label=com.docker.compose.project=axiomrivet --format '{{.Ports}}')
	for p in "$AXR_HTTPS_PORT" "$AXR_APP_PORT" "$AXR_SUPABASE_PORT"; do
		case "$ours" in *":$p->"*) continue ;; esac
		if (exec 3<>"/dev/tcp/127.0.0.1/$p") 2>/dev/null; then
			hint="set another port for it in $ETC/axiomrivet.conf"
			[ "$p" != "$AXR_HTTPS_PORT" ] || hint="run again with --port PORT"
			die "port $p on 127.0.0.1 is already used by another program (lsof -nP -iTCP:$p -sTCP:LISTEN); $hint"
		fi
	done
fi

say "secrets (generated once, readable by $(id -un) only)"
umask 077
# BEGIN jwt (tests/unit/install-secrets.test.ts runs these functions)
# A JSON Web Token signed with HS256, base64url without padding. No secret goes on a command line,
# where any account of the machine would read it in the process list: the key and the data reach
# openssl on its standard input only, through printf, a builtin of bash that starts no process.
b64url() { openssl base64 -A | tr '+/' '-_' | tr -d '='; }
# The bytes written in hexadecimal by $1, raw on standard output.
hex_bytes() {
	local hex=$1 out='' i
	for ((i = 0; i < ${#hex}; i += 2)); do out+="\\x${hex:i:2}"; done
	# shellcheck disable=SC2059 # the format holds only \xHH escapes built above
	printf "$out"
}
# HMAC-SHA256 (RFC 2104) of $2 under the key $1, raw on standard output, with openssl's SHA-256
# alone: the HMAC option of openssl would take the key as an argument. In the C locale, so that
# the key is read byte by byte whatever the caller's locale (UTF-8 would read a character).
hmac_sha256() {
	local LC_ALL=C
	local key=$1 hex='' ipad='' opad='' inner i byte
	for ((i = 0; i < ${#key}; i++)); do
		printf -v byte '%02x' "'${key:i:1}"
		hex+=$byte
	done
	# A key longer than the block (64 bytes) is hashed first.
	if [ ${#hex} -gt 128 ]; then
		hex=$(hex_bytes "$hex" | openssl dgst -sha256 -r | cut -c1-64)
	fi
	while [ ${#hex} -lt 128 ]; do hex="${hex}00"; done
	for ((i = 0; i < 128; i += 2)); do
		printf -v byte '%02x' $((16#${hex:i:2} ^ 0x36))
		ipad+=$byte
		printf -v byte '%02x' $((16#${hex:i:2} ^ 0x5c))
		opad+=$byte
	done
	inner=$({
		hex_bytes "$ipad"
		printf '%s' "$2"
	} | openssl dgst -sha256 -r | cut -c1-64)
	{
		hex_bytes "$opad"
		hex_bytes "$inner"
	} | openssl dgst -sha256 -binary
}
jwt() {
	local header payload signature now
	now=$(date +%s)
	header=$(printf '{"alg":"HS256","typ":"JWT"}' | b64url)
	payload=$(printf '{"role":"%s","iss":"supabase","iat":%d,"exp":%d}' "$2" "$now" $((now + 315360000)) | b64url)
	signature=$(hmac_sha256 "$1" "$header.$payload" | b64url)
	printf '%s.%s.%s' "$header" "$payload" "$signature"
}
# The template of app.env on standard input, with the publishable, service and Qdrant keys ($1 to
# $3) filled in by bash itself, never by a command (sed) whose arguments would hold them.
fill_app_env() {
	local line
	while IFS= read -r line || [ -n "$line" ]; do
		line=${line//@ANON_KEY@/"$1"}
		line=${line//@SERVICE_ROLE_KEY@/"$2"}
		line=${line//@QDRANT_API_KEY@/"$3"}
		printf '%s\n' "$line"
	done
}
# END jwt
if [ ! -f "$ETC/stack.env" ]; then
	JWT_SECRET=$(openssl rand -hex 32)
	{
		echo "# Generated by deploy/install.sh. Never copy into the repository."
		echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)"
		echo "JWT_SECRET=$JWT_SECRET"
		# The API keys are tokens signed with the JWT secret (anon and service_role, ten years).
		echo "ANON_KEY=$(jwt "$JWT_SECRET" anon)"
		echo "SERVICE_ROLE_KEY=$(jwt "$JWT_SECRET" service_role)"
	} >"$ETC/stack.env"
	unset JWT_SECRET
fi
# R119: the key the application presents to the API's signer (deploy/compose.yml, api-signer).
grep -q '^AXR_API_SIGNER_KEY=' "$ETC/stack.env" ||
	echo "AXR_API_SIGNER_KEY=$(openssl rand -hex 32)" >>"$ETC/stack.env"
chmod 600 "$ETC/stack.env"
if [ ! -f "$ETC/app.env" ]; then
	anon=$(sed -n 's/^ANON_KEY=//p' "$ETC/stack.env")
	service=$(sed -n 's/^SERVICE_ROLE_KEY=//p' "$ETC/stack.env")
	fill_app_env "$anon" "$service" "$(openssl rand -hex 32)" <"$APP/deploy/app.env.example" >"$ETC/app.env"
	unset anon service
fi
# The settings screen encrypts the provider's API key with it (docs/DEPLOY.md).
grep -q '^LLM_SETTINGS_KEY=' "$ETC/app.env" ||
	echo "LLM_SETTINGS_KEY=$(openssl rand -base64 32)" >>"$ETC/app.env"
chmod 600 "$ETC/app.env"
umask 022

say "data in $AXR_DATA"
if [ "$mode" = server ]; then
	install -d -m 750 -o axiomrivet -g axiomrivet "$AXR_DATA" "$AXR_DATA/qdrant"
	install -d -m 700 "$AXR_BACKUP_DIR"
else
	install -d -m 750 "$AXR_DATA" "$AXR_DATA/qdrant"
	install -d -m 700 "$AXR_BACKUP_DIR"
fi

# The application container's AppArmor profile, where AppArmor is on: it lets bubblewrap create
# its namespaces there, and nothing more than Docker's own profile otherwise. Without AppArmor
# (macOS, some distributions) Docker ignores the profile's name.
if [ "$(cat /sys/module/apparmor/parameters/enabled 2>/dev/null)" = Y ]; then
	say "AppArmor profile axiomrivet-app"
	[ "$mode" = server ] || die "AppArmor is on: install as root on a server, not with --evaluation"
	command -v apparmor_parser >/dev/null || die "AppArmor is on but apparmor_parser is missing (apt install apparmor)"
	if ! cmp -s "$APP/deploy/security/axiomrivet-app.apparmor" /etc/apparmor.d/axiomrivet-app ||
		! grep -q '^axiomrivet-app ' /sys/kernel/security/apparmor/profiles; then
		install -m 644 "$APP/deploy/security/axiomrivet-app.apparmor" /etc/apparmor.d/axiomrivet-app
		apparmor_parser -r -W /etc/apparmor.d/axiomrivet-app
		echo "loaded"
	else
		echo "unchanged"
	fi
elif docker info --format '{{range .SecurityOptions}}{{.}} {{end}}' | grep -q 'name=apparmor'; then
	# Docker runs in a virtual machine that enforces AppArmor (colima, Lima): the profile must be
	# loaded there, which this machine cannot do. Probe it with the proxy's pinned image.
	say "AppArmor profile axiomrivet-app in Docker's virtual machine"
	probe=$(sed -n 's/^ *image: *\(caddy:.*\)$/\1/p' "$APP/deploy/compose.yml" | head -n 1)
	docker image inspect "$probe" >/dev/null 2>&1 || docker pull -q "$probe" >/dev/null
	docker run --rm --security-opt apparmor=axiomrivet-app --entrypoint true "$probe" >/dev/null 2>&1 ||
		die "Docker's virtual machine enforces AppArmor and has no profile axiomrivet-app. Load $APP/deploy/security/axiomrivet-app.apparmor into it (colima: colima ssh [-p PROFILE] -- sudo apparmor_parser -r -W $APP/deploy/security/axiomrivet-app.apparmor), then run install.sh again"
	echo "loaded"
fi

if [ "$mode" = server ]; then
	say "operator command, release signers, backup, digest and upgrade timers"
	cmp -s "$APP/deploy/axr" /usr/local/sbin/axr || install -m 755 "$APP/deploy/axr" /usr/local/sbin/axr
	# The keys that sign the project's releases (docs/DEPLOY.md, "Updates from the status page"):
	# copied at the first install only, then the operator's own file: an install or an upgrade never
	# adds, restores or replaces a key there.
	[ -e "$ETC/release-signers" ] || install -m 644 "$APP/deploy/release-signers" "$ETC/release-signers"
	if [ -d /run/systemd/system ]; then
		# An install of R1 ran the application and Qdrant as systemd services: they now run in
		# Docker, on the same ports and data. The old units are stopped and disabled, not deleted.
		for unit in axiomrivet-app.service axiomrivet-qdrant.service; do
			if systemctl is-enabled --quiet "$unit" 2>/dev/null || systemctl is-active --quiet "$unit"; then
				systemctl disable --now --quiet "$unit"
				echo "$unit (earlier layout) stopped and disabled; remove it once sudo axr selftest passes"
			fi
		done
		for unit in axiomrivet-backup.service axiomrivet-backup.timer \
			axiomrivet-digest.service axiomrivet-digest.timer \
			axiomrivet-mail-events.service axiomrivet-mail-events.timer \
			axiomrivet-arrivals.service axiomrivet-arrivals.timer \
			axiomrivet-upgrade.service axiomrivet-upgrade.timer; do
			cmp -s "$APP/deploy/systemd/$unit" "/etc/systemd/system/$unit" ||
				install -m 644 "$APP/deploy/systemd/$unit" /etc/systemd/system/
		done
		systemctl daemon-reload
		systemctl enable --quiet --now axiomrivet-backup.timer
		# R143: the analyses queued on the design office's deposits, resumed after a restart.
		systemctl enable --quiet --now axiomrivet-arrivals.timer
		# The update button's agent, only where the operator turned it on (AXR_UPGRADE_AGENT=on in
		# axiomrivet.conf): it refuses any release whose tag is not signed by a key of
		# $ETC/release-signers.
		if [ "$(sed -n 's/^AXR_UPGRADE_AGENT=//p' "$ETC/axiomrivet.conf" | tail -n 1)" = on ]; then
			systemctl enable --quiet --now axiomrivet-upgrade.timer
		else
			systemctl disable --quiet --now axiomrivet-upgrade.timer 2>/dev/null || true
		fi
		# The digest sends nothing while e-mail is off (AXR_SMTP_URL unset). AXR_DIGEST=off in
		# axiomrivet.conf turns it off for everyone, and an upgrade leaves it off.
		if [ "$(sed -n 's/^AXR_DIGEST=//p' "$ETC/axiomrivet.conf" | tail -n 1)" = off ]; then
			systemctl disable --quiet --now axiomrivet-digest.timer 2>/dev/null || true
		else
			systemctl enable --quiet --now axiomrivet-digest.timer
		fi
		# The event e-mails (R97) likewise: nothing is sent while e-mail is off; AXR_MAIL_EVENTS=off
		# turns them off for everyone.
		if [ "$(sed -n 's/^AXR_MAIL_EVENTS=//p' "$ETC/axiomrivet.conf" | tail -n 1)" = off ]; then
			systemctl disable --quiet --now axiomrivet-mail-events.timer 2>/dev/null || true
		else
			systemctl enable --quiet --now axiomrivet-mail-events.timer
		fi
	fi
	# Root runs files of this checkout (install.sh, axr, selftest.sh) and hands others to Docker
	# (compose.yml, the Caddyfiles, deploy/db, deploy/security) and to the database superuser (the
	# migrations): all of it must stay root's.
	find "$APP" \( ! -user root -o ! -group root \) -exec chown -h root:root {} +
fi

say "image and start (the first build downloads about 1.5 GB and takes several minutes)"
axr up

# Before the demonstration account: no link can be made once an account exists.
setup=$(axr setup-link)
if [ -n "$setup" ]; then
	say "first account"
	echo "$setup"
fi

if [ -n "$demo" ]; then
	say "demonstration project"
	axr demo "$demo"
fi

say "status"
axr pnpm -s status || die "a part is not healthy: see above, then sudo axr status"

echo
echo "AxiomRivet $(axr compose exec -T app printenv AXR_REVISION | cut -c1-12) is up in $(($(date +%s) - started)) s."
echo "Open $AXR_PUBLIC_URL (bound to $AXR_HTTPS_BIND:$AXR_HTTPS_PORT)."
[ -z "$setup" ] || echo "$setup"
if [ "$mode" = server ]; then
	echo "Next: set the LLM provider in $ETC/app.env, then sudo axr up;"
	echo "check the deployment with sudo axr selftest (docs/DEPLOY.md)."
else
	echo "Commands: AXR_ETC=$ETC $APP/deploy/axr <command> (docs/DEPLOY.md)."
fi
