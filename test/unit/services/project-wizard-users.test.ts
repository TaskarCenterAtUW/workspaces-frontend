import { describe, expect, it, vi } from 'vitest';
import { normalizeProjectGroupUser } from '~/services/project-wizard-users';
import type { TdeiUserItem } from '~/types/tdei';

vi.mock('~/services/index', () => ({ tdeiUserClient: {} }));

function user(overrides: Partial<TdeiUserItem>): TdeiUserItem {
  return {
    user_id: 'u1',
    first_name: 'Ada',
    last_name: 'Lovelace',
    email: 'ada@example.com',
    username: 'ada',
    phone: '',
    roles: [],
    ...overrides
  };
}

describe('normalizeProjectGroupUser displayName', () => {
  it('joins first and last name', () => {
    expect(normalizeProjectGroupUser(user({})).displayName).toBe('Ada Lovelace');
  });

  it('never renders "null" when the first name is null', () => {
    expect(normalizeProjectGroupUser(user({ first_name: null })).displayName).toBe('Lovelace');
  });

  it('never renders "null" when the last name is null', () => {
    expect(normalizeProjectGroupUser(user({ last_name: null })).displayName).toBe('Ada');
  });

  it('falls back to username when both names are null', () => {
    expect(normalizeProjectGroupUser(user({ first_name: null, last_name: null })).displayName).toBe('ada');
  });

  it('falls back to email when names and username are empty', () => {
    const result = normalizeProjectGroupUser(user({ first_name: null, last_name: '', username: '' }));
    expect(result.displayName).toBe('ada@example.com');
  });
});
