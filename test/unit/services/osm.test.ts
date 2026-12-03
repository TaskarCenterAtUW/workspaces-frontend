import { delay, http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BaseHttpClientError } from '~/services/http';
import { workspacesClient } from '~/services/index';
import { OsmApiClient, OsmApiClientError } from '~/services/osm';
import { server } from '../../mocks/server';

import type { TdeiClient } from '~/services/tdei';

// Written to the @test unit outline in services/osm.ts, against the real client
// over MSW.

// getWorkspaceBbox asks the workspaces client, which it imports when called.
vi.mock('~/services/index', () => ({ workspacesClient: { getWorkspaceBbox: vi.fn() } }));

const getWorkspaceBbox = vi.mocked(workspacesClient.getWorkspaceBbox);

afterEach(() => {
  vi.restoreAllMocks();
  getWorkspaceBbox.mockReset();
});

// Run protected requests with a test token while keeping the real HTTP client.
const tdeiClient = {
  sendProtectedRequest: async (
    request: (accessToken: string) => Promise<Response>
  ) => await request('test-access-token'),
  auth: { complete: false, accessToken: '', subject: 'user-1', email: 'tester@example.com', displayName: 'Tester' }
} as unknown as TdeiClient;

const OSM_API_BASE = 'http://api.test/osm/api/0.6/';
const EXPORT_BBOX = '-122.4,47.6,-122.2999999,47.7000001';

// A minimal but real osmChange document: one created node carrying a tag and a
// timestamp, so we can assert both the parsed structure and the Date coercion.
const OSM_CHANGE_XML = `<osmChange version="0.6">
  <create>
    <node id="1" lat="47.6" lon="-122.3" version="1" changeset="42" timestamp="2026-07-01T00:00:00Z" user="tester" uid="9">
      <tag k="highway" v="crossing"/>
    </node>
  </create>
</osmChange>`;

function makeClient() {
  return new OsmApiClient(OSM_API_BASE, tdeiClient);
}

/** A client whose export bbox is EXPORT_BBOX. */
function withBbox(client: OsmApiClient) {
  vi.spyOn(client, 'getExportBbox').mockResolvedValue(EXPORT_BBOX);
  return client;
}

function stubDownload(xml: string = OSM_CHANGE_XML) {
  server.use(
    http.get(`${OSM_API_BASE}changeset/:id/download`, () =>
      HttpResponse.text(xml, { headers: { 'Content-Type': 'application/xml' } })
    )
  );
}

interface RecordedRequest {
  method: string;
  url: string;
  headers: Headers;
  body: string;
}

/** Answers every OSM API request with `respond`, recording each request. */
function recordRequests(respond: (request: Request) => Response = () => HttpResponse.text('')) {
  const requests: RecordedRequest[] = [];
  server.use(
    http.all(`${OSM_API_BASE}*`, async ({ request }) => {
      requests.push({ method: request.method, url: request.url, headers: request.headers, body: await request.clone().text() });
      return respond(request);
    })
  );
  return requests;
}

/** An answer each method can read. */
function answerFor(request: Request): Response {
  const path = new URL(request.url).pathname;
  if (path.endsWith('/comment.json')) return HttpResponse.json(null);
  if (path.endsWith('.json')) return HttpResponse.json({ features: [] });
  if (path.endsWith('/download')) return HttpResponse.text(OSM_CHANGE_XML);
  if (path.endsWith('/changeset/create')) return HttpResponse.text('1');
  return HttpResponse.text('');
}

/** A TDEI client whose session expired: its first attempt fails, and it retries with a new token. */
function refreshingTdeiClient() {
  return {
    sendProtectedRequest: async (send: (accessToken: string) => Promise<Response>) => {
      await send('old-token').catch(() => undefined);
      return await send('new-token');
    }
  } as unknown as TdeiClient;
}

