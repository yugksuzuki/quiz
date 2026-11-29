import { app, api, esc, inform, logo, topbar, loginPage, modes, phases, scenes, avatar, teamName, address, timer, updateTimers, options, scoreList, timeText, qr, stableKey, stageModes } from './ui.js';

let metadata;
let game;
let tab = 'setup';
let editing = '';
let selectedQuestion = '';
let selectedPair;
let polling = false;
let busy = false;
let mutation = 0;
let poller;

const query = () => new URLSearchParams(location.search).get('partida') || '';
const encode = encodeURIComponent;
const is = (phase, ...allowed) => allowed.includes(phase);
const button = (label, action, style = '', value = '') => '<button type="button" data-action="' + action
  + '" data-value="' + esc(value) + '" class="' + style + '">' + label + '</button>';

function teamOptions(current, blank = 'Sem equipe') {
  return '<option value="">' + blank + '</option>' + game.teams.map(team => '<option value="' + team.id + '"' + (current === team.id ? ' selected' : '') + '>' + esc(team.name) + '</option>').join('');
}

function questionFields() {
  return '<div class="fields"><label class="span">Pergunta<input name="prompt" maxlength="180" required></label>'
    + ['A','B','C','D'].map((letter, index) => '<label>Alternativa ' + letter + (index >= 2 ? ' (opcional)' : '') + '<input name="opt' + index + '" maxlength="95"' + (index < 2 ? ' required' : '') + '></label>').join('')
    + '<label class="span">Alternativa correta<select name="correct" required><option value="">Selecione o gabarito</option>'
    + ['A','B','C','D'].map((letter,index) => '<option value="' + index + '">' + letter + '</option>').join('') + '</select></label></div>';
}

function questionList(questions, action) {
  return questions.length ? '<ul class="list">' + questions.map(question => '<li class="list-item"><div class="seg"><strong>' + esc(question.prompt)
    + '</strong><span class="muted">Gabarito: ' + esc(question.options[question.correct]) + '</span></div>'
    + button('Excluir', action, 'small danger', question.id) + '</li>').join('') + '</ul>' : '<p class="muted">Nenhuma pergunta aqui ainda.</p>';
}

// Decks: grupos de perguntas do banco. "all" mostra tudo; "none" mostra as perguntas sem deck.
let bankDeck = 'all';
let bankSearch = '';
let bankLimit = 40;
const decks = () => metadata.decks || [];
const deckName = id => decks().find(deck => deck.id === id)?.name || 'Sem deck';

function deckOptions(current, blank) {
  return (blank ? '<option value="">' + blank + '</option>' : '')
    + decks().map(deck => '<option value="' + esc(deck.id) + '"' + (current === deck.id ? ' selected' : '') + '>' + esc(deck.name) + ' (' + deck.count + ')</option>').join('');
}

function bankQuestions() {
  const term = bankSearch.trim().toLowerCase();
  return metadata.questions.filter(question => (bankDeck === 'all' || (bankDeck === 'none' ? !question.deck : question.deck === bankDeck))
    && (!term || question.prompt.toLowerCase().includes(term)));
}

