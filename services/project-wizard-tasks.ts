// Test outline → generated in test/unit/services/project-wizard-tasks.test.ts
// @test unit: normalizeTaskAreaSquareKilometers clamps to 0.25–1 and rounds to the nearest 0.05 (-1 → 0.25, 0.47 → 0.45, 5 → 1), and gives the 0.45 default for NaN
// @test unit: convertTaskAreaSquareKilometersToCellSizeMeters returns the rounded side in metres of the normalized area (0.45 → 671, 0.1 → 500); convertCellSizeMetersToSquareKilometers converts back to 2 decimals (671 → 0.45)
// @test unit: getPolygonAreaSquareKilometers is ≈1 for a 1 km square at mid-latitude and subtracts holes
// @test unit: getPolygonAreaSquareKilometers returns 0 when the outer ring has fewer than four positions
// @test unit: partitionSmallTasks puts tasks under 0.002 km² (or a custom threshold) in smallTasks and the rest in regularTasks, preserving order
// @test unit: partitionSmallTasks returns two empty lists for a null grid
// @test unit: the preview lays the server's grid (workspaces-backend _generate_grid_over_aoi): cells of the rounded cell size from the AOI's south-west bounding-box corner, lat step = cell m / 111 320 and lon step = cell m / (111 320 · max(cos(bounding-box centre latitude), 0.01))
// @test unit: getProjectWizardTaskPreviewSummary counts only the grid cells that meet the AOI with some area, as the server keeps (a 2.5 km × 1.5 km rectangle at 1 km² → 6; an L-shape or triangle leaves out the cells outside it), at most the server's 50 000, and reports the normalized area
// @test unit: a cell that a point of the boundary only touches, on the cell's edge, is left out
// @test unit: a cell that the AOI cuts into separate pieces counts once, though the server counts each piece (a known difference)
// @test unit: a jagged many-vertex boundary gives the count a cell-by-cell check does (each cell the boundary passes inside, or whose centre is in the AOI)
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
 *
 * Each boundary segment is filed under the rows it passes through, so a row looks only at the
 * segments crossing it: the time grows with the boundary plus the grid, not with their product,
 * which keeps detailed boundaries quick as the task size changes.
 */
function countCellsMeetingAoi({ columnEdges, ring, rowEdges }: ProjectWizardTaskGrid): number {
  const longitudes = Float64Array.from(ring, ([longitude]) => longitude);
  const latitudes = Float64Array.from(ring, ([, latitude]) => latitude);
  const { rowStarts, segments } = fileSegmentsByRow(latitudes, rowEdges);
  const columnCount = columnEdges.length - 1;
  const crossedColumns = new Uint8Array(columnCount);
  const middleCrossings: number[] = [];
  let count = 0;

  for (let row = 0; row < rowEdges.length - 1 && count < SERVER_GRID_CELL_CAP; row += 1) {
    const south = rowEdges[row]!;
    const north = rowEdges[row + 1]!;
    const middle = (south + north) / 2;

    crossedColumns.fill(0);
    middleCrossings.length = 0;

    for (let entry = rowStarts[row]!; entry < rowStarts[row + 1]!; entry += 1) {
      const start = segments[entry]!;
      const end = start + 1 === ring.length ? 0 : start + 1;
      const startLongitude = longitudes[start]!;
      const startLatitude = latitudes[start]!;
      const endLongitude = longitudes[end]!;
      const endLatitude = latitudes[end]!;
      let spanWest: number;
      let spanEast: number;

      // The longitudes the segment covers strictly between the row's south and north edges.
      if (startLatitude === endLatitude) {
        spanWest = Math.min(startLongitude, endLongitude);
        spanEast = Math.max(startLongitude, endLongitude);
      }
      else {
        const southFraction = (south - startLatitude) / (endLatitude - startLatitude);
        const northFraction = (north - startLatitude) / (endLatitude - startLatitude);
        const firstLongitude = longitudeAlong(
          startLongitude, endLongitude, Math.max(0, Math.min(southFraction, northFraction)));
        const lastLongitude = longitudeAlong(
          startLongitude, endLongitude, Math.min(1, Math.max(southFraction, northFraction)));

        spanWest = Math.min(firstLongitude, lastLongitude);
        spanEast = Math.max(firstLongitude, lastLongitude);
      }

      // Flag the cells whose inside it passes through. A cell's inside is the open interval
      // between its edges, so the span must reach past them.
      for (
        let column = Math.max(0, findFirstEdgeAbove(columnEdges, spanWest) - 1);
        column < columnCount && columnEdges[column]! < spanEast;
        column += 1
      ) {
        crossedColumns[column] = 1;
      }

      // Where it crosses the row's middle line. A vertex on the line counts with the segment
      // above it only, so a crossing counts once.
      if ((startLatitude > middle) !== (endLatitude > middle)) {
        middleCrossings.push(startLongitude
          + (((middle - startLatitude) * (endLongitude - startLongitude)) / (endLatitude - startLatitude)));
      }
    }

    // The cells the boundary does not pass through lie wholly inside the AOI or wholly outside,
    // as their centres do: inside when an odd number of crossings lie west of the centre.
    middleCrossings.sort((left, right) => left - right);

    let crossingsWestOfCenter = 0;

    for (let column = 0; column < columnCount; column += 1) {
      const center = (columnEdges[column]! + columnEdges[column + 1]!) / 2;

      while (crossingsWestOfCenter < middleCrossings.length && middleCrossings[crossingsWestOfCenter]! < center) {
        crossingsWestOfCenter += 1;
      }

      if (crossedColumns[column] === 1 || crossingsWestOfCenter % 2 === 1) {
        count += 1;
      }
    }
  }

  return Math.min(count, SERVER_GRID_CELL_CAP);
}

