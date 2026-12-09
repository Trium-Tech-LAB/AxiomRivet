// R46: the reads of one person's deadlines, project after project, each through that person's own
// session: the steering input of R41 and the questions of R14, under row-level security. An
// external account reads no steering (R41), so only its own overdue questions are listed for it.
// R91: the end of a quote's validity is read the same way, and the database gives a row of the
// tender file only to an account that reads it.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { readQuestions } from "../questions/questions.server";
import { parisToday } from "../register/rank";
import { steeringAlerts, steeringLists } from "../steering/build";
import { readSteeringInput } from "../steering/steering.server";
import { all } from "../tags/tags.server";
import { readQuoteValidity } from "../tender/validity.server";
import { type DeadlineLine, projectDeadlines } from "./build";

type Client = SupabaseClient<Database>;

export async function readDeadlines(
  supabase: Client,
  today = parisToday(),
): Promise<DeadlineLine[]> {
  const projects = await all<{ id: string; name: string }>((from, to) =>
    supabase.from("project").select("id, name").order("name").order("id").range(from, to),
  );
  const lines: DeadlineLine[] = [];
  for (const project of projects) {
    const level = await supabase.rpc("access_level", { p_project_id: project.id });
    if (level.error) throw new Error(level.error.message);
    if (level.data === null) continue;
    const input = await readSteeringInput(supabase, project.id, today);
    const lists = input ? steeringLists(input) : null;
    const alerts = input ? steeringAlerts(input) : [];
    // The questions a person reads as the screens show them: a full internal account and a design
    // office's account read them, an account limited to some packages reads none (R14).
    const questions =
      level.data === "full" || level.data === "external"
        ? (await readQuestions(supabase, project.id, today)).filter((q) => q.overdue)
        : [];
    const quotes = await readQuoteValidity(supabase, project.id, today);
    lines.push(...projectDeadlines(project, lists, alerts, questions, quotes));
  }
  return lines;
}
