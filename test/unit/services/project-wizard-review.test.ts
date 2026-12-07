import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultProjectWizardDraft } from '~/services/project-wizard-definitions';
import { buildProjectWizardReviewSummary } from '~/services/project-wizard-review';
import { formatArea } from '~/util/area';

import type { ProjectWizardImageryValidation } from '~/services/project-wizard-review';

import type {
  ProjectWizardAreaFeature,
  ProjectWizardDraft,
  ProjectWizardWorkspaceUser
} from '~/types/project-wizard';

// DOMPurify doesn't work under happy-dom (it unwraps allowed tags and lets
// <script> through), so the shared sanitizer is stubbed. These tests check that
// the summary shows what it returns for the instructions.
const sanitizeRichTextHtml = vi.hoisted(() => vi.fn((html: string) => html));

vi.mock('~/util/rich-text', () => ({ sanitizeRichTextHtml }));

beforeEach(() => {
  sanitizeRichTextHtml.mockReset();
  sanitizeRichTextHtml.mockImplementation((html: string) => html);
});

const EARTH_RADIUS_METERS = 6_371_008.8;
// Custom imagery that passed validation, or that was never entered.
const VALIDATED: ProjectWizardImageryValidation = { error: null, pending: false };
const imagery = JSON.stringify({
  id: 'example-source',
  name: 'Example Source',
  type: 'tms',
  url: 'https://tiles.example.com/{z}/{x}/{y}.png'
});

// A 1 km × 1 km square centered on latitude 47.6°.
function squareKilometerAoi(): ProjectWizardAreaFeature {
  const centerLatitude = 47.6;
  const latitudeSpan = (1000 / EARTH_RADIUS_METERS) * (180 / Math.PI);
  const longitudeSpan = latitudeSpan / Math.cos((centerLatitude * Math.PI) / 180);
  const south = centerLatitude - latitudeSpan / 2;
  const north = centerLatitude + latitudeSpan / 2;
  const west = -122.3;
  const east = west + longitudeSpan;

  return {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'Polygon',
      coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]]
    }
  };
}

function draftWith(mutate: (draft: ProjectWizardDraft) => void = () => {}): ProjectWizardDraft {
  const draft = createDefaultProjectWizardDraft();
  mutate(draft);
  return draft;
}

function summaryOf(
  mutate: (draft: ProjectWizardDraft) => void,
  imageryValidation: ProjectWizardImageryValidation = VALIDATED
) {
  return buildProjectWizardReviewSummary(draftWith(mutate), [], imageryValidation);
}

describe('buildProjectWizardReviewSummary', () => {
  it('summarizes a blank draft', () => {
    expect(buildProjectWizardReviewSummary(createDefaultProjectWizardDraft(), [], VALIDATED)).toEqual({
      projectName: 'Not provided',
      projectDescription: 'Not provided',
      imageryWorking: false,
      imageryStatusLabel: 'Not provided',
      lockTimeoutLabel: '2 Hours',
      reviewRequiredLabel: 'No',
      selectedValidators: [],
      instructionsHtml: '',
      instructionsProvided: false,
      aoiAreaLabel: formatArea(0, 'square_kilometers')
    });
  });
});

describe('buildProjectWizardReviewSummary name and description', () => {
  it('trims the project name and description', () => {
    const summary = summaryOf((draft) => {
      draft.details.name = '  Example Project 1 ';
      draft.details.description = '\n Map pedestrian infrastructure \n';
    });

    expect(summary.projectName).toBe('Example Project 1');
    expect(summary.projectDescription).toBe('Map pedestrian infrastructure');
  });

  it('shows "Not provided" for a blank name or description', () => {
    const summary = summaryOf((draft) => {
      draft.details.name = '   ';
      draft.details.description = ' \n\t';
    });

    expect(summary.projectName).toBe('Not provided');
    expect(summary.projectDescription).toBe('Not provided');
  });
});

describe('buildProjectWizardReviewSummary imagery status', () => {
  it('shows "Not provided" for blank custom imagery', () => {
    for (const imageryUrl of ['', '  \n ']) {
      for (const imageryValidation of [VALIDATED, { error: null, pending: true }]) {
        const summary = summaryOf((draft) => {
          draft.details.imageryUrl = imageryUrl;
        }, imageryValidation);

        expect(summary.imageryStatusLabel).toBe('Not provided');
        expect(summary.imageryWorking).toBe(false);
      }
    }
  });

  it('shows "Checking…" while the custom imagery is still being validated', () => {
    const summary = summaryOf((draft) => {
      draft.details.imageryUrl = imagery;
    }, { error: null, pending: true });

    expect(summary.imageryStatusLabel).toBe('Checking…');
    expect(summary.imageryWorking).toBe(false);
  });

  it('shows "Working" for custom imagery that passed validation', () => {
    const summary = summaryOf((draft) => {
      draft.details.imageryUrl = imagery;
    }, VALIDATED);

    expect(summary.imageryStatusLabel).toBe('Working');
    expect(summary.imageryWorking).toBe(true);
  });

  it('shows "Not valid" for custom imagery that failed validation', () => {
    const errors = [
      'Custom imagery is not valid JSON.',
      'Custom imagery must be a single JSON object.',
      'Custom imagery JSON is not valid: data/0 must have required property \'url\''
    ];

    for (const error of errors) {
      const summary = summaryOf((draft) => {
        draft.details.imageryUrl = '{"id": "example-source"}';
      }, { error, pending: false });

      expect(summary.imageryStatusLabel).toBe('Not valid');
      expect(summary.imageryWorking).toBe(false);
    }
  });
});

