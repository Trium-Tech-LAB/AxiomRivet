import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { REPO_ROOT, run } from "../../evals/lib/run.ts";
import { SCRIPTED_PIPELINE_EXPECTED, scriptedRun } from "../../evals/lib/scripted.ts";
import { findCandidates } from "../../src/lib/assessment/assess.server.ts";
import { importCommentFile } from "../../src/lib/comments/import.server.ts";
import { importSpecificationFile } from "../../src/lib/specification/import.server.ts";
import { CCTP_NUMBERED, EVAL_SET, VISA_XLSX } from "../fixtures/expected";
import { newUser } from "./helpers.ts";

const files = join(REPO_ROOT, "tests/fixtures/files");
const bytes = (name: string) => new Uint8Array(readFileSync(join(files, name)));

describe("scripted pipeline pass on the fictional set (audit finding 2)", () => {
  it("scores measure 2 exactly as pinned: search, prompt plumbing and guards are covered", async () => {
    const { score } = await run(
      scriptedRun(join(files, EVAL_SET.reference), join(files, "no-such.citations.xlsx")),
    );
    expect({ right: score.m2.right, total: score.m2.total }).toEqual(SCRIPTED_PIPELINE_EXPECTED);
  });
});

describe("injected instruction of the end-to-end journey (audit finding 8)", () => {
  // Confirmed: the injected comment matches no fragment, so the journey's "undetermined" check
  // proves that no model call happens, not that an instruction is contained. Containment with
  // candidates sent to the model is pinned in tests/db/assess.test.ts
  // ("adversarial assessments end undetermined, without citation").
  it("reaches no candidate fragment: the end-to-end check is not a containment proof", async () => {
    const { db } = await newUser();
    const project = await db
      .from("project")
      .insert({ name: "Injection candidates" })
      .select()
      .single();
    if (project.error) throw project.error;
    const spec = await importSpecificationFile(db, project.data.id, {
      name: CCTP_NUMBERED.file,
      type: "application/pdf",
      bytes: bytes(CCTP_NUMBERED.file),
    });
    expect(spec.ok).toBe(true);
    const visa = await importCommentFile(
      db,
      project.data.id,
      { name: VISA_XLSX.file, type: "application/octet-stream", bytes: bytes(VISA_XLSX.file) },
      { type: "review_sheet", sheet: VISA_XLSX.commentSheet, mapping: { comment: "C" } },
    );
    expect(visa.ok).toBe(true);
    const injected = VISA_XLSX.comments.find((c) => c.cell === VISA_XLSX.injectedInstructionCell);
    if (!injected) throw new Error("Injected comment missing from the fixture ground truth");
    const candidates = await findCandidates(db, project.data.id, injected.text);
    expect(candidates).toHaveLength(0);
  });
});
