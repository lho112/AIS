import type { Graph, GraphEdge } from '../graph/types.js';
import type { ParseResult } from './parse.js';

/**
 * 2-tier call resolution (lightweight version of GitNexus's 3-tier):
 *   Tier 1 (same-file):  match by name within the same file        → conf 0.9
 *   Tier 2 (global):     match by name anywhere; pick first        → conf 0.4
 *
 * Imports: best-effort relative-path resolution; no node_modules walk.
 */
export function resolve(graph: Graph, perFile: ParseResult[]): void {
  const byNameGlobal = new Map<string, string[]>();   // name → candidate ids
  const byFileName = new Map<string, Map<string, string>>();

  for (const id in graph.nodes) {
    const n = graph.nodes[id];
    if (n && (n.kind === 'Function' || n.kind === 'Method')) {
      (byNameGlobal.get(n.name) ?? byNameGlobal.set(n.name, []).get(n.name)!).push(id);
      const m = byFileName.get(n.filePath) ?? new Map();
      m.set(n.name, id); byFileName.set(n.filePath, m);
    }
  }

  for (const pr of perFile) {
    for (const c of pr.rawCalls) {
      const fileOfFrom = graph.nodes[c.fromId]?.filePath;
      const sameFile = fileOfFrom && byFileName.get(fileOfFrom)?.get(c.calleeName);
      if (sameFile) {
        push(graph.edges, { from: c.fromId, to: sameFile, kind: 'CALLS',
                            confidence: 0.9, reason: 'same-file' });
        continue;
      }
      const cands = byNameGlobal.get(c.calleeName);
      if (cands?.length) {
        const candidate = cands[0];
        if (!candidate) {
          continue;
        }
        push(graph.edges, { from: c.fromId, to: candidate, kind: 'CALLS',
                            confidence: 0.4, reason: 'global-fallback' });
      }
    }
  }
}

function push(arr: GraphEdge[], e: GraphEdge) { arr.push(e); }