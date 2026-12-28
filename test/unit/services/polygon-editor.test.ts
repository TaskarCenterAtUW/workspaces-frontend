import { describe, expect, it } from 'vitest';

import {
  insertPolygonVertex,
  movePolygonVertex,
  polygonMidpoints,
  removePolygonVertex
} from '~/services/polygon-editor';

import type { ProjectWizardAreaFeature } from '~/types/project-wizard';

const square: ProjectWizardAreaFeature = {
  type: 'Feature',
  properties: {},
  geometry: {
    type: 'Polygon',
    coordinates: [[[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]]]
  }
};

describe('polygon editor', () => {
  it('provides one insertion midpoint for each side', () => {
    expect(polygonMidpoints(square)).toEqual([
      { coordinate: [2, 0], insertionIndex: 1 },
      { coordinate: [4, 2], insertionIndex: 2 },
      { coordinate: [2, 4], insertionIndex: 3 },
      { coordinate: [0, 2], insertionIndex: 4 }
    ]);
  });

  it('inserts, moves and removes vertices while keeping the ring closed', () => {
    const inserted = insertPolygonVertex(square, 1, [2, -1])!;
    expect(inserted.geometry.coordinates[0]).toEqual([[0, 0], [2, -1], [4, 0], [4, 4], [0, 4], [0, 0]]);

    const moved = movePolygonVertex(inserted, 0, [-1, -1])!;
    expect(moved.geometry.coordinates[0]![0]).toEqual([-1, -1]);
    expect(moved.geometry.coordinates[0]!.at(-1)).toEqual([-1, -1]);

    expect(removePolygonVertex(moved, 1)?.geometry.coordinates[0]).toHaveLength(5);
  });

  it('does not remove a triangle vertex or move a missing vertex', () => {
    const triangle: ProjectWizardAreaFeature = {
      type: 'Feature', properties: {},
      geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [0, 1], [0, 0]]] }
    };

    expect(removePolygonVertex(triangle, 0)).toBeNull();
    expect(movePolygonVertex(square, 99, [1, 1])).toBeNull();
  });

  it('does not shorten a polygon when an end corner overlaps the other end', () => {
    expect(movePolygonVertex(square, 3, [0, 0])).toBeNull();
    expect(movePolygonVertex(square, 0, [0, 4])).toBeNull();

    expect(movePolygonVertex(square, 3, [-1, 4])?.geometry.coordinates[0])
      .toEqual([[0, 0], [4, 0], [4, 4], [-1, 4], [0, 0]]);
  });
});
