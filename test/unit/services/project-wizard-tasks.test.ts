import { describe, expect, it } from 'vitest';
import type { Polygon, Position } from 'geojson';
import {
  PROJECT_WIZARD_SMALL_TASK_AREA_THRESHOLD,
  buildProjectWizardTaskPreviewFeatureCollection,
  convertCellSizeMetersToSquareKilometers,
  convertTaskAreaSquareKilometersToCellSizeMeters,
  createProjectWizardTaskAoiSignature,
  getPolygonAreaSquareKilometers,
  getProjectWizardTaskPreviewSummary,
  normalizeTaskAreaSquareKilometers,
  partitionSmallTasks
} from '~/services/project-wizard-tasks';
import type {
  ProjectWizardAreaFeature,
  ProjectWizardGeneratedTaskFeatureCollection
} from '~/types/project-wizard';

// One degree of latitude on the mean-radius sphere used by the projection, in metres.
const METERS_PER_DEGREE_LATITUDE = 111_195.08;

/** Build a square whose south-west corner is at (lon, lat). */
function square(lon: number, lat: number, sideMeters: number): Polygon {
  const dLat = sideMeters / METERS_PER_DEGREE_LATITUDE;
  const dLon = sideMeters / (METERS_PER_DEGREE_LATITUDE * Math.cos((lat + (dLat / 2)) * Math.PI / 180));

  return {
    type: 'Polygon',
    coordinates: [[
      [lon, lat],
      [lon + dLon, lat],
      [lon + dLon, lat + dLat],
      [lon, lat + dLat],
      [lon, lat]
    ]]
  };
}

function grid(...polygons: Polygon[]): ProjectWizardGeneratedTaskFeatureCollection {
  return {
    type: 'FeatureCollection',
    features: polygons.map((geometry, index) => ({
      type: 'Feature',
      geometry,
      properties: { index }
    }))
  };
}

// The server's task grid (workspaces-backend `_generate_grid_over_aoi`) takes a degree of
// latitude as this many metres.
const SERVER_METERS_PER_DEGREE = 111_320;

function areaFeature(ring: Position[]): ProjectWizardAreaFeature {
  return { type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring] }, properties: {} };
}

/**
 * An AOI drawn in units of the server's grid cells from the south-west corner of its bounding
 * box: [1, 0] is one cell east of the corner, for cells `cellMeters` on a side.
 */
function cellAoi(cellMeters: number, points: [number, number][], south = 47.6, west = -122.3) {
  const latitudeStep = cellMeters / SERVER_METERS_PER_DEGREE;
  const north = south + (Math.max(...points.map(([, y]) => y)) * latitudeStep);
  const cosine = Math.max(Math.cos(((south + north) / 2) * (Math.PI / 180)), 0.01);
  const longitudeStep = cellMeters / (SERVER_METERS_PER_DEGREE * cosine);
  const ring = points.map(([x, y]): Position => [west + (x * longitudeStep), south + (y * latitudeStep)]);

  return { aoi: areaFeature([...ring, ring[0]!]), latitudeStep, longitudeStep, south, west };
}

// 2.5 × 1.5 cells: three columns and two rows.
const RECTANGLE: [number, number][] = [[0, 0], [2.5, 0], [2.5, 1.5], [0, 1.5]];

describe('getPolygonAreaSquareKilometers', () => {
  it('measures a 1 km square at mid latitude as about 1 km²', () => {
    expect(getPolygonAreaSquareKilometers(square(-122.3, 47.6, 1000))).toBeCloseTo(1, 2);
  });

  it('measures a 40 m square as about 0.0016 km²', () => {
    expect(getPolygonAreaSquareKilometers(square(-122.3, 47.6, 40))).toBeCloseTo(0.0016, 5);
  });

  it('subtracts holes from the outer ring', () => {
    const outer = square(-122.3, 47.6, 1000);
    const hole = square(-122.299, 47.601, 500);
    const withHole: Polygon = {
      type: 'Polygon',
      coordinates: [outer.coordinates[0]!, [...hole.coordinates[0]!].reverse()]
    };

    expect(getPolygonAreaSquareKilometers(withHole)).toBeCloseTo(0.75, 2);
  });

  it('returns 0 for a degenerate ring', () => {
    expect(getPolygonAreaSquareKilometers({ type: 'Polygon', coordinates: [[[0, 0], [1, 1], [0, 0]]] })).toBe(0);
  });

  it('returns 0 without an outer ring', () => {
    expect(getPolygonAreaSquareKilometers({ type: 'Polygon', coordinates: [] })).toBe(0);
  });
});

