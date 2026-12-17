import { ASSETS } from './assets.generated.js';
import biblical from './decks/perguntas-biblicas.json' with { type: 'json' };
import igreja from './decks/a-igreja-primitiva.json' with { type: 'json' };
import versiculo from './decks/complete-o-versiculo.json' with { type: 'json' };
import geografia from './decks/geografia-biblica.json' with { type: 'json' };
import juizes from './decks/juizes-reis-e-profetas.json' with { type: 'json' };
import mulheres from './decks/mulheres-da-biblia.json' with { type: 'json' };
import objetos from './decks/objetos-e-simbolos.json' with { type: 'json' };
import profecias from './decks/profecias-e-apocalipse.json' with { type: 'json' };
import quemDisse from './decks/quem-disse-isso.json' with { type: 'json' };
import {
  RuleError, requireRule, textValue, PLAYER_LIMIT, nameKey, makeQuestion, newGame, adoptTeams, control, joinEasy, claimPlayer,
  resetPlayer, answer, snapshot, playerByToken, sharedPlayerView, personalView,
} from './game.js';

const security = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'self'",
};
const utf8 = new TextEncoder();
const idPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const cookieName = role => 'quiz_' + role;
const passwordKey = { admin: 'QUIZ_ADMIN_PASSWORD', led: 'QUIZ_LED_PASSWORD' };

// Resposta igual para todos (lista pública da partida, partida selecionada): a CDN da Vercel guarda por
// alguns segundos e responde sozinha aos outros aparelhos. Com 100 celulares consultando a cada segundo,
// a função roda ~1 vez por segundo em vez de 100. O navegador não guarda (sempre pergunta à CDN).
function shared(seconds) {
  return {
    'Cache-Control': 'public, max-age=0, must-revalidate',
    'Vercel-CDN-Cache-Control': 'max-age=' + seconds,
    'CDN-Cache-Control': 'max-age=' + seconds,
  };
}

function json(data, status = 200, extra = {}) {
  return Response.json(data, { status, headers: { ...security, 'Cache-Control': 'no-store', ...extra } });
}

function cookie(request, name) {
  return (request.headers.get('cookie') || '').split(';').map(value => value.trim())
    .find(value => value.startsWith(name + '='))?.slice(name.length + 1) || '';
}

async function hmacKey(env) {
  requireRule(typeof env.QUIZ_SESSION_SECRET === 'string' && env.QUIZ_SESSION_SECRET.length >= 32,
    'A proteção de acesso ainda não foi configurada.', 503);
  return crypto.subtle.importKey('raw', utf8.encode(env.QUIZ_SESSION_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

async function signedIn(request, env, role) {
  const [expiry, signature] = cookie(request, cookieName(role)).split('.');
  if (!/^\d{13}$/.test(expiry || '') || Number(expiry) <= Date.now() || !/^[\da-f]{64}$/.test(signature || '')) return false;
  const bytes = Uint8Array.from(signature.match(/../g), value => Number.parseInt(value, 16));
  return crypto.subtle.verify('HMAC', await hmacKey(env), bytes, utf8.encode(role + ':' + expiry));
}

async function protect(request, env, role) {
  requireRule(await signedIn(request, env, role), role === 'admin' ? 'Entre com a senha de administrador.' : 'Entre com a senha do painel.', 401);
}

async function signIn(request, env, input) {
  const { role, password } = input;
  requireRule(Object.hasOwn(passwordKey, role) && typeof password === 'string' && password.length <= 128, 'Informe uma senha válida.', 400);
  const expected = env[passwordKey[role]];
  requireRule(expected, 'A senha desta tela ainda não foi configurada.', 503);
  const now = Date.now();
  const client = role + ':' + (request.headers.get('CF-Connecting-IP') || request.headers.get('x-real-ip') || 'local');
  const limit = await env.DB.prepare(
    'INSERT INTO login_limits (client, attempts, expires) VALUES (?, 1, ?) '
    + 'ON CONFLICT(client) DO UPDATE SET attempts = CASE WHEN expires <= ? THEN 1 ELSE attempts + 1 END, '
    + 'expires = CASE WHEN expires <= ? THEN excluded.expires ELSE expires END RETURNING attempts',
  ).bind(client, now + 300_000, now, now).first();
  requireRule(limit.attempts <= 8, 'Muitas tentativas. Aguarde cinco minutos e tente novamente.', 429);
  const key = await hmacKey(env);
  const expectedMac = await crypto.subtle.sign('HMAC', key, utf8.encode(expected));
  requireRule(await crypto.subtle.verify('HMAC', key, expectedMac, utf8.encode(password)), 'Senha incorreta.', 401);
  await env.DB.prepare('DELETE FROM login_limits WHERE client = ? OR expires <= ?').bind(client, now).run();
  const expiry = now + 8 * 3600_000;
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, utf8.encode(role + ':' + expiry)));
  const value = expiry + '.' + Array.from(signature, byte => byte.toString(16).padStart(2, '0')).join('');
  return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie(request, role, value, 28_800) });
}

