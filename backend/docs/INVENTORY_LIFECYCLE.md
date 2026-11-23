# Inventory areas and scan sessions

All endpoints require `Authorization: Bearer <staff-token>`. Staff can manage areas and read any session or its observation history. Only the session creator can submit new observations to that session or close it. Missing credentials return `401 UNAUTHORIZED`. A viewer token or a staff member attempting an owner-only action returns `403 FORBIDDEN`.

Requests with a JSON body use `Content-Type: application/json` and have a 64 KiB limit. Collection reads support `page` (default 1) and `limit` (default 20, maximum 100). List responses use `{ "data": [...], "pagination": { "page": 1, "limit": 20, "hasMore": false } }`. Resource responses use `{ "data": { ... } }`.

## Areas

| Method and route                     | Behavior                                                                                                                                                                              |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/inventory/areas`           | List active areas by name. Use `includeArchived=true` to include archived areas.                                                                                                      |
| `GET /api/inventory/areas/:areaId`   | Read one area, including an archived area.                                                                                                                                            |
| `POST /api/inventory/areas`          | Create with `{"name":"Pantry / Shelf A"}`. Returns 201 with the new area and its `Location`.                                                                                          |
| `PATCH /api/inventory/areas/:areaId` | Rename with `{"name":"Pantry / North Shelf"}`, archive with `{"archived":true}`, or restore with `{"archived":false}`. Send either or both fields. Returns 200 with the updated area. |

An area response looks like this.

```json
{
  "data": {
    "id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    "name": "Pantry / Shelf A",
    "archivedAt": null,
    "createdAt": "2026-11-23T17:00:00.000Z"
  }
}
```

Names are trimmed, must contain 1–120 characters, and must be unique case-insensitively across active and archived areas. Renaming, archiving, and restoring keep the same ID. Repeating an archive keeps its original `archivedAt`. Archived areas are excluded from new sessions and new standalone observations. An area archived after a session opens stays in its frozen manifest and can still receive observations in that open session. Historical reads include its associations.

## Sessions

| Method and route                                     | Behavior                                                                                                                                                           |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /api/inventory/scan-sessions`                   | List staff-visible session summaries, newest first. Use `status=open` or `status=closed`, or omit the filter to see both.                                          |
| `POST /api/inventory/scan-sessions`                  | Create a session with a UUID `Idempotency-Key`. Returns 201 with `Location` and detail. A replay returns 200 with the current lifecycle and the original manifest. |
| `GET /api/inventory/scan-sessions/:sessionId`        | Read session detail with the frozen manifest in `areaIds`. Use the area endpoints to get display names and archive state.                                          |
| `POST /api/inventory/scan-sessions/:sessionId/close` | Send an empty request body. Returns 200 with `closedAt` set. An owner retry returns the same closure time.                                                         |

Start an individual session with exactly one active area.

```json
{
  "mode": "individual",
  "areaIds": ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"]
}
```

To start a full session, send `{"mode":"full"}`. The server snapshots all active areas at creation. A full request has no `areaIds` field. The creation, detail, and close responses include the same fields. Collection summaries omit `areaIds`.

```json
{
  "data": {
    "id": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    "mode": "individual",
    "actorId": "staff-id",
    "createdAt": "2026-11-23T17:03:00.000Z",
    "closedAt": null,
    "isOwner": true,
    "areaIds": ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"]
  }
}
```

`isOwner` is relative to the authenticated caller. A null `closedAt` means the session is open. Closure ends new submissions once committed, while accepted observation retries still return their original rows. Sessions can close with zero or partial observations. Use `GET /api/inventory/observations?sessionId=<uuid>` to read the evidence. Closure and physical coverage are independent.

### Errors

Errors use `{"error":{"code":"...","message":"..."}}`. Use the status and code in client logic.

| Status | Codes and conditions                                                                                                                                                                                                                                                      |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 400    | `VALIDATION_ERROR` for invalid UUIDs, query values, request shape, session creation key, or a body on close.                                                                                                                                                              |
| 401    | `UNAUTHORIZED` for missing or invalid credentials.                                                                                                                                                                                                                        |
| 403    | `FORBIDDEN` for viewer credentials or closing another staff member's session.                                                                                                                                                                                             |
| 404    | `AREA_NOT_FOUND` or `SESSION_NOT_FOUND` for unknown IDs.                                                                                                                                                                                                                  |
| 409    | `CONFLICT` for a duplicate area name, `AREA_ARCHIVED` for starting an individual session with an archived area, `NO_ACTIVE_AREAS` for a full session with no eligible areas, or `IDEMPOTENCY_CONFLICT` when the same actor reuses a creation key for a different request. |
| 413    | `BODY_TOO_LARGE` for a request over 64 KiB.                                                                                                                                                                                                                               |
| 415    | `UNSUPPORTED_MEDIA_TYPE` when an area write or session creation lacks a JSON content type.                                                                                                                                                                                |

For observation submission and the local simulator, see [Scanner observations API](SCAN_OBSERVATIONS.md).
