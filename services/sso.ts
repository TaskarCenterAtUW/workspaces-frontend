const SSO_RETURN_TO_KEY = 'tdei-sso-return-to';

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

// The return route is kept in localStorage, not sessionStorage, so it survives
// TDEI sign-up flows that finish in a new tab (e.g. an email-verification
// link), which would otherwise land on /dashboard and drop a /join invite.
// It expires so a stale value can't redirect a much later, unrelated login.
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

function readStoredReturnTo(): string | null {
  try {
    const raw = localStorage.getItem(SSO_RETURN_TO_KEY);
    if (raw) {
      const stored = JSON.parse(raw) as Partial<StoredReturnTo>;
      if (typeof stored.path === 'string' && typeof stored.expiresAt === 'number'
        && stored.expiresAt > Date.now()) {
        return stored.path;
      }
    }
  }
  catch {
    // Storage unavailable or malformed value; fall through.
  }

  // A login started before this change saved a bare path in sessionStorage.
  try {
    return sessionStorage.getItem(SSO_RETURN_TO_KEY);
  }
  catch {
    return null;
  }
}

function writeStoredReturnTo(path: string): void {
  const value: StoredReturnTo = { path, expiresAt: Date.now() + SSO_RETURN_TO_TTL_MS };

  try {
    localStorage.setItem(SSO_RETURN_TO_KEY, JSON.stringify(value));
  }
  catch {
    // localStorage blocked; keep the same-tab behavior.
    try {
      sessionStorage.setItem(SSO_RETURN_TO_KEY, path);
    }
    catch {
      // Nowhere to store it; the callback falls back to /dashboard.
    }
  }
}

function clearStoredReturnTo(): void {
  try {
    localStorage.removeItem(SSO_RETURN_TO_KEY);
  }
  catch {
    // ignore
  }

  try {
    sessionStorage.removeItem(SSO_RETURN_TO_KEY);
  }
  catch {
    // ignore
  }
}

export function getStoredSsoReturnTo(): string {
  return safeReturnTo(readStoredReturnTo() || '/dashboard');
}

export function consumeSsoReturnTo(): string {
  const returnTo = getStoredSsoReturnTo();
  clearStoredReturnTo();
  return returnTo;
}

export function prepareTdeiSsoLogin(returnTo: string = '/dashboard'): string {
  writeStoredReturnTo(safeReturnTo(returnTo));

  const redirectUrl = tdeiApiEndpoint('sso-redirect');
  redirectUrl.searchParams.set('redirect_uri', callbackUrl('/auth/callback'));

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

// returnTo is for "Switch account": the next sign-in (from /signin) comes back
// to that page. A plain logout clears any leftover route so the next sign-in
// doesn't jump to a page from an abandoned earlier attempt.
// @test unit: startTdeiSsoLogout with a returnTo keeps it for the next sign-in; without one it clears any stored route
export function startTdeiSsoLogout(returnTo?: string): void {
  if (returnTo) {
    writeStoredReturnTo(safeReturnTo(returnTo));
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
