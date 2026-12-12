import type { ReactNode } from "react";
import {
  Activity,
  Braces,
  CheckCircle2,
  Copy,
  Flag,
  GitBranch,
  PauseCircle,
  Play,
  RefreshCw,
  Send,
  ShieldAlert,
  XCircle,
  Zap,
} from "lucide-react";
import type { AuditEvent, RunDetail } from "../api/types";
import { copyToClipboard, formatTimestamp, shortId } from "../lib/format";
import { classNames } from "../lib/format";

interface AuditTimelineProps {
  run: RunDetail | null;
  events: AuditEvent[];
  error: string | null;
  loading: boolean;
  onRefresh: () => Promise<void>;
  onNotify: (title: string, message: string) => void;
}

function eventIcon(eventType: string): ReactNode {
  switch (eventType) {
    case "RunCreated":
      return <Play size={15} />;
    case "RunCompleted":
      return <Flag size={15} />;
    case "RunFailed":
      return <XCircle size={15} />;
    case "FormSubmitted":
      return <Send size={15} />;
    case "SanitizedFieldsStripped":
      return <ShieldAlert size={15} />;
    case "StepSucceeded":
      return <CheckCircle2 size={15} />;
    case "ActivitySucceeded":
      return <Zap size={15} />;
    case "EdgeEvaluated":
      return <GitBranch size={15} />;
    case "ExpressionEvaluated":
      return <Braces size={15} />;
    case "StepSuspended":
      return <PauseCircle size={15} />;
    default:
      return <Activity size={15} />;
  }
}

function eventTone(eventType: string): string {
  if (eventType === "SanitizedFieldsStripped") {
    return "warning";
  }
  if (eventType.includes("Failed")) {
    return "danger";
  }
  if (eventType.includes("Succeeded") || eventType === "RunCompleted") {
    return "success";
  }
  if (eventType === "EdgeEvaluated" || eventType === "ExpressionEvaluated") {
    return "info";
  }
  if (eventType === "StepSuspended") {
    return "suspended";
  }
  return "neutral";
}

export function AuditTimeline({
  run,
  events,
  error,
  loading,
  onRefresh,
  onNotify,
}: AuditTimelineProps) {
  const handleCopyTrace = async (traceParent: string) => {
    const ok = await copyToClipboard(traceParent);
    onNotify(
      ok ? "traceparent copied" : "Copy failed",
      ok
        ? traceParent
        : "Clipboard access was denied by the browser.",
    );
  };

  return (
    <div className="audit-layout">
      <section className="panel audit-header-panel">
        <div className="panel-toolbar">
          <div>
            <h2>Audit & Trace Timeline</h2>
            <p>
              Append-only <code>audit_events</code> for the selected run, with
              W3C <code>traceparent</code> propagation from API to worker.
            </p>
          </div>
          <button
            type="button"
            className="secondary-button"
            onClick={() => void onRefresh()}
            disabled={loading || run === null}
          >
            <RefreshCw size={14} className={loading ? "spin" : ""} />
            Refresh audit
          </button>
        </div>

        {run !== null && (
          <div className="trace-summary">
            <div>
              <span className="meta-label">runId</span>
              <code>{run.runId}</code>
            </div>
            <div>
              <span className="meta-label">W3C traceparent</span>
              <div className="trace-value">
                <code>{run.traceParent ?? "—"}</code>
                {run.traceParent !== null && (
                  <button
                    type="button"
                    className="icon-button"
                    onClick={() => void handleCopyTrace(run.traceParent ?? "")}
                    title="Copy traceparent"
                  >
                    <Copy size={13} />
                  </button>
                )}
              </div>
            </div>
            <div>
              <span className="meta-label">events</span>
              <code>{events.length}</code>
            </div>
            <div>
              <span className="meta-label">run status</span>
              <code>{run.status}</code>
            </div>
          </div>
        )}

        {error !== null && (
          <div className="alert alert-warning">
            <ShieldAlert size={17} />
            <div>
              <strong>Audit unavailable</strong>
              <p>{error}</p>
            </div>
          </div>
        )}
      </section>

      {run === null ? (
        <section className="panel">
          <div className="empty-state">
            <Activity size={22} />
            <div>
              <strong>No run selected</strong>
              <p>
                Start a vendor onboarding run to populate the append-only
                audit trail.
              </p>
            </div>
          </div>
        </section>
      ) : events.length === 0 ? (
        <section className="panel">
          <div className="empty-state">
            <Activity size={22} />
            <div>
              <strong>No audit events yet</strong>
              <p>Submit the intake form to generate audit events.</p>
            </div>
          </div>
        </section>
      ) : (
        <section className="panel timeline-panel">
          <ol className="audit-timeline">
            {events.map((event, index) => {
              const tone = eventTone(event.eventType);
              return (
                <li
                  key={event.id}
                  className={classNames("audit-event", `tone-${tone}`)}
                >
                  <div className="audit-event-rail">
                    <span className="audit-event-icon">
                      {eventIcon(event.eventType)}
                    </span>
                    {index < events.length - 1 && (
                      <span className="audit-event-line" />
                    )}
                  </div>
                  <div className="audit-event-content">
                    <div className="audit-event-header">
                      <div>
                        <strong>{event.eventType}</strong>
                        <span className="audit-actor">
                          {event.actorSubject} · {event.actorRoles.join(", ")}
                        </span>
                      </div>
                      <time>{formatTimestamp(event.createdAt)}</time>
                    </div>

                    {event.traceParent !== null && (
                      <button
                        type="button"
                        className="trace-badge"
                        onClick={() =>
                          void handleCopyTrace(event.traceParent ?? "")
                        }
                        title="Copy W3C traceparent"
                      >
                        <GitBranch size={11} />
                        {shortId(event.traceParent, 28)}
                      </button>
                    )}

                    <details className="audit-payload">
                      <summary>payload</summary>
                      <pre className="json-code">
                        <code>
                          {JSON.stringify(event.payload, null, 2)}
                        </code>
                      </pre>
                    </details>
                  </div>
                </li>
              );
            })}
          </ol>
        </section>
      )}
    </div>
  );
}