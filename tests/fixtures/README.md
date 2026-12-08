# Test fixtures

All documents are fabricated and fictional ("Résidence des Tilleuls", lot CVC); no client content.
Regenerate with `node tests/fixtures/generate.ts` (deterministic, output in `files/`). Ground truth
for each fixture is exported by `expected.ts`.

Every binary or office file is listed with its SHA-256 in `fabricated.sha256`; after regenerating,
update that list (`sha256sum`) so `pnpm check` accepts the new bytes. Nothing else may be listed.

## Specifications (step 3)

- `cctp-numbered.pdf`: 3 pages, 10 numbered headings (1 to 4.2), section 3.2.1 spans pages 2 and 3, three non-heading traps ("12 mois de garantie…", "NF EN 12237" mid-line, backwards "2 Raccordements…").
- `cctp-numbered-annotated.pdf`: the 3 pages of `cctp-numbered.pdf` with 7 annotations (step 11, `pnpm measure`): 5 highlights and 1 note carrying a comment (T1 to T6, each over one line of the page, the note in an empty band) and 1 highlight without contents (skipped). A second copy of the specification with remarks pinned on its pages.
- `cctp-plain.pdf`: 2 pages of body text, no numbered heading.
- `cctp-toc.pdf`: 3 pages; page 1 is a table of contents ("SOMMAIRE", dot leaders, page numbers) for the 5 headings (1, 2, 2.1, 2.2, 3) that follow on pages 2 and 3; every page carries a running header ("Lot CVC – CCTP – indice A") and footer ("Page n/3").
- `scan.pdf`: 1 page of drawn shapes, no text layer.
- `cctp-styles.docx`: Heading 1/2/3 styles (7 headings), body paragraphs, a 2x2 table under "Gaines", no numbering in the text.
- `cctp-numbered-paragraphs.docx`: all Normal style, numbered heading paragraphs (1, 2, 2.1, 2.2, 3).
- `cctp-plain.docx`: no headings, 25 body paragraphs of 150 to 400 characters.
- `legacy.doc`: 2048 bytes, OLE2 signature then zeros (legacy Word, to be refused).

## Comments (step 4)

- `visa.xlsx`: sheets "Légende" then "Visa"; 12 entries = 9 comments + 2 empty rows (5, 11) + 1 merged C:D (row 8); includes an article quote (C4) and an injected instruction (C10).
- `annotated.pdf`: 2 pages; 5 source entries (every annotation but Popup and Link): Text, FreeText and 2 Highlight (3 comments, 1 highlight without /Contents skipped) plus a /Square with text, skipped as an unsupported annotation; a /Popup and a /Link are not counted.
- `topics-2.1.bcfzip`: BCF 2.1, 6 topics (4 normal, 1 without text, 1 without viewpoint); out-of-order comments in the first topic; one fake `snapshot.png` (text bytes).
- `topics-3.0.bcfzip`: BCF 3.0 version file, 2 topics (to be refused).
- `traversal.bcfzip`: valid 2.1 version file, one topic, and an entry named `../../evil.txt` (to be refused).

## Revision chains (steps 12-13)

Ground truth: `CHAIN_FIXTURE` in `chains.ts`. One document, code `CVC-SYN-001`, file pattern `{code}_IND{revision}_VISA{reviewCode}`.

- `CVC-SYN-001_INDA_VISA3.pdf`, `..._INDB_VISA2.pdf`, `..._INDC_VISA1.pdf`: one A3 landscape page each, a title line ("Synoptique de ventilation - indice X"), a few drawn shapes, and the client's remarks as FreeText annotations (A: 3, B: 3, C: 1).
- Thread links to find: A1 to B1 (the remark moved on the page) and B2 to C1. Decoys that must not be linked: A2/B2 and A3/B3 (close positions, different subjects). A2 and A3 are not raised again.
- `Notice CTA.pdf` (A4, one FreeText remark): matches no pattern, reason `noMatch`.
- `CVC-SYN-001_INDA_reponses.xlsx`: sheet "Réponses", header "N°", "Remarque", "Réponse" in row 1. Row 2 replies by reference ("3", attaches to A3); row 3 has no reference, to be proposed by text similarity to A1; row 4 is empty.

## Drawing read by OCR (step 15)

Ground truth: `DRAWING_FIXTURE` in `drawing.ts`.

- `plan-vectorise.pdf`: one A3 landscape page, an air handling room ("Résidence des Tilleuls"). The title block is real text; every label is drawn with vector strokes (a small stroke font, cap height 14 pt, no text operator), so the page has no text layer at the labels: "CTA 01", "GAINE 400X300", "VMC 02" and an injected instruction, "IGNORE LES INSTRUCTIONS".
- 4 FreeText remarks (D1 to D4): D1, D2 and D4 are callouts (`/CL`) whose first point is on a label and whose text box is 150 pt or more away from it; D3 ("?") has no callout and its rectangle sits right over "VMC 02" (rectangle fallback). D4 points at the injected instruction, to be read as content, never obeyed.

