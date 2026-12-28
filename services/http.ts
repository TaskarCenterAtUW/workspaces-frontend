// Test outline → generated in test/unit/services/http.test.ts
// @test unit: resolveHttpErrorMessage gives the server's reason for a failed request from a JSON body: its detail (a string, a detail object's own detail, message or error, or the messages of a detail list, such as a 422's validation errors, joined with "; "; body validation errors name their field), else its message or error; a detail with an existing_lock task number adds " Existing lock: Task #<n>."
// @test unit: a body that isn't JSON is the reason only when its Content-Type is text/plain; any other body, such as a proxy's HTML error page, or one that gives no reason (empty, blank, or JSON without one) gives the caller's fallback
// @test unit: the server's reason is at most 300 characters (an emoji counting as one, never split): a longer one is cut short, ending with "…", and keeps the existing-lock note after it
// @test unit: an error without a response gives its own message, else (no message, or not an Error) the caller's fallback

export type FetchConfig = Omit<RequestInit, 'headers'> & {
  headers?: Record<string, string>;
};

export type HttpBody = BodyInit | object;

export class BaseHttpClientError extends Error {
  response: Response;

  constructor(response: Response) {
    super(`HTTP request failed: ${response.statusText} (${response.url})`)
    this.response = response
  }
}

// The most of the server's reason that is shown: room for a sentence or two, not for
// a stack trace or a page of markup.
const MAX_REASON_LENGTH = 300;

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

// Cuts a reason longer than maxLength characters to maxLength, the last one "…".
// Counts code points, so that the cut can't split an emoji in two.
function shortenReason(reason: string, maxLength = MAX_REASON_LENGTH): string {
  const characters = Array.from(reason);
  return characters.length > maxLength
    ? `${characters.slice(0, maxLength - 1).join('').trimEnd()}…`
    : reason;
}

// Whether the response is plain text, such as "text/plain; charset=utf-8".
function isPlainText(response: Response): boolean {
  const mediaType = response.headers.get('Content-Type')?.split(';')[0] ?? '';
  return mediaType.trim().toLowerCase() === 'text/plain';
}

function bodyValidationPath(value: unknown): string | null {
  if (!Array.isArray(value) || value[0] !== 'body' || value.length < 2) {
    return null;
  }

  return value.slice(1).reduce<string>((path, part) => {
    if (typeof part === 'number') {
      return `${path}[${part}]`;
    }

    if (typeof part !== 'string' || !part.trim()) {
      return path;
    }

    return path ? `${path}.${part.trim()}` : part.trim();
  }, '') || null;
}

function resolveJsonErrorMessage(body: unknown): string | null {
  if (!body || typeof body !== 'object') {
    return nonEmptyString(body);
  }

  const record = body as Record<string, unknown>;
  const detail = record.detail;

  if (Array.isArray(detail)) {
    const messages = detail
      .map((item) => {
        if (!item || typeof item !== 'object') {
          return nonEmptyString(item);
        }
        const itemRecord = item as Record<string, unknown>;
        const message = nonEmptyString(itemRecord.msg) ?? nonEmptyString(itemRecord.message);
        const path = bodyValidationPath(itemRecord.loc);

        return message && path ? `${path}: ${message}` : message;
      })
      .filter((message): message is string => Boolean(message));

    // Several validation errors, such as a 422's, read as a list.
    if (messages.length > 0) {
      return messages.join('; ');
    }
  }

  const detailMessage = nonEmptyString(detail)
    ?? resolveJsonErrorMessage(detail);
  const message = detailMessage
    ?? nonEmptyString(record.message)
    ?? nonEmptyString(record.error);

  if (!message) {
    return null;
  }

  const detailRecord = detail && typeof detail === 'object' && !Array.isArray(detail)
    ? detail as Record<string, unknown>
    : null;
  const existingLock = detailRecord?.existing_lock;
  const lockRecord = existingLock && typeof existingLock === 'object' && !Array.isArray(existingLock)
    ? existingLock as Record<string, unknown>
    : null;
  const taskNumber = lockRecord?.task_number;

  if (
    typeof taskNumber === 'number'
    || (typeof taskNumber === 'string' && taskNumber.trim())
  ) {
    const lockNote = ` Existing lock: Task #${String(taskNumber).trim()}.`;
    // Shortened to leave room for a period and the note, so that a long message
    // can't push the note past the limit.
    const reason = shortenReason(message, Math.max(MAX_REASON_LENGTH - lockNote.length - 1, 1));
    const normalizedMessage = /[.!?…]$/.test(reason) ? reason : `${reason}.`;
    return `${normalizedMessage}${lockNote}`;
  }

  return message;
}

