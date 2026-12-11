#!/usr/bin/env bash
# verify-release.sh CHECKOUT SIGNERS TAG: whether the checkout may move to a release tag
# (docs/DEPLOY.md, "Updates from the status page"). Run by `axr upgrade-agent` before anything
# changes. Prints the tag's commit and exits 0, or prints why not on standard error and exits 3.
#
# The tag must be a release name (vX.Y.Z), already fetched, signed with an SSH key listed in
# SIGNERS (git's allowed-signers format, installed by the operator), and its commit must come after
# the checkout's: never a downgrade, never another history. The checkout must have no local change.
set -uo pipefail

app=${1:?checkout}
signers=${2:?allowed signers file}
tag=${3:?tag}

refuse() {
	echo "$*" >&2
	exit 3
}

[[ $tag =~ ^v[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$ ]] || refuse "not a release tag: $tag"
grep -qsv '^[[:space:]]*\(#\|$\)' "$signers" || refuse "no release signers in $signers: see docs/DEPLOY.md"
git_() { git -c safe.directory="$app" -C "$app" "$@"; }

# An annotated tag, signed: a lightweight tag carries no signature.
[ "$(git_ cat-file -t "refs/tags/$tag" 2>/dev/null)" = tag ] || refuse "no annotated tag $tag"
# ssh-keygen itself, whatever program the server's git configuration names for signatures.
git_ -c gpg.format=ssh -c gpg.ssh.program=ssh-keygen -c gpg.ssh.allowedSignersFile="$signers" \
	verify-tag "$tag" >/dev/null 2>&1 ||
	refuse "the signature of $tag is not from a release signer"

new=$(git_ rev-parse --verify --quiet "refs/tags/$tag^{commit}") || refuse "no commit for $tag"
old=$(git_ rev-parse --verify --quiet HEAD) || refuse "the checkout has no commit"
[ "$new" != "$old" ] || refuse "already at $tag"
git_ merge-base --is-ancestor "$old" "$new" || refuse "$tag does not come after the running version"
[ -z "$(git_ status --porcelain --untracked-files=no)" ] || refuse "the checkout has local changes"

echo "$new"