describe('partitionSmallTasks', () => {
  it('uses the Tasking Manager threshold of 0.002 km²', () => {
    expect(PROJECT_WIZARD_SMALL_TASK_AREA_THRESHOLD).toBe(0.002);
  });

  it('separates tasks below the threshold from the rest', () => {
    const big = square(-122.3, 47.6, 670); // About 0.45 km²
    const sliver = square(-122.29, 47.6, 30); // About 0.0009 km²
    const justOver = square(-122.28, 47.6, 46); // About 0.0021 km²
    const result = partitionSmallTasks(grid(big, sliver, justOver));

    expect(result.smallTasks.map(feature => feature.properties?.index)).toEqual([1]);
    expect(result.regularTasks.map(feature => feature.properties?.index)).toEqual([0, 2]);
  });

  it('honours a custom threshold', () => {
    const result = partitionSmallTasks(grid(square(-122.3, 47.6, 670)), 1);

    expect(result.smallTasks).toHaveLength(1);
  });

  it('returns empty lists for a missing grid', () => {
    expect(partitionSmallTasks(null)).toEqual({ regularTasks: [], smallTasks: [] });
  });
});

describe('normalizeTaskAreaSquareKilometers', () => {
  it('clamps to 0.25–1 km² and rounds to the nearest 0.05', () => {
    expect(normalizeTaskAreaSquareKilometers(-1)).toBe(0.25);
    expect(normalizeTaskAreaSquareKilometers(0.47)).toBe(0.45);
    expect(normalizeTaskAreaSquareKilometers(0.33)).toBe(0.35);
    expect(normalizeTaskAreaSquareKilometers(5)).toBe(1);
    expect(normalizeTaskAreaSquareKilometers(Infinity)).toBe(1);
  });

  it('gives the 0.45 km² default for NaN', () => {
    expect(normalizeTaskAreaSquareKilometers(Number.NaN)).toBe(0.45);
  });
});

describe('task cell size conversions', () => {
  it('converts an area to the rounded side in metres of its normalized area', () => {
    expect(convertTaskAreaSquareKilometersToCellSizeMeters(0.45)).toBe(671);
    expect(convertTaskAreaSquareKilometersToCellSizeMeters(0.1)).toBe(500);
    expect(convertTaskAreaSquareKilometersToCellSizeMeters(1)).toBe(1000);
  });

  it('converts a cell size back to km² with 2 decimals', () => {
    expect(convertCellSizeMetersToSquareKilometers(671)).toBe(0.45);
    expect(convertCellSizeMetersToSquareKilometers(500)).toBe(0.25);
  });
});

