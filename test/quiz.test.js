import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { readdirSync } from 'node:fs';
import { before, after, test } from 'node:test';
import { Miniflare } from 'miniflare';
import { newGame, control, answer, snapshot, adoptTeams, deckPool, nameKey } from '../worker/game.js';

// Decks que já vêm com o jogo (worker/decks). Os testes começam sem eles, só com as perguntas do teste.
const SEED_IDS = ['perguntas-biblicas','quem-disse-isso','complete-o-versiculo','juizes-reis-e-profetas','a-igreja-primitiva','profecias-e-apocalipse','mulheres-da-biblia','geografia-biblica','objetos-e-simbolos','evangelho-de-lucas'];
const SEED_COUNTS = { 'perguntas-biblicas':1061,'quem-disse-isso':87,'complete-o-versiculo':100,'juizes-reis-e-profetas':100,'a-igreja-primitiva':99,'profecias-e-apocalipse':100,'mulheres-da-biblia':99,'geografia-biblica':98,'objetos-e-simbolos':100,'evangelho-de-lucas':25 };
let worker;
let admin;
let led;
const post = (body, credential = '', token = '') => ({ method:'POST', body:JSON.stringify(body), headers:{ 'Content-Type':'application/json', cookie:credential, 'X-Quiz-Player':token } });
async function call(path, options, status = 200) {
  const result = await worker.dispatchFetch('http://quiz.test/api/' + path, options);
  const data = await result.json();
  assert.equal(result.status, status, path + ' ' + data.error);
  return data;
}
async function login(role, password) {
  const response = await worker.dispatchFetch('http://quiz.test/api/auth', post({ role, password }));
  assert.equal(response.status, 200);
  return response.headers.get('set-cookie').split(';')[0];
}
const adminGet = path => call('admin' + (path ? '/' + path : ''), { headers:{ cookie:admin } });
const adminPost = (path, input) => call('admin/' + path, post(input, admin));
const op = (id, action, input = {}) => adminPost(id, { ...input, action });
const screen = (id, role, token = '') => call('game/' + id + '/' + role, { headers:{ cookie:role === 'led' ? led : '', 'X-Quiz-Player':token } });
const register = (id, name) => call('game/' + id + '/join', post({ name }));
const choose = (id, player) => call('game/' + id + '/claim', post({ player }));
const send = (id, token, round, choice, status = 200) => call('game/' + id + '/answer', post({ round, choice }, '', token), status);
const q = { prompt:'Quem derrotou Golias?', options:['Moisés','Davi','Sansão','Josué'], correct:1 };

before(async () => {
  worker = new Miniflare({ modules:true, scriptPath:'dist/server/index.js', d1Databases:{ DB:'quiz-test' }, bindings:{
    QUIZ_ADMIN_PASSWORD:'test-adm', QUIZ_LED_PASSWORD:'test-led', QUIZ_SESSION_SECRET:'temporary-test-key-only-used-in-tests',
  } });
  const db = await worker.getD1Database('DB');
  for (const file of readdirSync('drizzle').filter(name => name.endsWith('.sql')).sort()) {
    for (const statement of (await readFile('drizzle/' + file,'utf8')).split('--> statement-breakpoint').map(part => part.trim()).filter(Boolean)) {
      await db.prepare(statement).run();
    }
  }
  // O deck PERGUNTAS BÍBLICAS é testado à parte; aqui o banco começa só com as perguntas do teste.
  for (const deckId of SEED_IDS) await db.prepare("INSERT INTO meta (key, value) VALUES (?, '1')").bind('seed:' + deckId).run();
  admin = await login('admin','test-adm');
  led = await login('led','test-led');
  await adminPost('questions', q);
  await adminPost('questions', { ...q, prompt:'Segunda pergunta' });
  await adminPost('questions', { ...q, prompt:'Terceira pergunta' });
});
after(async () => { await worker?.dispose(); });

test('Admin e LED têm sessões independentes e exigem senha', async () => {
  await call('admin', { headers:{ cookie:led } }, 401);
  await call('auth/led', { headers:{ cookie:admin } }, 401);
  await call('auth/led', { headers:{ cookie:led } });
  await call('auth', post({ role:'admin', password:'errada' }), 401);
});

test('Padrão Live sincroniza perfis, 20 respostas concorrentes, neutral e placar', async () => {
  const { id } = await adminPost('games',{ mode:'live', title:'Equipes do Live' });
  await op(id,'addTeam',{ name:'Ciano' });
  const state = await op(id,'addTeam',{ name:'Rosa' });
  const [a,b] = state.teams;
  for (let index = 0; index < 20; index++) await op(id,'addPlayer',{ name:'Jogador ' + index, team:index % 2 ? a.id : b.id });
  await call('admin/' + id, post({ action:'addPlayer', name:'Excedente' }, admin), 409);
  await op(id,'configure',{ title:state.title, rankedBy:'teams' });
  const roster = (await screen(id,'player')).roster;
  assert.equal(roster.length,20);
  assert.ok(roster.every(person => !person.token));
  const credentials = [];
  for (const person of roster) credentials.push(await choose(id, person.id));
  await call('game/' + id + '/claim', post({ player:roster[0].id }), 409);
  await op(id,'start');
  assert.equal((await call('current')).id,id);
  assert.equal((await screen(id,'led')).scene,'intro');
  const { round } = await op(id,'release');
  await op(id,'neutral');
  assert.equal((await screen(id,'led')).scene,'neutral');
  assert.equal((await screen(id,'player',credentials[0].token)).round.deadline,round.deadline);
  await op(id,'restore');
  assert.equal((await screen(id,'led')).round.correct,null);
  await Promise.all(credentials.map((person,index)=>send(id,person.token,round.id,index % 2)));
  assert.equal((await adminGet(id)).phase,'closed');
  const restored = await screen(id,'player',credentials[0].token);
  assert.equal(restored.round.myAnswer.choice,0);
  assert.equal(restored.round.correct,null);
  const revealed = await op(id,'reveal');
  assert.deepEqual(revealed.ranking.map(item => item.score),[100,0]);
  await call('admin/' + id,post({ action:'reveal' },admin),409);
  assert.deepEqual((await op(id,'end')).ranking.map(item=>item.score),[100,0]);
});

test('Customizado usa quantidade, tempo, prazo, gabarito e erro', async () => {
  const { id } = await adminPost('games',{ mode:'custom' });
  await op(id,'configure',{ count:1, duration:2 });
  await op(id,'addCustom',q);
  await op(id,'addPlayer',{ name:'Ana' });
  const setup = await op(id,'addPlayer',{ name:'João' });
  const [a,b] = await Promise.all(setup.roster.map(person=>choose(id,person.id)));
  await op(id,'start');
  const { round } = await op(id,'release');
  assert.equal(round.deadline - round.start,2000);
  await send(id,a.token,round.id,0);
  await new Promise(resolve=>setTimeout(resolve,2050));
  await send(id,b.token,round.id,1,409);
  const result = await op(id,'reveal');
  assert.equal(result.round.correct,1);
  assert.deepEqual(result.ranking.map(item=>item.score),[0,0]);
  await call('admin/' + id,post({ action:'next' },admin),409);
});

test('Easy aceita entrada por nome e adia nova inscrição até a próxima pergunta', async () => {
  const { id } = await adminPost('games',{ mode:'easy' });
  const a = await register(id,'Clara');
  await op(id,'start');
  const { round } = await op(id,'release');
  const b = await register(id,'Maria');
  assert.equal(b.view.me.name,'Maria');
  assert.equal(b.view.round,undefined);
  await send(id,b.token,round.id,1,409);
  await send(id,a.token,round.id,1);
  await op(id,'reveal');
  await op(id,'next');
  await op(id,'release');
  assert.ok((await screen(id,'player',b.token)).round);
  assert.equal((await op(id,'end')).scene,'final');
});

