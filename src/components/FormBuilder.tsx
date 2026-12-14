import { useEffect, useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileCode2,
  FlaskConical,
  LockKeyhole,
  Plus,
  Save,
  Trash2,
  XCircle,
} from "lucide-react";
import type { DualSchemaFormDefinition } from "../meridian/contracts";
import {
  previewSanitizeAndRedact,
  type FormPreviewResult,
} from "../api/offlineEngine";
import type {
  AuthSession,
  FormVersionPayload,
  JsonSchemaObject,
  UiSchemaDocument,
  UiSchemaElement,
} from "../api/types";
import { PERSONAS, findPersona } from "../api/types";
import {
  buildPayloadFromValues,
  DualSchemaForm,
} from "./DualSchemaForm";
import { JsonPanel } from "./JsonPanel";
import { classNames } from "../lib/format";

export type FieldDataType =
  | "string"
  | "number"
  | "integer"
  | "boolean"
  | "enum";

export type RedactMode = "sentinel" | "omit";

export interface FieldDraft {
  id: string;
  name: string;
  label: string;
  dataType: FieldDataType;
  required: boolean;
  multiline: boolean;
  minLength: string;
  maxLength: string;
  pattern: string;
  minimum: string;
  maximum: string;
  enumValuesText: string;
  writeRoles: string[];
  readRoles: string[];
  redactMode: RedactMode;
}

interface FormDraft {
  formKey: string;
  version: number;
  fields: FieldDraft[];
}

export interface FormBuilderProps {
  forms: FormVersionPayload[];
  actor: AuthSession;
  onSaveForm: (
    form: DualSchemaFormDefinition,
  ) => Promise<FormVersionPayload | null>;
  onNavigateDesigner?: () => void;
}

type PreviewTab = "preview" | "json" | "ui";

const ROLE_PRESETS = [
  "procurement.analyst",
  "risk.officer",
  "tenant.admin",
];

const FORM_KEY_PATTERN = /^[a-z0-9][a-z0-9_-]*$/;
const FIELD_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

let fieldSequence = 0;

function createFieldId(): string {
  fieldSequence += 1;
  return `field-${Date.now().toString(36)}-${fieldSequence.toString(36)}`;
}

function createFieldDraft(
  overrides: Partial<FieldDraft> = {},
): FieldDraft {
  return {
    id: createFieldId(),
    name: "field",
    label: "",
    dataType: "string",
    required: false,
    multiline: false,
    minLength: "",
    maxLength: "",
    pattern: "",
    minimum: "",
    maximum: "",
    enumValuesText: "",
    writeRoles: [],
    readRoles: [],
    redactMode: "sentinel",
    ...overrides,
  };
}

function cloneField(field: FieldDraft): FieldDraft {
  return {
    ...field,
    writeRoles: [...field.writeRoles],
    readRoles: [...field.readRoles],
  };
}

function cloneDraft(draft: FormDraft): FormDraft {
  return {
    formKey: draft.formKey,
    version: draft.version,
    fields: draft.fields.map(cloneField),
  };
}

function toStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];
}

function toConstraintText(value: unknown): string {
  return typeof value === "number" && Number.isFinite(value)
    ? String(value)
    : "";
}

function parseEnumOptions(text: string): string[] {
  return text
    .split(",")
    .map((option) => option.trim())
    .filter((option) => option.length > 0);
}

function numericValue(text: string): number | undefined {
  if (text.trim().length === 0) {
    return undefined;
  }
  const value = Number(text);
  return Number.isFinite(value) ? value : undefined;
}

function nonNegativeInteger(text: string): number | undefined {
  const value = numericValue(text);
  return value !== undefined && Number.isInteger(value) && value >= 0
    ? value
    : undefined;
}

function pointerToken(scope: string): string | null {
  const match = /^#\/properties\/(.+)$/.exec(scope);
  if (match === null) {
    return null;
  }
  return match[1].replace(/~1/g, "/").replace(/~0/g, "~");
}

function collectControls(
  elements: UiSchemaElement[] | undefined,
  order: string[],
  controls: Map<string, UiSchemaElement>,
): void {
  for (const element of elements ?? []) {
    if (typeof element.scope === "string") {
      const name = pointerToken(element.scope);
      if (name !== null) {
        if (!controls.has(name)) {
          controls.set(name, element);
        }
        if (!order.includes(name)) {
          order.push(name);
        }
      }
    }
    if (element.elements !== undefined) {
      collectControls(element.elements, order, controls);
    }
  }
}

function sortForms(forms: FormVersionPayload[]): FormVersionPayload[] {
  return [...forms].sort(
    (left, right) =>
      left.formKey.localeCompare(right.formKey) ||
      left.version - right.version,
  );
}

function formFieldCount(form: FormVersionPayload): number {
  const schema = form.jsonSchema as JsonSchemaObject;
  return Object.keys(schema.properties ?? {}).length;
}

