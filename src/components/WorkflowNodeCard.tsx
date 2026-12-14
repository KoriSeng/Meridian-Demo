import { memo } from "react";
import {
  Handle,
  Position,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import { Activity, AlertTriangle, FileInput, Sparkles, Zap } from "lucide-react";
import type {
  ActivityDescriptor,
  DualSchemaFormDefinition,
  WorkflowNode,
} from "../meridian/contracts";
import { schemaProperties } from "../meridian/blueprint";
import { StatusBadge } from "./StatusBadge";
import { classNames, humanizeField } from "../lib/format";

export interface WorkflowNodeViewData extends Record<string, unknown> {
  execution: WorkflowNode;
  label?: string;
  runStatus?: string;
  isCurrent?: boolean;
  isEntry?: boolean;
  errorCount?: number;
  activity?: ActivityDescriptor;
  form?: DualSchemaFormDefinition;
}

export type WorkflowFlowNode = Node<WorkflowNodeViewData>;

function NodeIcon({ type }: { type: string }) {
  if (type === "human.form") {
    return <FileInput size={16} />;
  }
  if (type === "transform") {
    return <Sparkles size={16} />;
  }
  if (type === "activity") {
    return <Zap size={16} />;
  }
  return <Activity size={16} />;
}

function pinType(value: unknown): string {
  if (typeof value !== "object" || value === null) {
    return "any";
  }
  const type = (value as { type?: unknown }).type;
  return typeof type === "string" ? type : "any";
}

function ExecPins({
  kind,
}: {
  kind: "human" | "activity" | "transform";
}) {
  return (
    <div className={classNames("node-exec-row", kind)}>
      <Handle
        id="exec-in"
        type="target"
        position={Position.Left}
        className="exec-handle exec-handle-target"
      >
        <span className="exec-chevron" aria-hidden="true">
          ▷
        </span>
      </Handle>
      <span className="exec-caption">Exec</span>
      <Handle
        id="exec-out"
        type="source"
        position={Position.Right}
        className="exec-handle exec-handle-source"
      >
        <span className="exec-chevron" aria-hidden="true">
          ▷
        </span>
      </Handle>
    </div>
  );
}

function WorkflowNodeCardComponent({
  data,
  selected,
}: NodeProps<WorkflowFlowNode>) {
  const node = data.execution;
  const isHuman = node.type === "human.form";
  const isTransform = node.type === "transform";
  const isActivity = node.type === "activity";
  const nodeKind = isHuman
    ? "human"
    : isTransform
      ? "transform"
      : "activity";
  const errorCount = data.errorCount ?? 0;

  const activityInputs = isActivity
    ? Object.entries(schemaProperties(data.activity?.inputSchema))
    : [];
  const activityOutputs = isActivity
    ? Object.entries(schemaProperties(data.activity?.outputSchema))
    : [];
  const formOutputs =
    isHuman && data.form !== undefined
      ? Object.entries(schemaProperties(data.form.jsonSchema))
      : [];
  const prefillInputs = isHuman
    ? Object.entries(node.inputMap ?? {}).filter(
        ([, expression]) => expression.trim().length > 0,
      )
    : [];
  const transformOutputs = isTransform
    ? Object.entries(node.outputMap ?? {})
    : [];

  return (
    <div
      className={classNames(
        "workflow-node-card",
        isHuman
          ? "node-human"
          : isTransform
            ? "node-transform"
            : "node-activity",
        selected && "selected",
        data.isCurrent && "current",
        errorCount > 0 && "has-errors",
      )}
    >
      <div
        className={classNames(
          "workflow-node-header",
          isHuman
            ? "node-header-human"
            : isTransform
              ? "node-header-transform"
              : "node-header-activity",
        )}
      >
        <span className="workflow-node-icon" aria-hidden="true">
          <NodeIcon type={node.type} />
        </span>
        <div className="workflow-node-title">
          <strong>{data.label ?? "node"}</strong>
          <span>
            {isHuman
              ? "human.form"
              : isTransform
                ? "pure transform · immutable"
                : node.type}
          </span>
        </div>
        {data.isEntry === true && (
          <span className="node-entry-pill">ENTRY</span>
        )}
        {errorCount > 0 && (
          <span
            className="node-error-badge"
            title={`${errorCount} compile error(s)`}
          >
            <AlertTriangle size={11} />
            {errorCount}
          </span>
        )}
      </div>

      <ExecPins kind={nodeKind} />

      <div className="workflow-node-body">
        {isTransform && (
          <>
            <div className="node-meta-row">
              <span>derived fields</span>
              <code>{transformOutputs.length}</code>
            </div>
            <div className="node-pin-section">
              <span className="node-pin-section-title">Output pins</span>
              {transformOutputs.length === 0 ? (
                <span className="node-pin-empty">No output fields</span>
              ) : (
                transformOutputs.map(([field, expression]) => (
                  <div
                    key={field}
                    className="data-pin-row data-pin-output"
                    title={`${field} ← ${expression}`}
                  >
                    <span className="pin-name">{field}</span>
                    <span className="data-pin-right">
                      <span className="pin-type">expr</span>
                      <span className="pin-dot pin-dot-expr" />
                    </span>
                  </div>
                ))
              )}
            </div>
          </>
        )}

        {isHuman && (
          <>
            <div className="node-meta-row">
              <span>form</span>
              <code>
                {node.formKey ?? "—"}@v{node.formVersion ?? 1}
              </code>
            </div>
            {prefillInputs.length > 0 && (
              <div className="node-pin-section">
                <span className="node-pin-section-title">
                  Pre-fill inputs
                </span>
                {prefillInputs.map(([field, expression]) => (
                  <div
                    key={field}
                    className="data-pin-row data-pin-input bound"
                    title={`${field} ← ${expression}`}
                  >
                    <span className="data-pin-left">
                      <span className="pin-dot pin-dot-expr" />
                      <span className="pin-name">
                        {humanizeField(field)}
                      </span>
                    </span>
                    <span className="data-pin-right">
                      <span className="pin-type">expr</span>
                    </span>
                  </div>
                ))}
              </div>
            )}
            <div className="node-pin-section">
              <span className="node-pin-section-title">Output fields</span>
              {formOutputs.length === 0 ? (
                <span className="node-pin-empty">No schema fields</span>
              ) : (
                formOutputs.map(([field, schema]) => (
                  <div
                    key={field}
                    className="data-pin-row data-pin-output"
                  >
                    <span className="pin-name">
                      {humanizeField(field)}
                    </span>
                    <span className="data-pin-right">
                      <span className="pin-type">{pinType(schema)}</span>
                      <span
                        className={classNames(
                          "pin-dot",
                          `pin-dot-${pinType(schema)}`,
                        )}
                      />
                    </span>
                  </div>
                ))
              )}
            </div>
          </>
        )}

        {isActivity && (
          <>
            <div className="node-meta-row">
              <span>activity</span>
              <code>{node.activityKey ?? "—"}</code>
            </div>
            {node.retry !== undefined && (
              <div className="node-meta-row">
                <span>retry</span>
                <code>
                  {node.retry.maxAttempts}× / {node.retry.backoffSeconds ?? 0}s
                </code>
              </div>
            )}

            <div className="node-pin-section">
              <span className="node-pin-section-title">Inputs</span>
              {activityInputs.length === 0 ? (
                <span className="node-pin-empty">No inputs</span>
              ) : (
                activityInputs.map(([field, schema]) => {
                  const bound =
                    typeof node.inputMap?.[field] === "string" &&
                    (node.inputMap?.[field] ?? "").trim().length > 0;
                  return (
                    <div
                      key={field}
                      className={classNames(
                        "data-pin-row",
                        "data-pin-input",
                        bound && "bound",
                      )}
                      title={
                        bound
                          ? `${field} ← ${node.inputMap?.[field]}`
                          : `${field} is not bound`
                      }
                    >
                      <span className="data-pin-left">
                        <span
                          className={classNames(
                            "pin-dot",
                            `pin-dot-${pinType(schema)}`,
                          )}
                        />
                        <span className="pin-name">
                          {humanizeField(field)}
                        </span>
                      </span>
                      <span className="data-pin-right">
                        <span className="pin-type">{pinType(schema)}</span>
                        <span
                          className={classNames(
                            "pin-bound-dot",
                            bound ? "bound" : "unbound",
                          )}
                        />
                      </span>
                    </div>
                  );
                })
              )}
            </div>

            <div className="node-pin-section">
              <span className="node-pin-section-title">Outputs</span>
              {activityOutputs.length === 0 ? (
                <span className="node-pin-empty">No outputs</span>
              ) : (
                activityOutputs.map(([field, schema]) => (
                  <div
                    key={field}
                    className="data-pin-row data-pin-output"
                  >
                    <span className="pin-name">
                      {humanizeField(field)}
                    </span>
                    <span className="data-pin-right">
                      <span className="pin-type">{pinType(schema)}</span>
                      <span
                        className={classNames(
                          "pin-dot",
                          `pin-dot-${pinType(schema)}`,
                        )}
                      />
                    </span>
                  </div>
                ))
              )}
            </div>
          </>
        )}
      </div>

      {node.assigneeRoles !== undefined && node.assigneeRoles.length > 0 && (
        <div className="node-role-list">
          {node.assigneeRoles.map((role) => (
            <span key={role} className="node-role-badge">
              {role}
            </span>
          ))}
        </div>
      )}

      {data.runStatus !== undefined && (
        <div className="node-run-status">
          <StatusBadge status={data.runStatus} compact />
        </div>
      )}

      {data.isCurrent === true && (
        <div className="node-current-indicator">Current step</div>
      )}
    </div>
  );
}

export const WorkflowNodeCard = memo(WorkflowNodeCardComponent);