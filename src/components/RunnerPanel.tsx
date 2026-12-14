import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Bug,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  History,
  Play,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import type { WorkflowDefinitionDocument } from "../meridian";
import type {
  AuthSession,
  FormVersionPayload,
  RunDetail,
  RunSummary,
  SubmissionResult,
  WorkflowVersionPayload,
} from "../api/types";
import { MeridianApiError } from "../api/types";
import {
  buildPayloadFromValues,
  DualSchemaForm,
} from "./DualSchemaForm";
import { JsonPanel } from "./JsonPanel";
import { StatusBadge } from "./StatusBadge";
import {
  classNames,
  formatTimestamp,
  shortId,
} from "../lib/format";

interface RunnerPanelProps {
  session: AuthSession;
  definition: WorkflowDefinitionDocument | null;
  forms: Record<string, FormVersionPayload>;
  run: RunDetail | null;
  runs: RunSummary[];
  publishedVersions: WorkflowVersionPayload[];
  selectedRunVersion: number | null;
  onVersionChange: (version: number) => void;
  runError: MeridianApiError | null;
  busy: boolean;
  lastSubmissionId: string | null;
  onStartRun: (version?: number) => Promise<void>;
  onRefreshRun: () => Promise<void>;
  onLoadRun: (runId: string) => void;
  onSubmitTask: (
    nodeId: string,
    payload: unknown,
  ) => Promise<SubmissionResult>;
  onSwitchPersona: (name: string) => void;
  onOpenRbac: () => void;
}

const HIGH_RISK_PRESET = {
  companyName: "High Risk Ltd",
  countryCode: "RU",
  taxId: "99-1234567",
};

const LOW_RISK_PRESET = {
  companyName: "Acme Widgets",
  countryCode: "US",
  taxId: "99-1234567",
};

const INVALID_PRESET = {
  companyName: "",
  countryCode: "USA",
  taxId: 12345,
};

function asPlainRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

