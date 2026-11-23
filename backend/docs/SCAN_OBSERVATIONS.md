# Scanner observations API

An observation is one scanner result captured at a point in time. Each submission appends one historical record. Submitting observations has no effect on stock quantities, inventory transactions, approved area counts, or catalog data. The existing multipart photo review workflow lives at `/api/inventory/scans`. This contract accepts structured results from a camera scanner.

**Validation status.** The backend contract was exercised through HTTP against local PostgreSQL using [synthetic scanner fixtures](../tests/scanner-contract-fixtures.ts). Real camera output was unavailable. The keys inside `scannerResult` in the examples illustrate evidence an adapter can supply. The camera team should verify its actual output and mapping before rollout.

## Submit an observation

`POST /api/inventory/observations` requires a staff bearer token, an `Idempotency-Key` header containing a UUID, and `Content-Type: application/json`. The request limit is 64 KiB. Generate one UUID per observation and keep it with the request until the server confirms receipt. Submit multiple detections as separate observations with their own keys.

| Field                | Required    | Meaning                                                                                                                                                                                                                                                                                                                             |
| -------------------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `observedAt`         | Yes         | Device-reported capture time as an ISO 8601 string with seconds and an explicit offset or `Z`. Up to three fractional digits are supported. The server separately records `recordedAt`.                                                                                                                                             |
| `scannerResult`      | Yes         | Original structured scanner result as a JSON object, with up to 32 levels of nesting. Include scanner-reported identity clues such as barcode or label text, optional count estimates, warnings, and any existing result format version here. Keep barcodes as strings to preserve leading zeroes. Supply structured evidence only. |
| `candidateProductId` | No          | Positive integer catalog ID if the scanner has a candidate. Omit it or send `null` when the scanner only has raw evidence such as a barcode or label.                                                                                                                                                                               |
| `identityConfidence` | No          | Scanner-reported number from 0 to 1. Omit it or send `null` if the score is unknown.                                                                                                                                                                                                                                                |
| `areaId`             | Conditional | UUID from `inventory_areas`. Required with `sessionId`. For a standalone area observation, use an active area. Omit it or send `null` for an observation with no known location.                                                                                                                                                    |
| `sessionId`          | No          | UUID of an open `inventory_scan_sessions` record. Only the session creator can submit new observations. The supplied area must belong to the session's frozen manifest. An area archived after session creation stays in that manifest.                                                                                             |

Send only the fields above. The server sets the actor from the staff token and the source from the route. The server normalizes timestamps to UTC and preserves the scanner result as JSONB, including nested values and array order. JSONB normalizes object key order and numeric representation. The capture time is device-reported evidence and may precede receipt or session creation.

```json
{
  "observedAt": "2026-11-23T09:15:30.123-08:00",
  "areaId": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  "sessionId": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  "candidateProductId": 42,
  "identityConfidence": 0.96,
  "scannerResult": {
    "barcode": "00123",
    "label": "Black Beans",
    "quantity": 4,
    "unit": "cans",
    "warnings": ["Only the front row was visible"]
  }
}
```

An initial success returns HTTP **201** with the observation and a `Location` header pointing to its detail URL. An equivalent retry returns HTTP **200** with the original response body and location.

```json
{
  "data": {
    "id": "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    "actorId": "staff-id",
    "idempotencyKey": "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    "source": "camera",
    "observedAt": "2026-11-23T17:15:30.123Z",
    "recordedAt": "2026-11-23T17:15:31.000Z",
    "areaId": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    "sessionId": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    "candidateProductId": 42,
    "productId": 42,
    "matchStatus": "matched",
    "identityConfidence": 0.96,
    "scannerResult": {
      "barcode": "00123",
      "label": "Black Beans",
      "quantity": 4,
      "unit": "cans",
      "warnings": ["Only the front row was visible"]
    }
  }
}
```

| `matchStatus`  | How it is assigned                                                                                                                             |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `matched`      | The candidate exists in the catalog and the reported confidence is at least `0.9`. `productId` contains the catalog ID.                        |
| `uncertain`    | The candidate exists but the confidence is below `0.9` or missing. `productId` is null.                                                        |
| `unmatched`    | The supplied candidate ID does not exist in the catalog. `productId` is null and the submitted candidate ID is retained.                       |
| `unidentified` | The scanner supplied no catalog candidate. `productId` and `candidateProductId` are null. Any raw identity clues and score are still recorded. |

The threshold follows the existing scan review threshold. A scanner confidence score represents scanner output. The backend checks candidate existence and keeps the original result so later workflows can assess the evidence. The backend does not resolve raw barcodes or labels in this submission path.

### Representative payloads

The fixture suite checks catalog candidates with string barcodes that have leading zeroes, candidates with label text and package size, barcode and label evidence without a candidate, low confidence, and obstructed labels. It also tests incomplete and malformed requests. A raw barcode without a candidate can be sent like this.

