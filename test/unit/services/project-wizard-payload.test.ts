import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultProjectWizardDraft } from '~/services/project-wizard-definitions';
import {
  buildProjectWizardCreatePayload,
  parseProjectWizardCustomImagery
} from '~/services/project-wizard-payload';

import type { ProjectWizardAreaFeature, ProjectWizardDraft } from '~/types/project-wizard';

// DOMPurify doesn't work under happy-dom (it unwraps allowed tags and lets
// <script> through), so the shared sanitizer is stubbed. These tests check that
// the payload sends the instructions through it and uses what it returns.
const sanitizeRichTextHtml = vi.hoisted(() => vi.fn((html: string) => html));

vi.mock('~/util/rich-text', () => ({ sanitizeRichTextHtml }));

beforeEach(() => {
  sanitizeRichTextHtml.mockReset();
  sanitizeRichTextHtml.mockImplementation((html: string) => html);
});

const imagery = {
  id: 'example-source',
  name: 'Example Source',
  type: 'tms',
  url: 'https://tiles.example.com/{z}/{x}/{y}.png'
};

function areaFeature(): ProjectWizardAreaFeature {
  return {
    type: 'Feature',
    properties: { name: 'Downtown' },
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [-122.4, 47.5],
        [-122.2, 47.5],
        [-122.2, 47.7],
        [-122.4, 47.5]
      ]]
    }
  };
}

function draftWith(mutate: (draft: ProjectWizardDraft) => void = () => {}): ProjectWizardDraft {
  const draft = createDefaultProjectWizardDraft();
  draft.details.name = 'Example Project 1';
  draft.area.aoi = areaFeature();
  mutate(draft);
  return draft;
}

describe('parseProjectWizardCustomImagery', () => {
  it('returns null for blank input', () => {
    expect(parseProjectWizardCustomImagery('')).toBeNull();
    expect(parseProjectWizardCustomImagery('  \n\t ')).toBeNull();
  });

  it('returns a JSON object unchanged', () => {
    expect(parseProjectWizardCustomImagery(JSON.stringify(imagery))).toEqual(imagery);
    expect(parseProjectWizardCustomImagery(`\n  ${JSON.stringify(imagery, null, 2)}  \n`)).toEqual(imagery);
    expect(parseProjectWizardCustomImagery('{}')).toEqual({});
  });

  it('uses only the first object in an array', () => {
    expect(parseProjectWizardCustomImagery(JSON.stringify([imagery]))).toEqual(imagery);
    expect(parseProjectWizardCustomImagery(JSON.stringify([imagery, { ...imagery, id: 'second' }])))
      .toEqual(imagery);
  });

  it('throws "Custom imagery is not valid JSON." for malformed JSON', () => {
    for (const value of ['{', '{"id": "example-source",}', 'not json', '{\'id\': 1}']) {
      expect(() => parseProjectWizardCustomImagery(value)).toThrow(new Error('Custom imagery is not valid JSON.'));
    }
  });

  it('requires at least one JSON object', () => {
    for (const value of [
      '[]',
      '[null]',
      '[42]',
      'null',
      '42',
      '"text"',
      'true'
    ]) {
      expect(() => parseProjectWizardCustomImagery(value))
        .toThrow(new Error('Custom imagery must contain at least one JSON object.'));
    }
  });
});

