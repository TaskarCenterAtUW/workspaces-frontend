const SSO_RETURN_TO_KEY = 'tdei-sso-return-to';
const SSO_FALLBACK_KEY = `${SSO_RETURN_TO_KEY}-fallback`;
const SSO_ATTEMPT_KEY_PREFIX = `${SSO_RETURN_TO_KEY}-attempt:`;
export const SSO_ATTEMPT_QUERY = 'returnAttempt';

function tdeiApiEndpoint(path: string): URL {
  const configuredBaseUrl = import.meta.env.VITE_TDEI_API_URL;

  if (!configuredBaseUrl) {
    throw new Error('VITE_TDEI_API_URL is required');
  }

  const baseUrl = new URL(configuredBaseUrl, window.location.origin);
  if (!baseUrl.pathname.endsWith('/')) {
    baseUrl.pathname += '/';
  }

  return new URL(path, baseUrl);
}

function callbackUrl(path: string): string {
  return new URL(path, window.location.origin).toString();
}

function safeReturnTo(returnTo: string): string {
  try {
    const url = new URL(returnTo, window.location.origin);
    if (url.origin !== window.location.origin) return '/dashboard';
    return `${url.pathname}${url.search}${url.hash}`;
  }
  catch {
    return '/dashboard';
  }
}

// Each SSO attempt stores its own return route in sessionStorage. A separate
// shared fallback in localStorage lets registration finish in a new tab.
// Both expire so an abandoned login cannot affect a later one.
//
// Test outline → generated in test/unit/services/sso.test.ts
// @test unit: prepareTdeiSsoLogin stores the return route so a different tab (fresh sessionStorage) still reads it
// @test unit: the stored return route expires after SSO_RETURN_TO_TTL_MS and falls back to /dashboard
// @test unit: consumeSsoReturnTo returns the route once, then /dashboard
// @test unit: off-origin return routes are replaced with /dashboard
// @test unit: a route saved in sessionStorage by an older build is still honored
export const SSO_RETURN_TO_TTL_MS = 60 * 60 * 1000;

interface StoredReturnTo {
  path: string;
  expiresAt: number;
}

function readRecord(storage: Storage, key: string): string | null {
  try {
    const raw = storage.getItem(key);
    if (raw) {
      const stored = JSON.parse(raw) as Partial<StoredReturnTo>;
      if (typeof stored.path === 'string' && typeof stored.expiresAt === 'number'
        && stored.expiresAt > Date.now()) {
        return stored.path;
      }
      storage.removeItem(key);
    }
  }
  catch {
    // Nothing usable saved.
  }

  return null;
}

function readSharedReturnTo(): string | null {
  const current = readRecord(localStorage, SSO_FALLBACK_KEY)
    ?? readRecord(sessionStorage, SSO_FALLBACK_KEY);
  if (current) return current;

  // An older build stored the expiring record under the base key.
  const legacyLocal = readRecord(localStorage, SSO_RETURN_TO_KEY);
  if (legacyLocal) return legacyLocal;

  // Older builds stored just the path in sessionStorage. New writes never use
  // this key, so it remains a legacy-only fallback.
  try {
    return sessionStorage.getItem(SSO_RETURN_TO_KEY);
  }
  catch {
    return null;
  }
}

function storedReturnTo(path: string): string {
  const value: StoredReturnTo = { path, expiresAt: Date.now() + SSO_RETURN_TO_TTL_MS };
  return JSON.stringify(value);
}

function writeSharedReturnTo(path: string): void {
  const value = storedReturnTo(path);

  try {
    localStorage.removeItem(SSO_RETURN_TO_KEY);
    localStorage.setItem(SSO_FALLBACK_KEY, value);
    sessionStorage.removeItem(SSO_FALLBACK_KEY);
  }
  catch {
    // If the local write failed, do not let an older local record take
    // precedence over this tab's expiring fallback.
    try {
      localStorage.removeItem(SSO_RETURN_TO_KEY);
      localStorage.removeItem(SSO_FALLBACK_KEY);
    }
    catch {
      // Removal is best-effort when localStorage is blocked.
    }

    try {
      sessionStorage.setItem(SSO_FALLBACK_KEY, value);
    }
    catch {
      // Can't save it anywhere, so we'll land on /dashboard after login.
    }
  }
}

