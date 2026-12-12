import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  applyEdgeChanges,
  applyNodeChanges,
  type Edge,
  type EdgeChange,
  type NodeChange,
  type ReactFlowInstance,
} from "@xyflow/react";
import { Braces, LayoutGrid, RotateCcw, Save } from "lucide-react";
import {
  fromReactFlow,
  toReactFlow,
  type ActivityDescriptor,
  type ReactFlowEdge,
  type ReactFlowNode,
  type WorkflowDefinitionDocument,
  type WorkflowReactFlowEdgeData,
  type WorkflowReactFlowNodeData,
} from "../meridian";
import type { RunDetail } from "../api/types";
import { JsonPanel } from "./JsonPanel";
import {
  WorkflowNodeCard,
  type WorkflowFlowNode,
} from "./WorkflowNodeCard";
import { classNames } from "../lib/format";

const nodeTypes = {
  humanForm: WorkflowNodeCard,
  activity: WorkflowNodeCard,
  default: WorkflowNodeCard,
};

type SideTab = "execution" | "canvas" | "activities";

type FlowEdge = Edge<WorkflowReactFlowEdgeData>;

interface WorkflowDesignerProps {
  definition: WorkflowDefinitionDocument;
  baseline: WorkflowDefinitionDocument;
  activities: ActivityDescriptor[];
  run: RunDetail | null;
  onDefinitionChange: (definition: WorkflowDefinitionDocument) => void;
  onSaveDraft: () => Promise<void>;
  onNotify: (title: string, message: string) => void;
}

function toFlowNodes(
  definition: WorkflowDefinitionDocument,
  run: RunDetail | null,
): WorkflowFlowNode[] {
  const graph = toReactFlow(definition);
  return graph.nodes.map((node) => {
    const step = run?.steps.find(
      (candidate) => candidate.nodeId === node.id,
    );
    return {
      id: node.id,
      type: node.type ?? "default",
      position: node.position,
      data: {
        execution: node.data.execution,
        label: node.data.label,
        runStatus: step?.status,
        isCurrent: run?.currentNodeId === node.id,
      },
    };
  });
}

function toFlowEdges(definition: WorkflowDefinitionDocument): FlowEdge[] {
  const graph = toReactFlow(definition);
  return graph.edges.map((edge) => ({
    id: edge.id,
    source: edge.source,
    target: edge.target,
    type: "smoothstep",
    label: edge.label,
    data: edge.data,
    markerEnd: { type: MarkerType.ArrowClosed, width: 18, height: 18 },
    className: edge.label === undefined ? "flow-edge" : "flow-edge conditional",
  }));
}

function toAdapterNodes(
  nodes: WorkflowFlowNode[],
): ReactFlowNode<WorkflowReactFlowNodeData>[] {
  return nodes.map((node) => ({
    id: node.id,
    type: node.type,
    position: node.position,
    data: {
      execution: node.data.execution,
      label: node.data.label,
    },
  }));
}

function toAdapterEdges(
  edges: FlowEdge[],
): ReactFlowEdge<WorkflowReactFlowEdgeData>[] {
  return edges.map((edge) => ({
    id: edge.id,
    source: edge.source,
    target: edge.target,
    label: typeof edge.label === "string" ? edge.label : undefined,
    data: edge.data ?? {},
  }));
}

