import { readFile } from 'node:fs/promises';
import { test, expect, seedAuthenticatedSession } from './fixtures';
import { aWorkspace, projectGroups } from '../mocks/fixtures';

import type { Locator, Page } from '@playwright/test';

const MAX_LENGTH = 10_000;

// The API rejects a description over 10000 characters. The wizard must flag it on the Details step
// and keep Next disabled, instead of letting it fail at "Create Project" with a generic error.
test.describe('project create wizard', () => {
  test('flags an over-long description on the Details step and blocks Next', async ({ page }) => {
    await seedAuthenticatedSession(page);
    await page.route('**/workspaces/1', route => route.fulfill({ json: aWorkspace }));
    // No data yet: the map opens on the world.
    await page.route('**/workspaces/1/bbox', route => route.fulfill({ status: 204 }));
    await page.route('**/project-group-roles/**', route => route.fulfill({ json: projectGroups }));
    await page.route('**/workspaces/1/tasking/projects/validate-name**', route =>
      route.fulfill({ json: { exists: false } })
    );
    await page.route('**/workspaces/1/users**', route => route.fulfill({ json: [] }));

    await page.goto('/workspace/1/projects/create');

    await page.locator('input[type="text"]').first().fill('Example Project 1');
    await expect(page.getByText('Name available')).toBeVisible();

    const next = page.getByRole('button', { name: 'Next' });
    await expect(next).toBeEnabled();

    const description = page.locator('textarea').first();
    await description.fill('x'.repeat(MAX_LENGTH + 1));

    await expect(page.locator('#project-wizard-description-error')).toContainText('at most 10000 characters');
    await expect(next).toBeDisabled();

    await description.fill('x'.repeat(MAX_LENGTH));

    await expect(page.locator('#project-wizard-description-error')).toHaveCount(0);
    await expect(next).toBeEnabled();
  });
});

type Position = [number, number];
type Rgb = [number, number, number];

interface Extent {
  min_lon: number;
  min_lat: number;
  max_lon: number;
  max_lat: number;
}

// Colours the wizard map (components/project-wizard/AoiGeometryMap.vue) draws the area with.
const AOI_OUTLINE: Rgb = [0xcf, 0x98, 0x30];
const CORNER_HANDLE: Rgb = [0xf4, 0xc7, 0x65];

// The camera padding the page gives the map at 992px and wider: the side panel covers its left.
const WIDE_PADDING = { top: 56, right: 56, bottom: 56, left: 580 };

// A 0.6° x 0.3° area near Seattle, big enough to be framed below the 11.5 zoom cap.
const UPLOADED_AREA = {
  type: 'Feature',
  properties: {},
  geometry: {
    type: 'Polygon',
    coordinates: [[
      [-122.6, 47.45],
      [-122.0, 47.45],
      [-122.0, 47.75],
      [-122.6, 47.75],
      [-122.6, 47.45]
    ]]
  }
};

// Narrower, so it is framed to the map's height and a pan keeps it clear of the side panel.
const NARROW_AREA = {
  ...UPLOADED_AREA,
  geometry: {
    type: 'Polygon',
    coordinates: [[
      [-122.4, 47.45],
      [-122.2, 47.45],
      [-122.2, 47.75],
      [-122.4, 47.75],
      [-122.4, 47.45]
    ]]
  }
};

// Around Boston, far from anywhere the map would show by default.
const BOSTON_EXTENT: Extent = { min_lon: -71.2, min_lat: 42.25, max_lon: -70.95, max_lat: 42.45 };

async function stubWizard(page: Page, { extent = null }: { extent?: Extent | null } = {}) {
  await seedAuthenticatedSession(page);
  await page.route('**/workspaces/1', route => route.fulfill({ json: aWorkspace }));
  await page.route('**/workspaces/1/bbox', route =>
    extent ? route.fulfill({ json: extent }) : route.fulfill({ status: 204 })
  );
  await page.route('**/project-group-roles/**', route => route.fulfill({ json: projectGroups }));
  await page.route('**/workspaces/1/tasking/projects/validate-name**', route =>
    route.fulfill({ json: { exists: false } })
  );
  await page.route('**/project-group/*/users**', route => route.fulfill({ json: [] }));
}

