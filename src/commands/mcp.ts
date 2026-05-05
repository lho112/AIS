import path from 'node:path';
import process from 'node:process';

import { startMcp } from '../mcp/server.js';

export async function runMcp(): Promise<void> {
  const repoPath = path.resolve(process.cwd());

  try {
    await startMcp(repoPath);
  } catch (error) {
    console.error(`[ais] Failed to start MCP server: ${formatError(error)}`);
    process.exitCode = 1;
  }
}

function formatError(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}