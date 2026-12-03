import { test, expect, seedAuthenticatedSession, BLANK_MAP_STYLE } from './fixtures';
import { findColours } from './map-pixels';
import { USER_ID, aWorkspace, projectGroups } from '../mocks/fixtures';
import type { Locator, Page } from '@playwright/test';

// Generated from the @test outline in components/workspace-project-details/ProjectMap.vue,
// the map on a project's page (/workspace/1/projects/18). Maps render headless through
// SwiftShader; the test fixture serves a blank base-map style. The tasking endpoints aren't
// in the vendored OpenAPI spec yet, so there is no contract check.

const project = {
  id: 18,
  workspace_id: 1,
  name: 'Example Project 1',
  description: 'Map pedestrian infrastructure',
  instructions: '<p>Short instructions</p>',
  status: 'open',
  review_required: false,
  lock_timeout_hours: 4,
  task_boundary_type: 'grid',
  has_aoi: true,
  task_count: 3,
  percent_completed: 0,
  created_by: USER_ID,
  created_by_name: 'Tester',
  created_at: '2026-01-15T12:00:00.000Z',
  updated_at: '2026-01-15T12:00:00.000Z',
  custom_imagery: null
};

function square(west: number): GeoJSON.Polygon {
  const east = west + 0.01;
  return {
    type: 'Polygon',
    coordinates: [[[west, 47.60], [east, 47.60], [east, 47.61], [west, 47.61], [west, 47.60]]]
  };
}

const lock = {
  user_id: '44444444-4444-4444-4444-444444444444',
  user_name: 'Other Mapper',
  locked_at: '2026-01-16T12:00:00.000Z',
  expires_at: '2099-01-16T16:00:00.000Z'
};

// Statuses whose outline colours nothing else on the map comes close to (the AOI's dashed
// outline is near Ready for mapping's), keyed to each status's outline colour. A task's fill is
// drawn over the AOI's, and shows as `fill` on its own, or as `tintedFill` with the pale-yellow
// fill of a task grid between them.
const STATUSES = [
  { status: 'to_review', outline: '#5f98cc', fill: '#d8ecf8', tintedFill: '#d7e8e7' },
  { status: 'done', outline: '#69b28d', fill: '#d9f4e5', tintedFill: '#d8efd4' },
  { status: 'to_remap', outline: '#d08f57', fill: '#fce1c9', tintedFill: '#fbdcb8' }
];

/** Three tasks in a row at one latitude, from these west edges; Task #1 and Task #3 are locked. */
function tasksAt(wests: number[], statuses: string[]) {
  return wests.map((west, index) => ({
    id: 101 + index,
    task_number: index + 1,
    status: statuses[index]!,
    geometry: square(west),
    area_sqkm: 0.83,
    lock: index === 1 ? null : lock,
    last_mapper: null,
    created_at: '2026-01-15T12:00:00.000Z',
    updated_at: '2026-01-15T12:00:00.000Z'
  }));
}

// As the API returns it: the AOI is always a MultiPolygon.
function aoiBox(west: number, south: number, east: number, north: number) {
  return {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'MultiPolygon',
      coordinates: [[[[west, south], [east, south], [east, north], [west, north], [west, south]]]]
    }
  };
}

// Three tasks 0.05° apart, so Task #2's centre lies midway between the lock markers on Task #1
// and Task #3, well inside the AOI.
const tasks = tasksAt([-122.40, -122.35, -122.30], STATUSES.map(({ status }) => status));
const aoi = aoiBox(-122.41, 47.59, -122.28, 47.62);

// Three tasks side by side along the AOI's north, south and west edges. The AOI runs a little
// further east, so some of its dashes show beside the tasks. The tasks' borders are blue and
// green, far from the dashes' yellow (More mapping required's orange blurs into it).
const edgeTasks = tasksAt([-122.40, -122.39, -122.38], ['to_review', 'done', 'to_review']);
const edgeAoi = aoiBox(-122.40, 47.60, -122.368, 47.61);

// The AOI's dashed outline, as drawn over its fill.
const AOI_DASH = '#d8aa48';

const role = { user_id: USER_ID, user_name: 'Tester', role: 'lead', updated_at: '2026-01-15T12:00:00.000Z' };

const SELECTED_OUTLINE = '#2f3661';

interface ProjectData {
  tasks: ReturnType<typeof tasksAt>;
  aoi: ReturnType<typeof aoiBox>;
}

