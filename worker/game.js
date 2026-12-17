export const MODES = {
  live: 'Live',
  custom: 'Customizado',
  easy: 'Cada um por si',
  squad: 'Todos por um',
  duel: 'X1',
  arena: 'Arena',
};

// Modos que podem ser etapas de uma Arena, na ordem em que o administrador escolher.
export const STAGE_MODES = ['easy', 'squad', 'duel', 'live'];
// Modos jogados por equipes (placar por equipe, equipes obrigatórias).
const TEAM_MODES = new Set(['squad', 'duel', 'arena']);

export const TIME_STEP = 100;
export const TEAM_LIMIT = 10;

function teamSize(game, teamId, except = '') {
  return game.players.filter(person => person.team === teamId && person.id !== except).length;
}

export class RuleError extends Error {
  constructor(message, status = 409) {
    super(message);
    this.status = status;
  }
}

export function requireRule(condition, message, status) {
  if (!condition) throw new RuleError(message, status);
}

export function textValue(value, max = 80) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

// Chave para comparar nomes no cadastro: sem acentos, sem maiúsculas e sem espaços repetidos.
// "  João  Silva " e "joao silva" são o mesmo jogador.
export function nameKey(value) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

// limits: ao editar, os limites sobem até o tamanho do que já existe (os decks que vêm com o jogo têm textos maiores).
export function makeQuestion(input, limits = {}) {
  const prompt = textValue(input.prompt, limits.prompt ?? 180);
  const options = Array.isArray(input.options) ? input.options.map(value => textValue(value, limits.option ?? 95)) : [];
  const correct = input.correct;
  requireRule(prompt && options.length >= 2 && options.length <= 4 && options.every(Boolean)
    && new Set(options).size === options.length && Number.isInteger(correct)
    && correct >= 0 && correct < options.length, 'Preencha a pergunta, as alternativas distintas e o gabarito.', 400);
  return { id: crypto.randomUUID(), prompt, options, correct };
}

export function newGame(input, now) {
  const { mode } = input;
  requireRule(Object.hasOwn(MODES, mode), 'Escolha um modo de jogo.', 400);
  return {
    id: crypto.randomUUID(), title: textValue(input.title) || MODES[mode], mode, created: now,
    phase: 'setup', neutral: false, round: null, roundNumber: 0,
    duration: 20, count: 0, rankedBy: TEAM_MODES.has(mode) ? 'teams' : 'players',
    // Ranking oculto ao público até o administrador mostrar; manual = perguntas escolhidas a dedo (game.custom).
    rankingVisible: false, manual: false,
    teams: [], players: [], custom: [], used: [], cycles: {}, pair: [], drawn: [],
    // Todos por um: vez de cada equipe e rodízio de quem responde dentro dela.
    turn: 0, captains: {},
    // Arena: etapas, etapa atual, rodadas jogadas na etapa e resultado de cada etapa encerrada.
    stages: mode === 'arena' ? [] : undefined, stage: 0, stageRound: 0, stageStart: {}, stageResults: [],
  };
}

// Etapa atual da Arena (ou null fora da Arena).
export function stageOf(game) {
  return game.mode === 'arena' ? game.stages?.[game.stage] ?? null : null;
}

// Regras em vigor agora: na Arena, as do modo da etapa atual; nos outros, o próprio modo.
export function playMode(game) {
  return stageOf(game)?.mode ?? game.mode;
}

function deckFor(game) {
  const stage = stageOf(game);
  return stage ? stage.deck : game.deck;
}

function player(name, team = '', photo = '', cadastro = '') {
  const person = { id: crypto.randomUUID(), token: crypto.randomUUID(), name, team, photo, score: 0, claimed: false };
  if (cadastro) person.cadastro = cadastro;
  return person;
}

export function adoptTeams(game, source) {
  requireRule(game.phase === 'setup', 'Os jogadores são importados na preparação.');
  requireRule(game.mode !== 'easy', 'No modo Cada um por si, os jogadores entram pelo QR Code.');
  requireRule(source.players.length, 'A partida selecionada não tem jogadores.');
  // Traz todos os jogadores (com nome e foto) e, quando houver, as equipes de cada um.
  // Partidas sem equipes (Cada um por si ou Live individual) também podem ser reaproveitadas.
  const mapping = new Map(source.teams.map(team => [team.id, crypto.randomUUID()]));
  game.teams = source.teams.map(team => ({ id: mapping.get(team.id), name: team.name }));
  game.players = source.players.map(person => player(person.name, mapping.get(person.team) || '', person.photo));
  if (game.mode === 'live' || game.mode === 'custom') {
    game.rankedBy = game.players.length && game.players.every(person => person.team) ? 'teams' : 'players';
  }
  requireRule(game.mode !== 'live' || game.players.length <= 20, 'O Live aceita até 20 jogadores.');
  requireRule(game.mode !== 'live' || game.teams.every(team => teamSize(game, team.id) <= TEAM_LIMIT),
    'No Live, cada equipe aceita até ' + TEAM_LIMIT + ' jogadores.');
  game.pair = [];
  game.drawn = [];
  game.cycles = {};
  game.captains = {};
}

export function phaseAt(game, now) {
  if (game.phase !== 'open') return game.phase;
  const { round } = game;
  return now >= round.deadline || round.eligible.every(id => Object.hasOwn(round.answers, id)) ? 'closed' : 'open';
}

// Perguntas do banco que a partida usa agora: o deck da etapa (Arena), o deck da partida ou todos.
export function deckPool(game, bank) {
  const deck = deckFor(game);
  return deck ? bank.filter(question => question.deck === deck) : bank;
}

