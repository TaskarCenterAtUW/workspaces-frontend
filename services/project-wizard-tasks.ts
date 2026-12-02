// Test outline → generated in test/unit/services/project-wizard-tasks.test.ts
// @test unit: normalizeTaskAreaSquareKilometers clamps to 0.25–1 and rounds to the nearest 0.05 (-1 → 0.25, 0.47 → 0.45, 5 → 1), and gives the 0.45 default for NaN
// @test unit: convertTaskAreaSquareKilometersToCellSizeMeters returns the rounded side in metres of the normalized area (0.45 → 671, 0.1 → 500); convertCellSizeMetersToSquareKilometers converts back to 2 decimals (671 → 0.45)
// @test unit: getPolygonAreaSquareKilometers is ≈1 for a 1 km square at mid-latitude and subtracts holes
// @test unit: getPolygonAreaSquareKilometers returns 0 when the outer ring has fewer than four positions
// @test unit: partitionSmallTasks puts tasks under 0.002 km² (or a custom threshold) in smallTasks and the rest in regularTasks, preserving order
// @test unit: partitionSmallTasks returns two empty lists for a null grid
// @test unit: the preview lays the server's grid (workspaces-backend _generate_grid_over_aoi): cells of the rounded cell size from the AOI's south-west bounding-box corner, lat step = cell m / 111 320 and lon step = cell m / (111 320 · max(cos(bounding-box centre latitude), 0.01))
// @test unit: getProjectWizardTaskPreviewSummary counts only the grid cells that meet the AOI with some area, as the server keeps (a 2.5 km × 1.5 km rectangle at 1 km² → 6; an L-shape or triangle leaves out the cells outside it), at most the server's 50 000, and reports the normalized area
// @test unit: a cell that the AOI cuts into separate pieces counts once, though the server counts each piece (a known difference)
// @test unit: buildProjectWizardTaskPreviewFeatureCollection returns one grid-fill polygon plus columns+1 and rows+1 grid-line LineStrings, each tagged with the normalized area
// @test unit: a null AOI, one with fewer than three vertices, or one with zero width or height gives no features and 0 tasks
// @test unit: createProjectWizardTaskAoiSignature is identical for identical coordinates, changes when any coordinate changes, and is '' for null

import type { Polygon, Position } from 'geojson';

import { getProjectWizardAoiVertices, type Coordinate } from '~/services/project-wizard-aoi';

import type {
  ProjectWizardAreaFeature,
  ProjectWizardGeneratedTaskFeature,
  ProjectWizardGeneratedTaskFeatureCollection,
  ProjectWizardTaskGenerationSummary,
  ProjectWizardTaskPreviewCellFeature,
  ProjectWizardTaskPreviewFeatureCollection,
} from '~/types/project-wizard';

const EARTH_RADIUS_METERS = 6_371_008.8;
const SQUARE_METERS_PER_SQUARE_KILOMETER = 1_000_000;

// The server's task grid (workspaces-backend `_generate_grid_over_aoi`) converts metres to
// degrees with these, and stops adding cells at the cap.
const SERVER_GRID_METERS_PER_DEGREE = 111_320;
const SERVER_GRID_MINIMUM_LONGITUDE_SCALE = 0.01;
const SERVER_GRID_CELL_CAP = 50_000;

export const PROJECT_WIZARD_TASK_AREA_MINIMUM = 0.25;
export const PROJECT_WIZARD_TASK_AREA_MAXIMUM = 1;
export const PROJECT_WIZARD_TASK_AREA_DEFAULT = 0.45;
export const PROJECT_WIZARD_TASK_AREA_STEP = 0.05;

/**
 * Grid cells below this size are usually slivers created along the project boundary.
 * This is the same cutoff used by HOT Tasking Manager.
 */
export const PROJECT_WIZARD_SMALL_TASK_AREA_THRESHOLD = 0.002;

export interface ProjectWizardSmallTaskPartition {
  /** Tasks large enough to keep by default. */
  regularTasks: ProjectWizardGeneratedTaskFeature[];
  /** Tiny tasks that users may want to remove. */
  smallTasks: ProjectWizardGeneratedTaskFeature[];
}

/**
 * Estimate a polygon's area in square kilometres, subtracting any holes. A local projection
 * keeps the calculation comfortably accurate for task-sized polygons.
 */
