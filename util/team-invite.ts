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

// The link a team's QR encodes. With a linked campaign it is the invite link,
// which also admits people outside the project group; without one it is the
// team page, where only project-group members can join.
// @test unit: teamQrLink uses the /join invite link when the team has a campaign code, and the team page otherwise
export function teamQrLink(origin: string, workspaceId: number, teamId: number, campaignCode?: string | null): string {
  if (campaignCode) {
    return buildTeamInviteUrl(origin, { workspaceId, teamId, code: campaignCode });
  }

  return new URL(`/workspace/${workspaceId}/teams/${teamId}`, origin).toString();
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

// @test unit: isMobileDevice is true for Android/iPhone/iPad user agents (including iPadOS reporting as Macintosh with touch) and false for desktop browsers
export function isMobileDevice(userAgent: string, maxTouchPoints: number = 0): boolean {
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(userAgent)) {
    return true;
  }

  // iPadOS Safari reports a desktop Mac user agent; touch support gives it away.
  return /Macintosh/.test(userAgent) && maxTouchPoints > 1;
}

// @test unit: isIosDevice is true for iPhone/iPad/iPod and iPadOS (Macintosh with touch), and false for Android and desktop
export function isIosDevice(userAgent: string, maxTouchPoints: number = 0): boolean {
  if (/iPhone|iPad|iPod/i.test(userAgent)) {
    return true;
  }

  return /Macintosh/.test(userAgent) && maxTouchPoints > 1;
}

// After joining, a phone opens AVIV ScoutRoute from this site, the way the TDEI
// portal does after a referral sign-up, with the same links:
// - iPhone: this site's /app-link/ page (pages/app-link.vue). AVIV claims that
//   path here (public/.well-known/apple-app-site-association), so Safari shows
//   an Open banner that opens the app with the page's link.
// - Android: the app's avivscr://?env=… link.
// The link carries no team details: the user has already joined.
//
// With signIn ("true"), the tap also adds this session's refresh token (code)
// and SSO client (client), and AVIV signs in with them. Turn it on only with
// an AVIV that reads client (TDEI refreshes a Workspaces token only with its
// own client id) and, on iOS, lists this site's domain for app links. Until
// then iOS opens AVIV with its own goinfogame:// link (iosLink), unsigned.
export const AVIV_APP_LINK_PATH = '/app-link/';
export const AVIV_ANDROID_SCHEME = 'avivscr://';

export interface AvivAppConfig {
  // The AVIV environment: dev, stage or prod (the portal's REACT_APP_ENV).
  env?: string;
  signIn?: string;
  iosLink?: string;
  iosInstallUrl?: string;
  androidInstallUrl?: string;
}

export interface AvivAppLink {
  platform: 'ios' | 'android';
  // Opens the app without signing in; also the fallback with no usable session.
  openUrl: string;
  // With signIn: the link the tap adds the session to (avivSignInUrl).
  signInLink: string | null;
  installUrl: string | null;
}

// @test unit: avivAppLink returns null on desktop, on Android without an env, and on iPhone with neither sign-in nor an iOS link
// @test unit: avivAppLink with signIn uses /app-link/?env=… on iPhone and avivscr://?env=… on Android, as both the open and sign-in link
// @test unit: avivAppLink without signIn opens the iOS link on iPhone and avivscr://?env=… on Android, with no sign-in link
// @test unit: avivAppLink offers each platform's install URL, and leaves out a blank one
export function avivAppLink(userAgent: string, maxTouchPoints: number, config: AvivAppConfig): AvivAppLink | null {
  if (!isMobileDevice(userAgent, maxTouchPoints)) {
    return null;
  }

  const env = config.env?.trim() ?? '';
  const signIn = !!env && config.signIn?.trim().toLowerCase() === 'true';
  const envQuery = new URLSearchParams({ env }).toString();

  if (isIosDevice(userAgent, maxTouchPoints)) {
    const appLinkPage = `${AVIV_APP_LINK_PATH}?${envQuery}`;
    const openUrl = signIn ? appLinkPage : config.iosLink?.trim();
    if (!openUrl) {
      return null;
    }

    return {
      platform: 'ios',
      openUrl,
      signInLink: signIn ? appLinkPage : null,
      installUrl: config.iosInstallUrl?.trim() || null
    };
  }

  if (!env) {
    return null;
  }

  const androidLink = `${AVIV_ANDROID_SCHEME}?${envQuery}`;
  return {
    platform: 'android',
    openUrl: androidLink,
    signInLink: signIn ? androidLink : null,
    installUrl: config.androidInstallUrl?.trim() || null
  };
}

