// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime';
import { enableAutoUnmount } from '@vue/test-utils';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';

import WorkspaceJobFailureDialog from '~/components/dashboard/WorkspaceJobFailureDialog.vue';
import { TEST_API_BASE } from '../../mocks/fixtures';
import { server } from '../../mocks/server';

import type { OsmApiClient } from '~/services/osm';
import type { TdeiClient } from '~/services/tdei';
import type { WorkspaceJob } from '~/types/workspaces';

// Written to the @test outline in components/dashboard/WorkspaceJobFailureDialog.vue.

// The real WorkspacesClient, so MSW answers its requests and failures reach the
// dialog as they do in the app. The TDEI stub passes a token straight through.
vi.mock('~/services/index', async () => {
  const { WorkspacesClient } = await import('~/services/workspaces');
  const { TEST_API_BASE } = await import('../../mocks/fixtures');
  const tdeiClient = {
    sendProtectedRequest: async (
      request: (accessToken: string) => Promise<Response>
    ) => await request('test-access-token'),
    auth: { complete: false, accessToken: '' }
  } as unknown as TdeiClient;

  return { workspacesClient: new WorkspacesClient(TEST_API_BASE, tdeiClient, {} as OsmApiClient) };
});

const WORKSPACE_ID = 1769;
const FAILURE_MESSAGE = 'Step \'Create Changeset\' failed: no input file was found';
const NO_MESSAGE = 'The import failed without an error message.';

const HELP: Record<string, string> = {
  'Failed step': 'The part of workspace setup that did not finish.',
  'Error code': 'A code that identifies the type of problem. You can share it with support.',
  'Job type': 'The background task the system was performing when the problem occurred.',
  'Job ID': 'A unique reference for this setup attempt. Support can use it to investigate.'
};

// Shaped like the API's jobs (see test/e2e/dashboard.spec.ts): an import that
// completed with an unsuccessful response, i.e. a failed import.
function job(overrides: Partial<WorkspaceJob> = {}): WorkspaceJob {
  return {
    id: 2,
    workspace_id: WORKSPACE_ID,
    job_type: 'workspace-import',
    request: { tdei_token: 'must-not-be-rendered' },
    current_task: 'Create Changeset',
    response: {
      message: FAILURE_MESSAGE,
      success: false,
      messageCode: 'STEP_EXECUTION_FAILED'
    },
    created_at: '2026-08-14T05:44:15.816029',
    updated_at: '2026-08-14T10:02:42.972197',
    status: 'completed',
    current_task_status: null,
    ...overrides
  };
}

function succeeded(overrides: Partial<WorkspaceJob> = {}): WorkspaceJob {
  return job({
    current_task: null,
    response: { message: 'Workspace created.', success: true, messageCode: 'OK' },
    ...overrides
  });
}

// Answers GET workspaces/{id}/jobs with these jobs and records the ids asked for.
function serveJobs(jobs: WorkspaceJob[]): string[] {
  const requested: string[] = [];
  server.use(http.get(`${TEST_API_BASE}workspaces/:id/jobs`, ({ params }) => {
    requested.push(String(params.id));
    return HttpResponse.json(jobs);
  }));
  return requested;
}

function serveJobsError(response: () => Response) {
  server.use(http.get(`${TEST_API_BASE}workspaces/:id/jobs`, () => response()));
}

// Holds each workspace's jobs request until the test answers it.
function holdJobs() {
  const pending = new Map<string, (response: Response) => void>();
  server.use(http.get(`${TEST_API_BASE}workspaces/:id/jobs`, ({ params }) =>
    new Promise<Response>(resolve => pending.set(String(params.id), resolve))
  ));

  return {
    async answer(workspaceId: number, response: Response) {
      await vi.waitFor(() => expect(pending.has(String(workspaceId))).toBe(true));
      pending.get(String(workspaceId))!(response);
    }
  };
}

enableAutoUnmount(afterEach);

async function mountDialog() {
  return await mountSuspended(WorkspaceJobFailureDialog, {
    attachTo: document.body,
    // The real <transition>, so the modal finishes closing and emits hidden.
    global: { stubs: { transition: false } }
  });
}

type DialogWrapper = Awaited<ReturnType<typeof mountDialog>>;

async function show(wrapper: DialogWrapper, workspaceId = WORKSPACE_ID) {
  await wrapper.vm.show(workspaceId);
  await nextTick();
}

// Mounts the dialog and opens it on these jobs.
async function openOn(jobs: WorkspaceJob[]) {
  serveJobs(jobs);
  const wrapper = await mountDialog();
  await show(wrapper);
  return wrapper;
}

function modal(): HTMLElement {
  return document.querySelector('.modal') as HTMLElement;
}

function isOpen(): boolean {
  return modal().style.display !== 'none';
}

