// Test outline → generated in test/unit/services/project-wizard-review.test.ts
// @test unit: projectName and projectDescription are trimmed, or "Not provided" when blank
// @test unit: non-blank custom imagery gives hasImageryUrl true and "Working"; blank gives false and "Not provided"
// @test unit: lockTimeoutLabel is "1 Hour" for 1 and "<n> Hours" otherwise; reviewRequiredLabel is "Yes" or "No"
// @test unit: instructionsHtml is sanitized, and instructionsProvided is false when instructions are blank
// @test unit: aoiAreaLabel is the AOI's area in the chosen unit (km² by default, mi² on request), or zero when there's no AOI
// @test unit: selectedValidators is passed through unchanged

import { calculateProjectWizardAoiAreaSquareKilometers } from '~/services/project-wizard-aoi';
import { formatArea, type AreaDisplayUnit } from '~/util/area';
import { sanitizeRichTextHtml } from '~/util/rich-text';

import type {
  ProjectWizardDraft,
  ProjectWizardWorkspaceUser
} from '~/types/project-wizard';

export interface ProjectWizardReviewSummary {
  aoiAreaLabel: string;
  hasImageryUrl: boolean;
  imageryStatusLabel: string;
  instructionsHtml: string;
  instructionsProvided: boolean;
  lockTimeoutLabel: string;
  numberOfTasksLabel: string | null;
  projectDescription: string;
  projectName: string;
  reviewRequiredLabel: string;
  selectedValidators: ProjectWizardWorkspaceUser[];
}

export function buildProjectWizardReviewSummary(
  draft: ProjectWizardDraft,
  selectedValidators: ProjectWizardWorkspaceUser[],
  areaDisplayUnit: AreaDisplayUnit = 'square_kilometers'
): ProjectWizardReviewSummary {
  const hasImageryUrl = draft.details.imageryUrl.trim().length > 0;
  const instructionsHtml = sanitizeRichTextHtml(draft.settings.instructions);

  return {
    projectName: draft.details.name.trim() || 'Not provided',
    projectDescription: draft.details.description.trim() || 'Not provided',
    hasImageryUrl,
    imageryStatusLabel: hasImageryUrl ? 'Working' : 'Not provided',
    numberOfTasksLabel: null,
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
