import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import {
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  applyEdgeChanges,
  applyNodeChanges,
  type Connection,
  type Edge,
  type EdgeChange,
  type NodeChange,
  type ReactFlowInstance,
} from "@xyflow/react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileInput,
  LayoutGrid,
  Play,
  Redo2,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Undo2,
  XCircle,
  Zap,
} from "lucide-react";
import {
  computeTopologicalLayout,
  edgeId,
  findActivity,
  findForm,
  fromReactFlow,
  removeNode,
  toReactFlow,
  toSnakeCase,
  uniqueNodeId,
  validateDag,
  type ActivityDescriptor,
  type DagDiagnostic,
  type DagValidationResult,
  type ReactFlowEdge,
  type ReactFlowNode,
  type WorkflowDefinitionDocument,
  type WorkflowNode,
  type WorkflowReactFlowEdgeData,
  type WorkflowReactFlowNodeData,
} from "../meridian";
import type {
  FormVersionPayload,
  RunDetail,
  WorkflowVersionPayload,
} from "../api/types";
import {
  BlueprintPalette,
  PALETTE_DRAG_MIME,
  buildPaletteItems,
  type BlueprintPaletteItem,
} from "./BlueprintPalette";
import { NodeDetailsPanel } from "./NodeDetailsPanel";
import {
  WorkflowNodeCard,
  type WorkflowFlowNode,
} from "./WorkflowNodeCard";
import { classNames } from "../lib/format";

const nodeTypes = {
  humanForm: WorkflowNodeCard,
  activity: WorkflowNodeCard,
  transform: WorkflowNodeCard,
  default: WorkflowNodeCard,
};

type FlowEdge = Edge<WorkflowReactFlowEdgeData>;

interface WorkflowDesignerProps {
  definition: WorkflowDefinitionDocument;
  baseline: WorkflowDefinitionDocument;
  activities: ActivityDescriptor[];
  forms: FormVersionPayload[];
  run: RunDetail | null;
  onDefinitionChange: (definition: WorkflowDefinitionDocument) => void;
  onSaveDraft: (
    definition: WorkflowDefinitionDocument,
  ) => Promise<void>;
  onPublishAndRun: (
    definition: WorkflowDefinitionDocument,
  ) => Promise<WorkflowVersionPayload | null>;
  onNotify: (title: string, message: string) => void;
}

interface ContextMenuState {
  clientX: number;
  clientY: number;
  flowX: number;
  flowY: number;
  query: string;
}

interface HistoryState {
  past: WorkflowDefinitionDocument[];
  future: WorkflowDefinitionDocument[];
}

function toFlowNodes(
  definition: WorkflowDefinitionDocument,
  run: RunDetail | null,
  activities: ActivityDescriptor[],
  forms: FormVersionPayload[],
  validation: DagValidationResult,
  selectedNodeId: string | null,
): WorkflowFlowNode[] {
  const graph = toReactFlow(definition);
  return graph.nodes.map((node) => {
    const step = run?.steps.find(
      (candidate) => candidate.nodeId === node.id,
    );
    const execution = node.data.execution;
    const runStatus =
      step?.status ??
      (run !== null &&
      (run.status === "Running" || run.status === "Suspended")
        ? "Pending"
        : undefined);
    const errorCount = validation.diagnostics.filter(
      (diagnostic) =>
        diagnostic.severity === "error" &&
        diagnostic.nodeId === node.id,
    ).length;

    return {
      id: node.id,
      type: node.type ?? "default",
      position: node.position,
      selected: node.id === selectedNodeId,
      data: {
        execution,
        label: node.data.label,
        runStatus,
        isCurrent: run?.currentNodeId === node.id,
        isEntry: definition.execution.entryNodeId === node.id,
        errorCount,
        activity: findActivity(activities, execution.activityKey),
        form: findForm(
          forms,
          execution.formKey,
          execution.formVersion,
        ),
      },
    };
  });
}

