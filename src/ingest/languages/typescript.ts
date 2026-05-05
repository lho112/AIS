import Parser from 'web-tree-sitter';
import path from 'node:path';
import type { ParseResult } from '../parse.js';
import type { GraphEdge, GraphNode } from '../../graph/types.js';

let _grammar: Parser.Language | null = null;
async function grammar(): Promise<Parser.Language> {
  if (!_grammar) {
    const wasm = path.resolve('node_modules/tree-sitter-wasms/out/tree-sitter-typescript.wasm');
    _grammar = await Parser.Language.load(wasm);
  }
  return _grammar;
}

const QUERY = `
  (function_declaration name: (identifier) @fn.name) @fn.def
  (class_declaration    name: (type_identifier) @cls.name) @cls.def
  (method_definition    name: (property_identifier) @method.name) @method.def
  (call_expression
    function: [
      (identifier) @call.name
      (member_expression property: (property_identifier) @call.name)
    ]) @call.site
  (import_statement
    source: (string (string_fragment) @import.source)) @import.stmt
`;

export const typescript = {
  id: 'typescript',
  exts: ['.ts', '.tsx'],
  grammar,
  async extract(tree: Parser.Tree, src: string, rel: string): Promise<ParseResult> {
    const q = (await grammar()).query(QUERY);
    const matches = q.matches(tree.rootNode);

    const fileId = `File:${rel}`;
    const nodes: GraphNode[] = [{ id: fileId, kind: 'File', name: rel,
                                  filePath: rel, startLine: 1, endLine: src.split('\n').length }];
    const edges: GraphEdge[] = [];
    const rawCalls: ParseResult['rawCalls'] = [];
    const imports: ParseResult['imports'] = [];

    for (const m of matches) {
      const byTag: Record<string, Parser.SyntaxNode | undefined> = Object.fromEntries(
        m.captures.map((capture) => [capture.name, capture.node]),
      );
      const fnDef = byTag['fn.def'];
      const fnName = byTag['fn.name'];
      if (fnDef && fnName) {
        const id = `Function:${rel}:${fnName.text}`;
        nodes.push({ id, kind: 'Function', name: fnName.text,
          filePath: rel, startLine: fnDef.startPosition.row + 1,
          endLine: fnDef.endPosition.row + 1,
          signature: fnDef.text.split('\n')[0] ?? '' });
        edges.push({ from: fileId, to: id, kind: 'CONTAINS' as const,
                     confidence: 1, reason: 'same-file' as const });
      }
      // ... class/method analogous (omitted for brevity)
      const callSite = byTag['call.site'];
      const callName = byTag['call.name'];
      if (callSite && callName) {
        // We resolve later; just record the syntactic call
        const enclosing = findEnclosingDef(callSite);
        rawCalls.push({ fromId: enclosing ?? fileId,
                        calleeName: callName.text,
                        line: callSite.startPosition.row + 1 });
      }
      const importSource = byTag['import.source'];
      if (byTag['import.stmt'] && importSource) {
        imports.push({ fromFile: rel, source: importSource.text, names: [] });
      }
    }
    return { nodes, edges, rawCalls, imports };
  },
};

function findEnclosingDef(_n: Parser.SyntaxNode): string | null {
  // Walk up to the nearest function/method/class def; omitted for brevity.
  return null;
}