describe('buildProjectWizardCreatePayload', () => {
  it('throws when the draft has no AOI', () => {
    expect(() => buildProjectWizardCreatePayload(draftWith((draft) => {
      draft.area.aoi = null;
    }))).toThrow('Area of interest is required before creating a project.');
  });

  it('builds the payload from the draft', () => {
    const draft = draftWith((draft) => {
      draft.details = {
        name: '  Example Project 1  ',
        description: '\n Map pedestrian infrastructure \n',
        imageryUrl: ` ${JSON.stringify(imagery)} `
      };
      draft.settings.instructions = '<p>Map every curb ramp.</p>';
      draft.settings.reviewRequired = true;
      draft.settings.lockTimeoutHours = 6;
    });

    expect(buildProjectWizardCreatePayload(draft)).toEqual({
      name: 'Example Project 1',
      description: 'Map pedestrian infrastructure',
      custom_imagery: imagery,
      instructions: '<p>Map every curb ramp.</p>',
      review_required: true,
      lock_timeout_hours: 6,
      aoi: areaFeature().geometry,
      role_assignments: []
    });
  });

  it('sends only the first entry from a custom imagery array', () => {
    const payload = buildProjectWizardCreatePayload(draftWith((draft) => {
      draft.details.imageryUrl = JSON.stringify([imagery, { ...imagery, id: 'second' }]);
    }));

    expect(payload.custom_imagery).toEqual(imagery);
  });

  it('sends the AOI\'s geometry rather than the Feature', () => {
    const draft = draftWith();
    const payload = buildProjectWizardCreatePayload(draft);

    expect(payload.aoi).toBe(draft.area.aoi!.geometry);
    expect(payload.aoi).not.toHaveProperty('properties');
  });

  it('sends a blank description and blank custom imagery as null', () => {
    const payload = buildProjectWizardCreatePayload(draftWith((draft) => {
      draft.details.description = '   ';
      draft.details.imageryUrl = ' \n ';
    }));

    expect(payload.description).toBeNull();
    expect(payload.custom_imagery).toBeNull();
  });

  it('passes review_required and lock_timeout_hours through', () => {
    const payload = buildProjectWizardCreatePayload(draftWith());

    expect(payload.review_required).toBe(false);
    expect(payload.lock_timeout_hours).toBe(2);
  });

  it('throws for malformed custom imagery', () => {
    expect(() => buildProjectWizardCreatePayload(draftWith((draft) => {
      draft.details.imageryUrl = '{"id": ';
    }))).toThrow('Custom imagery is not valid JSON.');
  });
});

describe('buildProjectWizardCreatePayload instructions', () => {
  function instructionsFor(instructions: string) {
    return buildProjectWizardCreatePayload(draftWith((draft) => {
      draft.settings.instructions = instructions;
    })).instructions;
  }

  it('sends the sanitized instructions HTML, not the HTML as written', () => {
    const written = '<p onclick="steal()">Map <strong>every</strong> ramp.</p><script>steal()</script>';
    sanitizeRichTextHtml.mockReturnValue('<p>Map <strong>every</strong> ramp.</p>');

    expect(instructionsFor(written)).toBe('<p>Map <strong>every</strong> ramp.</p>');
    expect(sanitizeRichTextHtml).toHaveBeenCalledWith(written);
  });

  it('trims the sanitized instructions', () => {
    sanitizeRichTextHtml.mockReturnValue('  \n<p>Map every curb ramp.</p>\n  ');

    expect(instructionsFor('  \n<p>Map every curb ramp.</p>\n  ')).toBe('<p>Map every curb ramp.</p>');
  });

  it('sends blank instructions as null, like a blank description', () => {
    expect(instructionsFor('')).toBeNull();
    expect(instructionsFor('   \n ')).toBeNull();
  });

  it('sends instructions that sanitize to nothing as null', () => {
    sanitizeRichTextHtml.mockReturnValue('');

    expect(instructionsFor('<script>steal()</script>')).toBeNull();
  });
});

describe('buildProjectWizardCreatePayload role assignments', () => {
  it('maps role assignments to { user_id, role } only, dropping displayName and email', () => {
    const payload = buildProjectWizardCreatePayload(draftWith((draft) => {
      draft.settings.roleAssignments = [
        { displayName: 'Ada Lovelace', email: 'ada@example.com', role: 'validator', userId: 'user-1' },
        { displayName: 'Grace Hopper', email: 'grace@example.com', role: 'contributor', userId: 'user-2' }
      ];
    }));

    expect(payload.role_assignments).toStrictEqual([
      { user_id: 'user-1', role: 'validator' },
      { user_id: 'user-2', role: 'contributor' }
    ]);
  });
});
