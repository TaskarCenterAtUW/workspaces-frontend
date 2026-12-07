# AVIV ScoutRoute: opening the app signed in from TDEI Workspaces

**For the AVIV ScoutRoute app team (iOS and Android).**

## What we're doing

A team invite QR in TDEI Workspaces opens `/join/{workspaceId}?team=…&code=…`.
After the user joins the team on their phone, **Open in AVIV ScoutRoute** hands
them to AVIV already signed in. This is the same hand-off the TDEI portal does
after a referral sign-up, using the same links, plus one new value:
**`client`**.

| | Portal (today) | Workspaces (new) |
|---|---|---|
| iOS link | `https://portal-dev.tdei.us/app-link/?env=dev&code=<token>` | `https://workspaces-dev.sidewalks.washington.edu/app-link/?env=dev&code=<token>&client=tdei-workspaces` |
| Android link | `avivscr://?env=dev&code=<token>` | `avivscr://?env=dev&code=<token>&client=tdei-workspaces` |
| `code` | TDEI refresh token, SSO client `tdei-gateway` | TDEI refresh token, SSO client `tdei-workspaces` |

**Why `client` matters:** TDEI only refreshes a token with the SSO client that
issued it. AVIV sends `POST /api/v1/refresh-token` with only the token, so TDEI
uses its default client (`tdei-gateway`) and rejects a Workspaces token with
**401**. With `{ "refreshToken": "…", "clientId": "tdei-workspaces" }` it
returns **200**. Both were checked against `api-dev.tdei.us`.

The links carry no team or workspace: the user has already joined the team in
the browser, so AVIV only has to sign in and show their workspaces.

### Values

| Environment | `env` | Workspaces host |
|---|---|---|
| dev | `dev` | `workspaces-dev.sidewalks.washington.edu` |
| stage | `stage` | `workspaces-stage.sidewalks.washington.edu` |
| prod | `prod` | `workspaces.sidewalks.washington.edu` |

- `client` is `tdei-workspaces` in every environment. Treat it as a value from
  the link, not a constant, so other TDEI apps can use the same hand-off.
- `code` is URL-encoded. Decode it before use, as the portal links already
  need.

## iOS changes

1. **Associated Domains:** in `GoInfoGame.entitlements`, add the Workspaces
   hosts next to the portal ones:
   ```xml
   <string>applinks:workspaces-dev.sidewalks.washington.edu</string>
   <string>applinks:workspaces-stage.sidewalks.washington.edu</string>
   <string>applinks:workspaces.sidewalks.washington.edu</string>
   ```
   Workspaces serves `/.well-known/apple-app-site-association` claiming
   `/app-link` and `/app-link/*` for `G8MQVE5WWW.tech.opentoall.aviv.scoutroute`,
   the same app ID as the portal. Without this entry, iOS ignores that file and
   Safari shows no Open banner on Workspaces.
2. **Read `client`:** in `SceneDelegate.handleUniversalLink`, read `client`
   alongside `code` and `env` and pass it to
   `loginWithRefreshToken(refreshToken:clientId:)`. The handler doesn't check the
   host, so Workspaces links reach it as they are.
3. **Send it when refreshing:** in `APIEndpoint.refreshToken`, when a client id
   is known, send JSON:
   ```json
   { "refreshToken": "<token>", "clientId": "tdei-workspaces" }
   ```
   With no client id, keep sending the bare token as today, so portal links and
   password sign-in are unchanged.
4. **Keep using it:** save the client id with the tokens (Keychain, per
   environment, like `refreshToken`) and send it on **every later refresh**
   (`TokenRefresher`). A refresh without it fails with 401 and signs the user
   out.
5. **Clear it** on sign-out, and on any sign-in that doesn't provide one
   (password sign-in, or a portal link without `client`).

## Android changes

1. **Read `client`:** in the `avivscr://` handler, read `client` alongside
   `code` and `env`.
2. **Send, keep and clear it:** the same as iOS steps 3 to 5: send
   `{ "refreshToken", "clientId" }` when a client id is known, save it with the
   tokens, use it on every refresh, and clear it on sign-out or another sign-in.

Android App Links (`https://<workspaces host>/app-link` opening the app) are
not needed: Workspaces opens `avivscr://` directly on Android. If you add them
later, send us the package name and the SHA-256 fingerprint of the signing
certificate, so we can serve `assetlinks.json`.

## Behaviour to keep

- **Already signed in:** the iOS handler skips the link when a user is signed in
  (`guard !loggedIn`), and Android should do the same, as both do for portal
  links today.
- **Bad or expired token:** show the sign-in screen, as for a bad portal link.
- **Shared session:** AVIV and the Workspaces browser tab share one TDEI session
  after the hand-off, so signing out of one may end the other's session. That's
  expected.

## Testing

1. **Get a Workspaces token on dev:** sign in at
   `https://workspaces-dev.sidewalks.washington.edu`, then in the browser
   console:
   ```js
   JSON.parse(localStorage.getItem('tdei-auth')).refreshToken
   ```
2. **Check the API:**
   ```bash
   curl -s -o /dev/null -w "%{http_code}\n" -X POST https://api-dev.tdei.us/api/v1/refresh-token \
     -H 'Content-Type: application/json' \
     -d '{"refreshToken":"<token>","clientId":"tdei-workspaces"}'
   ```
   This should print 200; without `clientId` it prints 401. Each successful
   refresh uses up that token, so take a fresh one for every test.
3. **iOS:** in Safari, open
   `https://workspaces-dev.sidewalks.washington.edu/app-link/?env=dev&code=<URL-encoded token>&client=tdei-workspaces`.
   Safari should show the Open banner, and tapping it should sign AVIV in.
   Tapping the same link from Notes or Messages should open AVIV directly.
4. **Android:** open `avivscr://?env=dev&code=<URL-encoded token>&client=tdei-workspaces`,
   for example with
   `adb shell am start -a android.intent.action.VIEW -d '<link>'`. AVIV should
   sign in.
5. **Regression:** the portal's links (no `client`) and password sign-in should
   still work, and so should a refresh some time after either kind of sign-in.
6. **Full flow:** scan a team invite QR, join the team in the browser, then tap
   **Open in AVIV ScoutRoute**.

## Workspaces side (for reference)

Workspaces turns the signed-in hand-off on with `VITE_AVIV_SIGN_IN=true` once
this AVIV release is out. Until then the button opens AVIV without signing in
(iOS `goinfogame://`, Android `avivscr://?env=…`). The page is
`pages/app-link.vue`; the links are built by `avivAppLink` in
`util/team-invite.ts`.
