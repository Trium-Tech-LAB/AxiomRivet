// R117: the search screen's reformulation is a model call; it runs only for a member of the
// project searched. Any other signed-in account gets the plain search, and no model is called.
// The arms are passed by the test, never switched on the deployment; the model is a stub.
import { beforeAll, describe, expect, it } from "vitest";
import type { Prompt, ReformulationModel } from "@/lib/llm";
import { searchProjectWith } from "@/lib/search/screen.server";
import { type Db, newUser } from "./helpers";

let owner: Db;
let stranger: Db;
let projectId: string;

/** A reformulation stub that records each question it is asked. */
const recording = (calls: string[]) => async (): Promise<ReformulationModel> => ({
  model: "stub-reformulation",
  async reformulate(_prompt: Prompt, question: string) {
    calls.push(question);
    return { variants: ["centrale de traitement d'air"] };
  },
});

// Each search its own words: variants already written for the same words are read again, not asked.
const search = (db: Db, calls: string[], q: string, id = projectId) =>
  searchProjectWith(
    db,
    id,
    { q },
    { arms: ["reformulation"], mode: "full_text", reformulate: recording(calls) },
  );

beforeAll(async () => {
  const [a, b] = await Promise.all([newUser(), newUser()]);
  owner = a.db;
  stranger = b.db;
  const { data, error } = await owner
    .from("project")
    .insert({ name: "Reformulation access test" })
    .select()
    .single();
  if (error) throw error;
  projectId = data.id;
});

describe("the search screen's reformulation", () => {
  it("calls the model for a member of the project", async () => {
    const calls: string[] = [];
    const { search: ran } = await search(owner, calls, `CTA hall ${crypto.randomUUID()}`);
    expect(calls).toHaveLength(1);
    expect(ran.variants?.texts).toEqual(["centrale de traitement d'air"]);
  });

  it("gives an account outside the project the plain search, without a model call", async () => {
    const calls: string[] = [];
    const { hits, search: ran } = await search(stranger, calls, `CTA hall ${crypto.randomUUID()}`);
    expect(calls).toEqual([]);
    expect(ran.variants).toBeNull();
    expect(hits).toEqual([]);
  });

  it("calls no model for a project that does not exist", async () => {
    const calls: string[] = [];
    const { search: ran } = await search(
      owner,
      calls,
      `CTA hall ${crypto.randomUUID()}`,
      "00000000-0000-4000-8000-000000000000",
    );
    expect(calls).toEqual([]);
    expect(ran.variants).toBeNull();
  });
});