// @test unit: every OSM API request goes out through the TDEI client's sendProtectedRequest, carrying Authorization: Bearer <the token it supplies for that attempt> (so the retry after a session refresh carries the new token) and credentials 'include'; Accept is */* and Content-Type text/plain unless a bullet below says otherwise, with getElementFull, getChangeset, getChangesetComments, postNoteComment, getNotes and getWorkspaceData asking for application/json; every call except provisionUser, createWorkspace and deleteWorkspace sends X-Workspace: <workspace id>
describe('OsmApiClient requests', () => {
  const anything = { accept: '*/*', contentType: 'text/plain' };
  const json = { accept: 'application/json', contentType: 'text/plain' };
  const xml = { accept: 'application/xml', contentType: 'text/plain' };
  const calls: [string, (client: OsmApiClient) => Promise<unknown>, { accept: string; contentType: string }, string | null][] = [
    ['provisionUser', client => client.provisionUser(), { accept: '*/*', contentType: 'application/json' }, null],
    ['createWorkspace', client => client.createWorkspace(7), anything, null],
    ['deleteWorkspace', client => client.deleteWorkspace(7), anything, null],
    ['getElementFull', client => client.getElementFull(7, 'way', 3), json, '7'],
    ['listChangesets', client => client.listChangesets(7), anything, '7'],
    ['getChangeset', client => client.getChangeset(7, 5), json, '7'],
    ['getChangesetComments', client => client.getChangesetComments(7, 5), json, '7'],
    ['postChangesetComment', client => client.postChangesetComment(7, 5, 'nice work'), anything, '7'],
    ['postNoteComment', client => client.postNoteComment(7, 9, 'thanks'), json, '7'],
    ['getNotes', client => client.getNotes(7, true), json, '7'],
    ['downloadOsmChange', client => client.downloadOsmChange(7, 5), xml, '7'],
    ['createChangeset', client => client.createChangeset(7), anything, '7'],
    ['uploadChangeset', client => client.uploadChangeset(7, 5, '<osmChange/>'), { accept: '*/*', contentType: 'application/xml' }, '7'],
    ['closeChangeset', client => client.closeChangeset(7, 5), anything, '7'],
    ['getWorkspaceData', client => withBbox(client).getWorkspaceData(7), json, '7'],
    ['exportWorkspaceXml', client => withBbox(client).exportWorkspaceXml(7), xml, '7']
  ];

  it.each(calls)('%s sends the Bearer token with credentials, and its own headers', async (_name, call, types, workspace) => {
    const requests = recordRequests(answerFor);
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    await call(makeClient());

    expect(requests.map(({ headers }) => ({
      authorization: headers.get('Authorization'),
      accept: headers.get('Accept'),
      contentType: headers.get('Content-Type'),
      workspace: headers.get('X-Workspace')
    }))).toEqual([{ authorization: 'Bearer test-access-token', ...types, workspace }]);
    expect(fetchSpy.mock.calls.map(([, init]) => init?.credentials)).toEqual(['include']);
  });

  it('sends each attempt with the token it was given, so a retry after a refresh carries the new one', async () => {
    let attempts = 0;
    const requests = recordRequests(() => (++attempts === 1 ? new HttpResponse(null, { status: 401 }) : HttpResponse.text('')));

    await new OsmApiClient(OSM_API_BASE, refreshingTdeiClient()).createWorkspace(7);

    expect(requests.map(request => request.headers.get('Authorization'))).toEqual(['Bearer old-token', 'Bearer new-token']);
  });
});

