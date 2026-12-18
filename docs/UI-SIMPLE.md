# The simple interface

A second, task-first interface beside the complete one, approved by the maintainer on
2026-12-16: "a simplicity that anyone without training, just arrived on the tool, can use at
once", the current interface kept and switchable in the settings. The complete interface stays,
with every screen, and takes the same visual style; whether it is ever removed is decided only once
the simple interface covers what it does.

## What a person sees

- **Two entries and one button**: To do, Documents, and "Add documents" (maintainer, 2026-12-16,
  after the user journeys were mapped onto the screens). On a phone, the same three sit in a bar
  at the bottom of the screen. The state of the job, as counts that each open their list, is the
  foot of To do, right under its title for an account with no action of its own; search and the
  assistant live in Documents, behind one search box, and the assistant runs only when its own
  button is pressed.
- **To do** is the home: one card per kind of action the person can take now, the cards holding a
  late entry first. A card appears only for an action one of the person's roles allows (the
  register's acts: drafting for a producer, verification for a checker, approval for an approver,
  the other steps for a producer or a change manager; remarks and checks as the server counts them
  for the caller). At most five cards show; the others wait behind one link. The database refuses
  an act whatever the screen shows: the cards are a reading, never a right.
- **One thing at a time**: the screens that follow (sort a remark, check a calculation note value
  by value, approve, add files) show one item and its decision, never a table of all of them.
- **Checking and approving an entry** open from the verification and approval cards of To do, on
  the register's own address with the entry selected (`?entry=`; `&full=true` shows the complete
  screen). The document of the current index sits beside the decision (above it on a phone), at
  the passage of the value being decided. Checking a calculation note goes in steps, each shown
  only while it has something left: confirm each value the model read (or correct it, or say it is
  not in the note); have each confirmed value computed by the rule engine (the producer sets the
  check up) or settled by a person with a reason, since the database refuses to verify a note
  with an open value; go through the checklist of recurring remarks (checker, never blocking); read
  the results per rule, never a verdict on the note, then verify or give the index back with a
  cause, a reason and remarks. Approving shows who drafted and who verified the index, the note's
  check counts and blocking checks, then the approval or the return; a person who verified any
  draft of the index is told they cannot approve it and who can (the four-eyes rule, which the
  database enforces). After the act, the screen says what was recorded and links to the next
  entry waiting at the same step.
- **Adding documents** opens on the project's own address (`/projects/$projectId`;
  `?full=true` shows the complete import screen). It asks where the files come from first: the
  design office (its indices go through Documents, its execution documents and orders are a click
  away), the project manager (review sheets, annotated drawings, BCF topics, visa returns, site
  minutes) or the contract and standards (the pieces' intake, a change order, the standards'
  screen), each origin showing the same import panels as the complete interface, and only those
  the database's import guard (`may_import`) allows the person; otherwise one line says who adds
  these files, before any file is chosen. "I don't know"
  gives examples of each origin: no server function guesses a file's origin yet, so the person
  chooses it. A change order is added with the status it has today: submitted, accepted (with its
  effective date, never filled in for the person) or refused, recorded in the order the database
  allows (submitted first), each status with its own reason from the person. A file imported
  before gets only the statuses it does not hold yet.
- **Documents** is the register with one box under its title. "Search" runs the search screen's
  own search (a model is called only when an administrator turned the question variants on), its
  filters folded under "Refine". The assistant starts only from its own button, which writes the
  question in the assistant's box; the person asks it.
- **A design office's home** (its office screen, `/projects/$projectId/office`; `?full=true`
  shows the complete one) leads with what the contractor waits for from it: orders to acknowledge,
  whose hours clause to answer or whose inputs changed, indices to deposit (each with its deposit
  date from the latest order, the earliest first, a late one marked), remarks of ours on its
  current index without its answer, files sent through the API to deposit, and the contractor's
  open questions. Then the entries whose latest deposit the server could not read, or where it
  found a gap of form or a possible gap (labelled not validated), shown open. Its other documents
  follow, one line each, opened in place. Links lead to its questions and calculation notes.
  "Add" lists the indices expected of it first, each with its deposit form, then the addition of a
  document of its own (R143). "Documents" is the search of the pieces it reads; it reaches the
  assistant through the complete interface, for an entry it was ordered (the database decides).
  The deposit, the answers and the addition are the office screen's own parts and server
  functions. Its refusals, parties and contract lists stay in the complete interface.
