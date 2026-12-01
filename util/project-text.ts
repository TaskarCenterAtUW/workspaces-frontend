// The workspaces API rejects a project description or instructions longer than this.
export const MAX_PROJECT_TEXT_LENGTH = 10_000;

/** Error message when `text` is over the API limit, else null. Counts characters as the server does. */
export function projectTextLengthError(text: string): string | null {
  const length = [...text].length;

  return length > MAX_PROJECT_TEXT_LENGTH
    ? `Must be at most ${MAX_PROJECT_TEXT_LENGTH} characters (currently ${length}).`
    : null;
}
