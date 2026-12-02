// Test outline → generated in test/unit/services/project-wizard-aoi.test.ts
// @test unit: parseProjectWizardAoiFileContent rejects non-JSON content with "Upload a valid JSON file."
// @test unit: a bare Polygon, a Polygon Feature, or a FeatureCollection holding one yields a closed single-ring Polygon Feature plus its area in km², keeping the source feature's properties; when nothing else was in the file there is no warning
// @test unit: finds a polygon nested under arbitrary keys or in an untyped { coordinates } object
// @test unit: a bare coordinate array (not GeoJSON) rejects with "Upload GeoJSON (a Polygon, MultiPolygon, Feature or FeatureCollection), not a bare coordinate array."
// @test unit: an upload holding several polygons keeps the largest, with its feature's properties, wherever they are: in a MultiPolygon (typed or an untyped { coordinates } object), across a FeatureCollection's features, in a GeometryCollection, in an array of Features, or nested under other keys; a polygon without three usable vertices is passed over when another is usable
// @test unit: an unclosed ring of three distinct points is accepted and closed, in a Polygon, an untyped { coordinates } object or a MultiPolygon; non-finite positions are dropped
// @test unit: when holes, other polygons or other features are dropped the upload still succeeds, with a warning such as "Only the largest polygon was used; 2 other polygons and 1 hole were ignored."; features holding no polygon (points, lines, no geometry) count as other features
// @test unit: when no polygon has three usable vertices the upload rejects with "The uploaded polygon must contain at least three points.", or, when every polygon was in a MultiPolygon (or the MultiPolygon is empty), "The uploaded MultiPolygon does not contain a usable exterior ring."
// @test unit: coordinates outside longitude ±180 / latitude ±90 reject with "Coordinates must be longitude/latitude (WGS 84)."; a zero-area (e.g. collinear) ring rejects with "The uploaded polygon has no area."
// @test unit: JSON with no polygon (a Point, MultiPoint, LineString or MultiLineString, bare, in a feature or in a GeometryCollection; an empty FeatureCollection) rejects with "Upload a valid JSON file containing polygon geometry.": points and lines are never read as outlines; a Feature with null geometry (or a FeatureCollection of only such features) rejects with "The uploaded GeoJSON feature is missing geometry."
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

/** A polygon found in an upload, with all of its rings and the properties of the feature holding it. */
interface FoundPolygon {
  /** Its exterior ring's area in km², or -1 when that ring has fewer than three usable vertices. */
  area: number;
  /** Whether it is one of a MultiPolygon's polygons (typed, or untyped coordinates three arrays deep). */
  inMultiPolygon: boolean;
  properties: unknown;
  rings: unknown[];
}

/** Every polygon an upload holds, wherever it is, and what else the upload holds. */
interface UploadContents {
  /** Features with no geometry at all. */
  featuresWithoutGeometry: number;
  /** Features holding no polygon: a point or line, or no geometry at all. */
  featuresWithoutPolygon: number;
  /** Whether the upload holds a MultiPolygon, even an empty one. */
  hasMultiPolygon: boolean;
  polygons: FoundPolygon[];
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
  const contents = readUploadContents(input);
  const largest = findLargestPolygon(contents);
  const feature = normalizeProjectWizardAoiFeature({
    type: 'Feature',
    // Checked ring by ring as the feature is normalized.
    geometry: { type: 'Polygon', coordinates: largest.rings as Position[][] },
    properties: isRecord(largest.properties) ? largest.properties : {}
  });

