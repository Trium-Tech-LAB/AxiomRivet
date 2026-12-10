// R102: the server functions of the form check and of the transmittal slip.
import { createServerFn } from "@tanstack/react-start";
import { getCookie, getRequestHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { LOCALE_COOKIE, negotiateLocale, translate } from "@/i18n";
import { requireUser } from "../supabase.server";
import {
  readDepositedIndices,
  readFormCheck,
  selectDeposited,
  transmittalSlip,
} from "./deposit-check.server";

/** The differences of an index's files with the register: listed, never a refusal. */
export const getFormCheck = createServerFn({ method: "POST" })
  .validator(z.object({ entryId: z.uuid(), index: z.string().trim().min(1).max(50) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return readFormCheck(supabase, data.entryId, data.index);
  });

export const getDepositedIndices = createServerFn({ method: "POST" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return readDepositedIndices(supabase, data.projectId);
  });

/** The slip lists exactly the selected indices; one that is not deposited refuses the slip. */
export const exportTransmittalSlip = createServerFn({ method: "POST" })
  .validator(
    z.object({
      projectId: z.uuid(),
      indices: z
        .array(z.object({ entryId: z.uuid(), index: z.string().min(1).max(50) }))
        .min(1)
        .max(500),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const locale = negotiateLocale(getCookie(LOCALE_COOKIE), getRequestHeader("accept-language"));
    const deposited = await readDepositedIndices(supabase, data.projectId);
    const rows = selectDeposited(deposited, data.indices);
    if (!rows) return { ok: false as const, error: "notDeposited" as const };
    const bytes = await transmittalSlip(rows, locale);
    return {
      ok: true as const,
      fileName: `${translate(locale, "transmittal.fileName")}.xlsx`,
      base64: Buffer.from(bytes).toString("base64"),
    };
  });
