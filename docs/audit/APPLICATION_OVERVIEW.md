# Student Cupboard application overview

## Audit baseline

Reviewed December 2, 2026 (Pacific) at commit `084c7f4a3bac2c33f31d6ac7770ef1a5a82a3a94` on `feat/AI-Scanner-V3`. Before writing this audit, Git showed a clean index and working tree, zero untracked non-ignored files, and no divergence from the locally recorded upstream. No fetch or deployment verification was performed. Recent work added the ngrok workflow, replaced the editable API URL with validated staff sign-in, and added opt-in, sanitized diagnostics. The Phase 4.1 and broader autonomous inventory documents are tracked plans.

**The application has a working staff inventory foundation and a legacy photo-analysis workflow. Phase 4.1 smartphone capture and durable receipts are still planned.** For the December 15 supervisor demonstration, target a real-phone prototype using local PostgreSQL, private development disk and test data. Hosted deployment follows later. [Implementation roadmap](DECEMBER_15_ROADMAP.md)

## Purpose and capability map

The cupboard needs to know what food is available and make that information useful to students. Staff should eventually contribute only photographs. The system should identify products, estimate what is visible, judge evidence and uncertainty, and update stock safely. A photograph, an analysis result, and an accepted stock change are separate facts with different reliability.

| Capability                                                               | Status on December 2                                           | What it means in practice                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------ | -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Browsing, search, category filtering, product detail, favorites, history | Implemented                                                    | Live mode reads staff-protected records. Favorites and recently viewed IDs are browser-local. Demo mode uses bundled examples. Displayed recorded quantity and actual shelf freshness are separate.                                                                                                                               |
| Staff access and diagnostics                                             | Implemented, mobile issue unverified                           | Staff enter preconfigured bearer tokens. The welcome screen checks health and loads the authenticated catalog before opening. An opt-in build shows sanitized health and catalog results. Prior mobile rejection reports remain open pending a real-phone retest.                                                                 |
| Inventory, categories, products and stock ledger                         | Implemented API                                                | Supports catalog creation and edits, quantity changes, signed transactions, and history. The React app primarily reads these records. The live legacy scan screen can cause writes through approval.                                                                                                                              |
| Area registry, full and individual scan sessions                         | Implemented API                                                | Staff can manage area lifecycle and create, list, read or close sessions. A manifest is a list of area IDs expected for the session. No React screen initiates these APIs.                                                                                                                                                        |
| Structured scanner observations and simulator                            | Implemented API, synthetic coverage                            | An authenticated caller submits JSON evidence. Rows remain historical and leave stock unchanged. Staff can query list/detail by area, session, or recorded matched product. This path accepts structured evidence and does not process image files.                                                                               |
| Legacy photo upload and OpenAI analysis                                  | Implemented, real-device/provider run unverified in this audit | The UI selects photos and sends them to the legacy API. The API normalizes photos and requests structured vision analysis. Staff review and approve before stock changes. The app does not retain image bytes. The process is useful for isolated engineering evaluation and conflicts with the future photo-only staff workflow. |
| Chat, updates and student sign-in                                        | Partial or missing                                             | The UI includes a demo conversation and updates shell. There is no chat service, push notification pipeline, institutional sign-in, or student-facing live catalog authorization in the current backend.                                                                                                                          |
| Smartphone capture pipeline                                              | Planned                                                        | Versioned due windows, guided per-area views, retry-safe per-photo uploads, disk-backed receipts, retained alternative sets, and scope-limited capture permissions have no executable implementation or schema yet.                                                                                                               |
| Automatic stock updates                                                  | Planned                                                        | No worker turns photo receipts or observations into inventory updates. No shadow reconciliation, qualified inventory freshness projection, or automatic stock writer exists.                                                                                                                                                      |
| Installable or offline PWA                                               | Missing in tracked frontend                                    | The responsive app can be visited over HTTPS on a phone. The repository has no web app manifest, service worker, offline upload queue, or tested installation contract. The legacy form uses a file picker. Native camera selection depends on the phone browser.                                                                 |

