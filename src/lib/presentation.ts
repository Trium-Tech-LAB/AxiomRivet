import { createServerFn } from "@tanstack/react-start";

/**
 * The presentation video of the public page. It is not in the repository: a deployment that has
 * one puts it beside its own data (docs/DEPLOY.md, "Presentation video") and names it here, so the
 * browser reads it from the same server. Without it the page has no video block.
 */
export type Presentation = { video: string; poster: string | null };

/** A path on this site ("/media/...") or an https address; anything else is ignored. */
function address(value: string | undefined): string | null {
  const v = value?.trim();
  if (!v) return null;
  if (/^\/(?!\/)[\w\-./]+$/.test(v) && !v.includes("..")) return v;
  try {
    return new URL(v).protocol === "https:" ? v : null;
  } catch {
    return null;
  }
}

export function presentationFrom(env: Record<string, string | undefined>): Presentation | null {
  const video = address(env.AXR_PRESENTATION_VIDEO);
  return video ? { video, poster: address(env.AXR_PRESENTATION_POSTER) } : null;
}

export const getPresentation = createServerFn({ method: "GET" }).handler(() =>
  presentationFrom(process.env),
);
