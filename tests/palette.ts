// The palette validator that docs/mockups/README.md and R32 of docs/ROADMAP.md refer to: WCAG
// contrast, and the distance between two colours in OKLab, ×100 (Euclidean, normal vision). The
// mockup's figures (the orange preset at 6 to 8 from the late-item orange) are this distance; a
// colour that carries identity keeps at least MIN_DISTANCE from a reserved status colour.

export const MIN_CONTRAST_TEXT = 4.5;
export const MIN_DISTANCE = 8;

const linear = (hex: string) =>
  [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];

function assertHex(hex: string) {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) throw new Error(`not a #rrggbb colour: ${hex}`);
}

/** WCAG 2 contrast ratio between two colours. */
export function contrast(a: string, b: string) {
  assertHex(a);
  assertHex(b);
  const luminance = (hex: string) => {
    const [r, g, bl] = linear(hex);
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

function oklab(hex: string): [number, number, number] {
  const [r, g, b] = linear(hex);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** OKLab distance ×100 between two colours. */
export function distance(a: string, b: string) {
  assertHex(a);
  assertHex(b);
  const [p, q] = [oklab(a), oklab(b)];
  return 100 * Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}