```json
{
  "observedAt": "2026-11-23T17:15:30.123Z",
  "scannerResult": { "barcode": "0012345678905" }
}
```

If one capture contains multiple detections, submit one request per detection, each with its own key and payload. Shared capture time and area/session are allowed. The fixtures verify that repeated evidence with new keys is retained and that replaying the original key returns the first observation unchanged.

### Errors and retries

Errors use the existing `{"error":{"code":"...","message":"..."}}` envelope. Validate input locally for feedback and use the response code to handle server-side failures.

| Status | Codes and conditions                                                                                                                                                                                                                       |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 400    | `VALIDATION_ERROR` for malformed JSON, missing or invalid UUID header, invalid fields, or a session without an area.                                                                                                                       |
| 401    | `UNAUTHORIZED` for missing or invalid bearer credentials.                                                                                                                                                                                  |
| 403    | `FORBIDDEN` for a viewer or a staff member who does not own the specified session.                                                                                                                                                         |
| 404    | `AREA_NOT_FOUND` or `SESSION_NOT_FOUND` for unknown associations.                                                                                                                                                                          |
| 409    | `AREA_ARCHIVED` for an archived standalone area, `AREA_NOT_IN_SESSION` for an area outside the manifest, `SESSION_CLOSED` for new observations in a closed session, or `IDEMPOTENCY_CONFLICT` for different content under an accepted key. |
| 413    | `BODY_TOO_LARGE` for a request over 64 KiB.                                                                                                                                                                                                |
| 415    | `UNSUPPORTED_MEDIA_TYPE` for a non-JSON request.                                                                                                                                                                                           |

After a timeout or lost response, retry with the same staff credentials, route, UUID, and payload. Keys are scoped to the staff ID. Equivalent requests compare capture instants, optional values, UUIDs, and JSON contents. For example, omission and `null` are equivalent for optional fields, and changing JSON object key order does not affect replay. The server serializes concurrent retries. A successful retry still returns the original row after a session closes. Failed submissions leave the key available. Use a new key for each genuinely new observation, even when scanner results repeat.

## Read history

Use `GET /api/inventory/observations/:id` to retrieve one observation. Use `GET /api/inventory/observations` to list observations in descending capture time and ID order. Optional `areaId`, `sessionId`, and `productId` filters can be combined. The product filter uses the matched catalog ID. The response includes `data` and `pagination` with `page`, `limit`, and `hasMore`. The default page size is 20 and the maximum is 100. All reads require staff credentials.

## Local scanner simulator

Apply the migrations to the configured local DB and start the backend in development mode with the explicit opt-in.

```sh
cd backend
npm run db:migrate
NODE_ENV=development ENABLE_SCAN_SIMULATOR=true npm run dev
```

Use a configured local staff token and a new UUID. An observation can be submitted without an area or session, so this example works without Phase 1 fixtures.

```sh
scan_key=$(node -p 'crypto.randomUUID()')
curl -i http://127.0.0.1:3000/api/dev/inventory/observations \
  -H "Authorization: Bearer ${STAFF_TOKEN}" \
  -H "Idempotency-Key: ${scan_key}" \
  -H 'Content-Type: application/json' \
  --data '{"observedAt":"2026-11-23T17:15:30Z","scannerResult":{"label":"Partially visible can"},"identityConfidence":0.3}'
```

Run the same curl command again without generating a new key to see HTTP 200. Change the label and reuse the accepted key to see HTTP 409. Use a new key and submit an out-of-range score such as `1.2` to see HTTP 400. For session tests, create or select an area and open a session under the same staff ID. [Inventory lifecycle API](INVENTORY_LIFECYCLE.md)

Both POST routes call the same observation service with the same validation, authorization, retry behavior, response shape, and PostgreSQL persistence. The simulator records `source: "simulator"`. The simulator route is registered only when `NODE_ENV=development` and `ENABLE_SCAN_SIMULATOR=true`. Production deployments use `NODE_ENV=production`.

## Frontend integration

1. Select an active area and open an individual or full session if the capture is grouped. Keep the returned session ID and manifest for resume and validation.
2. Map real scanner output into the observation envelope. Preserve barcode strings and the structured result. Supply a candidate ID and numeric confidence when the scanner or its adapter actually has those values. Send the capture time with a timezone.
3. Keep the key and payload for each detection until a 201 or 200 response. Display recoverable submission errors and preserve unsaved detections if a session closes. Use the documented error code for branching.
4. Wait for pending submissions before closing a session. Use `isOwner` and `closedAt` in the lifecycle UI. Use the history API to display saved evidence and label unresolved matches distinctly.
5. Confirm the mapping and retry behavior using representative real captures when the camera is available. Test partial labels, missing scores, repeated frames and multiple detections. Review ambiguity and coverage with [Phase 3 observation analysis](OBSERVATION_ANALYSIS.md).
