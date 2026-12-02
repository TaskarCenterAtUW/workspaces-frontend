import {
  BaseHttpClient,
  BaseHttpClientError,
  withBearerToken,
  type FetchConfig,
  type HttpBody,
} from '~/services/http';
import { buildPathwaysCsvArchive, fetchDerivedPathwaysDataset } from '~/services/pathways';
import { compareStringAsc } from '~/util/compare';

import type { ICancelableClient } from '~/services/loading';
import type { OsmApiClient } from '~/services/osm';
import type { TdeiAuthStore, TdeiClient } from '~/services/tdei';
import type { AugmentedDiff } from '~/types/adiff';
import type { OsmFixme } from '~/types/osm';
import type { BoundingBox } from '~/types/bbox';
import type { ImagerySettings } from '~/types/imagery';
import type {
  QuestSettings,
  QuestSettingsPatch,
  TeamInvite,
  User,
  Workspace,
  WorkspaceCreation,
  WorkspaceId,
  WorkspaceJob,
  WorkspaceMember,
  WorkspacePatch,
  WorkspaceRole,
  WorkspaceTeam,
  WorkspaceTeamCampaign,
  WorkspaceTitleAvailability,
  WorkspaceTitleAvailabilityRequest,
  WorkspaceCreateCheck,
  WorkspaceCreateCheckRequest,
} from '~/types/workspaces';

export function compareWorkspaceCreatedAtDesc(a: Workspace, b: Workspace) {
  return b.createdAt.getTime() - a.createdAt.getTime();
}

/**
 * The API is inconsistent about `tdeiMetadata`: some responses send it as a
 * JSON-encoded string, others as an already-parsed object. Tolerate both (and
 * malformed values) so we never call `JSON.parse` on a non-string — doing so
 * coerces the object to "[object Object]" and throws a SyntaxError.
 */
function parseTdeiMetadata(value: Workspace['tdeiMetadata']): unknown {
  if (value == null || value === '') return {};
  if (typeof value !== 'string') return value;

  try {
    return JSON.parse(value);
  }
  catch {
    return {};
  }
}

function parseWorkspaceTimestamp(value: Date | string): Date {
  if (value instanceof Date) {
    return value;
  }

  const hasTimezone = /(?:z|[+-]\d{2}:?\d{2})$/i.test(value);
  return new Date(hasTimezone ? value : `${value}Z`);
}

function normalizeWorkspace(workspace: Workspace): Workspace {
  return {
    ...workspace,
    createdAt: parseWorkspaceTimestamp(workspace.createdAt),
    updatedAt: parseWorkspaceTimestamp(workspace.updatedAt ?? workspace.createdAt),
    tdeiMetadata: parseTdeiMetadata(workspace.tdeiMetadata) as Workspace['tdeiMetadata'],
  };
}

export class WorkspacesClientError extends Error {
  response: Response;

  constructor(response: Response) {
    super(`Workspaces request failed: ${response.statusText} (${response.url})`);
    this.response = response;
  }
}

export interface DeleteWorkspaceResult {
  osmRequestSucceeded: boolean;
}

export class WorkspacesClient extends BaseHttpClient implements ICancelableClient {
  #tdeiClient: TdeiClient;
  #osmClient: OsmApiClient;

  constructor(
    apiUrl: string,
    tdeiClient: TdeiClient,
    osmClient: OsmApiClient,
    signal?: AbortSignal
  ) {
    super(apiUrl, signal);

    this.#tdeiClient = tdeiClient;
    this.#osmClient = osmClient;
  }

  get auth(): TdeiAuthStore {
    return this.#tdeiClient.auth;
  }

  clone(signal?: AbortSignal): WorkspacesClient {
    return new WorkspacesClient(
      this._baseUrl,
      this.#tdeiClient,
      this.#osmClient,
      signal ?? this._abortSignal
    );
  }

