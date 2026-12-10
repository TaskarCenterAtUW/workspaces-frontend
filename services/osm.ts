// Test outline → generated in test/unit/services/osm.test.ts
// @test unit: every OSM API request goes out through the TDEI client's sendProtectedRequest, carrying Authorization: Bearer <the token it supplies for that attempt> (so the retry after a session refresh carries the new token) and credentials 'include'; Accept is */* and Content-Type text/plain unless a bullet below says otherwise, with getElementFull, getChangeset, getChangesetComments, postNoteComment, getNotes and getWorkspaceData asking for application/json; every call except provisionUser, createWorkspace and deleteWorkspace sends X-Workspace: <workspace id>
// @test unit: a non-2xx OSM response rejects with OsmApiClientError carrying the Response, message "OSM API request failed: <statusText> (<url>)", including the OSM server's answer to the retry after a refresh; a failed session refresh (before the request, or after the OSM server answered 401) and a network error reject with that same error, not an OsmApiClientError
// @test unit: auth is the TDEI client's auth store; clone(signal) keeps the API URL and TDEI client, and its requests abort with that signal (with the original client's signal when none is given)
// @test unit: provisionUser PUTs user/<auth subject> with JSON { email, display_name } from the TDEI auth store (Content-Type application/json); createWorkspace PUTs and deleteWorkspace DELETEs workspaces/<id>, with no body
// @test unit: getWorkspaceBbox returns workspacesClient.getWorkspaceBbox(id); getExportBbox formats it as "minLon,minLat,maxLon,maxLat" with the max lon and lat grown by 0.0000001, or returns undefined when the workspace has no bbox
// @test unit: getElementFull GETs node/<id>.json for a node and <type>/<id>/full.json for a way or relation, returning the response's elements ([] when absent)
// @test unit: listChangesets GETs changesets.json with from/to as whole-second UTC times (e.g. 2026-11-01T00:00:00Z), user, order and limit, each only when given (no "?" when none), converts each changeset's created_at and closed_at to Dates (an open changeset, which has no closed_at, is still returned, with closed_at an Invalid Date), and returns [] when the body has no changesets
// @test unit: getChangeset GETs changeset/<id>.json, adding include_discussion=true when asked, with created_at, closed_at (an Invalid Date while the changeset is open) and each comment's date as Dates, or returns undefined when the body has no changeset; getChangesetComments asks for the discussion and returns its comments, [] when there are none or there is no changeset
// @test unit: postChangesetComment POSTs changeset/<id>/comment?text=<URI-encoded message> with no body; postNoteComment POSTs notes/<id>/comment.json?text=<message> (form-encoded, spaces as +) and returns the updated note as an OsmNote, or undefined when the body is null
// @test unit: getNotes GETs notes/search.json with limit=10000 and closed=-1 (closed notes too) or closed=0 (open only), plus from/to (whole-second UTC) and user when given, and maps each feature to { id, status, lat, lon, created_at, comments }, with Dates for created_at and each comment's date
// @test unit: downloadOsmChange GETs changeset/<id>/download with Accept: application/xml and returns the XML text; getOsmChange parses it into create/modify/delete element lists with Date timestamps
// @test unit: createChangeset PUTs changeset/create with an <osm><changeset> holding a <tag k v> per tag (workspace=<id>, created_by=TDEI Workspaces, then the given tags, which win) and resolves the new changeset's id as a number
// @test unit: uploadChangeset POSTs the osmChange XML to changeset/<id>/upload as application/xml and returns the response text; closeChangeset PUTs changeset/<id>/close
// @test unit: getWorkspaceData GETs map.json?bbox=<export bbox> and returns its elements ([] when absent) with Date timestamps; exportWorkspaceXml GETs map?bbox=<export bbox> with Accept: application/xml and returns the body as a Blob; with no bbox neither makes a request: [] and an application/xml Blob of an empty <osm version="0.6" generator="TDEI Workspaces"/>

import parseOsmChangeXml from '@osmcha/osmchange-parser';
import type { Feature, FeatureCollection, Point } from 'geojson';

import {
  BaseHttpClient,
  BaseHttpClientError,
  type FetchConfig,
  type HttpBody,
  withBearerToken,
} from '~/services/http';
import * as xml from '~/util/xml';

