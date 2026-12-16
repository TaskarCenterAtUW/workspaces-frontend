import type { Feature, Polygon } from 'geojson';

export type WorkspaceId = number;
export type WorkspaceType = 'osw' | 'pathways' | 'flex';
export type WorkspaceAppAccess = 0 | 1 | 2;
export type WorkspaceRole = 'lead' | 'validator' | 'contributor';

// Where a workspace's data import stands:
//   queued      → waiting to start ("Queued")
//   in-progress → running ("Importing")
//   completed   → done ("Ready")
//   failed      → didn't work ("Failed")
//   NA          → a blank workspace, nothing to import
//   empty       → the API couldn't tell us
export type WorkspaceImportStatus = 'NA' | 'queued' | 'failed' | 'in-progress' | 'completed' | 'empty';

export interface WorkspaceJobResponse {
  message: string;
  success: boolean;
  messageCode: string;
}

export interface WorkspaceJob {
  job_type: string;
  request: Record<string, unknown>;
  id: number;
  current_task: string | null;
  response: WorkspaceJobResponse | null;
  created_at: string;
  status: string;
  updated_at: string;
  current_task_status: string | null;
  workspace_id: WorkspaceId;
}

// Map view centered on the workspace's data. Not returned by the API — it is
// computed client-side from the workspace bbox and attached once the dashboard
// map emits `center-loaded` (see components/dashboard/Map.vue), so it is optional.
export interface WorkspaceCenter {
  zoom: number;
  latitude: number;
  longitude: number;
}

export interface Workspace {
  id: WorkspaceId;
  type: WorkspaceType;
  title: string;
  description?: string;
  tdeiRecordId?: string;
  tdeiProjectGroupId: string;
  tdeiServiceId?: string;
  tdeiMetadata?: string;
  createdAt: Date;
  updatedAt?: Date;
  createdBy: string;
  createdByName: string;
  externalAppAccess: WorkspaceAppAccess;
  kartaViewToken?: string;
  autoFlagReview?: boolean;
  overrideConflicts?: boolean;
  role?: WorkspaceRole;
  center?: WorkspaceCenter;
  projectsCount?: number | null;
  membersCount?: number | null;
  importStatus?: WorkspaceImportStatus | null;
}

export interface WorkspaceCreation {
  type: WorkspaceType;
  title: string;
  description?: string;
  tdeiRecordId?: string;
  tdeiProjectGroupId: string;
  tdeiServiceId?: string;
  tdeiMetadata?: string;
  createdBy?: string;
  createdByName?: string;
}

// The area an OSM import covers. Always one polygon (one outer ring, no
// holes, no multi-part shapes), in plain longitude/latitude.
export type OsmRegionBoundary = Feature<Polygon>;

// How the user picked the area: drew a polygon, searched, or uploaded a file.
// Sent along just so the backend can record it.
export type OsmRegionBoundarySource = 'polygon' | 'search' | 'upload';

// What we send to POST /workspaces/from-osm (not built yet on the backend,
// see docs/osm-region-import-api.md). The backend creates the workspace and
// queues a job that pulls in the OSM data inside `boundary`.
export interface WorkspaceOsmRegionCreation {
  type: WorkspaceType;
  title: string;
  tdeiProjectGroupId: string;
  boundary: OsmRegionBoundary;
  boundarySource: OsmRegionBoundarySource;
  // The place's name, only when the area came from a search.
  placeName?: string;
  createdBy?: string;
  createdByName?: string;
}

export interface WorkspaceOsmRegionCreationResult {
  workspaceId: WorkspaceId;
  // The import job's id, if the API sends one back.
  jobId?: number;
}

export interface WorkspaceTitleAvailabilityRequest {
  title: string;
  tdeiProjectGroupId: string;
}

export interface WorkspaceTitleAvailability {
  available: boolean;
}

export interface WorkspaceCreateCheckRequest {
  type: WorkspaceType;
  tdeiProjectGroupId: string;
  tdeiRecordId?: string;
}

export interface WorkspaceCreateCheck {
  canCreate: boolean;
  reason?: string | null;
}

export interface WorkspacePatch {
  title?: string;
  description?: string;
  externalAppAccess?: WorkspaceAppAccess;
  autoFlagReview?: boolean;
  overrideConflicts?: boolean;
}

export type QuestSettingsType = 'NONE' | 'JSON' | 'URL';

export interface QuestSettingsPatch {
  type: QuestSettingsType;
  definition?: string;
  url?: string;
}

export interface QuestSettings extends QuestSettingsPatch {
  workspace_id: WorkspaceId;
  modified_at: Date;
  modified_by: string;
  modified_by_name: string;
}

// The campaign linked to a team. Its code goes into the team's invite QR.
export interface WorkspaceTeamCampaign {
  id: string;
  code: string;
}

export interface WorkspaceTeam {
  id: number;
  name: string;
  member_count: number;
  // Only leads get this. It's null for everyone else, and for teams without
  // a campaign. Optional because older backends don't send it.
  campaign?: WorkspaceTeamCampaign | null;
}

// What the invite page loads. Anyone with the team's campaign code can read it,
// even people outside the project group.
export interface TeamInvite {
  workspaceId: number;
  workspaceTitle: string;
  teamId: number;
  teamName: string;
  projectGroupId: string;
  // Null if TDEI couldn't give us the group's name.
  projectGroupName: string | null;
  // False if the code has expired or been turned off.
  campaignActive: boolean;
  campaignName: string | null;
  campaignValidFrom: string | null;
  campaignValidTo: string | null;
  // Whether the user is already in the project group, and already on the team.
  alreadyInProjectGroup: boolean;
  alreadyOnTeam: boolean;
}

export interface User {
  id: number;
  auth_uid: string;
  email: string;
  display_name: string;
}

export interface WorkspaceMember {
  user: User;
  role: WorkspaceRole;
}
