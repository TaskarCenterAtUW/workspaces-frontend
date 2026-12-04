import { test, expect } from './fixtures';

// Every map (maplibre-gl 6) needs WebGL2. Headless Chromium provides it in
// software through SwiftShader, which playwright.config.ts enables. If this
// test fails, every map test fails with it: check that flag first.
test('headless Chromium provides the WebGL2 the maps need', async ({ page }) => {
  await page.goto('about:blank');

  const hasWebGl2 = await page.evaluate(() =>
    document.createElement('canvas').getContext('webgl2') !== null
  );

  expect(hasWebGl2).toBe(true);
});
