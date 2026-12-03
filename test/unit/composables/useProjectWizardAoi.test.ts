// @vitest-environment nuxt

import { computed, nextTick, reactive, ref } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import type { Position } from 'geojson';
import type { ProjectWizardAreaStepDefinition, ProjectWizardStepId } from '~/types/project-wizard';

// The app's real clients open IndexedDB caches, which the test environment lacks.
vi.mock('~/services/index', () => ({}));

const { useProjectWizardAoi } = await import('~/composables/useProjectWizardAoi');
const { createDefaultProjectWizardDraft } = await import('~/services/project-wizard-definitions');

const SIZE_WARNING = 'Project area is higher than 5 squared kilometers.';
const IGNORED_WARNING = 'Only the largest polygon was used; 1 other polygon was ignored.';

function ring(lon: number, lat: number, size: number): Position[] {
  return [[lon, lat], [lon + size, lat], [lon + size, lat + size], [lon, lat + size], [lon, lat]];
}

function geoJsonFile(value: unknown, name = 'aoi.geojson') {
  return new File([JSON.stringify(value)], name, { type: 'application/geo+json' });
}

const twoPolygons = {
  type: 'MultiPolygon',
  coordinates: [[ring(-122.3, 47.6, 0.001)], [ring(-122.2, 47.6, 0.002)]]
};

function setup(thresholdSquareKilometers = 5) {
  const draft = reactive(createDefaultProjectWizardDraft());
  const currentStep = ref<ProjectWizardStepId>('area');
  const areaStep = computed(() => ({
    step: 'area',
    content: {
      uploadWarningThresholdSquareKilometers: thresholdSquareKilometers,
      uploadWarningText: SIZE_WARNING
    }
  }) as ProjectWizardAreaStepDefinition);

  return { currentStep, draft, aoi: useProjectWizardAoi({ areaStep, currentStep, draft }) };
}

describe('useProjectWizardAoi import warnings', () => {
  it('shows what an upload left out as a warning, not an error', async () => {
    const { aoi, draft } = setup();

    await aoi.importAreaOfInterest(geoJsonFile(twoPolygons));

    expect(draft.area.aoi?.geometry.coordinates).toEqual([ring(-122.2, 47.6, 0.002)]);
    expect(draft.area.importedFileName).toBe('aoi.geojson');
    expect(aoi.areaWarningMessage.value).toBe(IGNORED_WARNING);
    expect(aoi.areaImportError.value).toBe('');
  });

  it('puts the upload warning and the large-area warning on separate lines', async () => {
    const { aoi } = setup(0);

    await aoi.importAreaOfInterest(geoJsonFile(twoPolygons));

    expect(aoi.areaWarningMessage.value).toBe(`${IGNORED_WARNING}\n${SIZE_WARNING}`);
  });

  it('has no upload warning when the whole file was used', async () => {
    const { aoi } = setup();

    await aoi.importAreaOfInterest(geoJsonFile({ type: 'Polygon', coordinates: [ring(-122.3, 47.6, 0.001)] }));

    expect(aoi.areaWarningMessage.value).toBe('');
  });

  it('clears the upload warning when the area is reset, redrawn, edited or replaced', async () => {
    const { aoi } = setup();
    const imported = async () => {
      await aoi.importAreaOfInterest(geoJsonFile(twoPolygons));
      expect(aoi.areaWarningMessage.value).toBe(IGNORED_WARNING);
    };

    await imported();
    aoi.resetAreaOfInterest();
    expect(aoi.areaWarningMessage.value).toBe('');

    await imported();
    aoi.startAreaDrawMode();
    expect(aoi.areaWarningMessage.value).toBe('');

    await imported();
    aoi.updateAreaFeature({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring(-122.3, 47.6, 0.001)] }, properties: {} });
    expect(aoi.areaWarningMessage.value).toBe('');

    await imported();
    await aoi.importAreaOfInterest(geoJsonFile({ type: 'Point', coordinates: [-122.3, 47.6] }));
    expect(aoi.areaWarningMessage.value).toBe('');
    expect(aoi.areaImportError.value).toBe('Upload a valid JSON file containing polygon geometry.');
  });

  it('keeps the upload warning when the wizard moves to another step and back', async () => {
    const { aoi, currentStep } = setup();

    await aoi.importAreaOfInterest(geoJsonFile(twoPolygons));
    currentStep.value = 'settings';
    await nextTick();
    currentStep.value = 'area';
    await nextTick();

    expect(aoi.areaWarningMessage.value).toBe(IGNORED_WARNING);
  });
});
