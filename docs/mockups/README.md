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

## Screens

| Screen | Roadmap steps |
|---|---|
| Aujourd'hui: what needs you today, one button each; documents at a glance; ask the project | R10, R41, R43 |
| Documents: ranked register, filter, import | R10, R39 |
| Importer un retour: saved column mapping, counted reconciliation | R10 |
| Remarques + viewer: queue "reprise / réponse / à trier", two separate axes, cited reply written into the MOE sheet after validation | R8, R10 |
| Calculs + viewer: note vs required value, assurance level, "Règle non validée : résultat indicatif", human review items; smoke control shows possible gaps only, with the fire safety statement | R5a, R19 to R27 |
| Assistant + viewer: one citation per statement, differing sources shown, "non trouvé" | R43 |
| Bureau d'études: to do, orders, questions; scoped access behind "?" | R11 to R14 |
| Pilotage: work packages, change orders, interfaces | R35 to R41 |
| Paramètres: theme, text size, language; OpenAI-compatible provider with test and per-task model; users and invitations | R1, R31 |
| Nouveau projet: four short steps | R32 |

Every result carries the feedback button (faux, manqué, pas clair) and every screen the
"Un problème ?" button. No banned verdict word appears; the smoke control tab never shows a result
that finds no gap and never uses green.