// Seleção manual de perguntas: modo Customizado sempre usa a lista da partida; nos demais, quando "manual" está ligado.
// Duração da animação do sorteio de decks no telão (roleta). Só há animação quando há sorteio de deck;
// a pergunta comum (sorteada no deck da partida, escolhida ou em ordem) aparece na hora, como sempre.
export const DRAW_DECK_MS = 5200;

export const usesSelection = game => game.mode === 'custom' || game.manual === true;

// Quantidade de perguntas que a partida deve ter na seleção (Arena: soma das rodadas das etapas).
export function plannedCount(game) {
  if (!usesSelection(game)) return null;
  return game.mode === 'arena' ? (game.stages || []).reduce((sum, stage) => sum + stage.rounds, 0) : game.count;
}

function validDuration(value) {
  requireRule(Number.isInteger(value) && value >= 1 && value <= 300, 'Escolha um tempo de 1 a 300 segundos.', 400);
  return value;
}

// Arena: lista de etapas em ordem. Cada etapa tem modo, deck (vazio = todos) e quantidade de rodadas.
function validStages(list) {
  requireRule(Array.isArray(list) && list.length >= 1 && list.length <= 8, 'A Arena precisa de 1 a 8 etapas.', 400);
  return list.map((item, index) => {
    const mode = item?.mode;
    const rounds = item?.rounds;
    requireRule(STAGE_MODES.includes(mode), 'Escolha o modo da etapa ' + (index + 1) + '.', 400);
    requireRule(Number.isInteger(rounds) && rounds >= 1 && rounds <= 50, 'Escolha de 1 a 50 rodadas na etapa ' + (index + 1) + '.', 400);
    return { mode, deck: textValue(item.deck, 64), rounds };
  });
}

// Equipes que têm jogadores, na ordem cadastrada (usadas no rodízio do Todos por um).
function activeTeams(game) {
  return game.teams.filter(team => game.players.some(person => person.team === team.id));
}

// Todos por um: equipe da vez e quem responde por ela (rodízio entre os integrantes).
function turnOf(game) {
  const teams = activeTeams(game);
  if (!teams.length) return null;
  const team = teams[game.turn % teams.length];
  const members = game.players.filter(person => person.team === team.id);
  const person = members[(game.captains[team.id] || 0) % members.length];
  return { team: team.id, player: person.id };
}

function teamTotals(game) {
  return Object.fromEntries(game.teams.map(team => [team.id,
    game.players.filter(person => person.team === team.id).reduce((sum, person) => sum + person.score, 0)]));
}

// Arena: guarda o resultado da etapa (pontos de cada equipe nela e quem venceu) uma única vez.
function closeStage(game) {
  const stage = stageOf(game);
  if (!stage || game.stageResults.some(result => result.index === game.stage)) return;
  const totals = teamTotals(game);
  const points = Object.fromEntries(Object.entries(totals).map(([id, total]) => [id, total - (game.stageStart[id] || 0)]));
  const best = Math.max(0, ...Object.values(points));
  const winners = best > 0 ? Object.keys(points).filter(id => points[id] === best) : [];
  game.stageResults.push({ index: game.stage, mode: stage.mode, rounds: game.stageRound, points, winners });
}