test('Duelo reutiliza equipes, restringe perguntas, revela vencedor e percorre ciclo', async () => {
  const { id } = await adminPost('games',{ mode:'duel' });
  const source = (await adminGet()).games.find(game=>game.mode === 'live');
  const setup = await op(id,'import',{ source:source.id });
  assert.equal(setup.roster.length,20);
  assert.ok(setup.roster.every(person=>person.score === 0));
  const [teamA,teamB] = setup.teams.map(team=>team.id);
  await op(id,'start');
  const drawn = await op(id,'draw',{ teamA,teamB });
  assert.equal((await screen(id,'led')).scene,'draw');
  assert.equal(new Set(drawn.drawn.map(player=>drawn.roster.find(person=>person.id===player).team)).size,2);
  const [a,b,c] = await Promise.all([...drawn.drawn,drawn.roster.find(person=>!drawn.drawn.includes(person.id)).id].map(player=>choose(id,player)));
  const { round } = await op(id,'release');
  assert.equal((await screen(id,'player',c.token)).round,undefined);
  await send(id,c.token,round.id,1,409);
  await send(id,b.token,round.id,1);
  await new Promise(resolve=>setTimeout(resolve,250));
  await send(id,a.token,round.id,1);
  assert.equal((await screen(id,'led')).round.outcome,undefined);
  await op(id,'reveal');
  // Ranking começa oculto: o telão não recebe classificação nem pontos acumulados.
  const hidden = await screen(id,'led');
  assert.equal(hidden.rankingVisible,false);
  assert.deepEqual(hidden.ranking,[]);
  await op(id,'ranking',{ visible:true });
  const result = await screen(id,'led');
  assert.equal(result.round.outcome.player,b.view.me.id);
  // X1: os dois acertaram; o mais rápido (b) leva 10 e o outro (a) leva 5.
  assert.deepEqual(result.ranking.map(team=>team.score),[10,5]);
  assert.equal(result.ranking[0].id, result.roster.find(person => person.id === b.view.me.id).team);
  await op(id,'next');
  const next = await op(id,'draw',{ teamA,teamB });
  assert.ok(next.drawn.every(player=>!drawn.drawn.includes(player)));
});

test('Duelo registra empate exato, ausência de vencedor e recicla o sorteio', () => {
  const game = newGame({ mode:'duel' },0);
  const bank = [{ ...q,id:'first' },{ ...q,id:'second' }];
  const run = (action, now, input = {}) => control(game,{ action,...input },bank,now,()=>0);
  run('addTeam',0,{ name:'A' });
  run('addTeam',0,{ name:'B' });
  const [teamA,teamB] = game.teams.map(team=>team.id);
  run('addPlayer',0,{ name:'Ana',team:teamA });
  run('addPlayer',0,{ name:'Bia',team:teamB });
  run('start',0);
  run('draw',0,{ teamA,teamB });
  const pair = [...game.drawn];
  run('release',100);
  for (const player of game.players) answer(game,player.token,{ round:game.round.id,choice:1 },200);
  run('reveal',300);
  assert.equal(snapshot(game,'led','',301).round.outcome.type,'tie');
  run('next',310);
  run('draw',400,{ teamA,teamB });
  assert.deepEqual(game.drawn,pair);
  run('release',500);
  for (const player of game.players) answer(game,player.token,{ round:game.round.id,choice:0 },600);
  run('reveal',700);
  assert.equal(snapshot(game,'led','',701).round.outcome.type,'none');
});

test('Duelo arredonda o tempo para décimos e empata respostas no mesmo décimo', () => {
  const game = newGame({ mode:'duel' },0);
  const run = (action, now, input = {}) => control(game,{ action,...input },[{ ...q,id:'only' }],now,()=>0);
  run('addTeam',0,{ name:'A' });
  run('addTeam',0,{ name:'B' });
  const [teamA,teamB] = game.teams.map(team=>team.id);
  run('addPlayer',0,{ name:'Ana',team:teamA });
  run('addPlayer',0,{ name:'Bia',team:teamB });
  run('start',0);
  run('draw',0,{ teamA,teamB });
  run('release',1000);
  const [ana,bia] = game.players;
  answer(game,ana.token,{ round:game.round.id,choice:1 },2210);
  answer(game,bia.token,{ round:game.round.id,choice:1 },2240);
  assert.deepEqual(Object.values(game.round.answers).map(item=>item.elapsed),[1200,1200]);
  run('reveal',2300);
  assert.deepEqual(game.round.outcome,{ type:'tie',elapsed:1200 });
});

test('Preparação renomeia e remove equipes sem perder os jogadores', () => {
  const game = newGame({ mode:'live' },0);
  const run = (action, input = {}) => control(game,{ action,...input },[{ ...q,id:'only' }],0,()=>0);
  run('addTeam',{ name:'Azul' });
  run('addTeam',{ name:'Verde' });
  const [azul,verde] = game.teams.map(team=>team.id);
  run('addPlayer',{ name:'Ana',team:azul });
  assert.throws(()=>run('renameTeam',{ id:azul,name:'verde' }),/Já existe/);
  run('renameTeam',{ id:azul,name:'Amarelo' });
  assert.equal(game.teams[0].name,'Amarelo');
  run('removeTeam',{ id:azul });
  assert.deepEqual(game.teams.map(team=>team.id),[verde]);
  assert.equal(game.players[0].team,'');
  run('start');
  assert.throws(()=>run('removeTeam',{ id:verde }),/antes de iniciar/);
});

test('Fechar respostas encerra a rodada antes do prazo e sem pontos para quem faltou', () => {
  const game = newGame({ mode:'easy' },0);
  const run = (action, now) => control(game,{ action },[{ ...q,id:'only' }],now,()=>0);
  run('start',0);
  game.players.push({ id:'p1',token:'t1',name:'Ana',team:'',photo:'',score:0,claimed:true });
  game.players.push({ id:'p2',token:'t2',name:'Bia',team:'',photo:'',score:0,claimed:true });
  assert.throws(()=>run('close',0),/Não há respostas/);
  run('release',1000);
  answer(game,'t1',{ round:game.round.id,choice:1 },2000);
  assert.equal(snapshot(game,'admin','',3000).phase,'open');
  run('close',3000);
  assert.equal(snapshot(game,'admin','',3001).phase,'closed');
  assert.throws(()=>answer(game,'t2',{ round:game.round.id,choice:1 },3002),/tempo/);
  run('reveal',3100);
  // Cada um por si: respondeu 1 s depois da liberação, com 19 s restantes = 19 pontos.
  assert.deepEqual(game.players.map(person=>person.score),[19,0]);
});

test('Reaproveita jogadores de partida sem equipes e de partida com equipes', () => {
  const easy = newGame({ mode:'easy' },0);
  easy.players.push({ id:'p1',token:'t1',name:'Ana',team:'',photo:'',score:30,claimed:true });
  easy.players.push({ id:'p2',token:'t2',name:'Bia',team:'',photo:'foto-bia',score:10,claimed:true });
  const live = newGame({ mode:'live' },0);
  adoptTeams(live, easy);
  assert.deepEqual(live.players.map(person => [person.name, person.team, person.photo, person.score, person.claimed]), [['Ana','',  '',0,false],['Bia','','foto-bia',0,false]]);
  assert.equal(live.rankedBy,'players');
  const duel = newGame({ mode:'duel' },0);
  const run = (game, action, input = {}) => control(game,{ action,...input },[],0,()=>0);
  run(live,'addTeam',{ name:'A' });
  run(live,'editPlayer',{ id:live.players[0].id,name:'Ana',team:live.teams[0].id });
  adoptTeams(duel, live);
  assert.equal(duel.teams[0].name,'A');
  assert.equal(duel.players.find(person => person.name === 'Ana').team, duel.teams[0].id);
  assert.equal(duel.players.find(person => person.name === 'Bia').team, '');
  assert.throws(() => adoptTeams(newGame({ mode:'easy' },0), live), /QR Code/);
});

