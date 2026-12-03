import { describe, expect, it } from 'vitest';
import {
  bboxToPolygon,
  featureCollection,
  getGeoJsonBounds,
  isValidGeoJsonBounds,
  polygonToBbox,
  shapeToCenter
} from '~/util/geojson';

describe('GeoJSON bounds utilities', () => {
  it('accepts bounds calculated from longitude-latitude coordinates', () => {
    const datasetArea = {
      type: 'FeatureCollection',
      features: [{
        type: 'Feature',
        geometry: {
          type: 'Polygon',
          coordinates: [[
            [-120.3228517, 46.3678626],
            [-120.2938718, 46.3678626],
            [-120.2938718, 46.3896327],
            [-120.3228517, 46.3896327],
            [-120.3228517, 46.3678626],
          ]],
        },
      }],
    };

    const bounds = getGeoJsonBounds(datasetArea);

    expect(bounds).toEqual([
      [-120.3228517, 46.3678626],
      [-120.2938718, 46.3896327],
    ]);
    expect(bounds && isValidGeoJsonBounds(bounds)).toBe(true);
  });

  it('rejects bounds calculated from reversed latitude-longitude coordinates', () => {
    const datasetArea = {
      type: 'FeatureCollection',
      features: [{
        type: 'Feature',
        geometry: {
          type: 'Polygon',
          coordinates: [[
            [46.3678626, -120.3228517],
            [46.3678626, -120.2938718],
            [46.3896327, -120.2938718],
            [46.3896327, -120.3228517],
            [46.3678626, -120.3228517],
          ]],
        },
      }],
    };

    const bounds = getGeoJsonBounds(datasetArea);

    expect(bounds).not.toBeNull();
    expect(bounds && isValidGeoJsonBounds(bounds)).toBe(false);
  });

  it('rejects non-finite, out-of-range, and inverted bounds', () => {
    expect(isValidGeoJsonBounds([[Number.NaN, 0], [1, 1]])).toBe(false);
    expect(isValidGeoJsonBounds([[-181, 0], [1, 1]])).toBe(false);
    expect(isValidGeoJsonBounds([[0, -91], [1, 1]])).toBe(false);
    expect(isValidGeoJsonBounds([[1, 1], [0, 0]])).toBe(false);
  });
});

describe('bboxToPolygon and featureCollection', () => {
  it('returns a Polygon Feature with empty properties and a closed [lon, lat] ring', () => {
    const feature = bboxToPolygon(46.36, -120.32, 46.39, -120.29);

    expect(feature).toEqual({
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'Polygon',
        coordinates: [[
          [-120.32, 46.36],
          [-120.32, 46.39],
          [-120.29, 46.39],
          [-120.29, 46.36],
          [-120.32, 46.36]
        ]]
      }
    });

    const ring = feature.geometry.coordinates[0]!;
    expect(ring[0]).toEqual(ring[ring.length - 1]);
  });

  it('round-trips through polygonToBbox', () => {
    expect(polygonToBbox(bboxToPolygon(46.36, -120.32, 46.39, -120.29).geometry))
      .toEqual([46.36, -120.32, 46.39, -120.29]);
  });

  it('wraps features in a FeatureCollection', () => {
    const feature = bboxToPolygon(0, 0, 1, 1);

    expect(featureCollection([feature])).toEqual({ type: 'FeatureCollection', features: [feature] });
    expect(featureCollection([])).toEqual({ type: 'FeatureCollection', features: [] });
  });
});

