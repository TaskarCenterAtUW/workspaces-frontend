import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  consumeSsoReturnTo,
  getStoredSsoReturnTo,
  prepareTdeiSsoLogin,
  SSO_RETURN_TO_TTL_MS
} from '~/services/sso';

// Generated from the @test outlines in services/sso.ts.
const KEY = 'tdei-sso-return-to';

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

  it('replaces off-origin routes with /dashboard', () => {
    prepareTdeiSsoLogin('https://evil.example/phish');

    expect(getStoredSsoReturnTo()).toBe('/dashboard');
  });

  it('ignores a malformed stored value', () => {
    localStorage.setItem(KEY, 'not json');

    expect(getStoredSsoReturnTo()).toBe('/dashboard');
  });

  it('honors a route saved in sessionStorage by an older build', () => {
    sessionStorage.setItem(KEY, '/workspace/9');

    expect(consumeSsoReturnTo()).toBe('/workspace/9');
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });
});
