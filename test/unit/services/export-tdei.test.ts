import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TdeiExporter, TdeiExporterContext } from '~/services/export/tdei';
import { TdeiClientError } from '~/services/tdei';
import { server } from '../../mocks/server';
import { aWorkspace, TEST_API_BASE } from '../../mocks/fixtures';

import type { OsmApiClient } from '~/services/osm';
import type { TdeiClient } from '~/services/tdei';
import type { Workspace } from '~/types/workspaces';

// The fixture is shaped like the API response, which sends null for fields
// the client type declares optional:
const workspace = {
  ...aWorkspace,
  type: 'osw',
  tdeiServiceId: 'service-1'
} as unknown as Workspace;

function makeExporter(bbox: unknown) {
  const osmClient = {
    getWorkspaceBbox: vi.fn().mockResolvedValue(bbox),
    // Stops the export at the first step past the checks, so a test can tell
    // whether it got that far without stubbing the whole upload:
    exportWorkspaceXml: vi.fn().mockRejectedValue(new Error('reached the export'))
  };
  const tdeiClient = {
    convertDataset: vi.fn(),
    uploadOswDataset: vi.fn()
  };
  const exporter = new TdeiExporter(
    tdeiClient as unknown as TdeiClient,
    osmClient as unknown as OsmApiClient,
    new TdeiExporterContext()
  );

  return { exporter, osmClient, tdeiClient };
}

describe('TdeiExporter.upload', () => {
  it('refuses a workspace with no bounding box before exporting anything', async () => {
    const { exporter, osmClient, tdeiClient } = makeExporter(undefined);

    await exporter.upload(workspace, { } as never);

    expect(exporter.context.error).toContain('holds no data, so there is nothing to export');
    expect(osmClient.exportWorkspaceXml).not.toHaveBeenCalled();
    expect(tdeiClient.convertDataset).not.toHaveBeenCalled();
    expect(tdeiClient.uploadOswDataset).not.toHaveBeenCalled();
  });

  it('reuses the bounding box it checked as the dataset area', async () => {
    const { exporter, osmClient } = makeExporter({
      min_lon: -122.4,
      min_lat: 47.6,
      max_lon: -122.2,
      max_lat: 47.8
    });
    const metadata: Record<string, unknown> = { };

    await exporter.upload(workspace, metadata as never);

    expect(osmClient.getWorkspaceBbox).toHaveBeenCalledTimes(1);
    expect(osmClient.exportWorkspaceXml).toHaveBeenCalledWith(workspace.id);
    expect(exporter.context.error).not.toContain('holds no data');
    expect(metadata.dataset_area).toMatchObject({ type: 'FeatureCollection' });
  });

  it('keeps a dataset area the user already supplied', async () => {
    const { exporter } = makeExporter({ min_lon: 1, min_lat: 2, max_lon: 3, max_lat: 4 });
    const area = { type: 'FeatureCollection', features: [] };
    const metadata: Record<string, unknown> = { dataset_area: area };

    await exporter.upload(workspace, metadata as never);

    expect(metadata.dataset_area).toBe(area);
  });
});

const BBOX = { min_lon: -122.4, min_lat: 47.6, max_lon: -122.2, max_lat: 47.8 };
const CONVERT_URL = `${TEST_API_BASE}tdei/osw/convert`;
const UPLOAD_URL = `${TEST_API_BASE}tdei/osw/upload/${aWorkspace.tdeiProjectGroupId}/service-1`;

// TDEI's refusal as its client throws it: an error carrying the response to a
// request MSW answers like this.
async function tdeiRefusal(url: string, reply: () => Response): Promise<TdeiClientError> {
  server.use(http.post(url, reply));
  return new TdeiClientError(await fetch(url, { method: 'POST' }));
}

// The error shown when TDEI refuses the upload like this.
async function uploadErrorFor(reply: () => Response): Promise<string | null> {
  const { exporter, osmClient, tdeiClient } = makeExporter(BBOX);
  osmClient.exportWorkspaceXml.mockResolvedValue('<osm version="0.6"/>');
  tdeiClient.convertDataset.mockResolvedValue(new Blob(['osw-zip']));
  tdeiClient.uploadOswDataset.mockRejectedValue(await tdeiRefusal(UPLOAD_URL, reply));

  await exporter.upload(workspace, {} as never);

  expect(tdeiClient.uploadOswDataset).toHaveBeenCalledTimes(1);
  return exporter.context.error;
}

// --- from services/export/tdei.ts -------------------------------------------
// @test unit: when TDEI refuses a request, context.error is the step's prefix ("Failed to collect changesets: ",
//             "Conversion job failed: ", "TDEI rejected the upload: ", else "Unexpected error: ") and the server's
//             reason, read as services/http.ts reads it (a JSON detail or message, or a plain-text body, at most
//             300 characters), else the error's own message, "TDEI request failed: <status text> (<url>)", when
//             the body gives none, such as a proxy's HTML error page
describe('TdeiExporter.upload when TDEI refuses', () => {
  beforeEach(() => {
    // upload() logs the failure for its stack trace.
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.mocked(console.error).mockRestore();
  });

  it('gives TDEI\'s plain-text reason after "TDEI rejected the upload: "', async () => {
    await expect(uploadErrorFor(() => HttpResponse.text(
      'A dataset with version 1.0.0 already exists for this service.',
      { status: 400, statusText: 'Bad Request' }
    ))).resolves.toBe('TDEI rejected the upload: A dataset with version 1.0.0 already exists for this service.');
  });

  it('gives TDEI\'s JSON reason', async () => {
    await expect(uploadErrorFor(() => HttpResponse.json(
      { code: 400, message: 'Metadata validation failed: dataset_version is required' },
      { status: 400, statusText: 'Bad Request' }
    ))).resolves.toBe('TDEI rejected the upload: Metadata validation failed: dataset_version is required');
  });

  it('gives the error\'s status line, not the markup, for a proxy\'s HTML error page', async () => {
    await expect(uploadErrorFor(() => HttpResponse.html(
      '<html><head><title>502 Bad Gateway</title></head><body><h1>502 Bad Gateway</h1></body></html>',
      { status: 502, statusText: 'Bad Gateway' }
    ))).resolves.toBe(`TDEI rejected the upload: TDEI request failed: Bad Gateway (${UPLOAD_URL})`);
  });

  it('cuts a reason over 300 characters to its first 299 and "…"', async () => {
    const reason = `Dataset validation failed: ${'abcdefghij'.repeat(40)}`;

    await expect(uploadErrorFor(() => HttpResponse.text(reason, { status: 400 })))
      .resolves.toBe(`TDEI rejected the upload: ${reason.slice(0, 299)}…`);
  });

  it('keeps the prefix of the step TDEI refused: a refused conversion reads "Conversion job failed: <reason>"', async () => {
    const { exporter, osmClient, tdeiClient } = makeExporter(BBOX);
    osmClient.exportWorkspaceXml.mockResolvedValue('<osm version="0.6"/>');
    tdeiClient.convertDataset.mockRejectedValue(await tdeiRefusal(CONVERT_URL, () => HttpResponse.text(
      'The OSM file could not be converted.',
      { status: 400, statusText: 'Bad Request' }
    )));

    await exporter.upload(workspace, {} as never);

    expect(exporter.context.error).toBe('Conversion job failed: The OSM file could not be converted.');
    expect(tdeiClient.uploadOswDataset).not.toHaveBeenCalled();
  });
});
