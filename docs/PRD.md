# PRD v0 — response assistant for client review comments

## Problem

On an industrial project, the client returns its remarks on the execution design as an Excel
review sheet and annotated PDFs. On the contractor's side, the person in charge must, for each
comment, find the applicable requirement in the technical specification, judge whether the remark
is justified, spot the requests that fall outside the contract, then write a reply. It is slow and
repetitive, and an out-of-scope request that goes unnoticed is extra work that is never claimed.

## User

One person: the HVAC project manager or design lead who replies to the client. No checker, no
approver, no management view in v0.

From v2, an organisation that adopts this open-source tool deploys it on its own server for its
people: project leads, contributors, approvers and readers (section "Fewer roles" of
[ROADMAP.md](ROADMAP.md), amending [PLAN-v2.md](PLAN-v2.md) step 24), each with their own account. One deployment serves one organisation; multi-tenancy is not built.
Hosting, directory, LLM provider and which documents go on the server are that organisation's
choices, explained in `docs/DEPLOY.md` (step 29).

## Glossary

The domain is French construction practice. Use the English term in code and documentation.

| English term (identifier) | French term | Meaning |
|---|---|---|
| specification (`specification`) | CCTP | Technical specification of a work package: one piece of the contract baseline, not the whole of it |
| review sheet (`review_sheet`) | tableau de visa | Spreadsheet of the client's comments on submitted documents |
| review cycle | cycle de visa | One round of submission, comments and replies |
| BCF topic (`bcf`) | sujet BCF | An issue raised on a BIM model, exchanged as a BCF archive |
| work package | lot | Contractual subdivision of the works |
| contract baseline (`contract_baseline`) | base marché | The signed set of pieces the works were contracted on; its composition differs on every project (v3, proposed) |
| contract piece (`contract_piece`) | pièce du marché | One document of the contract baseline: CCTP, CCAP, DPGF, drawings, schedule, or any other piece the contract lists (v3, proposed) |
| change order (`change_order`) | fiche modificative (FM) | A later document that amends the contract baseline once accepted (v3, proposed) |
| interface (`interface_item`) | interface entre lots | Something one work package needs from, or delivers to, another (v3, proposed) |
| steering | pilotage | Following documents to produce, remarks, deadlines, change orders and interfaces per work package (v3, proposed) |
| as-built file | DOE (dossier des ouvrages exécutés) | The documents handed over at the end of the works, in their latest validated revision (v3, proposed) |
| document register (`document_register`) | liste des documents | The documents a work package must produce, each with its planned date and status (v3, proposed) |
| tender file (`tender`) | dossier d'offre, dossier de chiffrage | The file the offer was priced from, imported apart from the contract baseline and never a contract source (1.8) |
| pricing study (`pricing_study`) | étude de prix, déboursé | The contractor's own priced breakdown of the works; its amounts are never read into a field (1.8) |
| take-off (`takeoff`) | métré | Quantities measured by the contractor for its offer (1.8) |
| supplier quote (`supplier_quote`) | devis fournisseur | A supplier's or a subcontractor's (`subcontractor_quote`) offer for equipment or works (1.8) |
| offer assumption (`offer_assumption`) | hypothèse de l'offre | What the offer assumed, excluded, reserved, or proposed as a variant or an option (1.8) |
| handover sheet | fiche de transfert | Per work package, what the works must know of the offer: counts and lists, no score (1.8) |
| question to the project manager | fiche question, demande de précision | A question the contractor asks the project manager, exported and never sent by the tool (1.9) |
| reviewer (`reviewer`) | émetteur du visa ou de l'avis | Who returned a file on an index: project manager, technical inspector (*contrôleur technique*), architect, fire safety system coordinator (1.9) |
| long-lead supply | approvisionnement à délai long | Equipment made to order, followed by three dates and no amount (1.9) |
| approval request form | fiche de demande d'agrément | The project manager's form for proposing an equipment, filled from lines a person validated (1.9) |
| transmittal slip | bordereau d'envoi | The list of documents and indices of one sending (1.9) |
| snag (`snag`) | réserve | A defect the project manager lists at the handover, to clear by a date (1.9) |
| control points list | liste de points (GTB) | The points of the building management system, set against the equipment list by tag only (1.9) |
| technical merit (`technical_merit`) | bien-fondé technique | Whether the comment is technically justified |
| contract status (`contract_status`) | statut contractuel | Whether the request is inside the contract |
| assessment (`assessment`) | qualification | The two axes, citations and proposed reply for one comment |
| reconciliation | rapprochement | Entries in the source counted against comments extracted |

