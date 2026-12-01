import { redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getSupabase } from "./supabase.server";

const credentials = z.object({
  email: z.email().max(320),
  password: z.string().min(8).max(200),
  mode: z.enum(["signIn", "signUp"]),
});

export type AuthErrorCode = "invalidCredentials" | "signUpFailed";

export const getCurrentUser = createServerFn({ method: "GET" }).handler(async () => {
  const { data } = await getSupabase().auth.getUser();
  return data.user ? { id: data.user.id, email: data.user.email ?? "" } : null;
});

export const authenticate = createServerFn({ method: "POST" })
  .validator(credentials)
  .handler(async ({ data }): Promise<{ error: AuthErrorCode | null }> => {
    const supabase = getSupabase();
    const { email, password } = data;
    if (data.mode === "signUp") {
      const { error } = await supabase.auth.signUp({ email, password });
      return { error: error ? "signUpFailed" : null };
    }
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    return { error: error ? "invalidCredentials" : null };
  });

export const signOut = createServerFn({ method: "POST" }).handler(async () => {
  await getSupabase().auth.signOut();
  throw redirect({ to: "/login" });
});
