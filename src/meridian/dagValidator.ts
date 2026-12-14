import type {
  ActivityDescriptor,
  JsonSchema,
  WorkflowDefinitionDocument,
  WorkflowEdge,
} from "./contracts";

/**
 * Client-side mirror of Meridian's C# WorkflowDagValidator. It compiles the
 * engine-owned `execution` graph and reports structural/configuration
 * diagnostics without ever mutating the graph.
 */

export type DagDiagnosticSeverity = "error" | "warning";

export interface DagDiagnostic {
  severity: DagDiagnosticSeverity;
  message: string;
  nodeId?: string;
  edgeIndex?: number;
}

export interface DagValidationResult {
  isValid: boolean;
  diagnostics: DagDiagnostic[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function schemaProperties(schema: JsonSchema | undefined): Record<string, unknown> {
  if (!isRecord(schema)) {
    return {};
  }
  const properties = schema.properties;
  return isRecord(properties) ? properties : {};
}

function edgeLabel(edge: WorkflowEdge, index: number): string {
  return `Edge #${index + 1} (${edge.from || "?"} -> ${edge.to || "?"})`;
}

function collectStepReferences(expression: string): string[] {
  const references: string[] = [];
  const pattern = /steps\.([A-Za-z0-9_$-]+)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(expression)) !== null) {
    references.push(match[1]);
  }
  return references;
}

/**
 * Validates a workflow definition. `activities` is optional; when supplied it
 * enables input-mapping diagnostics against the activity catalog schemas.
 */