function questionBank() {
  const deckList = decks().map(deck => '<li class="list-item"><div class="seg"><strong>' + esc(deck.name) + '</strong><span class="muted">'
    + deck.count + ' pergunta' + (deck.count === 1 ? '' : 's') + '</span></div>' + button('Ver perguntas', 'showDeck', 'small', deck.id)
    + button('Excluir deck', 'deleteDeck', 'small danger', deck.id) + '</li>').join('');
  const filtered = bankQuestions();
  const shown = filtered.slice(0, bankLimit);
  return '<div class="stack"><section class="card stack"><div><h2>Decks de perguntas</h2><p class="muted">Cada deck é um grupo de perguntas. Na configuração da partida você escolhe qual deck usar.</p></div>'
    + (deckList ? '<ul class="list">' + deckList + '</ul>' : '<p class="muted">Nenhum deck criado.</p>')
    + '<form class="row" data-form="deck"><label class="grow">Novo deck<input name="name" maxlength="60" required placeholder="Ex. Perguntas de Natal"></label>'
    + '<div class="self-end">' + button('Criar deck', 'submit') + '</div></form></section>'
    + '<section class="card stack"><div><h2>Banco de perguntas</h2><p class="muted">Usado no Live, Cada um por si e X1, e para importar no Customizado.</p></div>'
    + '<form class="stack" data-form="bank">' + questionFields()
    + '<label>Deck<select name="deck">' + deckOptions(bankDeck === 'all' || bankDeck === 'none' ? '' : bankDeck, 'Sem deck') + '</select></label>'
    + '<div>' + button('Cadastrar pergunta', 'submit', 'primary') + '</div></form><hr class="rule">'
    + '<div class="fields"><label>Mostrar<select name="bankDeck"><option value="all"' + (bankDeck === 'all' ? ' selected' : '') + '>Todos os decks</option>'
    + '<option value="none"' + (bankDeck === 'none' ? ' selected' : '') + '>Sem deck</option>'
    + decks().map(deck => '<option value="' + esc(deck.id) + '"' + (bankDeck === deck.id ? ' selected' : '') + '>' + esc(deck.name) + '</option>').join('') + '</select></label>'
    + '<label>Buscar<input name="bankSearch" type="search" value="' + esc(bankSearch) + '" placeholder="Parte da pergunta"></label></div>'
    + '<p class="muted" aria-live="polite">' + filtered.length + ' pergunta' + (filtered.length === 1 ? '' : 's') + (filtered.length > shown.length ? ', mostrando ' + shown.length : '') + '</p>'
    + questionList(shown, 'deleteBank')
    + (filtered.length > shown.length ? '<div>' + button('Mostrar mais 40', 'bankMore', 'small') + '</div>' : '') + '</section></div>';
}

function dashboard() {
  const games = metadata.games.map(item => '<a class="card game-card" href="/admin?partida=' + item.id + '"><span class="pill">'
    + modes[item.mode] + '</span><h3>' + esc(item.title) + '</h3><span class="muted">' + phases[item.phase] + (metadata.current === item.id ? ', selecionada para os jogadores' : '') + '</span></a>').join('');
  return '<div class="row between title-row"><h1>Partidas</h1></div>'
    + '<div class="dashboard"><div class="stack"><section class="card stack"><h2>Nova partida</h2><form class="stack" data-form="create"><div class="fields">'
    + '<label>Nome da partida<input name="title" maxlength="80" placeholder="Ex. Quiz de sábado"></label><label>Modo de jogo<select name="mode">'
    + Object.entries(modes).map(([id,label]) => '<option value="' + id + '">' + label + '</option>').join('')
    + '</select></label></div><div>' + button('Criar partida', 'submit', 'primary') + '</div></form></section>'
    + '<section class="stack"><h2>Partidas salvas</h2>' + (games ? '<div class="game-list">' + games + '</div>' : '<p class="muted">Crie a primeira partida para começar.</p>') + '</section></div>'
    + questionBank() + '</div>';
}

function setupConfig() {
  return '<section class="card stack"><h2>Configuração</h2><form class="stack" data-form="configure"><div class="fields"><label class="span">Nome da partida<input name="title" maxlength="80" required value="' + esc(game.title) + '"></label>'
    + '<label>Tempo por pergunta (segundos)<input type="number" name="duration" min="5" max="300" step="1" required value="' + game.duration + '"></label>'
    + (game.baseMode === 'custom' ? '<label>Quantidade de perguntas<input type="number" name="count" min="1" max="200" required value="' + (game.count || 1) + '"></label>' : '')
    + (is(game.baseMode, 'live', 'custom') ? '<label>Classificação<select name="rankedBy"><option value="players">Individual</option><option value="teams"' + (game.rankedBy === 'teams' ? ' selected' : '') + '>Por equipes</option></select></label>' : '')
    + (!is(game.baseMode, 'custom', 'arena') ? '<label class="span">Deck de perguntas<select name="deck">' + deckOptions(game.deck, 'Todos os decks') + '</select></label>' : '')
    + '</div><div>' + button('Salvar configuração', 'submit') + '</div></form></section>';
}

