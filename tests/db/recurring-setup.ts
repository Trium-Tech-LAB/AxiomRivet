import { addExternal } from "./access-setup";
import { newUser } from "./helpers";
import { deposit, importReturn, must, newEntry, registerTeam } from "./register-setup";

// R37b: fabricated remarks of two projects of one owner, two of them planted as the same remark
// raised on different deliverables, shared by the database test and the end-to-end test.

export const PLANTED = {
  first: "Indiquer le calorifuge des gaines de soufflage en faux plafond.",
  second: "Préciser le calorifuge des gaines de soufflage en faux plafond.",
  other: "Le débit du hall est à reprendre.",
};

export async function recurringProjects() {
  const team = await registerTeam();
  const solo = await newUser();
  const p2 = await must(
    team.owner.db.from("project").insert({ name: "Recurring B" }).select("id").single(),
  );
  for (const [who, role] of [
    [team.checker, "checker"],
    [team.approver, "approver"],
  ] as const)
    await must(
      team.owner.db.rpc("grant_role", { p_project_id: p2.id, p_email: who.email, p_role: role }),
    );
  // An account of the first project only, with a role that works on remarks.
  await must(
    team.owner.db.rpc("grant_role", {
      p_project_id: team.projectId,
      p_email: solo.email,
      p_role: "checker",
    }),
  );
  // A design office of the first project: an external account.
  const office = await newUser();
  const wp = await must(
    team.owner.db.rpc("create_work_package", {
      p_project_id: team.projectId,
      p_code: "CVC",
      p_name: "Lot CVC",
      p_trade: "hvac",
    }),
  );
  const party = await must(
    team.owner.db.rpc("create_party", { p_project_id: team.projectId, p_name: "BE Exemple" }),
  );
  await addExternal(team.owner.db, party, office.email, [wp]);
  const t2 = { ...team, projectId: p2.id };
  const e1 = await newEntry(team.owner.db, team.projectId, "NDC-RC-01", { kind: "drawing" });
  const e2 = await newEntry(team.owner.db, p2.id, "NDC-RC-02", { kind: "drawing" });
  await deposit(team, e1, "A");
  await deposit(t2, e2, "A");
  const r1 = await importReturn(team.owner.db, team.projectId, "NDC-RC-01", "A", null, [
    PLANTED.first,
    PLANTED.other,
  ]);
  const r2 = await importReturn(team.owner.db, p2.id, "NDC-RC-02", "A", null, [PLANTED.second]);
  const ids = async (documentId: string) =>
    (
      await must(
        team.owner.db.from("comment").select("id").eq("document_id", documentId).order("ordinal"),
      )
    ).map((c) => c.id);
  const [first, other] = (await ids(r1)) as [string, string];
  const [second] = (await ids(r2)) as [string];
  // An entry of the first project at verification, for the checklist.
  const atVerification = await newEntry(team.owner.db, team.projectId, "NDC-RC-03", {
    kind: "drawing",
  });
  return {
    ...team,
    solo,
    office,
    p1: team.projectId,
    p2: p2.id,
    remarks: { first, second, other },
    atVerification,
  };
}