function sessionCookie(request, role, value, maxAge) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return cookieName(role) + '=' + value + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + maxAge + secure;
}

async function body(request, limit = 150_000) {
  requireRule(request.headers.get('content-type')?.split(';')[0] === 'application/json', 'Envie JSON.', 415);
  const reader = request.body?.getReader();
  requireRule(reader, 'Dados ausentes.', 400);
  const decoder = new TextDecoder();
  let value = '';
  let size = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.length;
      requireRule(size <= limit, 'O arquivo ou formulário é grande demais.', 413);
      value += decoder.decode(chunk.value, { stream: true });
    }
    const payload = JSON.parse(value + decoder.decode());
    requireRule(payload && typeof payload === 'object' && !Array.isArray(payload), 'Dados inválidos.', 400);
    return payload;
  } catch (error) {
    await reader.cancel().catch(() => {});
    if (error instanceof RuleError) throw error;
    throw new RuleError('Dados inválidos.', 400);
  }
}

// Estado quente (QUIZ_HOT=1, SOMENTE com uma réplica do servidor): a partida fica na memória do processo e vai
// ao banco em segundo plano. Entrada, escolha de perfil e resposta (as ações de milhares de jogadores) não
// leem nem gravam o banco: mudam o objeto em memória. O banco recebe o estado completo no máximo a cada
// HOT_FLUSH_MS e logo após cada comando do administrador. Se o processo cair, perde-se no máximo esse intervalo.
// Com mais de uma réplica cada processo teria a sua cópia: por isso é proibido (use o modo normal, sem QUIZ_HOT).
const HOT_FLUSH_MS = 1000;
let hotOn = false;
const hotGames = new Map();

function hotLoad(db, id) {
  requireRule(idPattern.test(id), 'Partida não encontrada.', 404);
  let loading = hotGames.get(id);
  if (!loading) {
    loading = db.prepare('SELECT state, revision FROM games WHERE id = ?').bind(id).first().then(row => {
      requireRule(row, 'Partida não encontrada.', 404);
      return { id, game: JSON.parse(row.state), revision: row.revision, dirty: false, timer: null, writing: Promise.resolve(), structure: 0, shared: null };
    });
    hotGames.set(id, loading);
    loading.catch(() => hotGames.delete(id));
  }
  return loading;
}

async function hotSave(db, entry) {
  clearTimeout(entry.timer);
  entry.timer = null;
  entry.writing = entry.writing.then(async () => {
    if (!entry.dirty) return;
    entry.dirty = false;
    try {
      await db.prepare('UPDATE games SET state = ?, revision = ? WHERE id = ?').bind(JSON.stringify(entry.game), entry.revision, entry.id).run();
    } catch (error) {
      entry.dirty = true;
      console.error('Falha ao gravar a partida:', error.message);
    }
  });
  return entry.writing;
}

function hotTouch(db, entry) {
  entry.revision++;
  entry.dirty = true;
  entry.timer ??= setTimeout(() => hotSave(db, entry), HOT_FLUSH_MS);
}


// Visão do jogador no modo quente: montada no máximo a cada SHARED_MS por partida e dividida entre todos os celulares.
const SHARED_MS = 250;
async function playerView(db, id, token, now) {
  const entry = await hotLoad(db, id);
  const person = entry.game.mode === 'easy' && entry.game.players.length > 200 ? playerByToken(entry.game, token) : null;
  if (!person) return snapshot(entry.game, 'player', token, now);
  const cache = entry.shared;
  if (!cache || cache.revision !== entry.structure || now - cache.at >= SHARED_MS || now < cache.at) {
    const built = sharedPlayerView(entry.game, now);
    entry.shared = { ...built, at: now, revision: entry.structure };
  }
  return personalView(entry.game, entry.shared, person, now);
}