function operateSetup(game, action, body, bank = [], randomInt = () => 0) {
  requireRule(game.phase === 'setup', 'Altere a configuração antes de iniciar.');
  if (action === 'configure') {
    game.title = textValue(body.title) || game.title;
    if (game.mode !== 'custom' && game.mode !== 'arena' && body.deck !== undefined) game.deck = textValue(body.deck, 64);
    if (game.mode === 'live' || game.mode === 'custom') {
      game.rankedBy = body.rankedBy === 'teams' ? 'teams' : 'players';
    }
    // Tempo por pergunta ajustável em todos os modos (padrão 20 s). Internet ruim pede 25 a 30 s.
    if (body.duration !== undefined) game.duration = validDuration(body.duration);
    if (body.manual !== undefined && game.mode !== 'custom') {
      requireRule(typeof body.manual === 'boolean', 'Valor inválido.', 400);
      game.manual = body.manual;
    }
    // Quantidade de perguntas: no Customizado e sempre que a seleção manual estiver ligada (Arena soma as rodadas).
    if (game.mode === 'custom' || (usesSelection(game) && game.mode !== 'arena' && body.count !== undefined)) {
      requireRule(Number.isInteger(body.count) && body.count >= 1 && body.count <= 200, 'Escolha entre 1 e 200 perguntas.', 400);
      game.count = body.count;
    }
    if (game.mode === 'arena' && body.stages !== undefined) game.stages = validStages(body.stages);
  }
  if (action === 'addTeam') {
    const name = textValue(body.name, 48);
    requireRule(name && game.teams.length < 50, 'Informe o nome da equipe. O limite é de 50 equipes.', 400);
    requireRule(!game.teams.some(team => team.name.toLowerCase() === name.toLowerCase()), 'Já existe uma equipe com esse nome.');
    game.teams.push({ id: crypto.randomUUID(), name });
  }
  if (action === 'renameTeam') {
    const team = game.teams.find(team => team.id === body.id);
    const name = textValue(body.name, 48);
    requireRule(team, 'Equipe não encontrada.', 404);
    requireRule(name, 'Informe o nome da equipe.', 400);
    requireRule(!game.teams.some(other => other.id !== team.id && other.name.toLowerCase() === name.toLowerCase()), 'Já existe uma equipe com esse nome.');
    team.name = name;
  }
  if (action === 'removeTeam') {
    requireRule(game.teams.some(team => team.id === body.id), 'Equipe não encontrada.', 404);
    game.teams = game.teams.filter(team => team.id !== body.id);
    for (const person of game.players) if (person.team === body.id) person.team = '';
    delete game.cycles[body.id];
  }
  if (action === 'addPlayer' || action === 'editPlayer') {
    const name = textValue(body.name);
    requireRule(game.mode !== 'easy', 'No modo Cada um por si, os jogadores entram pelo QR Code.');
    requireRule(name, 'Informe o nome do jogador.', 400);
    requireRule(!body.team || game.teams.some(team => team.id === body.team), 'Selecione uma equipe válida.', 400);
    requireRule(game.mode !== 'live' || !body.team || teamSize(game, body.team, body.id) < TEAM_LIMIT,
      'No Live, cada equipe aceita até ' + TEAM_LIMIT + ' jogadores.');
    if (action === 'editPlayer') {
      const person = game.players.find(person => person.id === body.id);
      requireRule(person, 'Jogador não encontrado.', 404);
      person.name = name;
      person.team = body.team || '';
      if (body.photoId !== undefined) person.photo = body.photoId;
    } else {
      requireRule(game.players.length < (game.mode === 'live' ? 20 : 200), 'Limite de jogadores atingido.');
      game.players.push(player(name, body.team, body.photoId, body.cadastro));
    }
  }
  if (action === 'addRegistered') {
    // Jogadores do cadastro central: nome e foto vêm de lá, a equipe é escolhida nesta partida.
    requireRule(game.mode !== 'easy', 'No modo Cada um por si, os jogadores entram pelo QR Code.');
    requireRule(!body.team || game.teams.some(team => team.id === body.team), 'Selecione uma equipe válida.', 400);
    const people = Array.isArray(body.people) ? body.people : [];
    requireRule(people.length, 'Selecione pelo menos um jogador do cadastro.', 400);
    const present = new Set(game.players.map(person => nameKey(person.name)));
    const fresh = people.filter(person => !present.has(nameKey(person.name)));
    requireRule(fresh.length, 'Esses jogadores já estão na partida.');
    requireRule(game.players.length + fresh.length <= (game.mode === 'live' ? 20 : 200), 'Limite de jogadores atingido.');
    requireRule(game.mode !== 'live' || !body.team || teamSize(game, body.team) + fresh.length <= TEAM_LIMIT,
      'No Live, cada equipe aceita até ' + TEAM_LIMIT + ' jogadores.');
    for (const person of fresh) game.players.push(player(person.name, body.team || '', person.photo || '', person.id));
  }
  if (action === 'removePlayer') game.players = game.players.filter(person => person.id !== body.id);
  if (action === 'addCustom') {
    requireRule(usesSelection(game) && game.custom.length < 200, 'Use o banco de perguntas ou revise o limite.');
    game.custom.push(makeQuestion(body));
  }
  if (action === 'removeCustom') game.custom = game.custom.filter(question => question.id !== body.id);
  if (action === 'setSelection') {
    // Perguntas escolhidas pelo administrador, na ordem exata. Cada id é de uma pergunta já na partida
    // (digitada à mão) ou do banco; os dados são copiados, então o banco nunca é alterado.
    requireRule(usesSelection(game), 'Ligue a escolha manual de perguntas antes de montar a lista.');
    const ids = Array.isArray(body.ids) ? body.ids.map(String) : [];
    requireRule(new Set(ids).size === ids.length, 'Há perguntas repetidas na seleção.', 400);
    requireRule(ids.length <= 200, 'A seleção aceita no máximo 200 perguntas.', 400);
    const limit = plannedCount(game);
    requireRule(!limit || ids.length <= limit, 'A partida tem ' + limit + ' pergunta' + (limit === 1 ? '' : 's') + '. Remova uma antes de escolher outra.');
    const current = new Map(game.custom.flatMap(question => [[question.id, question], ...(question.source ? [[question.source, question]] : [])]));
    const picked = ids.map(id => {
      const kept = current.get(id);
      if (kept) return kept;
      const found = bank.find(question => question.id === id);
      requireRule(found, 'Uma das perguntas escolhidas não existe mais no banco.', 404);
      return { id: crypto.randomUUID(), source: found.id, prompt: found.prompt, options: [...found.options], correct: found.correct };
    });
    requireRule(new Set(picked.map(question => question.source || question.id)).size === picked.length, 'Há perguntas repetidas na seleção.', 400);
    game.custom = picked;
  }
  if (action === 'importDeck') {
    // Customizado: copia perguntas de um deck do banco para a partida, em ordem aleatória.
    requireRule(usesSelection(game), 'A importação de deck é da seleção manual de perguntas.');
    const deck = textValue(body.deck, 64);
    const room = 200 - game.custom.length;
    requireRule(room > 0, 'A partida já tem 200 perguntas.');
    const taken = new Set(game.custom.map(question => question.source));
    const pool = bank.filter(question => (!deck || question.deck === deck) && !taken.has(question.id));
    requireRule(pool.length, 'Esse deck não tem perguntas novas para importar.');
    const wanted = Math.min(room, pool.length, Number.isInteger(body.count) && body.count > 0 ? body.count : pool.length);
    for (let index = 0; index < wanted; index++) {
      const [picked] = pool.splice(randomInt(pool.length), 1);
      game.custom.push({ id: crypto.randomUUID(), source: picked.id, prompt: picked.prompt, options: [...picked.options], correct: picked.correct });
    }
  }
}

const setupActions = ['configure', 'setSelection', 'importDeck', 'addRegistered', 'addTeam', 'renameTeam', 'removeTeam', 'addPlayer', 'editPlayer', 'removePlayer', 'addCustom', 'removeCustom'];

