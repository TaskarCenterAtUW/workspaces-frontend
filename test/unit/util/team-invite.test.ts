import { describe, expect, it } from 'vitest';
import {
  avivAndroidLink,
  avivAppLink,
  avivSignInUrl,
  buildTeamInviteUrl,
  campaignOptionLabel,
  campaignPortalUrl,
  inviteProblemForStatus,
  isIosDevice,
  isMobileDevice,
  parseTeamInviteParams,
  portalSignUpUrl,
  redactAppLinkCode,
  teamQrLink
} from '~/util/team-invite';

// Generated from the @test outlines in util/team-invite.ts.
describe('buildTeamInviteUrl', () => {
  it('produces /join/{workspaceId}?team={teamId}&code={code} on the given origin', () => {
    expect(buildTeamInviteUrl('https://workspaces.example', {
      workspaceId: 123,
      teamId: 456,
      code: 'ABC123'
    })).toBe('https://workspaces.example/join/123?team=456&code=ABC123');
  });

  it('URL-encodes the code', () => {
    const url = buildTeamInviteUrl('https://workspaces.example', {
      workspaceId: 1,
      teamId: 2,
      code: 'a b&c=d'
    });

    expect(new URL(url).searchParams.get('code')).toBe('a b&c=d');
  });
});

describe('parseTeamInviteParams', () => {
  it('returns the ids and code for a valid link', () => {
    expect(parseTeamInviteParams('123', '456', 'ABC123'))
      .toEqual({ workspaceId: 123, teamId: 456, code: 'ABC123' });
  });

  it('trims surrounding whitespace from the code', () => {
    expect(parseTeamInviteParams('1', '2', '  ABC  '))
      .toEqual({ workspaceId: 1, teamId: 2, code: 'ABC' });
  });

  it('round-trips a built URL', () => {
    const url = new URL(buildTeamInviteUrl('https://w.example', { workspaceId: 7, teamId: 8, code: 'X Y' }));
    const workspaceId = url.pathname.split('/').pop();

    expect(parseTeamInviteParams(workspaceId, url.searchParams.get('team'), url.searchParams.get('code')))
      .toEqual({ workspaceId: 7, teamId: 8, code: 'X Y' });
  });

  it.each([
    ['missing workspace id', undefined, '2', 'C'],
    ['missing team', '1', undefined, 'C'],
    ['missing code', '1', '2', undefined],
    ['null query values', '1', null, null],
    ['blank code', '1', '2', '   '],
    ['zero id', '0', '2', 'C'],
    ['negative id', '1', '-2', 'C'],
    ['non-numeric id', 'abc', '2', 'C'],
    ['decimal id', '1.5', '2', 'C'],
    ['leading zero', '1', '02', 'C'],
    ['unsafe integer', '1', '99999999999999999999', 'C'],
    ['repeated team param', '1', ['2', '3'], 'C'],
    ['repeated code param', '1', '2', ['A', 'B']]
  ])('returns null for %s', (_label, workspaceId, team, code) => {
    expect(parseTeamInviteParams(workspaceId, team, code)).toBeNull();
  });
});

describe('isMobileDevice', () => {
  const ua = {
    android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36',
    iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
    mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
    windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36'
  };

  it('is true for Android and iPhone', () => {
    expect(isMobileDevice(ua.android)).toBe(true);
    expect(isMobileDevice(ua.iphone)).toBe(true);
  });

  it('is true for iPadOS, which reports a Mac user agent with touch', () => {
    expect(isMobileDevice(ua.mac, 5)).toBe(true);
  });

  it('is false for desktop browsers', () => {
    expect(isMobileDevice(ua.mac, 0)).toBe(false);
    expect(isMobileDevice(ua.windows, 10)).toBe(false);
  });
});

const phones = {
  android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15'
};

describe('isIosDevice', () => {
  it('is true for iPhone and iPadOS (a Mac user agent with touch)', () => {
    expect(isIosDevice(phones.iphone)).toBe(true);
    expect(isIosDevice(phones.mac, 5)).toBe(true);
  });

  it('is false for Android and desktop', () => {
    expect(isIosDevice(phones.android, 5)).toBe(false);
    expect(isIosDevice(phones.mac, 0)).toBe(false);
  });
});

