import { expect, test } from "@playwright/test";
import { ensureUserAOnboarded } from "./support";

test.beforeAll(async () => {
  await ensureUserAOnboarded();
});

// Settings, emails area (DESIGN.md 1.10, area 4): saved on click, kept after reload
test("weekly emails switch is saved", async ({ page }) => {
  await page.goto("/settings");
  const toggle = page.getByRole("switch", { name: "מיילים שבועיים" });
  await expect(toggle).toBeChecked();

  await toggle.click();
  await expect(page.getByText("המיילים השבועיים כובו")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("switch", { name: "מיילים שבועיים" })).not.toBeChecked();

  await page.getByRole("switch", { name: "מיילים שבועיים" }).click();
  await expect(page.getByText("המיילים השבועיים הופעלו")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("switch", { name: "מיילים שבועיים" })).toBeChecked();
});