function formRbacFieldCount(form: FormVersionPayload): number {
  const schema = form.jsonSchema as JsonSchemaObject;
  let count = 0;
  for (const property of Object.values(schema.properties ?? {})) {
    if (
      toStringArray(property["x-write-roles"]).length > 0 ||
      toStringArray(property["x-read-roles"]).length > 0
    ) {
      count += 1;
    }
  }
  return count;
}

export function parseFormToDraft(form: FormVersionPayload): FormDraft {
  const schema = form.jsonSchema as JsonSchemaObject;
  const properties = schema.properties ?? {};
  const uiSchema = form.uiSchema as UiSchemaDocument;
  const controlOrder: string[] = [];
  const controls = new Map<string, UiSchemaElement>();
  const uiElements = Array.isArray(uiSchema.elements)
    ? uiSchema.elements
    : [];
  collectControls(uiElements, controlOrder, controls);

  const names = [
    ...controlOrder.filter((name) => name in properties),
    ...Object.keys(properties).filter(
      (name) => !controlOrder.includes(name),
    ),
  ];
  const required = toStringArray(schema.required);

  const fields = names.map((name) => {
    const property = properties[name] ?? {};
    const control = controls.get(name);
    const enumValues = toStringArray(property.enum);
    let dataType: FieldDataType = "string";
    if (enumValues.length > 0) {
      dataType = "enum";
    } else if (property.type === "boolean") {
      dataType = "boolean";
    } else if (property.type === "integer") {
      dataType = "integer";
    } else if (property.type === "number") {
      dataType = "number";
    }

    const label =
      typeof control?.label === "string" ? control.label.trim() : "";

    return createFieldDraft({
      name,
      label,
      dataType,
      required: required.includes(name),
      multiline: control?.options?.multi === true,
      minLength: toConstraintText(property.minLength),
      maxLength: toConstraintText(property.maxLength),
      pattern: typeof property.pattern === "string" ? property.pattern : "",
      minimum: toConstraintText(property.minimum),
      maximum: toConstraintText(property.maximum),
      enumValuesText: enumValues.join(", "),
      writeRoles: toStringArray(property["x-write-roles"]),
      readRoles: toStringArray(property["x-read-roles"]),
      redactMode:
        property["x-redact-mode"] === "omit" ? "omit" : "sentinel",
    });
  });

  return {
    formKey: form.formKey,
    version: form.version,
    fields,
  };
}

export function buildJsonSchemaFromDraft(
  fields: FieldDraft[],
): JsonSchemaObject {
  const properties: Record<string, JsonSchemaObject> = {};
  const required: string[] = [];

  for (const field of fields) {
    if (field.name.length === 0) {
      continue;
    }

    const property: JsonSchemaObject = {};

    if (field.dataType === "enum") {
      property.type = "string";
      const options = parseEnumOptions(field.enumValuesText);
      if (options.length > 0) {
        property.enum = options;
      }
    } else {
      property.type = field.dataType;
    }

    if (field.dataType === "string") {
      const minLength = nonNegativeInteger(field.minLength);
      const maxLength = nonNegativeInteger(field.maxLength);
      if (minLength !== undefined) {
        property.minLength = minLength;
      }
      if (maxLength !== undefined) {
        property.maxLength = maxLength;
      }
      if (field.pattern.length > 0) {
        property.pattern = field.pattern;
      }
    }

    if (field.dataType === "number" || field.dataType === "integer") {
      const minimum = numericValue(field.minimum);
      const maximum = numericValue(field.maximum);
      if (minimum !== undefined) {
        property.minimum = minimum;
      }
      if (maximum !== undefined) {
        property.maximum = maximum;
      }
    }

    if (field.writeRoles.length > 0) {
      property["x-write-roles"] = [...field.writeRoles];
    }
    if (field.readRoles.length > 0) {
      property["x-read-roles"] = [...field.readRoles];
      property["x-redact-mode"] = field.redactMode;
    }

    properties[field.name] = property;
    if (field.required) {
      required.push(field.name);
    }
  }

  const schema: JsonSchemaObject = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    properties,
  };
  if (required.length > 0) {
    schema.required = required;
  }
  schema.additionalProperties = false;
  return schema;
}

export function buildUiSchemaFromDraft(fields: FieldDraft[]): UiSchemaDocument {
  const elements: UiSchemaElement[] = [];
  for (const field of fields) {
    if (field.name.length === 0) {
      continue;
    }
    const element: UiSchemaElement = {
      type: "Control",
      scope: `#/properties/${field.name}`,
    };
    if (field.label.trim().length > 0) {
      element.label = field.label.trim();
    }
    if (field.dataType === "string" && field.multiline) {
      element.options = { multi: true };
    }
    elements.push(element);
  }

  return {
    type: "VerticalLayout",
    elements,
  };
}