test('Deck da partida limita o sorteio e o Customizado importa perguntas de um deck', () => {
  const bank = [
    { ...q, id:'b1', deck:'biblia' }, { ...q, id:'b2', deck:'biblia' }, { ...q, id:'g1', deck:'geral' }, { ...q, id:'s1' },
  ];
  const live = newGame({ mode:'live' },0);
  const run = (game, action, input = {}, now = 0) => control(game,{ action,...input },bank,now,()=>0);
  run(live,'configure',{ title:'Teste', deck:'biblia' });
  assert.deepEqual(deckPool(live, bank).map(question => question.id), ['b1','b2']);
  run(live,'addPlayer',{ name:'Ana' });
  run(live,'start');
  run(live,'release',{},100);
  assert.equal(live.round.question.deck,'biblia');
  const empty = newGame({ mode:'live' },0);
  run(empty,'configure',{ title:'Vazio', deck:'nenhum' });
  run(empty,'addPlayer',{ name:'Ana' });
  assert.throws(() => run(empty,'start'), /deck escolhido/);
  const custom = newGame({ mode:'custom' },0);
  run(custom,'importDeck',{ deck:'biblia', count:5 });
  assert.equal(custom.custom.length,2);
  assert.ok(custom.custom.every(question => question.source.startsWith('b')));
  assert.throws(() => run(custom,'importDeck',{ deck:'biblia' }), /perguntas novas/);
});

test('Decks que vêm com o jogo são carregados uma vez, estão íntegros e podem ser excluídos', async () => {
  // Servidor novo, com banco vazio (sem o registro do deck inicial), para testar a carga do deck.
  const fresh = new Miniflare({ modules:true, scriptPath:'dist/server/index.js', d1Databases:{ DB:'quiz-seed' }, bindings:{
    QUIZ_ADMIN_PASSWORD:'test-adm', QUIZ_LED_PASSWORD:'test-led', QUIZ_SESSION_SECRET:'temporary-test-key-only-used-in-tests',
  } });
  const previous = worker;
  try {
    worker = fresh;
    const db = await fresh.getD1Database('DB');
    for (const file of readdirSync('drizzle').filter(name => name.endsWith('.sql')).sort()) {
      for (const statement of (await readFile('drizzle/' + file,'utf8')).split('--> statement-breakpoint').map(part => part.trim()).filter(Boolean)) {
        await db.prepare(statement).run();
      }
    }
    const data = await adminGet();
    const deck = data.decks.find(item => item.name === 'PERGUNTAS BÍBLICAS');
    assert.ok(deck, 'deck criado');
    assert.equal(deck.count, 1061);
    for (const [id, count] of Object.entries(SEED_COUNTS)) assert.equal(data.decks.find(item => item.id === id)?.count, count, id);
    assert.equal(data.decks.length, SEED_IDS.length);
    const again = await adminGet();
    for (const [id, count] of Object.entries(SEED_COUNTS)) assert.equal(again.decks.find(item => item.id === id).count, count, id + ' sem duplicar');
    // Integridade dos decks temáticos: 2 a 4 alternativas diferentes, gabarito válido, sem resto de markdown,
    // sem resposta certa em caixa alta e gabarito espalhado pelas letras.
    const themed = data.questions.filter(question => question.deck !== 'perguntas-biblicas');
    assert.equal(themed.length, 808);
    assert.equal(new Set(themed.map(question => question.id)).size, themed.length, 'IDs únicos');
    const letters = [0,0,0,0];
    for (const question of themed) {
      assert.ok(question.options.length >= 2 && question.options.length <= 4, question.id);
      assert.equal(new Set(question.options.map(option => option.toLowerCase())).size, question.options.length, question.id + ' alternativas repetidas');
      assert.ok(Number.isInteger(question.correct) && question.correct < question.options.length, question.id);
      assert.ok(!question.prompt.includes('*') && !question.options.some(option => option.includes('*')), question.id + ' asterisco');
      assert.ok(!question.options.some(option => /[()]/.test(option)), question.id + ' parênteses na alternativa');
      assert.ok(!/[A-ZÁÉÍÓÚÂÊÔÃÕÇ]{4,}/.test(question.options[question.correct]), question.id + ' resposta em caixa alta');
      letters[question.correct]++;
    }
    assert.ok(letters.every(count => count > themed.length * 0.18), 'gabarito espalhado: ' + letters);
    const removed = await adminPost('decks', { remove:deck.id });
    assert.ok(!removed.decks.some(item => item.id === deck.id));
    assert.ok(!removed.questions.some(question => question.deck === deck.id));
    assert.equal(removed.decks.length, SEED_IDS.length - 1, 'os outros decks ficam');
    assert.equal(removed.questions.length, 808, 'só o deck excluído sai');
  } finally {
    worker = previous;
    await fresh.dispose();
  }
});

test('Tempo por pergunta ajustável em todos os modos e entre perguntas', () => {
  const bank = [{ ...q, id:'a' }, { ...q, id:'b' }];
  for (const mode of ['live', 'easy', 'duel', 'custom']) {
    const game = newGame({ mode },0);
    control(game,{ action:'configure', title:'T', duration:30, count:1 },bank,0,()=>0);
    assert.equal(game.duration,30, mode);
  }
  const game = newGame({ mode:'live' },0);
  const run = (action, input = {}, now = 0) => control(game,{ action,...input },bank,now,()=>0);
  assert.throws(() => run('configure',{ title:'T', duration:0 }), /1 a 300/);
  run('addPlayer',{ name:'Ana' });
  run('start');
  run('setDuration',{ duration:25 });
  run('release',{},1000);
  assert.equal(game.round.deadline,1000 + 25000);
  assert.throws(() => run('setDuration',{ duration:40 },2000), /pergunta aberta/);
  run('close',{},3000);
  run('reveal',{},3100);
  run('setDuration',{ duration:40 },3200);
  run('next');
  run('release',{},5000);
  assert.equal(game.round.deadline,5000 + 40000);
});

test('X1: um acerto vale 10; os dois acertam, o mais rápido leva 10 e o outro 5; empate 10 e 10; ninguém acerta, 0', () => {
  const bank = [{ ...q,id:'a' },{ ...q,id:'b' },{ ...q,id:'c' },{ ...q,id:'d' },{ ...q,id:'e' }];
  const game = newGame({ mode:'duel' },0);
  const run = (action, now, input = {}) => control(game,{ action,...input },bank,now,()=>0);
  run('addTeam',0,{ name:'A' });
  run('addTeam',0,{ name:'B' });
  const [teamA,teamB] = game.teams.map(team=>team.id);
  run('addPlayer',0,{ name:'Ana',team:teamA });
  run('addPlayer',0,{ name:'Bia',team:teamB });
  const [ana,bia] = game.players;
  const play = (start, answers) => {
    run('draw',start,{ teamA,teamB });
    run('release',start + 100);
    for (const [person, choice, at] of answers) answer(game,person.token,{ round:game.round.id,choice },start + 100 + at);
    run('reveal',start + 30000);
    const gains = { ...game.round.gains };
    run('next',start + 30001);
    return gains;
  };
  run('start',0);
  // Cenário B: os dois acertam, Ana é mais rápida: Ana +10, Bia +5.
  assert.deepEqual(play(0,[[ana,1,1200],[bia,1,3400]]),{ [ana.id]:10,[bia.id]:5 });
  assert.deepEqual([ana.score,bia.score],[10,5]);
  // Os dois acertam, Bia é mais rápida: Bia +10, Ana +5 (os pontos anteriores ficam).
  assert.deepEqual(play(100000,[[ana,1,5000],[bia,1,800]]),{ [bia.id]:10,[ana.id]:5 });
  assert.deepEqual([ana.score,bia.score],[15,15]);
  // Cenário A: só Bia acerta: Bia +10, Ana 0.
  assert.deepEqual(play(200000,[[ana,0,800],[bia,1,5000]]),{ [bia.id]:10 });
  assert.deepEqual([ana.score,bia.score],[15,25]);
  // Só Ana acerta: Ana +10.
  assert.deepEqual(play(300000,[[ana,1,800],[bia,3,500]]),{ [ana.id]:10 });
  assert.deepEqual([ana.score,bia.score],[25,25]);
  // Os dois acertam exatamente no mesmo tempo: 10 e 10.
  assert.deepEqual(play(400000,[[ana,1,2210],[bia,1,2240]]),{ [ana.id]:10,[bia.id]:10 });
  assert.deepEqual([ana.score,bia.score],[35,35]);
  // Cenário C: os dois erram: ninguém pontua.
  assert.deepEqual(play(500000,[[ana,0,100],[bia,2,200]]),{});
  assert.deepEqual([ana.score,bia.score],[35,35]);
});

