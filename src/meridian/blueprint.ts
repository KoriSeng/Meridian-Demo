import type {
  ActivityDescriptor,
  DualSchemaFormDefinition,
  JsonSchema,
  WorkflowDefinitionDocument,
} from "./contracts";

/** Converts activity/form keys into safe snake_case node ids. */
export function toSnakeCase(value: string): string {
  const normalized = value
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase();
  return normalized.length > 0 ? normalized : "node";
}

export function isValidNodeId(value: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(value);
}

export function uniqueNodeId(
  base: string,
  nodes: Record<string, unknown>,
): string {
  const safeBase = isValidNodeId(base) ? base : toSnakeCase(base);
  if (!(safeBase in nodes)) {
    return safeBase;
  }

  let suffix = 2;
  while (`${safeBase}_${suffix}` in nodes) {
    suffix += 1;
  }
  return `${safeBase}_${suffix}`;
}

function escapeRegExp(value: string): string {
  let escaped = '';
  for (const char of value) {
    if ('\\^$.*+?()[]{}|'.includes(char)) {
      escaped += '\\';
    }
    escaped += char;
  }
  return escaped;
}

function rewriteStepReferences(
  expression: string,
  oldId: string,
  newId: string,
): string {
  const pattern = new RegExp(
    `steps\\.${escapeRegExp(oldId)}(?=\\.|\\[)`,
    "g",
  );
  return expression.replace(pattern, `steps.${newId}`);
}

function rewriteExpressionMap(
  expressions: Record<string, string> | undefined,
  oldId: string,
  newId: string,
): Record<string, string> | undefined {
  if (expressions === undefined) {
    return undefined;
  }
  return Object.fromEntries(
    Object.entries(expressions).map(([key, expression]) => [
      key,
      rewriteStepReferences(expression, oldId, newId),
    ]),
  );
}

/**
 * Renames a node everywhere it is referenced: execution.nodes,
 * entryNodeId, edge endpoints, canvas.nodes and downstream
 * `steps.<oldId>.` expression references.
 */
export function renameNode(
  definition: WorkflowDefinitionDocument,
  oldId: string,
  requestedId: string,
): WorkflowDefinitionDocument {
  const newId = requestedId.trim();
  if (newId === oldId) {
    return definition;
  }
  if (!isValidNodeId(newId)) {
    throw new Error(
      "Node ids must start with a letter or underscore and contain only letters, numbers and underscores.",
    );
  }
  if (newId in definition.execution.nodes) {
    throw new Error(`A node named '${newId}' already exists.`);
  }
  if (!(oldId in definition.execution.nodes)) {
    throw new Error(`Node '${oldId}' no longer exists.`);
  }

  const renamedNodes: typeof definition.execution.nodes = {};
  for (const [id, node] of Object.entries(definition.execution.nodes)) {
    const targetId = id === oldId ? newId : id;
    const inputMap = rewriteExpressionMap(node.inputMap, oldId, newId);
    const outputMap = rewriteExpressionMap(node.outputMap, oldId, newId);
    renamedNodes[targetId] = {
      ...node,
      ...(inputMap !== undefined ? { inputMap } : {}),
      ...(outputMap !== undefined ? { outputMap } : {}),
    };
  }

  const canvasNodes = { ...(definition.canvas.nodes ?? {}) };
  if (oldId in canvasNodes) {
    canvasNodes[newId] = canvasNodes[oldId];
    delete canvasNodes[oldId];
  }

  return {
    ...definition,
    execution: {
      ...definition.execution,
      entryNodeId:
        definition.execution.entryNodeId === oldId
          ? newId
          : definition.execution.entryNodeId,
      nodes: renamedNodes,
      edges: definition.execution.edges.map((edge) => ({
        ...edge,
        from: edge.from === oldId ? newId : edge.from,
        to: edge.to === oldId ? newId : edge.to,
        ...(edge.when !== undefined
          ? { when: rewriteStepReferences(edge.when, oldId, newId) }
          : {}),
      })),
    },
    canvas: {
      ...definition.canvas,
      nodes: canvasNodes,
    },
  };
}

