// Test outline → generated in test/unit/services/project-wizard-payload.test.ts
// @test unit: parseProjectWizardCustomImagery returns null for blank input, preserves an object, and uses only the first object from an array
// @test unit: parseProjectWizardCustomImagery throws "Custom imagery is not valid JSON." for malformed JSON and a shape error when no object can be selected
// @test unit: buildProjectWizardCreatePayload throws when the draft has no AOI
// @test unit: builds the payload with trimmed name, trimmed description (null if blank), parsed custom_imagery (null if blank), review_required, lock_timeout_hours, and the AOI's geometry rather than the Feature
// @test unit: sanitizes instructions HTML (strips scripts and event handlers) and trims it; blank instructions, or ones that sanitize to nothing, are sent as null, like a blank description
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

  let parsedValue: unknown;

  try {
    parsedValue = JSON.parse(normalizedValue);
  }
  catch {
    // Report it in our words, not the parser's ("Unexpected token ...").
    throw new Error('Custom imagery is not valid JSON.');
  }

  // ASR definitions are lists, while the project API and Rapid accept one
  // source. Silently use the first entry when an ASR definition is pasted.
  if (Array.isArray(parsedValue)) {
    [parsedValue] = parsedValue;
  }

  if (parsedValue === null || typeof parsedValue !== 'object' || Array.isArray(parsedValue)) {
    throw new Error('Custom imagery must contain at least one JSON object.');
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
    instructions: sanitizeRichTextHtml(draft.settings.instructions).trim() || null,
    review_required: draft.settings.reviewRequired,
    lock_timeout_hours: draft.settings.lockTimeoutHours,
    aoi: draft.area.aoi.geometry,
    role_assignments: draft.settings.roleAssignments.map(assignment => ({
      user_id: assignment.userId,
      role: assignment.role,
    })),
  };
}