- **The decisions outside the register** (part 6) reach To do as cards, in the order the work
  goes: the baseline review's findings to sort, the model's requirement proposals, the interface
  items and the site decisions it proposed, a design office's additions, the project manager's
  questions to send or follow up, long-lead supplies, snags to clear. Each count is the list a
  complete screen shows, read through that screen's server function, and a card appears only to
  the roles that screen lets decide. Findings, requirements, interface items, site decisions and
  additions open one at a time on their own screen's address (`?full=true` shows the complete
  one), the cited document beside the decision with a tab per source, the item labelled not
  validated when a model proposed it: validate as proposed or reject (a requirement's tolerance is
  the person's own entry, zero by default), dismiss a finding with a reason or ask the project
  manager about it (the question is written next, on the questions screen), confirm an addition or
  refuse it with a reason. Editing an item, a requirement of a class, and the questions, supplies
  and snags themselves stay on the complete screens the cards open. Whoever drafted an index is
  not offered to verify it, nor to give it back at verification; they still decide a note's values
  and their calculations.
- **The server's administrator** (part 7) opens on what the server waits for from them: the AI
  model not set up (neither on its settings screen nor in the server's environment), the month's
  model calls used up, the e-mails not set up (or no public address, or a saved password the
  server's key no longer opens), naming patterns to validate, a newer version to install or one
  whose installation failed. Each card opens the settings screen where the act is done; nothing is
  done from the home. Their projects follow, then a tile per server setting with one line of its
  state, read after the page shows through that screen's own server function (a reading that
  fails says so, never a zero). The health of each part (engine, Lean, search, model digests) is
  too heavy to compute on every visit: its tile opens the status screen. Bug reports are reviewed
  per project by its administrator and stay on the project's feedback screen. Installing a
  version, accounts' trades and roles, the anonymised classification report and the search
  reindex stay on the complete screens.
- **The project's team, orders and questions** (maintainer, 2026-12-18, after installing 1.15):
  To do ends with three links, "The project's team", "Orders to the design office" and
  "Questions to the project manager", for anyone with a role on the project, and a lead alone on a
  project (no other account, no invitation, nobody in a design office) gets a first card "Invite
  your team". Each link opens the simple version on the complete screen's own address (`?full=true`
  shows the complete one):
  - **The team** (`/parties`): our accounts with their roles in plain words; a colleague invited
    by e-mail on every work package with one role chosen from its one-line description (project
    lead, contributor, approver, or reader); the project's work packages and a new one; each design
    office with its accounts and invitations, its person invited on chosen work packages after the
    activation list of everything it will read, and a new design office. Changing a member's
    packages, removing an access, a new link and sharing a piece stay on the complete screen.
  - **The orders** (`/orders`): the order form of the complete screen, open at once with its four
    steps said first (the office, the documents and their dates, the pieces, the instructions),
    and before it the hand-over of a register document to the office, the register's own
    assignment asked once, so that an order can name it; then the orders sent, with the office's
    answers. Recording a packaged piece's new revision stays on the complete screen.
  - **The questions to the project manager** (`/pm-questions`): grouped in the order the work goes,
    to send (with the export: the tool sends nothing), an answer that changes the contract with no
    change order linked, waiting for the answer (the late ones first), and done (folded); each
    question is the complete screen's own card and acts. A question is still raised from what it is
    about; the filters and the project's own question sheet stay on the complete screen.
- **Sorting the client's remarks** (maintainer, 2026-12-18, card "yes, and the checks too"): the
  To do card of the remarks to sort, and a fourth link "The client's remarks and the response
  sheet", open the simple version of `/review` (`?full=true` shows the complete one). It shows one
  remark not yet validated or rejected at a time, file by file and in each file's order: the cited passages
  and the remark on its own drawing (framed where it points) on the left, a tab each; on the right
  the remark as written, then the model's proposal with its origin and the "not validated,
  indicative result" label when it applies, the two axes as two separate groups of choices
  (invariant 4), the reply, the cited passages, the missing information, and the replies already
  validated for similar remarks (R47). Validate records the proposal with the person's corrections
  (a new row, invariant 6), Reject sets it aside; a reply holding a verdict word is refused and
  stays as typed. Remarks with no proposal yet are proposed by the model on request, in the same
  bounded runs as the complete screen; nothing is decided in bulk. The response sheet is exported
  beside each remark and at the end of the list. The filters by status and reviewer, the keyboard
  shortcuts and the tender offer beside a remark (R92) stay on the complete screen. Only those the
  database lets decide a remark (the owner, or a project lead, contributor or approver with access
  to the remark) see the decision; only those with access to every remark see "Propose replies";
  a reader and a design office read the remarks and nothing else here, and To do counts no remark
  to sort for them.
- **Checks to review again** (maintainer, 2026-12-18, same card): the To do card of the checks to
  review opens the simple version of `/checks` (`?full=true`, or a reading at a past date, shows
  the complete one). It shows one check whose last result no longer holds at a time (a value
  replaced, a change order, the requirement or the rule revised): the requirement's passage and the
  source of each value on the left, a tab each; on the right why it no longer holds, the
  requirement, its values with their status and source, and the last result as the engine stated
  it, with its assurance and its rule's status. The person validates or rejects a value proposed
  since, then has the engine compute again, or records that the check no longer applies, with a
  reason; the new result is shown once, then the next check comes. Entering a new value, linking
  a passage or a drawing zone, setting up a check, the fire safety mark of a requirement and the
  workflow of a deliverable stay on the complete screen. The card and the actions are for the roles
  that decide a value and run a check (producer or checker: a contributor, the project's owner
  included); a lead who is not a contributor, an approver or a reader reads the check and acts on
  nothing.
- **The handover snags** (maintainer, 2026-12-18, same card): the To do card of the snags opens the
  simple version of `/snags` (`?full=true` shows the complete one). The snags come in the order the
  work goes: those still on us (never cleared, reopened, or refused), one block per work package
  with the package holding a late snag first and the late ones first in it; those cleared and
  waiting for the project manager's answer; then the accepted ones and those absent from the latest
  list, folded. Each snag is the complete screen's own card, with its state actions and its
  assignment for the roles the database lets act; the latest list, its unread rows and the write
  back of the states close the page. Importing a list and the filters stay on the complete screen.
  The destructive badge's text was darkened in light mode (shared component) so that a late snag's
  badge reaches the WCAG AA contrast.
- **The long-lead supplies** (maintainer, 2026-12-18, same card): the To do card of the supplies
  opens the simple version of `/equipment` (`?full=true` shows the complete equipment screen). It
  shows the two lists of R98, the latest day to order passed with no order recorded first, then
  those to order soon whose datasheet is not approved, then the other supplies followed and the
  equipment with no supply dates, folded. Each piece of equipment shows its tag, designation, work
  package and datasheet, and the complete screen's own supply cell: its dates, the two derived days
  with their sources, and the form that records new dates for those the database lets write. The
  equipment list, its lines, datasheets, proposals and drawings stay on the complete screen.
- **The assistant's answer arrives sentence by sentence** (maintainer, 2026-12-16), in both
  interfaces. The model's answer is streamed to the server; each sentence is shown as soon as it is
  whole and passes the checks the final answer gets (its citations exact passages of the fragments
  sent, no verdict word, no number or reference its sources do not hold). Nothing is shown token
  by token, and contradictions appear only with the full answer. The stored exchange is built from
  the final, validated answer alone, and replaces the provisional sentences; an answer that fails
  at the end keeps nothing.
- **The source viewer zooms with Ctrl + wheel** (and a trackpad pinch) inside the document, not
  the whole page.
- The rare and setup screens (tender file, standards, per-trade calculations, audit, the
  project's settings beyond its team, server settings) stay in the complete interface. Their
  pending actions still reach To do as cards.

Mockups (fabricated data) were reviewed in the project's design canvas; they are not part of the
repository.

## Guided tours

Approved by the maintainer on 2026-12-17, for 1.15, in the simple interface only: a guide on the
real screens and the real buttons, adapted to each role, each explanation one very short sentence.
A tour that runs over every button in a row is not finished and teaches nothing, so the guide has
three layers:

- **A welcome per role**, on To do: at most five bubbles, offered once. Its audiences are the
  person's roles on the project (project lead, contributor, approver, reader), a design office and
  a server administrator; a person holding several roles gets one tour that joins them, and a
  person given a new role later sees only what that role adds. The last bubble waits for the
  person's own click on a card, which opens it as usual.
- **A first-visit tour per screen** (sort a remark, check a note, approve, add, the decision
  queues): two or three bubbles, offered once. Each screen gets its own once its simple version is
  merged.
- **The "?" button**, always in the top bar. "Explain the buttons" outlines every explained control
  of the screen; touching one shows its sentence and runs nothing (the click, and every key but
  Tab and Escape, stop before the screen's handlers; Enter explains the focused control). "Replay
  the tour" replays the tour of the screen shown, or the welcome. "My guides" lists the welcome and
  the tours of the person's screens: the welcome replays from anywhere, a screen's tour on its own
  screen, where its controls are.

Rules:

1. **Never required.** Every tour has Skip and Escape. After two offered tours skipped in a row, no
   tour opens by itself; the "?" button keeps them all. A person turns the offers off or on in
   their settings or in "My guides"; `AXR_TOUR_OFFERS=off` makes off the deployment's default for
   people who never chose (the end-to-end suite sets it, and `tests/e2e/tour.spec.ts` turns the
   offers on).
2. **Never a decision.** A bubble may wait for the person's click on something that opens (a card, a
   document), never on Validate, Approve, Refuse or Send: on a real project that click would make a
   real decision. The bubble shows those buttons and says the person decides.
3. **One short sentence**, at most twelve words, from the catalogs (`tour.*`); a help sentence
   exists for every `data-tour` anchor, which `tsc` checks, and `tests/unit/tours.test.ts` checks
   the length and the verdict words in every language.
4. **Every control explained.** `tests/e2e/tour.spec.ts` fails when a visible control of a simple
   screen has no `data-tour` anchor, or when a step points at a control that is gone, on a desktop
   and on a phone, with an accessibility check while a bubble is open.
5. **The person's own row.** What a person saw, their switch and their count of skips live in
   `person_preference` (`tours_seen`, `tours_off`, `tours_skipped`); nothing leaves the deployment
   and nothing is counted about anyone else.

## Who gets which interface

- `person_preference.ui_mode`: `simple`, `full`, or null for the deployment's default.
- The default is `AXR_DEFAULT_INTERFACE` (`simple` unless set to `full`). The end-to-end suite
  sets `full`; `tests/e2e/simple.spec.ts` switches to the simple interface.
- Accounts that existed when the column was added were set to `full` and are offered the simple
  interface once (`ui_offer_hidden` records their answer).
- A design office's account gets the same choice; its simple To do is its office screen.

## Rules that keep two interfaces maintainable

1. **Same server functions, same row-level security, same catalogs.** The simple interface adds
   no table, no rule, no server-side business logic: only the preference above and presentation.
2. **Fixed small scope.** A new feature lands in the complete interface; it reaches the simple one
   only as a card in To do or as one of its few screens, never as a new menu entry.
3. **Shared components.** A simple screen reuses the complete interface's components and data
   loaders; it does not copy them.
4. **Tested in CI.** Each simple screen has an end-to-end test, with an accessibility check on a
   desktop and a phone.
5. **URLs unchanged.** Both interfaces use the same routes, so a link works in either.
6. **Centred column.** Without the side menu and tabs, simple screens centre a column of limited
   width; the "no mx-auto" rule of the complete interface's screens does not apply to the shell.

The product invariants hold in both: the model proposes and a person decides, every result of a
rule nobody validated says "not validated, indicative result", and no screen states a verdict.
