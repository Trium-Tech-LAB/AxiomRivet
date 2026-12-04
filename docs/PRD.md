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
people: producer, checker, approver and the other roles of [PLAN-v2.md](PLAN-v2.md) step 24, each
with their own account. One deployment serves one organisation; multi-tenancy is not built.
Hosting, directory, LLM provider and which documents go on the server are that organisation's
choices, explained in `docs/DEPLOY.md` (step 29).

## Glossary

The domain is French construction practice. Use the English term in code and documentation.

| English term (identifier) | French term | Meaning |
|---|---|---|
| specification (`specification`) | CCTP | Technical specification of a work package, part of the contract |
| review sheet (`review_sheet`) | tableau de visa | Spreadsheet of the client's comments on submitted documents |
| review cycle | cycle de visa | One round of submission, comments and replies |
| BCF topic (`bcf`) | sujet BCF | An issue raised on a BIM model, exchanged as a BCF archive |
| work package | lot | Contractual subdivision of the works |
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
