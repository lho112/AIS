import path from 'node:path';
import process from 'node:process';
import { promises as fs } from 'node:fs';

import { scan } from '../ingest/scan.js';
import { parseFile, type ParseResult } from '../ingest/parse.js';
import { resolve } from '../ingest/resolve.js';
import type { Graph, GraphNode } from '../graph/types.js';
import { getDatabasePath, saveGraphArtifacts } from '../graph/store.js';
import { build as buildBm25 } from '../search/bm25.js';

export interface AnalyzeOptions {
  force?: boolean;
}

const OUTPUT_DIR = '.ais';

interface AnalyzeStats {
  scannedFiles: number;
  parsedFiles: number;
  skippedFiles: number;
  nodeCount: number;
  edgeCount: number;
  durationMs: number;
}

export async function runAnalyze(inputPath: string, opts: AnalyzeOptions = {}): Promise<void> {
  const startedAt = Date.now();
  const repoPath = path.resolve(inputPath);

  await assertDirectoryExists(repoPath);
  await ensureOutputDir(repoPath);
  await ensureGitignoreEntry(repoPath, `${OUTPUT_DIR}/`);

  const files = await scan(repoPath);

  if (files.length === 0) {
    console.log('No supported source files found. Nothing to analyze.');
    return;
  }

  const commit = await detectGitCommit(repoPath);
  const graph: Graph = {
    nodes: {},
    edges: [],
    meta: {
      repoPath,
      indexedAt: new Date().toISOString(),
      ...(commit !== undefined && { commit }),
    },
  };

  const perFileResults: ParseResult[] = [];
  let parsedFiles = 0;
  let skippedFiles = 0;

  for (const relPath of files) {
    try {
      const parsed = await parseFile(repoPath, relPath);
      if (!parsed) {
        skippedFiles += 1;
        continue;
      }

      parsedFiles += 1;
      perFileResults.push(parsed);

      for (const node of parsed.nodes) {
        graph.nodes[node.id] = node;
      }

      graph.edges.push(...parsed.edges);
    } catch (error) {
      skippedFiles += 1;
      console.warn(`[ais] Failed to parse ${relPath}: ${formatError(error)}`);
    }
  }

  resolve(graph, perFileResults);

  const bm25Docs = buildSearchDocuments(graph);
  const bm25Index = buildBm25(bm25Docs);

  await saveGraphArtifacts(repoPath, graph, bm25Index);

  const stats: AnalyzeStats = {
    scannedFiles: files.length,
    parsedFiles,
    skippedFiles,
    nodeCount: Object.keys(graph.nodes).length,
    edgeCount: graph.edges.length,
    durationMs: Date.now() - startedAt,
  };

  printSummary(stats, repoPath);
}

async function assertDirectoryExists(dirPath: string): Promise<void> {
  const stat = await fs.stat(dirPath).catch(() => null);
  if (!stat || !stat.isDirectory()) {
    throw new Error(`Path is not a directory: ${dirPath}`);
  }
}

async function ensureOutputDir(repoPath: string): Promise<void> {
  await fs.mkdir(path.join(repoPath, OUTPUT_DIR), { recursive: true });
}

async function ensureGitignoreEntry(repoPath: string, entry: string): Promise<void> {
  const gitignorePath = path.join(repoPath, '.gitignore');

  let contents = '';
  try {
    contents = await fs.readFile(gitignorePath, 'utf8');
  } catch {
    contents = '';
  }

  const normalizedLines = new Set(
    contents
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean),
  );

  if (normalizedLines.has(entry)) {
    return;
  }

  const updated = contents.trimEnd().length > 0 ? `${contents.trimEnd()}\n${entry}\n` : `${entry}\n`;
  await fs.writeFile(gitignorePath, updated, 'utf8');
}

async function detectGitCommit(repoPath: string): Promise<string | undefined> {
  try {
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const execFileAsync = promisify(execFile);

    const result = await execFileAsync('git', ['rev-parse', 'HEAD'], {
      cwd: repoPath,
      timeout: 5000,
      windowsHide: true,
    });

    return result.stdout.trim() || undefined;
  } catch {
    return undefined;
  }
}

function buildSearchDocuments(graph: Graph): Array<{ id: string; text: string }> {
  return Object.values(graph.nodes)
    .filter((node) => node.kind !== 'File')
    .map((node) => ({
      id: node.id,
      text: buildNodeSearchText(node),
    }));
}

function buildNodeSearchText(node: GraphNode): string {
  return [
    node.kind,
    node.name,
    node.filePath,
    node.signature ?? '',
  ]
    .join(' ')
    .trim();
}

function printSummary(stats: AnalyzeStats, repoPath: string): void {
  const outputDir = path.join(repoPath, OUTPUT_DIR);

  console.log('');
  console.log('AIS analysis complete.');
  console.log(`Repo:          ${repoPath}`);
  console.log(`Output:        ${outputDir}`);
  console.log(`Scanned files: ${stats.scannedFiles}`);
  console.log(`Parsed files:  ${stats.parsedFiles}`);
  console.log(`Skipped files: ${stats.skippedFiles}`);
  console.log(`Nodes:         ${stats.nodeCount}`);
  console.log(`Edges:         ${stats.edgeCount}`);
  console.log(`Duration:      ${formatDuration(stats.durationMs)}`);
  console.log('');
  console.log('Artifacts:');
  console.log(`- ${getDatabasePath(repoPath)}`);
  console.log(`- ${path.join(outputDir, 'graph.json')}`);
  console.log(`- ${path.join(outputDir, 'bm25.json')}`);
  console.log('');
  console.log('Next steps:');
  console.log('- Run `ais instructions` to generate .github/copilot-instructions.md');
  console.log('- Run `ais mcp` to expose tools to GitHub Copilot via MCP');
}

function formatDuration(durationMs: number): string {
  if (durationMs < 1000) {
    return `${durationMs}ms`;
  }

  const seconds = durationMs / 1000;
  if (seconds < 60) {
    return `${seconds.toFixed(1)}s`;
  }

  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  return `${minutes}m ${remainingSeconds.toFixed(1)}s`;
}

function formatError(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}