export function getPolygonAreaSquareKilometers(polygon: Polygon): number {
  const [outerRing, ...holes] = polygon.coordinates;

  if (!outerRing || outerRing.length < 4) {
    return 0;
  }

  const latitudeReferenceRadians = averageLatitudeRadians(outerRing);
  const ringArea = (ring: Position[]) =>
    projectedRingAreaSquareMeters(ring.map(coordinate => projectCoordinate(coordinate, latitudeReferenceRadians)));
  const areaSquareMeters = holes.reduce(
    (area, hole) => area - ringArea(hole),
    ringArea(outerRing),
  );

  return Math.max(0, areaSquareMeters) / SQUARE_METERS_PER_SQUARE_KILOMETER;
}

/** Split a generated grid into tiny tasks and tasks large enough to keep by default. */
export function partitionSmallTasks(
  taskGrid: ProjectWizardGeneratedTaskFeatureCollection | null,
  thresholdSquareKilometers = PROJECT_WIZARD_SMALL_TASK_AREA_THRESHOLD,
): ProjectWizardSmallTaskPartition {
  const partition: ProjectWizardSmallTaskPartition = { regularTasks: [], smallTasks: [] };

  for (const feature of taskGrid?.features ?? []) {
    if (feature.geometry.type !== 'Polygon') {
      continue;
    }

    const isSmall = getPolygonAreaSquareKilometers(feature.geometry) < thresholdSquareKilometers;
    (isSmall ? partition.smallTasks : partition.regularTasks).push(feature);
  }

  return partition;
}

export function convertTaskAreaSquareKilometersToCellSizeMeters(value: number): number {
  const normalizedArea = normalizeTaskAreaSquareKilometers(value);
  return Math.round(Math.sqrt(normalizedArea * SQUARE_METERS_PER_SQUARE_KILOMETER));
}

export function convertCellSizeMetersToSquareKilometers(value: number): number {
  return Number(((value * value) / SQUARE_METERS_PER_SQUARE_KILOMETER).toFixed(2));
}

/**
 * The grid the server lays over an AOI. Its cell edges run west to east (columns + 1 longitudes)
 * and south to north (rows + 1 latitudes).
 */
interface ProjectWizardTaskGrid {
  columnEdges: number[];
  ring: Coordinate[];
  rowEdges: number[];
}

type ProjectedCoordinate = readonly [number, number];

export function buildProjectWizardTaskPreviewFeatureCollection(
  aoi: ProjectWizardAreaFeature | null,
  requestedTaskAreaSquareKilometers: number,
): ProjectWizardTaskPreviewFeatureCollection {
  const grid = buildProjectWizardTaskGrid(aoi, requestedTaskAreaSquareKilometers);

  return {
    type: 'FeatureCollection',
    features: grid ? buildGridFeatures(grid, normalizeTaskAreaSquareKilometers(requestedTaskAreaSquareKilometers)) : []
  };
}

export function createProjectWizardTaskAoiSignature(aoi: ProjectWizardAreaFeature | null): string {
  return aoi ? JSON.stringify(aoi.geometry.coordinates) : '';
}

export function getProjectWizardTaskPreviewSummary(
  aoi: ProjectWizardAreaFeature | null,
  requestedTaskAreaSquareKilometers: number,
): Pick<ProjectWizardTaskGenerationSummary, 'approximateTaskAreaSquareKilometers' | 'totalTasks'> {
  const grid = buildProjectWizardTaskGrid(aoi, requestedTaskAreaSquareKilometers);

  return {
    totalTasks: grid ? countCellsMeetingAoi(grid) : 0,
    approximateTaskAreaSquareKilometers: normalizeTaskAreaSquareKilometers(requestedTaskAreaSquareKilometers)
  };
}

export function normalizeTaskAreaSquareKilometers(value: number): number {
  if (Number.isNaN(value)) {
    return PROJECT_WIZARD_TASK_AREA_DEFAULT;
  }

  const clampedValue = Math.min(PROJECT_WIZARD_TASK_AREA_MAXIMUM, Math.max(PROJECT_WIZARD_TASK_AREA_MINIMUM, value));
  const steppedValue = Math.round(clampedValue / PROJECT_WIZARD_TASK_AREA_STEP) * PROJECT_WIZARD_TASK_AREA_STEP;

  return Number(steppedValue.toFixed(2));
}

/**
 * Lay the grid the server's `_generate_grid_over_aoi` lays: cells of the cell size sent to it,
 * converted to degrees, from the AOI's south-west bounding-box corner. Null when the AOI has no
 * width or height.
 */
