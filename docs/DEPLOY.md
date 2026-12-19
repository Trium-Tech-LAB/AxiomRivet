# Deploying AxiomRivet on a shared server

This is the operator's guide for the reference deployment of step 29 of
[PLAN-v2.md](PLAN-v2.md) (R1 of [ROADMAP.md](ROADMAP.md)), installed in one command since R33: one
Linux server that an organisation controls and its people share, from their browsers, over HTTPS. It is written for a server that
may already run other things (a reverse proxy on ports 80 and 443, containers on loopback ports,
a firewall). The deployment changes none of them: it adds its own containers, services and
loopback ports, and by default opens nothing to the network.

Everything below that is a choice of the organisation is marked **Operator choice**, with its
consequence and the safe default. Read those sections before installing.

## What runs

| Part | Version (pinned) | How it runs | Listens on (defaults) |
|---|---|---|---|
| HTTPS proxy (Caddy) | `caddy:2.11.9-alpine`, by digest | container, host network | `127.0.0.1:8443` |
| Application (TanStack Start, production build) | this repository's commit | container `app`, image `axiomrivet-app:<commit>` built on the server | `127.0.0.1:8310` |
| Rule engine | built from `engine/` with `rust:1.97-slim-trixie` (by digest) and `Cargo.lock` | inside the application's image; each run a child process in bubblewrap | none |
| Lean | `4.36.0` release archive, SHA-256 checked, core library only | inside the application's image; each check in bubblewrap | none |
| Embedding model | `multilingual-e5-small` at its pinned revision, each file SHA-256 checked | inside the application's image | none |
| Supabase API gateway (Caddy) | `caddy:2.11.9-alpine`, by digest | container | `127.0.0.1:8311` |
| Postgres | `supabase/postgres:17.6.1.136`, by digest | container | none on the host |
| Auth (GoTrue) | `supabase/gotrue:v2.199.0`, by digest | container | none on the host |
| PostgREST | `postgrest/postgrest:v14.18`, by digest | container | none on the host |
| Storage | `supabase/storage-api:v1.98.7`, by digest | container | none on the host |
| Qdrant | `qdrant/qdrant:v1.20.3-unprivileged`, by digest | container in the application's network namespace, bound to its loopback | none on the host |

The application's image ([deploy/image/Dockerfile](../deploy/image/Dockerfile)) is built on the
server from pinned inputs only: base images by index digest, every download by SHA-256 (`ADD
--checksum`: pnpm, Lean, the model's files), npm packages and Rust crates by their lockfiles,
Debian packages (bubblewrap, curl, Tesseract with its French and English data) from a dated
snapshot of the Debian archive whose signed index fixes each package's digest. A download that does
not match its pin stops the build, and with it the install, before anything starts.
`tests/unit/deploy-pins.test.ts` keeps these pins equal to the repository's others
(`lean/lean-toolchain`, `src/lib/search/pins.json`, `packageManager`). The image runs Node.js
`26.13.1` and holds no compiler, no secret and no client document: it is built from an allow-list
of the checkout ([.dockerignore](../.dockerignore)) that leaves out `corpus/` and `standards/`. No
ready-made image is published while the repository is private; the same Dockerfile can build
published images later.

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
`GET` and `HEAD` only. A stored file is served there as data: its type is the one the server read
from its bytes at import, and the proxy adds `Content-Security-Policy: sandbox; default-src 'none'`
to every answer of that route, so no file an account imported runs a script on the application's
origin (`axr selftest` checks the header). An operator who puts another proxy in place of this one
keeps that header on `/storage/v1/object/sign/*`.

The gateway answers only a request that carries one of the deployment's two API keys (`apikey`,
the publishable key or the service key of `stack.env`), as Supabase's own gateway does, and
refuses any other with `401`; the one exception is a signed download (`GET` or `HEAD` on
`/storage/v1/object/sign/...`), whose URL carries its own signature. The application, the API's
signer and the `axr` commands that run in the application's container hold the keys; the browser
never receives one, and on the server they sit in `/etc/axiomrivet` (mode 600, root) and in the
environment of those containers. So an account of the server that is not root, or a person who
opens an SSH tunnel to it, reaches neither Auth nor PostgREST nor Storage through the loopback
port: passwords, sign-in codes, invitation links and second factor codes are tried only through
the application and its attempt limits. `sudo axr selftest` checks the refusal.

