// Test outline → generated in test/unit/services/project-custom-imagery.test.ts
// @test unit: blank or whitespace input returns { data: null, error: null } without fetching the schema
// @test unit: malformed JSON returns data null and "Custom imagery is not valid JSON." (not the parser's own message); JSON that isn't a single object (array, null, number) returns data null and "Custom imagery must be a single JSON object."
// @test unit: an object that matches the imagery schema (validated as a one-item list) returns { data: <object>, error: null }
// @test unit: an object that fails the schema returns data null and a "Custom imagery JSON is not valid: ..." error
// @test unit: fetches the schema from schemaUrl once and reuses it afterwards; a failed fetch returns an error instead of throwing

import { parseProjectWizardCustomImagery } from '~/services/project-wizard-payload';
import { validateJson } from '~/util/schema';

import type { ProjectWizardCustomImagery } from '~/types/project-wizard';

export async function validateProjectCustomImagery(
  customImagery: string,
  schemaUrl: string,
  cachedSchema: Ref<object | undefined>,
): Promise<{ data: ProjectWizardCustomImagery | null; error: string | null }> {
  let parsedImagery: ProjectWizardCustomImagery | null;

  try {
    parsedImagery = parseProjectWizardCustomImagery(customImagery);
  }
  catch (error) {
    return {
      data: null,
      error: error instanceof Error ? error.message : 'Custom imagery is not valid JSON.',
    };
  }

  if (!parsedImagery) {
    return { data: null, error: null };
  }

  const result = await validateJson(
    JSON.stringify([parsedImagery]),
    schemaUrl,
    cachedSchema,
    'Custom imagery',
  );

  return result.error
    ? { data: null, error: result.error }
    : { data: parsedImagery, error: null };
}