function buildFormDefinition(draft: FormDraft): DualSchemaFormDefinition {
  return {
    formKey: draft.formKey,
    version: draft.version,
    jsonSchema: buildJsonSchemaFromDraft(draft.fields),
    uiSchema: buildUiSchemaFromDraft(draft.fields),
  };
}

function fieldsFingerprint(fields: FieldDraft[]): string {
  return JSON.stringify(
    fields.map((field) => ({
      name: field.name,
      label: field.label,
      dataType: field.dataType,
      required: field.required,
      multiline: field.multiline,
      minLength: field.minLength,
      maxLength: field.maxLength,
      pattern: field.pattern,
      minimum: field.minimum,
      maximum: field.maximum,
      enumValuesText: field.enumValuesText,
      writeRoles: field.writeRoles,
      readRoles: field.readRoles,
      redactMode: field.redactMode,
    })),
  );
}

interface FieldValidation {
  byField: Map<string, string[]>;
  all: string[];
}

function validateFields(fields: FieldDraft[]): FieldValidation {
  const byField = new Map<string, string[]>();
  const all: string[] = [];
  const keyCounts = new Map<string, number>();

  for (const field of fields) {
    if (field.name.length > 0) {
      keyCounts.set(field.name, (keyCounts.get(field.name) ?? 0) + 1);
    }
  }

  fields.forEach((field, index) => {
    const issues: string[] = [];
    const label = `Field #${index + 1}`;

    if (field.name.trim().length === 0) {
      issues.push(`${label} needs a field key.`);
    } else {
      if (!FIELD_KEY_PATTERN.test(field.name)) {
        issues.push(
          `${label} key '${field.name}' must start with a letter or underscore and contain only letters, digits, or underscores.`,
        );
      }
      if ((keyCounts.get(field.name) ?? 0) > 1) {
        issues.push(`${label} key '${field.name}' is duplicated.`);
      }
    }

    if (
      field.dataType === "enum" &&
      parseEnumOptions(field.enumValuesText).length < 2
    ) {
      issues.push(
        `${label} enum needs at least 2 non-empty comma-separated options.`,
      );
    }

    if (issues.length > 0) {
      byField.set(field.id, issues);
      all.push(...issues);
    }
  });

  return { byField, all };
}

function uniqueFieldName(base: string, fields: FieldDraft[]): string {
  const names = new Set(fields.map((field) => field.name));
  const root = base.trim().length > 0 ? base.trim() : "field";
  if (!names.has(root)) {
    return root;
  }
  let suffix = 2;
  while (names.has(`${root}${suffix}`)) {
    suffix += 1;
  }
  return `${root}${suffix}`;
}

function newFormDraft(forms: FormVersionPayload[]): FormDraft {
  const existingKeys = new Set(forms.map((form) => form.formKey));
  let formKey = "custom-form";
  let suffix = 2;
  while (existingKeys.has(formKey)) {
    formKey = `custom-form-${suffix}`;
    suffix += 1;
  }

  return {
    formKey,
    version: 1,
    fields: [createFieldDraft({ name: "summary", required: true })],
  };
}

interface FieldEditorCardProps {
  field: FieldDraft;
  index: number;
  total: number;
  collapsed: boolean;
  issues: string[];
  onChange: (patch: Partial<FieldDraft>) => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onToggleCollapsed: () => void;
}

function RolePills({
  roles,
  onToggle,
}: {
  roles: string[];
  onToggle: (role: string) => void;
}) {
  const options = Array.from(new Set([...ROLE_PRESETS, ...roles]));
  return (
    <div className="role-pill-row">
      {options.map((role) => {
        const active = roles.includes(role);
        return (
          <button
            key={role}
            type="button"
            className={classNames("role-pill", active && "active")}
            aria-pressed={active}
            onClick={() => onToggle(role)}
          >
            {role}
          </button>
        );
      })}
    </div>
  );
}

function CustomRoleInput({
  value,
  onChange,
  onAdd,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  onAdd: () => void;
  placeholder: string;
}) {
  return (
    <div className="custom-role-row">
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            onAdd();
          }
        }}
        placeholder={placeholder}
        aria-label={placeholder}
      />
      <button
        type="button"
        className="secondary-button small"
        onClick={onAdd}
      >
        <Plus size={12} />
        Add
      </button>
    </div>
  );
}

