import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Logo } from "@/components/brand/Logo";
import {
  ACCENT_TOKENS,
  ACCENTS,
  accentStyle,
  DEFAULT_APPEARANCE,
  parseAppearance,
  THEMES,
  type Theme,
} from "@/lib/appearance";
import { contrast, distance, MIN_CONTRAST_TEXT, MIN_DISTANCE } from "../palette";

// R32 (docs/ROADMAP.md, appearance): the six accent presets against the theme they sit on.

const css = readFileSync(new URL("../../src/styles.css", import.meta.url), "utf8");

/** The brand's tokens of a theme: the last `:root` or `.dark` block of src/styles.css. */
function tokens(selector: ":root" | ".dark") {
  const blocks = [
    ...css.matchAll(new RegExp(`^${selector.replace(".", "\\.")} \\{([^}]*)\\}`, "gm")),
  ];
  const block = blocks.at(-1)?.[1] ?? "";
  return Object.fromEntries(
    [...block.matchAll(/(--[\w-]+):\s*(#[0-9a-f]{6});/gi)].map((m) => [m[1], m[2]?.toLowerCase()]),
  ) as Record<string, string>;
}
const THEME_TOKENS = { light: tokens(":root"), dark: { ...tokens(":root"), ...tokens(".dark") } };

// The reserved status colours a preset must not resemble: the late-item orange of src/styles.css
// and the brick red of smoke control gaps of the mockup (docs/mockups/index.html, --fire).
const RESERVED: Record<Theme, Record<string, string>> = {
  light: { late: THEME_TOKENS.light["--late"] ?? "", smokeGap: "#86290b" },
  dark: { late: THEME_TOKENS.dark["--late"] ?? "", smokeGap: "#ffbea6" },
};

describe("accent presets", () => {
  it("are the six of the roadmap, brand blue first and by default", () => {
    expect(ACCENTS).toEqual(["blue", "heather", "sky", "sage", "petrol", "graphite_lime"]);
    expect(DEFAULT_APPEARANCE).toEqual({ theme: "light", accent: "blue" });
    expect(ACCENT_TOKENS.blue.light).toMatchObject({
      fill: "#38bdf8",
      text: "#0369a1",
    });
    expect(THEME_TOKENS.light["--primary-foreground"]).toBe("#111827");
    expect(THEME_TOKENS.dark["--primary-foreground"]).toBe("#111827");
  });

  for (const theme of THEMES)
    for (const accent of ACCENTS) {
      const preset = ACCENT_TOKENS[accent][theme];
      const base = THEME_TOKENS[theme];

      it(`${accent}, ${theme}: every accent text at least 4.5:1 on its backgrounds`, () => {
        // The page, a card or popover, a muted band, and the preset's own soft tint (selection).
        const backgrounds = {
          background: base["--background"],
          card: base["--card"],
          popover: base["--popover"],
          muted: base["--muted"],
          soft: preset.soft,
        };
        for (const [name, background] of Object.entries(backgrounds)) {
          expect(background, name).toMatch(/^#/);
          expect(
            contrast(preset.text, background ?? ""),
            `${preset.text} on ${name}`,
          ).toBeGreaterThanOrEqual(MIN_CONTRAST_TEXT);
        }
        // Button text stays night blue on the fill and its hover; the wordmark's "Rivet" takes
        // the fill on the night-blue sign-in panel.
        for (const fill of [preset.fill, preset.hover]) {
          expect(contrast("#111827", fill), `button text on ${fill}`).toBeGreaterThanOrEqual(
            MIN_CONTRAST_TEXT,
          );
        }
      });

      it(`${accent}, ${theme}: not within the validator's distance of the late orange or the smoke red`, () => {
        // The colours that carry identity; tints are backgrounds (brand blue's own tint is 5 from
        // the late tint) and are held to the text contrast above instead.
        for (const colour of [preset.fill, preset.hover, preset.text])
          for (const [name, reserved] of Object.entries(RESERVED[theme]))
            expect(distance(colour, reserved), `${colour} from ${name}`).toBeGreaterThanOrEqual(
              MIN_DISTANCE,
            );
      });
    }

  it("sets exactly the four accent tokens on the root element", () => {
    expect(accentStyle({ theme: "dark", accent: "sage" })).toEqual({
      "--primary": "#a9c9a0",
      "--primary-hover": "#bdd6b5",
      "--link": "#a9c9a0",
      "--selected": "#1f2a1c",
    });
  });

  it("falls back to the defaults on anything unknown", () => {
    expect(parseAppearance({ theme: "sepia", accent: "orange" })).toEqual(DEFAULT_APPEARANCE);
    expect(parseAppearance(null)).toEqual(DEFAULT_APPEARANCE);
    expect(parseAppearance({ theme: "dark", accent: "petrol" })).toEqual({
      theme: "dark",
      accent: "petrol",
    });
  });
});

describe("logo", () => {
  it("fills its roof with the accent fill and keeps the A night blue on light themes", () => {
    const html = renderToStaticMarkup(createElement(Logo));
    expect(html).toMatch(/data-part="roof"[^>]*fill="var\(--primary\)"/);
    expect(html).toMatch(/data-part="letter"[^>]*fill="var\(--logo-a\)"/);
    expect(THEME_TOKENS.light["--logo-a"]).toBe("#111827");
    expect(THEME_TOKENS.dark["--logo-a"]).toBe("#f1f5f9");
    for (const theme of THEMES)
      for (const accent of ACCENTS)
        expect(accentStyle({ theme, accent })["--primary"]).toBe(ACCENT_TOKENS[accent][theme].fill);
    // On the night-blue sign-in panel the A is slate white, whatever the theme.
    expect(renderToStaticMarkup(createElement(Logo, { onNight: true }))).toMatch(
      /data-part="letter"[^>]*fill="#f1f5f9"/,
    );
  });
});
