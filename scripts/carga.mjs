// Teste de carga do Quiz na Área: o mesmo servidor da Vercel (worker/index.js) com banco libSQL local
// e atraso artificial por consulta, simulando o Turso na nuvem.
// Uso: npm run build:vercel && node scripts/carga.mjs [jogadores=100] [atraso ms por consulta=40] [rodadas=5]
// Variável WINDOW: janela em ms em que os jogadores respondem (padrão 7000; use 1000 para todos ao mesmo tempo).
import { pathToFileURL, fileURLToPath } from 'node:url';
import { rmSync } from 'node:fs';
import { createRequire } from 'node:module';

const root = fileURLToPath(new URL('..', import.meta.url));
const [playersArg = '100', latencyArg = '40', roundsArg = '5'] = process.argv.slice(2);
const { createClient } = await import(pathToFileURL(createRequire(root + '/package.json').resolve('@libsql/client')));
const PLAYERS = Number(playersArg);
const LATENCY = Number(latencyArg);
const ROUNDS = Number(roundsArg);
const rootUrl = pathToFileURL(root.endsWith('/') ? root : root + '/');
const worker = (await import(new URL('worker/index.js', rootUrl))).default;
const { d1 } = await import(new URL('vercel/d1.js', rootUrl));
const { SCHEMA } = await import(new URL('vercel/schema.generated.js', rootUrl));

const file = new URL('../dist/carga.db', import.meta.url);
rmSync(file, { force: true });
const client = createClient({ url: 'file:' + file.pathname.replace(/^\/([A-Z]:)/, '$1') });
await client.execute('PRAGMA journal_mode = WAL');
await client.batch(SCHEMA, 'write');
// Atraso de rede até o banco (ida e volta), com variação de ±50%.
let queries = 0;
const delayed = {
  async execute(statement) {
    queries++;
    if (LATENCY) await new Promise(resolve => setTimeout(resolve, LATENCY * (0.5 + Math.random())));
    return client.execute(statement);
  },
};
const env = { DB: d1(delayed), QUIZ_ADMIN_PASSWORD: 'adm', QUIZ_LED_PASSWORD: 'led', QUIZ_SESSION_SECRET: '0123456789abcdef0123456789abcdef', QUIZ_HOT: process.env.QUIZ_HOT };

const stats = {};
function record(kind, ms, status) {
  const entry = stats[kind] ??= { times: [], errors: {} };
  entry.times.push(ms);
  if (status >= 400) entry.errors[status] = (entry.errors[status] || 0) + 1;
}
let adminCookie = '';
async function call(kind, method, path, body, headers = {}) {
  const init = { method, headers: { cookie: adminCookie, ...headers } };
  if (body) {
    init.headers['content-type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const started = performance.now();
  const response = await worker.fetch(new Request('https://quiz.test/api/' + path, init), env);
  const ms = performance.now() - started;
  record(kind, ms, response.status);
  const set = response.headers.get('set-cookie');
  if (set && kind === 'login') adminCookie = set.split(';')[0];
  return { status: response.status, data: await response.json() };
}

await call('login', 'POST', 'auth', { role: 'admin', password: 'adm' });
const { data: { id } } = await call('admin', 'POST', 'admin/games', { mode: 'easy', title: 'Carga' });
await call('admin', 'POST', 'admin/' + id, { action: 'configure', title: 'Carga', deck: 'perguntas-biblicas' });
await call('admin', 'GET', 'admin'); // carrega o deck PERGUNTAS BÍBLICAS no banco
await call('admin', 'POST', 'admin/' + id, { action: 'start' });

// 1) Todos entram ao mesmo tempo (QR Code do Cada um por si).
let started = performance.now();
const tokens = (await Promise.all(Array.from({ length: PLAYERS }, (_, index) =>
  call('join', 'POST', 'game/' + id + '/join', { name: 'Jogador ' + (index + 1) })))).map(result => result.data.token).filter(Boolean);
console.log(`entrada: ${tokens.length}/${PLAYERS} jogadores em ${Math.round(performance.now() - started)} ms`);

// 2) Rodadas: todos consultam a cada 1 s e respondem num momento aleatório entre 1 e 8 s.
let correctAnswers = 0;
let expectedPoints = 0;
for (let round = 1; round <= ROUNDS; round++) {
  const { data: released } = await call('admin', 'POST', 'admin/' + id, { action: 'release' });
  const roundId = released.round.id;
  let polling = true;
  const pollers = tokens.map(async token => {
    await new Promise(resolve => setTimeout(resolve, Math.random() * 1000));
    while (polling) {
      await call('poll', 'GET', 'game/' + id + '/player', undefined, { 'X-Quiz-Player': token });
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
  });
  started = performance.now();
  const answers = await Promise.all(tokens.map(async token => {
    await new Promise(resolve => setTimeout(resolve, 1000 + Math.random() * Number(process.env.WINDOW || 7000)));
    const result = await call('answer', 'POST', 'game/' + id + '/answer', { round: roundId, choice: Math.floor(Math.random() * 4) }, { 'X-Quiz-Player': token });
    return result.status;
  }));
  polling = false;
  await Promise.all(pollers);
  const { data: closed } = await call('admin', 'GET', 'admin/' + id);
  await call('admin', 'POST', 'admin/' + id, closed.phase === 'open' ? { action: 'close' } : { action: 'reveal' });
  if (closed.phase === 'open') await call('admin', 'POST', 'admin/' + id, { action: 'reveal' });
  const { data: revealed } = await call('admin', 'GET', 'admin/' + id);
  correctAnswers += revealed.round.status.filter(item => item.correct).length;
  // Pontos que o servidor diz ter dado na rodada (Cada um por si: segundos restantes de cada acerto).
  expectedPoints += Object.values(revealed.round.gains || {}).reduce((sum, value) => sum + value, 0);
  const ok = answers.filter(status => status === 200).length;
  console.log(`rodada ${round}: ${ok}/${tokens.length} respostas aceitas, registradas no servidor: ${revealed.round.answered}, ${Math.round((performance.now() - started) / 100) / 10} s`);
  await call('admin', 'POST', 'admin/' + id, { action: 'next' });
}

// 3) Conferência do placar: a soma dos pontos dos jogadores bate com os pontos dados em cada rodada, sem duplicar.
const { data: final } = await call('admin', 'GET', 'admin/' + id);
const total = final.roster.reduce((sum, person) => sum + person.score, 0);
console.log(`placar: ${total} pontos em ${correctAnswers} acertos (esperado ${expectedPoints}) ${total === expectedPoints ? 'OK' : 'DIVERGENTE'}`);

const percentile = (list, p) => Math.round([...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * p))]);
console.log(`\natraso do banco: ${LATENCY} ms por consulta | consultas ao banco: ${queries}`);
for (const [kind, { times, errors }] of Object.entries(stats)) {
  if (kind === 'login') continue;
  console.log(`${kind.padEnd(7)} pedidos ${String(times.length).padStart(5)} | mediana ${String(percentile(times, 0.5)).padStart(5)} ms | p95 ${String(percentile(times, 0.95)).padStart(5)} ms | máx ${String(Math.round(Math.max(...times))).padStart(5)} ms | erros ${JSON.stringify(errors)}`);
}