/** Fills in the Details step and moves on to the Area step, once its map has loaded. */
async function openAreaStep(page: Page) {
  await page.goto('/workspace/1/projects/create');
  await expect(page.locator('.project-wizard-map canvas.maplibregl-canvas')).toBeVisible();

  await page.locator('input[type="text"]').first().fill('Example Project 1');
  await expect(page.getByText('Name available')).toBeVisible();
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByRole('heading', { name: 'Area Of Interest' })).toBeVisible();

  // The map frames its view with a 500ms ease, which has no DOM signal: wait it out, since clicks
  // during an ease land somewhere else.
  await settleCamera(page);
}

async function settleCamera(page: Page) {
  await page.waitForTimeout(1_200);
}

/** The part of the map the side panel doesn't cover, in page coordinates. */
async function openMapArea(page: Page) {
  const map = (await page.locator('.project-wizard-map').boundingBox())!;
  const panel = (await page.locator('.project-create-panel').boundingBox())!;
  // Below 992px the panel sits above the map instead of over its left side.
  const overlaps = panel.y + panel.height > map.y;
  const left = overlaps ? Math.max(map.x, panel.x + panel.width) : map.x;

  return { x: left, y: map.y, width: map.x + map.width - left, height: map.height };
}

/** Three corners of a triangle in the open part of the map, clear of its edges. */
async function trianglePoints(page: Page): Promise<Position[]> {
  const open = await openMapArea(page);
  const left = open.x + open.width * 0.25;
  const right = open.x + open.width * 0.75;

  return [
    [left, open.y + open.height * 0.3],
    [right, open.y + open.height * 0.3],
    [(left + right) / 2, open.y + open.height * 0.7]
  ];
}

async function areaText(page: Page) {
  return (await page.locator('.project-wizard-area-measurement').innerText()).split('\n')[0];
}

/**
 * Draws a triangle by clicking its corners and double-clicking the last. Clicks are paced, as a
 * person's are, so each lands as its own click rather than part of a double-click.
 */
async function drawTriangle(page: Page, points: Position[]) {
  await page.getByRole('button', { name: 'Draw' }).click();

  for (const [x, y] of points.slice(0, -1)) {
    await page.mouse.click(x, y);
    await page.waitForTimeout(400);
  }

  const [x, y] = points.at(-1)!;
  await page.mouse.dblclick(x, y);
  await expect(page.getByText('The drawn polygon is active on the map.')).toBeVisible();
}

/** The area's ring, as Download Area of Interest saves it. */
async function downloadedRing(page: Page): Promise<Position[]> {
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /Download Area of Interest/ }).click();
  const file = await (await download).path();
  const geojson = JSON.parse(await readFile(file, 'utf8'));

  return geojson.features[0].geometry.coordinates[0];
}

function within(ring: Position[], extent: Extent) {
  return ring.every(([lon, lat]) =>
    lon >= extent.min_lon && lon <= extent.max_lon && lat >= extent.min_lat && lat <= extent.max_lat
  );
}

async function uploadArea(page: Page, area: object = UPLOADED_AREA) {
  await page.locator('input[type="file"]').setInputFiles({
    name: 'area.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(area))
  });
  await expect(page.getByText('The uploaded GeoJSON is active on the map.')).toBeVisible();
  await settleCamera(page);
}

