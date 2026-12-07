import { describe, expect, it } from 'vitest';

import { allowsSignedOut, isAnonymousRoute } from '~/services/auth-session';

// Generated from the @test outline in services/auth-session.ts.
// @test unit: allowsSignedOut is true for /join/{id} and false for other pages
describe('allowsSignedOut', () => {
  it('lets a signed-out visitor see the invite landing', () => {
    expect(allowsSignedOut('/join/1726')).toBe(true);
    expect(allowsSignedOut('/join/1726/')).toBe(true);
  });

  it('keeps every other page behind sign-in', () => {
    expect(allowsSignedOut('/dashboard')).toBe(false);
    expect(allowsSignedOut('/join')).toBe(false);
    expect(allowsSignedOut('/join/1726/extra')).toBe(false);
    expect(allowsSignedOut('/workspace/1/teams/5')).toBe(false);
  });

  it('is not an anonymous route: a signed-in visitor still gets the session', () => {
    expect(isAnonymousRoute('/join/1726')).toBe(false);
  });
});

describe('isAnonymousRoute', () => {
  // @test unit: isAnonymousRoute is true for the AVIV hand-off page /app-link, with or without a trailing slash
  it('needs no session for the AVIV hand-off page', () => {
    expect(isAnonymousRoute('/app-link')).toBe(true);
    expect(isAnonymousRoute('/app-link/')).toBe(true);
    expect(isAnonymousRoute('/app-link/x')).toBe(false);
  });
});