export function validateDag(
  definition: WorkflowDefinitionDocument,
  activities: ActivityDescriptor[] = [],
): DagValidationResult {
  const diagnostics: DagDiagnostic[] = [];
  const { execution } = definition;
  const nodes = execution.nodes ?? {};
  const edges = execution.edges ?? [];

  const add = (
    severity: DagDiagnosticSeverity,
    message: string,
    extra: { nodeId?: string; edgeIndex?: number } = {},
  ) => {
    diagnostics.push({ severity, message, ...extra });
  };

  // Entry node -------------------------------------------------------------
  const entryNodeId = execution.entryNodeId?.trim() ?? "";
  if (entryNodeId.length === 0) {
    add("error", "Entry node is required. Set execution.entryNodeId.");
  } else if (!(entryNodeId in nodes)) {
    add(
      "error",
      `Entry node '${entryNodeId}' does not exist in execution.nodes.`,
      { nodeId: entryNodeId },
    );
  }

  // Edge endpoints & self loops -------------------------------------------
  edges.forEach((edge, index) => {
    if (typeof edge.from !== "string" || !(edge.from in nodes)) {
      add(
        "error",
        `${edgeLabel(edge, index)} references unknown source node '${edge.from}'.`,
        { edgeIndex: index, nodeId: edge.from },
      );
    }
    if (typeof edge.to !== "string" || !(edge.to in nodes)) {
      add(
        "error",
        `${edgeLabel(edge, index)} references unknown target node '${edge.to}'.`,
        { edgeIndex: index, nodeId: edge.to },
      );
    }
    if (edge.from === edge.to) {
      add(
        "error",
        `${edgeLabel(edge, index)} is a self-loop. Connect it to a different node.`,
        { edgeIndex: index, nodeId: edge.from },
      );
    }
  });

  // Node configuration -----------------------------------------------------
  for (const [nodeId, node] of Object.entries(nodes)) {
    if (node.type === "human.form") {
      if (typeof node.formKey !== "string" || node.formKey.trim() === "") {
        add("error", `Human form node '${nodeId}' requires a formKey.`, {
          nodeId,
        });
      }
      if (
        typeof node.formVersion !== "number" ||
        !Number.isFinite(node.formVersion) ||
        node.formVersion <= 0
      ) {
        add(
          "error",
          `Human form node '${nodeId}' requires formVersion > 0.`,
          { nodeId },
        );
      }
      continue;
    }

    if (node.type === "activity") {
      if (
        typeof node.activityKey !== "string" ||
        node.activityKey.trim() === ""
      ) {
        add("error", `Activity node '${nodeId}' requires an activityKey.`, {
          nodeId,
        });
      }

      if (node.retry !== undefined) {
        const maxAttempts = node.retry.maxAttempts;
        const backoffSeconds = node.retry.backoffSeconds ?? 0;
        if (
          typeof maxAttempts !== "number" ||
          !Number.isInteger(maxAttempts) ||
          maxAttempts < 1
        ) {
          add(
            "error",
            `Activity node '${nodeId}' retry.maxAttempts must be >= 1.`,
            { nodeId },
          );
        }
        if (
          typeof backoffSeconds !== "number" ||
          !Number.isFinite(backoffSeconds) ||
          backoffSeconds < 0
        ) {
          add(
            "error",
            `Activity node '${nodeId}' retry.backoffSeconds must be >= 0.`,
            { nodeId },
          );
        }
      }

      const descriptor = activities.find(
        (activity) => activity.key === node.activityKey,
      );
      if (descriptor !== undefined) {
        const mapped = node.inputMap ?? {};
        for (const field of Object.keys(
          schemaProperties(descriptor.inputSchema),
        )) {
          const expression = mapped[field];
          if (typeof expression !== "string" || expression.trim() === "") {
            add(
              "warning",
              `Activity '${nodeId}' input '${field}' is not mapped in inputMap.`,
              { nodeId },
            );
          }
        }
      }
      continue;
    }

    if (node.type === "transform") {
      const outputMap = node.outputMap;
      if (outputMap === undefined || Object.keys(outputMap).length === 0) {
        add(
          "error",
          `Transform node '${nodeId}' requires at least one outputMap expression.`,
          { nodeId },
        );
      } else {
        for (const [field, expression] of Object.entries(outputMap)) {
          if (field.trim() === "") {
            add(
              "error",
              `Transform node '${nodeId}' outputMap contains an empty field name.`,
              { nodeId },
            );
          }
          if (typeof expression !== "string" || expression.trim() === "") {
            add(
              "error",
              `Transform node '${nodeId}' outputMap.${field} requires an expression.`,
              { nodeId },
            );
          }
        }
      }
      continue;
    }

    add(
      "error",
      `Node '${nodeId}' has unsupported type '${String(node.type)}'.`,
      { nodeId },
    );
  }

  // Input map structure (human.form and activity) ---------------------------
  for (const [nodeId, node] of Object.entries(nodes)) {
    if (node.type !== "human.form" && node.type !== "activity") {
      continue;
    }

    for (const [field, expression] of Object.entries(node.inputMap ?? {})) {
      if (field.trim() === "") {
        add(
          "error",
          `Node '${nodeId}' inputMap contains an empty field name.`,
          { nodeId },
        );
      }
      if (
        node.type === "human.form" &&
        (typeof expression !== "string" || expression.trim() === "")
      ) {
        add(
          "error",
          `Human form node '${nodeId}' inputMap.${field} requires an expression.`,
          { nodeId },
        );
      }
    }
  }

  // Unknown step references in inputMap/outputMap/when expressions ------------
  for (const [nodeId, node] of Object.entries(nodes)) {
    for (const [field, expression] of Object.entries(node.inputMap ?? {})) {
      if (typeof expression !== "string") {
        continue;
      }
      for (const referenced of collectStepReferences(expression)) {
        if (!(referenced in nodes)) {
          add(
            "warning",
            `Node '${nodeId}' inputMap.${field} references unknown step '${referenced}'.`,
            { nodeId },
          );
        }
      }
    }

    for (const [field, expression] of Object.entries(node.outputMap ?? {})) {
      if (typeof expression !== "string") {
        continue;
      }
      for (const referenced of collectStepReferences(expression)) {
        if (!(referenced in nodes)) {
          add(
            "warning",
            `Node '${nodeId}' outputMap.${field} references unknown step '${referenced}'.`,
            { nodeId },
          );
        }
      }
    }
  }

  edges.forEach((edge, index) => {
    if (typeof edge.when !== "string") {
      return;
    }
    for (const referenced of collectStepReferences(edge.when)) {
      if (!(referenced in nodes)) {
        add(
          "warning",
          `${edgeLabel(edge, index)} condition references unknown step '${referenced}'.`,
          { edgeIndex: index },
        );
      }
    }
  });

  // Multiple unconditional branches ---------------------------------------
  const outgoing = new Map<string, number[]>();
  edges.forEach((edge, index) => {
    const unconditional =
      edge.when === undefined ||
      (typeof edge.when === "string" && edge.when.trim() === "");
    if (!unconditional) {
      return;
    }
    const list = outgoing.get(edge.from) ?? [];
    list.push(index);
    outgoing.set(edge.from, list);
  });
  for (const [nodeId, indexes] of outgoing) {
    if (indexes.length > 1) {
      add(
        "warning",
        `Node '${nodeId}' has ${indexes.length} unconditional outgoing edges; all targets will run in parallel. Add 'when' conditions if that is unintended.`,
        { nodeId, edgeIndex: indexes[0] },
      );
    }
  }

  // Cycle detection (3-color DFS) -----------------------------------------
  const adjacency = new Map<string, string[]>();
  for (const id of Object.keys(nodes)) {
    adjacency.set(id, []);
  }
  edges.forEach((edge) => {
    if (
      edge.from in nodes &&
      edge.to in nodes &&
      edge.from !== edge.to
    ) {
      adjacency.get(edge.from)?.push(edge.to);
    }
  });

  const color = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];
  const reportedCycles = new Set<string>();

  const visit = (nodeId: string) => {
    color.set(nodeId, 1);
    stack.push(nodeId);

    for (const target of adjacency.get(nodeId) ?? []) {
      const targetColor = color.get(target) ?? 0;
      if (targetColor === 0) {
        visit(target);
      } else if (targetColor === 1) {
        const start = stack.indexOf(target);
        const cycle = [...stack.slice(start), target].join(" -> ");
        if (!reportedCycles.has(cycle)) {
          reportedCycles.add(cycle);
          add("error", `Cycle detected: ${cycle}.`, { nodeId: target });
        }
      }
    }

    stack.pop();
    color.set(nodeId, 2);
  };

  for (const nodeId of Object.keys(nodes)) {
    if ((color.get(nodeId) ?? 0) === 0) {
      visit(nodeId);
    }
  }

  // Reachability (BFS from entry) -----------------------------------------
  if (entryNodeId.length > 0 && entryNodeId in nodes) {
    const reachable = new Set<string>([entryNodeId]);
    const queue: string[] = [entryNodeId];
    while (queue.length > 0) {
      const current = queue.shift() as string;
      for (const target of adjacency.get(current) ?? []) {
        if (!reachable.has(target)) {
          reachable.add(target);
          queue.push(target);
        }
      }
    }

    for (const nodeId of Object.keys(nodes)) {
      if (!reachable.has(nodeId)) {
        add(
          "warning",
          `Node '${nodeId}' is unreachable from entry node '${entryNodeId}'.`,
          { nodeId },
        );
      }
    }
  }

  return {
    isValid: diagnostics.every((diagnostic) => diagnostic.severity !== "error"),
    diagnostics,
  };
}

