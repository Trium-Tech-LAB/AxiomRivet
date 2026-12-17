import type { Page } from "@playwright/test";
import { en } from "../../src/i18n/en";

/**
 * The controls of the simple interface that a person can see and that the help mode cannot
 * explain: no `data-tour` on the control or around it, or one without its sentence in the
 * catalogs. The tour's own controls and the skip link are left out.
 */
export function unexplained(page: Page) {
  return page.evaluate(
    (anchors) =>
      [
        ...document.querySelectorAll<HTMLElement>(
          "[data-interface=simple] :is(a, button, summary, select, input, textarea)",
        ),
      ]
        .filter((el) => {
          if (el.getClientRects().length === 0 || el.classList.contains("sr-only")) return false;
          if (el.closest("[data-tour-ui]")) return false;
          const anchor = el.closest("[data-tour]")?.getAttribute("data-tour");
          return !anchor || !anchors.includes(anchor);
        })
        .map((el) => el.outerHTML.slice(0, 160)),
    Object.keys(en.tour.help),
  );
}
