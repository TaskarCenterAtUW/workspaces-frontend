// Test outline → generated in test/unit/composables/useProjectWizard.test.ts
// @test unit: starts on the details step (currentStepIndex 0, isFirstStep, not isLastStep) with a draft equal to createDefaultProjectWizardDraft(), no createdProject or stepData, steps details, area, settings, review, and loading and creating inactive
// @test unit: loadStep sets stepData to the definition of the given step, or of the current step when none is given; an unknown step rejects with 'Missing project wizard step definition for "<step>".'; loading is inactive afterwards either way
// @test unit: goNext moves to the next step and loads its definition, doing nothing on review (isLastStep); goPrevious moves back one, doing nothing on details; goToStep jumps to any step and loads it
// @test unit: createProject calls projectWizardClient.createProject(workspaceId, a plain deep copy of the draft that later edits don't change), keeps creating.active true until it settles, resolves with the result, and sets createdProject to { projectId, projectName: the trimmed draft name, status: the result's status }
// @test unit: once a project is created, or a saved created project is hydrated, goToStep, goNext and goPrevious leave the step unchanged
// @test unit: when the client rejects, createProject rejects with that error, and when it resolves with nothing, with "Project creation did not return a result."; either way createdProject stays null and creating ends
// @test unit: 300 ms after the last change to the step, any draft field or the created project, { createdProject, currentStep, draft } is saved as JSON to localStorage under the signed-in user's key for the workspace, "project-wizard:<userId>:<workspaceId>", quicker changes making one write; a state equal to the untouched default removes the key instead, and a setItem that throws (e.g. storage full) is swallowed while later changes still save
// @test unit: the draft still saves, and createProject still sends it, after a caller stores values read from the reactive draft back into it (as the Settings step does when validators load: roleAssignments = roleAssignments.map(...)), with no DataCloneError
// @test unit: hydrateDraft restores the saved step, draft and created project of this user for this workspace, ignoring other users' and other workspaces' saved states; with nothing saved the defaults stay
// @test unit: hydrateDraft deletes a saved value that isn't JSON or isn't a valid wizard state (e.g. a step that no longer exists, like "tasks") and keeps the defaults
// @test unit: a draft saved under the old workspace-only key, "project-wizard:<workspaceId>", has no known author: hydrateDraft restores it to no one and deletes it
// @test unit: with no signed-in user id, nothing is saved or restored
// @test unit: clearPersistedState removes this user's saved state for the workspace at once and leaves the draft in memory as it is, and a save still pending from an earlier change doesn't write it back; unmounting the wizard also cancels a pending save

import { LoadingContext } from '~/services/loading';
import { projectWizardClient } from '~/services/index';
import {
  PROJECT_WIZARD_STEPS,
  createDefaultProjectWizardDraft,
  getProjectWizardStepDefinition,
} from '~/services/project-wizard-definitions';
import {
  getLegacyProjectWizardStorageKey,
  getProjectWizardStorageKey,
  isValidProjectWizardStoredState,
} from '~/util/project-wizard-storage';

import type {
  ProjectWizardCreatedProjectCheckpoint,
  ProjectWizardDraft,
  ProjectWizardStepDefinition,
  ProjectWizardStepId,
  ProjectWizardStoredState,
} from '~/types/project-wizard';
import type { WorkspaceId } from '~/types/workspaces';

function readStoredState(storageKey: string): ProjectWizardStoredState | null {
  if (!import.meta.client) {
    return null;
  }

  const serializedState = localStorage.getItem(storageKey);
  if (!serializedState) {
    return null;
  }

  try {
    const parsed: unknown = JSON.parse(serializedState);
    if (!isValidProjectWizardStoredState(parsed)) {
      localStorage.removeItem(storageKey);
      return null;
    }
    return parsed;
  }
  catch {
    localStorage.removeItem(storageKey);
    return null;
  }
}

function writeStoredState(storageKey: string, state: ProjectWizardStoredState) {
  if (!import.meta.client) {
    return;
  }

  localStorage.setItem(storageKey, JSON.stringify(state));
}

function clearStoredState(storageKey: string) {
  if (!import.meta.client) {
    return;
  }

  localStorage.removeItem(storageKey);
}

/**
 * A plain deep copy, as JSON stores it. Unlike structuredClone(toRaw(...)), it also copies the
 * Vue proxies a caller can leave nested in the draft by storing values read from it back into it.
 */
function copyAsJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

function serializeStoredState(state: ProjectWizardStoredState) {
  return JSON.stringify(state);
}

