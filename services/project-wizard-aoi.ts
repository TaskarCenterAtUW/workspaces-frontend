// Test outline → generated in test/unit/services/project-wizard-aoi.test.ts
// @test unit: parseProjectWizardAoiFileContent rejects non-JSON content with "Upload a valid JSON file."
// @test unit: a bare Polygon, a Polygon Feature, or a FeatureCollection (its first polygonal feature) yields a closed single-ring Polygon Feature plus its area in km², keeping the source feature's properties; when nothing else was in the file there is no warning
// @test unit: finds a polygon nested under arbitrary keys or in an untyped { coordinates } object
// @test unit: a bare coordinate array (not GeoJSON) rejects with "Upload GeoJSON (a Polygon, MultiPolygon, Feature or FeatureCollection), not a bare coordinate array."
// @test unit: a MultiPolygon keeps its largest polygon, whether it is a typed MultiPolygon or an untyped { coordinates } object
// @test unit: an unclosed ring of three distinct points is accepted and closed, in a Polygon, an untyped { coordinates } object or a MultiPolygon; non-finite positions are dropped
// @test unit: when holes, other polygons or other features are dropped the upload still succeeds, with a warning such as "Only the largest polygon was used; 2 others and 1 hole were ignored."
// @test unit: a ring with fewer than three usable vertices rejects with "The uploaded polygon must contain at least three points."; a MultiPolygon with no such ring rejects with "The uploaded MultiPolygon does not contain a usable exterior ring."
// @test unit: coordinates outside longitude ±180 / latitude ±90 reject with "Coordinates must be longitude/latitude (WGS 84)."; a zero-area (e.g. collinear) ring rejects with "The uploaded polygon has no area."
// @test unit: JSON with no polygon (Point/LineString feature, empty FeatureCollection) rejects with "Upload a valid JSON file containing polygon geometry."; a Feature with null geometry rejects with "The uploaded GeoJSON feature is missing geometry."
// @test unit: malformed GeoJSON (a FeatureCollection without a features array, non-array coordinates, null features or positions) gives one of the upload messages above, never a TypeError; null features and positions are skipped
// @test unit: buildProjectWizardAoiFeatureFromVertices closes the ring, ignores a repeated closing vertex and non-finite vertices, and returns null below three vertices
// @test unit: getProjectWizardAoiVertices returns the ring without its closing vertex, and [] for null
// @test unit: calculateProjectWizardAoiAreaSquareKilometers is ≈1 for a 1 km square at mid-latitude regardless of winding, and 0 below three vertices
// @test unit: getProjectWizardAoiBounds returns [[minLon, minLat], [maxLon, maxLat]], or null for null

import type { Position } from 'geojson';

import type { ProjectWizardAreaFeature } from '~/types/project-wizard';

const EARTH_RADIUS_METERS = 6_371_008.8;
const MINIMUM_RING_VERTEX_COUNT = 3;
const MAXIMUM_LONGITUDE = 180;
const MAXIMUM_LATITUDE = 90;
// A ring whose (twice) area is at most this share of its squared extent is flat: what is left
// is rounding error from collinear vertices.
const FLAT_RING_TOLERANCE = 1e-9;

const NO_POLYGON_MESSAGE = 'Upload a valid JSON file containing polygon geometry.';

export type Coordinate = [number, number];

export interface ProjectWizardAoiImportResult {
  areaSquareKilometers: number;
  feature: ProjectWizardAreaFeature;
  /** Says what the upload held besides the polygon used (holes, other polygons or features), or null. */
  warning: string | null;
}

/** A polygon found in an upload, with all of its rings, and how much else was passed over. */
interface PolygonCandidate {
  feature: ProjectWizardAreaFeature;
  ignoredFeatureCount: number;
  ignoredPolygonCount: number;
}

export function parseProjectWizardAoiFileContent(content: string): ProjectWizardAoiImportResult {
  let parsedValue: unknown;

  try {
    parsedValue = JSON.parse(content) as unknown;
  }
  catch {
    throw new Error('Upload a valid JSON file.');
  }

  return normalizeProjectWizardAoiInput(parsedValue);
}

export function normalizeProjectWizardAoiInput(input: unknown): ProjectWizardAoiImportResult {
  const candidate = extractPolygonCandidate(input);
  const feature = normalizeProjectWizardAoiFeature(candidate.feature);
  const holeCount = Math.max(0, candidate.feature.geometry.coordinates.length - 1);

  return {
    feature,
    areaSquareKilometers: calculateProjectWizardAoiAreaSquareKilometers(feature),
    warning: describeIgnoredParts(candidate.ignoredPolygonCount, holeCount, candidate.ignoredFeatureCount)
  };
}

