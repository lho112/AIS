import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

import { loadGraph } from '../graph/store.js';
import { TOOL_DEFINITIONS, executeTool } from './tools.js';

export async function startMcp(repoPath: string): Promise<void> {
  const { graph, index } = await loadGraph(repoPath);

  const server = new Server(
    {
      name: 'ais',
      version: '0.1.0',
    },
    {
      capabilities: {
        tools: {},
      },
    },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    return {
      tools: TOOL_DEFINITIONS,
    };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const toolName = request.params.name;
    const args = (request.params.arguments ?? {}) as Record<string, unknown>;

    const text = await executeTool(toolName, args, { graph, index });

    return {
      content: [
        {
          type: 'text',
          text,
        },
      ],
    };
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);
}