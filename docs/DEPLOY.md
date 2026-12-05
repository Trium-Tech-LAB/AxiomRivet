# Deploying AxiomRivet on a shared server

This is the operator's guide for the reference deployment of step 29 of
[PLAN-v2.md](PLAN-v2.md) (R1 of [ROADMAP.md](ROADMAP.md)): one Linux server that an organisation
controls and its people share, from their browsers, over HTTPS. It is written for a server that
may already run other things (a reverse proxy on ports 80 and 443, containers on loopback ports,
a firewall). The deployment changes none of them: it adds its own containers, services and
loopback ports, and by default opens nothing to the network.

Everything below that is a choice of the organisation is marked **Operator choice**, with its
consequence and the safe default. Read those sections before installing.

## What runs

| Part | Version (pinned) | How it runs | Listens on (defaults) |
|---|---|---|---|
| HTTPS proxy (Caddy) | `caddy:2.11.9-alpine`, by digest | container, host network | `127.0.0.1:8443` |
| Application (TanStack Start, `pnpm build` then `pnpm start`) | this repository's commit | systemd `axiomrivet-app`, account `axiomrivet` | `127.0.0.1:8310` |
| Supabase API gateway (Caddy) | `caddy:2.11.9-alpine`, by digest | container | `127.0.0.1:8311` |
| Postgres | `supabase/postgres:17.6.1.136`, by digest | container | none on the host |
| Auth (GoTrue) | `supabase/gotrue:v2.199.0`, by digest | container | none on the host |
| PostgREST | `postgrest/postgrest:v14.18`, by digest | container | none on the host |
| Storage | `supabase/storage-api:v1.98.7`, by digest | container | none on the host |
| Qdrant | `1.20.3`, archive checked against `src/lib/search/pins.json` | systemd `axiomrivet-qdrant`, account `axiomrivet` | `127.0.0.1:8333` (HTTP), `127.0.0.1:8334` (gRPC) |
| Rule engine | built from `engine/` with Ubuntu's `cargo` | child process of the application, in bubblewrap | none |
| Lean | `4.36.0` release archive, SHA-256 checked | child process of the application, in bubblewrap | none |
| Node.js, pnpm | `26.13.1`, `10.33.0` (both SHA-256 checked) | `/opt/axiomrivet/node` | none |

Supabase runs from its self-hosting setup (the images and settings of Supabase's
`docker/docker-compose.yml` as of 2026-11-30), trimmed to what the tool uses: no Studio, no
analytics, no Realtime, no edge functions, no connection pooler, no image transformation. Kong or
Envoy, Supabase's gateway, is replaced by a three-route Caddy, since nothing but the application
calls the API. The image digests are in [deploy/compose.yml](../deploy/compose.yml).

The browser reaches one thing, the HTTPS proxy. Behind it, the proxy forwards to the application,
and to Storage only for signed download URLs (`/storage/v1/object/sign/...`), which the
application hands out for one hour. Auth, its admin endpoints, PostgREST and Storage uploads are
reachable only from the server itself, through the gateway on the loopback; Postgres, Qdrant and
the engine have no network entry at all from outside. Through the proxy, the signed route answers
`GET` and `HEAD` only.

Postgres, Auth, PostgREST and Storage share an internal Docker network (`internal: true`): no
route out of it, neither to the Internet nor to the host's other services. Only the gateway
joins it, and the default network too for its loopback port.

Qdrant answers its version at `/` without the key, as it does on any installation; every
collection and point endpoint refuses a request without it (`401`).

The ports are set in `/etc/axiomrivet/axiomrivet.conf`; the defaults avoid 3000, 3210, 3211,
2019, 80 and 443, which other services of a shared server often hold. Neither Caddy has an admin
endpoint (`admin off`), and the proxy opens no plain-HTTP listener.

Files on the server:

| Path | What | Owner, mode |
|---|---|---|
| `/opt/axiomrivet/app` | the checkout of this repository | root: root runs `deploy/` and hands `compose.yml`, the Caddyfiles and the migrations to Docker and Postgres, so the service account must not write them |
| `/opt/axiomrivet/app/{node_modules,dist,engine/target,.tanstack}` | the build | `axiomrivet`, read-only to the running service; root never executes them |
| `/opt/axiomrivet/node`, `/opt/axiomrivet/lean` | the pinned toolchains | root |
| `/etc/axiomrivet/axiomrivet.conf` | ports, site name, data paths; no secret | root, 644 |
| `/etc/axiomrivet/stack.env` | Postgres password, JWT secret, the two API keys | root, 600 |
| `/etc/axiomrivet/app.env` | service key, publishable key, Qdrant key, LLM key | root, 600 |
| `/var/lib/axiomrivet` | database, Storage files, Qdrant, the model, Caddy's certificates | `axiomrivet` and the containers |
| `/var/backups/axiomrivet` | daily backups | root, 700 |
| `/usr/local/sbin/axr` | operator command | root |

No secret is in the repository: `deploy/install.sh` generates them on the server, once.

## Operator choices

### What leaves the server

**At run time, only the calls to the LLM provider you configure carry document content.** Each
assessment is one bounded call per client comment: the comment's text and the passages of the
specification that the search selected for it, plus the instructions of `src/lib/llm.ts`.
Requirement extraction sends specification passages the same way. Nothing else of a document,
no file, no account data, and no telemetry leaves the server.

