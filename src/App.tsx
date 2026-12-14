import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Braces,
  FileCode2,
  Network,
  Play,
  ShieldCheck,
  X,
} from "lucide-react";
import type {
  ActivityDescriptor,
  DualSchemaFormDefinition,
  WorkflowDefinitionDocument,
} from "./meridian";
import { createMeridianClient } from "./api/meridianClient";
import type {
  AuditEvent,
  AuthSession,
  ClientMode,
  FormVersionPayload,
  RunDetail,
  RunSummary,
  SubmissionResult,
  WorkflowVersionPayload,
} from "./api/types";
import { MeridianApiError, PERSONAS, findPersona } from "./api/types";
import { AuditTimeline } from "./components/AuditTimeline";
import { FormBuilder } from "./components/FormBuilder";
import { RbacInspector } from "./components/RbacInspector";
import { RunnerPanel } from "./components/RunnerPanel";
import { StatusBadge } from "./components/StatusBadge";
import {
  TopStudioHeader,
  type LiveHealth,
} from "./components/TopStudioHeader";
import { WorkflowDesigner } from "./components/WorkflowDesigner";
import { classNames, shortId } from "./lib/format";

type TabId = "designer" | "forms" | "runner" | "rbac" | "audit";
type ToastKind = "success" | "error" | "info";

interface Toast {
  id: number;
  kind: ToastKind;
  title: string;
  message: string;
}

const TABS: Array<{
  id: TabId;
  label: string;
  icon: typeof Network;
}> = [
  { id: "designer", label: "Visual DAG Designer", icon: Network },
  { id: "forms", label: "Form Studio", icon: FileCode2 },
  { id: "runner", label: "Runner & Forms", icon: Play },
  { id: "rbac", label: "RBAC & RLS", icon: ShieldCheck },
  { id: "audit", label: "Audit & Trace", icon: Braces },
];

function toApiError(error: unknown): MeridianApiError {
  if (error instanceof MeridianApiError) {
    return error;
  }
  return new MeridianApiError(
    0,
    error instanceof Error ? error.message : "Unexpected error.",
    null,
  );
}

