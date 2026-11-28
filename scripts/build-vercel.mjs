// Build para a Vercel: gera os arquivos importados pela função api/index.js.
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { buildAssets, path } from './assets.mjs';

const assets = await buildAssets();
await writeFile(path('worker/assets.generated.js'), 'export const ASSETS = ' + JSON.stringify(assets) + ';\n');

const files = (await readdir(path('drizzle'))).filter(name => name.endsWith('.sql')).sort();
const migration = (await Promise.all(files.map(name => readFile(path('drizzle/' + name), 'utf8')))).join('--> statement-breakpoint');
const schema = migration.split('--> statement-breakpoint').map(statement => statement.trim()).filter(Boolean)
  .map(statement => statement.replace(/^CREATE (TABLE|INDEX) /, 'CREATE $1 IF NOT EXISTS '));
await writeFile(path('vercel/schema.generated.js'), 'export const SCHEMA = ' + JSON.stringify(schema, null, 2) + ';\n');

// A Vercel exige uma pasta de saída; as páginas são servidas pela função.
await mkdir(path('dist/vercel'), { recursive:true });
await writeFile(path('dist/vercel/.keep'), '');