  return {
    feature,
    areaSquareKilometers: calculateProjectWizardAoiAreaSquareKilometers(feature),
    warning: describeIgnoredParts(
      contents.polygons.length - 1,
      Math.max(0, largest.rings.length - 1),
      contents.featuresWithoutPolygon
    )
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

function readUploadContents(input: unknown): UploadContents {
  // A file of bare coordinates is not GeoJSON: say so rather than guess what they describe.
  if (Array.isArray(input) && coordinateDepth(input) >= 0) {
    throw new Error('Upload GeoJSON (a Polygon, MultiPolygon, Feature or FeatureCollection), not a bare coordinate array.');
  }

  const contents: UploadContents = {
    featuresWithoutGeometry: 0,
    featuresWithoutPolygon: 0,
    hasMultiPolygon: false,
    polygons: []
  };

  collectPolygons(input, {}, contents, new WeakSet<object>());

  return contents;
}

/**
 * Gather every polygon in a value: in features and collections of them, in geometry collections,
 * and in objects nested under any key. Points and lines are passed over, as they enclose no area.
 */
function collectPolygons(value: unknown, properties: unknown, contents: UploadContents, visited: WeakSet<object>) {
  if (!value || typeof value !== 'object' || visited.has(value)) {
    return;
  }

  visited.add(value);

  const record = value as Record<string, unknown>;

  switch (record.type) {
    case 'FeatureCollection':
      for (const feature of toArray(record.features)) {
        collectPolygons(feature, {}, contents, visited);
      }

      return;

    case 'Feature':
      collectFeaturePolygons(record, contents, visited);
      return;

    case 'GeometryCollection':
      for (const geometry of toArray(record.geometries)) {
        collectPolygons(geometry, properties, contents, visited);
      }

      return;

    case 'Polygon':
      addPolygon(contents, toArray(record.coordinates), properties, false);
      return;

    case 'MultiPolygon':
      addMultiPolygon(contents, toArray(record.coordinates), properties);
      return;

    case 'Point':
    case 'MultiPoint':
    case 'LineString':
    case 'MultiLineString':
      return;
  }

  // Not typed GeoJSON: an untyped { coordinates } object, then whatever is under its other keys.
  if ('coordinates' in record) {
    addUntypedCoordinates(contents, record.coordinates, properties);
  }

  for (const [key, nested] of Object.entries(record)) {
    if (key !== 'coordinates') {
      collectPolygons(nested, properties, contents, visited);
    }
  }
}

function collectFeaturePolygons(feature: Record<string, unknown>, contents: UploadContents, visited: WeakSet<object>) {
  const polygonCountBefore = contents.polygons.length;

  if (feature.geometry) {
    collectPolygons(feature.geometry, feature.properties, contents, visited);
  }
  else {
    contents.featuresWithoutGeometry += 1;
  }

  if (contents.polygons.length === polygonCountBefore) {
    contents.featuresWithoutPolygon += 1;
  }
}

// Untyped coordinates: a ring of positions, a polygon's rings, or a multipolygon's polygons.
function addUntypedCoordinates(contents: UploadContents, coordinates: unknown, properties: unknown) {
  switch (coordinateDepth(coordinates)) {
    case 1:
      addPolygon(contents, [coordinates], properties, false);
      break;
    case 2:
      addPolygon(contents, toArray(coordinates), properties, false);
      break;
    case 3:
      addMultiPolygon(contents, toArray(coordinates), properties);
      break;
  }
}

function addMultiPolygon(contents: UploadContents, polygons: unknown[], properties: unknown) {
  contents.hasMultiPolygon = true;

  for (const polygon of polygons) {
    addPolygon(contents, toArray(polygon), properties, true);
  }
}

function addPolygon(contents: UploadContents, rings: unknown[], properties: unknown, inMultiPolygon: boolean) {
  const exteriorRing = normalizeEditableVertices(toArray(rings[0]));

  contents.polygons.push({
    area: exteriorRing.length < MINIMUM_RING_VERTEX_COUNT ? -1 : ringAreaSquareKilometers(exteriorRing),
    inMultiPolygon,
    properties,
    rings
  });
}

/** The polygon with the largest exterior ring, or, when no polygon has a usable one, an error saying so. */
function findLargestPolygon(contents: UploadContents): FoundPolygon {
  let largest: FoundPolygon | null = null;

  for (const polygon of contents.polygons) {
    if (polygon.area >= 0 && (!largest || polygon.area > largest.area)) {
      largest = polygon;
    }
  }

  if (largest) {
    return largest;
  }

  if (contents.polygons.some(polygon => !polygon.inMultiPolygon)) {
    throw new Error('The uploaded polygon must contain at least three points.');
  }

  if (contents.hasMultiPolygon) {
    throw new Error('The uploaded MultiPolygon does not contain a usable exterior ring.');
  }

  if (contents.featuresWithoutGeometry > 0 && contents.featuresWithoutGeometry === contents.featuresWithoutPolygon) {
    throw new Error('The uploaded GeoJSON feature is missing geometry.');
  }

  throw new Error(NO_POLYGON_MESSAGE);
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

/** E.g. "Only the largest polygon was used; 2 other polygons and 1 hole were ignored.", or null if nothing was. */
function describeIgnoredParts(polygonCount: number, holeCount: number, featureCount: number): string | null {
  const parts = [
    polygonCount > 0 ? `${polygonCount} other ${polygonCount === 1 ? 'polygon' : 'polygons'}` : '',
    holeCount > 0 ? `${holeCount} ${holeCount === 1 ? 'hole' : 'holes'}` : '',
    featureCount > 0 ? `${featureCount} other ${featureCount === 1 ? 'feature' : 'features'}` : ''
  ].filter(Boolean);

  if (parts.length === 0) {
    return null;
  }

  const used = polygonCount > 0
    ? 'the largest polygon'
    : holeCount > 0 ? 'the outer boundary' : 'the polygon';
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
