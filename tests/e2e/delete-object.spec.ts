import { expect, test, type Page } from "@playwright/test";
import { STAGE_LAYOUT_KEY } from "../../src/lib/stageSnapshots";

const savedKinds = (page: Page) =>
  page.evaluate((key) => (JSON.parse(localStorage.getItem(key) ?? "[]") as { kind: string }[]).map((o) => o.kind), STAGE_LAYOUT_KEY);

async function addBox(page: Page) {
  await page.getByRole("button", { name: "+ Add", exact: true }).click();
  await page.getByRole("button", { name: "+ Box", exact: true }).click();
  await expect(page.getByText("hold ctrl and drag to duplicate")).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript((key) => {
    if (!sessionStorage.getItem("seeded")) {
      sessionStorage.setItem("seeded", "1");
      localStorage.setItem(key, JSON.stringify([{ id: 8, kind: "camera", position: [-2.5, 1.6, 1], rotation: [0, 0, 0], fov: 40 }]));
    }
  }, STAGE_LAYOUT_KEY);
  await page.goto("/stage");
  await expect(page.locator("canvas").first()).toBeVisible();
});

test("Delete and Backspace remove the selected object", async ({ page }) => {
  for (const key of ["Delete", "Backspace"]) {
    await addBox(page);
    await expect.poll(() => savedKinds(page)).toEqual(["camera", "box"]);
    await page.keyboard.press(key);
    await expect(page.getByText("hold ctrl and drag to duplicate")).toBeHidden();
    await expect.poll(() => savedKinds(page)).toEqual(["camera"]);
  }
});

test("the readout's delete button removes the selected object", async ({ page }) => {
  await addBox(page);
  await page.getByRole("button", { name: "Delete object" }).click();
  await expect(page.getByText("hold ctrl and drag to duplicate")).toBeHidden();
  await expect.poll(() => savedKinds(page)).toEqual(["camera"]);
});

test("Backspace while typing in an input doesn't delete", async ({ page }) => {
  await page.getByRole("button", { name: "+ Add", exact: true }).click();
  await page.getByRole("button", { name: "+ Wind machine", exact: true }).click();
  const strength = page.getByLabel("Strength");
  await strength.focus();
  await page.keyboard.press("Backspace");
  await expect.poll(() => savedKinds(page)).toEqual(["camera", "wind"]);
  await expect(page.getByRole("button", { name: "Delete object" })).toBeVisible();
});
