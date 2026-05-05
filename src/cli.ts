#!/usr/bin/env node
import { Command } from 'commander';
import { runAnalyze } from './commands/analyze.js';
import { runMcp } from './commands/mcp.js';
import { runInstructions } from './commands/instructions.js';

const program = new Command();
program.name('ais').version('0.1.0');

program.command('analyze [path]')
  .option('--force', 'rebuild from scratch')
  .action((path = '.', opts) => runAnalyze(path, opts));

program.command('mcp')
  .description('Start MCP server on stdio')
  .action(() => runMcp());

program.command('instructions [path]')
  .description('Write .github/copilot-instructions.md from the graph')
  .action((path = '.') => runInstructions(path));

program.parseAsync();