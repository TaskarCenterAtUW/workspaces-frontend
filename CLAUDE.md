# CLAUDE.md

Guidance for working in this repo. Focused on the test infrastructure and
conventions established for it; see `README.md` for app setup.

## Project

- **TDEI Workspaces frontend** — Nuxt 4 / Vue 3 **SPA** (`ssr: false`),
  bootstrap-vue-next UI, maplibre-gl maps.
- API access is via class-based HTTP clients in `services/` (all extend
  `BaseHttpClient` in [services/http.ts](services/http.ts), which wraps `fetch`).
  Clients are constructed in [services/index.ts](services/index.ts) from
  `import.meta.env.VITE_*` URLs.
- Types in `types/`; the workspace API shapes mirror the backend OpenAPI spec
  (integer `id`, `title` not `name`, uuid `tdeiProjectGroupId`, etc.).
- A page that can't render without its workspace loads it with
  `loadWorkspace(id)` ([composables/loadWorkspace.ts](composables/loadWorkspace.ts)),
  not `workspacesClient.getWorkspace`. The API's 404 (no such workspace, or one
  outside the user's project groups) then shows "Workspace not found"
  ([error.vue](error.vue)) instead of a 500.

## Testing

Stack: **Vitest** (unit) + **Playwright** (e2e) + **MSW** (shared API stubs) +
an **OpenAPI contract validator**. Config: [vitest.config.ts](vitest.config.ts),
[playwright.config.ts](playwright.config.ts).

### Run

```bash
./run-tests.sh            # eslint + unit + e2e
./run-tests.sh unit       # vitest only
./run-tests.sh e2e        # playwright only
./run-tests.sh integrations   # the deployed Rapid builds (needs the network)
./run-tests.sh --update-snapshots   # extra args pass through to playwright
```

CI's coverage table is **line** coverage of the unit and e2e runs combined.
`npm run coverage:combine` merges them by line
([scripts/merge-coverage.mjs](scripts/merge-coverage.mjs)): Vitest (V8) and the
e2e build (istanbul) number statements differently, so merging statements drops
or double-counts hits. Unit coverage counts `services/`, `util/`, `composables/`,
`components/` and `app/`. The e2e build counts those plus `pages/`,
`middleware/`, `plugins/`, `layouts/`, `app.vue` and `error.vue` (the `include`
list in [nuxt.config.ts](nuxt.config.ts)). A file in neither list isn't counted
at all, so add any new source folder or top-level file to nuxt.config.ts's list.
CI fails if total line coverage drops below `FLOOR` in
[scripts/coverage-report.mjs](scripts/coverage-report.mjs); raise it when a
change raises coverage, leaving about two points of headroom. The total varies
between runs of the same code, mostly with whether headless Chrome manages to
render the WebGL maps.

