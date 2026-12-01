import { test, expect, seedAuthenticatedSession } from './fixtures';
import { aWorkspace, projectGroups } from '../mocks/fixtures';

const MAX_LENGTH = 10_000;

// The API rejects a description over 10000 characters. The wizard must flag it on the Details step
// and keep Next disabled, instead of letting it fail at "Create Project" with a generic error.
test.describe('project create wizard', () => {
  test('flags an over-long description on the Details step and blocks Next', async ({ page }) => {
    await seedAuthenticatedSession(page);
    await page.route('**/workspaces/1', route => route.fulfill({ json: aWorkspace }));
    await page.route('**/project-group-roles/**', route => route.fulfill({ json: projectGroups }));
    await page.route('**/workspaces/1/tasking/projects/validate-name**', route =>
      route.fulfill({ json: { exists: false } })
    );
    await page.route('**/workspaces/1/users**', route => route.fulfill({ json: [] }));

    await page.goto('/workspace/1/projects/create');

    await page.locator('input[type="text"]').first().fill('Example Project 1');
    await expect(page.getByText('Name available')).toBeVisible();

    const next = page.getByRole('button', { name: 'Next' });
    await expect(next).toBeEnabled();

    const description = page.locator('textarea').first();
    await description.fill('x'.repeat(MAX_LENGTH + 1));

    await expect(page.locator('#project-wizard-description-error')).toContainText('at most 10000 characters');
    await expect(next).toBeDisabled();

    await description.fill('x'.repeat(MAX_LENGTH));

    await expect(page.locator('#project-wizard-description-error')).toHaveCount(0);
    await expect(next).toBeEnabled();
  });
});