describe('task preview grid', () => {
  type PreviewFeature = ReturnType<typeof buildProjectWizardTaskPreviewFeatureCollection>['features'][number];

  function gridLines(features: PreviewFeature[]): Position[][] {
    return features.flatMap(feature => feature.geometry.type === 'LineString' ? [feature.geometry.coordinates] : []);
  }

  // The longitudes of the north–south lines, west to east.
  function lineLongitudes(features: PreviewFeature[]) {
    return gridLines(features).filter(([start, end]) => start![0] === end![0]).map(([start]) => start![0]!);
  }

  // The latitudes of the east–west lines, south to north.
  function lineLatitudes(features: PreviewFeature[]) {
    return gridLines(features).filter(([start, end]) => start![1] === end![1]).map(([start]) => start![1]!);
  }

  it('lays the server\'s grid of rounded-size cells from the AOI\'s south-west corner', () => {
    // 0.45 km² cells are 671 m on a side, not √0.45 km.
    const { aoi, latitudeStep, longitudeStep, south, west } = cellAoi(671, RECTANGLE);
    const { features } = buildProjectWizardTaskPreviewFeatureCollection(aoi, 0.45);
    const longitudes = lineLongitudes(features);
    const latitudes = lineLatitudes(features);

    expect(latitudeStep).toBeCloseTo(671 / 111_320, 15);
    expect(longitudes[0]).toBe(west);
    expect(latitudes[0]).toBe(south);
    longitudes.slice(1).forEach((longitude, index) => {
      expect(longitude - longitudes[index]!).toBeCloseTo(longitudeStep, 12);
    });
    latitudes.slice(1).forEach((latitude, index) => {
      expect(latitude - latitudes[index]!).toBeCloseTo(latitudeStep, 12);
    });
  });

  it('narrows the longitude step no further than the server does near the poles', () => {
    const { aoi, longitudeStep } = cellAoi(1000, RECTANGLE, 89.5);
    const longitudes = lineLongitudes(buildProjectWizardTaskPreviewFeatureCollection(aoi, 1).features);

    expect(longitudeStep).toBeCloseTo(1000 / (SERVER_METERS_PER_DEGREE * 0.01), 9);
    expect(longitudes[1]! - longitudes[0]!).toBeCloseTo(longitudeStep, 9);
  });

  it('returns one grid-fill polygon plus columns+1 and rows+1 grid lines, each tagged with the normalized area', () => {
    const { aoi, latitudeStep, longitudeStep, south, west } = cellAoi(1000, RECTANGLE);
    const { features } = buildProjectWizardTaskPreviewFeatureCollection(aoi, 1);
    const [gridFill, ...gridLines] = features;
    const east = west + (3 * longitudeStep);
    const north = south + (2 * latitudeStep);

    expect(features).toHaveLength(1 + 4 + 3);
    expect(gridFill!.properties).toEqual({ approximateAreaSquareKilometers: 1, featureKind: 'grid-fill' });
    expect(gridFill!.geometry.type).toBe('Polygon');
    (gridFill!.geometry.coordinates as Position[][])[0]!.forEach((position, index) => {
      const [expectedLongitude, expectedLatitude] = [
        [west, south], [east, south], [east, north], [west, north], [west, south]
      ][index]!;

      expect(position[0]).toBeCloseTo(expectedLongitude!, 12);
      expect(position[1]).toBeCloseTo(expectedLatitude!, 12);
    });
    expect(gridLines.every(line => line.geometry.type === 'LineString')).toBe(true);
    expect(gridLines.every(line =>
      line.properties.featureKind === 'grid-line' && line.properties.approximateAreaSquareKilometers === 1
    )).toBe(true);
    expect(lineLongitudes(features)).toHaveLength(4);
    expect(lineLatitudes(features)).toHaveLength(3);
  });

  it('tags the features with the normalized area', () => {
    const { aoi } = cellAoi(671, RECTANGLE);
    const { features } = buildProjectWizardTaskPreviewFeatureCollection(aoi, 0.47);

    expect(features.every(feature => feature.properties.approximateAreaSquareKilometers === 0.45)).toBe(true);
  });
});