// Grava todas as partidas pendentes (chamado ao encerrar o processo).
export async function flushHot(db) {
  for (const loading of [...hotGames.values()]) await hotSave(db, await loading);
}

async function requireGame(db, id) {
  if (hotOn) {
    const entry = await hotLoad(db, id);
    return { game: entry.game, revision: entry.revision };
  }
  const row = idPattern.test(id) && await db.prepare('SELECT state, revision FROM games WHERE id = ?').bind(id).first();
  requireRule(row, 'Partida não encontrada.', 404);
  return { game: JSON.parse(row.state), revision: row.revision };
}

async function updateGame(db, id, change) {
  if (hotOn) {
    // Um único processo e um comando por vez (sem await entre ler e gravar): sem disputa de revisão.
    // Trabalha numa cópia: se o comando falhar no meio, a partida em memória não fica pela metade.
    const entry = await hotLoad(db, id);
    const draft = structuredClone(entry.game);
    const result = change(draft);
    entry.game = draft;
    entry.structure++;
    hotTouch(db, entry);
    await hotSave(db, entry);
    return { game: draft, result };
  }
  // Comandos do administrador: lê, altera e grava só se ninguém gravou no meio (revisão).
  // Se houve gravação no meio (ex.: respostas chegando), tenta de novo com espera crescente.
  for (let attempt = 0; attempt < 40; attempt++) {
    const { game, revision } = await requireGame(db, id);
    const result = change(game);
    const saved = await db.prepare('UPDATE games SET state = ?, revision = revision + 1 WHERE id = ? AND revision = ?')
      .bind(JSON.stringify(game), id, revision).run();
    if (saved.meta.changes === 1) return { game, result };
    await new Promise(resolve => setTimeout(resolve, randomInt(25) + Math.min(250, attempt * 12)));
  }
  throw new RuleError('A partida está muito movimentada agora. Tente o comando de novo.', 503);
}

// Caminho JSON para a resposta de um jogador (ids têm hífen, então a chave vai entre aspas).
const answerPath = playerId => '$.round.answers."' + playerId + '"';

// Resposta: confere as regras numa cópia (mesmas regras do jogo) e grava só a resposta deste jogador,
// desde que a rodada seja a mesma, ainda esteja aberta, o prazo não tenha acabado e ele ainda não tenha respondido.
async function answerAtomic(db, id, token, input, now) {
  if (hotOn) {
    const entry = await hotLoad(db, id);
    const before = entry.game.round?.answers && Object.keys(entry.game.round.answers).length;
    answer(entry.game, token, input, now);
    if (Object.keys(entry.game.round.answers).length !== before) hotTouch(db, entry);
    return snapshot(entry.game, 'player', token, Date.now());
  }
  const { game } = await requireGame(db, id);
  const draft = structuredClone(game);
  answer(draft, token, input, now);
  const person = draft.players.find(item => item.token === token);
  const record = draft.round.answers[person.id];
  if (!game.round?.answers?.[person.id]) {
    const path = answerPath(person.id);
    const saved = await db.prepare(
      'UPDATE games SET state = json_set(state, ?, json(?)), revision = revision + 1 WHERE id = ? '
      + "AND json_extract(state, '$.phase') = 'open' AND json_extract(state, '$.round.id') = ? "
      + "AND json_extract(state, ?) IS NULL AND json_extract(state, '$.round.deadline') > ?",
    ).bind(path, JSON.stringify(record), id, draft.round.id, path, now).run();
    if (saved.meta.changes !== 1) {
      // Não gravou: outro envio do mesmo jogador chegou antes (aceito se for a mesma alternativa) ou o prazo acabou.
      const { game: latest } = await requireGame(db, id);
      const stored = latest.round?.id === draft.round.id ? latest.round.answers[person.id] : null;
      requireRule(stored, 'O tempo para responder acabou.');
      requireRule(stored.choice === record.choice, 'Você já respondeu.');
      return snapshot(latest, 'player', token, Date.now());
    }
  }
  return snapshot(draft, 'player', token, Date.now());
}

