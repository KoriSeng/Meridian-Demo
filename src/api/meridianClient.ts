import type {
  ActivityDescriptor,
  DualSchemaFormDefinition,
  WorkflowDefinitionDocument,
} from "../meridian/contracts";
import { createOfflineClient, OFFLINE_FORMS } from "./offlineEngine";
import type {
  AuthSession,
  ClientMode,
  CreateRunRequest,
  FormVersionPayload,
  HealthStatus,
  MeridianClient,
  ProblemDetails,
  RunDetail,
  RunSummary,
  SubmissionRecord,
  SubmissionResult,
  WorkflowVersionPayload,
  AuditEvent,
} from "./types";
import { MeridianApiError } from "./types";

const configuredBaseUrl = import.meta.env.VITE_MERIDIAN_API_URL?.trim();
const apiBaseUrl =
  configuredBaseUrl !== undefined && configuredBaseUrl.length > 0
    ? configuredBaseUrl.replace(/\/$/, "")
    : "";

function isProblemDetails(value: unknown): value is ProblemDetails {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    ("title" in value || "detail" in value || "status" in value)
  );
}

interface RequestOptions {
  method?: "GET" | "POST";
  token?: string;
  body?: unknown;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = {
    Accept: "application/json",
  };

  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  if (options.token !== undefined) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  let response: Response;
  try {
    response = await fetch(`${apiBaseUrl}${path}`, {
      method: options.method ?? "GET",
      headers,
      body:
        options.body === undefined
          ? undefined
          : JSON.stringify(options.body),
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Network request failed.";
    throw new MeridianApiError(
      0,
      `Unable to reach Meridian at ${apiBaseUrl || "the Vite proxy"}: ${message}`,
      null,
    );
  }

  const text = await response.text();
  let parsed: unknown = null;
  if (text.length > 0) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }

  if (!response.ok) {
    const problem = isProblemDetails(parsed) ? parsed : null;
    const message =
      problem?.detail ??
      problem?.title ??
      `Meridian request failed with HTTP ${response.status}.`;
    throw new MeridianApiError(response.status, message, problem);
  }

  return parsed as T;
}

interface DevTokenResponse {
  access_token: string;
  tenantId: string;
  subject: string;
  roles: string[];
  displayName: string;
}

interface KnownRun {
  tenantId: string;
  summary: RunSummary;
}

function isFormVersionPayload(value: unknown): value is FormVersionPayload {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  if (!("formKey" in value) || !("version" in value)) {
    return false;
  }
  return (
    typeof value.formKey === "string" &&
    typeof value.version === "number"
  );
}

/**
 * Live HTTP implementation targeting Meridian.Host.AllInOne. In development
 * requests are relative and flow through the Vite proxy; setting
 * VITE_MERIDIAN_API_URL switches to an absolute base URL.
 */
export class LiveMeridianClient implements MeridianClient {
  readonly mode = "live" as const;
  private readonly knownRuns = new Map<string, KnownRun>();
  private readonly knownWorkflows = new Map<
    string,
    WorkflowVersionPayload
  >();
  private readonly knownForms = new Map<string, FormVersionPayload>();

  async health(): Promise<HealthStatus> {
    return request<HealthStatus>("/health");
  }

  async requestToken(persona: string): Promise<AuthSession> {
    const token = await request<DevTokenResponse>("/dev/token", {
      method: "POST",
      body: { persona },
    });

    return {
      accessToken: token.access_token,
      tenantId: token.tenantId,
      subject: token.subject,
      roles: token.roles,
      displayName: token.displayName,
      persona,
    };
  }

  async getActivities(actor: AuthSession): Promise<ActivityDescriptor[]> {
    return request<ActivityDescriptor[]>("/api/v1/activities", {
      token: actor.accessToken,
    });
  }