## Inputs

| Input | Accepted in v0 | Refused in v0, with an explicit message |
|---|---|---|
| Specification of the work package | PDF with native text, or Word `.docx` | Scanned PDF without a text layer, legacy `.doc` |
| Review sheet | `.xlsx`, one row per comment, columns mapped by the user at import | Legacy `.xls`, merged cells on the comment column |
| Annotated document | PDF with native annotations (text, note, commented highlight) | Annotations flattened into the page image |
| BCF topics | BCF 2.1 archive (`.bcfzip` or `.bcf`), one topic per comment | Other BCF versions, with a message asking for a 2.1 export |

The IFC model a BCF topic points to is not read: the model file name and the element identifiers
are stored as plain references.

Source documents are in French in v0 (see "Language" in `CLAUDE.md`).

## Output

An `.xlsx` file: one row per comment, with the original comment, its location (sheet/cell,
page, or BCF topic), the cited specification reference (article, page when the source has pages, passage), the
two assessments, the
proposed reply, and the human validation status. Rows that are not validated are marked as such
in the export. Headers and labels use the interface locale active at export time.

## Journey

1. **Create a project** and import the specification. The tool splits it into fragments (section,
   page, text).
2. **Import the comments** (xlsx, annotated PDF or BCF archive). The tool displays the reconciliation: N
   entries in the source, N comments extracted, list of unreadable items.
3. **Run the assessment.** For each comment, the tool searches the relevant fragments and
   proposes: technical merit, contract status, cited references, reply.
4. **Review.** A three-zone screen: list of comments, source displayed with the cited passage
   highlighted, editable proposal. The user validates, corrects or rejects each row. A PDF source
   is shown at the right page; a `.docx` source is shown as the fragment text under its section
   path, not in its original layout.
5. **Export** the response sheet.

The interface is available in English and French, switchable at any time (see `CLAUDE.md`).

## Assessment

Two independent fields, plus a computed combined display. Values are stored as the identifiers
below; their labels are localized.

| Field | Values |
|---|---|
| `technical_merit` | `justified`, `partially_justified`, `unjustified`, `undetermined` |
| `contract_status` | `in_scope`, `potentially_out_of_scope`, `disputed`, `undetermined` |

`undetermined` is a normal, expected answer when the sources are not enough. A proposal without a
valid citation is forced to `undetermined` on both axes.

The tool estimates no cost or schedule impact and never states that extra work is owed: it flags
`potentially_out_of_scope` and the user decides.

## Minimal data model

- `project` — name, owner.
- `document` — project, type (`specification`, `review_sheet`, `annotated_pdf`, `bcf`), file name,
  SHA-256 digest, storage path, import date.
- `fragment` — document, section path, page (null for a `.docx` source, which has no stable
  pages), text, full-text vector.
- `comment` — project, source document, anchor (sheet + cell, page + coordinates, or BCF topic
  identifier), original text, optional parent comment (sub-requests). For a BCF topic: status and
  type as read, optional snapshot image, and the model file name and element identifiers it
  points to, unresolved.
- `assessment` — comment, the two axes, cited fragments with the exact passage, proposed reply,
  origin (`llm` or `human`), model and prompt version if `llm`, status (`proposed`, `validated`,
  `rejected`), author, date. **Insert-only**: the most recent row is authoritative.

