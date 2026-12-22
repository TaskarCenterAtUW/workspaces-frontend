// Test outline → generated in test/unit/util/osm-region.test.ts
// @test unit: rectangleBoundary builds a closed, counter-clockwise five-point ring from any two opposite corners, and null when they share a longitude or latitude
// @test unit: plainAreaWarning rewrites the parser's note in plain words: how many separate areas the place or file had and that the largest is used, that gaps inside the outline are filled in, and that items that aren't areas were skipped; null stays null
// @test unit: polygonBytes is the size in bytes (UTF-8) of the polygon as it is sent, and isPolygonTooLarge is true only above MAX_POLYGON_BYTES (1 MB)
// @test unit: placeBoundary turns a searched place into a single Polygon: its outline when it is a Polygon, the largest part (no holes) of a MultiPolygon with a warning saying what was left out, else a rectangle of its bounding box; null for a zero-size bounding box (a point)
// @test unit: boundaryBounds gives the polygon's [[west, south], [east, north]]
// @test unit: boundaryCorners lists the ring's corners without the closing point; withCorners closes a list of corners back into a boundary, null below three
// @test unit: boundaryAreaSquareKilometers is ≈1 for a 1 km square

import type { Feature, Polygon, Position } from 'geojson';

import {
  buildProjectWizardAoiFeatureFromVertices,
  calculateProjectWizardAoiAreaSquareKilometers,
  getProjectWizardAoiBounds,
  getProjectWizardAoiVertices,
  normalizeProjectWizardAoiFeature,
  normalizeProjectWizardAoiInput
} from '~/services/project-wizard-aoi';

import type { NominatimPlace } from '~/services/nominatim';
import type { OsmRegionBoundary } from '~/types/workspaces';

export type LngLat = [number, number];
export type Bounds = [[number, number], [number, number]];

function polygonFeature(ring: Position[]): Feature<Polygon> {
  return { type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring] }, properties: {} };
}

export function rectangleBoundary(a: LngLat, b: LngLat): OsmRegionBoundary | null {
  const west = Math.min(a[0], b[0]);
  const east = Math.max(a[0], b[0]);
  const south = Math.min(a[1], b[1]);
  const north = Math.max(a[1], b[1]);

  if (west === east || south === north) {
    return null;
  }

  return polygonFeature([[west, south], [east, south], [east, north], [west, north], [west, south]]);
}

export interface PlaceBoundary {
  boundary: OsmRegionBoundary;
  warning: string | null;
}

export function placeBoundary(place: NominatimPlace): PlaceBoundary | null {
  if (place.geometry) {
    try {
      const result = normalizeProjectWizardAoiInput(place.geometry);

      return { boundary: result.feature, warning: plainAreaWarning(result.warning, 'place') };
    }
    catch {
      // Fall back to the result's bounding box.
    }
  }

  const [[west, south], [east, north]] = place.bounds;
  const boundary = rectangleBoundary([west, south], [east, north]);

  return boundary ? { boundary, warning: null } : null;
}

export function boundaryBounds(boundary: OsmRegionBoundary | null): Bounds | null {
  return getProjectWizardAoiBounds(boundary);
}

export function boundaryCorners(boundary: OsmRegionBoundary | null): LngLat[] {
  return getProjectWizardAoiVertices(boundary);
}

export function withCorners(corners: Position[]): OsmRegionBoundary | null {
  return buildProjectWizardAoiFeatureFromVertices(corners);
}

export function boundaryAreaSquareKilometers(boundary: OsmRegionBoundary): number {
  return calculateProjectWizardAoiAreaSquareKilometers(boundary);
}

export function boundaryHasArea(boundary: OsmRegionBoundary | null): boolean {
  if (!boundary) {
    return false;
  }

  try {
    normalizeProjectWizardAoiFeature(boundary);
    return true;
  }
  catch {
    return false;
  }
}

export function plainAreaWarning(warning: string | null, from: 'place' | 'file'): string | null {
  if (!warning) {
    return null;
  }

  const count = (pattern: RegExp) => Number(warning.match(pattern)?.[1] ?? 0);
  const otherPolygons = count(/(\d+) other polygons?/);
  const holes = count(/(\d+) holes?/);
  const otherItems = count(/(\d+) other features?/);
  const it = from === 'place' ? 'This place' : 'This file';
  const sentences: string[] = [];

  if (otherPolygons > 0) {
    sentences.push(
      `${it} is made of ${otherPolygons + 1} separate areas. We're using the largest one. `
      + 'Draw or adjust the area on the map if you need the others.'
    );
  }

  if (holes > 0) {
    sentences.push(holes === 1
      ? 'The gap inside its outline (a lake, for example) is filled in, so it\'s included too.'
      : 'The gaps inside its outline (lakes, for example) are filled in, so they\'re included too.');
  }

  if (otherItems > 0) {
    sentences.push(otherItems === 1
      ? `${it} also had 1 item that isn't an area (like a point or a line), so we skipped it.`
      : `${it} also had ${otherItems} items that aren't areas (like points or lines), so we skipped them.`);
  }

  return sentences.length > 0 ? sentences.join(' ') : warning;
}

export const MAX_POLYGON_BYTES = 1024 * 1024;
export const MAX_POLYGON_LABEL = '1 MB';

export function polygonBytes(boundary: OsmRegionBoundary): number {
  return new TextEncoder().encode(JSON.stringify(boundary.geometry)).length;
}

export function isPolygonTooLarge(boundary: OsmRegionBoundary | null): boolean {
  return boundary !== null && polygonBytes(boundary) > MAX_POLYGON_BYTES;
}

export function formatBytes(bytes: number): string {
  return bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.ceil(bytes / 1024)} KB`;
}
