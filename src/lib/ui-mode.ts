/**
 * The interface each person works in (docs/UI-SIMPLE.md). `simple` is task first: a list of what
 * to do, one thing at a time; `full` shows every screen and tab. Both read the same data through
 * the same server functions and the same row-level security: only the presentation differs.
 */
export const UI_MODES = ["simple", "full"] as const;
export type UiMode = (typeof UI_MODES)[number];

/**
 * The deployment's default for a person who never chose (AXR_DEFAULT_INTERFACE): `simple` unless
 * the operator, or the end-to-end suite, sets `full`.
 */
export function defaultUiMode(env: Record<string, string | undefined>): UiMode {
  return env.AXR_DEFAULT_INTERFACE?.trim() === "full" ? "full" : "simple";
}

/** The person's own choice when they made one, else the deployment's default. */
export function resolveUiMode(stored: unknown, env: Record<string, string | undefined>): UiMode {
  return UI_MODES.find((m) => m === stored) ?? defaultUiMode(env);
}