export function normalizeProjectWizardAoiFeature(feature: ProjectWizardAreaFeature): ProjectWizardAreaFeature {
  const ring = normalizePolygonRing(toArray(toArray(feature.geometry.coordinates)[0]));

  return {
    type: 'Feature',
    geometry: {
      type: 'Polygon',
      coordinates: [ring],
    },
    properties: feature.properties ?? {},
  };
}

export function buildProjectWizardAoiFeatureFromVertices(vertices: Position[]): ProjectWizardAreaFeature | null {
  const normalizedVertices = normalizeEditableVertices(vertices);

  if (normalizedVertices.length < MINIMUM_RING_VERTEX_COUNT) {
    return null;
  }

  const closedRing = closePolygonRing(normalizedVertices);

  return {
    type: 'Feature',
    geometry: {
      type: 'Polygon',
      coordinates: [closedRing],
    },
    properties: {},
  };
}

export function getProjectWizardAoiVertices(feature: ProjectWizardAreaFeature | null): Coordinate[] {
  if (!feature) {
    return [];
  }

  const ring = feature.geometry.coordinates[0] ?? [];

  return normalizeEditableVertices(ring);
}

export function calculateProjectWizardAoiAreaSquareKilometers(feature: ProjectWizardAreaFeature): number {
  return ringAreaSquareKilometers(normalizeEditableVertices(feature.geometry.coordinates[0] ?? []));
}

export function getProjectWizardAoiBounds(feature: ProjectWizardAreaFeature | null): [[number, number], [number, number]] | null {
  const vertices = getProjectWizardAoiVertices(feature);

  if (vertices.length === 0) {
    return null;
  }

  // The zero-length case returned above, so the first vertex exists.
  const [firstLongitude, firstLatitude] = vertices[0]!;
  let minLongitude = firstLongitude;
  let maxLongitude = firstLongitude;
  let minLatitude = firstLatitude;
  let maxLatitude = firstLatitude;

  for (const [longitude, latitude] of vertices) {
    minLongitude = Math.min(minLongitude, longitude);
    maxLongitude = Math.max(maxLongitude, longitude);
    minLatitude = Math.min(minLatitude, latitude);
    maxLatitude = Math.max(maxLatitude, latitude);
  }

  return [
    [minLongitude, minLatitude],
    [maxLongitude, maxLatitude],
  ];
}

function extractPolygonCandidate(input: unknown): PolygonCandidate {
  // A file of bare coordinates is not GeoJSON: say so rather than guess what they describe.
  if (Array.isArray(input) && coordinateDepth(input) >= 0) {
    throw new Error('Upload GeoJSON (a Polygon, MultiPolygon, Feature or FeatureCollection), not a bare coordinate array.');
  }

  const candidate = findPolygonCandidate(input);

  if (candidate) {
    return candidate;
  }

  throw new Error(NO_POLYGON_MESSAGE);
}

function findPolygonCandidate(input: unknown, visited = new WeakSet<object>()): PolygonCandidate | null {
  if (!input || typeof input !== 'object' || visited.has(input)) {
    return null;
  }

  visited.add(input);

  const recordInput = input as Record<string, unknown>;

  switch (recordInput.type) {
    case 'FeatureCollection':
      return findFeatureCollectionPolygon(recordInput.features, visited);
    case 'Feature':
      return polygonCandidateFromGeometry(recordInput.geometry, recordInput.properties);
    case 'Polygon':
    case 'MultiPolygon':
      return polygonCandidateFromGeometry(recordInput, {});
  }

  if (recordInput.geometry && typeof recordInput.geometry === 'object') {
    const geometryCandidate = findPolygonCandidate(recordInput.geometry, visited);

    if (geometryCandidate) {
      return geometryCandidate;
    }
  }

  if ('coordinates' in recordInput) {
    const coordinatesCandidate = polygonCandidateFromCoordinates(recordInput.coordinates);

    if (coordinatesCandidate) {
      return coordinatesCandidate;
    }
  }

  return searchNestedPolygonCandidate(Object.values(recordInput), visited);
}

function findFeatureCollectionPolygon(features: unknown, visited: WeakSet<object>): PolygonCandidate | null {
  const featureList = toArray(features).filter(isRecord);
  const polygonFeature = featureList.find(feature => isPolygonGeometry(feature.geometry));
  const candidate = polygonFeature
    ? polygonCandidateFromGeometry(polygonFeature.geometry, polygonFeature.properties)
    : searchNestedPolygonCandidate(featureList, visited);

  if (!candidate) {
    return null;
  }

  return {
    ...candidate,
    ignoredFeatureCount: candidate.ignoredFeatureCount + featureList.length - 1
  };
}