function FieldEditorCard({
  field,
  index,
  total,
  collapsed,
  issues,
  onChange,
  onMoveUp,
  onMoveDown,
  onDuplicate,
  onDelete,
  onToggleCollapsed,
}: FieldEditorCardProps) {
  const [customWriteRole, setCustomWriteRole] = useState("");
  const [customReadRole, setCustomReadRole] = useState("");

  const toggleRole = (
    role: string,
    key: "writeRoles" | "readRoles",
  ) => {
    const roles = field[key];
    onChange({
      [key]: roles.includes(role)
        ? roles.filter((candidate) => candidate !== role)
        : [...roles, role],
    });
  };

  const addCustomRole = (
    value: string,
    key: "writeRoles" | "readRoles",
    clear: () => void,
  ) => {
    const role = value.trim();
    if (role.length === 0 || field[key].includes(role)) {
      clear();
      return;
    }
    onChange({ [key]: [...field[key], role] });
    clear();
  };

  const hasRbac =
    field.writeRoles.length > 0 || field.readRoles.length > 0;

  return (
    <article
      className={classNames(
        "field-card",
        issues.length > 0 && "has-errors",
      )}
    >
      <div className="field-card-header">
        <button
          type="button"
          className="field-card-toggle"
          onClick={onToggleCollapsed}
          aria-expanded={!collapsed}
        >
          {collapsed ? (
            <ChevronRight size={14} />
          ) : (
            <ChevronDown size={14} />
          )}
          <span className="field-number">#{index + 1}</span>
          <code>{field.name || "(unnamed)"}</code>
          <span className="type-pill">{field.dataType}</span>
          {field.required && (
            <span className="required-badge">REQUIRED</span>
          )}
          {hasRbac && (
            <span className="rbac-badge">
              <LockKeyhole size={10} />
              RBAC
            </span>
          )}
        </button>
        <div className="field-card-actions">
          <button
            type="button"
            className="icon-button tiny"
            onClick={onMoveUp}
            disabled={index === 0}
            title="Move up"
            aria-label={`Move ${field.name || "field"} up`}
          >
            <ArrowUp size={13} />
          </button>
          <button
            type="button"
            className="icon-button tiny"
            onClick={onMoveDown}
            disabled={index === total - 1}
            title="Move down"
            aria-label={`Move ${field.name || "field"} down`}
          >
            <ArrowDown size={13} />
          </button>
          <button
            type="button"
            className="icon-button tiny"
            onClick={onDuplicate}
            title="Duplicate field"
            aria-label={`Duplicate ${field.name || "field"}`}
          >
            <Copy size={13} />
          </button>
          <button
            type="button"
            className="icon-button tiny danger"
            onClick={onDelete}
            title="Delete field"
            aria-label={`Delete ${field.name || "field"}`}
          >
            <Trash2 size={13} />
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="field-card-body">
          {issues.length > 0 && (
            <ul className="field-card-issues">
              {issues.map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
          )}

          <div className="field-editor-grid">
            <label className="studio-field">
              <span>Field Key</span>
              <input
                value={field.name}
                onChange={(event) =>
                  onChange({ name: event.target.value })
                }
                placeholder="creditLimit"
                autoComplete="off"
              />
            </label>
            <label className="studio-field">
              <span>UI Label (optional)</span>
              <input
                value={field.label}
                onChange={(event) =>
                  onChange({ label: event.target.value })
                }
                placeholder="Credit Limit (USD)"
                autoComplete="off"
              />
            </label>
            <label className="studio-field">
              <span>Type</span>
              <select
                value={field.dataType}
                onChange={(event) =>
                  onChange({
                    dataType: event.target.value as FieldDataType,
                  })
                }
              >
                <option value="string">string</option>
                <option value="integer">integer</option>
                <option value="number">number</option>
                <option value="boolean">boolean</option>
                <option value="enum">enum</option>
              </select>
            </label>
            <div className="field-checkboxes">
              <label className="checkbox-inline">
                <input
                  type="checkbox"
                  checked={field.required}
                  onChange={(event) =>
                    onChange({ required: event.target.checked })
                  }
                />
                <span>Required</span>
              </label>
              {field.dataType === "string" && (
                <label className="checkbox-inline">
                  <input
                    type="checkbox"
                    checked={field.multiline}
                    onChange={(event) =>
                      onChange({ multiline: event.target.checked })
                    }
                  />
                  <span>Multiline textarea</span>
                </label>
              )}
            </div>
          </div>

          {field.dataType === "string" && (
            <div className="constraint-grid">
              <label className="studio-field">
                <span>minLength</span>
                <input
                  type="number"
                  min={0}
                  step={1}
                  value={field.minLength}
                  onChange={(event) =>
                    onChange({ minLength: event.target.value })
                  }
                  placeholder="0"
                />
              </label>
              <label className="studio-field">
                <span>maxLength</span>
                <input
                  type="number"
                  min={0}
                  step={1}
                  value={field.maxLength}
                  onChange={(event) =>
                    onChange({ maxLength: event.target.value })
                  }
                  placeholder="255"
                />
              </label>
              <label className="studio-field constraint-pattern">
                <span>pattern (regex)</span>
                <input
                  value={field.pattern}
                  onChange={(event) =>
                    onChange({ pattern: event.target.value })
                  }
                  placeholder="^[A-Z]{2}$"
                  autoComplete="off"
                />
              </label>
            </div>
          )}

          {(field.dataType === "number" ||
            field.dataType === "integer") && (
            <div className="constraint-grid">
              <label className="studio-field">
                <span>minimum</span>
                <input
                  type="number"
                  step={field.dataType === "integer" ? 1 : "any"}
                  value={field.minimum}
                  onChange={(event) =>
                    onChange({ minimum: event.target.value })
                  }
                  placeholder="0"
                />
              </label>
              <label className="studio-field">
                <span>maximum</span>
                <input
                  type="number"
                  step={field.dataType === "integer" ? 1 : "any"}
                  value={field.maximum}
                  onChange={(event) =>
                    onChange({ maximum: event.target.value })
                  }
                  placeholder="1000000"
                />
              </label>
            </div>
          )}

          {field.dataType === "enum" && (
            <label className="studio-field">
              <span>Enum options (comma-separated)</span>
              <input
                value={field.enumValuesText}
                onChange={(event) =>
                  onChange({ enumValuesText: event.target.value })
                }
                placeholder="approve, reject"
                autoComplete="off"
              />
            </label>
          )}

          <div className="field-rbac-editor">
            <div className="field-rbac-row">
              <div className="field-rbac-heading">
                <code>x-write-roles</code>
                <span>
                  {field.writeRoles.length === 0
                    ? "Everyone allowed"
                    : `${field.writeRoles.length} role(s) allowed`}
                </span>
              </div>
              <RolePills
                roles={field.writeRoles}
                onToggle={(role) => toggleRole(role, "writeRoles")}
              />
              <CustomRoleInput
                value={customWriteRole}
                onChange={setCustomWriteRole}
                onAdd={() =>
                  addCustomRole(customWriteRole, "writeRoles", () =>
                    setCustomWriteRole(""),
                  )
                }
                placeholder="Add custom write role"
              />
            </div>

            <div className="field-rbac-row">
              <div className="field-rbac-heading">
                <code>x-read-roles</code>
                <span>
                  {field.readRoles.length === 0
                    ? "Readable by any authorized reader"
                    : `${field.readRoles.length} role(s) can read`}
                </span>
              </div>
              <RolePills
                roles={field.readRoles}
                onToggle={(role) => toggleRole(role, "readRoles")}
              />
              <CustomRoleInput
                value={customReadRole}
                onChange={setCustomReadRole}
                onAdd={() =>
                  addCustomRole(customReadRole, "readRoles", () =>
                    setCustomReadRole(""),
                  )
                }
                placeholder="Add custom read role"
              />
            </div>

            {field.readRoles.length > 0 && (
              <label className="studio-field redact-mode-picker">
                <span>x-redact-mode</span>
                <select
                  value={field.redactMode}
                  onChange={(event) =>
                    onChange({
                      redactMode: event.target.value as RedactMode,
                    })
                  }
                >
                  <option value="sentinel">
                    &quot;[REDACTED]&quot; sentinel
                  </option>
                  <option value="omit">&quot;omit&quot; property</option>
                </select>
              </label>
            )}
          </div>
        </div>
      )}
    </article>
  );
}