  async listForms(actor: AuthSession): Promise<FormVersionPayload[]> {
    try {
      const remote = await request<unknown>("/api/v1/forms", {
        token: actor.accessToken,
      });
      if (Array.isArray(remote)) {
        const forms = remote.filter(isFormVersionPayload);
        for (const form of forms) {
          this.rememberForm(form);
        }
        return this.sortForms(forms);
      }
    } catch {
      // Older Meridian hosts do not expose GET /api/v1/forms yet. Fall through
      // to the seeded forms plus anything saved during this session.
    }

    const forms = new Map<string, FormVersionPayload>();
    for (const seed of OFFLINE_FORMS) {
      try {
        const form = await this.getForm(actor, seed.formKey, seed.version);
        this.rememberForm(form);
        forms.set(`${form.formKey}@${form.version}`, form);
      } catch {
        const fallback: FormVersionPayload = {
          formKey: seed.formKey,
          version: seed.version,
          jsonSchema: structuredClone(seed.jsonSchema),
          uiSchema: structuredClone(seed.uiSchema),
          createdBy: "system:seeder",
          createdAt: new Date(0).toISOString(),
        };
        this.rememberForm(fallback);
        forms.set(`${fallback.formKey}@${fallback.version}`, fallback);
      }
    }

    for (const form of this.knownForms.values()) {
      forms.set(`${form.formKey}@${form.version}`, form);
    }

    return this.sortForms(Array.from(forms.values()));
  }

  async listWorkflowVersions(
    actor: AuthSession,
    key: string,
  ): Promise<WorkflowVersionPayload[]> {
    try {
      const versions = await request<WorkflowVersionPayload[]>(
        `/api/v1/workflows/${encodeURIComponent(key)}/versions`,
        { token: actor.accessToken },
      );
      for (const version of versions) {
        this.rememberWorkflow(version);
      }
      return [...versions].sort(
        (left, right) => left.version - right.version,
      );
    } catch {
      let versions = Array.from(this.knownWorkflows.values())
        .filter((workflow) => workflow.definitionKey === key)
        .sort((left, right) => left.version - right.version);

      if (versions.length === 0) {
        try {
          versions = [await this.getWorkflow(actor, key, 1)];
        } catch {
          return [];
        }
      }
      return versions.map((workflow) => structuredClone(workflow));
    }
  }

  async getWorkflow(
    actor: AuthSession,
    key: string,
    version: number,
  ): Promise<WorkflowVersionPayload> {
    const workflow = await request<WorkflowVersionPayload>(
      `/api/v1/workflows/${encodeURIComponent(key)}/versions/${version}`,
      { token: actor.accessToken },
    );
    this.rememberWorkflow(workflow);
    return workflow;
  }

  async saveWorkflow(
    actor: AuthSession,
    document: WorkflowDefinitionDocument,
  ): Promise<WorkflowVersionPayload> {
    let candidate: WorkflowDefinitionDocument =
      structuredClone(document);

    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        const saved = await request<WorkflowVersionPayload>(
          "/api/v1/workflows",
          {
            method: "POST",
            token: actor.accessToken,
            body: candidate,
          },
        );
        this.rememberWorkflow(saved);
        return saved;
      } catch (error) {
        if (
          error instanceof MeridianApiError &&
          error.status === 409
        ) {
          candidate = {
            ...candidate,
            version: candidate.version + 1,
          };
          continue;
        }
        throw error;
      }
    }