Row-level security is enabled on every table: a user only sees their own projects.

## Out of scope

Everything in the exclusion list of `CLAUDE.md`. In particular: no calculation check (flow rates,
velocities, pressure drops), no drawing reading, no impact analysis, nothing sent to the client.
These topics are in the reference report and will only be reopened after the stop criterion below.

**Required in the next version (maintainer decision).** v0 builds none of them. Each one shows
and flags; none attests anything (invariant 1), and the human decides.

1. **Reading the drawings, OCR included.** A trial on real annotated drawings left most comments
   without support: callouts are a few words whose meaning lies in the drawing they point at, the
   drawing labels are vector graphics rather than text, and the comment text alone cannot be
   matched to the specification. The next version must read the drawing around each annotation
   before assessing it.
2. **Tracking whether a remark is addressed at the next revision.** Built on direct signals:
   - the thread of a remark across returns: a remark raised again in the next return is the
     clearest sign it was not addressed (9 of 55 remarks on a real sample);
   - the contractor's written reply to each remark (reply sheet), imported as a source: without
     it, a remark refused with a justification cannot be told from a forgotten one;
   - the review code of each return (for example code 2 or 3), followed from revision to revision.

   Comparing the zone a remark points at between revision N and N+1 (page renders, or the objects
   placed on the drawing) is supporting evidence only, shown to the reviewer side by side. On the
   same sample it located change about twice as often as at random points, but it did not tell an
   addressed remark from one raised again: a zone changes when the fix does not satisfy the
   client, and stays unchanged when the remark is answered in writing or fixed elsewhere. The
   output is evidence for the reviewer, never a statement that the remark is closed. Measuring it
   needs a reference set where a practitioner marks each remark as addressed or not.
3. **Identifying equipment and its characteristics, and flagging gaps with the contract.**
   Read the equipment and its characteristics in datasheets, technical notes and drawings, and
   flag where they differ from a requirement of the contract documents, citing both sides. No
   calculation check (flow rates, pressure drops), which stays out of scope. Feasibility on the
   same sample: no equipment tag is readable in the text layer of the drawings, so identifying
   equipment on drawings goes through OCR. Rectangle annotations carrying tag-like codes were
   found on some returns only, apparently added by the client's review tool: not a source to rely
   on. The tags of datasheets and notes are almost never written in the contract documents, so
   pairing an item with its requirement needs reading for meaning, not tag matching. Part of the
   contract documents that describe equipment is in English, which v0 does not read. Accuracy
   must be measured with a practitioner before anything is shown.

## Stop criterion

Measured on a real, closed project supplied by a partner, with a reference set annotated by a
practitioner (`evals/`). The thresholds below are **proposals to confirm with the partner before
the measurement**, not established references.

| Measure | Proposed threshold |
|---|---|
| Comments extracted / actual comments | ≥ 95 %, and every miss is reported by the reconciliation |
| Comments whose proposed specification reference is the right one | ≥ 80 % |
| Citations displayed as valid that are wrong | 0 |
| Processing time of one review cycle, according to the user | halved |

If the thresholds are not met after step 9 of the plan: stop or change angle, do not add features.

## Assumptions to lift before or during development

- **Corpus**: a partner supplies a closed project under a non-disclosure agreement. Without it,
  the code of steps 1 to 8 can be written on fabricated documents, but step 9 (measurement) is
  blocked and quality on real documents stays unknown.
- **LLM provider**: does the partner allow excerpts to be sent to an external API, and under which
  conditions (region, retention)? Otherwise, plan for a local model and re-evaluate quality.
