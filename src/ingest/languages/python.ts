import path from 'node:path';
import Parser from 'web-tree-sitter';

import type { ParseResult } from '../parse.js';
import type { GraphEdge, GraphNode } from '../../graph/types.js';

let cachedLanguage: Parser.Language | null = null;

async function grammar(): Promise<Parser.Language> {
  if (cachedLanguage) {
    return cachedLanguage;
  }

  const wasmPath = path.resolve(
    'node_modules/tree-sitter-wasms/out/tree-sitter-python.wasm',
  );

  cachedLanguage = await Parser.Language.load(wasmPath);
  return cachedLanguage;
}

const PYTHON_QUERY = `
  (function_definition
    name: (identifier) @function.name) @function.def

  (class_definition
    name: (identifier) @class.name) @class.def

  (call
    function: [
      (identifier) @call.name
      (attribute
        attribute: (identifier) @call.name)
    ]) @call.site

  (import_statement
    name: (dotted_name) @import.module) @import.stmt

  (import_from_statement
    module_name: (dotted_name) @import.from.module
    name: [
      (dotted_name) @import.from.name
      (aliased_import
        name: (dotted_name) @import.from.name)
    ]+) @import.from.stmt
`;

export const python = {
  id: 'python',
  exts: ['.py'],

  grammar,

  async extract(tree: Parser.Tree, src: string, relPath: string): Promise<ParseResult> {
    const lang = await grammar();
    const query = lang.query(PYTHON_QUERY);
    const matches = query.matches(tree.rootNode);

    const lineCount = src.length === 0 ? 1 : src.split('\n').length;
    const fileNodeId = makeFileId(relPath);

    const nodes: GraphNode[] = [
      {
        id: fileNodeId,
        kind: 'File',
        name: relPath,
        filePath: relPath,
        startLine: 1,
        endLine: lineCount,
      },
    ];

    const edges: GraphEdge[] = [];
    const rawCalls: ParseResult['rawCalls'] = [];
    const imports: ParseResult['imports'] = [];

    const seenNodeIds = new Set<string>([fileNodeId]);
    const sourceLines = src.split('\n');

    for (const match of matches) {
      const captures = toCaptureMap(match.captures);

      if (captures['class.def'] && captures['class.name']) {
        const classNode = makeClassNode(relPath, captures['class.name'], captures['class.def']);
        if (!seenNodeIds.has(classNode.id)) {
          nodes.push(classNode);
          seenNodeIds.add(classNode.id);
          edges.push(makeContainsEdge(fileNodeId, classNode.id));
        }
        continue;
      }

      if (captures['function.def'] && captures['function.name']) {
        const fnDef = captures['function.def'];
        const fnName = captures['function.name'];
        const enclosingClass = findEnclosingClassName(fnDef);

        const node = enclosingClass
          ? makeMethodNode(relPath, enclosingClass, fnName, fnDef, sourceLines)
          : makeFunctionNode(relPath, fnName, fnDef, sourceLines);

        if (!seenNodeIds.has(node.id)) {
          nodes.push(node);
          seenNodeIds.add(node.id);
          edges.push(makeContainsEdge(fileNodeId, node.id));
        }
        continue;
      }

      if (captures['call.site'] && captures['call.name']) {
        const callSite = captures['call.site'];
        const callName = captures['call.name'].text.trim();
        const fromId = findEnclosingCallableId(callSite, relPath);

        rawCalls.push({
          fromId: fromId ?? fileNodeId,
          calleeName: callName,
          line: callSite.startPosition.row + 1,
        });
        continue;
      }

      if (captures['import.stmt'] && captures['import.module']) {
        imports.push({
          fromFile: relPath,
          source: captures['import.module'].text.trim(),
          names: [],
        });
        continue;
      }

      if (captures['import.from.stmt'] && captures['import.from.module']) {
        const names = match.captures
          .filter((capture) => capture.name === 'import.from.name')
          .map((capture) => capture.node.text.trim())
          .filter(Boolean);

        imports.push({
          fromFile: relPath,
          source: captures['import.from.module'].text.trim(),
          names,
        });
      }
    }

    return {
      nodes,
      edges,
      rawCalls,
      imports,
    };
  },
};