  async getMyWorkspaces(): Promise<Workspace[]> {
    const response = await this._get('workspaces/mine');
    const workspaces = (await response.json()) ?? [];

    return workspaces.map(normalizeWorkspace);
  }

  async getWorkspace(id: WorkspaceId): Promise<Workspace> {
    const response = await this._send(`workspaces/${id}`, 'GET');
    return normalizeWorkspace(await response.json());
  }

  async getWorkspaceBbox(id: WorkspaceId): Promise<BoundingBox | undefined> {
    const response = await this._send(`workspaces/${id}/bbox`, 'GET');

    if (response.status === 204) {
      return undefined;
    }

    // The v1 API returns coordinates already in decimal degrees.
    const bbox: BoundingBox | null = await response.json();

    if (!bbox || !isCompleteBbox(bbox)) {
      return undefined;
    }

    return bbox;
  }

  async getWorkspaceJobs(id: WorkspaceId): Promise<WorkspaceJob[]> {
    const response = await this._get(`workspaces/${id}/jobs`);

    return (await response.json()) ?? [];
  }

  async createWorkspace(workspace: WorkspaceCreation): Promise<WorkspaceId> {
    workspace.createdBy = this.#tdeiClient.auth.subject;
    workspace.createdByName = this.#tdeiClient.auth.displayName;

    const workspaceResponse = await this._post('workspaces', workspace);
    const body: unknown = await workspaceResponse.json();
    const workspaceId = (body as { workspaceId?: unknown } | null)?.workspaceId;

    // Checked because a failed commit rolls back by deleting this ID, and a
    // rollback must never be aimed at something the response did not name:
    //
    if (typeof workspaceId !== 'number' || !Number.isInteger(workspaceId)) {
      throw new Error('Workspace creation response did not include a valid integer workspace ID.');
    }

    return workspaceId;
  }

  /** Creates the workspace row and provisions its OSM database. */
  async createBlankWorkspace(workspace: WorkspaceCreation): Promise<WorkspaceId> {
    const workspaceId = await this.createWorkspace(workspace);

    try {
      await this.#osmClient.createWorkspace(workspaceId);
    }
    catch (error) {
      // The row exists now but has no OSM database behind it, so leaving it
      // would put an unusable workspace on the dashboard and every retry would
      // add another. The provisioning failure is the one to report, but a
      // failed rollback is logged rather than lost, since it leaves that
      // workspace behind:
      //
      try {
        await this.deleteWorkspace(workspaceId);
      }
      catch (rollbackError) {
        console.warn(`Rollback of workspace ${workspaceId} failed.`, rollbackError);
      }

      throw error;
    }

    return workspaceId;
  }

  async checkWorkspaceTitleAvailability(
    request: WorkspaceTitleAvailabilityRequest
  ): Promise<WorkspaceTitleAvailability> {
    const response = await this._post('workspaces/check', request);
    return await response.json();
  }

  // Asks the backend whether creating this workspace would be allowed, using
  // the same checks as the create call itself.
  async checkWorkspaceCreate(
    request: WorkspaceCreateCheckRequest
  ): Promise<WorkspaceCreateCheck> {
    const response = await this._post('workspaces/check-create', request);
    return await response.json();
  }

  async createWorkspaceFromFile(file: Blob, workspace: WorkspaceCreation): Promise<WorkspaceId> {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('type', workspace.type);
    formData.append('title', workspace.title);
    formData.append('tdeiProjectGroupId', workspace.tdeiProjectGroupId);
    if (workspace.description) {
      formData.append('description', workspace.description);
    }

    const workspaceResponse = await this._post('workspaces/from-file', formData);
    const body: unknown = await workspaceResponse.json();
    const responseBody = body !== null && typeof body === 'object'
      ? body as Record<string, unknown>
      : {};
    const workspaceId = responseBody.workspaceId ?? responseBody.id;

    if (typeof workspaceId !== 'number' || !Number.isInteger(workspaceId)) {
      throw new Error('Workspace creation response did not include a valid integer workspace ID.');
    }

    return workspaceId;
  }