function title(): string | undefined {
  const titleId = document.querySelector('[role="dialog"]')?.getAttribute('aria-labelledby');
  return titleId ? document.getElementById(titleId)?.textContent?.trim() : undefined;
}

function isLoading(): boolean {
  const loading = document.querySelector('.workspace-job-failure-loading');
  return !!loading
    && !!loading.querySelector('[role="status"]')
    && loading.textContent!.includes('Loading failure details…');
}

function message(): string | undefined {
  return document.querySelector('.workspace-job-failure-message')?.textContent?.trim();
}

// Each detail row as [label, value], in order.
function details(): [string, string][] {
  return [...document.querySelectorAll('.workspace-job-failure-details dl > div')].map((row) => {
    const term = row.querySelector('dt')!;
    // A help label's text, without its icon's ligature.
    const label = (term.querySelector('button > span') ?? term).textContent!.trim();
    return [label, row.querySelector('dd')!.textContent!.trim()];
  });
}

function detail(label: string): string | undefined {
  return details().find(([term]) => term === label)?.[1];
}

function alert(kind: 'danger' | 'warning'): string | undefined {
  return document.querySelector(`.alert-${kind}[role="alert"]`)?.textContent?.trim();
}

function dialogText(): string {
  return document.querySelector('.modal-body')!.textContent!;
}

function helpButton(label: string): HTMLButtonElement {
  return document.querySelector(`button[aria-label="${label}. Show explanation."]`) as HTMLButtonElement;
}

function tooltips(): string[] {
  return [...document.querySelectorAll('[role="tooltip"]')].map(tooltip => tooltip.textContent!.trim());
}

// The text of the element the label's aria-describedby points to, if any.
function description(label: string): string | undefined {
  const id = helpButton(label).getAttribute('aria-describedby');
  return id ? document.getElementById(id)?.textContent?.trim() : undefined;
}

async function fire(label: string, type: 'pointerenter' | 'pointerleave') {
  helpButton(label).dispatchEvent(new Event(type));
  await nextTick();
}

async function focusHelp(label: string) {
  helpButton(label).focus();
  await nextTick();
}

async function blurHelp(label: string) {
  helpButton(label).blur();
  await nextTick();
}

async function clickHelp(label: string) {
  helpButton(label).click();
  await nextTick();
}

