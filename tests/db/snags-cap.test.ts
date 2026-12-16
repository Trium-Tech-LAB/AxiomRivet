import { describe, expect, it } from "vitest";
import { importSnagList } from "@/lib/snags/import.server";
import { readSnags } from "@/lib/snags/snags.server";
import { registerTeam } from "./register-setup";
import { mapping, workbook } from "./snag-setup";

// R104 at the cap: a list of 5,000 snags imported and read, each call within authenticated's 8 s
// statement timeout. A bound in time, so this file runs alone (vitest.config.ts), as the policy
// timing of R11 does: next to the Lean tests, which compile in parallel on every core of the CI
// runner, the import ran past the timeout although it takes about 2 s on its own.

describe("R104 at the cap", () => {
  it("imports a list of 5,000 snags and reads them within the statement timeout", async () => {
    const team = await registerTeam();
    const rows = Array.from({ length: 5000 }, (_, i) => [
      `R-${i + 1}`,
      `Réserve ${i + 1}`,
      i % 2 ? "CVC" : null,
      "31/01/2027",
    ]);
    const bytes = await workbook(rows);
    const started = Date.now();
    const done = await importSnagList(team.owner.db, team.projectId, "big.xlsx", bytes, mapping);
    expect(done).toMatchObject({ ok: true, read: 5000 });
    const read = await readSnags(team.owner.db, team.projectId);
    expect(read).toHaveLength(5000);
    // Each call runs under authenticated's 8 s statement timeout (measured locally: the import
    // about 2 s with the reading of the sheet, the five pages of the read about 1.4 s).
    expect(Date.now() - started).toBeLessThan(60_000);
  }, 120_000);
});