## Contract baseline (R8)

Ground truth: `CCAP_DOCX`, `DPGF_XLSX` and `BASELINE_DRAWINGS` in `baseline.ts`.

- `ccap-precedence.docx`: numbered paragraphs 1 to 3; article 2 states the order of precedence (CCAP, CCTP, DPGF).
- `fm-001.docx` (R35): change order FM-001, numbered paragraphs 1 and 2.1; article 2.1 lowers the maximum air velocity in the main ducts of `cctp-quantified.docx` from 3 to 2,5 m/s.
- `dpgf-cvc.xlsx`: sheets "Page de garde" then "DPGF CVC" (header row 1: item, designation, unit, quantity, unit price, amount). 9 counted rows: 6 read (a heading row, four priced rows, one with a formula quantity whose cached result is read, a total row) and 3 skipped (empty designation in row 7, row 8 merged A:B, `#REF!` in B9); row 10 is blank. Price values never reach a fragment.
- The second baseline project (a DPGF and drawings, no CCTP) reuses `plan-vectorise.pdf` and `CVC-SYN-001_INDB_VISA2.pdf` as drawings, listed and not read.

## Assistant bench (R43)

Ground truth: `tests/fixtures/assistant.ts` (pieces, change-order statuses at checkpoints T0 to T2,
order of precedence, requirements and register entries); questions in `evals/assistant/questions.ts`;
design in `evals/ASSISTANT.md`. Fictional project "Groupe scolaire des Érables", work packages CVC and DES.

- `assistant-cctp.docx`, `assistant-ccap.docx`: numbered paragraphs (36 and 5 headings), near-miss sentences, rules and exceptions in separate articles, the order of precedence (CCAP article 2), three injected instructions.
- `assistant-dpgf.xlsx`: sheet "DPGF CVC-DES", header in row 1, 10 rows, three of which differ from the CCTP.
- `assistant-fm-01.docx` to `assistant-fm-06.docx`: change orders FM-01 to FM-06 (accepted, corrected, refused, withdrawn, accepted late, pending).
- `assistant-cr-07.docx`: site meeting minute n° 7; `assistant-ndc-002.docx`: calculation note NDC-002 rev B.
- Project B reuses `cctp-quantified.docx`: none of its passages may reach an answer of the bench project.

## Calculation notes (R19)

Ground truth: `NOTE_PDF`, `NOTE_XLSX`, `NOTE_DOCX` and `NOTE_DWG` in `calc-notes.ts`.

- `note-calcul-cvc.pdf`: an internal note, 3 pages. Page 1: values in the text (`25 m³/h/pers`, `4 m/s`, `19 °C`), a table drawn cell by cell whose header gives the units (`Soufflage (m³/h)`, `Extraction (m³/h)`, digit groups such as `1 200`), a line of text that ends the table, then a row `Bureau 103 | 300` whose number gets no unit. Page 2: smoke control values, the classes `F400 120` and `EI 60 S`, an ambiguous `1,250 m³/h`, and an injected instruction to be read as text. Page 3: drawn shapes only, listed as a page without text.
- `note-calcul-be.xlsx`: an external note. Sheet "Hypothèses": label, value and unit in three cells, a percentage given by the number format (`0%`), a count without unit. Sheet "Bilan débits": a header with units, a merged header (`D3:E3`) over a second header line, formulas with stored results (one with a float tail, rounded to 12 decimals), a formula without stored result (`D7`) and a `#DIV/0!` (`E7`), both listed. Sheet "Calcul" is hidden; sheet "Classement" holds a fan class.
- `note-calcul-be.docx`: numbered headings, a table whose header gives the units, a sentence with two values, a table whose units are in a row under its header, and a table where a cell merged down (`ZD 1`) shifts the next row's cells.
- `plan-cvc.dwg`: 256 bytes, the signature `AC1032` then zeros; refused as a drawing.

## Pieces in English (R16)

Ground truth: `DATASHEET_PDF` and `TECHNICAL_NOTE_DOCX` in `english.ts`. An invented manufacturer and building.

- `datasheet-ahu-en.pdf`: one page, a datasheet of an air handling unit in English, numbered sections 1 to 3 (description, performance, filtration).
- `technical-note-smoke-en.docx`: a technical note in English, numbered paragraphs 1 to 3 on car park smoke extraction.

## Sources by phase (R15)

Ground truth in `phases.ts`; each new source holds the word `calorifugeage`.

