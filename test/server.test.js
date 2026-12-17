import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

// Servidor Node de verdade: sobe o processo, usa a API pela rede e confere o encerramento limpo (SIGTERM).
const dir = mkdtempSync(join(tmpdir(), 'luau-'));
const port = 18000 + Math.floor(Math.random() * 1000);
const dbFile = join(dir, 'quiz.db');
const base = 'http://127.0.0.1:' + port;
const child = spawn(process.execPath, ['server/index.js'], {
  cwd: new URL('..', import.meta.url).pathname,
  env: { ...process.env, PORT: String(port), DATABASE_URL: 'file:' + dbFile, QUIZ_ADMIN_PASSWORD: 'adm', QUIZ_LED_PASSWORD: 'led',
    QUIZ_SESSION_SECRET: '0123456789abcdef0123456789abcdef', QUIZ_TRUST_PROXY: '1' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
const exited = new Promise(resolve => child.on('exit', (code, signal) => resolve({ code, signal })));
await new Promise((resolve, reject) => {
  child.stdout.on('data', chunk => { if (String(chunk).includes('ouvindo')) resolve(); });
  exited.then(() => reject(new Error('o servidor encerrou ao iniciar')));
});

let cookie = '';
async function call(method, path, body, headers = {}) {
  const init = { method, headers: { cookie, ...headers } };
  if (body) { init.headers['content-type'] = 'application/json'; init.body = JSON.stringify(body); }
  const response = await fetch(base + path, init);
  const set = response.headers.getSetCookie();
  if (set.length) cookie = set[0].split(';')[0];
  return { status: response.status, headers: response.headers, setCookie: set, data: await response.json().catch(() => null) };
}

test('Servidor Node: saúde, página, login com cookie Secure atrás do proxy e partida', async () => {
  assert.equal((await fetch(base + '/healthz')).status, 200);
  assert.equal((await fetch(base + '/readyz')).status, 200);
  const page = await fetch(base + '/');
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /text\/html/);
  const login = await call('POST', '/api/auth', { role: 'admin', password: 'adm' }, { 'X-Forwarded-Proto': 'https', 'X-Forwarded-Host': 'quiz.exemplo.org', Origin: 'https://quiz.exemplo.org' });
  assert.equal(login.status, 200);
  assert.match(login.setCookie[0], /; Secure/);
  assert.equal((await call('POST', '/api/auth', { role: 'admin', password: 'errada' }, { Origin: 'https://outro.org' })).status, 403);
  const { data: { id } } = await call('POST', '/api/admin/games', { mode: 'easy', title: 'Servidor' }, { 'X-Forwarded-Proto': 'https', 'X-Forwarded-Host': 'quiz.exemplo.org', Origin: 'https://quiz.exemplo.org' });
  assert.match(id, /^[a-f0-9-]{36}$/);
  const range = await fetch(base + '/media/abertura.mp4', { headers: { Range: 'bytes=0-9' } });
  assert.equal(range.status, 206);
  assert.equal((await range.arrayBuffer()).byteLength, 10);
  globalThis.gameId = id;
});

test('Servidor Node: SIGTERM grava as partidas em memória antes de sair', async () => {
  const id = globalThis.gameId;
  const proxy = { 'X-Forwarded-Proto': 'https', 'X-Forwarded-Host': 'quiz.exemplo.org', Origin: 'https://quiz.exemplo.org' };
  await call('POST', '/api/admin/' + id, { action: 'configure', title: 'Servidor', deck: 'perguntas-biblicas' }, proxy);
  await call('GET', '/api/admin');
  await call('POST', '/api/admin/' + id, { action: 'start' }, proxy);
  for (let i = 0; i < 3; i++) assert.equal((await call('POST', '/api/game/' + id + '/join', { name: 'Pessoa ' + i }, proxy)).status, 200);
  child.kill('SIGTERM');
  assert.deepEqual(await exited, { code: 0, signal: null });
  const require = createRequire(new URL('../package.json', import.meta.url));
  const { createClient } = await import(pathToFileURL(require.resolve('@libsql/client')));
  const client = createClient({ url: 'file:' + dbFile });
  const row = await client.execute({ sql: 'SELECT state FROM games WHERE id = ?', args: [id] });
  assert.equal(JSON.parse(row.rows[0].state).players.length, 3);
  client.close();
  rmSync(dir, { recursive: true, force: true });
});
