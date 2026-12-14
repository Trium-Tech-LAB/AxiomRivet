import { z } from "zod";
import { en } from "../../i18n/en";
import { assessComment } from "../assessment/assess.server";
import { askQuestion } from "../assistant/assistant.server";
import { readExchanges } from "../assistant/exchanges.server";
import { ASSISTANT_PIECE_KINDS, askSchema } from "../assistant/screen";
import { ASSISTANT_PHASES, MAX_QUESTION_CHARS } from "../assistant/values";
import { checkRefusal } from "../checks/checks";
import { runCheck } from "../checks/run.server";
import { searchArmsInForce } from "../search/arms.server";
import { serviceClient } from "../service.server";
import { type ApiCall, type Endpoint, endpoint } from "./endpoint";
import type { Allowlist } from "./guard";
import { badRequest, notFound } from "./query";
import { snakeKeys } from "./read.server";
import * as R from "./responses";

/**
 * R121: the API's analysis endpoints. Each runs the screen's own server code with the token's
 * session, counts against the deployment's model cap as the screen does, and stores what the
 * screen stores: a question to the assistant, a model proposal on a remark, a check's result.
 * Nothing is validated: the database refuses any other write of an API session (migration
 * 20270211100800), and an assessment through the API is a model proposal only.
 */

const project = (call: ApiCall) => call.params.projectId ?? "";

/** A code-level value as the API names its identifiers: `skippedHuman` becomes `skipped_human`. */
const snake = (value: string) => value.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

const forbidden = () => Object.assign(new Error("forbidden"), { code: "42501" });

const allow = (tables: string[], rpcs: string[], inserts: string[] = []): Allowlist => ({
  tables: new Set(tables),
  rpcs: new Set(rpcs),
  inserts: new Set(inserts),
});

const questionSchema = z.object({
  question: z.string().trim().min(1).max(MAX_QUESTION_CHARS),
  /** The date the contract baseline is read at. */
  as_of: z.iso.date(),
  phase: z.enum(ASSISTANT_PHASES).nullable().optional(),
  piece_kind: z.enum(ASSISTANT_PIECE_KINDS).nullable().optional(),
  work_package_id: z.uuid().nullable().optional(),
});

// The relations each endpoint's code reads and writes, found by running it and by reading it.
const ASK_TABLES = [
  "assistant_exchange",
  "current_validation",
  "document",
  "fragment",
  "live_fragment",
  "precedence_order",
  "precedence_rank",
  "project",
  "work_package",
];
const ASK_RPCS = [
  "access_level",
  "assistant_search",
  "assistant_sources",
  "change_order_in_force",
  "search_arms",
  "search_words",
];
const ASSESS_TABLES = [
  "citation",
  "comment",
  "comment_ocr",
  "current_assessment",
  "current_validation",
  "document",
  "fragment",
  "live_fragment",
  "precedence_order",
  "precedence_rank",
  "project",
];
const ASSESS_RPCS = [
  "access_level",
  "change_order_in_force",
  "has_role",
  "owns_project",
  "record_assessment",
  "search_arms",
  "search_fragments",
];
const RUN_TABLES = ["rule_check", "displayed_check_result"];
const RUN_RPCS = ["prepare_check_run"];

