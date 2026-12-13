/**
 * R119: what a token may do. `read` always; `analyse` adds the analysis endpoints (R121); `upload`
 * the upload endpoints (R127), while a deployment administrator keeps uploads on.
 */
export const API_SCOPES = ["read", "analyse", "upload"] as const;
export type ApiScope = (typeof API_SCOPES)[number];
