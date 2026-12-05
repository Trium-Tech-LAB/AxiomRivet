// R22b: which equipment line a tag on a drawing opens. Pure, shared by the server and the screen.

/** A tag without its separator: "CTA 01" and "CTA-01" are one piece of equipment. */
export const tagKey = (tag: string) => tag.toUpperCase().replace(/[-_./ ]/g, "");

/**
 * The lines a tag read or placed on a drawing opens: the same tag in the drawing's work package,
 * or in any package for a drawing common to all.
 */
export function linesForTag<L extends { key: string; workPackageId: string }>(
  lines: L[],
  key: string,
  workPackageId: string | null,
): L[] {
  return lines.filter(
    (l) => l.key === key && (workPackageId === null || l.workPackageId === workPackageId),
  );
}