export const ANALYSIS_ENDPOINTS: Endpoint[] = [
  endpoint({
    // The assistant screen's question (R43): the same search, arms included where on, the same
    // model call and the same checks of its citations; the exchange is stored as the screen's.
    method: "POST",
    path: "/projects/{projectId}/assistant/questions",
    scope: "analyse",
    allow: allow(ASK_TABLES, ASK_RPCS, ["assistant_exchange"]),
    operationId: "askAssistant",
    summary:
      "Asks the project assistant, as its screen does; the exchange is stored for the person.",
    description:
      "One model call of the deployment's model, counted against its cap (429 `model_cap_reached` beyond it, 503 `no_model` with none configured). Each answer sentence is a `lead` in the model's words and its citations, each a `fragment_id` and a `passage` the server checked to be an exact substring of that fragment; a sentence whose citation failed is removed and counted in `removed`. The answer is a proposal (`label`), never a decision.",
    body: questionSchema,
    response: R.ask,
    handle: async (call) => {
      const b = call.b;
      const parsed = askSchema.safeParse({
        projectId: project(call),
        question: b.question,
        asOf: b.as_of,
        phase: b.phase ?? null,
        pieceKind: b.piece_kind ?? null,
        workPackageId: b.work_package_id ?? null,
      });
      if (!parsed.success) throw badRequest();
      const q = parsed.data;
      const id = await askQuestion(call.db, () => call.model("assistant"), {
        reformulate: () => call.model("reformulation"),
        projectId: q.projectId,
        question: q.question,
        asOf: q.asOf,
        filters: {
          ...(q.phase ? { phase: [q.phase] } : {}),
          ...(q.pieceKind ? { pieceKind: [q.pieceKind] } : {}),
          ...(q.workPackageId ? { workPackageId: q.workPackageId } : {}),
        },
      });
      const read = await readExchanges(call.db, project(call), call.session.userId, id);
      const exchange = read.exchanges[0];
      if (!exchange) throw notFound();
      return snakeKeys({
        exchange: {
          ...exchange,
          label: exchange.indicative ? en.validation.featureIndicative : null,
        },
        fileOfFragment: read.fileOfFragment,
        fileOfDocument: read.fileOfDocument,
      });
    },
  }),
  endpoint({
    // The review screen's assessment of one remark (step 6): a model proposal with its citations,
    // stored as an `llm` row with the status `proposed`. A remark a person decided is left as is.
    method: "POST",
    path: "/projects/{projectId}/remarks/{remarkId}/assessment",
    scope: "analyse",
    allow: allow(ASSESS_TABLES, ASSESS_RPCS),
    operationId: "assessRemark",
    summary:
      "Asks the deployment's model for a proposal on one remark, as the review screen's run.",
    description:
      "Stores a model proposal (`origin: llm`, `status: proposed`) with its citations; a person decides it on the screen. A remark a person already decided is left as it is (`outcome: skippedHuman`). Only an account that may record proposals on the project calls the model (403 otherwise). A remark anchored on a PDF drawing is assessed with the drawing words the screen stored, or without them if nobody opened it on the screen. Body: `{}`.",
    response: R.assess,
    handle: async (call) => {
      const remarkId = call.params.remarkId ?? "";
      const { data: remark, error } = await call.db
        .from("comment")
        .select("id")
        .eq("project_id", project(call))
        .eq("id", remarkId)
        .maybeSingle();
      if (error) throw error;
      if (!remark) throw notFound();
      // As the screen's run: the model is called only for whoever may record its proposals.
      const [level, owner, role] = await Promise.all([
        call.db.rpc("access_level", { p_project_id: project(call) }),
        call.db.rpc("owns_project", { p_project_id: project(call) }),
        call.db.rpc("has_role", {
          p_project_id: project(call),
          p_roles: ["administrator", "change_manager", "checker", "approver", "producer"],
        }),
      ]);
      for (const r of [level, owner, role]) if (r.error) throw r.error;
      if (level.data !== "full" || !(owner.data || role.data)) throw forbidden();
      const model = await call.model("reply_proposal");
      const outcome = await assessComment(call.db, model, remarkId, {
        arms: await searchArmsInForce(call.db),
        storedDrawingOnly: true,
      });
      const { data: current, error: failed } = await call.db
        .from("current_assessment")
        .select(
          "id, technical_merit, contract_status, proposed_reply, missing_information, undetermined_reason, origin, status, created_at, citation(ordinal, fragment_id, passage)",
        )
        .eq("comment_id", remarkId)
        .maybeSingle();
      if (failed) throw failed;
      return snakeKeys({
        outcome: snake(outcome),
        assessment: current && {
          ...current,
          citation: undefined,
          citations: [...current.citation].sort((a, b) => a.ordinal - b.ordinal),
          // A proposal of the assistant's own model: never a decision, to be decided on the screen.
          label: current.origin === "llm" ? en.validation.featureIndicative : null,
        },
      });
    },
  }),
  endpoint({
    // The checks screen's run (R5a): the engine and Lean on validated values only; the result is
    // stored as the screen stores it, with its assurance level, the rule's validation status and
    // the label of R5a.
    method: "POST",
    path: "/projects/{projectId}/checks/{checkId}/run",
    scope: "analyse",
    allow: allow(RUN_TABLES, RUN_RPCS),
    operationId: "runCheck",
    summary: "Runs one check with the rule engine and Lean, on validated values only.",
    description:
      "No model call. `ok: false` with a `reason` when a requirement or an input is not validated, or the run is refused. A result holds for one requirement on one object, with its `assurance`, `validation_status` and `label`; never aggregate results. Body: `{}`.",
    response: R.run,
    handle: async (call) => {
      const checkId = call.params.checkId ?? "";
      const { data: check, error } = await call.db
        .from("rule_check")
        .select("id")
        .eq("project_id", project(call))
        .eq("id", checkId)
        .maybeSingle();
      if (error) throw error;
      if (!check) throw notFound();
      const run = await runCheck(call.db, serviceClient(), call.session.userId, checkId);
      if (!run.ok) return { ok: false, reason: snake(checkRefusal(run.code) ?? "invalid") };
      const { data: result, error: failed } = await call.db
        .from("displayed_check_result")
        .select(
          "id, displayed_state, assurance, validation_status, indicative, reason, value_num, value_den, value_decimal, unit, rule, rule_version, requirement_version_id, input_ids, created_at",
        )
        .eq("check_id", checkId)
        .eq("is_current", true)
        .maybeSingle();
      if (failed) throw failed;
      return {
        ok: true,
        result: result && {
          ...result,
          label: result.validation_status === "validated" ? null : en.validation.ruleIndicative,
        },
      };
    },
  }),
];