describe('getProjectWizardTaskPreviewSummary', () => {
  it('counts every cell of a rectangle (2.5 km × 1.5 km at 1 km² → 6) and reports the normalized area', () => {
    expect(getProjectWizardTaskPreviewSummary(cellAoi(1000, RECTANGLE).aoi, 1))
      .toEqual({ totalTasks: 6, approximateTaskAreaSquareKilometers: 1 });
    expect(getProjectWizardTaskPreviewSummary(cellAoi(671, RECTANGLE).aoi, 0.47))
      .toEqual({ totalTasks: 6, approximateTaskAreaSquareKilometers: 0.45 });
  });

  it('leaves out the cells of the bounding box that an L-shape does not reach', () => {
    // 3 × 3 cells, less the top-right one.
    const { aoi } = cellAoi(1000, [[0, 0], [2.5, 0], [2.5, 1.2], [1.2, 1.2], [1.2, 2.5], [0, 2.5]]);

    expect(getProjectWizardTaskPreviewSummary(aoi, 1).totalTasks).toBe(8);
  });

  it('leaves out the cells beyond a triangle\'s long side', () => {
    // Of 3 × 3 cells, those whose south-west corner (i, j) has i + j < 2.5.
    const { aoi } = cellAoi(1000, [[0, 0], [2.5, 0], [0, 2.5]]);

    expect(getProjectWizardTaskPreviewSummary(aoi, 1).totalTasks).toBe(6);
  });

  it('counts the cells a sliver crosses, though their centres lie outside it', () => {
    // One row of three cells, all of them reached by a thin wedge along their south edges.
    const { aoi } = cellAoi(1000, [[0, 0], [2.5, 0], [0, 0.1]]);

    expect(getProjectWizardTaskPreviewSummary(aoi, 1).totalTasks).toBe(3);
  });

  it('leaves out a cell that a point of the boundary only touches, on the cell\'s edge', () => {
    // The bottom boundary dips to a point on the line between rows 0 and 1, leaving the cell
    // below that point outside; row 0 keeps only the leg's cell: 1 + 3 + 3.
    const dip = cellAoi(1000, [
      [0, 0], [0.5, 0], [0.5, 1.2], [1.2, 1.2], [1.5, 1], [1.8, 1.2], [2.5, 1.2], [2.5, 2.5], [0, 2.5]
    ]);
    // The top boundary peaks at a point on that line, leaving the cell above it outside: 3 + 1.
    const peak = cellAoi(1000, [
      [0, 0], [2.5, 0], [2.5, 0.8], [1.8, 0.8], [1.5, 1], [1.2, 0.8], [0.5, 0.8], [0.5, 1.5], [0, 1.5]
    ]);

    expect(getProjectWizardTaskPreviewSummary(dip.aoi, 1).totalTasks).toBe(7);
    expect(getProjectWizardTaskPreviewSummary(peak.aoi, 1).totalTasks).toBe(4);
  });

  it('counts a cell the AOI cuts into separate pieces once, though the server counts each piece', () => {
    // A U whose two arms reach into the top cell as separate pieces: the server makes 4 tasks.
    const { aoi } = cellAoi(1000, [
      [0, 0], [0.9, 0], [0.9, 2.5], [0.6, 2.5], [0.6, 1.5], [0.3, 1.5], [0.3, 2.5], [0, 2.5]
    ]);

    expect(getProjectWizardTaskPreviewSummary(aoi, 1).totalTasks).toBe(3);
  });

  it('stops at the server\'s 50 000 cells', () => {
    // 601 × 601 cells of 500 m.
    const { aoi } = cellAoi(500, [[0, 0], [600.5, 0], [600.5, 600.5], [0, 600.5]]);

    expect(getProjectWizardTaskPreviewSummary(aoi, 0.25).totalTasks).toBe(50_000);
  });

  it('counts a jagged many-vertex boundary as a cell-by-cell check does', () => {
    let seed = 7;
    const random = () => {
      seed = (seed * 16_807) % 2_147_483_647;
      return seed / 2_147_483_647;
    };

    for (const [longitude, latitude] of [[-122.3, 47.6], [151.2, -33.9], [18.4, 69.6]] as const) {
      const aoi = jaggedAoi(random, longitude, latitude);

      for (const area of [0.25, 1]) {
        expect(getProjectWizardTaskPreviewSummary(aoi, area).totalTasks).toBe(countCellByCell(aoi, area));
      }
    }
  });
});

/** A closed ring of 300 vertices about 3 km (± 60%) from a centre, as an AOI. */
function jaggedAoi(random: () => number, longitude: number, latitude: number): ProjectWizardAreaFeature {
  const ring: Position[] = Array.from({ length: 300 }, (_, index) => {
    const angle = (2 * Math.PI * index) / 300;
    const radiusMeters = 3000 * (0.4 + (1.2 * random()));

    return [
      longitude + ((radiusMeters * Math.cos(angle)) / (METERS_PER_DEGREE_LATITUDE * Math.cos(latitude * Math.PI / 180))),
      latitude + ((radiusMeters * Math.sin(angle)) / METERS_PER_DEGREE_LATITUDE)
    ];
  });

  return { type: 'Feature', geometry: { type: 'Polygon', coordinates: [[...ring, ring[0]!]] }, properties: {} };
}

/**
 * The cells of the preview grid that the boundary passes inside, or whose centre lies in the AOI,
 * tested one cell at a time against every boundary segment.
 */