For `.vue` files, [nuxt.config.ts](nuxt.config.ts) hands vite-plugin-istanbul
each component's compiled code under an id it doesn't take for Vue's, so it maps
hits through Vite's real source map. Its own Vue handling maps compiled line N
to line N of the `.vue` file
([upstream issue](https://github.com/iFaxity/vite-plugin-istanbul/issues/435)),
which put e2e hits on the wrong lines. The two runs then agree on a component's
script lines; template lines differ a little, since V8 and istanbul count
template expressions differently.

The e2e suite is written **to the `@test` outline comments (the spec), not the
current code**, so a new e2e failure flags a real app/spec divergence. It
currently passes, with no skipped tests. Unit is always green.

### Layout

```
test/
  setup.ts                 # MSW server lifecycle for vitest
  mocks/
    fixtures.ts            # canned API data — SINGLE SOURCE OF TRUTH (spec-shaped)
    handlers.ts            # MSW http handlers (vitest)
    server.ts              # setupServer(...handlers)
  contract/openapi.json    # vendored backend OpenAPI spec
  unit/                    # vitest: services/ + util/ (default env happy-dom)
  e2e/
    fixtures.ts            # Playwright test fixture + seed helpers
    contract.ts            # recordContract(page) -> OpenAPI validator
    *.spec.ts              # one per page; *.aria.yml + *.png snapshots alongside
  integrations/            # our edit page with the Rapid builds deployed now
    harness.ts             # stubbed workspace, Rapid fetched from its storage
    rapid2.spec.ts, rapid3.spec.ts
```

### Conventions

- **Unit tests** default to the **happy-dom** environment (several `services/`
  modules construct `DOMParser`/`XMLSerializer` at import time; bare node lacks
  them). A test can opt into the full Nuxt env with `// @vitest-environment nuxt`.
- **e2e auth/stubs:** import from `./fixtures` — `test`, `expect`,
  `seedAuthenticatedSession(page)` (call FIRST for any authed page; user is
  "Tester"/`USER_ID`), `seedProjectGroupSelection(page, {id, name})`. Import
  canned data + ids (`aWorkspace`, `myWorkspaces`, `projectGroups`,
  `PROJECT_GROUP_ID`, `USER_ID`, `TEST_API_BASE`) from `../mocks/fixtures`.
- **API stubbing:** in e2e ALL API base URLs point at host `http://api.test/`
  (set in `playwright.config.ts` `webServer.env`). Stub **every** endpoint a page
  hits or the page 500s on the failed fetch. Workspaces API response bodies **must be
  spec-conformant** (the contract validator checks them).
- **Contract testing:** for a page's "validate API calls match the Swagger spec"
  outline, `const c = recordContract(page)` before navigating, drive the page,
  then `expect(c.violations()).toEqual([])`. Only `api.test` workspaces API calls are
  checked (TDEI/OSM hosts are out of spec scope).
- **Snapshots:** use **ARIA** snapshots (`toMatchAriaSnapshot()`), not pixel
  screenshots — they're text-based and cross-platform stable. Don't snapshot
  volatile content (blob URLs, transient toasts). Regenerate with
  `--update-snapshots`.
- **Lint:** the project's style is **semicolons** and **no trailing commas**
  (`nuxt.config.ts` `eslint.config.stylistic`). New code must comply.
  [eslint.config.mjs](eslint.config.mjs) enforces both in `test/` only: app
  source still has about 1,000 older cases, so the two rules are off there and
  new app code has to keep to them by hand. `npm run lint` (CI) and
  `run-tests.sh` lint the whole codebase with that config.

### The `@test` comment workflow

Pages carry `@test e2e:` / `@test unit:` outline comments at the top describing
intended behavior. Tests are generated **to the comment (the spec), not the
current code** — if the code diverges, the test is left RED to document the bug.
Don't soften assertions to make buggy code pass.

### Editor integrations

Rapid 3 opens pathways workspaces, and is the default for OSW. Flex opens in
the iD-based Pathways editor everywhere, from a plain button. Wherever the user
opens an OSW workspace (the dashboard and review toolbars, the merge pages'
"Inspect in Editor" and merged-workspace links, a project's task bar), a
dropdown offers "Rapid 3 (default)" then "Rapid 2 (legacy)";
[RapidEditorDropdown](components/RapidEditorDropdown.vue) is the reusable one.
Opening it without a choice (`editorRoute()` / `taskEditorRoute()` in
[util/osm.ts](util/osm.ts), which build the same query, e.g. after a merge)
goes to Rapid 3. The edit page and the task editor choose alike: Rapid 3 given
`editor=rapid3` (and a deployed Rapid 3), else Rapid 2 for `datatype=osw`, else
the Pathways editor. The one difference is a link with no `datatype`: the edit
page opens the Pathways editor, but the task editor opens Rapid 2, as older
task links expect. Rapid 3 styles shared by both pages (hiding OpenStreetMap
wording, GTFS labels) are in [assets/scss/editors.scss](assets/scss/editors.scss),
keyed on the container's `editorContainer rapid3` classes.

Both are deployed apart from this repo, to
`wsrapid.blob.core.windows.net/editor/{dev,stage,prod}/`. A Rapid release can
break us without any change here, and often quietly: many of our hooks into
Rapid skip themselves when what they patch is gone. `npm run test:integrations`
([playwright.integrations.config.ts](playwright.integrations.config.ts)) opens
our edit page with each environment's builds (a Playwright project per
environment) on a stubbed workspace. It checks that each Rapid opens an OSW
workspace, that every Rapid member our code uses is still there, that each hook
installed (the `__gtfs*` flags), and that the pathways tools still work: the
whole-workspace load, level views and
far-end fading, the station highlight, value labels, the GTFS validators,
automatic outlines and their undo labels. Its OSM API stubs answer like the
real API (the map call includes `bounds`), and a validator that throws fails the
run, though Rapid only logs it. CI runs it on every push as its own
job, "Editor integrations", so a failure there with no related change of ours
means a deployed Rapid build changed. When our code starts using another Rapid
member, add it to the spec's path lists (`Rapid.X` names are read from the
source). The iD-based Pathways editor (flex, and pathways where no Rapid 3 is
deployed), at `wsrapid.blob.core.windows.net/ideditor/{dev,stage,prod}/`, isn't
checked there; its members are faked in
[test/e2e/fake-editors.ts](test/e2e/fake-editors.ts).

## Create from OSM region

[pages/workspace/create/osm.vue](pages/workspace/create/osm.vue) creates an OSW
workspace from an area chosen on a map: drawn (one tool, Draw polygon, which looks and
works like the project wizard's; both maps take their style from `POLYGON_EDITOR_PAINT`
in [services/polygon-editor.ts](services/polygon-editor.ts)), a Nominatim
place (outline, else bounding box), or an uploaded GeoJSON (validated by the
project wizard's AOI parser). The boundary is always one `Polygon`; uploaded
`MultiPolygon` and multi-polygon files are rejected, while multi-part search
results keep their largest part. Whatever its source, its corners can be
dragged, added (drag a side's midpoint) and removed (double-click) on the map. The polygon, as sent, may be at most 1 MB (`MAX_POLYGON_BYTES`
in [util/osm-region.ts](util/osm-region.ts)); uploads over 1 MB are refused.
The page posts the selected area's GeoJSON `Polygon` geometry (not a Feature)
to `workspaces/from-osm`. Nominatim is
searched on submit only (its usage policy), at `VITE_NOMINATIM_URL`
(`http://api.test/nominatim/` in e2e). Title and project group are
[WorkspaceDetailsFields](components/WorkspaceDetailsFields.vue), shared with the
Blank form; a page using it sets the initial project group before it renders,
since a value the picker emits during setup never re-renders the page.

Import statuses: `queued` (Queued), `in-progress` (Importing), `completed`
(Ready), `failed` (Failed). `isImportPending()` in
[util/workspace-jobs.ts](util/workspace-jobs.ts) covers the first two; use it
rather than comparing to `'in-progress'`. The dashboard re-reads statuses every
15 s while any import is pending.

## Background imagery

When a workspace opens in Rapid, [util/rapid-background.ts](util/rapid-background.ts)
chooses its background, in this order. Keep to it when changing imagery selection:

1. **`background=` in the URL**, if it covers the center of the view (a custom
   template in the URL is always honored, since it declares no coverage).
2. **The user's saved pick for this workspace**, if it covers the center of the
   view. Partial coverage is fine because they chose it. A pick that doesn't
   cover the workspace resets to step 3. Picks are per workspace, in the
   browser's local storage, recorded only from Rapid's Background pane; a custom
   pick saves its own template, because Rapid has one custom slot.
3. **Our pick, only from sources covering the whole extent** (sampled at nine
   points across the bbox; worldwide sources qualify): the current imagery, then
   the area's best, then the first. Never custom imagery, since we can't know
   what it covers.
4. **If nothing covers the whole extent**, what covers the center of the view,
   rather than no imagery.

## Gotchas (learned the hard way)

- **OSM URLs include `/api/0.6/`.** The OSM client base is
  `http://api.test/osm/api/0.6/`. Route globs must be e.g.
  `**/osm/api/0.6/changesets.json**`. Also: glob `*` matches a single path
  segment, so `**/osm/changeset/*/upload` will NOT match
  `osm/api/0.6/changeset/777/upload`.
- **`DatasetTypeRadio` is a Bootstrap `.btn-check`** (hidden `<input>` + visible
  `<label>`). `.check()` times out — click the label text instead
  (`getByText('GTFS Pathways').click()`).
- **`app-icon` renders material-icon ligature text** (e.g. "menu_book") into
  element text/accessible names. Match headings/buttons by regex name or stable
  class/href, not exact accessible name.
- **Playwright `getByRole({ name })` is substring/normalized** unless
  `exact: true`. "Delete this workspace" also matches "...want to delete this
  workspace" — anchor or use `exact: true`.
- **`selectOption` needs a string/value/index**, not a regex object.
- **maplibre-gl renders headless.** Chromium draws WebGL2 in software
  (SwiftShader; `playwright.config.ts` pins the flag, and `webgl.spec.ts` checks
  it), the same on macOS and Linux CI, so map tests are deterministic. The
  `test` fixture serves a blank style and grey tiles in place of OpenFreeMap and
  Bing (`stubMapNetwork`), because maplibre fires `load` only after every style
  and tile request settles. Assert through the DOM and URL where you can (lock
  markers, the editor's `#map=` hash, panels). Where only the canvas shows a
  result, count pixels of a colour with a generous threshold (`findColours` in
  [test/e2e/map-pixels.ts](test/e2e/map-pixels.ts)); never use pixel
  screenshots. Camera eases have no DOM signal, so wait them out. The dashboard
  auto-selects a workspace when a project group has workspaces (→ mounts the
  map).
- **Nuxt dev server compiles routes lazily**, so cold parallel hits can be slow;
  `playwright.config.ts` sets a 10s `expect` timeout to absorb it. Run e2e
  against a production build if you want pre-compiled routes.
- **Playwright route precedence is most-recently-registered-first** — register
  per-test override routes AFTER (or in a way that wins over) shared stub helpers.
- **Fix the clock before seeding the session.** `seedAuthenticatedSession` sets
  the token to expire a day after the page's `Date.now()`. Called before
  `page.clock.setFixedTime(<past date>)`, it reads the real time, so the refresh
  delay overflows `setTimeout` and the token refresh loops. Call
  `setFixedTime` first.

## Permission Structure

Project Group Admin ("POC")
* Superuser for the whole project group
* Implied by "poc" role in TDEI

Lead/Owner/Workspace Admin
* Admin-level access for a workspace
* Configures workspace settings and quest definitions
* Assigns users to workspace teams
* Ability to merge changes from other workspace
* Exports data to TDEI (with appropriate TDEI core roles)
* Granted by Workspaces setting.

Contributor/Data Generator
* Modifies workspace data--all modifications need validation
* Implied by membership in TDEI project group

Validator
* Modifies workspace data and approves changes from contributors
* Granted by Workspaces setting.

Viewer/Member/Everyone Else
* Read-only access to workspace data
* With express TDEI sign-up, the need for this access level diminishes greatly
* Granted by Workspaces setting.

## What Each Role Can Do

Below is the *intended* capability matrix annotated with **what the frontend
actually enforces** (validated against the code on 2026-06-25). The frontend
recognizes only three workspace roles — `lead | validator | contributor`
([types/workspaces.ts](types/workspaces.ts)) — exposed via
[composables/useWorkspaceRole.ts](composables/useWorkspaceRole.ts), which
provides `isLead` and `isValidator` only (and **`isValidator` is true for leads
too**). There is no `isContributor`/`isPoc` helper at the workspace-role layer.

Project Lead
* Edit Metadata — ✅ enforced (`isLead`, [General.vue](components/settings/panel/General.vue))
* Edit Longform Quests — ⚠️ enforced but also requires Publish to be on (the
  workspace published for external apps), and is locked while a save runs:
  `appControlsDisabled = !isLead || !isPublished || isSaving`
  ([Apps.vue](components/settings/panel/Apps.vue))
* Toggle App-Enabled Flag — ✅ enforced (`isLead`, [Apps.vue](components/settings/panel/Apps.vue))
* Delete Workspace — ✅ enforced (`isLead`, [Delete.vue](components/settings/panel/Delete.vue))
* Define User Teams — ✅ enforced (`isLead`, [teams/index.vue](pages/workspace/[id]/settings/teams/index.vue), [MembersDialog.vue](components/teams/MembersDialog.vue))
* Define Groups or Roles — ✅ enforced (`isLead`, [members.vue](pages/workspace/[id]/settings/members.vue))
* Export to TDEI — ❌ **not gated by the workspace `lead` role.** Eligibility is
  `pg.roles.includes('poc') || pg.roles.includes('<type>_data_generator')` —
  i.e. **TDEI project-group roles**, not the workspace role
  ([export/tdei.vue](pages/workspace/[id]/export/tdei.vue)). A Lead without one
  of those TDEI roles cannot export; a non-lead with `poc` can.
* Validate Changeset — ✅ enforced (`isValidator`, [review/Toolbar.vue](components/review/Toolbar.vue))
* Merge Changes From Another Workspace: ⚠️ enforced in the UI only (`isLead`,
  on the menu entry in [Toolbar.vue](components/dashboard/Toolbar.vue) and on
  both [merge/index.vue](pages/workspace/[id]/merge/index.vue) and
  [merge/conflicts.vue](pages/workspace/[id]/merge/conflicts.vue)). **No
  server-side merge endpoint exists**, so the merge runs entirely in the browser
  and nothing checks the `lead` role on the server. The one backend control on
  the path is `POST /api/v1/workspaces`, which rejects a project group the
  caller does not belong to. Merge targets are restricted to workspaces built from the same TDEI dataset
  **and** in the same project group, and the destination picker is constrained
  to the workspace's own project group, so a merge cannot move data across a
  tenant boundary.
* Move Workspace from Project Group to Project Group — ❌ **not implemented.**
  No `move`/`transfer`/`changeProjectGroup` code exists anywhere in the frontend.
* Edit POSM Element — ✅ available, but **not role-gated** (see note below)

Validator
* Export to TDEI — ❌ same as above — gated on TDEI `poc`/`data_generator`,
  never on the `validator` workspace role
* Validate Changeset — ✅ enforced (`isValidator` covers `validator`)
* Edit POSM Element — ✅ available, but **not role-gated** (see note below)

Contributor
* Edit POSM Element — ✅ available, but **not role-gated** (see note below)

Authenticated User With PG/Workspace Association
* Edit POSM Element — ✅ available, but **not role-gated** (see note below)

**Note on "Edit POSM Element":** the editor page
([edit.vue](pages/workspace/[id]/edit.vue)) has **zero role gating**. Its only
gates are `auth.global.ts` (authentication, not role) and `loadWorkspace(id)`,
which shows "Workspace not found" for a workspace the API won't return (one
outside the user's project groups). Any user who can see the workspace loads
the editor. The "contributor edits need validation" and
"viewer is read-only" distinctions are **not enforced in this frontend**; they
would have to be enforced by the backend / changeset-validation flow.

## Test status

The e2e suite currently passes with **no skipped tests**: the six dashboard
flows and the merge conflicts map-and-tag-table flow that were `test.fixme`
while maps could not render headless now run. Some heavy authed pages (e.g. `settings/members`) can flake under high parallelism
(the lazy-compile issue above) — run serially (`--workers=1`) for deterministic
results.