    throw new MeridianApiError(
      409,
      `Unable to allocate a draft version for '${document.definitionKey}'.`,
      null,
    );
  }

  async publishWorkflow(
    actor: AuthSession,
    key: string,
    version: number,
  ): Promise<WorkflowVersionPayload> {
    const published = await request<WorkflowVersionPayload>(
      `/api/v1/workflows/${encodeURIComponent(
        key,
      )}/versions/${version}/publish`,
      { method: "POST", token: actor.accessToken },
    );
    this.rememberWorkflow(published);
    return published;
  }

  async getForm(
    actor: AuthSession,
    key: string,
    version: number,
  ): Promise<FormVersionPayload> {
    const form = await request<FormVersionPayload>(
      `/api/v1/forms/${encodeURIComponent(key)}/versions/${version}`,
      { token: actor.accessToken },
    );
    this.rememberForm(form);
    return form;
  }

  async saveForm(
    actor: AuthSession,
    form: DualSchemaFormDefinition,
  ): Promise<FormVersionPayload> {
    const saved = await request<FormVersionPayload>("/api/v1/forms", {
      method: "POST",
      token: actor.accessToken,
      body: {
        formKey: form.formKey,
        version: form.version,
        jsonSchema: form.jsonSchema,
        uiSchema: form.uiSchema,
      },
    });
    this.rememberForm(saved);
    return saved;
  }

  async createRun(
    actor: AuthSession,
    runRequest: CreateRunRequest,
  ): Promise<RunSummary> {
    const summary = await request<RunSummary>("/api/v1/runs", {
      method: "POST",
      token: actor.accessToken,
      body: {
        definitionKey: runRequest.definitionKey,
        version: runRequest.version ?? null,
        input: runRequest.input ?? {},
      },
    });

    this.rememberRun(actor.tenantId, summary);
    return summary;
  }

  async listRuns(actor: AuthSession): Promise<RunSummary[]> {
    return Array.from(this.knownRuns.values())
      .filter((known) => known.tenantId === actor.tenantId)
      .map((known) => known.summary)
      .sort((left, right) => right.runId.localeCompare(left.runId));
  }

  async getRun(actor: AuthSession, runId: string): Promise<RunDetail> {
    const run = await request<RunDetail>(
      `/api/v1/runs/${encodeURIComponent(runId)}`,
      { token: actor.accessToken },
    );

    this.rememberRun(actor.tenantId, {
      runId: run.runId,
      status: run.status,
      currentNodeId: run.currentNodeId,
      definitionKey: run.definitionKey,
      definitionVersion: run.definitionVersion,
      traceParent: run.traceParent,
    });
    return run;
  }

  async submitTask(
    actor: AuthSession,
    runId: string,
    nodeId: string,
    payload: unknown,
  ): Promise<SubmissionResult> {
    const result = await request<SubmissionResult>(
      `/api/v1/runs/${encodeURIComponent(
        runId,
      )}/tasks/${encodeURIComponent(nodeId)}/submit`,
      {
        method: "POST",
        token: actor.accessToken,
        body: payload,
      },
    );

    this.rememberRun(actor.tenantId, {
      runId: result.runId,
      status: result.status,
      currentNodeId: result.currentNodeId,
      definitionKey:
        this.knownRuns.get(result.runId)?.summary.definitionKey ?? "",
      definitionVersion:
        this.knownRuns.get(result.runId)?.summary.definitionVersion ?? 0,
      traceParent:
        this.knownRuns.get(result.runId)?.summary.traceParent ?? null,
    });
    return result;
  }

  async getSubmission(
    actor: AuthSession,
    submissionId: string,
  ): Promise<SubmissionRecord> {
    return request<SubmissionRecord>(
      `/api/v1/submissions/${encodeURIComponent(submissionId)}`,
      { token: actor.accessToken },
    );
  }

  async getAudit(
    actor: AuthSession,
    runId: string,
  ): Promise<AuditEvent[]> {
    return request<AuditEvent[]>(
      `/api/v1/runs/${encodeURIComponent(runId)}/audit`,
      { token: actor.accessToken },
    );
  }

  private rememberWorkflow(workflow: WorkflowVersionPayload): void {
    this.knownWorkflows.set(
      `${workflow.definitionKey}@${workflow.version}`,
      structuredClone(workflow),
    );
  }

  private rememberForm(form: FormVersionPayload): void {
    this.knownForms.set(
      `${form.formKey}@${form.version}`,
      structuredClone(form),
    );
  }

  private sortForms(forms: FormVersionPayload[]): FormVersionPayload[] {
    return [...forms].sort(
      (left, right) =>
        left.formKey.localeCompare(right.formKey) ||
        left.version - right.version,
    );
  }

  private rememberRun(tenantId: string, summary: RunSummary): void {
    const existing = this.knownRuns.get(summary.runId);
    const merged =
      existing === undefined
        ? summary
        : {
            ...existing.summary,
            ...summary,
            definitionKey:
              summary.definitionKey.length > 0
                ? summary.definitionKey
                : existing.summary.definitionKey,
            definitionVersion:
              summary.definitionVersion > 0
                ? summary.definitionVersion
                : existing.summary.definitionVersion,
            traceParent:
              summary.traceParent ?? existing.summary.traceParent,
          };

    this.knownRuns.set(summary.runId, {
      tenantId,
      summary: merged,
    });
  }
}

export function createMeridianClient(mode: ClientMode): MeridianClient {
  return mode === "offline" ? createOfflineClient() : new LiveMeridianClient();
}

export { OfflineMeridianClient, OfflineStore, offlineStore } from "./offlineEngine";
export { MeridianApiError } from "./types";
export type {
  ActivityDescriptorPayload,
  AuditEvent,
  AuthSession,
  ClientMode,
  CreateRunRequest,
  FormVersionPayload,
  HealthStatus,
  MeridianClient,
  ProblemDetails,
  RunDetail,
  RunSummary,
  StepDetail,
  SubmissionRecord,
  SubmissionResult,
  WorkflowVersionPayload,
} from "./types";