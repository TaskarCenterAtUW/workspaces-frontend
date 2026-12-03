// Test outline → generated in test/unit/util/project-wizard-storage.test.ts
// @test unit: accepts a state built from createDefaultProjectWizardDraft at every wizard step, with createdProject null or a valid draft checkpoint
// @test unit: accepts a createdProject in any project status the API returns (draft, open or done)
// @test unit: rejects non-objects, an unknown currentStep, and a createdProject with blank projectId/projectName or a status the API doesn't return
// @test unit: rejects a draft missing a section, or with wrong-typed fields in details, area, settings or review
// @test unit: accepts an AOI that is a Polygon Feature with numeric positions and null or object properties; rejects other geometry types and non-numeric coordinates
// @test unit: rejects an AOI polygon without a ring, or with a ring that isn't closed (first position ≠ last) or has fewer than 4 positions
// @test unit: rejects lockTimeoutHours that is zero, negative or non-finite, and role assignments with a role outside lead/validator/contributor or a missing userId/email/displayName
// @test unit: a user's saved progress for a workspace is kept under "project-wizard:<userId>:<workspaceId>", apart from other users' and other workspaces'; drafts saved before that used the workspace-only key "project-wizard:<workspaceId>"

import { PROJECT_WIZARD_STEPS } from '~/services/project-wizard-definitions';

import type {
  ProjectWizardStepId,
  ProjectWizardStoredState,
} from '~/types/project-wizard';
import type { WorkspaceId } from '~/types/workspaces';

const STORAGE_KEY_PREFIX = 'project-wizard';

/** The key a user's saved wizard progress for a workspace is kept under: each user's is their own. */
export function getProjectWizardStorageKey(userId: string, workspaceId: WorkspaceId): string {
  return `${STORAGE_KEY_PREFIX}:${userId}:${workspaceId}`;
}

/** The workspace-only key drafts were saved under before they were kept per user. */
export function getLegacyProjectWizardStorageKey(workspaceId: WorkspaceId): string {
  return `${STORAGE_KEY_PREFIX}:${workspaceId}`;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === 'string';
}

// The statuses the projects API returns (WorkspaceProjectsApiStatus). A new project is a draft,
// but the wizard keeps whatever status the API gives it.
function isProjectStatus(value: unknown) {
  return value === 'draft' || value === 'open' || value === 'done';
}

function isWorkspaceRole(value: unknown) {
  return value === 'lead' || value === 'validator' || value === 'contributor';
}

function isPosition(value: unknown) {
  return Array.isArray(value)
    && value.length >= 2
    && value.every(coordinate => typeof coordinate === 'number' && Number.isFinite(coordinate));
}

// A GeoJSON linear ring: at least 4 positions, the last repeating the first.
const MINIMUM_RING_POSITIONS = 4;

function isLinearRing(value: unknown) {
  if (!Array.isArray(value) || value.length < MINIMUM_RING_POSITIONS || !value.every(isPosition)) {
    return false;
  }

  const first: number[] = value[0];
  const last: number[] = value[value.length - 1];

  return first.length === last.length && first.every((coordinate, index) => coordinate === last[index]);
}

function isPolygonCoordinates(value: unknown) {
  return Array.isArray(value) && value.length > 0 && value.every(isLinearRing);
}

function isAreaFeature(value: unknown) {
  if (!isObject(value) || value.type !== 'Feature' || !isObject(value.geometry)) {
    return false;
  }

  return value.geometry.type === 'Polygon'
    && isPolygonCoordinates(value.geometry.coordinates)
    && (value.properties === null || isObject(value.properties));
}

function isRoleAssignment(value: unknown) {
  return isObject(value)
    && isString(value.displayName)
    && isString(value.email)
    && isWorkspaceRole(value.role)
    && isString(value.userId);
}

function isCreatedProjectCheckpoint(value: unknown) {
  return value === null
    || (
      isObject(value)
      && isString(value.projectId)
      && value.projectId.trim().length > 0
      && isString(value.projectName)
      && value.projectName.trim().length > 0
      && isProjectStatus(value.status)
    );
}

export function isValidProjectWizardStoredState(value: unknown): value is ProjectWizardStoredState {
  if (!isObject(value)) return false;
  if (!isString(value.currentStep) || !PROJECT_WIZARD_STEPS.includes(value.currentStep as ProjectWizardStepId)) {
    return false;
  }
  if (!isCreatedProjectCheckpoint(value.createdProject)) return false;
  if (!isObject(value.draft)) return false;

  const { area, details, review, settings } = value.draft;
  if (!isObject(details)
    || !isString(details.name)
    || !isString(details.description)
    || !isString(details.imageryUrl)) {
    return false;
  }

  if (!isObject(area)
    || !isString(area.importedFileName)
    || !(area.aoi === null || isAreaFeature(area.aoi))) {
    return false;
  }

  if (!isObject(settings)
    || !isString(settings.instructions)
    || typeof settings.reviewRequired !== 'boolean'
    || typeof settings.lockTimeoutHours !== 'number'
    || !Number.isFinite(settings.lockTimeoutHours)
    || settings.lockTimeoutHours <= 0
    || !Array.isArray(settings.roleAssignments)
    || !settings.roleAssignments.every(isRoleAssignment)) {
    return false;
  }

  return isObject(review) && typeof review.acknowledged === 'boolean';
}