export function control(game, body, bank, now, randomInt) {
  const { action } = body;
  if (action === 'setDeck') {
    // Troca o deck de onde saem as próximas perguntas, a qualquer momento (na Arena, o deck da etapa atual).
    requireRule(!usesSelection(game), 'Com a escolha manual de perguntas o deck não é usado. Para trazer uma pergunta de outro deck, escolha-a ao liberar.');
    const deck = textValue(body.deck, 64);
    requireRule(!deck || bank.some(question => question.deck === deck), 'Esse deck não tem perguntas.', 404);
    const current = stageOf(game);
    if (current) current.deck = deck;
    else game.deck = deck;
    game.shuffleDecks = [];
    return;
  }
  if (action === 'setDeckShuffle') {
    // Sorteio de decks: a cada pergunta, sorteia um dos decks escolhidos (todos com a mesma chance) e uma pergunta dele.
    requireRule(!usesSelection(game), 'Com a escolha manual de perguntas não há sorteio de decks.');
    const decks = Array.isArray(body.decks) ? [...new Set(body.decks.map(String))] : [];
    requireRule(decks.length === 0 || decks.length >= 2, 'Escolha pelo menos 2 decks para sortear entre eles.', 400);
    requireRule(decks.length <= 30, 'Escolha no máximo 30 decks.', 400);
    for (const id of decks) requireRule(bank.some(question => question.deck === id), 'Um dos decks escolhidos não tem perguntas.', 404);
    game.shuffleDecks = decks;
    return;
  }
  if (action === 'drawAnimation') {
    requireRule(typeof body.enabled === 'boolean', 'Informe se a animação fica ligada.', 400);
    game.drawAnimation = body.enabled;
    return;
  }
  if (action === 'ranking') {
    // Mostrar ou ocultar o ranking ao público: vale em qualquer fase e não mexe em nenhum ponto.
    requireRule(typeof body.visible === 'boolean', 'Informe se o ranking fica visível.', 400);
    game.rankingVisible = body.visible;
    return;
  }
  if (setupActions.includes(action)) {
    operateSetup(game, action, body, bank, randomInt);
    return;
  }
  const phase = phaseAt(game, now);
  const mode = playMode(game);
  if (action === 'start') {
    requireRule(phase === 'setup', 'Esta partida já foi iniciada.');
    requireRule(game.mode === 'easy' || game.players.length > 0, 'Cadastre os jogadores antes de iniciar.');
    if (game.rankedBy === 'teams') {
      requireRule(game.teams.length >= 2 && game.players.every(person => person.team), 'Organize os jogadores em pelo menos duas equipes.');
      requireRule(new Set(game.players.map(person => person.team)).size >= 2, 'Preencha pelo menos duas equipes.');
    }
    if (game.mode === 'arena') {
      requireRule(game.stages?.length, 'Monte as etapas da Arena antes de iniciar.');
      if (!game.manual) game.stages.forEach((stage, index) => {
        const pool = stage.deck ? bank.filter(question => question.deck === stage.deck) : bank;
        requireRule(pool.length, 'O deck da etapa ' + (index + 1) + ' não tem perguntas.');
      });
      game.stage = 0;
      game.stageRound = 0;
      game.stageStart = teamTotals(game);
    }
    if (usesSelection(game)) {
      // Escolha manual: a quantidade selecionada precisa ser exatamente a configurada (validado aqui, no servidor).
      const planned = plannedCount(game);
      requireRule(planned >= 1, 'Configure a quantidade de perguntas da partida.');
      const missing = planned - game.custom.length;
      requireRule(missing <= 0, 'Faltam ' + missing + ' pergunta' + (missing === 1 ? '' : 's') + ' para completar a seleção (' + game.custom.length + ' de ' + planned + ').');
      requireRule(missing >= 0, 'Há ' + -missing + ' pergunta' + (missing === -1 ? '' : 's') + ' a mais que o configurado (' + game.custom.length + ' de ' + planned + '). Remova da seleção.');
      // Perguntas que saíram do banco desde que foram escolhidas: o administrador decide o que fazer antes de começar.
      const gone = game.custom.filter(question => question.source && !bank.some(item => item.id === question.source));
      requireRule(!gone.length, 'Estas perguntas foram removidas do banco: ' + gone.map(question => '"' + question.prompt.slice(0, 40) + '"').join(', ') + '. Troque-as na seleção.');
    } else if (game.mode !== 'arena') {
      requireRule(deckPool(game, bank).length, game.deck ? 'O deck escolhido não tem perguntas.' : 'Cadastre pelo menos uma pergunta no banco.');
    }
    game.phase = 'intro';
    return;
  }
  requireRule(phase !== 'setup' && (phase !== 'final' || ['neutral', 'restore'].includes(action)), 'Este comando está indisponível.');
  const stage = stageOf(game);
  switch (action) {
    case 'draw': {
      requireRule(mode === 'duel' && ['intro', 'ready'].includes(phase), 'Prepare o próximo duelo antes do sorteio.');
      requireRule(!stage || game.stageRound < stage.rounds, 'Esta etapa terminou. Avance para a próxima etapa.');
      const pair = [body.teamA, body.teamB];
      requireRule(pair[0] && pair[1] && pair[0] !== pair[1], 'Escolha duas equipes diferentes.');
      game.drawn = pair.map(id => {
        const group = game.players.filter(person => person.team === id);
        requireRule(group.length, 'As duas equipes precisam ter jogadores.');
        let cycle = game.cycles[id] || [];
        let pool = group.filter(person => !cycle.includes(person.id));
        if (!pool.length) {
          cycle = [];
          pool = group;
        }
        const chosen = pool[randomInt(pool.length)];
        game.cycles[id] = [...cycle, chosen.id];
        return chosen.id;
      });
      game.pair = pair;
      game.phase = 'draw';
      game.drawAt = now;
      game.neutral = false;
      return;
    }
    case 'release': {
      requireRule((mode === 'duel' ? ['draw'] : ['intro', 'ready']).includes(phase), 'Prepare a rodada antes de liberar a pergunta.');
      requireRule(!stage || game.stageRound < stage.rounds, 'Esta etapa terminou. Avance para a próxima etapa.');
      // Quem responde: X1, os dois sorteados; Todos por um, um integrante da equipe da vez; demais, todos.
      const turn = mode === 'squad' ? turnOf(game) : null;
      requireRule(mode !== 'squad' || turn, 'Cadastre jogadores nas equipes.');
      const eligible = mode === 'duel' ? game.drawn : turn ? [turn.player] : game.players.map(person => person.id);
      requireRule(eligible.length, 'Aguarde a entrada de pelo menos um jogador.');
      const planned = usesSelection(game);
      // A pergunta vem de (1) uma escolha direta do administrador, de qualquer deck; (2) um sorteio entre decks,
      // pedido agora ou ligado na partida; (3) a próxima da lista escolhida; ou (4) o sorteio no deck da partida.
      let question;
      let extra = false;
      let drawKind = '';
      let drawDecks = [];
      if (body.question) {
        const chosen = bank.find(item => item.id === body.question) || game.custom.find(item => item.id === body.question);
        requireRule(chosen, 'Pergunta não encontrada. Atualize a lista e escolha de novo.', 404);
        requireRule(!game.used.includes(chosen.id), 'Esta pergunta já foi usada nesta partida.');
        question = chosen;
        // Na escolha manual, uma pergunta que não está na lista entra como extra: não gasta nenhuma das planejadas.
        extra = planned && !game.custom.some(item => item.id === chosen.id);
      } else {
        const oneShot = Array.isArray(body.decks) && body.decks.length ? [...new Set(body.decks.map(String))] : null;
        const decks = oneShot || (!planned && game.shuffleDecks?.length ? game.shuffleDecks : null);
        if (decks) {
          for (const id of decks) requireRule(bank.some(item => item.id && item.deck === id), 'Um dos decks sorteados não tem perguntas.', 404);
          let pools = decks.map(id => bank.filter(item => item.deck === id && !game.used.includes(item.id))).filter(list => list.length);
          if (!pools.length) {
            // Todas as perguntas desses decks já saíram: recomeça a contagem deles.
            const gone = new Set(bank.filter(item => decks.includes(item.deck)).map(item => item.id));
            game.used = game.used.filter(id => !gone.has(id));
            pools = decks.map(id => bank.filter(item => item.deck === id)).filter(list => list.length);
          }
          const pool = pools[randomInt(pools.length)];
          question = pool[randomInt(pool.length)];
          extra = planned;
          drawKind = 'deck';
          drawDecks = decks;
        } else if (planned) {
          requireRule(game.roundNumber - (game.bonus || 0) < game.custom.length, 'Todas as perguntas configuradas já foram exibidas.');
          // Seleção manual: sempre a próxima da ordem definida pelo administrador (nada é sorteado nem trocado).
          question = game.custom.find(item => !game.used.includes(item.id));
          requireRule(question, 'Todas as perguntas configuradas já foram exibidas.');
        } else {
          const source = deckPool(game, bank);
          let available = source.filter(item => !game.used.includes(item.id));
          if (!available.length) {
            game.used = [];
            available = source;
          }
          requireRule(available.length, 'As perguntas acabaram. Cadastre novas perguntas no banco ou encerre a partida.');
          question = available[randomInt(available.length)];
        }
      }
      game.used.push(question.id);
      game.roundNumber++;
      if (extra) game.bonus = (game.bonus || 0) + 1;
      else if (stage) game.stageRound++;
      if (turn) game.captains[turn.team] = (game.captains[turn.team] || 0) + 1;
      // Sorteio com animação no telão (deck ou pergunta): a pergunta só começa a valer quando a animação termina,
      // então ninguém perde tempo de resposta e os aparelhos só mostram a pergunta depois dela.
      const names = body.deckNames && typeof body.deckNames === 'object' ? body.deckNames : {};
      const label = id => String(names[id] || id || '').slice(0, 80);
      const draw = drawKind === 'deck' && game.drawAnimation !== false ? {
        kind: 'deck', ms: DRAW_DECK_MS, at: now, candidates: drawDecks.map(label), chosen: label(question.deck || ''),
      } : null;
      const start = now + (draw ? draw.ms : 0);
      game.round = {
        id: crypto.randomUUID(), question, start, deadline: start + game.duration * 1000, limit: game.duration * 1000,
        eligible: [...eligible], answers: {}, mode, turnTeam: turn?.team, ...(draw ? { draw } : {}),
      };
      game.phase = 'open';
      game.neutral = false;
      return;
    }
    case 'close':
      // Fecha a rodada antes do prazo, por exemplo quando um jogador do Cada um por si saiu sem responder.
      requireRule(phase === 'open', 'Não há respostas abertas para fechar.');
      game.round.deadline = Math.max(game.round.start, now);
      return;
    case 'reveal': {
      requireRule(phase === 'closed', 'Aguarde as respostas ou o fim do tempo.');
      const { round } = game;
      // Os pontos de uma rodada entram uma única vez, mesmo com pedidos repetidos ou reconexões.
      requireRule(!round.gains, 'O resultado desta rodada já foi liberado.');
      const correct = Object.entries(round.answers)
        .filter(([, answer]) => answer.choice === round.question.correct);
      const roundMode = round.mode || mode;
      const gains = {};
      if (roundMode === 'duel') {
        correct.sort((a, b) => a[1].elapsed - b[1].elapsed);
        const tie = correct.length === 2 && correct[0][1].elapsed === correct[1][1].elapsed;
        round.outcome = correct.length === 0 ? { type: 'none' }
          : tie ? { type: 'tie', elapsed: correct[0][1].elapsed }
          : { type: 'winner', player: correct[0][0], elapsed: correct[0][1].elapsed };
        // X1: quem acerta sozinho leva 10; se os dois acertam, o mais rápido leva 10 e o outro 5;
        // empate exato no tempo (mesmo décimo de segundo): 10 para os dois; ninguém acertou: 0.
        if (round.outcome.type === 'tie') for (const [id] of correct) gains[id] = 10;
        else if (round.outcome.type === 'winner') {
          gains[correct[0][0]] = 10;
          if (correct.length === 2) gains[correct[1][0]] = 5;
        }      } else if (roundMode === 'easy') {
        // Cada um por si: o acerto vale os segundos inteiros que restavam no cronômetro de cada um,
        // arredondados como o cronômetro mostra (para cima). Errada, em branco ou fora do prazo: zero.
        const limit = round.limit ?? game.duration * 1000;
        for (const [id, answer] of correct) gains[id] = Math.max(0, Math.ceil((limit - answer.elapsed) / 1000));
      } else {
        // Live, Customizado e Todos por um: 10 pontos por acerto.
        for (const [id] of correct) gains[id] = 10;
      }
      round.gains = gains;
      for (const person of game.players) if (gains[person.id]) person.score += gains[person.id];
      game.phase = 'revealed';
      game.neutral = false;
      return;
    }
    case 'next':
      requireRule(phase === 'revealed', 'Libere o resultado para preparar a próxima rodada.');
      requireRule(!usesSelection(game) || game.roundNumber - (game.bonus || 0) < game.custom.length, 'Todas as perguntas configuradas já foram exibidas.');
      requireRule(!stage || game.stageRound < stage.rounds,
        game.stage + 1 < (game.stages?.length || 0) ? 'Esta etapa terminou. Avance para a próxima etapa.' : 'Esta foi a última rodada da Arena. Encerre a partida.');
      if (mode === 'squad') game.turn++;
      game.phase = 'ready';
      game.drawn = [];
      game.round = null;
      return;
    case 'nextStage':
      // Arena: fecha a etapa atual (guarda o resultado) e abre a próxima com a apresentação no telão.
      requireRule(game.mode === 'arena', 'As etapas são do modo Arena.');
      requireRule(['intro', 'ready', 'revealed'].includes(phase), 'Termine a rodada antes de mudar de etapa.');
      requireRule(game.stage + 1 < game.stages.length, 'Esta é a última etapa. Encerre a partida.');
      closeStage(game);
      game.stage++;
      game.stageRound = 0;
      game.stageStart = teamTotals(game);
      game.turn = 0;
      game.drawn = [];
      game.pair = [];
      game.round = null;
      game.phase = 'intro';
      game.neutral = false;
      return;
    case 'setDuration':
      // Durante a partida: muda o tempo a partir da próxima pergunta (não altera a que está aberta).
      requireRule(phase !== 'open', 'Mude o tempo entre as perguntas, não com uma pergunta aberta.');
      game.duration = validDuration(body.duration);
      return;
    case 'neutral':
      // Horário da tela neutra: o LED toca o vídeo de abertura só se acabou de ser pedida
      // (ao recarregar a página depois, mostra direto a logo parada).
      if (!game.neutral) game.neutralAt = now;
      game.neutral = true;
      return;
    case 'restore':
      game.neutral = false;
      return;
    case 'end':
      if (game.mode === 'arena' && game.stageRound > 0) closeStage(game);
      game.round = null;
      game.phase = 'final';
      game.neutral = false;
      return;
    default:
      throw new RuleError('Comando desconhecido.', 400);
  }
}

