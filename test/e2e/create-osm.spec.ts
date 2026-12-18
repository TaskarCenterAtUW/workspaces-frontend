import { test, expect, seedAuthenticatedSession, seedProjectGroupSelection } from './fixtures';
import { recordContract } from './contract';
import { findColours } from './map-pixels';
import { myWorkspaces, projectGroups, PROJECT_GROUP_ID } from '../mocks/fixtures';

import type { Page, Route } from '@playwright/test';

// Generated from the @test outlines in pages/workspace/create/osm.vue and
// components/osm-region/{Map,PlaceSearch,BoundaryUpload}.vue.
//
// The page creates the workspace with POST workspaces/from-osm, which queues an import job, then lands on the
// dashboard with the new workspace selected and its status Queued.
//
// Place search goes to Nominatim, which E2E points at http://api.test/nominatim/
// (VITE_NOMINATIM_URL in playwright.config.ts).

const NEW_WORKSPACE_ID = 77;
const COLD_ROUTE_TIMEOUT = 30_000;

const createdWorkspace = {
  id: NEW_WORKSPACE_ID,
  type: 'osw',
  title: 'Capitol Hill Sidewalks',
  description: null,
  tdeiProjectGroupId: PROJECT_GROUP_ID,
  tdeiRecordId: null,
  tdeiServiceId: null,
  tdeiMetadata: null,
  createdAt: '2026-12-15T12:00:00.000Z',
  createdBy: '22222222-2222-2222-2222-222222222222',
  createdByName: 'Tester',
  externalAppAccess: 0,
  kartaViewToken: null,
  role: 'lead',
  importStatus: 'queued'
};

const capitolHill = {
  place_id: 5001,
  display_name: 'Capitol Hill, Seattle, King County, Washington, United States',
  category: 'boundary',
  type: 'administrative',
  boundingbox: ['47.61', '47.64', '-122.33', '-122.30'],
  geojson: {
    type: 'Polygon',
    coordinates: [[[-122.33, 47.61], [-122.30, 47.61], [-122.30, 47.64], [-122.33, 47.64], [-122.33, 47.61]]]
  }
};
const spaceNeedle = {
  place_id: 5002,
  display_name: 'Space Needle, Seattle',
  category: 'tourism',
  type: 'attraction',
  boundingbox: ['47.6200', '47.6210', '-122.3500', '-122.3490'],
  geojson: { type: 'Point', coordinates: [-122.3493, 47.6205] }
};
const pioneerSquare = {
  place_id: 5003,
  display_name: 'Pioneer Square, Seattle',
  category: 'place',
  type: 'neighbourhood',
  boundingbox: ['47.598', '47.604', '-122.338', '-122.329']
};

interface Stubs {
  createdBodies: Record<string, unknown>[];
  searches: string[];
}

async function stubFlow(page: Page, createBehavior?: (route: Route) => unknown): Promise<Stubs> {
  const stubs: Stubs = { createdBodies: [], searches: [] };

  await page.route('**/tdei-user/project-group-roles/**', route => route.fulfill({ json: projectGroups }));
  await page.route('**/workspaces/check', route => route.fulfill({ json: { available: true } }));
  await page.route('**/workspaces/check-create', route => route.fulfill({ json: { canCreate: true } }));
  await page.route('**/nominatim/search**', (route) => {
    const q = new URL(route.request().url()).searchParams.get('q') ?? '';
    stubs.searches.push(q);
    return route.fulfill({ json: q === 'nowhere' ? [] : [capitolHill, pioneerSquare, spaceNeedle] });
  });
  await page.route('**/workspaces/from-osm', (route) => {
    stubs.createdBodies.push(route.request().postDataJSON());
    return createBehavior
      ? createBehavior(route)
      : route.fulfill({ status: 202, json: { workspaceId: NEW_WORKSPACE_ID, jobId: 3 } });
  });
  await page.route('**/workspaces/mine', route => route.fulfill({ json: [...myWorkspaces, createdWorkspace] }));
  await page.route('**/workspaces/*/bbox', route => route.fulfill({ status: 204, body: '' }));

  return stubs;
}

