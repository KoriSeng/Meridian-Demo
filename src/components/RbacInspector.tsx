import { useEffect, useState } from "react";
import {
  Database,
  Eye,
  RefreshCw,
  Search,
  ShieldCheck,
  ShieldOff,
  UserCheck,
} from "lucide-react";
import type { MeridianClient } from "../api/types";
import {
  MeridianApiError,
  PERSONAS,
  type AuthSession,
  type SubmissionRecord,
} from "../api/types";
import { classNames, formatTimestamp, shortId } from "../lib/format";

type PersonaResult =
  | { state: "idle" }
  | { state: "loading" }
  | { state: "success"; submission: SubmissionRecord }
  | { state: "error"; error: MeridianApiError };

interface RbacInspectorProps {
  client: MeridianClient;
  session: AuthSession;
  lastSubmissionId: string | null;
  onNotify: (title: string, message: string) => void;
}

function isRedacted(value: unknown): boolean {
  return value === "[REDACTED]";
}

export function RbacInspector({
  client,
  session,
  lastSubmissionId,
  onNotify,
}: RbacInspectorProps) {
  const [submissionId, setSubmissionId] = useState(
    lastSubmissionId ?? "",
  );
  const [results, setResults] = useState<Record<string, PersonaResult>>({});
  const [running, setRunning] = useState(false);

  useEffect(() => {
    if (lastSubmissionId !== null) {
      setSubmissionId(lastSubmissionId);
    }
  }, [lastSubmissionId]);

  const runComparison = async () => {
    const id = submissionId.trim();
    if (id.length === 0) {
      onNotify(
        "Submission id required",
        "Submit a vendor profile first, then run the RBAC/RLS comparison.",
      );
      return;
    }

    setRunning(true);
    const loadingResults: Record<string, PersonaResult> = {};
    for (const persona of PERSONAS) {
      loadingResults[persona.name] = { state: "loading" };
    }
    setResults(loadingResults);

    const entries = await Promise.all(
      PERSONAS.map(async (persona): Promise<[string, PersonaResult]> => {
        try {
          const actor =
            persona.name === session.persona
              ? session
              : await client.requestToken(persona.name);
          const submission = await client.getSubmission(actor, id);
          return [persona.name, { state: "success", submission }];
        } catch (error) {
          const apiError =
            error instanceof MeridianApiError
              ? error
              : new MeridianApiError(
                  0,
                  error instanceof Error
                    ? error.message
                    : "Unable to load submission.",
                  null,
                );
          return [persona.name, { state: "error", error: apiError }];
        }
      }),
    );

    setResults(Object.fromEntries(entries));
    setRunning(false);
    onNotify(
      "RBAC / RLS comparison complete",
      `GET /api/v1/submissions/${shortId(id, 10)} evaluated under all three personas.`,
    );
  };

  return (
    <div className="rbac-layout">
      <section className="panel">
        <div className="panel-toolbar">
          <div>
            <h2>RBAC Redaction & RLS Inspector</h2>
            <p>
              Reads the same submission as each persona. Field-level{" "}
              <code>x-read-roles</code> is enforced server-side; tenant
              isolation is enforced by PostgreSQL row-level security.
            </p>
          </div>
          <div className="submission-lookup">
            <label htmlFor="submission-id">Submission id</label>
            <div className="lookup-row">
              <input
                id="submission-id"
                type="text"
                value={submissionId}
                placeholder="Submit a form to obtain an id"
                onChange={(event) => setSubmissionId(event.target.value)}
              />
              <button
                type="button"
                className="primary-button"
                onClick={() => void runComparison()}
                disabled={running}
              >
                {running ? (
                  <RefreshCw size={14} className="spin" />
                ) : (
                  <Search size={14} />
                )}
                {running ? "Checking…" : "Run RBAC / RLS check"}
              </button>
            </div>
          </div>
        </div>

        <div className="rbac-explainer-grid">
          <article>
            <Eye size={17} />
            <div>
              <h4>x-read-roles redaction</h4>
              <p>
                <code>taxId</code> is readable only by{" "}
                <code>risk.officer</code> or <code>tenant.admin</code>. Other
                callers receive the sentinel <code>"[REDACTED]"</code>.
              </p>
            </div>
          </article>
          <article>
            <Database size={17} />
            <div>
              <h4>Forced row-level security</h4>
              <p>
                Every query runs in a transaction with{" "}
                <code>app.tenant_id</code> set. Tenant B cannot see Tenant A's
                runs, submissions or audit rows.
              </p>
            </div>
          </article>
          <article>
            <ShieldCheck size={17} />
            <div>
              <h4>Server-side enforcement</h4>
              <p>
                The browser never decides visibility. The API redacts on read
                and returns <code>404 Not Found</code> for cross-tenant ids.
              </p>
            </div>
          </article>
        </div>
      </section>

      <div className="persona-comparison">
        {PERSONAS.map((persona) => {
          const result = results[persona.name] ?? { state: "idle" };
          const isCurrent = persona.name === session.persona;

          return (
            <article
              key={persona.name}
              className={classNames(
                "persona-result-card",
                isCurrent && "current",
                result.state === "error" && "is-error",
              )}
            >
              <header>
                <div>
                  <div className="persona-result-title">
                    <UserCheck size={16} />
                    <h3>{persona.name}</h3>
                  </div>
                  <p>{persona.displayName}</p>
                </div>
                {isCurrent && (
                  <span className="current-badge">Active</span>
                )}
              </header>

              <div className="persona-result-meta">
                <span>
                  tenant <code>{shortId(persona.tenantId, 8)}</code>
                </span>
                <span>
                  roles <code>{persona.roles.join(", ")}</code>
                </span>
              </div>

              {result.state === "idle" && (
                <div className="empty-state compact">
                  Run the comparison to call
                  <code> GET /api/v1/submissions/&#123;id&#125;</code> as this
                  persona.
                </div>
              )}

              {result.state === "loading" && (
                <div className="empty-state compact">
                  <RefreshCw size={16} className="spin" />
                  Loading submission…
                </div>
              )}

              {result.state === "error" && (
                <div className="rls-error-block">
                  <ShieldOff size={22} />
                  <strong>
                    {result.error.status === 404
                      ? "404 Not Found (RLS Isolated)"
                      : `HTTP ${result.error.status}`}
                  </strong>
                  <p>{result.error.message}</p>
                  {result.error.status === 404 && (
                    <code>
                      SELECT ... FROM form_submissions WHERE id = '…'
                      -- 0 rows under tenant B's RLS policy
                    </code>
                  )}
                </div>
              )}

              {result.state === "success" && (
                <div className="submission-data">
                  <div className="submission-data-meta">
                    <span>
                      submittedBy{" "}
                      <code>{result.submission.submittedBy}</code>
                    </span>
                    <span>
                      {formatTimestamp(result.submission.createdAt)}
                    </span>
                  </div>
                  <dl className="field-list">
                    {Object.entries(result.submission.data).map(
                      ([key, value]) => {
                        const redacted = isRedacted(value);
                        const isProtected =
                          key === "taxId" || key === "internalRiskNotes";
                        return (
                          <div
                            key={key}
                            className={classNames(
                              "field-row",
                              isProtected && "protected",
                              redacted && "redacted",
                            )}
                          >
                            <dt>{key}</dt>
                            <dd>
                              <code>
                                {typeof value === "string"
                                  ? value
                                  : JSON.stringify(value)}
                              </code>
                              {redacted && (
                                <span className="redacted-badge">
                                  x-read-roles
                                </span>
                              )}
                            </dd>
                          </div>
                        );
                      },
                    )}
                  </dl>
                  <div className="submission-footer">
                    <span>
                      submission <code>{shortId(result.submission.id, 12)}</code>
                    </span>
                    <span>
                      form{" "}
                      <code>
                        {result.submission.formKey}@v
                        {result.submission.formVersion}
                      </code>
                    </span>
                  </div>
                </div>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}