export function WorkflowDesigner({
  definition,
  baseline,
  activities,
  run,
  onDefinitionChange,
  onSaveDraft,
  onNotify,
}: WorkflowDesignerProps) {
  const [nodes, setNodes] = useState<WorkflowFlowNode[]>(() =>
    toFlowNodes(definition, run),
  );
  const [edges, setEdges] = useState<FlowEdge[]>(() =>
    toFlowEdges(definition),
  );
  const [sideTab, setSideTab] = useState<SideTab>("execution");
  const [saving, setSaving] = useState(false);
  const flowRef = useRef<ReactFlowInstance<WorkflowFlowNode, FlowEdge> | null>(
    null,
  );

  useEffect(() => {
    setNodes(toFlowNodes(definition, run));
    setEdges(toFlowEdges(definition));
  }, [definition, run]);

  const handleNodesChange = useCallback(
    (changes: NodeChange<WorkflowFlowNode>[]) => {
      setNodes((current) => applyNodeChanges(changes, current));
    },
    [],
  );

  const handleEdgesChange = useCallback(
    (changes: EdgeChange<FlowEdge>[]) => {
      setEdges((current) => applyEdgeChanges(changes, current));
    },
    [],
  );

  const handleNodeDragStop = useCallback(
    (
      _event: MouseEvent | TouchEvent,
      _node: WorkflowFlowNode,
      draggedNodes: WorkflowFlowNode[],
    ) => {
      const draggedById = new Map(
        draggedNodes.map((dragged) => [dragged.id, dragged]),
      );
      const nextNodes = nodes.map(
        (node) => draggedById.get(node.id) ?? node,
      );
      setNodes(nextNodes);
      const nextDefinition = fromReactFlow(
        toAdapterNodes(nextNodes),
        toAdapterEdges(edges),
        definition,
      );
      onDefinitionChange(nextDefinition);
      onNotify(
        "Canvas updated",
        "Node positions were written to canvas.nodes via fromReactFlow. execution is unchanged.",
      );
    },
    [definition, edges, nodes, onDefinitionChange, onNotify],
  );

  const handleResetLayout = () => {
    const resetDefinition: WorkflowDefinitionDocument = {
      ...definition,
      canvas: {
        ...definition.canvas,
        viewport: baseline.canvas.viewport,
        nodes: { ...(baseline.canvas.nodes ?? {}) },
      },
    };
    onDefinitionChange(resetDefinition);
    window.setTimeout(() => flowRef.current?.fitView({ padding: 0.2 }), 0);
    onNotify(
      "Layout reset",
      "Canvas positions restored from the seeded baseline.",
    );
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSaveDraft();
    } finally {
      setSaving(false);
    }
  };

  const nodeCount = Object.keys(definition.execution.nodes).length;
  const edgeCount = definition.execution.edges.length;
  const conditionalCount = definition.execution.edges.filter(
    (edge) => edge.when !== undefined,
  ).length;

  const sideTabs = useMemo(
    () => [
      { id: "execution" as const, label: "Execution JSON" },
      { id: "canvas" as const, label: "Canvas JSON" },
      { id: "activities" as const, label: "Activity Catalog" },
    ],
    [],
  );

  return (
    <div className="designer-layout">
      <section className="canvas-panel">
        <div className="panel-toolbar">
          <div>
            <h2>Visual DAG Designer</h2>
            <p>
              {nodeCount} nodes · {edgeCount} edges · {conditionalCount}{" "}
              conditional · entry{" "}
              <code>{definition.execution.entryNodeId}</code>
            </p>
          </div>
          <div className="toolbar-actions">
            <button
              type="button"
              className="secondary-button"
              onClick={handleResetLayout}
            >
              <RotateCcw size={14} />
              Reset layout
            </button>
            <button
              type="button"
              className="primary-button"
              onClick={handleSave}
              disabled={saving}
            >
              <Save size={14} />
              {saving ? "Saving…" : "Save draft"}
            </button>
          </div>
        </div>

        <div className="flow-canvas">
          <ReactFlow<WorkflowFlowNode, FlowEdge>
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onInit={(instance) => {
              flowRef.current = instance;
            }}
            onNodesChange={handleNodesChange}
            onEdgesChange={handleEdgesChange}
            onNodeDragStop={handleNodeDragStop}
            fitView
            fitViewOptions={{ padding: 0.22 }}
            minZoom={0.35}
            maxZoom={1.6}
            nodesConnectable={false}
            deleteKeyCode={null}
          >
            <Background
              variant={BackgroundVariant.Dots}
              gap={22}
              size={1.2}
              color="#26334d"
            />
            <Controls showInteractive={false} />
            <MiniMap
              pannable
              zoomable
              nodeColor={(node: WorkflowFlowNode) =>
                node.data.execution.type === "human.form"
                  ? "#38bdf8"
                  : "#10b981"
              }
              maskColor="rgba(4, 8, 18, 0.72)"
            />
          </ReactFlow>
        </div>

        <div className="canvas-footnote">
          <LayoutGrid size={14} />
          <span>
            Drag nodes to update <code>canvas.nodes[id].position</code>. The
            engine-owned <code>execution</code> graph is preserved by{" "}
            <code>fromReactFlow</code>.
          </span>
        </div>
      </section>

      <aside className="side-panel">
        <div className="side-tabs" role="tablist" aria-label="Definition JSON">
          {sideTabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={sideTab === tab.id}
              className={classNames(
                "side-tab",
                sideTab === tab.id && "active",
              )}
              onClick={() => setSideTab(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="side-tab-content">
          {sideTab === "execution" && (
            <JsonPanel
              title="execution"
              subtitle="Engine-owned DAG · immutable snapshot per run version"
              value={definition.execution}
              maxHeight={560}
            />
          )}
          {sideTab === "canvas" && (
            <JsonPanel
              title="canvas"
              subtitle="Designer-owned positions & viewport · opaque to the engine"
              value={definition.canvas}
              maxHeight={560}
            />
          )}
          {sideTab === "activities" && (
            <div className="activity-catalog">
              <div className="catalog-heading">
                <Braces size={16} />
                <div>
                  <h3>Activity Catalog</h3>
                  <p>
                    Auto-generated JSON Schemas from typed .NET activity
                    contracts.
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
                    <span className="category-badge">
                      {activity.category}
                    </span>
                  </header>
                  <JsonPanel
                    title="inputSchema"
                    value={activity.inputSchema}
                    maxHeight={220}
                  />
                  <JsonPanel
                    title="outputSchema"
                    value={activity.outputSchema}
                    maxHeight={220}
                  />
                </article>
              ))}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}