describe('buildProjectWizardReviewSummary settings labels', () => {
  it('labels the lock timeout "1 Hour" for 1 and "<n> Hours" otherwise', () => {
    const lockTimeoutLabel = (lockTimeoutHours: number) => summaryOf((draft) => {
      draft.settings.lockTimeoutHours = lockTimeoutHours;
    }).lockTimeoutLabel;

    expect(lockTimeoutLabel(1)).toBe('1 Hour');
    expect(lockTimeoutLabel(2)).toBe('2 Hours');
    expect(lockTimeoutLabel(24)).toBe('24 Hours');
  });

  it('labels review required "Yes" or "No"', () => {
    expect(summaryOf((draft) => {
      draft.settings.reviewRequired = true;
    }).reviewRequiredLabel).toBe('Yes');
    expect(summaryOf((draft) => {
      draft.settings.reviewRequired = false;
    }).reviewRequiredLabel).toBe('No');
  });
});

describe('buildProjectWizardReviewSummary instructions', () => {
  it('shows the sanitized instructions HTML, not the HTML as written', () => {
    const written = '<p onclick="steal()">Map <em>every</em> ramp.</p><script>steal()</script>';
    sanitizeRichTextHtml.mockReturnValue('<p>Map <em>every</em> ramp.</p>');

    const summary = summaryOf((draft) => {
      draft.settings.instructions = written;
    });

    expect(sanitizeRichTextHtml).toHaveBeenCalledWith(written);
    expect(summary.instructionsHtml).toBe('<p>Map <em>every</em> ramp.</p>');
    expect(summary.instructionsProvided).toBe(true);
  });

  it('reports blank instructions as not provided', () => {
    for (const instructions of ['', '   \n ']) {
      const summary = summaryOf((draft) => {
        draft.settings.instructions = instructions;
      });

      expect(summary.instructionsProvided).toBe(false);
    }
  });

  it('reports instructions that sanitize to nothing as not provided', () => {
    sanitizeRichTextHtml.mockReturnValue('');

    const summary = summaryOf((draft) => {
      draft.settings.instructions = '<script>steal()</script>';
    });

    expect(summary.instructionsHtml).toBe('');
    expect(summary.instructionsProvided).toBe(false);
  });
});

describe('buildProjectWizardReviewSummary area of interest', () => {
  it('labels the AOI\'s area in km² by default', () => {
    const draft = draftWith((draft) => {
      draft.area.aoi = squareKilometerAoi();
    });

    const summary = buildProjectWizardReviewSummary(draft, [], VALIDATED);

    expect(summary.aoiAreaLabel).toBe(formatArea(1, 'square_kilometers'));
    expect(summary.aoiAreaLabel).toMatch(/ km²$/);
  });

  it('labels the AOI\'s area in mi² on request', () => {
    const draft = draftWith((draft) => {
      draft.area.aoi = squareKilometerAoi();
    });

    const summary = buildProjectWizardReviewSummary(draft, [], VALIDATED, 'square_miles');

    expect(summary.aoiAreaLabel).toBe(formatArea(1, 'square_miles'));
    expect(summary.aoiAreaLabel).toMatch(/ mi²$/);
  });

  it('labels the area zero when there is no AOI', () => {
    const draft = createDefaultProjectWizardDraft();

    expect(buildProjectWizardReviewSummary(draft, [], VALIDATED).aoiAreaLabel).toBe(formatArea(0, 'square_kilometers'));
    expect(buildProjectWizardReviewSummary(draft, [], VALIDATED, 'square_miles').aoiAreaLabel)
      .toBe(formatArea(0, 'square_miles'));
  });
});

describe('buildProjectWizardReviewSummary validators and tasks', () => {
  it('passes selectedValidators through unchanged', () => {
    const validators = [
      { authUid: 'user-1', displayName: 'Ada Lovelace', email: 'ada@example.com', role: 'validator' },
      { authUid: 'user-2', displayName: 'Grace Hopper', email: 'grace@example.com', role: 'lead' }
    ] as ProjectWizardWorkspaceUser[];
    const snapshot = structuredClone(validators);

    const summary = buildProjectWizardReviewSummary(createDefaultProjectWizardDraft(), validators, VALIDATED);

    expect(summary.selectedValidators).toBe(validators);
    expect(summary.selectedValidators).toEqual(snapshot);
  });

  it('has no number of tasks, since tasks are generated later on the project\'s Tasks tab', () => {
    const summary = buildProjectWizardReviewSummary(createDefaultProjectWizardDraft(), [], VALIDATED);

    expect(summary).not.toHaveProperty('numberOfTasksLabel');
    expect(Object.keys(summary).some(key => /task/i.test(key))).toBe(false);
  });
});