// Reaproveitar jogadores (com fotos) e equipes de outra partida, inclusive de partidas sem equipes.
function importTeams() {
  const sources = metadata.games.filter(item => item.id !== game.id && item.players);
  const last = sources[0];
  const lastLive = sources.find(item => item.mode === 'live' && item.teams && item.phase !== 'setup');
  if (!sources.length) return '<p class="muted">Quando houver outras partidas com jogadores, você poderá reaproveitá-los aqui.</p><hr class="rule">';
  return '<form class="stack" data-form="import"><label>Jogadores e equipes de outra partida<select name="source">'
    + sources.map(item => '<option value="' + item.id + '">' + esc(item.title) + ' (' + modes[item.mode] + ', ' + item.players + ' jogadores'
      + (item.teams ? ', ' + item.teams + ' equipes' : '') + ')</option>').join('')
    + '</select></label><div class="row">' + button('Reaproveitar jogadores', 'submit', 'small')
    + button('Usar jogadores da última partida', 'importLast', 'small', last.id)
    + (game.baseMode === 'duel' && lastLive && lastLive.id !== last.id ? button('Usar equipes do último Live', 'importLast', 'small', lastLive.id) : '')
    + '</div></form><hr class="rule">';
}

function rosterEditor() {
  if (game.baseMode === 'easy') return '';
  const person = game.roster.find(person => person.id === editing);
  const squadHint = is(game.baseMode, 'squad', 'arena')
    ? '<p class="muted small-note">No Todos por um, a cada vez da equipe um integrante responde por ela, em rodízio. Para usar um único aparelho por equipe, cadastre um jogador por equipe (ex.: "Equipe A – tablet").</p>' : '';
  const forms = '<section class="card stack"><h2>Equipes</h2>' + squadHint + importTeams() + '<form class="stack" data-form="addTeam"><label>Nome da equipe<input required name="name" maxlength="48"></label>'
    + '<div>' + button('Adicionar equipe', 'submit') + '</div></form>'
    + (game.teams.length ? '<ul class="list">' + game.teams.map(team => '<li class="list-item"><div class="seg"><strong>' + esc(team.name)
      + '</strong><span class="muted">' + game.roster.filter(person => person.team === team.id).length + ' jogador(es)</span></div>'
      + button('Renomear', 'renameTeam', 'small', team.id) + button('Remover', 'removeTeam', 'small danger', team.id) + '</li>').join('') + '</ul>' : '') + '</section>'
    + '<section class="card stack"><div class="row between"><h2>Jogadores</h2><span class="pill">' + game.roster.length + (game.baseMode === 'live' ? ' / 20' : '') + '</span></div>'
    + '<form class="stack" data-form="' + (person ? 'editPlayer' : 'addPlayer') + '"><div class="fields"><label>Nome<input name="name" required maxlength="80" value="' + esc(person?.name) + '"></label>'
    + '<label>Equipe<select name="team">' + teamOptions(person?.team) + '</select></label><label class="span">Foto opcional<input type="file" name="photo" accept="image/*"></label></div>'
    + '<div class="row">' + button(person ? 'Salvar jogador' : 'Adicionar jogador', 'submit') + (person ? button('Cancelar', 'cancelEdit') : '') + '</div></form>';
  const list = game.roster.map(person => '<li class="list-item">' + avatar(person) + '<div class="seg"><strong>' + esc(person.name)
    + '</strong><span class="muted">' + esc(teamName(game, person.team) || 'Sem equipe') + '</span></div>' + button('Editar', 'edit', 'small', person.id)
    + button('Remover', 'removePlayer', 'small danger', person.id) + '</li>').join('');
  return forms + (list ? '<ul class="list">' + list + '</ul>' : '') + '</section>';
}

// Arena: etapas em ordem (modo, deck e rodadas de cada uma). O rascunho só vai ao servidor ao salvar.
let arenaDraft = null;
function arenaEditor() {
  arenaDraft ??= (game.arena?.stages || []).map(stage => ({ ...stage }));
  const rows = arenaDraft.map((stage, index) => '<li class="list-item stage-row"><b class="stage-n">' + (index + 1) + '</b><div class="fields grow">'
    + '<label>Modo<select data-stage="' + index + '" data-field="mode">' + stageModes.map(mode => '<option value="' + mode + '"' + (stage.mode === mode ? ' selected' : '') + '>' + modes[mode] + '</option>').join('') + '</select></label>'
    + '<label>Deck<select data-stage="' + index + '" data-field="deck">' + deckOptions(stage.deck, 'Todos os decks') + '</select></label>'
    + '<label>Rodadas<input type="number" min="1" max="50" step="1" data-stage="' + index + '" data-field="rounds" value="' + stage.rounds + '"></label></div>'
    + '<div class="row">' + (index ? button('Subir', 'stageUp', 'small', index) : '') + button('Remover', 'stageRemove', 'small danger', index) + '</div></li>').join('');
  return '<section class="card stack"><div><h2>Etapas da Arena</h2><p class="muted">Cada etapa segue as regras do modo escolhido. As perguntas saem do deck da etapa; no Controle ao vivo você também pode escolher a pergunta antes de liberar.</p></div>'
    + (rows ? '<ol class="list stage-list">' + rows + '</ol>' : '<p class="muted">Nenhuma etapa ainda. Exemplo: Cada um por si, depois Todos por um e X1 no final.</p>')
    + '<div class="row">' + button('Adicionar etapa', 'stageAdd', 'small') + button('Salvar etapas', 'stageSave', 'primary small') + '</div></section>';
}

