// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, isProxy, nextTick, toRaw } from 'vue';
import { useProjectWizard } from '~/composables/useProjectWizard';
import {
  createDefaultProjectWizardDraft,
  getProjectWizardStepDefinition
} from '~/services/project-wizard-definitions';

import type {
  ProjectWizardCreateResult,
  ProjectWizardRoleAssignment,
  ProjectWizardStoredState
} from '~/types/project-wizard';

// Written to the @test unit outline in composables/useProjectWizard.ts.

const mocks = vi.hoisted(() => ({ createProject: vi.fn() }));

// The app's real clients open IndexedDB caches, which the test environment lacks.
vi.mock('~/services/index', () => ({ projectWizardClient: { createProject: mocks.createProject } }));

const WORKSPACE_ID = 1;
const USER_ID = 'user-a';
const KEY = 'project-wizard:user-a:1';
const LEGACY_KEY = 'project-wizard:1';
const SAVE_DELAY = 300;

type Wizard = ReturnType<typeof useProjectWizard>;

/** localStorage, with spies on its writes. */
class MemoryStorage {
  readonly #items = new Map<string, string>();
  readonly getItem = vi.fn((key: string) => this.#items.get(key) ?? null);
  readonly setItem = vi.fn((key: string, value: string) => {
    this.#items.set(key, String(value));
  });

  readonly removeItem = vi.fn((key: string) => {
    this.#items.delete(key);
  });
}

let storage: MemoryStorage;

const mounted: { unmount(): void }[] = [];

/** Runs the composable in a component, as the create page does. */
async function mountWizard(userId: string | null = USER_ID, workspaceId = WORKSPACE_ID) {
  let wizard!: Wizard;
  const wrapper = await mountSuspended(defineComponent({
    setup() {
      wizard = useProjectWizard(workspaceId, userId);
      return () => h('div');
    }
  }));
  mounted.push(wrapper);

  return { wizard, wrapper };
}

function savedState(overrides: Partial<ProjectWizardStoredState> = {}): ProjectWizardStoredState {
  const draft = createDefaultProjectWizardDraft();
  draft.details.name = 'Example Project 1';
  draft.details.description = 'Map pedestrian infrastructure';

  return { createdProject: null, currentStep: 'area', draft, ...overrides };
}

function save(key: string, state: unknown) {
  localStorage.setItem(key, typeof state === 'string' ? state : JSON.stringify(state));
}

function saved(key = KEY) {
  const value = localStorage.getItem(key);
  return value === null ? null : JSON.parse(value);
}

/** Lets the change reach the watcher, then waits out the save delay. */
async function waitForSave() {
  await nextTick();
  vi.advanceTimersByTime(SAVE_DELAY);
}

function validator(userId: string, displayName: string): ProjectWizardRoleAssignment {
  return { displayName, email: `${userId}@example.com`, role: 'validator', userId };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  storage = new MemoryStorage();
  vi.stubGlobal('localStorage', storage);
  mocks.createProject.mockReset();
});