// @test unit: a non-2xx OSM response rejects with OsmApiClientError carrying the Response, message "OSM API request failed: <statusText> (<url>)", including the OSM server's answer to the retry after a refresh; a failed session refresh (before the request, or after the OSM server answered 401) and a network error reject with that same error, not an OsmApiClientError
describe('OsmApiClient errors', () => {
  it('reports a failed OSM request as an OSM API error', async () => {
    server.use(
      http.delete(`${OSM_API_BASE}workspaces/7`, () => new HttpResponse(null, { status: 500, statusText: 'Server Error' }))
    );

    const error = await makeClient().deleteWorkspace(7).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(OsmApiClientError);
    expect((error as OsmApiClientError).response.status).toBe(500);
    expect((error as OsmApiClientError).message).toBe(`OSM API request failed: Server Error (${OSM_API_BASE}workspaces/7)`);
  });

  it('reports the OSM server\'s answer to the retry after a refresh as an OSM API error', async () => {
    let attempts = 0;
    server.use(
      http.delete(`${OSM_API_BASE}workspaces/7`, () => new HttpResponse(null, { status: ++attempts === 1 ? 401 : 500 }))
    );

    const error = await new OsmApiClient(OSM_API_BASE, refreshingTdeiClient()).deleteWorkspace(7).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(OsmApiClientError);
    expect((error as OsmApiClientError).response.status).toBe(500);
  });

  it('passes a failed session refresh through rather than as the OSM server\'s answer', async () => {
    // The refresh fails before the OSM request is sent, so nothing here came
    // from the OSM server.
    const refreshFailure = new BaseHttpClientError(new Response(null, { status: 503 }));
    const client = new OsmApiClient(OSM_API_BASE, {
      sendProtectedRequest: async () => {
        throw refreshFailure;
      }
    } as unknown as TdeiClient);

    await expect(client.deleteWorkspace(7)).rejects.toBe(refreshFailure);
  });

  it('passes through a refresh that fails after the OSM server answered 401', async () => {
    // The OSM 401 has already been recorded by then, so only telling the two
    // errors apart, not merely noticing that a request was sent, keeps the
    // refresh failure from being reported as the OSM server's answer.
    server.use(
      http.delete(`${OSM_API_BASE}workspaces/7`, () => new HttpResponse(null, { status: 401 }))
    );

    const refreshFailure = new BaseHttpClientError(new Response(null, { status: 503 }));
    const client = new OsmApiClient(OSM_API_BASE, {
      sendProtectedRequest: async (send: (accessToken: string) => Promise<Response>) => {
        await send('expired-token').catch(() => undefined);
        throw refreshFailure;
      }
    } as unknown as TdeiClient);

    await expect(client.deleteWorkspace(7)).rejects.toBe(refreshFailure);
  });

  it('passes a network error through as it is', async () => {
    const networkError = new TypeError('Failed to fetch');
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(networkError);

    await expect(makeClient().deleteWorkspace(7)).rejects.toBe(networkError);
  });
});

// @test unit: auth is the TDEI client's auth store; clone(signal) keeps the API URL and TDEI client, and its requests abort with that signal (with the original client's signal when none is given)
describe('OsmApiClient auth and clone', () => {
  function stubEndlessCreate() {
    server.use(
      http.put(`${OSM_API_BASE}workspaces/7`, async () => {
        await delay('infinite');
        return HttpResponse.text('');
      })
    );
  }

  it('reads auth from the TDEI client', () => {
    expect(makeClient().auth).toBe(tdeiClient.auth);
  });

  it('clones with the same API URL and TDEI client', async () => {
    const requests = recordRequests();
    const tdei = {
      sendProtectedRequest: async (send: (accessToken: string) => Promise<Response>) => await send('clone-token'),
      auth: { subject: 'user-2' }
    } as unknown as TdeiClient;
    const clone = new OsmApiClient(OSM_API_BASE, tdei).clone();

    await clone.createWorkspace(7);

    expect(requests.map(request => [request.url, request.headers.get('Authorization')]))
      .toEqual([[`${OSM_API_BASE}workspaces/7`, 'Bearer clone-token']]);
    expect(clone.auth).toBe(tdei.auth);
  });

  it('aborts a clone\'s requests with the signal it was given', async () => {
    stubEndlessCreate();
    const controller = new AbortController();

    const request = makeClient().clone(controller.signal).createWorkspace(7);
    controller.abort();

    await expect(request).rejects.toHaveProperty('name', 'AbortError');
  });

  it('aborts a clone\'s requests with the original client\'s signal when given none', async () => {
    stubEndlessCreate();
    const controller = new AbortController();

    const request = new OsmApiClient(OSM_API_BASE, tdeiClient, controller.signal).clone().createWorkspace(7);
    controller.abort();

    await expect(request).rejects.toHaveProperty('name', 'AbortError');
  });
});

// @test unit: provisionUser PUTs user/<auth subject> with JSON { email, display_name } from the TDEI auth store (Content-Type application/json); createWorkspace PUTs and deleteWorkspace DELETEs workspaces/<id>, with no body
describe('OsmApiClient users and workspaces', () => {
  it('provisions the signed-in user with their email and display name', async () => {
    const requests = recordRequests();

    await makeClient().provisionUser();

    expect(requests.map(request => [request.method, request.url, request.headers.get('Content-Type'), JSON.parse(request.body)]))
      .toEqual([['PUT', `${OSM_API_BASE}user/user-1`, 'application/json', { email: 'tester@example.com', display_name: 'Tester' }]]);
  });

  it('creates and deletes a workspace, with no body', async () => {
    const requests = recordRequests();

    await makeClient().createWorkspace(7);
    await makeClient().deleteWorkspace(7);

    expect(requests.map(request => [request.method, request.url, request.body])).toEqual([
      ['PUT', `${OSM_API_BASE}workspaces/7`, ''],
      ['DELETE', `${OSM_API_BASE}workspaces/7`, '']
    ]);
  });
});