function setupMain() {
  return '<div class="stack">' + setupConfig() + (game.baseMode === 'arena' ? arenaEditor() : '') + rosterEditor() + (game.baseMode === 'custom'
    ? '<section class="card stack"><h2>Perguntas da partida</h2>'
      + (decks().length ? '<form class="stack" data-form="importDeck"><div class="fields"><label>Adicionar perguntas de um deck<select name="deck">' + deckOptions('', '') + '</select></label>'
        + '<label>Quantidade (sorteadas)<input type="number" name="count" min="1" max="200" value="' + Math.max(1, Math.min(200 - game.custom.length, game.count || 10)) + '"></label></div>'
        + '<div>' + button('Adicionar do deck', 'submit') + '</div></form><hr class="rule">' : '')
      + '<form class="stack" data-form="addCustom">' + questionFields()
      + '<div>' + button('Adicionar pergunta', 'submit') + '</div></form><hr class="rule">' + questionList(game.custom, 'removeCustom') + '</section>'
    : '') + '</div>';
}

function linksCard() {
  return '<aside class="stack"><section class="card stack"><h2>Acesso à partida</h2><div class="row"><a class="button small" target="_blank" rel="noopener" href="' + address('led',game.id) + '">Abrir LED</a>'
    + '<a class="button small" target="_blank" rel="noopener" href="' + address('jogador',game.id) + '">Abrir jogador</a>' + button('Copiar link dos jogadores', 'copy', 'small') + '</div>'
    + (metadata.current === game.id ? '<span class="pill green">Partida selecionada para acesso direto</span>' : '<p class="muted">Selecione esta partida para quem entra pelo endereço principal.</p>' + button('Selecionar para jogadores', 'select'))
    + (game.baseMode === 'easy' ? '<hr class="rule"><div class="qr-box">' + qr(game.id) + '<b>QR Code da partida</b></div>' : '')
    + '</section>'
    + (tab === 'setup' && game.phase === 'setup' ? '<section class="card stack"><h2>Controle ao vivo</h2><p class="muted">Ao iniciar, a apresentação aparece no LED.</p>'
      + button('Iniciar quiz', 'start', 'primary') + '</section>' : '')
    + '</aside>';
}

function drawForm() {
  if (game.mode !== 'duel' || !is(game.phase, 'intro', 'ready')) return '';
  const pair = selectedPair || game.pair;
  return '<form class="stack" data-form="draw"><div class="fields"><label>Equipe A<select name="teamA" required>' + teamOptions(pair[0], 'Selecione')
    + '</select></label><label>Equipe B<select name="teamB" required>' + teamOptions(pair[1], 'Selecione') + '</select></label></div>'
    + '<div>' + button('Sortear jogadores', 'submit', 'primary') + '</div></form>';
}

function releaseForm() {
  if (!(game.mode === 'duel' ? game.phase === 'draw' : is(game.phase, 'intro', 'ready'))) return '';
  const deck = game.arena ? game.arena.stages[game.arena.stage]?.deck : game.deck;
  const available = metadata.questions.filter(question => !game.used.includes(question.id) && (!deck || question.deck === deck));
  return '<form class="stack" data-form="release">' + (game.baseMode !== 'custom' && available.length
    ? '<label>Pergunta do banco<select name="question"><option value="">Próxima disponível</option>'
      + available.map(question => '<option value="' + question.id + '"' + (selectedQuestion === question.id ? ' selected' : '') + '>' + esc(question.prompt) + '</option>').join('')
      + '</select></label>' : '') + '<div>' + button('Liberar pergunta', 'submit', 'primary') + '</div></form>';
}

