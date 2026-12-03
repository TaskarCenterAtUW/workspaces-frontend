import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PROJECT_WIZARD_STEPS,
  createDefaultProjectWizardDraft,
  getProjectWizardStepDefinition
} from '~/services/project-wizard-definitions';

import type { ProjectWizardStepId } from '~/types/project-wizard';

const STEP_CONFIG = '~/data/project-wizard-step-config.json';

describe('PROJECT_WIZARD_STEPS', () => {
  it('lists details, area, settings, review in that order', () => {
    expect(PROJECT_WIZARD_STEPS).toEqual(['details', 'area', 'settings', 'review']);
  });
});

describe('getProjectWizardStepDefinition', () => {
  it('returns each step\'s definition with a non-empty title', () => {
    for (const stepId of ['details', 'area', 'settings', 'review'] as const) {
      const definition = getProjectWizardStepDefinition(stepId);

      expect(definition.step).toBe(stepId);
      expect(definition.title.trim()).not.toBe('');
    }
  });

  it('throws for an unknown step id', () => {
    expect(() => getProjectWizardStepDefinition('tasks' as ProjectWizardStepId))
      .toThrow('Missing project wizard step definition for "tasks".');
  });
});

describe('createDefaultProjectWizardDraft', () => {
  it('returns a blank draft: no AOI, no instructions, no review, a 2-hour lock and no role assignments', () => {
    expect(createDefaultProjectWizardDraft()).toEqual({
      details: {
        name: '',
        description: '',
        imageryUrl: ''
      },
      area: {
        aoi: null,
        importedFileName: ''
      },
      settings: {
        instructions: '',
        reviewRequired: false,
        lockTimeoutHours: 2,
        roleAssignments: []
      },
      review: {
        acknowledged: false
      }
    });
  });

  it('returns a fresh object each call, so mutating one draft doesn\'t affect the next', () => {
    const first = createDefaultProjectWizardDraft();

    first.details.name = 'Example Project 1';
    first.area.importedFileName = 'aoi.json';
    first.settings.lockTimeoutHours = 8;
    first.settings.roleAssignments.push({
      displayName: 'Ada Lovelace',
      email: 'ada@example.com',
      role: 'validator',
      userId: 'user-1'
    });
    first.review.acknowledged = true;

    const second = createDefaultProjectWizardDraft();

    expect(second.details.name).toBe('');
    expect(second.area.importedFileName).toBe('');
    expect(second.settings.lockTimeoutHours).toBe(2);
    expect(second.settings.roleAssignments).toEqual([]);
    expect(second.review.acknowledged).toBe(false);
    expect(second.settings.roleAssignments).not.toBe(first.settings.roleAssignments);
  });
});

describe('step config check at module load', () => {
  const validSteps = [
    { step: 'details', title: 'Project Details' },
    { step: 'area', title: 'Area Of Interest' },
    { step: 'settings', title: 'Settings' },
    { step: 'review', title: 'Review' }
  ];

  // Re-imports the module against a different step config.
  async function importWithSteps(steps: unknown) {
    vi.resetModules();
    vi.doMock(STEP_CONFIG, () => ({ default: { steps } }));
    return await import('~/services/project-wizard-definitions');
  }

  afterEach(() => {
    vi.doUnmock(STEP_CONFIG);
    vi.resetModules();
  });

  it('loads a config with each of the four steps once', async () => {
    const definitions = await importWithSteps(validSteps);

    expect(definitions.PROJECT_WIZARD_STEPS).toEqual(['details', 'area', 'settings', 'review']);
  });

  it('throws when the steps aren\'t an array', async () => {
    for (const steps of [undefined, null, {}, 'details']) {
      await expect(importWithSteps(steps)).rejects.toThrow('project-wizard-step-config: "steps" must be an array.');
    }
  });

  it('throws when a step isn\'t an object', async () => {
    await expect(importWithSteps([validSteps[0], 'area'])).rejects
      .toThrow('project-wizard-step-config: step[1] must be an object.');
    await expect(importWithSteps([null])).rejects
      .toThrow('project-wizard-step-config: step[0] must be an object.');
  });

  it('throws when a step has an unknown id', async () => {
    await expect(importWithSteps([...validSteps, { step: 'tasks', title: 'Tasks' }])).rejects
      .toThrow('project-wizard-step-config: step[4].step must be one of [details, area, settings, review], got "tasks".');
    await expect(importWithSteps([{ title: 'Project Details' }])).rejects
      .toThrow('project-wizard-step-config: step[0].step must be one of [details, area, settings, review], got "undefined".');
  });

  it('throws when a step has a blank or missing title', async () => {
    for (const title of ['', '   ', undefined, 42]) {
      const steps = validSteps.map(step => (step.step === 'settings' ? { step: 'settings', title } : step));

      await expect(importWithSteps(steps)).rejects
        .toThrow('project-wizard-step-config: step[2] (settings) must have a non-empty "title".');
    }
  });

  it('throws when a step appears more than once', async () => {
    const error = await importWithSteps([...validSteps, { step: 'area', title: 'Area again' }]).catch(e => e);

    expect(error).toBeInstanceOf(Error);
    expect(error.message).toMatch(/^project-wizard-step-config: /);
    expect(error.message).toContain('"area"');
  });

  it('throws when a step is missing', async () => {
    const error = await importWithSteps(validSteps.filter(step => step.step !== 'review')).catch(e => e);

    expect(error).toBeInstanceOf(Error);
    expect(error.message).toMatch(/^project-wizard-step-config: /);
    expect(error.message).toContain('review');
  });

  it('throws for an empty step list', async () => {
    const error = await importWithSteps([]).catch(e => e);

    expect(error).toBeInstanceOf(Error);
    expect(error.message).toMatch(/^project-wizard-step-config: .*details, area, settings, review/);
  });
});
