import path from 'node:path';
import type Parser from 'web-tree-sitter';

import { typescript } from './typescript.js';
import { python } from './python.js';
import type { ParseResult } from '../parse.js';

export interface LanguageProvider {
  id: string;
  exts: string[];
  grammar: () => Promise<Parser.Language>;
  extract: (tree: Parser.Tree, src: string, relPath: string) => Promise<ParseResult>;
}

const PROVIDERS: LanguageProvider[] = [
  typescript as LanguageProvider,
  python as LanguageProvider,
];

const EXTENSION_TO_PROVIDER = new Map<string, LanguageProvider>();

for (const provider of PROVIDERS) {
  for (const ext of provider.exts) {
    const normalizedExt = normalizeExtension(ext);

    if (EXTENSION_TO_PROVIDER.has(normalizedExt)) {
      const existing = EXTENSION_TO_PROVIDER.get(normalizedExt)!;
      throw new Error(
        `Duplicate language registration for extension "${normalizedExt}": ` +
          `${existing.id} and ${provider.id}`,
      );
    }

    EXTENSION_TO_PROVIDER.set(normalizedExt, provider);
  }
}

/**
 * Returns the language provider for a file path, or null if unsupported.
 *
 * Examples:
 * - src/auth/user.ts   -> typescript
 * - app/main.py        -> python
 * - README.md          -> null
 */
export function getLanguage(filePath: string): LanguageProvider | null {
  const ext = normalizeExtension(path.extname(filePath));
  return EXTENSION_TO_PROVIDER.get(ext) ?? null;
}

/**
 * Returns all registered providers.
 */
export function getLanguages(): LanguageProvider[] {
  return [...PROVIDERS];
}

/**
 * Returns all supported file extensions, normalized and sorted.
 */
export function getSupportedExtensions(): string[] {
  return [...EXTENSION_TO_PROVIDER.keys()].sort((a, b) => a.localeCompare(b));
}

/**
 * Returns true if the path is supported by any registered language.
 */
export function isSupportedFile(filePath: string): boolean {
  return getLanguage(filePath) !== null;
}

function normalizeExtension(ext: string): string {
  const trimmed = ext.trim().toLowerCase();
  if (trimmed === '') {
    return '';
  }

  return trimmed.startsWith('.') ? trimmed : `.${trimmed}`;
}