function isPolygonGeometry(geometry: unknown): boolean {
  return isRecord(geometry) && (geometry.type === 'Polygon' || geometry.type === 'MultiPolygon');
}

function polygonCandidateFromGeometry(geometry: unknown, properties: unknown): PolygonCandidate {
  if (!geometry) {
    throw new Error('The uploaded GeoJSON feature is missing geometry.');
  }

  const geometryRecord = isRecord(geometry) ? geometry : {};

  switch (geometryRecord.type) {
    case 'Polygon':
      return polygonCandidate(toArray(geometryRecord.coordinates), properties, 0);

    case 'MultiPolygon':
      return largestPolygonCandidate(toArray(geometryRecord.coordinates), properties);

    default:
      throw new Error(NO_POLYGON_MESSAGE);
  }
}

// Untyped coordinates: a ring of positions, a polygon's rings, or a multipolygon's polygons.
function polygonCandidateFromCoordinates(coordinates: unknown): PolygonCandidate | null {
  switch (coordinateDepth(coordinates)) {
    case 1:
      return polygonCandidate([coordinates], {}, 0);
    case 2:
      return polygonCandidate(toArray(coordinates), {}, 0);
    case 3:
      return largestPolygonCandidate(toArray(coordinates), {});
    default:
      return null;
  }
}

function largestPolygonCandidate(polygons: unknown[], properties: unknown): PolygonCandidate {
  let largest: { area: number; rings: unknown[] } | null = null;

  for (const polygon of polygons) {
    const rings = toArray(polygon);
    const exteriorRing = normalizeEditableVertices(toArray(rings[0]));

    if (exteriorRing.length < MINIMUM_RING_VERTEX_COUNT) {
      continue;
    }

    const area = ringAreaSquareKilometers(exteriorRing);

    if (!largest || area > largest.area) {
      largest = { area, rings };
    }
  }

  if (!largest) {
    throw new Error('The uploaded MultiPolygon does not contain a usable exterior ring.');
  }

  return polygonCandidate(largest.rings, properties, polygons.length - 1);
}

function polygonCandidate(rings: unknown[], properties: unknown, ignoredPolygonCount: number): PolygonCandidate {
  return {
    feature: {
      type: 'Feature',
      // Checked ring by ring as the feature is normalized.
      geometry: { type: 'Polygon', coordinates: rings as Position[][] },
      properties: isRecord(properties) ? properties : {}
    },
    ignoredFeatureCount: 0,
    ignoredPolygonCount
  };
}

function searchNestedPolygonCandidate(values: unknown[], visited: WeakSet<object>): PolygonCandidate | null {
  for (const value of values) {
    const nestedCandidate = findPolygonCandidate(value, visited);

    if (nestedCandidate) {
      return nestedCandidate;
    }
  }

  return null;
}

/** How many arrays wrap the first number: 0 for a position, 1 for a ring, 2 for a polygon, 3 for a multipolygon; -1 if there is no number. */
function coordinateDepth(value: unknown): number {
  let depth = -1;
  let item = value;

  while (Array.isArray(item)) {
    item = item[0];
    depth += 1;
  }

  return typeof item === 'number' ? depth : -1;
}

function normalizePolygonRing(ring: unknown[]): Position[] {
  const editableVertices = normalizeEditableVertices(ring);

  if (editableVertices.some(([longitude, latitude]) =>
    Math.abs(longitude) > MAXIMUM_LONGITUDE || Math.abs(latitude) > MAXIMUM_LATITUDE)) {
    throw new Error('Coordinates must be longitude/latitude (WGS 84).');
  }

  if (editableVertices.length < MINIMUM_RING_VERTEX_COUNT) {
    throw new Error('The uploaded polygon must contain at least three points.');
  }

  if (isFlatRing(editableVertices)) {
    throw new Error('The uploaded polygon has no area.');
  }

  return closePolygonRing(editableVertices);
}