Auth applies no limit per IP address here. Supabase Auth (v2.199.0, as pinned) counts its
per-address limits (verifications, token requests, second factor attempts, recovery and code
requests) only by the value of the header that `GOTRUE_RATE_LIMIT_HEADER` names, or of
`Sb-Forwarded-For` when `GOTRUE_SECURITY_SB_FORWARDED_FOR_ENABLED` is on; with neither set, as
here, it applies none of them. Neither is set on purpose: every request reaches Auth from the
application's server code, so the only address such a header could carry is the application's
own, and the limits would then be one ceiling for the whole server that one person could spend
for everyone. The limits that hold are the application's: wrong passwords per address and per
client, codes and links, second factor codes (see [Invitation and password-reset
e-mails](#invitation-and-password-reset-e-mails) and [Second factor](#second-factor)). Auth's
limit on e-mails it sends itself counts for the whole server and still applies.

Postgres, Auth, PostgREST and Storage share an internal Docker network (`internal: true`): no
route out of it, neither to the Internet nor to the host's other services. Only the gateway
joins it, and the default network too for its loopback port. The application reaches the gateway
over a second internal network, and the Internet (its LLM provider) over the default one; it
cannot reach Postgres directly, nor the host's loopback services. Both internal networks are
created in Docker's `isolated` gateway mode (`com.docker.network.bridge.gateway_mode_ipv4` and
`_ipv6`, Docker Engine 28.0 or later): the host itself has no address on them, so an account of
the server, or an SSH tunnel to a container's address, reaches neither Auth, PostgREST, Storage
nor the API's signer directly; only the containers on the network do. An internal network
without it still lets the host reach every container on it. `sudo axr selftest` checks that
Auth, PostgREST and Storage refuse a connection from the host on their containers' addresses.
Qdrant shares the application's
network namespace and listens on its loopback only: no other container and no port of the host
reaches it, and the checks in bubblewrap have a network of their own.

Qdrant answers its version at `/` without the key, as it does on any installation; every
collection and point endpoint refuses a request without it (`401`).

### The application container

The rule engine and Lean run each check in bubblewrap inside the application container, and so do
the rendering of a drawing zone and Tesseract, which read files that outside parties upload: no
network; nothing of the container's file system but the system's programs and libraries (`/usr` and
the links into it, the loader's cache) and the files that run needs (its binary, Lean's toolchain,
the renderer's Node packages), all read-only; the sandbox's own root and `/dev` read-only too, so
that the one place a run may write besides its own work directory is a private `/tmp` of 16 MiB;
a host name of its own and no further user namespace; per-run limits. The image goes to
Tesseract and the PDF to the renderer on their standard input. Only the rendering and the OCR of
a drawing are confined this way: the application's own process still opens each PDF to read its
text layer and its annotations (pdf.js) and the callout lines of its remarks (pdf-lib), under the
container's limits. This needs bubblewrap 0.8.0 or later (the image installs Debian's); with an
older one the status shows the sandbox unhealthy and nothing runs. Docker's defaults forbid that to a
process without capabilities, so this one container gets three relaxations and nothing more: a
seccomp profile that adds the five system calls bubblewrap needs to Docker's default one,
`systempaths=unconfined` for the fresh `/proc` of each check, and, where AppArmor is on, the profile
`axiomrivet-app` that `install.sh` loads, Docker's default one plus user namespaces and mounts. It
keeps everything else: no capability (`cap_drop: [ALL]`), `no-new-privileges`, a read-only root with
a private `/tmp`, a non-root account (the `axiomrivet` account's uid), memory, CPU and process
limits, no Docker socket. **Never run it as root, privileged or with an added capability**: with
`systempaths=unconfined`, root in it could reach the host through `/proc`. The details, the tests
and where the profiles come from: [deploy/security/README.md](../deploy/security/README.md).
Compared with the earlier layout, where the application ran on the host under systemd, it no longer
shares the host's network namespace or file system. The one-shot `measure` container (of
`axr measure-questions`) runs no check and no OCR, so it gets none of the three relaxations:
Docker's default seccomp and AppArmor profiles apply to it.

The ports are set in `/etc/axiomrivet/axiomrivet.conf`; the defaults avoid 3000, 3210, 3211,
2019, 80 and 443, which other services of a shared server often hold. Neither Caddy has an admin
endpoint (`admin off`), and the proxy opens no plain-HTTP listener.

Files on the server:

| Path | What | Owner, mode |
|---|---|---|
| `/opt/axiomrivet/app` | the checkout of this repository | root: root runs `deploy/` and hands `compose.yml`, the Caddyfiles, the security profiles and the migrations to Docker and Postgres; `install.sh` keeps it root's |
| `/etc/axiomrivet/axiomrivet.conf` | ports, site name, data paths, limits; no secret | root, 644 |
| `/etc/axiomrivet/stack.env` | Postgres password, JWT secret, the two API keys | root, 600 |
| `/etc/axiomrivet/app.env` | service key, publishable key, Qdrant key, LLM key, SMTP URL | root, 600 |
| `/etc/apparmor.d/axiomrivet-app` | the application container's AppArmor profile, where AppArmor is on | root, 644 |
| `/var/lib/axiomrivet` | database, Storage files, Qdrant, Caddy's certificates | `axiomrivet` and the containers |
| `/var/backups/axiomrivet` | daily backups | root, 700 |
| `/usr/local/sbin/axr` | operator command | root |
| Docker | the images, the build cache, the containers of project `axiomrivet` | Docker |

No secret is in the repository: `deploy/install.sh` generates them on the server, once.

## Operator choices

### What leaves the server

**At run time, only the calls to the LLM provider you configure carry document content.** Each
assessment is one bounded call per client comment: the comment's text and the passages of the
specification that the search selected for it, plus the instructions of `src/lib/llm.ts`.
Requirement extraction sends specification passages the same way. Nothing else of a document,
no file, no account data, and no telemetry leaves the server.

The one exception is the code-mode API, off by default: once you turn it on, what a person's
token reads goes to whatever program that person runs and to its model provider (see
[Code-mode API](#code-mode-api)).

Other traffic, none of it carrying content:

- Installation and upgrades download pinned software, about 1.5 GB the first time: Docker images
  (Docker Hub, or the registry mirror the server's Docker is set to use), Debian packages
  (snapshot.debian.org), Lean (GitHub releases), pnpm and npm packages (registry.npmjs.org),
  Rust crates (crates.io) and the embedding model (Hugging Face). Each download names only what it
  fetches. Nothing is installed on the host itself but the AppArmor profile, the `axr` command and
  the backup, digest, event e-mail and upgrade timers, and `/etc/axiomrivet/release-signers`.
- E-mails, when you turn them on (see [Invitation and password-reset e-mails](#invitation-and-password-reset-e-mails)
  and [The daily digest](#the-daily-digest)): links and counts, no document content and no
  project name, through your own SMTP server.
- The off-server anchor machine reads the audit chain: sequence numbers, ids, action names,
  digests and hashes, no document content (see [Audit anchors](#audit-anchors-off-the-server)).
- With the domain option and Let's Encrypt, the certificate authority learns the domain name.
- The update check, only if you set `AXR_UPDATE_CHANNEL` (see
  [Updates from the status page](#updates-from-the-status-page)): when a deployment administrator
  opens the status page, at most every ten minutes, one `GET` of the channel's address, which
  learns the server's public address and nothing else (no identifier, no version, no account).
  With the update agent on (`AXR_UPGRADE_AGENT=on`), an update requested on that page fetches the
  release tag from the checkout's `origin` with `git`.
- Bug reports, only if you set `AXR_BUG_REPORT_URL` and a project administrator sends one (see
  [Bug reports sent to the project](#bug-reports-sent-to-the-project)): five fields that
  administrator reviewed, nothing else, recorded before they leave.
- The classification report, only if you set `AXR_CLASSIFICATION_REPORT_URL` and a deployment
  administrator sends one (see
  [Classification report sent to the project](#classification-report-sent-to-the-project)): counts
  and words of a public trade vocabulary, read whole by that administrator, recorded before it
  leaves.
- Backups leave only if you copy them off, which you should (see [Backups](#backups-and-restore)).

**The tender file is apart.** The file an offer was priced from (version 1.8) holds prices. Its
text goes to the LLM provider only when a deployment administrator turns on "Tender file: text
sent to the model" on the model settings screen; the setting is off after an install or an
upgrade, and each change is a row of the audit trail. Once on, a member who writes the tender
file may start a run on the tender pieces they choose: one call per fragment of those pieces,
the fragment's text as written, amounts included, up to the cap that member confirmed after the
estimate. Nothing of the tender file is sent by any other task. Turning the setting off stops
the runs at their next call; a call already sent is not recalled. Read the provider's terms
(next section) with those prices in mind before turning it on.

**Two search options of version 1.11 are on by default.** The search settings screen
(deployment administrators) lists the options that help a search find a passage worded differently
from the question. After an install or an upgrade the trade glossary and the reformulated
questions are on and the questions per passage are off: the measurement of 1.11 (R118) had left
all three off, and the maintainer chose to turn the first two on for the questions they find
(2026-12-12, `docs/MEASUREMENT-v3.md`). Each change on the screen is a row of the audit trail and
stays in force over the default, either way. With the reformulated questions on, what a person
types on the search screen reaches the model provider too, which it did not before 1.11: turn
them off before the first search if it must not. The trade
glossary (R115) makes no model call and sends nothing: it adds to a query the equivalents of its
terms (an abbreviation and its words), from a list of generic trade terms the administrator edits.
The questions per passage (R116) do send text to the model: once switched on, the server sends
every passage of every document of every project to the provider configured for the task
`reverse_question` (a few passages of one document per call, standards imported under R17
never), then each new document's passages after its import, and asks for short questions each
passage answers. That is once per prompt version and document language, plus at most two retries
of a passage whose answer could not be used; each call counts toward the monthly cap. The
questions stay in the database, are read only through their passage's access rules, and are never
cited or shown as a source. Switching the option off stops the runs at their next call and the
searches stop reading the questions; the questions written stay, and `pnpm search:questions` (or
the button of the settings screen) writes the missing ones once it is on again.

The reformulated questions (R117) send each question asked in the assistant or on the search
screen, and nothing else, to the provider configured for the task `reformulation`: one call per
question (the same words read again within ten minutes make no new call), counted toward the
monthly cap, about one to three seconds more before the answer. An assistant question that asks
for an opinion gets no call. The variants are stored with the assistant's
exchange; those of the search screen are shown and not stored.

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
   then reaches a prompt or an export, nor the questions a model writes per passage (R116). In
   `licensed_text` the search indexes on this machine cover standards as they cover every stored
   piece: Postgres full text, and with hybrid search on, the vector index (R139), whose
   embeddings are computed locally and whose points hold no text. If the licence forbids even
   local text and data mining, keep `reference_only`.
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

**References from a CSV file.** The same screen imports a list of references, clauses and typed
values from a CSV file (UTF-8, `,` or `;` separator, at most 5,000 rows and 2 MiB), so that a
deployment holding no file of a standard can still record what applies. Columns, in any order:
`kind` (`regulation`, `mandatory_standard` or `voluntary_standard`), `reference` and `clause` are
required; `title`, `edition_on`, `in_force_on`, `withdrawn_on` (dates `yyyy-mm-dd`),
`requirement`, `quantity_kind`, `comparator` (`le`, `lt`, `ge`, `gt` or the signs), `threshold`
and `unit` are optional, the last four together or not at all. Lines with the same kind, reference
and edition form one text. A standard not imported yet is created with its reference, dates and
clause numbers only, as in `reference_only`; a regulation must be imported from its file first.
Each `requirement` becomes a proposed requirement of its clause, typed by a person, validated on
the *Requirements* screen like any other. Every line is counted: taken, already there (running the
same file twice adds nothing), or refused with its number and reason. Write the requirement in
your own words: the CSV must not carry the text of a standard either.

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

### The first account

The first account of a new server is its **deployment administrator**: it chooses the model
provider and manages the other accounts. `install.sh` ends by printing a link to create it, in the
terminal of the person who installs; no e-mail is involved. Open it, give an e-mail address and a
password, and pass the second factor.

The link is random (32 bytes; the database keeps only its SHA-256), makes one administrator and
expires after **seven days**. Until an account exists, running `install.sh` again, or
`sudo axr setup-link`, replaces it with a new one. **Once an account exists, the database refuses
any new link**, to `install.sh`, to `axr` and to the application alike; once an administrator was
ever named, it refuses the link already printed too. With `--demo` the link is made before the
demonstration account, so note it down: it cannot be printed again. A server whose accounts have
no administrator (one installed before this step, a lost link) gets one from its operator, in SQL:
see [Accounts with deployment rights](#accounts-with-deployment-rights).

### Accounts and directory federation

Sign-up is disabled (`GOTRUE_DISABLE_SIGNUP=true`). After the first account, every account comes
from an invitation (below), or from the operator: `sudo axr user-add EMAIL` creates an ordinary
account and prints a generated password once, to hand over through another channel. Supabase Auth itself sends
no e-mail: invitations and password resets are sent by the application, see
[Invitation and password-reset e-mails](#invitation-and-password-reset-e-mails).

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
creates projects: the first account of a fresh deployment is internal and creates the first
project. A deployment right (validator,
deployment administrator) is refused to an external account.

A project administrator invites an address to a party from that screen, with its work packages
and, for our own accounts, at most one role (R31). **The invitation grants nothing until it is
accepted**: the person opens the link, chooses a password (an address that already has an account
signs in with its own), passes the second factor, then accepts, and only then joins the party
with its packages and role. The link is random (32 bytes), used once, and expires after
**seven days**; the database keeps only its SHA-256. A new invitation of the same address to the
project withdraws the earlier one, and an administrator withdraws a pending one from the same
screen. The screen's answer is the same whether the address already has an account or not. With
e-mail on, only the invited mailbox receives the link; with e-mail off, or if sending fails, the
administrator gets the link to copy and hands it over through a channel they trust. A copied link
proves nothing of the address: whoever holds it chooses the password. An account opened from such
a link (or from an invitation made before this rule, whose delivery was not recorded) is marked
on the **Accounts** screen as opened from a link handed over by its inviter, and joins any other
project only by accepting an invitation there, signed in under its address with its second
factor: no administrator adds it to a party, or grants it a role that would bring it into a
project, by its address alone. Inside a project it joined, roles are granted to it as to any
member. An account whose link went to its mailbox alone carries no mark. Accounts
invited before R31 by a copied Supabase link, which have not finished opening, can still get a
new link from the screen; that link goes to the administrator too, so the account is marked when
it is issued. Known limit: an account opened from a copied link before the mark existed (before
migration `20270211109100`: from a pre-R31 Supabase link, a link issued again from the screen or
an R31 link copied by its inviter) carries no mark, since nothing recorded how its link travelled,
and is added and given roles by its address as before; nothing guesses it afterwards. The operator
who wants such an account marked sets `opened_from_copied_link` to `true` in its Auth app
metadata, through the Auth admin API with the service key. **Adding an account to a design office cannot be undone in the
application**: the account stays external on the whole deployment (no project, no role, no
deployment right), so check the e-mail before confirming. Sign-up stays disabled in this
deployment; the local development configuration (`supabase/config.jsonc`) keeps it on because the
test helpers sign accounts up.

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

A **question** (R14, *Questions* screen) is between us and one design office, asked by either
side about an order to it, a deliverable it produces or a passage of a piece it already reads
(nothing is shared by asking). Every active account of that office reads it with its answer and
closing; an internal account limited to some work packages reads no question; another office
reads nothing.

Revoking an account or removing a work package from its list takes effect at its next request.
A **download link already issued stays valid for up to one hour** after that (signed Storage
links last an hour): someone who copied it can still fetch that one file until it expires.

### Invitation and password-reset e-mails

**Operator choice; default: off.** The application sends three e-mails through an SMTP server the
operator chooses, never through Supabase Auth: the invitation (R31), the password reset and the
sign-in code. The operator's own server keeps them on infrastructure it controls; a sending
service (an "e-mail API" with SMTP submission) is the operator's choice, and then sees every
address, link and code the application sends. The server can be set in `app.env`, as below, or
by a deployment administrator from the interface ("From the interface" further down), which
takes precedence. From `app.env`, it sends them only when all three of these are set:

| Variable | Where | Example |
|---|---|---|
| `AXR_SMTP_URL` | `/etc/axiomrivet/app.env` (it holds the SMTP password) | `smtps://user:password@smtp.example.org:465` |
| `AXR_MAIL_FROM` | `/etc/axiomrivet/app.env` (a bare address: the file takes no spaces) | `noreply@example.org` |
| `AXR_PUBLIC_URL` | `/etc/axiomrivet/axiomrivet.conf`, already set for the proxy | `https://axiomrivet.example.org` |

`AXR_SMTP_URL` is a nodemailer connection URL: `smtps://` for implicit TLS (port 465),
`smtp://` with STARTTLS on port 587; characters such as `@` or `/` in the user or password are
percent-encoded. For example, Cloudflare Email Service's SMTP submission takes
`smtps://api_token:<API token>@smtp.mx.cloudflare.net:465`, with an API token that holds only the
*Email Sending: Edit* permission and an `AXR_MAIL_FROM` on a domain onboarded for sending there;
turn off its "Email preview", which otherwise keeps the content of each message (codes included)
in its dashboard for days. Every link in an e-mail starts from `AXR_PUBLIC_URL`, never from the address a
request came in on, so a forged `Host` header cannot redirect a link. The application container
is on the `default` network, which reaches the server's own routes: the SMTP server must be
reachable from the server, on its port. Then `sudo axr up`.

**From the interface.** A deployment administrator may set the SMTP server on the *Mail server*
screen (`/settings/mail`, in the settings group of the menu, shown to deployment administrators
only) instead of `app.env`: host name, port, encryption (TLS, STARTTLS, or none, which is allowed
only towards the server itself), user name, password or token, sender address and sender name.

- **Which one applies.** Settings saved on the screen take precedence over `AXR_SMTP_URL` and
  `AXR_MAIL_FROM`. Choosing "The server's file" on the screen, or `sudo axr mail-settings
  environment` on the server, returns to `app.env`; `sudo axr mail-settings` prints which one is in
  force. Without a saved server, `app.env` applies, as before the screen. `AXR_PUBLIC_URL` stays in
  `axiomrivet.conf` either way, and no e-mail is sent without it. The settings are read before
  each e-mail: a change applies to the next one, with no restart.
- **The password.** It is encrypted by the server with `LLM_SETTINGS_KEY` (AES-256-GCM, the key
  that also protects the model's API key), bound to the host name, port and user name it was
  entered for, and never shown again: the screen only says whether one is saved. Changing the
  host, the port or the user name asks for the password again, so that an administrator's session
  cannot send the saved password to another server. If `LLM_SETTINGS_KEY` changes, the saved
  password no longer decrypts: nothing is sent (there is no silent fall back to `app.env`), and the
  screen and the status page say so until the password is entered again or the operator returns to
  `app.env`.
- **Checked before it is saved.** Saving connects to the server and logs in with the user name and
  password first; if the server does not answer or refuses them, nothing changes. Sign-in codes go
  through this server, so settings that cannot send would otherwise keep out whoever signs in by
  e-mail. "Send a test e-mail" sends one message with the settings of the form, saved or not, to
  the administrator's own address only, five at most in ten minutes. A failure shows its class
  (unreachable, timeout, encryption, refused credentials, refused message) and the server's
  numeric reply code, never the server's text.
- **Recorded.** Each save is a new row, never overwritten, entered in the audit chain with the
  account that saved it; the screen lists the last ten changes (when, by whom, which server and
  sender, whether the password changed). The password and its encrypted form are in neither.
- **Providers.** Any provider that offers SMTP submission works (Cloudflare Email Service, Brevo,
  Mailgun, Amazon SES, Microsoft 365, Google Workspace, the organisation's own server). Sending
  through a provider's own HTTP API is not offered: every one of them also accepts SMTP. Sign-in
  methods that need OAuth (some Microsoft 365 and Google accounts) are not supported: use an
  application password or a provider that accepts a user name and password.

- **What an e-mail holds.** Plain text in the language the administrator chose for the person
  (invitation) or the language of the page that asked (reset): who invites, the link and its
  expiry. No project name, no document, remark, passage or file name.
- **Invitation.** As described in
  [Parties, invitations and what a design office reads](#parties-invitations-and-what-a-design-office-reads).
  If sending fails, the administrator is told and gets the link to copy instead.
- **Password reset.** "Forgot your password?" on the sign-in page asks for an address. The
  answer is the same whether an account has it or not, and the e-mail goes out after the answer,
  so neither the answer nor its timing tells. Supabase Auth issues the link (one hour, used once);
  one request per address per minute at most. **A reset never replaces the second factor**: an
  account with a second factor gives its code before the new password is saved.
- **Sign-in code.** "Sign in with a code sent by e-mail" on the sign-in page (shown only with
  e-mail on) asks for an address; the answer and its timing are the same whether an account has it
  or not. Supabase Auth issues the code as a recovery token (`GOTRUE_MAILER_OTP_LENGTH` digits,
  8 here); a magic link is never used, since Auth would create an account for an unknown address.
  The application accepts the code for ten minutes after it was asked for, five attempts on the
  address at most, and sends none if Auth issues fewer than eight digits. Auth derives the token of
  a reset or invitation link from the address and the same kind of code, and applies no limit per
  IP address in this deployment (see [What runs](#what-runs)): so every attempt of a code or of a
  link is claimed, before Auth is asked, on one budget of twenty failed attempts an hour for the
  whole server; past it, codes and links are refused until the hour ends. The code is used once and replaced by the next one; it
  also replaces the link of a pending password reset of the account, and the reverse. Codes and
  resets share the limit of one request per address a minute and three an hour, and of 100
  e-mails sent an hour in all.
  The session the code opens is at the same level as a password's: **with the second factor
  required, the code never replaces it**, and no code goes to an account without a verified
  factor; with it off (see [Second factor](#second-factor)), the mailbox alone opens the account.
  Known limits: these limits live in the application's memory, so a restart voids the codes in
  flight; the code is an Auth recovery token, so whoever holds it (the mailbox) can still redeem it
  through the reset or copied-invitation page until Auth's own expiry (`GOTRUE_MAILER_OTP_EXP`, an
  hour), not only ten minutes, though with the second factor required that page still asks for
  it; whoever sends twenty wrong codes or links in an hour blocks sign-in by code, password
  resets and copied invitation links (not sign-in by password) for everyone until the hour ends.
- **Password.** Each password tried on the sign-in page, or on an invitation link for an address
  that already has an account, is counted before Auth is asked: ten wrong ones an hour for an
  address, whoever tries them, and thirty an hour from one client. A client is the address the
  HTTPS proxy forwards, which replaces whatever the browser sends, an IPv6 address counted by its
  /64. A loopback address counts no client: with the proxy bound to `127.0.0.1` (the default),
  everyone comes through an SSH tunnel and arrives from the loopback, so only the address's budget
  applies. Past either budget, the password is refused without being checked, right or wrong,
  until the hour ends; a right one never counts. Known limits: the counts live in the
  application's memory (a restart forgets them), at most 10,000 addresses and 10,000 clients, the
  one counted least recently forgotten first to make room; **anyone who knows an address can delay
  password sign-in on it for an hour** by sending ten wrong passwords, and with e-mail on, sign-in
  by a code and a password reset still work, while **with e-mail off there is no fallback**: no
  code, no reset, the person waits for the hour to end or for the operator to restart the
  application; clients behind one shared address (an office's NAT, or a proxy in front of this one
  that does not pass the client's address) share its thirty; an account of the server that reaches
  the application's port on the loopback directly can send any forwarded address it likes, so for
  it only the address's budget holds.
- **E-mail off.** Invitations give a link to copy; the reset page tells the person to ask the
  server's operator, who sets a new password through the Auth admin API with the service key
  (no `axr` command does it yet) and hands it over through another channel.
- Known limits: the per-minute reset limit is held in the application's memory (one application
  process, as deployed here); the link of a reset opens a first-level session in that browser
  until the code is given, as signing in with the password alone does.

### The daily digest

**Operator choice; on as soon as e-mail is on.** Each morning at about 06:30, Paris time,
`axiomrivet-digest.timer` runs `axr digest`. Each person whose account is confirmed and has a
verified second factor, and who has not turned it off on their own *E-mails* page, receives
one e-mail if a project they take part in needs attention that day: an alert of the steering view
(R41), or a remark due soon. A day with nothing to report sends nothing, and a second run the same
day sends nothing more (each person's day is recorded in `digest_sent` before the send; a failed
send is not retried that day). The command first checks that the SMTP server answers: if it does
not, nothing is claimed or sent and the command fails, so the next run sends that day's digest.

- **What it holds.** Plain text in the language the person last chose on their screens (English
  for a person who has not opened the tool since this version was installed): the date,
  then for each project "Project n of m" with a link to its steering view, the number of each
  alert and each non-zero count, each with a link to the list it counts. No project name, no code,
  no document, remark, passage, party or person. A person who opens a link signs in as usual;
  the e-mail holds no token and no link that changes anything.
- **How it reads.** Each person's numbers are read as that person, through the same row-level
  security as their own session, never with the service key: the command signs, for each request,
  a token of one minute for that person with the database's signing secret (`JWT_SECRET` of
  `/etc/axiomrivet/stack.env`) and its client can only read (GET, and calls to a fixed list of
  read functions); anything else is refused before it leaves. A design office's account reads no
  steering view, so it receives no digest. The secret is passed by name to a one-shot container
  of the application image (`compose run --rm`), never to the running application and never into
  `app.env`; `sudo axr selftest` checks both.
- **Logs.** `axr digest` prints one line of counts (accounts, sent, nothing to send, turned off,
  not eligible, already sent, failures by error code): never an address, an account id or a
  project. `journalctl -u axiomrivet-digest` shows it.
- **Check without sending.** `sudo axr digest --dry-run` reads as each person and counts under
  `sent` what a real run would send now (a person already sent today counts under `already
  sent`), sends nothing and records no day. Run it once after installing or upgrading: it shows
  that the database accepts the command's tokens (no failure counted).
- **Turn it off for everyone.** Set `AXR_DIGEST=off` in `/etc/axiomrivet/axiomrivet.conf`: the
  command then prints `digest: off`, and `install.sh` (an upgrade included) disables the timer
  instead of enabling it. With e-mail off (no `AXR_SMTP_URL`), the command also prints
  `digest: off` and sends nothing.
- Known limits: the counts are those of the morning's run, not of the moment the e-mail is read;
  a person who belongs to many projects gets one long e-mail rather than one per project; a send
  that fails after the SMTP check is not retried that day; an overdue remark is counted from its
  due date, which may come from the calibrated reply time (R40, not validated), as on the
  steering screen.

### Analyses of the design office's deposits

**Always on; the analyses with a model can be turned off** (R143). Every deposit of an external
design office is read by the server on arrival and analysed without a click: the form check, the
equipment tags of a drawing, the checks of a calculation note's tables by the rule engine and Lean
(possible gaps only), then, with a model, the note's inventory and a datasheet's comparison with
the validated requirements. The analyses without a model run within the deposit's request; those
with a model are queued. Every 2 minutes `axiomrivet-arrivals.timer` runs `axr arrivals`, which
first reads the deposits whose reading a stopped process never recorded (at most 20 per timer
run, deposits of the last seven days), then advances the queue inside the running application (at
most 50 runs per timer run), so that it resumes after a restart and a run that failed (three tries
at most, then "Run again" on the register) or waited for the monthly model cap is tried again.

- **Cost.** The model runs count against the deployment's monthly call cap like any other
  model call; a run past the cap waits and is tried again every hour.
- **Turn the model analyses off.** A deployment administrator turns them off on the model
  settings screen; queued runs with a model then wait, and the reading, the form check, the tags
  and the table checks go on.
- **Logs.** One line per run, its kind and its outcome, never a file name:
  `journalctl -u axiomrivet-arrivals`.

### Event e-mails

**Operator choice; on as soon as e-mail is on** (R97). Every 5 minutes
`axiomrivet-mail-events.timer` runs `axr mail-events`. Each event below is recorded, ids only, in
`mail_event` when it happens; the command takes the events of each finished window of
`AXR_MAIL_WINDOW_MINUTES` (15 by default, at most 720, set in `axiomrivet.conf`) and sends each person one
e-mail for all the events of that window they may receive:

- to the members of a design office: an order sent to it, an index of its own returned, a rework
  package sent, a question asked to it, answered or closed by our side;
- to our side (the project's owner, its members with a role and the members of our own party,
  never an account of an office): an index deposited, an order acknowledged or its hours clause
  decided by an office's member, a question asked or answered by an office's member.

The person who acted never receives it. Each candidate receives an event only if their account is
confirmed, not banned and has a verified second factor (as for the digest), if they have not
unticked that kind on their *E-mails* page, and if they read the event's object at the
moment of the sending, through their own row-level security (the digest's one-minute read-only
token): a person whose access was withdrawn, or who does not read that entry, receives nothing.

- **What it holds.** Plain text in the person's language: per project "Project n of m", then per
  kind its label, its count and a link to the screen where it is. No project name, no code, no
  title, no remark, passage, file name, party or person.
- **Records.** Each event handled (`mail_event_handled`), each person looked at
  (`mail_delivery`: mailed, opted out, not a reader, not eligible, failed) and each e-mail
  (`mail_batch`, and `mail_batch_failure` when the server refused it) is an inserted row, read
  by nobody through the API. A delivery is recorded before the e-mail goes, so a second or
  concurrent run sends no event twice; a refused e-mail is not retried.
- **Without a mail server** (no `AXR_SMTP_URL`), the command handles the events and sends nothing;
  the status page says that e-mail is off. An event more than a day old (the timer stopped, or
  the e-mails were turned off) is handled as expired and sends nothing. With e-mail on and no
  signing secret, the command handles nothing and fails. A read that fails (a token the database
  refuses, the API down) stops the run before it handles anything: the next run takes the same
  events and sends only what was not sent yet. If the SMTP server does not answer,
  nothing is handled and the command fails, so the next run sends these events.
- **Logs.** One line of counts (events, e-mails, opted out, not readers, not eligible, expired,
  failures by code): `journalctl -u axiomrivet-mail-events`.
- **Turn it off for everyone.** `AXR_MAIL_EVENTS=off` in `/etc/axiomrivet/axiomrivet.conf`;
  `install.sh` then disables the timer. Events are still recorded meanwhile: turned back on within
  a day, the first run sends those of the last day, older ones expire. The project manager never receives an e-mail: the tool
  has no account for them.

### Code-mode API

An HTTP API under `/api/v1` (R119 to R124) lets a person's own program read what that person
reads on the screens and ask for the same analyses, for example code that an outside model
writes in "code mode". Its description, typed client and examples are in
[API-GUIDE.md](API-GUIDE.md). **It is off until a deployment administrator turns it on**, on the screen
*API tokens* (`/settings/api`), under a name; while it is off every path under `/api/v1`
answers 404.

- **What it means for your data.** Whatever a token reads leaves the server towards the
  program that holds it and the model provider that program uses, which this deployment did
  not choose and whose retention it does not control. Some code-mode runtimes keep what they
  read: for example, the Claude API's programmatic tool calling is not eligible for zero data
  retention. Turn the API on only if your organisation accepts that for its documents, and tell
  your people.
- **Who holds a token.** By default only the deployment's administrators create tokens
  (maintainer, 2026-12-13): a member sees on the screen that the API is reserved to them, and the
  token of a person who stops being an administrator stops answering. An administrator may open
  the API to the members on the same screen (*Who may hold a token*, recorded under a name in
  the audit trail); closing it again ends the members' tokens for good, and a token that stopped
  never answers again, whatever is granted or opened afterwards. Tokens made before this setting
  existed stop at the upgrade: their people create new ones. The daily cap of analyses never
  binds an administrator: it is the cap set for the members. An administrator's token is then
  bound only by the calls per minute and by the model provider's own spending cap, so a leaked
  one can spend a lot in a day: revoke it, or turn the API off, at once.
- **Tokens.** Each person allowed creates their own on the same screen, right after confirming their
  second factor (or signing in, where the second factor is off): a name, scope `read` or also
  `analyse` (and `upload` while uploads are on, see below), every project they read or a list of
  projects, at most 90 days. The token is shown
  once; the server keeps only its SHA-256. Its owner or a deployment administrator revokes it;
  a disabled account or a reset second factor ends every token created before, and so does
  turning the API off: turning it on again revives none, so the switch is also the way to end
  every token at once after a leak. A person changing their own password does not end their
  tokens: they revoke them on the same screen. A token never creates, lists or revokes tokens.
- **What a token reaches.** Exactly what its person reads, decided row by row by the same
  row-level security as the screens, further limited to its projects and to the endpoints of
  its scope. It never reads the tender file, even for the owner. The outside program never
  writes a validated status, a decision or a sending; AxiomRivet runs no code it sends.
- **The signer.** The application never holds the database's signing secret: a separate
  container, `api-signer`, does. The application sends it a caller's token on the internal
  network with a key the two share (`AXR_API_SIGNER_KEY` in `/etc/axiomrivet/stack.env`, added
  by `axr up` on an older server); the signer asks the database whether the token is live and
  signs a session of one minute for its person. Revoking a token or turning the API off stops
  a session already signed at its next request to the database. Without the signer (key missing), calls answer 503.
- **Limits.** A deployment administrator sets two on the same screen, under a name, recorded in
  the audit trail: calls per minute for each token (120 by default, every call counts) and
  analyses per day for each person (100 by default, over all of that person's tokens, counted
  from midnight UTC: questions to the assistant, assessments, checks, and the searches that
  called the model for their reformulations). Past them the API answers 429 with `Retry-After`;
  a search past the day's cap still answers, without reformulations. The model cap of the
  deployment (*Model settings*) applies on top, for the screens and the API together.
- **The call log.** Each call is one row: the token, its person, the operation's name, the
  project id of the path, when it started, its status, the number of items answered, of model
  calls, the size of the answer and its duration. Never a search's words, a question, a passage
  or an answer. A person reads their own calls on the screen, a deployment administrator every
  call. The log is not part of the audit chain (a call changes nothing; the tokens and the limits
  are in the chain), so `pnpm audit:verify` does not cover it, and nothing removes old rows: the
  table grows by one row per call, refusals past ten a minute for a token left out. Its rows refuse
  every change and deletion, like the audit trail's; this version has no way to clear them.

### Uploads through the API

A token may also send files into a project's import (R127), for a program on the person's
computer that pushes a large folder. **Uploads are off until a deployment administrator turns
them on**, on the same screen, apart from the API's own switch: while they are off every upload
path answers 404, even for a token that holds the right.

- **What a token may do.** A token of scope `upload` names its projects (never "every project")
  and lasts 30 days at most. It opens a batch with the list of its files (path, size, SHA-256),
  sends each file in parts of 8 MiB, closes it (the server recomputes the SHA-256 and refuses a
  file that differs), and stages the files for the import screen: the same classification as a
  drop, the same 72 hours. The rights are the screen's: only an account that may import contract
  pieces into the project opens a batch, so an external design office's token cannot. **A person
  confirms every file on the import screen**; the API confirms nothing, and the database refuses
  an API session every write beside the four of a batch. The API takes no archive (a `.zip` is
  listed as unreadable) and reads nothing of the tender file.
- **Design office deposits (R138).** With the same `upload` scope, an external design office's
  token sends the index files of the entries it produces, each named with its entry and index.
  Nothing is deposited: the files wait on the office screen, where the person deposits each one
  with the screen's own checks.
- **Tender pieces (R137), a third switch, off by default.** *Tender uploads through the API*, on
  the same screen and shown once uploads are on, lets a token of its own scope `tender_upload`
  send files into a project's tender file. **Turning it on lets a token reach price
  documents**: the files go from the person's computer, and from any model helping there, to
  this server. The API still reads nothing of the tender file; only a person who writes it may
  send, and each file becomes a piece only once its sender confirms it on the tender screen.
  Leave it off unless your people send their tender files from a program.
- **Where the files go first.** A program that pushes a folder runs on the person's computer.
  If a model helps it (to write the list of files, or hints that the server treats as untrusted
  proposals), that model reads what it is shown: **a model on the computer that calls a hosted
  provider sends what it reads to that provider**, which this deployment did not choose and
  whose retention it does not control. A local model sends nothing. Code-mode runtimes hosted
  by a provider cannot read the person's disk at all, and may keep what passes through them:
  they are not a way to push files.
- **Size.** The proxy's limit on a request (64 MB by default, 100 MB behind Cloudflare's free
  and pro plans) does not apply to a whole file: each request carries one part of 8 MiB at most.
- **Limits.** While uploads are on, *Upload limits* on the same screen sets a batch's files and
  volume (3,000 files and 10 GiB by default), a person's files and volume a day (5,000 files and
  20 GiB, counted at a batch's opening from midnight UTC, every token of theirs and every
  project), and the parts a token sends at once (8). The parts of a batch stay on the server up to
  72 hours, so the disk must hold a day's volume of every person who uploads, three times over.
  Each change of a limit is recorded with your name in the audit trail. The calls of uploads leave
  the API's calls per minute; their classification's model calls count in the person's analyses
  of the day.
- **What is recorded.** The call log holds the operation, the counts and the times, never a file
  name or path. The audit trail records each batch's opening (project, person, token) and its end
  once every file is staged or refused (table `upload_batch_end`: declared, received, already
  held, repeated, refused and staged counts); a batch that never completes has no end row and is
  purged after 72 hours.

### Presentation video

The public page (`/`) opens on a simple version for people who do not work with software, and
shows a presentation video there when the deployment has one. The video is not in the
repository: it would weigh on every clone for good. To show it:

1. Put the files in `/var/lib/axiomrivet/media/` (`AXR_DATA/media`, created by `axr up`), for
   example `presentation-fr.mp4` (H.264 and AAC, with `-movflags +faststart` so that it starts
   before it is fully loaded) and a poster image `presentation-fr.jpg`. Everything in this folder
   is public: the HTTPS proxy serves it to anyone at `/media/`, without a listing.
2. Name them in `/etc/axiomrivet/app.env`:
   `AXR_PRESENTATION_VIDEO=/media/presentation-fr.mp4` and
   `AXR_PRESENTATION_POSTER=/media/presentation-fr.jpg`, then `sudo axr up`.

A path on the site or an `https` address is accepted; anything else is ignored, and without
`AXR_PRESENTATION_VIDEO` the page has no video block. The browser loads nothing of the video
before the visitor presses play. Like the rest of the site, it is read through whatever sits in
front of the server (a CDN proxy included).

### Second factor

**Operator choice; default: required.** Every account signs in with its password, or a code sent
by e-mail, and a TOTP code from an
authenticator app (Supabase Auth's own MFA, `GOTRUE_MFA_TOTP_*` in `deploy/compose.yml`): the
first sign-in shows a QR code and the key as text to enrol, every later sign-in asks for a code.
The database refuses every read and write of project data, and every function, to a session
without its verified factor (`aal2`); the screens only follow.

`sudo axr second-factor off` turns the requirement off for every account, `sudo axr second-factor
on` turns it back on, `sudo axr second-factor` prints the setting in force. Each change is a new
row of `second_factor_setting`, which only the database owner writes (not the application, not
its service key), and enters the audit chain. With it off, the database accepts a session at
`aal1` (password or e-mailed code) as if it had passed the factor; enrolled factors are kept.
Turning the setting on again ends every session that has not passed a factor, so a session
opened by a password or a mailbox alone while it was off cannot stay to enrol a factor of its
choosing; each person signs in again and verifies (or enrols) their factor. A factor enrolled
while the setting was off stays, whoever enrolled it: before turning it on, a deployment
administrator resets the factor of any account that may have been opened by someone else. A person whose
account has a factor still gives its code to reset the password, even with the setting off:
Auth changes such an account's password only after the factor. **Turned off, an account is only as safe as its password and
its mailbox**: a password reset or a sign-in code goes to any confirmed, not disabled account
(with the factor required, only to accounts with a verified one), and the daily digest to every
such account. Keep it on for a
deployment that holds client documents or is reachable from the Internet. The application refuses a code
already used on the factor, which Auth alone would accept again within its window, and more than
ten attempts on a factor in five minutes or thirty in a day; Auth applies no limit per IP
address here (see [What runs](#what-runs)), so these are the only limits on a factor's codes.
Someone who holds the password can therefore lock the account's factor for a day.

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

The same screen lists every project of the deployment by its name and its owner, nothing of its
content, and lets a deployment administrator pass a project to another account, with a reason:
for instance when its owner has left and can no longer pass it on from the project's page. The
new owner is an active account of the organisation that reads every work package of the project;
it becomes a project lead (administrator and change manager) of the project.

Roles (since the migration `20270211107000_role_bundles.sql`): a project lead (administrator and
change manager), a contributor (producer and checker), an approver, and a reader with no role.
Before applying it on a server, list the accounts it changes: each compliance officer becomes an
approver, each management account a reader, each change manager who is not an administrator a
contributor (it loses the change manager's acts until a lead makes it a lead again), each
producer or checker a contributor, and each owner holds the three roles. A checker named as a
reader of the tender file then writes in it, and a former compliance officer or management
account that has trades reads only the work packages of its trades. The
deployment administrator gains no membership and reads nothing of the project by it, and cannot
take a project for their own account. Each transfer is kept with both accounts, its author and
its reason (table `project_owner_change`, insert-only, in the audit chain), and listed on the
project's page. A project is deleted with the Auth account of its owner: transfer the projects
an account owns before anything is done to it. An account that left a trace in a project that
still exists (a work package it created, an assessment, a role it granted, a transfer it made
or gave up) is then not deleted but disabled: the insert-only tables refuse the deletion Auth
would cascade to them, and the history keeps the account it names.

Both account actions are written in the audit chain (table `account_action`, with the administrator as
actor) before Auth is changed, and both end the account's sessions at once: a session opened
before the reset cannot enrol the new factor, but anyone who signs in with the password after it
can. An administrator cannot act on their
own account. If the only deployment administrator loses their factor, the operator deletes it as
the database owner (`delete from auth.mfa_factors where user_id = (select id from auth.users
where email = '...');`); that path writes no audit entry.

Auth stores the factors' keys in the database, unencrypted: a backup holds them, which is one more
reason to encrypt backups at rest.

### Resource limits

**Operator choice; default: sized for a shared server of 4 CPUs and 8 GB.** The application
container caps the application and every check it runs: 4 GB of memory, two CPUs, 512
processes. Each rule-engine run is further capped at 512 MiB of address space and 16 processes
(`prlimit` inside bubblewrap); each Lean check at 2 GB (Lean's `--memory`); each Tesseract run at
1 GiB of address space and 30 s; each zone rendering at 20 s, a 512 MiB heap and 3 GiB of
reserved memory (`RLIMIT_DATA`, which counts reservations, not memory in use: Node 26 reserves
about 570 MiB before any work, and a scanned sheet at the largest image decoded, 50 million
pixels, reserves 2.8 GiB for about 0.8 GiB in use), two renderings at once. A drawing whose
image is not drawn (larger, or one the renderer cannot decode) is not read as a zone without
text: its remarks are assessed without the drawing's words. On another server, set
`AXR_APP_MEMORY` and `AXR_APP_CPUS` in `/etc/axiomrivet/axiomrivet.conf`, then `sudo axr up`.

Below 3 GB of memory, a Lean check may be killed by the limit; the check then reports that it
could not prove rather than a result. The image takes about 3.5 GB of disk and its build cache
several more; each upgrade builds a new image beside the earlier ones, which
`docker image rm axiomrivet-app:<old commit>` removes once the new one passes `sudo axr selftest`
(never `docker system prune` on a shared server: it removes other services' images too).

**Size of an upload.** The import screen sends a drop file by file, in parts of 8 MB (R125): no
request comes near the HTTPS proxy's 64 MB or the 100 MB a Cloudflare Free or Pro plan accepts, and
a drop of up to 300 files and 250 MB passes either. A drop cut off resumes when the same files are
dropped again within 72 hours; the parts wait in the private Storage bucket `uploads`, which no
client reads, and are removed 72 hours after the drop was declared.

**Size of an Excel or Word file.** One file is capped at 50 MB (the application and Storage). What decides whether a workbook or a document can be read is the size
its parts expand to once unzipped, since it is read whole into memory: measured with exceljs, a
workbook takes 8 to 15 bytes of memory per byte of its expanded sheets, as long as it is read.
The cap on that expanded size therefore follows the memory the application has: the lower of
Node's heap limit and half the container's memory, divided by 16. Node 26 sets its heap limit at
about 2 GB in a container of 4 GB or 8 GB, so the cap is 128 MB by default, about 20 MB of .xlsx
in our measurements (a sheet compresses 5 to 7 times). A larger file is refused with a message
that names the cause; files read at the same time share the cap, so a second large file waits for
the first instead of exhausting the memory. To read larger files, give the application both more
memory and a larger heap: `AXR_APP_MEMORY=8g` in `/etc/axiomrivet/axiomrivet.conf` and
`NODE_OPTIONS=--max-old-space-size=4096` in `/etc/axiomrivet/app.env` raise the cap to 200 MB,
the default ceiling. `AXR_OFFICE_MAX_EXPANDED_MB` in `app.env` lowers the cap, or raises it above
200 MB when the memory allows; a value the memory does not allow is capped, and the application's
log says so. BCF archives keep their own caps (20 MB per part, 200 MB in all).

### Accounts with deployment rights

Two rights concern the whole deployment rather than a project: a **validator** records that a
rule or a model-based feature was reviewed (`validated`, `withdrawn`), and a **deployment
administrator** changes the model provider on the settings screen and decides there whether
the text of a tender file may go to it (off by default, see
[What leaves the server](#what-leaves-the-server)). The application holds the
service-role key while it runs, so neither it nor any account can grant these rights: only the
database owner does, in SQL, on the server. The one exception is the
[first account](#the-first-account) of a new server, through the link its operator received. Each grant is an inserted row in the audit trail; the
latest row of an account wins, and the same statement with `'revoke'` withdraws the right. Open
the database as its owner with:

```bash
sudo axr compose exec db psql -U supabase_admin -d postgres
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
no gap, until a validator granted fire safety validates the rule, is applied by the database: an
account reads a result as displayed (`shown_result`), and the stored state, value, certificate and
proof of a result are not granted to it. The validated input values of a check stay readable to
the accounts that read the check.

The settings screen stores the provider's API key encrypted with `LLM_SETTINGS_KEY`, 32 random
bytes in base64 in `/etc/axiomrivet/app.env`, generated by `install.sh` when missing. Without it a
key cannot be saved there; `LLM_PROVIDER=simulated` in that file overrides the saved settings, so
remove it once a provider is set; the key is bound to the base URL's origin, so moving the provider to another host
asks for the key again. Changing `LLM_SETTINGS_KEY` makes the saved key unreadable: enter it again.

Any signed-in account may send a bug report, and nothing limits how many; the reports stay in the
database, read by the project's administrators and the operator.

## Prerequisites

- A Linux server, x86-64 or arm64, with 4 GB of memory at least (Lean takes up to 2 GB per
  check) and 30 GB of free disk (the images, the build cache and the data). Demonstrated on
  Ubuntu 26.04 LTS (see [Verification](#verification)); nothing in the install is specific to
  Ubuntu but the AppArmor part, which any distribution with AppArmor shares.
- Docker Engine 28.0 or later, with the compose and buildx plugins: the internal networks use
  its `isolated` gateway mode (see [What runs](#what-runs)), which earlier versions do not have,
  and `install.sh` stops on an earlier one. From Ubuntu:
  `sudo apt install docker.io docker-compose-v2 docker-buildx`. A server that already runs Docker
  28.0 or later keeps its version. Docker itself and the kernel are the only parts the repository
  does not pin.
- Where AppArmor is on (Ubuntu, Debian, SUSE), `apparmor_parser` (package `apparmor`, installed
  by default on Ubuntu). Docker must not run rootless or with `userns-remap`: both change how user
  namespaces nest, untested here.
- An administrator account with `sudo`, reached with an SSH key; `git` (2.34 or later),
  `openssl`, `curl` and `ssh-keygen` (package `openssh-client`), with which the update agent checks
  the signature of a release.
- Outgoing HTTPS during installation (see [What leaves the server](#what-leaves-the-server)).
  Behind a proxy that re-signs TLS, put its root certificate in a file and set `AXR_BUILD_CA` to
  it in `/etc/axiomrivet/axiomrivet.conf` before installing: the build receives it as a secret,
  never stored in the image.
- If a hardened kernel forbids user namespaces altogether, checks refuse to run (state
  `not_checked`, reason `sandbox_unavailable`, or Lean's `proof_unavailable`), no drawing zone is
  rendered or read (remarks are assessed without drawing context), and the status shows the
  sandbox unhealthy; they never run unconfined.

## Install

On the server, as the administrator, one command after the checkout:

```bash
sudo git clone https://github.com/<owner>/axiomrivet.git /opt/axiomrivet/app
sudo /opt/axiomrivet/app/deploy/install.sh --demo
```

`--demo` loads the fabricated demonstration project into a new account, `demo@axiomrivet.test`
(or `--demo other@example.org`), and prints its password once: an HVAC lot of an invented
residence, with its CCTP, CCAP, DPGF, two drawings, a review sheet, an annotated PDF and BCF
topics, all from `tests/fixtures`. Nothing in it is assessed or validated: that is left to the
person trying the tool, who enrols the account's second factor at the first sign-in. Leave
`--demo` out on a server for real projects, or load it later with `sudo axr demo`.

If the server cannot clone the repository (a private one), send a commit from a clone instead;
`REVISION` records the commit, which the image's tag, `axr backup` and `axr restore` read in place
of `.git`:

```bash
ssh admin@server sudo install -d /opt/axiomrivet/app
git archive --add-virtual-file=REVISION:"$(git rev-parse HEAD)" HEAD |
  ssh admin@server sudo tar -x --no-same-owner -C /opt/axiomrivet/app
```

An upgrade of such a copy sends the new commit the same way, in place of `git pull`; empty the
directory first, so that a file the new commit deletes does not stay behind.

`install.sh` is safe to run again: a second run on the same commit changes nothing (same
containers, images, settings, secrets, ownership and listeners; see [Verification](#verification)),
except the link to [the first account](#the-first-account), made anew until that account exists.
It:

1. checks the prerequisites; installs no package and upgrades none, restarts no other service;
2. creates the system account `axiomrivet` (no login shell), whose uid owns the data and runs the
   application and Qdrant containers;
3. writes `/etc/axiomrivet/axiomrivet.conf` from
   [deploy/axiomrivet.conf.example](../deploy/axiomrivet.conf.example) if it does not exist;
4. generates the secrets into `stack.env` and `app.env` (root, mode 600) if they do not exist;
5. where AppArmor is on, installs and loads the profile `axiomrivet-app`;
6. installs `axr` and the daily backup timer; an install of the earlier layout (the application
   and Qdrant as systemd services) has those two services stopped and disabled, not deleted;
7. makes the checkout root's;
8. starts everything (`axr up`): builds the application's image if this commit has none (the
   first build takes several minutes), or if the checkout's changes not committed to the files
   the image is built from are not those the image holds (it then says so: the image keeps the
   commit's tag and version, so commit a change you mean to keep), starts the containers,
   applies the migrations of `supabase/migrations`, waits until the application answers;
9. while no account exists, makes the link to [the first account](#the-first-account); then, with
   `--demo`, loads the demonstration project;
10. checks every part at its pinned version (`pnpm status`, below), and stops with an error if one
    is not healthy; then prints how long the install took.

To change a port or the site name, edit `/etc/axiomrivet/axiomrivet.conf` before the first run,
or afterwards followed by `sudo axr up`. Then:

```bash
sudoedit /etc/axiomrivet/app.env      # choose the LLM provider
sudo axr up
sudo axr selftest
```

and open the link `install.sh` printed to create [the first account](#the-first-account).

`sudo axr selftest` checks, on the running server: the site answers over HTTPS with a
certificate it can verify; every port of the deployment listens on the loopback only (unless the
domain option is set) and no container publishes outside `127.0.0.1`; the Supabase gateway refuses
Auth, PostgREST and Storage without one of the API keys, and with another key; Auth refuses a sign-up;
Auth's settings and admin endpoints and PostgREST are not reachable through the HTTPS proxy;
Qdrant publishes no port, does not answer on the application's network address, refuses a
request without its key and answers with it; no key or secret is in the browser's bundle; the
application container runs as a non-root account, without capability, privilege or Docker socket,
with a read-only root; the engine, sandbox and Lean tests pass in bubblewrap inside it (no
network, no write outside the work directory, refusal without a sandbox); and every part is
healthy at its pinned version.

`axr` lists its commands when run without one: `up`, `down`, `status`, `migrate`, `setup-link`,
`user-add`, `demo`, `backup`, `restore`, `audit-export`, `audit-verify`, `pnpm` (a script of the
application, run in its container with its environment), `compose` (Docker compose with the
deployment's files) and `selftest`.

### The status page

`sudo axr status` lists the containers, then checks each part by using it: the database through
PostgREST, Auth, Storage, Qdrant with its key, the model's files against their digests, the
sandbox, the rule engine and Lean on a fixed, fabricated check that must be proved, with the
running version beside the pinned one. A **deployment administrator** (see
[Accounts with deployment rights](#accounts-with-deployment-rights)) sees the same on the
*Status* screen of the application, with the update button when the channel announces a newer
release (see [Updates from the status page](#updates-from-the-status-page)). Nothing of a
document and no key is shown; the outcome of an update names the backup's directory.

### Evaluation on a workstation

For a trial on a workstation (Linux, or macOS with Docker Desktop or colima), without root and
without touching the system:

```bash
git clone https://github.com/<owner>/axiomrivet.git && cd axiomrivet
deploy/install.sh --evaluation --demo            # or --port 8444 when 8443 is taken
```

The settings and data go to `~/.axiomrivet`, and the site to `https://localhost:8443` (or the port
given with `--port`, kept in `~/.axiomrivet/etc/axiomrivet.conf`) with a certificate from the
proxy's own authority. The install stops before starting anything when a port it publishes
(the HTTPS port, `AXR_APP_PORT`, `AXR_SUPABASE_PORT`) is already used by another program on
127.0.0.1, such as an SSH tunnel to a server on 8443: otherwise the address would lead to that
program. The HTTPS proxy publishes its port instead of using the host's network
([deploy/compose.evaluation.yml](../deploy/compose.evaluation.yml)), which Docker Desktop does not
give. Commands: `AXR_ETC=~/.axiomrivet/etc deploy/axr <command>`, run from the checkout.

Docker on macOS runs in a Linux virtual machine. Docker Desktop's has no AppArmor, so Docker
ignores the profile's name. colima's (Ubuntu) enforces AppArmor: load the profile into it once,
`colima ssh [-p PROFILE] -- sudo apparmor_parser -r -W "$PWD/deploy/security/axiomrivet-app.apparmor"`
(colima shares the home folder at the same path), again after the virtual machine restarts. The
install checks it and stops with that command if the profile is missing. `axr backup` needs
`sha256sum`, which macOS lacks. Use it with fabricated documents only.

Demonstrated on macOS (Apple silicon, colima 0.10.3, Docker 29.5.2, a virtual machine of 4 CPUs
and 6 GB, 2026-12-05): `install.sh --evaluation --demo` up with the demonstration project, the
status 9 of 9 at the pinned versions, a second run changing nothing (no migration, up in 10 to
33 s), `axr selftest` all checks passed (sandbox, engine and Lean tests and the OCR test in the
container included), and in a browser the "research preview" label on the sign-in screen, the
demonstration account signing in over HTTPS, enrolling its second factor and seeing its project.
The port check stopped the install with 8443 held by an SSH tunnel, and the AppArmor check
stopped it with the profile missing from colima's virtual machine. Docker Desktop is not tested.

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
a derived index, rebuilt with `sudo axr pnpm search:reindex`. `sudo axr pnpm search:reindex
--missing` keeps the index and embeds only the passages it lacks (pieces imported while Qdrant
was down, or the reference texts once 1.13.5 indexes them): much shorter than a full rebuild,
but it takes out no passage, so after a re-split or a removed piece run the full rebuild.

Restore, on a fresh server (or a fresh install):

1. Install from this guide, at the commit recorded in the backup's `version`
   (`sudo git -C /opt/axiomrivet/app checkout <commit>` before `install.sh`). Do not open the link
   it prints: the backup brings the accounts back, and is refused once one exists.
2. Copy the backup directory to the server, then `sudo axr restore /path/to/backup`. It checks
   the checksums and the commit, refuses a database that already holds accounts or audit events
   written by an account (a fresh install holds only the catalog events its migrations wrote,
   which the dump brings back), then loads the rows with triggers off, so that they come back
   exactly as they were.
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

`install.sh` builds the image of the new commit (only the layers whose inputs changed), applies
the new migrations and recreates the containers whose image or settings changed; a changed
Caddyfile recreates its container too. A change of an image digest, of Node.js, Lean, Qdrant or the
Debian snapshot comes with the commit; Postgres major upgrades need Supabase's own procedure and
are not automated here.

**From the earlier layout** (R1: the application and Qdrant as systemd services, Node.js and Lean
under `/opt/axiomrivet`): the same commands. `install.sh` stops and disables the two services,
keeps the same ports, data, settings and secrets, and runs the application and Qdrant in Docker
instead. Once `sudo axr selftest` passes, remove what the earlier layout left:

```bash
sudo rm /etc/systemd/system/axiomrivet-app.service /etc/systemd/system/axiomrivet-qdrant.service
sudo systemctl daemon-reload
sudo rm -r /opt/axiomrivet/node* /opt/axiomrivet/lean* /var/lib/axiomrivet/models
sudo rm -r /opt/axiomrivet/app/node_modules /opt/axiomrivet/app/dist /opt/axiomrivet/app/engine/target
```

The packages the earlier `install.sh` installed (`cargo`, `rustc`, `bubblewrap`) are no longer
needed by the deployment; remove them only if nothing else on the server uses them. This
migration was rehearsed on test servers only, not on a server running the earlier layout: back up
first.

### Long passages imported before 1.13.2

Up to 1.13.1, a section of a piece was stored as one passage whatever its length, and a Word line
break gave no text; from 1.13.2 the import cuts every passage within 2,000 characters
(`FRAGMENT_CAP`, `src/lib/specification/split.ts`). Pieces imported before keep their long
passages, which outrank short ones in the full-text search, are cut short by the embedding model,
and reach the assistant's model by an excerpt only. Once, after the upgrade:

```bash
sudo axr backup
sudo axr pnpm resplit -- --dry-run   # counts only: passages, documents, parts
sudo axr pnpm resplit
sudo axr pnpm search:reindex         # only with hybrid search on
```

Each long passage of a piece (contract pieces, change orders, reference texts) gets parts beside
it that hold its exact text, cut at spaces and line ends; the passage itself is kept unchanged
for every citation, requirement or check that points at it, and the searches, the vector index
and the lists of passages read its parts from then on (migration `20270211103500`). The command
prints counts only and a second run changes nothing. Parts are never removed: take the backup
first. Words a Word line break glued together stay glued in the parts.

The parts are new passages to everything that reads passages once: with the questions per
passage switched on (`/settings/search`), `sudo axr pnpm search:questions` writes theirs, at the
model calls it counts. A later run of the requirement or interface proposals reads the parts
too, so it may propose again a requirement already validated on the whole passage: reject the
duplicate on its screen.

## Updates from the status page

A deployment administrator can upgrade the server from the *Status* screen, without a terminal,
when the project announces a newer release (maintainer, 2026-12-11). Nobody else sees the button.
The application itself changes nothing: it records the request, and a root agent on the server
carries it out the way the [Upgrade](#upgrade) section does by hand.

**What the operator sets up, once.** All three are off after an install; each is the operator's
choice.

1. `AXR_UPDATE_CHANNEL` in `/etc/axiomrivet/app.env`, then `sudo axr up`. The project's channel
   is `https://axiomrivet.trium-tech.com/api/v1/releases/latest`; it answers with the latest
   published release (`site/README.md`). Unset, the status page says the check is off and no
   request leaves the server.
2. `AXR_UPGRADE_AGENT=on` in `/etc/axiomrivet/axiomrivet.conf`, then
   `sudo /opt/axiomrivet/app/deploy/install.sh`, which enables `axiomrivet-upgrade.timer`. Without
   it nothing carries out a request, and the screen says so after an hour.
3. The keys allowed to sign releases, in `/etc/axiomrivet/release-signers` (git's
   allowed-signers format, one line per key). The first install copies `deploy/release-signers`
   there; from then on the file is the operator's alone: no install or upgrade adds, restores or
   replaces a line. Without a key, every request is refused before anything changes. **To retire a
   key, delete its line**: an option such as `valid-before` is checked against the date written in
   the tag, which the signer chooses, so it does not stop a key that leaked.

**What happens after a press.** The screen shows the version the channel announces; the server
re-reads the channel when the button is pressed, so the browser cannot name another version. One
request is open at a time, and each request and each outcome is a row of the audit trail. Within a
minute `axiomrivet-upgrade.timer` runs `axr upgrade-agent`, which:

1. checks that the account that asked is still a deployment administrator, then fetches that tag
   only from the checkout's `origin`, into a reference of its own (`refs/axr-upgrade/`, never
   `refs/tags`), and refuses it unless it is an annotated tag object named `vX.Y.Z` in its own
   signed header, tagging a commit, carrying an SSH signature by a key of `release-signers`
   (`deploy/verify-release.sh`; OpenPGP and X.509 signatures are never accepted), whose commit
   comes after the running one (never a downgrade), on a checkout with no local change;
2. takes a backup (`axr backup`);
3. moves the checkout to the tag and builds its image; if the build fails, the checkout goes back
   and nothing else changed;
4. runs the new version's `install.sh` (migrations, units, the `axr` command), then
   `axr selftest`;
5. records `succeeded`, `failed` or `refused` with one line for the operator, shown on the screen;
   the full log is in `journalctl -u axiomrivet-upgrade`. A run stopped part way (the unit's
   two-hour limit, a reboot) is recorded as failed, with the step it was at, at the latest by the
   next run. `install.sh` run by hand refuses to start while an upgrade runs, and the reverse.

**What it does not do.** It never restores the database on its own: after a failed migration or
selftest the server stays on the new version, with the backup named on the screen, and the
operator follows [Backups and restore](#backups-and-restore) (restore needs a fresh install at the
backup's version). A request the agent never started is dropped after an hour, so a server
without the agent does not lock the button. The channel is a hint only: a compromised channel can
at most announce a version, which the agent refuses unless its tag carries a valid signature.

**Signing a release (maintainer).** The private key stays on the maintainer's machine:

```bash
ssh-keygen -t ed25519 -f ~/.ssh/axiomrivet-release -C axiomrivet-release
git config gpg.format ssh
git config user.signingkey ~/.ssh/axiomrivet-release.pub
git tag -s v1.10.0 -m "AxiomRivet 1.10.0"
git push origin v1.10.0
```

and its public key goes, once, into `deploy/release-signers` as
`axiomrivet-release namespaces="git" ssh-ed25519 AAAA...`. A tag made on GitHub's release page is
not signed with that key, and every server refuses it.

## Bug reports sent to the project

The bug button records a report in this server's database, read by the administrators of its
project, and nothing more. Where the operator sets `AXR_BUG_REPORT_URL` in
`/etc/axiomrivet/app.env` (the project's address is
`https://axiomrivet.trium-tech.com/api/v1/reports`), then `sudo axr up`, a project administrator
sees on the *Feedback* screen a button to send a report to the project, until the project has
received it:

1. the administrator reads the report and rewrites its action and comment, removing any name,
   address, number or passage of a document;
2. the server refuses before sending an e-mail address, an identifier, a control, invisible,
   bidirectional, private-use or tag character (read by code point, so none hides beyond U+FFFF),
   an empty comment, more than 200 characters of action or 2000 of comment: the receiving site's
   own rules (`site/src/reports.ts`). The database refuses the same, as a backstop;
3. the screen leaves only if it is one of the application's own route patterns
   (`/_app/projects/$projectId_/...`, never an id), and the version only if it is a release
   number, as the report recorded them;
4. the server records exactly what is about to leave, by whom and when (`bug_report_sent`), then
   sends it: five fields, the version, the screen, the reviewed action and comment, and the
   administrator's interface language. No project, no account, no document. The request carries
   the content type and the default headers of the server's HTTP client (no cookie, no key, no
   name of the deployment); the site sees the server's public address, which it uses for its rate
   limit and does not store with the report;
5. the server then records what the address answered (`bug_report_send_outcome`): received, with
   its receipt; refused; or unknown, when no answer was read and the project may hold the report.
   After a refusal or an unknown answer the report may be sent again, and each attempt stays
   recorded. Both tables are insert-only and in the audit trail; only the project's
   administrators read them.

The site keeps a report for 365 days, without the sender's IP address (`site/README.md`).
Unset, the button does not show and nothing leaves.

## Classification report sent to the project

What this server learned to classify (R131 to R134) stays in its database. Where the operator sets
`AXR_CLASSIFICATION_REPORT_URL` in `/etc/axiomrivet/app.env` (the project's address is
`https://axiomrivet.trium-tech.com/api/v1/classification-reports`), apart from the bug reports'
address, then `sudo axr up`, a deployment administrator can prepare a report on *Settings >
Classification*, read exactly what it holds, and choose to send it:

1. the report holds the counts of proposals and confirmations by kind, origin, prompt version and
   model name; the naming patterns in force; and the labels people gave to pieces confirmed as
   `other`, with their number of pieces. Every pattern and label is reduced to a public trade
   vocabulary shipped in the repository (`src/lib/intake/learning-report.ts`): any other word
   becomes `<word>`, any number `<n>`, and a pattern or label that keeps no word of the vocabulary
   is left out. A model name of an unexpected shape becomes `<model>`;
2. never a file name, a path, a passage, a confirmed example, a person, a project or anything of
   the tender file. The server checks the report again with the site's own rules before sending
   it (`site/src/learning.ts`, the same file);
3. the server records exactly what is about to leave, by whom and when
   (`classification_report_sent`), sends it, then records the answer
   (`classification_report_send_outcome`): received with its receipt, refused, or unknown. Both
   tables are insert-only and in the audit trail; only deployment administrators read them.

The site keeps a report for 365 days, without the sender's IP address. Unset, nothing is
prepared and nothing leaves. A pattern reaches other deployments only through an ordinary pull
request and a release, never from a report directly.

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
      `sudo dpkg-reconfigure -plow unattended-upgrades`. Docker images, Node.js, Lean, Qdrant and
      the Debian packages of the application's image are pinned: they change only with an upgrade
      of this repository.
- [ ] Backups copied off the server, encrypted at rest, and a restore tried once.
- [ ] Anchors pulled by another machine on a schedule, and its failures read.
- [ ] `sudo axr selftest` passes after each install or upgrade.
- [ ] The application container runs as `axiomrivet`'s uid, read-only, without capability, with
      its checks in bubblewrap (no network, an empty `/run`, per-run limits); never run it as root,
      privileged or with an added capability, and never give it the Docker socket. The checkout
      stays root's (`install.sh` restores it): never `chown` it to the service account.

## Verification

### The one-command install (R33, containers)

Demonstrated on 2026-12-05 with fabricated documents only, `LLM_PROVIDER=simulated`, on two
clean Docker servers run as containers in a cloud session (Ubuntu 26.04 userland, x86-64,
Docker 29.1.3 and compose 2.40.3 from Ubuntu, each with its own Docker daemon and image store,
`AXR_BUILD_CA` set for the session's TLS-inspecting proxy, Docker Hub images through the
`mirror.gcr.io` registry mirror). Their kernel has no AppArmor; the AppArmor profile was checked on
a separate virtual machine (last rows).

| Check | Result |
|---|---|
| One command | `install.sh --demo` ends with the application up, the demonstration project loaded and `axr pnpm status` reporting 9 of 9 parts healthy at their pinned versions (application, database, Auth, Storage, Qdrant, model, sandbox, engine, Lean). Durations printed by the install: 74 to 114 s when the application's image had to be rebuilt with the base layers already downloaded, 49 to 64 s on a second clean server with the image loaded or built from its cache, 13 to 14 s for a run that changes nothing. A cold build, base images and model downloaded, was not timed apart from the failed attempts that preceded the fixes |
| Second run | a snapshot taken before and after (containers with their ids and creation times, images, networks, volumes, configuration and secret files with their digests, modes and modification times, data directories, ownership of the checkout, listeners, counts of accounts, projects, documents and audit events) is identical |
| `sudo axr selftest` | all checks pass: HTTPS with a verified certificate; 3 listeners, all on `127.0.0.1` (8443, 8310, 8311); no container port outside the loopback; sign-up `422`; Auth settings, Auth admin and PostgREST not reachable through HTTPS; Qdrant publishes no port, does not answer on the application's network address, refuses a request without its key (`401`) and answers with it; 0 secret in the client bundle; the application runs as uid 999, without capability, not privileged, root read-only, without the Docker socket; sandbox, engine and Lean tests 42 of 42 inside the application container; local OCR; status 9 of 9 |
| Tampered artefact | one hexadecimal digit of a model file's pinned checksum changed in the Dockerfile: the build stops (`digest mismatch`), `install.sh` exits 1 and no container is started. The same test on a compose image digest stopped too, but on a registry rate limit (`429`) before the digest was compared: inconclusive |
| Backup and restore | `axr backup` on server A, restored on a fresh install on server B: same head of the audit chain (event 19, same hash), identical `axr audit-export` output, `axr audit-verify` with A's anchors passes. Restore first refused B's fresh database because its migrations write 3 audit events without an actor; the guard now counts only accounts and events with an actor |
| Drawing OCR | found while testing the image: the production build never held the zone renderer, so a server (and `pnpm start`) read no drawing, and the earlier layout never installed Tesseract. Both fixed; inside the container a fabricated drawing zone is rendered and read (`CTA 01`), and the renderer sits beside the server module that starts it (two selftest checks) |
| Browser | the demonstration account signs in over HTTPS through a forwarded port, enrols its second factor and sees the demonstration project; one origin only; the "research preview" label shown |

AppArmor: on a virtual machine (QEMU, Ubuntu 26.04 cloud image, x86-64, AppArmor enabled with
`apparmor_restrict_unprivileged_userns=1`, Docker 29.1.3), bubblewrap inside the application
container is refused under Docker's default profile and works under `axiomrivet-app`
(`deploy/security/README.md`). Then the whole install with the demonstration project on that
machine, the image built at an earlier commit of this branch (before the drawing OCR fix) and
loaded into it: `install.sh --demo` exits 0 after 1545 s under software emulation (no hardware
acceleration), the status reports 9 of 9 parts healthy (Lean proves the probe in bubblewrap under
the profile), and every selftest check passes except the engine and Lean tests, whose Lean tests
exceed vitest's 30 s limit under emulation (about 1.3 s each natively). Run again with a 15-minute
limit, sandbox, engine and Lean tests pass 42 of 42 under the profile, the slowest in 101 s.

Not demonstrated for R33: Docker Desktop on macOS, the upgrade of a server installed with the
earlier layout below (rehearsed on test servers only), the shared VPS itself, a cold install timed
end to end, and a compose image digest mismatch caught by Docker.

### The earlier layout (R1, systemd units)

The checks below were made on the earlier layout (application and Qdrant as systemd units on the
host, before R33); they are kept as its record.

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