function shouldPersistState(state: ProjectWizardStoredState) {
  const defaultState: ProjectWizardStoredState = {
    createdProject: null,
    currentStep: 'details',
    draft: createDefaultProjectWizardDraft(),
  };

  return serializeStoredState(state) !== serializeStoredState(defaultState);
}

export function useProjectWizard(workspaceId: WorkspaceId, userId: string | null) {
  // Saved progress is private to its author: without a signed-in user, nothing is saved or restored.
  const storageKey = userId ? getProjectWizardStorageKey(userId, workspaceId) : null;
  const loading = reactive(new LoadingContext());
  const creating = reactive(new LoadingContext());
  const currentStep = ref<ProjectWizardStepId>('details');
  const draft = reactive<ProjectWizardDraft>(createDefaultProjectWizardDraft());
  const createdProject = ref<ProjectWizardCreatedProjectCheckpoint | null>(null);
  const stepData = ref<ProjectWizardStepDefinition>();

  const currentStepIndex = computed(() =>
    PROJECT_WIZARD_STEPS.findIndex(step => step === currentStep.value),
  );

  const isFirstStep = computed(() => currentStepIndex.value <= 0);
  const isLastStep = computed(() => currentStepIndex.value === PROJECT_WIZARD_STEPS.length - 1);

  function applyStoredState(state: ProjectWizardStoredState | null) {
    if (!state) {
      return;
    }

    createdProject.value = state.createdProject;
    currentStep.value = PROJECT_WIZARD_STEPS.includes(state.currentStep)
      ? state.currentStep
      : 'details';
    Object.assign(draft.details, state.draft.details);
    Object.assign(draft.area, state.draft.area);
    Object.assign(draft.settings, state.draft.settings);
    Object.assign(draft.review, state.draft.review);
  }

  async function loadStep(step: ProjectWizardStepId = currentStep.value) {
    loading.start();

    try {
      stepData.value = getProjectWizardStepDefinition(step);
    }
    finally {
      loading.finish();
    }
  }

  async function goToStep(step: ProjectWizardStepId) {
    if (createdProject.value) {
      return;
    }

    currentStep.value = step;
    await loadStep(step);
  }

  async function goNext() {
    if (isLastStep.value) {
      return;
    }

    const nextStep = PROJECT_WIZARD_STEPS[currentStepIndex.value + 1];
    if (nextStep) {
      await goToStep(nextStep);
    }
  }

  async function goPrevious() {
    if (createdProject.value) {
      return;
    }

    if (isFirstStep.value) {
      return;
    }

    const previousStep = PROJECT_WIZARD_STEPS[currentStepIndex.value - 1];
    if (previousStep) {
      await goToStep(previousStep);
    }
  }

  async function createProject() {
    const result = await creating.wrap(projectWizardClient, client =>
      client.createProject(workspaceId, copyAsJson(draft))
    );

    if (!result) {
      throw new Error('Project creation did not return a result.');
    }

    createdProject.value = {
      projectId: result.projectId,
      projectName: draft.details.name.trim(),
      status: result.status,
    };

    return result;
  }

  let persistTimer: ReturnType<typeof setTimeout> | undefined;

  function clearPersistedState() {
    // A save still waiting from an earlier change would otherwise write the draft back.
    clearTimeout(persistTimer);

    if (storageKey) {
      clearStoredState(storageKey);
    }
  }

  function hydrateDraft() {
    // Saved before drafts were kept per user, so whose it is isn't known: it is restored to no
    // one, and deleted rather than left behind with its names and e-mail addresses.
    clearStoredState(getLegacyProjectWizardStorageKey(workspaceId));

    if (storageKey) {
      applyStoredState(readStoredState(storageKey));
    }
  }

  watch(
    [currentStep, draft, createdProject],
    () => {
      clearTimeout(persistTimer);

      if (!storageKey) {
        return;
      }

      persistTimer = setTimeout(() => {
        try {
          // A JSON copy, which is what gets stored anyway.
          const state: ProjectWizardStoredState = copyAsJson({
            createdProject: createdProject.value,
            currentStep: currentStep.value,
            draft,
          });

          if (!shouldPersistState(state)) {
            clearStoredState(storageKey);
            return;
          }
          writeStoredState(storageKey, state);
        }
        catch {
          // storage quota or access error — do not break the watcher
        }
      }, 300);
    },
    { deep: true },
  );

  onUnmounted(() => clearTimeout(persistTimer));

  return {
    clearPersistedState,
    creating,
    createdProject,
    currentStep,
    currentStepIndex,
    draft,
    goNext,
    goPrevious,
    goToStep,
    hydrateDraft,
    isFirstStep,
    isLastStep,
    loadStep,
    loading,
    stepData,
    steps: PROJECT_WIZARD_STEPS,
    createProject,
  };
}