/** Whether a ring encloses no area, e.g. because its vertices are collinear or repeated. */
function isFlatRing(vertices: Coordinate[]): boolean {
  // Measuring from the first vertex keeps the products small, so rounding stays tiny.
  const [originLongitude, originLatitude] = vertices[0]!;
  let twiceArea = 0;
  let minLongitude = originLongitude;
  let maxLongitude = originLongitude;
  let minLatitude = originLatitude;
  let maxLatitude = originLatitude;

  vertices.forEach(([longitude, latitude], index) => {
    const [nextLongitude, nextLatitude] = vertices[(index + 1) % vertices.length]!;

    twiceArea += ((longitude - originLongitude) * (nextLatitude - originLatitude))
      - ((nextLongitude - originLongitude) * (latitude - originLatitude));
    minLongitude = Math.min(minLongitude, longitude);
    maxLongitude = Math.max(maxLongitude, longitude);
    minLatitude = Math.min(minLatitude, latitude);
    maxLatitude = Math.max(maxLatitude, latitude);
  });

  const squaredExtent = ((maxLongitude - minLongitude) ** 2) + ((maxLatitude - minLatitude) ** 2);

  return Math.abs(twiceArea) <= FLAT_RING_TOLERANCE * squaredExtent;
}

/** E.g. "Only the largest polygon was used; 2 others and 1 hole were ignored.", or null if nothing was. */
function describeIgnoredParts(polygonCount: number, holeCount: number, featureCount: number): string | null {
  const parts = [
    polygonCount > 0 ? `${polygonCount} ${polygonCount === 1 ? 'other' : 'others'}` : '',
    holeCount > 0 ? `${holeCount} ${holeCount === 1 ? 'hole' : 'holes'}` : '',
    featureCount > 0 ? `${featureCount} other ${featureCount === 1 ? 'feature' : 'features'}` : ''
  ].filter(Boolean);

  if (parts.length === 0) {
    return null;
  }

  const used = polygonCount > 0
    ? 'the largest polygon'
    : featureCount > 0 ? 'the first polygon feature' : 'the outer boundary';
  const list = parts.length === 1
    ? parts[0]
    : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
  const verb = polygonCount + holeCount + featureCount === 1 ? 'was' : 'were';

  return `Only ${used} was used; ${list} ${verb} ignored.`;
}

function normalizeEditableVertices(vertices: readonly unknown[]): Coordinate[] {
  const sanitizedVertices = vertices
    .map(normalizePosition)
    .filter((vertex): vertex is Coordinate => vertex !== null);

  if (sanitizedVertices.length <= 1) {
    return sanitizedVertices;
  }

  // Length exceeds one here, so both the first and last vertices exist.
  const firstVertex = sanitizedVertices[0]!;
  const lastVertex = sanitizedVertices[sanitizedVertices.length - 1]!;

  if (positionsEqual(firstVertex, lastVertex)) {
    return sanitizedVertices.slice(0, -1);
  }

  return sanitizedVertices;
}

function closePolygonRing(vertices: Coordinate[]): Coordinate[] {
  // Every caller guards a non-empty ring before closing it.
  const firstVertex = vertices[0]!;

  return [...vertices, [firstVertex[0], firstVertex[1]]];
}

function normalizePosition(position: unknown): Coordinate | null {
  if (!Array.isArray(position)) {
    return null;
  }

  const [longitude, latitude] = position as unknown[];

  if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) {
    return null;
  }

  return [Number(longitude), Number(latitude)];
}

function positionsEqual(left: Position, right: Position): boolean {
  return left[0] === right[0] && left[1] === right[1];
}

function ringAreaSquareKilometers(ring: Coordinate[]): number {
  if (ring.length < MINIMUM_RING_VERTEX_COUNT) {
    return 0;
  }

  const latitudeReferenceRadians = averageLatitudeRadians(ring);
  const projectedCoordinates = ring.map(([longitude, latitude]) => {
    const x = EARTH_RADIUS_METERS * toRadians(longitude) * Math.cos(latitudeReferenceRadians);
    const y = EARTH_RADIUS_METERS * toRadians(latitude);

    return [x, y] as const;
  });

  let shoelaceSum = 0;

  for (let index = 0; index < projectedCoordinates.length; index += 1) {
    // index and the modulo of the length always stay within bounds here.
    const [x1, y1] = projectedCoordinates[index]!;
    const [x2, y2] = projectedCoordinates[(index + 1) % projectedCoordinates.length]!;
    shoelaceSum += (x1 * y2) - (x2 * y1);
  }

  return Math.abs(shoelaceSum) / 2 / 1_000_000;
}

function averageLatitudeRadians(vertices: Coordinate[]): number {
  const latitudeSum = vertices.reduce((sum, [, latitude]) => sum + latitude, 0);

  return toRadians(latitudeSum / vertices.length);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function toRadians(value: number): number {
  return (value * Math.PI) / 180;
}