// @test unit: getWorkspaceBbox returns workspacesClient.getWorkspaceBbox(id); getExportBbox formats it as "minLon,minLat,maxLon,maxLat" with the max lon and lat grown by 0.0000001, or returns undefined when the workspace has no bbox
describe('OsmApiClient bounding boxes', () => {
  const bbox = { min_lon: -122.4, min_lat: 47.6, max_lon: -122.3, max_lat: 47.7 };

  it('gets the workspace\'s bbox from the workspaces client', async () => {
    getWorkspaceBbox.mockResolvedValue(bbox);

    await expect(makeClient().getWorkspaceBbox(7)).resolves.toBe(bbox);
    expect(getWorkspaceBbox).toHaveBeenCalledWith(7);
  });

  it('exports a bbox grown at its max lon and lat', async () => {
    getWorkspaceBbox.mockResolvedValue(bbox);

    const [minLon, minLat, maxLon, maxLat] = (await makeClient().getExportBbox(7))!.split(',').map(Number);

    expect([minLon, minLat]).toEqual([-122.4, 47.6]);
    expect(maxLon).toBeCloseTo(-122.2999999, 10);
    expect(maxLat).toBeCloseTo(47.7000001, 10);
  });

  it('has no export bbox for a workspace with no bbox', async () => {
    getWorkspaceBbox.mockResolvedValue(undefined);

    await expect(makeClient().getExportBbox(7)).resolves.toBeUndefined();
  });
});

// @test unit: getElementFull GETs node/<id>.json for a node and <type>/<id>/full.json for a way or relation, returning the response's elements ([] when absent)
describe('OsmApiClient.getElementFull', () => {
  it.each([
    ['node', 'node/5.json'],
    ['way', 'way/5/full.json'],
    ['relation', 'relation/5/full.json']
  ] as const)('gets a %s from %s', async (type, path) => {
    const elements = [{ type: 'node', id: 5 }];
    const requests = recordRequests(() => HttpResponse.json({ elements }));

    await expect(makeClient().getElementFull(7, type, 5)).resolves.toEqual(elements);
    expect(requests.map(request => request.url)).toEqual([`${OSM_API_BASE}${path}`]);
  });

  it('returns no elements when the response has none', async () => {
    recordRequests(() => HttpResponse.json({}));

    await expect(makeClient().getElementFull(7, 'way', 5)).resolves.toEqual([]);
  });
});

// @test unit: listChangesets GETs changesets.json with from/to as whole-second UTC times (e.g. 2026-11-01T00:00:00Z), user, order and limit, each only when given (no "?" when none), converts each changeset's created_at and closed_at to Dates (an open changeset, which has no closed_at, is still returned, with closed_at an Invalid Date), and returns [] when the body has no changesets
describe('OsmApiClient.listChangesets', () => {
  it('sends date, contributor, and limit filters as query parameters', async () => {
    let requestedUrl = '';
    server.use(
      http.get(`${OSM_API_BASE}changesets.json`, ({ request }) => {
        requestedUrl = request.url;
        return HttpResponse.json({ changesets: [] });
      })
    );

    await makeClient().listChangesets(1, {
      from: new Date('2026-11-01T00:00:00Z'),
      to: new Date('2026-11-12T23:59:59Z'),
      user: 18247,
      limit: 100
    });

    const query = new URL(requestedUrl).searchParams;
    expect(query.get('from')).toBe('2026-11-01T00:00:00Z');
    expect(query.get('to')).toBe('2026-11-12T23:59:59Z');
    expect(query.get('user')).toBe('18247');
    expect(query.get('limit')).toBe('100');
  });

  it('sends the order, and only the parameters given', async () => {
    const requests = recordRequests(() => HttpResponse.json({ changesets: [] }));

    await makeClient().listChangesets(1, { order: 'oldest', from: new Date('2026-11-01T00:00:00.250Z') });
    await makeClient().listChangesets(1);

    expect(requests.map(request => request.url)).toEqual([
      `${OSM_API_BASE}changesets.json?from=2026-11-01T00%3A00%3A00Z&order=oldest`,
      `${OSM_API_BASE}changesets.json`
    ]);
  });

  it('returns changesets with Date times, an open one\'s closed_at an Invalid Date', async () => {
    recordRequests(() => HttpResponse.json({
      changesets: [
        { id: 1, created_at: '2026-07-01T00:00:00Z', closed_at: '2026-07-01T01:00:00Z' },
        { id: 2, created_at: '2026-07-02T00:00:00Z' }
      ]
    }));

    const [closed, open] = await makeClient().listChangesets(1);

    expect(closed!.created_at).toEqual(new Date('2026-07-01T00:00:00Z'));
    expect(closed!.closed_at).toEqual(new Date('2026-07-01T01:00:00Z'));
    expect(open!.id).toBe(2);
    expect(open!.created_at).toEqual(new Date('2026-07-02T00:00:00Z'));
    expect(open!.closed_at).toBeInstanceOf(Date);
    expect(Number.isNaN(open!.closed_at.getTime())).toBe(true);
  });

  it('returns no changesets when the body has none', async () => {
    recordRequests(() => HttpResponse.json({}));

    await expect(makeClient().listChangesets(1)).resolves.toEqual([]);
  });
});

