import { memo } from "react";
import {
  Handle,
  Position,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import { Activity, FileInput, Zap } from "lucide-react";
import type { WorkflowNode } from "../meridian/contracts";
import { StatusBadge } from "./StatusBadge";
import { classNames } from "../lib/format";

export interface WorkflowNodeViewData extends Record<string, unknown> {
  execution: WorkflowNode;
  label?: string;
  runStatus?: string;
  isCurrent?: boolean;
}

export type WorkflowFlowNode = Node<WorkflowNodeViewData>;

function NodeIcon({ type }: { type: string }) {
  if (type === "human.form") {
    return <FileInput size={17} />;
  }
  if (type === "activity") {
    return <Zap size={17} />;
  }
  return <Activity size={17} />;
}

function WorkflowNodeCardComponent({
  data,
  selected,
}: NodeProps<WorkflowFlowNode>) {
  const node = data.execution;
  const isHuman = node.type === "human.form";

  return (
    <div
      className={classNames(
        "workflow-node-card",
        isHuman ? "node-human" : "node-activity",
        selected && "selected",
        data.isCurrent && "current",
      )}
    >
      <Handle type="target" position={Position.Left} className="flow-handle" />
      <div className="workflow-node-header">
        <span className="workflow-node-icon" aria-hidden="true">
          <NodeIcon type={node.type} />
        </span>
        <div className="workflow-node-title">
          <strong>{data.label ?? "node"}</strong>
          <span>{isHuman ? "human.form" : node.type}</span>
        </div>
        {data.runStatus !== undefined && (
          <StatusBadge status={data.runStatus} compact />
        )}
      </div>

      <div className="workflow-node-body">
        {node.formKey !== undefined && (
          <div className="node-meta-row">
            <span>form</span>
            <code>
              {node.formKey}@v{node.formVersion ?? 1}
            </code>
          </div>
        )}
        {node.activityKey !== undefined && (
          <div className="node-meta-row">
            <span>activity</span>
            <code>{node.activityKey}</code>
          </div>
        )}
        {node.retry !== undefined && (
          <div className="node-meta-row">
            <span>retry</span>
            <code>
              {node.retry.maxAttempts}× / {node.retry.backoffSeconds ?? 0}s
            </code>
          </div>
        )}
        {node.inputMap !== undefined && (
          <div className="node-meta-row">
            <span>inputMap</span>
            <code>{Object.keys(node.inputMap).length} bindings</code>
          </div>
        )}
      </div>

      {node.assigneeRoles !== undefined &&
        node.assigneeRoles.length > 0 && (
          <div className="node-role-list">
            {node.assigneeRoles.map((role) => (
              <span key={role} className="node-role-badge">
                {role}
              </span>
            ))}
          </div>
        )}

      {data.isCurrent === true && (
        <div className="node-current-indicator">Current step</div>
      )}
      <Handle type="source" position={Position.Right} className="flow-handle" />
    </div>
  );
}

export const WorkflowNodeCard = memo(WorkflowNodeCardComponent);