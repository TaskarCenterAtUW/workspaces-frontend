import type { Position } from 'geojson';

import {
  buildProjectWizardAoiFeatureFromVertices,
  getProjectWizardAoiVertices
} from '~/services/project-wizard-aoi';

import type { ProjectWizardAreaFeature } from '~/types/project-wizard';

export interface PolygonMidpoint {
  coordinate: [number, number];
  insertionIndex: number;
}

/** Editable side midpoints shared by the project wizard and OSM-region map. */
export function polygonMidpoints(feature: ProjectWizardAreaFeature): PolygonMidpoint[] {
  const vertices = getProjectWizardAoiVertices(feature);

  return vertices.map((vertex, index) => {
    const next = vertices[(index + 1) % vertices.length]!;

    return {
      coordinate: [(vertex[0] + next[0]) / 2, (vertex[1] + next[1]) / 2],
      insertionIndex: index + 1
    };
  });
}

export function insertPolygonVertex(
  feature: ProjectWizardAreaFeature,
  insertionIndex: number,
  coordinate: Position
): ProjectWizardAreaFeature | null {
  const vertices = getProjectWizardAoiVertices(feature);

  vertices.splice(insertionIndex, 0, coordinate as [number, number]);
  return buildProjectWizardAoiFeatureFromVertices(vertices);
}

export function movePolygonVertex(
  feature: ProjectWizardAreaFeature,
  vertexIndex: number,
  coordinate: Position
): ProjectWizardAreaFeature | null {
  const vertices = getProjectWizardAoiVertices(feature);

  if (!vertices[vertexIndex]) {
    return null;
  }

  vertices.splice(vertexIndex, 1, coordinate as [number, number]);
  return buildProjectWizardAoiFeatureFromVertices(vertices);
}

export function removePolygonVertex(
  feature: ProjectWizardAreaFeature,
  vertexIndex: number
): ProjectWizardAreaFeature | null {
  const vertices = getProjectWizardAoiVertices(feature);

  if (vertices.length <= 3 || !vertices[vertexIndex]) {
    return null;
  }

  vertices.splice(vertexIndex, 1);
  return buildProjectWizardAoiFeatureFromVertices(vertices);
}
