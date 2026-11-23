import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app.js";
import { createDatabase } from "../src/db/index.js";
import { ObservationsService } from "../src/services/observations.service.js";

const cameraPath = "/api/inventory/observations";
const simulatorPath = "/api/dev/inventory/observations";
const staff = {
  id: "test-staff",
  role: "staff" as const,
  token: "staff-token",
};
const viewer = {
  id: "test-viewer",
  role: "viewer" as const,
  token: "viewer-token",
};

test("the simulator is opt-in, development-only, and uses the same staff submission service", async (t) => {
  const { db, pool } = createDatabase({});
  t.after(() => pool.end());
  const previousMode = process.env.NODE_ENV;
  const previousFlag = process.env.ENABLE_SCAN_SIMULATOR;
  t.after(() => {
    if (previousMode === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousMode;
    if (previousFlag === undefined) delete process.env.ENABLE_SCAN_SIMULATOR;
    else process.env.ENABLE_SCAN_SIMULATOR = previousFlag;
  });
  const key = randomUUID();
  const payload = {
    observedAt: "2026-11-23T18:00:00Z",
    scannerResult: { barcode: "00123" },
  };
  const submit = t.mock.method(ObservationsService.prototype, "submit", () =>
    Promise.reject(new Error("Unexpected submission")),
  );
  const request = (
    app: ReturnType<typeof createApp>,
    path: string,
    token?: string,
  ) =>
    app.request(path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": key,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(payload),
    });
  const options = { staff: [staff, viewer] };

  process.env.ENABLE_SCAN_SIMULATOR = "true";
  for (const mode of [undefined, "test", "production"]) {
    if (mode === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = mode;
    const response = await request(
      createApp(db, options),
      simulatorPath,
      staff.token,
    );
    assert.equal(response.status, 404);
  }

  process.env.NODE_ENV = "development";
  delete process.env.ENABLE_SCAN_SIMULATOR;
  assert.equal(
    (await request(createApp(db, options), simulatorPath, staff.token)).status,
    404,
  );

  process.env.ENABLE_SCAN_SIMULATOR = "true";
  const developmentApp = createApp(db, options);
  assert.equal((await request(developmentApp, simulatorPath)).status, 401);
  assert.equal(
    (await request(developmentApp, simulatorPath, viewer.token)).status,
    403,
  );
  assert.equal(submit.mock.callCount(), 0);

  const observationId = randomUUID();
  const observation = {
    id: observationId,
    actorId: staff.id,
    idempotencyKey: key,
    observedAt: new Date(payload.observedAt),
    recordedAt: new Date(),
    areaId: null,
    sessionId: null,
    candidateProductId: null,
    productId: null,
    identityConfidence: null,
    matchStatus: "unidentified" as const,
    scannerResult: payload.scannerResult,
  };
  submit.mock.mockImplementation(async (_actorId, source) => ({
    observation: { ...observation, source },
    created: true,
  }));
  for (const [path, source] of [
    [cameraPath, "camera"],
    [simulatorPath, "simulator"],
  ] as const) {
    const response = await request(developmentApp, path, staff.token);
    assert.equal(response.status, 201);
    assert.equal(
      response.headers.get("Location"),
      `${cameraPath}/${observationId}`,
    );
    assert.deepEqual(await response.json(), {
      data: {
        ...observation,
        source,
        observedAt: observation.observedAt.toISOString(),
        recordedAt: observation.recordedAt.toISOString(),
      },
    });
  }
  assert.deepEqual(
    submit.mock.calls.map((call) => call.arguments),
    [
      [staff.id, "camera", key, payload],
      [staff.id, "simulator", key, payload],
    ],
  );
});