// Índice token -> posição do jogador, para achar quem está enviando sem varrer a lista (milhares de jogadores).
// Fica fora do estado da partida (que é gravado como JSON) e é refeito sozinho quando a lista muda.
const tokenIndex = new WeakMap();

export function playerByToken(game, token) {
  const { players } = game;
  let entry = tokenIndex.get(players);
  if (!entry || entry.count > players.length) entry = reindex(players, 0);
  else if (entry.count < players.length) { for (let i = entry.count; i < players.length; i++) entry.map.set(players[i].token, i); entry.count = players.length; }
  const at = entry.map.get(token);
  if (at === undefined) return undefined;
  if (players[at]?.token === token) return players[at];
  // Lista alterada por dentro (remoção, troca de token): refaz uma vez e confere de novo.
  return players[reindex(players).map.get(token)];
}

function reindex(players) {
  const entry = { count: players.length, map: new Map(players.map((person, index) => [person.token, index])) };
  tokenIndex.set(players, entry);
  return entry;
}

export function joinEasy(game, input) {
  const name = textValue(input.name);
  requireRule(game.mode === 'easy' && game.phase !== 'final', 'A entrada por nome está indisponível.');
  requireRule(name, 'Informe seu nome.', 400);
  requireRule(game.players.length < PLAYER_LIMIT, 'A partida atingiu o limite de ' + PLAYER_LIMIT + ' jogadores.');
  const entrant = player(name);
  entrant.claimed = true;
  game.players.push(entrant);
  return entrant.token;
}