// Após o encerramento: começar outra partida em outro modo, reaproveitando equipes e jogadores.
function replayCard() {
  if (game.phase !== 'final') return '';
  const teams = game.roster.length > 0;
  return '<section class="card stack" id="replay"><div><h2>Alterar a jogabilidade</h2><p class="muted">A partida encerrada fica salva no histórico. A próxima começa do zero, no modo que você escolher.</p></div>'
    + '<form class="stack" data-form="replay"><div class="fields"><label>Modo de jogo<select name="mode">'
    + Object.entries(modes).map(([id, label]) => '<option value="' + id + '"' + (id === game.baseMode ? ' selected' : '') + '>' + label + '</option>').join('')
    + '</select></label><label>Nome da partida<input name="title" maxlength="80" required value="' + esc(game.title) + '"></label></div>'
    + (teams ? '<label class="check"><input type="checkbox" name="keep" checked> Manter os jogadores desta partida (com fotos e equipes, se houver)</label>'
      + '<p class="muted small-note">No modo Cada um por si, os jogadores entram pelo QR Code, então as equipes não são copiadas.</p>' : '')
    + '<div>' + button('Criar nova partida', 'submit', 'primary') + '</div></form></section>';
}

function liveMain() {
  if (game.phase === 'setup') return '<section class="card stack"><h2>Pronto para começar?</h2><p class="muted">Finalize a preparação e libere a apresentação no LED.</p><div>'
    + button('Iniciar quiz', 'start', 'primary') + '</div></section>';
  const round = game.round;
  const drawn = game.drawn.map(id => game.roster.find(person => person.id === id)).filter(Boolean);
  const controls = [game.scene === 'neutral' ? button('Voltar à cena da rodada', 'restore') : button('Exibir tela neutra', 'neutral')];
  if (game.phase === 'open') controls.unshift(button('Fechar respostas', 'close'));
  if (game.phase === 'closed') controls.unshift(button('Liberar resultado', 'reveal', 'primary'));
  // Arena: etapa atual, rodadas da etapa e passagem para a próxima etapa.
  const arena = game.arena;
  const stageDone = arena && arena.round >= (arena.stages[arena.stage]?.rounds || 0);
  const hasNextStage = arena && arena.stage + 1 < arena.total;
  if (game.phase === 'revealed' && (game.baseMode !== 'custom' || game.roundNumber < game.count) && !stageDone) {
    controls.unshift(button(game.mode === 'duel' ? 'Preparar próximo duelo' : 'Preparar próxima pergunta', 'next', 'primary'));
  }
  if (arena && hasNextStage && is(game.phase, 'intro', 'ready', 'revealed')) {
    controls.unshift(button('Próxima etapa: ' + modes[arena.stages[arena.stage + 1].mode], 'nextStage', stageDone ? 'primary' : ''));
  }
  const stageInfo = arena ? '<p class="stage-info"><strong>Etapa ' + (arena.stage + 1) + ' de ' + arena.total + ': ' + modes[game.mode] + '</strong>, rodada '
    + Math.min(arena.round, arena.stages[arena.stage].rounds) + ' de ' + arena.stages[arena.stage].rounds
    + (stageDone ? (hasNextStage ? '. Etapa concluída: avance para a próxima.' : '. Última etapa concluída: encerre a partida.') : '') + '</p>' : '';
  // Todos por um: equipe da vez e quem responde por ela.
  const turnPerson = game.turn && game.roster.find(person => person.id === game.turn.player);
  const turnInfo = turnPerson ? '<p class="stage-info">Vez da equipe <strong>' + esc(teamName(game, game.turn.team)) + '</strong>, responde <strong>' + esc(turnPerson.name) + '</strong>.</p>' : '';
  if (game.phase !== 'final') controls.push(button('Encerrar partida', 'end', 'danger'));
  // Ajuste do tempo no meio da partida (entre perguntas): vale a partir da próxima.
  const timing = !['open', 'final'].includes(game.phase) ? '<form class="row" data-form="setDuration"><label class="grow">Tempo por pergunta (segundos)'
    + '<input type="number" name="duration" min="5" max="300" step="1" required value="' + game.duration + '"></label>'
    + '<div class="self-end">' + button('Salvar tempo', 'submit', 'small') + '</div></form>'
    + '<p class="muted small-note">Vale a partir da próxima pergunta. Com internet ruim, use de 25 a 30 segundos.</p>' : '';
  const statuses = new Map(round?.progress?.map(item => [item.id,item.elapsed]));
  const roster = game.roster.map(person => {
    const elapsed = statuses.get(person.id);
    const progress = elapsed != null ? game.mode === 'duel' ? timeText(elapsed) : 'Respondeu'
      : statuses.has(person.id) ? game.phase === 'open' ? 'Aguardando' : 'Sem resposta' : person.claimed ? 'Perfil em uso' : 'Perfil livre';
    return '<li class="list-item">' + avatar(person) + '<div class="seg"><strong>' + esc(person.name) + '</strong><span class="muted">' + esc(teamName(game,person.team) || progress)
      + (person.team ? ' · ' + esc(progress) : '') + '</span></div>'
      + (person.claimed && game.baseMode !== 'easy' && game.phase !== 'final' ? button('Liberar perfil', 'resetPlayer', 'small', person.id) : '') + '</li>';
  }).join('');
  return '<div class="stack">' + replayCard() + '<section class="card stack"><div class="row between"><h2>Controle ao vivo</h2><span class="pill">' + phases[game.phase] + '</span></div>'
    + '<p class="muted">No LED: ' + scenes[game.scene] + '</p>' + stageInfo + turnInfo + drawForm()
    + (drawn.length ? '<div class="row">' + drawn.map(person => '<span class="pill">' + esc(person.name) + ' · ' + esc(teamName(game,person.team)) + '</span>').join('') + '</div>' : '')
    + releaseForm() + '<div class="row">' + controls.join('') + '</div>' + (timing ? '<hr class="rule">' + timing : '') + '</section>'
    + (round ? '<section class="card stack"><div class="row between"><span class="font-semibold text-team-a">Rodada ' + game.roundNumber + '</span><span class="pill">'
      + round.answered + ' / ' + round.total + ' responderam</span></div><h2>' + esc(round.prompt) + '</h2>' + options(round)
      + (game.phase === 'open' ? timer(round) : '') + '</section>' : '')
    + (game.ranking.length ? '<section class="card stack"><h2>Placar</h2>' + scoreList(game.ranking) + '</section>' : '')
    + (roster ? '<section class="card stack"><h2>Jogadores</h2><ul class="list">' + roster + '</ul></section>' : '') + '</div>';
}

