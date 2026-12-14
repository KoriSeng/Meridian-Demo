import type {
  ActivityDescriptor,
  CanvasNode,
  DualSchemaFormDefinition,
  JsonSchema,
  UiSchema,
  WorkflowDefinitionDocument,
} from "../meridian/contracts";
import type {
  AuditEvent,
  AuthSession,
  CreateRunRequest,
  FormVersionPayload,
  HealthStatus,
  JsonSchemaObject,
  MeridianClient,
  ProblemDetails,
  RunDetail,
  RunSummary,
  SubmissionRecord,
  SubmissionResult,
  WorkflowVersionPayload,
} from "./types";
import { MeridianApiError, findPersona } from "./types";

/**
 * In-browser implementation of Meridian's contracts. It mirrors the seeded
 * `Meridian.Host.AllInOne` sample: dual-schema forms, sanitize-before-validate
 * writes, RBAC redaction on read, Jint-style edge conditions and tenant-scoped
 * (RLS-like) storage.
 */

const VENDOR_PROFILE_SCHEMA: JsonSchema = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  type: "object",
  properties: {
    companyName: { type: "string", minLength: 1 },
    countryCode: { type: "string", minLength: 2, maxLength: 2 },
    taxId: {
      type: "string",
      "x-read-roles": ["risk.officer", "tenant.admin"],
    },
    internalRiskNotes: {
      type: "string",
      "x-write-roles": ["risk.officer"],
      "x-read-roles": ["risk.officer"],
    },
  },
  required: ["companyName", "countryCode", "taxId"],
  additionalProperties: false,
};

const VENDOR_PROFILE_UI_SCHEMA: UiSchema = {
  type: "VerticalLayout",
  elements: [
    { type: "Control", scope: "#/properties/companyName" },
    { type: "Control", scope: "#/properties/countryCode" },
    { type: "Control", scope: "#/properties/taxId" },
    { type: "Control", scope: "#/properties/internalRiskNotes" },
  ],
};

const RISK_SIGNOFF_SCHEMA: JsonSchema = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  type: "object",
  properties: {
    decision: { type: "string", enum: ["approve", "reject"] },
    comments: { type: "string" },
  },
  required: ["decision"],
  additionalProperties: false,
};

const RISK_SIGNOFF_UI_SCHEMA: UiSchema = {
  type: "VerticalLayout",
  elements: [
    { type: "Control", scope: "#/properties/decision" },
    { type: "Control", scope: "#/properties/comments" },
  ],
};

const COMPLIANCE_REVIEW_SCHEMA: JsonSchema = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  type: "object",
  properties: {
    reviewerDecision: {
      type: "string",
      enum: ["clear", "escalate", "reject"],
    },
    evidenceUrl: { type: "string" },
    internalAuditNote: {
      type: "string",
      "x-write-roles": ["risk.officer"],
      "x-read-roles": ["risk.officer"],
    },
  },
  required: ["reviewerDecision"],
  additionalProperties: false,
};

const COMPLIANCE_REVIEW_UI_SCHEMA: UiSchema = {
  type: "VerticalLayout",
  elements: [
    { type: "Control", scope: "#/properties/reviewerDecision" },
    { type: "Control", scope: "#/properties/evidenceUrl" },
    { type: "Control", scope: "#/properties/internalAuditNote" },
  ],
};

export const VENDOR_ONBOARDING_DEFINITION: WorkflowDefinitionDocument = {
  definitionKey: "vendor-onboarding",
  version: 1,
  execution: {
    entryNodeId: "intake_form",
    nodes: {
      intake_form: {
        type: "human.form",
        formKey: "vendor-profile",
        formVersion: 1,
        assigneeRoles: ["procurement.analyst"],
      },
      sanctions_check: {
        type: "activity",
        activityKey: "compliance.sanctions-screen",
        inputMap: {
          legalName: "steps.intake_form.output.companyName",
          countryCode: "steps.intake_form.output.countryCode",
        },
        retry: { maxAttempts: 3, backoffSeconds: 15 },
      },
      exec_approval: {
        type: "human.form",
        formKey: "risk-signoff",
        formVersion: 1,
        assigneeRoles: ["risk.officer"],
      },
    },
    edges: [
      { from: "intake_form", to: "sanctions_check" },
      {
        from: "sanctions_check",
        to: "exec_approval",
        when: "steps.sanctions_check.output.riskScore >= 70",
      },
    ],
  },
  canvas: {
    viewport: { x: 0, y: 0, zoom: 1 },
    nodes: {
      intake_form: { position: { x: 80, y: 120 } },
      sanctions_check: { position: { x: 390, y: 120 } },
      exec_approval: { position: { x: 720, y: 120 } },
    },
  },
};

export const SANCTIONS_ACTIVITY: ActivityDescriptor = {
  key: "compliance.sanctions-screen",
  displayName: "Sanctions Screening",
  category: "Compliance",
  inputSchema: {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    properties: {
      legalName: { type: "string" },
      countryCode: { type: "string" },
    },
    required: ["legalName", "countryCode"],
    additionalProperties: false,
  },
  outputSchema: {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    properties: {
      riskScore: { type: "integer" },
      providerRef: { type: "string" },
    },
    required: ["riskScore", "providerRef"],
    additionalProperties: false,
  },
};

export const KYB_VERIFY_ACTIVITY: ActivityDescriptor = {
  key: "compliance.kyb-verify",
  displayName: "KYB Verification",
  category: "Compliance",
  inputSchema: {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    properties: {
      companyName: { type: "string" },
      taxId: { type: "string" },
    },
    required: ["companyName", "taxId"],
    additionalProperties: false,
  },
  outputSchema: {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    properties: {
      verified: { type: "boolean" },
      tier: { type: "string" },
      registryId: { type: "string" },
    },
    required: ["verified", "tier", "registryId"],
    additionalProperties: false,
  },
};

export const NOTIFY_WEBHOOK_ACTIVITY: ActivityDescriptor = {
  key: "notify.webhook",
  displayName: "Notify Webhook",
  category: "Notifications",
  inputSchema: {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    properties: {
      channel: { type: "string" },
      recipient: { type: "string" },
      message: { type: "string" },
    },
    required: ["channel", "recipient", "message"],
    additionalProperties: false,
  },
  outputSchema: {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    properties: {
      delivered: { type: "boolean" },
      messageId: { type: "string" },
    },
    required: ["delivered", "messageId"],
    additionalProperties: false,
  },
};