/**
 * The boundary segments passing through each row's inside, each given by the index of its first
 * vertex: row r's are segments[rowStarts[r]] up to segments[rowStarts[r + 1]].
 */
function fileSegmentsByRow(latitudes: Float64Array, rowEdges: number[]) {
  const rowCount = rowEdges.length - 1;
  const firstRows = new Int32Array(latitudes.length);
  const endRows = new Int32Array(latitudes.length);
  const rowStarts = new Int32Array(rowCount + 1);

  for (let start = 0; start < latitudes.length; start += 1) {
    const startLatitude = latitudes[start]!;
    const endLatitude = latitudes[start + 1 === latitudes.length ? 0 : start + 1]!;
    // The rows whose north edge is north of the segment's south end and whose south edge is
    // south of its north end.
    const firstRow = Math.max(0, findFirstEdgeAbove(rowEdges, Math.min(startLatitude, endLatitude)) - 1);
    const endRow = Math.min(rowCount, findFirstEdgeAtOrAbove(rowEdges, Math.max(startLatitude, endLatitude)));

    firstRows[start] = firstRow;
    endRows[start] = endRow;

    for (let row = firstRow; row < endRow; row += 1) {
      rowStarts[row + 1]! += 1;
    }
  }

  for (let row = 0; row < rowCount; row += 1) {
    rowStarts[row + 1]! += rowStarts[row]!;
  }

  const segments = new Int32Array(rowStarts[rowCount]!);
  const filled = rowStarts.slice(0, rowCount);

  for (let start = 0; start < latitudes.length; start += 1) {
    for (let row = firstRows[start]!; row < endRows[start]!; row += 1) {
      segments[filled[row]!] = start;
      filled[row]! += 1;
    }
  }

  return { rowStarts, segments };
}

/** The longitude a fraction of the way along a segment, exact at its ends. */
function longitudeAlong(startLongitude: number, endLongitude: number, fraction: number): number {
  if (fraction === 0) {
    return startLongitude;
  }

  return fraction === 1 ? endLongitude : startLongitude + (fraction * (endLongitude - startLongitude));
}

/** The index of the first edge greater than a value, or the edge count if none is. */
function findFirstEdgeAbove(edges: number[], value: number): number {
  let low = 0;
  let high = edges.length;

  while (low < high) {
    const middle = (low + high) >>> 1;

    if (edges[middle]! > value) {
      high = middle;
    }
    else {
      low = middle + 1;
    }
  }

  return low;
}

/** The index of the first edge at least a value, or the edge count if none is. */
function findFirstEdgeAtOrAbove(edges: number[], value: number): number {
  let low = 0;
  let high = edges.length;

  while (low < high) {
    const middle = (low + high) >>> 1;

    if (edges[middle]! >= value) {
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