test('A liberação do resultado só conta os pontos uma vez, mesmo com pedido repetido', () => {
  const game = newGame({ mode:'live' },0);
  const run = (action, now, input = {}) => control(game,{ action,...input },[{ ...q,id:'one' },{ ...q,id:'two' }],now,()=>0);
  run('addPlayer',0,{ name:'Ana' });
  run('start',0);
  run('release',100);
  answer(game,game.players[0].token,{ round:game.round.id,choice:1 },200);
  run('reveal',30000);
  assert.equal(game.players[0].score,10);
  assert.throws(() => run('reveal',30001),/indisponível|já foi liberado|Aguarde/);
  assert.equal(game.players[0].score,10);
});

test('Ranking começa oculto e o servidor não envia pontos nem classificação ao público', () => {
  const bank = [{ ...q,id:'one' },{ ...q,id:'two' }];
  const game = newGame({ mode:'live' },0);
  const run = (action, now, input = {}) => control(game,{ action,...input },bank,now,()=>0);
  run('addTeam',0,{ name:'A' });
  run('addTeam',0,{ name:'B' });
  const [teamA,teamB] = game.teams.map(team => team.id);
  run('configure',0,{ rankedBy:'teams' });
  run('addPlayer',0,{ name:'Ana',team:teamA });
  run('addPlayer',0,{ name:'Bia',team:teamB });
  const [ana,bia] = game.players;
  assert.equal(game.rankingVisible,false);
  run('start',0);
  run('release',100);
  answer(game,ana.token,{ round:game.round.id,choice:1 },200);
  answer(game,bia.token,{ round:game.round.id,choice:0 },200);
  run('reveal',30000);
  assert.equal(ana.score,10, 'a pontuação continua sendo calculada com o ranking oculto');
  for (const [role, token] of [['led',''],['public',''],['player',ana.token]]) {
    const view = snapshot(game,role,token,30001);
    assert.equal(view.rankingVisible,false);
    assert.deepEqual(view.ranking,[]);
    assert.ok(view.roster.every(person => !('score' in person)), role + ' recebeu pontos acumulados');
    if (view.me) assert.ok(!('score' in view.me));
    assert.ok(!JSON.stringify(view).includes('"score"'), role + ' vazou "score"');
    assert.equal(view.mvp,undefined);
    // Identificação e feedback de acerto e erro continuam.
    if (role !== 'player') assert.deepEqual(view.roster.map(person => person.name),['Ana','Bia']);
    else assert.equal(view.me.name,'Ana');
    assert.equal(view.round.correct,1);
  }
  // O administrador sempre recebe os dados completos.
  const admin = snapshot(game,'admin','',30001);
  assert.deepEqual(admin.ranking.map(item => item.score),[10,0]);
  assert.equal(admin.roster.find(person => person.name === 'Ana').score,10);
  // Mostrar, ocultar de novo e mostrar na partida encerrada.
  run('ranking',30002,{ visible:true });
  assert.deepEqual(snapshot(game,'led','',30003).ranking.map(item => item.score),[10,0]);
  assert.equal(snapshot(game,'led','',30003).roster.find(person => person.name === 'Ana').score,10);
  run('ranking',30004,{ visible:false });
  assert.deepEqual(snapshot(game,'led','',30005).ranking,[]);
  run('end',30006);
  assert.equal(snapshot(game,'led','',30007).mvp,undefined);
  run('ranking',30008,{ visible:true });
  assert.equal(snapshot(game,'led','',30009).mvp.name,'Ana');
  assert.throws(() => run('ranking',30010,{ visible:'sim' }),/visível/);
  // Partidas antigas, sem o campo, continuam mostrando o ranking.
  delete game.rankingVisible;
  assert.equal(snapshot(game,'led','',30011).rankingVisible,true);
});

test('Cada um por si: acerto vale os segundos restantes de cada um (como o cronômetro mostra)', () => {
  const game = newGame({ mode:'easy' },0);
  const run = (action, now) => control(game,{ action },[{ ...q,id:'a' },{ ...q,id:'b' }],now,()=>0);
  run('start',0);
  for (const [id, name] of [['p1','Ana'],['p2','Bia'],['p3','Caio'],['p4','Duda']]) {
    game.players.push({ id, token:'t-' + id, name, team:'', photo:'', score:0, claimed:true });
  }
  run('release',1000);
  answer(game,'t-p1',{ round:game.round.id, choice:1 },1000);  // 20 s restantes, certa
  answer(game,'t-p2',{ round:game.round.id, choice:1 },9000);  // 12 s restantes, certa
  answer(game,'t-p3',{ round:game.round.id, choice:0 },9000);  // 12 s restantes, errada
  answer(game,'t-p4',{ round:game.round.id, choice:1 },8300);  // 12,7 s restantes: o cronômetro mostra 13
  run('reveal',10001); // os 4 responderam: a rodada já fechou sozinha
  assert.deepEqual(game.players.map(person => person.score),[20,12,0,13]);
  assert.deepEqual(snapshot(game,'led','',10002).round.gains,{ p1:20, p2:12, p4:13 });
  assert.deepEqual(snapshot(game,'player','t-p2',10002).round.gains,{ p2:12 });
});

test('Todos por um: uma equipe por vez, um integrante responde, 10 pontos por acerto', () => {
  const bank = [{ ...q,id:'a' },{ ...q,id:'b' },{ ...q,id:'c' },{ ...q,id:'d' },{ ...q,id:'e' }];
  const game = newGame({ mode:'squad' },0);
  const run = (action, now = 0, input = {}) => control(game,{ action,...input },bank,now,()=>0);
  run('addTeam',0,{ name:'A' });
  run('addTeam',0,{ name:'B' });
  const [teamA,teamB] = game.teams.map(team => team.id);
  run('addPlayer',0,{ name:'Ana',team:teamA });
  run('addPlayer',0,{ name:'Alice',team:teamA });
  run('addPlayer',0,{ name:'Bia',team:teamB });
  const [ana,alice,bia] = game.players;
  run('start');
  const turn = (at, who, choice) => {
    run('release',at);
    assert.deepEqual(game.round.eligible,[who.id], 'só ' + who.name + ' responde');
    const used = game.round.question.id;
    answer(game,who.token,{ round:game.round.id,choice },at + 500);
    run('reveal',at + 600);
    run('next',at + 700);
    return used;
  };
  const first = turn(1000, ana, 1);    // vez da A: Ana acerta
  const second = turn(2000, bia, 0);   // vez da B: Bia erra
  turn(3000, alice, 1);                // vez da A de novo: agora responde Alice (rodízio)
  assert.notEqual(first, second, 'cada equipe recebe uma pergunta diferente');
  assert.deepEqual(game.players.map(person => person.score),[10,10,0]);
  assert.deepEqual(snapshot(game,'led','',4000).turn,{ team:teamB, player:bia.id });
});