import type { ICancelableClient } from '~/services/loading';
import type { TdeiClient } from '~/services/tdei';
import { OSMCHANGE_ACTION_TYPES } from '~/types/osm';
import type {
  OsmChange,
  OsmChangeset,
  OsmChangesetComment,
  OsmElement,
  OsmElementType,
  OsmNote,
  OsmTags,
} from '~/types/osm';
import type { WorkspaceId } from '~/types/workspaces';

function noteFeatureToEntity(feature: Feature): OsmNote {
  const geometry = feature.geometry as Point;
  const properties = feature.properties ?? { };

  for (const comment of properties.comments) {
    comment.date = new Date(comment.date);
  }

  return {
    id: properties.id,
    status: properties.status,
    lat: geometry.coordinates[1] ?? 0,
    lon: geometry.coordinates[0] ?? 0,
    created_at: new Date(properties.date_created),
    comments: properties.comments,
  };
}

function notesGeoJsonToEntities(geoJson: FeatureCollection): OsmNote[] {
  return geoJson.features.map(noteFeatureToEntity);
}

export class OsmApiClientError extends Error {
  response: Response;

  constructor(response: Response) {
    super(`OSM API request failed: ${response.statusText} (${response.url})`);
    this.response = response;
  }
}

export class OsmApiClient extends BaseHttpClient implements ICancelableClient {
  #tdeiClient: TdeiClient;

  constructor(
    apiUrl: string,
    tdeiClient: TdeiClient,
    signal?: AbortSignal
  ) {
    super(apiUrl, signal);

    this.#tdeiClient = tdeiClient;

    // OSM API can return XML or JSON based on the header or file extension:
    this._requestHeaders['Accept'] = '*/*';
    this._requestHeaders['Content-Type'] = 'text/plain';
  }

  get auth() {
    return this.#tdeiClient.auth;
  }

  clone(signal?: AbortSignal) {
    return new OsmApiClient(
      this._baseUrl,
      this.#tdeiClient,
      signal ?? this._abortSignal
    );
  }

  async provisionUser() {
    const body = {
      email: this.auth.email,
      display_name: this.auth.displayName
    };

    await this._put(`user/${this.auth.subject}`, body, {
      headers: { 'Content-Type': 'application/json' }
    });
  }

  async createWorkspace(workspaceId: WorkspaceId) {
    await this._put(`workspaces/${workspaceId}`);
  }

  async deleteWorkspace(workspaceId: WorkspaceId) {
    await this._delete(`workspaces/${workspaceId}`);
  }

  async getWorkspaceBbox(workspaceId: WorkspaceId) {
    // The workspace bbox lives on the v1 tasking API, owned by WorkspacesClient.
    // OsmApiClient is constructed before workspacesClient (which depends on it),
    // so we resolve the singleton lazily at call time to avoid the import cycle.
    const { workspacesClient } = await import('~/services/index');
    return workspacesClient.getWorkspaceBbox(workspaceId);
  }

  async getExportBbox(id: number) {
    const bbox = await this.getWorkspaceBbox(id);

    if (bbox === undefined) {
      return undefined
    }

    // Passing the exact bounding box to the OSM map call may lose nodes on the
    // bounds. We grow the bounding box here to ensure that we export the whole
    // workspace. A bounding box of "-180,-90,180,90" covering the entire Earth
    // would be ideal, but this crashes CGImap's "map" endpoint as it allocates
    // memory for every tile in the coordinate space.
    //
    // TODO: consider implementing a dedicated endpoint for exporting the whole
    // workspace instead of reusing the existing "map" API.
    //
    const pad = 0.0000001;

    return `${bbox.min_lon},${bbox.min_lat},${bbox.max_lon + pad},${bbox.max_lat + pad}`;
  }

  /**
   * An element as it is now, with what it's made of: a node alone, or a way or
   * relation with its nodes (and a relation's member ways) — enough to draw it.
   */
  async getElementFull(workspaceId: WorkspaceId, type: OsmElementType, id: number): Promise<OsmElement[]> {
    const path = type === 'node' ? `node/${id}.json` : `${type}/${id}/full.json`;
    const response = await this._get(path, {
      headers: {
        'Accept': 'application/json',
        'X-Workspace': String(workspaceId),
      },
    });

    return (await response.json()).elements ?? [];
  }

