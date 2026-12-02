import { catalogPaths, type StaffCheckResults } from "./api";
import type { staffTokenFacts } from "./staff-auth-diagnostics.mjs";

export type StaffAuthAttempt = {
  input: ReturnType<typeof staffTokenFacts>;
  checks: StaffCheckResults;
  summary?: string;
};

export function StaffAuthDiagnostics({
  attempt,
}: {
  attempt: StaffAuthAttempt | null;
}) {
  const health = attempt?.checks["/health"];
  return (
    <section
      className="auth-diagnostics"
      aria-labelledby="auth-diagnostics-title"
    >
      <h2 id="auth-diagnostics-title">Development sign-in diagnostics</h2>
      {attempt ? (
        <>
          <p role="status">
            <strong>{attempt.summary ?? "Checking staff access…"}</strong>
          </p>
          <h3>Backend health</h3>
          <p>
            /api/health ·{" "}
            {health
              ? `${health.status === null ? "No HTTP response" : `HTTP ${health.status}`} · ${health.succeeded ? "Succeeded" : "Failed"}`
              : attempt.summary
                ? "Not requested"
                : "No result yet"}
          </p>
          <p>
            Database connected ·{" "}
            {health?.databaseConnected == null
              ? "Unknown"
              : health.databaseConnected
                ? "Yes"
                : "No"}
          </p>
          {health && !health.succeeded && <p>{health.message}</p>}
          <h3>Token input</h3>
          <dl>
            <dt>Empty after trimming</dt>
            <dd>{attempt.input.empty ? "Yes" : "No"}</dd>
            <dt>Trimmed length</dt>
            <dd>{attempt.input.length}</dd>
            <dt>64 hexadecimal characters</dt>
            <dd>{attempt.input.expectedFormat ? "Yes" : "No"}</dd>
            <dt>Outer whitespace removed</dt>
            <dd>{attempt.input.whitespaceRemoved ? "Yes" : "No"}</dd>
          </dl>
          <h3>Catalog requests</h3>
          <ul>
            {catalogPaths.map((path) => {
              const result = attempt.checks[path];
              return (
                <li key={path}>
                  <strong>/api{path}</strong>
                  {result ? (
                    <>
                      <p>
                        {result.status === null
                          ? "No HTTP response"
                          : `HTTP ${result.status}`}{" "}
                        · {result.succeeded ? "Succeeded" : "Failed"}
                        {result.code ? ` · ${result.code}` : ""}
                      </p>
                      {!result.succeeded && <p>{result.message}</p>}
                    </>
                  ) : (
                    <p>{attempt.summary ? "Not requested" : "No result yet"}</p>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      ) : (
        <p>Submit the staff sign-in form to view the results.</p>
      )}
    </section>
  );
}