describe('WorkspaceJobFailureDialog', () => {
  // Modals render into the app's #teleports element.
  beforeAll(() => {
    if (!document.querySelector('#teleports')) {
      const target = document.createElement('div');
      target.id = 'teleports';
      document.body.appendChild(target);
    }
  });

  describe('opening and closing', () => {
    it('opens titled "Workspace import failed", with a spinner and "Loading failure details…" while the jobs load', async () => {
      const held = holdJobs();
      const wrapper = await mountDialog();

      const showing = wrapper.vm.show(WORKSPACE_ID);
      await vi.waitFor(() => expect(isLoading()).toBe(true));

      expect(isOpen()).toBe(true);
      expect(title()).toBe('Workspace import failed');
      expect(message()).toBeUndefined();

      await held.answer(WORKSPACE_ID, HttpResponse.json([job()]));
      await showing;
      await nextTick();

      expect(isLoading()).toBe(false);
      expect(message()).toBe(FAILURE_MESSAGE);
    });

    it('asks for the jobs of the workspace it was shown for', async () => {
      const requested = serveJobs([job()]);
      const wrapper = await mountDialog();

      await show(wrapper, 42);

      expect(requested).toEqual(['42']);
    });

    it('has Close as its footer\'s only button, and Close closes it', async () => {
      await openOn([job()]);

      const footerButtons = [...document.querySelectorAll('.modal-footer button')] as HTMLButtonElement[];
      expect(footerButtons.map(button => button.textContent!.trim())).toEqual(['Close']);

      footerButtons[0]!.click();

      await vi.waitFor(() => expect(isOpen()).toBe(false));
    });
  });

  describe('which job it shows', () => {
    it('shows a failed import\'s message, then its failed step, error code, job type, job ID and last update, but never its request', async () => {
      await openOn([job()]);

      expect(message()).toBe(FAILURE_MESSAGE);
      expect(details()).toEqual([
        ['Failed step', 'Create Changeset'],
        ['Error code', 'STEP_EXECUTION_FAILED'],
        ['Job type', 'workspace-import'],
        ['Job ID', '2'],
        ['Last updated', new Date('2026-08-14T10:02:42.972197Z').toLocaleString()]
      ]);
      expect(dialogText()).not.toContain('must-not-be-rendered');
    });

    it('treats an import with status "failed" as failed, even when it comes after other jobs', async () => {
      await openOn([
        succeeded({ id: 9, job_type: 'workspace-export' }),
        job({
          id: 4,
          status: 'failed',
          current_task: 'Import OSM data',
          response: { message: 'The import timed out.', success: true, messageCode: 'TIMEOUT' }
        })
      ]);

      expect(message()).toBe('The import timed out.');
      expect(detail('Job ID')).toBe('4');
      expect(detail('Error code')).toBe('TIMEOUT');
    });

    it('counts a failed file import ("workspace-import-file") as a failed import', async () => {
      await openOn([
        succeeded({ id: 9, job_type: 'workspace-export' }),
        job({ id: 5, job_type: 'workspace-import-file' })
      ]);

      expect(detail('Job ID')).toBe('5');
      expect(detail('Job type')).toBe('workspace-import-file');
    });

    it('shows the list\'s first job when no import failed', async () => {
      await openOn([
        succeeded({ id: 9, job_type: 'workspace-export', current_task: 'Upload' }),
        succeeded({ id: 3 })
      ]);

      expect(message()).toBe('Workspace created.');
      expect(detail('Job ID')).toBe('9');
      expect(detail('Job type')).toBe('workspace-export');
      expect(detail('Failed step')).toBe('Upload');
    });

    it('shows the list\'s first job when only an earlier import failed, as it looks only at the first import', async () => {
      await openOn([
        succeeded({ id: 3 }),
        job({ id: 2 })
      ]);

      expect(detail('Job ID')).toBe('3');
      expect(message()).toBe('Workspace created.');
    });
  });

  describe('missing details', () => {
    it('shows "The import failed without an error message." and an "Unknown" error code for a job with no response', async () => {
      await openOn([job({ status: 'failed', response: null })]);

      expect(message()).toBe(NO_MESSAGE);
      expect(detail('Error code')).toBe('Unknown');
    });

    it('shows the fallbacks for a response with no message or error code, and "Unknown" for a missing failed step', async () => {
      await openOn([job({
        current_task: null,
        response: { success: false } as WorkspaceJob['response']
      })]);

      expect(message()).toBe(NO_MESSAGE);
      expect(detail('Failed step')).toBe('Unknown');
      expect(detail('Error code')).toBe('Unknown');
    });
  });

  describe('Last updated', () => {
    // Away from UTC, a timestamp read as local time would show a different hour.
    afterEach(() => {
      vi.unstubAllEnvs();
    });

    it('reads a timestamp with no zone as UTC and shows it in local time', async () => {
      vi.stubEnv('TZ', 'Asia/Tokyo');
      const expected = new Date('2026-08-14T10:02:42.972197Z').toLocaleString();
      expect(expected).not.toBe(new Date('2026-08-14T10:02:42.972197').toLocaleString());

      await openOn([job({ updated_at: '2026-08-14T10:02:42.972197' })]);

      expect(detail('Last updated')).toBe(expected);
    });

    it('honors a timestamp\'s own zone, as an offset or Z', async () => {
      vi.stubEnv('TZ', 'Asia/Tokyo');
      const wrapper = await openOn([job({ updated_at: '2026-08-14T10:02:42+02:00' })]);

      expect(detail('Last updated')).toBe(new Date('2026-08-14T08:02:42Z').toLocaleString());

      serveJobs([job({ updated_at: '2026-08-14T10:02:42Z' })]);
      await show(wrapper);

      expect(detail('Last updated')).toBe(new Date('2026-08-14T10:02:42Z').toLocaleString());
    });

    it('shows a timestamp it can\'t read as sent', async () => {
      await openOn([job({ updated_at: 'not-a-date' })]);

      expect(detail('Last updated')).toBe('not-a-date');
    });
  });

  it('warns "No job details are available for this workspace." when there are no jobs', async () => {
    await openOn([]);

    expect(alert('warning')).toBe('No job details are available for this workspace.');
    expect(details()).toEqual([]);
    expect(alert('danger')).toBeUndefined();
  });

  describe('a failed request', () => {
    it('shows the API\'s error message in a danger alert', async () => {
      serveJobsError(() => HttpResponse.json(
        { detail: 'User does not have permissions to view jobs in that workspace.' },
        { status: 403 }
      ));
      const wrapper = await mountDialog();

      await show(wrapper);

      expect(alert('danger')).toBe('User does not have permissions to view jobs in that workspace.');
      expect(details()).toEqual([]);
      expect(isLoading()).toBe(false);
    });

    it('shows "Failed to load import failure details." when the response carries no message', async () => {
      serveJobsError(() => new HttpResponse(null, { status: 500 }));
      const wrapper = await mountDialog();

      await show(wrapper);

      expect(alert('danger')).toBe('Failed to load import failure details.');
    });
  });

  describe('showing again before the first request settles', () => {
    it('ignores the first workspace\'s jobs when they arrive last', async () => {
      const held = holdJobs();
      const wrapper = await mountDialog();
      const first = wrapper.vm.show(1);
      const second = wrapper.vm.show(2);

      await held.answer(2, HttpResponse.json([job({ id: 22, workspace_id: 2 })]));
      await second;
      await nextTick();
      expect(detail('Job ID')).toBe('22');
      expect(isLoading()).toBe(false);

      await held.answer(1, HttpResponse.json([job({ id: 11, workspace_id: 1 })]));
      await first;
      await nextTick();

      expect(detail('Job ID')).toBe('22');
    });

    it('keeps the spinner, not the first workspace\'s jobs, until the latest request settles', async () => {
      const held = holdJobs();
      const wrapper = await mountDialog();
      const first = wrapper.vm.show(1);
      const second = wrapper.vm.show(2);

      await held.answer(1, HttpResponse.json([job({ id: 11, workspace_id: 1 })]));
      await first;
      await nextTick();
      expect(isLoading()).toBe(true);
      expect(details()).toEqual([]);

      await held.answer(2, HttpResponse.json([job({ id: 22, workspace_id: 2 })]));
      await second;
      await nextTick();

      expect(isLoading()).toBe(false);
      expect(detail('Job ID')).toBe('22');
    });

    it('ignores the first workspace\'s error', async () => {
      const held = holdJobs();
      const wrapper = await mountDialog();
      const first = wrapper.vm.show(1);
      const second = wrapper.vm.show(2);

      await held.answer(2, HttpResponse.json([job({ id: 22, workspace_id: 2 })]));
      await second;
      await held.answer(1, HttpResponse.json({ detail: 'Workspace 1 is gone.' }, { status: 404 }));
      await first;
      await nextTick();

      expect(alert('danger')).toBeUndefined();
      expect(detail('Job ID')).toBe('22');
    });

    it('shows the latest workspace\'s error, not the first workspace\'s jobs', async () => {
      const held = holdJobs();
      const wrapper = await mountDialog();
      const first = wrapper.vm.show(1);
      const second = wrapper.vm.show(2);

      await held.answer(1, HttpResponse.json([job({ id: 11, workspace_id: 1 })]));
      await first;
      await held.answer(2, HttpResponse.json({ detail: 'Workspace 2 is gone.' }, { status: 404 }));
      await second;
      await nextTick();

      expect(alert('danger')).toBe('Workspace 2 is gone.');
      expect(details()).toEqual([]);
    });
  });

  describe('help tooltips', () => {
    it.each(Object.keys(HELP))('hovering %s shows its explanation, which its aria-describedby points to, and leaving hides it', async (label) => {
      await openOn([job()]);

      await fire(label, 'pointerenter');
      expect(tooltips()).toEqual([HELP[label]]);
      expect(description(label)).toBe(HELP[label]);

      await fire(label, 'pointerleave');
      expect(tooltips()).toEqual([]);
      expect(helpButton(label).hasAttribute('aria-describedby')).toBe(false);
    });

    it.each(Object.keys(HELP))('focusing %s shows its explanation, and blurring hides it', async (label) => {
      await openOn([job()]);

      await focusHelp(label);
      expect(tooltips()).toEqual([HELP[label]]);
      expect(description(label)).toBe(HELP[label]);

      await blurHelp(label);
      expect(tooltips()).toEqual([]);
    });

    it.each(Object.keys(HELP))('clicking %s shows its explanation', async (label) => {
      await openOn([job()]);

      await clickHelp(label);

      expect(tooltips()).toEqual([HELP[label]]);
      expect(description(label)).toBe(HELP[label]);
    });

    it('shows one explanation at a time, and leaving a label hides only its own', async () => {
      await openOn([job()]);

      await fire('Failed step', 'pointerenter');
      await focusHelp('Error code');

      expect(tooltips()).toEqual([HELP['Error code']]);
      expect(description('Error code')).toBe(HELP['Error code']);
      expect(helpButton('Failed step').hasAttribute('aria-describedby')).toBe(false);

      await fire('Failed step', 'pointerleave');

      expect(tooltips()).toEqual([HELP['Error code']]);
    });

    it('clears the explanation when the dialog closes', async () => {
      await openOn([job()]);
      await fire('Job type', 'pointerenter');
      expect(tooltips()).toEqual([HELP['Job type']]);

      (document.querySelector('.modal-footer button') as HTMLButtonElement).click();

      // The modal emits hidden once its closing transition ends.
      await vi.waitFor(() => {
        expect(isOpen()).toBe(false);
        expect(tooltips()).toEqual([]);
      });
    });

    it('clears the explanation when shown again', async () => {
      const wrapper = await openOn([job()]);
      await fire('Job ID', 'pointerenter');
      expect(tooltips()).toEqual([HELP['Job ID']]);

      await show(wrapper);

      expect(detail('Job ID')).toBe('2');
      expect(tooltips()).toEqual([]);
    });
  });
});