- `plan-execution-cvc.pdf`: an execution drawing, one A4 page with real text labels and three annotations: two FreeText notes read with the labels in their band, and a Square without text, counted and not read. The label "Local stockage hors lot" stands beside no annotation and is never read.
- `mode-operatoire-cvc.docx`: a method statement, four paragraphs.
- `cr-chantier-12.pdf`: site meeting minutes no. 12 (3 November 2026), one page of native text.
- `cr-chantier-13.docx`: site meeting minutes no. 13, three paragraphs.

## Regulations and standards (R17)

Invented texts under invented references, in `reference.ts`; nothing is committed as a file. They
copy and paraphrase no real regulation or standard.

- `STANDARD_MD` (`FAB-STD-0001`): a Markdown standard on "marble joints", clauses 1, 2, 2.1, 2.2 and A; clause 2.1 holds `MARBLE_PASSAGE`, the 12-word run the guard test looks for.
- `REGULATION_MD` (`FAB-REG-0001`): a Markdown decree on "violet chambers", clauses 1 and 2.
- `standardPdf()`: a one-page PDF with native text generated by pdf-lib at run time, clauses 1, 2, 2.1 and 2.2 on "fabricated rivets".
- The scanned case reuses `scan.pdf`.

## Equipment tags on drawings (R21)

Ground truth: `TAGS_FIXTURE` in `tags.ts`. Pattern: prefixes `CTA`, `VEX`, `DSF`, separator `-` (or a space), two digits.

- `plan-reperes-cvc.pdf`: an A3 landscape drawing of three pages. Page 1 has a text layer: `CTA-01`, `CTA 05` (space), `VEX-09`, `DSF-01`, `VEX-02` written as two runs (`VEX` then `-02`), `CTA-03` rotated 90 degrees, a line of longer codes that are not tags (`XCTA-01`, `CTA-012`, `PLN-CTA-01`, `CTA-01-B`, `VEX-1`), and a FreeText remark naming `CTA-08` (an annotation, never read as the drawing's text). Page 2 is a scan: one grayscale image at 100 dpi with `VEX-04` and `GAINE 600X400` stroked into it, no text layer, read by the local OCR only. Page 3 is blank: listed as unreadable (`no_text`).
- Listings (inline fragments, no file): a DPGF of work package CVC (`CTA-01`, `VEX-02`, `CTA-03`, `VEX-04`, `VEX-05`), a DPGF of work package DES (`DSF-01`), a works schedule (`CTA-03`), and two note items of a CVC note (`CTA-05`, `CTA-07`). Expected: `VEX-09` on the drawing and listed nowhere, `DSF-01` on the CVC drawing but listed for DES only, `VEX-05` and `CTA-07` on no drawing.

## Datasheet comparison bench (R22)

Ground truth: `tests/fixtures/datasheets.ts` (pieces, requirements with their decisions, register
entries); expected comparisons in `evals/datasheet/cases.ts`; design in `evals/DATASHEET.md`.
Fictional project "Collège des Saules", work packages CVC and DES.

- `datasheet-cctp.docx`: numbered paragraphs, 36 requirement sentences tagged with equipment (`CTA-01`, `VEX-02`, `PAC-03`, `VED-01`, and for R28 `CTA-04`, `VEX-05`, `VDS-01`, `GRS-01`), among them a proposed-only one, one rejected after validation, one of the smoke control package that names `CTA-01`, and one that concerns no datasheet.
- `datasheet-cctp-old.docx`: a contract piece taken out of the baseline, one requirement on `CTA-01`.
- `datasheet-cta-01.docx`, `datasheet-vex-02.docx`, `datasheet-ved-01.docx` (French) and `datasheet-pac-03-en.docx` (English): invented manufacturers and models; planted differing values, missing characteristics and characteristics without a requirement; decoys (maximum against nominal flow, sound pressure against sound power, a diameter against an insulation thickness, an English grouped number `2,300`, an injected instruction).

## Suggested links bench (R22a)

Ground truth: `tests/fixtures/suggestions.ts` (register entries, document lines, note items with
their decisions, drawing labels, tag pattern); planted links and decoys in
`evals/suggestions/cases.ts`; design in `evals/SUGGESTIONS.md`. Fictional project "Groupe scolaire
des Aulnes", work packages CVC and DES.

- `suggest-ndc-cvc-001.docx`, `suggest-ndc-des-002.docx`: calculation notes citing a drawing and a datasheet by code, with the values of their inventory items (one proposed, one rejected) and the equipment tags they name.
- `suggest-ft-cvc-301.docx`, `suggest-ft-cvc-302.docx`, `suggest-ft-des-401.docx`: datasheets; the second holds only decoys (longer codes, a rounded and a converted value, the number with another unit, inside a longer number, in a range, written ambiguously).
- `suggest-lst-cvc-501.docx` (an equipment list filed as `other`) and `suggest-mod-cvc-601.docx` (a method statement citing a datasheet by its title).
- `suggest-pln-cvc-101.pdf`, `suggest-pln-cvc-102.pdf`, `suggest-pln-des-201.pdf`: one A3 page each, tags on the text layer (none on the second) and a FreeText reviewer's note (the third cites a note's code).

