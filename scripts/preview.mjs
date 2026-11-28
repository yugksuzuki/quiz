import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { readdirSync } from 'node:fs';
import { Miniflare } from 'miniflare';

const host = process.argv.includes('--host') ? process.argv[process.argv.indexOf('--host') + 1] : '127.0.0.1';
const port = process.argv.includes('--port') ? Number(process.argv[process.argv.indexOf('--port') + 1]) : 4173;
const result = spawnSync(process.execPath, ['scripts/build.mjs'], { stdio:'inherit' });
if (result.status !== 0) process.exit(result.status ?? 1);

const mf = new Miniflare({
  host, port, modules:true, scriptPath:'dist/server/index.js', d1Databases:{ DB:'quiz-local-preview' },
  bindings:{ QUIZ_ADMIN_PASSWORD:'preview-admin', QUIZ_LED_PASSWORD:'preview-led', QUIZ_SESSION_SECRET:'local-preview-only-secret-not-shared' },
});
const db = await mf.getD1Database('DB');
// Aplica todas as migrações em ordem (0000_quiz, 0001_decks, ...).
const schema = (await Promise.all(readdirSync('drizzle').filter(name => name.endsWith('.sql')).sort().map(name => readFile('drizzle/' + name, 'utf8')))).join('--> statement-breakpoint');
for (const sql of schema.split('--> statement-breakpoint').map(part => part.trim()).filter(Boolean)) await db.prepare(sql).run();
console.log('Quiz na Área em ' + await mf.ready);
for (const event of ['SIGINT','SIGTERM']) process.once(event, async () => { await mf.dispose(); process.exit(0); });
