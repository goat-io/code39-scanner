import { readFile, writeFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
// Node 24 strips erasable TypeScript types without external dependencies.
const source = await readFile(new URL('../src/index.ts', import.meta.url), 'utf8');
await writeFile(new URL('../dist/index.mjs', import.meta.url), stripTypeScriptTypes(source, { mode: 'strip' }));