// @test unit: getChangeset GETs changeset/<id>.json, adding include_discussion=true when asked, with created_at, closed_at (an Invalid Date while the changeset is open) and each comment's date as Dates, or returns undefined when the body has no changeset; getChangesetComments asks for the discussion and returns its comments, [] when there are none or there is no changeset
describe('OsmApiClient.getChangeset', () => {
  it('asks for the discussion only when told to', async () => {
    const requests = recordRequests(() => HttpResponse.json({}));

    await makeClient().getChangeset(1, 5);
    await makeClient().getChangeset(1, 5, true);

    expect(requests.map(request => request.url)).toEqual([
      `${OSM_API_BASE}changeset/5.json`,
      `${OSM_API_BASE}changeset/5.json?include_discussion=true`
    ]);
  });

  it('returns the changeset with Date times, closed_at an Invalid Date while it\'s open', async () => {
    recordRequests(() => HttpResponse.json({
      changeset: {
        id: 5,
        created_at: '2026-07-01T00:00:00Z',
        comments: [{ id: 1, text: 'looks good', user: 'alice', date: '2026-07-01T00:30:00Z' }]
      }
    }));

    const changeset = (await makeClient().getChangeset(1, 5, true))!;

    expect(changeset.created_at).toEqual(new Date('2026-07-01T00:00:00Z'));
    expect(Number.isNaN(changeset.closed_at.getTime())).toBe(true);
    expect(changeset.comments![0]!.date).toEqual(new Date('2026-07-01T00:30:00Z'));
  });

  it('returns undefined when the body has no changeset', async () => {
    recordRequests(() => HttpResponse.json({}));

    await expect(makeClient().getChangeset(1, 5)).resolves.toBeUndefined();
  });
});

describe('OsmApiClient.getChangesetComments', () => {
  it('requests the changeset with the discussion and returns its comments', async () => {
    const urls: string[] = [];
    server.use(
      http.get(`${OSM_API_BASE}changeset/5.json`, ({ request }) => {
        urls.push(request.url);
        return HttpResponse.json({
          changeset: {
            id: 5,
            created_at: '2026-07-01T00:00:00Z',
            closed_at: '2026-07-01T01:00:00Z',
            comments: [
              { id: 1, text: 'looks good', user: 'alice', date: '2026-07-01T00:30:00Z' }
            ]
          }
        });
      })
    );

    const comments = await makeClient().getChangesetComments(1, 5);

    // The comments only come back when the changeset is fetched with the flag.
    expect(urls.some(u => u.includes('include_discussion=true'))).toBe(true);
    expect(comments).toHaveLength(1);
    expect(comments[0]!.text).toBe('looks good');
    expect(comments[0]!.date).toBeInstanceOf(Date);
  });

  // Regression: the review discussion used to gate the fetch on the list
  // payload's comments_count; getChangesetComments itself must simply return []
  // when the changeset carries no comments.
  it('returns an empty array when the changeset has no comments', async () => {
    server.use(
      http.get(`${OSM_API_BASE}changeset/5.json`, () =>
        HttpResponse.json({
          changeset: { id: 5, created_at: '2026-07-01T00:00:00Z', closed_at: '2026-07-01T01:00:00Z' }
        })
      )
    );

    await expect(makeClient().getChangesetComments(1, 5)).resolves.toEqual([]);
  });

  it('returns an empty array when there is no changeset', async () => {
    recordRequests(() => HttpResponse.json({}));

    await expect(makeClient().getChangesetComments(1, 5)).resolves.toEqual([]);
  });
});

