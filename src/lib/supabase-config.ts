// The defaults are the fixed port of supabase/config.jsonc and the publishable key that the
// Supabase CLI gives every local stack. They are public, not secrets. Override with env variables.
export const supabaseUrl = process.env.SUPABASE_URL ?? "http://127.0.0.1:54321";
export const supabasePublishableKey =
  process.env.SUPABASE_PUBLISHABLE_KEY ?? "sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH";

/**
 * Where the browser reaches Storage's signed URLs. Empty makes them relative to the application's
 * own origin, which the deployment's HTTPS proxy routes to Storage (docs/DEPLOY.md); the default
 * is the API itself, as in development.
 */
export const supabasePublicUrl = process.env.SUPABASE_PUBLIC_URL ?? supabaseUrl;

/** A signed URL as the browser must fetch it. */
export const browserUrl = (signed: string | undefined) =>
  signed?.startsWith(supabaseUrl) ? supabasePublicUrl + signed.slice(supabaseUrl.length) : null;