interface ColourBox {
  count: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/**
 * Where `colour` shows on the map, right of the side panel, in coordinates relative to the map.
 * The canvas alone shows what the map drew, so this reads a screenshot of it; the PNG is decoded
 * in the page, which needs no image library here.
 */
async function colourBox(page: Page, map: Locator, colour: Rgb): Promise<ColourBox> {
  const mapBox = (await map.boundingBox())!;
  const open = await openMapArea(page);
  const png = await map.screenshot();

  return page.evaluate(async ({ base64, colour, fromX }) => {
    const bytes = Uint8Array.from(atob(base64), character => character.charCodeAt(0));
    const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const canvas = new OffscreenCanvas(image.width, image.height);
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    const { data, width, height } = context.getImageData(0, 0, image.width, image.height);
    const box = { count: 0, minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };

    for (let y = 0; y < height; y++) {
      for (let x = Math.ceil(fromX); x < width; x++) {
        const i = (y * width + x) * 4;

        if (Math.abs(data[i]! - colour[0]) <= 24 && Math.abs(data[i + 1]! - colour[1]) <= 24
          && Math.abs(data[i + 2]! - colour[2]) <= 24) {
          box.count++;
          box.minX = Math.min(box.minX, x);
          box.maxX = Math.max(box.maxX, x);
          box.minY = Math.min(box.minY, y);
          box.maxY = Math.max(box.maxY, y);
        }
      }
    }

    return box;
  }, { base64: png.toString('base64'), colour, fromX: open.x - mapBox.x });
}

/** Clusters of the corner-handle colour big enough to be handles, as centres relative to the map. */
async function cornerHandles(page: Page, map: Locator) {
  const png = await map.screenshot();

  return page.evaluate(async ({ base64, colour }) => {
    const bytes = Uint8Array.from(atob(base64), character => character.charCodeAt(0));
    const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const canvas = new OffscreenCanvas(image.width, image.height);
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    const { data, width, height } = context.getImageData(0, 0, image.width, image.height);
    const clusters: { x: number; y: number; n: number }[] = [];

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;

        if (Math.abs(data[i]! - colour[0]) <= 14 && Math.abs(data[i + 1]! - colour[1]) <= 14
          && Math.abs(data[i + 2]! - colour[2]) <= 14) {
          let cluster = clusters.find(c => Math.abs(c.x - x) < 15 && Math.abs(c.y - y) < 15);

          if (!cluster) {
            cluster = { x, y, n: 0 };
            clusters.push(cluster);
          }
          cluster.n++;
        }
      }
    }

    return clusters.filter(cluster => cluster.n > 30);
  }, { base64: png.toString('base64'), colour: CORNER_HANDLE });
}

