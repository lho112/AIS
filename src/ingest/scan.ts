import path from 'node:path';
import { promises as fs } from 'node:fs';
import { createRequire } from 'node:module';

import fg from 'fast-glob';

const require = createRequire(import.meta.url);
const createIgnore = require('ignore') as (typeof import('ignore'))['default'];

const DEFAULT_MAX_FILE_SIZE_BYTES = 512 * 1024;

const SUPPORTED_EXTENSIONS = [
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'py',
];

const DEFAULT_IGNORES = [
  '.git',
  '.hg',
  '.svn',
  '.ais',
  '.mininexus',
  'node_modules',
  'dist',
  'build',
  'coverage',
  '.next',
  '.nuxt',
  '.turbo',
  '.cache',
  '.parcel-cache',
  '.vite',
  'vendor',
  'target',
  '__pycache__',
  '.venv',
  'venv',
  '.idea',
  '.vscode',
];

export async function scan(repoPath: string): Promise<string[]> {
  const ig = createIgnore();
  ig.add(DEFAULT_IGNORES);

  const ignoreFiles = ['.gitignore', '.aisignore', '.mininexusignore'];
  for (const ignoreFile of ignoreFiles) {
    const filePath = path.join(repoPath, ignoreFile);
    try {
      const contents = await fs.readFile(filePath, 'utf8');
      ig.add(contents);
    } catch {
      // Ignore missing files.
    }
  }

  const patterns = [`**/*.{${SUPPORTED_EXTENSIONS.join(',')}}`];

  const candidates = await fg(patterns, {
    cwd: repoPath,
    dot: false,
    onlyFiles: true,
    unique: true,
    followSymbolicLinks: false,
    suppressErrors: true,
  });

  const accepted: string[] = [];

  for (const relPath of candidates) {
    if (ig.ignores(relPath)) {
      continue;
    }

    const absolutePath = path.join(repoPath, relPath);
    const stat = await safeStat(absolutePath);
    if (!stat || !stat.isFile()) {
      continue;
    }

    if (stat.size > DEFAULT_MAX_FILE_SIZE_BYTES) {
      continue;
    }

    accepted.push(normalizeRelPath(relPath));
  }

  accepted.sort((a, b) => a.localeCompare(b));
  return accepted;
}

async function safeStat(filePath: string) {
  try {
    return await fs.stat(filePath);
  } catch {
    return null;
  }
}

function normalizeRelPath(relPath: string): string {
  return relPath.split(path.sep).join('/');
}