// @test unit: postChangesetComment POSTs changeset/<id>/comment?text=<URI-encoded message> with no body; postNoteComment POSTs notes/<id>/comment.json?text=<message> (form-encoded, spaces as +) and returns the updated note as an OsmNote, or undefined when the body is null
describe('OsmApiClient comment posting', () => {
  // Regression: the comment text must be sent in the query string, not a
  // multipart body. The OSM API only reads params[:text] from the query, and
  // this backend 401s a write whose text it can't find.
  it('posts a changeset comment with the message text as a query parameter', async () => {
    const requests = recordRequests();

    await makeClient().postChangesetComment(1, 5, 'nice work & more');

    expect(requests.map(request => [request.method, request.url, request.body]))
      .toEqual([['POST', `${OSM_API_BASE}changeset/5/comment?text=nice%20work%20%26%20more`, '']]);
  });

  it('posts a note comment to the notes endpoint with the message text as a query parameter', async () => {
    const urls: string[] = [];
    server.use(
      // postNoteComment hits the `.json` endpoint and parses the returned
      // GeoJSON Feature, so the stub must respond with a valid note feature.
      http.post(`${OSM_API_BASE}notes/9/comment.json`, ({ request }) => {
        urls.push(request.url);
        return HttpResponse.json({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [-122.3, 47.6] },
          properties: {
            id: 9,
            status: 'open',
            date_created: '2026-07-01T00:00:00Z',
            comments: [
              { text: 'thanks for flagging', user: 'tester', date: '2026-07-01T00:30:00Z' }
            ]
          }
        });
      })
    );

    const note = await makeClient().postNoteComment(1, 9, 'thanks for flagging');

    // URLSearchParams encodes the space as `+`, not `%20`.
    expect(urls.some(u => u.includes('text=thanks+for+flagging'))).toBe(true);
    expect(note).toEqual({
      id: 9,
      status: 'open',
      lat: 47.6,
      lon: -122.3,
      created_at: new Date('2026-07-01T00:00:00Z'),
      comments: [{ text: 'thanks for flagging', user: 'tester', date: new Date('2026-07-01T00:30:00Z') }]
    });
  });

  it('returns undefined for a note comment answered with null', async () => {
    recordRequests(() => HttpResponse.json(null));

    await expect(makeClient().postNoteComment(1, 9, 'thanks')).resolves.toBeUndefined();
  });
});

// @test unit: getNotes GETs notes/search.json with limit=10000 and closed=-1 (closed notes too) or closed=0 (open only), plus from/to (whole-second UTC) and user when given, and maps each feature to { id, status, lat, lon, created_at, comments }, with Dates for created_at and each comment's date
describe('OsmApiClient.getNotes', () => {
  it('sends date and contributor filters as query parameters', async () => {
    let requestedUrl = '';
    server.use(
      http.get(`${OSM_API_BASE}notes/search.json`, ({ request }) => {
        requestedUrl = request.url;
        return HttpResponse.json({ type: 'FeatureCollection', features: [] });
      })
    );

    await makeClient().getNotes(1, false, {
      from: new Date('2026-11-01T00:00:00Z'),
      to: new Date('2026-11-12T23:59:59Z'),
      user: 18247
    });

    const query = new URL(requestedUrl).searchParams;
    expect(query.get('closed')).toBe('0');
    expect(query.get('from')).toBe('2026-11-01T00:00:00Z');
    expect(query.get('to')).toBe('2026-11-12T23:59:59Z');
    expect(query.get('user')).toBe('18247');
  });

  it('asks for up to 10000 notes, closed ones too, and maps each to a note', async () => {
    const requests = recordRequests(() => HttpResponse.json({
      type: 'FeatureCollection',
      features: [{
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [-122.3, 47.6] },
        properties: {
          id: 3,
          status: 'closed',
          date_created: '2026-07-01T00:00:00Z',
          comments: [{ text: 'fixed', user: 'tester', date: '2026-07-02T00:00:00Z' }]
        }
      }]
    }));

    const notes = await makeClient().getNotes(1, true);

    expect(requests.map(request => request.url)).toEqual([`${OSM_API_BASE}notes/search.json?limit=10000&closed=-1`]);
    expect(notes).toEqual([{
      id: 3,
      status: 'closed',
      lat: 47.6,
      lon: -122.3,
      created_at: new Date('2026-07-01T00:00:00Z'),
      comments: [{ text: 'fixed', user: 'tester', date: new Date('2026-07-02T00:00:00Z') }]
    }]);
  });
});