test.describe('project create wizard: area map', () => {
  // @test e2e: on the Area step, pressing Draw and clicking three points shows "Area of interest captured" and enables Next from the third click; the area shown changes with each click but not as the pointer moves; double-clicking the last point keeps "The drawn polygon is active on the map.", and a further click on the map then leaves the area unchanged
  test('draws an area from the clicked corners only', async ({ page }) => {
    await stubWizard(page);
    await openAreaStep(page);

    const next = page.getByRole('button', { name: 'Next' });
    const open = await openMapArea(page);
    const [left, right] = [open.x + open.width * 0.25, open.x + open.width * 0.75];
    const [top, bottom] = [open.y + open.height * 0.3, open.y + open.height * 0.7];
    const [a, b, c, d]: Position[] = [[left, top], [right, top], [right, bottom], [left, bottom]];
    await expect(next).toBeDisabled();

    await page.getByRole('button', { name: 'Draw' }).click();
    await page.mouse.click(...a!);
    await page.waitForTimeout(400);
    await page.mouse.click(...b!);
    await page.waitForTimeout(400);
    await expect(page.getByText('Area of interest captured')).toHaveCount(0);

    await page.mouse.click(...c!);
    await expect(page.getByText('Area of interest captured')).toBeVisible();
    await expect(page.getByText('Click to add corners. Double-click the last corner to finish drawing.')).toBeVisible();
    await expect(page.getByText('The drawn polygon is active on the map.')).toHaveCount(0);
    await expect(next).toBeEnabled();
    const threeCorners = await areaText(page);
    expect(threeCorners).toMatch(/^Area: [\d,.]+ mi²$/);
    expect(threeCorners).not.toBe('Area: 0.00 mi²');

    // The line to the pointer is a guide: the area doesn't follow it.
    await page.mouse.move(d![0], d![1] - 40, { steps: 5 });
    await page.waitForTimeout(400);
    expect(await areaText(page)).toBe(threeCorners);

    await page.mouse.dblclick(...d!);
    await expect(page.getByText('The drawn polygon is active on the map.')).toBeVisible();
    await expect.poll(() => areaText(page)).not.toBe(threeCorners);
    const fourCorners = await areaText(page);

    await page.waitForTimeout(400);
    await page.mouse.click((left + right) / 2, (top + bottom) / 2);
    await page.waitForTimeout(400);
    expect(await areaText(page)).toBe(fourCorners);
  });

  // @test e2e: every corner of a drawn area gets a handle, and dragging one changes the area shown in the panel
  test('puts a handle on every corner, which can be dragged', async ({ page }) => {
    await stubWizard(page);
    await openAreaStep(page);
    const map = page.locator('.project-wizard-map');
    const points = await trianglePoints(page);

    await drawTriangle(page, points);
    await page.waitForTimeout(800);
    expect(await cornerHandles(page, map)).toHaveLength(3);

    const before = await areaText(page);
    const [x, y] = points[2]!;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + 60, { steps: 8 });
    await page.mouse.up();

    await expect.poll(() => areaText(page)).not.toBe(before);
  });

  // @test e2e: an uploaded area is framed in the open part of the map, right of the side panel, and drawn there with a handle on each corner
  test('frames an uploaded area in the open part of the map', async ({ page }) => {
    await stubWizard(page);
    await openAreaStep(page);
    const map = page.locator('.project-wizard-map');
    const mapBox = (await map.boundingBox())!;

    await uploadArea(page);

    const outline = await colourBox(page, map, AOI_OUTLINE);
    // Fitted between the padding: about the open width, not a dot at the edge.
    expect(outline.count).toBeGreaterThan(1_000);
    expect(outline.minX).toBeGreaterThanOrEqual(WIDE_PADDING.left - 8);
    expect(outline.maxX).toBeLessThanOrEqual(mapBox.width - WIDE_PADDING.right + 8);
    expect(outline.maxX - outline.minX).toBeGreaterThan((mapBox.width - WIDE_PADDING.left - WIDE_PADDING.right) * 0.6);
    expect(await cornerHandles(page, map)).toHaveLength(4);
  });

  // @test e2e: clearing the area with Reset keeps the map where it was: a triangle then drawn in the open part of the map lies inside the cleared area
  test('keeps the map where it was when the area is cleared', async ({ page }) => {
    await stubWizard(page);
    await openAreaStep(page);
    await uploadArea(page);

    await page.getByRole('button', { name: 'Reset' }).click();
    await expect(page.getByText('Area of interest captured')).toHaveCount(0);
    await settleCamera(page);

    await drawTriangle(page, await trianglePoints(page));
    const ring = await downloadedRing(page);

    expect(within(ring, { min_lon: -122.6, min_lat: 47.45, max_lon: -122.0, max_lat: 47.75 })).toBe(true);
  });

  // @test e2e: until the user pans, crossing the 992px layout breakpoint frames the area again with the new padding; after they pan, resizing the window leaves the map where they put it
  test('frames the area again on resize until the user pans', async ({ page }) => {
    await stubWizard(page);
    await openAreaStep(page);
    const map = page.locator('.project-wizard-map');
    await uploadArea(page, NARROW_AREA);

    // Narrower than 992px, the panel sits above a full-width map with 28px padding all round.
    await page.setViewportSize({ width: 900, height: 900 });
    await settleCamera(page);
    const stacked = (await map.boundingBox())!;
    const framed = await colourBox(page, map, AOI_OUTLINE);
    expect((framed.minX + framed.maxX) / 2).toBeCloseTo(stacked.width / 2, -2);
    expect(framed.minX).toBeGreaterThanOrEqual(28 - 8);
    expect(framed.maxX).toBeLessThanOrEqual(stacked.width - 28 + 8);
    expect(framed.minY).toBeGreaterThanOrEqual(28 - 8);
    expect(framed.maxY).toBeLessThanOrEqual(stacked.height - 28 + 8);

    // Back across the breakpoint, the area is framed right of the side panel again.
    await page.setViewportSize({ width: 1280, height: 720 });
    await settleCamera(page);
    const wide = (await map.boundingBox())!;
    const reframed = await colourBox(page, map, AOI_OUTLINE);
    expect((reframed.minX + reframed.maxX) / 2)
      .toBeCloseTo((WIDE_PADDING.left + wide.width - WIDE_PADDING.right) / 2, -2);

    // Pan the map 100px right, then make the window narrower: the area stays where the pan put it.
    const centreY = wide.y + wide.height / 2;
    await page.mouse.move(wide.x + reframed.minX - 100, centreY);
    await page.mouse.down();
    await page.mouse.move(wide.x + reframed.minX, centreY, { steps: 10 });
    await page.mouse.up();
    await settleCamera(page);
    const panned = await colourBox(page, map, AOI_OUTLINE);
    // About 100px: the pan carries on a little after the mouse is released.
    expect((panned.minX + panned.maxX) / 2).toBeGreaterThan((reframed.minX + reframed.maxX) / 2 + 50);

    await page.setViewportSize({ width: 1100, height: 720 });
    await settleCamera(page);
    const resized = await colourBox(page, map, AOI_OUTLINE);
    // Not framed again: same size, and maplibre keeps the view's centre where the padding puts it,
    // which is 90px further left on a map 180px narrower.
    expect(resized.maxX - resized.minX).toBeCloseTo(panned.maxX - panned.minX, -1);
    expect((resized.minX + resized.maxX) / 2).toBeCloseTo((panned.minX + panned.maxX) / 2 - 90, -1);
  });

  // @test e2e: with workspace data, the map opens on its extent: a triangle drawn in the open part of the map on the Area step lies within the extent
  test('opens on the workspace\'s extent', async ({ page }) => {
    await stubWizard(page, { extent: BOSTON_EXTENT });
    await openAreaStep(page);

    await drawTriangle(page, await trianglePoints(page));
    const ring = await downloadedRing(page);

    expect(within(ring, BOSTON_EXTENT)).toBe(true);
  });
});