export function claimPlayer(game, id) {
  requireRule(game.mode !== 'easy' && game.phase !== 'final', 'A seleção de jogadores está indisponível.');
  const person = game.players.find(person => person.id === id);
  requireRule(person, 'Jogador não encontrado.', 404);
  requireRule(!person.claimed, 'Este perfil já está em uso. Fale com o administrador se precisar recuperar o acesso.');
  person.claimed = true;
  return person.token;
}

export function resetPlayer(game, id) {
  const person = game.players.find(person => person.id === id);
  requireRule(person && game.mode !== 'easy' && game.phase !== 'final', 'Acesso indisponível para este perfil.');
  person.token = crypto.randomUUID();
  tokenIndex.delete(game.players);
  person.claimed = false;
}

export function answer(game, token, body, now) {
  const person = playerByToken(game, token);
  requireRule(person, 'Seu acesso de jogador é inválido.', 403);
  const round = game.round;
  requireRule(round && round.id === body.round && round.eligible.includes(person.id), 'A pergunta não está disponível para você.');
  const existing = round.answers[person.id];
  if (existing) {
    requireRule(existing.choice === body.choice, 'Você já respondeu.');
    return;
  }
  requireRule(now >= round.start, 'A pergunta está sendo sorteada. Aguarde um instante.');
  requireRule(phaseAt(game, now) === 'open', 'O tempo para responder acabou.');
  requireRule(Number.isInteger(body.choice) && body.choice >= 0 && body.choice < round.question.options.length, 'Escolha uma alternativa válida.', 400);
  // Tempos registrados em décimos de segundo: dois acertos no mesmo décimo empatam no X1.
  const elapsed = Math.round(Math.max(0, now - round.start) / TIME_STEP) * TIME_STEP;
  round.answers[person.id] = { choice: body.choice, elapsed };
}