async function openProject(page: Page, query = '', data: ProjectData = { tasks, aoi }) {
  await seedAuthenticatedSession(page);
  await page.route('**/workspaces/1', route => route.fulfill({ json: aWorkspace }));
  await page.route('**/project-group-roles/**', route => route.fulfill({ json: projectGroups }));
  await page.route('**/workspaces/1/tasking/projects/18', route => route.fulfill({ json: project }));
  await page.route('**/workspaces/1/tasking/projects/18/aoi', route => route.fulfill({ json: data.aoi }));
  await page.route('**/workspaces/1/tasking/projects/18/tasks?**', route => route.fulfill({
    json: { tasks: data.tasks, pagination: { page: 1, page_size: 1000, total: data.tasks.length } }
  }));
  await page.route('**/workspaces/1/tasking/projects/18/roles', route => route.fulfill({ json: { results: [role] } }));
  await page.route(`**/workspaces/1/tasking/projects/18/roles/${USER_ID}`, route => route.fulfill({ json: role }));
  await page.goto(`/workspace/1/projects/18${query}`);
}

function projectMap(page: Page) {
  return page.getByRole('region', { name: 'Project tasks map' });
}

function lockMarker(page: Page, taskNumber: number) {
  return page.getByRole('button', { name: `Locked task #${taskNumber}`, exact: true });
}

function selectedTaskBar(page: Page) {
  return page.getByRole('region', { name: 'Selected task actions' });
}

function legend(page: Page) {
  return page.getByLabel('Task legend');
}

interface Point {
  x: number;
  y: number;
}

async function centreOf(locator: Locator): Promise<Point> {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  return { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 };
}

async function isInside(point: Point, locator: Locator): Promise<boolean> {
  const box = (await locator.boundingBox())!;
  return point.x >= box.x && point.x <= box.x + box.width && point.y >= box.y && point.y <= box.y + box.height;
}

/**
 * Waits until the camera has stopped and returns where the lock markers then are. A camera
 * ease has no DOM signal, but the markers move with it, so they must hold still for a while.
 */
async function markersAtRest(page: Page): Promise<[Point, Point]> {
  let last = '';
  await expect(async () => {
    const now = JSON.stringify(await Promise.all([centreOf(lockMarker(page, 1)), centreOf(lockMarker(page, 3))]));
    const still = now === last;
    last = now;
    expect(still).toBe(true);
  }).toPass({ intervals: [400], timeout: 15_000 });
  return JSON.parse(last);
}

/**
 * Where the lock markers are, once the camera has stopped, from the map's centre. That holds
 * while the view does, even when the map's box changes, e.g. as the Selected task bar opens.
 */
async function markersFromCentre(page: Page): Promise<Point[]> {
  const markers = await markersAtRest(page);
  const centre = await centreOf(projectMap(page));
  return markers.map(({ x, y }) => ({ x: x - centre.x, y: y - centre.y }));
}

/** Loads the page and its map, and waits for the view to settle on the tasks. */
async function openLoadedMap(page: Page, query = '', data?: ProjectData) {
  await openProject(page, query, data);
  // The dev server compiles the page and maplibre-gl on first use, which can be slow.
  await expect(projectMap(page).locator('canvas.maplibregl-canvas')).toBeVisible({ timeout: 30_000 });
  // The lock markers are added once the map has loaded. At the starting zoom they're under
  // 100px apart; once the view is fitted to the tasks they spread across the map.
  await expect(async () => {
    const [task1, task3] = await Promise.all([centreOf(lockMarker(page, 1)), centreOf(lockMarker(page, 3))]);
    expect(task3.x - task1.x).toBeGreaterThan(200);
  }).toPass({ timeout: 15_000 });
  return markersAtRest(page);
}

/** Task #2's centre, midway between the lock markers on Task #1 and Task #3. */
function task2Centre([task1, task3]: [Point, Point]): Point {
  return { x: (task1.x + task3.x) / 2, y: (task1.y + task3.y) / 2 };
}

interface CountOptions {
  /** How far each channel may be from the colour's, out of 255. */
  tolerance?: number;
  /** Elements over the map to leave out, such as the legend, drawn in the status colours. */
  mask?: Locator[];
  /** Only the pixels in these columns, in px from the map's left edge. */
  columns?: [number, number];
}

