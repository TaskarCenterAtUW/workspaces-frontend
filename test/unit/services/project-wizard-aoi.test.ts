import { describe, expect, it } from 'vitest';
import type { Position } from 'geojson';
import {
  buildProjectWizardAoiFeatureFromVertices,
  calculateProjectWizardAoiAreaSquareKilometers,
  getProjectWizardAoiBounds,
  getProjectWizardAoiVertices,
  normalizeProjectWizardAoiInput,
  parseProjectWizardAoiFileContent
} from '~/services/project-wizard-aoi';
import type { ProjectWizardAreaFeature } from '~/types/project-wizard';

const NO_POLYGON = 'Upload a valid JSON file containing polygon geometry.';
const MISSING_GEOMETRY = 'The uploaded GeoJSON feature is missing geometry.';
const TOO_FEW_POINTS = 'The uploaded polygon must contain at least three points.';
const NO_USABLE_RING = 'The uploaded MultiPolygon does not contain a usable exterior ring.';
const NOT_WGS84 = 'Coordinates must be longitude/latitude (WGS 84).';
const NO_AREA = 'The uploaded polygon has no area.';
const BARE_COORDINATES = 'Upload GeoJSON (a Polygon, MultiPolygon, Feature or FeatureCollection), not a bare coordinate array.';

// One degree of latitude on the mean-radius sphere the area calculation uses, in metres.
const METERS_PER_DEGREE_LATITUDE = 111_195.08;

/** An unclosed square ring whose south-west corner is at (lon, lat). */
function squareVertices(lon: number, lat: number, sideMeters: number): Position[] {
  const dLat = sideMeters / METERS_PER_DEGREE_LATITUDE;
  const dLon = sideMeters / (METERS_PER_DEGREE_LATITUDE * Math.cos((lat + (dLat / 2)) * Math.PI / 180));

  return [[lon, lat], [lon + dLon, lat], [lon + dLon, lat + dLat], [lon, lat + dLat]];
}

function close(vertices: Position[]): Position[] {
  return [...vertices, vertices[0]!];
}

const KM_SQUARE = squareVertices(-122.3, 47.6, 1000);
const SMALL_SQUARE = squareVertices(-122.1, 47.6, 200);
const OTHER_SMALL_SQUARE = squareVertices(-122.0, 47.6, 300);
// A 200 m square inside KM_SQUARE, as a hole.
const HOLE = squareVertices(-122.299, 47.601, 200).reverse();
const TRIANGLE: Position[] = [[-122.3, 47.6], [-122.29, 47.6], [-122.295, 47.61]];

// Rings are unknown[] so tests can put malformed positions in them.
const polygon = (...rings: unknown[][]) => ({ type: 'Polygon', coordinates: rings });
const feature = (geometry: unknown, properties: unknown = {}) => ({ type: 'Feature', properties, geometry });
const featureCollection = (...features: unknown[]) => ({ type: 'FeatureCollection', features });
const geometryCollection = (...geometries: unknown[]) => ({ type: 'GeometryCollection', geometries });
const point = { type: 'Point', coordinates: [-122.3, 47.6] };

function parse(value: unknown) {
  return parseProjectWizardAoiFileContent(JSON.stringify(value));
}

/** The error an upload rejects with, failing the test if it is accepted. */
function uploadError(value: unknown): Error {
  try {
    parse(value);
  }
  catch (error) {
    return error as Error;
  }

  throw new Error('Expected the upload to be rejected.');
}

function expectUploadError(value: unknown, message: string) {
  const error = uploadError(value);

  expect(error).not.toBeInstanceOf(TypeError);
  expect(error.message).toBe(message);
}

function areaFeature(ring: Position[]): ProjectWizardAreaFeature {
  return { type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring] }, properties: {} };
}