export const ERP_PROVISION_ACTIVITY: ActivityDescriptor = {
  key: "erp.provision-vendor",
  displayName: "ERP Provision Vendor",
  category: "ERP",
  inputSchema: {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    properties: {
      legalName: { type: "string" },
      countryCode: { type: "string" },
      approvedBy: { type: "string" },
    },
    required: ["legalName", "countryCode", "approvedBy"],
    additionalProperties: false,
  },
  outputSchema: {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    properties: {
      vendorCode: { type: "string" },
      status: { type: "string" },
    },
    required: ["vendorCode", "status"],
    additionalProperties: false,
  },
};

export const OFFLINE_ACTIVITIES: readonly ActivityDescriptor[] = [
  SANCTIONS_ACTIVITY,
  KYB_VERIFY_ACTIVITY,
  NOTIFY_WEBHOOK_ACTIVITY,
  ERP_PROVISION_ACTIVITY,
];

export const OFFLINE_FORMS: readonly DualSchemaFormDefinition[] = [
  {
    formKey: "vendor-profile",
    version: 1,
    jsonSchema: VENDOR_PROFILE_SCHEMA,
    uiSchema: VENDOR_PROFILE_UI_SCHEMA,
  },
  {
    formKey: "risk-signoff",
    version: 1,
    jsonSchema: RISK_SIGNOFF_SCHEMA,
    uiSchema: RISK_SIGNOFF_UI_SCHEMA,
  },
  {
    formKey: "compliance-review",
    version: 1,
    jsonSchema: COMPLIANCE_REVIEW_SCHEMA,
    uiSchema: COMPLIANCE_REVIEW_UI_SCHEMA,
  },
];

const SEEDED_AT = "2026-01-01T00:00:00.000Z";

interface StoredRun {
  detail: RunDetail;
  definition: WorkflowDefinitionDocument;
  startedBy: AuthSession;
}

interface TenantBucket {
  workflows: Map<string, WorkflowVersionPayload>;
  forms: Map<string, FormVersionPayload>;
  runs: Map<string, StoredRun>;
  submissions: Map<string, SubmissionRecord>;
  audit: Map<string, AuditEvent[]>;
}

function newBucket(): TenantBucket {
  return {
    workflows: new Map(),
    forms: new Map(),
    runs: new Map(),
    submissions: new Map(),
    audit: new Map(),
  };
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function createUuid(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }

  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0"));
  return `${hex.slice(0, 4).join("")}-${hex.slice(4, 6).join("")}-${hex
    .slice(6, 8)
    .join("")}-${hex.slice(8, 10).join("")}-${hex.slice(10, 16).join("")}`;
}

function createTraceParent(): string {
  const traceId = Array.from({ length: 32 }, () =>
    Math.floor(Math.random() * 16).toString(16),
  ).join("");
  const spanId = Array.from({ length: 16 }, () =>
    Math.floor(Math.random() * 16).toString(16),
  ).join("");
  return `00-${traceId}-${spanId}-01`;
}