function visiblePlayer(person) {
  const { token, ...visible } = person;
  return visible;
}

// Quem recebe a lista completa (administrador) e quantos aparecem para o público.
// Com milhares de jogadores, mandar o ranking inteiro a cada celular não cabe: o público vê o topo
// e cada jogador vê a própria posição (me.rank).
export const RANKING_PUBLIC_LIMIT = 50;
export const PLAYER_LIMIT = 20000;

const better = (a, b) => b.score - a.score || a.name.localeCompare(b.name, 'pt-BR');

// Os `limit` primeiros da ordem de `better`, sem ordenar a lista toda (O(n log limit)).
function topOf(items, limit) {
  if (items.length <= limit * 4) return items.sort(better).slice(0, limit);
  const top = [];
  for (const item of items) {
    if (top.length === limit && better(item, top[limit - 1]) >= 0) continue;
    let at = top.length;
    while (at > 0 && better(item, top[at - 1]) < 0) at--;
    top.splice(at, 0, item);
    if (top.length > limit) top.pop();
  }
  return top;
}

export function ranking(game, limit = Infinity) {
  const items = game.rankedBy === 'players' ? game.players.map(visiblePlayer)
    : game.teams.map(team => ({ ...team, score: game.players.filter(person => person.team === team.id).reduce((sum, person) => sum + person.score, 0) }));
  const sorted = Number.isFinite(limit) ? topOf(items, limit) : items.sort(better);
  let rank = 0;
  return sorted.map((item, index) => {
    if (index === 0 || item.score !== sorted[index - 1].score) rank = index + 1;
    return { ...item, rank };
  });
}

// Posição de um jogador no ranking individual: 1 + quantos têm mais pontos (empatados dividem a posição).
export function rankOf(game, person) {
  let ahead = 0;
  for (const other of game.players) if (other.score > person.score) ahead++;
  return ahead + 1;
}


// Visão do jogador compartilhada (Cada um por si com muitos jogadores): a parte igual para todos é montada uma
// vez e reaproveitada; cada jogador só recebe de volta os seus campos (me, minha resposta, meus pontos).
// Só vale quando todos os jogadores são elegíveis, como no Cada um por si.
export function sharedPlayerView(game, now) {
  const first = game.round?.eligible.length ? game.players.find(person => person.id === game.round.eligible[0]) : game.players[0];
  if (!first || game.mode !== 'easy') return null;
  const base = snapshot(game, 'player', first.token, now);
  base.me = null;
  if (base.round) { base.round = { ...base.round }; delete base.round.myAnswer; delete base.round.gains; }
  // Posição de cada pontuação: 1 + quantos jogadores têm mais pontos (empatados dividem a posição).
  let ranks = null;
  if (base.ranking.length && base.rankedBy === 'players') {
    const counts = new Map();
    for (const person of game.players) counts.set(person.score, (counts.get(person.score) || 0) + 1);
    ranks = new Map();
    let ahead = 0;
    for (const score of [...counts.keys()].sort((a, b) => b - a)) { ranks.set(score, ahead + 1); ahead += counts.get(score); }
  }
  return { base, ranks, eligible: game.round ? new Set(game.round.eligible) : null };
}

export function personalView(game, shared, person, now) {
  const view = { ...shared.base, serverTime: now };
  const { token, ...me } = person;
  if (shared.base.rankingVisible === false) delete me.score;
  else if (shared.ranks) me.rank = shared.ranks.get(person.score);
  view.me = me;
  // Quem entrou depois do sorteio da pergunta não participa dela.
  if (view.round && !shared.eligible.has(person.id)) delete view.round;
  if (view.round) {
    view.round = { ...view.round, myAnswer: game.round?.answers?.[person.id] ?? null };
    if (view.phase === 'revealed') view.round.gains = { [person.id]: game.round.gains?.[person.id] || 0 };
  }
  return view;
}