function toCaptureMap(
  captures: Array<{ name: string; node: Parser.SyntaxNode }>,
): Record<string, Parser.SyntaxNode> {
  const map: Record<string, Parser.SyntaxNode> = {};
  for (const capture of captures) {
    if (!(capture.name in map)) {
      map[capture.name] = capture.node;
    }
  }
  return map;
}

function makeFileId(relPath: string): string {
  return `File:${relPath}`;
}

function makeFunctionId(relPath: string, fnName: string): string {
  return `Function:${relPath}:${fnName}`;
}

function makeClassId(relPath: string, className: string): string {
  return `Class:${relPath}:${className}`;
}

function makeMethodId(relPath: string, className: string, methodName: string): string {
  return `Method:${relPath}:${className}.${methodName}`;
}

function makeFunctionNode(
  relPath: string,
  nameNode: Parser.SyntaxNode,
  defNode: Parser.SyntaxNode,
  sourceLines: string[],
): GraphNode {
  return {
    id: makeFunctionId(relPath, nameNode.text.trim()),
    kind: 'Function',
    name: nameNode.text.trim(),
    filePath: relPath,
    startLine: defNode.startPosition.row + 1,
    endLine: defNode.endPosition.row + 1,
    signature: readSignature(defNode, sourceLines),
  };
}

function makeClassNode(
  relPath: string,
  nameNode: Parser.SyntaxNode,
  defNode: Parser.SyntaxNode,
): GraphNode {
  return {
    id: makeClassId(relPath, nameNode.text.trim()),
    kind: 'Class',
    name: nameNode.text.trim(),
    filePath: relPath,
    startLine: defNode.startPosition.row + 1,
    endLine: defNode.endPosition.row + 1,
    signature: defNode.text.split('\n')[0]?.trim() ?? '',
  };
}

function makeMethodNode(
  relPath: string,
  className: string,
  nameNode: Parser.SyntaxNode,
  defNode: Parser.SyntaxNode,
  sourceLines: string[],
): GraphNode {
  return {
    id: makeMethodId(relPath, className, nameNode.text.trim()),
    kind: 'Method',
    name: nameNode.text.trim(),
    filePath: relPath,
    startLine: defNode.startPosition.row + 1,
    endLine: defNode.endPosition.row + 1,
    signature: readSignature(defNode, sourceLines),
  };
}

function makeContainsEdge(from: string, to: string): GraphEdge {
  return {
    from,
    to,
    kind: 'CONTAINS',
    confidence: 1,
    reason: 'same-file',
  };
}

function readSignature(defNode: Parser.SyntaxNode, sourceLines: string[]): string {
  const startLineIndex = defNode.startPosition.row;
  return sourceLines[startLineIndex]?.trim() ?? defNode.text.split('\n')[0]?.trim() ?? '';
}

function findEnclosingClassName(node: Parser.SyntaxNode): string | null {
  let current: Parser.SyntaxNode | null = node.parent;

  while (current) {
    if (current.type === 'class_definition') {
      const nameNode = current.childForFieldName('name');
      if (nameNode) {
        return nameNode.text.trim();
      }
    }
    current = current.parent;
  }

  return null;
}

function findEnclosingCallableId(node: Parser.SyntaxNode, relPath: string): string | null {
  let current: Parser.SyntaxNode | null = node.parent;

  while (current) {
    if (current.type === 'function_definition') {
      const nameNode = current.childForFieldName('name');
      if (!nameNode) {
        return null;
      }

      const className = findEnclosingClassName(current);
      if (className) {
        return makeMethodId(relPath, className, nameNode.text.trim());
      }

      return makeFunctionId(relPath, nameNode.text.trim());
    }

    current = current.parent;
  }

  return null;
}