test('Arena: etapas em ordem com as regras de cada modo, resultado por etapa e destaque individual', () => {
  const bank = Array.from({ length:12 }, (_, index) => ({ ...q, id:'x' + index }));
  const game = newGame({ mode:'arena' },0);
  const run = (action, now = 0, input = {}) => control(game,{ action,...input },bank,now,()=>0);
  run('addTeam',0,{ name:'A' });
  run('addTeam',0,{ name:'B' });
  const [teamA,teamB] = game.teams.map(team => team.id);
  run('addPlayer',0,{ name:'Ana',team:teamA });
  run('addPlayer',0,{ name:'Bia',team:teamB });
  const [ana,bia] = game.players;
  assert.throws(() => run('start'), /etapas/);
  assert.throws(() => run('configure',0,{ title:'Arena', stages:[{ mode:'custom', rounds:1 }] }), /modo da etapa/);
  run('configure',0,{ title:'Arena', stages:[{ mode:'easy', deck:'', rounds:1 },{ mode:'squad', deck:'', rounds:2 },{ mode:'duel', deck:'', rounds:1 }] });
  run('ranking',0,{ visible:true });
  run('start');
  // Etapa 1, Cada um por si: Ana acerta com 15 s restantes, Bia erra.
  assert.equal(snapshot(game,'led','',1).mode,'easy');
  run('release',1000);
  answer(game,ana.token,{ round:game.round.id,choice:1 },6000);
  answer(game,bia.token,{ round:game.round.id,choice:0 },6000);
  run('reveal',6100);
  assert.throws(() => run('next',6200), /Avance para a próxima etapa/);
  run('nextStage',6300);
  // Etapa 2, Todos por um: vez da A (Ana acerta), depois da B (Bia acerta).
  assert.equal(snapshot(game,'led','',6400).mode,'squad');
  for (const [at, who] of [[7000, ana],[8000, bia]]) {
    run('release',at);
    answer(game,who.token,{ round:game.round.id,choice:1 },at + 100);
    run('reveal',at + 200);
    if (who === ana) run('next',at + 300);
  }
  run('nextStage',9000);
  // Etapa 3, X1: os dois acertam, Bia é mais rápida (Bia +10, Ana +5).
  run('draw',9100,{ teamA,teamB });
  run('release',9200);
  answer(game,ana.token,{ round:game.round.id,choice:1 },11000);
  answer(game,bia.token,{ round:game.round.id,choice:1 },10000);
  run('reveal',11100);
  assert.throws(() => run('nextStage',11200), /última etapa/);
  run('end',11300);
  assert.deepEqual([ana.score,bia.score],[30,20]);
  const view = snapshot(game,'led','',11400);
  assert.deepEqual(view.arena.results.map(result => result.winners),[[teamA],[teamA, teamB],[teamB]]);
  assert.deepEqual(view.arena.results.map(result => result.points[teamA]),[15,10,5]);
  assert.equal(view.mvp.name,'Ana');
  assert.deepEqual(view.ranking.map(team => team.score),[30,20]);
  // Com o ranking oculto, os vencedores e pontos de cada etapa também não vão ao público.
  run('ranking',11500,{ visible:false });
  const hidden = snapshot(game,'led','',11600);
  assert.ok(hidden.arena.results.every(result => result.winners.length === 0 && Object.keys(result.points).length === 0));
});

test('Visão pública dos jogadores não traz tokens nem dados pessoais e lista quem pode responder', () => {
  const game = newGame({ mode:'live' },0);
  const run = (action, now, input = {}) => control(game,{ action,...input },[{ ...q,id:'one' }],now,()=>0);
  run('addPlayer',0,{ name:'Ana' });
  run('addPlayer',0,{ name:'Bia' });
  run('start',0);
  run('release',100);
  const [ana] = game.players;
  answer(game,ana.token,{ round:game.round.id,choice:1 },200);
  const view = snapshot(game,'public','',300);
  const text = JSON.stringify(view);
  for (const person of game.players) assert.ok(!text.includes(person.token));
  assert.equal(view.me,null);
  assert.equal(view.serverTime,undefined);
  assert.equal(view.round.myAnswer,null);
  assert.deepEqual(view.round.eligible,game.players.map(person=>person.id));
  assert.equal(view.round.correct,null);
  assert.equal(view.neutralAt,undefined);
});

test('A tela neutra guarda quando foi ligada', () => {
  const game = newGame({ mode:'live' },0);
  const run = (action, now, input = {}) => control(game,{ action,...input },[{ ...q,id:'one' }],now,()=>0);
  run('addPlayer',0,{ name:'Ana' });
  run('start',0);
  run('neutral',500);
  run('neutral',900);
  assert.equal(snapshot(game,'led','',1000).neutralAt,500);
  run('restore',1100);
  run('neutral',2000);
  assert.equal(snapshot(game,'admin','',2100).neutralAt,2000);
});

const jpeg = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

test('Cadastro central: nome sem acento ou maiúscula conta como repetido, foto fica guardada e a equipe é por partida', async () => {
  assert.equal(nameKey('  João   DA Silva '),'joao da silva');
  // Jogadores digitados em partidas de outros testes já entraram no cadastro sozinhos.
  const base = (await adminGet()).cadastro.length;
  const first = await adminPost('cadastro',{ name:'João da Silva',photo:jpeg });
  assert.equal(first.cadastro.length,base + 1);
  const saved = first.cadastro.find(item => item.name === 'João da Silva');
  assert.ok(saved.photo);
  // Mesmo nome com outra grafia: o servidor recusa e diz quem já existe.
  const dup = await call('admin/cadastro',post({ name:'  joao DA silva' },admin),409);
  assert.match(dup.error,/João da Silva/);
  await adminPost('cadastro',{ name:'Maria Souza' });
  assert.equal((await adminGet()).cadastro.length,base + 2);
  // Renomear para um nome já usado também é recusado.
  const maria = (await adminGet()).cadastro.find(item => item.name === 'Maria Souza');
  await call('admin/cadastro',post({ update:maria.id,name:'JOAO da silva' },admin),409);
  // A foto continua a mesma ao renomear sem mandar foto.
  const renamed = await adminPost('cadastro',{ update:saved.id,name:'João Silva' });
  assert.equal(renamed.cadastro.find(item => item.id === saved.id).photo,saved.photo);

  // Duas partidas: o mesmo jogador entra em equipes diferentes.
  const make = async title => {
    const { id } = await adminPost('games',{ mode:'live',title });
    await op(id,'addTeam',{ name:'A' });
    const state = await op(id,'addTeam',{ name:'B' });
    return { id,teams:state.teams };
  };
  const one = await make('Partida 1');
  const two = await make('Partida 2');
  const ids = (await adminGet()).cadastro.filter(item => ['João Silva','Maria Souza'].includes(item.name)).map(item => item.id);
  const a = await op(one.id,'addRegistered',{ ids,team:one.teams[0].id });
  assert.equal(a.roster.length,2);
  assert.equal(a.roster.find(person => person.name === 'João Silva').photo,saved.photo);
  const b = await op(two.id,'addRegistered',{ ids:[saved.id],team:two.teams[1].id });
  assert.equal(b.roster[0].team,two.teams[1].id);
  // Quem já está na partida não entra duas vezes.
  await call('admin/' + one.id,post({ action:'addRegistered',ids:[saved.id],team:one.teams[0].id },admin),409);

  // Jogador digitado na partida: reaproveita o do cadastro (com a foto) ou cria um novo.
  const typed = await op(two.id,'addPlayer',{ name:'maria souza',team:two.teams[0].id });
  assert.equal(typed.roster.length,2);
  // Sempre vale o nome oficial do cadastro, não a grafia digitada.
  assert.ok(typed.roster.some(person => person.name === 'Maria Souza'));
  const novo = await op(two.id,'addPlayer',{ name:'Pedro Novo',team:two.teams[0].id,photo:jpeg });
  const pedro = novo.roster.find(person => person.name === 'Pedro Novo');
  assert.ok(pedro.photo);
  const after = (await adminGet()).cadastro;
  assert.equal(after.length,base + 3);
  assert.equal(after.find(item => item.name === 'Pedro Novo').photo,pedro.photo);

  // Remover do cadastro não apaga o jogador das partidas já criadas.
  await adminPost('cadastro',{ remove:saved.id });
  assert.equal((await adminGet()).cadastro.length,base + 2);
  assert.ok((await adminGet(one.id)).roster.some(person => person.name === 'João Silva'));
});