function countCellByCell(aoi: ProjectWizardAreaFeature, area: number): number {
  const gridLines = buildProjectWizardTaskPreviewFeatureCollection(aoi, area).features
    .filter(feature => feature.properties.featureKind === 'grid-line')
    .map(feature => feature.geometry.coordinates as Position[]);
  const columnEdges = gridLines.filter(([south, north]) => south![0] === north![0]).map(([south]) => south![0]!);
  const rowEdges = gridLines.filter(([west, east]) => west![1] === east![1]).map(([west]) => west![1]!);
  const ring = aoi.geometry.coordinates[0]!.slice(0, -1);
  const segments = ring.map((start, index) => [start, ring[(index + 1) % ring.length]!] as const);
  let count = 0;

  for (let row = 0; row < rowEdges.length - 1; row += 1) {
    for (let column = 0; column < columnEdges.length - 1; column += 1) {
      const cell = { west: columnEdges[column]!, east: columnEdges[column + 1]!, south: rowEdges[row]!, north: rowEdges[row + 1]! };
      const centre: Position = [(cell.west + cell.east) / 2, (cell.south + cell.north) / 2];

      if (segments.some(([start, end]) => segmentEntersCell(start, end, cell)) || ringContains(ring, centre)) {
        count += 1;
      }
    }
  }

  return count;
}

/** Whether a segment passes through a cell's inside: clip it to the cell, then test the middle of what is left. */
function segmentEntersCell(
  [startX, startY]: Position,
  [endX, endY]: Position,
  { west, east, south, north }: { west: number; east: number; south: number; north: number }
): boolean {
  const dx = endX! - startX!;
  const dy = endY! - startY!;
  let enter = 0;
  let exit = 1;

  for (const [direction, distance] of [[-dx, startX! - west], [dx, east - startX!], [-dy, startY! - south], [dy, north - startY!]]) {
    if (direction === 0) {
      if (distance! < 0) {
        return false;
      }
    }
    else if (direction! < 0) {
      enter = Math.max(enter, distance! / direction!);
    }
    else {
      exit = Math.min(exit, distance! / direction!);
    }
  }

  const middle = (enter + exit) / 2;
  const x = startX! + (middle * dx);
  const y = startY! + (middle * dy);

  return enter <= exit && west < x && x < east && south < y && y < north;
}

/** Even-odd test of a point against a ring without its closing vertex. */
function ringContains(ring: Position[], [x, y]: Position): boolean {
  let inside = false;

  ring.forEach(([startX, startY], index) => {
    const [endX, endY] = ring[(index + 1) % ring.length]!;

    if ((startY! > y!) !== (endY! > y!) && startX! + (((y! - startY!) * (endX! - startX!)) / (endY! - startY!)) < x!) {
      inside = !inside;
    }
  });

  return inside;
}

describe('an AOI the preview cannot grid', () => {
  const empty = { totalTasks: 0, approximateTaskAreaSquareKilometers: 0.45 };

  it.each([
    ['a null AOI', null],
    ['an AOI with fewer than three vertices', areaFeature([[-122.3, 47.6], [-122.29, 47.61], [-122.3, 47.6]])],
    ['an AOI with zero width', areaFeature([[-122.3, 47.6], [-122.3, 47.61], [-122.3, 47.62], [-122.3, 47.6]])],
    ['an AOI with zero height', areaFeature([[-122.3, 47.6], [-122.29, 47.6], [-122.28, 47.6], [-122.3, 47.6]])]
  ])('gives no features and 0 tasks for %s', (_label, aoi) => {
    expect(buildProjectWizardTaskPreviewFeatureCollection(aoi, 0.45)).toEqual({ type: 'FeatureCollection', features: [] });
    expect(getProjectWizardTaskPreviewSummary(aoi, 0.45)).toEqual(empty);
  });
});

describe('createProjectWizardTaskAoiSignature', () => {
  const ring: Position[] = [[-122.3, 47.6], [-122.29, 47.6], [-122.29, 47.61], [-122.3, 47.6]];

  it('is identical for identical coordinates', () => {
    expect(createProjectWizardTaskAoiSignature(areaFeature(ring)))
      .toBe(createProjectWizardTaskAoiSignature(areaFeature(ring.map(position => [...position]))));
  });

  it('changes when any coordinate changes', () => {
    const signature = createProjectWizardTaskAoiSignature(areaFeature(ring));

    ring.forEach((_, index) => {
      const moved = ring.map((position, positionIndex) =>
        positionIndex === index ? [position[0]!, position[1]! + 0.0001] : position);

      expect(createProjectWizardTaskAoiSignature(areaFeature(moved))).not.toBe(signature);
    });
  });

  it('is \'\' for null', () => {
    expect(createProjectWizardTaskAoiSignature(null)).toBe('');
  });
});
