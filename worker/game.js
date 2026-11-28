export const MODES = {
  live: 'Live',
  custom: 'Customizado',
  easy: 'Cada um por si',
  duel: 'X1',
};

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

export function makeQuestion(input) {
  const prompt = textValue(input.prompt, 180);
  const options = Array.isArray(input.options) ? input.options.map(value => textValue(value, 95)) : [];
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
    duration: 20, count: 0, rankedBy: mode === 'duel' ? 'teams' : 'players',
    teams: [], players: [], custom: [], used: [], cycles: {}, pair: [], drawn: [],
  };
}

function player(name, team = '', photo = '') {
  return { id: crypto.randomUUID(), token: crypto.randomUUID(), name, team, photo, score: 0, claimed: false };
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
}

export function phaseAt(game, now) {
  if (game.phase !== 'open') return game.phase;
  const { round } = game;
  return now >= round.deadline || round.eligible.every(id => Object.hasOwn(round.answers, id)) ? 'closed' : 'open';
}

// Perguntas do banco que a partida usa: o deck escolhido ou todos.
export function deckPool(game, bank) {
  return game.deck ? bank.filter(question => question.deck === game.deck) : bank;
}

function validDuration(value) {
  requireRule(Number.isInteger(value) && value >= 1 && value <= 300, 'Escolha um tempo de 1 a 300 segundos.', 400);
  return value;
}