async function openPage(page: Page) {
  await seedAuthenticatedSession(page);
  await seedProjectGroupSelection(page, { id: PROJECT_GROUP_ID, name: 'Puget Sound' });
  await page.goto('/workspace/create/osm');
  await expect(page.getByRole('heading', { name: 'Create from OSM Region' }))
    .toBeVisible({ timeout: COLD_ROUTE_TIMEOUT });
}

async function fillDetails(page: Page) {
  await page.getByLabel('Workspace Title').fill('Capitol Hill Sidewalks');
  await page.getByLabel('Description (optional)').fill('Downtown sidewalks');
  await page.locator('#create_osm_project_group').click();
  await page.getByText('Puget Sound').click();
}

/** The map canvas, once its layers and handlers are in. */
async function mapBox(page: Page) {
  await expect(page.locator('.region-map-canvas[data-map-ready]')).toBeVisible({ timeout: COLD_ROUTE_TIMEOUT });
  const box = await page.locator('.region-map-canvas canvas').boundingBox();

  if (!box) {
    throw new Error('The map canvas has no box.');
  }

  return (fx: number, fy: number) => ({ x: box.x + box.width * fx, y: box.y + box.height * fy });
}

// Waits until the map shows this many corner handles, so they can be grabbed.
const cornersShown = (page: Page, count: number) =>
  expect(page.locator(`.region-map-canvas[data-corners="${count}"]`)).toBeAttached();

type At = (fx: number, fy: number) => { x: number; y: number };

// Draws a four-cornered polygon with the one drawing tool: three clicks, then
// a double-click on the last corner to finish. Corners are fractions of the map.
async function drawSquare(page: Page, at: At, from = 0.3, to = 0.6) {
  await page.getByRole('button', { name: 'Draw polygon' }).click();
  await page.mouse.click(at(from, from).x, at(from, from).y);
  await page.mouse.click(at(to, from).x, at(to, from).y);
  await page.mouse.click(at(to, to).x, at(to, to).y);
  await page.mouse.dblclick(at(from, to).x, at(from, to).y);
}

const selectedArea = (page: Page) => page.getByRole('status', { name: 'Selected area' });
const createButton = (page: Page) => page.getByRole('button', { name: 'Create Workspace' });