function toFlowEdges(
  definition: WorkflowDefinitionDocument,
  selectedEdgeId: string | null,
): FlowEdge[] {
  const graph = toReactFlow(definition);
  return graph.edges.map((edge) => ({
    id: edge.id,
    source: edge.source,
    target: edge.target,
    type: "smoothstep",
    label: edge.label,
    data: edge.data,
    selected: edge.id === selectedEdgeId,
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

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  return (
    target.isContentEditable ||
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT"
  );
}

function defaultRolesForForm(formKey: string): string[] {
  switch (formKey) {
    case "vendor-profile":
      return ["procurement.analyst"];
    case "risk-signoff":
    case "compliance-review":
      return ["risk.officer"];
    default:
      return [];
  }
}

export function WorkflowDesigner({
  definition,
  baseline,
  activities,
  forms,
  run,
  onDefinitionChange,
  onSaveDraft,
  onPublishAndRun,
  onNotify,
}: WorkflowDesignerProps) {
  const [nodes, setNodes] = useState<WorkflowFlowNode[]>(() =>
    toFlowNodes(
      definition,
      run,
      activities,
      forms,
      validateDag(definition, activities),
      null,
    ),
  );
  const [edges, setEdges] = useState<FlowEdge[]>(() =>
    toFlowEdges(definition, null),
  );
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [detailsSignal, setDetailsSignal] = useState(0);
  const [compilerOpen, setCompilerOpen] = useState(true);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(
    null,
  );
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [isTyping, setIsTyping] = useState(false);

  const flowRef = useRef<ReactFlowInstance<
    WorkflowFlowNode,
    FlowEdge
  > | null>(null);
  const currentRef = useRef(definition);
  const historyRef = useRef<HistoryState>({ past: [], future: [] });
  const [, setHistoryTick] = useState(0);

  const validation = useMemo(
    () => validateDag(definition, activities),
    [definition, activities],
  );
  const errorCount = validation.diagnostics.filter(
    (diagnostic) => diagnostic.severity === "error",
  ).length;
  const warningCount = validation.diagnostics.filter(
    (diagnostic) => diagnostic.severity === "warning",
  ).length;

  const bumpHistory = useCallback(() => {
    setHistoryTick((tick) => tick + 1);
  }, []);

  useEffect(() => {
    currentRef.current = definition;
  }, [definition]);

  useEffect(() => {
    setNodes(
      toFlowNodes(
        definition,
        run,
        activities,
        forms,
        validation,
        selectedNodeId,
      ),
    );
    setEdges(toFlowEdges(definition, selectedEdgeId));
  }, [
    definition,
    run,
    activities,
    forms,
    validation,
    selectedNodeId,
    selectedEdgeId,
  ]);

  const commit = useCallback(
    (
      next: WorkflowDefinitionDocument,
      options: { recordHistory?: boolean } = {},
    ) => {
      const current = currentRef.current;
      if (JSON.stringify(next) === JSON.stringify(current)) {
        return;
      }

      if (options.recordHistory !== false) {
        const history = historyRef.current;
        history.past = [...history.past, current].slice(-80);
        history.future = [];
        bumpHistory();
      }

      currentRef.current = next;
      onDefinitionChange(next);
    },
    [bumpHistory, onDefinitionChange],
  );

  const undo = useCallback(() => {
    const history = historyRef.current;
    if (history.past.length === 0) {
      return;
    }
    const previous = history.past[history.past.length - 1];
    history.past = history.past.slice(0, -1);
    history.future = [currentRef.current, ...history.future].slice(0, 80);
    currentRef.current = previous;
    onDefinitionChange(previous);
    bumpHistory();
  }, [bumpHistory, onDefinitionChange]);

  const redo = useCallback(() => {
    const history = historyRef.current;
    if (history.future.length === 0) {
      return;
    }
    const [next, ...rest] = history.future;
    history.future = rest;
    history.past = [...history.past, currentRef.current].slice(-80);
    currentRef.current = next;
    onDefinitionChange(next);
    bumpHistory();
  }, [bumpHistory, onDefinitionChange]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (isEditableTarget(event.target)) {
        return;
      }
      const modifier = event.ctrlKey || event.metaKey;
      if (!modifier) {
        return;
      }
      const key = event.key.toLowerCase();
      if (key === "z") {
        event.preventDefault();
        if (event.shiftKey) {
          redo();
        } else {
          undo();
        }
      } else if (key === "y") {
        event.preventDefault();
        redo();
      }
    };

    const handleFocusIn = (event: FocusEvent) => {
      setIsTyping(isEditableTarget(event.target));
    };
    const handleFocusOut = () => {
      setIsTyping(isEditableTarget(document.activeElement));
    };

    window.addEventListener("keydown", handleKeyDown);
    document.addEventListener("focusin", handleFocusIn);
    document.addEventListener("focusout", handleFocusOut);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("focusin", handleFocusIn);
      document.removeEventListener("focusout", handleFocusOut);
    };
  }, [redo, undo]);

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
        currentRef.current,
      );
      commit(nextDefinition);
    },
    [commit, edges, nodes],
  );

  const handleConnect = useCallback(
    (connection: Connection) => {
      const source = connection.source;
      const target = connection.target;
      if (source === null || target === null) {
        return;
      }
      if (source === target) {
        onNotify(
          "Wire ignored",
          "Self-loops are not valid Meridian edges. Connect to a different node.",
        );
        return;
      }

      const current = currentRef.current;
      const duplicate = current.execution.edges.some(
        (edge) =>
          edge.from === source &&
          edge.to === target &&
          (edge.when === undefined || edge.when.trim() === ""),
      );
      if (duplicate) {
        onNotify(
          "Duplicate wire ignored",
          `${source} → ${target} is already connected by an unconditional exec wire.`,
        );
        return;
      }

      const nextEdges = [
        ...current.execution.edges,
        { from: source, to: target },
      ];
      commit({
        ...current,
        execution: { ...current.execution, edges: nextEdges },
      });
      const id = edgeId(source, target, nextEdges.length - 1);
      setSelectedEdgeId(id);
      setSelectedNodeId(null);
      setDetailsSignal((signal) => signal + 1);
    },
    [commit, onNotify],
  );

  const handleEdgesDelete = useCallback(
    (deletedEdges: FlowEdge[]) => {
      const ids = new Set(deletedEdges.map((edge) => edge.id));
      const current = currentRef.current;
      const remaining = current.execution.edges.filter(
        (edge, index) => !ids.has(edgeId(edge.from, edge.to, index)),
      );
      commit({
        ...current,
        execution: { ...current.execution, edges: remaining },
      });
      if (selectedEdgeId !== null && ids.has(selectedEdgeId)) {
        setSelectedEdgeId(null);
      }
    },
    [commit, selectedEdgeId],
  );

  const handleNodesDelete = useCallback(
    (deletedNodes: WorkflowFlowNode[]) => {
      let next = currentRef.current;
      for (const node of deletedNodes) {
        next = removeNode(next, node.id);
      }
      commit(next);
      if (
        selectedNodeId !== null &&
        deletedNodes.some((node) => node.id === selectedNodeId)
      ) {
        setSelectedNodeId(null);
      }
      if (selectedEdgeId !== null) {
        setSelectedEdgeId(null);
      }
    },
    [commit, selectedEdgeId, selectedNodeId],
  );

  const spawnItem = useCallback(
    (
      item: BlueprintPaletteItem,
      flowPosition?: { x: number; y: number },
    ) => {
      const current = currentRef.current;
      const base =
        item.kind === "human.form"
          ? toSnakeCase(item.formKey ?? "human_form")
          : item.kind === "transform"
            ? (item.suggestedId ?? toSnakeCase(item.label))
            : toSnakeCase(item.activityKey ?? "activity");
      const id = uniqueNodeId(base, current.execution.nodes);

      let node: WorkflowNode;
      if (item.kind === "human.form") {
        const formKey = item.formKey ?? "custom-form";
        node = {
          type: "human.form",
          formKey,
          formVersion: item.formVersion ?? 1,
          assigneeRoles: defaultRolesForForm(formKey),
        };
      } else if (item.kind === "transform") {
        node = {
          type: "transform",
          outputMap: structuredClone(item.outputMap ?? { result: "" }),
        };
      } else {
        node = {
          type: "activity",
          activityKey: item.activityKey ?? "",
          inputMap: {},
          retry: { maxAttempts: 3, backoffSeconds: 5 },
        };
      }

      let position = flowPosition;
      if (position === undefined) {
        const positions = Object.values(
          current.canvas.nodes ?? {},
        ).map((canvasNode) => canvasNode.position);
        const count = Object.keys(current.execution.nodes).length;
        if (positions.length === 0) {
          position = { x: 120, y: 140 };
        } else {
          const average = positions.reduce(
            (accumulator, value) => ({
              x: accumulator.x + value.x / positions.length,
              y: accumulator.y + value.y / positions.length,
            }),
            { x: 0, y: 0 },
          );
          position = {
            x: average.x + 80 + (count % 4) * 36,
            y: average.y + 60 + (count % 4) * 28,
          };
        }
      }

      commit({
        ...current,
        execution: {
          ...current.execution,
          nodes: { ...current.execution.nodes, [id]: node },
        },
        canvas: {
          ...current.canvas,
          nodes: {
            ...(current.canvas.nodes ?? {}),
            [id]: { position },
          },
        },
      });
      setSelectedNodeId(id);
      setSelectedEdgeId(null);
      setDetailsSignal((signal) => signal + 1);
    },
    [commit],
  );

  const handleDrop = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      const raw =
        event.dataTransfer.getData(PALETTE_DRAG_MIME) ||
        event.dataTransfer.getData("text/plain");
      if (raw.length === 0) {
        return;
      }

      let item: BlueprintPaletteItem;
      try {
        item = JSON.parse(raw) as BlueprintPaletteItem;
      } catch {
        const match = buildPaletteItems(activities, forms).find(
          (candidate) => candidate.label === raw,
        );
        if (match === undefined) {
          return;
        }
        item = match;
      }

      const position = flowRef.current?.screenToFlowPosition({
        x: event.clientX,
        y: event.clientY,
      });
      spawnItem(item, position);
    },
    [activities, forms, spawnItem],
  );

  const handleDragOver = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
    },
    [],
  );

  const handlePaneContextMenu = useCallback(
    (event: MouseEvent | ReactMouseEvent) => {
      event.preventDefault();
      const position = flowRef.current?.screenToFlowPosition({
        x: event.clientX,
        y: event.clientY,
      }) ?? { x: 0, y: 0 };
      setContextMenu({
        clientX: event.clientX,
        clientY: event.clientY,
        flowX: position.x,
        flowY: position.y,
        query: "",
      });
    },
    [],
  );

  const focusDiagnostic = useCallback(
    (diagnostic: DagDiagnostic) => {
      setCompilerOpen(true);
      if (diagnostic.nodeId !== undefined) {
        setSelectedNodeId(diagnostic.nodeId);
        setSelectedEdgeId(null);
        setDetailsSignal((signal) => signal + 1);
        const node = flowRef.current?.getNode(diagnostic.nodeId);
        if (node !== undefined) {
          void flowRef.current?.setCenter(
            node.position.x + 120,
            node.position.y + 80,
            { zoom: 1.05, duration: 450 },
          );
        }
        return;
      }

      if (diagnostic.edgeIndex !== undefined) {
        const edge = currentRef.current.execution.edges[
          diagnostic.edgeIndex
        ];
        if (edge !== undefined) {
          const id = edgeId(edge.from, edge.to, diagnostic.edgeIndex);
          setSelectedEdgeId(id);
          setSelectedNodeId(null);
          setDetailsSignal((signal) => signal + 1);
          const source = flowRef.current?.getNode(edge.from);
          if (source !== undefined) {
            void flowRef.current?.setCenter(
              source.position.x + 120,
              source.position.y + 80,
              { zoom: 1.05, duration: 450 },
            );
          }
        }
      }
    },
    [],
  );

  const handleCompile = () => {
    setCompilerOpen(true);
    const currentValidation = validateDag(currentRef.current, activities);
    if (currentValidation.isValid) {
      onNotify(
        "Compiled OK",
        `${currentValidation.diagnostics.length} diagnostic(s). The DAG is ready to publish.`,
      );
      return;
    }
    const firstError = currentValidation.diagnostics.find(
      (diagnostic) => diagnostic.severity === "error",
    );
    if (firstError !== undefined) {
      focusDiagnostic(firstError);
    }
    onNotify(
      "Compile failed",
      `${currentValidation.diagnostics.filter(
        (diagnostic) => diagnostic.severity === "error",
      ).length} error(s) must be fixed before Publish & Run.`,
    );
  };

  const handleAutoLayout = () => {
    const next = computeTopologicalLayout(currentRef.current);
    commit(next);
    window.setTimeout(
      () => flowRef.current?.fitView({ padding: 0.22, duration: 450 }),
      0,
    );
    onNotify(
      "Auto-layout applied",
      "canvas.nodes were re-layered left-to-right. execution is unchanged.",
    );
  };

  const handleReset = () => {
    commit(structuredClone(baseline));
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
    window.setTimeout(
      () => flowRef.current?.fitView({ padding: 0.22, duration: 450 }),
      0,
    );
    onNotify(
      "Blueprint reset",
      "Restored the seeded vendor-onboarding v1 baseline.",
    );
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSaveDraft(currentRef.current);
    } finally {
      setSaving(false);
    }
  };

  const handlePublishAndRun = async () => {
    const currentValidation = validateDag(currentRef.current, activities);
    if (!currentValidation.isValid) {
      setCompilerOpen(true);
      const firstError = currentValidation.diagnostics.find(
        (diagnostic) => diagnostic.severity === "error",
      );
      if (firstError !== undefined) {
        focusDiagnostic(firstError);
      }
      onNotify(
        "Publish blocked",
        "Fix compiler errors before Publish & Run. The Compiler Results tray has focus.",
      );
      return;
    }

    setPublishing(true);
    try {
      const published = await onPublishAndRun(currentRef.current);
      if (published !== null) {
        onNotify(
          "Published & running",
          `${published.definitionKey} v${published.version} was published and started in Runner & Forms.`,
        );
      }
    } finally {
      setPublishing(false);
    }
  };

  const contextMenuItems = useMemo(() => {
    const query = contextMenu?.query.trim().toLowerCase() ?? "";
    const items = buildPaletteItems(activities, forms);
    if (query.length === 0) {
      return items;
    }
    return items.filter((item) =>
      `${item.label} ${item.subtitle} ${item.category}`
        .toLowerCase()
        .includes(query),
    );
  }, [activities, forms, contextMenu?.query]);

  useEffect(() => {
    if (contextMenu === null) {
      return;
    }
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setContextMenu(null);
      }
    };
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [contextMenu]);

  const canUndo = historyRef.current.past.length > 0;
  const canRedo = historyRef.current.future.length > 0;

  return (
    <div className="blueprint-layout">
      <BlueprintPalette
        activities={activities}
        forms={forms}
        onSpawn={(item) => spawnItem(item)}
      />

      <section className="canvas-panel blueprint-center">
        <div className="panel-toolbar blueprint-toolbar">
          <div>
            <h2>Visual DAG Designer</h2>
            <p>
              {Object.keys(definition.execution.nodes).length} nodes ·{" "}
              {definition.execution.edges.length} wires · entry{" "}
              <code>{definition.execution.entryNodeId || "—"}</code>
            </p>
          </div>
          <div className="toolbar-actions">
            <button
              type="button"
              className={classNames(
                "compile-status",
                errorCount === 0 ? "compile-ok" : "compile-error",
              )}
              onClick={handleCompile}
              title="Compile the DAG"
            >
              {errorCount === 0 ? (
                <CheckCircle2 size={13} />
              ) : (
                <XCircle size={13} />
              )}
              {errorCount === 0
                ? "Compiled OK"
                : `${errorCount} Error${errorCount === 1 ? "" : "s"}`}
              {warningCount > 0 && (
                <span className="compile-warnings">
                  {warningCount} warning{warningCount === 1 ? "" : "s"}
                </span>
              )}
            </button>
            <button
              type="button"
              className="secondary-button"
              onClick={undo}
              disabled={!canUndo}
              title="Undo (Ctrl+Z)"
            >
              <Undo2 size={14} />
              Undo
            </button>
            <button
              type="button"
              className="secondary-button"
              onClick={redo}
              disabled={!canRedo}
              title="Redo (Ctrl+Y)"
            >
              <Redo2 size={14} />
              Redo
            </button>
            <button
              type="button"
              className="secondary-button"
              onClick={handleAutoLayout}
              title="Topological auto-layout"
            >
              <LayoutGrid size={14} />
              Auto-Layout
            </button>
            <button
              type="button"
              className="secondary-button"
              onClick={handleReset}
              title="Restore seeded v1 baseline"
            >
              <RotateCcw size={14} />
              Reset
            </button>
            <button
              type="button"
              className="secondary-button"
              onClick={() => void handleSave()}
              disabled={saving}
            >
              <Save size={14} />
              {saving ? "Saving…" : "Save Draft"}
            </button>
            <button
              type="button"
              className="primary-button"
              onClick={() => void handlePublishAndRun()}
              disabled={publishing}
            >
              <Play size={14} />
              {publishing ? "Publishing…" : "Publish & Run"}
            </button>
          </div>
        </div>

        <div className="flow-canvas blueprint-flow-canvas">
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
            onConnect={handleConnect}
            onNodesDelete={handleNodesDelete}
            onEdgesDelete={handleEdgesDelete}
            onNodeClick={(_event, node) => {
              setSelectedNodeId(node.id);
              setSelectedEdgeId(null);
              setDetailsSignal((signal) => signal + 1);
              setContextMenu(null);
            }}
            onEdgeClick={(_event, edge) => {
              setSelectedEdgeId(edge.id);
              setSelectedNodeId(null);
              setDetailsSignal((signal) => signal + 1);
              setContextMenu(null);
            }}
            onPaneClick={() => {
              setSelectedNodeId(null);
              setSelectedEdgeId(null);
              setContextMenu(null);
            }}
            onPaneContextMenu={handlePaneContextMenu}
            onDrop={handleDrop}
            onDragOver={handleDragOver}
            fitView
            fitViewOptions={{ padding: 0.22 }}
            minZoom={0.3}
            maxZoom={1.7}
            nodesConnectable
            elementsSelectable
            deleteKeyCode={isTyping ? null : ["Backspace", "Delete"]}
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
              nodeColor={(node: WorkflowFlowNode) => {
                switch (node.data.execution.type) {
                  case "human.form":
                    return "#38bdf8";
                  case "transform":
                    return "#a855f7";
                  case "activity":
                    return "#10b981";
                  default:
                    return "#64748b";
                }
              }}
              maskColor="rgba(4, 8, 18, 0.72)"
            />
          </ReactFlow>
        </div>

        <div className="compiler-tray">
          <button
            type="button"
            className="compiler-tray-header"
            onClick={() => setCompilerOpen((open) => !open)}
          >
            {compilerOpen ? (
              <ChevronDown size={13} />
            ) : (
              <ChevronUp size={13} />
            )}
            <strong>Compiler Results</strong>
            <span
              className={classNames(
                "compiler-count",
                errorCount > 0 ? "has-errors" : "clean",
              )}
            >
              {errorCount} error{errorCount === 1 ? "" : "s"}
            </span>
            <span className="compiler-count warning">
              {warningCount} warning{warningCount === 1 ? "" : "s"}
            </span>
            <span className="compiler-hint">
              Click a diagnostic to focus it
            </span>
          </button>
          {compilerOpen && (
            <div className="compiler-tray-body">
              {validation.diagnostics.length === 0 ? (
                <p className="compiler-empty">
                  <CheckCircle2 size={13} />
                  No diagnostics. The execution graph compiles cleanly.
                </p>
              ) : (
                validation.diagnostics.map((diagnostic, index) => (
                  <button
                    key={`${diagnostic.severity}-${index}-${diagnostic.message}`}
                    type="button"
                    className={classNames(
                      "compiler-diagnostic",
                      diagnostic.severity === "error"
                        ? "severity-error"
                        : "severity-warning",
                    )}
                    onClick={() => focusDiagnostic(diagnostic)}
                  >
                    {diagnostic.severity === "error" ? (
                      <XCircle size={13} />
                    ) : (
                      <ChevronUp size={13} />
                    )}
                    <span>{diagnostic.message}</span>
                    {diagnostic.nodeId !== undefined && (
                      <code>{diagnostic.nodeId}</code>
                    )}
                    {diagnostic.nodeId === undefined &&
                      diagnostic.edgeIndex !== undefined && (
                        <code>edge #{diagnostic.edgeIndex + 1}</code>
                      )}
                  </button>
                ))
              )}
            </div>
          )}
        </div>
      </section>

      <NodeDetailsPanel
        definition={definition}
        activities={activities}
        forms={forms}
        selectedNodeId={selectedNodeId}
        selectedEdgeId={selectedEdgeId}
        tabSignal={detailsSignal}
        onChange={commit}
        onSelectNode={(nodeId) => {
          setSelectedNodeId(nodeId);
          if (nodeId !== null) {
            setSelectedEdgeId(null);
          }
        }}
        onSelectEdge={(nextEdgeId) => {
          setSelectedEdgeId(nextEdgeId);
          if (nextEdgeId !== null) {
            setSelectedNodeId(null);
          }
        }}
        onNotify={onNotify}
      />

      {contextMenu !== null && (
        <div
          className="blueprint-context-menu"
          style={{
            left: Math.min(contextMenu.clientX, window.innerWidth - 300),
            top: Math.min(contextMenu.clientY, window.innerHeight - 380),
          }}
          onClick={(event) => event.stopPropagation()}
        >
          <label className="context-menu-search">
            <Search size={13} />
            <input
              autoFocus
              value={contextMenu.query}
              onChange={(event) =>
                setContextMenu((current) =>
                  current === null
                    ? current
                    : { ...current, query: event.target.value },
                )
              }
              placeholder="Search nodes to spawn…"
            />
          </label>
          <div className="context-menu-list">
            {contextMenuItems.length === 0 ? (
              <p className="palette-empty">No matching nodes.</p>
            ) : (
              contextMenuItems.map((item) => {
                const ItemIcon =
                  item.kind === "human.form"
                    ? FileInput
                    : item.kind === "transform"
                      ? Sparkles
                      : Zap;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className="context-menu-item"
                    onClick={() => {
                      spawnItem(item, {
                        x: contextMenu.flowX,
                        y: contextMenu.flowY,
                      });
                      setContextMenu(null);
                    }}
                  >
                    <span>
                      <span
                        className={classNames(
                          "context-menu-title",
                          item.kind === "transform" && "transform",
                        )}
                      >
                        <ItemIcon size={12} />
                        <strong>{item.label}</strong>
                      </span>
                      <code>{item.subtitle}</code>
                    </span>
                    <span
                      className={classNames(
                        "context-menu-category",
                        item.kind === "transform" && "transform",
                      )}
                    >
                      {item.kind === "human.form"
                        ? "Form"
                        : item.kind === "transform"
                          ? "Transform"
                          : item.category}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export type { WorkflowDesignerProps };