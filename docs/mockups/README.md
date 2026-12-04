# Interface mockups

`index.html` is a clickable mockup of the AxiomRivet interface, in French, for the maintainer's
review (second version, 2026-12-04). It is a design proposal, not application code: nothing in
`src/` depends on it, and its strings are not catalog entries. Every name, document, value and
passage in it is fabricated.

## Principles of this version

- One purpose and one primary action per screen; labels instead of sentences; explanations
  behind a "?" (hover or tap).
- A source viewer beside every item that cites something: remarks, check results and assistant
  answers open on the left, the piece opens on the right at the cited page, with the passage, the
  value or the table cell highlighted. An `.xlsx` source (the review sheet) opens at its row; a
  validated reply then shows in the sheet's reply column. On a phone the viewer is a full-screen
  sheet.
- Light theme by default; dark only from Settings.
- Documents are named by their title; the code follows in small monospace type, never alone
  (maintainer, 2026-12-04). A project can hold hundreds of documents, so choosing one goes through a
  search field (title or code) and groups by type that fold open, each showing how many it holds;
  long lists (Livrables) are searchable and grouped by type.

## Document lifecycle (maintainer, 2026-12-04)

The interface is organised around the path of each deliverable, so that it is always clear who
holds it. Each index (A, B, C...) goes through five steps, each owned by one party:

| Step | Party | In the mockup |
|---|---|---|
| Rédaction | BE (external design office) | the BE delivers the index in AxiomRivet (scoped access) |
| Vérification: calculation and principle | Nous (checker) | Vérifier |
| Approbation | Nous (approver, not the checker) | Approuver, then "Marquer déposée" |
| Visa | MOE, through its own document management system (GED) | Chez le MOE, then import of the visa |
| Tri des commentaires: accepted or replied to | Nous | Commentaires, then "Envoyer au BE" |

Accepted comments are sent to the BE inside AxiomRivet and start the next index; the others get a
written reply in the MOE sheet. A visa without comments (VSO) ends the cycle. Exchanges with the
BE (delivered indices, accepted comments, questions, orders) all happen in the tool. The deposit on
the MOE's GED and the visa itself happen outside it: the tool prepares the package, records the
deposit date and imports the visa (no document-management connector, which `CLAUDE.md` excludes).

Parties have a fixed colour, always with an icon and a label: Nous blue `#0284C7`, BE violet
`#7C3AED`, MOE raspberry `#BE185D` (dark theme `#0EA5E9`, `#8B5CF6`, `#EC4899`). They pass the
palette validator in both themes, stay apart from the late-item orange and the smoke control red,
and do not change with the accent. A deliverable's page shows the parties as three lanes with one
dot per step and index, then the current index as a timeline with the one action due.

## Screens

| Screen | Roadmap steps |
|---|---|
| Aujourd'hui: to do on our side, with the BE, with the MOE, late; deliverables in progress by party; our work by step; what needs you today | R10, R41 |
| Livrables: list with index, who holds it, step track, due date; filters by party | R10, R39 |
| Livrable: lanes per party across indices, current index timeline, linked documents to check after a new index (what changed, "Demander au BE" or "Sans effet"), previous index | R39, R11 to R14, linked documents step |
| Documents liés: pick a document, see its typed links (synoptic/PID, drawings, equipment datasheets, DOE, other work packages), each "confirmé" by a person or "suggéré" by the tool with its basis (same equipment tag, document cited), to confirm or dismiss | linked documents step (being added to the roadmap) |
| Matériel: equipment list grouped by type (tag, designation title first, datasheet with its index and visa, synoptics it appears on, open remarks), lines marked "à mettre à jour" with the reason, filters; synoptics: a picker grouped by system with search (title first, code small), the drawing full width with pan and zoom, a click on a tag opens a popover beside it (equipment, datasheet preview with the value highlighted, the other synoptics it appears on, "Ouvrir la fiche" in a resizable side viewer), a bottom sheet on a phone; a scanned drawing shows "repères non lus" with "Placer les repères" | equipment list step (being added to the roadmap), R21 for tags read from the PDF text layer |
| Vérifier + viewer: recurring MOE points to tick (R37b), note vs required value, assurance level, "Règle non validée : résultat indicatif", human review items, principle checked, then to the approver; smoke control shows possible gaps only, with the fire safety statement | R5a, R19 to R27 |
| Approuver: verification summary, approve or send back, then deposit on the GED | PLAN-v2 step 24 (roles, checker then approver) |
| Commentaires + viewer: MOE comments "à trier / acceptés / réponse au MOE", two separate axes, cited reply written into the MOE sheet, potential impacts on linked documents (ticked ones go with the remark); accepted ones sent to the BE | R8, R10 |
| Importer le visa du MOE: saved column mapping, counted reconciliation | R10 |
| Chez le BE: indices in progress and delivered, orders, questions; scoped access behind "?" | R11 to R14 |
| Chez le MOE: deposited indices and expected visas | R10 |
| Assistant + viewer, its own screen: one citation per statement, differing sources shown, "non trouvé" | R43 |
| Pilotage: work packages; MOE remarks (recurring themes per work package or MOE with "valider le groupe" and "ajouter à la liste", candidate new remarks on an unchanged point to confirm or dismiss with location reliability and drawings not compared, remarks raised again after rework per remark, BE and theme); BE hours (declared, indicative, average per index and deliverable type beside index and remark counts, no amount); change orders; interfaces | R35 to R41, R37a, R37b |
| Dépôt d'un indice, as the BE sees it: file, comments to rework, hours spent (only when the order provides for it) | R12 |
| Logo: lockups and the logo in every accent (mockup only) | n/a |
| Connexion: stacked lockup and sign-in form | existing sign-in, R2 |
| Paramètres: theme, accent colour, text size, language; OpenAI-compatible provider with test and per-task model; users and invitations | R1, R31 |
| Nouveau projet: four short steps | R32 |

