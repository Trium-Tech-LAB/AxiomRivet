// R133: naming patterns a deployment administrator validated. A pattern says "this word at this
// position of a file name is this kind"; it applies after R8's built-in rules and before the
// model, and is named as the origin of the proposal. It classifies pieces only: never a check
// rule. Client-safe.

import { stem } from "./classify";

export type NamingPattern = {
  id: string;
  position: number;
  token: string;
  kind: string;
  inForce: boolean;
};

/**
 * The words of a file name as patterns read them, the same as the database's `name_tokens`: no
 * folder, no extension, accents folded, upper case, split at anything but letters and digits.
 */
export function nameTokens(path: string): string[] {
  return stem(path)
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter(Boolean);
}

/** The first pattern in force that the name matches, by position then by age. */
export function matchPattern(path: string, patterns: NamingPattern[]): NamingPattern | null {
  const tokens = nameTokens(path);
  return patterns.find((p) => p.inForce && tokens[p.position] === p.token) ?? null;
}