describe('avivAppLink', () => {
  const config = {
    env: 'dev',
    signIn: 'true',
    iosLink: 'goinfogame://',
    iosInstallUrl: 'https://apps.example/ios',
    androidInstallUrl: 'https://install.example/android'
  };

  it('returns null on desktop, on Android without an env, and on iPhone with neither sign-in nor an iOS link', () => {
    expect(avivAppLink(phones.mac, 0, config)).toBeNull();
    expect(avivAppLink(phones.android, 5, { ...config, env: ' ' })).toBeNull();
    expect(avivAppLink(phones.iphone, 5, { ...config, signIn: '', iosLink: '' })).toBeNull();
    // Sign-in needs an env.
    expect(avivAppLink(phones.iphone, 5, { ...config, env: '', iosLink: '' })).toBeNull();
  });

  it('with sign-in, uses /app-link/ on iPhone and iPadOS, and avivscr:// on Android', () => {
    const ios = {
      platform: 'ios',
      openUrl: '/app-link/?env=dev',
      signInLink: '/app-link/?env=dev',
      installUrl: 'https://apps.example/ios'
    };
    expect(avivAppLink(phones.iphone, 5, config)).toEqual(ios);
    expect(avivAppLink(phones.mac, 5, config)).toEqual(ios);
    expect(avivAppLink(phones.android, 5, config)).toEqual({
      platform: 'android',
      openUrl: 'avivscr://?env=dev',
      signInLink: 'avivscr://?env=dev',
      installUrl: 'https://install.example/android'
    });
  });

  it('without sign-in, opens the iOS link on iPhone and avivscr:// on Android, with no sign-in link', () => {
    const off = { ...config, signIn: 'false' };
    expect(avivAppLink(phones.iphone, 5, off)).toEqual({
      platform: 'ios', openUrl: 'goinfogame://', signInLink: null, installUrl: 'https://apps.example/ios'
    });
    expect(avivAppLink(phones.android, 5, off)).toEqual({
      platform: 'android', openUrl: 'avivscr://?env=dev', signInLink: null, installUrl: 'https://install.example/android'
    });
  });

  it('leaves out a blank install URL', () => {
    expect(avivAppLink(phones.iphone, 5, { ...config, iosInstallUrl: '' })?.installUrl).toBeNull();
  });
});

describe('avivAndroidLink', () => {
  it('carries env, code and client into avivscr://', () => {
    expect(avivAndroidLink({ env: 'dev', code: 'a+b/=', client: 'tdei-workspaces' }))
      .toBe('avivscr://?env=dev&code=a%2Bb%2F%3D&client=tdei-workspaces');
  });

  it('leaves out missing, blank or repeated values', () => {
    expect(avivAndroidLink({ env: 'dev', code: ['x', 'y'], client: ' ' })).toBe('avivscr://?env=dev');
    expect(avivAndroidLink({})).toBe('avivscr://?');
  });
});

describe('redactAppLinkCode', () => {
  it('hides code on /app-link URLs', () => {
    expect(redactAppLinkCode('https://ws.example/app-link/?env=dev&code=secret&client=c'))
      .toBe('https://ws.example/app-link/?env=dev&code=[redacted]&client=c');
    expect(redactAppLinkCode('/app-link/?code=secret#x')).toBe('/app-link/?code=[redacted]#x');
    expect(redactAppLinkCode('/app-link?code=secret')).toBe('/app-link?code=[redacted]');
  });

  it('leaves other URLs and parameters alone', () => {
    expect(redactAppLinkCode('/join/1?team=2&code=ABC')).toBe('/join/1?team=2&code=ABC');
    expect(redactAppLinkCode('/app-links/?code=x')).toBe('/app-links/?code=x');
    expect(redactAppLinkCode('/app-link/?env=dev&barcode=x')).toBe('/app-link/?env=dev&barcode=x');
  });
});

describe('avivSignInUrl', () => {
  it('adds code and client to the link query, URL-encoded', () => {
    expect(avivSignInUrl('/app-link/?env=dev', 'a.b+c/=', 'tdei-workspaces'))
      .toBe('/app-link/?env=dev&code=a.b%2Bc%2F%3D&client=tdei-workspaces');
    expect(avivSignInUrl('avivscr://?env=dev', 'tok', 'tdei-workspaces'))
      .toBe('avivscr://?env=dev&code=tok&client=tdei-workspaces');
    expect(avivSignInUrl('goinfogame://signin', 'tok', 'c')).toBe('goinfogame://signin?code=tok&client=c');
    expect(avivSignInUrl('avivscr://?', 'tok', 'c')).toBe('avivscr://?code=tok&client=c');
    expect(avivSignInUrl('https://p.example/app-link/?env=dev#x', 'tok', 'c'))
      .toBe('https://p.example/app-link/?env=dev&code=tok&client=c#x');
  });

  it('leaves out client when no client id is set', () => {
    expect(avivSignInUrl('avivscr://?env=dev', 'tok')).toBe('avivscr://?env=dev&code=tok');
    expect(avivSignInUrl('avivscr://?env=dev', 'tok', ' ')).toBe('avivscr://?env=dev&code=tok');
  });
});

