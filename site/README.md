# The public site

`site/` is the project's public site, served by a Cloudflare Worker at
`https://axiomrivet.trium-tech.com`. It is not the application: AxiomRivet itself never runs on
Cloudflare, each deployer runs it on a server they control (`docs/DEPLOY.md`). The maintainer
decided on 2026-12-11 that the site runs on Cloudflare Workers.

The site does five things: it explains the tool, documents it, tells servers which release is
the latest, receives the reports servers send, which only the maintainer reads, and receives the
quote requests people leave for installation and support.

| Path | What |
| --- | --- |
| `/`, `/en/` | The landing page, French and English (`src/content.ts`, `src/page.ts`, `public/styles.css`): a very light grey page whose scenes draw the application's simple interface in HTML and play a task when they come into view (`src/scenes.ts`, with the application's own labels, on an invented project), and renders of equipment (`public/art/`, modelled and rendered with Blender by `art/objects.py`, see its header), whose fan turns in the hero and which follow the pointer and the scroll a little and appear as they come into view. One small script of the site's own (`public/site.js`) only starts the scenes and moves the equipment; without it they play at once (`public/noscript.css`), and under `prefers-reduced-motion` the finished screens show without motion. No cookie, no analytics, nothing loaded from another site. No measured figure: every number on the page is a property of the code. |
| `/docs/`, `/en/docs/` | The documentation: what the tool does and how to use and administer it (`src/docs-content.ts`, `src/docs.ts`), added at the maintainer's request on 2026-12-13. |
| `/docs/api/`, `/en/docs/api/` | The API page (`src/api-content.ts`, `src/api-page.ts`): what the API is, how to turn it on, its limits, then a reference **generated from `api-client/openapi.json`** at build time, every operation with its parameters, body and answer fields. French summaries of the operations and errors are written by hand, keyed by operationId and status; a test fails when the document gains an operation or an error without its French line. |
| `/docs/openapi.json` | The OpenAPI document of the commit the site was deployed from, for a reader or a model to download. |
| `/media/*` | From the R2 bucket `axiomrivet-site-media` (binaries stay out of git): the presentation video and its poster, two screenshots of the application on its demonstration project (`app-today-fr.webp`, `app-comments-fr.webp`, taken from `pnpm demo:load` with the simulated model) and the Geist font (`geist.woff2`, SIL Open Font License, from `@fontsource-variable/geist`). Byte ranges are served. |
| `GET /api/v1/releases/latest` | The update channel: the latest published release of the public repository, read from GitHub and cached 15 minutes. |
| `POST /api/v1/reports` | Bug reports a server sends after its administrator reviewed them; stored in the D1 database `axiomrivet-reports`. |
| `/admin/` | The maintainer's reading screen (`src/admin.ts`): the bug reports, the classification reports and the quote requests received, behind Cloudflare Access. Answers 404 while Access is not configured. |
| `POST /api/v1/classification-reports` | Anonymised classification reports (R136) a server sends after its administrator read them; same database, table `learning_report`. |
| `/devis/`, `/en/quote/` | The quote request form for installation, configuration, training or a pilot project (`src/quote.ts`, `src/quote-page.ts`, `src/quote-content.ts`), added at the maintainer's request on 2026-12-19. Open only once the legal notice is configured (below); until then the page says so and the landing page shows no services section. |
| `/mentions-legales/`, `/en/legal/` | The legal notice and the privacy notice: publisher (from Worker secrets), host, and how the data the site receives is handled. Linked from every page's footer. |

Paths written without their final slash (`/docs`, `/api`, `/en/docs/api`) are redirected.

The documentation and API pages describe the code of the commit the site is deployed from.
Deploy the site again after a change to the API (`pnpm api:client` rewrites `api-client/`), so
that the reference follows; the version note at the top of each page says which release carries
what, and is updated with each release.

## The update channel is a hint, never a trust anchor

`/api/v1/releases/latest` answers:

```json
{ "schema": 1, "version": "1.9.0", "tag": "v1.9.0", "published_at": "…", "notes_url": "…", "repository": "https://github.com/Trium-Tech-LAB/AxiomRivet.git" }
```

`published_at` is null when GitHub's API refused and the release page answered. A server uses it only to show its administrator that a version exists. The site sends no code to
any server. Before an upgrade runs, the server fetches the tag from the repository itself and
verifies its signature against the release keys of the version already installed; a tag that is
not signed by one of those keys is refused. Whoever controls this site, or the Cloudflare
account, can at most announce a version that servers then refuse.

The request carries nothing about the server: no identifier, no account, no count.

## Bug reports

A report reaches the site only after the server's administrator read it and chose to send it.
The body is JSON with exactly these fields (anything else is refused):

