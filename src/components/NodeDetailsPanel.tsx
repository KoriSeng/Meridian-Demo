import { useEffect, useMemo, useState } from "react";
import {
  Braces,
  Copy,
  FileInput,
  Flag,
  GitBranch,
  Plus,
  Sparkles,
  Trash2,
  Zap,
} from "lucide-react";
import type {
  ActivityDescriptor,
  DualSchemaFormDefinition,
  WorkflowDefinitionDocument,
  WorkflowNode,
} from "../meridian";
import {
  collectUpstreamOutputChips,
  edgeId,
  findActivity,
  isValidNodeId,
  removeNode,
  renameNode,
  schemaProperties,
  toSnakeCase,
  uniqueNodeId,
} from "../meridian";
import type { FormVersionPayload } from "../api/types";
import { JsonPanel } from "./JsonPanel";
import { classNames, humanizeField } from "../lib/format";

type DetailsTab = "details" | "execution" | "canvas" | "activities";

interface NodeDetailsPanelProps {
  definition: WorkflowDefinitionDocument;
  activities: ActivityDescriptor[];
  forms: FormVersionPayload[];
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  tabSignal: number;
  onChange: (definition: WorkflowDefinitionDocument) => void;
  onSelectNode: (nodeId: string | null) => void;
  onSelectEdge: (edgeId: string | null) => void;
  onNotify: (title: string, message: string) => void;
}

const ROLE_PRESETS = [
  "procurement.analyst",
  "risk.officer",
  "tenant.admin",
];

const CONDITION_SNIPPETS = [">= 70", "=== true", '=== "approve"', "&&"];
const TRANSFORM_SNIPPETS = [
  ".trim().toUpperCase()",
  ".trim().toLowerCase()",
  "+ ' - ' +",
  "Number(...)",
  ".length",
];

