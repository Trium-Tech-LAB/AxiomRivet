/**
 * Appearance, chosen by each person (R32 of docs/ROADMAP.md, docs/mockups/README.md): a theme and
 * an accent colour. An accent changes four tokens only, in both themes: the button fill, its
 * hover, the accent text (links, focus, the selected item) and the soft tint behind a selection.
 * Button text stays night blue on every fill. The accent colours controls, links and selection,
 * never a status. Values are the mockup's, except where noted.
 */
export const THEMES = ["light", "dark"] as const;
export type Theme = (typeof THEMES)[number];

/** Stored identifiers, in the order of the picker; brand blue first and by default. */
export const ACCENTS = ["blue", "heather", "sky", "sage", "petrol", "graphite_lime"] as const;
export type Accent = (typeof ACCENTS)[number];

export type AccentTokens = { fill: string; hover: string; text: string; soft: string };

export const ACCENT_TOKENS: Record<Accent, Record<Theme, AccentTokens>> = {
  blue: {
    light: { fill: "#38bdf8", hover: "#7dd3fc", text: "#0369a1", soft: "#e0f2fe" },
    dark: { fill: "#38bdf8", hover: "#7dd3fc", text: "#38bdf8", soft: "#0f2a3d" },
  },
  heather: {
    light: { fill: "#cbb2d8", hover: "#bea1cf", text: "#66437c", soft: "#efe6f4" },
    dark: { fill: "#c4aad3", hover: "#d3c0de", text: "#c4aad3", soft: "#2c2135" },
  },
  sky: {
    light: { fill: "#a3dcf5", hover: "#8bd2f1", text: "#1f6286", soft: "#ddf1fa" },
    dark: { fill: "#8fd3f2", hover: "#aadef6", text: "#8fd3f2", soft: "#17303b" },
  },
  sage: {
    light: { fill: "#bcd6b4", hover: "#a9cb9f", text: "#3a5932", soft: "#e6efe2" },
    dark: { fill: "#a9c9a0", hover: "#bdd6b5", text: "#a9c9a0", soft: "#1f2a1c" },
  },
  petrol: {
    light: { fill: "#9fd0cc", hover: "#87c5c0", text: "#1f5f5c", soft: "#dcefed" },
    dark: { fill: "#8ccbc6", hover: "#a6d8d4", text: "#8ccbc6", soft: "#14302e" },
  },
  graphite_lime: {
    light: { fill: "#d4e48c", hover: "#c7da74", text: "#3b3934", soft: "#eef4d2" },
    // The mockup's dark accent text #dcd8cf is 7.9 from the smoke control red: a cooler grey.
    dark: { fill: "#c8db7c", hover: "#d5e597", text: "#d8dad2", soft: "#2a2f18" },
  },
};

export type Appearance = { theme: Theme; accent: Accent };
export const DEFAULT_APPEARANCE: Appearance = { theme: "light", accent: "blue" };

/** The device's last appearance, shown before sign-in (docs/mockups/README.md). */
export const APPEARANCE_COOKIE = "appearance";

export function parseAppearance(value: { theme?: unknown; accent?: unknown } | null | undefined) {
  const theme = THEMES.find((t) => t === value?.theme) ?? DEFAULT_APPEARANCE.theme;
  const accent = ACCENTS.find((a) => a === value?.accent) ?? DEFAULT_APPEARANCE.accent;
  return { theme, accent } satisfies Appearance;
}

/** The accent's tokens as CSS custom properties, set on the root element. */
export function accentStyle({ theme, accent }: Appearance): Record<string, string> {
  const tokens = ACCENT_TOKENS[accent][theme];
  return {
    "--primary": tokens.fill,
    "--primary-hover": tokens.hover,
    "--link": tokens.text,
    "--selected": tokens.soft,
  };
}
