import type { Position } from 'geojson';
import type { CircleLayerSpecification, FillLayerSpecification, LineLayerSpecification } from 'maplibre-gl';

import {
  buildProjectWizardAoiFeatureFromVertices,
  getProjectWizardAoiVertices
} from '~/services/project-wizard-aoi';

import type { ProjectWizardAreaFeature } from '~/types/project-wizard';

type FillPaint = NonNullable<FillLayerSpecification['paint']>;
type LinePaint = NonNullable<LineLayerSpecification['paint']>;
type CirclePaint = NonNullable<CircleLayerSpecification['paint']>;

export const POLYGON_EDITOR_PAINT: {
  areaFill: FillPaint;
  areaLine: LinePaint;
  draftFill: FillPaint;
  draftLine: LinePaint;
  guideLine: LinePaint;
  draftCorner: CirclePaint;
  corner: CirclePaint;
  midpoint: CirclePaint;
} = {
  areaFill: { 'fill-color': '#e8c77a', 'fill-opacity': 0.18 },
  areaLine: { 'line-color': '#cf9830', 'line-width': 3.5, 'line-dasharray': [2, 1.6] },
  draftFill: { 'fill-color': '#e8c77a', 'fill-opacity': 0.14 },
  draftLine: { 'line-color': '#cf9830', 'line-width': 3.5, 'line-dasharray': [2, 1.6] },
  guideLine: { 'line-color': '#d9a43d', 'line-width': 2.5, 'line-dasharray': [2, 2] },
  draftCorner: { 'circle-radius': 5.5, 'circle-color': '#f4c765', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 },
  corner: { 'circle-radius': 6.5, 'circle-color': '#f4c765', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 },
  midpoint: {
    'circle-radius': 4,
    'circle-color': '#cf9830',
    'circle-opacity': 0.5,
    'circle-stroke-color': '#ffffff',
    'circle-stroke-width': 1.5
  }
};

export interface PolygonMidpoint {
  coordinate: [number, number];
  insertionIndex: number;
}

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
  const moved = buildProjectWizardAoiFeatureFromVertices(vertices);

  return moved && getProjectWizardAoiVertices(moved).length === vertices.length
    ? moved
    : null;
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
