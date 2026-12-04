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
| Aujourd'hui: four indicators (late documents, open remarks, design office questions waiting, calculations to review), documents by status, open remarks per work package, then what needs you today | R10, R41 |
| Documents: ranked register, filter, import | R10, R39 |
| Importer un retour: saved column mapping, counted reconciliation | R10 |
| Remarques + viewer: queue "reprise / réponse / à trier", two separate axes, cited reply written into the MOE sheet after validation | R8, R10 |
| Calculs + viewer: note vs required value, assurance level, "Règle non validée : résultat indicatif", human review items; smoke control shows possible gaps only, with the fire safety statement | R5a, R19 to R27 |
| Assistant + viewer, its own screen: one citation per statement, differing sources shown, "non trouvé" | R43 |
| Bureau d'études: to do, orders, questions; scoped access behind "?" | R11 to R14 |
| Pilotage: work packages, change orders, interfaces | R35 to R41 |
| Logo: lockups and the logo in every accent (mockup only) | n/a |
| Connexion: stacked lockup and sign-in form | existing sign-in, R2 |
| Paramètres: theme, accent colour, text size, language; OpenAI-compatible provider with test and per-task model; users and invitations | R1, R31 |
| Nouveau projet: four short steps | R32 |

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
