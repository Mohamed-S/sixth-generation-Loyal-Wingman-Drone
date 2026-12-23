# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: smoke.spec.ts >> menu to mission: HUD, debug panel and keyboard flight
- Location: e2e/smoke.spec.ts:26:1

# Error details

```
Error: expect(received).toBeGreaterThan(expected)

Expected: > 5
Received:   0.16514242816773733
```

# Page snapshot

```yaml
- main [ref=e3]:
  - button "ESC · PAUSE" [ref=e6]
  - generic:
    - generic:
      - generic: 14 FPS
      - text: · 86.8 ms CPU
    - generic: 49 draws · 73k tris
    - generic: 28 geo · 17 tex · 8 ent
    - generic: 1x · bloom on
```

# Test source

```ts
  1  | import { expect, test, type Page } from "@playwright/test";
  2  | import type { Game } from "../src/game/Game";
  3  | 
  4  | declare global {
  5  |   interface Window {
  6  |     __sixgen: Game;
  7  |   }
  8  | }
  9  | 
  10 | function watch(page: Page) {
  11 |   const errors: string[] = [];
  12 |   page.on("pageerror", (e) => errors.push(e.message));
  13 |   page.on("console", (m) => {
  14 |     if (m.type() === "error") errors.push(m.text());
  15 |   });
  16 |   return errors;
  17 | }
  18 | 
  19 | const screen = (page: Page) => page.evaluate(() => window.__sixgen.store.getState().screen);
  20 | const heading = (page: Page) =>
  21 |   page.evaluate(() => {
  22 |     const { velocity } = window.__sixgen.currentWorld!.player.flight;
  23 |     return (Math.atan2(velocity.x, -velocity.z) * 180) / Math.PI;
  24 |   });
  25 | 
  26 | test("menu to mission: HUD, debug panel and keyboard flight", async ({ page }) => {
  27 |   const errors = watch(page);
  28 |   await page.goto("/");
  29 |   await page.getByRole("button", { name: /start campaign/i }).click();
  30 |   await page.getByRole("button", { name: /^launch$/i }).click();
  31 |   expect(await screen(page)).toBe("playing");
  32 |   await page.evaluate(() => window.__sixgen.skipIntro());
  33 |   await expect(page.getByTestId("debug")).toBeVisible();
  34 | 
  35 |   const before = await heading(page);
  36 |   await page.keyboard.down("KeyD");
  37 |   await page.waitForTimeout(2500);
  38 |   await page.keyboard.up("KeyD");
> 39 |   expect(await heading(page)).toBeGreaterThan(before + 5);
     |                               ^ Error: expect(received).toBeGreaterThan(expected)
  40 | 
  41 |   await page.keyboard.press("Escape");
  42 |   await expect(page.getByRole("button", { name: /resume/i })).toBeVisible();
  43 |   await page.getByRole("button", { name: /quit to menu/i }).click();
  44 |   expect(await screen(page)).toBe("menu");
  45 |   expect(errors).toEqual([]);
  46 | });
  47 | 
  48 | test("touch devices get on-screen controls that steer", async ({ browser }) => {
  49 |   const context = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
  50 |   const page = await context.newPage();
  51 |   const errors = watch(page);
  52 |   await page.goto("/");
  53 |   await page.getByRole("button", { name: /free flight/i }).tap();
  54 |   await page.evaluate(() => window.__sixgen.skipIntro());
  55 |   await expect(page.getByRole("button", { name: "GUN" })).toBeVisible();
  56 |   await expect(page.getByRole("button", { name: "MSL" })).toBeVisible();
  57 | 
  58 |   // Drag the floating joystick to the right.
  59 |   const before = await heading(page);
  60 |   await page.mouse.move(130, 290);
  61 |   await page.mouse.down();
  62 |   await page.mouse.move(186, 290, { steps: 4 });
  63 |   await page.waitForTimeout(2500);
  64 |   await page.mouse.up();
  65 |   expect(await heading(page)).toBeGreaterThan(before + 5);
  66 |   expect(errors).toEqual([]);
  67 |   await context.close();
  68 | });
  69 | 
  70 | test("finishing a mission shows a score and saves progress", async ({ page }) => {
  71 |   const errors = watch(page);
  72 |   await page.goto("/");
  73 |   await page.getByRole("button", { name: /start campaign/i }).click();
  74 |   await page.getByRole("button", { name: /^launch$/i }).click();
  75 |   await page.evaluate(() => {
  76 |     const game = window.__sixgen;
  77 |     game.skipIntro();
  78 |     // Force the win condition, then let the end-of-mission timer run.
  79 |     const world = game.currentWorld!;
  80 |     world.mission.objectives.forEach((o) => (o.progress = o.def.count));
  81 |     game.simulate(1);
  82 |   });
  83 |   await expect(page.getByText(/mission accomplished/i)).toBeVisible({ timeout: 60_000 });
  84 |   await expect(page.getByRole("button", { name: /next mission/i })).toBeVisible();
  85 |   await page.reload();
  86 |   await expect(page.getByRole("button", { name: /deploy · mission 2/i })).toBeVisible();
  87 |   expect(errors).toEqual([]);
  88 | });
  89 | 
```