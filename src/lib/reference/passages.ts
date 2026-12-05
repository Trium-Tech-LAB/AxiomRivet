import { isStandardKind } from "./kinds";

/**
 * The one rule on what reaches the model provider (R17): a passage of a standard only while the
 * operator's model switch is on. Every prompt builder applies it; without settings it assumes the
 * switch is off. The vector index and the assessment's candidates hold contract fragments only, so
 * no standard reaches them in any mode.
 */
export function mayReachModel(
  pieceKind: string | null | undefined,
  settings: { modelPassages: boolean } = { modelPassages: false },
): boolean {
  return !isStandardKind(pieceKind) || settings.modelPassages;
}

/** Raised by a prompt builder asked to send a passage the rule withholds. */
export class PassageWithheld extends Error {
  constructor() {
    super("the model switch is off: a passage of a standard is not sent to the model");
  }
}
