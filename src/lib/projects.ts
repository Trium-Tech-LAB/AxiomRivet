import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { PROJECT_SETTINGS, type SettingsTaken } from "./project-settings";
import { requireUser } from "./supabase.server";

export const listProjects = createServerFn({ method: "GET" }).handler(async () => {
  const { supabase } = await requireUser();
  const { data, error } = await supabase
    .from("project")
    .select("id, name, created_at")
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return data;
});

export const getProject = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { data: project, error } = await supabase
      .from("project")
      .select("id, name, owner_id")
      .eq("id", data.projectId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!project) throw new Error("Project not found");
    return project;
  });

/** The projects the caller administers, whose settings a new project may take (R105). */
export const listSettingsSources = createServerFn({ method: "GET" }).handler(async () => {
  const { supabase } = await requireUser();
  const { data, error } = await supabase.rpc("settings_source_projects");
  if (error) throw new Error(error.message);
  return data.map((p) => ({ id: p.id, name: p.name }));
});

export const createProject = createServerFn({ method: "POST" })
  .validator(
    z.object({
      name: z.string().trim().min(1).max(200),
      // R105: settings taken from an earlier project, each chosen by the person.
      settingsFrom: z
        .object({
          projectId: z.uuid(),
          settings: z.array(z.enum(PROJECT_SETTINGS)).min(1).max(PROJECT_SETTINGS.length),
        })
        .optional(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { data: project, error } = await supabase
      .from("project")
      .insert({ name: data.name })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    if (!data.settingsFrom) return { id: project.id, taken: null, takeFailed: false };
    // The project exists whatever happens next: a refusal is shown, never hidden.
    const taken = await supabase.rpc("copy_project_settings", {
      p_target: project.id,
      p_source: data.settingsFrom.projectId,
      p_settings: data.settingsFrom.settings,
    });
    if (taken.error) {
      console.warn(`project settings were not taken (${taken.error.code})`);
      return { id: project.id, taken: null, takeFailed: true };
    }
    return { id: project.id, taken: taken.data as SettingsTaken, takeFailed: false };
  });