test.describe('create workspace from OSM region', () => {
  // @test e2e: the "from OSM region" button on Create a Workspace opens this page: a map, three ways
  //            to choose the area (Draw, Search, Upload) and the workspace title and project group
  //            fields of the Blank workspace form (playwright snapshot the panel)
  test('opens from Create a Workspace with the map, area tabs and details form', async ({ page }) => {
    await stubFlow(page);
    await seedAuthenticatedSession(page);
    await page.goto('/workspace/create');
    await page.getByRole('link', { name: /^Create From OSM/ }).click();

    await expect(page).toHaveURL(/\/workspace\/create\/osm$/, { timeout: COLD_ROUTE_TIMEOUT });
    await expect(page.getByRole('heading', { name: 'Create from OSM Region' }))
      .toBeVisible({ timeout: COLD_ROUTE_TIMEOUT });
    await expect(page.getByRole('application', { name: /Map for choosing the import area/ })).toBeVisible();
    await expect(page.getByRole('tab', { name: /Draw/ })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByLabel('Workspace Title')).toBeVisible();
    // The type is fixed to OSW, so the Blank form's dataset type choice is left out.
    await expect(page.getByText('Dataset Type')).toHaveCount(0);

    await expect(page.locator('.create-osm-panel')).toMatchAriaSnapshot();
  });

  // @test e2e: the area, the drawing and the corner handles use the project wizard's look (POLYGON_EDITOR_PAINT), and the cursor is a "grab" hand when not drawing
  test('draws and edits the area with the project wizard\'s look', async ({ page }) => {
    await stubFlow(page);
    await openPage(page);
    const at = await mapBox(page);
    const map = page.getByRole('application', { name: /Map for choosing the import area/ });
    const canvas = page.locator('.region-map-canvas canvas');

    await expect(canvas).toHaveCSS('cursor', 'grab');
    await page.getByRole('button', { name: 'Draw polygon' }).click();
    await expect(canvas).toHaveCSS('cursor', 'crosshair');
    await page.keyboard.press('Escape');

    await drawSquare(page, at);
    await cornersShown(page, 4);
    await expect(canvas).toHaveCSS('cursor', 'grab');

    // The wizard's amber outline and corners are drawn; the old purple isn't.
    const COLOURS = { outline: '#cf9830', corner: '#f4c765', purple: '#4b2e83' };
    await expect.poll(async () => (await findColours(map, COLOURS)).outline.count).toBeGreaterThan(100);
    const pixels = await findColours(map, COLOURS);
    expect(pixels.corner.count).toBeGreaterThan(20);
    expect(pixels.purple.count).toBe(0);
  });

  // @test e2e: Create Workspace stays disabled until there is both a boundary and a valid title and project group
  // @test e2e: the Draw tab has one tool, Draw polygon; drawing on the map sets the boundary and shows its area; Clear removes it
  test('has one drawing tool, and enables Create only with a boundary and details', async ({ page }) => {
    await stubFlow(page);
    await openPage(page);
    await expect(createButton(page)).toBeDisabled();

    await fillDetails(page);
    await expect(createButton(page)).toBeDisabled();

    const at = await mapBox(page);
    // Just the one tool: no rectangle or circle.
    await expect(page.getByRole('button', { name: 'Draw polygon' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Rectangle' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Circle' })).toHaveCount(0);

    await drawSquare(page, at);

    await expect(selectedArea(page)).toContainText('Drawn polygon');
    await expect(selectedArea(page)).toContainText(/\d.*(km²|mi²)/);
    // The tool turns off once the shape is done.
    await expect(page.getByRole('button', { name: 'Draw polygon' })).toHaveAttribute('aria-pressed', 'false');
    await expect(createButton(page)).toBeEnabled();

    await selectedArea(page).getByRole('button', { name: 'Clear' }).click();
    await expect(page.getByText('No area selected yet.')).toBeVisible();
    await expect(createButton(page)).toBeDisabled();
  });

  // @test e2e: (Map) whatever the boundary came from, each corner has a handle; dragging it moves that corner,
  //            dragging the handle halfway along a side adds a corner there, and double-clicking a corner
  //            removes it while at least three remain
  test('drags, adds and removes corners, and sends the edited polygon', async ({ page }) => {
    const stubs = await stubFlow(page);
    await openPage(page);
    await fillDetails(page);
    const at = await mapBox(page);

    // A square with corners at 30% and 60% of the map.
    await drawSquare(page, at);
    await expect(selectedArea(page)).toContainText('Drawn polygon');
    await expect(page.getByText('Drag a corner to move it')).toBeVisible();
    await cornersShown(page, 4);
    const areaBefore = await selectedArea(page).textContent();

    async function drag(from: { x: number; y: number }, to: { x: number; y: number }) {
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(to.x, to.y, { steps: 8 });
      await page.mouse.up();
    }

    // Pull the bottom-right corner further out: the area grows and says "edited".
    await drag(at(0.6, 0.6), at(0.75, 0.75));
    await expect(selectedArea(page)).toContainText('edited');
    expect(await selectedArea(page).textContent()).not.toEqual(areaBefore);

    // Drag the dot halfway along the top side upwards: that adds a fifth corner.
    await cornersShown(page, 4);
    await drag(at(0.45, 0.3), at(0.45, 0.15));
    await cornersShown(page, 5);

    // Double-click the new corner to take it away again.
    await page.mouse.dblclick(at(0.45, 0.15).x, at(0.45, 0.15).y);
    await cornersShown(page, 4);

    // And add it back. The request should contain all five edited corners.
    await drag(at(0.45, 0.3), at(0.45, 0.15));
    await cornersShown(page, 5);

    await createButton(page).click();
    await expect(page).toHaveURL(/\/dashboard/, { timeout: COLD_ROUTE_TIMEOUT });

    const body = stubs.createdBodies[0]!;
    const polygon = body.polygon as { type: string; coordinates: number[][][] };
    expect(polygon.type).toBe('Polygon');
    // Five corners plus the repeated first point that closes the ring.
    expect(polygon.coordinates[0]).toHaveLength(6);
    expect(polygon.coordinates[0]![0]).toEqual(polygon.coordinates[0]![5]);
  });

  test('a removed corner is really gone, and a triangle keeps its last three', async ({ page }) => {
    await stubFlow(page);
    await openPage(page);
    const at = await mapBox(page);

    await drawSquare(page, at);
    await expect(selectedArea(page)).toContainText('Drawn polygon');
    await cornersShown(page, 4);
    const square = await selectedArea(page).textContent();

    // Removing a corner of the square leaves a triangle: half the area.
    await page.mouse.dblclick(at(0.3, 0.6).x, at(0.3, 0.6).y);
    await expect(selectedArea(page)).toContainText('edited');
    const triangle = await selectedArea(page).textContent();
    expect(triangle).not.toEqual(square);
    await cornersShown(page, 3);

    // A triangle can't lose another corner.
    await page.mouse.dblclick(at(0.6, 0.6).x, at(0.6, 0.6).y);
    await page.waitForTimeout(300);
    expect(await selectedArea(page).textContent()).toEqual(triangle);
  });

  // @test e2e: (Map) the polygon tool: each click adds a corner, a double-click finishes; Escape discards
  test('draws a polygon, and Escape discards an unfinished one', async ({ page }) => {
    await stubFlow(page);
    await openPage(page);
    const at = await mapBox(page);

    await page.getByRole('button', { name: 'Draw polygon' }).click();
    await page.mouse.click(at(0.3, 0.3).x, at(0.3, 0.3).y);
    await page.mouse.click(at(0.5, 0.3).x, at(0.5, 0.3).y);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Polygon' })).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByText('No area selected yet.')).toBeVisible();

    await page.getByRole('button', { name: 'Draw polygon' }).click();
    await page.mouse.click(at(0.3, 0.3).x, at(0.3, 0.3).y);
    await page.mouse.click(at(0.6, 0.35).x, at(0.6, 0.35).y);
    await page.mouse.dblclick(at(0.45, 0.6).x, at(0.45, 0.6).y);

    await expect(selectedArea(page)).toContainText('Drawn polygon');
  });

  // @test e2e: submitting POSTs workspaces/from-osm with the title, description, project group and Polygon, then lands on the dashboard with the
  //            new workspace selected and its status Queued
  test('sends the drawn Polygon and lands on the dashboard with the import Queued', async ({ page }) => {
    const stubs = await stubFlow(page);
    await openPage(page);
    await fillDetails(page);
    const at = await mapBox(page);

    await drawSquare(page, at);
    await expect(selectedArea(page)).toContainText('Drawn polygon');

    await createButton(page).click();

    await expect(page).toHaveURL(new RegExp(`/dashboard\\?workspace=${NEW_WORKSPACE_ID}`), { timeout: COLD_ROUTE_TIMEOUT });
    expect(stubs.createdBodies).toHaveLength(1);

    const body = stubs.createdBodies[0]!;
    expect(body).toEqual({
      title: 'Capitol Hill Sidewalks',
      description: 'Downtown sidewalks',
      tdeiProjectGroupId: PROJECT_GROUP_ID,
      polygon: {
        type: 'Polygon',
        coordinates: [[
          expect.any(Array),
          expect.any(Array),
          expect.any(Array),
          expect.any(Array),
          expect.any(Array)
        ]]
      }
    });
    const ring = (body.polygon as { coordinates: number[][][] }).coordinates[0]!;
    expect(ring[0]).toEqual(ring[4]);

    const item = page.getByRole('button', { name: `Select workspace Capitol Hill Sidewalks, ID ${NEW_WORKSPACE_ID}, import queued` });
    await expect(item).toHaveClass(/workspace-card-selected/, { timeout: COLD_ROUTE_TIMEOUT });
    await expect(item).toContainText('Queued');
    await expect(page.getByText('Workspace setup is in progress.')).toBeVisible();
  });

  // @test e2e: searching runs on submit only and lists the Nominatim results; selecting one uses its
  //            polygon (or bounding box) as the boundary
  test('searches Nominatim on submit and uses the selected place as the boundary', async ({ page }) => {
    const stubs = await stubFlow(page);
    await openPage(page);
    await fillDetails(page);

    await page.getByRole('tab', { name: /Search/ }).click();
    const input = page.getByRole('searchbox', { name: 'Search for a place' });
    await input.fill('Capitol Hill');
    // Typing alone never searches.
    await page.waitForTimeout(300);
    expect(stubs.searches).toEqual([]);

    await input.press('Enter');
    const results = page.getByRole('list', { name: 'Search results' });
    await expect(results.getByRole('button')).toHaveCount(2);
    await expect(results.getByRole('button', { name: /Space Needle/ })).toHaveCount(0);
    expect(stubs.searches).toEqual(['Capitol Hill']);

    await results.getByRole('button', { name: /Capitol Hill, Seattle/ }).click();
    await expect(results.getByRole('button', { name: /Capitol Hill, Seattle/ })).toHaveAttribute('aria-pressed', 'true');
    await expect(selectedArea(page)).toContainText('Capitol Hill, Seattle');
    // A searched area gets corner handles too, so it can be reshaped.
    await cornersShown(page, 4);

    await createButton(page).click();
    await expect(page).toHaveURL(/\/dashboard/, { timeout: COLD_ROUTE_TIMEOUT });
    expect(stubs.createdBodies[0]).toEqual({
      title: 'Capitol Hill Sidewalks',
      description: 'Downtown sidewalks',
      tdeiProjectGroupId: PROJECT_GROUP_ID,
      polygon: capitolHill.geojson
    });
  });

  test('a place with no outline uses its bounding box; no results says so', async ({ page }) => {
    await stubFlow(page);
    await openPage(page);

    await page.getByRole('tab', { name: /Search/ }).click();
    const input = page.getByRole('searchbox', { name: 'Search for a place' });
    await input.fill('Pioneer Square');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await page.getByRole('button', { name: /Pioneer Square, Seattle/ }).click();
    await expect(selectedArea(page)).toContainText('Pioneer Square, Seattle');

    await input.fill('nowhere');
    await input.press('Enter');
    await expect(page.getByText('No places found for “nowhere”.')).toBeVisible();
  });

  test('a failed search shows an error', async ({ page }) => {
    await stubFlow(page);
    await page.route('**/nominatim/search**', route => route.fulfill({ status: 503, body: '' }));
    await openPage(page);

    await page.getByRole('tab', { name: /Search/ }).click();
    await page.getByRole('searchbox', { name: 'Search for a place' }).fill('Seattle');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('Place search failed (HTTP 503)');
  });

  // @test e2e: uploading a GeoJSON boundary validates it: a valid polygon sets the boundary, an invalid file shows why
  test('validates an uploaded GeoJSON boundary', async ({ page }) => {
    await stubFlow(page);
    await openPage(page);
    await page.getByRole('tab', { name: /Upload/ }).click();
    const fileInput = page.getByLabel('Upload a GeoJSON boundary file');

    await fileInput.setInputFiles({ name: 'broken.geojson', mimeType: 'application/json', buffer: Buffer.from('{not json') });
    await expect(page.getByRole('alert')).toContainText('Upload a valid JSON file.');
    await expect(page.getByText('No area selected yet.')).toBeVisible();

    await fileInput.setInputFiles({
      name: 'lines.geojson',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ type: 'LineString', coordinates: [[0, 0], [1, 1]] }))
    });
    await expect(page.getByRole('alert')).toContainText('Upload a valid JSON file containing polygon geometry.');

    await fileInput.setInputFiles({
      name: 'islands.geojson',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({
        type: 'MultiPolygon',
        coordinates: [capitolHill.geojson.coordinates, capitolHill.geojson.coordinates]
      }))
    });
    await expect(page.getByRole('alert')).toContainText('MultiPolygon boundaries are not supported');
    await expect(page.getByText('No area selected yet.')).toBeVisible();

    await fileInput.setInputFiles({
      name: 'area.geojson',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ type: 'FeatureCollection', features: [capitolHill].map(p => ({ type: 'Feature', geometry: p.geojson, properties: {} })) }))
    });
    await expect(selectedArea(page)).toContainText('area.geojson');
    // So does an uploaded one.
    await cornersShown(page, 4);
  });

  // @test e2e: a polygon over 1 MB (as sent) can't be submitted: a message gives its size and the limit and says how to make it smaller, and Create Workspace stays disabled until it fits
  test('refuses a polygon over 1 MB, from a search or an upload', async ({ page }) => {
    // A detailed outline: a ring of 32,000 corners with full-precision
    // coordinates comes to about 1.2 MB of JSON.
    const ring = Array.from({ length: 32_000 }, (_, i) => {
      const angle = (i / 32_000) * 2 * Math.PI;
      return [-122.3 + 0.05 * Math.cos(angle) + 1e-12, 47.6 + 0.05 * Math.sin(angle) + 1e-12];
    });
    ring.push(ring[0]!);
    const bigCounty = {
      place_id: 5009,
      display_name: 'Big County, Washington, United States',
      category: 'boundary',
      type: 'administrative',
      boundingbox: ['47.55', '47.65', '-122.35', '-122.25'],
      geojson: { type: 'Polygon', coordinates: [ring] }
    };
    const stubs = await stubFlow(page);
    await page.route('**/nominatim/search**', route => route.fulfill({ json: [bigCounty] }));
    await openPage(page);
    await fillDetails(page);

    await page.getByRole('tab', { name: /Search/ }).click();
    await page.getByRole('searchbox', { name: 'Search for a place' }).fill('Big County');
    await page.getByRole('searchbox', { name: 'Search for a place' }).press('Enter');
    await page.getByRole('list', { name: 'Search results' }).getByRole('button', { name: /Big County/ }).click();

    await expect(selectedArea(page)).toContainText('Big County');
    await expect(page.getByRole('alert')).toContainText(/outline is 1\.\d MB, over the 1 MB limit/);
    await expect(createButton(page)).toBeDisabled();

    // Clearing it (or choosing a smaller area) lets the form go again.
    await selectedArea(page).getByRole('button', { name: 'Clear' }).click();
    await expect(page.getByText(/over the 1 MB limit/)).toHaveCount(0);
    await page.getByRole('tab', { name: /Draw/ }).click();
    await drawSquare(page, await mapBox(page));
    await expect(createButton(page)).toBeEnabled();
    expect(stubs.createdBodies).toEqual([]);

    // An upload over 1 MB is refused before it is read.
    await page.getByRole('tab', { name: /Upload/ }).click();
    await page.getByLabel('Upload a GeoJSON boundary file').setInputFiles({
      name: 'big.geojson',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(bigCounty.geojson))
    });
    await expect(page.getByRole('alert')).toContainText('big.geojson is larger than 1 MB.');
  });

  // @test e2e: if the API errors, an error message is shown and the form stays filled in
  test('shows an error when the API fails, keeping the form', async ({ page }) => {
    await stubFlow(page, route => route.fulfill({ status: 500, json: { detail: 'boom' } }));
    await openPage(page);
    await fillDetails(page);
    const at = await mapBox(page);
    await drawSquare(page, at);

    await createButton(page).click();

    await expect(page.getByText(/Error creating workspace/)).toBeVisible();
    await expect(page).toHaveURL(/\/workspace\/create\/osm$/);
    await expect(page.getByLabel('Workspace Title')).toHaveValue('Capitol Hill Sidewalks');
    await expect(page.getByLabel('Description (optional)')).toHaveValue('Downtown sidewalks');
    await expect(selectedArea(page)).toContainText('Drawn polygon');
  });

  // The from-osm endpoint isn't in the vendored spec yet, so it is left out;
  // the page's other workspaces API calls must still match (Nominatim shares
  // the api.test host only in E2E). Drop the ignore once the spec includes it.
  test('its other API calls match the Swagger spec', async ({ page }) => {
    await stubFlow(page);
    const contract = recordContract(page, {
      ignoredPaths: ['workspaces/check', 'workspaces/check-create', 'workspaces/from-osm', 'nominatim/search']
    });

    await openPage(page);
    await fillDetails(page);
    await page.getByRole('tab', { name: /Search/ }).click();
    await page.getByRole('searchbox', { name: 'Search for a place' }).fill('Capitol Hill');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await page.getByRole('button', { name: /Capitol Hill, Seattle/ }).click();
    await createButton(page).click();
    await expect(page).toHaveURL(/\/dashboard/, { timeout: COLD_ROUTE_TIMEOUT });

    expect(contract.violations()).toEqual([]);
  });
});