  async updateWorkspace(id: WorkspaceId, workspaceDetails: WorkspacePatch): Promise<void> {
    await this._patch(`workspaces/${id}`, workspaceDetails);
  }

  async exportWorkspaceArchive(workspace: Workspace): Promise<Blob> {
    if (workspace.type === 'pathways') {
      // Built exactly as Export to TDEI builds it: on top of the dataset the
      // workspace came from (its levels and other GTFS files), if it still exists.
      const elements = await this.#osmClient.getWorkspaceData(workspace.id);
      const { files } = await fetchDerivedPathwaysDataset(this.#tdeiClient, workspace.tdeiRecordId);
      return await buildPathwaysCsvArchive(elements, files);
    }

    const osmXml = await this.#osmClient.exportWorkspaceXml(workspace.id);

    return await this.#tdeiClient.convertDataset(
      osmXml,
      'osm',
      'osw',
      workspace.tdeiProjectGroupId
    );
  }

  async deleteWorkspace(id: WorkspaceId): Promise<DeleteWorkspaceResult> {
    const [workspaceDelete, osmDelete] = await Promise.allSettled([
      this._delete(`workspaces/${id}`),
      this.#osmClient.deleteWorkspace(id),
    ]);
    if (workspaceDelete.status === 'rejected') {
      throw workspaceDelete.reason;
    }
    return { osmRequestSucceeded: osmDelete.status === 'fulfilled' };
  }

  async getLongFormQuestSettings(id: WorkspaceId): Promise<QuestSettings> {
    const response = await this._get(`workspaces/${id}/quests/long/settings`);

    return await response.json();
  }

  async saveLongFormQuestSettings(id: WorkspaceId, settings: QuestSettingsPatch): Promise<void> {
    await this._patch(`workspaces/${id}/quests/long/settings`, settings);
  }

  async getImagerySettings(id: WorkspaceId): Promise<ImagerySettings> {
    const response = await this._get(`workspaces/${id}/imagery/settings`);

    return await response.json();
  }

  async saveImageryDefSettings(id: WorkspaceId, settings: object): Promise<void> {
    await this._patch(`workspaces/${id}/imagery/settings`, settings);
  }

  async getTeams(id: WorkspaceId): Promise<WorkspaceTeam[]> {
    const response = await this._get(`workspaces/${id}/teams`);

    return (await response.json())
      .sort(compareStringAsc<WorkspaceTeam>(t => t.name));
  }

  async getTeam(id: WorkspaceId, teamId: number): Promise<WorkspaceTeam> {
    const response = await this._get(`workspaces/${id}/teams/${teamId}`);

    return await response.json();
  }

  // campaign: link a TDEI campaign (POC of the project group only). Left out,
  // the team has none.
  async createTeam(id: WorkspaceId, name: string, campaign?: WorkspaceTeamCampaign): Promise<number> {
    const response = await this._post(`workspaces/${id}/teams`, {
      name,
      ...teamCampaignFields(campaign)
    });

    return Number(await response.text());
  }

  // campaign: undefined keeps the team's campaign, null unlinks it (any lead),
  // and a value links it (POC of the project group only).
  async updateTeam(
    id: WorkspaceId,
    teamId: number,
    name: string,
    campaign?: WorkspaceTeamCampaign | null
  ): Promise<void> {
    await this._put(`workspaces/${id}/teams/${teamId}`, { name, ...teamCampaignFields(campaign) });
  }

  async deleteTeam(id: WorkspaceId, teamId: number): Promise<void> {
    await this._delete(`workspaces/${id}/teams/${teamId}`);
  }

  async getTeamMembers(id: WorkspaceId, teamId: number): Promise<User[]> {
    const response = await this._get(`workspaces/${id}/teams/${teamId}/members`);

    return (await response.json())
      .sort(compareStringAsc<User>(u => u.display_name));
  }

