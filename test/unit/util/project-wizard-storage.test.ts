import { describe, expect, it } from 'vitest';
import { createDefaultProjectWizardDraft } from '~/services/project-wizard-definitions';
import {
  getLegacyProjectWizardStorageKey,
  getProjectWizardStorageKey,
  isValidProjectWizardStoredState
} from '~/util/project-wizard-storage';

import type {
  ProjectWizardAreaFeature,
  ProjectWizardStepId,
  ProjectWizardStoredState
} from '~/types/project-wizard';

const STEPS: ProjectWizardStepId[] = ['details', 'area', 'settings', 'review'];

function areaFeature(): ProjectWizardAreaFeature {
  return {
    type: 'Feature',
    properties: {},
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

function storedState(overrides: Partial<ProjectWizardStoredState> = {}): ProjectWizardStoredState {
  return {
    createdProject: null,
    currentStep: 'details',
    draft: createDefaultProjectWizardDraft(),
    ...overrides
  };
}

// A state with every draft field filled in, as the wizard saves it part way through.
function filledState(): ProjectWizardStoredState {
  const state = storedState({ currentStep: 'review' });

  state.draft.details = {
    name: 'Example Project 1',
    description: 'Map pedestrian infrastructure',
    imageryUrl: '{"id":"example-source"}'
  };
  state.draft.area = { aoi: areaFeature(), importedFileName: 'aoi.json' };
  state.draft.settings = {
    instructions: '<p>Map every curb ramp.</p>',
    reviewRequired: true,
    lockTimeoutHours: 4,
    roleAssignments: [
      { displayName: 'Ada Lovelace', email: 'ada@example.com', role: 'validator', userId: 'user-1' },
      { displayName: 'Grace Hopper', email: 'grace@example.com', role: 'contributor', userId: 'user-2' },
      { displayName: 'Alan Turing', email: 'alan@example.com', role: 'lead', userId: 'user-3' }
    ]
  };
  state.draft.review = { acknowledged: true };

  return state;
}

// Builds a state, then lets the test break one part of it. The validator reads
// JSON from localStorage, so the tested value is whatever the test leaves behind.
function stateWith(mutate: (state: any) => void): unknown {
  const state: any = structuredClone(filledState());
  mutate(state);
  return state;
}

function withAoi(aoi: unknown): unknown {
  return stateWith((state) => {
    state.draft.area.aoi = aoi;
  });
}

function withAoiGeometry(geometry: unknown): unknown {
  return withAoi({ type: 'Feature', properties: {}, geometry });
}

function withRing(ring: unknown): unknown {
  return withAoiGeometry({ type: 'Polygon', coordinates: [ring] });
}

describe('isValidProjectWizardStoredState accepts saved states', () => {
  it('accepts a default draft at every wizard step', () => {
    for (const currentStep of STEPS) {
      expect(isValidProjectWizardStoredState(storedState({ currentStep }))).toBe(true);
    }
  });

  it('accepts a valid draft checkpoint as createdProject', () => {
    for (const currentStep of STEPS) {
      const state = storedState({
        currentStep,
        createdProject: { projectId: '18', projectName: 'Example Project 1', status: 'draft' }
      });

      expect(isValidProjectWizardStoredState(state)).toBe(true);
    }
  });

  it('accepts a createdProject in any project status the API returns', () => {
    for (const status of ['draft', 'open', 'done'] as const) {
      const state = storedState({
        createdProject: { projectId: '18', projectName: 'Example Project 1', status }
      });

      expect(isValidProjectWizardStoredState(state)).toBe(true);
    }
  });

  it('accepts a filled-in draft after a trip through JSON, as it comes back from localStorage', () => {
    expect(isValidProjectWizardStoredState(JSON.parse(JSON.stringify(filledState())))).toBe(true);
  });
});

describe('isValidProjectWizardStoredState rejects malformed states', () => {
  it('rejects non-objects', () => {
    for (const value of [null, undefined, 'details', 42, true, [], [storedState()]]) {
      expect(isValidProjectWizardStoredState(value)).toBe(false);
    }
  });

  it('rejects an unknown or missing currentStep', () => {
    for (const currentStep of ['tasks', 'Details', '', 0, undefined, null]) {
      expect(isValidProjectWizardStoredState(stateWith((state) => {
        state.currentStep = currentStep;
      }))).toBe(false);
    }
  });

  it('rejects a createdProject with a blank projectId or projectName', () => {
    const checkpoints = [
      { projectId: '', projectName: 'Example Project 1', status: 'draft' },
      { projectId: '   ', projectName: 'Example Project 1', status: 'draft' },
      { projectId: '18', projectName: '', status: 'draft' },
      { projectId: '18', projectName: ' \n ', status: 'draft' },
      { projectId: 18, projectName: 'Example Project 1', status: 'draft' },
      { projectName: 'Example Project 1', status: 'draft' },
      { projectId: '18', status: 'draft' }
    ];

    for (const createdProject of checkpoints) {
      expect(isValidProjectWizardStoredState(stateWith((state) => {
        state.createdProject = createdProject;
      }))).toBe(false);
    }
  });

  it('rejects a createdProject with a status the API doesn\'t return', () => {
    for (const status of ['Draft', 'active', '', undefined, null]) {
      expect(isValidProjectWizardStoredState(stateWith((state) => {
        state.createdProject = { projectId: '18', projectName: 'Example Project 1', status };
      }))).toBe(false);
    }
  });

  it('rejects a createdProject that is neither null nor a checkpoint', () => {
    for (const createdProject of [undefined, '18', [], true]) {
      expect(isValidProjectWizardStoredState(stateWith((state) => {
        state.createdProject = createdProject;
      }))).toBe(false);
    }
  });
});

describe('isValidProjectWizardStoredState rejects malformed drafts', () => {
  it('rejects a missing or non-object draft', () => {
    for (const draft of [undefined, null, 'draft', []]) {
      expect(isValidProjectWizardStoredState(stateWith((state) => {
        state.draft = draft;
      }))).toBe(false);
    }
  });

  it('rejects a draft missing a section', () => {
    for (const section of ['details', 'area', 'settings', 'review']) {
      expect(isValidProjectWizardStoredState(stateWith((state) => {
        Reflect.deleteProperty(state.draft, section);
      }))).toBe(false);
      expect(isValidProjectWizardStoredState(stateWith((state) => {
        state.draft[section] = null;
      }))).toBe(false);
    }
  });

  it('rejects wrong-typed details fields', () => {
    for (const field of ['name', 'description', 'imageryUrl']) {
      for (const value of [null, undefined, 42, ['text']]) {
        expect(isValidProjectWizardStoredState(stateWith((state) => {
          state.draft.details[field] = value;
        }))).toBe(false);
      }
    }
  });

  it('rejects wrong-typed area fields', () => {
    for (const value of [null, undefined, 42]) {
      expect(isValidProjectWizardStoredState(stateWith((state) => {
        state.draft.area.importedFileName = value;
      }))).toBe(false);
    }

    expect(isValidProjectWizardStoredState(stateWith((state) => {
      delete state.draft.area.aoi;
    }))).toBe(false);
  });

  it('rejects wrong-typed settings fields', () => {
    const breakages: Array<(settings: any) => void> = [
      (settings) => { settings.instructions = null; },
      (settings) => { settings.instructions = 42; },
      (settings) => { settings.reviewRequired = 'yes'; },
      (settings) => { settings.reviewRequired = undefined; },
      (settings) => { settings.lockTimeoutHours = '2'; },
      (settings) => { settings.lockTimeoutHours = null; },
      (settings) => { settings.roleAssignments = null; },
      (settings) => { settings.roleAssignments = { 0: settings.roleAssignments[0] }; }
    ];

    for (const breakSettings of breakages) {
      expect(isValidProjectWizardStoredState(stateWith(state => breakSettings(state.draft.settings)))).toBe(false);
    }
  });

  it('rejects wrong-typed review fields', () => {
    for (const acknowledged of ['true', 1, null, undefined]) {
      expect(isValidProjectWizardStoredState(stateWith((state) => {
        state.draft.review.acknowledged = acknowledged;
      }))).toBe(false);
    }
  });
});

describe('isValidProjectWizardStoredState AOI', () => {
  it('accepts a Polygon Feature with numeric positions and object or null properties', () => {
    expect(isValidProjectWizardStoredState(withAoi(areaFeature()))).toBe(true);
    expect(isValidProjectWizardStoredState(withAoi({ ...areaFeature(), properties: { name: 'Downtown' } })))
      .toBe(true);
    expect(isValidProjectWizardStoredState(withAoi({ ...areaFeature(), properties: null }))).toBe(true);
  });

  it('accepts no AOI yet', () => {
    expect(isValidProjectWizardStoredState(withAoi(null))).toBe(true);
  });

  it('accepts positions with an altitude', () => {
    expect(isValidProjectWizardStoredState(withRing([
      [-122.4, 47.5, 10],
      [-122.2, 47.5, 12],
      [-122.2, 47.7, 11],
      [-122.4, 47.5, 10]
    ]))).toBe(true);
  });

  it('rejects other geometry types', () => {
    const geometries = [
      { type: 'MultiPolygon', coordinates: [areaFeature().geometry.coordinates] },
      { type: 'LineString', coordinates: [[-122.4, 47.5], [-122.2, 47.7]] },
      { type: 'Point', coordinates: [-122.4, 47.5] },
      null
    ];

    for (const geometry of geometries) {
      expect(isValidProjectWizardStoredState(withAoiGeometry(geometry))).toBe(false);
    }
  });

  it('rejects an AOI that isn\'t a Feature', () => {
    expect(isValidProjectWizardStoredState(withAoi(areaFeature().geometry))).toBe(false);
    expect(isValidProjectWizardStoredState(withAoi({ ...areaFeature(), type: 'FeatureCollection' }))).toBe(false);
    expect(isValidProjectWizardStoredState(withAoi('aoi.json'))).toBe(false);
  });

  it('rejects properties that are neither an object nor null', () => {
    for (const properties of [undefined, 'Downtown', ['Downtown']]) {
      expect(isValidProjectWizardStoredState(withAoi({ ...areaFeature(), properties }))).toBe(false);
    }
  });

  it('rejects non-numeric coordinates', () => {
    const rings = [
      [['-122.4', '47.5'], [-122.2, 47.5], [-122.2, 47.7], ['-122.4', '47.5']],
      [[-122.4, null], [-122.2, 47.5], [-122.2, 47.7], [-122.4, null]],
      [[-122.4, Number.NaN], [-122.2, 47.5], [-122.2, 47.7], [-122.4, Number.NaN]],
      [[-122.4, Number.POSITIVE_INFINITY], [-122.2, 47.5], [-122.2, 47.7], [-122.4, Number.POSITIVE_INFINITY]],
      [[-122.4], [-122.2, 47.5], [-122.2, 47.7], [-122.4]],
      [-122.4, 47.5, -122.2, 47.5]
    ];

    for (const ring of rings) {
      expect(isValidProjectWizardStoredState(withRing(ring))).toBe(false);
    }

    expect(isValidProjectWizardStoredState(withAoiGeometry({ type: 'Polygon', coordinates: 'none' }))).toBe(false);
  });

  it('rejects a polygon without a ring', () => {
    expect(isValidProjectWizardStoredState(withAoiGeometry({ type: 'Polygon', coordinates: [] }))).toBe(false);
  });

  it('rejects a ring that isn\'t closed', () => {
    expect(isValidProjectWizardStoredState(withRing([
      [-122.4, 47.5],
      [-122.2, 47.5],
      [-122.2, 47.7],
      [-122.4, 47.7]
    ]))).toBe(false);
  });

  it('rejects a ring with fewer than 4 positions, closed or not', () => {
    const rings = [
      [],
      [[-122.4, 47.5]],
      [[-122.4, 47.5], [-122.4, 47.5]],
      [[-122.4, 47.5], [-122.2, 47.5], [-122.4, 47.5]],
      [[-122.4, 47.5], [-122.2, 47.5], [-122.2, 47.7]]
    ];

    for (const ring of rings) {
      expect(isValidProjectWizardStoredState(withRing(ring))).toBe(false);
    }
  });

  it('applies the ring rules to a hole as well as the outer ring', () => {
    const outerRing = areaFeature().geometry.coordinates[0];
    const closedHole = [[-122.35, 47.55], [-122.3, 47.55], [-122.3, 47.6], [-122.35, 47.55]];
    const unclosedHole = closedHole.slice(0, 3);

    expect(isValidProjectWizardStoredState(withAoiGeometry({ type: 'Polygon', coordinates: [outerRing, closedHole] })))
      .toBe(true);
    expect(isValidProjectWizardStoredState(withAoiGeometry({ type: 'Polygon', coordinates: [outerRing, unclosedHole] })))
      .toBe(false);
  });
});

describe('isValidProjectWizardStoredState settings values', () => {
  it('accepts a positive lock timeout, whole or fractional', () => {
    for (const lockTimeoutHours of [0.5, 1, 2, 24]) {
      expect(isValidProjectWizardStoredState(stateWith((state) => {
        state.draft.settings.lockTimeoutHours = lockTimeoutHours;
      }))).toBe(true);
    }
  });

  it('rejects a zero, negative or non-finite lock timeout', () => {
    for (const lockTimeoutHours of [0, -0, -1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(isValidProjectWizardStoredState(stateWith((state) => {
        state.draft.settings.lockTimeoutHours = lockTimeoutHours;
      }))).toBe(false);
    }
  });

  it('accepts role assignments for leads, validators and contributors', () => {
    expect(isValidProjectWizardStoredState(filledState())).toBe(true);
  });

  it('rejects a role assignment with a role outside lead/validator/contributor', () => {
    for (const role of ['poc', 'admin', 'Lead', '', undefined]) {
      expect(isValidProjectWizardStoredState(stateWith((state) => {
        state.draft.settings.roleAssignments[0].role = role;
      }))).toBe(false);
    }
  });

  it('rejects a role assignment missing its userId, email or displayName', () => {
    for (const field of ['userId', 'email', 'displayName']) {
      expect(isValidProjectWizardStoredState(stateWith((state) => {
        Reflect.deleteProperty(state.draft.settings.roleAssignments[1], field);
      }))).toBe(false);
      expect(isValidProjectWizardStoredState(stateWith((state) => {
        state.draft.settings.roleAssignments[1][field] = 42;
      }))).toBe(false);
    }
  });

  it('rejects a role assignment that isn\'t an object', () => {
    for (const assignment of [null, 'user-1', ['user-1', 'validator']]) {
      expect(isValidProjectWizardStoredState(stateWith((state) => {
        state.draft.settings.roleAssignments.push(assignment);
      }))).toBe(false);
    }
  });
});

// @test unit: a user's saved progress for a workspace is kept under "project-wizard:<userId>:<workspaceId>", apart from other users' and other workspaces'; drafts saved before that used the workspace-only key "project-wizard:<workspaceId>"
describe('project wizard storage keys', () => {
  it('keeps each user\'s progress for each workspace under its own key', () => {
    const userId = '0b5b3c56-4f1c-4a8e-9d2f-1c2d3e4f5a6b';

    expect(getProjectWizardStorageKey(userId, 12)).toBe(`project-wizard:${userId}:12`);
    expect(getProjectWizardStorageKey('another-user', 12)).not.toBe(getProjectWizardStorageKey(userId, 12));
    expect(getProjectWizardStorageKey(userId, 13)).not.toBe(getProjectWizardStorageKey(userId, 12));
  });

  it('names the workspace-only key drafts were saved under before', () => {
    expect(getLegacyProjectWizardStorageKey(12)).toBe('project-wizard:12');
    expect(getLegacyProjectWizardStorageKey(12)).not.toBe(getProjectWizardStorageKey('user-1', 12));
  });
});
