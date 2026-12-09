import { createServerFn } from "@tanstack/react-start";
import { getCookie, getRequestHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { LOCALE_COOKIE, negotiateLocale } from "@/i18n";
import { must } from "../orders/orders.server";
import { readUpload, type UploadErrorCode } from "../specification/import.server";
import { requireUser } from "../supabase.server";
import { exportPmQuestions, fillPmSheet } from "./export.server";
import { readPmQuestions } from "./pm-questions.server";
import { pmSheetColumnsSchema } from "./sheet";
import { countPmQuestions, PM_FILTERS } from "./state";

// R94: questions to the project manager, raised by one of our accounts from a passage, a remark,
// a deliverable, a finding of the baseline review or a design office's question (the relay). The
// database decides who raises, records and reads; the tool sends nothing.

/** A database refusal, as a code the screen translates. */
export function pmRefusal(code: string | undefined) {
  switch (code) {
    case "42501":
      return "forbidden" as const;
    case "23514":
      return "notSubstring" as const;
    case "AR200":
      return "source" as const;
    case "AR201":
      return "workPackages" as const;
    case "AR202":
      return "state" as const;
    case "AR203":
      return "relayed" as const;
    case "AR204":
      return "noAnswer" as const;
    default:
      return "invalid" as const;
  }
}
export type PmRefusal = ReturnType<typeof pmRefusal>;
const outcome = (error: { code?: string } | null) =>
  error ? { ok: false as const, error: pmRefusal(error.code) } : { ok: true as const };

export const pmQuestionsSearch = z.object({
  state: z.enum(PM_FILTERS).optional(),
  wp: z.string().optional(),
  // The source of a question to raise, from the screen that links here.
  fragment: z.uuid().optional(),
  remark: z.uuid().optional(),
  entry: z.uuid().optional(),
  finding: z.uuid().optional(),
  relay: z.uuid().optional(),
});
export type PmQuestionsSearch = z.infer<typeof pmQuestionsSearch>;

const sourceInput = z.object({
  fragment: z.uuid().optional(),
  remark: z.uuid().optional(),
  entry: z.uuid().optional(),
  finding: z.uuid().optional(),
  relay: z.uuid().optional(),
});

/** What a new question is raised from, as the caller reads it, with the packages it suggests. */
async function readSource(
  supabase: Awaited<ReturnType<typeof requireUser>>["supabase"],
  s: z.infer<typeof sourceInput>,
) {
  if (s.fragment) {
    const f = (
      await supabase
        .from("fragment")
        .select("id, text, document(file_name, document_work_package(work_package_id))")
        .eq("id", s.fragment)
        .maybeSingle()
    ).data;
    return f
      ? {
          kind: "passage" as const,
          id: f.id,
          label: f.document?.file_name ?? "",
          text: f.text,
          workPackageIds: (f.document?.document_work_package ?? []).map((l) => l.work_package_id),
        }
      : null;
  }
  if (s.remark) {
    const c = (
      await supabase
        .from("comment")
        .select("id, ordinal, original_text, work_package_id, document(file_name)")
        .eq("id", s.remark)
        .maybeSingle()
    ).data;
    return c
      ? {
          kind: "remark" as const,
          id: c.id,
          label: `${c.document?.file_name ?? ""} #${c.ordinal}`,
          text: c.original_text,
          workPackageIds: c.work_package_id ? [c.work_package_id] : [],
        }
      : null;
  }
  if (s.entry) {
    const e = (
      await supabase
        .from("register_entry")
        .select("id, code, title, work_package_id")
        .eq("id", s.entry)
        .maybeSingle()
    ).data;
    return e
      ? {
          kind: "entry" as const,
          id: e.id,
          label: `${e.code} ${e.title}`,
          text: null,
          workPackageIds: e.work_package_id ? [e.work_package_id] : [],
        }
      : null;
  }
  if (s.finding) {
    const f = (
      await supabase
        .from("baseline_finding")
        .select("id, kind, work_package_id")
        .eq("id", s.finding)
        .maybeSingle()
    ).data;
    return f
      ? {
          kind: "finding" as const,
          id: f.id,
          label: f.kind as string,
          text: null,
          workPackageIds: f.work_package_id ? [f.work_package_id] : [],
        }
      : null;
  }
  if (s.relay) {
    const q = (
      await supabase
        .from("question")
        .select("id, body, entry_id, party(name), register_entry(work_package_id)")
        .eq("id", s.relay)
        .eq("asked_by", "party")
        .maybeSingle()
    ).data;
    return q
      ? {
          kind: "relay" as const,
          id: q.id,
          label: q.party?.name ?? "",
          text: q.body,
          workPackageIds: q.register_entry?.work_package_id
            ? [q.register_entry.work_package_id]
            : [],
        }
      : null;
  }
  return null;
}
export type PmSourcePreview = NonNullable<Awaited<ReturnType<typeof readSource>>>;

/** The questions, the counts of each filter, and what the caller may raise and record. */
export const getPmQuestions = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid(), source: sourceInput }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const p = { p_project_id: data.projectId };
    const [level, roles, access, packages, questions, template, changeOrders, source] =
      await Promise.all([
        supabase.rpc("access_level", p),
        supabase.rpc("my_roles", p),
        supabase.rpc("my_access", p),
        supabase
          .from("work_package")
          .select("id, code, name")
          .eq("project_id", data.projectId)
          .order("code"),
        readPmQuestions(supabase, data.projectId),
        supabase
          .from("pm_question_sheet_template")
          .select("columns")
          .eq("project_id", data.projectId)
          .order("seq", { ascending: false })
          .limit(1)
          .maybeSingle(),
        supabase
          .from("change_order")
          .select("document_id, number")
          .eq("project_id", data.projectId)
          .order("number"),
        readSource(supabase, data.source),
      ]);
    const myRoles = new Set(must(roles) as string[]);
    const actorRoles = ["administrator", "change_manager", "producer", "checker", "approver"];
    const internal = level.data === "full" || level.data === "limited";
    // The database decides; this only hides the forms from those it would refuse.
    const canRaise = internal && actorRoles.some((r) => myRoles.has(r));
    const canMap = internal && (myRoles.has("administrator") || myRoles.has("change_manager"));
    const scoped = new Set(must(access).flatMap((a) => a.work_package_ids));
    const choosable = must(packages).filter((w) => level.data === "full" || scoped.has(w.id));
    const parsed = template.data ? pmSheetColumnsSchema.safeParse(template.data.columns) : null;
    return {
      internal,
      canRaise,
      canMap,
      canLink: canMap,
      packages: choosable,
      questions,
      counts: countPmQuestions(questions),
      sheetColumns: parsed?.success ? parsed.data : null,
      changeOrders: must(changeOrders).map((c) => ({ id: c.document_id, number: c.number })),
      source: canRaise ? source : null,
    };
  });

