# Interface mockups

`index.html` is a clickable mockup of the AxiomRivet interface, in French, built for the
maintainer's review on 2026-12-04. It is a design proposal, not application code: nothing in
`src/` depends on it, and its strings are not catalog entries. Every name, document, value and
passage in it is fabricated.

Open the file in a browser. Screens, reached from the sidebar or the bottom bar on a phone:

| Screen | Roadmap steps |
|---|---|
| Accueil: title block, next task, alerts, ranked document register with lateness | R10, R39, R41 |
| Importer un retour: saved column mapping, counted reconciliation, background proposals | R10 |
| Remarques: "reprise du document" / "réponse écrite" / "à trier", two separate axes, cited reply written into the MOE sheet after validation | R8, R10 |
| Bureau d'études: what the design office sees and does not see, orders with a frozen input package, changed-input alert, questions | R11 to R14 |
| Vérifications: inventory of a calculation note, "Règle non validée : résultat indicatif", assurance level, human review items; smoke control shows possible gaps only, with the fire safety statement | R5a, R19 to R27 |
| Assistant: phase, piece, index and date on every statement, differing sources side by side, "non trouvé" | R43 |
| Pilotage: per work package indicators, change orders, interfaces between work packages, alerts | R35 to R41 |
| Paramètres: theme (light by default, dark only here), text size, OpenAI-compatible provider with a connection test and per-task model, users and invitations | R1, R31 |
| Nouveau projet: guided first project in four steps, or the demonstration project | R32 |

Every result carries the feedback button (faux, manqué, pas clair) and every screen the bug
button. No banned verdict word appears; the smoke control tab never shows a result that finds no
gap and never uses green.

Design choices still to confirm are listed in the pull request that added this folder.