  async listChangesets(
    workspaceId: WorkspaceId,
    params: {
      from?: Date;
      to?: Date;
      user?: number;
      order?: 'oldest' | 'newest';
      limit?: number;
    } = { }
  ): Promise<OsmChangeset[]> {
    const query = new URLSearchParams();

    if (params.from) {
      query.set('from', params.from.toISOString().replace(/\.\d{3}Z$/, 'Z'));
    }

    if (params.to) {
      query.set('to', params.to.toISOString().replace(/\.\d{3}Z$/, 'Z'));
    }

    if (params.user !== undefined) {
      query.set('user', String(params.user));
    }

    if (params.order) {
      query.set('order', params.order);
    }

    if (params.limit !== undefined) {
      query.set('limit', String(params.limit));
    }

    const search = query.size > 0 ? `?${query}` : '';
    const response = await this._get(`changesets.json${search}`, {
      headers: { 'X-Workspace': String(workspaceId) },
    });

    const changesets = (await response.json())?.changesets ?? [];

    for (const changeset of changesets) {
      changeset.created_at = new Date(changeset.created_at);
      changeset.closed_at = new Date(changeset.closed_at);
    }

    return changesets;
  }

  async getChangeset(
    workspaceId: WorkspaceId,
    changesetId: number,
    includeDiscussion: boolean = false,
  ): Promise<OsmChangeset | undefined> {
    let url = `changeset/${changesetId}.json`;

    if (includeDiscussion) {
      url += '?include_discussion=true';
    }

    const response = await this._get(url, {
      headers: {
        'Accept': 'application/json',
        'X-Workspace': String(workspaceId),
      },
    });

    const changeset = (await response.json())?.changeset;

    if (!changeset) {
      return;
    }

    changeset.created_at = new Date(changeset.created_at);
    changeset.closed_at = new Date(changeset.closed_at);

    for (const comment of changeset.comments ?? []) {
      comment.date = new Date(comment.date);
    }

    return changeset;
  }

  async downloadOsmChange(workspaceId: WorkspaceId, changesetId: number): Promise<string> {
    const response = await this._get(`changeset/${changesetId}/download`, {
      headers: {
        'Accept': 'application/xml',
        'X-Workspace': String(workspaceId),
      },
    });
    return await response.text();
  }

  async getOsmChange(workspaceId: WorkspaceId, changesetId: number): Promise<OsmChange> {
    const osmChange = await parseOsmChangeXml(await this.downloadOsmChange(workspaceId, changesetId));

    for (const type of OSMCHANGE_ACTION_TYPES) {
      for (const element of osmChange[type] ?? []) {
        element.timestamp = new Date(element.timestamp);
      }
    }

    return osmChange;
  }

  async createChangeset(workspaceId: WorkspaceId, tags: OsmTags = { }): Promise<number> {
    const doc = xml.parse('<osm><changeset></changeset></osm>');
    const changesetNode = doc.firstChild!.firstChild!;
    const changesetTags: OsmTags = {
      workspace: String(workspaceId),
      created_by: 'TDEI Workspaces',
      ...tags
    };

    // A for...in loop here could pollute this by walking the prototype chain:
    //
    for (const [k, v] of Object.entries(changesetTags)) {
      changesetNode.appendChild(xml.makeNode(doc, 'tag', { k, v }));
    }

    const body = xml.serialize(doc);
    const response = await this._put('changeset/create', body, {
      headers: { 'X-Workspace': String(workspaceId) },
    });

    return Number(await response.text());
  }

  async uploadChangeset(
    workspaceId: WorkspaceId,
    changesetId: number,
    changesetXml: string
  ) {
    const response = await this._post(`changeset/${changesetId}/upload`, changesetXml, {
      headers: {
        'Content-Type': 'application/xml',
        'X-Workspace': String(workspaceId),
      },
    });

    return await response.text();
  }

  async closeChangeset(workspaceId: WorkspaceId, changesetId: number): Promise<void> {
    await this._put(`changeset/${changesetId}/close`, undefined, {
      headers: { 'X-Workspace': String(workspaceId) }
    });
  }

  async getChangesetComments(
    workspaceId: WorkspaceId,
    changesetId: number,
  ): Promise<OsmChangesetComment[]> {
    // There is no OSM API that returns comments directly. We must request the
    // comments with the changeset:
    //
    const changeset = await this.getChangeset(workspaceId, changesetId, true);

    return changeset?.comments ?? [];
  }

