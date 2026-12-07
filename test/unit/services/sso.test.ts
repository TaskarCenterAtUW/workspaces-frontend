import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  consumeSsoReturnTo,
  getStoredSsoReturnTo,
  prepareTdeiSsoLogin,
  SSO_ATTEMPT_QUERY,
  SSO_RETURN_TO_TTL_MS,
  startTdeiSsoLogout
} from '~/services/sso';

// Generated from the @test outlines in services/sso.ts.
const KEY = 'tdei-sso-return-to';

function attemptFrom(redirect: string): string {
  const callback = new URL(new URL(redirect).searchParams.get('redirect_uri')!);
  return callback.searchParams.get(SSO_ATTEMPT_QUERY)!;
}

describe('SSO return route', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_TDEI_API_URL', 'http://api.test/tdei/');
    localStorage.clear();
    sessionStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it('is readable from a different tab (fresh sessionStorage)', () => {
    prepareTdeiSsoLogin('/join/123?team=456&code=ABC123');
    sessionStorage.clear();

    expect(getStoredSsoReturnTo()).toBe('/join/123?team=456&code=ABC123');
  });

  it('expires after SSO_RETURN_TO_TTL_MS and falls back to /dashboard', () => {
    vi.useFakeTimers();
    prepareTdeiSsoLogin('/workspace/1');

    vi.advanceTimersByTime(SSO_RETURN_TO_TTL_MS - 1);
    expect(getStoredSsoReturnTo()).toBe('/workspace/1');

    vi.advanceTimersByTime(2);
    expect(getStoredSsoReturnTo()).toBe('/dashboard');
  });

  it('is consumed once, then falls back to /dashboard', () => {
    prepareTdeiSsoLogin('/workspace/1/settings');

    expect(consumeSsoReturnTo()).toBe('/workspace/1/settings');
    expect(consumeSsoReturnTo()).toBe('/dashboard');
  });

  it('keeps concurrent sign-in attempts isolated', () => {
    const firstAttempt = attemptFrom(prepareTdeiSsoLogin('/workspace/1'));
    const secondAttempt = attemptFrom(prepareTdeiSsoLogin('/workspace/2'));

    expect(consumeSsoReturnTo(firstAttempt)).toBe('/workspace/1');
    expect(consumeSsoReturnTo(secondAttempt)).toBe('/workspace/2');
  });

  it('does not clear another tab\'s shared fallback when consuming an attempt', () => {
    const attempt = attemptFrom(prepareTdeiSsoLogin('/workspace/1'));
    prepareTdeiSsoLogin('/join/2?team=3&code=C');

    expect(consumeSsoReturnTo(attempt)).toBe('/workspace/1');
    expect(getStoredSsoReturnTo()).toBe('/join/2?team=3&code=C');
  });

  it('replaces off-origin routes with /dashboard', () => {
    prepareTdeiSsoLogin('https://evil.example/phish');

    expect(getStoredSsoReturnTo()).toBe('/dashboard');
  });

  it('ignores a malformed stored value', () => {
    localStorage.setItem(KEY, 'not json');

    expect(getStoredSsoReturnTo()).toBe('/dashboard');
  });

  describe('startTdeiSsoLogout', () => {
    beforeEach(() => {
      vi.spyOn(window.location, 'assign').mockImplementation(() => {});
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('keeps a returnTo for the next sign-in (Switch account)', () => {
      startTdeiSsoLogout('/join/1?team=2&code=C');

      expect(getStoredSsoReturnTo()).toBe('/join/1?team=2&code=C');
    });

    it('clears a leftover route on a plain logout', () => {
      prepareTdeiSsoLogin('/workspace/1');
      startTdeiSsoLogout();

      expect(getStoredSsoReturnTo()).toBe('/dashboard');
    });
  });

  it('honors a route saved in sessionStorage by an older build', () => {
    sessionStorage.setItem(KEY, '/workspace/9');

    expect(consumeSsoReturnTo()).toBe('/workspace/9');
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });
});