export function RunnerPanel({
  session,
  definition,
  forms,
  run,
  runs,
  publishedVersions,
  selectedRunVersion,
  onVersionChange,
  runError,
  busy,
  lastSubmissionId,
  onStartRun,
  onRefreshRun,
  onLoadRun,
  onSubmitTask,
  onSwitchPersona,
  onOpenRbac,
}: RunnerPanelProps) {
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [attackEnabled, setAttackEnabled] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitResult, setSubmitResult] =
    useState<SubmissionResult | null>(null);
  const [submitError, setSubmitError] =
    useState<MeridianApiError | null>(null);

  const currentNode =
    run?.currentNodeId !== null && run?.currentNodeId !== undefined
      ? definition?.execution.nodes[run.currentNodeId]
      : undefined;
  const activeStep =
    run?.currentNodeId !== null && run?.currentNodeId !== undefined
      ? run.steps.find((step) => step.nodeId === run.currentNodeId)
      : undefined;
  const activeFormKey =
    currentNode?.type === "human.form" ? currentNode.formKey : undefined;
  const activeFormVersion =
    currentNode?.type === "human.form" ? currentNode.formVersion : undefined;
  const activeForm =
    activeFormKey !== undefined
      ? (forms[`${activeFormKey}@${activeFormVersion ?? 1}`] ??
        forms[activeFormKey])
      : undefined;
  const form =
    activeForm ?? forms["vendor-profile@1"] ?? forms["vendor-profile"];
  const canSubmit =
    run !== null &&
    run.status === "Suspended" &&
    currentNode?.type === "human.form" &&
    activeForm !== undefined;
  const prefillCandidate = canSubmit
    ? asPlainRecord(activeStep?.input)
    : null;
  const prefillValues =
    prefillCandidate !== null && Object.keys(prefillCandidate).length > 0
      ? prefillCandidate
      : null;
  const prefillKeys =
    prefillValues !== null ? Object.keys(prefillValues) : [];

  useEffect(() => {
    if (prefillValues !== null) {
      if (form?.formKey === "risk-signoff") {
        setValues({
          decision: "approve",
          comments: "",
          ...prefillValues,
        });
      } else {
        setValues({ ...prefillValues });
      }
      return;
    }

    if (form?.formKey === "risk-signoff") {
      setValues({ decision: "approve", comments: "" });
    } else {
      setValues({});
    }
  }, [run?.runId, activeStep?.stepId, form?.formKey]);

  useEffect(() => {
    setSubmitError(null);
    setSubmitResult(null);
  }, [session.persona, run?.runId]);

  const payloadPreview = useMemo(() => {
    const payload = buildPayloadFromValues(values);
    if (attackEnabled && form?.formKey === "vendor-profile") {
      return {
        ...payload,
        undeclaredEvil: true,
        internalRiskNotes: "bypass",
      };
    }
    return payload;
  }, [attackEnabled, form?.formKey, values]);

  const handlePreset = (preset: Record<string, unknown>) => {
    setValues({ ...preset });
    setSubmitError(null);
    setSubmitResult(null);
  };

  const handleSubmit = async () => {
    if (run?.currentNodeId === null || run?.currentNodeId === undefined) {
      return;
    }

    setSubmitting(true);
    setSubmitError(null);
    try {
      const result = await onSubmitTask(
        run.currentNodeId,
        payloadPreview,
      );
      setSubmitResult(result);
    } catch (error) {
      if (error instanceof MeridianApiError) {
        setSubmitError(error);
      } else {
        setSubmitError(
          new MeridianApiError(
            0,
            error instanceof Error ? error.message : "Submission failed.",
            null,
          ),
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  const isVendorForm = form?.formKey === "vendor-profile";
  const problemErrors = submitError?.problem?.errors;

  return (
    <div className="runner-layout">
      <div className="runner-main">
        <section className="panel run-launcher">
          <div className="panel-toolbar">
            <div>
              <h2>Runner & Dual-Schema Form</h2>
              <p>
                Start a pinned <code>vendor-onboarding</code> run on any
                published version, submit human tasks and watch the DAG
                advance.
              </p>
            </div>
            <div className="toolbar-actions">
              <label className="version-picker">
                <span>Published version</span>
                <span className="select-wrap">
                  <select
                    value={selectedRunVersion ?? ""}
                    onChange={(event) =>
                      onVersionChange(Number(event.target.value))
                    }
                    disabled={publishedVersions.length === 0}
                    aria-label="Published workflow version"
                  >
                    {publishedVersions.length === 0 && (
                      <option value="">No published versions</option>
                    )}
                    {publishedVersions.map((version) => (
                      <option key={version.version} value={version.version}>
                        v{version.version}
                        {version.version ===
                        publishedVersions[publishedVersions.length - 1]
                          ?.version
                          ? " · latest"
                          : ""}
                      </option>
                    ))}
                  </select>
                  <ChevronDown size={13} />
                </span>
              </label>
              <button
                type="button"
                className="secondary-button"
                onClick={() => void onRefreshRun()}
                disabled={busy || run === null}
              >
                <RefreshCw size={14} className={busy ? "spin" : ""} />
                Refresh
              </button>
              <button
                type="button"
                className="primary-button"
                onClick={() =>
                  void onStartRun(selectedRunVersion ?? undefined)
                }
                disabled={
                  busy ||
                  session === null ||
                  publishedVersions.length === 0
                }
              >
                <Play size={14} />
                Start Run
                {selectedRunVersion !== null
                  ? ` @v${selectedRunVersion}`
                  : ""
                }
              </button>
            </div>
          </div>

          {runError !== null && (
            <div className="alert alert-warning">
              <ShieldAlert size={17} />
              <div>
                <strong>
                  {runError.status === 404
                    ? "404 Not Found (RLS Isolated)"
                    : `Run query failed (${runError.status})`}
                </strong>
                <p>{runError.message}</p>
                {runError.status === 404 && (
                  <p className="alert-hint">
                    The active persona belongs to another tenant. Switch back
                    to <code>tenant-a:submitter</code> to see the run again.
                  </p>
                )}
              </div>
            </div>
          )}

          {run === null && runError === null && (
            <div className="empty-state">
              <Sparkles size={22} />
              <div>
                <strong>No active run</strong>
                <p>
                  Start a run to suspend on <code>intake_form</code>, then
                  submit the vendor profile below.
                </p>
              </div>
            </div>
          )}

          {run !== null && (
            <div className="run-summary-grid">
              <div>
                <span className="meta-label">runId</span>
                <code>{shortId(run.runId, 13)}</code>
              </div>
              <div>
                <span className="meta-label">status</span>
                <StatusBadge status={run.status} />
              </div>
              <div>
                <span className="meta-label">current node</span>
                <code>{run.currentNodeId ?? "—"}</code>
              </div>
              <div>
                <span className="meta-label">definition</span>
                <code>
                  {run.definitionKey}@v{run.definitionVersion}
                </code>
              </div>
              <div>
                <span className="meta-label">traceparent</span>
                <code title={run.traceParent ?? undefined}>
                  {shortId(run.traceParent, 24)}
                </code>
              </div>
              <div>
                <span className="meta-label">updated</span>
                <code>{formatTimestamp(run.updatedAt)}</code>
              </div>
            </div>
          )}
        </section>

        <section className="panel task-panel">
          <div className="task-panel-header">
            <div>
              <h2>
                {canSubmit
                  ? `Suspended task · ${run.currentNodeId ?? ""}`
                  : "Form preview"}
              </h2>
              <p>
                {canSubmit
                  ? `Assigned to ${(currentNode?.assigneeRoles ?? []).join(
                      ", ",
                    )}. Submitting resumes the DAG.`
                  : "Start a run to enable submission. You can explore presets and payloads now."}
              </p>
            </div>
            {canSubmit && (
              <span className="live-task-badge">
                <span className="status-dot" aria-hidden="true" />
                Awaiting submission
              </span>
            )}
          </div>

          {isVendorForm && (
            <div className="preset-row">
              <span className="preset-label">Quick fill</span>
              <button
                type="button"
                className="preset-button danger"
                onClick={() => handlePreset(HIGH_RISK_PRESET)}
              >
                High-Risk Vendor
                <span>“High Risk Ltd”, RU → exec_approval</span>
              </button>
              <button
                type="button"
                className="preset-button success"
                onClick={() => handlePreset(LOW_RISK_PRESET)}
              >
                Low-Risk Vendor
                <span>“Acme Widgets”, US → completes</span>
              </button>
              <button
                type="button"
                className="preset-button warning"
                onClick={() => handlePreset(INVALID_PRESET)}
              >
                Invalid Payload
                <span>RFC 9457 validation errors</span>
              </button>
            </div>
          )}

          {form !== undefined ? (
            <>
              {prefillValues !== null && prefillKeys.length > 0 && (
                <div className="alert alert-info prefill-banner">
                  <Sparkles size={17} />
                  <div>
                    <strong>
                      Pre-filled from upstream (<code>inputMap</code>)
                    </strong>
                    <p>
                      Fields <code>{prefillKeys.join(", ")}</code> were
                      populated from the suspended step input. You can edit
                      values before submitting.
                    </p>
                  </div>
                </div>
              )}
              <DualSchemaForm
                form={form}
                actor={session}
                values={values}
                onChange={setValues}
                errors={problemErrors}
                disabled={!canSubmit || submitting}
                prefilledFields={prefillKeys}
              />
            </>
          ) : (
            <div className="empty-state compact">
              Form definition is loading…
            </div>
          )}

          {isVendorForm && (
            <div className="attack-panel">
              <label className="attack-toggle">
                <input
                  type="checkbox"
                  checked={attackEnabled}
                  onChange={(event) =>
                    setAttackEnabled(event.target.checked)
                  }
                />
                <Bug size={15} />
                <span>
                  <strong>Simulate Mass-Assignment Attack</strong>
                  <small>
                    Injects <code>"undeclaredEvil": true</code> and{" "}
                    <code>"internalRiskNotes": "bypass"</code>. The sanitizer
                    strips undeclared and write-protected fields before
                    validation.
                  </small>
                </span>
              </label>
            </div>
          )}

          <JsonPanel
            title="Raw payload preview"
            subtitle="Exactly what the browser submits to submitTask"
            value={payloadPreview}
            maxHeight={220}
          />

          {submitResult !== null &&
            submitResult.strippedPaths.length > 0 && (
              <div className="alert alert-success">
                <ShieldCheck size={17} />
                <div>
                  <strong>
                    Anti-mass-assignment stripped{" "}
                    {submitResult.strippedPaths.length} field(s)
                  </strong>
                  <div className="stripped-paths">
                    {submitResult.strippedPaths.map((path) => (
                      <code key={path}>{path}</code>
                    ))}
                  </div>
                  <p>
                    The submission and run output contain only sanitized data.
                    A <code>SanitizedFieldsStripped</code> audit event was
                    appended.
                  </p>
                </div>
              </div>
            )}

          {submitError !== null && (
            <div
              className={classNames(
                "alert",
                submitError.status === 403
                  ? "alert-warning"
                  : "alert-error",
              )}
            >
              <AlertTriangle size={17} />
              <div className="alert-body">
                <strong>
                  {submitError.status === 422
                    ? "422 Unprocessable Entity · RFC 9457 ProblemDetails"
                    : submitError.status === 403
                      ? "403 Forbidden · assigneeRoles check"
                      : `Submission failed (${submitError.status})`}
                </strong>
                <p>{submitError.message}</p>
                {problemErrors !== undefined &&
                  Object.keys(problemErrors).length > 0 && (
                    <div className="problem-errors">
                      {Object.entries(problemErrors).map(
                        ([pointer, messages]) => (
                          <div key={pointer} className="problem-error-row">
                            <code>{pointer}</code>
                            <ul>
                              {messages.map((message) => (
                                <li key={message}>{message}</li>
                              ))}
                            </ul>
                          </div>
                        ),
                      )}
                    </div>
                  )}
                {submitError.status === 403 && (
                  <button
                    type="button"
                    className="primary-button"
                    onClick={() =>
                      onSwitchPersona("tenant-a:approver")
                    }
                  >
                    <ShieldCheck size={14} />
                    Switch to tenant-a:approver
                  </button>
                )}
              </div>
            </div>
          )}

          {submitResult !== null &&
            run?.status === "Completed" &&
            submitError === null && (
              <div className="alert alert-success">
                <CheckCircle2 size={17} />
                <div>
                  <strong>Run completed</strong>
                  <p>
                    The run reached a terminal <code>Completed</code> state
                    and no further DAG nodes are pending.
                  </p>
                </div>
              </div>
            )}

          <div className="submit-row">
            <div className="submit-meta">
              {lastSubmissionId !== null && (
                <span>
                  Last submission: <code>{shortId(lastSubmissionId, 12)}</code>
                </span>
              )}
            </div>
            <div className="toolbar-actions">
              {lastSubmissionId !== null && (
                <button
                  type="button"
                  className="secondary-button"
                  onClick={onOpenRbac}
                >
                  <ShieldCheck size={14} />
                  Inspect RBAC / RLS
                </button>
              )}
              <button
                type="button"
                className="primary-button"
                onClick={() => void handleSubmit()}
                disabled={!canSubmit || submitting}
              >
                <Send size={14} />
                {submitting
                  ? "Submitting…"
                  : canSubmit
                    ? `Submit ${form?.formKey ?? "task"}`
                    : "Awaiting suspended task"}
              </button>
            </div>
          </div>
        </section>
      </div>

      <aside className="runner-sidebar">
        <section className="panel">
          <div className="panel-heading">
            <h3>Run steps</h3>
            {run !== null && <StatusBadge status={run.status} compact />}
          </div>
          {run === null ? (
            <div className="empty-state compact">
              No run selected.
            </div>
          ) : (
            <ol className="step-list">
              {run.steps.map((step) => (
                <li
                  key={step.stepId}
                  className={classNames(
                    "step-item",
                    run.currentNodeId === step.nodeId && "current",
                  )}
                >
                  <div className="step-item-header">
                    <div>
                      <strong>{step.nodeId}</strong>
                      <span>{step.nodeType}</span>
                    </div>
                    <StatusBadge status={step.status} compact />
                  </div>
                  <div className="step-item-meta">
                    <span>attempt {step.attempt}</span>
                    <span>{formatTimestamp(step.startedAt)}</span>
                  </div>
                  {step.assignedRoles.length > 0 && (
                    <div className="step-roles">
                      {step.assignedRoles.map((role) => (
                        <code key={role}>{role}</code>
                      ))}
                    </div>
                  )}
                  {step.input !== null && (
                    <details className="step-output">
                      <summary>input</summary>
                      <pre className="json-code">
                        <code>{JSON.stringify(step.input, null, 2)}</code>
                      </pre>
                    </details>
                  )}
                  {step.output !== null && (
                    <details className="step-output">
                      <summary>output</summary>
                      <pre className="json-code">
                        <code>{JSON.stringify(step.output, null, 2)}</code>
                      </pre>
                    </details>
                  )}
                  {step.errorMessage !== null && (
                    <p className="step-error">{step.errorMessage}</p>
                  )}
                </li>
              ))}
            </ol>
          )}
        </section>

        <section className="panel">
          <div className="panel-heading">
            <h3>
              <History size={15} />
              Runs visible to this tenant
            </h3>
            <button
              type="button"
              className="icon-button"
              onClick={() => void onRefreshRun()}
              title="Refresh runs"
            >
              <RefreshCw size={14} />
            </button>
          </div>
          {runs.length === 0 ? (
            <div className="empty-state compact">
              <strong>0 runs</strong>
              <p>
                {session.tenantId ===
                "22222222-2222-2222-2222-222222222222"
                  ? "Tenant B has no rows. Tenant A's runs are invisible under RLS."
                  : "Start a vendor onboarding run to see it here."}
              </p>
            </div>
          ) : (
            <ul className="run-list">
              {runs.map((summary) => (
                <li key={summary.runId}>
                  <button
                    type="button"
                    className={classNames(
                      "run-list-item",
                      run?.runId === summary.runId && "active",
                    )}
                    onClick={() => onLoadRun(summary.runId)}
                  >
                    <div>
                      <code>{shortId(summary.runId, 12)}</code>
                      <span>
                        {summary.definitionKey}@v
                        {summary.definitionVersion}
                      </span>
                    </div>
                    <div>
                      <StatusBadge status={summary.status} compact />
                      <ChevronRight size={14} />
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </aside>
    </div>
  );
}