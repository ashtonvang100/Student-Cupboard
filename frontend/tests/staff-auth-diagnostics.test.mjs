import assert from "node:assert/strict";
import test from "node:test";
import {
  diagnosticResponse,
  requestDiagnostic,
  signInDiagnosis,
  staffTokenFacts,
} from "../src/staff-auth-diagnostics.mjs";
import { apiRequest } from "../src/transport.mjs";

const fixture = "ab".repeat(32);
const input = staffTokenFacts(fixture);
const report = (status, payload, succeeded = false) =>
  requestDiagnostic(diagnosticResponse(status, payload), succeeded);
const healthy = report(200, { data: { database: "connected" } }, true);

test("token input diagnostics disclose only trimmed length and format flags", () => {
  assert.deepEqual(staffTokenFacts(` ${fixture}\t`), {
    empty: false,
    length: 64,
    expectedFormat: true,
    whitespaceRemoved: true,
  });
  assert.equal(staffTokenFacts("   ").empty, true);
  assert.equal(
    staffTokenFacts(`${fixture.slice(0, -1)}\u200b`).expectedFormat,
    false,
  );
  assert.equal(JSON.stringify(input).includes(fixture), false);
});

test("transport observes status and allowlisted codes without reflecting credentials", async () => {
  const observations = [];
  for (const code of ["UNAUTHORIZED", fixture]) {
    await assert.rejects(
      apiRequest("https://example.test/api", "/products", fixture, {
        onResponse: (result) => observations.push(result),
        fetchImpl: async (url, init) => {
          assert.equal(url, "https://example.test/api/products");
          assert.equal(
            init.headers.Authorization === `Bearer ${fixture}`,
            true,
          );
          return Response.json(
            { error: { code, message: fixture } },
            { status: 401 },
          );
        },
      }),
      /Staff authentication/,
    );
  }
  assert.deepEqual(observations, [
    { status: 401, code: "UNAUTHORIZED", databaseConnected: null },
    { status: 401, code: null, databaseConnected: null },
  ]);
  assert.equal(JSON.stringify(observations).includes(fixture), false);
});

test("network failure, database failure and malformed HTTP success stay distinct", () => {
  const networkFailure = requestDiagnostic(undefined, false, "TypeError");
  assert.equal(networkFailure.status, null);
  assert.match(
    signInDiagnosis(input, { "/health": networkFailure }, false),
    /unreachable/i,
  );
  const databaseFailure = report(503, {
    error: { code: "DATABASE_UNAVAILABLE" },
  });
  assert.equal(databaseFailure.databaseConnected, false);
  assert.match(databaseFailure.message, /database is unavailable/);
  const malformed = report(200, null);
  assert.equal(malformed.succeeded, false);
  assert.equal(malformed.status, 200);
  assert.equal(malformed.databaseConnected, null);
});

test("sign-in summaries distinguish rejection, forbidden access and partial catalog failure", () => {
  const diagnosis = (check) =>
    signInDiagnosis(input, { "/health": healthy, "/products": check }, false);
  assert.match(
    diagnosis(report(401, { error: { code: "UNAUTHORIZED" } })),
    /authentication failed/,
  );
  assert.match(diagnosis(report(401, null)), /unconfirmed source/);
  assert.match(diagnosis(report(403, null)), /forbidden/);
  assert.match(
    diagnosis(report(503, null)),
    /before staff access could be confirmed/,
  );
  assert.match(
    signInDiagnosis(
      input,
      {
        "/health": healthy,
        "/products": report(200, {}, true),
        "/inventory": report(503, null),
      },
      false,
    ),
    /authentication succeeded, but the catalog/,
  );
  assert.match(
    signInDiagnosis(input, {}, true),
    /All authentication checks passed/,
  );
});