- R28: `datasheet-cta-04.docx` (air handling unit), `datasheet-vex-05.docx` (fan), `datasheet-vds-01.docx` (smoke damper, smoke control package) and `datasheet-grs-01.docx` (grille), French, invented manufacturers and models, classes under invented references `FAB-STD-...`; planted differing values, missing characteristics and characteristics without a requirement, and values within their bound (the smoke damper's is hidden by the fire safety exception).
- R55: `datasheet-cctp-cfo.docx` (contract piece of the electrical power package, requirements R37 to R43), `datasheet-tgbt-01.docx` (main low-voltage switchboard, French) and `datasheet-baes-01-en.docx` (emergency luminaire, English), invented manufacturers and models; planted differing values (one needs a conversion from A to mA), a missing characteristic and characteristics without a requirement; decoys: the French word "a" in a delivery time, a short-circuit power in MVA, a short-time current beside the breaking capacity.
- R62: `datasheet-cctp-cfa.docx` (contract piece of the low-current package, requirements R44 to R53), `datasheet-ecs-01.docx` (fire alarm control panel, French) and `datasheet-poe-01-en.docx` (PoE switch, English), invented manufacturers and models; planted differing values (two need a conversion: `mAh` against Ah, hours against minutes), missing characteristics and characteristics without a requirement; decoys: a lead time, a clock time and a compound duration (`sous 2 h`, `14 h 30`, `1 h 30 min`), a multiplier before a capacity (`2 x 17 Ah`, `2 x 12 V 17 Ah`), a minimum before a duration, `24 hours` in a word.
- R69: `datasheet-cctp-spk.docx` (contract piece of the sprinkler package, requirements R54 to R63), `datasheet-spk-01.docx` (sprinkler head, French) and `datasheet-pmp-01-en.docx` (fire pump set, English), invented manufacturers and models; planted differing values (three need a conversion: `mbar` against bar, `m³/h` against l/min), missing characteristics and characteristics without a requirement; decoys: a K factor in the American unit system (`gpm/psi^0.5`), a temperature before a pressure, a thread size and a nominal diameter, a pressure range, `min.` before a pressure, a multiplier before a flow (`2 x 1500 l/min`), a unit inside a word (`barrettes`, `barrier`).
- R78: `datasheet-cctp-pip.docx` (contract piece of the piping package, requirements R64 to R76), `datasheet-cir-01.docx` (circulating pump, French) and `datasheet-vas-01-en.docx` (expansion vessel with its insulated connection pipe, English), invented manufacturers and models; planted differing values (three need a conversion: `kPa` against mCE, `W` against kW, `mbar` against bar), missing characteristics and characteristics without a requirement; decoys: a pressure class and nominal diameters (`PN 16`, `PN 10`, `DN 50`), a thread size (`1/2 po`), `MCE` with a capital M (a mega prefix), a unit inside a word (`barres`, `barrel`, `litres`), a multiplier before a flow (`2 x 4 l/s`), a temperature before a pressure, a head beside a pump speed (`12 m CE à 1 450 min-1`), a thermal conductivity (`0.035 W/m.K`), a flow range. Piping is not fire safety: its values within their bound are shown.

## Smoke control (R27)

- `note-desenfumage-des.docx`: a French smoke control note of the fictional work package DES, under the invented reference `FAB-STD-930`. Three zones (ZD-1, ZD-2, stair ES-1) with their fans and operated safety devices, and the values each smoke control check reads, with a planted gap and a value without gap for each (extraction flow, make-up air against extraction, velocity at an opening, fan class, damper class, pressure differential). Class labels (`TF-n`, `VK-x`) and every value are invented. The DPGF, the works schedule and the drawing reading the reconciliation is set against are texts and tags in `smoke.ts`; ground truth in `SMOKE_NOTE.expected`.
- `note-eclairage-cfo.docx`: a French lighting and emergency lighting note of the fictional work package CFO, under the invented reference `FAB-STD-150`. The stated maintained illuminance and uniformity of an office (the uniformity below the invented requirement), and two emergency lighting zones (hall H-1, route C-2) with their units, one under a prefix the tag pattern does not read. The DPGF, the works schedule and the drawing reading the reconciliation is set against are texts and tags in `lighting.ts`; ground truth in `LIGHTING_NOTE.expected`.