function buildProjectWizardTaskGrid(
  aoi: ProjectWizardAreaFeature | null,
  requestedTaskAreaSquareKilometers: number
): ProjectWizardTaskGrid | null {
  const ring = getProjectWizardAoiVertices(aoi);

  if (ring.length < 3) {
    return null;
  }

  let [west, south] = ring[0]!;
  let [east, north] = ring[0]!;

  for (const [longitude, latitude] of ring) {
    west = Math.min(west, longitude);
    east = Math.max(east, longitude);
    south = Math.min(south, latitude);
    north = Math.max(north, latitude);
  }

  const cellSizeMeters = convertTaskAreaSquareKilometersToCellSizeMeters(requestedTaskAreaSquareKilometers);
  const centerLatitude = (south + north) / 2;
  const longitudeScale = Math.max(Math.cos(toRadians(centerLatitude)), SERVER_GRID_MINIMUM_LONGITUDE_SCALE);
  const columnEdges = buildGridEdges(west, east, cellSizeMeters / (SERVER_GRID_METERS_PER_DEGREE * longitudeScale));
  const rowEdges = buildGridEdges(south, north, cellSizeMeters / SERVER_GRID_METERS_PER_DEGREE);

  if (columnEdges.length < 2 || rowEdges.length < 2) {
    return null;
  }

  return { columnEdges, ring, rowEdges };
}

// Step the way the server does (`while x < max: ...; x += step`), so the edges carry the same
// rounding as its cells.
function buildGridEdges(start: number, end: number, step: number): number[] {
  const edges = [start];

  for (let edge = start; edge < end;) {
    edge += step;
    edges.push(edge);
  }

  return edges;
}

function buildGridFeatures(
  { columnEdges, rowEdges }: ProjectWizardTaskGrid,
  approximateAreaSquareKilometers: number
): ProjectWizardTaskPreviewCellFeature[] {
  // A grid has at least two edges each way, so the first and last exist.
  const west = columnEdges[0]!;
  const east = columnEdges[columnEdges.length - 1]!;
  const south = rowEdges[0]!;
  const north = rowEdges[rowEdges.length - 1]!;
  const gridFill: ProjectWizardTaskPreviewCellFeature = {
    type: 'Feature',
    geometry: {
      type: 'Polygon',
      coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]]
    },
    properties: { approximateAreaSquareKilometers, featureKind: 'grid-fill' }
  };
  const gridLine = (coordinates: Position[]): ProjectWizardTaskPreviewCellFeature => ({
    type: 'Feature',
    geometry: { type: 'LineString', coordinates },
    properties: { approximateAreaSquareKilometers, featureKind: 'grid-line' }
  });

  return [
    gridFill,
    ...columnEdges.map(longitude => gridLine([[longitude, south], [longitude, north]])),
    ...rowEdges.map(latitude => gridLine([[west, latitude], [east, latitude]]))
  ];
}

/**
 * Count the cells whose inside meets the AOI's, which are the cells the server keeps. A cell the
 * AOI cuts into separate pieces counts once here, though the server counts each piece.
 */
function countCellsMeetingAoi({ columnEdges, ring, rowEdges }: ProjectWizardTaskGrid): number {
  let count = 0;

  for (let row = 0; row < rowEdges.length - 1; row += 1) {
    const south = rowEdges[row]!;
    const north = rowEdges[row + 1]!;
    const crossedColumns = findColumnsBoundaryCrosses(ring, columnEdges, south, north);
    // Where the AOI's boundary crosses the row's middle line, in order: the cells it does not
    // pass through lie wholly inside the AOI or wholly outside, as their centres do.
    const middleCrossings = findBoundaryCrossings(ring, (south + north) / 2);
    let crossingsWestOfCenter = 0;

    for (let column = 0; column < crossedColumns.length; column += 1) {
      const center = (columnEdges[column]! + columnEdges[column + 1]!) / 2;

      while (crossingsWestOfCenter < middleCrossings.length && middleCrossings[crossingsWestOfCenter]! < center) {
        crossingsWestOfCenter += 1;
      }

      if (crossedColumns[column] === 1 || crossingsWestOfCenter % 2 === 1) {
        count += 1;
      }
    }

    if (count >= SERVER_GRID_CELL_CAP) {
      return SERVER_GRID_CELL_CAP;
    }
  }

  return count;
}

