# Measurement of v0 — step 9

**Status: partial.** Measured on a real sample kept outside the repository, **without a reference set
annotated by a practitioner**. Every "right reference" figure below is a proxy defined in this
document, not the measure of the PRD. Two inputs owed by the maintainer are still open and marked
**pending**: a practitioner's judgment of a sample of proposals, and the timing of one review cycle
with and without the tool. No client content is quoted here; the documents are neither named nor
described, only counted.

## Sample and set-up

- 91 PDF files of one HVAC work package: revisions of execution documents with their annotated
  returns, and contract documents.
- Specification: the contract documents written in French, imported together (948 fragments).
  Documents in other languages were not used: v0 reads French only.
- Model: DeepSeek V4.1 Flash through an OpenAI-compatible gateway. Four calls in flight.
- Two comment sets:
  - **Drawings**: 69 callouts on the returns of the execution documents.
  - **Contract documents**: 202 remarks pinned on the contract documents themselves.
- Code at the last run: commit `1728798` and later (prompt `assess-4`).

## The four measures of the PRD

| Measure | Threshold (to confirm) | Result | Status |
|---|---|---|---|
| Comments extracted / actual comments | ≥ 95 %, every miss reported | 521 entries, 454 comments, 67 entries without text reported, 0 reconciliation gap, 0 parse failure on 91 files | Mechanically sound; recall against a human count **not measured** |
| Comments whose proposed reference is the right one | ≥ 80 % | Proxy, contract-document set: **76 / 202 (38 %)**; 76 / 94 (81 %) among comments that cite. Drawings set: not measurable, 4 / 69 comments determined | **Not met** (proxy) |
| Citations displayed as valid that are wrong | 0 | 0 citations that are not an exact substring of a project fragment (server check and database trigger). Whether a valid citation is the relevant one: **pending** practitioner judgment; 13 of the 94 citing comments cite a passage of another document | Mechanical part met; semantic part pending |
| Processing time of one review cycle | halved | Machine time: median 34 s per comment (90th percentile 61 s). Human time: **pending** | Pending |

**Proxy for "right reference".** A remark pinned on page *p* of a contract document is taken to
concern that document; its right reference is a fragment of that document at page *p* ± 1. This
proxy is favourable by construction: since the second iteration the tool reads the text the
remark is pinned on. It says nothing on whether the two axes of the proposal are right.

## Results by iteration (contract-document set, 202 remarks)

| | 1: baseline | 2: pinned text + temperature 0 | 3: citations located modulo line breaks |
|---|---|---|---|
| At least one axis determined | 34 | 66 | **94 (47 %)** |
| Both axes determined | 31 | 47 | **68 (34 %)** |
| Right page among the 8 candidates | 72 (36 %) | 171 (85 %) | 171 (85 %) |
| Comments citing | 35 | 67 | 94 |
| Citation on the right page (proxy) | 10 | 51 | **76** |
| Rejected by the guards | 45 | 69 | 42 (21 %) |
| Same axes when assessed again, among pairs not undetermined twice | 1 / 10 | 1 / 16 | 7 / 24 |
| Median time per call | 10 s | 40 s | 34 s |

Drawings set (69 callouts), last iteration: 4 comments with both axes determined, 5 with one axis,
9 citing, 11 rejected by the guards, 49 left undetermined by the model. Iterations 2 and 3 changed
nothing there.

## Errors by cause

Individual errors are not described: describing them would quote client content. Classes and
counts, last iteration:

- **Extraction.** No miss detected mechanically. About a tenth of the extracted comments are 1 character
  long (numbering marks); the median is 22 characters.
- **Search.** For 31 of the 202 contract-document remarks, the passage they are pinned on is not
  among the 8 candidates. For drawings, the remark is a few words and the search has little to
  work with.
- **Reasoning.** 64 contract-document remarks left undetermined by the model on both axes; 42
  answers rejected by the guards (24 inexact or unsent citations, 16 unsupported references in
  the reply, 4 verdict words, some cumulated); 2 provider errors. Instability: when the model takes
  a position, a second run gives the same two axes in 7 of 24 cases. Temperature 0 did not fix
  it.
- **Missing source.** Drawings: the meaning of a callout lies in the drawing it points at; drawing
  labels are vector graphics, with no readable text (first trial: 57 of 69 callouts without
  support). English contract documents are not read.

## Defects found by the trial and fixed

- Control characters (NUL) in a contract document made its import fail. Fixed: control characters
  are stripped at every import path.
- Remarks were searched with their own few words only. Fixed: the page text a PDF remark is pinned
  on is kept in its anchor and used for the search and the prompt.
- Two thirds of the rejected citations differed from the fragment by line breaks only. Fixed: the
  fragment's own span is stored (expert review in `docs/reviews/expert-citation-span.md`).

## Not measured

- LLM cost per comment: token usage is not recorded by the adapter.
- Recall of the extraction against a human count of the remarks.
- Correctness of the two axes and relevance of the citations: practitioner judgment.
- Human time of a review cycle, with and without the tool.

## Pending inputs from the maintainer

- [ ] Practitioner judgment of 30 proposals of the contract-document set: axes right or wrong,
  citation relevant or not.
- [ ] Timing of one review cycle with and without the tool.
- [ ] Confirmation of the thresholds by a practitioner.

## Options

Not concluded here; the decision belongs to the maintainer.

1. **Continue v0 on text remarks.** It becomes useful on remarks pinned on text documents, if the
   practitioner's judgment confirms the proxy. Still open: instability, a third of the remarks
   left undetermined, French only.
2. **Change angle towards the next version** described in the PRD: remark threads across returns,
   the contractor's replies and review codes first (no model, no drawing reading needed), then
   drawing reading with OCR, then equipment gap flags.
3. **Stop.** v0 does not meet the threshold on the drawings, which are the core of the sample.
