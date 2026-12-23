import { expect, test, type Page } from "@playwright/test";
import { STAGE_LAYOUT_KEY } from "../../src/lib/stageSnapshots";

// The history itself is unit tested; this covers what needs the real canvas:
// a gizmo drag is one step, and a delete comes back.
test("undo and redo step through a gizmo drag and a delete", async ({ page }) => {
  await page.addInitScript((key) => {
    localStorage.setItem(key, JSON.stringify([{ id: 0, kind: "box", position: [0, 1, 0], rotation: [0, 0, 0], size: 0.8 }]));
  }, STAGE_LAYOUT_KEY);
  await page.goto("/stage");
  const canvas = page.locator("canvas").first();
  await expect(canvas).toBeVisible();
  await page.waitForTimeout(1000); // let the scene draw before clicking into it

  const saved = (p: Page) => p.evaluate((key) => localStorage.getItem(key), STAGE_LAYOUT_KEY);
  const c = (await canvas.boundingBox())!;
  const [x, y] = [c.x + c.width / 2, c.y + c.height / 2]; // the orbit target, so the box and its gizmo
  const start = await saved(page);
  await page.mouse.click(x, y);
  await expect(page.getByRole("button", { name: "Delete object" })).toBeVisible();
  await page.waitForTimeout(500); // the gizmo needs a frame to attach

  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 150, y - 40, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => saved(page)).not.toBe(start);
  const moved = await saved(page);

  await page.keyboard.press("Delete");
  await expect.poll(() => saved(page)).toBe("[]");

  await page.keyboard.press("Control+z");
  await expect.poll(() => saved(page)).toBe(moved);
  await page.keyboard.press("Control+z");
  await expect.poll(() => saved(page)).toBe(start);
  await page.keyboard.press("Control+Shift+z");
  await expect.poll(() => saved(page)).toBe(moved);
});