describe('polygonToBbox', () => {
  it('returns [minLat, minLon, maxLat, maxLon] of the outer ring', () => {
    const polygon = {
      type: 'Polygon',
      coordinates: [
        [[-122.4, 47.5], [-122.2, 47.7], [-122.3, 47.6], [-122.4, 47.5]],
        // A hole outside the outer ring's extent must not widen the box.
        [[-130, 40], [-130, 41], [-129, 41], [-130, 40]]
      ]
    };

    expect(polygonToBbox(polygon)).toEqual([47.5, -122.4, 47.7, -122.2]);
  });

  it('throws for non-Polygon geometry', () => {
    expect(() => polygonToBbox({ type: 'MultiPolygon', coordinates: [[[[0, 0], [1, 1], [1, 0], [0, 0]]]] }))
      .toThrow('Invalid GeoJSON Polygon feature');
    expect(() => polygonToBbox({ type: 'Point', coordinates: [0, 0] })).toThrow('Invalid GeoJSON Polygon feature');
    expect(() => polygonToBbox({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [] } }))
      .toThrow('Invalid GeoJSON Polygon feature');
  });

  it('throws for a polygon with no coordinates', () => {
    expect(() => polygonToBbox({ type: 'Polygon', coordinates: [] })).toThrow('Invalid GeoJSON Polygon feature');
    expect(() => polygonToBbox({ type: 'Polygon' })).toThrow('Invalid GeoJSON Polygon feature');
    expect(() => polygonToBbox({ type: 'Polygon', coordinates: null })).toThrow('Invalid GeoJSON Polygon feature');
  });

  it('throws for a polygon whose outer ring is empty', () => {
    expect(() => polygonToBbox({ type: 'Polygon', coordinates: [[]] })).toThrow('Invalid GeoJSON Polygon feature');
  });
});

describe('getGeoJsonBounds shapes', () => {
  const point = { type: 'Point', coordinates: [-122.3, 47.6] };
  const lineString = { type: 'LineString', coordinates: [[-122.5, 47.4], [-122.1, 47.9]] };
  const polygon = {
    type: 'Polygon',
    coordinates: [[[-123, 46], [-121, 46], [-121, 48], [-123, 48], [-123, 46]]]
  };

  it('returns [[minLon, minLat], [maxLon, maxLat]] for a bare geometry of any type', () => {
    expect(getGeoJsonBounds(point)).toEqual([[-122.3, 47.6], [-122.3, 47.6]]);
    expect(getGeoJsonBounds({ type: 'MultiPoint', coordinates: [[1, 2], [3, -4]] })).toEqual([[1, -4], [3, 2]]);
    expect(getGeoJsonBounds(lineString)).toEqual([[-122.5, 47.4], [-122.1, 47.9]]);
    expect(getGeoJsonBounds({
      type: 'MultiLineString',
      coordinates: [[[0, 0], [1, 1]], [[-5, 2], [4, -3]]]
    })).toEqual([[-5, -3], [4, 2]]);
    expect(getGeoJsonBounds(polygon)).toEqual([[-123, 46], [-121, 48]]);
    expect(getGeoJsonBounds({
      type: 'MultiPolygon',
      coordinates: [
        [[[0, 0], [2, 0], [2, 2], [0, 0]]],
        [[[10, -10], [12, -10], [12, -8], [10, -10]]]
      ]
    })).toEqual([[0, -10], [12, 2]]);
  });

  it('ignores a position\'s altitude', () => {
    expect(getGeoJsonBounds({ type: 'LineString', coordinates: [[1, 2, 500], [3, 4, -20]] }))
      .toEqual([[1, 2], [3, 4]]);
  });

  it('returns the bounds of a Feature\'s geometry', () => {
    expect(getGeoJsonBounds({ type: 'Feature', properties: {}, geometry: lineString }))
      .toEqual([[-122.5, 47.4], [-122.1, 47.9]]);
  });

  it('returns the bounds of every geometry in a GeometryCollection', () => {
    expect(getGeoJsonBounds({ type: 'GeometryCollection', geometries: [point, polygon] }))
      .toEqual([[-123, 46], [-121, 48]]);
  });

  it('returns the bounds of every feature in a FeatureCollection, nested collections included', () => {
    expect(getGeoJsonBounds({
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', properties: {}, geometry: point },
        { type: 'Feature', properties: {}, geometry: null },
        {
          type: 'Feature',
          properties: {},
          geometry: { type: 'GeometryCollection', geometries: [lineString, { type: 'Point', coordinates: [-140, 60] }] }
        }
      ]
    })).toEqual([[-140, 47.4], [-122.1, 60]]);
  });
});

