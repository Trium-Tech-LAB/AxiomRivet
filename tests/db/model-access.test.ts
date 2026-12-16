import { beforeAll, describe, expect, it } from "vitest";
import { assessProject } from "@/lib/assessment/assess.server";
import { stageIntakeFiles } from "@/lib/intake/stage.server";
import { type CandidateFragment, type Prompt, SimulatedModel } from "@/lib/llm";
import { proposeRequirements } from "@/lib/requirements/propose.server";
import { type AccessProject, accessProject } from "./access-setup";
import { must } from "./register-setup";

// R11, expert review: the deployment's model is never called for a design office, and a limited
// account sends the model only what its work packages let it read.

/** The deterministic stand-in, counting every call and the fragments each one received. */
class Counting extends SimulatedModel {
  calls = 0;
  fragments: string[] = [];
  override async assess(prompt: Prompt, candidates: CandidateFragment[]) {
    this.calls++;
    return super.assess(prompt, candidates);
  }
  override async proposeRequirement(prompt: Prompt, fragment: CandidateFragment) {
    this.calls++;
    this.fragments.push(fragment.id);
    return super.proposeRequirement(prompt, fragment);
  }
  override async classifyPiece() {
    this.calls++;
    return super.classifyPiece();
  }
}

let t: AccessProject;
beforeAll(async () => {
  t = await accessProject();
  // The proposals of requirements are a lead's or an approver's: the limited account, a
  // contributor, holds the approver role too, so that what it sends the model can be measured.
  await must(
    t.owner.db.rpc("grant_role", {
      p_project_id: t.projectId,
      p_email: t.limited.email,
      p_role: "approver",
    }),
  );
}, 120_000);

describe("model calls and the access model", () => {
  it("refuses a design office before any call", async () => {
    const model = new Counting();
    await expect(assessProject(t.do1.db, model, t.projectId)).rejects.toThrow(
      /follows every remark/,
    );
    await expect(proposeRequirements(t.do1.db, model, t.projectId)).rejects.toThrow(/proposes/);
    const staged = await stageIntakeFiles(t.do1.db, model, t.projectId, [
      { path: "piece.txt", bytes: new TextEncoder().encode("Article 1.") },
    ]);
    expect(staged).toEqual({ ok: false, error: "forbidden" });
    expect(model.calls).toBe(0);
  });

  it("sends a limited account's proposals only fragments of its work packages", async () => {
    const model = new Counting();
    // It does not follow every remark of the project: no assessment run, and no call for it.
    await expect(assessProject(t.limited.db, model, t.projectId)).rejects.toThrow(
      /follows every remark/,
    );
    expect(model.calls).toBe(0);
    // A change manager limited to A proposes from what it reads: A and the common pieces.
    await proposeRequirements(t.limited.db, model, t.projectId);
    expect(model.calls).toBeGreaterThan(0);
    const readable = new Set(
      (await must(t.limited.db.from("fragment").select("id"))).map((f) => f.id),
    );
    expect(model.fragments.every((id) => readable.has(id))).toBe(true);
    const ofB = await must(
      t.owner.db.from("fragment").select("id").in("document_id", [t.docs.cctpB, t.docs.cctpC]),
    );
    expect(ofB.length).toBeGreaterThan(0);
    expect(ofB.some((f) => model.fragments.includes(f.id))).toBe(false);
  });
});