export function snapshot(game, role, token, now) {
  const phase = phaseAt(game, now);
  const { id, title, teams, drawn, drawAt, round, roundNumber, rankedBy } = game;
  // mode = regras em vigor agora (na Arena, as da etapa); baseMode = modo escolhido na criação.
  const mode = playMode(game);
  const me = role === 'player' ? playerByToken(game, token) : null;
  const admin = role === 'admin';
  // public: a mesma visão para todos os jogadores, sem nada pessoal (pode ficar em cache na CDN).
  const open = role === 'public';
  const showResult = phase === 'revealed';
  const scene = game.neutral ? 'neutral' : ({ setup: 'neutral', intro: 'intro', draw: 'draw', open: 'question',
    closed: 'question', revealed: 'result', ready: 'standby', final: 'final' })[phase];
  // Partidas grandes (acima do antigo limite de 200): o telão e os celulares não recebem listas de todos os jogadores.
  const huge = game.mode === 'easy' && !admin && game.players.length > 200;
  const showRoster = !huge && (admin || role === 'led' || ((open || (role === 'player' && !me)) && game.mode !== 'easy'));
  const roster = (showRoster ? game.players : game.players.filter(person => drawn.includes(person.id))).map(visiblePlayer);
  // Partidas antigas (sem o campo) continuam mostrando o ranking; as novas começam ocultas.
  const rankingVisible = game.rankingVisible !== false;
  // Oculto: o servidor nem envia pontos acumulados, classificação, destaque ou vencedor ao público.
  // Só o administrador recebe tudo (ocultar na tela, só com CSS, não bastaria: o navegador veria os dados).
  const concealed = !admin && !rankingVisible;
  const view = {
    id, title, mode, baseMode: game.mode, roundNumber, phase, scene, teams, rankedBy, roster, drawn, drawAt, rankingVisible,
    // Na visão pública (em cache por até 1 s) o horário não serve para acertar o relógio do aparelho.
    me: me ? visiblePlayer(me) : null, ...(open ? { generatedAt: now } : { serverTime: now }),
    ranking: !concealed && (showResult || phase === 'final') ? ranking(game, admin ? Infinity : RANKING_PUBLIC_LIMIT) : [],
  };
  if (view.me && view.ranking.length && rankedBy === 'players') view.me.rank = rankOf(game, me);
  if (view.ranking.length && rankedBy === 'players' && game.players.length > RANKING_PUBLIC_LIMIT) view.rankingTotal = game.players.length;
  if (concealed) {
    for (const person of view.roster) delete person.score;
    if (view.me) delete view.me.score;
  }
  // Todos por um: equipe da vez e quem responde (na rodada aberta ou a próxima, entre rodadas).
  if (mode === 'squad') {
    const upcoming = round ? { team: round.turnTeam, player: round.eligible[0] } : turnOf(game);
    if (upcoming) view.turn = upcoming;
  }
  if (game.mode === 'arena') {
    view.arena = {
      stage: game.stage, total: game.stages.length, round: game.stageRound,
      stages: game.stages,
      results: concealed ? game.stageResults.map(({ index, mode, rounds }) => ({ index, mode, rounds, winners: [], points: {} })) : game.stageResults,
    };
  }
  // Destaque individual no final dos modos por equipe.
  if (!concealed && phase === 'final' && rankedBy === 'teams' && game.players.length) {
    const best = [...game.players].sort((a, b) => b.score - a.score)[0];
    if (best.score > 0) view.mvp = { id: best.id, name: best.name, team: best.team, score: best.score };
  }
  if (role === 'led' || admin) {
    view.neutralAt = game.neutralAt || 0;
  }
  const eligible = round && (role === 'led' || admin || open || (me && round.eligible.includes(me.id)));
  if (eligible) {
    const { correct } = round.question;
    // Durante o sorteio, só o admin vê a pergunta: telão e jogadores recebem o sorteio, sem o texto.
    const pending = now < round.start;
    const hide = pending && !admin;
    const { prompt, options } = hide ? { prompt: '', options: [] } : round.question;
    view.round = {
      id: round.id, start: round.start, deadline: round.deadline, prompt, options,
      ...(pending ? { pending: true } : {}), ...(round.draw ? { draw: round.draw } : {}),
      myAnswer: me ? round.answers[me.id] ?? null : null,
      // Visão pública: quem pode responder (cada aparelho confere se está na lista).
      eligible: open ? round.eligible : undefined,
      correct: showResult ? correct : null, outcome: showResult ? round.outcome : undefined,
      // Pontos ganhos por jogador nesta rodada (aparecem depois da liberação do resultado).
      gains: showResult ? (me ? { [me.id]: round.gains?.[me.id] || 0 } : huge ? {} : round.gains || {}) : undefined,
      total: round.eligible.length, answered: Object.keys(round.answers).length,
      progress: admin ? round.eligible.map(id => ({ id, elapsed: round.answers[id]?.elapsed ?? null })) : undefined,
      // Painel: quem já respondeu (sem revelar a alternativa) e, após a liberação, quem acertou.
      status: (role === 'led' && !huge) || admin ? round.eligible.map(id => ({
        id, answered: Object.hasOwn(round.answers, id),
        correct: showResult ? round.answers[id]?.choice === correct : null,
      })) : undefined,
    };
  }
  if (admin) Object.assign(view, {
    duration: game.duration, count: game.count, pair: game.pair, custom: game.custom, used: game.used, deck: game.deck || '',
    manual: usesSelection(game), planned: plannedCount(game),
    // Decks: o da partida (na Arena, o da etapa atual), o sorteio entre decks e as perguntas extras já liberadas.
    shuffleDecks: game.shuffleDecks || [], bonus: game.bonus || 0, drawAnimation: game.drawAnimation !== false,
  });
  if (admin) view.deck = deckFor(game) || '';
  return view;
}
