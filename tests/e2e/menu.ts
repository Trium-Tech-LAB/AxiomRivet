import { expect, type Page } from "@playwright/test";

/**
 * Unfolds every group of the side menu, so that a test finds a screen's link wherever it sits,
 * and an assertion that a link is absent is not satisfied by a folded group. A click before
 * hydration is lost: each group is clicked until it reports itself expanded.
 *
 * With `link`, the name of the menu link the test is about to use: unfolds until that link shows,
 * since a navigation still under way (a project just created) brings its groups folded.
 */
export async function expandMenu(page: Page, link?: { name: string; exact?: boolean }) {
  const unfold = async () => {
    const closed = page.locator("button[data-nav-group][aria-expanded='false']");
    for (let n = await closed.count(); n > 0; n = await closed.count()) {
      const id = await closed.first().getAttribute("data-nav-group");
      const button = page.locator(`button[data-nav-group="${id}"]`);
      await expect(async () => {
        if ((await button.getAttribute("aria-expanded")) === "false") await button.click();
        await expect(button).toHaveAttribute("aria-expanded", "true", { timeout: 1000 });
      }).toPass();
    }
  };
  if (!link) return unfold();
  await expect(async () => {
    await unfold();
    await expect(page.getByRole("link", link).first()).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 30_000 });
}
