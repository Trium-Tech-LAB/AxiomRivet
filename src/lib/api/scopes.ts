/**
 * R119: what a token may do. `read` always; `analyse` adds the analysis endpoints (R121); `upload`
 * the upload endpoints (R127, and a design office's deposits, R138), while a deployment
 * administrator keeps uploads on; `tender_upload` the tender file's upload endpoints (R137), never
 * implied by `upload`, while tender uploads are on too.
 */
export const API_SCOPES = ["read", "analyse", "upload", "tender_upload"] as const;
export type ApiScope = (typeof API_SCOPES)[number];