/** Alias kept for callers that prefer an explicit workflow-oriented name. */
export const validateWorkflowDag = validateDag;

/**
 * Produces a clean left-to-right layered layout using topological depth.
 * Only `canvas` is changed; `execution` is returned by reference untouched.
 */
export function computeTopologicalLayout(
  definition: WorkflowDefinitionDocument,
): WorkflowDefinitionDocument {
  const nodes = definition.execution.nodes ?? {};
  const edges = definition.execution.edges ?? [];
  const nodeIds = Object.keys(nodes);

  const adjacency = new Map<string, string[]>();
  const inDegree = new Map<string, number>();
  for (const id of nodeIds) {
    adjacency.set(id, []);
    inDegree.set(id, 0);
  }

  for (const edge of edges) {
    if (
      edge.from in nodes &&
      edge.to in nodes &&
      edge.from !== edge.to
    ) {
      adjacency.get(edge.from)?.push(edge.to);
      inDegree.set(edge.to, (inDegree.get(edge.to) ?? 0) + 1);
    }
  }

  const layer = new Map<string, number>();
  const queue: string[] = nodeIds.filter((id) => (inDegree.get(id) ?? 0) === 0);
  for (const id of queue) {
    layer.set(id, 0);
  }

  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    const current = queue[cursor];
    const nextLayer = (layer.get(current) ?? 0) + 1;
    for (const target of adjacency.get(current) ?? []) {
      layer.set(target, Math.max(layer.get(target) ?? 0, nextLayer));
      const remaining = (inDegree.get(target) ?? 1) - 1;
      inDegree.set(target, remaining);
      if (remaining === 0) {
        queue.push(target);
      }
    }
  }

  // Cycles/unreachable nodes still receive a deterministic column.
  const assignedLayers = Array.from(layer.values());
  const fallbackLayer =
    assignedLayers.length > 0 ? Math.max(...assignedLayers) + 1 : 0;
  for (const id of nodeIds) {
    if (!layer.has(id)) {
      layer.set(id, fallbackLayer);
    }
  }

  const rows = new Map<number, string[]>();
  for (const id of nodeIds) {
    const nodeLayer = layer.get(id) ?? 0;
    const row = rows.get(nodeLayer) ?? [];
    row.push(id);
    rows.set(nodeLayer, row);
  }

  const canvasNodes = { ...(definition.canvas.nodes ?? {}) };
  const sortedLayers = Array.from(rows.keys()).sort((a, b) => a - b);
  for (const nodeLayer of sortedLayers) {
    const column = rows.get(nodeLayer) ?? [];
    column.forEach((nodeId, rowIndex) => {
      const existing = canvasNodes[nodeId] ?? { position: { x: 0, y: 0 } };
      canvasNodes[nodeId] = {
        ...existing,
        position: {
          x: 80 + nodeLayer * 340,
          y: 80 + rowIndex * 200,
        },
      };
    });
  }

  return {
    ...definition,
    canvas: {
      ...definition.canvas,
      nodes: canvasNodes,
    },
  };
}