describe('inviteProblemForStatus', () => {
  it.each([
    [404, 'invite', 'not-found'],
    [404, 'join', 'not-found'],
    [403, 'join', 'expired'],
    [403, 'invite', 'unavailable'],
    [400, 'join', 'invalid'],
    [422, 'invite', 'invalid'],
    [422, 'join', 'invalid'],
    [502, 'invite', 'unavailable'],
    [502, 'join', 'unavailable'],
    [500, 'join', 'unavailable'],
    [undefined, 'invite', 'unavailable']
  ] as const)('maps %s on %s to %s', (status, step, expected) => {
    expect(inviteProblemForStatus(status, step)).toBe(expected);
  });
});

describe('teamQrLink', () => {
  it('uses the /join invite link when the team has a campaign code', () => {
    expect(teamQrLink('https://w.example', 1, 2, 'AVI-DNV'))
      .toBe('https://w.example/join/1?team=2&code=AVI-DNV');
  });

  it('uses the team page without a campaign code', () => {
    expect(teamQrLink('https://w.example', 1, 2)).toBe('https://w.example/workspace/1/teams/2');
    expect(teamQrLink('https://w.example', 1, 2, null)).toBe('https://w.example/workspace/1/teams/2');
  });
});

describe('campaignOptionLabel', () => {
  const base = { name: 'Spring drive', usable: true, validFrom: '2026-11-11T18:30:00Z', validTo: '2027-01-31T00:00:00Z' };

  it('shows the name and validity dates', () => {
    expect(campaignOptionLabel(base)).toBe('Spring drive · Nov 11, 2026 – Jan 31, 2027');
  });

  it('says "no end date" for an open-ended campaign', () => {
    expect(campaignOptionLabel({ ...base, validTo: null })).toBe('Spring drive · Nov 11, 2026 – no end date');
    expect(campaignOptionLabel({ ...base, validFrom: null, validTo: null })).toBe('Spring drive · no end date');
    expect(campaignOptionLabel({ ...base, validFrom: null })).toBe('Spring drive · until Jan 31, 2027');
  });

  it('marks an unusable campaign', () => {
    expect(campaignOptionLabel({ ...base, usable: false })).toMatch(/\(expired or inactive\)$/);
  });
});

describe('campaignPortalUrl', () => {
  it('points at the project group\'s new referral code page', () => {
    expect(campaignPortalUrl('https://portal-dev.tdei.us', 'pg-1'))
      .toBe('https://portal-dev.tdei.us/pg-1/referralCodes/new');
  });

  it('is null without a valid portal URL', () => {
    expect(campaignPortalUrl(undefined, 'pg-1')).toBeNull();
    expect(campaignPortalUrl('not a url', 'pg-1')).toBeNull();
  });
});

// @test unit: portalSignUpUrl is {portal}/register?code={campaign code}&returnTo={invite link}, and is null without a valid portal URL
describe('portalSignUpUrl', () => {
  const invite = 'https://workspaces.example/join/1726?team=111&code=ALPL-RV8-JCF-CA';

  it('sends the campaign code for referral registration, and the invite link as returnTo', () => {
    const url = new URL(portalSignUpUrl('https://portal-dev.tdei.us', 'ALPL-RV8-JCF-CA', invite)!);

    expect(url.origin + url.pathname).toBe('https://portal-dev.tdei.us/register');
    expect(url.searchParams.get('code')).toBe('ALPL-RV8-JCF-CA');
    expect(url.searchParams.get('returnTo')).toBe(invite);
  });

  it('is null without a valid portal URL', () => {
    expect(portalSignUpUrl(undefined, 'X', invite)).toBeNull();
    expect(portalSignUpUrl('not a url', 'X', invite)).toBeNull();
  });
});