export const raisePmQuestionFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      projectId: z.uuid(),
      body: z.string().trim().min(1).max(8000),
      dueOn: z.iso.date(),
      workPackageIds: z.array(z.uuid()).max(100),
      source: z.discriminatedUnion("kind", [
        z.object({
          kind: z.literal("passage"),
          id: z.uuid(),
          passage: z.string().min(1).max(4000),
        }),
        z.object({ kind: z.literal("remark"), id: z.uuid() }),
        z.object({ kind: z.literal("entry"), id: z.uuid() }),
        z.object({ kind: z.literal("finding"), id: z.uuid() }),
        z.object({ kind: z.literal("relay"), id: z.uuid() }),
      ]),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { source } = data;
    const { error } = await supabase.rpc("raise_pm_question", {
      p_project_id: data.projectId,
      p_body: data.body,
      p_due_on: data.dueOn,
      p_work_package_ids: data.workPackageIds,
      p_fragment_id: source.kind === "passage" ? source.id : undefined,
      // Fragments are stored NFC: the cited passage compares byte for byte with them.
      p_passage: source.kind === "passage" ? source.passage.normalize("NFC") : undefined,
      p_comment_id: source.kind === "remark" ? source.id : undefined,
      p_entry_id: source.kind === "entry" ? source.id : undefined,
      p_finding_id: source.kind === "finding" ? source.id : undefined,
      p_relayed_question_id: source.kind === "relay" ? source.id : undefined,
    });
    return outcome(error);
  });