function writeAttemptReturnTo(attempt: string, path: string): void {
  try {
    sessionStorage.setItem(`${SSO_ATTEMPT_KEY_PREFIX}${attempt}`, storedReturnTo(path));
  }
  catch {
    // The shared fallback still covers this attempt.
  }
}

function clearSharedReturnTo(): void {
  try {
    localStorage.removeItem(SSO_RETURN_TO_KEY);
    localStorage.removeItem(SSO_FALLBACK_KEY);
  }
  catch {
    // ignore
  }

  try {
    sessionStorage.removeItem(SSO_RETURN_TO_KEY);
    sessionStorage.removeItem(SSO_FALLBACK_KEY);
  }
  catch {
    // ignore
  }
}

function clearStoredReturnTo(): void {
  clearSharedReturnTo();
  try {
    for (let index = sessionStorage.length - 1; index >= 0; index--) {
      const key = sessionStorage.key(index);
      if (key?.startsWith(SSO_ATTEMPT_KEY_PREFIX)) {
        sessionStorage.removeItem(key);
      }
    }
  }
  catch {
    // ignore
  }
}

export function getStoredSsoReturnTo(): string {
  return safeReturnTo(readSharedReturnTo() || '/dashboard');
}

export function consumeSsoReturnTo(attempt: unknown = ''): string {
  if (typeof attempt === 'string' && attempt) {
    const key = `${SSO_ATTEMPT_KEY_PREFIX}${attempt}`;
    const attemptReturnTo = readRecord(sessionStorage, key);
    try {
      sessionStorage.removeItem(key);
    }
    catch {
      // ignore
    }
    if (attemptReturnTo) {
      return safeReturnTo(attemptReturnTo);
    }
  }

  const returnTo = getStoredSsoReturnTo();
  clearSharedReturnTo();
  return returnTo;
}

export function prepareTdeiSsoLogin(returnTo: string = '/dashboard'): string {
  const safePath = safeReturnTo(returnTo);
  const attempt = crypto.randomUUID();
  writeAttemptReturnTo(attempt, safePath);
  writeSharedReturnTo(safePath);

  const redirectUrl = tdeiApiEndpoint('sso-redirect');
  const callback = new URL(callbackUrl('/auth/callback'));
  callback.searchParams.set(SSO_ATTEMPT_QUERY, attempt);
  redirectUrl.searchParams.set('redirect_uri', callback.toString());

  const clientId = import.meta.env.VITE_KEYCLOAK_CLIENT_ID;
  if (clientId) {
    redirectUrl.searchParams.set('client_id', clientId);
  }

  return redirectUrl.toString();
}

export function startTdeiSsoLogin(returnTo: string = '/dashboard'): void {
  const redirectUrl = prepareTdeiSsoLogin(returnTo);
  window.location.assign(redirectUrl);
}

// returnTo is used by "Switch account", so the next sign-in comes back to the
// same page. A normal logout clears any saved page, so the next sign-in
// doesn't jump somewhere from an old attempt.
// @test unit: startTdeiSsoLogout with a returnTo keeps it for the next sign-in; without one it clears any stored route
export function startTdeiSsoLogout(returnTo?: string): void {
  if (returnTo) {
    writeSharedReturnTo(safeReturnTo(returnTo));
  }
  else {
    clearStoredReturnTo();
  }

  const logoutUrl = tdeiApiEndpoint('sso-logout');
  logoutUrl.searchParams.set('redirect_uri', callbackUrl('/logout/callback'));

  const clientId = import.meta.env.VITE_KEYCLOAK_CLIENT_ID;
  if (clientId) {
    logoutUrl.searchParams.set('client_id', clientId);
  }

  window.location.assign(logoutUrl.toString());
}