/** Flag (with 1) the cells of one row whose inside the AOI's boundary passes through. */
function findColumnsBoundaryCrosses(ring: Coordinate[], columnEdges: number[], south: number, north: number): Uint8Array {
  const crossedColumns = new Uint8Array(columnEdges.length - 1);

  ring.forEach((start, index) => {
    const span = findLongitudeSpanInsideRow(start, ring[(index + 1) % ring.length]!, south, north);

    if (!span) {
      return;
    }

    const [spanWest, spanEast] = span;

    // A cell's inside is the open interval between its edges, so the span must reach past them.
    for (
      let column = Math.max(0, findFirstEdgeEastOf(columnEdges, spanWest) - 1);
      column < crossedColumns.length && columnEdges[column]! < spanEast;
      column += 1
    ) {
      crossedColumns[column] = 1;
    }
  });

  return crossedColumns;
}

/** The longitudes a boundary segment covers strictly between a row's south and north edges, or null. */
function findLongitudeSpanInsideRow(
  [startLongitude, startLatitude]: Coordinate,
  [endLongitude, endLatitude]: Coordinate,
  south: number,
  north: number
): [number, number] | null {
  if (Math.min(startLatitude, endLatitude) >= north || Math.max(startLatitude, endLatitude) <= south) {
    return null;
  }

  if (startLatitude === endLatitude) {
    return [Math.min(startLongitude, endLongitude), Math.max(startLongitude, endLongitude)];
  }

  const southFraction = (south - startLatitude) / (endLatitude - startLatitude);
  const northFraction = (north - startLatitude) / (endLatitude - startLatitude);
  const firstFraction = Math.max(0, Math.min(southFraction, northFraction));
  const lastFraction = Math.min(1, Math.max(southFraction, northFraction));
  const longitudeAt = (fraction: number) => {
    if (fraction === 0) {
      return startLongitude;
    }

    return fraction === 1 ? endLongitude : startLongitude + (fraction * (endLongitude - startLongitude));
  };
  const firstLongitude = longitudeAt(firstFraction);
  const lastLongitude = longitudeAt(lastFraction);

  return [Math.min(firstLongitude, lastLongitude), Math.max(firstLongitude, lastLongitude)];
}

/** The longitudes, west to east, where the AOI's boundary crosses a line of latitude. */
function findBoundaryCrossings(ring: Coordinate[], latitude: number): number[] {
  const crossings: number[] = [];

  ring.forEach(([startLongitude, startLatitude], index) => {
    const [endLongitude, endLatitude] = ring[(index + 1) % ring.length]!;

    // Count a vertex on the line with the segment above it only, so a crossing counts once.
    if ((startLatitude > latitude) !== (endLatitude > latitude)) {
      crossings.push(startLongitude
        + (((latitude - startLatitude) * (endLongitude - startLongitude)) / (endLatitude - startLatitude)));
    }
  });

  return crossings.sort((left, right) => left - right);
}

/** The index of the first edge east of a longitude, or the edge count if none is. */
function findFirstEdgeEastOf(edges: number[], longitude: number): number {
  let low = 0;
  let high = edges.length;

  while (low < high) {
    const middle = Math.floor((low + high) / 2);

    if (edges[middle]! > longitude) {
      high = middle;
    }
    else {
      low = middle + 1;
    }
  }

  return low;
}

function averageLatitudeRadians(ring: Position[]): number {
  return ring.reduce((sum, coordinate) => {
    const latitude = coordinate[1];

    if (latitude === undefined) {
      throw new Error('A coordinate requires a latitude value.');
    }

    return sum + toRadians(latitude);
  }, 0) / ring.length;
}

function projectedRingAreaSquareMeters(ring: ProjectedCoordinate[]): number {
  let twiceArea = 0;

  for (let index = 0; index < ring.length - 1; index += 1) {
    const [x1, y1] = ring[index]!;
    const [x2, y2] = ring[index + 1]!;
    twiceArea += (x1 * y2) - (x2 * y1);
  }

  return Math.abs(twiceArea) / 2;
}

function projectCoordinate(
  coordinate: Position,
  latitudeReferenceRadians: number,
): ProjectedCoordinate {
  const [longitude, latitude] = coordinate;

  if (longitude === undefined || latitude === undefined) {
    throw new Error('A projected coordinate requires both longitude and latitude.');
  }

  const x = EARTH_RADIUS_METERS * toRadians(longitude) * Math.cos(latitudeReferenceRadians);
  const y = EARTH_RADIUS_METERS * toRadians(latitude);

  return [x, y];
}

function toRadians(value: number): number {
  return value * (Math.PI / 180);
}
