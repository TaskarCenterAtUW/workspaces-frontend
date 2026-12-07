// Test outline → generated in test/unit/services/project-wizard-definitions.test.ts
// @test unit: PROJECT_WIZARD_STEPS lists details, area, settings, review in that order
// @test unit: getProjectWizardStepDefinition returns each step's definition with a non-empty title, and throws for an unknown step id
// @test unit: createDefaultProjectWizardDraft returns blank details, no AOI, empty instructions, review not required, a 2-hour lock timeout, no role assignments and an unacknowledged review
// @test unit: createDefaultProjectWizardDraft returns a fresh object each call, so mutating one draft doesn't affect the next
// @test unit: importing the module throws a descriptive error when the step config isn't an array, a step isn't an object or has an unknown id or a blank title, or the four steps (details, area, settings, review) don't each appear exactly once

import stepConfig from '~/data/project-wizard-step-config.json';

import type {
  ProjectWizardDraft,
  ProjectWizardStepDefinition,
  ProjectWizardStepId,
} from '~/types/project-wizard';

const VALID_STEP_IDS: readonly ProjectWizardStepId[] = ['details', 'area', 'settings', 'review'];

function parseStepDefinitions(steps: unknown): ProjectWizardStepDefinition[] {
  if (!Array.isArray(steps)) {
    throw new Error('project-wizard-step-config: "steps" must be an array.');
  }

  const seenStepIds = new Set<ProjectWizardStepId>();

  const definitions = steps.map((entry: unknown, index: number) => {
    if (entry === null || typeof entry !== 'object') {
      throw new Error(`project-wizard-step-config: step[${index}] must be an object.`);
    }

    const item = entry as Record<string, unknown>;

    if (!VALID_STEP_IDS.includes(item.step as ProjectWizardStepId)) {
      throw new Error(
        `project-wizard-step-config: step[${index}].step must be one of [${VALID_STEP_IDS.join(', ')}], got "${String(item.step)}".`,
      );
    }

    if (typeof item.title !== 'string' || item.title.trim() === '') {
      throw new Error(`project-wizard-step-config: step[${index}] (${String(item.step)}) must have a non-empty "title".`);
    }

    const stepId = item.step as ProjectWizardStepId;

    if (seenStepIds.has(stepId)) {
      throw new Error(`project-wizard-step-config: step[${index}] repeats "${stepId}"; each step must appear exactly once.`);
    }

    seenStepIds.add(stepId);

    return item as unknown as ProjectWizardStepDefinition;
  });

  const missingStepIds = VALID_STEP_IDS.filter(stepId => !seenStepIds.has(stepId));

  if (missingStepIds.length > 0) {
    throw new Error(
      `project-wizard-step-config: every step must appear exactly once; missing [${missingStepIds.join(', ')}].`
    );
  }

  return definitions;
}

const STEP_DEFINITIONS = parseStepDefinitions(stepConfig.steps);

export const PROJECT_WIZARD_STEPS: ProjectWizardStepId[] = STEP_DEFINITIONS.map(step => step.step);

export function getProjectWizardStepDefinition(stepId: ProjectWizardStepId): ProjectWizardStepDefinition {
  const stepDefinition = STEP_DEFINITIONS.find(step => step.step === stepId);

  if (!stepDefinition) {
    throw new Error(`Missing project wizard step definition for "${stepId}".`);
  }

  return stepDefinition;
}

export function createDefaultProjectWizardDraft(): ProjectWizardDraft {
  return {
    details: {
      name: '',
      description: '',
      imageryUrl: '',
    },
    area: {
      aoi: null,
      importedFileName: '',
    },
    settings: {
      instructions: '',
      reviewRequired: false,
      lockTimeoutHours: 2,
      roleAssignments: [],
    },
    review: {
      acknowledged: false,
    },
  };
}
