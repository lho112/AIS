export type NodeKind = 'File' | 'Function' | 'Class' | 'Method';

export interface GraphNode {
  id: string;            // e.g. "Function:src/auth.ts:validateUser"
  kind: NodeKind;
  name: string;
  filePath: string;
  startLine: number;
  endLine: number;
  signature?: string;    // first line of body for context
}

export type EdgeKind = 'CONTAINS' | 'CALLS' | 'IMPORTS';

export interface GraphEdge {
  from: string;
  to: string;
  kind: EdgeKind;
  confidence: number;    // 0..1
  reason: 'same-file' | 'import-resolved' | 'global-fallback';
}

export interface Graph {
  nodes: Record<string, GraphNode>;
  edges: GraphEdge[];
  meta: { repoPath: string; indexedAt: string; commit?: string };
}