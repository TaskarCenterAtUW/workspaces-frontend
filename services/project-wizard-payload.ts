// Test outline → generated in test/unit/services/project-wizard-payload.test.ts
// @test unit: parseProjectWizardCustomImagery returns null for blank input and the parsed object for a JSON object
// @test unit: parseProjectWizardCustomImagery throws for malformed JSON and for JSON that isn't a single object
// @test unit: buildProjectWizardCreatePayload throws when the draft has no AOI
// @test unit: builds the payload with trimmed name, trimmed description (null if blank), parsed custom_imagery (null if blank), review_required, lock_timeout_hours, and the AOI's geometry rather than the Feature
// @test unit: sanitizes instructions HTML (strips scripts and event handlers) and trims it
// @test unit: maps role assignments to { user_id, role } only, dropping displayName and email

import { sanitizeRichTextHtml } from '~/util/rich-text';

import type {
  ProjectWizardCreatePayload,
  ProjectWizardCustomImagery,
  ProjectWizardDraft,
} from '~/types/project-wizard';

export function parseProjectWizardCustomImagery(value: string): ProjectWizardCustomImagery | null {
  const normalizedValue = value.trim();

  if (!normalizedValue) {
    return null;
  }

  const parsedValue = JSON.parse(normalizedValue) as unknown;

  if (parsedValue === null || typeof parsedValue !== 'object' || Array.isArray(parsedValue)) {
    throw new Error('Custom imagery must be a single JSON object.');
  }

  return parsedValue as ProjectWizardCustomImagery;
}

export function buildProjectWizardCreatePayload(draft: ProjectWizardDraft): ProjectWizardCreatePayload {
  if (!draft.area.aoi) {
    throw new Error('Area of interest is required before creating a project.');
  }

  return {
    name: draft.details.name.trim(),
    description: draft.details.description.trim() || null,
    custom_imagery: parseProjectWizardCustomImagery(draft.details.imageryUrl),
    instructions: sanitizeRichTextHtml(draft.settings.instructions).trim(),
    review_required: draft.settings.reviewRequired,
    lock_timeout_hours: draft.settings.lockTimeoutHours,
    aoi: draft.area.aoi.geometry,
    role_assignments: draft.settings.roleAssignments.map(assignment => ({
      user_id: assignment.userId,
      role: assignment.role,
    })),
  };
}