// Entrada pelo QR Code (Cada um por si): acrescenta o jogador ao fim da lista num único comando.
async function joinAtomic(db, id, input) {
  if (hotOn) {
    const entry = await hotLoad(db, id);
    const token = joinEasy(entry.game, input);
    hotTouch(db, entry);
    return { token, view: snapshot(entry.game, 'player', token, Date.now()) };
  }
  const { game } = await requireGame(db, id);
  const draft = structuredClone(game);
  const token = joinEasy(draft, input);
  const entrant = draft.players.at(-1);
  const saved = await db.prepare(
    "UPDATE games SET state = json_insert(state, '$.players[#]', json(?)), revision = revision + 1 WHERE id = ? "
    + "AND json_extract(state, '$.mode') = 'easy' AND json_extract(state, '$.phase') != 'final' "
    + "AND json_array_length(state, '$.players') < ?",
  ).bind(JSON.stringify(entrant), id, PLAYER_LIMIT).run();
  requireRule(saved.meta.changes === 1, 'A entrada está indisponível nesta partida.');
  return { token, view: snapshot(draft, 'player', token, Date.now()) };
}

// Escolha do perfil (Live, X1, Customizado): marca o perfil como em uso só se ainda estiver livre.
async function claimAtomic(db, id, input) {
  if (hotOn) {
    const entry = await hotLoad(db, id);
    const token = claimPlayer(entry.game, input.player);
    hotTouch(db, entry);
    return { token, view: snapshot(entry.game, 'player', token, Date.now()) };
  }
  const { game } = await requireGame(db, id);
  const draft = structuredClone(game);
  const token = claimPlayer(draft, input.player);
  const index = draft.players.findIndex(person => person.id === input.player);
  const base = '$.players[' + index + ']';
  const saved = await db.prepare(
    "UPDATE games SET state = json_set(state, ?, json('true')), revision = revision + 1 WHERE id = ? "
    + 'AND json_extract(state, ?) = ? AND json_extract(state, ?) = 0',
  ).bind(base + '.claimed', id, base + '.id', input.player, base + '.claimed').run();
  requireRule(saved.meta.changes === 1, 'Este perfil já está em uso. Fale com o administrador se precisar recuperar o acesso.');
  return { token, view: snapshot(draft, 'player', token, Date.now()) };
}

function randomInt(length) {
  const bound = 0x100000000 - (0x100000000 % length);
  const buffer = new Uint32Array(1);
  do crypto.getRandomValues(buffer); while (buffer[0] >= bound);
  return buffer[0] % length;
}

// Decks que já vêm com o jogo. Cada um é carregado uma única vez (registro em meta):
// se o administrador apagar o deck depois, ele não volta sozinho.
const SEED_DECKS = [
  { id: 'perguntas-biblicas', deck: biblical },
  // Decks temáticos (ACF), gerados por scripts/import-decks-md.mjs. Ordem do menu: a dos temas.
  { id: 'quem-disse-isso', deck: quemDisse },
  { id: 'complete-o-versiculo', deck: versiculo },
  { id: 'juizes-reis-e-profetas', deck: juizes },
  { id: 'a-igreja-primitiva', deck: igreja },
  { id: 'profecias-e-apocalipse', deck: profecias },
  { id: 'mulheres-da-biblia', deck: mulheres },
  { id: 'geografia-biblica', deck: geografia },
  { id: 'objetos-e-simbolos', deck: objetos },
];
let seedChecked = false;

async function ensureSeed(db) {
  if (seedChecked) return;
  for (const { id, deck } of SEED_DECKS) {
    const key = 'seed:' + id;
    if (await db.prepare('SELECT value FROM meta WHERE key = ?').bind(key).first()) continue;
    await db.prepare('INSERT OR IGNORE INTO decks (id, name, created) VALUES (?, ?, ?)').bind(id, deck.name, Date.now()).run();
    // Lotes de 40 perguntas por comando (2 parâmetros cada), dentro do limite do D1.
    for (let start = 0; start < deck.questions.length; start += 40) {
      const chunk = deck.questions.slice(start, start + 40);
      const values = chunk.flatMap(question => {
        const questionId = id + ':' + question.ref;
        return [questionId, JSON.stringify({ id: questionId, prompt: question.prompt, options: question.options, correct: question.correct, deck: id })];
      });
      await db.prepare('INSERT OR IGNORE INTO questions (id, data) VALUES ' + chunk.map(() => '(?, ?)').join(', ')).bind(...values).run();
    }
    await db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').bind(key, '1').run();
  }
  seedChecked = true;
}

