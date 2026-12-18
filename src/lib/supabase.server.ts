import { createServerClient } from "@supabase/ssr";
import { getCookies, setCookie } from "@tanstack/react-start/server";
import type { Database } from "./database.types";
import { passedSecondFactor } from "./second-factor.server";
import { supabasePublishableKey, supabaseUrl } from "./supabase-config";

/**
 * The session cookies hold the access and refresh tokens. No script reads them (there is no
 * Supabase client in the browser), so they are `HttpOnly`; they are `Secure` wherever the site is
 * served over HTTPS, which the reference deployment always is (AXR_PUBLIC_URL). Local development
 * over plain HTTP keeps them usable.
 */
export const sessionCookieOptions = (publicUrl: string | undefined) => ({
  httpOnly: true,
  secure: publicUrl?.startsWith("https:") ?? false,
});

/** Supabase client bound to the current request: the user's session travels in cookies. */
export function getSupabase() {
  return createServerClient<Database>(supabaseUrl, supabasePublishableKey, {
    cookies: {
      getAll: () => Object.entries(getCookies()).map(([name, value]) => ({ name, value })),
      setAll: (cookies) => {
        for (const { name, value, options } of cookies)
          setCookie(name, value, {
            ...options,
            ...sessionCookieOptions(process.env.AXR_PUBLIC_URL),
          });
      },
    },
  });
}

/**
 * Returns the signed-in user, verified against Supabase Auth, or throws. The session must have
 * passed its second factor (`aal2`, R2) unless `aal1` is asked for: only the second-factor screen
 * does, so no server function parses an upload or reads with the service role for a password alone.
 * Where the operator turned the second factor off (second-factor.server.ts), `aal1` is enough.
 */
export async function requireUser(level: "aal1" | "aal2" = "aal2") {
  const supabase = getSupabase();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) throw new Error("Not authenticated");
  if (level === "aal2" && !(await passedSecondFactor(supabase)))
    throw new Error("Second factor required");
  return { supabase, user: data.user };
}
