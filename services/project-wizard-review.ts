// Test outline → generated in test/unit/services/project-wizard-review.test.ts
// @test unit: projectName and projectDescription are trimmed, or "Not provided" when blank
// @test unit: the imagery status follows the custom imagery's validation, passed in by the caller: blank → "Not provided", still validating → "Checking…", a validation error → "Not valid", otherwise "Working"; imageryWorking is true only for "Working"
// @test unit: lockTimeoutLabel is "1 Hour" for 1 and "<n> Hours" otherwise; reviewRequiredLabel is "Yes" or "No"
// @test unit: instructionsHtml is sanitized, and instructionsProvided is false when instructions are blank
// @test unit: aoiAreaLabel is the AOI's area in the chosen unit (km² by default, mi² on request), or zero when there's no AOI
// @test unit: selectedValidators is passed through unchanged
// @test unit: the summary has no number of tasks (tasks are generated later, on the project's Tasks tab)

import { calculateProjectWizardAoiAreaSquareKilometers } from '~/services/project-wizard-aoi';
import { formatArea, type AreaDisplayUnit } from '~/util/area';
import { sanitizeRichTextHtml } from '~/util/rich-text';

import type {
  ProjectWizardDraft,
  ProjectWizardWorkspaceUser
} from '~/types/project-wizard';

export interface ProjectWizardReviewSummary {
  aoiAreaLabel: string;
  imageryStatusLabel: string;
  imageryWorking: boolean;
  instructionsHtml: string;
  instructionsProvided: boolean;
  lockTimeoutLabel: string;
  projectDescription: string;
  projectName: string;
  reviewRequiredLabel: string;
  selectedValidators: ProjectWizardWorkspaceUser[];
}

/** Where the custom imagery's validation stands, as the create page tracks it. */
export interface ProjectWizardImageryValidation {
  /** The error validateProjectCustomImagery reported, or null when the imagery passed. */
  error: string | null;
  /** True while the imagery is still being validated. */
  pending: boolean;
}

function imageryStatusLabel(hasImageryUrl: boolean, imageryValidation: ProjectWizardImageryValidation) {
  if (!hasImageryUrl) {
    return 'Not provided';
  }

  if (imageryValidation.pending) {
    return 'Checking…';
  }

  return imageryValidation.error === null ? 'Working' : 'Not valid';
}

export function buildProjectWizardReviewSummary(
  draft: ProjectWizardDraft,
  selectedValidators: ProjectWizardWorkspaceUser[],
  imageryValidation: ProjectWizardImageryValidation,
  areaDisplayUnit: AreaDisplayUnit = 'square_kilometers'
): ProjectWizardReviewSummary {
  const hasImageryUrl = draft.details.imageryUrl.trim().length > 0;
  const imageryStatus = imageryStatusLabel(hasImageryUrl, imageryValidation);
  const instructionsHtml = sanitizeRichTextHtml(draft.settings.instructions);

  return {
    projectName: draft.details.name.trim() || 'Not provided',
    projectDescription: draft.details.description.trim() || 'Not provided',
    imageryWorking: imageryStatus === 'Working',
    imageryStatusLabel: imageryStatus,
    lockTimeoutLabel: `${draft.settings.lockTimeoutHours} ${draft.settings.lockTimeoutHours === 1 ? 'Hour' : 'Hours'}`,
    reviewRequiredLabel: draft.settings.reviewRequired ? 'Yes' : 'No',
    selectedValidators,
    instructionsHtml,
    instructionsProvided: instructionsHtml.trim().length > 0,
    aoiAreaLabel: draft.area.aoi
      ? formatArea(
          calculateProjectWizardAoiAreaSquareKilometers(draft.area.aoi),
          areaDisplayUnit
        )
      : formatArea(0, areaDisplayUnit)
  };
}
