// Captures the start overlay and the control panel over the liquid scene, for visual review.
const { test, expect } = require('@playwright/test');
const path = require('node:path');

test('capture start overlay and control panel', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('/index.html?scene=liquid&mode=dusk');
  await page.waitForFunction(() => window.DJV && DJV.engineInstance);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(__dirname, 'output', 'ui-overlay.png') });
  await page.click('#start-demo');
  await page.mouse.move(700, 300);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(__dirname, 'output', 'ui-panel.png') });
  expect(errors).toEqual([]);
});