  // campaignCode comes from a team invite QR. With it, a user outside the
  // project group is added to the group (through TDEI) and then the team.
  // Without it, only project-group members may join. Safe to repeat.
  async joinTeam(id: WorkspaceId, teamId: number, campaignCode?: string): Promise<User> {
    const response = await this._post(
      `workspaces/${id}/teams/${teamId}/members`,
      campaignCode ? { campaignCode } : undefined
    );

    return await response.json();
  }

  // Read-only: loading an invite never changes membership; only joinTeam does,
  // after the user confirms. Authorized by the code, not by membership.
  async getTeamInvite(id: WorkspaceId, teamId: number, campaignCode: string): Promise<TeamInvite> {
    const query = new URLSearchParams({ code: campaignCode });
    const response = await this._get(`workspaces/${id}/teams/${teamId}/invite?${query}`);

    return await response.json();
  }

  async addToTeam(id: WorkspaceId, teamId: number, userId: number): Promise<void> {
    await this._put(`workspaces/${id}/teams/${teamId}/members/${userId}`);
  }

  async removeFromTeam(id: WorkspaceId, teamId: number, userId: number): Promise<void> {
    await this._delete(`workspaces/${id}/teams/${teamId}/members/${userId}`);
  }

  async getWorkspaceMembers(id: WorkspaceId): Promise<WorkspaceMember[]> {
    const response = await this._get(`workspaces/${id}/users`);
    const items: Array<User & { role: WorkspaceRole }> = await response.json();
    return items.map(item => ({
      user: {
        id: item.id,
        auth_uid: item.auth_uid,
        email: item.email,
        display_name: item.display_name,
      },
      role: item.role,
    }));
  }

  async assignRole(id: WorkspaceId, userUuid: string, role: WorkspaceRole): Promise<void> {
    await this._put(`workspaces/${id}/users/${userUuid}/role`, { role });
  }

  async removeRole(id: WorkspaceId, userUuid: string): Promise<void> {
    await this._delete(`workspaces/${id}/users/${userUuid}`);
  }

  async resolveChangeset(workspaceId: WorkspaceId, changesetId: number): Promise<void> {
    await this._put(`workspaces/${workspaceId}/changesets/${changesetId}/resolve`);
  }

  /** The workspace's elements with a `fixme` tag, newest first. */
  async getFixmes(workspaceId: WorkspaceId): Promise<OsmFixme[]> {
    const response = await this._send(`workspaces/${workspaceId}/fixmes`, 'GET');
    const fixmes: (Omit<OsmFixme, 'created_at'> & { timestamp: string })[] = await response.json();

    return fixmes.map(({ timestamp, ...fixme }) => ({ ...fixme, created_at: new Date(timestamp) }));
  }

  async getChangesetAdiff(workspaceId: WorkspaceId, changesetId: number): Promise<AugmentedDiff> {
    const response = await this._get(`workspaces/${workspaceId}/changesets/${changesetId}/adiff`);

    return await response.json();
  }

  override async _send(
    url: string,
    method: string,
    body?: HttpBody,
    config?: FetchConfig,
  ): Promise<Response> {
    try {
      return await this.#tdeiClient.sendProtectedRequest(accessToken =>
        super._send(url, method, body, withBearerToken(config, accessToken))
      );
    }
    catch (e: unknown) {
      if (e instanceof BaseHttpClientError) {
        throw new WorkspacesClientError(e.response);
      }

      throw e;
    }
  }
}

function isCompleteBbox(bbox: BoundingBox): boolean {
  return [bbox.min_lon, bbox.min_lat, bbox.max_lon, bbox.max_lat]
    .every(Number.isFinite);
}

// The campaign fields of a team create/update body. Both are sent together,
// both null to unlink, or neither to leave the team's campaign as it is.
function teamCampaignFields(campaign: WorkspaceTeamCampaign | null | undefined) {
  if (campaign === undefined) {
    return {};
  }

  return { campaignId: campaign?.id ?? null, campaignCode: campaign?.code ?? null };
}
