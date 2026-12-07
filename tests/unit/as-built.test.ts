import { describe, expect, it } from "vitest";
import { archivePaths, buildIndex, type EntryIn, revisionKey } from "@/lib/as-built/build";

// R45: the as-built index from the register's own states. Pure.

const entry = (over: Partial<EntryIn>): EntryIn => ({
  entryId: "e1",
  workPackageId: "wpA",
  code: "E1",
  title: "Note",
  derivedStatus: "to_do",
  derivedReason: "no_submission",
  recordedStatus: null,
  recordedReason: null,
  latestRevision: null,
  latestCode: null,
  currentIndex: null,
  ...over,
});

describe("as-built index", () => {
  it("says when a person, not the client's code, validated an entry, and shows no code", () => {
    const index = buildIndex(
      [
        entry({
          recordedStatus: "validated",
          recordedReason: "Accepted at the site meeting",
          latestRevision: "A",
          latestCode: "VAO",
          derivedStatus: "in_progress",
          derivedReason: "resubmit",
        }),
      ],
      new Map(),
      new Map(),
    );
    expect(index.lines).toEqual([
      expect.objectContaining({ revision: "A", basis: "recorded", reviewCode: null, file: null }),
    ]);
  });

  it("keeps apart an entry a person recorded as in progress, whatever its code says", () => {
    const index = buildIndex(
      [
        entry({
          derivedStatus: "validated",
          derivedReason: "accepted",
          latestRevision: "B",
          latestCode: "VSO",
          recordedStatus: "in_progress",
          recordedReason: "Withdrawn by the client",
        }),
      ],
      new Map(),
      new Map([
        [
          revisionKey("e1", "B"),
          { documentId: "d", fileName: "n.pdf", sha256: "a".repeat(64), storagePath: "p" },
        ],
      ]),
    );
    expect(index.lines).toEqual([]);
    expect(index.apart).toEqual([
      expect.objectContaining({
        status: "in_progress",
        reason: { recorded: "Withdrawn by the client" },
      }),
    ]);
  });

  it("names archive paths per package without collision or separator", () => {
    const file = (fileName: string) => ({
      documentId: fileName,
      fileName,
      sha256: "a".repeat(64),
      storagePath: "p",
    });
    const line = (entryId: string, code: string, fileName: string) => ({
      entryId,
      workPackageId: "wpA",
      code,
      title: "",
      revision: "A",
      depositedOn: null,
      returnedOn: null,
      reviewCode: "VSO",
      basis: "review_code" as const,
      file: file(fileName),
    });
    const paths = archivePaths(
      [line("1", "E1", "note.pdf"), line("2", "E2", "note.pdf"), line("3", "E3", "../x/y.pdf")],
      () => "A",
    );
    expect([...paths.values()]).toEqual(["A/note.pdf", "A/E2_A_note.pdf", "A/__x_y.pdf"]);
  });
});