Sources. [React app](../../frontend/src/main.tsx#L83) · [LiveScan](../../frontend/src/LiveScan.tsx#L15) · [API wiring](../../backend/src/app.ts#L32) · [Observation service](../../backend/src/services/observations.service.ts#L58) · [Phase 4.1 plan](../../backend/PHASE_4_1_IMPLEMENTATION_PLAN.md) · [Autonomous plan](../../backend/AUTONOMOUS_INVENTORY_IMPLEMENTATION_PLAN.md)

## High-level architecture

**Implemented local path.** The Mac browser can use Vite development on 5173. For a phone, ngrok forwards HTTPS to Vite Preview on 4173. Preview serves the built assets and uses the same `/api` proxy to loopback Hono on 3000. The browser never needs a database address. The OpenAI call exists only after a qualifying legacy photo upload.

```mermaid
flowchart LR
    subgraph client ["Clients"]
        macBrowser["Mac browser"]
        phoneBrowser["Phone browser"]
    end
    subgraph gateway ["Local web and proxy"]
        viteDev["Vite development port 5173"]
        ngrokEdge["ngrok HTTPS tunnel"]
        vitePreview["Vite Preview port 4173"]
    end
    subgraph service ["Application"]
        honoApi["Hono on Node port 3000"]
    end
    subgraph datastore ["Data"]
        localPg["Local PostgreSQL"]
    end
    subgraph external ["External provider"]
        openAi["OpenAI vision API"]
    end
    macBrowser --> viteDev
    phoneBrowser -->|"HTTPS over cellular"| ngrokEdge
    ngrokEdge --> vitePreview
    viteDev -->|"/api proxy"| honoApi
    vitePreview -->|"/api proxy"| honoApi
    honoApi -->|"Drizzle over pg"| localPg
    honoApi -.->|"Legacy photo analysis"| openAi
```

**Intended hosted path, deployment unverified.** An approved HTTPS hostname serves the React build and routes `/api` to Hono on EC2. Hono uses a private connection and verified database TLS to RDS. Future capture bytes go into a private persistent EC2 filesystem, with receipts and file metadata in PostgreSQL. GitHub Actions currently tests backend changes and does not deploy a release. [Vite proxy](../../frontend/vite.config.ts#L2) · [Phone workflow](../PHONE_TESTING.md) · [DB config](../../backend/src/config.ts#L26) · [Backend CI](../../.github/workflows/backend-ci.yml) · [Hosted deployment audit](TECHNICAL_AUDIT.md#aws-and-ec2-photo-storage)

## Repository tour

| Location                                                         | Responsibility                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Repository root and `scripts/`                                   | The root package joins the development commands and formatting. The macOS launchers and development scripts can bootstrap a guarded local database, seed demo rows, start and stop servers, and check proxied reads. The ngrok command starts a tunnel to Preview. The ignored `.local/` directory belongs to the combined setup and can hold private process and credential files. Existing standalone development installs may have no combined token file. |
| `frontend/index.html`, `public/`, `vite.config.ts`               | The HTML creates the React mount point and loads public runtime configuration. Public assets include styles and a photo placeholder. The Vite config keeps API traffic on the same origin in development and preview.                                                                                                                                                                                                                                         |
| `frontend/src/`                                                  | `main.tsx` owns app state, welcome, page navigation, product detail, demo behavior and Profile. `LiveScan.tsx` handles legacy photos and approval. `StaffAuthDiagnostics.tsx` renders an opt-in panel. `api.ts` joins resource calls to application models, `transport.mjs` handles fetch and pagination, and `domain.mjs` supplies pure rules. `data.ts` defines product types, demo records and images.                                                     |
| `frontend/tests/`                                                | Node tests isolate client request behavior, domain mapping and credential-safe diagnostics. They run quickly without browsers, a database or a tunnel.                                                                                                                                                                                                                                                                                                        |
| `backend/src/index.ts`, `config.ts`, `app.ts`                    | Entry point creates the pool, starts the Node server and handles termination. Configuration distinguishes loopback from explicitly enabled verified-TLS remote database access. The app factory wires routes, middleware, and injected database and vision dependencies for tests.                                                                                                                                                                            |
| `backend/src/routes/`, `middleware/`, `validators/`, `services/` | Routes translate HTTP into service calls. Authentication attaches the actor, and error middleware maps failures to predictable envelopes. Validators enforce input shape and bounds. Services implement queries, locking, writes, image normalization and model integration.                                                                                                                                                                                  |
| `backend/src/db/`, `drizzle/`, `drizzle.config.ts`               | The pool issues PostgreSQL requests. Drizzle schema expresses mappings, constraints and indexes. Versioned SQL, snapshots and a journal record schema changes. Startup does not run migrations.                                                                                                                                                                                                                                                               |
| `backend/scripts/`, `backend/tests/`                             | Operational scripts check a database, apply reviewed migrations when invoked, or start a disposable test cluster. Tests cover validators and mock vision, plus real PostgreSQL API and persistence suites when separately enabled.                                                                                                                                                                                                                            |
| `backend/docs/`, backend planning documents, `docs/`             | Contract docs describe existing API behavior. Architecture plans describe future work and can lag decisions or code. This audit supersedes older hosted photo storage recommendations with the supervisor's EC2 storage direction. The phone guide covers HTTPS development testing.                                                                                                                                                                          |
| `.github/workflows/`, package lockfiles                          | The tracked workflow installs the backend with npm on Node 22, provisions PostgreSQL 17, and runs checks. npm locks pin install inputs per package. pnpm workspace files and root scripts also exist, so choose one documented workflow per task.                                                                                                                                                                                                             |

[Root scripts](../../package.json#L5) · [Local startup](../../scripts/dev.mjs#L1) · [Entry point](../../backend/src/index.ts#L6) · [Schema](../../backend/src/db/schema.ts#L39)

Read next. [System walkthrough](SYSTEM_EXPLANATION.md) · [Technical findings and tests](TECHNICAL_AUDIT.md) · [December 15 scope](DECEMBER_15_ROADMAP.md) · [Supervisor briefing](PROJECT_EXPLANATION.md)
