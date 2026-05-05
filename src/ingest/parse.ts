import Parser from 'web-tree-sitter';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { getLanguage } from './languages/index.js';
import type { GraphNode, GraphEdge } from '../graph/types.js';

await Parser.init();

export interface ParseResult {
  nodes: GraphNode[];
  edges: GraphEdge[];          // CONTAINS only at this stage
  rawCalls: { fromId: string; calleeName: string; line: number }[];
  imports: { fromFile: string; source: string; names: string[] }[];
}

export async function parseFile(repo: string, rel: string): Promise<ParseResult | null> {
  const lang = getLanguage(rel);
  if (!lang) return null;

  const src = await fs.readFile(path.join(repo, rel), 'utf8');
  const parser = new Parser();
  parser.setLanguage(await lang.grammar());
  const tree = parser.parse(src);

  // Each language module returns capture-tagged matches
  return lang.extract(tree, src, rel);
}