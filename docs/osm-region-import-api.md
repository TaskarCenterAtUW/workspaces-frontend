# Create a workspace from an OSM region: API the frontend expects

**For the workspaces-backend team.** The frontend for "Create from OSM Region"
(`/workspace/create/osm`) is built against the contract below. The endpoint
doesn't exist yet, so until it ships the page's Create button gets an error
from the API (and says so). Nothing else in the app depends on it.

## What the user does

1. Chooses an area on a map: draws a polygon (the only drawing tool), picks
   a place from a Nominatim search, or uploads a GeoJSON boundary. Whatever
   the source, they can then drag its corners on the map to adjust it.
2. Enters a workspace title and project group (the Blank workspace fields,
   with the same `workspaces/check` and `workspaces/check-create` calls).
3. Submits. The frontend sends one request; the backend creates the workspace
   and queues a job that imports the OSM data inside the boundary.
4. The dashboard lists the workspace as **Queued**, then **Importing**, then
   **Ready** or **Failed**.

## `POST /api/v1/workspaces/from-osm`

Authenticated like `POST /workspaces` (bearer token; the caller must be able to
create an `osw` workspace in the project group, the same rule as
`check-create`).

### Request body (`application/json`)

```json
{
  "title": "Capitol Hill Sidewalks",
  "type": "osw",
  "tdeiProjectGroupId": "11111111-1111-1111-1111-111111111111",
  "boundary": {
    "type": "Feature",
    "geometry": { "type": "Polygon", "coordinates": [[[-122.33, 47.61], [-122.30, 47.61], [-122.30, 47.64], [-122.33, 47.64], [-122.33, 47.61]]] },
    "properties": {}
  },
  "boundarySource": "search",
  "placeName": "Capitol Hill, Seattle, King County, Washington, United States",
  "createdBy": "22222222-2222-2222-2222-222222222222",
  "createdByName": "Tester"
}
```

| Field | Notes |
|---|---|
| `title`, `tdeiProjectGroupId`, `createdBy`, `createdByName` | As in `WorkspaceCreate`. |
| `type` | Always `osw` from this page. |
| `boundary` | A GeoJSON `Feature` whose geometry is **always a single `Polygon`**: one closed outer ring, no holes, never a `MultiPolygon`, in WGS 84 lon/lat. A search result with a multi-part outline sends its largest part; one without an outline sends its bounding box. An upload sends its largest polygon. The user may have moved, added or removed corners on the map before sending. |
| `boundarySource` | `polygon` (drawn), `search` or `upload`; for the record only. |
| `placeName` | Only when `boundarySource` is `search`. |

The frontend checks the boundary has an area and valid coordinates, but sets
**no size limit**. The backend should reject an area too large to import (we
suggest `422` with a `detail` the user can act on, e.g. "The area is larger
than 500 km². Choose a smaller area."); the page shows that message.

### Response

`201` or `202` with the new workspace's integer ID, and the job's ID if there
is one:

```json
{ "workspaceId": 77, "jobId": 3 }
```

`id` is accepted in place of `workspaceId`. Errors use the usual
`HTTPValidationError` / `detail` shape.

### Expected backend behaviour

- Create the workspace row and its OSM database (the frontend doesn't call
  `PUT osm/workspaces/{id}` for this flow, unlike a blank workspace).
- Queue a job (`job_type` starting with `workspace-import`, so the dashboard's
  failure dialog finds it via `GET workspaces/{id}/jobs`) that fetches OSM
  data for the boundary (e.g. Overpass or a planet extract, clipped to the
  boundary) and loads it into the workspace.
- Report its progress in the workspace's `importStatus`.

## `importStatus` values

`GET workspaces/mine` (and `GET workspaces/{id}`) already return
`importStatus`; this adds one value:

| `importStatus` | Dashboard shows | Meaning |
|---|---|---|
| `queued` (**new**) | Queued | Job created, not started. |
| `in-progress` | Importing | Job running. |
| `completed` | Ready | Data loaded. |
| `failed` | Failed | Job failed; details from `GET workspaces/{id}/jobs`. |

While any listed workspace is `queued` or `in-progress`, the dashboard re-reads
`GET workspaces/mine` every 15 seconds. `importStatus` isn't in the vendored
OpenAPI spec yet (`test/contract/openapi.json`); please add it, and the new
endpoint, so the contract tests can cover them.

## Place search

Search goes straight from the browser to Nominatim
(`VITE_NOMINATIM_URL`, default `https://nominatim.openstreetmap.org/`), one
request per submit, as its usage policy asks. For heavier use, point that at a
TDEI-hosted Nominatim; the backend isn't involved.