Other traffic, none of it carrying content:

- Installation and upgrades download pinned software: Ubuntu packages, Docker images (Docker Hub),
  Node.js (nodejs.org), Lean and Qdrant (GitHub releases), npm packages, Rust crates (crates.io)
  and the embedding model (Hugging Face). Each download names only what it fetches.
- The off-server anchor machine reads the audit chain: sequence numbers, ids, action names,
  digests and hashes, no document content (see [Audit anchors](#audit-anchors-off-the-server)).
- With the domain option and Let's Encrypt, the certificate authority learns the domain name.
- Backups leave only if you copy them off, which you should (see [Backups](#backups-and-restore)).

Safe default: no LLM key at all. The tool then refuses to assess (`NoProviderError`) rather than
send anything; `LLM_PROVIDER=simulated` gives a deterministic stand-in for a trial with fabricated
documents.

### The LLM provider and its retention

**Operator choice.** Set one provider block in `/etc/axiomrivet/app.env` (the Anthropic API, a
gateway speaking it, or an OpenAI-compatible API; see the file and the README), then
`sudo axr up`. Before choosing, read the provider's terms on: the region where requests are
processed, how long prompts and outputs are retained, whether they are used for training, and
who can access them. A gateway that forwards to another provider adds its own terms. The
consequence of a choice is that every comment and the selected passages are processed under
those terms. If no provider is acceptable for a given project's documents, do not import that
project. The key lives only in `app.env` (root, mode 600) and the application's environment.

### May client documents go on this server?

**Operator choice, made by the organisation, project by project.** Specifications and review
comments are usually covered by confidentiality clauses of the contract with the client. Check
that those clauses allow the documents to be stored on this server, administered by the people
who administer it, and sent in excerpts to the chosen LLM provider. If they do not, keep that
project off the server. The tool cannot know; it treats every imported document the same way.
The repository's own test corpus never goes on a server: try the deployment with fabricated
documents (`tests/fixtures/`).

### Regulations and standards

**Operator choice, under the operator's own licence.** No text of a regulation or a standard
ships with the tool: each deployment imports its own (a project's *Regulations and standards*
screen, `.md` or PDF with a text layer). A regulation published by the State is kept with its
text. A standard is protected by its publisher's copyright and licence, so the public default is
`reference_only`: a standard keeps only its reference, title, dates and clause numbers; its file
and words are read in memory for the clause numbers, then dropped, and the database refuses any
fragment of it. Requirements are then typed by a person from a licensed copy, citing the clause.

A deployment administrator may switch to `licensed_text` (standards stored, shown and searched
like any piece) and, separately, allow passages of standards to reach the configured model
provider, and allow an external design office to read the reference texts shared with it. Each
option is refused unless the latest licence declaration, recorded on *Standards settings*, covers
it. The tool checks no licence: it records the declaration and every settings change, with the
operator's name and the date, in the audit chain. A later, narrower declaration turns off at once
what it no longer covers. Before declaring, answer these questions from the licence itself:

1. **Who holds the licence, and for which standards?** Name the holder and the licence reference;
   list the collections or standards it covers.
2. **May the texts be stored on this shared server?** For how many named users or readers, and
   may every member of the organisation with an account read them, or only some?
3. **May excerpts be sent to the configured LLM provider?** The licence must allow a third party
   to process excerpts (see *The LLM provider and its retention*); many licences forbid it, or
   any use for machine learning. If unsure, leave the model switch off: no passage of a standard
   then reaches a prompt, a search index or an export.
4. **May an external party read them?** A design office is a separate organisation; most
   licences do not extend to it. If not, leave external reading off.
5. **What happens when the licence ends?** Switch back to `reference_only`: standards' fragments
   and stored files are no longer read by anyone, their passages are no longer shown nor
   exported, no requirement or check value may cite them anew, and new imports keep references
   only. What stays in the database and the bucket until the operator removes it: the stored
   files, the fragments, and the passages already copied into requirement versions and check
   values (the insert-only history keeps them). Delete the files in the storage bucket; ask a
   database administrator for the rest if the licence requires it.

External reading needs a declaration that covers an external party in either mode.

Dropping a folder on the import screen sends the first characters of each file the rules cannot
classify to the model. A file whose name or first line starts with a standard's reference (NF,
EN, ISO, IEC, DTU followed by a number) is set aside for the *Regulations and standards* screen
and not sent; any other standard is protected only by the kind a person declares when importing
it. Keep standards out of the folders you drop.

Keep the texts themselves in `standards/` on the machine that imports them, never in the
repository: like `corpus/` it is ignored by git, and `pnpm standards:fingerprint` lets the
confidentiality guard refuse any tracked file or commit message that copies 12 consecutive words
of them.

### Hosting and who administers it

**Operator choice.** Whoever has root on the server, or administers its hypervisor or its disks,
can read every document, every account and every secret of the deployment, and can rewrite the
database. Pick a host whose jurisdiction and contract the organisation accepts (a server it owns,
or a VPS under a contract it has read), and keep root access to a few named people. A server that
already hosts other services shares its root and its kernel with them: their administrators are
administrators of this deployment too. The [hardening checklist](#hardening-checklist) applies
whatever the host.

### Where the audit anchors are kept

**Operator choice; default: the workstation of an operator who is not the server's
administrator.** See [Audit anchors](#audit-anchors-off-the-server) for what this protects
against. The anchor file must be on a machine the server's administrators cannot write to.

### Backups

**Operator choice: where copies go and how long they are kept.** The server keeps 14 daily
backups (`AXR_BACKUP_KEEP`) under `/var/backups/axiomrivet`, which protects against a mistake, not
against losing the server. Copy them off the server (another machine, another provider); they
contain every document and account in clear, so encrypt them at rest there and restrict who can
read them. See [Backups and restore](#backups-and-restore).

### Network exposure

**Operator choice; default: nothing exposed, access through an SSH tunnel.** The proxy listens
on `127.0.0.1:8443` with a certificate from its own private authority. Each user opens a tunnel
with their SSH account on the server and uses `https://localhost:8443`. This needs every user to
have an SSH account; for a team, the [domain option](#the-domain-option) is usually the next step.

### Accounts and directory federation

Sign-up is disabled (`GOTRUE_DISABLE_SIGNUP=true`): an administrator creates each account with
`sudo axr user-add EMAIL`, which prints a generated password once, to hand over through another
channel. No e-mail server is configured, so no e-mail is sent; an operator who wants invitation
and password-reset e-mails sets the `GOTRUE_SMTP_*` variables of Supabase Auth in
`deploy/compose.yml`, and must then give Auth a route out: Auth sits on the internal network,
which reaches no mail server. Add `default` to the `networks` of the `auth` service (it then
reaches anything the server reaches), or run a relay inside the internal network.

Directory federation is an option of Supabase Auth, **untested in this deployment**: OpenID
Connect providers (for example Azure AD / Entra ID, through `GOTRUE_EXTERNAL_AZURE_*`, or Keycloak)
and SAML 2.0 (`GOTRUE_SAML_ENABLED` and `GOTRUE_SAML_PRIVATE_KEY`, which the self-hosted Auth
supports). Federation needs Auth's callback routes (`/auth/v1/callback`, `/auth/v1/sso/saml/*`)
reachable from the browser, which the proxy does not forward today, and a sign-in button the
application does not have, and, like SMTP, a route out for Auth to reach the provider. No identity
provider ships with the deployment.

### Parties, invitations and what a design office reads

Every account of a project belongs to one party (R11). The contractor's party holds our own
accounts, each reading every work package of the project or a list of them; an **external design
office** is a party of its own, created on the project's *Parties and access* screen. An account
is internal unless it belongs to an external party of some project, and only an internal account
creates projects: on a fresh deployment, the first account an operator creates with
`sudo axr user-add` is internal and creates the first project. A deployment right (validator,
deployment administrator) is refused to an external account.

A project administrator adds an account to a party from that screen. A new e-mail gets an account
and an **invitation link** to copy and hand over through a channel the administrator trusts (no
e-mail is sent, see above); the link opens the account once, the person chooses a password and
then enrols the second factor. The link lasts an hour (`GOTRUE_MAILER_OTP_EXP` in `deploy/compose.yml`); the same
screen issues a new one for an account of the project that has not finished opening, unless
another project also holds it. An account that has not opened its invitation joins no second
project. Sign-up stays disabled in this deployment; the local development configuration
(`supabase/config.jsonc`) keeps it on because the test helpers sign accounts up. **Adding an account
to a design office cannot be undone in the application**: the account stays external on the whole
deployment (no project, no role, no deployment right), so check the e-mail before confirming.

Before an external account gets access, and before a piece is linked to a work package an external
account holds, the screen lists what the party will read, by kind, and waits for a confirmation. A
design office reads the CCTP, drawings, technical notes and schedules of its work packages, the
pieces shared with it by hand, the deliverables assigned to it in those packages, and the client's
returns and remarks on those deliverables; never the CCAP, the DPGF, our assessments, sorts and
replies, nor anything of another work package. **Prices written inside a technical piece** (a CCTP
that quotes amounts, a schedule with prices) are read with that piece: the tool cannot tell them
apart, so keep prices in the DPGF or do not link such a piece to an external work package. An
internal account limited to some work packages is not an external one: it still reads every piece
common to the contractor, the CCAP and the DPGF included, and the pieces of its own packages.

A client's remark reaches a design office only when it concerns the deliverable the office
produces and lies in one of its work packages. A review sheet, annotated PDF or BCF file whose
remarks all pass that test is read whole, file and text; one that also names other documents, or
holds a remark moved to another work package, is not: the office then reads its own remarks and
their snapshots only. A client's second-round sheet often repeats our earlier replies in a column:
an office that reads the whole sheet reads them too.

Execution documents (calculation notes, datasheets, method statements, execution drawings, each
filed under a deliverable and an index) and site meeting minutes (R15) are never read by a design
office and cannot be shared with one by hand. An internal account limited to some work packages
reads an execution document when it reads the deliverable's work package, and minutes linked to
one of its packages or to none. A remark or a reply found by the search is read only by an
account that reads that remark or reply.

An **order** (R13, *Orders* screen) goes to one design office: deliverables it produces with a due
date each, instructions, formats and an input package of pieces it already reads (nothing is
shared by sending it). Every active account of that office reads the order and its package,
whichever work packages it holds; an internal account limited to some work packages reads no
order. The office acknowledges the order and answers its declared-hours clause; recording a new
revision of a packaged piece shows "inputs changed since the order" on both sides, naming the piece
as it was sent. No price, amount or rate is stored anywhere.

Revoking an account or removing a work package from its list takes effect at its next request.
A **download link already issued stays valid for up to one hour** after that (signed Storage
links last an hour): someone who copied it can still fetch that one file until it expires.

### Second factor

**Not an operator choice.** Every account signs in with its password and a TOTP code from an
authenticator app (Supabase Auth's own MFA, `GOTRUE_MFA_TOTP_*` in `deploy/compose.yml`): the
first sign-in shows a QR code and the key as text to enrol, every later sign-in asks for a code.
The database refuses every read and write of project data, and every function, to a session
without its verified factor (`aal2`); the screens only follow. The application refuses a code
already used on the factor, which Auth alone would accept again within its window, and more than
ten attempts on a factor in five minutes or thirty in a day; Auth's own limits count per IP
address, and behind the application every request comes from the application's address. Someone
who holds the password can therefore lock the account's factor for a day.

A deployment administrator (see [Accounts with deployment rights](#accounts-with-deployment-rights))
manages accounts on the **Accounts** screen:

- **Disable** bans the account in Auth: its next sign-in and its next session refresh are
  refused. Its sessions end at once in the application; a token already issued stays valid for
  direct database calls until it expires (`GOTRUE_JWT_EXP`, one hour), and so does a signed
  download link the account already received. There is no re-enable button; the operator lifts a ban as the
  database owner with `update auth.users set banned_until = null where email = '...';`.
- **Reset second factor** deletes the account's factors; the person enrols a new one at their
  next sign-in. Whoever holds the password then enrols first: reset a factor only after checking
  who asks, by another channel than e-mail, and have the person sign in at once; if the password
  may be known to someone else, disable the account and create a new one instead.

Both actions are written in the audit chain (table `account_action`, with the administrator as
actor) before Auth is changed, and both end the account's sessions at once: a session opened
before the reset cannot enrol the new factor, but anyone who signs in with the password after it
can. An administrator cannot act on their
own account. If the only deployment administrator loses their factor, the operator deletes it as
the database owner (`delete from auth.mfa_factors where user_id = (select id from auth.users
where email = '...');`); that path writes no audit entry.

Auth stores the factors' keys in the database, unencrypted: a backup holds them, which is one more
reason to encrypt backups at rest.

### Resource limits

**Operator choice; default: sized for a shared server of 4 CPUs and 8 GB.** The application's unit
caps the application and every check it runs: `MemoryMax=4G`, `TasksMax=512`, `CPUQuota=200%`
(two CPUs). Each rule-engine run is further capped at 512 MiB of address space and 16 processes
(`prlimit` inside bubblewrap); each Lean check at 2 GB (Lean's `--memory`). On another server,
override the unit's values without editing the repository:

```bash
sudo systemctl edit axiomrivet-app    # [Service] MemoryMax=... TasksMax=... CPUQuota=...
sudo systemctl restart axiomrivet-app
```

Below 3 GB of `MemoryMax`, a Lean check may be killed by the memory limit; the check then
reports that it could not prove rather than a result.

### Accounts with deployment rights

Two rights concern the whole deployment rather than a project: a **validator** records that a
rule or a model-based feature was reviewed (`validated`, `withdrawn`), and a **deployment
administrator** changes the model provider on the settings screen. The application holds the
service-role key while it runs, so neither it nor any account can grant these rights: only the
database owner does, in SQL, on the server. Each grant is an inserted row in the audit trail; the
latest row of an account wins, and the same statement with `'revoke'` withdraws the right. Open
the database as its owner with:

```bash
sudo docker compose --project-directory /opt/axiomrivet/app/deploy \
  -f /opt/axiomrivet/app/deploy/compose.yml --env-file /etc/axiomrivet/axiomrivet.conf \
  --env-file /etc/axiomrivet/stack.env exec db psql -U supabase_admin -d postgres
```

```sql
-- A validator; fire_safety true also lets them decide on smoke control and other fire safety rules.
insert into public.validator_grant (user_id, action, fire_safety, display_name, granted_by_name)
values ((select id from auth.users where email = 'validator@example.org'), 'grant', false,
  'Display Name', 'Operator name');

-- A deployment administrator.
insert into public.deployment_admin_grant (user_id, action, display_name, granted_by_name)
values ((select id from auth.users where email = 'admin@example.org'), 'grant',
  'Display Name', 'Operator name');
```

The display name is the one recorded with each decision. Hiding a fire safety result that finds
no gap, until a validator granted fire safety validates the rule, is a display rule of screens,
exports and the dashboard: a project member who queries the database directly can still read the
stored result and its inputs.

The settings screen stores the provider's API key encrypted with `LLM_SETTINGS_KEY`, 32 random
bytes in base64 in `/etc/axiomrivet/app.env`, generated by `install.sh` when missing. Without it a
key cannot be saved there; `LLM_PROVIDER=simulated` in that file overrides the saved settings, so
remove it once a provider is set; the key is bound to the base URL's origin, so moving the provider to another host
asks for the key again. Changing `LLM_SETTINGS_KEY` makes the saved key unreadable: enter it again.

Any signed-in account may send a bug report, and nothing limits how many; the reports stay in the
database, read by the project's administrators and the operator.

## Prerequisites

- Ubuntu 26.04 LTS only, x86-64 or arm64, 4 GB of memory at least (Lean takes up to 2 GB per
  check), 20 GB of disk. Not 24.04: its `cargo` rejects the engine's `Cargo.lock` (version 4),
  and its AppArmor restriction of user namespaces needs the `bwrap` profile that 26.04 ships.
- Docker Engine with the compose plugin. From Ubuntu: `sudo apt install docker.io docker-compose-v2`.
  A server that already runs Docker keeps its version.
- An administrator account with `sudo`, reached with an SSH key.
- Outgoing HTTPS during installation (see [What leaves the server](#what-leaves-the-server)).
- Bubblewrap creates unprivileged user namespaces. Ubuntu 26.04 restricts them with AppArmor,
  and ships a profile that lets `/usr/bin/bwrap` create them; `sudo axr selftest` checks it works. If a hardened kernel forbids user namespaces altogether, checks refuse to run
  (state `not_checked`, reason `sandbox_unavailable`, or Lean's `proof_unavailable`), they never
  run unconfined.

## Install

On the server, as the administrator:

```bash
sudo git clone https://github.com/<owner>/axiomrivet.git /opt/axiomrivet/app
sudo /opt/axiomrivet/app/deploy/install.sh
```

If the server cannot clone the repository (a private one), send a commit from a clone instead;
`REVISION` records the commit, which `axr backup` and `axr restore` read in place of `.git`:

```bash
ssh admin@server sudo install -d /opt/axiomrivet/app
git archive --add-virtual-file=REVISION:"$(git rev-parse HEAD)" HEAD |
  ssh admin@server sudo tar -x --no-same-owner -C /opt/axiomrivet/app
```

An upgrade of such a copy sends the new commit the same way, in place of `git pull`; a file the
new commit deletes stays behind, so empty the directory first except its build directories.

`install.sh` is safe to run again. It:

1. installs `bubblewrap`, `cargo`, `curl`, `git`, `openssl`, `xz-utils` and `zstd` from Ubuntu,
   without upgrading any package already installed (`--no-upgrade`) and with `needrestart`
   suspended, so that no other service of the server is restarted;
2. creates the system account `axiomrivet` (no login shell);
3. writes `/etc/axiomrivet/axiomrivet.conf` from
   [deploy/axiomrivet.conf.example](../deploy/axiomrivet.conf.example) if it does not exist;
4. installs Node.js, pnpm (the npm registry's tarball) and Lean from their release archives,
   refusing any that does not match its pinned SHA-256; no `pnpm` already on the system is used;
5. generates the secrets into `stack.env` and `app.env` (root, mode 600) if they do not exist;
6. installs `axr`, the systemd units and the daily backup timer;
7. makes the checkout root's except its build directories, then builds the application as
   `axiomrivet`, without the secrets of `app.env` in its environment: `pnpm install
   --frozen-lockfile`, `pnpm build`, `pnpm engine:build`, and `pnpm search:setup` (Qdrant and the
   embedding model, checked against their pins);
8. starts everything (`axr up`): the containers, the migrations of `supabase/migrations`, Qdrant
   and the application.

To change a port or the site name, edit `/etc/axiomrivet/axiomrivet.conf` before the first run,
or afterwards followed by `sudo axr up`. Then:

```bash
sudoedit /etc/axiomrivet/app.env      # choose the LLM provider
sudo axr up
sudo axr user-add first.user@example.org
sudo axr selftest
```

`sudo axr selftest` checks, on the running server: the site answers over HTTPS with a
certificate it can verify; every port of the deployment listens on the loopback only (unless the
domain option is set) and no container publishes outside `127.0.0.1`; Auth refuses a sign-up;
Auth's settings and admin endpoints and PostgREST are not reachable through the HTTPS proxy;
Qdrant refuses a request without its key and answers with it; no key or secret is in the
browser's bundle; and the engine, sandbox and Lean tests pass in bubblewrap on this server (no
network, no write outside the work directory, refusal without a sandbox).

`axr` lists its commands when run without one: `up`, `down`, `status`, `migrate`, `user-add`,
`backup`, `restore`, `audit-export`, `audit-verify`, `pnpm` (a script of the application, run as
its account with its environment; `install`, `build`, `engine:build` and `search:setup` get the
settings but not the secrets) and `selftest`.

## Reaching the site

Default, through an SSH tunnel, from each user's machine:

```bash
ssh -N -L 8443:127.0.0.1:8443 user@server
```

then open `https://localhost:8443`. The certificate comes from the proxy's private authority; to
have the browser trust it, copy
`/var/lib/axiomrivet/caddy/caddy/pki/authorities/local/root.crt` from the server and add it to the
machine's trusted roots (or accept the browser's warning once, after checking the fingerprint
against `sudo openssl x509 -noout -fingerprint -sha256 -in` that file).

### The domain option

With a domain name whose DNS record points **straight at the server's address** (an `A`/`AAAA`
record, not through a CDN or a proxying DNS service: client documents must not transit a third
party), the site can be served publicly with a real certificate. Two ways, depending on whether
something else already owns port 443:

**A reverse proxy already serves 443** (the usual case on a shared server). Keep the deployment on
the loopback and add one site to that proxy, forwarding to it. For Caddy:

```caddyfile
axiomrivet.example.org {
	reverse_proxy https://127.0.0.1:8443 {
		header_up Host localhost
		transport http {
			tls_server_name localhost
			tls_trust_pool file /etc/ssl/axiomrivet-root.crt
		}
	}
}
```

where `/etc/ssl/axiomrivet-root.crt` is a copy of the deployment's root certificate
(`/var/lib/axiomrivet/caddy/caddy/pki/authorities/local/root.crt`, readable by root only) placed
where that proxy can read it; a proxy in a container needs it mounted. For nginx,
`proxy_pass https://127.0.0.1:8443;` with `proxy_set_header Host localhost;`,
`proxy_ssl_name localhost;`, `proxy_ssl_server_name on;`, `proxy_ssl_verify on;` and
`proxy_ssl_trusted_certificate` set to that copy, and `client_max_body_size 64m;`.
Then set `AXR_PUBLIC_URL=https://axiomrivet.example.org` in `axiomrivet.conf` and `sudo axr up`.
This is a change to the existing proxy, so it is the operator's to make; the deployment never
edits it. The firewall needs no change if 443 is already open.

**Operator choice, if that proxy runs in a container** (not on the host network): it cannot
reach `127.0.0.1:8443`, which is the host's loopback, not its own. The default stays unchanged;
an operator who wants this binds the deployment's proxy to the address of that container's
Docker bridge as well, and lets only that bridge in:

```bash
docker network inspect <network of the proxy> -f '{{(index .IPAM.Config 0).Gateway}}'   # e.g. 172.18.0.1
# axiomrivet.conf: AXR_HTTPS_BIND=172.18.0.1, then sudo axr up
sudo ufw allow in on <bridge interface, e.g. br-1a2b3c4d5e6f> to 172.18.0.1 port 8443 proto tcp
```

The existing proxy then forwards to `https://172.18.0.1:8443` with the same Host and TLS settings
as above. Every container on that bridge can then reach the port too, and `sudo axr selftest`
reports the port as bound to `AXR_HTTPS_BIND` rather than loopback only; the SSH tunnel then
needs `ssh -L 8443:172.18.0.1:8443`.

**Nothing owns 443.** Let the deployment's proxy serve the domain itself: in `axiomrivet.conf`,
set `AXR_HTTPS_BIND=0.0.0.0`, `AXR_HTTPS_PORT=443`, `AXR_SITE_NAME=axiomrivet.example.org`,
`AXR_TLS=` an e-mail address for Let's Encrypt, `AXR_PUBLIC_URL=https://axiomrivet.example.org`,
then `sudo axr up`, and open 443/tcp in the firewall (`sudo ufw allow 443/tcp`). The certificate
is obtained with the TLS-ALPN challenge on 443; port 80 stays closed.

Either way, the deployment adds no port reachable from the network other than 443.

## Audit anchors off the server

The audit trail is a hash chain in Postgres (`pnpm audit:verify` recomputes it). Whoever owns the
database can rewrite an event and recompute every later hash: the chain alone still verifies. An
anchor, the sequence number and hash of the chain's head written somewhere the database owner
cannot rewrite, catches that: after the rewrite, the anchored event no longer has the anchored
hash.

On this deployment the anchors live on **another machine**, by default an operator's
workstation. That machine pulls the whole chain over SSH, recomputes it itself, checks it against
its own anchor file, and only then appends the new head:

```bash
# On the workstation, in a clone of this repository (pnpm install done once):
AUDIT_ANCHOR_FILE=~/axiomrivet-anchors/server.jsonl pnpm audit:pull -- admin@server
```

It runs `sudo -n axr audit-export` on the server, so that account needs, in `sudo visudo -f
/etc/sudoers.d/axiomrivet-anchor`:

```text
admin ALL=(root) NOPASSWD: /usr/local/sbin/axr audit-export
```

For an unattended pull, give it its own SSH key, restricted in the server's `authorized_keys`
with `restrict,command="sudo -n /usr/local/sbin/axr audit-export" ssh-ed25519 ...`, and schedule
it: with cron, `17 * * * * cd ~/axiomrivet && AUDIT_ANCHOR_FILE=... pnpm -s audit:pull -- -i
~/.ssh/axiomrivet-anchor admin@server`; with launchd, a `StartCalendarInterval` agent running the
same command. A non-zero exit means the chain was broken or rewritten: nothing is appended, and
someone must look.

To check the server against the anchors at any time, send the anchor file to it (a quick check
that the server itself performs, so it trusts the server; the check that counts is the pull):

```bash
ssh admin@server sudo axr audit-verify < ~/axiomrivet-anchors/server.jsonl
```

What this protects against: a database owner or server administrator who rewrites, inserts or
deletes events up to the last anchored one, even with every hash recomputed. The next pull fails,
because the workstation recomputes the chain itself and holds the anchored hash.

What it does not protect against:

- Events written after the last pull: a rewrite of those is not caught until it would have to be
  consistent with a later anchor, which it cannot be once anchored. Pull often (hourly).
- A server that shows different chains to different readers, a genuine one to the anchor machine
  and a rewritten one to its users.
- Rows outside the audit chain: the chain proves the history of the audited events, not that the
  database holds nothing else.
- An attacker who also controls the anchor machine.

A write-once store (object storage with a retention lock) can replace or complement the
workstation; this deployment does not set one up.

## Backups and restore

`axiomrivet-backup.timer` runs `axr backup` daily at about 02:30. Each backup is a directory
`/var/backups/axiomrivet/<UTC time>/` with:

- `db.dump`: the rows of the `public`, `auth` and `storage` schemas (`pg_dump --data-only`, custom
  format), audit chain included;
- `storage.tar.gz`: the Storage files;
- `version`: the commit of the application that wrote them;
- `SHA256SUMS`.

Backups older than `AXR_BACKUP_KEEP` days are deleted. `pg_dump` warns about circular foreign
keys in a data-only dump; the restore loads the rows with triggers and foreign-key checks off, so
the warning is expected. The schema is not in the dump: it comes
back from the pinned images and the migrations of the same commit. Qdrant is not backed up: it is
a derived index, rebuilt with `sudo axr pnpm search:reindex`.

Restore, on a fresh server (or a fresh install):

1. Install from this guide, at the commit recorded in the backup's `version`
   (`sudo git -C /opt/axiomrivet/app checkout <commit>` before `install.sh`).
2. Copy the backup directory to the server, then `sudo axr restore /path/to/backup`. It checks
   the checksums and the commit, refuses a database that already holds accounts or audit events,
   then loads the rows with triggers off, so that they come back exactly as they were.
3. Check the restored chain from the anchor machine: `AUDIT_ANCHOR_FILE=... pnpm audit:pull --
   admin@server` on the workstation. **A restored server must pass that pull before it is used
   again**: the workstation recomputes the whole chain itself, off the server, against its own
   anchors. `sudo axr audit-verify` on the server is only a convenience, since a server that
   cannot be trusted would also run its own verification. A backup taken after a rewrite fails
   the pull against anchors taken before.
4. Upgrade to the current commit as below, and `sudo axr pnpm search:reindex` if hybrid search is
   on.

## Upgrade

```bash
sudo axr backup
sudo git -C /opt/axiomrivet/app pull --ff-only
sudo /opt/axiomrivet/app/deploy/install.sh
sudo axr selftest
```

`install.sh` rebuilds, applies the new migrations and restarts. A change of an image digest, of
Node.js, Lean or Qdrant comes with the commit; Postgres major upgrades need Supabase's own
procedure and are not automated here.

## Hardening checklist

- [ ] A dedicated server, or one whose other services and administrators the organisation
      accepts as administrators of this one.
- [ ] SSH: keys only (`PasswordAuthentication no`), no root login (`PermitRootLogin no`), one
      named account per administrator.
- [ ] Firewall: unchanged with the default (nothing new listens outside the loopback); with the
      domain option, only 443/tcp more. Docker-published ports bypass ufw, which is why every
      container port is bound to `127.0.0.1`.
- [ ] `fail2ban` for SSH: `sudo apt install fail2ban` (its default `sshd` jail is enabled on
      Ubuntu).
- [ ] Security updates: `sudo apt install unattended-upgrades` and
      `sudo dpkg-reconfigure -plow unattended-upgrades`. Docker images, Node.js, Lean and Qdrant
      are pinned: they change only with an upgrade of this repository.
- [ ] Backups copied off the server, encrypted at rest, and a restore tried once.
- [ ] Anchors pulled by another machine on a schedule, and its failures read.
- [ ] `sudo axr selftest` passes after each install or upgrade.
- [ ] The application runs as `axiomrivet`, with its code read-only (`ProtectSystem=strict`), and
      its checks in bubblewrap (no network, an empty `/run`, per-run limits); do not run it as root
      or outside its unit. The checkout stays root's (`install.sh` restores it): never `chown` it
      to the service account.

## Verification

Demonstrated on 2026-12-04 on a local virtual machine (Lima 2.3, Apple virtualization, Ubuntu
26.04.1 LTS, arm64, 4 vCPU, 6 GB, Docker 29.1.3 and compose 2.40.3 from Ubuntu), with fabricated
documents only. Before installing, the machine stood in for a shared server: a web service on
`0.0.0.0:3000`, a Caddy container publishing 80 and 443, and ufw active with 6 rules (22, 80, 443,
IPv4 and IPv6). The deployment was then installed from a clone of the branch, by
`deploy/install.sh` as above (379 s, downloads included), with `LLM_PROVIDER=simulated`.

| Check | Result |
|---|---|
| `sudo axr selftest` | 15 of 15 checks pass |
| New listeners (`ss -tlnp`, before and after) | 5, all on `127.0.0.1` (8443, 8310, 8311, 8333, 8334); 0 new listener outside the loopback |
| Existing services | ufw rules unchanged; the pre-existing container unchanged; ports 3000 and 80 still answer |
| HTTPS | `/login` answers 200 with the certificate verified against the proxy's root, on the server and from another machine through `ssh -L 8443:127.0.0.1:8443` |
| Sign-in | an account created by `axr user-add` signs in in a browser over HTTPS through the tunnel and sees its projects; the browser requested one origin only, `https://localhost:8443`; 0 secret in the page |
| Sign-up | refused by Auth (`422`, `signup_disabled`), and from the login page's button |
| Through the proxy | Auth settings, Auth admin and PostgREST not reachable; an unsigned Storage path answers 404; a signed download is byte-identical to the uploaded fixture |
| Qdrant | without the key `401`, with it `200`; Qdrant and the application run as `axiomrivet` |
| Secrets | 0 key or secret in the client bundle; 0 in the logs of the containers and units (after statement logging was turned off in Postgres, see `deploy/compose.yml`) |
| Sandbox (Linux) | sandbox, engine and Lean tests: 33 of 33 pass as `axiomrivet` under the application unit's systemd hardening; a `curl` to a loopback server from inside bubblewrap fails while the same call outside succeeds; a write outside the work directory is refused; without a sandbox the engine reports `sandbox_unavailable` and Lean `proof_unavailable`; Lean 4.36.0 proves and refutes the two worked examples in bubblewrap |
| Anchors | 12 audit events from fabricated projects anchored from another machine with `pnpm audit:pull` over SSH; event 3 then rewritten in Postgres with every later hash recomputed: `pnpm audit:verify` on the server without anchors accepts the chain (12 events), the next pull refuses it (`anchored hash differs for event 12`) and appends nothing |
| Backup and restore | backup taken before the rewrite, restored into a new database (containers, volumes and data directories removed, fresh install, 21 migrations): 2 accounts, 4 projects, 4 Storage objects and files, head event 12 with the anchored hash; `axr audit-verify` with the off-server anchors passes; a restore into a database that is not fresh is refused |

After the review of the deployment, the same machine was upgraded in place by `install.sh` and
checked again: `sudo axr selftest` 15 of 15; a further run of `install.sh` changed nothing
(configuration, units, ownership, containers, listeners and packages identical); no package
upgraded and no other service restarted by the install; the checkout root's except its build
directories; from the `db` container, `1.1.1.1:443`, `8.8.8.8:53` and the host's SSH port
unreachable while the gateway reaches them; an account signs in through Auth, sign-up `422`;
a signed `GET` through HTTPS byte-identical, `POST` and `PUT` on the signed route `404`; no HSTS
header on the `localhost` site; sandbox, engine and Lean tests 42 of 42 under the unit's
hardening and limits, an empty `/run` and the engine's `prlimit` limits included; pnpm installed
from its checked tarball.

Then on an x86-64 server shared with other services, on 2026-12-04: a VPS (Ubuntu 26.04.1 LTS,
x86-64, 4 CPUs, 7.6 GiB, Docker 29.9.3 and compose 5.7.1) already running a reverse proxy on 80
and 443, two containers on three loopback ports, other services, fail2ban and ufw (25 rules). A
fresh install at the commit of the review's fixes, with `LLM_PROVIDER=simulated` and no LLM key on
the server, fabricated documents only; the code was sent with `git archive` (see
[Install](#install)), the repository being private.

| Check | Result |
|---|---|
| Images | `docker compose pull` resolves the five pinned index digests to `linux/amd64` images |
| Install | the first run of `install.sh` stopped after 295 s: the embedding model's download (about 0.7 MB/s) was cut (`terminated`); `sudo axr pnpm search:setup` alone then completed in 689 s, and a second run of `install.sh` in 50 s: about 17 minutes in all, downloads included except the images, pulled just before. 7 packages installed (`cargo`, `rustc` and their libraries), 0 upgraded. No change was needed for x86-64 |
| `sudo axr selftest` | 15 of 15 checks pass (sandbox, engine and Lean tests 42 of 42) |
| Demonstrator | the step 27 demonstrator over HTTPS, from another machine through `ssh -L 8443:127.0.0.1:8443`, in English and French: 2 of 2 pass (1.4 min), signed in with three accounts made by `axr user-add` (`E2E_BASE_URL` and `E2E_ACCOUNTS`; HTTPS errors of the private authority ignored for that run only). Its last step, `pnpm audit:verify` on the local database, is skipped against a server: the next row checks the chain |
| Anchor | `pnpm audit:pull` from that machine: 76 events recomputed and verified, the head anchored there; a second pull verified the chain against that anchor; `axr audit-verify` with the anchor file passes |
| Backup | `axr backup` on the copy sent with `git archive`: the commit read from `REVISION`, checksums verified |
| Port scan | from that machine, TCP 1 to 65535 (`nc -z`): 2 ports open, 22 and 80, both held by the server's other services before the install; 0 new |
| Other services | before and after: 5 new listeners, all on `127.0.0.1` (8443, 8310, 8311, 8333, 8334); ufw rules unchanged; the two existing containers unchanged and their ports still answer; 2 new units and 1 timer, 6 containers, 2 networks and 1 volume, all of the deployment; no other service restarted |

Not demonstrated:

- The demonstrator's last step against a server (`pnpm audit:verify` reads the local database);
  `pnpm audit:pull` checks the server's chain instead.
- The domain option with a public certificate, directory federation, SMTP.
- The second factor (R2) on a server: built after these checks. The demonstrator then signs in
  with each account's TOTP key, `totpSecret` in `E2E_ACCOUNTS` (the key the enrolment screen
  shows); an account not yet enrolled is enrolled by the run.
- The `expert` adversarial review that step 29 asks for.