afterEach(() => {
  mounted.splice(0).forEach(wrapper => wrapper.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('useProjectWizard', () => {
  // @test unit: starts on the details step (currentStepIndex 0, isFirstStep, not isLastStep) with a draft equal to createDefaultProjectWizardDraft(), no createdProject or stepData, steps details, area, settings, review, and loading and creating inactive
  it('starts on the details step with a default draft', async () => {
    const { wizard } = await mountWizard();

    expect(wizard.currentStep.value).toBe('details');
    expect(wizard.currentStepIndex.value).toBe(0);
    expect(wizard.isFirstStep.value).toBe(true);
    expect(wizard.isLastStep.value).toBe(false);
    expect(wizard.draft).toEqual(createDefaultProjectWizardDraft());
    expect(wizard.createdProject.value).toBeNull();
    expect(wizard.stepData.value).toBeUndefined();
    expect(wizard.steps).toEqual(['details', 'area', 'settings', 'review']);
    expect(wizard.loading.active).toBe(false);
    expect(wizard.creating.active).toBe(false);
  });

  // @test unit: loadStep sets stepData to the definition of the given step, or of the current step when none is given; an unknown step rejects with 'Missing project wizard step definition for "<step>".'; loading is inactive afterwards either way
  describe('loadStep', () => {
    it('loads the given step\'s definition, or the current step\'s', async () => {
      const { wizard } = await mountWizard();

      await wizard.loadStep('settings');
      expect(wizard.stepData.value).toEqual(getProjectWizardStepDefinition('settings'));

      await wizard.loadStep();
      expect(wizard.stepData.value).toEqual(getProjectWizardStepDefinition('details'));
      expect(wizard.loading.active).toBe(false);
    });

    it('rejects an unknown step, and loading ends', async () => {
      const { wizard } = await mountWizard();

      await expect(wizard.loadStep('tasks' as never)).rejects.toThrow('Missing project wizard step definition for "tasks".');
      expect(wizard.loading.active).toBe(false);
    });
  });

  // @test unit: goNext moves to the next step and loads its definition, doing nothing on review (isLastStep); goPrevious moves back one, doing nothing on details; goToStep jumps to any step and loads it
  it('moves between steps, loading each, and stops at either end', async () => {
    const { wizard } = await mountWizard();

    await wizard.goPrevious();
    expect(wizard.currentStep.value).toBe('details');

    await wizard.goNext();
    expect(wizard.currentStep.value).toBe('area');
    expect(wizard.stepData.value).toEqual(getProjectWizardStepDefinition('area'));

    await wizard.goToStep('review');
    expect(wizard.currentStep.value).toBe('review');
    expect(wizard.isLastStep.value).toBe(true);
    expect(wizard.stepData.value).toEqual(getProjectWizardStepDefinition('review'));

    await wizard.goNext();
    expect(wizard.currentStep.value).toBe('review');

    await wizard.goPrevious();
    expect(wizard.currentStep.value).toBe('settings');
    expect(wizard.currentStepIndex.value).toBe(2);
    expect(wizard.stepData.value).toEqual(getProjectWizardStepDefinition('settings'));
  });

  // @test unit: createProject calls projectWizardClient.createProject(workspaceId, a plain deep copy of the draft that later edits don't change), keeps creating.active true until it settles, resolves with the result, and sets createdProject to { projectId, projectName: the trimmed draft name, status: the result's status }
  it('sends a plain copy of the draft and records the created project', async () => {
    const { wizard } = await mountWizard(USER_ID, 7);
    const request = deferred<ProjectWizardCreateResult>();
    mocks.createProject.mockReturnValue(request.promise);
    wizard.draft.details.name = '  Example Project 1  ';
    wizard.draft.settings.roleAssignments = [validator('user-v', 'Val Idator')];

    const creating = wizard.createProject();
    expect(wizard.creating.active).toBe(true);

    const [workspaceId, sent] = mocks.createProject.mock.calls[0]!;
    expect(workspaceId).toBe(7);
    expect(isProxy(sent)).toBe(false);
    expect(isProxy(sent.settings.roleAssignments[0])).toBe(false);
    expect(sent).toEqual(toRaw(wizard.draft));
    wizard.draft.details.description = 'Edited afterwards';
    wizard.draft.settings.roleAssignments[0]!.role = 'contributor';
    expect(sent.details.description).toBe('');
    expect(sent.settings.roleAssignments[0].role).toBe('validator');

    request.resolve({ projectId: '18', status: 'draft' });

    await expect(creating).resolves.toEqual({ projectId: '18', status: 'draft' });
    expect(wizard.creating.active).toBe(false);
    expect(wizard.createdProject.value).toEqual({ projectId: '18', projectName: 'Example Project 1', status: 'draft' });
  });

  // @test unit: once a project is created, or a saved created project is hydrated, goToStep, goNext and goPrevious leave the step unchanged
  describe('once a project is created', () => {
    it('stays on its step after createProject', async () => {
      const { wizard } = await mountWizard();
      await wizard.goToStep('review');
      mocks.createProject.mockResolvedValue({ projectId: '18', status: 'draft' });
      await wizard.createProject();

      await wizard.goPrevious();
      await wizard.goToStep('details');
      expect(wizard.currentStep.value).toBe('review');
    });

    it('stays on its step after hydrating a saved created project', async () => {
      save(KEY, savedState({
        currentStep: 'settings',
        createdProject: { projectId: '18', projectName: 'Example Project 1', status: 'open' }
      }));
      const { wizard } = await mountWizard();
      wizard.hydrateDraft();

      await wizard.goNext();
      await wizard.goPrevious();
      await wizard.goToStep('area');
      expect(wizard.currentStep.value).toBe('settings');
    });
  });

  // @test unit: when the client rejects, createProject rejects with that error, and when it resolves with nothing, with "Project creation did not return a result."; either way createdProject stays null and creating ends
  describe('when creating fails', () => {
    it('rejects with the client\'s error', async () => {
      const { wizard } = await mountWizard();
      const error = new Error('409 Conflict');
      mocks.createProject.mockRejectedValue(error);

      await expect(wizard.createProject()).rejects.toBe(error);
      expect(wizard.createdProject.value).toBeNull();
      expect(wizard.creating.active).toBe(false);
    });

    it('rejects when the client returns nothing', async () => {
      const { wizard } = await mountWizard();
      mocks.createProject.mockResolvedValue(undefined);

      await expect(wizard.createProject()).rejects.toThrow('Project creation did not return a result.');
      expect(wizard.createdProject.value).toBeNull();
      expect(wizard.creating.active).toBe(false);
    });
  });

  // @test unit: 300 ms after the last change to the step, any draft field or the created project, { createdProject, currentStep, draft } is saved as JSON to localStorage under the signed-in user's key for the workspace, "project-wizard:<userId>:<workspaceId>", quicker changes making one write; a state equal to the untouched default removes the key instead, and a setItem that throws (e.g. storage full) is swallowed while later changes still save
  describe('saving', () => {
    it('saves 300 ms after the last change, under the user\'s key for the workspace', async () => {
      const { wizard } = await mountWizard();
      vi.useFakeTimers();

      wizard.draft.details.name = 'Example';
      await nextTick();
      vi.advanceTimersByTime(SAVE_DELAY - 100);
      wizard.draft.details.name = 'Example Project 1';
      await nextTick();
      vi.advanceTimersByTime(SAVE_DELAY - 1);
      expect(saved()).toBeNull();

      vi.advanceTimersByTime(1);

      expect(storage.setItem).toHaveBeenCalledTimes(1);
      const draft = createDefaultProjectWizardDraft();
      draft.details.name = 'Example Project 1';
      expect(saved()).toEqual({ createdProject: null, currentStep: 'details', draft });
    });

    it('saves a change of step, of any draft section, and of the created project', async () => {
      const { wizard } = await mountWizard();
      vi.useFakeTimers();

      await wizard.goToStep('area');
      await waitForSave();
      expect(saved().currentStep).toBe('area');

      wizard.draft.area.importedFileName = 'aoi.geojson';
      await waitForSave();
      expect(saved().draft.area.importedFileName).toBe('aoi.geojson');

      wizard.draft.settings.lockTimeoutHours = 6;
      await waitForSave();
      expect(saved().draft.settings.lockTimeoutHours).toBe(6);

      wizard.draft.review.acknowledged = true;
      await waitForSave();
      expect(saved().draft.review.acknowledged).toBe(true);

      wizard.createdProject.value = { projectId: '18', projectName: 'Example Project 1', status: 'draft' };
      await waitForSave();
      expect(saved().createdProject).toEqual({ projectId: '18', projectName: 'Example Project 1', status: 'draft' });
    });

    it('removes the key when the state is back to the untouched default', async () => {
      save(KEY, savedState({ currentStep: 'details' }));
      const { wizard } = await mountWizard();
      wizard.hydrateDraft();
      vi.useFakeTimers();

      wizard.draft.details.name = '';
      wizard.draft.details.description = '';
      await waitForSave();

      expect(localStorage.getItem(KEY)).toBeNull();
    });

    it('swallows a failed write, and later changes still save', async () => {
      const { wizard } = await mountWizard();
      vi.useFakeTimers();
      storage.setItem.mockImplementationOnce(() => {
        throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      });

      wizard.draft.details.name = 'Example';
      await waitForSave();
      expect(saved()).toBeNull();

      wizard.draft.details.name = 'Example Project 1';
      await waitForSave();
      expect(saved().draft.details.name).toBe('Example Project 1');
    });
  });

  // @test unit: the draft still saves, and createProject still sends it, after a caller stores values read from the reactive draft back into it (as the Settings step does when validators load: roleAssignments = roleAssignments.map(...)), with no DataCloneError
  it('saves and sends a draft holding values read back from it, without a DataCloneError', async () => {
    const { wizard } = await mountWizard();
    vi.useFakeTimers();
    wizard.draft.settings.roleAssignments = [validator('user-gone', 'Left Group'), validator('user-stays', 'Still Here')];
    await waitForSave();

    // As the Settings step does when the group's users load, keeping one it can't find as it is.
    wizard.draft.settings.roleAssignments = wizard.draft.settings.roleAssignments.map(assignment =>
      assignment.userId === 'user-gone' ? assignment : { ...assignment, displayName: 'Still Here (reloaded)' }
    );
    expect(isProxy(toRaw(wizard.draft).settings.roleAssignments[0])).toBe(true);
    wizard.draft.details.name = 'Example Project 1';
    await waitForSave();

    expect(saved().draft.settings.roleAssignments).toEqual([
      validator('user-gone', 'Left Group'),
      validator('user-stays', 'Still Here (reloaded)')
    ]);
    expect(saved().draft.details.name).toBe('Example Project 1');

    vi.useRealTimers();
    mocks.createProject.mockResolvedValue({ projectId: '18', status: 'draft' });
    await wizard.createProject();

    const [, sent] = mocks.createProject.mock.calls[0]!;
    expect(isProxy(sent.settings.roleAssignments[0])).toBe(false);
    expect(sent.settings.roleAssignments[0]).toEqual(validator('user-gone', 'Left Group'));
  });

  // @test unit: hydrateDraft restores the saved step, draft and created project of this user for this workspace, ignoring other users' and other workspaces' saved states; with nothing saved the defaults stay
  describe('hydrateDraft', () => {
    it('restores this user\'s saved progress for this workspace only', async () => {
      const mine = savedState({
        currentStep: 'review',
        createdProject: { projectId: '18', projectName: 'Example Project 1', status: 'draft' }
      });
      const otherUsers = savedState({ currentStep: 'settings' });
      otherUsers.draft.details.name = 'Someone else\'s project';
      const otherWorkspaces = savedState({ currentStep: 'area' });
      otherWorkspaces.draft.details.name = 'Another workspace\'s project';
      save(KEY, mine);
      save('project-wizard:user-b:1', otherUsers);
      save('project-wizard:user-a:2', otherWorkspaces);
      const { wizard } = await mountWizard();

      wizard.hydrateDraft();

      expect(wizard.currentStep.value).toBe('review');
      expect(wizard.draft).toEqual(mine.draft);
      expect(wizard.createdProject.value).toEqual(mine.createdProject);
      expect(saved('project-wizard:user-b:1')).toEqual(otherUsers);
      expect(saved('project-wizard:user-a:2')).toEqual(otherWorkspaces);
    });

    it('keeps the defaults with nothing saved', async () => {
      save('project-wizard:user-b:1', savedState());
      const { wizard } = await mountWizard();

      wizard.hydrateDraft();

      expect(wizard.currentStep.value).toBe('details');
      expect(wizard.draft).toEqual(createDefaultProjectWizardDraft());
      expect(wizard.createdProject.value).toBeNull();
    });
  });

  // @test unit: hydrateDraft deletes a saved value that isn't JSON or isn't a valid wizard state (e.g. a step that no longer exists, like "tasks") and keeps the defaults
  it.each([
    ['isn\'t JSON', '{"currentStep":'],
    ['names a step that no longer exists', JSON.stringify({ ...savedState(), currentStep: 'tasks' })]
  ])('deletes a saved value that %s and keeps the defaults', async (_case, value) => {
    save(KEY, value);
    const { wizard } = await mountWizard();

    wizard.hydrateDraft();

    expect(localStorage.getItem(KEY)).toBeNull();
    expect(wizard.currentStep.value).toBe('details');
    expect(wizard.draft).toEqual(createDefaultProjectWizardDraft());
  });

  // @test unit: a draft saved under the old workspace-only key, "project-wizard:<workspaceId>", has no known author: hydrateDraft restores it to no one and deletes it
  it('restores a draft under the old workspace-only key to no one, and deletes it', async () => {
    const legacy = savedState({ currentStep: 'settings' });
    legacy.draft.settings.roleAssignments = [validator('user-v', 'Val Idator')];
    save(LEGACY_KEY, legacy);
    save('project-wizard:2', savedState());
    const { wizard } = await mountWizard();

    wizard.hydrateDraft();

    expect(localStorage.getItem(LEGACY_KEY)).toBeNull();
    expect(wizard.currentStep.value).toBe('details');
    expect(wizard.draft).toEqual(createDefaultProjectWizardDraft());
    // Another workspace's is left for its own wizard to deal with.
    expect(saved('project-wizard:2')).toEqual(savedState());
  });

  // @test unit: with no signed-in user id, nothing is saved or restored
  it('saves and restores nothing without a signed-in user id', async () => {
    save(LEGACY_KEY, savedState());
    save('project-wizard:null:1', savedState());
    const { wizard } = await mountWizard(null);
    vi.useFakeTimers();
    storage.setItem.mockClear();

    wizard.hydrateDraft();
    expect(wizard.draft).toEqual(createDefaultProjectWizardDraft());
    expect(wizard.currentStep.value).toBe('details');
    expect(localStorage.getItem(LEGACY_KEY)).toBeNull();

    wizard.draft.details.name = 'Example Project 1';
    await waitForSave();
    expect(storage.setItem).not.toHaveBeenCalled();

    wizard.clearPersistedState();
    expect(saved('project-wizard:null:1')).toEqual(savedState());
  });

  // @test unit: clearPersistedState removes this user's saved state for the workspace at once and leaves the draft in memory as it is, and a save still pending from an earlier change doesn't write it back; unmounting the wizard also cancels a pending save
  describe('clearPersistedState', () => {
    it('removes the saved state at once, leaving the draft in memory', async () => {
      save(KEY, savedState());
      save('project-wizard:user-b:1', savedState());
      const { wizard } = await mountWizard();
      wizard.hydrateDraft();

      wizard.clearPersistedState();

      expect(localStorage.getItem(KEY)).toBeNull();
      expect(saved('project-wizard:user-b:1')).toEqual(savedState());
      expect(wizard.draft.details.name).toBe('Example Project 1');
      expect(wizard.currentStep.value).toBe('area');
    });

    it('cancels a save still pending, so nothing is written back', async () => {
      const { wizard } = await mountWizard();
      vi.useFakeTimers();
      wizard.draft.details.name = 'Abandoned draft';
      await nextTick();

      wizard.clearPersistedState();
      vi.advanceTimersByTime(SAVE_DELAY * 2);

      expect(storage.setItem).not.toHaveBeenCalled();
      expect(localStorage.getItem(KEY)).toBeNull();
    });

    it('is also what unmounting does to a pending save', async () => {
      const { wizard, wrapper } = await mountWizard();
      vi.useFakeTimers();
      wizard.draft.details.name = 'Abandoned draft';
      await nextTick();

      mounted.splice(mounted.indexOf(wrapper), 1);
      wrapper.unmount();
      vi.advanceTimersByTime(SAVE_DELAY * 2);

      expect(storage.setItem).not.toHaveBeenCalled();
    });
  });
});
