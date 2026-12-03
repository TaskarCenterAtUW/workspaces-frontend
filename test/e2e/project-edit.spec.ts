import { test, expect, seedAuthenticatedSession } from './fixtures';
import {
  USER_ID,
  aWorkspace,
  projectGroups
} from '../mocks/fixtures';

const MAX_LENGTH = 10_000;

const project = {
  id: 18,
  workspace_id: 1,
  name: 'Example Project 1',
  description: 'Map pedestrian infrastructure',
  instructions: '<p>Short instructions</p>',
  status: 'draft',
  review_required: false,
  lock_timeout_hours: 4,
  task_boundary_type: 'grid',
  has_aoi: false,
  task_count: 0,
  percent_completed: 0,
  created_by: USER_ID,
  created_by_name: 'Tester',
  created_at: '2026-01-15T12:00:00.000Z',
  updated_at: '2026-01-15T12:00:00.000Z',
  custom_imagery: null
};

async function stubProjectEdit(page: import('@playwright/test').Page) {
  await seedAuthenticatedSession(page);
  await page.route('**/workspaces/1', route => route.fulfill({ json: aWorkspace }));
  await page.route('**/project-group-roles/**', route => route.fulfill({ json: projectGroups }));
  await page.route('**/workspaces/1/tasking/projects/18', route => route.fulfill({ json: project }));
  await page.route('**/workspaces/1/tasking/projects/18/roles', route =>
    route.fulfill({
      json: {
        results: [{
          user_id: USER_ID,
          user_name: 'Tester',
          role: 'lead',
          updated_at: '2026-01-15T12:00:00.000Z'
        }]
      }
    })
  );
}

test.describe('project edit', () => {
  // The API rejects a description/instructions over 10000 characters. The error must appear on the
  // field that is too long, not on whichever section the user happens to be viewing when saving.
  test('flags an over-long Instructions field on its own tab, not on Project details', async ({ page }) => {
    await stubProjectEdit(page);
    await page.goto('/workspace/1/projects/18/edit?section=instructions');

    // @test e2e: the instructions text box is named for its heading: "Detailed Task Instructions" on the project edit page
    const editor = page.getByRole('textbox', { name: 'Detailed Task Instructions' });
    await expect(editor).toBeVisible();
    await editor.evaluate((el, text) => {
      el.textContent = text;
      el.dispatchEvent(new InputEvent('input', { bubbles: true }));
    }, 'x'.repeat(MAX_LENGTH + 1));

    await expect(page.getByRole('alert').filter({ hasText: /at most 10000 characters/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save' })).toBeDisabled();
    await expect(page.getByRole('button', { name: /Instructions/ }).getByLabel('Instructions has an error')).toBeVisible();

    await page.getByRole('button', { name: /Project details/ }).click();
    await expect(page.getByLabel('Project Description')).toBeVisible();
    await expect(page.locator('#project-edit-description-error')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Project details/ }).getByLabel('Project details has an error')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  test('flags an over-long Description on the Project details tab', async ({ page }) => {
    await stubProjectEdit(page);
    await page.goto('/workspace/1/projects/18/edit?section=details');

    await page.getByLabel('Project Description').fill('x'.repeat(MAX_LENGTH + 1));

    await expect(page.locator('#project-edit-description-error')).toContainText('at most 10000 characters');
    await expect(page.getByRole('button', { name: 'Save' })).toBeDisabled();

    await page.getByLabel('Project Description').fill('x'.repeat(MAX_LENGTH));

    await expect(page.locator('#project-edit-description-error')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Save' })).toBeEnabled();
  });
});
