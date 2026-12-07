# Student Cupboard frontend

A React + TypeScript frontend based on the provided mobile Figma reference, with responsive desktop navigation. The existing backend is not modified.

## Run locally

Requires Node.js 22 or newer and npm or pnpm.

```sh
npm install
npm run dev
```

Open the URL printed by Vite. The checked-in configuration uses `/api` for live staff access. An empty API base in `public/config.js` enables the demo with sample inventory.

```sh
npm run build
npm test
npm run preview
```

## Connect the existing local backend

1. Start your existing backend at `http://127.0.0.1:3000` using its own setup instructions.
2. Run `npm run dev`. Vite forwards the configured `/api` path to port 3000.
3. Enter your privately issued staff token on the welcome screen. Sign-in checks backend health, authenticates the token, and loads the catalog before opening the app. Reloading clears the token from React memory.
4. In Profile, the **Backend connection** field shows the configured API base. **Check connection** runs the backend health check.

The frontend fetches all pages of `/products`, `/categories`, and `/inventory` using `limit=100` and `pagination.hasMore`. It joins `inventory.productId` to `product.id` and categories by `categoryId`. Inventory IDs are retained separately. Search and category filtering apply across the loaded catalog. These independent paginated reads are not an atomic snapshot.

The API adapter honors `{data, pagination}` envelopes and 401/403 failures. Missing nutrition stays unknown, rather than becoming zero. No stock-writing endpoints or automatic retries are used.

## Production configuration

Use an approved HTTPS API base URL **including `/api`**, such as `https://backend.example.edu/api`, in `public/config.js`, then rebuild. Configure the backend's CORS allowlist for the exact frontend origin. The local Vite proxy is development-only and is not included in the published static app. The hosted demo cannot connect to a backend running on your laptop.

Never put database credentials, an OpenAI key, or staff tokens into `config.js`. No SSO, Google/Apple login, or public student API exists in the supplied contract; those buttons are not presented as functioning login options.

## Included

- Responsive home, category browsing, search, item details and nutrition.
- Favorites and recent viewing history stored on this device.
- Distinct available, unavailable, and needs-update labels.
- FoodGenie’s curated meal ideas match stocked catalog ingredients and label suggestions based on demo stock.
- Staff camera capture, file validation, and durable photo receipts.
- Backend health check and staff-authenticated catalog integration.
- Tests for stale observations, upload limits, catalog mapping, and meal matching.

## Deliberate integration boundaries

- **FoodGenie:** Curated recipes match either sample quantities or recently confirmed shelf stock. There is no chatbot or personalized nutrition calculation.
- **Staff photos:** Staff select a registered area, capture photos, and receive a receipt when the upload is saved. See [Photo receipts](../backend/docs/PHOTO_RECEIPTS.md) for the API contract.
- **Freshness:** `inventory.updatedAt` can represent a metadata change, not a shelf photograph. Live catalog items therefore show “Needs update” until a trusted shelf-observation timestamp is supplied. Recorded quantity and inventory edit time are shown separately. Demo observations use a provisional 24-hour threshold; confirm the actual freshness policy with staff.
- **Images:** The product contract has no photo URL. Live items use a neutral “Photo not available” graphic rather than unrelated food photos. Demo photos are representative Unsplash images and require internet access, with a local fallback.
- **Nutrition provenance:** Only the product's `nutrition` is used. Unverified `aiNutrition` suggestions are not promoted to verified values. A dash means a nutrient was not recorded.
- **Updates:** An announcements empty state links to Explore. There is no notification endpoint.
- **PWA:** This delivery is a responsive web frontend. Offline inventory, push notifications, and installability are not enabled; offline behavior must not misrepresent stock freshness.

## Structure

- `src/main.tsx`: screens, staff sign-in, and Profile actions.
- `src/api.ts` and `src/transport.mjs`: staff authentication, API errors, pagination, resource loading and scan calls.
- `src/StaffPhotos.tsx`: staff photo workflow and receipt lookup.
- `src/domain.mjs`: resource mapping, freshness, upload/review validation.
- `src/data.ts`: demo data and frontend types.
- `public/styles.css`: responsive design.
- `public/config.js`: public backend connection settings.
- `vite.config.ts`: local backend proxy.
- `tests/domain.test.mjs`: data-safety regression checks.

## Verification

Run `npm test` for domain and transport tests, and `npm run build` for TypeScript validation and the production build. See the [phone guide](../docs/PHONE_TESTING.md) to verify the live stack.

## Backend source inspected

Repository: https://github.com/ashtonvang100/Student-Cupboard.git

Commit: `23685be10ddae2daf8b9278d36f5eac890e9e444`. A local, unchanged checkout is at `../backend-reference/backend`. The repository is code, not a hosted service. No backend was running and no configured database or staff credentials were available; live end-to-end verification remains pending. No databases or credentials were created or modified.

To make it live, the backend owner must provide the existing PostgreSQL connection, configure per-person staff tokens, review/apply the repository migrations against the intended database, and start/deploy the backend. AI scans additionally need its server-side OpenAI key. For a separately hosted HTTPS API, use the deployment configuration above and allow Authorization, Content-Type and Idempotency-Key request headers and GET/POST/PATCH/OPTIONS methods. Staff sign in on the welcome screen.