describe('getGeoJsonBounds without coordinates', () => {
  it('returns null for null or non-object input', () => {
    expect(getGeoJsonBounds(null)).toBeNull();
    expect(getGeoJsonBounds(undefined)).toBeNull();
    expect(getGeoJsonBounds('Polygon')).toBeNull();
  });

  it('returns null for GeoJSON with no coordinates', () => {
    expect(getGeoJsonBounds({ type: 'FeatureCollection', features: [] })).toBeNull();
    expect(getGeoJsonBounds({ type: 'FeatureCollection' })).toBeNull();
    expect(getGeoJsonBounds({ type: 'Feature', properties: {}, geometry: null })).toBeNull();
    expect(getGeoJsonBounds({ type: 'GeometryCollection', geometries: [] })).toBeNull();
    expect(getGeoJsonBounds({ type: 'GeometryCollection' })).toBeNull();
    expect(getGeoJsonBounds({ type: 'Polygon', coordinates: [] })).toBeNull();
    expect(getGeoJsonBounds({ type: 'Polygon', coordinates: [[]] })).toBeNull();
    expect(getGeoJsonBounds({ type: 'Polygon' })).toBeNull();
    expect(getGeoJsonBounds({ type: 'Point', coordinates: ['a', 'b'] })).toBeNull();
  });
});

describe('isValidGeoJsonBounds ranges', () => {
  it('accepts in-range lon/lat bounds, including the edges of the world and a single point', () => {
    expect(isValidGeoJsonBounds([[-122.4, 47.5], [-122.2, 47.7]])).toBe(true);
    expect(isValidGeoJsonBounds([[-180, -90], [180, 90]])).toBe(true);
    expect(isValidGeoJsonBounds([[10, 20], [10, 20]])).toBe(true);
  });

  it('rejects non-finite coordinates in any position', () => {
    expect(isValidGeoJsonBounds([[0, Number.NaN], [1, 1]])).toBe(false);
    expect(isValidGeoJsonBounds([[0, 0], [Number.POSITIVE_INFINITY, 1]])).toBe(false);
    expect(isValidGeoJsonBounds([[0, 0], [1, Number.NEGATIVE_INFINITY]])).toBe(false);
  });

  it('rejects out-of-range maxima', () => {
    expect(isValidGeoJsonBounds([[0, 0], [181, 1]])).toBe(false);
    expect(isValidGeoJsonBounds([[0, 0], [1, 91]])).toBe(false);
  });

  it('rejects inverted latitudes', () => {
    expect(isValidGeoJsonBounds([[0, 10], [1, 5]])).toBe(false);
  });
});

describe('shapeToCenter', () => {
  it('returns the [lat, lon] center of a Polygon\'s bbox', () => {
    const polygon = {
      type: 'Polygon',
      coordinates: [[[-122.4, 47.5], [-122.2, 47.5], [-122.2, 47.7], [-122.4, 47.7], [-122.4, 47.5]]]
    };

    const [lat, lon] = shapeToCenter(polygon);

    expect(lat).toBeCloseTo(47.6, 10);
    expect(lon).toBeCloseTo(-122.3, 10);
  });

  it('throws for other shapes', () => {
    expect(() => shapeToCenter({ type: 'Point', coordinates: [0, 0] })).toThrow('Invalid GeoJSON Polygon feature');
    expect(() => shapeToCenter({ type: 'MultiPolygon', coordinates: [] })).toThrow('Invalid GeoJSON Polygon feature');
    expect(() => shapeToCenter(bboxToPolygon(0, 0, 1, 1))).toThrow('Invalid GeoJSON Polygon feature');
  });

  it('throws for a polygon whose outer ring is empty', () => {
    expect(() => shapeToCenter({ type: 'Polygon', coordinates: [[]] })).toThrow('Invalid GeoJSON Polygon feature');
  });
});