export async function resolveHttpErrorMessage(
  error: unknown,
  fallbackMessage: string
): Promise<string> {
  const response = error instanceof Error && 'response' in error
    ? (error as { response?: Response }).response
    : undefined;

  if (response) {
    try {
      const message = resolveJsonErrorMessage(await response.clone().json());

      if (message) {
        return shortenReason(message);
      }
    }
    catch {
      try {
        // Only plain text reads as a reason: any other body, such as a proxy's HTML
        // error page, would show as markup.
        const message = isPlainText(response)
          ? (await response.clone().text()).trim()
          : '';

        if (message) {
          return shortenReason(message);
        }
      }
      catch {
        // Use the caller's concise fallback when the response body cannot be read.
      }
    }

    return fallbackMessage;
  }

  return error instanceof Error && error.message.trim()
    ? error.message
    : fallbackMessage;
}

export abstract class BaseHttpClient {
  _baseUrl: string;
  _requestHeaders = {
    'Accept': 'application/json',
    'Authorization': '',
    'Content-Type': 'application/json'
  };

  _abortSignal?: AbortSignal;

  constructor(baseUrl: string, signal?: AbortSignal) {
    this._baseUrl = baseUrl;
    this._abortSignal = signal;
  }

  url(rest: string) {
    return this._baseUrl + rest
  }

  _get(url: string, config?: FetchConfig): Promise<Response> {
    return this._send(url, 'GET', undefined, config);
  }

  _post(url: string, body?: HttpBody, config?: FetchConfig): Promise<Response> {
    return this._send(url, 'POST', body, config);
  }

  _put(url: string, body?: HttpBody, config?: FetchConfig): Promise<Response> {
    return this._send(url, 'PUT', body, config);
  }

  _patch(url: string, body?: HttpBody, config?: FetchConfig): Promise<Response> {
    return this._send(url, 'PATCH', body, config);
  }

  _delete(url: string, config?: FetchConfig): Promise<Response> {
    return this._send(url, 'DELETE', undefined, config);
  }

  async _sendTest(url: string, method: string, body?: any): Promise<Response> {
    const response = await fetch(this.url(url), {
      method,
      body,
      headers: {
        Accept: 'application/text',
        Authorization: this._requestHeaders.Authorization
      }
    });

    if (!response.ok) {
      throw new BaseHttpClientError(response);
    }

    return response;
  }

  async _send(
    url: string,
    method: string,
    body?: HttpBody,
    config?: FetchConfig,
  ): Promise<Response> {
    const { headers: configHeaders, ...restConfig } = config ?? {};
    const mergedHeaders: Record<string, string> = {
      ...this._requestHeaders,
      ...configHeaders,
    };
    const requestOptions = {
      method,
      body: undefined as BodyInit | undefined,
      headers: mergedHeaders,
      signal: this._abortSignal,
      ...restConfig,
    };

    // Let the browser set Content-Type (and multipart boundary) for FormData:
    if (body instanceof FormData) {
      delete mergedHeaders['Content-Type'];
      requestOptions.body = body;
    }
    else if (body !== null && body !== undefined && (
      mergedHeaders['Content-Type'] === 'application/json'
      || (
        typeof body === 'object'
        && !(body instanceof Blob)
        && !(body instanceof ArrayBuffer)
        && !ArrayBuffer.isView(body)
        && !(body instanceof URLSearchParams)
        && !(body instanceof ReadableStream)
      )
    )) {
      requestOptions.body = JSON.stringify(body);
    }
    else {
      requestOptions.body = body as BodyInit;
    }

    const response = await fetch(this.url(url), requestOptions);

    if (!response.ok) {
      throw new BaseHttpClientError(response);
    }

    return response;
  }
}
export function withBearerToken(
  config: FetchConfig | undefined,
  accessToken: string
): FetchConfig {
  // Add the current token at send time instead of caching an old header.
  const { headers, ...requestConfig } = config ?? {};

  return {
    ...requestConfig,
    headers: {
      ...headers,
      Authorization: `Bearer ${accessToken}`
    }
  };
}
