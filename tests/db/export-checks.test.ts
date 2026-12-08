import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { translate } from "@/i18n";
import { findBannedWords } from "@/i18n/banned-words";
import { runCheck } from "@/lib/checks/run.server";
import { buildResponseSheet } from "@/lib/export.server";
import { ductCheck, projectWithAirVelocity } from "./checks-setup";
import { newUser, ownerSql, serviceClient } from "./helpers";

describe("the sheet of checks in the export", () => {
  it.each(["en", "fr"] as const)(
    "has one row per check, the rule's status by its assurance, no summary row and no banned verdict word (%s)",
    async (locale) => {
      const { db, userId } = await newUser();
      const s = await projectWithAirVelocity(db);
      const checks = [
        await ductCheck(db, s.projectId, s.requirementId, "0,20"),
        await ductCheck(db, s.projectId, s.requirementId, "0,18"),
      ];
      for (const { checkId } of checks) await runCheck(db, serviceClient(), userId, checkId);
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load((await buildResponseSheet(db, s.projectId, locale)) as never);
      const sheet = workbook.getWorksheet(translate(locale, "export.checksSheet"));
      if (!sheet) throw new Error("no sheet of checks");
      const rows: string[][] = [];
      sheet.eachRow((row) =>
        rows.push((row.values as unknown[]).slice(1).map((v) => String(v ?? ""))),
      );
      // Header and one row per check: nothing states a result for the deliverable or the project.
      expect(rows).toHaveLength(1 + checks.length);
      const states = rows.slice(1).map((r) => r[8]);
      expect(states).toEqual([
        translate(locale, "checks.states.satisfied"),
        translate(locale, "checks.states.violated"),
      ]);
      // Next to the assurance, the rule's status: no rule version is validated here.
      expect(rows[0]?.[12]).toBe(translate(locale, "export.checkHeaders.validation"));
      for (const row of rows.slice(1))
        expect(row[12]).toBe(translate(locale, "validation.ruleIndicative"));
      for (const row of rows)
        for (const cell of row) expect(findBannedWords(cell), cell).toEqual([]);
    },
  );

  // Audit of 1.7: a result that is to revalidate on screen was exported as satisfied.
  it("marks a result to revalidate, with its reason and the result computed before", async () => {
    const { db, userId } = await newUser();
    const s = await projectWithAirVelocity(db);
    const kept = await ductCheck(db, s.projectId, s.requirementId, "0,20");
    await runCheck(db, serviceClient(), userId, kept.checkId);
    const read = async () => {
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load((await buildResponseSheet(db, s.projectId, "en")) as never);
      const sheet = workbook.getWorksheet(translate("en", "export.checksSheet"));
      if (!sheet) throw new Error("no sheet of checks");
      const rows: string[][] = [];
      sheet.eachRow((row) =>
        rows.push((row.values as unknown[]).slice(1).map((v) => String(v ?? ""))),
      );
      return rows;
    };
    const before = await read();
    expect(before[0]?.[13]).toBe(translate("en", "export.checkHeaders.revalidation"));
    expect([before[1]?.[8], before[1]?.[13]]).toEqual([
      translate("en", "checks.states.satisfied"),
      "",
    ]);

    // A cause recorded on the result (owner SQL: the application writes it from a trigger).
    const result = await db.from("check_result").select("id").eq("check_id", kept.checkId).single();
    if (!result.data) throw new Error("no result");
    ownerSql(`insert into public.check_revalidation
      (project_id, check_id, result_id, cause, cause_id, reason)
      values ('${s.projectId}', '${kept.checkId}', '${result.data.id}', 'input_value',
        gen_random_uuid(), 'Fabricated reason')`);
    const after = await read();
    expect(after[1]?.[8]).toBe(translate("en", "checks.states.to_revalidate"));
    expect(after[1]?.[13]).toContain("Fabricated reason");
    // The result is still told, as the one computed before the change.
    expect(after[1]?.[13]).toContain(
      translate("en", "export.resultBeforeChange").replace(
        "{state}",
        translate("en", "checks.states.satisfied"),
      ),
    );
  });
});