function render() {
  app.innerHTML = topbar('<a class="button small" href="/admin">Partidas</a>' + button('Sair', 'logout', 'small'))
    + '<main class="wrap">' + (game
      ? '<div class="row between title-row"><div class="stack gap-2!"><span class="pill">' + modes[game.baseMode] + '</span><h1>' + esc(game.title) + '</h1></div><span class="pill rose">' + phases[game.phase] + '</span></div>'
        + '<div class="tabs" role="tablist" aria-label="Área administrativa">'
        + (game.phase === 'setup' ? '<button role="tab" data-action="setup" aria-selected="' + (tab === 'setup') + '">Preparação</button>' : '')
        + '<button role="tab" data-action="live" aria-selected="' + (tab === 'live') + '">Controle ao vivo</button>'
        + '<button role="tab" data-action="bankTab" aria-selected="' + (tab === 'bankTab') + '">Banco de perguntas</button></div>'
        + '<div class="dashboard">' + (tab === 'setup' ? setupMain() : tab === 'bankTab' ? questionBank() : liveMain()) + linksCard() + '</div>'
      : dashboard()) + '</main>';
  updateTimers();
}

async function load(id = query()) {
  arenaDraft = null;
  try {
    metadata = await api('admin');
    game = id ? await api('admin/' + encode(id)) : null;
    tab = !game || game.phase === 'setup' ? 'setup' : 'live';
    render();
    clearInterval(poller);
    if (game) poller = setInterval(poll, 1100);
  } catch (error) {
    if (error.status === 401) {
      clearInterval(poller);
      loginPage('admin', id, load);
      return;
    }
    app.innerHTML = topbar() + '<main class="wrap"><p>' + esc(error.message) + '</p><a href="/admin" class="button">Voltar às partidas</a></main>';
  }
}

async function poll() {
  if (polling || busy || !game || game.phase === 'setup') return;
  polling = true;
  const startingMutation = mutation;
  try {
    const update = await api('admin/' + game.id);
    if (!busy && startingMutation === mutation && stableKey(update) !== stableKey(game)) {
      game = update;
      if (tab === 'live') render();
    }
  } catch (error) {
    if (error.status === 401) await load();
  } finally {
    polling = false;
  }
}

