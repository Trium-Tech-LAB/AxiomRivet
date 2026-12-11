import { execFileSync } from "node:child_process";
import { beforeAll, describe, expect, it } from "vitest";
import { readTenderFile } from "@/lib/tender/view.server";
import { DB_URL, newUser, ownerSql } from "./helpers";
import { must } from "./register-setup";

// R86: the tender file's screen on a large file. More pieces than one page of the API holds
// (PGRST_DB_MAX_ROWS = 1000), and more digests than fit in one query string: every piece, its
// counts and its work packages are read, and the pieces that are also in the contract baseline
// are found among all of them.

const PIECES = 1250;
/** Pieces whose bytes are also a piece of the signed baseline: early, past one page, last. */
const IN_BASELINE = [3, 1001, PIECES];

let owner: Awaited<ReturnType<typeof newUser>>;
let projectId: string;
let workPackage: string;

/** As the database owner, acting for the project's owner: a baseline entry records who added it. */
const asOwnerSql = (query: string) =>
  execFileSync("psql", [DB_URL, "-v", "ON_ERROR_STOP=1", "-Atc", query], {
    encoding: "utf8",
    env: {
      ...process.env,
      PGOPTIONS: `-c request.jwt.claims={"sub":"${owner.userId}","role":"authenticated"}`,
    },
  }).trim();

/** The fabricated digest of the piece at this position (1-based). */
const shaOf = (n: number) =>
  ownerSql(`select encode(sha256(convert_to('fabricated tender piece ${n}', 'UTF8')), 'hex')`);

beforeAll(async () => {
  owner = await newUser();
  ({ id: projectId } = await must(
    owner.db.from("project").insert({ name: "Large tender file" }).select("id").single(),
  ));
  workPackage = await must(
    owner.db.rpc("create_work_package", {
      p_project_id: projectId,
      p_code: "A",
      p_name: "Lot A",
      p_trade: "hvac",
    }),
  );
  // Written as the database owner, in one statement per table: the importer would take minutes
  // for as many files, and what is tested here is the reading.
  ownerSql(`
    insert into public.tender_piece (project_id, kind, file_name, sha256, storage_path, created_by)
    select '${projectId}', 'supplier_quote', 'Devis ' || n || '.pdf', d, '${projectId}/' || d,
      '${owner.userId}'
    from generate_series(1, ${PIECES}) n,
      lateral encode(sha256(convert_to('fabricated tender piece ' || n, 'UTF8')), 'hex') d
    order by n;
    insert into public.tender_fragment (project_id, piece_id, ordinal, text, sheet, row_number,
      price_state)
    select project_id, id, 0, 'Fabricated row', 'Sheet1', 1, 'filled'
    from public.tender_piece where project_id = '${projectId}';
    insert into public.tender_piece_work_package (project_id, piece_id, work_package_id)
    select project_id, id, '${workPackage}' from public.tender_piece
    where project_id = '${projectId}';
    insert into public.tender_piece_standing (project_id, piece_id, standing, created_by)
    select project_id, id, 'internal', '${owner.userId}' from public.tender_piece
    where project_id = '${projectId}';`);
  for (const n of IN_BASELINE) {
    const sha = shaOf(n);
    asOwnerSql(`insert into public.document (project_id, type, file_name, sha256, storage_path,
      piece_kind, phase) values ('${projectId}', 'specification', 'Signed ${n}.pdf', '${sha}',
      '${projectId}/${sha}', 'cctp', 'contract')`);
  }
}, 120_000);

describe("the tender file's screen on more pieces than one page", () => {
  it("reads every piece, its counts and its work packages, and finds those in the baseline", async () => {
    const file = await readTenderFile(owner.db, projectId);
    expect(file?.pieces).toHaveLength(PIECES);
    // In import order, the last one included.
    expect(file?.pieces.at(-1)?.fileName).toBe(`Devis ${PIECES}.pdf`);
    expect(new Set(file?.pieces.map((p) => p.id)).size).toBe(PIECES);
    for (const piece of file?.pieces ?? []) {
      expect(piece).toMatchObject({
        fragments: 1,
        prices: { filled: 1, empty: 0, mention: 0, unread: 0 },
        workPackageIds: [workPackage],
        standing: "internal",
      });
    }
    expect(file?.pieces.filter((p) => p.inBaseline).map((p) => p.fileName)).toEqual(
      IN_BASELINE.map((n) => `Devis ${n}.pdf`),
    );
  }, 60_000);
});