async function bank(db) {
  await ensureSeed(db);
  const { results } = await db.prepare('SELECT data FROM questions ORDER BY rowid').all();
  return results.map(row => JSON.parse(row.data));
}

async function listDecks(db) {
  await ensureSeed(db);
  const { results } = await db.prepare(
    "SELECT d.id, d.name, (SELECT COUNT(*) FROM questions q WHERE json_extract(q.data, '$.deck') = d.id) AS count "
    + 'FROM decks d ORDER BY d.created, d.name',
  ).all();
  return results;
}

async function deckExists(db, id) {
  return !id || Boolean(await db.prepare('SELECT id FROM decks WHERE id = ?').bind(id).first());
}

async function listGames(db) {
  const { results } = await db.prepare(
    "SELECT id, mode, created, json_extract(state,'$.title') as title, "
    + "json_extract(state,'$.phase') as phase, json_array_length(json_extract(state,'$.teams')) as teams, "
    + "json_array_length(json_extract(state,'$.players')) as players "
    + 'FROM games ORDER BY created DESC LIMIT 100',
  ).all();
  return results;
}

async function current(db) {
  return (await db.prepare('SELECT game_id FROM lobby WHERE singleton = 1').first())?.game_id || null;
}

async function selectGame(db, id) {
  await db.prepare('INSERT INTO lobby (singleton, game_id) VALUES (1, ?) ON CONFLICT(singleton) DO UPDATE SET game_id = excluded.game_id').bind(id).run();
}

// Cadastro central de jogadores: nome e foto guardados para sempre; a equipe é escolhida em cada partida.
const CADASTRO_LIMIT = 1000;

async function listCadastro(db) {
  const { results } = await db.prepare('SELECT id, name, photo FROM cadastro ORDER BY key').all();
  return results;
}

async function registerPlayer(db, name, photoData, now) {
  const clean = textValue(name);
  const key = nameKey(clean);
  requireRule(clean && key, 'Informe o nome do jogador.', 400);
  const found = await db.prepare('SELECT id, name FROM cadastro WHERE key = ?').bind(key).first();
  requireRule(!found, 'Já existe um jogador cadastrado com o nome "' + found?.name + '".', 409);
  const total = await db.prepare('SELECT COUNT(*) AS total FROM cadastro').first();
  requireRule(total.total < CADASTRO_LIMIT, 'O cadastro chegou ao limite de ' + CADASTRO_LIMIT + ' jogadores.');
  const photo = photoData ? await savePhoto(db, photoData) : '';
  const id = crypto.randomUUID();
  await db.prepare('INSERT INTO cadastro (id, name, key, photo, created) VALUES (?, ?, ?, ?, ?)').bind(id, clean, key, photo, now).run();
  return id;
}

async function savePhoto(db, data) {
  if (data === '') return '';
  requireRule(typeof data === 'string' && data.length <= 135_000 && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(data),
    'Selecione uma foto válida.', 400);
  const bytes = atob(data.split(',')[1]);
  requireRule(bytes.charCodeAt(0) === 255 && bytes.charCodeAt(1) === 216, 'Selecione uma foto válida.', 400);
  const id = crypto.randomUUID();
  await db.prepare('INSERT INTO photos (id, data) VALUES (?, ?)').bind(id, data.split(',')[1]).run();
  return id;
}

