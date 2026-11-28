import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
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
const schema = await readFile('drizzle/0000_quiz.sql', 'utf8');
for (const sql of schema.split('--> statement-breakpoint')) await db.prepare(sql.trim()).run();
console.log('Quiz na Área em ' + await mf.ready);
for (const event of ['SIGINT','SIGTERM']) process.once(event, async () => { await mf.dispose(); process.exit(0); });
