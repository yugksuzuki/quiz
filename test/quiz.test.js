import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { readdirSync } from 'node:fs';
import { before, after, test } from 'node:test';
import { Miniflare } from 'miniflare';
import { newGame, control, answer, snapshot, adoptTeams, deckPool, nameKey } from '../worker/game.js';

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
  await db.prepare("INSERT INTO meta (key, value) VALUES ('seed:perguntas-biblicas', '1')").run();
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

test('Deck PERGUNTAS BÍBLICAS é carregado uma vez e pode ser excluído', async () => {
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
    const again = await adminGet();
    assert.equal(again.decks.find(item => item.id === deck.id).count, 1061, 'sem duplicar');
    const removed = await adminPost('decks', { remove:deck.id });
    assert.ok(!removed.decks.some(item => item.id === deck.id));
    assert.ok(!removed.questions.some(question => question.deck === deck.id));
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
  assert.equal(view.sound,undefined);
  assert.equal(view.neutralAt,undefined);
});

test('Sons do painel valem em qualquer fase e a tela neutra guarda quando foi ligada', () => {
  const game = newGame({ mode:'live' },0);
  const run = (action, now, input = {}) => control(game,{ action,...input },[{ ...q,id:'one' }],now,()=>0);
  run('sound',10,{ sound:'aplausos' });
  assert.equal(snapshot(game,'led','',20).sound.name,'aplausos');
  assert.throws(() => run('sound',10,{ sound:'nada' }),/Som desconhecido/);
  run('addPlayer',0,{ name:'Ana' });
  run('start',0);
  run('neutral',500);
  run('neutral',900);
  assert.equal(snapshot(game,'led','',1000).neutralAt,500);
  run('restore',1100);
  run('neutral',2000);
  assert.equal(snapshot(game,'admin','',2100).neutralAt,2000);
  const first = game.sound.id;
  run('sound',2200,{ sound:'buzina' });
  assert.notEqual(game.sound.id,first);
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