export function FormBuilder({
  forms,
  actor,
  onSaveForm,
  onNavigateDesigner,
}: FormBuilderProps) {
  const sortedForms = useMemo(() => sortForms(forms), [forms]);
  const [draft, setDraft] = useState<FormDraft>(() =>
    sortedForms.length > 0
      ? parseFormToDraft(sortedForms[0])
      : newFormDraft(forms),
  );
  const [snapshot, setSnapshot] = useState<FormDraft | null>(() =>
    sortedForms.length > 0 ? parseFormToDraft(sortedForms[0]) : null,
  );
  const [initialized, setInitialized] = useState(sortedForms.length > 0);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [previewTab, setPreviewTab] = useState<PreviewTab>("preview");
  const [previewPersonaName, setPreviewPersonaName] = useState(
    actor.persona,
  );
  const [previewValues, setPreviewValues] = useState<
    Record<string, unknown>
  >({});
  const [previewErrors, setPreviewErrors] = useState<
    Record<string, string[]>
  >({});
  const [dryRun, setDryRun] = useState<FormPreviewResult | null>(null);

  useEffect(() => {
    if (initialized || sortedForms.length === 0) {
      return;
    }
    const parsed = parseFormToDraft(sortedForms[0]);
    setDraft(parsed);
    setSnapshot(parseFormToDraft(sortedForms[0]));
    setInitialized(true);
  }, [initialized, sortedForms]);

  useEffect(() => {
    setPreviewPersonaName(actor.persona);
  }, [actor.persona]);

  const validation = useMemo(
    () => validateFields(draft.fields),
    [draft.fields],
  );
  const formKeyValid = FORM_KEY_PATTERN.test(draft.formKey);
  const versionValid =
    Number.isInteger(draft.version) && draft.version >= 1;
  const jsonSchema = useMemo(
    () => buildJsonSchemaFromDraft(draft.fields),
    [draft.fields],
  );
  const uiSchema = useMemo(
    () => buildUiSchemaFromDraft(draft.fields),
    [draft.fields],
  );
  const generatedForm = useMemo<FormVersionPayload>(
    () => ({
      formKey: draft.formKey || "untitled-form",
      version: versionValid ? draft.version : 1,
      jsonSchema,
      uiSchema,
    }),
    [draft.formKey, draft.version, jsonSchema, uiSchema, versionValid],
  );
  const isDirty =
    snapshot === null ||
    snapshot.formKey !== draft.formKey ||
    snapshot.version !== draft.version ||
    fieldsFingerprint(snapshot.fields) !== fieldsFingerprint(draft.fields);
  const saveDisabled =
    saving || !formKeyValid || !versionValid || validation.all.length > 0;

  const previewPersona =
    findPersona(previewPersonaName) ?? PERSONAS[0];
  const previewActor = useMemo<AuthSession>(() => {
    if (previewPersona.name === actor.persona) {
      return { ...actor, roles: [...previewPersona.roles] };
    }
    return {
      accessToken: "",
      tenantId: previewPersona.tenantId,
      subject: previewPersona.subject,
      roles: [...previewPersona.roles],
      displayName: previewPersona.displayName,
      persona: previewPersona.name,
    };
  }, [actor, previewPersona]);

  useEffect(() => {
    setPreviewValues({});
    setPreviewErrors({});
    setDryRun(null);
  }, [draft.formKey, draft.version]);

  useEffect(() => {
    setPreviewErrors({});
    setDryRun(null);
  }, [jsonSchema, uiSchema, previewPersonaName]);

  const loadForm = (form: FormVersionPayload) => {
    const parsed = parseFormToDraft(form);
    setDraft(parsed);
    setSnapshot(parseFormToDraft(form));
    setInitialized(true);
    setCollapsed(new Set());
    setPreviewValues({});
    setPreviewErrors({});
    setDryRun(null);
  };

  const handleNewForm = () => {
    setDraft(newFormDraft(forms));
    setSnapshot(null);
    setInitialized(true);
    setCollapsed(new Set());
    setPreviewValues({});
    setPreviewErrors({});
    setDryRun(null);
  };

  const handleNewVersion = () => {
    const maxExisting = forms
      .filter((form) => form.formKey === draft.formKey)
      .reduce((max, form) => Math.max(max, form.version), 0);
    setDraft({
      formKey: draft.formKey,
      version: maxExisting + 1,
      fields: draft.fields.map((field) => ({
        ...cloneField(field),
        id: createFieldId(),
      })),
    });
    setSnapshot(null);
    setCollapsed(new Set());
  };

  const addField = () => {
    setDraft((current) => ({
      ...current,
      fields: [
        ...current.fields,
        createFieldDraft({
          name: uniqueFieldName("field", current.fields),
        }),
      ],
    }));
  };

  const updateField = (id: string, patch: Partial<FieldDraft>) => {
    setDraft((current) => ({
      ...current,
      fields: current.fields.map((field) =>
        field.id === id ? { ...field, ...patch } : field,
      ),
    }));
  };

  const moveField = (index: number, direction: -1 | 1) => {
    setDraft((current) => {
      const target = index + direction;
      if (target < 0 || target >= current.fields.length) {
        return current;
      }
      const fields = [...current.fields];
      const [moved] = fields.splice(index, 1);
      fields.splice(target, 0, moved);
      return { ...current, fields };
    });
  };

  const duplicateField = (id: string) => {
    setDraft((current) => {
      const index = current.fields.findIndex((field) => field.id === id);
      if (index < 0) {
        return current;
      }
      const source = current.fields[index];
      const copy: FieldDraft = {
        ...cloneField(source),
        id: createFieldId(),
        name: uniqueFieldName(
          `${source.name || "field"}Copy`,
          current.fields,
        ),
      };
      const fields = [...current.fields];
      fields.splice(index + 1, 0, copy);
      return { ...current, fields };
    });
  };

  const deleteField = (id: string) => {
    setDraft((current) => ({
      ...current,
      fields: current.fields.filter((field) => field.id !== id),
    }));
    setCollapsed((current) => {
      const next = new Set(current);
      next.delete(id);
      return next;
    });
  };

  const toggleCollapsed = (id: string) => {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const handleSave = async () => {
    if (saveDisabled) {
      return;
    }
    setSaving(true);
    try {
      const saved = await onSaveForm(buildFormDefinition(draft));
      if (saved !== null) {
        const nextDraft: FormDraft = {
          formKey: saved.formKey,
          version: saved.version,
          fields: draft.fields.map(cloneField),
        };
        setDraft(nextDraft);
        setSnapshot(cloneDraft(nextDraft));
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDryRun = () => {
    const result = previewSanitizeAndRedact(
      generatedForm,
      buildPayloadFromValues(previewValues),
      previewActor.roles,
    );
    setDryRun(result);
    setPreviewErrors(result.problem?.errors ?? {});
  };

  const dryRunErrorCount = dryRun?.problem?.errors
    ? Object.values(dryRun.problem.errors).reduce(
        (total, messages) => total + messages.length,
        0,
      )
    : 0;

  return (
    <div className="form-studio-layout">
      <aside className="panel form-library-pane">
        <div className="form-pane-header">
          <div>
            <h3>Form Library</h3>
            <p>Saved Dual-Schema definitions for this tenant.</p>
          </div>
          <button
            type="button"
            className="secondary-button small"
            onClick={handleNewForm}
          >
            <Plus size={13} />
            New Form
          </button>
        </div>

        <div className="form-library-list">
          {sortedForms.length === 0 ? (
            <p className="palette-empty">
              No saved forms yet. Create one with + New Form.
            </p>
          ) : (
            sortedForms.map((form) => {
              const active =
                form.formKey === draft.formKey &&
                form.version === draft.version;
              const rbacCount = formRbacFieldCount(form);
              return (
                <div
                  key={`${form.formKey}@${form.version}`}
                  className={classNames(
                    "form-library-card",
                    active && "active",
                  )}
                >
                  <button
                    type="button"
                    className="form-library-card-main"
                    onClick={() => loadForm(form)}
                  >
                    <span className="form-library-card-title">
                      <code>{form.formKey}</code>
                      <span className="version-chip">
                        v{form.version}
                      </span>
                    </span>
                    <span className="form-library-card-meta">
                      <span>{formFieldCount(form)} fields</span>
                      {rbacCount > 0 && (
                        <span className="rbac-meta">
                          <LockKeyhole size={10} />
                          {rbacCount} RBAC
                        </span>
                      )}
                    </span>
                  </button>
                  {active && (
                    <button
                      type="button"
                      className="secondary-button small new-version-button"
                      onClick={handleNewVersion}
                    >
                      <Plus size={12} />
                      New Version (+1)
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>
      </aside>

      <section className="panel form-editor-pane">
        <div className="panel-toolbar form-studio-toolbar">
          <div className="form-metadata-row">
            <label className="studio-field form-key-field">
              <span>Form Key</span>
              <input
                value={draft.formKey}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    formKey: event.target.value,
                  }))
                }
                className={classNames(
                  !formKeyValid && "input-invalid",
                )}
                placeholder="vendor-intake"
                autoComplete="off"
                aria-invalid={!formKeyValid}
              />
              {!formKeyValid && (
                <small className="inline-field-error">
                  Use a lowercase slug: a-z, 0-9, hyphen or underscore;
                  start with a letter or digit.
                </small>
              )}
            </label>
            <label className="studio-field form-version-field">
              <span>Version</span>
              <input
                type="number"
                min={1}
                step={1}
                value={
                  Number.isFinite(draft.version)
                    ? String(draft.version)
                    : ""
                }
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    version:
                      event.target.value === ""
                        ? Number.NaN
                        : Number(event.target.value),
                  }))
                }
                className={classNames(
                  !versionValid && "input-invalid",
                )}
                aria-invalid={!versionValid}
              />
              {!versionValid && (
                <small className="inline-field-error">
                  Version must be an integer ≥ 1.
                </small>
              )}
            </label>
            <div className="dirty-indicator-slot">
              <span
                className={classNames(
                  "dirty-indicator",
                  isDirty ? "dirty" : "clean",
                )}
              >
                {isDirty ? "Unsaved changes" : "Saved snapshot"}
              </span>
            </div>
          </div>
          <div className="toolbar-actions">
            <button
              type="button"
              className="secondary-button"
              onClick={() => onNavigateDesigner?.()}
              disabled={onNavigateDesigner === undefined}
            >
              Open in DAG Designer →
            </button>
            <button
              type="button"
              className="primary-button"
              onClick={() => void handleSave()}
              disabled={saveDisabled}
            >
              <Save size={14} />
              {saving
                ? "Saving…"
                : "Save Form (POST /api/v1/forms)"}
            </button>
          </div>
        </div>

        <div className="form-fields-toolbar">
          <div>
            <h3>Fields ({draft.fields.length})</h3>
            <p>
              Each field emits one JSON Schema property and one uiSchema
              Control.
            </p>
          </div>
          <button
            type="button"
            className="secondary-button small"
            onClick={addField}
          >
            <Plus size={13} />
            Add Field
          </button>
        </div>

        {validation.all.length > 0 && (
          <div className="alert alert-error form-validation-summary">
            <XCircle size={15} />
            <div className="alert-body">
              <strong>
                {validation.all.length} field validation issue
                {validation.all.length === 1 ? "" : "s"}
              </strong>
              <ul>
                {validation.all.map((issue) => (
                  <li key={issue}>{issue}</li>
                ))}
              </ul>
            </div>
          </div>
        )}

        <div className="field-card-list">
          {draft.fields.length === 0 ? (
            <div className="empty-state compact">
              <FileCode2 size={18} />
              <div>
                <strong>No fields yet</strong>
                <p>Add a field to generate the Dual-Schema contract.</p>
              </div>
            </div>
          ) : (
            draft.fields.map((field, index) => (
              <FieldEditorCard
                key={field.id}
                field={field}
                index={index}
                total={draft.fields.length}
                collapsed={collapsed.has(field.id)}
                issues={validation.byField.get(field.id) ?? []}
                onChange={(patch) => updateField(field.id, patch)}
                onMoveUp={() => moveField(index, -1)}
                onMoveDown={() => moveField(index, 1)}
                onDuplicate={() => duplicateField(field.id)}
                onDelete={() => deleteField(field.id)}
                onToggleCollapsed={() => toggleCollapsed(field.id)}
              />
            ))
          )}
        </div>
      </section>

      <aside className="panel form-preview-pane">
        <div className="studio-subtabs" role="tablist" aria-label="Form preview">
          <button
            type="button"
            role="tab"
            aria-selected={previewTab === "preview"}
            className={classNames(
              "studio-subtab",
              previewTab === "preview" && "active",
            )}
            onClick={() => setPreviewTab("preview")}
          >
            Live Preview
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={previewTab === "json"}
            className={classNames(
              "studio-subtab",
              previewTab === "json" && "active",
            )}
            onClick={() => setPreviewTab("json")}
          >
            JSON Schema
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={previewTab === "ui"}
            className={classNames(
              "studio-subtab",
              previewTab === "ui" && "active",
            )}
            onClick={() => setPreviewTab("ui")}
          >
            UI Schema
          </button>
        </div>

        {previewTab === "preview" && (
          <div className="form-preview-body">
            <div className="persona-simulator">
              <span className="simulator-label">Simulate Persona</span>
              <div className="persona-option-row">
                {PERSONAS.map((persona) => (
                  <button
                    key={persona.name}
                    type="button"
                    className={classNames(
                      "persona-option",
                      persona.name === previewPersona.name && "active",
                    )}
                    onClick={() => setPreviewPersonaName(persona.name)}
                  >
                    {persona.displayName}
                  </button>
                ))}
              </div>
              <p>
                <code>{previewActor.roles.join(", ")}</code> · writes are
                stripped by <code>x-write-roles</code>, reads by{" "}
                <code>x-read-roles</code>.
              </p>
            </div>

            <DualSchemaForm
              form={generatedForm}
              actor={previewActor}
              values={previewValues}
              onChange={setPreviewValues}
              errors={previewErrors}
            />

            <div className="dry-run-bar">
              <button
                type="button"
                className="primary-button"
                onClick={handleDryRun}
              >
                <FlaskConical size={14} />
                Validate, Sanitize &amp; Redact Dry Run
              </button>
              {dryRun !== null && (
                <span
                  className={classNames(
                    "dry-run-status",
                    dryRun.problem === null ? "valid" : "invalid",
                  )}
                >
                  {dryRun.problem === null ? (
                    <>
                      <Check size={12} />
                      Valid · ready to store
                    </>
                  ) : (
                    <>
                      <XCircle size={12} />
                      {dryRunErrorCount} validation error
                      {dryRunErrorCount === 1 ? "" : "s"}
                    </>
                  )}
                </span>
              )}
            </div>

            {dryRun !== null && (
              <>
                <div className="dry-run-findings">
                  <span className="findings-label">
                    Sanitize-before-validate
                  </span>
                  {dryRun.strippedPaths.length === 0 ? (
                    <span className="findings-empty">
                      No paths stripped.
                    </span>
                  ) : (
                    <span className="stripped-paths">
                      {dryRun.strippedPaths.map((path) => (
                        <code key={path}>{path}</code>
                      ))}
                    </span>
                  )}
                </div>

                {dryRun.problem?.errors !== undefined &&
                  Object.keys(dryRun.problem.errors).length > 0 && (
                    <div className="problem-errors">
                      {Object.entries(dryRun.problem.errors).map(
                        ([pointer, messages]) => (
                          <div
                            className="problem-error-row"
                            key={pointer}
                          >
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

                <div className="dry-run-grid">
                  <JsonPanel
                    title="What Gets Stored (sanitized)"
                    subtitle="After x-write-roles stripping"
                    value={dryRun.sanitized}
                    maxHeight={240}
                  />
                  <JsonPanel
                    title="What This Persona Reads Back"
                    subtitle="After x-read-roles redaction"
                    value={dryRun.readBack}
                    maxHeight={240}
                  />
                </div>
              </>
            )}
          </div>
        )}

        {previewTab === "json" && (
          <JsonPanel
            title="Generated JSON Schema"
            subtitle="Draft 2020-12 · regenerated from the field cards"
            value={jsonSchema}
            maxHeight={640}
          />
        )}

        {previewTab === "ui" && (
          <JsonPanel
            title="Generated UI Schema"
            subtitle="VerticalLayout controls in field order"
            value={uiSchema}
            maxHeight={640}
          />
        )}
      </aside>
    </div>
  );
}