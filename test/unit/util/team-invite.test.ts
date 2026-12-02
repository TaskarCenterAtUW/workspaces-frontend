import { describe, expect, it } from 'vitest';
import { buildTeamInviteUrl, parseTeamInviteParams } from '~/util/team-invite';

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
