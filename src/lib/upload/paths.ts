import { cleanText } from "../text";

/** A path as the intake reads it: forward slashes, no leading slash, at most 1000 characters. */
export const cleanPath = (path: string) =>
  cleanText(path).replace(/\\/g, "/").replace(/^\/+/, "").slice(0, 1000) || "file";
