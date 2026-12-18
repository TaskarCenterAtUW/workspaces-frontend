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
  normalizeProjectWizardAoiInput
} from '~/services/project-wizard-aoi';

import type { NominatimPlace } from '~/services/nominatim';
import type { OsmRegionBoundary } from '~/types/workspaces';

export type LngLat = [number, number];
export type Bounds = [[number, number], [number, number]];

// Wraps one ring up as a GeoJSON polygon feature.
function polygonFeature(ring: Position[]): Feature<Polygon> {
  return { type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring] }, properties: {} };
}

// A rectangle from two opposite corners. We use it when a searched place has
// no outline, so its bounding box becomes the area. If the corners share a
// line there's no area, so we return null.
export function rectangleBoundary(a: LngLat, b: LngLat): OsmRegionBoundary | null {
  const west = Math.min(a[0], b[0]);
  const east = Math.max(a[0], b[0]);
  const south = Math.min(a[1], b[1]);
  const north = Math.max(a[1], b[1]);

  if (west === east || south === north) {
    return null;
  }

  // Corners go counter-clockwise, which is what GeoJSON expects.
  return polygonFeature([[west, south], [east, south], [east, north], [west, north], [west, south]]);
}

export interface PlaceBoundary {
  boundary: OsmRegionBoundary;
  // Set when we had to leave part of the place out (extra islands, holes).
  warning: string | null;
}

// Turns a search result into the single polygon we accept.
// - A plain polygon outline is used as is (minus any holes).
// - A multi-part outline (a city with islands, say) keeps its biggest part,
//   and we tell the user what was dropped.
// - No outline at all (a point, a road): we fall back to its bounding box.
export function placeBoundary(place: NominatimPlace): PlaceBoundary | null {
  if (place.geometry) {
    try {
      // Same clean-up an uploaded file gets: largest polygon, outer ring only.
      const result = normalizeProjectWizardAoiInput(place.geometry);

      return { boundary: result.feature, warning: plainAreaWarning(result.warning, 'place') };
    }
    catch {
      // The outline wasn't usable, so fall through to the bounding box.
    }
  }

  const [[west, south], [east, north]] = place.bounds;
  const boundary = rectangleBoundary([west, south], [east, north]);

  return boundary ? { boundary, warning: null } : null;
}

// The box around the boundary, handy for zooming the map to it.
export function boundaryBounds(boundary: OsmRegionBoundary | null): Bounds | null {
  return getProjectWizardAoiBounds(boundary);
}

// The corners the user can drag. The ring repeats its first corner at the
// end to close itself; we leave that copy out here.
export function boundaryCorners(boundary: OsmRegionBoundary | null): LngLat[] {
  return getProjectWizardAoiVertices(boundary);
}

// The opposite of boundaryCorners: closes a list of corners back into a
// polygon. Fewer than three corners isn't an area, so that gives null.
export function withCorners(corners: Position[]): OsmRegionBoundary | null {
  return buildProjectWizardAoiFeatureFromVertices(corners);
}

// Rough area of the boundary, for showing the user how big it is.
export function boundaryAreaSquareKilometers(boundary: OsmRegionBoundary): number {
  return calculateProjectWizardAoiAreaSquareKilometers(boundary);
}

// The shared parser describes what it left out in technical terms, e.g.
// "Only the largest polygon was used; 1 other polygon and 2 holes were ignored."
// This turns that into something anyone can follow. `from` says whether the
// area came from a searched place or an uploaded file, for the wording.
export function plainAreaWarning(warning: string | null, from: 'place' | 'file'): string | null {
  if (!warning) {
    return null;
  }

  // Pull the counts back out of the parser's message.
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

  // If the parser ever words things differently, still show its message
  // rather than nothing.
  return sentences.length > 0 ? sentences.join(' ') : warning;
}

// The backend takes a polygon of up to 1 MB, measured as the JSON we send.
export const MAX_POLYGON_BYTES = 1024 * 1024;
export const MAX_POLYGON_LABEL = '1 MB';

// How big the polygon is once it is turned into JSON for the request.
export function polygonBytes(boundary: OsmRegionBoundary): number {
  return new TextEncoder().encode(JSON.stringify(boundary.geometry)).length;
}

export function isPolygonTooLarge(boundary: OsmRegionBoundary | null): boolean {
  return boundary !== null && polygonBytes(boundary) > MAX_POLYGON_BYTES;
}

// e.g. "1.4 MB" or "820 KB", for messages.
export function formatBytes(bytes: number): string {
  return bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.ceil(bytes / 1024)} KB`;
}
