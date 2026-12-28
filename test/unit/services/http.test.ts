import { HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { BaseHttpClientError, resolveHttpErrorMessage } from '~/services/http';

const FALLBACK = 'Project changes could not be saved.';

// The message for a request the server refused with this response, as a client
// rejects it: an error carrying the response.
async function reasonFor(response: Response): Promise<string> {
  return await resolveHttpErrorMessage(new BaseHttpClientError(response), FALLBACK);
}

function plainText(body: string, status = 500): Response {
  return HttpResponse.text(body, { status });
}

function characterCount(text: string): number {
  return Array.from(text).length;
}

// --- from services/http.ts --------------------------------------------------
describe('resolveHttpErrorMessage', () => {
  // @test unit: resolveHttpErrorMessage gives the server's reason for a failed request from a JSON body: its
  //             detail (a string, a detail object's own detail, message or error, or the messages of a detail
  //             list, such as a 422's validation errors, joined with "; "), else its message or error; a detail
  //             with an existing_lock task number adds " Existing lock: Task #<n>."
  describe('a JSON body', () => {
    it.each([
      ['its detail', { detail: 'A project with this name already exists.' }, 'A project with this name already exists.'],
      ['a detail object\'s detail', { detail: { detail: 'Project 18 is closed' } }, 'Project 18 is closed'],
      ['a detail object\'s message', { detail: { message: 'Task has no active lock' } }, 'Task has no active lock'],
      ['a detail object\'s error', { detail: { error: 'Quota exceeded' } }, 'Quota exceeded'],
      ['its message, with no detail', { message: 'Workspace is locked' }, 'Workspace is locked'],
      ['its error, with no detail or message', { error: 'Not a member of this project group' }, 'Not a member of this project group'],
      ['a JSON string', 'Gateway timed out', 'Gateway timed out']
    ])('gives %s', async (_, body, expected) => {
      await expect(reasonFor(HttpResponse.json(body, { status: 409 }))).resolves.toBe(expected);
    });

    it('joins a detail list and names fields in body validation errors', async () => {
      const body = {
        detail: [
          { type: 'missing', loc: ['body', 'name'], msg: 'Field required' },
          { type: 'int_parsing', loc: ['body', 'task_size'], msg: 'Input should be a valid integer' },
          { message: 'Instructions are too long' }
        ]
      };

      await expect(reasonFor(HttpResponse.json(body, { status: 422 })))
        .resolves.toBe('name: Field required; task_size: Input should be a valid integer; Instructions are too long');
    });

    it('formats a nested body validation location', async () => {
      const body = {
        detail: [{ loc: ['body', 'polygon', 'coordinates', 0], msg: 'Invalid ring', type: 'value_error' }]
      };

      await expect(reasonFor(HttpResponse.json(body, { status: 422 })))
        .resolves.toBe('polygon.coordinates[0]: Invalid ring');
    });

    it('adds the task number of an existing lock', async () => {
      const body = {
        detail: {
          message: 'User already holds a lock in this project',
          existing_lock: { task_number: 3, locked_at: '2026-01-16T12:00:00.000Z' }
        }
      };

      await expect(reasonFor(HttpResponse.json(body, { status: 409 })))
        .resolves.toBe('User already holds a lock in this project. Existing lock: Task #3.');
    });
  });

  // @test unit: a body that isn't JSON is the reason only when its Content-Type is text/plain; any other body,
  //             such as a proxy's HTML error page, or one that gives no reason (empty, blank, or JSON without
  //             one) gives the caller's fallback
  describe('a body that isn\'t JSON', () => {
    it('gives a text/plain body', async () => {
      await expect(reasonFor(plainText('The changeset 4242 was not yet closed', 409)))
        .resolves.toBe('The changeset 4242 was not yet closed');
    });

    it('gives a text/plain body sent with a charset, without its surrounding space', async () => {
      const response = new HttpResponse('  Rate limit exceeded\n', {
        status: 429,
        headers: { 'Content-Type': 'Text/Plain; charset=utf-8' }
      });

      await expect(reasonFor(response)).resolves.toBe('Rate limit exceeded');
    });

    it.each([
      ['a proxy\'s HTML error page', () => HttpResponse.html(
        '<html><head><title>502 Bad Gateway</title></head><body><h1>502 Bad Gateway</h1></body></html>',
        { status: 502 }
      )],
      ['an XML body', () => HttpResponse.xml('<error>Service unavailable</error>', { status: 503 })],
      ['a body with no Content-Type', () => new HttpResponse(new TextEncoder().encode('Service Unavailable'), { status: 503 })],
      ['JSON that can\'t be read', () => new HttpResponse('{"detail": ', {
        status: 500,
        headers: { 'Content-Type': 'application/json' }
      })]
    ])('gives the fallback for %s', async (_, response) => {
      await expect(reasonFor(response())).resolves.toBe(FALLBACK);
    });

    it.each([
      ['an empty body', () => new HttpResponse(null, { status: 500 })],
      ['a blank text/plain body', () => plainText(' \n ')],
      ['JSON without a reason', () => HttpResponse.json({ status: 'error', detail: [] }, { status: 500 })]
    ])('gives the fallback for %s', async (_, response) => {
      await expect(reasonFor(response())).resolves.toBe(FALLBACK);
    });
  });

  // @test unit: the server's reason is at most 300 characters (an emoji counting as one, never split): a longer
  //             one is cut short, ending with "…", and keeps the existing-lock note after it
  describe('a long reason', () => {
    const longReason = `Invalid quest definition: ${'abcdefghij'.repeat(60)}`;

    it('cuts a text/plain reason over 300 characters to its first 299 and "…"', async () => {
      await expect(reasonFor(plainText(longReason))).resolves.toBe(`${longReason.slice(0, 299)}…`);
    });

    it('cuts a JSON reason the same way', async () => {
      await expect(reasonFor(HttpResponse.json({ detail: longReason }, { status: 400 })))
        .resolves.toBe(`${longReason.slice(0, 299)}…`);
    });

    it('cuts a long list of validation errors the same way', async () => {
      const detail = Array.from({ length: 20 }, (_, index) => ({ msg: `Field ${index + 1} is required` }));
      const list = detail.map(item => item.msg).join('; ');

      const reason = await reasonFor(HttpResponse.json({ detail }, { status: 422 }));

      expect(reason).toMatch(/^Field 1 is required; Field 2 is required; .*…$/);
      expect(list.startsWith(reason.slice(0, -1))).toBe(true);
      expect(characterCount(reason)).toBeLessThanOrEqual(300);
    });

    it('keeps a reason of exactly 300 characters whole', async () => {
      const reason = longReason.slice(0, 300);

      await expect(reasonFor(plainText(reason))).resolves.toBe(reason);
    });

    it('doesn\'t end the cut with a space before "…"', async () => {
      const reason = `${'a'.repeat(297)}  ${'b'.repeat(10)}`;

      await expect(reasonFor(plainText(reason))).resolves.toBe(`${'a'.repeat(297)}…`);
    });

    it('counts an emoji as one character and never splits it', async () => {
      const reason = `${'a'.repeat(298)}🚧${'b'.repeat(10)}`;

      await expect(reasonFor(plainText(reason))).resolves.toBe(`${'a'.repeat(298)}🚧…`);
    });

    it('keeps the existing-lock note after a long message', async () => {
      const body = { detail: { message: longReason, existing_lock: { task_number: 3 } } };

      const reason = await reasonFor(HttpResponse.json(body, { status: 409 }));

      expect(reason).toMatch(/^Invalid quest definition: abcdefghij.*… Existing lock: Task #3\.$/);
      expect(characterCount(reason)).toBeLessThanOrEqual(300);
    });
  });

  // @test unit: an error without a response gives its own message, else (no message, or not an Error) the
  //             caller's fallback
  describe('an error without a response', () => {
    it('gives the error\'s own message', async () => {
      await expect(resolveHttpErrorMessage(new TypeError('Failed to fetch'), FALLBACK)).resolves.toBe('Failed to fetch');
    });

    it.each([
      ['an error with a blank message', new Error('  ')],
      ['something other than an error', { message: 'Not an Error' }],
      ['nothing', undefined]
    ])('gives the fallback for %s', async (_, error) => {
      await expect(resolveHttpErrorMessage(error, FALLBACK)).resolves.toBe(FALLBACK);
    });
  });
});
