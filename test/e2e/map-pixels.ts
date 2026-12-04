import type { Locator } from '@playwright/test';

// A map draws only to its canvas, so where nothing in the DOM shows what it
// drew, a test looks at the pixels: how many there are of a colour, and where.
// Never compare whole screenshots; count a colour with a generous threshold.

export interface ColourPixels {
  /** How many pixels are within the tolerance of the colour. */
  count: number;
  /** Their mean position, as fractions of the target's width and height. */
  x: number;
  y: number;
}

export interface FindColoursOptions {
  /** Elements over the map to leave out, such as a legend in the same colours (MapLibre's controls always are). */
  mask?: Locator[];
  /** How far each channel may be from the colour's, out of 255. */
  tolerance?: number;
}

/**
 * Finds the pixels of each colour ('#rrggbb') in a screenshot of `target`. The
 * screenshot is decoded in the page, which reads PNG without any package.
 */
export async function findColours<Name extends string>(
  target: Locator,
  colours: Record<Name, string>,
  { mask = [], tolerance = 14 }: FindColoursOptions = {}
): Promise<Record<Name, ColourPixels>> {
  // Masked elements are painted over in a colour no map test looks for. MapLibre's own
  // controls (zoom buttons, attribution) always are: they aren't what the map drew, and
  // their edges come out in other colours on other platforms (on Linux, the "MapLibre"
  // link's text has bluish-grey edges, within the tolerance of a grid line's colour).
  // Each control, not their container, which has no size of its own.
  const controls = target.locator('.maplibregl-ctrl');
  const screenshot = await target.screenshot({ animations: 'disabled', mask: [...mask, controls], maskColor: '#ff00ff' });
  // Playwright's argument typing loses a generic record, so pass plain strings.
  const wanted: Record<string, string> = colours;

  return await target.page().evaluate(async ({ png, colours, tolerance }) => {
    const image = new Image();
    image.src = `data:image/png;base64,${png}`;
    await image.decode();

    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d', { willReadFrequently: true })!;
    context.drawImage(image, 0, 0);
    const { data, width, height } = context.getImageData(0, 0, canvas.width, canvas.height);

    const found = Object.entries(colours).map(([name, hex]) => {
      const value = Number.parseInt(hex.slice(1), 16);
      return { name, rgb: [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff], count: 0, x: 0, y: 0 };
    });

    for (let i = 0; i < data.length; i += 4) {
      for (const colour of found) {
        if (colour.rgb.every((channel, offset) => Math.abs(data[i + offset]! - channel) <= tolerance)) {
          const pixel = i / 4;
          colour.count++;
          colour.x += pixel % width;
          colour.y += Math.floor(pixel / width);
        }
      }
    }

    return Object.fromEntries(found.map(({ name, count, x, y }) => [
      name,
      { count, x: count ? x / count / width : NaN, y: count ? y / count / height : NaN }
    ]));
  }, { png: screenshot.toString('base64'), colours: wanted, tolerance }) as Record<Name, ColourPixels>;
}