Checking and approval by different persons is step 24 of `docs/PLAN-v2.md` (producer, automatic
controls, checker, approver), already delivered. Still to confirm against `docs/ROADMAP.md` before
the build follows this mockup: whether a deliverable's index is tracked through this whole cycle
with a holder per step (BE, us, MOE, us, BE), and whether the GED deposit date is recorded.

On the smoke control tab the fire safety statement is one explicit line ("Écarts possibles
seulement, jamais un avis de sécurité") with its full text behind "?". The maintainer chose this
on 2026-12-04; `docs/ROADMAP.md` ("Fire safety: what the tool must never claim") still asks for
the statement on every such screen and must be amended before the build follows the mockup.

Chart colours (to do, in progress, validated) pass the colour-vision and contrast checks of the
palette validator in both themes.

Brand colours (maintainer, 2026-12-04): night blue `#111827`, sky blue `#38BDF8`, slate white
`#F1F5F9`, with the maintainer's logo. Brand blue is the default accent. Sky blue is never used for
text: it fills buttons with night-blue text (8.3:1), and links use the darker `#0369A1` (5.9:1 on
white).

Accent colour, per person, in Paramètres (maintainer, 2026-12-04, same pattern and presets as his
other project): Bleu (default), Bruyère, Ciel, Sauge, Pétrole, Graphite et citron vert. Each preset
changes only the accent tokens (button fill, its hover, accent text, soft tint) in both themes;
button text stays night blue. Every accent text measures at least 5.2:1 on its backgrounds in both
themes. Two presets of that project are left out: Ambre tamia is the orange reserved for late items
(OKLab distance 6 to 8), and Vieux rose is too close to the brick red of smoke control gaps (7 to 8).
The accent colours controls, links and selection only, never a status: with Sauge (a green), the
smoke control tab still shows no green result, and "Validé" keeps its own status colour.

Logo and wordmark (maintainer, 2026-12-04): on light backgrounds the logo's "A" is night blue
`#111827` (the original slate-white "A" disappears there); on dark backgrounds it stays slate
white `#F1F5F9`. The roof follows the chosen accent: its fill is the accent's button colour
(`--btn`), in both themes, and the dot stays night blue. The wordmark is "Axiom" in the text colour
and "Rivet" in the accent: the accent text colour on light backgrounds, the accent fill on night
blue. Before sign-in the accent is the one last used on that device, else blue. Tagline, approved:
"Chaque exigence, sa source." (it replaces "From requirements to proof.", which over-promises: the
tool certifies nothing). The sign-in screen (`#connexion`) carries the stacked lockup on a
night-blue panel; the mockup-only screen `#palettes` shows both lockups and the logo in every
accent.

Every result carries the feedback button (faux, manqué, pas clair) and every screen the
"Un problème ?" button. No banned verdict word appears; the smoke control tab never shows a result
that finds no gap and never uses green.

## Resizable source viewer

Wherever an item sits beside its source (Vérifier, Commentaires, Assistant), a divider can be dragged
to widen the text or the PDF (arrow keys when focused, double-click to reset). Three buttons in the viewer switch between text
only, side by side and PDF only. The width and the layout are remembered per person (the mockup keeps them in the browser).
On a narrow screen the source opens full screen, as before. In Matériel the datasheet opens in a side viewer over the
synoptic, whose edge can be dragged too.

