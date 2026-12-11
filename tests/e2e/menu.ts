import { expect, type Page } from "@playwright/test";

/**
 * Finds a screen's link wherever it sits (audit of simplicity, 2026-12-10): in the side menu,
 * where the settings group is unfolded, or as a tab of one of the project's sections. Each
 * section entry of the menu is opened in turn until the tab shows; the test then clicks it.
 * Without `link`, only unfolds the menu's groups, so that an assertion that a menu link is
 * absent is not satisfied by a folded group. A click before hydration is lost: each group is
 * clicked until it reports itself expanded.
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
  const target = page.getByRole("link", link).first();
  // A navigation still under way (a project just created) shows the menu late: wait for the
  // link itself or for the project's section entries.
  await expect(async () => {
    await unfold();
    if (await target.isVisible()) return;
    await expect(page.locator("a[data-section]").first()).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 30_000 });
  if (await target.isVisible()) return;
  const sections = page.locator("a[data-section]");
  const ids = await sections.evaluateAll((links) =>
    links.map((a) => a.getAttribute("data-section") ?? ""),
  );
  for (const id of ids) {
    await page.locator(`a[data-section="${id}"]`).click();
    await expect(page.locator(`[data-section-tabs="${id}"]`)).toBeVisible();
    if (await target.isVisible()) return;
  }
  await expect(target).toBeVisible({ timeout: 1000 });
}
