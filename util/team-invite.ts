// Helpers for team invite links: /join/{workspaceId}?team={teamId}&code={campaignCode}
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

// The link inside a team's QR code.
// If the team has a campaign, it's the invite link, so anyone can join.
// If not, it's the team page, which only project group members can use.
// @test unit: teamQrLink uses the /join invite link when the team has a campaign code, and the team page otherwise
export function teamQrLink(origin: string, workspaceId: number, teamId: number, campaignCode?: string | null): string {
  if (campaignCode) {
    return buildTeamInviteUrl(origin, { workspaceId, teamId, code: campaignCode });
  }

  return new URL(`/workspace/${workspaceId}/teams/${teamId}`, origin).toString();
}

// Reads the invite from the page URL. Values can be missing or repeated,
// so anything that doesn't look right gives null.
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

  // iPads say they're a Mac, but a Mac has no touch screen.
  return /Macintosh/.test(userAgent) && maxTouchPoints > 1;
}

// @test unit: isIosDevice is true for iPhone/iPad/iPod and iPadOS (Macintosh with touch), and false for Android and desktop
export function isIosDevice(userAgent: string, maxTouchPoints: number = 0): boolean {
  if (/iPhone|iPad|iPod/i.test(userAgent)) {
    return true;
  }

  return /Macintosh/.test(userAgent) && maxTouchPoints > 1;
}

// The "Open in AVIV ScoutRoute" link shown on phones after joining a team.
// It works like the TDEI portal's hand-off to the app:
// - iPhone: our /app-link/ page. Safari shows an "Open" banner there.
// - Android: the app's own avivscr:// link.
// No team details are sent, because the user has already joined.
//
// When signIn is "true", the tap also sends the user's login so the app signs
// them in. Only turn it on once the AVIV app supports it (see
// docs/aviv-app-handoff.md). Until then, iPhones use goinfogame:// to just
// open the app.
export const AVIV_APP_LINK_PATH = '/app-link/';
export const AVIV_ANDROID_SCHEME = 'avivscr://';

export interface AvivAppConfig {
  // dev, stage or prod (same as the portal's REACT_APP_ENV).
  env?: string;
  signIn?: string;
  iosLink?: string;
  iosInstallUrl?: string;
  androidInstallUrl?: string;
}

export interface AvivAppLink {
  platform: 'ios' | 'android';
  // Just opens the app. Also used when there's no login to send.
  openUrl: string;
  // The link we add the login to when signIn is on.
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

// Adds the user's login to the app link: code is the refresh token, and
// client tells TDEI which app the token belongs to.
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

// The Android button on the /app-link page. Passes env, code and client on
// to the app, like the portal does.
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

// The /app-link URL contains a login token, so hide it in error reports.
// Other URLs are left as they are (on /join, code is just the campaign code).
// @test unit: redactAppLinkCode hides code on /app-link URLs (absolute or relative) and leaves other URLs and parameters alone
export function redactAppLinkCode(url: string): string {
  if (!/\/app-link(?:\/|\?|$)/.test(url)) {
    return url;
  }

  return url.replace(/([?&]code=)[^&#]*/g, '$1[redacted]');
}

export type InviteProblem = 'invalid' | 'expired' | 'not-found' | 'unavailable';

// Which request failed: loading the invite or joining the team.
export type InviteStep = 'invite' | 'join';

// Turns an error status into the message we show:
// - 404: the invite doesn't exist (wrong code, deleted team, and so on).
//   The backend doesn't say which, on purpose.
// - 403 when joining: TDEI says the code has expired or is turned off.
// - 400/422: the link itself is broken.
// - Anything else: something is down, so offer Try again.
// An expired code when loading the invite comes back as a normal 200
// with campaignActive false.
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

// Text for the campaign dropdown, like "Spring drive · Nov 11, 2026 – no end date".
// Dates are in UTC because that's how TDEI stores them.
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

// The portal page where a POC creates campaigns for this project group.
// Null if the portal URL isn't set.
// @test unit: campaignPortalUrl points at {portal}/{projectGroupId}/referralCodes/new, and is null without a valid portal URL
export function campaignPortalUrl(portalUrl: string | undefined, projectGroupId: string): string | null {
  try {
    return new URL(`/${encodeURIComponent(projectGroupId)}/referralCodes/new`, portalUrl).toString();
  }
  catch {
    return null;
  }
}

// The portal sign-up link for someone with no TDEI account.
// code makes it a referral sign-up: no email check, and they're added to
// the project group. returnTo brings them straight back here afterwards
// to sign in and join the team.
// Null if the portal URL isn't set.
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
