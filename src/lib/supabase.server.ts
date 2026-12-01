import { createServerClient } from "@supabase/ssr";
import { getCookies, setCookie } from "@tanstack/react-start/server";
import type { Database } from "./database.types";
import { supabasePublishableKey, supabaseUrl } from "./supabase-config";

/** Supabase client bound to the current request: the user's session travels in cookies. */
export function getSupabase() {
  return createServerClient<Database>(supabaseUrl, supabasePublishableKey, {
    cookies: {
      getAll: () => Object.entries(getCookies()).map(([name, value]) => ({ name, value })),
      setAll: (cookies) => {
        for (const { name, value, options } of cookies) setCookie(name, value, options);
      },
    },
  });
}

/** Returns the signed-in user, verified against Supabase Auth, or throws. */
export async function requireUser() {
  const supabase = getSupabase();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) throw new Error("Not authenticated");
  return { supabase, user: data.user };
}
