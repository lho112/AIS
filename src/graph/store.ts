import path from 'node:path';
import { promises as fs } from 'node:fs';
import Database from 'better-sqlite3';

import type { Graph } from './types.js';
import type { BM25 } from '../search/bm25.js';

export interface LoadedGraphArtifacts {
  graph: Graph;
  index: BM25;
}

const OUTPUT_DIR = '.ais';
const LEGACY_OUTPUT_DIR = '.mininexus';
const DB_FILE = 'ais.db';
const GRAPH_FILE = 'graph.json';
const BM25_FILE = 'bm25.json';

export async function saveGraphArtifacts(repoPath: string, graph: Graph, index: BM25): Promise<void> {
  const dir = getOutputDir(repoPath);
  await fs.mkdir(dir, { recursive: true });

  saveArtifactsToDatabase(getDatabasePath(repoPath), graph, index);

  await Promise.all([
    writeJson(path.join(dir, GRAPH_FILE), graph),
    writeJson(path.join(dir, BM25_FILE), index),
  ]);
}

export async function loadGraph(repoPath: string): Promise<LoadedGraphArtifacts> {
  const databasePath = await resolveReadableDatabasePath(repoPath);
  if (databasePath) {
    return loadGraphFromDatabase(databasePath);
  }

  const dir = await resolveReadableOutputDir(repoPath);
  const graphPath = path.join(dir, GRAPH_FILE);
  const bm25Path = path.join(dir, BM25_FILE);

  const [graph, index] = await Promise.all([
    readJson<Graph>(graphPath),
    readJson<BM25>(bm25Path),
  ]);

  validateGraph(graph, graphPath);
  validateBm25(index, bm25Path);

  return { graph, index };
}

export function getOutputDir(repoPath: string): string {
  return path.join(repoPath, OUTPUT_DIR);
}

export function getDatabasePath(repoPath: string): string {
  return path.join(getOutputDir(repoPath), DB_FILE);
}

export function getGraphPath(repoPath: string): string {
  return path.join(getOutputDir(repoPath), GRAPH_FILE);
}

export function getBm25Path(repoPath: string): string {
  return path.join(getOutputDir(repoPath), BM25_FILE);
}

async function writeJson(filePath: string, value: unknown): Promise<void> {
  const body = JSON.stringify(value, null, 2);
  await fs.writeFile(filePath, `${body}\n`, 'utf8');
}

async function readJson<T>(filePath: string): Promise<T> {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch (error) {
    if (isNodeError(error) && error.code === 'ENOENT') {
      throw new Error(
        `AIS artifacts not found at ${filePath}. Run 'ais analyze' first.`,
      );
    }
    throw new Error(`Failed to read JSON file ${filePath}: ${formatError(error)}`);
  }
}

function saveArtifactsToDatabase(databasePath: string, graph: Graph, index: BM25): void {
  const db = openDatabase(databasePath);

  try {
    const writeArtifact = db.prepare(
      `INSERT INTO artifacts (name, payload)
       VALUES (?, ?)
       ON CONFLICT(name) DO UPDATE SET payload = excluded.payload`,
    );

    const writeAll = db.transaction((graphValue: Graph, indexValue: BM25) => {
      writeArtifact.run('graph', JSON.stringify(graphValue));
      writeArtifact.run('bm25', JSON.stringify(indexValue));
    });

    writeAll(graph, index);
  } finally {
    db.close();
  }
}

function loadGraphFromDatabase(databasePath: string): LoadedGraphArtifacts {
  const db = openDatabase(databasePath, { readonly: true });

  try {
    const readArtifact = db.prepare(
      'SELECT payload FROM artifacts WHERE name = ? LIMIT 1',
    ) as Database.Statement<[string], { payload: string }>;

    const graphPayload = readArtifact.get('graph')?.payload;
    const indexPayload = readArtifact.get('bm25')?.payload;

    if (!graphPayload || !indexPayload) {
      throw new Error(
        `AIS artifacts not found at ${databasePath}. Run 'ais analyze' first.`,
      );
    }

    const graph = JSON.parse(graphPayload) as Graph;
    const index = JSON.parse(indexPayload) as BM25;

    validateGraph(graph, databasePath);
    validateBm25(index, databasePath);

    return { graph, index };
  } catch (error) {
    throw new Error(`Failed to read SQLite artifacts from ${databasePath}: ${formatError(error)}`);
  } finally {
    db.close();
  }
}

async function resolveReadableOutputDir(repoPath: string): Promise<string> {
  const preferredDir = getOutputDir(repoPath);
  if (await fileExists(path.join(preferredDir, GRAPH_FILE))) {
    return preferredDir;
  }

  const legacyDir = path.join(repoPath, LEGACY_OUTPUT_DIR);
  if (await fileExists(path.join(legacyDir, GRAPH_FILE))) {
    return legacyDir;
  }

  return preferredDir;
}

async function resolveReadableDatabasePath(repoPath: string): Promise<string | null> {
  const preferredPath = getDatabasePath(repoPath);
  if (await fileExists(preferredPath)) {
    return preferredPath;
  }

  return null;
}

function openDatabase(
  databasePath: string,
  options?: Database.Options,
): Database.Database {
  const db = new Database(databasePath, options);

  if (!options?.readonly) {
    db.pragma('journal_mode = WAL');
    db.exec(`
      CREATE TABLE IF NOT EXISTS artifacts (
        name TEXT PRIMARY KEY,
        payload TEXT NOT NULL
      )
    `);
  }

  return db;
}

function validateGraph(graph: Graph, filePath: string): void {
  if (!graph || typeof graph !== 'object') {
    throw new Error(`Invalid graph payload in ${filePath}: expected object`);
  }

  if (!graph.nodes || typeof graph.nodes !== 'object') {
    throw new Error(`Invalid graph payload in ${filePath}: missing nodes`);
  }

  if (!Array.isArray(graph.edges)) {
    throw new Error(`Invalid graph payload in ${filePath}: missing edges array`);
  }

  if (!graph.meta || typeof graph.meta !== 'object') {
    throw new Error(`Invalid graph payload in ${filePath}: missing meta`);
  }
}

function validateBm25(index: BM25, filePath: string): void {
  if (!index || typeof index !== 'object') {
    throw new Error(`Invalid BM25 payload in ${filePath}: expected object`);
  }

  if (!Array.isArray(index.docs)) {
    throw new Error(`Invalid BM25 payload in ${filePath}: missing docs array`);
  }

  if (!index.df || typeof index.df !== 'object') {
    throw new Error(`Invalid BM25 payload in ${filePath}: missing df map`);
  }

  if (!index.postings || typeof index.postings !== 'object') {
    throw new Error(`Invalid BM25 payload in ${filePath}: missing postings map`);
  }

  if (typeof index.avgdl !== 'number') {
    throw new Error(`Invalid BM25 payload in ${filePath}: missing avgdl`);
  }
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return typeof error === 'object' && error !== null && 'code' in error;
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

function formatError(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}