async function api(request, env, parts) {
  const db = env.DB;
  hotOn = env.QUIZ_HOT === '1';
  requireRule(db, 'O armazenamento da partida ainda não está disponível.', 503);
  const method = request.method;
  const now = Date.now();
  if (method === 'POST') {
    const origin = request.headers.get('origin');
    requireRule(!origin || origin === new URL(request.url).origin, 'Origem inválida.', 403);
  }
  const [route, id, action] = parts;
  if (route === 'auth' && method === 'GET') {
    requireRule(Object.hasOwn(passwordKey, id), 'Tela inválida.', 400);
    await protect(request, env, id);
    return json({ ok: true });
  }
  if (route === 'auth' && method === 'POST') {
    const input = await body(request, 1024);
    if (input.logout) {
      requireRule(Object.hasOwn(passwordKey, input.role), 'Tela inválida.', 400);
      return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie(request, input.role, '', 0) });
    }
    return signIn(request, env, input);
  }
  if (route === 'current' && method === 'GET') return json({ id: await current(db) }, 200, shared(2));
  if (route === 'photo' && method === 'GET') {
    const photo = idPattern.test(id) && await db.prepare('SELECT data FROM photos WHERE id = ?').bind(id).first();
    requireRule(photo, 'Foto não encontrada.', 404);
    return new Response(Uint8Array.from(atob(photo.data), byte => byte.charCodeAt(0)), {
      headers: { ...security, 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=3600' },
    });
  }
  if (route === 'admin') {
    await protect(request, env, 'admin');
    if (!id && method === 'GET') {
      const questions = await bank(db);
      return json({ games: await listGames(db), questions, decks: await listDecks(db), current: await current(db), cadastro: await listCadastro(db) });
    }
    if (id === 'cadastro' && method === 'POST') {
      const input = await body(request, 200_000);
      if (input.remove) {
        // Só tira do cadastro; as partidas que já usam o jogador continuam com a cópia deles.
        await db.prepare('DELETE FROM cadastro WHERE id = ?').bind(String(input.remove)).run();
      } else if (input.update) {
        const row = await db.prepare('SELECT id, name, photo FROM cadastro WHERE id = ?').bind(String(input.update)).first();
        requireRule(row, 'Jogador não encontrado no cadastro.', 404);
        const clean = textValue(input.name);
        const key = nameKey(clean);
        requireRule(clean && key, 'Informe o nome do jogador.', 400);
        const other = await db.prepare('SELECT name FROM cadastro WHERE key = ? AND id <> ?').bind(key, row.id).first();
        requireRule(!other, 'Já existe um jogador cadastrado com o nome "' + other?.name + '".', 409);
        // photo: indefinida = mantém; texto vazio = remove; imagem = substitui.
        const photo = input.photo === undefined ? row.photo : await savePhoto(db, input.photo);
        await db.prepare('UPDATE cadastro SET name = ?, key = ?, photo = ? WHERE id = ?').bind(clean, key, photo, row.id).run();
      } else {
        await registerPlayer(db, input.name, input.photo, now);
      }
      return json({ cadastro: await listCadastro(db) });
    }
    if (id === 'decks' && method === 'POST') {
      const input = await body(request);
      if (input.remove) {
        const deckId = String(input.remove);
        await db.prepare("DELETE FROM questions WHERE json_extract(data, '$.deck') = ?").bind(deckId).run();
        await db.prepare('DELETE FROM decks WHERE id = ?').bind(deckId).run();
      } else if (input.rename) {
        // Renomear só troca o nome: o ID do deck, as perguntas dele e as partidas não mudam.
        const deckId = String(input.rename);
        const name = textValue(input.name, 60);
        requireRule(name, 'Informe o nome do deck.', 400);
        const decks = await listDecks(db);
        requireRule(decks.some(deck => deck.id === deckId), 'Deck não encontrado.', 404);
        requireRule(!decks.some(deck => deck.id !== deckId && deck.name.toLowerCase() === name.toLowerCase()), 'Já existe um deck com esse nome.');
        await db.prepare('UPDATE decks SET name = ? WHERE id = ?').bind(name, deckId).run();
      } else {
        const name = textValue(input.name, 60);
        requireRule(name, 'Informe o nome do deck.', 400);
        const decks = await listDecks(db);
        requireRule(!decks.some(deck => deck.name.toLowerCase() === name.toLowerCase()), 'Já existe um deck com esse nome.');
        requireRule(decks.length < 100, 'O limite é de 100 decks.');
        await db.prepare('INSERT INTO decks (id, name, created) VALUES (?, ?, ?)').bind(crypto.randomUUID(), name, now).run();
      }
      return json({ decks: await listDecks(db), questions: await bank(db) });
    }
    if (id === 'games' && method === 'POST') {
      const game = newGame(await body(request), now);
      await db.prepare('INSERT INTO games (id, mode, created, state) VALUES (?, ?, ?, ?)')
        .bind(game.id, game.mode, now, JSON.stringify(game)).run();
      return json({ id: game.id });
    }
    if (id === 'questions' && method === 'POST') {
      const input = await body(request);
      if (input.remove) {
        await db.prepare('DELETE FROM questions WHERE id = ?').bind(String(input.remove)).run();
      } else if (input.update) {
        // Editar: texto, alternativas, gabarito e deck (mudar o deck move a pergunta). O ID não muda; as partidas
        // que já copiaram a pergunta continuam com a cópia delas.
        const row = await db.prepare('SELECT data FROM questions WHERE id = ?').bind(String(input.update)).first();
        requireRule(row, 'Pergunta não encontrada.', 404);
        const old = JSON.parse(row.data);
        const question = makeQuestion(input, { prompt: Math.max(180, old.prompt.length), option: Math.max(95, ...old.options.map(option => option.length)) });
        question.id = old.id;
        const deck = input.deck === undefined ? old.deck || '' : textValue(input.deck, 64);
        requireRule(await deckExists(db, deck), 'Deck não encontrado.', 404);
        if (deck) question.deck = deck;
        await db.prepare('UPDATE questions SET data = ? WHERE id = ?').bind(JSON.stringify(question), question.id).run();
      } else {
        const question = makeQuestion(input);
        const deck = textValue(input.deck, 64);
        requireRule(await deckExists(db, deck), 'Deck não encontrado.', 404);
        if (deck) question.deck = deck;
        await db.prepare('INSERT INTO questions (id, data) VALUES (?, ?)').bind(question.id, JSON.stringify(question)).run();
      }
      return json({ questions: await bank(db), decks: await listDecks(db) });
    }
    if (method === 'GET') return json(snapshot((await requireGame(db, id)).game, 'admin', '', Date.now()));
    if (method === 'POST') {
      const input = await body(request);
      if (input.action === 'select') {
        await requireGame(db, id);
        await selectGame(db, id);
        return json({ current: id });
      }
      const source = input.action === 'import' ? (await requireGame(db, input.source)).game : null;
      const questions = ['start', 'release', 'importDeck', 'setSelection', 'setDeck', 'setDeckShuffle'].includes(input.action) ? await bank(db) : [];
      if (input.action === 'addPlayer') {
        // Jogador digitado na partida entra no cadastro central (ou reaproveita o que já existe, com a foto salva).
        const name = textValue(input.name);
        const found = nameKey(name) && await db.prepare('SELECT id, name, photo FROM cadastro WHERE key = ?').bind(nameKey(name)).first();
        const given = typeof input.photo === 'string' && input.photo !== '';
        if (found) {
          input.cadastro = found.id;
          input.name = found.name;
          input.photoId = given ? await savePhoto(db, input.photo) : found.photo;
          if (given && !found.photo) await db.prepare('UPDATE cadastro SET photo = ? WHERE id = ?').bind(input.photoId, found.id).run();
        } else if (name) {
          input.cadastro = await registerPlayer(db, name, given ? input.photo : '', now);
          input.photoId = given ? (await db.prepare('SELECT photo FROM cadastro WHERE id = ?').bind(input.cadastro).first()).photo : '';
        }
      } else if (input.action === 'editPlayer' && input.photo !== undefined) {
        input.photoId = await savePhoto(db, input.photo);
      }
      if (input.action === 'release') {
        // Nomes dos decks para a animação de sorteio no telão.
        const { results } = await db.prepare('SELECT id, name FROM decks').all();
        input.deckNames = Object.fromEntries(results.map(row => [row.id, row.name]));
      }
      if (input.action === 'addRegistered') {
        const ids = Array.isArray(input.ids) ? input.ids.map(String).slice(0, 200) : [];
        requireRule(ids.length, 'Selecione pelo menos um jogador do cadastro.', 400);
        const rows = [];
        for (let start = 0; start < ids.length; start += 50) {
          const chunk = ids.slice(start, start + 50);
          const { results } = await db.prepare('SELECT id, name, photo FROM cadastro WHERE id IN (' + chunk.map(() => '?').join(',') + ')').bind(...chunk).all();
          rows.push(...results);
        }
        input.people = rows;
      }
      const { game } = await updateGame(db, id, currentGame => {
        if (source) return adoptTeams(currentGame, source);
        if (input.action === 'resetPlayer') return resetPlayer(currentGame, input.id);
        return control(currentGame, input, questions, Date.now(), randomInt);
      });
      if (input.action === 'start') await selectGame(db, id);
      return json(snapshot(game, 'admin', '', Date.now()));
    }
  }
  if (route === 'game') {
    const token = request.headers.get('X-Quiz-Player') || '';
    if (method === 'GET' && action === 'public') {
      requireRule(idPattern.test(id), 'Partida não encontrada.', 404);
      return json(snapshot((await requireGame(db, id)).game, 'public', '', Date.now()), 200, shared(1));
    }
    if (method === 'GET') {
      const role = action === 'led' ? 'led' : 'player';
      if (role === 'led') await protect(request, env, 'led');
      if (hotOn && role === 'player') return json(await playerView(db, id, token, Date.now()));
      return json(snapshot((await requireGame(db, id)).game, role, token, Date.now()));
    }
    if (method === 'POST') {
      const input = await body(request, 4096);
      // Entrada, escolha de perfil e resposta são as ações de muitos jogadores ao mesmo tempo.
      // Cada uma vira um único comando atômico que só acrescenta o dado daquele jogador, com as
      // regras conferidas dentro do próprio comando: não disputam a linha da partida nem repetem.
      if (action === 'join') return json(await joinAtomic(db, id, input));
      if (action === 'claim') return json(await claimAtomic(db, id, input));
      if (action === 'answer') return json(await answerAtomic(db, id, token, input, now));
    }
  }
  throw new RuleError('Endereço não encontrado.', 404);
}