export function NodeDetailsPanel({
  definition,
  activities,
  forms,
  selectedNodeId,
  selectedEdgeId,
  tabSignal,
  onChange,
  onSelectNode,
  onSelectEdge,
  onNotify,
}: NodeDetailsPanelProps) {
  const [tab, setTab] = useState<DetailsTab>("details");
  const [nodeIdDraft, setNodeIdDraft] = useState("");
  const [customRole, setCustomRole] = useState("");
  const [customBindingKey, setCustomBindingKey] = useState("");
  const [customBindingExpression, setCustomBindingExpression] = useState("");

  useEffect(() => {
    if (selectedNodeId !== null || selectedEdgeId !== null) {
      setTab("details");
    }
  }, [selectedNodeId, selectedEdgeId, tabSignal]);

  const selectedNode =
    selectedNodeId !== null
      ? definition.execution.nodes[selectedNodeId]
      : undefined;

  useEffect(() => {
    setNodeIdDraft(selectedNodeId ?? "");
  }, [selectedNodeId]);

  const selectedEdgeIndex = useMemo(() => {
    if (selectedEdgeId === null) {
      return -1;
    }
    return definition.execution.edges.findIndex(
      (edge, index) =>
        edgeId(edge.from, edge.to, index) === selectedEdgeId,
    );
  }, [definition.execution.edges, selectedEdgeId]);

  const selectedEdge =
    selectedEdgeIndex >= 0
      ? definition.execution.edges[selectedEdgeIndex]
      : undefined;

  const formCatalog = forms as DualSchemaFormDefinition[];

  const patchNode = (nodeId: string, patch: Partial<WorkflowNode>) => {
    const current = definition.execution.nodes[nodeId];
    if (current === undefined) {
      return;
    }
    onChange({
      ...definition,
      execution: {
        ...definition.execution,
        nodes: {
          ...definition.execution.nodes,
          [nodeId]: { ...current, ...patch },
        },
      },
    });
  };

  const updateInputMap = (
    nodeId: string,
    field: string,
    expression: string,
    options: { pruneEmpty?: boolean } = {},
  ) => {
    const current = definition.execution.nodes[nodeId];
    if (current === undefined) {
      return;
    }
    const inputMap = { ...(current.inputMap ?? {}) };
    if (expression.trim() === "") {
      delete inputMap[field];
    } else {
      inputMap[field] = expression;
    }

    const nextNode: WorkflowNode = { ...current, inputMap };
    if (options.pruneEmpty === true && Object.keys(inputMap).length === 0) {
      delete nextNode.inputMap;
    }

    onChange({
      ...definition,
      execution: {
        ...definition.execution,
        nodes: {
          ...definition.execution.nodes,
          [nodeId]: nextNode,
        },
      },
    });
  };

  const updateOutputMap = (
    nodeId: string,
    field: string,
    expression: string,
    options: { removeEmpty?: boolean } = {},
  ) => {
    const current = definition.execution.nodes[nodeId];
    if (current === undefined) {
      return;
    }
    const outputMap = { ...(current.outputMap ?? {}) };
    if (options.removeEmpty === true && expression.trim() === "") {
      delete outputMap[field];
    } else {
      outputMap[field] = expression;
    }
    patchNode(nodeId, { outputMap });
  };

  const removeOutputField = (nodeId: string, field: string) => {
    const current = definition.execution.nodes[nodeId];
    if (current === undefined) {
      return;
    }
    const outputMap = { ...(current.outputMap ?? {}) };
    delete outputMap[field];
    patchNode(nodeId, { outputMap });
  };

  const renameOutputField = (
    nodeId: string,
    oldField: string,
    requestedField: string,
  ) => {
    const current = definition.execution.nodes[nodeId];
    if (current === undefined) {
      return;
    }
    const newField = requestedField.trim();
    if (newField.length === 0 || newField === oldField) {
      return;
    }
    const outputMap = { ...(current.outputMap ?? {}) };
    if (!(oldField in outputMap)) {
      return;
    }
    if (newField in outputMap) {
      onNotify(
        "Rename rejected",
        `Output field '${newField}' already exists on this transform.`,
      );
      return;
    }
    const renamed: Record<string, string> = {};
    for (const [field, expression] of Object.entries(outputMap)) {
      renamed[field === oldField ? newField : field] = expression;
    }
    patchNode(nodeId, { outputMap: renamed });
  };

  const handleRename = () => {
    if (selectedNodeId === null) {
      return;
    }
    try {
      const next = renameNode(definition, selectedNodeId, nodeIdDraft);
      onChange(next);
      onSelectNode(nodeIdDraft.trim());
      onNotify(
        "Node renamed",
        `${selectedNodeId} → ${nodeIdDraft.trim()}. Downstream step references were updated.`,
      );
    } catch (error) {
      onNotify(
        "Rename rejected",
        error instanceof Error ? error.message : "Unable to rename node.",
      );
    }
  };

  const handleDuplicate = () => {
    if (selectedNodeId === null || selectedNode === undefined) {
      return;
    }
    const newId = uniqueNodeId(
      toSnakeCase(`${selectedNodeId}_copy`),
      definition.execution.nodes,
    );
    const sourcePosition =
      definition.canvas.nodes?.[selectedNodeId]?.position ?? { x: 0, y: 0 };
    onChange({
      ...definition,
      execution: {
        ...definition.execution,
        nodes: {
          ...definition.execution.nodes,
          [newId]: structuredClone(selectedNode),
        },
      },
      canvas: {
        ...definition.canvas,
        nodes: {
          ...(definition.canvas.nodes ?? {}),
          [newId]: {
            position: {
              x: sourcePosition.x + 60,
              y: sourcePosition.y + 60,
            },
          },
        },
      },
    });
    onSelectNode(newId);
  };

  const handleDeleteNode = () => {
    if (selectedNodeId === null) {
      return;
    }
    onChange(removeNode(definition, selectedNodeId));
    onSelectNode(null);
  };

  const patchEdge = (patch: Partial<{ from: string; to: string; when?: string }>) => {
    if (selectedEdgeIndex < 0 || selectedEdge === undefined) {
      return;
    }
    const edges = definition.execution.edges.map((edge, index) =>
      index === selectedEdgeIndex ? { ...edge, ...patch } : edge,
    );
    onChange({
      ...definition,
      execution: { ...definition.execution, edges },
    });
  };

  const clearEdgeCondition = () => {
    if (selectedEdgeIndex < 0 || selectedEdge === undefined) {
      return;
    }
    const edges = definition.execution.edges.map((edge, index) => {
      if (index !== selectedEdgeIndex) {
        return edge;
      }
      const next = { ...edge };
      delete next.when;
      return next;
    });
    onChange({
      ...definition,
      execution: { ...definition.execution, edges },
    });
  };

  const deleteSelectedEdge = () => {
    if (selectedEdgeIndex < 0) {
      return;
    }
    onChange({
      ...definition,
      execution: {
        ...definition.execution,
        edges: definition.execution.edges.filter(
          (_edge, index) => index !== selectedEdgeIndex,
        ),
      },
    });
    onSelectEdge(null);
  };

  const appendCondition = (snippet: string) => {
    const current = selectedEdge?.when?.trim() ?? "";
    patchEdge({ when: current.length === 0 ? snippet : `${current} ${snippet}` });
  };

  const tabs: Array<{ id: DetailsTab; label: string }> = [
    { id: "details", label: "Details" },
    { id: "execution", label: "Execution JSON" },
    { id: "canvas", label: "Canvas JSON" },
    { id: "activities", label: "Activity Catalog" },
  ];

  return (
    <aside className="side-panel blueprint-details">
      <div className="side-tabs details-tabs" role="tablist" aria-label="Blueprint details">
        {tabs.map((entry) => (
          <button
            key={entry.id}
            type="button"
            role="tab"
            aria-selected={tab === entry.id}
            className={classNames("side-tab", tab === entry.id && "active")}
            onClick={() => setTab(entry.id)}
          >
            {entry.label}
          </button>
        ))}
      </div>

      <div className="side-tab-content details-scroll">
        {tab === "execution" && (
          <JsonPanel
            title="execution"
            subtitle="Engine-owned DAG · immutable snapshot per run version"
            value={definition.execution}
            maxHeight={620}
          />
        )}

        {tab === "canvas" && (
          <JsonPanel
            title="canvas"
            subtitle="Designer-owned positions & viewport · opaque to the engine"
            value={definition.canvas}
            maxHeight={620}
          />
        )}

        {tab === "activities" && (
          <div className="activity-catalog">
            <div className="catalog-heading">
              <Braces size={16} />
              <div>
                <h3>Activity Catalog</h3>
                <p>
                  Typed activity contracts and their auto-generated JSON
                  Schemas.
                </p>
              </div>
            </div>
            {activities.map((activity) => (
              <article key={activity.key} className="activity-card">
                <header>
                  <div>
                    <h4>{activity.displayName}</h4>
                    <code>{activity.key}</code>
                  </div>
                  <span className="category-badge">{activity.category}</span>
                </header>
                <JsonPanel
                  title="inputSchema"
                  value={activity.inputSchema}
                  maxHeight={200}
                />
                <JsonPanel
                  title="outputSchema"
                  value={activity.outputSchema}
                  maxHeight={200}
                />
              </article>
            ))}
          </div>
        )}

        {tab === "details" && selectedNode !== undefined && (
          <NodeDetails
            definition={definition}
            activities={activities}
            forms={formCatalog}
            nodeId={selectedNodeId as string}
            node={selectedNode}
            nodeIdDraft={nodeIdDraft}
            setNodeIdDraft={setNodeIdDraft}
            customRole={customRole}
            setCustomRole={setCustomRole}
            customBindingKey={customBindingKey}
            setCustomBindingKey={setCustomBindingKey}
            customBindingExpression={customBindingExpression}
            setCustomBindingExpression={setCustomBindingExpression}
            onRename={handleRename}
            onDuplicate={handleDuplicate}
            onDelete={handleDeleteNode}
            onSetEntry={() =>
              onChange({
                ...definition,
                execution: {
                  ...definition.execution,
                  entryNodeId: selectedNodeId as string,
                },
              })
            }
            onPatchNode={patchNode}
            onUpdateInputMap={updateInputMap}
            onUpdateOutputMap={updateOutputMap}
            onRenameOutputField={renameOutputField}
            onRemoveOutputField={removeOutputField}
            onNotify={onNotify}
          />
        )}

        {tab === "details" && selectedNode === undefined && selectedEdge !== undefined && (
          <EdgeDetails
            definition={definition}
            activities={activities}
            forms={formCatalog}
            edge={selectedEdge}
            onPatchEdge={patchEdge}
            onAppendCondition={appendCondition}
            onClearCondition={clearEdgeCondition}
            onDelete={deleteSelectedEdge}
          />
        )}

        {tab === "details" &&
          selectedNode === undefined &&
          selectedEdge === undefined && (
            <GraphSummary
              definition={definition}
              onEntryChange={(entryNodeId) =>
                onChange({
                  ...definition,
                  execution: {
                    ...definition.execution,
                    entryNodeId,
                  },
                })
              }
            />
          )}
      </div>
    </aside>
  );
}