// @test e2e: the instructions text box is named for its heading: "Instructions" on the wizard's Settings step
test('names the instructions text box on the Settings step', async ({ page }) => {
  await stubWizard(page);
  await openAreaStep(page);
  await uploadArea(page);

  await page.getByRole('button', { name: 'Next' }).click();

  await expect(page.getByRole('textbox', { name: 'Instructions' })).toBeVisible();
});

// Opened from the projects list ("New Project"): Nuxt shows a non-fatal error thrown in a page's
// setup only during the app's first load, so after in-app navigation the page was blank.
test.describe('project create page load failures', () => {
  const newProject = (page: Page) => page.getByRole('link', { name: /New Project/ });
  const errorPage = (page: Page) => page.getByRole('alert').filter({ has: page.getByRole('heading', { level: 1 }) });

  async function openProjectsList(page: Page) {
    await stubWizard(page);
    await page.route('**/workspaces/1/tasking/projects?**', route =>
      route.fulfill({ json: { results: [], pagination: { page: 1, page_size: 10, total: 0 } } })
    );
    await page.goto('/workspace/1/projects');
    await expect(newProject(page)).toBeVisible();
  }

  // @test e2e: opened from the projects list ("New Project"), a failure to load the user's TDEI roles in the workspace's project group
  //            shows the error page "Failed to load TDEI project group roles", never a blank page
  test('a failure to load the user\'s TDEI roles shows "Failed to load TDEI project group roles"', async ({ page }) => {
    await openProjectsList(page);
    // From here on, the roles fail to load.
    await page.route('**/project-group-roles/**', route =>
      route.fulfill({ status: 500, json: { detail: 'Internal Server Error' } })
    );

    await newProject(page).click();

    await expect(page).toHaveURL('/workspace/1/projects/create');
    await expect(errorPage(page).getByRole('heading', { level: 1, name: 'Failed to load TDEI project group roles' })).toBeVisible();
    // Inside the app's layout, so the navbar is still there to get around.
    await expect(page.getByRole('navigation').first()).toBeVisible();
  });

  // @test e2e: a user who may not create projects (neither the workspace's lead nor a POC of its project group) who reaches this
  //            page from within the app sees the error page "You can't create projects in this workspace", saying "Only workspace
  //            leads or project group POCs can create projects.", never a blank page
  test('a user who may no longer create projects sees why on the error page', async ({ page }) => {
    await openProjectsList(page);
    // Meanwhile the user stopped leading the workspace, and holds no TDEI role in its project group.
    await page.route('**/workspaces/1', route => route.fulfill({ json: { ...aWorkspace, role: 'contributor' } }));
    await page.route('**/project-group-roles/**', route =>
      route.fulfill({ json: [{ ...projectGroups[0], roles: [] }] })
    );

    await newProject(page).click();

    await expect(page).toHaveURL('/workspace/1/projects/create');
    await expect(errorPage(page).getByRole('heading', { level: 1, name: 'You can\'t create projects in this workspace' }))
      .toBeVisible();
    await expect(errorPage(page)).toContainText('Only workspace leads or project group POCs can create projects.');
    await expect(page.getByRole('navigation').first()).toBeVisible();
  });
});
