import type { Graph, GraphEdge, GraphNode } from '../graph/types.js';
import type { BM25 } from '../search/bm25.js';
import { search as searchBm25 } from '../search/bm25.js';

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface ToolContext {
  graph: Graph;
  index: BM25;
}

export const TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: 'search_code',
    description:
      'BM25 search over indexed symbols. Returns ranked functions, methods, and classes with file and line.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Free-text search query' },
        limit: { type: 'number', description: 'Max number of results', default: 10 },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'symbol_context',
    description:
      'Return definitions matching a symbol name plus direct callers, direct callees, and direct imports.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Exact symbol name' },
      },
      required: ['name'],
      additionalProperties: false,
    },
  },
  {
    name: 'find_callers',
    description:
      'Find direct or transitive callers of a symbol by name. Useful for blast-radius checks before edits.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Exact symbol name' },
        depth: { type: 'number', description: 'Traversal depth', default: 1 },
      },
      required: ['name'],
      additionalProperties: false,
    },
  },
];

export async function executeTool(
  toolName: string,
  args: Record<string, unknown> | undefined,
  ctx: ToolContext,
): Promise<string> {
  switch (toolName) {
    case 'search_code':
      return runSearchCode(args, ctx);
    case 'symbol_context':
      return runSymbolContext(args, ctx);
    case 'find_callers':
      return runFindCallers(args, ctx);
    default:
      throw new Error(`Unknown tool: ${toolName}`);
  }
}

function runSearchCode(args: Record<string, unknown> | undefined, ctx: ToolContext): string {
  const query = asRequiredString(args?.query, 'query');
  const limit = asPositiveInt(args?.limit, 10);

  const hits = searchBm25(ctx.index, query, limit);

  if (hits.length === 0) {
    return `No matches found for query: ${query}`;
  }

  const lines: string[] = [];
  lines.push(`Top matches for "${query}":`);

  for (const hit of hits) {
    const node = ctx.graph.nodes[hit.id];
    if (!node) {
      continue;
    }

    lines.push(formatSearchHit(node, hit.score));
  }

  return lines.join('\n');
}

function runSymbolContext(args: Record<string, unknown> | undefined, ctx: ToolContext): string {
  const name = asRequiredString(args?.name, 'name');
  const matches = findNodesByExactName(ctx.graph, name);

  if (matches.length === 0) {
    return `Symbol not found: ${name}`;
  }

  const blocks: string[] = [];

  for (const node of matches) {
    const directCallers = getIncomingByKind(ctx.graph, node.id, 'CALLS');
    const directCallees = getOutgoingByKind(ctx.graph, node.id, 'CALLS');
    const directImports = getIncomingByKind(ctx.graph, node.id, 'IMPORTS');

    blocks.push([
      `### ${node.kind} ${node.name}`,
      `Location: ${node.filePath}:${node.startLine}-${node.endLine}`,
      node.signature ? `Signature: ${node.signature}` : 'Signature: —',
      '',
      formatNodeList('Direct callers', directCallers),
      formatNodeList('Direct callees', directCallees),
      formatNodeList('Direct importers', directImports),
    ].join('\n'));
  }

  return blocks.join('\n\n');
}

function runFindCallers(args: Record<string, unknown> | undefined, ctx: ToolContext): string {
  const name = asRequiredString(args?.name, 'name');
  const depth = asPositiveInt(args?.depth, 1);

  const targets = findNodesByExactName(ctx.graph, name);
  if (targets.length === 0) {
    return `Symbol not found: ${name}`;
  }

  const visited = new Set<string>();
  const output = new Map<string, { node: GraphNode; depth: number; via: string[] }>();

  let frontier = new Set<string>(targets.map((node) => node.id));

  for (let currentDepth = 1; currentDepth <= depth; currentDepth += 1) {
    const nextFrontier = new Set<string>();

    for (const edge of ctx.graph.edges) {
      if (edge.kind !== 'CALLS') {
        continue;
      }

      if (!frontier.has(edge.to)) {
        continue;
      }

      if (visited.has(edge.from)) {
        continue;
      }

      const caller = ctx.graph.nodes[edge.from];
      const callee = ctx.graph.nodes[edge.to];
      if (!caller || !callee) {
        continue;
      }

      visited.add(edge.from);
      nextFrontier.add(edge.from);

      output.set(edge.from, {
        node: caller,
        depth: currentDepth,
        via: [callee.name],
      });
    }

    frontier = nextFrontier;
    if (frontier.size === 0) {
      break;
    }
  }

  if (output.size === 0) {
    return `No callers found for symbol: ${name}`;
  }

  const sorted = [...output.values()].sort((a, b) => {
    if (a.depth !== b.depth) {
      return a.depth - b.depth;
    }
    return a.node.filePath.localeCompare(b.node.filePath) || a.node.startLine - b.node.startLine;
  });

  const lines: string[] = [];
  lines.push(`Callers of "${name}" (depth <= ${depth}):`);

  for (const entry of sorted) {
    lines.push(
      `- depth ${entry.depth}: ${entry.node.kind} ${entry.node.name} — ${entry.node.filePath}:${entry.node.startLine}`,
    );
  }

  return lines.join('\n');
}

function findNodesByExactName(graph: Graph, name: string): GraphNode[] {
  return Object.values(graph.nodes)
    .filter((node) => node.name === name)
    .sort((a, b) => a.filePath.localeCompare(b.filePath) || a.startLine - b.startLine);
}

function getIncomingByKind(graph: Graph, nodeId: string, kind: GraphEdge['kind']): GraphNode[] {
  return graph.edges
    .filter((edge) => edge.kind === kind && edge.to === nodeId)
    .map((edge) => graph.nodes[edge.from])
    .filter(isDefined)
    .sort(compareNodes);
}

function getOutgoingByKind(graph: Graph, nodeId: string, kind: GraphEdge['kind']): GraphNode[] {
  return graph.edges
    .filter((edge) => edge.kind === kind && edge.from === nodeId)
    .map((edge) => graph.nodes[edge.to])
    .filter(isDefined)
    .sort(compareNodes);
}

function formatSearchHit(node: GraphNode, score: number): string {
  const parts = [
    `- ${node.kind} ${node.name}`,
    `  Location: ${node.filePath}:${node.startLine}`,
    `  Score: ${score.toFixed(4)}`,
  ];

  if (node.signature) {
    parts.push(`  Signature: ${node.signature}`);
  }

  return parts.join('\n');
}

function formatNodeList(title: string, nodes: GraphNode[]): string {
  if (nodes.length === 0) {
    return `${title}: —`;
  }

  return [
    `${title}:`,
    ...nodes.map((node) => `- ${node.kind} ${node.name} — ${node.filePath}:${node.startLine}`),
  ].join('\n');
}

function compareNodes(a: GraphNode, b: GraphNode): number {
  return a.filePath.localeCompare(b.filePath) || a.startLine - b.startLine || a.name.localeCompare(b.name);
}

function asRequiredString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`Missing or invalid required string field: ${field}`);
  }
  return value.trim();
}

function asPositiveInt(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }

  const intValue = Math.floor(value);
  return intValue > 0 ? intValue : fallback;
}

function isDefined<T>(value: T | undefined): value is T {
  return value !== undefined;
}