// The defaults are the fixed port of supabase/config.jsonc and the publishable key that the
// Supabase CLI gives every local stack. They are public, not secrets. Override with env variables.
export const supabaseUrl = process.env.SUPABASE_URL ?? "http://127.0.0.1:54321";
export const supabasePublishableKey =
  process.env.SUPABASE_PUBLISHABLE_KEY ?? "sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH";
