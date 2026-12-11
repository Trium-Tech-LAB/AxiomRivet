import { createServerFn } from "@tanstack/react-start";
import { getCookie, getRequestHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { LOCALE_COOKIE, negotiateLocale } from "@/i18n";
import { requireUser } from "../supabase.server";
import { MAIL_SECURITIES } from "./securities";
import { readMailSettings, saveMailSettings, sendTestMail } from "./settings.server";

const noControl = (value: string) => !/\p{Cc}/u.test(value);

const settingsInput = z.object({
  smtp: z
    .object({
      host: z
        .string()
        .trim()
        .min(1)
        .max(253)
        .regex(
          /^([A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)*|::1)$/,
        ),
      port: z.int().min(1).max(65_535),
      security: z.enum(MAIL_SECURITIES),
      username: z.string().trim().max(320).refine(noControl).nullable(),
      fromAddress: z.email().max(320),
      fromName: z
        .string()
        .trim()
        .max(100)
        .refine((value) => noControl(value) && !/[<>"]/.test(value))
        .nullable(),
    })
    .nullable(),
  password: z.discriminatedUnion("action", [
    z.object({ action: z.literal("keep") }),
    z.object({ action: z.literal("remove") }),
    z.object({ action: z.literal("replace"), value: z.string().min(1).max(1000) }),
  ]),
});

export const getMailSettings = createServerFn({ method: "GET" }).handler(async () => {
  const { supabase } = await requireUser();
  return readMailSettings(supabase);
});

export const updateMailSettings = createServerFn({ method: "POST" })
  .validator(settingsInput)
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return saveMailSettings(supabase, data);
  });

export const testMailSettings = createServerFn({ method: "POST" })
  .validator(settingsInput)
  .handler(async ({ data }) => {
    const { supabase, user } = await requireUser();
    // The test e-mail is written in the administrator's interface language.
    const locale = negotiateLocale(getCookie(LOCALE_COOKIE), getRequestHeader("accept-language"));
    return sendTestMail(supabase, user, data, locale);
  });
