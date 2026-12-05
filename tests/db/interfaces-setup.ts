import { piece } from "./access-setup";
import { newUser } from "./helpers";
import { must } from "./register-setup";

// R38: two fabricated CCTPs of two work packages that both put the fans' power connection on
// themselves (an overlap once a person merges the two proposals), shared by the end-to-end test.

export const INTERFACE_TEXT = {
  own: "Le raccordement electrique des ventilateurs de desenfumage est a la charge du present lot, en coordination avec le lot 12.",
  other:
    "Le raccordement electrique des ventilateurs de desenfumage du lot 07 est a la charge du present lot.",
};

export async function interfaceProject() {
  const owner = await newUser();
  const { id: projectId } = await must(
    owner.db.from("project").insert({ name: "Interfaces" }).select("id").single(),
  );
  const create = (code: string, name: string, trade: "hvac" | "electrical_power") =>
    must(
      owner.db.rpc("create_work_package", {
        p_project_id: projectId,
        p_code: code,
        p_name: name,
        p_trade: trade,
      }),
    );
  const cvc = await create("07", "Ventilation desenfumage", "hvac");
  const elec = await create("12", "Electricite courants forts", "electrical_power");
  await piece(owner.db, projectId, "cctp", [cvc], INTERFACE_TEXT.own);
  await piece(owner.db, projectId, "cctp", [elec], INTERFACE_TEXT.other);
  return { owner, projectId, cvc, elec };
}