describe('parseProjectWizardAoiFileContent', () => {
  it('rejects non-JSON content with "Upload a valid JSON file."', () => {
    expect(() => parseProjectWizardAoiFileContent('not json')).toThrow('Upload a valid JSON file.');
    expect(() => parseProjectWizardAoiFileContent('')).toThrow('Upload a valid JSON file.');
  });

  describe('a bare Polygon, a Polygon Feature or a FeatureCollection', () => {
    it('yields a closed single-ring Polygon Feature with its area in km² and no warning', () => {
      const result = parse(polygon(close(KM_SQUARE)));

      expect(result.feature).toEqual({
        type: 'Feature',
        geometry: { type: 'Polygon', coordinates: [close(KM_SQUARE)] },
        properties: {}
      });
      expect(result.areaSquareKilometers).toBeCloseTo(1, 2);
      expect(result.warning).toBeNull();
    });

    it('keeps a Polygon Feature\'s properties', () => {
      const result = parse(feature(polygon(close(KM_SQUARE)), { name: 'Downtown' }));

      expect(result.feature.properties).toEqual({ name: 'Downtown' });
      expect(result.feature.geometry.coordinates).toEqual([close(KM_SQUARE)]);
      expect(result.warning).toBeNull();
    });

    it('gives a Feature without properties an empty properties object', () => {
      expect(parse(feature(polygon(close(KM_SQUARE)), null)).feature.properties).toEqual({});
    });

    it('uses a FeatureCollection\'s polygon feature, keeping its properties', () => {
      const result = parse({
        type: 'FeatureCollection',
        features: [feature(polygon(close(KM_SQUARE)), { name: 'Only' })]
      });

      expect(result.feature.properties).toEqual({ name: 'Only' });
      expect(result.feature.geometry.coordinates).toEqual([close(KM_SQUARE)]);
      expect(result.areaSquareKilometers).toBeCloseTo(1, 2);
      expect(result.warning).toBeNull();
    });
  });

  describe('finding the polygon', () => {
    it('finds a polygon nested under arbitrary keys', () => {
      const result = parse({
        response: { data: [{ label: 'none here' }, { boundary: polygon(close(KM_SQUARE)) }] }
      });

      expect(result.feature.geometry.coordinates).toEqual([close(KM_SQUARE)]);
    });

    it('finds a polygon in an untyped { coordinates } object', () => {
      expect(parse({ coordinates: [close(KM_SQUARE)] }).feature.geometry.coordinates)
        .toEqual([close(KM_SQUARE)]);
      // A lone ring of positions.
      expect(parse({ coordinates: close(KM_SQUARE) }).feature.geometry.coordinates)
        .toEqual([close(KM_SQUARE)]);
      // Under a geometry key.
      expect(parse({ geometry: { coordinates: [close(KM_SQUARE)] } }).feature.geometry.coordinates)
        .toEqual([close(KM_SQUARE)]);
    });
  });

  it('rejects a bare coordinate array, which is not GeoJSON', () => {
    expectUploadError([close(KM_SQUARE)], BARE_COORDINATES);
    expectUploadError(close(KM_SQUARE), BARE_COORDINATES);
    expectUploadError([[close(KM_SQUARE)], [close(SMALL_SQUARE)]], BARE_COORDINATES);
    expectUploadError([-122.3, 47.6], BARE_COORDINATES);
  });

  describe('several polygons', () => {
    it('keeps the largest polygon of a typed MultiPolygon', () => {
      const result = parse({
        type: 'MultiPolygon',
        coordinates: [[close(SMALL_SQUARE)], [close(KM_SQUARE)], [close(OTHER_SMALL_SQUARE)]]
      });

      expect(result.feature.geometry.coordinates).toEqual([close(KM_SQUARE)]);
      expect(result.areaSquareKilometers).toBeCloseTo(1, 2);
    });

    it('keeps the largest polygon of an untyped { coordinates } MultiPolygon', () => {
      const result = parse({ coordinates: [[close(SMALL_SQUARE)], [close(KM_SQUARE)]] });

      expect(result.feature.geometry.coordinates).toEqual([close(KM_SQUARE)]);
    });

    it('keeps the properties of a MultiPolygon Feature', () => {
      const result = parse(feature(
        { type: 'MultiPolygon', coordinates: [[close(SMALL_SQUARE)], [close(KM_SQUARE)]] },
        { name: 'Parts' }
      ));

      expect(result.feature.properties).toEqual({ name: 'Parts' });
    });

    it('keeps the largest polygon across a FeatureCollection\'s features, with its feature\'s properties', () => {
      const result = parse(featureCollection(
        feature(point, { name: 'Marker' }),
        feature(polygon(close(SMALL_SQUARE)), { name: 'Small' }),
        feature(polygon(close(KM_SQUARE)), { name: 'Largest' }),
        feature(polygon(close(OTHER_SMALL_SQUARE)), { name: 'Other small' })
      ));

      expect(result.feature.properties).toEqual({ name: 'Largest' });
      expect(result.feature.geometry.coordinates).toEqual([close(KM_SQUARE)]);
      expect(result.areaSquareKilometers).toBeCloseTo(1, 2);
    });

    it('compares a MultiPolygon feature\'s polygons with the other features\' polygons', () => {
      const result = parse(featureCollection(
        feature(polygon(close(OTHER_SMALL_SQUARE)), { name: 'Single' }),
        feature({ type: 'MultiPolygon', coordinates: [[close(SMALL_SQUARE)], [close(KM_SQUARE)]] }, { name: 'Parts' })
      ));

      expect(result.feature.properties).toEqual({ name: 'Parts' });
      expect(result.feature.geometry.coordinates).toEqual([close(KM_SQUARE)]);
    });

    it('keeps the largest polygon of a GeometryCollection, bare or in a Feature', () => {
      const collection = geometryCollection(polygon(close(SMALL_SQUARE)), point, polygon(close(KM_SQUARE)));

      expect(parse(collection).feature.geometry.coordinates).toEqual([close(KM_SQUARE)]);

      const result = parse(feature(collection, { name: 'Collected' }));

      expect(result.feature.geometry.coordinates).toEqual([close(KM_SQUARE)]);
      expect(result.feature.properties).toEqual({ name: 'Collected' });
    });

    it('keeps the largest polygon of a plain array of Features', () => {
      const result = parse([
        feature(polygon(close(SMALL_SQUARE)), { name: 'Small' }),
        feature(polygon(close(KM_SQUARE)), { name: 'Largest' })
      ]);

      expect(result.feature.properties).toEqual({ name: 'Largest' });
      expect(result.feature.geometry.coordinates).toEqual([close(KM_SQUARE)]);
    });

    it('keeps the largest of polygons nested under other keys', () => {
      const result = parse({
        first: { boundary: polygon(close(SMALL_SQUARE)) },
        rest: [{ shape: { coordinates: [close(KM_SQUARE)] } }, { shape: polygon(close(OTHER_SMALL_SQUARE)) }]
      });

      expect(result.feature.geometry.coordinates).toEqual([close(KM_SQUARE)]);
      expect(result.warning).toBe('Only the largest polygon was used; 2 other polygons were ignored.');
    });

    it('passes over a polygon without three usable vertices when another is usable', () => {
      const [a, b] = TRIANGLE as [Position, Position];
      const result = parse(featureCollection(
        feature(polygon([a, b, a]), { name: 'Broken' }),
        feature(polygon(close(SMALL_SQUARE)), { name: 'Usable' })
      ));

      expect(result.feature.properties).toEqual({ name: 'Usable' });
      expect(result.feature.geometry.coordinates).toEqual([close(SMALL_SQUARE)]);
      expect(result.warning).toBe('Only the largest polygon was used; 1 other polygon was ignored.');
    });
  });

  describe('an unclosed ring of three distinct points', () => {
    const closedTriangle = [close(TRIANGLE)];

    it('is accepted and closed in a Polygon', () => {
      expect(parse(polygon(TRIANGLE)).feature.geometry.coordinates).toEqual(closedTriangle);
    });

    it('is accepted and closed in an untyped { coordinates } object', () => {
      expect(parse({ coordinates: [TRIANGLE] }).feature.geometry.coordinates).toEqual(closedTriangle);
    });

    it('is accepted and closed in a MultiPolygon', () => {
      expect(parse({ type: 'MultiPolygon', coordinates: [[TRIANGLE]] }).feature.geometry.coordinates)
        .toEqual(closedTriangle);
    });

    it('drops non-finite positions', () => {
      const [a, b, c] = TRIANGLE as [Position, Position, Position];

      expect(normalizeProjectWizardAoiInput(polygon([a, [Number.NaN, 47.6], b, [-122.3, Infinity], c, a]))
        .feature.geometry.coordinates).toEqual(closedTriangle);
      // JSON has no NaN: a null or a string is what a file can hold.
      expect(parse(polygon([a, [null, 47.6], b, ['-122.3', 47.6], c, a])).feature.geometry.coordinates)
        .toEqual(closedTriangle);
    });
  });

  describe('dropping parts of the upload', () => {
    it('keeps the largest polygon and warns about the others and its hole', () => {
      const result = parse({
        type: 'MultiPolygon',
        coordinates: [[close(SMALL_SQUARE)], [close(KM_SQUARE), close(HOLE)], [close(OTHER_SMALL_SQUARE)]]
      });

      expect(result.feature.geometry.coordinates).toEqual([close(KM_SQUARE)]);
      expect(result.areaSquareKilometers).toBeCloseTo(1, 2);
      expect(result.warning).toBe('Only the largest polygon was used; 2 other polygons and 1 hole were ignored.');
    });

    it('warns about a single other polygon', () => {
      expect(parse({ type: 'MultiPolygon', coordinates: [[close(KM_SQUARE)], [close(SMALL_SQUARE)]] }).warning)
        .toBe('Only the largest polygon was used; 1 other polygon was ignored.');
    });

    it('drops a Polygon\'s holes, with a warning', () => {
      const oneHole = parse(polygon(close(KM_SQUARE), close(HOLE)));
      const twoHoles = parse(polygon(close(KM_SQUARE), close(HOLE), close(squareVertices(-122.296, 47.603, 100))));

      expect(oneHole.feature.geometry.coordinates).toEqual([close(KM_SQUARE)]);
      expect(oneHole.warning).toBe('Only the outer boundary was used; 1 hole was ignored.');
      expect(twoHoles.warning).toBe('Only the outer boundary was used; 2 holes were ignored.');
    });

    it('warns about a FeatureCollection\'s other polygons, and its features holding no polygon', () => {
      expect(parse(featureCollection(
        feature(polygon(close(KM_SQUARE))),
        feature(point),
        feature(polygon(close(SMALL_SQUARE)))
      )).warning).toBe('Only the largest polygon was used; 1 other polygon and 1 other feature were ignored.');
      expect(parse(featureCollection(feature(point), feature(polygon(close(KM_SQUARE))))).warning)
        .toBe('Only the polygon was used; 1 other feature was ignored.');
      expect(parse(featureCollection(feature(null), feature(point), feature(polygon(close(KM_SQUARE))))).warning)
        .toBe('Only the polygon was used; 2 other features were ignored.');
    });

    it('warns about a GeometryCollection\'s other polygons', () => {
      expect(parse(geometryCollection(
        polygon(close(SMALL_SQUARE)),
        polygon(close(KM_SQUARE)),
        polygon(close(OTHER_SMALL_SQUARE))
      )).warning).toBe('Only the largest polygon was used; 2 other polygons were ignored.');
    });

    it('lists every kind of part it dropped', () => {
      const result = parse({
        type: 'FeatureCollection',
        features: [
          feature(point),
          feature({ type: 'MultiPolygon', coordinates: [[close(KM_SQUARE), close(HOLE)], [close(SMALL_SQUARE)]] })
        ]
      });

      expect(result.feature.geometry.coordinates).toEqual([close(KM_SQUARE)]);
      expect(result.warning)
        .toBe('Only the largest polygon was used; 1 other polygon, 1 hole and 1 other feature were ignored.');
    });
  });

  describe('too few points', () => {
    it('rejects a ring with fewer than three usable vertices', () => {
      const [a, b] = TRIANGLE as [Position, Position];

      expectUploadError(polygon([a, b, a]), TOO_FEW_POINTS);
      expectUploadError(polygon([a, b, [null, 47.6], a]), TOO_FEW_POINTS);
      expectUploadError(polygon(), TOO_FEW_POINTS);
    });

    it('rejects a MultiPolygon with no ring of three usable vertices', () => {
      const [a, b] = TRIANGLE as [Position, Position];

      expectUploadError({ type: 'MultiPolygon', coordinates: [[[a, b, a]], [[a]]] }, NO_USABLE_RING);
      expectUploadError({ type: 'MultiPolygon', coordinates: [] }, NO_USABLE_RING);
    });

    it('rejects an upload none of whose polygons has three usable vertices', () => {
      const [a, b] = TRIANGLE as [Position, Position];
      const multiPolygon = { type: 'MultiPolygon', coordinates: [[[a, b, a]]] };

      expectUploadError(featureCollection(feature(polygon([a, b, a])), feature(multiPolygon)), TOO_FEW_POINTS);
      expectUploadError(featureCollection(feature(multiPolygon), feature(multiPolygon)), NO_USABLE_RING);
    });
  });

  describe('coordinates and area', () => {
    it('rejects coordinates outside longitude ±180 / latitude ±90', () => {
      // A Web Mercator (EPSG:3857) square, in metres.
      expectUploadError(
        polygon([[-13614000, 6040000], [-13613000, 6040000], [-13613000, 6041000], [-13614000, 6041000]]),
        NOT_WGS84
      );
      expectUploadError(polygon([[0, 89.5], [1, 89.5], [1, 91]]), NOT_WGS84);
      expectUploadError(polygon([[-180.5, 0], [-179, 0], [-179, 1]]), NOT_WGS84);
    });

    it('accepts coordinates on the ±180 / ±90 limits', () => {
      expect(parse(polygon([[179, 89], [180, 89], [180, 90]])).feature.geometry.coordinates)
        .toEqual([[[179, 89], [180, 89], [180, 90], [179, 89]]]);
      expect(parse(polygon([[-180, -90], [-179, -90], [-180, -89]])).warning).toBeNull();
    });

    it('rejects a zero-area ring', () => {
      expectUploadError(polygon([[0, 0], [1, 1], [2, 2]]), NO_AREA);
      // Collinear in decimal, so only nearly so in binary floating point.
      expectUploadError(polygon([[-122.3, 47.6], [-122.2, 47.65], [-122.1, 47.7]]), NO_AREA);
      // One point, repeated.
      expectUploadError(polygon([[1, 1], [1, 1], [1, 1], [1, 1]]), NO_AREA);
    });
  });

  describe('JSON with no polygon', () => {
    it('rejects with "Upload a valid JSON file containing polygon geometry."', () => {
      expectUploadError(feature(point), NO_POLYGON);
      expectUploadError(point, NO_POLYGON);
      expectUploadError(feature({ type: 'LineString', coordinates: TRIANGLE }), NO_POLYGON);
      expectUploadError({ type: 'FeatureCollection', features: [] }, NO_POLYGON);
      expectUploadError({ type: 'FeatureCollection', features: [feature(point)] }, NO_POLYGON);
      expectUploadError({ name: 'Not geometry' }, NO_POLYGON);
      expectUploadError([], NO_POLYGON);
      expectUploadError(42, NO_POLYGON);
      expectUploadError(null, NO_POLYGON);
    });

    it('rejects bare points and lines rather than reading their positions as an outline', () => {
      expectUploadError({ type: 'LineString', coordinates: close(TRIANGLE) }, NO_POLYGON);
      expectUploadError({ type: 'MultiLineString', coordinates: [close(TRIANGLE)] }, NO_POLYGON);
      expectUploadError({ type: 'MultiPoint', coordinates: TRIANGLE }, NO_POLYGON);
      expectUploadError(geometryCollection(point, { type: 'LineString', coordinates: close(TRIANGLE) }), NO_POLYGON);
      expectUploadError(geometryCollection(), NO_POLYGON);
    });

    it('rejects a Feature with null geometry with "The uploaded GeoJSON feature is missing geometry."', () => {
      expectUploadError(feature(null), MISSING_GEOMETRY);
      expectUploadError({ type: 'Feature', properties: {} }, MISSING_GEOMETRY);
      expectUploadError(featureCollection(feature(null), feature(null)), MISSING_GEOMETRY);
    });
  });

  describe('malformed GeoJSON', () => {
    it('rejects a FeatureCollection without a features array with an upload message, not a TypeError', () => {
      expectUploadError({ type: 'FeatureCollection' }, NO_POLYGON);
      expectUploadError({ type: 'FeatureCollection', features: { 0: feature(polygon(close(KM_SQUARE))) } }, NO_POLYGON);
    });

    it('rejects geometry whose coordinates are not arrays with an upload message, not a TypeError', () => {
      expectUploadError({ type: 'Polygon', coordinates: 'abc' }, TOO_FEW_POINTS);
      expectUploadError({ type: 'Polygon' }, TOO_FEW_POINTS);
      expectUploadError({ type: 'Polygon', coordinates: [[1, 2, 3]] }, TOO_FEW_POINTS);
      expectUploadError({ type: 'Polygon', coordinates: [null] }, TOO_FEW_POINTS);
      expectUploadError({ type: 'MultiPolygon', coordinates: 'abc' }, NO_USABLE_RING);
      expectUploadError({ type: 'MultiPolygon', coordinates: [null] }, NO_USABLE_RING);
    });

    it('skips null features and positions', () => {
      const result = parse({
        type: 'FeatureCollection',
        features: [null, 7, feature(polygon([null, ...close(TRIANGLE)]))]
      });

      expect(result.feature.geometry.coordinates).toEqual([close(TRIANGLE)]);
      expect(result.warning).toBeNull();
    });
  });
});