// @test unit: downloadOsmChange GETs changeset/<id>/download with Accept: application/xml and returns the XML text; getOsmChange parses it into create/modify/delete element lists with Date timestamps
describe('OsmApiClient.getOsmChange', () => {
  it('downloads a changeset\'s osmChange XML as text', async () => {
    const requests = recordRequests(() => HttpResponse.text(OSM_CHANGE_XML));

    await expect(makeClient().downloadOsmChange(1, 777)).resolves.toBe(OSM_CHANGE_XML);
    expect(requests.map(request => request.url)).toEqual([`${OSM_API_BASE}changeset/777/download`]);
  });

  // Regression: parseOsmChangeXml is async (it resolves a Promise once the
  // streaming sax parse completes). Using it without `await` left a Promise
  // here, which JSON.stringify's to "{}", the bug that made the exported
  // changesets/{id}.json empty even when the .osc had content.
  it('parses the downloaded osmChange XML into a populated object', async () => {
    stubDownload();

    const osmChange = await makeClient().getOsmChange(1, 777);

    expect(JSON.stringify(osmChange)).not.toBe('{}');
    expect(osmChange.create).toHaveLength(1);

    const element = osmChange.create![0]!;
    expect(element.type).toBe('node');
    expect(element.tags).toEqual({ highway: 'crossing' });
  });

  // The same missing `await` also silently skipped getOsmChange's normalization
  // loop (it iterated the Promise, not the elements), so timestamps stayed raw
  // strings. With the await, each element.timestamp is coerced to a Date.
  it('normalizes each element timestamp into a Date', async () => {
    stubDownload();

    const osmChange = await makeClient().getOsmChange(1, 777);

    const element = osmChange.create![0]!;
    expect(element.timestamp).toBeInstanceOf(Date);
    expect(element.timestamp.toISOString()).toBe('2026-07-01T00:00:00.000Z');
  });

  it('parses modified and deleted elements too, with Date timestamps', async () => {
    stubDownload(`<osmChange version="0.6">
  <modify>
    <way id="2" version="3" changeset="42" timestamp="2026-07-02T00:00:00Z" user="tester" uid="9">
      <nd ref="1"/>
      <tag k="highway" v="footway"/>
    </way>
  </modify>
  <delete>
    <node id="3" lat="47.6" lon="-122.3" version="2" changeset="42" timestamp="2026-07-03T00:00:00Z" user="tester" uid="9"/>
  </delete>
</osmChange>`);

    const osmChange = await makeClient().getOsmChange(1, 777);

    expect(osmChange.modify!.map(element => [element.type, element.id, element.timestamp])).toEqual([
      ['way', 2, new Date('2026-07-02T00:00:00Z')]
    ]);
    expect(osmChange.delete!.map(element => [element.type, element.id, element.timestamp])).toEqual([
      ['node', 3, new Date('2026-07-03T00:00:00Z')]
    ]);
  });
});

// @test unit: createChangeset PUTs changeset/create with an <osm><changeset> holding a <tag k v> per tag (workspace=<id>, created_by=TDEI Workspaces, then the given tags, which win) and resolves the new changeset's id as a number
describe('OsmApiClient.createChangeset', () => {
  it('creates a changeset tagged with the workspace, the app, and the given tags', async () => {
    const requests = recordRequests(() => HttpResponse.text('777'));

    const id = await makeClient().createChangeset(7, { comment: 'Fix crossings', created_by: 'Rapid' });

    expect(id).toBe(777);
    expect(requests.map(request => [request.method, request.url])).toEqual([['PUT', `${OSM_API_BASE}changeset/create`]]);
    const doc = new DOMParser().parseFromString(requests[0]!.body, 'application/xml');
    expect(doc.documentElement.nodeName).toBe('osm');
    expect([...doc.querySelectorAll('osm > changeset > tag')].map(tag => [tag.getAttribute('k'), tag.getAttribute('v')])).toEqual([
      ['workspace', '7'],
      ['created_by', 'Rapid'],
      ['comment', 'Fix crossings']
    ]);
  });

  it('tags a changeset with the workspace and the app when given no tags', async () => {
    const requests = recordRequests(() => HttpResponse.text('778'));

    await makeClient().createChangeset(7);

    const doc = new DOMParser().parseFromString(requests[0]!.body, 'application/xml');
    expect([...doc.querySelectorAll('changeset > tag')].map(tag => [tag.getAttribute('k'), tag.getAttribute('v')])).toEqual([
      ['workspace', '7'],
      ['created_by', 'TDEI Workspaces']
    ]);
  });
});

