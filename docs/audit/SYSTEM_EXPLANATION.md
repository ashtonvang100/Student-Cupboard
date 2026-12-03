# How Student Cupboard works

The following describes the implemented paths at `084c7f4`. Browser workflows and API-only workflows are marked explicitly. Start with the [application overview](APPLICATION_OVERVIEW.md) for status and scope.

## 1. Startup, configuration, and navigation

**Mac startup.** The combined launcher checks `.local/settings.json`. On a clean combined setup it creates private local files and a loopback-only PostgreSQL cluster, applies the repository migrations, and starts Hono. The launcher waits for `GET /api/health`, seeds sample products if needed, and starts Vite at `127.0.0.1:5173`. An existing standalone `backend/.env` can cause bootstrap to refuse initialization. The standalone backend command loads configuration from its working directory and starts Hono without seeding or migrating. Node listens on the configured host/port, defaulting to loopback port 3000, and closes the server and pool on shutdown. The Hono health handler runs `select 1`; callers receive a JSON status or `503 DATABASE_UNAVAILABLE`. A failed health check stops the combined launcher before frontend startup. [Setup](../../scripts/setup.mjs#L13) · [Combined launcher](../../scripts/dev.mjs#L4) · [Server](../../backend/src/index.ts#L6) · [Health](../../backend/src/app.ts#L59)

**Browser startup.** `index.html` loads `public/config.js`, then React mounts `App` in `#app`. A configured API base of `/api` selects live mode. An empty base selects demo mode with bundled sample data. App navigation is a typed page state with in-page controls and mobile/desktop navigation, rather than a URL router. One app component owns staff access, search, filters, favorites, local history, updates, chat, and the product dialog. `localStorage` holds favorites and browsing IDs. The staff token stays in React memory. `LiveScan` owns scan-specific state. The app preserves demo interactions, but live chat and notifications have no service. [HTML](../../frontend/index.html#L15) · [Runtime config](../../frontend/public/config.js#L1) · [Browser entry](../../frontend/src/main.tsx#L1133) · [State and navigation](../../frontend/src/main.tsx#L50)

**Phone startup.** An npm command builds and serves assets through Vite Preview on 4173. ngrok delivers HTTPS without changing the relative API address. The browser resolves `/api` against its current origin and the proxy sends it to Hono unchanged. The repository has no service worker or installable app manifest. A browser can test the responsive site and the legacy file picker today. It cannot resume an offline photo queue, and there is no guided Phase 4.1 camera screen. [Phone guide](../PHONE_TESTING.md) · [Proxy](../../frontend/vite.config.ts#L2) · [Legacy picker](../../frontend/src/LiveScan.tsx#L124)

## 2. Staff authentication and catalog reads

The Welcome form trims the input and checks health first. The health request contains no token. It then starts authenticated reads of `/api/products`, `/api/categories`, and `/api/inventory`. The transport adds `Authorization: Bearer …` per request. Hono compares the submitted value against the configured static credentials and attaches the matched actor. Missing or invalid returns `401 UNAUTHORIZED`; a recognized viewer credential returns `403 FORBIDDEN`. Sign-in succeeds only after all pages of the three collections load. There is no login exchange, token refresh endpoint, or user/session database table. Ordinary sign-in opens the app on success. The diagnostic build shows sanitized results first and offers **Open Student Cupboard**. On failure the user stays on Welcome. Sign-out or reload clears the in-memory credential. [Sign-in](../../frontend/src/main.tsx#L154) · [Catalog calls](../../frontend/src/api.ts#L109) · [HTTP transport](../../frontend/src/transport.mjs#L27) · [Bearer middleware](../../backend/src/middleware/auth.ts#L16)

```mermaid
sequenceDiagram
    participant Staff
    participant React
    participant Proxy
    participant Hono
    participant PostgreSQL
    Staff->>React: Submit staff token
    React->>Proxy: GET /api/health without bearer
    Proxy->>Hono: Forward health request
    Hono->>PostgreSQL: SELECT 1
    Hono-->>React: 200 connected or 503
    React->>Proxy: GET catalog collections with bearer
    Proxy->>Hono: Forward catalog requests
    Hono->>Hono: Validate bearer and role
    Hono->>PostgreSQL: Read products, categories and inventory pages
    PostgreSQL-->>Hono: Matching rows
    Hono-->>React: JSON collections or API error
    React-->>Staff: Open app after full load or show sign-in error
```

**Products and categories.** The three collection handlers validate pagination, call their resource services, and return `{data, pagination}`. The services sort and fetch one extra row to compute `hasMore`. Product detail can add a separate `aiNutrition` candidate. The frontend pulls pages with limit 100, joins category and inventory information by IDs, then filters/searches the result locally. Example. Product ID 11 references category ID 3, and an inventory row with its own ID contains `productId: 11`. Joining on the inventory row ID would return the wrong quantity. Product and category creation/editing exist through the API. React currently exposes catalog reads, while the legacy approval path can create a product. [Category routes](../../backend/src/routes/categories.ts#L8) · [Product routes](../../backend/src/routes/products.ts#L8) · [Product service](../../backend/src/services/products.service.ts#L6) · [Join](../../frontend/src/domain.mjs#L39)

**Inventory display.** `GET /api/inventory` supplies quantities, units and inventory metadata. Detail can include legacy text-area counts. History endpoints read the product's ledger. Ordinary React browsing uses the collection and shows product details, recorded quantity, and freshness cues. The live join sets shelf-observation time to null even when `inventory.updatedAt` exists. Live availability therefore displays “Needs update” until actual shelf evidence is connected to a freshness projection. Profile can request a refresh and check backend health. Multiple resource reads and pages can represent different instants. Missing catalog data triggers a sign-in error or refresh error. [Inventory routes](../../backend/src/routes/inventory.ts#L9) · [Inventory service](../../backend/src/services/inventory.service.ts#L31) · [Availability mapping](../../frontend/src/domain.mjs#L1) · [Profile](../../frontend/src/main.tsx#L715)

## 3. Areas, sessions, and observations

**Inventory areas, API only.** An authenticated caller posts a name to `/api/inventory/areas`. The route validates allowed fields and the service inserts a UUID area with a creation time. It returns `201` with the row and location. Staff can list, retrieve, rename, archive or restore an area. Archived rows are excluded from default listing. Archive sets a timestamp and repeated archive preserves it. Normalized name uniqueness rejects duplicates, including archived names, with a conflict. There is no area management screen. [Area routes](../../backend/src/routes/areas.ts#L20) · [Area validation](../../backend/src/validators/areas.ts#L12) · [Area service](../../backend/src/services/areas.service.ts#L34)

**Scan sessions, API only.** A caller posts a UUID request key and either `mode: full` or `mode: individual` with one area ID to `/api/inventory/scan-sessions`. In one transaction the service writes the session and membership rows. Full mode snapshots all active areas in one statement and rolls back if none exist. Individual mode checks that its area exists and is active. The response has session metadata and the frozen `areaIds`, with `201` for a new session and `200` for equivalent replay. A changed request under the same actor/key conflicts. Any staff member can read sessions. The owner can post to `/:sessionId/close` and a repeat preserves the close time. A closed session indicates lifecycle state and provides no evidence that photos were taken. [Session routes](../../backend/src/routes/scan-sessions.ts#L37) · [Creation logic](../../backend/src/services/scan-session-persistence.ts#L25) · [Closure](../../backend/src/services/scan-session-persistence.ts#L151)

**Scanner observations, API only.** A scanner client submits JSON to `POST /api/inventory/observations` with a UUID request key, capture time, evidence object, and optional candidate, confidence, area and session. A session requires its area. The service validates membership, owner, and open status and records capture and receipt times. A standalone area must be active. An area archived after session creation remains usable in that open manifest. For an existing submitted candidate with confidence at least 0.9, the original outcome is `matched`; an existing candidate below that or with no score is `uncertain`. Unknown candidate IDs are `unmatched` and no candidate is `unidentified`. The code does not independently identify a product from the evidence. The simulator route is development-only and opt-in. The response is a new row with `201`, or the original row with `200` on equivalent replay, even after the session closes. Staff can read history with area/session/matched-product filters. No image is uploaded and no catalog, inventory, nutrition or stock ledger row changes. [Observation routes](../../backend/src/routes/observations.ts#L14) · [Validation](../../backend/src/validators/observations.ts#L29) · [Submission and match assignment](../../backend/src/services/observations.service.ts#L58)

```mermaid
sequenceDiagram
    participant Caller
    participant Hono
    participant SessionService
    participant ObservationService
    participant PostgreSQL
    Caller->>Hono: POST scan-sessions with mode and key
    Hono->>SessionService: Validate and create session
    SessionService->>PostgreSQL: Insert session and freeze area IDs in one transaction
    Hono-->>Caller: Session and area manifest
    Caller->>Hono: POST observations with session, area and key
    Hono->>ObservationService: Pass authenticated actor and payload
    ObservationService->>PostgreSQL: Lock key and verify owner, session and area
    ObservationService->>PostgreSQL: Append structured evidence or replay prior row
    Hono-->>Caller: 201 new, 200 replay, or structured error
```

## 4. Legacy photo analysis and stock changes

**Current browser photo workflow.** In `LiveScan`, staff select one to five JPEG/PNG/WebP photos and type a legacy area string. React sends multipart images and a UUID key to `POST /api/inventory/scans`. The route authenticates before decode, applies the 26 MiB request cap, then uses Sharp to check bytes, decode limits, orientation and format, resize, and hash normalized images. The service writes a `processing` scan, calls the OpenAI Responses API synchronously with structured output and a default `gpt-5-mini` model, and matches results against existing products. The saved JSON contains original analysis and editable review items. The images themselves exist in memory during handling. The UI shows a pending review or sanitized error. Recent scans can be listed/reopened, and a lost upload can be retried with the same key while the browser retains it. API failures update the scan to failed when possible, with no stock side effects. [Scan screen](../../frontend/src/LiveScan.tsx#L124) · [Upload route](../../backend/src/routes/scans.ts#L14) · [Image normalization](../../backend/src/services/images.service.ts#L7) · [Vision adapter](../../backend/src/services/openai.service.ts#L18) · [Scan service](../../backend/src/services/scans.service.ts#L95)

**Legacy approval.** The UI edits individual candidates via `PATCH /api/inventory/scans/:scanId/items/:itemId`. The service locks the scan and edits its review JSON, clearing stale identity-dependent evidence when appropriate. Staff must confirm included items. They can reject without a stock change or post approval. Approval checks freshness, item confirmation, product, unit, and initial baseline where required. Example. If the previous accepted count for an area was 12 and the new staff-approved count is 7, stock changes by −5, with other areas untouched. Absence from a photo does not set a missing product to zero. One transaction writes applicable product and inventory rows, area baselines, ledger entries, nutrition candidates and scan approval. If a later item fails, earlier writes roll back. A repeat approval returns the approved scan. React refreshes catalog after approval. This legacy human review remains an engineering-only validation path for the proposed pilot. [Review and approval routes](../../backend/src/routes/scans.ts#L70) · [Review service](../../backend/src/services/scans.service.ts#L175) · [Approval transaction](../../backend/src/services/scans.service.ts#L234) · [React approval](../../frontend/src/LiveScan.tsx#L416)

```mermaid
sequenceDiagram
    participant Staff
    participant React
    participant Hono
    participant PostgreSQL
    participant Vision
    Staff->>React: Select test photos
    React->>Hono: POST scans multipart with bearer and key
    Hono->>Hono: Decode, normalize and hash images
    Hono->>PostgreSQL: Create processing scan
    Hono->>Vision: Analyze normalized images
    Vision-->>Hono: Structured result or provider failure
    Hono->>PostgreSQL: Record pending review or failed state
    Hono-->>React: Scan result or safe error
    Staff->>React: Review and explicitly approve in legacy flow
    React->>Hono: POST scan approval
    Hono->>PostgreSQL: Commit stock, ledger and approval atomically
    Hono-->>React: Approved result or conflict
```

**Manual stock, API only.** A caller can patch `/api/inventory/:id` or post a signed transaction to `/:id/transactions`. The service locks the inventory row, validates the result, then changes stock and writes history in one transaction. A quantity patch needs a reason, a no-op does not add history, and the service guards unit changes while stock is nonzero. Invalid signs, shortages, overflow and failed history writes leave the prior quantity intact. The transaction POST responds `201` with the ledger row. These routes do not update legacy area baselines. Retrying a signed delta after an unknown outcome can apply it twice because it lacks a request key. [Manual stock service](../../backend/src/services/inventory.service.ts#L53) · [Validators](../../backend/src/validators/inventory.ts#L16)

## 5. API and error conventions

The complete route surface below uses `/api` as its prefix unless shown otherwise. There are no general delete routes, cookie-session endpoints, or browser APIs for scheduled capture.

| Resource                | Registered operations and boundary                                                                                                                                                     |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Root and health         | `GET /` returns a text greeting. `GET /api/health` is a public DB connectivity check and uses `Cache-Control: no-store`.                                                               |
| Categories and products | Collection `GET` and `POST`, item `GET` and `PATCH`. Product create atomically supplies the starting inventory row. Product detail can return a stored AI nutrition candidate.         |
| Inventory               | Collection and detail `GET`, detail `PATCH`, `GET /:id/history`, and `GET`/`POST /:id/transactions`. The ID here identifies an inventory row. History is resolved through its product. |
| Inventory areas         | Collection `GET` and `POST`, item `GET` and `PATCH`. Changes use `name` or `archived`.                                                                                                 |
| Inventory scan sessions | Collection `GET` and `POST`, detail `GET`, and `POST /:sessionId/close`. The creator controls close.                                                                                   |
| Inventory observations  | Collection `GET` and `POST`, detail `GET`. The development-only `/api/dev/inventory/observations` accepts the same authenticated `POST` payload and marks the source as simulator.     |
| Inventory scans         | Collection `GET` and multipart `POST`, detail `GET`, `PATCH /:scanId/items/:itemId`, and `POST /:scanId/approve` or `/reject`. The lifecycle rules guard review and decision writes.   |

[Route registration](../../backend/src/app.ts#L58) · [Route modules](../../backend/src/routes)

The transport resolves a configured base against browser origin, disallows insecure remote HTTP and embedded URL credentials, rejects redirects, sends no-store requests, and uses timeouts. It decodes JSON and retains HTTP status and API code on errors. Hono applies secure headers, authentication, JSON/body limits, strict parsing and shared error mapping. Usual envelopes are `{data}`, `{data,pagination}`, and `{error:{code,message}}`. Request and constraint errors produce useful statuses such as 400, 404, 409, 413 and 415. Unhandled failures get a generic message and restricted server log. Vision errors use bounded 429/502/504 paths. The development sign-in diagnostics display numeric status, outcome and allowlisted codes with safe copy. They do not display upstream messages or credentials. General catalog and legacy scan screens have loading/error states and do not automatically retry writes. [Transport](../../frontend/src/transport.mjs#L3) · [Common validators](../../backend/src/validators/common.ts#L48) · [Error middleware](../../backend/src/middleware/error-handler.ts#L1) · [Diagnostics](../../frontend/src/staff-auth-diagnostics.mjs#L24)

## 6. PostgreSQL data dictionary

A **primary key** identifies one row. A **foreign key** ensures a referenced row exists. **JSONB** is stored structured JSON. It supports evidence with varying fields without losing the surrounding relational rules. Integer IDs and UUIDs are both used. Audit identity is a string supplied by server config, not a foreign key to users.

| Table                     | Purpose and important columns                                                                                                                                         | Primary and foreign keys                                                                                                                                               | Read and write paths                                                                                                            |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `categories`              | Catalog taxonomy, name/description and timestamps. Case-insensitive unique name.                                                                                      | PK integer `id`; no FK. One category can have many products.                                                                                                           | Category routes/service, product validation by reference, frontend joined catalog.                                              |
| `products`                | Product identity, name, brand, size, variation, nullable unique barcode and stored nutrition JSONB.                                                                   | PK integer `id`; FK `category_id → categories.id`.                                                                                                                     | Product routes/service, catalog, scan matching/approval, observation candidate checks. Product creation also inserts inventory. |
| `inventory`               | Current global quantity, unit, threshold and update time. Unique product enforces at most one row.                                                                    | PK integer `id`; FK `product_id → products.id`.                                                                                                                        | Inventory reads and writes, product creation, legacy scan approval, React catalog.                                              |
| `inventory_transactions`  | Stock ledger with signed delta, type, reason, timestamps and nullable actor, before/after and legacy scan ID.                                                         | PK integer `id`; FK `product_id → products.id`; optional `scan_id → inventory_scans.id`.                                                                               | Manual quantity/delta writers and scan approval insert; inventory history reads.                                                |
| `inventory_scans`         | Legacy photo workflow record with actor/key, globally unique fingerprint, text area, lifecycle, original analysis and editable items JSONB, errors and review stamps. | PK UUID `id`; no FK.                                                                                                                                                   | `ScansService` creates, updates and lists/details. Other legacy tables reference it.                                            |
| `product_nutrition`       | Separate AI nutrition candidate and provenance, initially unverified. At most one candidate per product.                                                              | PK/FK `product_id → products.id`; FK `scan_id → inventory_scans.id`.                                                                                                   | Legacy approval inserts when applicable. Product detail reads it. React does not promote it into recorded nutrition.            |
| `inventory_area_counts`   | Last approved legacy count/expiry for a product in a text area.                                                                                                       | Composite PK `(product_id, area)`; FKs to products and legacy scan. The text area has no registry FK.                                                                  | Legacy scan approval upserts baseline; inventory detail reads.                                                                  |
| `inventory_areas`         | Canonical registry with name, creation time and archive time.                                                                                                         | PK UUID `id`; no FK. Unique normalized name.                                                                                                                           | Area API writes; session creation and observations read/validate.                                                               |
| `inventory_scan_sessions` | Intended observation grouping with mode, creator, request key, creation and close time.                                                                               | PK UUID `id`; no FK. Unique actor/key.                                                                                                                                 | Session service creates, reads and closes; observation service validates owner/status.                                          |
| `inventory_session_areas` | Frozen area IDs for a session, many-to-many over history.                                                                                                             | Composite PK `(session_id, area_id)`; FKs to both parent tables.                                                                                                       | Session creation writes; session details/replays and observation validation read.                                               |
| `inventory_observations`  | Original evidence JSONB, source, capture/receipt times, original candidate, linked product, confidence and outcome.                                                   | PK UUID `id`; optional FKs to area/product and composite session-area membership. Candidate is intentionally an integer without a FK so unknown submitted IDs survive. | Observation submit inserts; history reads. Indexed by time and by area/session/product with time.                               |

[Catalog and stock schema](../../backend/src/db/schema.ts#L39) · [Legacy scan schema](../../backend/src/db/schema.ts#L133) · [Areas and sessions schema](../../backend/src/db/schema.ts#L193) · [Observations schema](../../backend/src/db/schema.ts#L260)

**Migrations.** Drizzle maps TypeScript schema objects to PostgreSQL queries through a `pg` pool. The journal orders `0000` initial catalog/stock, `0001` legacy scan and ledger additions, `0002` area expiration, `0003` areas/session manifests, and `0004` observations. The configured migrator uses checked-in SQL and a database journal, and guards adopting existing core tables without that journal. Generation is separate from execution. The wrapper's “local” success text does not enforce locality; connection config can accept remote databases after explicit opt-in. Production migrations always require the user's explicit approval. [DB factory](../../backend/src/db/index.ts#L5) · [Drizzle config](../../backend/drizzle.config.ts#L1) · [Migration journal](../../backend/drizzle/meta/_journal.json#L1) · [Migration wrapper](../../backend/scripts/migrate.ts#L5)

**Transactions and retry semantics.** A transaction commits related writes together or rolls them back. `FOR UPDATE` locks a row against competing writes. The products API couples product and inventory insert. Inventory quantity and ledger writes are coupled. Session creation couples parent and manifest, with a unique actor/key and conflict replay. Observation submission locks the actor/key, compares normalized request fields and JSONB, and also holds the session read lock against close. Legacy photo upload uses a separate `processing` insert and external call, so a process crash can leave the row pending forever. Legacy approval serializes approvals, locks stock, validates stale baselines, and changes all related rows atomically. SQL uniqueness and checks enforce local invariants such as signs, nonnegative quantities, names and references. They alone cannot prove physical stock counts or require exactly one associated inventory row for products inserted by another writer. [Observation retry](../../backend/src/services/observations.service.ts#L72) · [Session replay](../../backend/src/services/scan-session-persistence.ts#L25) · [Legacy upload and approval](../../backend/src/services/scans.service.ts#L95) · [Integrity findings](TECHNICAL_AUDIT.md)
