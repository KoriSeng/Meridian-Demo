import { Eye, LockKeyhole, ShieldAlert } from "lucide-react";
import type { AuthSession, FormVersionPayload } from "../api/types";
import type {
  JsonSchemaObject,
  UiSchemaDocument,
  UiSchemaElement,
} from "../api/types";
import { classNames, humanizeField } from "../lib/format";

interface DualSchemaFormProps {
  form: FormVersionPayload;
  actor: AuthSession;
  values: Record<string, unknown>;
  onChange: (values: Record<string, unknown>) => void;
  errors?: Record<string, string[]>;
  disabled?: boolean;
}

function pointerToken(scope: string): string | null {
  const match = /^#\/properties\/(.+)$/.exec(scope);
  if (match === null) {
    return null;
  }
  return match[1].replace(/~1/g, "/").replace(/~0/g, "~");
}

function collectFields(
  elements: UiSchemaElement[] | undefined,
  schema: JsonSchemaObject,
): string[] {
  const names: string[] = [];
  for (const element of elements ?? []) {
    if (typeof element.scope === "string") {
      const name = pointerToken(element.scope);
      if (name !== null && !names.includes(name)) {
        names.push(name);
      }
    }
    if (element.elements !== undefined) {
      for (const nested of collectFields(element.elements, schema)) {
        if (!names.includes(nested)) {
          names.push(nested);
        }
      }
    }
  }

  if (names.length > 0) {
    return names;
  }

  return Object.keys(schema.properties ?? {});
}

function roleList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((role): role is string => typeof role === "string")
    : [];
}

function hasAnyRole(
  actorRoles: readonly string[],
  required: readonly string[],
): boolean {
  return required.some((requiredRole) =>
    actorRoles.some(
      (role) => role.toLowerCase() === requiredRole.toLowerCase(),
    ),
  );
}

function displayValue(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return JSON.stringify(value);
}

export function DualSchemaForm({
  form,
  actor,
  values,
  onChange,
  errors = {},
  disabled = false,
}: DualSchemaFormProps) {
  const schema = form.jsonSchema as JsonSchemaObject;
  const uiSchema = form.uiSchema as UiSchemaDocument;
  const fields = collectFields(uiSchema.elements, schema);
  const required = schema.required ?? [];

  const updateField = (name: string, value: unknown) => {
    onChange({ ...values, [name]: value });
  };

  return (
    <div className="dual-form">
      <div className="dual-form-header">
        <div>
          <h3>{form.formKey}</h3>
          <p>
            Dual-Schema · JSON Schema Draft 2020-12 + declarative uiSchema
          </p>
        </div>
        <span className="version-chip">v{form.version}</span>
      </div>

      <div className="form-fields">
        {fields.map((name) => {
          const fieldSchema = (schema.properties?.[name] ??
            {}) as JsonSchemaObject;
          const writeRoles = roleList(fieldSchema["x-write-roles"]);
          const readRoles = roleList(fieldSchema["x-read-roles"]);
          const isRequired = required.includes(name);
          const writable =
            writeRoles.length === 0 || hasAnyRole(actor.roles, writeRoles);
          const pointer = `/${name.replace(/~/g, "~0").replace(/\//g, "~1")}`;
          const fieldErrors = errors[pointer] ?? [];
          const value = values[name];
          const isTextarea =
            name.toLowerCase().includes("notes") ||
            name.toLowerCase().includes("comments");

          return (
            <div
              key={name}
              className={classNames(
                "form-field",
                fieldErrors.length > 0 && "has-error",
                !writable && "write-restricted",
              )}
            >
              <div className="field-label-row">
                <label htmlFor={`field-${name}`}>
                  {humanizeField(name)}
                  {isRequired && <span className="required-mark">*</span>}
                </label>
                <div className="field-extension-badges">
                  {writeRoles.length > 0 && (
                    <span
                      className="extension-badge write"
                      title="x-write-roles"
                    >
                      <LockKeyhole size={11} />
                      x-write-roles: {writeRoles.join(", ")}
                    </span>
                  )}
                  {readRoles.length > 0 && (
                    <span
                      className="extension-badge read"
                      title="x-read-roles"
                    >
                      <Eye size={11} />
                      x-read-roles: {readRoles.join(", ")}
                    </span>
                  )}
                </div>
              </div>

              {fieldSchema.enum !== undefined ? (
                <select
                  id={`field-${name}`}
                  value={displayValue(value)}
                  disabled={disabled}
                  onChange={(event) =>
                    updateField(name, event.target.value)
                  }
                >
                  <option value="">Select…</option>
                  {fieldSchema.enum.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              ) : isTextarea ? (
                <textarea
                  id={`field-${name}`}
                  rows={3}
                  value={displayValue(value)}
                  disabled={disabled}
                  placeholder={
                    writable
                      ? `Enter ${humanizeField(name).toLowerCase()}`
                      : "Write-restricted for your roles"
                  }
                  onChange={(event) =>
                    updateField(name, event.target.value)
                  }
                />
              ) : (
                <input
                  id={`field-${name}`}
                  type="text"
                  value={displayValue(value)}
                  disabled={disabled}
                  autoComplete="off"
                  placeholder={
                    writable
                      ? `Enter ${humanizeField(name).toLowerCase()}`
                      : "Write-restricted for your roles"
                  }
                  onChange={(event) =>
                    updateField(name, event.target.value)
                  }
                />
              )}

              {!writable && (
                <p className="field-hint warning">
                  <ShieldAlert size={12} />
                  Your roles cannot write this field. The engine strips it
                  before validation and persistence.
                </p>
              )}

              {fieldErrors.length > 0 && (
                <ul className="field-errors">
                  {fieldErrors.map((message) => (
                    <li key={message}>{message}</li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function buildPayloadFromValues(
  values: Record<string, unknown>,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined) {
      payload[key] = value;
    }
  }
  return payload;
}