import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

// Estado quente: o jogo roda na memória e o banco recebe o estado em segundo plano.
// Usa o mesmo banco libSQL em memória da Vercel (gerado por `npm run build:vercel`).
const root = new URL('..', import.meta.url);
const require = createRequire(new URL('package.json', root));
const { createClient } = await import(pathToFileURL(require.resolve('@libsql/client')));
const { default: worker, flushHot } = await import(new URL('worker/index.js', root));
const { d1 } = await import(new URL('vercel/d1.js', root));
const { SCHEMA } = await import(new URL('vercel/schema.generated.js', root));

const client = createClient({ url: ':memory:' });
await client.batch(SCHEMA, 'write');
const env = { DB: d1(client), QUIZ_ADMIN_PASSWORD: 'adm', QUIZ_LED_PASSWORD: 'led', QUIZ_SESSION_SECRET: '0123456789abcdef0123456789abcdef', QUIZ_HOT: '1' };
let cookie = '';
async function call(method, path, body, headers = {}) {
  const init = { method, headers: { cookie, ...headers } };
  if (body) { init.headers['content-type'] = 'application/json'; init.body = JSON.stringify(body); }
  const response = await worker.fetch(new Request('https://quiz.test/api/' + path, init), env);
  const set = response.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  return { status: response.status, data: await response.json() };
}

test('Estado quente: entrada e respostas ficam em memória e chegam ao banco ao descarregar', async () => {
  await call('POST', 'auth', { role: 'admin', password: 'adm' });
  const { data: { id } } = await call('POST', 'admin/games', { mode: 'easy', title: 'Quente' });
  await call('POST', 'admin/' + id, { action: 'configure', title: 'Quente', deck: 'perguntas-biblicas' });
  await call('GET', 'admin');
  await call('POST', 'admin/' + id, { action: 'start' });
  const tokens = [];
  for (let i = 0; i < 5; i++) tokens.push((await call('POST', 'game/' + id + '/join', { name: 'Pessoa ' + i })).data.token);
  const { data: released } = await call('POST', 'admin/' + id, { action: 'release' });
  const round = released.round.id;
  await new Promise(resolve => setTimeout(resolve, 1500));
  const first = await call('POST', 'game/' + id + '/answer', { round, choice: 1 }, { 'X-Quiz-Player': tokens[0] });
  assert.equal(first.status, 200);
  // Repetir a mesma alternativa é aceito; trocar de alternativa não.
  assert.equal((await call('POST', 'game/' + id + '/answer', { round, choice: 1 }, { 'X-Quiz-Player': tokens[0] })).status, 200);
  assert.equal((await call('POST', 'game/' + id + '/answer', { round, choice: 2 }, { 'X-Quiz-Player': tokens[0] })).status, 409);
  assert.equal((await call('POST', 'game/' + id + '/answer', { round, choice: 1 }, { 'X-Quiz-Player': 'invalido' })).status, 403);
  await flushHot(env.DB);
  const row = await client.execute({ sql: 'SELECT state FROM games WHERE id = ?', args: [id] });
  const saved = JSON.parse(row.rows[0].state);
  assert.equal(saved.players.length, 5);
  assert.equal(Object.keys(saved.round.answers).length, 1);
});