- **Real format of review sheets**: is column mapping enough, or are real sheets too heterogeneous?
- **Share of scanned documents**: if it is high, the lack of OCR invalidates the measurement.
- **BIM inputs**: BCF 2.1 import is in v0 on the maintainer's decision, but nothing shows yet that
  French HVAC reviews arrive as BCF topics: measure how often it is used. The next candidate,
  only after the stop criterion, is the lookup of the IFC element a topic points to, properties
  only, knowing that MEP properties are often missing or wrong in Revit exports. Checking model
  properties against requirements (IDS) returns pass or fail, which invariant 1 forbids; a 3D
  viewer is not planned.
- **Languages**: only French source documents are handled in v0. Supporting documents in another
  language means a per-project full-text configuration and a second evaluation; not before the
  stop criterion.

## v3 — contract baseline and project steering (proposed, not approved)

On 2026-12-04 the maintainer corrected two assumptions of this document. This section records the
correction and the requirements it leads to; [PLAN-v3.md](PLAN-v3.md) outlines the steps. Nothing
here is built until the maintainer approves v3 and `CLAUDE.md` names it.

### The two corrections

1. **The contract reference is the contract baseline, not the CCTP.** The baseline is the set of
   pieces the works were signed on. Its composition differs on every project: a CCTP, a CCAP, a
   DPGF, drawings, a schedule, technical notes, any mix of them, sometimes no CCTP at all. Change
   orders arrive afterwards and amend it once accepted.
2. **The tool is also a steering aid.** Beyond proposing replies, it helps follow the work:
   the status of each remark and its deadline, indicators per work package, alerts, and the
   interfaces between work packages.

### What this changes in the sections above

| Section | v0 statement | v3 reading |
|---|---|---|
| Problem, Journey step 1 | "find the applicable requirement in the technical specification", "import the specification" | Find it in the contract baseline as amended by accepted change orders; import every piece of it |
| Inputs | One specification per work package, PDF or `.docx` | Any text-bearing piece of the baseline, each with its kind; a DPGF as a spreadsheet |
| Assessment, `contract_status` | Judged against the specification | Judged against the baseline in force, each citation naming its piece and, if any, its change order |
| Out of scope, "no impact analysis" | Nothing tracked after the reply | Out-of-scope flags are followed up to a change order or a decision; still no cost estimate |
| Minimal data model | `document` typed `specification` | Pieces carry a kind and work packages; change orders are their own entity |
| Model prompts, home screen | "the CCTP of the work package" | "the contract documents", the piece kind shown in each citation |

The code matches the v0 reading: a project may already hold several documents typed
`specification` and search spans all of them, but nothing records
which piece a document is, which work package it belongs to, when it was signed, or what amended
it.

### Requirements

**Contract baseline**

- A project has work packages (code, name). Pieces, remarks, deliverables, change orders and
  interfaces belong to one or several of them; a piece common to all (a CCAP) belongs to none.
- A piece has a kind from a short list (`cctp`, `ccap`, `dpgf`, `drawing`, `schedule`,
  `technical_note`, `meeting_minutes`, `document_list`, `other` with a label) and belongs to the
  baseline from an effective date, recorded beside its date of entry. No kind is required: a project without a CCTP works.
- Text-bearing pieces are split into fragments and citable as the CCTP is today. A DPGF is
  imported row by row (designation, unit, quantity, mapped by the user); its prices are not read.
  Drawings of the baseline are listed, not read (`CLAUDE.md`).
- When the contract states an order of precedence between pieces, a human records it, with its
  citation. The tool shows it beside citations of two pieces that differ; it never decides which
  piece prevails.

**Change orders**

- A change order is imported as a piece of kind `change_order`, with its number, work packages
  and a status recorded by humans as inserted rows: `draft`, `submitted`, `accepted`, `refused`,
  `withdrawn`. Only an accepted change order, with its effective date, amends the baseline. It
  carries no amount.
- What was contractual at a date can be read: the baseline is bitemporal (effective date and
  date of entry), so "in force at X, as recorded at T" is answerable. Only the baseline and the
  requirements amended through it carry the effective date; everything else keeps the date of
  entry only. A change order entered after its effective date lists the decisions already made on
  the earlier baseline; nothing is rewritten. Citations name the piece and the change order they
  rely on.