  async postChangesetComment(
    workspaceId: WorkspaceId,
    changesetId: number,
    message: string,
  ): Promise<void> {
    await this._post(`changeset/${changesetId}/comment?text=${encodeURIComponent(message)}`, undefined, {
      headers: { 'X-Workspace': String(workspaceId) },
    });
  }

  async postNoteComment(
    workspaceId: WorkspaceId,
    noteId: number,
    message: string,
  ): Promise<OsmNote | undefined> {
    // OSM takes the note comment text as a query parameter and returns the
    // updated note (including the new comment) as a single GeoJSON Feature.
    const params = new URLSearchParams();
    params.append('text', message);

    const response = await this._post(`notes/${noteId}/comment.json?${params}`, undefined, {
      headers: {
        'Accept': 'application/json',
        'X-Workspace': String(workspaceId),
      },
    });

    const feature = await response.json();

    return feature ? noteFeatureToEntity(feature) : undefined;
  }

  async getNotes(
    workspaceId: WorkspaceId,
    includeClosed: boolean,
    filters: { from?: Date; to?: Date; user?: number } = {},
  ): Promise<OsmNote[]> {
    const params = new URLSearchParams();
    // Fetch the maximum number of notes:
    params.append('limit', '10000');
    // -1: all, 0: open only, > 0: days closed:
    params.append('closed', includeClosed ? '-1' : '0');

    if (filters.from) {
      params.set('from', filters.from.toISOString().replace(/\.\d{3}Z$/, 'Z'));
    }
    if (filters.to) {
      params.set('to', filters.to.toISOString().replace(/\.\d{3}Z$/, 'Z'));
    }
    if (filters.user !== undefined) {
      params.set('user', String(filters.user));
    }

    const response = await this._get(`notes/search.json?${params}`, {
      headers: {
        'Accept': 'application/json',
        'X-Workspace': String(workspaceId),
      },
    });

    return notesGeoJsonToEntities(await response.json());
  }

  async getWorkspaceData(workspaceId: WorkspaceId): Promise<OsmElement[]> {
    const bboxParam = await this.getExportBbox(workspaceId);

    if (bboxParam === undefined) {
      // The API reports no bounding box for a workspace that has never held a
      // node. The export paths archive an empty workspace legitimately, so this
      // reads as no elements rather than throwing:
      //
      return [];
    }

    const response = await this._get(`map.json?bbox=${bboxParam}`, {
      headers: {
        'Accept': 'application/json',
        'X-Workspace': String(workspaceId)
      }
    });

    const elements: OsmElement[] = (await response.json()).elements ?? [];

    // The API sends timestamps as strings. Every other method on this client
    // normalizes them here rather than leaving it to callers:
    //
    for (const element of elements) {
      element.timestamp = new Date(element.timestamp);
    }

    return elements;
  }

  async exportWorkspaceXml(workspaceId: WorkspaceId): Promise<Blob> {
    const bboxParam = await this.getExportBbox(workspaceId);

    if (bboxParam === undefined) {
      // Same case as `getWorkspaceData`: no bounding box means the workspace
      // has never held a node, and an empty document is its export:
      //
      return new Blob(
        ['<?xml version="1.0" encoding="UTF-8"?>\n<osm version="0.6" generator="TDEI Workspaces"/>\n'],
        { type: 'application/xml' }
      );
    }

    const response = await this._get(`map?bbox=${bboxParam}`, {
      headers: {
        'Accept': 'application/xml',
        'X-Workspace': String(workspaceId)
      }
    });

    return await response.blob();
  }

  override async _send(
    url: string,
    method: string,
    body?: HttpBody,
    config?: FetchConfig,
  ): Promise<Response> {
    // `sendProtectedRequest` may refresh the session before or between
    // attempts, and a failed refresh throws the TDEI API's response. Only the
    // error this client's own request threw is the OSM server's answer:
    //
    let osmFailure: unknown;

    try {
      const requestOptions: FetchConfig = {
        credentials: 'include',
        ...config,
      };

      return await this.#tdeiClient.sendProtectedRequest(accessToken =>
        super._send(
          url,
          method,
          body,
          withBearerToken(requestOptions, accessToken),
        ).catch((error: unknown) => {
          osmFailure = error;
          throw error;
        })
      );
    }
    catch (e: unknown) {
      if (e === osmFailure && e instanceof BaseHttpClientError) {
        throw new OsmApiClientError(e.response);
      }

      throw e;
    }
  }
}
