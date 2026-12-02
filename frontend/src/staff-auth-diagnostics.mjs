const publicCodes = new Set([
  "UNAUTHORIZED",
  "FORBIDDEN",
  "DATABASE_UNAVAILABLE",
  "NOT_FOUND",
  "VALIDATION_ERROR",
  "INVALID_VALUE",
  "INVALID_REFERENCE",
  "CONFLICT",
  "REQUEST_ERROR",
  "INTERNAL_ERROR",
]);

export function staffTokenFacts(input) {
  const trimmed = input.trim();
  return {
    empty: trimmed.length === 0,
    length: trimmed.length,
    expectedFormat: /^[0-9a-f]{64}$/i.test(trimmed),
    whitespaceRemoved: input !== trimmed,
  };
}

export function diagnosticResponse(status, payload) {
  const code = payload?.error?.code;
  return {
    status,
    code: publicCodes.has(code) ? code : null,
    databaseConnected:
      payload?.data?.database === "connected"
        ? true
        : code === "DATABASE_UNAVAILABLE"
          ? false
          : null,
  };
}

/** @param {ReturnType<typeof diagnosticResponse> | undefined} response
 * @param {boolean} succeeded */
export function requestDiagnostic(response, succeeded, errorName = "") {
  const status = response?.status ?? null;
  let message = "Request completed.";
  if (!succeeded) {
    if (status === null) {
      message =
        errorName === "TimeoutError"
          ? "The request timed out before receiving a response."
          : "The request failed before an HTTP response was received.";
    } else if (status === 401) {
      message =
        response?.code === "UNAUTHORIZED"
          ? "The server rejected staff authentication."
          : "An unauthorized response was received. Its source is unconfirmed.";
    } else if (status === 403) {
      message = "The request was forbidden.";
    } else if (response?.code === "DATABASE_UNAVAILABLE") {
      message = "The backend reported that its database is unavailable.";
    } else if (status >= 200 && status < 300) {
      message = "The response did not contain the expected data.";
    } else {
      message = `Request failed with HTTP ${status}.`;
    }
  }
  return {
    status,
    succeeded,
    code: response?.code ?? null,
    databaseConnected: response?.databaseConnected ?? null,
    message,
  };
}

/** @param {ReturnType<typeof staffTokenFacts>} input
 * @param {Partial<Record<string, ReturnType<typeof requestDiagnostic>>>} checks
 * @param {boolean} passed */
export function signInDiagnosis(input, checks, passed) {
  if (input.empty) return "Enter your staff access token.";
  if (passed) return "All authentication checks passed.";
  const health = checks["/health"];
  if (!health?.succeeded)
    return health?.status === null
      ? "Backend unreachable. No HTTP response to the health check."
      : `Backend health check failed.${health ? ` ${health.message}` : ""}`;

  const catalog = [
    checks["/products"],
    checks["/categories"],
    checks["/inventory"],
  ];
  if (catalog.some((result) => result?.status === 401)) {
    if (!input.expectedFormat)
      return "A catalog request returned HTTP 401. The input does not match the expected development token format.";
    return catalog.some(
      (result) => result?.code === "UNAUTHORIZED" && result.status === 401,
    )
      ? "Backend healthy. Staff authentication failed. Check your token."
      : "Backend healthy. A catalog request returned HTTP 401 from an unconfirmed source.";
  }
  if (catalog.some((result) => result?.status === 403))
    return "Backend healthy. Staff access was forbidden by a catalog request.";
  if (catalog.some((result) => result?.succeeded))
    return "Staff authentication succeeded, but the catalog could not be loaded.";
  if (!input.expectedFormat)
    return "The input does not match the expected development token format. Staff access could not be confirmed.";
  return "Backend healthy. Catalog loading failed before staff access could be confirmed.";
}
