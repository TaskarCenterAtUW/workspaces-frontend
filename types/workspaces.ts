export type WorkspaceId = number;
export type WorkspaceType = 'osw' | 'pathways' | 'flex';
export type WorkspaceAppAccess = 0 | 1 | 2;
export type WorkspaceRole = 'lead' | 'validator' | 'contributor';
export type WorkspaceImportStatus = 'NA' | 'failed' | 'in-progress' | 'completed' | 'empty';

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

// The TDEI campaign (referral code) linked to a team. Its code goes in the
// team's invite QR. Schema: WorkspaceTeamCampaign.
export interface WorkspaceTeamCampaign {
  id: string;
  code: string;
}

export interface WorkspaceTeam {
  id: number;
  name: string;
  member_count: number;
  // Filled in for workspace leads only; null for everyone else and for teams
  // with no campaign. Optional until every backend serves it.
  campaign?: WorkspaceTeamCampaign | null;
}

// GET workspaces/{id}/teams/{teamId}/invite?code=… (WorkspaceTeamInvite). Read
// only; answered to anyone holding the team's campaign code, even outside the
// project group.
export interface TeamInvite {
  workspaceId: number;
  workspaceTitle: string;
  teamId: number;
  teamName: string;
  projectGroupId: string;
  // Null when TDEI couldn't name the group.
  projectGroupName: string | null;
  // False when TDEI no longer accepts the code (expired, inactive or deleted).
  campaignActive: boolean;
  campaignName: string | null;
  campaignValidFrom: string | null;
  campaignValidTo: string | null;
  // Whether the signed-in user is already in the project group / on the team.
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
