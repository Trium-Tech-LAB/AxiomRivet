/** R119: what a token may do. `read` always; `analyse` adds the analysis endpoints (R121). */
export const API_SCOPES = ["read", "analyse"] as const;
export type ApiScope = (typeof API_SCOPES)[number];
