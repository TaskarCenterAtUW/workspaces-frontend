// Workspace invite QR links: /join/{workspaceId}?team={teamId}&code={campaignCode}
//
// Test outline → generated in test/unit/util/team-invite.test.ts
// @test unit: buildTeamInviteUrl produces /join/{workspaceId}?team={teamId}&code={code} on the given origin and URL-encodes the code
// @test unit: parseTeamInviteParams returns the ids and code for a valid link
// @test unit: parseTeamInviteParams returns null when the workspace id, team or code is missing, not a positive integer, blank, or repeated

export const TEAM_INVITE_PATH = '/join';

export interface TeamInviteParams {
  workspaceId: number;
  teamId: number;
  code: string;
}

export function buildTeamInviteUrl(origin: string, params: TeamInviteParams): string {
  const url = new URL(`${TEAM_INVITE_PATH}/${params.workspaceId}`, origin);
  url.searchParams.set('team', String(params.teamId));
  url.searchParams.set('code', params.code);
  return url.toString();
}

// Accepts raw Vue Router values (route.params.workspaceId, route.query.team,
// route.query.code), which may be strings, arrays or missing.
export function parseTeamInviteParams(
  workspaceId: unknown,
  team: unknown,
  code: unknown
): TeamInviteParams | null {
  const parsedWorkspaceId = parsePositiveInt(workspaceId);
  const parsedTeamId = parsePositiveInt(team);
  const parsedCode = typeof code === 'string' ? code.trim() : '';

  if (parsedWorkspaceId === null || parsedTeamId === null || !parsedCode) {
    return null;
  }

  return { workspaceId: parsedWorkspaceId, teamId: parsedTeamId, code: parsedCode };
}

function parsePositiveInt(value: unknown): number | null {
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) {
    return null;
  }

  const n = Number(value);
  return Number.isSafeInteger(n) ? n : null;
}