export default {
  async fetch(request, env) {
    try {
      const { pathname } = new URL(request.url);
      if (pathname.startsWith('/api/')) return await api(request, env, pathname.slice(5).split('/'));
      if (!['GET', 'HEAD'].includes(request.method)) throw new RuleError('Método indisponível.', 405);
      const asset = Object.hasOwn(ASSETS, pathname) ? ASSETS[pathname]
        : /^\/(?:admin|led|jogador)?\/?$/.test(pathname) ? ASSETS['/index.html'] : null;
      requireRule(asset, 'Página não encontrada.', 404);
      // Versão do arquivo (ETag): se o aparelho já tem esta versão, responde 304 sem reenviar nada.
      const headers = {
        ...security, 'Content-Type': asset.mime, ETag: asset.etag,
        'Cache-Control': asset.cache === 'long' ? 'public, max-age=604800, stale-while-revalidate=2592000' : 'public, max-age=0, must-revalidate',
        // A CDN da Vercel guarda os arquivos até o próximo deploy (que limpa o cache).
        'Vercel-CDN-Cache-Control': 'max-age=31536000',
      };
      if (asset.etag && request.headers.get('if-none-match') === asset.etag) return new Response(null, { status: 304, headers });
      const data = asset.base64 ? Uint8Array.from(atob(asset.data), char => char.charCodeAt(0)) : asset.data;
      // Vídeo: Safari (iPad/iPhone) só toca se o servidor aceitar pedidos por partes (Range).
      if (asset.mime.startsWith('video/')) {
        headers['Accept-Ranges'] = 'bytes';
        const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') || '');
        if (range && (range[1] || range[2])) {
          const size = data.length;
          const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
          const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
          if (start >= size || start > end) return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': 'bytes */' + size } });
          return new Response(request.method === 'HEAD' ? null : data.slice(start, end + 1), {
            status: 206, headers: { ...headers, 'Content-Range': 'bytes ' + start + '-' + end + '/' + size, 'Content-Length': String(end - start + 1) },
          });
        }
      }
      return new Response(request.method === 'HEAD' ? null : data, { headers });
    } catch (error) {
      if (error instanceof RuleError) return json({ error: error.message }, error.status);
      console.error(error.message);
      return json({ error: 'Não foi possível acessar a partida. Tente novamente.' }, 500);
    }
  },
};
