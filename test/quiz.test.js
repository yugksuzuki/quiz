import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { before, after, test } from 'node:test';
import { Miniflare } from 'miniflare';
import { newGame, control, answer, snapshot } from '../worker/game.js';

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
  for (const statement of (await readFile('drizzle/0000_quiz.sql','utf8')).split('--> statement-breakpoint')) {
    await db.prepare(statement.trim()).run();
  }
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
  const result = await screen(id,'led');
  assert.equal(result.round.outcome.player,b.view.me.id);
  assert.deepEqual(result.ranking.map(team=>team.score),[10,10]);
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
  assert.deepEqual(game.players.map(person=>person.score),[10,0]);
});
