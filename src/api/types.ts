import type {
  ActivityDescriptor,
  DualSchemaFormDefinition,
  JsonSchema,
  UiSchema,
  WorkflowCanvas,
  WorkflowDefinitionDocument,
  WorkflowExecutionGraph,
} from "../meridian/contracts";

export type ClientMode = "offline" | "live";

export interface AuthSession {
  accessToken: string;
  tenantId: string;
  subject: string;
  roles: string[];
  displayName: string;
  persona: string;
}

export interface PersonaDescriptor {
  name: string;
  tenantId: string;
  subject: string;
  roles: string[];
  displayName: string;
  description: string;
}

export const TENANT_A_ID = "11111111-1111-1111-1111-111111111111";
export const TENANT_B_ID = "22222222-2222-2222-2222-222222222222";

export const PERSONAS: readonly PersonaDescriptor[] = [
  {
    name: "tenant-a:submitter",
    tenantId: TENANT_A_ID,
    subject: "user-a-submitter",
    roles: ["procurement.analyst"],
    displayName: "Tenant A Submitter",
    description:
      "Starts vendor runs and submits intake forms. Cannot read taxId or write risk-only notes.",
  },
  {
    name: "tenant-a:approver",
    tenantId: TENANT_A_ID,
    subject: "user-a-approver",
    roles: ["risk.officer", "procurement.analyst"],
    displayName: "Tenant A Approver",
    description:
      "Risk officer for Tenant A. Satisfies exec_approval assigneeRoles and reads protected fields.",
  },
  {
    name: "tenant-b:admin",
    tenantId: TENANT_B_ID,
    subject: "user-b-admin",
    roles: ["tenant.admin"],
    displayName: "Tenant B Admin",
    description:
      "Administrator of an isolated tenant. PostgreSQL RLS hides Tenant A runs and submissions.",
  },
] as const;

export function findPersona(name: string): PersonaDescriptor | undefined {
  return PERSONAS.find(
    (persona) => persona.name.toLowerCase() === name.toLowerCase(),
  );
}

export interface HealthStatus {
  status: string;
}

export interface ProblemDetails {
  type?: string;
  title?: string;
  status?: number;
  detail?: string;
  errors?: Record<string, string[]>;
  [key: string]: unknown;
}

export class MeridianApiError extends Error {
  readonly status: number;
  readonly problem: ProblemDetails | null;

  constructor(status: number, message: string, problem: ProblemDetails | null) {
    super(message);
    this.name = "MeridianApiError";
    this.status = status;
    this.problem = problem;
  }
}

export interface WorkflowVersionPayload {
  definitionKey: string;
  version: number;
  status: string;
  createdBy?: string;
  createdAt?: string;
  publishedAt?: string | null;
  execution: WorkflowExecutionGraph;
  canvas: WorkflowCanvas;
}

export interface FormVersionPayload extends DualSchemaFormDefinition {
  createdBy?: string;
  createdAt?: string;
}

export interface ActivityDescriptorPayload extends ActivityDescriptor {}

export interface CreateRunRequest {
  definitionKey: string;
  version?: number;
  input?: unknown;
}

export interface RunSummary {
  runId: string;
  status: string;
  currentNodeId: string | null;
  definitionKey: string;
  definitionVersion: number;
  traceParent: string | null;
}

export interface StepDetail {
  stepId: string;
  nodeId: string;
  nodeType: string;
  status: string;
  attempt: number;
  idempotencyKey: string;
  input: unknown;
  output: unknown;
  errorMessage: string | null;
  nextRetryAt?: string | null;
  assignedRoles: string[];
  formKey: string | null;
  formVersion: number | null;
  startedAt: string | null;
  completedAt: string | null;
}

export interface RunDetail {
  runId: string;
  tenantId: string;
  definitionKey: string;
  definitionVersion: number;
  status: string;
  currentNodeId: string | null;
  input: unknown;
  traceParent: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  rowVersion: number;
  steps: StepDetail[];
}

export interface SubmissionResult {
  submissionId: string;
  runId: string;
  status: string;
  currentNodeId: string | null;
  strippedPaths: string[];
}

export interface SubmissionRecord {
  id: string;
  formKey: string;
  formVersion: number;
  runId: string;
  stepId: string;
  submittedBy: string;
  submittedRoles: string[];
  createdAt: string;
  data: Record<string, unknown>;
}

export interface AuditEvent {
  id: string;
  runId: string;
  eventType: string;
  actorSubject: string;
  actorRoles: string[];
  traceParent: string | null;
  payload: unknown;
  createdAt: string;
}

export interface JsonSchemaObject extends JsonSchema {
  $schema?: string;
  type?: string;
  properties?: Record<string, JsonSchemaObject>;
  required?: string[];
  additionalProperties?: boolean;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  pattern?: string;
  enum?: string[];
  "x-read-roles"?: string[];
  "x-write-roles"?: string[];
  "x-redact-mode"?: "sentinel" | "omit";
}

export interface UiSchemaElement {
  type?: string;
  scope?: string;
  label?: string;
  options?: Record<string, unknown>;
  elements?: UiSchemaElement[];
  [key: string]: unknown;
}

export interface UiSchemaDocument extends UiSchema {
  type?: string;
  elements?: UiSchemaElement[];
}

/**
 * Common transport contract implemented by the in-browser offline engine and
 * the live Meridian.Host.AllInOne HTTP client.
 */
export interface MeridianClient {
  readonly mode: ClientMode;
  health(): Promise<HealthStatus>;
  requestToken(persona: string): Promise<AuthSession>;
  getActivities(actor: AuthSession): Promise<ActivityDescriptor[]>;
  listForms(actor: AuthSession): Promise<FormVersionPayload[]>;
  listWorkflowVersions(
    actor: AuthSession,
    key: string,
  ): Promise<WorkflowVersionPayload[]>;
  getWorkflow(
    actor: AuthSession,
    key: string,
    version: number,
  ): Promise<WorkflowVersionPayload>;
  saveWorkflow(
    actor: AuthSession,
    document: WorkflowDefinitionDocument,
  ): Promise<WorkflowVersionPayload>;
  publishWorkflow(
    actor: AuthSession,
    key: string,
    version: number,
  ): Promise<WorkflowVersionPayload>;
  getForm(
    actor: AuthSession,
    key: string,
    version: number,
  ): Promise<FormVersionPayload>;
  saveForm(
    actor: AuthSession,
    form: DualSchemaFormDefinition,
  ): Promise<FormVersionPayload>;
  createRun(
    actor: AuthSession,
    request: CreateRunRequest,
  ): Promise<RunSummary>;
  listRuns(actor: AuthSession): Promise<RunSummary[]>;
  getRun(actor: AuthSession, runId: string): Promise<RunDetail>;
  submitTask(
    actor: AuthSession,
    runId: string,
    nodeId: string,
    payload: unknown,
  ): Promise<SubmissionResult>;
  getSubmission(
    actor: AuthSession,
    submissionId: string,
  ): Promise<SubmissionRecord>;
  getAudit(actor: AuthSession, runId: string): Promise<AuditEvent[]>;
}