function encodeBase64Url(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function buildOfflineJwt(session: AuthSession): string {
  const nowSeconds = Math.floor(Date.now() / 1000);
  const header = { alg: "none", typ: "JWT" };
  const payload = {
    iss: "https://meridian-dev.local",
    aud: "meridian-api",
    tenant_id: session.tenantId,
    sub: session.subject,
    name: session.displayName,
    roles: session.roles,
    persona: session.persona,
    jti: createUuid().replace(/-/g, ""),
    iat: nowSeconds,
    nbf: nowSeconds,
    exp: nowSeconds + 8 * 60 * 60,
  };

  return `${encodeBase64Url(JSON.stringify(header))}.${encodeBase64Url(
    JSON.stringify(payload),
  )}.offline-demo-signature`;
}

function appendPointer(pointer: string, token: string): string {
  const escaped = token.replace(/~/g, "~0").replace(/\//g, "~1");
  return `${pointer}/${escaped}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasAnyRole(
  actorRoles: readonly string[],
  requiredRoles: readonly string[],
): boolean {
  return requiredRoles.some((required) =>
    actorRoles.some(
      (role) => role.toLowerCase() === required.toLowerCase(),
    ),
  );
}

function isRoleAllowed(
  schema: JsonSchemaObject,
  extension: "x-read-roles" | "x-write-roles",
  actorRoles: readonly string[],
): boolean {
  const allowedRoles = schema[extension];
  if (!Array.isArray(allowedRoles)) {
    return true;
  }

  return hasAnyRole(actorRoles, allowedRoles);
}

interface SanitizedPayload {
  data: unknown;
  strippedPaths: string[];
}

function sanitizeValue(
  value: unknown,
  schema: JsonSchemaObject,
  actorRoles: readonly string[],
  pointer: string,
  strippedPaths: string[],
): unknown {
  if (isRecord(value) && schema.properties !== undefined) {
    const sanitized: Record<string, unknown> = {};

    for (const [key, child] of Object.entries(value)) {
      const childSchema = schema.properties[key];
      const childPointer = appendPointer(pointer, key);

      if (childSchema === undefined) {
        strippedPaths.push(childPointer);
        continue;
      }

      if (!isRoleAllowed(childSchema, "x-write-roles", actorRoles)) {
        strippedPaths.push(childPointer);
        continue;
      }

      sanitized[key] = sanitizeValue(
        child,
        childSchema,
        actorRoles,
        childPointer,
        strippedPaths,
      );
    }

    return sanitized;
  }

  if (Array.isArray(value)) {
    return value.map((item, index) =>
      sanitizeValue(
        item,
        schema,
        actorRoles,
        appendPointer(pointer, String(index)),
        strippedPaths,
      ),
    );
  }

  return value;
}

function sanitizePayload(
  payload: unknown,
  schema: JsonSchemaObject,
  actorRoles: readonly string[],
): SanitizedPayload {
  const strippedPaths: string[] = [];
  return {
    data: sanitizeValue(payload, schema, actorRoles, "", strippedPaths),
    strippedPaths,
  };
}

function addError(
  errors: Record<string, string[]>,
  pointer: string,
  message: string,
): void {
  const key = pointer === "" ? "/" : pointer;
  const messages = errors[key] ?? [];
  messages.push(message);
  errors[key] = messages;
}

function validateValue(
  value: unknown,
  schema: JsonSchemaObject,
  pointer: string,
  errors: Record<string, string[]>,
): void {
  if (schema.enum !== undefined) {
    const matches = schema.enum.some((candidate) => candidate === value);
    if (!matches) {
      addError(
        errors,
        pointer,
        `The value must be one of: ${schema.enum.join(", ")}.`,
      );
      return;
    }
  }

  switch (schema.type) {
    case "object": {
      if (!isRecord(value)) {
        addError(errors, pointer, "The value must be an object.");
        return;
      }

      if (schema.required !== undefined) {
        const missing = schema.required.filter(
          (name) => !(name in value),
        );
        if (missing.length > 0) {
          addError(
            errors,
            pointer,
            `Required properties ${missing
              .map((name) => `'${name}'`)
              .join(", ")} are not present.`,
          );
        }
      }

      const properties = schema.properties ?? {};
      for (const [key, child] of Object.entries(value)) {
        const childSchema = properties[key];
        if (childSchema === undefined) {
          if (schema.additionalProperties === false) {
            addError(
              errors,
              appendPointer(pointer, key),
              `The property '${key}' is not allowed.`,
            );
          }
          continue;
        }

        validateValue(
          child,
          childSchema,
          appendPointer(pointer, key),
          errors,
        );
      }
      return;
    }
    case "string": {
      if (typeof value !== "string") {
        addError(errors, pointer, "The value must be a string.");
        return;
      }

      if (schema.minLength !== undefined && value.length < schema.minLength) {
        addError(
          errors,
          pointer,
          `The value must be at least ${schema.minLength} characters long.`,
        );
      }

      if (schema.maxLength !== undefined && value.length > schema.maxLength) {
        addError(
          errors,
          pointer,
          `The value must be at most ${schema.maxLength} characters long.`,
        );
      }

      if (schema.pattern !== undefined) {
        let pattern: RegExp | null = null;
        try {
          pattern = new RegExp(schema.pattern);
        } catch {
          pattern = null;
        }

        if (pattern !== null && !pattern.test(value)) {
          addError(
            errors,
            pointer,
            `The value does not match pattern '${schema.pattern}'.`,
          );
        }
      }
      return;
    }
    case "integer": {
      if (typeof value !== "number" || !Number.isInteger(value)) {
        addError(errors, pointer, "The value must be an integer.");
        return;
      }
      if (schema.minimum !== undefined && value < schema.minimum) {
        addError(
          errors,
          pointer,
          `The value must be >= ${schema.minimum}.`,
        );
      }
      if (schema.maximum !== undefined && value > schema.maximum) {
        addError(
          errors,
          pointer,
          `The value must be <= ${schema.maximum}.`,
        );
      }
      return;
    }
    case "number": {
      if (typeof value !== "number" || Number.isNaN(value)) {
        addError(errors, pointer, "The value must be a number.");
        return;
      }
      if (schema.minimum !== undefined && value < schema.minimum) {
        addError(
          errors,
          pointer,
          `The value must be >= ${schema.minimum}.`,
        );
      }
      if (schema.maximum !== undefined && value > schema.maximum) {
        addError(
          errors,
          pointer,
          `The value must be <= ${schema.maximum}.`,
        );
      }
      return;
    }
    case "boolean": {
      if (typeof value !== "boolean") {
        addError(errors, pointer, "The value must be a boolean.");
      }
      return;
    }
    case "array": {
      if (!Array.isArray(value)) {
        addError(errors, pointer, "The value must be an array.");
      }
      return;
    }
    default:
      return;
  }
}

function validatePayload(
  payload: unknown,
  schema: JsonSchema,
): ProblemDetails | null {
  const errors: Record<string, string[]> = {};
  validateValue(payload, schema as JsonSchemaObject, "", errors);
  const errorCount = Object.values(errors).reduce(
    (total, messages) => total + messages.length,
    0,
  );

  if (errorCount === 0) {
    return null;
  }

  return {
    type: "https://meridian.dev/problems/form-validation-failed",
    title: "Form validation failed",
    status: 422,
    detail: `The submitted form payload failed validation with ${errorCount} error(s).`,
    errors,
  };
}

function redactValue(
  value: unknown,
  schema: JsonSchemaObject,
  actorRoles: readonly string[],
): unknown {
  if (isRecord(value) && schema.properties !== undefined) {
    const redacted: Record<string, unknown> = {};

    for (const [key, child] of Object.entries(value)) {
      const childSchema = schema.properties[key];
      if (childSchema === undefined) {
        redacted[key] = clone(child);
        continue;
      }

      if (!isRoleAllowed(childSchema, "x-read-roles", actorRoles)) {
        const redactMode = childSchema["x-redact-mode"];
        if (
          typeof redactMode === "string" &&
          redactMode.toLowerCase() === "omit"
        ) {
          continue;
        }
        redacted[key] = "[REDACTED]";
        continue;
      }

      redacted[key] = redactValue(child, childSchema, actorRoles);
    }

    return redacted;
  }

  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, schema, actorRoles));
  }

  return value;
}

export interface FormSanitizationResult {
  data: unknown;
  strippedPaths: string[];
}

export interface FormPreviewResult {
  sanitized: unknown;
  readBack: unknown;
  strippedPaths: string[];
  problem: ProblemDetails | null;
}

/**
 * Pure sanitize-before-validate helper shared with Form Studio's live dry run.
 * Unknown keys and fields the actor cannot write are stripped exactly as they
 * are by `OfflineMeridianClient.submitTask`.
 */
export function sanitizeFormPayload(
  form: DualSchemaFormDefinition,
  payload: unknown,
  actorRoles: readonly string[],
): FormSanitizationResult {
  return sanitizePayload(
    payload,
    form.jsonSchema as JsonSchemaObject,
    actorRoles,
  );
}

/** Pure read-redaction helper matching `GET /api/v1/submissions/{id}`. */
export function redactFormPayload(
  form: DualSchemaFormDefinition,
  payload: unknown,
  actorRoles: readonly string[],
): unknown {
  return redactValue(
    payload,
    form.jsonSchema as JsonSchemaObject,
    actorRoles,
  );
}

/**
 * One-shot Form Studio dry run: sanitize as the persona would write, validate
 * the sanitized payload, then redact the stored shape for the same persona.
 */
export function previewSanitizeAndRedact(
  form: DualSchemaFormDefinition,
  payload: unknown,
  actorRoles: readonly string[],
): FormPreviewResult {
  const sanitized = sanitizeFormPayload(form, payload, actorRoles);
  return {
    sanitized: sanitized.data,
    readBack: redactFormPayload(form, sanitized.data, actorRoles),
    strippedPaths: sanitized.strippedPaths,
    problem: validatePayload(sanitized.data, form.jsonSchema),
  };
}

// ---------------------------------------------------------------------------
// Minimal, safe expression evaluator for Meridian's Jint-style edge `when`
// conditions and `inputMap` path expressions. It intentionally supports only
// literals, dotted paths and comparison/logical operators — no eval/Function.
// ---------------------------------------------------------------------------

type TokenKind = "number" | "string" | "path" | "operator" | "paren";

interface Token {
  kind: TokenKind;
  value: string;
}

function tokenize(expression: string): Token[] {
  const tokens: Token[] = [];
  let index = 0;

  while (index < expression.length) {
    const char = expression[index];

    if (/\s/.test(char)) {
      index += 1;
      continue;
    }

    if (char === "(" || char === ")") {
      tokens.push({ kind: "paren", value: char });
      index += 1;
      continue;
    }

    const three = expression.slice(index, index + 3);
    if (three === "===" || three === "!==") {
      tokens.push({ kind: "operator", value: three });
      index += 3;
      continue;
    }

    const two = expression.slice(index, index + 2);
    if (
      two === ">=" ||
      two === "<=" ||
      two === "==" ||
      two === "!=" ||
      two === "&&" ||
      two === "||"
    ) {
      tokens.push({ kind: "operator", value: two });
      index += 2;
      continue;
    }

    if (char === ">" || char === "<" || char === "!") {
      tokens.push({ kind: "operator", value: char });
      index += 1;
      continue;
    }

    if (char === "-" || /\d/.test(char)) {
      const match = /^-?\d+(?:\.\d+)?/.exec(expression.slice(index));
      if (match !== null) {
        tokens.push({ kind: "number", value: match[0] });
        index += match[0].length;
        continue;
      }
    }

    if (char === "'" || char === '"') {
      const quote = char;
      let end = index + 1;
      let value = "";
      while (end < expression.length && expression[end] !== quote) {
        if (expression[end] === "\\" && end + 1 < expression.length) {
          value += expression[end + 1];
          end += 2;
          continue;
        }
        value += expression[end];
        end += 1;
      }
      if (end >= expression.length) {
        throw new Error("Unterminated string literal in expression.");
      }
      tokens.push({ kind: "string", value });
      index = end + 1;
      continue;
    }

    if (/[A-Za-z_$]/.test(char)) {
      const match = /^[A-Za-z_$][A-Za-z0-9_$-]*(?:(?:\.[A-Za-z0-9_$-]+)|(?:\[\d+\]))*/.exec(
        expression.slice(index),
      );
      if (match !== null) {
        tokens.push({ kind: "path", value: match[0] });
        index += match[0].length;
        continue;
      }
    }

    throw new Error(
      `Unsupported token '${char}' in expression '${expression}'.`,
    );
  }

  return tokens;
}

function resolvePath(
  path: string,
  context: Record<string, unknown>,
): unknown {
  const tokens = path
    .replace(/\[(\d+)\]/g, ".$1")
    .split(".")
    .filter((token) => token.length > 0);

  let current: unknown = context;
  for (const token of tokens) {
    if (Array.isArray(current)) {
      const index = Number(token);
      if (!Number.isInteger(index)) {
        return undefined;
      }
      current = current[index];
      continue;
    }

    if (isRecord(current) && token in current) {
      current = current[token];
      continue;
    }

    return undefined;
  }

  return current;
}

function isTruthy(value: unknown): boolean {
  return Boolean(value);
}

class ExpressionParser {
  private position = 0;

  constructor(
    private readonly tokens: Token[],
    private readonly context: Record<string, unknown>,
  ) {}

  parse(): unknown {
    const value = this.parseOr();
    if (this.position < this.tokens.length) {
      throw new Error(
        `Unexpected token '${this.tokens[this.position].value}' in expression.`,
      );
    }
    return value;
  }

  private parseOr(): unknown {
    let left = this.parseAnd();
    while (this.matchOperator("||")) {
      const right = this.parseAnd();
      left = isTruthy(left) || isTruthy(right);
    }
    return left;
  }

  private parseAnd(): unknown {
    let left = this.parseEquality();
    while (this.matchOperator("&&")) {
      const right = this.parseEquality();
      left = isTruthy(left) && isTruthy(right);
    }
    return left;
  }

  private parseEquality(): unknown {
    let left = this.parseRelational();
    for (;;) {
      if (this.matchOperator("===") || this.matchOperator("==")) {
        left = left === this.parseRelational();
      } else if (
        this.matchOperator("!==") ||
        this.matchOperator("!=")
      ) {
        left = left !== this.parseRelational();
      } else {
        return left;
      }
    }
  }

  private parseRelational(): unknown {
    let left = this.parseUnary();
    for (;;) {
      if (this.matchOperator(">=")) {
        left = this.compare(left, this.parseUnary(), (a, b) => a >= b);
      } else if (this.matchOperator("<=")) {
        left = this.compare(left, this.parseUnary(), (a, b) => a <= b);
      } else if (this.matchOperator(">")) {
        left = this.compare(left, this.parseUnary(), (a, b) => a > b);
      } else if (this.matchOperator("<")) {
        left = this.compare(left, this.parseUnary(), (a, b) => a < b);
      } else {
        return left;
      }
    }
  }

  private compare(
    left: unknown,
    right: unknown,
    predicate: (a: number, b: number) => boolean,
  ): boolean {
    const bothNumbers =
      typeof left === "number" && typeof right === "number";
    const bothStrings =
      typeof left === "string" && typeof right === "string";
    if (!bothNumbers && !bothStrings) {
      return false;
    }
    return predicate(left as number, right as number);
  }

  private parseUnary(): unknown {
    if (this.matchOperator("!")) {
      return !isTruthy(this.parseUnary());
    }
    return this.parsePrimary();
  }

  private parsePrimary(): unknown {
    const token = this.tokens[this.position];
    if (token === undefined) {
      throw new Error("Unexpected end of expression.");
    }

    if (token.kind === "number") {
      this.position += 1;
      return Number(token.value);
    }

    if (token.kind === "string") {
      this.position += 1;
      return token.value;
    }

    if (token.kind === "path") {
      this.position += 1;
      if (token.value === "true") {
        return true;
      }
      if (token.value === "false") {
        return false;
      }
      if (token.value === "null" || token.value === "undefined") {
        return null;
      }
      return resolvePath(token.value, this.context);
    }

    if (token.kind === "paren" && token.value === "(") {
      this.position += 1;
      const value = this.parseOr();
      const closing = this.tokens[this.position];
      if (closing?.kind !== "paren" || closing.value !== ")") {
        throw new Error("Missing closing parenthesis in expression.");
      }
      this.position += 1;
      return value;
    }

    throw new Error(`Unexpected token '${token.value}' in expression.`);
  }

  private matchOperator(operator: string): boolean {
    const token = this.tokens[this.position];
    if (token?.kind === "operator" && token.value === operator) {
      this.position += 1;
      return true;
    }
    return false;
  }
}

export function evaluateExpression(
  expression: string,
  context: Record<string, unknown>,
): unknown {
  return new ExpressionParser(tokenize(expression), context).parse();
}

function toSummary(run: RunDetail): RunSummary {
  return {
    runId: run.runId,
    status: run.status,
    currentNodeId: run.currentNodeId,
    definitionKey: run.definitionKey,
    definitionVersion: run.definitionVersion,
    traceParent: run.traceParent,
  };
}

function notFound(detail: string): MeridianApiError {
  return new MeridianApiError(404, detail, {
    type: "https://meridian.dev/problems/not-found",
    title: "Not found",
    status: 404,
    detail,
  });
}

function badRequest(detail: string): MeridianApiError {
  return new MeridianApiError(400, detail, {
    type: "https://meridian.dev/problems/bad-request",
    title: "Bad request",
    status: 400,
    detail,
  });
}

function conflict(detail: string): MeridianApiError {
  return new MeridianApiError(409, detail, {
    type: "https://meridian.dev/problems/conflict",
    title: "Conflict",
    status: 409,
    detail,
  });
}

function forbidden(detail: string): MeridianApiError {
  return new MeridianApiError(403, detail, {
    type: "https://meridian.dev/problems/forbidden",
    title: "Forbidden",
    status: 403,
    detail,
  });
}

/**
 * Tenant-scoped in-memory persistence. Runs, submissions and audit events are
 * isolated per tenant exactly like Meridian's forced PostgreSQL RLS policies.
 */
export class OfflineStore {
  private readonly buckets = new Map<string, TenantBucket>();

  constructor() {
    // Each tenant owns its own copy of the published sample definition/forms.
    this.seedTenant("11111111-1111-1111-1111-111111111111");
    this.seedTenant("22222222-2222-2222-2222-222222222222");
  }

  bucket(tenantId: string): TenantBucket {
    let bucket = this.buckets.get(tenantId);
    if (bucket === undefined) {
      bucket = newBucket();
      this.buckets.set(tenantId, bucket);
    }
    return bucket;
  }

  private seedTenant(tenantId: string): void {
    const bucket = this.bucket(tenantId);
    const definition = clone(VENDOR_ONBOARDING_DEFINITION);
    const canvasNodes: Record<string, CanvasNode> = {};

    for (const nodeId of Object.keys(definition.execution.nodes)) {
      canvasNodes[nodeId] = {
        position: definition.canvas.nodes?.[nodeId]?.position ?? {
          x: 0,
          y: 0,
        },
      };
    }

    bucket.workflows.set("vendor-onboarding@1", {
      definitionKey: "vendor-onboarding",
      version: 1,
      status: "Published",
      createdBy: "system:seeder",
      createdAt: SEEDED_AT,
      publishedAt: SEEDED_AT,
      execution: clone(definition.execution),
      canvas: clone({ ...definition.canvas, nodes: canvasNodes }),
    });

    for (const form of OFFLINE_FORMS) {
      bucket.forms.set(`${form.formKey}@${form.version}`, {
        formKey: form.formKey,
        version: form.version,
        jsonSchema: clone(form.jsonSchema),
        uiSchema: clone(form.uiSchema),
        createdBy: "system:seeder",
        createdAt: SEEDED_AT,
      });
    }
  }
}

export class OfflineMeridianClient implements MeridianClient {
  readonly mode = "offline" as const;

  constructor(private readonly store: OfflineStore) {}

  async health(): Promise<HealthStatus> {
    return { status: "ok" };
  }

  async requestToken(persona: string): Promise<AuthSession> {
    const descriptor = findPersona(persona);
    if (descriptor === undefined) {
      const detail = `Unknown development persona '${persona}'.`;
      throw new MeridianApiError(400, detail, {
        type: "https://meridian.dev/problems/invalid_token_request",
        title: "Bad request",
        status: 400,
        detail,
      });
    }

    const session: AuthSession = {
      accessToken: "",
      tenantId: descriptor.tenantId,
      subject: descriptor.subject,
      roles: [...descriptor.roles],
      displayName: descriptor.displayName,
      persona: descriptor.name,
    };
    session.accessToken = buildOfflineJwt(session);
    return session;
  }

  async getActivities(): Promise<ActivityDescriptor[]> {
    return OFFLINE_ACTIVITIES.map((activity) => clone(activity));
  }

  async listForms(actor: AuthSession): Promise<FormVersionPayload[]> {
    return Array.from(this.store.bucket(actor.tenantId).forms.values())
      .sort(
        (left, right) =>
          left.formKey.localeCompare(right.formKey) ||
          left.version - right.version,
      )
      .map((form) => clone(form));
  }

  async listWorkflowVersions(
    actor: AuthSession,
    key: string,
  ): Promise<WorkflowVersionPayload[]> {
    return Array.from(this.store.bucket(actor.tenantId).workflows.values())
      .filter((workflow) => workflow.definitionKey === key)
      .sort((left, right) => left.version - right.version)
      .map((workflow) => clone(workflow));
  }

  async getWorkflow(
    actor: AuthSession,
    key: string,
    version: number,
  ): Promise<WorkflowVersionPayload> {
    const workflow = this.store
      .bucket(actor.tenantId)
      .workflows.get(`${key}@${version}`);

    if (workflow === undefined) {
      throw notFound(
        `Workflow '${key}' version ${version} was not found.`,
      );
    }

    return clone(workflow);
  }

  async saveWorkflow(
    actor: AuthSession,
    document: WorkflowDefinitionDocument,
  ): Promise<WorkflowVersionPayload> {
    const bucket = this.store.bucket(actor.tenantId);
    const existing = bucket.workflows.get(
      `${document.definitionKey}@${document.version}`,
    );

    let targetVersion = document.version;
    if (existing !== undefined) {
      const versions = Array.from(bucket.workflows.values())
        .filter(
          (workflow) =>
            workflow.definitionKey === document.definitionKey,
        )
        .map((workflow) => workflow.version);
      targetVersion = Math.max(document.version, ...versions) + 1;
    }

    const now = new Date().toISOString();
    const payload: WorkflowVersionPayload = {
      definitionKey: document.definitionKey,
      version: targetVersion,
      status: "Draft",
      createdBy: actor.subject,
      createdAt: now,
      publishedAt: null,
      execution: clone(document.execution),
      canvas: clone(document.canvas),
    };

    bucket.workflows.set(
      `${payload.definitionKey}@${payload.version}`,
      clone(payload),
    );
    return payload;
  }

  async publishWorkflow(
    actor: AuthSession,
    key: string,
    version: number,
  ): Promise<WorkflowVersionPayload> {
    const bucket = this.store.bucket(actor.tenantId);
    const workflow = bucket.workflows.get(`${key}@${version}`);

    if (workflow === undefined) {
      throw notFound(
        `Draft workflow '${key}' version ${version} was not found.`,
      );
    }

    const published: WorkflowVersionPayload = {
      ...workflow,
      status: "Published",
      publishedAt: new Date().toISOString(),
    };
    bucket.workflows.set(`${key}@${version}`, clone(published));
    return clone(published);
  }

  async getForm(
    actor: AuthSession,
    key: string,
    version: number,
  ): Promise<FormVersionPayload> {
    const form = this.store
      .bucket(actor.tenantId)
      .forms.get(`${key}@${version}`);

    if (form === undefined) {
      throw notFound(`Form '${key}' version ${version} was not found.`);
    }

    return clone(form);
  }

  async saveForm(
    actor: AuthSession,
    form: DualSchemaFormDefinition,
  ): Promise<FormVersionPayload> {
    const formKey =
      typeof form.formKey === "string" ? form.formKey.trim() : "";
    if (formKey.length === 0) {
      throw badRequest("Form key must be a non-whitespace value.");
    }

    if (!Number.isInteger(form.version) || form.version < 1) {
      throw badRequest("Form version must be an integer greater than zero.");
    }

    if (!isRecord(form.jsonSchema)) {
      throw badRequest("Form jsonSchema must be a JSON object.");
    }

    const payload: FormVersionPayload = {
      formKey,
      version: form.version,
      jsonSchema: clone(form.jsonSchema),
      uiSchema: clone(form.uiSchema),
      createdBy: actor.subject,
      createdAt: new Date().toISOString(),
    };

    this.store
      .bucket(actor.tenantId)
      .forms.set(`${formKey}@${form.version}`, clone(payload));

    return clone(payload);
  }

  async createRun(
    actor: AuthSession,
    request: CreateRunRequest,
  ): Promise<RunSummary> {
    const bucket = this.store.bucket(actor.tenantId);
    const workflow = this.findPublishedWorkflow(
      bucket,
      request.definitionKey,
      request.version,
    );

    if (workflow === undefined) {
      throw notFound(
        `Published workflow '${request.definitionKey}' was not found.`,
      );
    }

    const definition: WorkflowDefinitionDocument = {
      definitionKey: workflow.definitionKey,
      version: workflow.version,
      execution: clone(workflow.execution),
      canvas: clone(workflow.canvas),
    };

    const entryNodeId = definition.execution.entryNodeId;
    const entryNode = definition.execution.nodes[entryNodeId];
    const now = new Date().toISOString();
    const runId = createUuid();
    const traceParent = createTraceParent();

    if (entryNode === undefined) {
      throw conflict(
        `Entry node '${entryNodeId}' is not present in the published workflow.`,
      );
    }

    const isHumanEntry = entryNode.type === "human.form";

    const run: RunDetail = {
      runId,
      tenantId: actor.tenantId,
      definitionKey: definition.definitionKey,
      definitionVersion: definition.version,
      status: isHumanEntry ? "Suspended" : "Running",
      currentNodeId: entryNodeId,
      input: clone(request.input ?? {}),
      traceParent,
      createdAt: now,
      updatedAt: now,
      completedAt: null,
      rowVersion: 1,
      steps: [],
    };

    const stored: StoredRun = {
      detail: run,
      definition,
      startedBy: clone(actor),
    };
    bucket.runs.set(runId, stored);

    this.appendAudit(
      bucket,
      runId,
      "RunCreated",
      actor,
      traceParent,
      {
        definitionKey: definition.definitionKey,
        definitionVersion: definition.version,
        entryNodeId,
      },
      now,
    );

    if (isHumanEntry) {
      this.suspendHumanStep(bucket, stored, entryNodeId, actor, now, true);
    } else if (entryNode.type === "activity") {
      this.executeActivityNode(bucket, stored, entryNodeId, actor, now);
    } else {
      throw conflict(
        `Entry node '${entryNodeId}' has unsupported type '${entryNode.type}'.`,
      );
    }

    return toSummary(run);
  }

  async listRuns(actor: AuthSession): Promise<RunSummary[]> {
    const runs = Array.from(
      this.store.bucket(actor.tenantId).runs.values(),
    );
    return runs
      .sort((left, right) =>
        right.detail.createdAt.localeCompare(left.detail.createdAt),
      )
      .map((stored) => toSummary(stored.detail));
  }

  async getRun(actor: AuthSession, runId: string): Promise<RunDetail> {
    const stored = this.store.bucket(actor.tenantId).runs.get(runId);
    if (stored === undefined) {
      throw notFound(`Run '${runId}' was not found.`);
    }
    return clone(stored.detail);
  }

  async submitTask(
    actor: AuthSession,
    runId: string,
    nodeId: string,
    payload: unknown,
  ): Promise<SubmissionResult> {
    const bucket = this.store.bucket(actor.tenantId);
    const stored = bucket.runs.get(runId);

    if (stored === undefined) {
      throw notFound(`Run '${runId}' was not found.`);
    }

    const run = stored.detail;
    if (run.status !== "Suspended" || run.currentNodeId !== nodeId) {
      throw conflict(
        `Run '${runId}' is not suspended at node '${nodeId}'.`,
      );
    }

    const node = stored.definition.execution.nodes[nodeId];
    if (node?.type !== "human.form") {
      throw conflict(`Node '${nodeId}' is not a human.form node.`);
    }

    const step = run.steps.find(
      (candidate) =>
        candidate.nodeId === nodeId && candidate.status === "Suspended",
    );
    if (step === undefined) {
      throw conflict(
        `Run '${runId}' has no suspended human.form step for '${nodeId}'.`,
      );
    }

    const requiredRoles = node.assigneeRoles ?? [];
    if (
      requiredRoles.length > 0 &&
      !hasAnyRole(actor.roles, requiredRoles)
    ) {
      throw forbidden(
        `Actor '${actor.subject}' does not hold any of the roles required by node '${nodeId}': ${requiredRoles.join(
          ", ",
        )}`,
      );
    }

    const formKey = step.formKey ?? node.formKey;
    const formVersion = step.formVersion ?? node.formVersion;
    if (formKey === null || formVersion === null) {
      throw conflict(`Node '${nodeId}' has no pinned form definition.`);
    }

    const form = bucket.forms.get(`${formKey}@${formVersion}`);
    if (form === undefined) {
      throw conflict(
        `Form '${formKey}' version ${formVersion} was not found.`,
      );
    }

    const sanitized = sanitizePayload(
      payload,
      form.jsonSchema as JsonSchemaObject,
      actor.roles,
    );
    const problem = validatePayload(sanitized.data, form.jsonSchema);
    if (problem !== null) {
      throw new MeridianApiError(
        422,
        problem.detail ?? "The submitted form payload failed validation.",
        problem,
      );
    }

    const now = new Date().toISOString();
    const submissionId = createUuid();
    const submission: SubmissionRecord = {
      id: submissionId,
      formKey: form.formKey,
      formVersion: form.version,
      runId,
      stepId: step.stepId,
      submittedBy: actor.subject,
      submittedRoles: [...actor.roles],
      createdAt: now,
      data: clone(sanitized.data as Record<string, unknown>),
    };
    bucket.submissions.set(submissionId, clone(submission));

    step.output = clone(sanitized.data);
    step.status = "Succeeded";
    step.completedAt = now;
    step.errorMessage = null;
    run.status = "Running";
    run.updatedAt = now;
    run.rowVersion += 1;

    this.appendAudit(
      bucket,
      runId,
      "FormSubmitted",
      actor,
      run.traceParent,
      {
        nodeId,
        actor: actor.subject,
        roles: actor.roles,
        output: sanitized.data,
      },
      now,
    );

    if (sanitized.strippedPaths.length > 0) {
      this.appendAudit(
        bucket,
        runId,
        "SanitizedFieldsStripped",
        actor,
        run.traceParent,
        { nodeId, strippedPaths: sanitized.strippedPaths },
        now,
      );
    }

    this.appendAudit(
      bucket,
      runId,
      "StepSucceeded",
      actor,
      run.traceParent,
      {
        nodeId,
        attempt: step.attempt,
        output: sanitized.data,
      },
      now,
    );

    this.advanceFromNode(bucket, stored, nodeId, actor, now);
    run.updatedAt = now;
    run.rowVersion += 1;

    return {
      submissionId,
      runId,
      status: run.status,
      currentNodeId: run.currentNodeId,
      strippedPaths: sanitized.strippedPaths,
    };
  }

  async getSubmission(
    actor: AuthSession,
    submissionId: string,
  ): Promise<SubmissionRecord> {
    const bucket = this.store.bucket(actor.tenantId);
    const submission = bucket.submissions.get(submissionId);

    if (submission === undefined) {
      throw notFound(`Submission '${submissionId}' was not found.`);
    }

    const form = bucket.forms.get(
      `${submission.formKey}@${submission.formVersion}`,
    );
    if (form === undefined) {
      throw conflict(
        `Form '${submission.formKey}' version ${submission.formVersion} was not found.`,
      );
    }

    const redacted = redactValue(
      submission.data,
      form.jsonSchema as JsonSchemaObject,
      actor.roles,
    );

    return {
      ...clone(submission),
      data: redacted as Record<string, unknown>,
    };
  }

  async getAudit(
    actor: AuthSession,
    runId: string,
  ): Promise<AuditEvent[]> {
    const bucket = this.store.bucket(actor.tenantId);
    if (!bucket.runs.has(runId)) {
      throw notFound(`Run '${runId}' was not found.`);
    }

    const events = bucket.audit.get(runId) ?? [];
    return clone(events).sort((left, right) =>
      left.createdAt.localeCompare(right.createdAt),
    );
  }

  private findPublishedWorkflow(
    bucket: TenantBucket,
    key: string,
    version?: number,
  ): WorkflowVersionPayload | undefined {
    if (version !== undefined) {
      const workflow = bucket.workflows.get(`${key}@${version}`);
      return workflow?.status === "Published" ? workflow : undefined;
    }

    return Array.from(bucket.workflows.values())
      .filter(
        (workflow) =>
          workflow.definitionKey === key &&
          workflow.status === "Published",
      )
      .sort((left, right) => right.version - left.version)[0];
  }

  private appendAudit(
    bucket: TenantBucket,
    runId: string,
    eventType: string,
    actor: AuthSession,
    traceParent: string | null,
    payload: unknown,
    createdAt: string,
  ): void {
    const event: AuditEvent = {
      id: createUuid(),
      runId,
      eventType,
      actorSubject: actor.subject,
      actorRoles: [...actor.roles],
      traceParent,
      payload: clone(payload),
      createdAt,
    };
    const events = bucket.audit.get(runId) ?? [];
    events.push(event);
    bucket.audit.set(runId, events);
  }

  private buildExpressionContext(
    stored: StoredRun,
  ): Record<string, unknown> {
    const steps: Record<string, unknown> = {};
    for (const step of stored.detail.steps) {
      steps[step.nodeId] = {
        nodeId: step.nodeId,
        status: step.status,
        attempt: step.attempt,
        input: clone(step.input),
        output: clone(step.output),
      };
    }

    return {
      input: clone(stored.detail.input),
      steps,
      actor: {
        subject: stored.startedBy.subject,
        roles: stored.startedBy.roles,
        displayName: stored.startedBy.displayName,
      },
      tenant: stored.startedBy.tenantId,
    };
  }

  private suspendHumanStep(
    bucket: TenantBucket,
    stored: StoredRun,
    nodeId: string,
    actor: AuthSession,
    now: string,
    isNew: boolean,
  ): void {
    const run = stored.detail;
    const node = stored.definition.execution.nodes[nodeId];
    let step = run.steps.find(
      (candidate) => candidate.nodeId === nodeId,
    );

    if (step === undefined) {
      step = {
        stepId: createUuid(),
        nodeId,
        nodeType: "human.form",
        status: "Suspended",
        attempt: 1,
        idempotencyKey: `${run.runId}:${nodeId}:1`,
        input: null,
        output: null,
        errorMessage: null,
        assignedRoles: [...(node.assigneeRoles ?? [])],
        formKey: node.formKey ?? null,
        formVersion: node.formVersion ?? null,
        startedAt: now,
        completedAt: null,
      };
      run.steps.push(step);
    } else {
      step.status = "Suspended";
      step.assignedRoles = [...(node.assigneeRoles ?? [])];
      step.formKey = node.formKey ?? null;
      step.formVersion = node.formVersion ?? null;
      step.startedAt = step.startedAt ?? now;
      step.completedAt = null;
      step.errorMessage = null;
    }

    run.status = "Suspended";
    run.currentNodeId = nodeId;
    run.updatedAt = now;

    if (isNew) {
      this.appendAudit(
        bucket,
        run.runId,
        "StepStarted",
        actor,
        run.traceParent,
        { nodeId, nodeType: "human.form", attempt: step.attempt },
        now,
      );
    }

    this.appendAudit(
      bucket,
      run.runId,
      "StepSuspended",
      actor,
      run.traceParent,
      {
        nodeId,
        formKey: node.formKey,
        formVersion: node.formVersion,
        assignedRoles: node.assigneeRoles ?? [],
      },
      now,
    );
  }

  private executeActivityNode(
    bucket: TenantBucket,
    stored: StoredRun,
    nodeId: string,
    actor: AuthSession,
    now: string,
  ): void {
    const run = stored.detail;
    const node = stored.definition.execution.nodes[nodeId];
    let step = run.steps.find(
      (candidate) => candidate.nodeId === nodeId,
    );

    if (step?.status === "Succeeded") {
      return;
    }

    if (step === undefined) {
      step = {
        stepId: createUuid(),
        nodeId,
        nodeType: "activity",
        status: "Running",
        attempt: 1,
        idempotencyKey: `${run.runId}:${nodeId}:1`,
        input: null,
        output: null,
        errorMessage: null,
        assignedRoles: [],
        formKey: null,
        formVersion: null,
        startedAt: now,
        completedAt: null,
      };
      run.steps.push(step);
    } else {
      step.status = "Running";
      step.startedAt = now;
      step.completedAt = null;
    }

    run.status = "Running";
    run.currentNodeId = nodeId;

    this.appendAudit(
      bucket,
      run.runId,
      "StepStarted",
      actor,
      run.traceParent,
      { nodeId, nodeType: node.type, attempt: step.attempt },
      now,
    );

    const context = this.buildExpressionContext(stored);
    const activityInput: Record<string, unknown> = {};

    if (node.inputMap !== undefined) {
      for (const [key, expression] of Object.entries(node.inputMap)) {
        activityInput[key] = evaluateExpression(expression, context);
      }

      this.appendAudit(
        bucket,
        run.runId,
        "ExpressionEvaluated",
        actor,
        run.traceParent,
        {
          nodeId,
          kind: "inputMap",
          expressions: node.inputMap,
          result: clone(activityInput),
        },
        now,
      );
    }

    step.input = clone(activityInput);

    const activityKey = node.activityKey ?? "";
    let output: Record<string, unknown>;

    switch (activityKey) {
      case "compliance.sanctions-screen": {
        const legalName =
          typeof activityInput.legalName === "string"
            ? activityInput.legalName
            : "";
        const riskScore = legalName.toLowerCase().includes("high risk")
          ? 85
          : 15;
        output = {
          riskScore,
          providerRef: `sanctions-${createUuid().replace(/-/g, "")}`,
        };
        break;
      }
      case "compliance.kyb-verify": {
        const companyName =
          typeof activityInput.companyName === "string"
            ? activityInput.companyName
            : "";
        const taxId =
          typeof activityInput.taxId === "string" ? activityInput.taxId : "";
        output = {
          verified: !companyName.toLowerCase().includes("shell"),
          tier: taxId.startsWith("99") ? "enhanced" : "standard",
          registryId: `KYB-${createUuid()
            .replace(/-/g, "")
            .slice(0, 12)
            .toUpperCase()}`,
        };
        break;
      }
      case "notify.webhook": {
        output = {
          delivered: true,
          messageId: `msg-${createUuid().replace(/-/g, "").slice(0, 16)}`,
        };
        break;
      }
      case "erp.provision-vendor": {
        output = {
          vendorCode: `VND-${createUuid()
            .replace(/-/g, "")
            .slice(0, 10)
            .toUpperCase()}`,
          status: "active",
        };
        break;
      }
      default:
        throw conflict(
          `Activity node '${nodeId}' references unknown activity '${activityKey}'.`,
        );
    }

    step.output = clone(output);
    step.status = "Succeeded";
    step.completedAt = now;
    step.errorMessage = null;
    run.updatedAt = now;

    this.appendAudit(
      bucket,
      run.runId,
      "ActivitySucceeded",
      actor,
      run.traceParent,
      {
        nodeId,
        activityKey: node.activityKey,
        attempt: step.attempt,
        output,
      },
      now,
    );
    this.appendAudit(
      bucket,
      run.runId,
      "StepSucceeded",
      actor,
      run.traceParent,
      { nodeId, attempt: step.attempt, output },
      now,
    );

    this.advanceFromNode(bucket, stored, nodeId, actor, now);
  }

  private advanceFromNode(
    bucket: TenantBucket,
    stored: StoredRun,
    nodeId: string,
    actor: AuthSession,
    now: string,
  ): void {
    const run = stored.detail;
    const outgoing = stored.definition.execution.edges.filter(
      (edge) => edge.from === nodeId,
    );

    if (outgoing.length === 0) {
      this.completeRun(bucket, stored, nodeId, actor, now);
      return;
    }

    const context = this.buildExpressionContext(stored);
    const matchedNodes: string[] = [];

    for (const edge of outgoing) {
      let matches = true;
      if (edge.when !== undefined && edge.when.trim().length > 0) {
        try {
          const result = evaluateExpression(edge.when, context);
          if (typeof result !== "boolean") {
            throw new Error(
              "Condition must evaluate to a boolean, but got a non-boolean value.",
            );
          }
          matches = result;
        } catch (error) {
          const message =
            error instanceof Error ? error.message : String(error);
          this.appendAudit(
            bucket,
            run.runId,
            "EdgeEvaluated",
            actor,
            run.traceParent,
            {
              from: edge.from,
              to: edge.to,
              when: edge.when,
              error: message,
            },
            now,
          );
          throw new MeridianApiError(422, message, {
            type: "https://meridian.dev/problems/edge-evaluation-failed",
            title: "Edge evaluation failed",
            status: 422,
            detail: message,
          });
        }
      }

      this.appendAudit(
        bucket,
        run.runId,
        "EdgeEvaluated",
        actor,
        run.traceParent,
        {
          from: edge.from,
          to: edge.to,
          when: edge.when,
          matched: matches,
        },
        now,
      );

      if (matches) {
        matchedNodes.push(edge.to);
      }
    }

    if (matchedNodes.length === 0) {
      this.completeRun(bucket, stored, nodeId, actor, now);
      return;
    }

    const distinctTargets = Array.from(new Set(matchedNodes));
    let firstHuman: string | null = null;
    let hasActivity = false;

    for (const target of distinctTargets) {
      const nextNode = stored.definition.execution.nodes[target];
      if (nextNode === undefined) {
        throw conflict(
          `Edge target '${target}' is not a workflow node.`,
        );
      }

      if (nextNode.type === "activity") {
        hasActivity = true;
        this.executeActivityNode(bucket, stored, target, actor, now);
      } else if (nextNode.type === "human.form") {
        firstHuman = firstHuman ?? target;
        this.suspendHumanStep(bucket, stored, target, actor, now, false);
      } else {
        throw conflict(
          `Node '${target}' has unsupported type '${nextNode.type}'.`,
        );
      }
    }

    if (run.status === "Running") {
      run.status = hasActivity ? "Running" : "Suspended";
      run.currentNodeId = firstHuman ?? run.currentNodeId;
      run.updatedAt = now;
    }
  }

  private completeRun(
    bucket: TenantBucket,
    stored: StoredRun,
    nodeId: string,
    actor: AuthSession,
    now: string,
  ): void {
    const run = stored.detail;
    run.status = "Completed";
    run.currentNodeId = nodeId;
    run.completedAt = now;
    run.updatedAt = now;

    this.appendAudit(
      bucket,
      run.runId,
      "RunCompleted",
      actor,
      run.traceParent,
      {
        definitionKey: run.definitionKey,
        definitionVersion: run.definitionVersion,
      },
      now,
    );
  }
}

export const offlineStore = new OfflineStore();

export function createOfflineClient(): MeridianClient {
  return new OfflineMeridianClient(offlineStore);
}