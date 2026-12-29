import { expect, Page, test } from '@playwright/test';

interface GameProbe {
  hasGame: boolean;
  canvasWidth: number;
  canvasHeight: number;
  webgl2: boolean;
  state: string | null;
  speedKmh: number;
}

async function probe(page: Page): Promise<GameProbe> {
  return page.evaluate(() => {
    const anyWindow = window as unknown as {
      game?: { raceManager?: { state?: string }; vehiclePhysics?: { speedKmH?: number } };
    };
    const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
    let webgl2 = false;
    try {
      const probeCanvas = document.createElement('canvas');
      webgl2 = !!probeCanvas.getContext('webgl2');
    } catch {
      webgl2 = false;
    }
    return {
      hasGame: !!anyWindow.game,
      canvasWidth: canvas?.width ?? 0,
      canvasHeight: canvas?.height ?? 0,
      webgl2,
      state: anyWindow.game?.raceManager?.state ?? null,
      speedKmh: anyWindow.game?.vehiclePhysics?.speedKmH ?? 0
    };
  });
}

/** Boots the game and leaves the workshop showroom by starting a race. */
async function enterRace(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.locator('#garage-modal-title')).toBeVisible({ timeout: 120_000 });
  await expect(page.locator('#btn-start-race')).toBeEnabled();
  await page.locator('#btn-start-race').click();
  await expect(page.locator('#garage-overlay')).toBeHidden();
  await expect
    .poll(async () => (await probe(page)).state, { timeout: 60_000 })
    .toMatch(/COUNTDOWN|RACING/);
}

test.describe('Apex Racer browser smoke', () => {
  test.beforeEach(async ({ page }) => {
    // Software WebGL is slow: start on the lowest graphics preset so the simulation
    // advances at a usable pace in headless Chromium.
    await page.addInitScript(() => {
      try {
        localStorage.setItem('racingGame.graphicsQuality', 'LOW');
      } catch {
        // Storage unavailable (private mode): the default preset still works
      }
    });
  });

  test('boots into the workshop showroom with a live WebGL renderer', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));

    await page.goto('/');

    await expect(page.locator('#garage-modal-title')).toBeVisible({ timeout: 120_000 });
    await expect(page.locator('#btn-start-race')).toBeVisible();
    await expect(page.locator('#game-canvas')).toBeVisible();

    const info = await probe(page);
    expect(info.hasGame).toBe(true);
    expect(info.canvasWidth).toBeGreaterThan(0);
    expect(info.canvasHeight).toBeGreaterThan(0);
    expect(info.webgl2).toBe(true);
    expect(pageErrors).toEqual([]);
  });

  test('starts a race from the workshop and shows the HUD', async ({ page }) => {
    await enterRace(page);

    await expect(page.locator('#loading-overlay')).toBeHidden();
    await expect(page.locator('#hud-speed')).toBeVisible();
    await expect(page.locator('#hud-lap')).toContainText('/');
    await expect(page.locator('#hud-gear')).not.toBeEmpty();

    const info = await probe(page);
    expect(['GRID', 'COUNTDOWN', 'RACING']).toContain(info.state);
  });

  test('pauses with Escape and resumes from the pause menu', async ({ page }) => {
    await enterRace(page);

    const pauseOverlay = page.locator('#pause-overlay');
    await expect(pauseOverlay).toBeHidden();

    await page.keyboard.press('Escape');
    await expect(pauseOverlay).toBeVisible({ timeout: 30_000 });
    await expect(pauseOverlay).toHaveAttribute('role', 'dialog');
    await expect(pauseOverlay).toHaveAttribute('aria-modal', 'true');
    await expect(page.locator('#pause-title')).toHaveText('PAUSED');
    // Focus moves into the dialog so keyboard users land on the primary action
    await expect(page.locator('#btn-pause-resume')).toBeFocused();

    // Escape again resumes the race
    await page.keyboard.press('Escape');
    await expect(pauseOverlay).toBeHidden();

    // And the Resume button works too
    await page.keyboard.press('Escape');
    await expect(pauseOverlay).toBeVisible();
    await page.locator('#btn-pause-resume').click();
    await expect(pauseOverlay).toBeHidden();
  });

  test('opens and closes the settings dialog from the HUD', async ({ page }) => {
    await enterRace(page);

    await page.locator('#btn-open-settings').click();
    await expect(page.locator('#settings-modal-title')).toBeVisible();
    await expect(page.locator('#setting-car-preset')).toBeVisible();
    await expect(page.locator('#setting-assist')).toBeVisible();

    // Settings is an accessible modal dialog
    const dialog = page.locator('[role="dialog"]').filter({ has: page.locator('#settings-modal-title') });
    await expect(dialog).toHaveAttribute('aria-modal', 'true');

    await page.keyboard.press('Escape');
    await expect(page.locator('#settings-modal-title')).toBeHidden();
  });

  test('returns to the workshop from the HUD and back to the race', async ({ page }) => {
    await enterRace(page);

    await page.locator('#btn-open-garage').click();
    await expect(page.locator('#garage-modal-title')).toBeVisible();
    await expect(page.locator('#garage-preview-canvas')).toBeVisible();

    await page.locator('#btn-close-garage').click();
    await expect(page.locator('#garage-overlay')).toBeHidden();
  });

  test('accelerates the car when the throttle key is held', async ({ page }) => {
    test.setTimeout(300_000);
    await enterRace(page);

    await page.keyboard.down('w');
    try {
      // The keyboard event reaches the game input layer immediately
      await expect
        .poll(
          () =>
            page.evaluate(
              () => (window as unknown as { game: { inputManager: { getDrivingInput(): { throttle: number } } } }).game.inputManager.getDrivingInput().throttle
            ),
          { timeout: 30_000 }
        )
        .toBe(1);

      // Wait for the 3-2-1-GO countdown to finish (slow motion under software WebGL),
      // then for the throttle to move the car off the line.
      await expect
        .poll(async () => (await probe(page)).state, { timeout: 240_000, intervals: [500, 1000, 2000] })
        .toBe('RACING');
      await expect
        .poll(async () => (await probe(page)).speedKmh, { timeout: 120_000, intervals: [500, 1000, 2000] })
        .toBeGreaterThan(0);
    } finally {
      await page.keyboard.up('w');
    }

    await expect(page.locator('#hud-speed')).not.toHaveText('000');
  });
});
