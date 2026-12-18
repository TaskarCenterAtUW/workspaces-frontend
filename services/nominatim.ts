// Test outline → generated in test/unit/services/nominatim.test.ts
// @test unit: search sends q, format=jsonv2, polygon_geojson=1, polygon_threshold=0.0005, addressdetails=0 and the limit to <base>search, with no custom headers (a simple CORS request)
// @test unit: search trims the query and returns [] without a request for a blank one
// @test unit: each result is normalized: numeric place id, display name, category/type, its [[west, south], [east, north]] bounds from Nominatim's [south, north, west, east] strings, and its geojson only when it is a Polygon or MultiPolygon
// @test unit: results without a usable bounding box and non-area kinds (attractions, buildings, roads, addresses, shops) are dropped; Polygon results rank before bbox-only results
// @test unit: a non-OK response throws a NominatimError naming the status
// @test unit: the abort signal passed to search reaches fetch

import type { MultiPolygon, Polygon } from 'geojson';

export type NominatimBounds = [[number, number], [number, number]];

// One search result, tidied up from what Nominatim sends.
export interface NominatimPlace {
  placeId: number;
  // e.g. "Capitol Hill, Seattle, King County, Washington, United States"
  displayName: string;
  // e.g. "boundary" and "administrative"
  category: string;
  type: string;
  // The box around the place: [[west, south], [east, north]]
  bounds: NominatimBounds;
  // The place's outline, if it has one with an area. It can come in several
  // parts (a MultiPolygon); we trim it to one polygon later (placeBoundary).
  geometry: Polygon | MultiPolygon | null;
}

// The raw result as Nominatim sends it. We check every field, so all unknown.

interface NominatimRawPlace {
  place_id?: unknown;
  display_name?: unknown;
  category?: unknown;
  class?: unknown;
  type?: unknown;
  boundingbox?: unknown;
  geojson?: unknown;
}

// Thrown when Nominatim answers with an error (busy, rate limited, down...).
export class NominatimError extends Error {
  status: number;

  constructor(status: number) {
    super(`Place search failed (HTTP ${status}). Try again in a moment.`);
    this.status = status;
  }
}

// Asks Nominatim to simplify outlines (in degrees, about 50 m). A city
// boundary then has a few hundred corners instead of thousands, which keeps
// it quick to draw, comfortable to edit by hand and small to send.
const POLYGON_THRESHOLD = 0.0005;
const DEFAULT_LIMIT = 8;

// This search chooses an import area, rather than a POI. Nominatim's free-text
// endpoint otherwise mixes cities and administrative boundaries with shops,
// buildings, roads and attractions that happen to share the same words.
const AREA_PLACE_TYPES = new Set([
  'borough', 'city', 'city_block', 'county', 'hamlet', 'municipality',
  'neighbourhood', 'province', 'quarter', 'region', 'state', 'suburb',
  'town', 'village'
]);
const AREA_BOUNDARY_TYPES = new Set(['administrative', 'census', 'political']);

// Looks up places by name on a Nominatim server. We only search when the user
// presses Search; Nominatim's usage policy doesn't allow search-as-you-type.
export class NominatimClient {
  readonly baseUrl: string;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  }

  async search(query: string, options: { limit?: number; signal?: AbortSignal } = {}): Promise<NominatimPlace[]> {
    const q = query.trim();
    const resultLimit = options.limit ?? DEFAULT_LIMIT;

    if (!q) {
      return [];
    }

    const params = new URLSearchParams({
      q,
      format: 'jsonv2',
      polygon_geojson: '1',
      polygon_threshold: String(POLYGON_THRESHOLD),
      addressdetails: '0',
      // Fetch enough candidates to survive the area-only filter, then return
      // the smaller UI limit below.
      limit: String(Math.max(resultLimit, 20))
    });

    // No custom headers on purpose: that keeps it a "simple" request, so the
    // browser doesn't need an extra CORS check first. The browser's Referer
    // tells Nominatim who we are, which their usage policy asks for.
    const response = await fetch(`${this.baseUrl}search?${params}`, { signal: options.signal });

    if (!response.ok) {
      throw new NominatimError(response.status);
    }

    const body: unknown = await response.json();

    // Results without a usable bounding box are dropped.
    if (!Array.isArray(body)) {
      return [];
    }

    return body
      .map(item => normalizePlace(item as NominatimRawPlace))
      .filter((place): place is NominatimPlace => place !== null && isAreaPlace(place))
      // Keep Nominatim's own relevance order within each group, but put real
      // outlines before results for which we would have to use a rectangle.
      .sort((a, b) => Number(Boolean(b.geometry)) - Number(Boolean(a.geometry)))
      .slice(0, resultLimit);
  }
}

function isAreaPlace(place: NominatimPlace): boolean {
  return (place.category === 'boundary' && AREA_BOUNDARY_TYPES.has(place.type))
    || (place.category === 'place' && AREA_PLACE_TYPES.has(place.type));
}

// Turns one raw result into a NominatimPlace, or null if it has no usable box.
function normalizePlace(raw: NominatimRawPlace): NominatimPlace | null {
  const bounds = parseBoundingBox(raw.boundingbox);

  if (!bounds) {
    return null;
  }

  return {
    placeId: Number(raw.place_id),
    displayName: typeof raw.display_name === 'string' ? raw.display_name : 'Unnamed place',
    category: String(raw.category ?? raw.class ?? '').toLowerCase(),
    type: String(raw.type ?? '').toLowerCase(),
    bounds,
    geometry: parseAreaGeometry(raw.geojson)
  };
}

// Nominatim's box is [south, north, west, east], and the numbers are strings.
function parseBoundingBox(value: unknown): NominatimBounds | null {
  if (!Array.isArray(value) || value.length !== 4) {
    return null;
  }

  const [south, north, west, east] = value.map(Number) as [number, number, number, number];

  if (![south, north, west, east].every(Number.isFinite)) {
    return null;
  }

  return [[west, south], [east, north]];
}

// We only care about outlines that enclose an area; points and lines are ignored.
function parseAreaGeometry(value: unknown): Polygon | MultiPolygon | null {
  if (!value || typeof value !== 'object') {
    return null;
  }

  const geometry = value as { type?: unknown; coordinates?: unknown };

  if ((geometry.type === 'Polygon' || geometry.type === 'MultiPolygon') && Array.isArray(geometry.coordinates)) {
    return geometry as Polygon | MultiPolygon;
  }

  return null;
}
