#!/usr/bin/env bash
# verify-release.sh CHECKOUT SIGNERS TAG REF: whether the checkout may move to the release TAG,
# fetched into REF (docs/DEPLOY.md, "Updates from the status page"). Run by `axr upgrade-agent`
# before anything changes. Prints the release's commit and exits 0, or prints why not on standard
# error and exits 3.
#
# REF must hold an annotated tag object whose own name is TAG (vX.Y.Z) and whose target is a
# commit, signed with an SSH key listed in SIGNERS (git's allowed-signers format, installed by the
# operator), and that commit must come after the checkout's: never a downgrade, never another
# history. The checkout must have no local change. No other kind of signature is accepted: an
# OpenPGP or X.509 one would be checked against whatever keys root's keyrings hold.
set -uo pipefail
export LC_ALL=C

app=${1:?checkout}
signers=${2:?allowed signers file}
tag=${3:?tag}
ref=${4:?ref}

refuse() {
	echo "$*" >&2
	exit 3
}

[[ $tag =~ ^v[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$ ]] || refuse "not a release tag: $tag"
grep -qsv '^[[:space:]]*\(#\|$\)' "$signers" || refuse "no release signers in $signers: see docs/DEPLOY.md"
git_() { git -c safe.directory="$app" -C "$app" "$@"; }

obj=$(git_ rev-parse --verify --quiet "$ref") || refuse "no tag $tag"
[ "$(git_ cat-file -t "$obj" 2>/dev/null)" = tag ] || refuse "$tag is not an annotated tag"
body=$(git_ cat-file tag "$obj") || refuse "$tag is unreadable"
# The tag object's own header, which the signature covers, not the name the origin gave the ref.
header=$(printf '%s\n' "$body" | sed '/^$/q')
[ "$(printf '%s\n' "$header" | sed -n 's/^type //p')" = commit ] || refuse "$tag does not tag a commit"
[ "$(printf '%s\n' "$header" | sed -n 's/^tag //p')" = "$tag" ] || refuse "the tag object is not named $tag"
new=$(printf '%s\n' "$header" | sed -n 's/^object //p')
[[ $new =~ ^[0-9a-f]{40}([0-9a-f]{24})?$ ]] || refuse "$tag names no commit"
printf '%s\n' "$body" | grep -qx -- '-----BEGIN SSH SIGNATURE-----' || refuse "$tag carries no SSH signature"

# ssh-keygen itself, whatever program the server's git configuration names; the OpenPGP and X.509
# programs are disabled, so that only the SSH signature can be checked.
git_ -c gpg.format=ssh -c gpg.ssh.program=ssh-keygen -c gpg.ssh.allowedSignersFile="$signers" \
	-c gpg.program=false -c gpg.openpgp.program=false -c gpg.x509.program=false \
	verify-tag "$obj" >/dev/null 2>&1 ||
	refuse "the signature of $tag is not from a release signer"

old=$(git_ rev-parse --verify --quiet HEAD) || refuse "the checkout has no commit"
[ "$new" != "$old" ] || refuse "already at $tag"
git_ merge-base --is-ancestor "$old" "$new" 2>/dev/null || refuse "$tag does not come after the running version"
[ -z "$(git_ status --porcelain --untracked-files=no)" ] || refuse "the checkout has local changes"

echo "$new"
