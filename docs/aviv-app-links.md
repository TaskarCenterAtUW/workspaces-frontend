# Opening team invites in AVIV ScoutRoute

A team's invite QR encodes `https://<workspaces site>/join/{workspaceId}?team={teamId}&code={campaignCode}`.
On a phone, the invite page works like the TDEI portal's `/app-link` page:

| Phone | What the page shows |
|---|---|
| iPhone | "Tap **Open** in the banner at the top", once `VITE_AVIV_IOS_APP_LINKS=true`, plus **Install iOS App** |
| Android | **Open Android App** (`VITE_AVIV_JOIN_LINK`), plus **Install Android App** |
| Desktop | Nothing extra |

The browser join stays underneath on phones, so the invite still works without the app.

## What Workspaces serves

`public/.well-known/apple-app-site-association` claims `/join/*` for
`G8MQVE5WWW.tech.opentoall.aviv.scoutroute`, the same app ID the TDEI portal
uses for `/app-link/*`. It is served as JSON by
[staticwebapp.config.json](../staticwebapp.config.json) (Azure) and
[nginx.conf](../nginx.conf) (Docker).

Android's `assetlinks.json` is **not** added yet: it needs the app's package
name and the SHA-256 fingerprint of its signing certificate. When the AVIV team
provides them, add `public/.well-known/assetlinks.json`:

```json
[{
  "relation": ["delegate_permission/common.handle_all_urls"],
  "target": {
    "namespace": "android_app",
    "package_name": "<package name>",
    "sha256_cert_fingerprints": ["<SHA-256 fingerprint>"]
  }
}]
```

## What the AVIV app needs

1. **iOS:** add `applinks:<workspaces host>` for each Workspaces site (dev, stage,
   prod) to the app's Associated Domains, and ship a build. Until then iOS shows
   no banner on `/join`, so leave `VITE_AVIV_IOS_APP_LINKS` unset. With it, the
   iPhone camera opens a scanned invite straight in the app.
2. **Android:** an intent filter with `android:autoVerify="true"` for
   `https://<workspaces host>/join/*` (and `assetlinks.json` above), so a scan
   opens the app. The page's Open button uses the scheme link in
   `VITE_AVIV_JOIN_LINK`, e.g.
   `avivscr://join?workspace={workspaceId}&team={teamId}&code={code}&env=dev`.
3. **Handle the invite:** read the workspace id, team id and campaign code from
   either link, sign the user in, show the team, and on confirmation call
   `POST /api/v1/workspaces/{workspaceId}/teams/{teamId}/members` with
   `{ "campaignCode": "<code>" }`, as the web page does.

## Settings

All are build-time `VITE_*` values (see `.env.example`; on Azure they come from
the environment's `ENV_CONFIG`):

- `VITE_AVIV_JOIN_LINK`: Android open link; `{workspaceId}`, `{teamId}` and `{code}` are filled in.
- `VITE_AVIV_IOS_INSTALL_URL`, `VITE_AVIV_ANDROID_INSTALL_URL`: install links (TestFlight, Firebase).
- `VITE_AVIV_IOS_APP_LINKS`: `true` once the iOS app handles `/join` links.