export const recordPmStateFn = createServerFn({ method: "POST" })
  .validator(
    z.discriminatedUnion("status", [
      z.object({ questionId: z.uuid(), status: z.literal("sent"), on: z.iso.date() }),
      z.object({
        questionId: z.uuid(),
        status: z.literal("answered"),
        on: z.iso.date(),
        body: z.string().trim().min(1).max(8000),
        cited: z.object({ fragmentId: z.uuid(), passage: z.string().min(1).max(4000) }).optional(),
      }),
      z.object({ questionId: z.uuid(), status: z.literal("closed") }),
      z.object({ questionId: z.uuid(), status: z.literal("open"), dueOn: z.iso.date() }),
    ]),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("record_pm_question_state", {
      p_question_id: data.questionId,
      p_status: data.status,
      p_stated_on: data.status === "sent" || data.status === "answered" ? data.on : undefined,
      p_body: data.status === "answered" ? data.body : undefined,
      p_fragment_id: data.status === "answered" ? data.cited?.fragmentId : undefined,
      p_passage: data.status === "answered" ? data.cited?.passage.normalize("NFC") : undefined,
      p_due_on: data.status === "open" ? data.dueOn : undefined,
    });
    return outcome(error);
  });

export const markPmAnswerFn = createServerFn({ method: "POST" })
  .validator(z.object({ questionId: z.uuid(), changesContract: z.boolean() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("mark_pm_answer_contract", {
      p_question_id: data.questionId,
      p_changes_contract: data.changesContract,
    });
    return outcome(error);
  });

export const linkPmChangeOrderFn = createServerFn({ method: "POST" })
  .validator(z.object({ questionId: z.uuid(), documentId: z.uuid(), linked: z.boolean() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("link_pm_question_change_order", {
      p_question_id: data.questionId,
      p_document_id: data.documentId,
      p_linked: data.linked,
    });
    return outcome(error);
  });

const localeNow = () =>
  negotiateLocale(getCookie(LOCALE_COOKIE), getRequestHeader("accept-language"));

/** The waiting questions as a workbook, in the locale active now, as base64 for the browser. */
export const exportPmQuestionsFn = createServerFn({ method: "POST" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const file = await exportPmQuestions(
      await readPmQuestions(supabase, data.projectId),
      localeNow(),
    );
    return { fileName: file.fileName, base64: Buffer.from(file.bytes).toString("base64") };
  });

const formData = (data: unknown) => {
  if (!(data instanceof FormData)) throw new Error("Expected form data");
  return data;
};

/** The project's own question sheet, uploaded, with the waiting questions written in. */
export const fillPmSheetFn = createServerFn({ method: "POST" })
  .validator(formData)
  .handler(
    async ({
      data,
    }): Promise<
      | {
          ok: true;
          base64: string;
          fileName: string;
          updated: number;
          added: number;
          notWritten: string[];
        }
      | { ok: false; error: UploadErrorCode | "noTemplate" | "layoutChanged" | "unreadable" }
    > => {
      const { supabase } = await requireUser();
      const upload = await readUpload(data);
      if (upload.error !== null) return { ok: false, error: upload.error };
      const template = (
        await supabase
          .from("pm_question_sheet_template")
          .select("columns")
          .eq("project_id", upload.projectId)
          .order("seq", { ascending: false })
          .limit(1)
          .maybeSingle()
      ).data;
      const columns = template ? pmSheetColumnsSchema.safeParse(template.columns) : null;
      if (!columns?.success) return { ok: false, error: "noTemplate" };
      const filled = await fillPmSheet(
        upload.bytes,
        columns.data,
        await readPmQuestions(supabase, upload.projectId),
        localeNow(),
      );
      if (!filled.ok) return filled;
      const { bytes, ...rest } = filled;
      return {
        ...rest,
        fileName: upload.file.name,
        base64: Buffer.from(bytes).toString("base64"),
      };
    },
  );

export const savePmSheetTemplateFn = createServerFn({ method: "POST" })
  .validator(z.object({ projectId: z.uuid(), columns: pmSheetColumnsSchema }))
  .handler(
    async ({ data }): Promise<{ ok: true } | { ok: false; error: "forbidden" | "sameHeader" }> => {
      const { supabase } = await requireUser();
      const headers = Object.values(data.columns).map((c) => c.header);
      if (new Set(headers).size < headers.length) return { ok: false, error: "sameHeader" };
      const saved = await supabase.rpc("save_pm_question_sheet_template", {
        p_project_id: data.projectId,
        p_columns: data.columns,
      });
      if (saved.error?.code === "42501") return { ok: false, error: "forbidden" };
      if (saved.error) throw new Error(saved.error.message);
      return { ok: true };
    },
  );
