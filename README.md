# AIS

**AIS** is a lightweight code intelligence CLI for GitHub Copilot and other MCP-compatible AI tools.

It scans a repository, parses source code with Tree-sitter, builds a small local knowledge graph, indexes symbols with BM25, and exposes that context through the **Model Context Protocol (MCP)** so AI assistants can answer structural questions like:

- "Who calls this function?"
- "Where is this symbol defined?"
- "What breaks if I change this method?"
- "Find authentication-related code"

## Goals

AIS is intentionally **small** and **CLI-first**.

### Included in v1
- Repository analysis from the command line
- Lightweight local persistence with SQLite-backed artifacts
- BM25 search over indexed symbols
- MCP server for GitHub Copilot / MCP clients
- Auto-generated `.github/copilot-instructions.md`

### Not included in v1
- Web UI
- Embeddings / vector search
- Full type inference
- Cross-repo indexing
- Complex graph analytics

---

## Architecture

```mermaid
flowchart LR
  CLI["AIS CLI"] --> SCAN["scan.ts"]
  SCAN --> PARSE["parse.ts + language providers"]
  PARSE --> RESOLVE["resolve.ts"]
  RESOLVE --> DB[".ais/ais.db"]
  DB --> MCP["mcp/server.ts"]
  DB --> EXPORTS["graph.json + bm25.json"]
  MCP --> TOOLS["search_code / symbol_context / find_callers"]
  TOOLS --> COPILOT["GitHub Copilot / MCP client"]
```

### Core flow
1. **Scan** the repo and filter files via `.gitignore` + `.aisignore`
2. **Parse** supported files with Tree-sitter WASM
3. **Extract** files, classes, functions, methods, calls, and imports
4. **Resolve** a lightweight call graph
5. **Persist** graph + BM25 data in `.ais/ais.db`
6. **Emit** JSON exports in `.ais/` for compatibility and inspection
7. **Expose** search and graph tools through MCP

---

## Project Structure

```text
src/
  cli.ts
  commands/
    analyze.ts
    instructions.ts
    mcp.ts
  graph/
    store.ts
    types.ts
  ingest/
    scan.ts
    parse.ts
    resolve.ts
    languages/
      index.ts
      typescript.ts
      python.ts
  mcp/
    server.ts
    tools.ts
  search/
    bm25.ts
```

---

## Requirements

- **Node.js** 20+
- **npm** 10+
- A repository with supported source files

### Supported languages in v1
- TypeScript
- TSX
- JavaScript / JSX
- Python

> Note: language support depends on installed Tree-sitter WASM grammars and provider implementations.

---

## Installation

### Local development
```bash
npm install
npm run build
```

### Run directly with tsx
```bash
npm run dev -- --help
```

---

## Commands

### Analyze a repository
```bash
ais analyze .
```

This creates:

```text
.ais/
  ais.db
  graph.json
  bm25.json
```

### Generate GitHub Copilot instructions
```bash
ais instructions .
```

This writes:

```text
.github/copilot-instructions.md
```

### Start MCP server
```bash
ais mcp
```

This starts the MCP server on **stdio**.

---

## MCP Tools

AIS exposes the following MCP tools:

### `search_code`
BM25 search over indexed symbols.

**Input**
```json
{
  "query": "authentication middleware",
  "limit": 10
}
```

### `symbol_context`
Get definition + direct callers + direct callees for a symbol.

**Input**
```json
{
  "name": "validateUser"
}
```

### `find_callers`
Find direct or transitive callers of a symbol.

**Input**
```json
{
  "name": "validateUser",
  "depth": 2
}
```

---

## GitHub Copilot Integration

AIS is designed to work with **GitHub Copilot MCP support**.

### Example `.vscode/mcp.json`
```json
{
  "servers": {
    "ais": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "ais", "mcp"]
    }
  }
}
```

If you are developing locally and not publishing to npm yet, use:

```json
{
  "servers": {
    "ais": {
      "type": "stdio",
      "command": "node",
      "args": ["dist/cli.js", "mcp"]
    }
  }
}
```

### Copilot custom instructions
Run:

```bash
ais instructions .
```

This generates `.github/copilot-instructions.md`, which can help Copilot understand:
- what tools exist
- what symbols are central
- what workflows to follow before edits

---

## Example Workflow

### 1. Analyze the repo
```bash
node dist/cli.js analyze .
```

### 2. Generate instructions
```bash
node dist/cli.js instructions .
```

