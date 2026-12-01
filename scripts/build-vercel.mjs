// Build para a Vercel: gera os arquivos importados pela função api/index.js.
import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { buildAssets, path } from './assets.mjs';

const assets = await buildAssets({ media:false });
await writeFile(path('worker/assets.generated.js'), 'export const ASSETS = ' + JSON.stringify(assets) + ';\n');

const files = (await readdir(path('drizzle'))).filter(name => name.endsWith('.sql')).sort();
const migration = (await Promise.all(files.map(name => readFile(path('drizzle/' + name), 'utf8')))).join('--> statement-breakpoint');
const schema = migration.split('--> statement-breakpoint').map(statement => statement.trim()).filter(Boolean)
  .map(statement => statement.replace(/^CREATE (TABLE|INDEX) /, 'CREATE $1 IF NOT EXISTS '));
await writeFile(path('vercel/schema.generated.js'), 'export const SCHEMA = ' + JSON.stringify(schema, null, 2) + ';\n');

// A Vercel exige uma pasta de saída; as páginas são servidas pela função.
await mkdir(path('dist/vercel'), { recursive:true });
await writeFile(path('dist/vercel/.keep'), '');
// Vídeo de abertura como arquivo estático: a CDN da Vercel entrega direto (com Range para o Safari),
// sem passar pela função. Arquivos estáticos têm prioridade sobre as reescritas do vercel.json.
await mkdir(path('dist/vercel/media'), { recursive:true });
await copyFile(path('public/media/abertura.mp4'), path('dist/vercel/media/abertura.mp4'));