function inputQuestion(data) {
  const correct = Number(data.get('correct'));
  const raw = [0,1,2,3].map(index => String(data.get('opt' + index) || '').trim());
  if (!raw[correct] || !data.get('correct')) throw new Error('O gabarito deve indicar uma alternativa preenchida.');
  return { prompt:data.get('prompt'), options:raw.filter(Boolean), correct:raw.slice(0,correct).filter(Boolean).length };
}

async function photoData(file) {
  if (!file?.size) return undefined;
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error('Selecione uma imagem válida.'); });
  const scale = Math.min(1, 384 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d');
  context.fillStyle = '#141d32';
  context.fillRect(0,0,canvas.width,canvas.height);
  context.drawImage(bitmap,0,0,canvas.width,canvas.height);
  bitmap.close();
  return canvas.toDataURL('image/jpeg', .75);
}

async function send(action, payload = {}) {
  mutation++;
  busy = true;
  try {
    const result = await api('admin/' + game.id, { ...payload, action });
    if (action === 'select' || action === 'start') metadata.current = game.id;
    if (action !== 'select') game = result;
    if (action === 'start') tab = 'live';
    if (action === 'draw') selectedPair = game.pair;
    return true;
  } catch (error) {
    inform(error.message, true);
    return false;
  } finally {
    busy = false;
  }
}

async function handleForm(event) {
  const form = event.target.closest('[data-form]');
  if (!form) return;
  event.preventDefault();
  if (busy) return;
  busy = true;
  const action = form.dataset.form;
  const data = new FormData(form);
  const input = Object.fromEntries(data);
  const submit = form.querySelector('[data-action=submit]');
  submit.disabled = true;
  try {
    if (action === 'replay') {
      const result = await api('admin/games', { mode:input.mode, title:input.title });
      if (input.keep && input.mode !== 'easy') {
        try {
          await api('admin/' + result.id, { action:'import', source:game.id });
        } catch (error) {
          // A nova partida já existe; avisa o motivo (ex.: limite de 10 por equipe no Live) e segue para ajustar.
          inform('Partida criada sem as equipes: ' + error.message, true);
        }
      }
      location.assign('/admin?partida=' + result.id);
      return;
    }
    if (action === 'create') {
      const result = await api('admin/games', input);
      location.assign('/admin?partida=' + result.id);
      return;
    }
    if (action === 'bank') {
      const result = await api('admin/questions', { ...inputQuestion(data), deck:input.deck || '' });
      Object.assign(metadata, { questions:result.questions, decks:result.decks });
    } else if (action === 'deck') {
      const result = await api('admin/decks', { name:input.name });
      Object.assign(metadata, result);
    } else {
      let payload = input;
      if (action === 'configure') payload = { ...input, duration:Number(input.duration), count:Number(input.count) };
      if (action === 'addCustom') payload = inputQuestion(data);
      if (action === 'importDeck') payload = { deck:input.deck, count:Number(input.count) };
      if (action === 'setDuration') payload = { duration:Number(input.duration) };
      if (action === 'addPlayer' || action === 'editPlayer') {
        payload = { name:input.name, team:input.team, photo:await photoData(input.photo), id:editing };
      }
      if (action === 'import' && game.roster.length && !confirm('Substituir os jogadores e equipes desta partida?')) return;
      if (!await send(action, payload)) return;
    }
    editing = '';
    render();
    if (action === 'import') inform('Jogadores reaproveitados. Confira as equipes antes de iniciar.');
    else if (action === 'importDeck') inform('Perguntas adicionadas do deck.');
    else if (action === 'deck') inform('Deck criado.');
    else if (action === 'setDuration') inform('Tempo salvo: ' + game.duration + ' segundos a partir da próxima pergunta.');
    else if (['configure','bank','addTeam','addPlayer','editPlayer','addCustom'].includes(action)) inform('Alterações salvas.');
  } catch (error) {
    inform(error.message, true);
  } finally {
    busy = false;
    submit.disabled = false;
  }
}