function operateSetup(game, action, body, bank = [], randomInt = () => 0) {
  requireRule(game.phase === 'setup', 'Altere a configuração antes de iniciar.');
  if (action === 'configure') {
    game.title = textValue(body.title) || game.title;
    if (game.mode !== 'custom' && body.deck !== undefined) game.deck = textValue(body.deck, 64);
    if (game.mode !== 'duel' && game.mode !== 'easy') {
      game.rankedBy = body.rankedBy === 'teams' ? 'teams' : 'players';
    }
    // Tempo por pergunta ajustável em todos os modos (padrão 20 s). Internet ruim pede 25 a 30 s.
    if (body.duration !== undefined) game.duration = validDuration(body.duration);
    if (game.mode === 'custom') {
      requireRule(Number.isInteger(body.count) && body.count >= 1 && body.count <= 200, 'Escolha entre 1 e 200 perguntas.', 400);
      game.count = body.count;
    }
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
      game.players.push(player(name, body.team, body.photoId));
    }
  }
  if (action === 'removePlayer') game.players = game.players.filter(person => person.id !== body.id);
  if (action === 'addCustom') {
    requireRule(game.mode === 'custom' && game.custom.length < 200, 'Use o banco de perguntas ou revise o limite.');
    game.custom.push(makeQuestion(body));
  }
  if (action === 'removeCustom') game.custom = game.custom.filter(question => question.id !== body.id);
  if (action === 'importDeck') {
    // Customizado: copia perguntas de um deck do banco para a partida, em ordem aleatória.
    requireRule(game.mode === 'custom', 'A importação de deck é do modo Customizado.');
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

const setupActions = ['configure', 'importDeck', 'addTeam', 'renameTeam', 'removeTeam', 'addPlayer', 'editPlayer', 'removePlayer', 'addCustom', 'removeCustom'];

export function control(game, body, bank, now, randomInt) {
  const { action } = body;
  if (setupActions.includes(action)) {
    operateSetup(game, action, body, bank, randomInt);
    return;
  }
  const phase = phaseAt(game, now);
  if (action === 'start') {
    requireRule(phase === 'setup', 'Esta partida já foi iniciada.');
    requireRule(game.mode === 'easy' || game.players.length > 0, 'Cadastre os jogadores antes de iniciar.');
    if (game.rankedBy === 'teams') {
      requireRule(game.teams.length >= 2 && game.players.every(person => person.team), 'Organize os jogadores em pelo menos duas equipes.');
      requireRule(new Set(game.players.map(person => person.team)).size >= 2, 'Preencha pelo menos duas equipes.');
    }
    if (game.mode === 'custom') {
      requireRule(game.count && game.count <= game.custom.length, 'Configure a quantidade e cadastre as perguntas da partida.');
    } else {
      requireRule(deckPool(game, bank).length, game.deck ? 'O deck escolhido não tem perguntas.' : 'Cadastre pelo menos uma pergunta no banco.');
    }
    game.phase = 'intro';
    return;
  }
  requireRule(phase !== 'setup' && (phase !== 'final' || ['neutral', 'restore'].includes(action)), 'Este comando está indisponível.');
  switch (action) {
    case 'draw': {
      requireRule(game.mode === 'duel' && ['intro', 'ready'].includes(phase), 'Prepare o próximo duelo antes do sorteio.');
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
      requireRule((game.mode === 'duel' ? ['draw'] : ['intro', 'ready']).includes(phase), 'Prepare a rodada antes de liberar a pergunta.');
      requireRule(game.mode !== 'custom' || game.roundNumber < game.count, 'Todas as perguntas configuradas já foram exibidas.');
      const eligible = game.mode === 'duel' ? game.drawn : game.players.map(person => person.id);
      requireRule(eligible.length, 'Aguarde a entrada de pelo menos um jogador.');
      const source = game.mode === 'custom' ? game.custom.slice(0, game.count) : deckPool(game, bank);
      let available = source.filter(question => !game.used.includes(question.id));
      if (!available.length && game.mode === 'easy') {
        game.used = [];
        available = source;
      }
      requireRule(available.length, 'As perguntas acabaram. Cadastre novas perguntas no banco ou encerre a partida.');
      // Customizado segue a ordem cadastrada; nos modos do banco a próxima pergunta é sorteada.
      const question = available.find(question => question.id === body.question)
        || (game.mode === 'custom' ? available[0] : available[randomInt(available.length)]);
      game.used.push(question.id);
      game.roundNumber++;
      game.round = {
        id: crypto.randomUUID(), question, start: now, deadline: now + game.duration * 1000,
        eligible: [...eligible], answers: {},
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
      const correct = Object.entries(round.answers)
        .filter(([, answer]) => answer.choice === round.question.correct);
      let scorers = correct.map(([id]) => id);
      if (game.mode === 'duel') {
        correct.sort((a, b) => a[1].elapsed - b[1].elapsed);
        const tie = correct.length === 2 && correct[0][1].elapsed === correct[1][1].elapsed;
        round.outcome = correct.length === 0 ? { type: 'none' }
          : tie ? { type: 'tie', elapsed: correct[0][1].elapsed }
          : { type: 'winner', player: correct[0][0], elapsed: correct[0][1].elapsed };
        // X1: só pontua quem acertou mais rápido. Empate no mesmo décimo: os dois pontuam.
        scorers = round.outcome.type === 'winner' ? [round.outcome.player] : round.outcome.type === 'tie' ? scorers : [];
      }
      const ids = new Set(scorers);
      for (const person of game.players) if (ids.has(person.id)) person.score += 10;
      game.phase = 'revealed';
      game.neutral = false;
      return;
    }
    case 'next':
      requireRule(phase === 'revealed', 'Libere o resultado para preparar a próxima rodada.');
      requireRule(game.mode !== 'custom' || game.roundNumber < game.count, 'Todas as perguntas configuradas já foram exibidas.');
      game.phase = 'ready';
      game.drawn = [];
      game.round = null;
      return;
    case 'setDuration':
      // Durante a partida: muda o tempo a partir da próxima pergunta (não altera a que está aberta).
      requireRule(phase !== 'open', 'Mude o tempo entre as perguntas, não com uma pergunta aberta.');
      game.duration = validDuration(body.duration);
      return;
    case 'neutral':
      game.neutral = true;
      return;
    case 'restore':
      game.neutral = false;
      return;
    case 'end':
      game.round = null;
      game.phase = 'final';
      game.neutral = false;
      return;
    default:
      throw new RuleError('Comando desconhecido.', 400);
  }
}

export function joinEasy(game, input) {
  const name = textValue(input.name);
  requireRule(game.mode === 'easy' && game.phase !== 'final', 'A entrada por nome está indisponível.');
  requireRule(name, 'Informe seu nome.', 400);
  requireRule(game.players.length < 200, 'A partida atingiu o limite de 200 jogadores.');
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
  person.claimed = false;
}

export function answer(game, token, body, now) {
  const person = game.players.find(person => person.token === token);
  requireRule(person, 'Seu acesso de jogador é inválido.', 403);
  const round = game.round;
  requireRule(round && round.id === body.round && round.eligible.includes(person.id), 'A pergunta não está disponível para você.');
  const existing = round.answers[person.id];
  if (existing) {
    requireRule(existing.choice === body.choice, 'Você já respondeu.');
    return;
  }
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

export function ranking(game) {
  const items = game.rankedBy === 'players' ? game.players.map(visiblePlayer)
    : game.teams.map(team => ({ ...team, score: game.players.filter(person => person.team === team.id).reduce((sum, person) => sum + person.score, 0) }));
  items.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, 'pt-BR'));
  let rank = 0;
  return items.map((item, index) => {
    if (index === 0 || item.score !== items[index - 1].score) rank = index + 1;
    return { ...item, rank };
  });
}

export function snapshot(game, role, token, now) {
  const phase = phaseAt(game, now);
  const { id, title, mode, teams, drawn, drawAt, round, roundNumber, rankedBy } = game;
  const me = role === 'player' ? game.players.find(person => person.token === token) : null;
  const admin = role === 'admin';
  const showResult = phase === 'revealed';
  const scene = game.neutral ? 'neutral' : ({ setup: 'neutral', intro: 'intro', draw: 'draw', open: 'question',
    closed: 'question', revealed: 'result', ready: 'standby', final: 'final' })[phase];
  const showRoster = admin || role === 'led' || (role === 'player' && !me && mode !== 'easy');
  const roster = (showRoster ? game.players : game.players.filter(person => drawn.includes(person.id))).map(visiblePlayer);
  const view = {
    id, title, mode, roundNumber, phase, scene, teams, rankedBy, roster, drawn, drawAt,
    me: me ? visiblePlayer(me) : null, serverTime: now,
    ranking: showResult || phase === 'final' ? ranking(game) : [],
  };
  const eligible = round && (role === 'led' || admin || (me && round.eligible.includes(me.id)));
  if (eligible) {
    const { prompt, options, correct } = round.question;
    view.round = {
      id: round.id, start: round.start, deadline: round.deadline, prompt, options,
      myAnswer: me ? round.answers[me.id] ?? null : null,
      correct: showResult ? correct : null, outcome: showResult ? round.outcome : undefined,
      total: round.eligible.length, answered: Object.keys(round.answers).length,
      progress: admin ? round.eligible.map(id => ({ id, elapsed: round.answers[id]?.elapsed ?? null })) : undefined,
      // Painel: quem já respondeu (sem revelar a alternativa) e, após a liberação, quem acertou.
      status: role === 'led' || admin ? round.eligible.map(id => ({
        id, answered: Object.hasOwn(round.answers, id),
        correct: showResult ? round.answers[id]?.choice === correct : null,
      })) : undefined,
    };
  }
  if (admin) Object.assign(view, {
    duration: game.duration, count: game.count, pair: game.pair, custom: game.custom, used: game.used, deck: game.deck || '',
  });
  return view;
}
