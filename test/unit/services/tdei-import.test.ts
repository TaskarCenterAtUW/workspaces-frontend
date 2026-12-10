import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { TdeiImporter, TdeiImporterContext } from '~/services/import/tdei';
import { WorkspacesClient } from '~/services/workspaces';
import { server } from '../../mocks/server';
import { PROJECT_GROUP_ID, TEST_API_BASE } from '../../mocks/fixtures';

import type { OsmApiClient } from '~/services/osm';
import type { TdeiClient } from '~/services/tdei';
import type { WorkspaceCreation } from '~/types/workspaces';

const WORKSPACES_URL = `${TEST_API_BASE}workspaces`;

// The real client runs end to end, MSW answering at fetch, so a refusal reaches
// the importer as the client throws it.
const tdeiClient = {
  sendProtectedRequest: async (
    request: (accessToken: string) => Promise<Response>
  ) => await request('test-access-token'),
  auth: { complete: false, accessToken: '' }
} as unknown as TdeiClient;

const workspace: WorkspaceCreation = {
  type: 'osw',
  title: 'Seattle Sidewalks',
  tdeiProjectGroupId: PROJECT_GROUP_ID,
  tdeiRecordId: '33333333-3333-4333-8333-333333333333'
};

// Imports the workspace with the API answering its creation like this, and
// gives the error the importer shows.
async function errorFor(reply: () => Response): Promise<string | undefined> {
  server.use(http.post(WORKSPACES_URL, reply));
  const importer = new TdeiImporter(
    new WorkspacesClient(TEST_API_BASE, tdeiClient, {} as OsmApiClient),
    new TdeiImporterContext()
  );

  await expect(importer.import({ ...workspace })).resolves.toBeUndefined();

  return importer.context.error;
}

// --- from services/import/tdei.ts -------------------------------------------
// @test unit: when the workspace can't be created, context.error reads "Unexpected error: <reason>": the server's
//             reason, read as services/http.ts reads it (a JSON detail or message, or a plain-text body, at most
//             300 characters), else the error's own message, "Workspaces request failed: <status text> (<url>)",
//             when the body gives none, such as a proxy's HTML error page; an error without a response, such as
//             a failed fetch, gives its text ("TypeError: Failed to fetch")
describe('TdeiImporter errors', () => {
  it('gives the server\'s JSON reason', async () => {
    await expect(errorFor(() => HttpResponse.json(
      { detail: 'You are not a member of this project group.' },
      { status: 403, statusText: 'Forbidden' }
    ))).resolves.toBe('Unexpected error: You are not a member of this project group.');
  });

  it('gives the server\'s plain-text reason', async () => {
    await expect(errorFor(() => HttpResponse.text(
      'The TDEI dataset could not be read.',
      { status: 422, statusText: 'Unprocessable Entity' }
    ))).resolves.toBe('Unexpected error: The TDEI dataset could not be read.');
  });

  it('gives the error\'s status line, not the markup, for a proxy\'s HTML error page', async () => {
    await expect(errorFor(() => HttpResponse.html(
      '<html><head><title>502 Bad Gateway</title></head><body><h1>502 Bad Gateway</h1></body></html>',
      { status: 502, statusText: 'Bad Gateway' }
    ))).resolves.toBe(`Unexpected error: Workspaces request failed: Bad Gateway (${WORKSPACES_URL})`);
  });

  it('gives the error\'s status line for a body with no Content-Type', async () => {
    await expect(errorFor(() => new HttpResponse(
      new TextEncoder().encode('workspace create failed'),
      { status: 500, statusText: 'Internal Server Error' }
    ))).resolves.toBe(`Unexpected error: Workspaces request failed: Internal Server Error (${WORKSPACES_URL})`);
  });

  it('cuts a reason over 300 characters to its first 299 and "…"', async () => {
    const reason = `The dataset failed validation: ${'abcdefghij'.repeat(40)}`;

    await expect(errorFor(() => HttpResponse.text(reason, { status: 400 })))
      .resolves.toBe(`Unexpected error: ${reason.slice(0, 299)}…`);
  });

  it('gives the text of an error without a response, such as a failed fetch', async () => {
    await expect(errorFor(() => HttpResponse.error())).resolves.toBe('Unexpected error: TypeError: Failed to fetch');
  });
});
