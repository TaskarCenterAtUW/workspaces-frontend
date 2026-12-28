import { describe, expect, it } from 'vitest';
import {
  boundaryAreaSquareKilometers,
  boundaryBounds,
  boundaryCorners,
  boundaryHasArea,
  isPolygonTooLarge,
  MAX_POLYGON_BYTES,
  placeBoundary,
  polygonBytes,
  plainAreaWarning,
  rectangleBoundary,
  withCorners
} from '~/util/osm-region';

import type { Polygon, Position } from 'geojson';
import type { NominatimPlace } from '~/services/nominatim';

function signedArea(ring: Position[]) {
  let total = 0;

  for (let i = 0; i < ring.length - 1; i++) {
    total += ring[i]![0]! * ring[i + 1]![1]! - ring[i + 1]![0]! * ring[i]![1]!;
  }

  return total;
}

function place(overrides: Partial<NominatimPlace> = {}): NominatimPlace {
  return {
    placeId: 1,
    displayName: 'Somewhere',
    category: 'boundary',
    type: 'administrative',
    bounds: [[-122.4, 47.5], [-122.2, 47.7]],
    geometry: null,
    ...overrides
  };
}

describe('rectangleBoundary', () => {
  it('builds a closed counter-clockwise ring from either pair of opposite corners', () => {
    const a = rectangleBoundary([-122.2, 47.7], [-122.4, 47.5])!;
    const b = rectangleBoundary([-122.4, 47.5], [-122.2, 47.7])!;
    const ring = a.geometry.coordinates[0]!;

    expect(a).toEqual(b);
    expect(ring).toHaveLength(5);
    expect(ring[0]).toEqual(ring[4]);
    expect(signedArea(ring)).toBeGreaterThan(0);
  });

  it('returns null when the corners share a longitude or latitude', () => {
    expect(rectangleBoundary([1, 1], [1, 2])).toBeNull();
    expect(rectangleBoundary([1, 1], [2, 1])).toBeNull();
  });
});

describe('placeBoundary', () => {
  it('uses a Polygon outline as the boundary', () => {
    const geometry: Polygon = { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] };

    expect(placeBoundary(place({ geometry }))).toEqual({
      boundary: { type: 'Feature', geometry, properties: {} },
      warning: null
    });
  });

  it('keeps only the largest part of a MultiPolygon, without holes, and says so', () => {
    const small = [[[5, 5], [5.1, 5], [5.1, 5.1], [5, 5]]];
    const large = [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]], [[0.2, 0.2], [0.3, 0.2], [0.3, 0.3], [0.2, 0.2]]];
    const result = placeBoundary(place({ geometry: { type: 'MultiPolygon', coordinates: [small, large] } }))!;

    expect(result.boundary.geometry).toEqual({ type: 'Polygon', coordinates: [large[0]] });
    expect(result.warning).toBe(
      'This place is made of 2 separate areas. We\'re using the largest one. Draw or adjust the area on the map if you need the others. '
      + 'The gap inside its outline (a lake, for example) is filled in, so it\'s included too.'
    );
  });

  it('falls back to the bounding box when there is no outline', () => {
    expect(placeBoundary(place())).toEqual({
      boundary: rectangleBoundary([-122.4, 47.5], [-122.2, 47.7]),
      warning: null
    });
  });

  it('returns null for a point-sized bounding box', () => {
    expect(placeBoundary(place({ bounds: [[1, 1], [1, 1]] }))).toBeNull();
  });
});

describe('corners', () => {
  const square = rectangleBoundary([0, 0], [1, 1])!;

  it('boundaryCorners leaves out the closing point', () => {
    expect(boundaryCorners(square)).toEqual([[0, 0], [1, 0], [1, 1], [0, 1]]);
    expect(boundaryCorners(null)).toEqual([]);
  });

  it('withCorners closes the ring again, and needs three corners', () => {
    expect(withCorners(boundaryCorners(square))).toEqual(square);
    expect(withCorners([[0, 0], [1, 1]])).toBeNull();
  });
});

describe('boundary measurements', () => {
  const square = rectangleBoundary([0, 0], [0.009, 0.009])!;

  it('boundaryBounds gives the box around the polygon', () => {
    expect(boundaryBounds(square)).toEqual([[0, 0], [0.009, 0.009]]);
    expect(boundaryBounds(null)).toBeNull();
  });

  it('boundaryAreaSquareKilometers is about 1 for a 1 km square', () => {
    expect(boundaryAreaSquareKilometers(square)).toBeCloseTo(1, 1);
  });

  it('boundaryHasArea rejects a flat boundary', () => {
    expect(boundaryHasArea(square)).toBe(true);
    expect(boundaryHasArea(withCorners([[0, 0], [1, 1], [2, 2]]))).toBe(false);
    expect(boundaryHasArea(null)).toBe(false);
  });
});

describe('plainAreaWarning', () => {
  it('leaves no warning as no warning', () => {
    expect(plainAreaWarning(null, 'place')).toBeNull();
  });

  it('says how many separate areas there were and that the largest is used', () => {
    expect(plainAreaWarning('Only the largest polygon was used; 1 other polygon was ignored.', 'place'))
      .toBe('This place is made of 2 separate areas. We\'re using the largest one. Draw or adjust the area on the map if you need the others.');
    expect(plainAreaWarning('Only the largest polygon was used; 2 other polygons were ignored.', 'file'))
      .toBe('This file is made of 3 separate areas. We\'re using the largest one. Draw or adjust the area on the map if you need the others.');
  });

  it('explains filled-in gaps and skipped non-area items', () => {
    expect(plainAreaWarning('Only the outer boundary was used; 2 holes were ignored.', 'file'))
      .toBe('The gaps inside its outline (lakes, for example) are filled in, so they\'re included too.');
    expect(plainAreaWarning('Only the polygon was used; 1 other feature was ignored.', 'file'))
      .toBe('This file also had 1 item that isn\'t an area (like a point or a line), so we skipped it.');
    expect(plainAreaWarning('Only the polygon was used; 2 other features were ignored.', 'file'))
      .toBe('This file also had 2 items that aren\'t areas (like points or lines), so we skipped them.');
  });

  it('keeps a message it doesn\'t recognise rather than hiding it', () => {
    expect(plainAreaWarning('Something else happened.', 'place')).toBe('Something else happened.');
  });
});

describe('polygon size', () => {
  const square = rectangleBoundary([0, 0], [1, 1])!;

  it('measures the polygon as the JSON we send', () => {
    expect(polygonBytes(square)).toBe(JSON.stringify(square.geometry).length);
    expect(isPolygonTooLarge(square)).toBe(false);
    expect(isPolygonTooLarge(null)).toBe(false);
  });

  it('is too large only above 1 MB', () => {
    expect(MAX_POLYGON_BYTES).toBe(1024 * 1024);
    const corners: Position[] = Array.from({ length: 40_000 }, (_, i) => {
      const angle = (i / 40_000) * 2 * Math.PI;
      return [Math.cos(angle) + 1e-12, Math.sin(angle) + 1e-12];
    });
    const big = withCorners(corners as [number, number][])!;

    expect(polygonBytes(big)).toBeGreaterThan(MAX_POLYGON_BYTES);
    expect(isPolygonTooLarge(big)).toBe(true);
  });
});