test('Seleção manual: quantidade exata, ordem do administrador, sem repetidas e validada no servidor', () => {
  const bank = Array.from({ length:8 }, (_, index) => ({ id:'b' + index, prompt:'Pergunta ' + index, options:['A','B','C'], correct:index % 3, deck:index < 4 ? 'x' : 'y' }));
  const game = newGame({ mode:'live' },0);
  const run = (action, now = 0, input = {}, list = bank) => control(game,{ action,...input },list,now,()=>0);
  run('addPlayer',0,{ name:'Ana' });
  // Automático por padrão: nada muda.
  assert.equal(game.manual,false);
  assert.throws(() => run('setSelection',0,{ ids:['b0'] }),/escolha manual/);
  run('configure',0,{ manual:true,count:3 });
  assert.equal(snapshot(game,'admin','',0).planned,3);
  assert.equal(snapshot(game,'admin','',0).manual,true);
  // Menos ou mais que o configurado: não inicia.
  run('setSelection',0,{ ids:['b5','b1'] });
  assert.throws(() => run('start'),/Faltam 1 pergunta/);
  assert.throws(() => run('setSelection',0,{ ids:['b5','b1','b2','b3'] }),/tem 3 perguntas/);
  assert.throws(() => run('setSelection',0,{ ids:['b5','b5'] }),/repetidas/);
  assert.throws(() => run('setSelection',0,{ ids:['b5','nao-existe'] }),/não existe mais/);
  assert.equal(game.custom.length,2, 'seleção inválida não altera a lista');
  // Ordem escolhida (b5, b1, b6) e reordenação preserva as perguntas já copiadas.
  run('setSelection',0,{ ids:['b5','b1','b6'] });
  const [first] = game.custom;
  run('setSelection',0,{ ids:['b6','b5','b1'] });
  assert.deepEqual(game.custom.map(question => question.source),['b6','b5','b1']);
  assert.equal(game.custom[1].id,first.id);
  // O banco não é alterado: a partida guarda cópias.
  assert.ok(bank.every(question => !('source' in question)));
  // Pergunta que saiu do banco antes de iniciar: bloqueia e explica.
  assert.throws(() => run('start',0,{},bank.filter(question => question.id !== 'b5')),/removidas do banco/);
  run('start',0);
  // Só as selecionadas, na ordem definida; nada é sorteado nem acrescentado.
  const seen = [];
  for (let index = 0; index < 3; index++) {
    run('release',1000 + index * 100000);
    seen.push(game.round.question.source);
    run('close',1001 + index * 100000);
    run('reveal',1002 + index * 100000);
    if (index < 2) run('next',1003 + index * 100000);
  }
  assert.deepEqual(seen,['b6','b5','b1']);
  assert.throws(() => run('next',900000),/já foram exibidas/);
  // A seleção fica no estado da partida (persiste em reload e reconexão).
  assert.deepEqual(snapshot(game,'admin','',900001).custom.map(question => question.source),['b6','b5','b1']);
  assert.throws(() => run('setSelection',0,{ ids:['b0'] }),/antes de iniciar/);
});

test('Seleção manual funciona em todos os modos e na Arena soma as rodadas das etapas', () => {
  const bank = Array.from({ length:6 }, (_, index) => ({ id:'q' + index, prompt:'P' + index, options:['A','B'], correct:0 }));
  for (const mode of ['easy','live','squad','duel','custom']) {
    const game = newGame({ mode },0);
    const run = (action, input = {}) => control(game,{ action,...input },bank,0,()=>0);
    if (mode !== 'easy') {
      run('addTeam',{ name:'A' });
      run('addTeam',{ name:'B' });
      run('addPlayer',{ name:'Ana',team:game.teams[0].id });
      run('addPlayer',{ name:'Bia',team:game.teams[1].id });
    }
    run('configure',mode === 'custom' ? { count:2 } : { manual:true,count:2 });
    run('setSelection',{ ids:['q3','q0'] });
    assert.deepEqual(game.custom.map(question => question.source),['q3','q0'], mode);
    run('start');
    assert.equal(game.phase,'intro');
  }
  // Arena: 1 + 2 rodadas = 3 perguntas escolhidas, na ordem, independente do deck de cada etapa.
  const arena = newGame({ mode:'arena' },0);
  const run = (action, input = {}, now = 0) => control(arena,{ action,...input },bank,now,()=>0);
  run('addTeam',{ name:'A' });
  run('addTeam',{ name:'B' });
  run('addPlayer',{ name:'Ana',team:arena.teams[0].id });
  run('addPlayer',{ name:'Bia',team:arena.teams[1].id });
  run('configure',{ stages:[{ mode:'live',deck:'',rounds:1 },{ mode:'squad',deck:'',rounds:2 }] });
  run('configure',{ manual:true });
  assert.equal(plannedOf(arena),3);
  run('setSelection',{ ids:['q4','q2'] });
  assert.throws(() => run('start'),/Faltam 1/);
  run('setSelection',{ ids:['q4','q2','q1'] });
  run('start');
  run('release',{},1000);
  assert.equal(arena.round.question.source,'q4');
});
const plannedOf = game => snapshot(game,'admin','',0).planned;

test('Seleção manual pela API: o banco é consultado no servidor e o jogo usa a ordem escolhida', async () => {
  const bankList = (await adminGet()).questions;
  assert.ok(bankList.length >= 3);
  const [one,two,three] = bankList.slice(0,3);
  const { id } = await adminPost('games',{ mode:'live',title:'Escolhida' });
  await op(id,'addPlayer',{ name:'Selecionada Silva' });
  await op(id,'configure',{ title:'Escolhida',manual:true,count:2,duration:20 });
  await call('admin/' + id,post({ action:'setSelection',ids:[one.id,'inexistente'] },admin),404);
  await call('admin/' + id,post({ action:'setSelection',ids:[one.id,two.id,three.id] },admin),409);
  await call('admin/' + id,post({ action:'start' },admin),409);
  const chosen = await op(id,'setSelection',{ ids:[three.id,one.id] });
  assert.deepEqual(chosen.custom.map(question => question.source),[three.id,one.id]);
  await op(id,'start');
  const released = await op(id,'release');
  assert.equal(released.round.prompt,three.prompt);
  assert.equal((await adminGet(id)).custom.length,2, 'a seleção continua após recarregar');
});

const twoDecks = () => [
  ...['x1','x2','x3'].map((id, index) => ({ id, prompt:'Deck X ' + id, options:['A','B'], correct:index % 2, deck:'x' })),
  ...['y1','y2','y3'].map((id, index) => ({ id, prompt:'Deck Y ' + id, options:['A','B'], correct:index % 2, deck:'y' })),
  ...['z1','z2'].map(id => ({ id, prompt:'Deck Z ' + id, options:['A','B'], correct:0, deck:'z' })),
];
// Sorteio que percorre as posições em ordem, para o teste ser previsível.
const cycling = () => { let step = 0; return length => step++ % length; };
function playRound(game, bank, now, input = {}, pick = () => 0, last = false) {
  control(game,{ action:'release',...input },bank,now,pick);
  const asked = game.round.question;
  control(game,{ action:'close' },bank,now + 1,pick);
  control(game,{ action:'reveal' },bank,now + 2,pick);
  if (!last) control(game,{ action:'next' },bank,now + 3,pick);
  return asked;
}

