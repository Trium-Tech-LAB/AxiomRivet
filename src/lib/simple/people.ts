import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "../supabase.server";
import type { ProjectRole } from "../workflow/workflow";

/**
 * The members of a project with their roles, as `project_members` lists them to the caller: the
 * simple interface names who did each step of an entry and who else may approve it. A reading
 * only; the database decides every act.
 */
export const getProjectPeople = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase, user } = await requireUser();
    const members = await supabase.rpc("project_members", { p_project_id: data.projectId });
    if (members.error) throw new Error(members.error.message);
    const people = new Map<string, { userId: string; email: string; roles: ProjectRole[] }>();
    for (const m of members.data ?? []) {
      const person = people.get(m.user_id) ?? { userId: m.user_id, email: m.email, roles: [] };
      person.roles.push(m.role);
      people.set(m.user_id, person);
    }
    return { me: user.id, people: [...people.values()] };
  });