async function handleClick(event) {
  const target = event.target.closest('[data-action]');
  if (!target || busy) return;
  const { action, value } = target.dataset;
  if (action === 'submit') {
    target.closest('form').requestSubmit();
    return;
  }
  // Editor de etapas da Arena (rascunho local; vai ao servidor em "Salvar etapas").
  if (['stageAdd', 'stageRemove', 'stageUp'].includes(action)) {
    const index = Number(value);
    if (action === 'stageAdd') arenaDraft.push({ mode: stageModes[arenaDraft.length % stageModes.length], deck: '', rounds: 5 });
    if (action === 'stageRemove') arenaDraft.splice(index, 1);
    if (action === 'stageUp' && index > 0) [arenaDraft[index - 1], arenaDraft[index]] = [arenaDraft[index], arenaDraft[index - 1]];
    render();
    return;
  }
  if (action === 'stageSave') {
    if (await send('configure', { title: game.title, stages: arenaDraft })) {
      arenaDraft = null;
      inform('Etapas salvas.');
    }
    render();
    return;
  }
  if (action === 'bankMore') {
    bankLimit += 40;
    render();
    return;
  }
  if (action === 'showDeck') {
    bankDeck = value;
    bankLimit = 40;
    render();
    return;
  }
  if (['setup','live','bankTab'].includes(action)) {
    tab = action;
    render();
    return;
  }
  if (action === 'edit' || action === 'cancelEdit') {
    editing = action === 'edit' ? value : '';
    render();
    if (editing) app.querySelector('[data-form=editPlayer] input').focus();
    return;
  }
  if (action === 'copy') {
    try {
      await navigator.clipboard.writeText(address('jogador', game.id));
      inform('Link copiado.');
    } catch {
      inform('Abra a tela do jogador e copie o endereço.');
    }
    return;
  }
  if (action === 'end' && !confirm('Encerrar a partida e mostrar o placar final?')) return;
  if (action === 'importLast' && game.roster.length && !confirm('Substituir os jogadores e equipes desta partida?')) return;
  if (['removePlayer','deleteBank','removeCustom'].includes(action) && !confirm('Confirma a exclusão?')) return;
  if (action === 'resetPlayer' && !confirm('Liberar este perfil para acesso em outro dispositivo?')) return;
  if (action === 'deleteDeck' && !confirm('Excluir o deck "' + deckName(value) + '" e todas as perguntas dele? Isso não pode ser desfeito.')) return;
  if (action === 'removeTeam' && !confirm('Remover a equipe? Os jogadores dela ficam sem equipe.')) return;
  if (action === 'close' && !confirm('Fechar as respostas agora? Quem não respondeu fica sem pontos.')) return;
  let name;
  if (action === 'renameTeam') {
    name = prompt('Novo nome da equipe', teamName(game, value))?.trim();
    if (!name) return;
  }
  target.disabled = true;
  try {
    if (action === 'logout') {
      await api('auth', { role:'admin', logout:true });
      location.assign('/admin');
      return;
    }
    if (action === 'deleteBank') {
      Object.assign(metadata, await api('admin/questions', { remove:value }));
    } else if (action === 'deleteDeck') {
      Object.assign(metadata, await api('admin/decks', { remove:value }));
      if (bankDeck === value) bankDeck = 'all';
    } else if (!await send(action === 'importLast' ? 'import' : action, { id:value, source:value, name })) {
      return;
    }
    render();
  } catch (error) {
    inform(error.message, true);
  } finally {
    target.disabled = false;
  }
}

export function startAdmin() {
  app.addEventListener('submit', handleForm);
  app.addEventListener('click', handleClick);
  app.addEventListener('change', event => {
    if (event.target.name === 'question') selectedQuestion = event.target.value;
    if (event.target.dataset.stage !== undefined && arenaDraft) {
      const stage = arenaDraft[Number(event.target.dataset.stage)];
      const field = event.target.dataset.field;
      stage[field] = field === 'rounds' ? Number(event.target.value) : event.target.value;
    }
    if (event.target.name === 'bankDeck') {
      bankDeck = event.target.value;
      bankLimit = 40;
      render();
    }
    if (['teamA','teamB'].includes(event.target.name)) {
      const form = event.target.form;
      selectedPair = [form.elements.teamA.value,form.elements.teamB.value];
    }
  });
  // Busca no banco: filtra enquanto digita, sem perder o foco do campo.
  app.addEventListener('input', event => {
    if (event.target.name !== 'bankSearch') return;
    bankSearch = event.target.value;
    bankLimit = 40;
    const caret = event.target.selectionStart;
    render();
    const field = app.querySelector('[name=bankSearch]');
    field?.focus();
    field?.setSelectionRange(caret, caret);
  });
  load();
}