### 3. Start MCP
```bash
node dist/cli.js mcp
```

### 4. Ask Copilot
Examples:
- "Find callers of `validateUser`"
- "Show context for `AuthService`"
- "Search code for token refresh logic"

---

## Output Artifacts

### `.ais/ais.db`
Primary local database artifact. The current first-phase database backend stores the graph and BM25 index payloads in SQLite so AIS can move off flat JSON files incrementally without breaking the current tool layer.

### `.ais/graph.json`
JSON export containing:
- nodes
- edges
- metadata

Example structure:

```json
{
  "nodes": {
    "Function:src/auth.ts:validateUser": {
      "id": "Function:src/auth.ts:validateUser",
      "kind": "Function",
      "name": "validateUser",
      "filePath": "src/auth.ts",
      "startLine": 12,
      "endLine": 30,
      "signature": "function validateUser(user: User) {"
    }
  },
  "edges": [
    {
      "from": "Function:src/app.ts:main",
      "to": "Function:src/auth.ts:validateUser",
      "kind": "CALLS",
      "confidence": 0.9,
      "reason": "same-file"
    }
  ],
  "meta": {
    "repoPath": "/path/to/repo",
    "indexedAt": "2026-05-04T12:00:00.000Z",
    "commit": "abc123"
  }
}
```

### `.ais/bm25.json`
JSON export containing:
- docs
- document frequencies
- postings
- average document length

---

## Current Resolution Strategy

AIS uses a lightweight resolver.

### Call resolution
1. **Same-file resolution**
   Match callee name against symbols in the same file.

2. **Global fallback**
   Match callee name anywhere in the repo.

### Import handling
- Imports are extracted and stored
- Lightweight resolution only
- No package manager or `node_modules` symbol loading in v1

---

## Limitations

This is a lightweight implementation by design.

### Known limitations
- No embeddings or semantic vector search
- No type-aware dispatch
- No inheritance or MRO traversal
- No overload resolution
- No advanced Python import resolution
- No incremental indexing yet
- No watch mode
- No binary detection beyond extension + file size filtering
- SQLite is currently a payload store, not yet a normalized relational graph schema

### Performance limits
For very large repos:
- add exclusions to `.aisignore`
- avoid generated/build/vendor directories
- keep file sizes under the default scan limit

---

## Security & Privacy

AIS is local-first:
- code stays on your machine
- analysis artifacts are written to `.ais/`
- MCP server reads local artifacts only
- no remote API calls in the default implementation

### Recommendation
Add this to `.gitignore`:

```gitignore
.ais/
```

The `analyze` command attempts to add it automatically.

---

## Development

### Build
```bash
npm run build
```

### Run CLI directly
```bash
node dist/cli.js --help
```

### Run analysis
```bash
node dist/cli.js analyze .
```

### Run MCP
```bash
node dist/cli.js mcp
```

---

## Validation Checklist

### Functional
- [ ] `npm run build` succeeds
- [ ] `analyze` creates `.ais/ais.db`
- [ ] `analyze` creates `.ais/graph.json`
- [ ] `analyze` creates `.ais/bm25.json`
- [ ] `instructions` creates `.github/copilot-instructions.md`
- [ ] `mcp` starts without crashing
- [ ] MCP client can see all three tools

### Manual smoke tests
- [ ] `search_code("auth")` returns hits
- [ ] `symbol_context("main")` returns a definition
- [ ] `find_callers("validateUser", 2)` returns callers

---

## Roadmap

### Next backend steps
- Normalize SQLite schema for nodes, edges, and search rows
- Move `search_code` to SQLite FTS5
- Add migration for legacy JSON-only artifacts
- Add incremental reindexing

### Later
- Embeddings + hybrid search
- Better call graph confidence scoring
- More language providers
- Cross-repo indexing

---

## Recommended Sources / References

Before productionizing MCP integration, verify current GitHub documentation:

- GitHub Copilot MCP docs  
  https://docs.github.com/en/copilot/customizing-copilot/extending-copilot-chat-with-mcp

- GitHub Copilot custom instructions  
  https://docs.github.com/en/copilot/customizing-copilot/adding-repository-custom-instructions-for-github-copilot

- Model Context Protocol  
  https://modelcontextprotocol.io/

- Tree-sitter  
  https://tree-sitter.github.io/tree-sitter/

---

## License

Add a license before publishing or distributing.

Recommended for internal or prototype use:
- MIT
- Apache-2.0

If you intend to commercialize, choose a license consistent with your business model.