interface NodeDetailsProps {
  definition: WorkflowDefinitionDocument;
  activities: ActivityDescriptor[];
  forms: DualSchemaFormDefinition[];
  nodeId: string;
  node: WorkflowNode;
  nodeIdDraft: string;
  setNodeIdDraft: (value: string) => void;
  customRole: string;
  setCustomRole: (value: string) => void;
  customBindingKey: string;
  setCustomBindingKey: (value: string) => void;
  customBindingExpression: string;
  setCustomBindingExpression: (value: string) => void;
  onRename: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onSetEntry: () => void;
  onPatchNode: (nodeId: string, patch: Partial<WorkflowNode>) => void;
  onUpdateInputMap: (
    nodeId: string,
    field: string,
    expression: string,
    options?: { pruneEmpty?: boolean },
  ) => void;
  onUpdateOutputMap: (
    nodeId: string,
    field: string,
    expression: string,
    options?: { removeEmpty?: boolean },
  ) => void;
  onRenameOutputField: (
    nodeId: string,
    oldField: string,
    newField: string,
  ) => void;
  onRemoveOutputField: (nodeId: string, field: string) => void;
  onNotify: (title: string, message: string) => void;
}

function NodeDetails({
  definition,
  activities,
  forms,
  nodeId,
  node,
  nodeIdDraft,
  setNodeIdDraft,
  customRole,
  setCustomRole,
  customBindingKey,
  setCustomBindingKey,
  customBindingExpression,
  setCustomBindingExpression,
  onRename,
  onDuplicate,
  onDelete,
  onSetEntry,
  onPatchNode,
  onUpdateInputMap,
  onUpdateOutputMap,
  onRenameOutputField,
  onRemoveOutputField,
  onNotify,
}: NodeDetailsProps) {
  const isEntry = definition.execution.entryNodeId === nodeId;
  const activity = findActivity(activities, node.activityKey);
  const inputProperties = schemaProperties(activity?.inputSchema);
  const schemaInputNames = Object.keys(inputProperties);
  const customBindings = Object.keys(node.inputMap ?? {}).filter(
    (field) => !schemaInputNames.includes(field),
  );
  const upstreamChips = collectUpstreamOutputChips(
    definition,
    nodeId,
    activities,
    forms,
  );

  const formOptions = useMemo(() => {
    const seen = new Set<string>();
    return forms.filter((form) => {
      const key = `${form.formKey}@${form.version}`;
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    });
  }, [forms]);

  const currentFormValue = `${node.formKey ?? ""}@${node.formVersion ?? 1}`;
  const formIsKnown = formOptions.some(
    (form) => `${form.formKey}@${form.version}` === currentFormValue,
  );

  const roles = node.assigneeRoles ?? [];
  const [focusedBinding, setFocusedBinding] = useState<string | null>(null);
  const [customExpressionFocused, setCustomExpressionFocused] =
    useState(false);
  const [focusedOutputField, setFocusedOutputField] = useState<
    string | null
  >(null);
  const [customOutputFocused, setCustomOutputFocused] = useState(false);
  const [newOutputKey, setNewOutputKey] = useState("");
  const [newOutputExpression, setNewOutputExpression] = useState("");
  const [focusedPrefillField, setFocusedPrefillField] = useState<
    string | null
  >(null);
  const [prefillDraftKey, setPrefillDraftKey] = useState("");
  const [prefillDraftExpression, setPrefillDraftExpression] = useState("");
  const [prefillDraftFocused, setPrefillDraftFocused] = useState(false);

  const outputMap = node.outputMap ?? {};
  const outputFieldNames = Object.keys(outputMap);
  const selectedForm = forms.find(
    (form) =>
      form.formKey === node.formKey && form.version === node.formVersion,
  );
  const prefillProperties = schemaProperties(selectedForm?.jsonSchema);
  const prefillFieldNames = Object.keys(prefillProperties);
  const prefillKeys = Object.keys(node.inputMap ?? {});
  const customPrefillKeys = prefillKeys.filter(
    (field) => !prefillFieldNames.includes(field),
  );
  const [prefillOpen, setPrefillOpen] = useState(prefillKeys.length > 0);

  useEffect(() => {
    setFocusedBinding(null);
    setCustomExpressionFocused(false);
    setFocusedOutputField(null);
    setCustomOutputFocused(false);
    setFocusedPrefillField(null);
    setPrefillDraftFocused(false);
    setPrefillOpen(Object.keys(node.inputMap ?? {}).length > 0);
    // Only reset transient editor state when a different node is selected.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodeId]);

  const addOutputField = () => {
    const key = newOutputKey.trim();
    if (key.length === 0) {
      return;
    }
    if (key in outputMap) {
      onNotify(
        "Duplicate output field",
        `Output field '${key}' already exists on this transform.`,
      );
      return;
    }
    onUpdateOutputMap(nodeId, key, newOutputExpression);
    setNewOutputKey("");
    setNewOutputExpression("");
  };

  const appendToOutputExpression = (text: string) => {
    if (
      focusedOutputField !== null &&
      outputFieldNames.includes(focusedOutputField)
    ) {
      onUpdateOutputMap(
        nodeId,
        focusedOutputField,
        `${outputMap[focusedOutputField] ?? ""}${text}`,
      );
      return;
    }
    if (customOutputFocused) {
      setNewOutputExpression((current) => `${current}${text}`);
      return;
    }
    const firstField = outputFieldNames[0];
    if (firstField !== undefined) {
      onUpdateOutputMap(
        nodeId,
        firstField,
        `${outputMap[firstField] ?? ""}${text}`,
      );
      return;
    }
    if (newOutputKey.trim().length > 0 || newOutputExpression.length > 0) {
      setNewOutputExpression((current) => `${current}${text}`);
      return;
    }
    setNewOutputExpression(text);
  };

  const insertPrefillChip = (chip: string) => {
    if (
      focusedPrefillField !== null &&
      (prefillFieldNames.includes(focusedPrefillField) ||
        customPrefillKeys.includes(focusedPrefillField))
    ) {
      onUpdateInputMap(nodeId, focusedPrefillField, chip, {
        pruneEmpty: true,
      });
      return;
    }
    if (prefillDraftFocused) {
      setPrefillDraftExpression((current) => `${current}${chip}`);
      return;
    }
    const firstEmpty = prefillFieldNames.find(
      (field) => (node.inputMap?.[field] ?? "").trim() === "",
    );
    if (firstEmpty !== undefined) {
      onUpdateInputMap(nodeId, firstEmpty, chip, { pruneEmpty: true });
      return;
    }
    if (prefillDraftKey.trim().length > 0) {
      setPrefillDraftExpression(chip);
      return;
    }
    onNotify(
      "Choose a pre-fill field",
      "Focus a pre-fill expression or enter a custom field name before inserting a variable.",
    );
  };

  const addPrefillBinding = () => {
    const key = prefillDraftKey.trim();
    if (key.length === 0) {
      return;
    }
    onUpdateInputMap(nodeId, key, prefillDraftExpression.trim(), {
      pruneEmpty: true,
    });
    setPrefillDraftKey("");
    setPrefillDraftExpression("");
  };

  const toggleRole = (role: string) => {
    const nextRoles = roles.includes(role)
      ? roles.filter((candidate) => candidate !== role)
      : [...roles, role];
    onPatchNode(nodeId, { assigneeRoles: nextRoles });
  };

  const addCustomRole = () => {
    const role = customRole.trim();
    if (role.length === 0 || roles.includes(role)) {
      return;
    }
    onPatchNode(nodeId, { assigneeRoles: [...roles, role] });
    setCustomRole("");
  };

  const addCustomBinding = () => {
    const key = customBindingKey.trim();
    if (key.length === 0) {
      return;
    }
    onUpdateInputMap(nodeId, key, customBindingExpression.trim());
    setCustomBindingKey("");
    setCustomBindingExpression("");
  };

  return (
    <div className="details-body">
      <section className="details-section">
        <div className="details-section-heading">
          <div>
            <h3>
              {node.type === "human.form"
                ? "Human Form Node"
                : node.type === "transform"
                  ? "Pure Transform Node"
                  : "Activity Node"}
            </h3>
            <code>{nodeId}</code>
          </div>
          {isEntry && <span className="node-entry-pill">ENTRY</span>}
        </div>

        <label className="details-field">
          <span className="details-label">Node ID</span>
          <div className="details-inline-input">
            <input
              value={nodeIdDraft}
              onChange={(event) => setNodeIdDraft(event.target.value)}
              spellCheck={false}
            />
            <button
              type="button"
              className="secondary-button small"
              onClick={onRename}
              disabled={
                nodeIdDraft.trim() === nodeId ||
                !isValidNodeId(nodeIdDraft.trim())
              }
            >
              Apply
            </button>
          </div>
          <small className="details-hint">
            Renaming rewrites entry, wires, canvas and downstream step
            references.
          </small>
        </label>

        <div className="details-actions">
          <button
            type="button"
            className="secondary-button small"
            onClick={onSetEntry}
            disabled={isEntry}
          >
            <Flag size={12} />
            Set as Entry
          </button>
          <button
            type="button"
            className="secondary-button small"
            onClick={onDuplicate}
          >
            <Copy size={12} />
            Duplicate
          </button>
          <button
            type="button"
            className="secondary-button small danger-button"
            onClick={onDelete}
          >
            <Trash2 size={12} />
            Delete
          </button>
        </div>
      </section>

      {node.type === "human.form" && (
        <section className="details-section">
          <h4>
            <FileInput size={14} />
            Form binding
          </h4>
          <label className="details-field">
            <span className="details-label">Form</span>
            <select
              value={formIsKnown ? currentFormValue : "__custom__"}
              onChange={(event) => {
                const value = event.target.value;
                if (value === "__custom__") {
                  return;
                }
                const [formKey, version] = value.split("@");
                onPatchNode(nodeId, {
                  formKey,
                  formVersion: Number(version),
                });
              }}
            >
              {formOptions.map((form) => (
                <option
                  key={`${form.formKey}@${form.version}`}
                  value={`${form.formKey}@${form.version}`}
                >
                  {form.formKey} (v{form.version})
                </option>
              ))}
              <option value="__custom__">Custom key / version…</option>
            </select>
          </label>
          <div className="details-grid-2">
            <label className="details-field">
              <span className="details-label">Form key</span>
              <input
                value={node.formKey ?? ""}
                onChange={(event) =>
                  onPatchNode(nodeId, { formKey: event.target.value })
                }
              />
            </label>
            <label className="details-field">
              <span className="details-label">Version</span>
              <input
                type="number"
                min={1}
                value={node.formVersion ?? 1}
                onChange={(event) =>
                  onPatchNode(nodeId, {
                    formVersion: Number(event.target.value),
                  })
                }
              />
            </label>
          </div>

          <div className="details-field">
            <span className="details-label">Assignee Roles</span>
            <div className="role-pill-row">
              {ROLE_PRESETS.map((role) => (
                <button
                  key={role}
                  type="button"
                  className={classNames(
                    "role-pill",
                    roles.includes(role) && "active",
                  )}
                  onClick={() => toggleRole(role)}
                >
                  {role}
                </button>
              ))}
              {roles
                .filter((role) => !ROLE_PRESETS.includes(role))
                .map((role) => (
                  <button
                    key={role}
                    type="button"
                    className="role-pill active custom"
                    onClick={() => toggleRole(role)}
                    title="Remove custom role"
                  >
                    {role} ×
                  </button>
                ))}
            </div>
            <div className="details-inline-input">
              <input
                value={customRole}
                onChange={(event) => setCustomRole(event.target.value)}
                placeholder="custom.role"
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    addCustomRole();
                  }
                }}
              />
              <button
                type="button"
                className="secondary-button small"
                onClick={addCustomRole}
              >
                <Plus size={12} />
                Add
              </button>
            </div>
          </div>
        </section>
      )}

      {node.type === "human.form" && (
        <section className="details-section">
          <details
            className="prefill-details"
            open={prefillOpen}
            onToggle={(event) => setPrefillOpen(event.currentTarget.open)}
          >
            <summary className="prefill-summary">
              <span>
                Pre-fill Input Map (<code>inputMap</code>)
              </span>
              <span className="prefill-count">{prefillKeys.length}</span>
            </summary>
            <div className="prefill-body">
              <p className="details-hint">
                Bind upstream outputs to form fields. Values are evaluated
                when the run suspends and persisted on <code>step.input</code>.
              </p>

              {prefillFieldNames.map((field) => {
                const schema = prefillProperties[field];
                const expression = node.inputMap?.[field] ?? "";
                return (
                  <div key={field} className="binding-row">
                    <div className="binding-row-header">
                      <span>{humanizeField(field)}</span>
                      <code>
                        {typeof schema?.type === "string"
                          ? schema.type
                          : "any"}
                      </code>
                    </div>
                    <input
                      className="binding-input"
                      value={expression}
                      placeholder="steps.normalize_vendor.output.normalizedCompany"
                      onFocus={() => {
                        setFocusedPrefillField(field);
                        setPrefillDraftFocused(false);
                      }}
                      onChange={(event) =>
                        onUpdateInputMap(nodeId, field, event.target.value, {
                          pruneEmpty: true,
                        })
                      }
                    />
                  </div>
                );
              })}

              {customPrefillKeys.map((field) => (
                <div key={field} className="binding-row custom">
                  <div className="binding-row-header">
                    <span>{field}</span>
                    <button
                      type="button"
                      className="icon-button tiny"
                      onClick={() =>
                        onUpdateInputMap(nodeId, field, "", {
                          pruneEmpty: true,
                        })
                      }
                      title="Remove pre-fill binding"
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                  <input
                    className="binding-input"
                    value={node.inputMap?.[field] ?? ""}
                    placeholder="steps.node.output.field"
                    onFocus={() => {
                      setFocusedPrefillField(field);
                      setPrefillDraftFocused(false);
                    }}
                    onChange={(event) =>
                      onUpdateInputMap(nodeId, field, event.target.value, {
                        pruneEmpty: true,
                      })
                    }
                  />
                </div>
              ))}

              <div className="custom-binding-editor">
                <input
                  value={prefillDraftKey}
                  onChange={(event) =>
                    setPrefillDraftKey(event.target.value)
                  }
                  onFocus={() => setPrefillDraftFocused(false)}
                  placeholder="customField"
                />
                <input
                  value={prefillDraftExpression}
                  onChange={(event) =>
                    setPrefillDraftExpression(event.target.value)
                  }
                  onFocus={() => setPrefillDraftFocused(true)}
                  placeholder="steps.node.output.field"
                />
                <button
                  type="button"
                  className="secondary-button small"
                  onClick={addPrefillBinding}
                >
                  <Plus size={12} />
                  Add pre-fill
                </button>
              </div>

              {upstreamChips.length > 0 && (
                <div className="chip-section">
                  <span className="details-label">Upstream variables</span>
                  <div className="chip-row">
                    {upstreamChips.map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        className="variable-chip"
                        onClick={() => insertPrefillChip(chip)}
                      >
                        {chip}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </details>
        </section>
      )}

      {node.type === "activity" && (
        <>
          <section className="details-section">
            <h4>
              <Zap size={14} />
              Activity binding
            </h4>
            <label className="details-field">
              <span className="details-label">Activity</span>
              <select
                value={node.activityKey ?? ""}
                onChange={(event) =>
                  onPatchNode(nodeId, { activityKey: event.target.value })
                }
              >
                {!activities.some(
                  (candidate) => candidate.key === node.activityKey,
                ) && (
                  <option value={node.activityKey ?? ""}>
                    {node.activityKey ?? "Select activity…"}
                  </option>
                )}
                {activities.map((candidate) => (
                  <option key={candidate.key} value={candidate.key}>
                    {candidate.displayName} · {candidate.key}
                  </option>
                ))}
              </select>
            </label>

            <div className="details-grid-2">
              <label className="details-field">
                <span className="details-label">Max attempts</span>
                <input
                  type="number"
                  min={1}
                  value={node.retry?.maxAttempts ?? 1}
                  onChange={(event) =>
                    onPatchNode(nodeId, {
                      retry: {
                        maxAttempts: Number(event.target.value),
                        backoffSeconds: node.retry?.backoffSeconds ?? 0,
                      },
                    })
                  }
                />
              </label>
              <label className="details-field">
                <span className="details-label">Backoff seconds</span>
                <input
                  type="number"
                  min={0}
                  value={node.retry?.backoffSeconds ?? 0}
                  onChange={(event) =>
                    onPatchNode(nodeId, {
                      retry: {
                        maxAttempts: node.retry?.maxAttempts ?? 1,
                        backoffSeconds: Number(event.target.value),
                      },
                    })
                  }
                />
              </label>
            </div>
          </section>

          <section className="details-section">
            <h4>Input Map Bindings</h4>
            <p className="details-hint">
              Map activity inputs to upstream outputs. Click a variable chip
              to insert it.
            </p>

            {schemaInputNames.map((field) => {
              const schema = inputProperties[field];
              const required = Array.isArray(
                activity?.inputSchema.required,
              )
                ? (activity?.inputSchema.required as string[]).includes(field)
                : false;
              const expression = node.inputMap?.[field] ?? "";
              return (
                <div key={field} className="binding-row">
                  <div className="binding-row-header">
                    <span>
                      {humanizeField(field)}
                      {required && <span className="required-mark">*</span>}
                    </span>
                    <code>
                      {typeof schema?.type === "string" ? schema.type : "any"}
                    </code>
                  </div>
                  <input
                    className="binding-input"
                    value={expression}
                    placeholder="steps.upstream.output.field"
                    onFocus={() => {
                      setFocusedBinding(field);
                      setCustomExpressionFocused(false);
                    }}
                    onChange={(event) =>
                      onUpdateInputMap(nodeId, field, event.target.value)
                    }
                  />
                </div>
              );
            })}

            {customBindings.map((field) => (
              <div key={field} className="binding-row custom">
                <div className="binding-row-header">
                  <span>{field}</span>
                  <button
                    type="button"
                    className="icon-button tiny"
                    onClick={() => onUpdateInputMap(nodeId, field, "")}
                    title="Remove binding"
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
                <input
                  className="binding-input"
                  value={node.inputMap?.[field] ?? ""}
                  onFocus={() => {
                    setFocusedBinding(field);
                    setCustomExpressionFocused(false);
                  }}
                  onChange={(event) =>
                    onUpdateInputMap(nodeId, field, event.target.value)
                  }
                />
              </div>
            ))}

            <div className="custom-binding-editor">
              <input
                value={customBindingKey}
                onChange={(event) => setCustomBindingKey(event.target.value)}
                onFocus={() => setCustomExpressionFocused(false)}
                placeholder="customInput"
              />
              <input
                value={customBindingExpression}
                onChange={(event) =>
                  setCustomBindingExpression(event.target.value)
                }
                onFocus={() => setCustomExpressionFocused(true)}
                placeholder="steps.node.output.field"
              />
              <button
                type="button"
                className="secondary-button small"
                onClick={addCustomBinding}
              >
                <Plus size={12} />
                Add binding
              </button>
            </div>

            {upstreamChips.length > 0 && (
              <div className="chip-section">
                <span className="details-label">Upstream outputs</span>
                <div className="chip-row">
                  {upstreamChips.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      className="variable-chip"
                      onClick={() => {
                        if (customExpressionFocused) {
                          setCustomBindingExpression(chip);
                          return;
                        }
                        const focused =
                          focusedBinding !== null &&
                          (schemaInputNames.includes(focusedBinding) ||
                            customBindings.includes(focusedBinding))
                            ? focusedBinding
                            : undefined;
                        const firstEmpty = schemaInputNames.find(
                          (field) =>
                            (node.inputMap?.[field] ?? "").trim() === "",
                        );
                        const target =
                          focused ??
                          firstEmpty ??
                          (customBindingKey.trim().length > 0
                            ? customBindingKey.trim()
                            : undefined);
                        if (target === undefined) {
                          onNotify(
                            "Choose an input",
                            "Focus an input binding or enter a custom input name before inserting a variable.",
                          );
                          return;
                        }
                        onUpdateInputMap(nodeId, target, chip);
                      }}
                    >
                      {chip}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>
        </>
      )}

      {node.type === "transform" && (
        <section className="details-section">
          <h4>
            <Sparkles size={14} />
            Output Map (<code>outputMap</code>)
          </h4>
          <div className="transform-info-banner">
            <Sparkles size={14} />
            <p>
              Pure Jint transform produces a new immutable{" "}
              <code>steps.{nodeId}.output</code>. Prior step outputs are never
              mutated, preserving audit integrity.
            </p>
          </div>

          {outputFieldNames.length === 0 ? (
            <p className="details-hint">
              No output fields yet. Add one below.
            </p>
          ) : (
            outputFieldNames.map((field) => (
              <OutputFieldRow
                key={field}
                field={field}
                expression={outputMap[field] ?? ""}
                onFocus={() => {
                  setFocusedOutputField(field);
                  setCustomOutputFocused(false);
                }}
                onExpressionChange={(expression) =>
                  onUpdateOutputMap(nodeId, field, expression)
                }
                onRename={(nextField) =>
                  onRenameOutputField(nodeId, field, nextField)
                }
                onRemove={() => onRemoveOutputField(nodeId, field)}
              />
            ))
          )}

          <div className="custom-binding-editor">
            <input
              value={newOutputKey}
              onChange={(event) => setNewOutputKey(event.target.value)}
              onFocus={() => setCustomOutputFocused(false)}
              placeholder="derivedField"
            />
            <input
              value={newOutputExpression}
              onChange={(event) =>
                setNewOutputExpression(event.target.value)
              }
              onFocus={() => setCustomOutputFocused(true)}
              placeholder="steps.node.output.field"
            />
            <button
              type="button"
              className="secondary-button small"
              onClick={addOutputField}
            >
              <Plus size={12} />
              Add Output Field
            </button>
          </div>

          <div className="chip-section">
            <span className="details-label">Transform Helpers</span>
            <div className="transform-helper-row">
              {TRANSFORM_SNIPPETS.map((snippet) => (
                <button
                  key={snippet}
                  type="button"
                  className="snippet-chip"
                  onClick={() => appendToOutputExpression(snippet)}
                >
                  {snippet}
                </button>
              ))}
            </div>
          </div>

          {upstreamChips.length > 0 && (
            <div className="chip-section">
              <span className="details-label">Upstream variables</span>
              <div className="chip-row">
                {upstreamChips.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    className="variable-chip"
                    onClick={() => appendToOutputExpression(chip)}
                  >
                    {chip}
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

interface OutputFieldRowProps {
  field: string;
  expression: string;
  onFocus: () => void;
  onExpressionChange: (expression: string) => void;
  onRename: (field: string) => void;
  onRemove: () => void;
}

function OutputFieldRow({
  field,
  expression,
  onFocus,
  onExpressionChange,
  onRename,
  onRemove,
}: OutputFieldRowProps) {
  const [fieldDraft, setFieldDraft] = useState(field);

  useEffect(() => {
    setFieldDraft(field);
  }, [field]);

  const commitFieldName = () => {
    if (fieldDraft.trim() !== field) {
      onRename(fieldDraft);
    }
  };

  return (
    <div className="binding-row">
      <div className="binding-row-header">
        <input
          className="output-field-key-input"
          value={fieldDraft}
          aria-label={`Derived output field ${field}`}
          onChange={(event) => setFieldDraft(event.target.value)}
          onBlur={commitFieldName}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              commitFieldName();
              event.currentTarget.blur();
            } else if (event.key === "Escape") {
              setFieldDraft(field);
            }
          }}
          spellCheck={false}
        />
        <button
          type="button"
          className="icon-button tiny"
          onClick={onRemove}
          title="Remove output field"
        >
          <Trash2 size={11} />
        </button>
      </div>
      <input
        className="binding-input"
        value={expression}
        placeholder="steps.node.output.field"
        onFocus={onFocus}
        onChange={(event) => onExpressionChange(event.target.value)}
        spellCheck={false}
      />
    </div>
  );
}

interface EdgeDetailsProps {
  definition: WorkflowDefinitionDocument;
  activities: ActivityDescriptor[];
  forms: DualSchemaFormDefinition[];
  edge: { from: string; to: string; when?: string };
  onPatchEdge: (patch: Partial<{ from: string; to: string; when?: string }>) => void;
  onAppendCondition: (snippet: string) => void;
  onClearCondition: () => void;
  onDelete: () => void;
}

function EdgeDetails({
  definition,
  activities,
  forms,
  edge,
  onPatchEdge,
  onAppendCondition,
  onClearCondition,
  onDelete,
}: EdgeDetailsProps) {
  const chips = collectUpstreamOutputChips(
    definition,
    edge.from,
    activities,
    forms,
    { includeSelf: true },
  );

  return (
    <div className="details-body">
      <section className="details-section">
        <div className="details-section-heading">
          <div>
            <h3>
              <GitBranch size={14} />
              Exec Wire
            </h3>
            <code>
              {edge.from} → {edge.to}
            </code>
          </div>
        </div>

        <label className="details-field">
          <span className="details-label">When condition</span>
          <textarea
            rows={3}
            value={edge.when ?? ""}
            placeholder='Always run — e.g. steps.sanctions_check.output.riskScore >= 70'
            onChange={(event) => onPatchEdge({ when: event.target.value })}
          />
          <small className="details-hint">
            Empty means the wire always runs. Expressions support steps.*,
            input.*, actor.*, literals, comparisons and && / || / !.
          </small>
        </label>

        <div className="chip-row">
          {CONDITION_SNIPPETS.map((snippet) => (
            <button
              key={snippet}
              type="button"
              className="snippet-chip"
              onClick={() => onAppendCondition(snippet)}
            >
              {snippet}
            </button>
          ))}
        </div>

        <div className="details-actions">
          <button
            type="button"
            className="secondary-button small"
            onClick={onClearCondition}
            disabled={edge.when === undefined}
          >
            Always Run (clear condition)
          </button>
          <button
            type="button"
            className="secondary-button small danger-button"
            onClick={onDelete}
          >
            <Trash2 size={12} />
            Delete Wire
          </button>
        </div>
      </section>

      {chips.length > 0 && (
        <section className="details-section">
          <h4>Upstream variables</h4>
          <div className="chip-row">
            {chips.map((chip) => (
              <button
                key={chip}
                type="button"
                className="variable-chip"
                onClick={() => onAppendCondition(chip)}
              >
                {chip}
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function GraphSummary({
  definition,
  onEntryChange,
}: {
  definition: WorkflowDefinitionDocument;
  onEntryChange: (entryNodeId: string) => void;
}) {
  const nodeCount = Object.keys(definition.execution.nodes).length;
  const edgeCount = definition.execution.edges.length;
  const conditionalCount = definition.execution.edges.filter(
    (edge) => edge.when !== undefined && edge.when.trim() !== "",
  ).length;

  return (
    <div className="details-body">
      <section className="details-section">
        <h3>Blueprint Graph</h3>
        <div className="graph-stat-grid">
          <div>
            <span>definition</span>
            <code>{definition.definitionKey}</code>
          </div>
          <div>
            <span>version</span>
            <code>v{definition.version}</code>
          </div>
          <div>
            <span>nodes</span>
            <code>{nodeCount}</code>
          </div>
          <div>
            <span>wires</span>
            <code>{edgeCount}</code>
          </div>
          <div>
            <span>conditional</span>
            <code>{conditionalCount}</code>
          </div>
        </div>

        <label className="details-field">
          <span className="details-label">Entry Node</span>
          <select
            value={definition.execution.entryNodeId}
            onChange={(event) => onEntryChange(event.target.value)}
          >
            {Object.keys(definition.execution.nodes).map((nodeId) => (
              <option key={nodeId} value={nodeId}>
                {nodeId}
              </option>
            ))}
          </select>
        </label>
      </section>

      <section className="details-section">
        <h4>Blueprint Controls</h4>
        <ul className="hint-list">
          <li>Drag nodes from the palette, or click to spawn.</li>
          <li>Right-click the canvas to open the searchable spawn menu.</li>
          <li>Drag a white ▷ Exec pin to wire control flow.</li>
          <li>Click a wire to add a `when` condition.</li>
          <li>
            <kbd>Ctrl</kbd>+<kbd>Z</kbd> / <kbd>Ctrl</kbd>+<kbd>Y</kbd> undo /
            redo.
          </li>
          <li>
            <kbd>Delete</kbd> removes selected nodes or wires.
          </li>
        </ul>
      </section>
    </div>
  );
}