// The sign-in link with the session added: code (the refresh token) and, when
// set, client (the SSO client that issued it). Keeps the link's own query.
// @test unit: avivSignInUrl adds code and client to the link's query, URL-encoded, for page and app-scheme links
// @test unit: avivSignInUrl leaves out client when no client id is set
export function avivSignInUrl(signInLink: string, refreshToken: string, clientId?: string): string {
  const query = new URLSearchParams({ code: refreshToken });
  if (clientId?.trim()) {
    query.set('client', clientId.trim());
  }

  const [base, hash] = signInLink.split('#', 2);
  const separator = !base!.includes('?') ? '?' : (/[?&]$/.test(base!) ? '' : '&');
  return `${base}${separator}${query}${hash === undefined ? '' : `#${hash}`}`;
}

// The /app-link page's Android button: avivscr:// with the page's env, code and
// client, as the portal's /app-link page builds it.
// @test unit: avivAndroidLink carries env, code and client into avivscr://, leaving out missing or repeated values
export function avivAndroidLink(query: Record<string, unknown>): string {
  const params = new URLSearchParams();
  for (const key of ['env', 'code', 'client']) {
    const value = query[key];
    if (typeof value === 'string' && value.trim()) {
      params.set(key, value.trim());
    }
  }

  return `${AVIV_ANDROID_SCHEME}?${params}`;
}

// The /app-link page's address carries a sign-in token (code); error reports
// must not. Other URLs are left alone (on /join, code is the campaign code).
// @test unit: redactAppLinkCode hides code on /app-link URLs (absolute or relative) and leaves other URLs and parameters alone
export function redactAppLinkCode(url: string): string {
  if (!/\/app-link(?:\/|\?|$)/.test(url)) {
    return url;
  }

  return url.replace(/([?&]code=)[^&#]*/g, '$1[redacted]');
}

export type InviteProblem = 'invalid' | 'expired' | 'not-found' | 'unavailable';

// Which call failed: reading the invite (GET …/invite) or joining (POST …/members).
export type InviteStep = 'invite' | 'join';

// Maps an invite/join HTTP status to what the participant is told, per the
// backend's team routes:
// - 404: wrong code, team gone or in another workspace, or no campaign. The
//   backend answers all of these alike so nobody can probe which it was.
// - 403 on join: TDEI refused the code (expired or inactive).
// - 400/422: the request itself was malformed.
// - 502 and anything else: TDEI or the backend is unreachable; worth a retry.
// (An expired code on the invite read is a 200 with campaignActive false.)
// @test unit: inviteProblemForStatus maps 404 to not-found, 403 on join to expired, 400/422 to invalid, and anything else (including 403 on the invite read, 502 and no status) to unavailable
export function inviteProblemForStatus(status: number | undefined, step: InviteStep): InviteProblem {
  switch (status) {
    case 404:
      return 'not-found';
    case 403:
      return step === 'join' ? 'expired' : 'unavailable';
    case 400:
    case 422:
      return 'invalid';
    default:
      return 'unavailable';
  }
}

// "Spring drive · Nov 11, 2026 – no end date", for the campaign picker. Dates
// are shown in UTC, as TDEI stores them.
// @test unit: campaignOptionLabel shows the campaign name with its validity dates, "no end date" when open-ended, and marks unusable campaigns
export function campaignOptionLabel(campaign: {
  name: string;
  usable: boolean;
  validFrom: string | null;
  validTo: string | null;
}): string {
  const from = campaign.validFrom ? formatCampaignDate(campaign.validFrom) : null;
  const to = campaign.validTo ? formatCampaignDate(campaign.validTo) : 'no end date';
  const dates = from ? `${from} – ${to}` : (campaign.validTo ? `until ${to}` : to);
  const label = `${campaign.name} · ${dates}`;

  return campaign.usable ? label : `${label} (expired or inactive)`;
}

// Where a POC creates a campaign: the project group's referral codes page in
// the TDEI portal. Null when the portal URL isn't configured.
// @test unit: campaignPortalUrl points at {portal}/{projectGroupId}/referralCodes/new, and is null without a valid portal URL
export function campaignPortalUrl(portalUrl: string | undefined, projectGroupId: string): string | null {
  try {
    return new URL(`/${encodeURIComponent(projectGroupId)}/referralCodes/new`, portalUrl).toString();
  }
  catch {
    return null;
  }
}

// TDEI portal sign-up for someone who scanned an invite QR without an account.
// ?code= makes it the portal's referral registration: no email verification,
// and the new account joins the campaign's project group. returnTo (this /join
// link) tells the portal to skip its usual instructions/redirect and send the
// user straight back here to sign in and join the team.
// Null when the portal URL isn't configured.
// @test unit: portalSignUpUrl is {portal}/register?code={campaign code}&returnTo={invite link}, and is null without a valid portal URL
export function portalSignUpUrl(portalUrl: string | undefined, campaignCode: string, returnTo: string): string | null {
  try {
    const url = new URL('/register', portalUrl);
    url.searchParams.set('code', campaignCode);
    url.searchParams.set('returnTo', returnTo);
    return url.toString();
  }
  catch {
    return null;
  }
}

function formatCampaignDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

function parsePositiveInt(value: unknown): number | null {
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) {
    return null;
  }

  const n = Number(value);
  return Number.isSafeInteger(n) ? n : null;
}
