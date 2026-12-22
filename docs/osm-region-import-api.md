# Create a workspace from an OSM region: API the frontend expects

The frontend for "Create from OSM Region" (`/workspace/create/osm`) uses the
contract below.

## What the user does

1. Chooses an area on a map: draws a polygon (the only drawing tool), picks
   a place from a Nominatim search, or uploads a GeoJSON boundary. Whatever
   the source, they can then drag its corners on the map to adjust it.
2. Enters a workspace title and project group (the Blank workspace fields,
   with the same `workspaces/check` and `workspaces/check-create` calls).
3. Submits. The frontend sends one request; the backend creates the workspace
    and queues a job that imports the OSM data inside its polygon.
4. The dashboard lists the workspace as **Queued**, then **Importing**, then
   **Ready** or **Failed**.

## `POST /api/v1/workspaces/from-osm`

Authenticated like `POST /workspaces` (bearer token; the caller must be able to
create an `osw` workspace in the project group, the same rule as
`check-create`).

### Request body (`application/json`)

```json
{
  "title": "Downtown sidewalks",
  "description": "optional",
  "tdeiProjectGroupId": "11111111-1111-1111-1111-111111111111",
  "polygon": {
    "type": "Polygon",
    "coordinates": [[
      [-122.3493, 47.6100],
      [-122.3300, 47.6100],
      [-122.3300, 47.6205],
      [-122.3493, 47.6205],
      [-122.3493, 47.6100]
    ]]
  }
}
```

| Field | Notes |
|---|---|
| `title`, `tdeiProjectGroupId` | Required workspace details. |
| `description` | Optional workspace description. Blank input is omitted from the request. |
| `polygon` | One GeoJSON `Polygon` geometry in WGS 84 longitude/latitude. It is an object, not an array or Feature. Its `coordinates` contain arrays of `[longitude, latitude]` pairs. |

The upload UI accepts one GeoJSON `Polygon`. It rejects `MultiPolygon` and
files containing multiple Polygon geometries instead of silently selecting one.

The frontend checks the selected area has an area and valid coordinates, and
that `polygon` is at most **1 MB** (1,048,576 bytes of UTF-8 JSON, as sent).
Larger outlines can't be submitted, and uploaded files over 1 MB are refused
before they are read. The backend should still enforce its own limit, and
reject an area too large to import (we suggest `422` with a `detail` the user
can act on, e.g. "The area is larger than 500 km². Choose a smaller area.");
the page shows that message.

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
  data for the polygon (e.g. Overpass or a planet extract) and loads it into the
  workspace.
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

The dashboard reads `GET workspaces/mine` when it opens and when the user clicks
Refresh, through `refreshWorkspaces()`. It does not poll import status, so users
must refresh or reopen the dashboard to see a queued or in-progress import's
latest state. `importStatus` isn't in the vendored OpenAPI spec yet
(`test/contract/openapi.json`); please add it, and the new endpoint, so the
contract tests can cover them.

## Place search

Search goes straight from the browser to Nominatim
(`VITE_NOMINATIM_URL`, default `https://nominatim.openstreetmap.org/`), one
request per submit, as its usage policy asks. For heavier use, point that at a
TDEI-hosted Nominatim; the backend isn't involved.