/** Counts the map's pixels within `tolerance` of a colour, decoding a screenshot in the page. */
async function countPixels(page: Page, colour: string, { tolerance = 14, mask = [], columns }: CountOptions = {}): Promise<number> {
  // Masked elements are painted over in a colour no test here looks for.
  const png = (await projectMap(page).screenshot({ animations: 'disabled', mask, maskColor: '#ff00ff' })).toString('base64');
  const [from, to] = columns ?? [0, Number.MAX_SAFE_INTEGER];

  return page.evaluate(async ({ png, colour, tolerance, from, to }) => {
    const image = new Image();
    image.src = `data:image/png;base64,${png}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, image.width, image.height);
    const target = [1, 3, 5].map(start => Number.parseInt(colour.slice(start, start + 2), 16));
    let count = 0;

    for (let i = 0; i < data.length; i += 4) {
      const column = (i / 4) % image.width;
      if (column >= from && column <= to && target.every((value, channel) => Math.abs(data[i + channel]! - value) <= tolerance)) {
        count++;
      }
    }

    return count;
  }, { png, colour, tolerance, from, to });
}

/**
 * The map's columns, in px from its left edge, that the edge tasks span: from just west of
 * Task #1's west edge, which runs along the AOI's, to just inside Task #3's east edge, short of
 * the AOI's dashes further east. The markers are at the tasks' centres, a task's width apart.
 */
async function edgeTaskColumns(page: Page): Promise<[number, number]> {
  const [task1, task3] = await markersAtRest(page);
  const map = (await projectMap(page).boundingBox())!;
  const halfTask = (task3.x - task1.x) / 4;
  return [task1.x - halfTask - 4 - map.x, task3.x + halfTask - 3 - map.x];
}

/** Where the lock markers on Task #1 and Task #3 are now, moving or not. */
function markersNow(page: Page): Promise<Point[]> {
  return Promise.all([centreOf(lockMarker(page, 1)), centreOf(lockMarker(page, 3))]);
}

test.describe('project map', () => {
  // Room for a cold first page load (up to 30s) on top of the map's own waits.
  test.describe.configure({ timeout: 60_000 });

  test('loads with the legend, each task filled in its status colour alone inside its status-coloured outline, and a lock button on each locked task', async ({ page }) => {
    await openLoadedMap(page);

    await expect(legend(page)).toBeVisible();
    for (const label of ['Ready for mapping', 'Ready for validation', 'More mapping required', 'Completed', 'Locked']) {
      await expect(legend(page)).toContainText(label);
    }

    await expect(page.getByRole('button', { name: /^Locked task #\d+$/ })).toHaveCount(2);
    await expect(lockMarker(page, 1)).toBeVisible();
    await expect(lockMarker(page, 3)).toBeVisible();

    // Each task's status-coloured outline, not covered by the task grid's grey lines. Drawing
    // has no DOM signal, so wait for it.
    for (const { outline } of STATUSES) {
      await expect.poll(() => countPixels(page, outline), { message: outline }).toBeGreaterThan(60);
    }

    // Each task's fill is its status colour alone: no pale-yellow task grid under it tints it.
    // The two differ by a few points, so match them closely.
    const fills = await findColours(
      projectMap(page),
      Object.fromEntries(STATUSES.flatMap(({ status, fill, tintedFill }) => [[status, fill], [`${status} tinted`, tintedFill]])),
      { mask: [legend(page)], tolerance: 4 }
    );
    for (const { status } of STATUSES) {
      expect(fills[status]!.count, status).toBeGreaterThan(1000);
      expect(fills[`${status} tinted`]!.count, `${status} tinted`).toBe(0);
    }
  });

  test('where a task\'s edge runs along the AOI\'s, the task\'s border, in its status colour or navy when selected, is drawn over the AOI\'s dashes', async ({ page }) => {
    const markers = await openLoadedMap(page, '', { tasks: edgeTasks, aoi: edgeAoi });
    const mask = [legend(page)];
    for (const outline of ['#5f98cc', '#69b28d']) {
      await expect.poll(() => countPixels(page, outline, { mask }), { message: outline }).toBeGreaterThan(60);
    }

    // The dashes show east of the tasks, where no task runs along the AOI's edge, and nowhere
    // along the tasks' edges.
    expect(await countPixels(page, AOI_DASH, { mask })).toBeGreaterThan(100);
    expect(await countPixels(page, AOI_DASH, { mask, columns: await edgeTaskColumns(page) })).toBe(0);

    const target = task2Centre(markers);
    await page.mouse.click(target.x, target.y);
    await expect(selectedTaskBar(page)).toContainText('Task #2');

    // Task #2's north and south edges run along the AOI's: its navy border covers the dashes.
    await expect.poll(() => countPixels(page, SELECTED_OUTLINE, { mask })).toBeGreaterThan(2000);
    expect(await countPixels(page, AOI_DASH, { mask })).toBeGreaterThan(100);
    expect(await countPixels(page, AOI_DASH, { mask, columns: await edgeTaskColumns(page) })).toBe(0);
  });

  test('a pan made just after the map loads, before its refresh 300 ms later, isn\'t undone by that refresh', async ({ page }) => {
    // Hold the map's style back until the page's clock is paused, so that the map loads, and
    // sets its refresh 300 ms ahead, on a clock that moves only when the test moves it.
    let releaseStyle!: () => void;
    const styleHeld = new Promise<void>((resolve) => {
      releaseStyle = resolve;
    });
    await page.route('https://tiles.openfreemap.org/styles/**', async (route) => {
      await styleHeld;
      await route.fulfill({ json: BLANK_MAP_STYLE });
    });
    await page.clock.install();
    await openProject(page);
    const map = projectMap(page);
    await expect(map.locator('.spinner-border')).toBeVisible({ timeout: 30_000 });
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1_000));
    releaseStyle();

    // A frame at a time until the map has loaded and shows, under 300 ms before its refresh.
    const canvas = map.locator('canvas.maplibregl-canvas');
    await expect.poll(async () => {
      await page.clock.runFor(16);
      return canvas.isVisible();
    }, { intervals: [50], timeout: 15_000 }).toBe(true);
    // Once shown, the map takes its box's size and starts fitting its view to the tasks. The
    // user grabs it a few frames into that.
    const surface = (await map.locator('.project-detail-map').boundingBox())!;
    await expect.poll(async () => (await canvas.boundingBox())?.width).toBe(surface.width);
    await page.clock.runFor(48);
    const before = await markersNow(page);

    // Pressed above the markers, which are near the middle, so the drag starts on the map.
    const start = { x: surface.x + surface.width / 2, y: surface.y + surface.height / 3 };
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x + 150, start.y + 60, { steps: 5 });
    await page.mouse.up();
    await page.clock.runFor(16);
    const panned = await markersNow(page);
    panned.forEach((point, index) => {
      expect(Math.abs(point.x - before[index]!.x - 150)).toBeLessThanOrEqual(5);
      expect(Math.abs(point.y - before[index]!.y - 60)).toBeLessThanOrEqual(5);
    });

    // Past the refresh, with time for any view change it starts to finish.
    await page.clock.runFor(1_500);
    const after = await markersNow(page);
    after.forEach((point, index) => {
      expect(Math.abs(point.x - panned[index]!.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(point.y - panned[index]!.y)).toBeLessThanOrEqual(1);
    });
  });

  test('clicking a task\'s polygon selects and highlights it, leaving the view where it was', async ({ page }) => {
    await openLoadedMap(page);
    // A view of the user's own, not the one fitted to the tasks.
    await page.getByRole('button', { name: 'Zoom in' }).click();
    const target = task2Centre(await markersAtRest(page));
    // Drawing has no DOM signal: wait until Task #2 is drawn before clicking it.
    await expect.poll(() => countPixels(page, STATUSES[1]!.outline)).toBeGreaterThan(60);
    const before = await markersFromCentre(page);
    const highlightBefore = await countPixels(page, SELECTED_OUTLINE);

    await page.mouse.click(target.x, target.y);

    await expect(selectedTaskBar(page)).toContainText('Task #2');
    // Long enough for any camera ease to have moved the markers.
    await page.waitForTimeout(1_000);
    const after = await markersFromCentre(page);
    after.forEach((point, index) => {
      expect(Math.abs(point.x - before[index]!.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(point.y - before[index]!.y)).toBeLessThanOrEqual(1);
    });
    await expect.poll(() => countPixels(page, SELECTED_OUTLINE)).toBeGreaterThan(highlightBefore + 200);
  });

  test('clicking a lock button selects its task', async ({ page }) => {
    await openLoadedMap(page);

    await lockMarker(page, 3).click();

    await expect(selectedTaskBar(page)).toContainText('Task #3');
  });

  test('a lock button activated from the keyboard selects its task and keeps focus', async ({ page }) => {
    await openLoadedMap(page);
    const marker = lockMarker(page, 1);

    await marker.focus();
    await page.keyboard.press('Enter');

    await expect(selectedTaskBar(page)).toContainText('Task #1');
    await expect(marker).toBeFocused();
  });

  test('picking a task outside the map\'s view from the Tasks list brings it, not every task, into view', async ({ page }) => {
    await openLoadedMap(page, '?tab=tasks');
    const map = projectMap(page);
    await page.getByRole('button', { name: 'Zoom in' }).click();
    const [task1, task3] = await markersAtRest(page);
    expect(await isInside(task1, map)).toBe(false);
    expect(await isInside(task3, map)).toBe(false);

    await page.getByRole('button', { name: 'Task #1', exact: true }).click();

    await expect(selectedTaskBar(page)).toContainText('Task #1');
    const [task1After, task3After] = await markersAtRest(page);
    expect(await isInside(task1After, map)).toBe(true);
    expect(await isInside(task3After, map)).toBe(false);
  });

  test('without WebGL2 the map says it could not be loaded, and the Tasks list still selects tasks', async ({ page }) => {
    await page.addInitScript(() => {
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
        return type === 'webgl2' ? null : getContext.apply(this, [type, ...rest] as Parameters<typeof getContext>);
      } as typeof getContext;
    });
    await openProject(page, '?tab=tasks');

    await expect(projectMap(page)).toContainText('The map could not be loaded.', { timeout: 30_000 });
    await expect(legend(page)).toHaveCount(0);

    await page.getByRole('button', { name: 'Task #2', exact: true }).click();

    await expect(selectedTaskBar(page)).toContainText('Task #2');
  });
});
