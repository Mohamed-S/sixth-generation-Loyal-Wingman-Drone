import { expect, test, type Page } from "@playwright/test";
import type { Game } from "../src/game/Game";

declare global {
  interface Window {
    __sixgen: Game;
  }
}

function watch(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  return errors;
}

const screen = (page: Page) => page.evaluate(() => window.__sixgen.store.getState().screen);
const heading = (page: Page) =>
  page.evaluate(() => {
    const { velocity } = window.__sixgen.currentWorld!.player.flight;
    return (Math.atan2(velocity.x, -velocity.z) * 180) / Math.PI;
  });

test("menu to mission: HUD, debug panel and keyboard flight", async ({ page }) => {
  const errors = watch(page);
  await page.goto("/");
  await page.getByRole("button", { name: /start campaign/i }).click();
  await page.getByRole("button", { name: /^launch$/i }).click();
  expect(await screen(page)).toBe("playing");
  await page.evaluate(() => window.__sixgen.skipIntro());
  await expect(page.getByTestId("debug")).toBeVisible();

  const before = await heading(page);
  await page.keyboard.down("KeyD");
  await page.waitForTimeout(2500);
  await page.keyboard.up("KeyD");
  expect(await heading(page)).toBeGreaterThan(before + 5);

  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: /resume/i })).toBeVisible();
  await page.getByRole("button", { name: /quit to menu/i }).click();
  expect(await screen(page)).toBe("menu");
  expect(errors).toEqual([]);
});

test("touch devices get on-screen controls that steer", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  const errors = watch(page);
  await page.goto("/");
  await page.getByRole("button", { name: /free flight/i }).tap();
  await page.evaluate(() => window.__sixgen.skipIntro());
  await expect(page.getByRole("button", { name: "GUN" })).toBeVisible();
  await expect(page.getByRole("button", { name: "MSL" })).toBeVisible();

  // Drag the floating joystick to the right.
  const before = await heading(page);
  await page.mouse.move(130, 290);
  await page.mouse.down();
  await page.mouse.move(186, 290, { steps: 4 });
  await page.waitForTimeout(2500);
  await page.mouse.up();
  expect(await heading(page)).toBeGreaterThan(before + 5);
  expect(errors).toEqual([]);
  await context.close();
});

test("finishing a mission shows a score and saves progress", async ({ page }) => {
  const errors = watch(page);
  await page.goto("/");
  await page.getByRole("button", { name: /start campaign/i }).click();
  await page.getByRole("button", { name: /^launch$/i }).click();
  await page.evaluate(() => {
    const game = window.__sixgen;
    game.skipIntro();
    // Force the win condition, then let the end-of-mission timer run.
    const world = game.currentWorld!;
    world.mission.objectives.forEach((o) => (o.progress = o.def.count));
    game.simulate(1);
  });
  await expect(page.getByText(/mission accomplished/i)).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("button", { name: /next mission/i })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: /deploy · mission 2/i })).toBeVisible();
  expect(errors).toEqual([]);
});
