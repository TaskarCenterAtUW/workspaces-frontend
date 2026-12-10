import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';
import type { EditorEnv } from './test/integrations/harness';

// Checks our editor integrations against the Rapid builds deployed now, in each
// environment (test/integrations). The editors are deployed apart from this
// repo, so CI runs this on every push to catch a Rapid change that breaks us.
// Same app server as the e2e suite; the tests fetch Rapid from its storage.
const ENVS: EditorEnv[] = ['dev', 'stage', 'prod'];

export default defineConfig<{ editorEnv: EditorEnv }>({
  ...base,
  testDir: './test/integrations',
  // Rapid is fetched from the network: retry once in CI before failing.
  retries: process.env.CI ? 1 : 0,
  timeout: 240_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI
    ? [['github'], ['html', { open: 'never', outputFolder: 'playwright-report-integrations' }]]
    : 'list',
  projects: ENVS.map(env => ({ name: env, use: { ...devices['Desktop Chrome'], editorEnv: env } }))
});