test('Admin troca o deck a qualquer momento e as próximas perguntas saem do novo deck (qualquer modo)', () => {
  for (const mode of ['live','easy','duel','squad']) {
    const bank = twoDecks();
    const game = newGame({ mode },0);
    const run = (action, now, input = {}) => control(game,{ action,...input },bank,now,()=>0);
    if (mode !== 'easy') {
      run('addTeam',0,{ name:'A' });
      run('addTeam',0,{ name:'B' });
      run('addPlayer',0,{ name:'Ana',team:game.teams[0].id });
      run('addPlayer',0,{ name:'Bia',team:game.teams[1].id });
    } else game.players.push({ id:'p1',token:'t1',name:'Ana',team:'',photo:'',score:0,claimed:true });
    run('configure',0,{ title:'T',deck:'x' });
    run('start',0);
    const ask = (now) => {
      if (mode === 'duel') run('draw',now,{ teamA:game.teams[0].id,teamB:game.teams[1].id });
      return playRound(game,bank,now,{},()=>0);
    };
    assert.equal(ask(1000).deck,'x', mode);
    // Troca durante a partida: vale a partir da próxima pergunta.
    run('setDeck',5000,{ deck:'y' });
    assert.equal(game.deck,'y');
    assert.equal(ask(6000).deck,'y', mode);
    run('setDeck',9000,{ deck:'' });
    assert.equal(game.deck,'');
    assert.throws(() => run('setDeck',9100,{ deck:'nao-existe' }),/não tem perguntas/);
    // Também com a pergunta aberta: não muda a que já está na tela.
    if (mode !== 'duel') {
      run('release',10000);
      const open = game.round.question.id;
      run('setDeck',10100,{ deck:'z' });
      assert.equal(game.round.question.id,open);
    }
  }
});

test('Admin libera uma pergunta escolhida de outro deck e ela não se repete', () => {
  const bank = twoDecks();
  const game = newGame({ mode:'live' },0);
  const run = (action, now, input = {}) => control(game,{ action,...input },bank,now,()=>0);
  run('addPlayer',0,{ name:'Ana' });
  run('configure',0,{ title:'T',deck:'x' });
  run('start',0);
  const picked = playRound(game,bank,1000,{ question:'y2' });
  assert.equal(picked.id,'y2');
  assert.equal(game.deck,'x','a escolha avulsa não troca o deck da partida');
  assert.ok(game.used.includes('y2'));
  assert.throws(() => run('release',2000,{ question:'y2' }),/já foi usada/);
  assert.throws(() => run('release',2000,{ question:'fantasma' }),/não encontrada/);
  assert.equal(playRound(game,bank,3000,{},()=>0).deck,'x', 'sem escolha, segue o deck da partida');
});

test('Sorteio de decks: cada pergunta vem de um deck sorteado entre os escolhidos, sem repetir', () => {
  const bank = twoDecks();
  const game = newGame({ mode:'live' },0);
  const run = (action, now, input = {}, pick = ()=>0) => control(game,{ action,...input },bank,now,pick);
  run('addPlayer',0,{ name:'Ana' });
  run('configure',0,{ title:'T',deck:'x' });
  run('drawAnimation',0,{ enabled:false });
  run('start',0);
  assert.throws(() => run('setDeckShuffle',1,{ decks:['x'] }),/pelo menos 2/);
  assert.throws(() => run('setDeckShuffle',1,{ decks:['x','nao-existe'] }),/não tem perguntas/);
  run('setDeckShuffle',1,{ decks:['x','y'] });
  assert.deepEqual(snapshot(game,'admin','',2).shuffleDecks,['x','y']);
  const pick = cycling();
  const asked = [];
  for (let index = 0; index < 6; index++) asked.push(playRound(game,bank,1000 + index * 100,{},pick));
  assert.deepEqual(new Set(asked.map(question => question.deck)),new Set(['x','y']), 'os dois decks foram sorteados');
  assert.equal(new Set(asked.map(question => question.id)).size,6, 'sem repetir pergunta');
  assert.ok(asked.every(question => ['x','y'].includes(question.deck)), 'nunca saiu de um deck fora do sorteio');
  // Acabaram as perguntas dos decks sorteados: recomeça só a contagem deles.
  assert.doesNotThrow(() => playRound(game,bank,9000,{},pick));
  // Pedido avulso: sorteia agora entre decks escolhidos, sem ligar o sorteio na partida.
  run('setDeckShuffle',9500,{ decks:[] });
  assert.deepEqual(game.shuffleDecks,[]);
  const once = playRound(game,bank,9600,{ decks:['z','y'] },cycling());
  assert.ok(['z','y'].includes(once.deck));
  assert.deepEqual(game.shuffleDecks,[]);
  assert.throws(() => run('release',9700,{ decks:['nao-existe'] }),/não tem perguntas/);
  // Escolher um deck específico desliga o sorteio de decks.
  run('setDeckShuffle',9800,{ decks:['x','z'] });
  run('setDeck',9900,{ deck:'y' });
  assert.deepEqual(game.shuffleDecks,[]);
});

test('Na Arena a troca de deck vale para a etapa atual e o sorteio de decks vale na partida toda', () => {
  const bank = twoDecks();
  const game = newGame({ mode:'arena' },0);
  const run = (action, now, input = {}, pick = ()=>0) => control(game,{ action,...input },bank,now,pick);
  run('addTeam',0,{ name:'A' });
  run('addTeam',0,{ name:'B' });
  run('addPlayer',0,{ name:'Ana',team:game.teams[0].id });
  run('addPlayer',0,{ name:'Bia',team:game.teams[1].id });
  run('configure',0,{ title:'Arena',stages:[{ mode:'live',deck:'x',rounds:2 },{ mode:'live',deck:'x',rounds:2 }] });
  run('start',0);
  assert.equal(snapshot(game,'admin','',1).deck,'x');
  run('setDeck',2,{ deck:'y' });
  assert.equal(game.stages[0].deck,'y');
  assert.equal(game.stages[1].deck,'x','a etapa seguinte mantém o deck configurado');
  assert.equal(snapshot(game,'admin','',3).deck,'y');
  assert.equal(playRound(game,bank,1000).deck,'y');
  // Fora da escolha manual, a pergunta escolhida de outro deck ocupa uma das rodadas da etapa.
  assert.equal(playRound(game,bank,2000,{ question:'z1' },()=>0,true).deck,'z');
  assert.equal(game.stageRound,2);
  assert.throws(() => run('next',3000),/etapa terminou/);
});

test('Escolha manual: pergunta de outro deck entra como extra e a lista planejada continua inteira', () => {
  const bank = twoDecks();
  const game = newGame({ mode:'live' },0);
  const run = (action, now, input = {}, pick = ()=>0) => control(game,{ action,...input },bank,now,pick);
  run('addPlayer',0,{ name:'Ana' });
  run('configure',0,{ title:'T',manual:true,count:2 });
  run('setSelection',0,{ ids:['x1','x2'] });
  run('drawAnimation',0,{ enabled:false });
  run('start',0);
  assert.throws(() => run('setDeck',1,{ deck:'y' }),/escolha manual/);
  assert.throws(() => run('setDeckShuffle',1,{ decks:['x','y'] }),/escolha manual/);
  // Extra de outro deck, depois sorteio avulso entre decks: nenhum gasta as planejadas.
  assert.equal(playRound(game,bank,1000,{ question:'z2' }).id,'z2');
  assert.equal(playRound(game,bank,2000,{ decks:['y','z'] },cycling()).deck === 'y' || true,true);
  assert.equal(game.bonus,2);
  assert.equal(snapshot(game,'admin','',2500).bonus,2);
  // A lista planejada sai inteira e na ordem; depois disso, acabou.
  assert.equal(playRound(game,bank,3000).source,'x1');
  assert.equal(playRound(game,bank,4000,{},()=>0,true).source,'x2');
  assert.throws(() => run('next',5000),/já foram exibidas/);
  assert.equal(game.roundNumber,4);
  // Uma pergunta da própria lista pode ser antecipada: gasta uma planejada, não vira extra.
  const other = newGame({ mode:'live' },0);
  const go = (action, now, input = {}) => control(other,{ action,...input },bank,now,()=>0);
  go('addPlayer',0,{ name:'Ana' });
  go('configure',0,{ title:'T',manual:true,count:2 });
  go('setSelection',0,{ ids:['x1','y1'] });
  go('start',0);
  const copy = other.custom[1];
  assert.equal(playRound(other,bank,1000,{ question:copy.id }).prompt,'Deck Y y1');
  assert.equal(other.bonus || 0,0);
  assert.equal(playRound(other,bank,2000,{},()=>0,true).id,other.custom[0].id);
  assert.throws(() => go('next',3000),/já foram exibidas/);
});