// @test unit: uploadChangeset POSTs the osmChange XML to changeset/<id>/upload as application/xml and returns the response text; closeChangeset PUTs changeset/<id>/close
describe('OsmApiClient changeset upload', () => {
  it('uploads the osmChange XML and returns the response text', async () => {
    const osmChange = '<osmChange version="0.6"><create/></osmChange>';
    const diffResult = '<diffResult version="0.6"/>';
    const requests = recordRequests(() => HttpResponse.text(diffResult));

    await expect(makeClient().uploadChangeset(7, 5, osmChange)).resolves.toBe(diffResult);
    expect(requests.map(request => [request.method, request.url, request.headers.get('Content-Type'), request.body]))
      .toEqual([['POST', `${OSM_API_BASE}changeset/5/upload`, 'application/xml', osmChange]]);
  });

  it('closes a changeset', async () => {
    const requests = recordRequests();

    await makeClient().closeChangeset(7, 5);

    expect(requests.map(request => [request.method, request.url])).toEqual([['PUT', `${OSM_API_BASE}changeset/5/close`]]);
  });
});

// @test unit: getWorkspaceData GETs map.json?bbox=<export bbox> and returns its elements ([] when absent) with Date timestamps; exportWorkspaceXml GETs map?bbox=<export bbox> with Accept: application/xml and returns the body as a Blob; with no bbox neither makes a request: [] and an application/xml Blob of an empty <osm version="0.6" generator="TDEI Workspaces"/>
describe('OsmApiClient.getWorkspaceData', () => {
  it('gets the elements in the workspace\'s export bbox, with Date timestamps', async () => {
    const requests = recordRequests(() => HttpResponse.json({
      elements: [{ type: 'node', id: 1, timestamp: '2026-07-01T00:00:00Z' }]
    }));

    const elements = await withBbox(makeClient()).getWorkspaceData(7);

    expect(requests.map(request => request.url)).toEqual([`${OSM_API_BASE}map.json?bbox=${EXPORT_BBOX}`]);
    expect(elements).toEqual([{ type: 'node', id: 1, timestamp: new Date('2026-07-01T00:00:00Z') }]);
  });

  it('returns no elements when the response has none', async () => {
    recordRequests(() => HttpResponse.json({}));

    await expect(withBbox(makeClient()).getWorkspaceData(7)).resolves.toEqual([]);
  });

  it('exports the workspace\'s export bbox as an XML Blob', async () => {
    const osm = '<osm version="0.6"><node id="1"/></osm>';
    const requests = recordRequests(() => HttpResponse.text(osm));

    const blob = await withBbox(makeClient()).exportWorkspaceXml(7);

    expect(requests.map(request => request.url)).toEqual([`${OSM_API_BASE}map?bbox=${EXPORT_BBOX}`]);
    expect(blob).toBeInstanceOf(Blob);
    expect(await blob.text()).toBe(osm);
  });

  // The API reports no bounding box for a workspace that has never held a
  // node, and the archive export reads such a workspace legitimately, so this
  // must not throw.
  it('reads an empty workspace as no elements rather than failing', async () => {
    const client = makeClient();

    vi.spyOn(client, 'getExportBbox').mockResolvedValue(undefined);

    await expect(client.getWorkspaceData(1)).resolves.toEqual([]);
  });

  it('exports an empty workspace as an empty document rather than failing', async () => {
    const client = makeClient();

    vi.spyOn(client, 'getExportBbox').mockResolvedValue(undefined);

    const blob = await client.exportWorkspaceXml(1);

    expect(blob.type).toBe('application/xml');
    expect(await blob.text()).toBe('<?xml version="1.0" encoding="UTF-8"?>\n<osm version="0.6" generator="TDEI Workspaces"/>\n');
  });

  it('does not request map data when there is no bounding box', async () => {
    const client = makeClient();
    const requests = recordRequests();

    vi.spyOn(client, 'getExportBbox').mockResolvedValue(undefined);

    await client.getWorkspaceData(1);
    await client.exportWorkspaceXml(1);

    expect(requests).toEqual([]);
  });
});
