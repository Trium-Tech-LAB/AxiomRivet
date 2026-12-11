// R92b: the assistant's offer source group, as the assistant's screen reaches it. Every read and
// write goes through the caller's session; an account that does not read the tender file gets
// `null` and the screen shows nothing of the offer.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { askSchema } from "../assistant/screen";
import { CallCapError, NoProviderError } from "../llm";
import { resolveModel } from "../model-settings/settings.server";
import { requireUser } from "../supabase.server";
import { featureIndicative, validatedFeatures } from "../validation/features";
import { askOfferQuestion } from "./assistant.server";
import { TenderTextWithheld } from "./kinds";
import { readOfferExchanges } from "./offer-exchanges.server";

/** The caller's exchanges with the offer and whether the source group is offered, or null. */
export const getOfferAssistant = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase, user } = await requireUser();
    const read = await readOfferExchanges(supabase, data.projectId, user.id);
    if (!read) return null;
    const validated = await validatedFeatures(supabase);
    return {
      ...read,
      exchanges: read.exchanges.map((e) => ({
        ...e,
        indicative: featureIndicative(validated, "tender_assistant", e.promptVersion),
      })),
    };
  });

export type OfferAskError = "noProvider" | "callCap" | "forbidden" | "settingOff";

export const askOfferFn = createServerFn({ method: "POST" })
  .validator(askSchema)
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    try {
      const id = await askOfferQuestion(supabase, () => resolveModel("assistant"), {
        projectId: data.projectId,
        question: data.question,
        asOf: data.asOf,
        filters: {
          ...(data.phase ? { phase: [data.phase] } : {}),
          ...(data.pieceKind ? { pieceKind: [data.pieceKind] } : {}),
          ...(data.workPackageId ? { workPackageId: data.workPackageId } : {}),
        },
      });
      return { ok: true as const, id };
    } catch (error) {
      const fail = (e: OfferAskError) => ({ ok: false as const, error: e });
      if (error instanceof NoProviderError) return fail("noProvider");
      if (error instanceof CallCapError)
        return { ok: false as const, error: "callCap" as OfferAskError, usage: error.usage };
      if (error instanceof TenderTextWithheld) return fail("settingOff");
      const code = (error as { code?: string }).code;
      if (code === "AR124") return fail("settingOff");
      if (code === "42501") return fail("forbidden");
      throw error;
    }
  });