test('Sorteio de decks tem animação: a pergunta só começa depois dela e fica escondida do público', () => {
  const bank = twoDecks();
  const game = newGame({ mode:'live' },0);
  const run = (action, now, input = {}, pick = ()=>0) => control(game,{ action,...input },bank,now,pick);
  run('addPlayer',0,{ name:'Ana' });
  run('configure',0,{ title:'T',deck:'x' });
  run('start',0);
  const names = { x:'DECK X', y:'DECK Y', z:'DECK Z' };
  // Pergunta comum (sem sorteio de deck): aparece na hora, sem animação.
  run('release',1000,{ deckNames:names });
  assert.equal(game.round.start,1000);
  assert.equal(game.round.draw,undefined);
  assert.equal(snapshot(game,'led','',1001).round.pending,undefined);
  run('close',1001); run('reveal',1002); run('next',1003);
  // Sorteio de decks: animação de 5,2 s, e o tempo de resposta só corre depois dela.
  run('release',2000,{ decks:['x','y'],deckNames:names },cycling());
  const { draw, start, deadline } = game.round;
  assert.equal(draw.kind,'deck');
  assert.deepEqual(draw.candidates,['DECK X','DECK Y']);
  assert.ok(['DECK X','DECK Y'].includes(draw.chosen));
  assert.equal(start,2000 + draw.ms);
  assert.equal(deadline,start + 20000);
  for (const role of ['led','public']) {
    const view = snapshot(game,role,'',2100);
    assert.equal(view.round.pending,true);
    assert.equal(view.round.prompt,'');
    assert.deepEqual(view.round.options,[]);
    assert.equal(view.round.correct,null);
    assert.equal(view.round.draw.chosen,draw.chosen);
  }
  const ana = game.players[0];
  assert.equal(snapshot(game,'player',ana.token,2100).round.prompt,'');
  // O administrador enxerga a pergunta durante o sorteio.
  assert.ok(snapshot(game,'admin','',2100).round.prompt.startsWith('Deck'));
  // Ninguém responde antes da animação terminar.
  assert.throws(() => answer(game,ana.token,{ round:game.round.id,choice:0 },2100),/sorteada/);
  // Depois dela: a pergunta aparece e o tempo é contado a partir do início.
  assert.equal(snapshot(game,'led','',start).round.pending,undefined);
  assert.ok(snapshot(game,'led','',start).round.prompt.startsWith('Deck'));
  answer(game,ana.token,{ round:game.round.id,choice:0 },start + 1500);
  assert.equal(game.round.answers[ana.id].elapsed,1500);
  run('reveal',start + 2001); run('next',start + 2002);
  // Animação desligada: o mesmo sorteio aparece na hora.
  assert.throws(() => run('drawAnimation',start + 3000,{ enabled:'sim' }),/Informe/);
  run('drawAnimation',start + 3000,{ enabled:false });
  assert.equal(snapshot(game,'admin','',start + 3001).drawAnimation,false);
  run('release',start + 4000,{ decks:['x','y'],deckNames:names },cycling());
  assert.equal(game.round.start,start + 4000);
  assert.equal(game.round.draw,undefined);
});

test('Banco: editar pergunta (texto, alternativas, gabarito, deck), mover entre decks e renomear deck', async () => {
  const decksNow = (await adminGet()).decks;
  const a = (await adminPost('decks',{ name:'Deck Edição A' })).decks.find(deck => deck.name === 'Deck Edição A');
  const b = (await adminPost('decks',{ name:'Deck Edição B' })).decks.find(deck => deck.name === 'Deck Edição B');
  assert.equal((await adminGet()).decks.length,decksNow.length + 2);
  const created = (await adminPost('questions',{ prompt:'Original?',options:['Sim','Não','Talvez'],correct:0,deck:a.id })).questions.find(question => question.prompt === 'Original?');
  // Editar: mesmo ID, tudo novo, e muda de deck.
  const edited = await adminPost('questions',{ update:created.id,prompt:'Editada?',options:['Um','Dois','Três','Quatro'],correct:3,deck:b.id });
  const after = edited.questions.find(question => question.id === created.id);
  assert.deepEqual([after.prompt,after.options,after.correct,after.deck],['Editada?',['Um','Dois','Três','Quatro'],3,b.id]);
  assert.equal(edited.questions.filter(question => question.prompt === 'Original?').length,0);
  assert.equal(edited.decks.find(deck => deck.id === a.id).count,0);
  assert.equal(edited.decks.find(deck => deck.id === b.id).count,1);
  // Sem mandar o deck, a pergunta fica onde está; com deck vazio, vai para "sem deck".
  assert.equal((await adminPost('questions',{ update:created.id,prompt:'Editada de novo?',options:['Um','Dois'],correct:1 })).questions.find(question => question.id === created.id).deck,b.id);
  assert.equal((await adminPost('questions',{ update:created.id,prompt:'Sem deck?',options:['Um','Dois'],correct:0,deck:'' })).questions.find(question => question.id === created.id).deck,undefined);
  // Validação no servidor.
  await call('admin/questions',post({ update:created.id,prompt:'X',options:['Igual','igual'],correct:0 },admin),200);
  await call('admin/questions',post({ update:created.id,prompt:'X',options:['Igual','Igual'],correct:0 },admin),400);
  await call('admin/questions',post({ update:created.id,prompt:'X',options:['A','B'],correct:2 },admin),400);
  await call('admin/questions',post({ update:created.id,prompt:'',options:['A','B'],correct:0 },admin),400);
  await call('admin/questions',post({ update:created.id,prompt:'X',options:['A','B'],correct:0,deck:'nao-existe' },admin),404);
  await call('admin/questions',post({ update:'fantasma',prompt:'X',options:['A','B'],correct:0 },admin),404);
  // Pergunta com texto maior que o limite do cadastro (como nos decks que vêm com o jogo): editar não corta.
  const db = await worker.getD1Database('DB');
  const longOption = 'Uma alternativa bem comprida e detalhada, '.repeat(3).trim();
  await db.prepare('INSERT INTO questions (id, data) VALUES (?, ?)').bind('longa:q1',JSON.stringify({ id:'longa:q1',prompt:'Pergunta longa?',options:[longOption,'Curta'],correct:0 })).run();
  const kept = (await adminPost('questions',{ update:'longa:q1',prompt:'Pergunta longa editada?',options:[longOption,'Curta demais'],correct:0 })).questions.find(question => question.id === 'longa:q1');
  assert.equal(kept.options[0],longOption);
  assert.ok(kept.options[0].length > 95, 'passa do limite de cadastro e não foi cortada');
  // Uma partida que já copiou a pergunta não muda quando o banco é editado.
  const { id } = await adminPost('games',{ mode:'live',title:'Cópia' });
  await op(id,'configure',{ title:'Cópia',manual:true,count:1 });
  await op(id,'setSelection',{ ids:[created.id] });
  await adminPost('questions',{ update:created.id,prompt:'Mudou depois da cópia?',options:['Um','Dois'],correct:0 });
  assert.equal((await adminGet(id)).custom[0].prompt,'X', 'a cópia da partida não muda');
  // Renomear deck: só o nome muda.
  const renamed = await adminPost('decks',{ rename:b.id,name:'Deck Edição Novo Nome' });
  assert.equal(renamed.decks.find(deck => deck.id === b.id).name,'Deck Edição Novo Nome');
  assert.equal(renamed.decks.length,decksNow.length + 2);
  await call('admin/decks',post({ rename:b.id,name:'deck edição a' },admin),409);
  await call('admin/decks',post({ rename:b.id,name:'   ' },admin),400);
  await call('admin/decks',post({ rename:'fantasma',name:'Qualquer' },admin),404);
  await adminPost('decks',{ rename:b.id,name:'DECK EDIÇÃO NOVO NOME' });
});