/** Removes a node, its wires and its canvas position. */
export function removeNode(
  definition: WorkflowDefinitionDocument,
  nodeId: string,
): WorkflowDefinitionDocument {
  if (!(nodeId in definition.execution.nodes)) {
    return definition;
  }

  const nodes = { ...definition.execution.nodes };
  delete nodes[nodeId];

  const canvasNodes = { ...(definition.canvas.nodes ?? {}) };
  delete canvasNodes[nodeId];

  const remainingIds = Object.keys(nodes);
  const entryNodeId =
    definition.execution.entryNodeId === nodeId
      ? (remainingIds[0] ?? "")
      : definition.execution.entryNodeId;

  return {
    ...definition,
    execution: {
      ...definition.execution,
      entryNodeId,
      nodes,
      edges: definition.execution.edges.filter(
        (edge) => edge.from !== nodeId && edge.to !== nodeId,
      ),
    },
    canvas: {
      ...definition.canvas,
      nodes: canvasNodes,
    },
  };
}

/** Breadth-first walk over reverse edges; returns ancestors of `nodeId`. */
export function collectUpstreamNodeIds(
  definition: WorkflowDefinitionDocument,
  nodeId: string,
): string[] {
  const visited = new Set<string>();
  const queue: string[] = [nodeId];

  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    const current = queue[cursor];
    for (const edge of definition.execution.edges) {
      if (edge.to === current && !visited.has(edge.from)) {
        visited.add(edge.from);
        queue.push(edge.from);
      }
    }
  }

  visited.delete(nodeId);
  return Array.from(visited);
}

export function schemaProperties(
  schema: JsonSchema | undefined,
): Record<string, { type?: string; [key: string]: unknown }> {
  if (typeof schema !== "object" || schema === null) {
    return {};
  }
  const properties = (schema as Record<string, unknown>).properties;
  if (typeof properties !== "object" || properties === null) {
    return {};
  }
  return properties as Record<
    string,
    { type?: string; [key: string]: unknown }
  >;
}

export function findActivity(
  activities: ActivityDescriptor[],
  key: string | undefined,
): ActivityDescriptor | undefined {
  return activities.find((activity) => activity.key === key);
}

export function findForm(
  forms: DualSchemaFormDefinition[],
  key: string | undefined,
  version: number | undefined,
): DualSchemaFormDefinition | undefined {
  return forms.find(
    (form) => form.formKey === key && form.version === version,
  );
}

/** Upstream output references, e.g. steps.sanctions_check.output.riskScore. */
export function collectUpstreamOutputChips(
  definition: WorkflowDefinitionDocument,
  nodeId: string,
  activities: ActivityDescriptor[],
  forms: DualSchemaFormDefinition[],
  options: { includeSelf?: boolean } = {},
): string[] {
  const ids = options.includeSelf
    ? [nodeId, ...collectUpstreamNodeIds(definition, nodeId)]
    : collectUpstreamNodeIds(definition, nodeId);

  const chips: string[] = [];
  for (const id of ids) {
    const node = definition.execution.nodes[id];
    if (node === undefined) {
      continue;
    }

    let properties: Record<string, unknown> = {};
    let transformFields: string[] | undefined;
    if (node.type === "activity") {
      properties = schemaProperties(
        findActivity(activities, node.activityKey)?.outputSchema,
      );
    } else if (node.type === "human.form") {
      properties = schemaProperties(
        findForm(forms, node.formKey, node.formVersion)?.jsonSchema,
      );
    } else if (node.type === "transform") {
      transformFields = Object.keys(node.outputMap ?? {});
    }

    const fields = transformFields ?? Object.keys(properties);
    if (fields.length === 0) {
      chips.push(`steps.${id}.output`);
      continue;
    }
    for (const field of fields) {
      chips.push(`steps.${id}.output.${field}`);
    }
  }

  return Array.from(new Set(chips));
}

export function edgeId(from: string, to: string, index: number): string {
  return `${from}->${to}:${index}`;
}