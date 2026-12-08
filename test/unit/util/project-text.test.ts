import { describe, expect, it } from 'vitest';
import { MAX_PROJECT_TEXT_LENGTH, projectTextLengthError } from '~/util/project-text';

describe('projectTextLengthError', () => {
  it('accepts empty text and text at the limit', () => {
    expect(projectTextLengthError('')).toBeNull();
    expect(projectTextLengthError('x'.repeat(MAX_PROJECT_TEXT_LENGTH))).toBeNull();
  });

  it('rejects text over the limit and reports its length', () => {
    expect(projectTextLengthError('x'.repeat(MAX_PROJECT_TEXT_LENGTH + 1)))
      .toBe('Must be at most 10000 characters (currently 10001).');
  });

  it('counts an emoji as one character, like the server', () => {
    expect(projectTextLengthError('😀'.repeat(MAX_PROJECT_TEXT_LENGTH))).toBeNull();
  });
});