| Field | Rule |
| --- | --- |
| `app_version` | A version number, `1.9.0` |
| `screen` | The route pattern of the screen, `/_authed/projects/$projectId/remarks`; a path holding an id or a segment of digits is refused |
| `action` | Optional, at most 200 characters, no id and no e-mail address |
| `comment` | The reviewed comment, 1 to 2,000 characters, no e-mail address and no id |
| `locale` | Optional, `fr` or `en` |

Answers: `201 {"id": "…"}`, `400 {"error": "invalid", "field": "…"}`, `413` above 8 KiB, `415`
without `content-type: application/json`, `429` past five reports a minute from one address or
500 a day in all (a sender rotating addresses can use up the day's cap and delay genuine reports until the next UTC day: the accepted price of storing no address). The sender's IP address is used by the rate limit only and is never stored.
Reports older than twelve months are deleted each night (`triggers.crons`).

## Classification reports

What a server learned to classify (R136), sent only by its administrator's action. The body is
checked by `src/learning.ts`, a byte-for-byte copy of the application's
`src/lib/intake/learning-report.ts` (a test of the application holds them together): `schema` 1,
`app_version`, the counts of proposals and confirmations by kind, origin, prompt version and model
name, the naming patterns in force and the labels of `other`, every pattern and label made only
of words of the public trade vocabulary, `<word>` and `<n>`. Any other word, any extra field or
any free model name is refused (`400`). Answers and limits are those of bug reports, with 64 KiB
per body and 100 reports a day in all; reports older than twelve months are deleted each night.
Deploying this endpoint needs the migration `0002_learning_report.sql` (`pnpm db:migrate`).

## The maintainer's reading screen

`/admin/` lists the bug reports received, newest first, by status (`new`, `read`,
`issue_opened`, `dismissed`), and moves a report from one status to another; `/admin/classification/`
shows each classification report as tables. Nothing else is written: a report is never edited or
deleted by hand, the nightly purge deletes it after twelve months.

Access rests on Cloudflare Access, then on the Worker's own check:

- An Access application of the account's Zero Trust team covers `axiomrivet.trium-tech.com/admin`
  (path `admin*`). Its policy names who may enter; the person signs in at the edge (a code sent to
  their e-mail, or the team's identity provider) before any request reaches the Worker.
- The Worker verifies the token Access adds to each request (`Cf-Access-Jwt-Assertion`,
  `src/access.ts`): an RS256 signature by one of the team's keys
  (`https://<team>.cloudflareaccess.com/cdn-cgi/access/certs`, cached an hour, fetched again for
  an unknown key id), the issuer, the application's audience tag, the expiry. A request without a
  valid token gets `403` and nothing else, so a request that reaches the Worker around Access
  (an application removed or narrowed by mistake) shows nothing.
- The team domain and the audience tag are the variables `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD`
  of `wrangler.jsonc` (neither is a secret). While either is missing or malformed, every
  `/admin` path answers `404`.
- Signing out is Access's own page, `/cdn-cgi/access/logout`. Access keeps the sign-ins in the
  team's logs.
- Every `POST` must also carry the site's own `Origin`; the admin pages send `Referrer-Policy:
  same-origin` so that the browser does, and a content security policy that lets forms post to
  the site only. They are never cached (`no-store`) nor indexed (`X-Robots-Tag`).
- Reports are text written on other servers: every value is escaped, none becomes a link, and
  the pages run no script.

To set it up once (maintainer): in Zero Trust, *Access → Applications → Add an application →
Self-hosted*, domain `axiomrivet.trium-tech.com`, path `admin*`, a policy *Allow* naming the
maintainer's e-mail; copy its *Application Audience (AUD) tag* into `ACCESS_AUD`, then deploy.

Without the screen, the same rows are read with:

```bash
pnpm wrangler d1 execute axiomrivet-reports --remote \
  --command "SELECT received_at, app_version, screen, action, comment FROM report WHERE status = 'new' ORDER BY received_at"
```

A report is never copied into an issue or a commit as it is (CLAUDE.md, "Continuous improvement").

## Develop

```bash
cd site
pnpm install
pnpm wrangler d1 migrations apply axiomrivet-reports --local
pnpm dev            # http://localhost:8787 (/admin/ needs an Access token: see test/admin.test.ts)
pnpm check && pnpm test
```

`pnpm wrangler r2 object put axiomrivet-site-media/presentation-fr.mp4 --file … --local` puts a
video in the local bucket.

## Deploy (maintainer)

With an API token in `CLOUDFLARE_API_TOKEN` holding *Workers Scripts: Edit*, *D1: Edit* and
*Workers R2 Storage: Edit* on the account, and *DNS: Edit* and *Workers Routes: Edit* on the zone
`trium-tech.com`:

```bash
cd site
pnpm wrangler d1 create axiomrivet-reports --jurisdiction eu # once; put its id in wrangler.jsonc
pnpm wrangler r2 bucket create axiomrivet-site-media          # once
pnpm wrangler r2 object put axiomrivet-site-media/presentation-fr.mp4 --file presentation-fr.mp4 --remote
pnpm wrangler r2 object put axiomrivet-site-media/presentation-fr.jpg --file presentation-fr.jpg --remote
pnpm db:migrate
pnpm deploy
```

The reading screen also needs its Access application and `ACCESS_AUD` (above).

The custom domain of `wrangler.jsonc` creates the DNS record of `axiomrivet.trium-tech.com`; an
existing A or CNAME record of that name has to be deleted first.

## Quote requests

A plain HTML form posted to its own page, without the site's script, a cookie or a third-party
captcha. A robot is caught by a hidden field it fills (`axr_leave_empty`, a name no autofill profile
holds), by a form posted less than three seconds after the page was first served, by the rate limit
(five posts a minute from one address, the sender's address never written) and by a cap of 100
requests a UTC day in all; a robot is answered with the thank-you page and nothing is stored. A
refused field, the rate limit or the cap brings the form back with what was typed; the time the
form was first served travels with it, so that a quick correction is not taken for a robot, and a
form served more than a day earlier is given back to be sent again at once, never dropped. The body may reach 64 KiB, enough for every field at its limit once percent-encoded. Every post must
come from the site's own origin; the page's CSP allows its form to post to the site itself and its
referrer policy is `same-origin` so that the browser sends that origin.

The time field is not signed: a sender who posts slowly enough can use up the day's cap and delay
genuine requests until the next UTC day, as with bug reports. That is the accepted price of storing
no address and loading no captcha. The cap's message says so and gives the publisher's contact, and
`/admin/quotes/` deletes a whole list at once, which frees the cap.

A request (name, company, work e-mail, optional phone, needs, trades, team size, server, message,
consent) is stored in the table `quote_request` of the D1 database and read by the maintainer on
`/admin/quotes/`, where it moves between `new`, `contacted`, `closed` and `dismissed`, or is deleted
for good, after a confirmation, when the person asks. Requests older than twelve months are deleted each night. Deploying
it needs the migration `0003_quote_request.sql` (`pnpm db:migrate`).

The form and the services section stay closed until the publisher's legal notice is set, as Worker
secrets so that it never enters the repository and survives each deploy:

```bash
pnpm wrangler secret put LEGAL_PUBLISHER     # name and legal form
pnpm wrangler secret put LEGAL_REGISTRATION  # e.g. RCS city and number, or SIREN
pnpm wrangler secret put LEGAL_ADDRESS
pnpm wrangler secret put LEGAL_DIRECTOR      # publication director
pnpm wrangler secret put LEGAL_CONTACT       # where people exercise their rights
```

A stored request also sends one e-mail to the publisher (`notifyQuote` in `src/quote.ts`), at most
one an hour: a request claims the hour in one statement on the one-row table `quote_mail`, the
ones that follow within that hour stay quiet and the next e-mail counts them, and a failed sending
gives the hour back. The e-mail holds nothing of the request (no name, company, address
or message, and no reply-to): it gives the number of requests waiting and the link to
`/admin/quotes/`. So the form cannot carry a stranger's text into the publisher's mailbox under the
site's own sender, and a request deleted from the database leaves no copy in a mailbox. A failed
sending never loses the request.

It goes through Cloudflare Email Sending and the `send_email` binding `QUOTE_MAIL` of
`wrangler.jsonc`, which can reach only its `destination_address`; the sender, the recipient and the
e-mail's language are the vars `QUOTE_MAIL_FROM`, `QUOTE_MAIL_TO` and `QUOTE_MAIL_LOCALE`. Setting it
up, once, in the Cloudflare dashboard (Compute > Email Service):

1. Email Sending > Onboard Domain: the site's own subdomain, `axiomrivet.trium-tech.com`. Its
   records go only on `cf-bounce.axiomrivet.trium-tech.com` and `_dmarc.axiomrivet.trium-tech.com`.
   Never turn on Email Routing for `trium-tech.com` itself: it would take over the MX records of the
   mailbox that receives the company's mail.
2. Destination addresses: add `QUOTE_MAIL_TO` and click the verification link it receives. A
   verified address is reached free of charge on any Workers plan.

Without the binding, or with `QUOTE_MAIL_TO` empty, no e-mail is sent and the screen alone shows
the requests.

E-mail addresses on the legal notice, the cap's message and `/admin/quotes/` sit between
`<!--email_off-->` comments, so that Cloudflare's address obfuscation leaves them readable without
the script it would need, which the CSP refuses.

The services section promises no result: support covers installing and using the tool, never the
technical validity of a customer's documents.