describe('buildProjectWizardAoiFeatureFromVertices', () => {
  const expected = {
    type: 'Feature',
    geometry: { type: 'Polygon', coordinates: [close(TRIANGLE)] },
    properties: {}
  };

  it('closes the ring', () => {
    expect(buildProjectWizardAoiFeatureFromVertices(TRIANGLE)).toEqual(expected);
  });

  it('ignores a repeated closing vertex and non-finite vertices', () => {
    const [a, b, c] = TRIANGLE as [Position, Position, Position];

    expect(buildProjectWizardAoiFeatureFromVertices(close(TRIANGLE))).toEqual(expected);
    expect(buildProjectWizardAoiFeatureFromVertices([a, [Number.NaN, 47.6], b, [-122.3, Infinity], c]))
      .toEqual(expected);
  });

  it('returns null below three vertices', () => {
    const [a, b] = TRIANGLE as [Position, Position];

    expect(buildProjectWizardAoiFeatureFromVertices([a, b])).toBeNull();
    expect(buildProjectWizardAoiFeatureFromVertices([a, b, a])).toBeNull();
    expect(buildProjectWizardAoiFeatureFromVertices([])).toBeNull();
  });
});

describe('getProjectWizardAoiVertices', () => {
  it('returns the ring without its closing vertex', () => {
    expect(getProjectWizardAoiVertices(areaFeature(close(TRIANGLE)))).toEqual(TRIANGLE);
  });

  it('returns [] for null', () => {
    expect(getProjectWizardAoiVertices(null)).toEqual([]);
  });
});

describe('calculateProjectWizardAoiAreaSquareKilometers', () => {
  it('is about 1 for a 1 km square at mid-latitude, whichever way it winds', () => {
    expect(calculateProjectWizardAoiAreaSquareKilometers(areaFeature(close(KM_SQUARE)))).toBeCloseTo(1, 2);
    expect(calculateProjectWizardAoiAreaSquareKilometers(areaFeature(close([...KM_SQUARE].reverse()))))
      .toBeCloseTo(1, 2);
  });

  it('is 0 below three vertices', () => {
    expect(calculateProjectWizardAoiAreaSquareKilometers(areaFeature([[0, 0], [1, 1], [0, 0]]))).toBe(0);
  });
});

describe('getProjectWizardAoiBounds', () => {
  it('returns [[minLon, minLat], [maxLon, maxLat]]', () => {
    expect(getProjectWizardAoiBounds(areaFeature(close(TRIANGLE)))).toEqual([[-122.3, 47.6], [-122.29, 47.61]]);
  });

  it('returns null for null', () => {
    expect(getProjectWizardAoiBounds(null)).toBeNull();
  });
});