- A requirement amended by a change order gets a new version whose cause is the change order and
  whose citation is in the change order; the checks that used the earlier version turn
  `to_revalidate` (step 25 of v2). A reading correction and a contractual amendment stay
  distinguishable.
- A remark flagged `potentially_out_of_scope` can be linked by a human to the change order it led
  to. Steering lists the flags with no change order, with one pending, accepted or refused.

**Steering**

- A document register per work package: the documents to produce, each with a planned date,
  linked to its submissions by document code. Its status is derived and shown with its reason:
  `to_do`, `in_progress`, `validated` (the client's review code, mapped per project by a human,
  says accepted), and `late` when the planned date has passed. A human may record a status with a
  reason. This is the first indicator of the steering view.
- The documents to do are ranked so that the most important are planned first: pinned by a human,
  then the documents and interfaces waiting on it, then latest submission date (needed-by date
  minus the client's review delay and a resubmission margin), then open remarks on its latest
  revision. A deterministic sort, each row showing the criterion that placed it; never a score,
  never ranked by the model.
- Per remark: work package, assignee (a project member), due date (from a mapped column of the
  review sheet, or a delay from the return date entered by a human; the project chooses its
  default, any item can have its own date, the source is shown), and a follow-up status
  recorded by a human as inserted rows (`open`, `answered`, `closed`, `reopened`), shown beside
  the tool's signals of v1 (`raised_again`, `replied`...). The tool never sets a status.
- Per work package: deterministic counts, each opening the list it counts (rule of step 26 of
  v2): documents to do, in progress, validated and late first, then open remarks, overdue, due soon, raised again, out-of-scope flags without change order,
  change orders by status, checks to revalidate, interfaces open and overdue.
- Alerts: a list in the application, computed when read, each alert opening its item; a daily
  e-mail digest of counts and links (see below). No push.
- No score, no percentage of anything called compliance, no aggregate verdict (invariant 1).

**Interfaces between work packages**

- An interface register: subject, the work packages on each side, who provides what, location
  or object, due date, human-recorded status (`to_agree`, `agreed`, `done`, `disputed`), linked
  remarks and change orders, and citations into the pieces of each side.
- The model may propose interface items from fragments that mention another work package, one
  bounded call per fragment, citation checked, a human validates each one (pattern of step 20 of
  v2).
- From validated items only, the tool flags an item no piece assigns to a work package, or one
  that pieces of two work packages both assign, citing both sides.

**Calibration from the project's history**

- Durations that feed due dates and the ranking (the client's review delay, the time to reply
  to a return, the number of review cycles before validation, and the others listed in
  [PLAN-v3.md](PLAN-v3.md), decision D8) are recalculated from what the project actually
  recorded, per work package and document kind: a deterministic statistic, never a model.
- Each value shows its basis ("median of 6 reviews, work package X") and its date. Below a
  minimum number of observations, the value entered or set by the CCAP applies. A human can
  always override it. A due date already communicated never changes silently: a recalibrated
  date is proposed beside it, and a human accepts it.

**Search and questions**

- A search screen without model over every indexed piece, filtered by phase (`contract`,
  `change_order`, `execution`, `review`, `site_meeting`), work package, piece kind and date; each
  hit gives the passage and its page.
- Execution documents, review returns and site meeting minutes are indexed with their phase.
  Only `contract` and `change_order` fragments may be cited as what was signed.
- A question-and-answer assistant: the server searches, then makes one bounded call to the model,
  without agent or tool. Every sentence cites an exact, server-checked passage, shown with its
  phase, piece, revision and date; a sentence without a valid citation is removed, and the
  answer is "not found" when nothing remains. Differing sources are shown side by side with the
  order of precedence. No verdict. It respects project and work-package rights and the reading at
  a date. It is measured on a bench of questions before it is trusted: no wrong citation shown as
  valid, "not found" when the answer is in no piece.
- Its limits are stated to the user: no calculation, drawings read only around annotations, at
  most 8 passages per question, and the passages sent leave the machine for the configured model
  provider.

**First public release** (accepted by the maintainer on 2026-12-04)

- Replies written into the project manager's own review sheet when one is imposed: its template
  is imported and its reply columns mapped once per project; the tool fills a copy and leaves
  every other cell as it was. Without a template, the current export.
- Anyone must be able to use it: the words of a site on every screen, a guided first project,
  and a test with two or three people who work on sites and do not write software.
- Installation in one command, Rust, Lean, Qdrant, Supabase and the embedding model included at
  pinned versions, with a fabricated demonstration project to evaluate the tool without any
  client document.
- Minimal e-mails through the operator's SMTP server: invitation, password reset, a daily digest
  of counts and links that carries no document content.
- Licence Apache-2.0 for the whole repository (maintainer, 2026-12-04), with CONTRIBUTING and
  SECURITY files.

**External design office** (maintainer, 2026-12-04)

- The tool commissions an external design office, follows its work and exchanges with it: an
  order with a frozen package of input pieces, its documents tracked in the document register,
  questions and answers recorded.
- Its accounts belong to its own party and read only their scope: the pieces of their work
  packages, their documents and the client's returns on them, their orders, questions and
  checks. Never the contract status of remarks, the replies to the client, derogations, the
  steering view, the audit trail, another party or another work package.
- It reads only the technical pieces of its work packages, and never sends anything to the
  client: everything goes through the contractor after checking. Its price stays outside the
  tool.
- Its calculation notes (PDF, `.xlsx`, `.docx`; DWG only through a PDF export) and the
  contractor's own are checked the same way: an inventory of the calculations each note states,
  values cited from the note and validated by a human of the contractor, then the rule engine
  and Lean where a rule applies; a calculation no rule covers is marked "not checked by the
  engine" and reviewed by a human. This proves that the stated values meet the validated
  requirements, not that the design office's method is right. Coverage grows kind by kind, each
  rule validated by a practitioner ([PLAN-v3.md](PLAN-v3.md), step 61).

**Moved into the plan** (maintainer, 2026-12-04): pieces in English; a datasheet compared with
the contract before it is sent, as cited gaps and never a verdict, measured before it is shown;
the index of the as-built file (DOE) from the document register; a view of one person's
deadlines across all their projects; a library of validated replies to reuse.

**Regulations and standards** (maintainer, 2026-12-04, [PLAN-v3.md](PLAN-v3.md) steps 67 to 73):

- A requirement may come from a regulation or from a standard (NF DTU, NF) as well as from the
  contract. No text of a standard is shipped or committed: each deployment imports its own under
  its operator's licence, by default as references and typed values only; passages are stored,
  and sent to the model provider, only where the operator records a licence that allows it.
- Precedence is shown with its sources: a regulation applies whatever the contract says; a
  voluntary standard applies through the contract piece that cites it; where both set a value
  for the same quantity, the more demanding applies; otherwise a human decides.
- New rules recompute gravity networks, pressure drops, heat losses and loads, and acoustics,
  each validated by a practitioner and proved by Lean where its inequality can be written in
  rationals; equipment tags read on the text layer of PDF drawings are compared with the
  schedules.

### Users and decisions

v3 adds the person who follows the works (project manager, works supervisor) and management
reading indicators, on the roles of step 24 of v2. Steering serves one contractor's work packages
first, then a coordination view of every work package on the same data model. The words `closed`
and `resolved` are no longer banned: a remark is closed by a status a human records, never by the
tool. The maintainer's decisions of 2026-12-04 are listed in [PLAN-v3.md](PLAN-v3.md) (D1 to D12).
