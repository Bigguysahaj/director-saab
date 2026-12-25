import { expect, test } from "@playwright/test";
import { STAGE_LAYOUT_KEY } from "../../src/lib/stageSnapshots";

test("stage loads a saved layout without a hydration error", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));
  // No camera: the server's default scene has one, so a server render would not match.
  await page.addInitScript((key) => {
    localStorage.setItem(key, JSON.stringify([{ id: 0, kind: "light", position: [0, 0, 0], rotation: [0, 0, 0] }]));
  }, STAGE_LAYOUT_KEY);
  await page.goto("/stage");
  await expect(page.locator("canvas").first()).toBeVisible();
  await page.waitForTimeout(1000); // hydration errors and auto-save land after first paint

  expect(errors.filter((e) => /hydrat/i.test(e))).toEqual([]);
  const saved = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), STAGE_LAYOUT_KEY);
  expect(saved.map((o: { kind: string }) => o.kind)).toEqual(["light"]);
});