export function App() {
  const [mode, setMode] = useState<ClientMode>("offline");
  const [personaName, setPersonaName] = useState<string>(
    PERSONAS[0].name,
  );
  const [session, setSession] = useState<AuthSession | null>(null);
  const [health, setHealth] = useState<LiveHealth>("unknown");
  const [activeTab, setActiveTab] = useState<TabId>("designer");
  const [toast, setToast] = useState<Toast | null>(null);

  const [activities, setActivities] = useState<ActivityDescriptor[]>([]);
  const [workflow, setWorkflow] =
    useState<WorkflowVersionPayload | null>(null);
  const [forms, setForms] = useState<
    Record<string, FormVersionPayload>
  >({});
  const [workingDefinition, setWorkingDefinition] =
    useState<WorkflowDefinitionDocument | null>(null);

  const [run, setRun] = useState<RunDetail | null>(null);
  const [runDefinition, setRunDefinition] =
    useState<WorkflowDefinitionDocument | null>(null);
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [workflowVersions, setWorkflowVersions] = useState<
    WorkflowVersionPayload[]
  >([]);
  const [selectedRunVersion, setSelectedRunVersion] = useState<number | null>(
    null,
  );
  const [runError, setRunError] = useState<MeridianApiError | null>(
    null,
  );
  const [audit, setAudit] = useState<AuditEvent[]>([]);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [lastRunId, setLastRunId] = useState<string | null>(null);
  const [lastSubmissionId, setLastSubmissionId] = useState<
    string | null
  >(null);
  const [busy, setBusy] = useState(false);
  const [auditLoading, setAuditLoading] = useState(false);

  const client = useMemo(() => createMeridianClient(mode), [mode]);
  const persona = findPersona(personaName) ?? PERSONAS[0];

  const effectiveDefinition: WorkflowDefinitionDocument | null =
    workingDefinition ??
    (workflow === null
      ? null
      : {
          definitionKey: workflow.definitionKey,
          version: workflow.version,
          execution: workflow.execution,
          canvas: workflow.canvas,
        });

  const baselineDefinition: WorkflowDefinitionDocument | null =
    workflow === null
      ? null
      : {
          definitionKey: workflow.definitionKey,
          version: workflow.version,
          execution: workflow.execution,
          canvas: workflow.canvas,
        };

  const formCatalog = useMemo(() => {
    const unique = new Map<string, FormVersionPayload>();
    for (const form of Object.values(forms)) {
      unique.set(`${form.formKey}@${form.version}`, form);
    }
    return Array.from(unique.values());
  }, [forms]);

  const publishedVersions = useMemo(
    () =>
      workflowVersions
        .filter((version) => version.status === "Published")
        .sort((left, right) => left.version - right.version),
    [workflowVersions],
  );

  const latestPublishedVersion = publishedVersions.length
    ? publishedVersions[publishedVersions.length - 1].version
    : null;

  const pushToast = useCallback(
    (kind: ToastKind, title: string, message: string) => {
      setToast({ id: Date.now(), kind, title, message });
    },
    [],
  );

  const notify = useCallback(
    (title: string, message: string) => {
      pushToast("info", title, message);
    },
    [pushToast],
  );

  useEffect(() => {
    if (toast === null) {
      return;
    }
    const timer = window.setTimeout(() => setToast(null), 7000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // Mint a token whenever the transport or persona changes.
  useEffect(() => {
    let cancelled = false;
    setSession(null);

    client
      .requestToken(personaName)
      .then((nextSession) => {
        if (!cancelled) {
          setSession(nextSession);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSession(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [client, personaName]);

  // Load the sample workflow, forms and activity catalog. If the selected
  // tenant has no seeded catalog (Tenant B in Live API mode), fall back to the
  // Tenant A sample so the designer stays explorable.
  useEffect(() => {
    if (session === null) {
      return;
    }

    let cancelled = false;

    const fetchCatalog = async (actor: AuthSession) =>
      Promise.all([
        client.getActivities(actor),
        client.getWorkflow(actor, "vendor-onboarding", 1),
        client.listForms(actor),
      ]);

    const applyCatalog = (
      catalog: [
        ActivityDescriptor[],
        WorkflowVersionPayload,
        FormVersionPayload[],
      ],
    ) => {
      setActivities(catalog[0]);
      setWorkflow(catalog[1]);
      const nextForms: Record<string, FormVersionPayload> = {};
      for (const form of catalog[2]) {
        nextForms[`${form.formKey}@${form.version}`] = form;
        nextForms[form.formKey] = form;
      }
      setForms(nextForms);
    };

    const load = async () => {
      try {
        const catalog = await fetchCatalog(session);
        if (!cancelled) {
          applyCatalog(catalog);
        }
      } catch {
        try {
          const fallback = await client.requestToken(
            "tenant-a:submitter",
          );
          const catalog = await fetchCatalog(fallback);
          if (!cancelled) {
            applyCatalog(catalog);
          }
        } catch (error) {
          if (!cancelled) {
            const apiError = toApiError(error);
            pushToast(
              "error",
              "Catalog unavailable",
              apiError.message,
            );
          }
        }
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [client, session, pushToast]);

  const refreshVersions = useCallback(async () => {
    if (session === null) {
      return;
    }
    try {
      const versions = await client.listWorkflowVersions(
        session,
        "vendor-onboarding",
      );
      setWorkflowVersions(versions);
      const published = versions
        .filter((version) => version.status === "Published")
        .sort((left, right) => left.version - right.version);
      const latest = published[published.length - 1]?.version ?? null;
      setSelectedRunVersion((current) =>
        current !== null &&
          published.some((version) => version.version === current)
          ? current
          : latest,
      );
    } catch (error) {
      pushToast(
        "error",
        "Version list failed",
        toApiError(error).message,
      );
    }
  }, [client, pushToast, session]);

  useEffect(() => {
    if (session === null) {
      setWorkflowVersions([]);
      setSelectedRunVersion(null);
      setRunDefinition(null);
      return;
    }
    void refreshVersions();
  }, [client, session, refreshVersions]);

  useEffect(() => {
    setWorkingDefinition(null);
    setRunDefinition(null);
    setWorkflowVersions([]);
    setSelectedRunVersion(null);
  }, [mode]);

  const loadRun = useCallback(
    async (runId: string) => {
      if (session === null) {
        return;
      }

      try {
        const nextRun = await client.getRun(session, runId);
        setRun(nextRun);
        setRunError(null);

        try {
          const pinned = await client.getWorkflow(
            session,
            nextRun.definitionKey,
            nextRun.definitionVersion,
          );
          setRunDefinition({
            definitionKey: pinned.definitionKey,
            version: pinned.version,
            execution: pinned.execution,
            canvas: pinned.canvas,
          });
        } catch {
          setRunDefinition(null);
        }

        try {
          const events = await client.getAudit(session, runId);
          setAudit(events);
          setAuditError(null);
        } catch (error) {
          setAudit([]);
          setAuditError(toApiError(error).message);
        }
      } catch (error) {
        const apiError = toApiError(error);
        setRun(null);
        setRunDefinition(null);
        setAudit([]);
        setRunError(apiError);
        setAuditError(apiError.message);
      }
    },
    [client, session],
  );

  const refreshRuns = useCallback(async () => {
    if (session === null) {
      return;
    }
    try {
      const list = await client.listRuns(session);
      setRuns(list);
    } catch (error) {
      pushToast("error", "Run list failed", toApiError(error).message);
    }
  }, [client, session, pushToast]);

  // Re-evaluate run visibility whenever the persona/tenant changes. This is
  // what surfaces Tenant B's empty run list and 404 RLS response.
  useEffect(() => {
    if (session === null) {
      return;
    }

    void refreshRuns();
    if (lastRunId === null) {
      setRun(null);
      setAudit([]);
      setRunError(null);
      setAuditError(null);
      return;
    }

    void loadRun(lastRunId);
    // lastRunId is intentionally read at persona-change time; explicit run
    // selection is handled by onLoadRun/refresh handlers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, session, refreshRuns, loadRun]);

  const handleModeChange = useCallback(
    async (nextMode: ClientMode) => {
      setMode(nextMode);
      setRun(null);
      setRunDefinition(null);
      setRuns([]);
      setWorkflowVersions([]);
      setSelectedRunVersion(null);
      setAudit([]);
      setRunError(null);
      setAuditError(null);
      setLastRunId(null);
      setLastSubmissionId(null);

      if (nextMode === "offline") {
        setHealth("unknown");
        pushToast(
          "info",
          "Offline Demo active",
          "All Meridian contracts now run in-browser. No Docker, Postgres or RabbitMQ required.",
        );
        return;
      }

      setHealth("checking");
      const liveClient = createMeridianClient("live");
      try {
        await liveClient.health();
        setHealth("ok");
        pushToast(
          "success",
          "Live API connected",
          "GET /health returned { status: \"ok\" } from Meridian.Host.AllInOne.",
        );
      } catch (error) {
        const apiError = toApiError(error);
        setHealth("error");
        pushToast(
          "error",
          "Live API backend is not reachable",
          `${apiError.message} Start docker compose and Meridian.Host.AllInOne, or switch back to Offline Demo.`,
        );
      }
    },
    [pushToast],
  );

  const handleStartRun = useCallback(
    async (requestedVersion?: number) => {
      if (session === null) {
        return;
      }

      const version =
        requestedVersion ??
        selectedRunVersion ??
        latestPublishedVersion ??
        undefined;

      setBusy(true);
      try {
        const summary = await client.createRun(session, {
          definitionKey: "vendor-onboarding",
          version,
          input: {
            source: "meridian-studio",
            requestedBy: session.subject,
          },
        });
        setLastRunId(summary.runId);
        setLastSubmissionId(null);
        setRunError(null);
        await loadRun(summary.runId);
        await refreshRuns();
        pushToast(
          "success",
          "Workflow run started",
          `Run ${shortId(summary.runId, 12)} on vendor-onboarding@v${
            summary.definitionVersion
          } is ${summary.status} at ${summary.currentNodeId ?? "—"}.`,
        );
      } catch (error) {
        pushToast(
          "error",
          "Could not start run",
          toApiError(error).message,
        );
      } finally {
        setBusy(false);
      }
    },
    [
      client,
      latestPublishedVersion,
      loadRun,
      pushToast,
      refreshRuns,
      selectedRunVersion,
      session,
    ],
  );

  const handleRefreshRun = useCallback(async () => {
    if (lastRunId !== null) {
      await loadRun(lastRunId);
    }
    await refreshRuns();
  }, [lastRunId, loadRun, refreshRuns]);

  const handleLoadRun = useCallback(
    (runId: string) => {
      setLastRunId(runId);
      setRunError(null);
      void loadRun(runId);
    },
    [loadRun],
  );

  const handleSubmitTask = useCallback(
    async (nodeId: string, payload: unknown): Promise<SubmissionResult> => {
      if (session === null || lastRunId === null) {
        throw new MeridianApiError(
          0,
          "No active session or run is available.",
          null,
        );
      }

      const result = await client.submitTask(
        session,
        lastRunId,
        nodeId,
        payload,
      );
      setLastSubmissionId(result.submissionId);

      try {
        await loadRun(lastRunId);
        await refreshRuns();
      } catch (error) {
        pushToast(
          "info",
          "Submitted, but refresh failed",
          toApiError(error).message,
        );
      }

      return result;
    },
    [client, lastRunId, loadRun, pushToast, refreshRuns, session],
  );

  const handleSaveDraft = useCallback(
    async (draft: WorkflowDefinitionDocument) => {
      if (session === null) {
        return;
      }

      try {
        const saved = await client.saveWorkflow(session, draft);
        setWorkingDefinition({
          definitionKey: saved.definitionKey,
          version: saved.version,
          execution: saved.execution,
          canvas: saved.canvas,
        });
        pushToast(
          "success",
          "Draft saved",
          `${saved.definitionKey} v${saved.version} was stored with status Draft.`,
        );
        await refreshVersions();
      } catch (error) {
        pushToast(
          "error",
          "Save failed",
          toApiError(error).message,
        );
      }
    },
    [client, pushToast, refreshVersions, session],
  );

  const handleSaveForm = useCallback(
    async (
      form: DualSchemaFormDefinition,
    ): Promise<FormVersionPayload | null> => {
      if (session === null) {
        return null;
      }

      try {
        const saved = await client.saveForm(session, form);
        setForms((current) => {
          const next = { ...current };
          next[`${saved.formKey}@${saved.version}`] = saved;
          const latest = next[saved.formKey];
          if (latest === undefined || saved.version >= latest.version) {
            next[saved.formKey] = saved;
          }
          return next;
        });
        pushToast(
          "success",
          "Form saved",
          `${saved.formKey}@v${saved.version} is now available in the Visual DAG Designer palette and node inspector.`,
        );
        return saved;
      } catch (error) {
        pushToast(
          "error",
          "Form save failed",
          toApiError(error).message,
        );
        return null;
      }
    },
    [client, pushToast, session],
  );

  const handlePublishAndRun = useCallback(
    async (
      draft: WorkflowDefinitionDocument,
    ): Promise<WorkflowVersionPayload | null> => {
      if (session === null) {
        return null;
      }

      try {
        const saved = await client.saveWorkflow(session, draft);
        const published = await client.publishWorkflow(
          session,
          saved.definitionKey,
          saved.version,
        );
        const nextDefinition: WorkflowDefinitionDocument = {
          definitionKey: published.definitionKey,
          version: published.version,
          execution: published.execution,
          canvas: published.canvas,
        };
        setWorkingDefinition(nextDefinition);
        await refreshVersions();
        setSelectedRunVersion(published.version);

        const summary = await client.createRun(session, {
          definitionKey: published.definitionKey,
          version: published.version,
          input: {
            source: "meridian-blueprint-publish",
            requestedBy: session.subject,
          },
        });
        setLastRunId(summary.runId);
        setLastSubmissionId(null);
        setRunError(null);
        await loadRun(summary.runId);
        await refreshRuns();
        setActiveTab("runner");
        pushToast(
          "success",
          "Published & run started",
          `${published.definitionKey} v${published.version} is published; run ${shortId(
            summary.runId,
            12,
          )} is ${summary.status}.`,
        );
        return published;
      } catch (error) {
        pushToast(
          "error",
          "Publish & Run failed",
          toApiError(error).message,
        );
        return null;
      }
    },
    [
      client,
      loadRun,
      pushToast,
      refreshRuns,
      refreshVersions,
      session,
    ],
  );

  return (
    <div className="app-shell">
      <TopStudioHeader
        mode={mode}
        onModeChange={(nextMode) => void handleModeChange(nextMode)}
        personas={PERSONAS}
        persona={persona}
        onPersonaChange={setPersonaName}
        session={session}
        health={health}
        onNotify={notify}
      />

      <div className="run-status-strip">
        <div className="status-strip-main">
          <span className="status-strip-label">Persistent run status</span>
          {run === null ? (
            <span className="status-strip-empty">
              No active run in this session
            </span>
          ) : (
            <>
              <StatusBadge status={run.status} compact />
              <code>{shortId(run.runId, 12)}</code>
              <span className="status-strip-node">
                current: <code>{run.currentNodeId ?? "—"}</code>
              </span>
              <span className="status-strip-trace">
                traceparent{" "}
                <code>{shortId(run.traceParent, 20)}</code>
              </span>
            </>
          )}
        </div>
        <div className="status-strip-actions">
          {lastSubmissionId !== null && (
            <span>
              submission <code>{shortId(lastSubmissionId, 10)}</code>
            </span>
          )}
          <button
            type="button"
            className="secondary-button small"
            onClick={() => setActiveTab("runner")}
          >
            Open Runner
          </button>
        </div>
      </div>

      <nav className="workspace-tabs" aria-label="Workspace">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              className={classNames(
                "workspace-tab",
                activeTab === tab.id && "active",
              )}
              onClick={() => setActiveTab(tab.id)}
            >
              <Icon size={16} />
              {tab.label}
            </button>
          );
        })}
      </nav>

      <main className="workspace-main">
        {session === null ? (
          <div className="panel session-loading">
            <div className="empty-state">
              <Play size={22} />
              <div>
                <strong>
                  {mode === "live"
                    ? "Connecting to Live API…"
                    : "Preparing offline engine…"}
                </strong>
                <p>
                  {mode === "live"
                    ? "Requesting a dev token from POST /dev/token. Check the Live API health indicator above."
                    : "Minting an in-browser persona token and seeding the vendor-onboarding sample."}
                </p>
              </div>
            </div>
          </div>
        ) : (
          <>
            {activeTab === "designer" &&
              (effectiveDefinition !== null &&
              baselineDefinition !== null ? (
                <WorkflowDesigner
                  definition={effectiveDefinition}
                  baseline={baselineDefinition}
                  activities={activities}
                  forms={formCatalog}
                  run={run}
                  onDefinitionChange={setWorkingDefinition}
                  onSaveDraft={handleSaveDraft}
                  onPublishAndRun={handlePublishAndRun}
                  onNotify={notify}
                />
              ) : (
                <div className="panel">
                  <div className="empty-state">
                    <Network size={22} />
                    <div>
                      <strong>Loading workflow definition…</strong>
                      <p>
                        Fetching vendor-onboarding@v1 from the{" "}
                        {mode === "offline"
                          ? "in-browser engine"
                          : "Meridian API"}
                        .
                      </p>
                    </div>
                  </div>
                </div>
              ))}

            {activeTab === "forms" && (
              <FormBuilder
                forms={formCatalog}
                actor={session}
                onSaveForm={handleSaveForm}
                onNavigateDesigner={() => setActiveTab("designer")}
              />
            )}

            {activeTab === "runner" && (
              <RunnerPanel
                session={session}
                definition={runDefinition ?? effectiveDefinition}
                forms={forms}
                run={run}
                runs={runs}
                publishedVersions={publishedVersions}
                selectedRunVersion={selectedRunVersion}
                onVersionChange={setSelectedRunVersion}
                runError={runError}
                busy={busy}
                lastSubmissionId={lastSubmissionId}
                onStartRun={handleStartRun}
                onRefreshRun={handleRefreshRun}
                onLoadRun={handleLoadRun}
                onSubmitTask={handleSubmitTask}
                onSwitchPersona={setPersonaName}
                onOpenRbac={() => setActiveTab("rbac")}
              />
            )}

            {activeTab === "rbac" && (
              <RbacInspector
                client={client}
                session={session}
                lastSubmissionId={lastSubmissionId}
                onNotify={notify}
              />
            )}

            {activeTab === "audit" && (
              <AuditTimeline
                run={run}
                events={audit}
                error={auditError}
                loading={auditLoading}
                onRefresh={async () => {
                  if (lastRunId === null) {
                    return;
                  }
                  setAuditLoading(true);
                  try {
                    await loadRun(lastRunId);
                  } finally {
                    setAuditLoading(false);
                  }
                }}
                onNotify={notify}
              />
            )}
          </>
        )}
      </main>

      <footer className="studio-footer">
        <span>
          Meridian Demo · Offline contracts mirror{" "}
          <code>Meridian.Host.AllInOne</code>
        </span>
        <span>
          React 19 · TypeScript · Vite · @xyflow/react v12 · MIT
        </span>
      </footer>

      {toast !== null && (
        <div
          className={classNames("toast", `toast-${toast.kind}`)}
          role="status"
        >
          <div>
            <strong>{toast.title}</strong>
            <p>{toast.message}</p>
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={() => setToast(null)}
            aria-label="Dismiss notification"
          >
            <X size={15} />
          </button>
        </div>
      )}
    </div>
  );
}