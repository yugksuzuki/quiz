import { app, api, esc, inform, logo, topbar, loginPage, modes, phases, scenes, avatar, teamName, address, timer, updateTimers, options, scoreList, timeText, qr, stableKey, stageModes, ask, nameKey } from './ui.js';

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
// Desenho do LED (vem de app.js) para a miniatura "No LED agora".
let ledPreview = () => '';
// Cadastro central de jogadores (nome e foto guardados; a equipe é de cada partida).
let cadastroSearch = '';
let editingCadastro = '';
// Seleção manual de perguntas: busca e filtro do banco.
let selSearch = '';
let selDeck = 'all';
let selLimit = 20;
// Liberar pergunta: de qual deck listar, busca e decks marcados para o sorteio.
let releaseDeck = '';
let releaseSearch = '';
let shuffleSel = null;
let deckNowSel = null;
// Banco de perguntas: pergunta em edição.
let editingQuestion = '';

const query = () => new URLSearchParams(location.search).get('partida') || '';
const encode = encodeURIComponent;
const is = (phase, ...allowed) => allowed.includes(phase);
const button = (label, action, style = '', value = '') => '<button type="button" data-action="' + action
  + '" data-value="' + esc(value) + '" class="' + style + '">' + label + '</button>';

function teamOptions(current, blank = 'Sem equipe') {
  return '<option value="">' + blank + '</option>' + game.teams.map(team => '<option value="' + team.id + '"' + (current === team.id ? ' selected' : '') + '>' + esc(team.name) + '</option>').join('');
}

// values (ao editar): pergunta, alternativas e gabarito atuais. Os limites de tamanho sobem até o tamanho do que
// já existe, para editar uma pergunta dos decks que vêm com o jogo nunca cortar o texto.
function questionFields(values = null) {
  const promptMax = Math.max(180, values?.prompt.length || 0);
  const optionMax = Math.max(95, ...(values?.options.map(option => option.length) || [0]));
  return '<div class="fields"><label class="span">Pergunta<input name="prompt" maxlength="' + promptMax + '" required value="' + esc(values?.prompt) + '"></label>'
    + ['A','B','C','D'].map((letter, index) => '<label>Alternativa ' + letter + (index >= 2 ? ' (opcional)' : '') + '<input name="opt' + index + '" maxlength="' + optionMax + '"' + (index < 2 ? ' required' : '') + ' value="' + esc(values?.options[index]) + '"></label>').join('')
    + '<label class="span">Alternativa correta<select name="correct" required><option value="">Selecione o gabarito</option>'
    + ['A','B','C','D'].map((letter,index) => '<option value="' + index + '"' + (values && values.correct === index ? ' selected' : '') + '>' + letter + '</option>').join('') + '</select></label></div>';
}

// Lista do banco: cada pergunta tem Editar e Excluir; a que está em edição vira um formulário no próprio lugar.
function bankList(questions) {
  if (!questions.length) return '<p class="muted">Nenhuma pergunta aqui ainda.</p>';
  return '<ul class="list">' + questions.map(question => question.id === editingQuestion
    ? '<li class="list-item edit-row"><form class="stack" data-form="editBank"><strong>Editando pergunta</strong>' + questionFields(question)
      + '<label>Deck<select name="deck">' + deckOptions(question.deck || '', 'Sem deck') + '</select></label>'
      + '<p class="muted small-note">Mudar o deck move a pergunta. As partidas que já copiaram esta pergunta não mudam.</p>'
      + '<div class="row">' + button('Salvar pergunta', 'submit', 'primary') + button('Cancelar', 'cancelEditQuestion') + '</div></form></li>'
    : '<li class="list-item"><div class="seg"><strong>' + esc(question.prompt) + '</strong><span class="muted">Gabarito: ' + esc(question.options[question.correct])
      + (question.deck ? ' · ' + esc(deckName(question.deck)) : '') + '</span></div>'
      + button('Editar', 'editQuestion', 'small', question.id) + button('Excluir', 'deleteBank', 'small danger', question.id) + '</li>').join('') + '</ul>';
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
    + button('Renomear', 'renameDeck', 'small', deck.id) + button('Excluir deck', 'deleteDeck', 'small danger', deck.id) + '</li>').join('');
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
    + bankList(shown)
    + (filtered.length > shown.length ? '<div>' + button('Mostrar mais 40', 'bankMore', 'small') + '</div>' : '') + '</section></div>';
}

const cadastro = () => metadata.cadastro || [];
const cadastroMatch = (name, except = '') => {
  const key = nameKey(name);
  return key ? cadastro().find(item => item.id !== except && nameKey(item.name) === key) : undefined;
};

// Cadastro central: cada jogador é cadastrado uma vez (nome e foto ficam guardados) e entra em qualquer partida.
function cadastroPanel() {
  const person = cadastro().find(item => item.id === editingCadastro);
  const term = nameKey(cadastroSearch);
  const shown = cadastro().filter(item => !term || nameKey(item.name).includes(term));
  const list = shown.map(item => '<li class="list-item">' + avatar(item) + '<div class="seg"><strong>' + esc(item.name) + '</strong><span class="muted">'
    + (item.photo ? 'Com foto' : 'Sem foto') + '</span></div>' + button('Editar', 'cadastroEdit', 'small', item.id)
    + button('Remover', 'cadastroRemove', 'small danger', item.id) + '</li>').join('');
  return '<section class="card stack"><div><h2>Jogadores cadastrados</h2><p class="muted">Cadastre cada jogador uma vez. Nome e foto ficam guardados e você escolhe quem joga ao montar cada partida, com a equipe daquele dia.</p></div>'
    + '<form class="stack" data-form="cadastro"><div class="fields"><label>Nome<input name="name" required maxlength="80" autocomplete="off" data-dup-check="' + esc(person?.id) + '" value="' + esc(person?.name) + '"></label>'
    + '<label>Foto' + (person ? ' (deixe vazio para manter)' : ' opcional') + '<input type="file" name="photo" accept="image/*"></label></div>'
    + '<p class="dup-warning" data-dup hidden role="alert"></p>'
    + (person && person.photo ? '<label class="check"><input type="checkbox" name="noPhoto"> Remover a foto atual</label>' : '')
    + '<div class="row">' + button(person ? 'Salvar jogador' : 'Cadastrar jogador', 'submit', 'primary') + (person ? button('Cancelar', 'cadastroCancel') : '') + '</div></form><hr class="rule">'
    + '<div class="row between"><label class="grow">Buscar<input name="cadastroSearch" type="search" value="' + esc(cadastroSearch) + '" placeholder="Parte do nome"></label>'
    + '<span class="pill">' + cadastro().length + ' cadastrado' + (cadastro().length === 1 ? '' : 's') + '</span></div>'
    + (list ? '<ul class="list">' + list + '</ul>' : '<p class="muted">' + (cadastro().length ? 'Nenhum nome encontrado.' : 'Nenhum jogador cadastrado ainda.') + '</p>') + '</section>';
}

// Na preparação da partida: escolher jogadores do cadastro e definir a equipe de hoje.
function cadastroPicker() {
  if (!cadastro().length) return '<p class="muted small-note">Nenhum jogador cadastrado ainda. Cadastre na aba "Jogadores cadastrados" ou digite abaixo: quem for digitado entra no cadastro sozinho.</p>';
  const inGame = new Set(game.roster.map(person => nameKey(person.name)));
  const term = nameKey(cadastroSearch);
  const items = cadastro().filter(item => !term || nameKey(item.name).includes(term)).map(item => {
    const taken = inGame.has(nameKey(item.name));
    return '<label class="pick' + (taken ? ' is-taken' : '') + '"><input type="checkbox" name="ids" value="' + esc(item.id) + '"' + (taken ? ' disabled' : '') + '>'
      + avatar(item) + '<span><strong>' + esc(item.name) + '</strong>' + (taken ? '<small class="muted">Já está na partida</small>' : '') + '</span></label>';
  }).join('');
  return '<form class="stack" data-form="addRegistered"><label>Buscar no cadastro<input name="cadastroSearch" type="search" value="' + esc(cadastroSearch) + '" placeholder="Parte do nome"></label>'
    + '<div class="pick-list">' + (items || '<p class="muted">Nenhum nome encontrado.</p>') + '</div>'
    + '<div class="fields"><label>Equipe de hoje<select name="team">' + teamOptions('') + '</select></label></div>'
    + '<div>' + button('Adicionar selecionados', 'submit', 'primary') + '</div></form><hr class="rule">';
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
    + '<div class="stack">' + cadastroPanel() + questionBank() + '</div></div>';
}

function setupConfig() {
  return '<section class="card stack"><h2>Configuração</h2><form class="stack" data-form="configure"><div class="fields"><label class="span">Nome da partida<input name="title" maxlength="80" required value="' + esc(game.title) + '"></label>'
    + '<label>Tempo por pergunta (segundos)<input type="number" name="duration" min="5" max="300" step="1" required value="' + game.duration + '"></label>'
    + (game.manual && game.baseMode !== 'arena' ? '<label>Quantidade de perguntas<input type="number" name="count" min="1" max="200" required value="' + (game.count || 1) + '"></label>' : '')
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
    + (person ? '' : '<h3>Adicionar do cadastro</h3>' + cadastroPicker() + '<h3>Novo jogador</h3>')
    + '<form class="stack" data-form="' + (person ? 'editPlayer' : 'addPlayer') + '"><div class="fields"><label>Nome<input name="name" required maxlength="80" autocomplete="off" data-dup-check="' + (person ? '' : 'game') + '" value="' + esc(person?.name) + '"></label>'
    + '<label>Equipe<select name="team">' + teamOptions(person?.team) + '</select></label><label class="span">Foto opcional<input type="file" name="photo" accept="image/*"></label></div>'
    + (person ? '' : '<p class="dup-warning" data-dup hidden role="alert"></p>')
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

// Perguntas da partida: sorteio automático do deck ou escolha manual, na ordem definida pelo administrador.
const shortId = id => String(id).split(':').pop().slice(0, 8);
const planned = () => game.planned ?? 0;
const selectionGap = () => planned() - game.custom.length;

function selectionStatus() {
  const gap = selectionGap();
  if (!planned()) return game.baseMode === 'arena' ? 'Monte as etapas da Arena: a quantidade de perguntas é a soma das rodadas.' : 'Defina a quantidade de perguntas na configuração.';
  const base = game.custom.length + ' de ' + planned() + ' selecionadas';
  return gap > 0 ? base + '. Faltam ' + gap + '.' : gap < 0 ? base + '. Remova ' + -gap + ' para ficar com o número configurado.' : base + '. Seleção completa.';
}

function selectionList() {
  if (!game.custom.length) return '<p class="muted">Nenhuma pergunta escolhida ainda. Escolha no banco abaixo.</p>';
  return '<ol class="selection-list">' + game.custom.map((question, index) => '<li class="selection-item"><b class="selection-n">' + (index + 1) + '</b>'
    + '<div class="seg"><strong>' + esc(question.prompt) + '</strong><span class="muted small-note">' + question.options.map((option, at) => (at === question.correct ? '✓ ' : '') + esc(option)).join(' · ') + '</span></div>'
    + '<div class="row">' + (index ? button('Subir', 'selUp', 'small', index) : '') + (index < game.custom.length - 1 ? button('Descer', 'selDown', 'small', index) : '')
    + button('Remover', 'selRemove', 'small danger', question.id) + '</div></li>').join('') + '</ol>';
}

function selectionBank() {
  const term = nameKey(selSearch);
  const chosen = new Set(game.custom.map(question => question.source || question.id));
  const found = metadata.questions.filter(question => (selDeck === 'all' || (selDeck === 'none' ? !question.deck : question.deck === selDeck))
    && (!term || nameKey(question.prompt + ' ' + question.options.join(' ')).includes(term)));
  const shown = found.slice(0, selLimit);
  const full = planned() > 0 && game.custom.length >= planned();
  return '<div class="fields"><label>Filtrar por deck<select name="selDeck"><option value="all"' + (selDeck === 'all' ? ' selected' : '') + '>Todos os decks</option>'
    + '<option value="none"' + (selDeck === 'none' ? ' selected' : '') + '>Sem deck</option>'
    + decks().map(deck => '<option value="' + esc(deck.id) + '"' + (selDeck === deck.id ? ' selected' : '') + '>' + esc(deck.name) + ' (' + deck.count + ')</option>').join('') + '</select></label>'
    + '<label>Buscar no banco<input name="selSearch" type="search" value="' + esc(selSearch) + '" placeholder="Parte da pergunta ou das alternativas"></label></div>'
    + '<p class="muted small-note" aria-live="polite">' + found.length + ' de ' + metadata.questions.length + ' perguntas do banco' + (found.length > shown.length ? ', mostrando ' + shown.length : '') + '.</p>'
    + (shown.length ? '<ul class="list bank-pick">' + shown.map(question => {
      const taken = chosen.has(question.id);
      return '<li class="list-item bank-row' + (taken ? ' is-taken' : '') + '"><div class="seg"><strong>' + esc(question.prompt) + '</strong>'
        + '<span class="muted small-note">ID ' + esc(shortId(question.id)) + (question.deck ? ' · ' + esc(deckName(question.deck)) : '') + '</span>'
        + '<span class="muted small-note">' + question.options.map((option, at) => (at === question.correct ? '✓ ' : '') + esc(option)).join(' · ') + '</span></div>'
        + (taken ? '<span class="pill green">Escolhida</span>' : button('Escolher', 'selAdd', 'small' + (full ? '' : ' primary'), question.id)) + '</li>';
    }).join('') + '</ul>' : '<p class="muted">Nenhuma pergunta encontrada.</p>')
    + (found.length > shown.length ? '<div>' + button('Mostrar mais 20', 'selMore', 'small') + '</div>' : '');
}

function selectionCard() {
  const custom = game.baseMode === 'custom';
  if (!game.manual) {
    return '<section class="card stack"><div><h2>Perguntas da partida</h2><p class="muted">Hoje as perguntas saem sorteadas ' + (game.deck ? 'do deck escolhido' : 'do banco') + '. Se preferir, escolha você mesmo quais perguntas serão usadas e em que ordem.</p></div>'
      + '<div>' + button('Escolher as perguntas manualmente', 'manualOn', 'primary') + '</div></section>';
  }
  const gap = selectionGap();
  return '<section class="card stack"><div class="row between"><h2>Perguntas da partida</h2><span class="pill' + (planned() && gap === 0 ? ' green' : ' rose') + '">' + game.custom.length + ' / ' + (planned() || '?') + '</span></div>'
    + '<p class="selection-status' + (planned() && gap === 0 ? ' ok' : '') + '" role="status">' + esc(selectionStatus()) + '</p>'
    + (custom ? '' : '<div>' + button('Voltar ao sorteio automático', 'manualOff', 'small') + '</div>')
    + selectionList()
    + (game.custom.length ? '<div>' + button('Limpar seleção', 'selClear', 'small danger') + '</div>' : '')
    + '<hr class="rule"><h3>Banco de perguntas</h3>' + selectionBank()
    + '<details class="more"><summary>Sortear de um deck ou digitar uma pergunta nova</summary><div class="stack">'
    + (decks().length ? '<form class="stack" data-form="importDeck"><div class="fields"><label>Adicionar perguntas de um deck<select name="deck">' + deckOptions('', '') + '</select></label>'
      + '<label>Quantidade (sorteadas)<input type="number" name="count" min="1" max="200" value="' + Math.max(1, Math.min(200 - game.custom.length, Math.max(1, gap) || 10)) + '"></label></div>'
      + '<div>' + button('Adicionar do deck', 'submit') + '</div></form><hr class="rule">' : '')
    + '<form class="stack" data-form="addCustom">' + questionFields()
    + '<div>' + button('Adicionar pergunta', 'submit') + '</div></form></div></details></section>';
}

function setupMain() {
  return '<div class="stack">' + setupConfig() + (game.baseMode === 'arena' ? arenaEditor() : '') + rosterEditor() + selectionCard() + '</div>';
}

// "Iniciar quiz": com escolha manual, só libera quando a quantidade selecionada é exatamente a configurada.
function startButton() {
  if (game.manual && selectionGap() !== 0) {
    return '<button type="button" disabled title="' + esc(selectionStatus()) + '">Iniciar quiz</button><p class="muted small-note">' + esc(selectionStatus()) + '</p>';
  }
  return button('Iniciar quiz', 'start', 'primary');
}

// Visibilidade do ranking: o público só vê pontos e classificação quando o administrador mostra.
function rankingCard() {
  const on = game.rankingVisible !== false;
  return '<section class="card stack"><div class="row between"><h2>Visibilidade do ranking</h2><span class="pill ' + (on ? 'green' : 'rose') + '">' + (on ? 'Visível' : 'Oculto') + '</span></div>'
    + '<div class="rank-toggle" role="group" aria-label="Visibilidade do ranking">'
    + '<button type="button" data-action="rankHide" class="' + (on ? '' : 'is-active') + '" aria-pressed="' + !on + '">Hide ranking</button>'
    + '<button type="button" data-action="rankShow" class="' + (on ? 'is-active' : '') + '" aria-pressed="' + on + '">Show ranking</button></div>'
    + '<p class="muted small-note">' + (on ? 'O telão e os jogadores veem a classificação e os pontos acumulados.'
      : 'O telão e os jogadores não recebem pontos nem classificação. Os pontos continuam sendo calculados e você os vê aqui.') + '</p></section>';
}

// Miniatura do LED: o mesmo desenho do telão, em escala, com os dados que o admin já recebe (sem consulta extra).
function previewCard() {
  if (!game || game.phase === 'setup' || tab !== 'live') return '';
  return '<section class="card stack"><div class="row between"><h2>No LED agora</h2><span class="pill">' + scenes[game.scene] + '</span></div>'
    + '<div class="arena mini" aria-label="Miniatura do LED"><div class="led-bg" aria-hidden="true"></div><div class="stage-frame">' + ledPreview(game) + '</div></div></section>';
}

// Consumo estimado na Vercel (cada consulta ao servidor é uma execução da função).
// Números aproximados pelo ritmo das telas; o valor real fica no painel da Vercel (Usage).
function usageCard() {
  if (!game) return '';
  const live = !is(game.phase, 'setup', 'final');
  const players = game.baseMode === 'easy' ? game.roster.length : game.roster.filter(person => person.claimed).length;
  const led = live ? 60 : 20;
  const admin = is(game.phase, 'open', 'closed', 'draw') ? 55 : live ? 24 : 0;
  // Jogadores: 1 consulta compartilhada por segundo (CDN) + consultas próprias só quando a rodada muda.
  const shared = players ? (live ? 60 : 20) + 25 : 0;
  const own = live ? players * 4 : 0;
  const now = led + admin + shared + own;
  const before = led + admin + (players ? players * (live ? 60 : 20) + players * 25 : 0);
  const fmt = value => new Intl.NumberFormat('pt-BR').format(Math.round(value));
  return '<section class="card stack"><h2>Consumo estimado</h2>'
    + '<p class="usage"><b>~' + fmt(now) + '</b> execuções por minuto<br><span class="muted">~' + fmt(now * 60) + ' por hora, com ' + players + ' jogador' + (players === 1 ? '' : 'es') + ' conectado' + (players === 1 ? '' : 's') + '</span></p>'
    + (players >= 3 ? '<p class="muted small-note">Sem a otimização seriam ~' + fmt(before) + ' por minuto. Os celulares dividem uma mesma consulta guardada por 1 segundo na CDN.</p>' : '')
    + '<p class="muted small-note">Estimativa. O número real está no painel da Vercel, em Usage.</p></section>';
}

function linksCard() {
  return '<aside class="stack">' + previewCard() + rankingCard() + '<section class="card stack"><h2>Acesso à partida</h2><div class="row"><a class="button small" target="_blank" rel="noopener" href="' + address('led',game.id) + '">Abrir LED</a>'
    + '<a class="button small" target="_blank" rel="noopener" href="' + address('jogador',game.id) + '">Abrir jogador</a>' + button('Copiar link dos jogadores', 'copy', 'small') + '</div>'
    + (metadata.current === game.id ? '<span class="pill green">Partida selecionada para acesso direto</span>' : '<p class="muted">Selecione esta partida para quem entra pelo endereço principal.</p>' + button('Selecionar para jogadores', 'select'))
    + (game.baseMode === 'easy' ? '<hr class="rule"><div class="qr-box">' + qr(game.id) + '<b>QR Code da partida</b></div>' : '')
    + '</section>'
    + (tab === 'setup' && game.phase === 'setup' ? '<section class="card stack"><h2>Controle ao vivo</h2><p class="muted">Ao iniciar, a apresentação aparece no LED.</p>'
      + startButton() + '</section>' : '')
    + usageCard() + '</aside>';
}

function drawForm() {
  if (game.mode !== 'duel' || !is(game.phase, 'intro', 'ready')) return '';
  const pair = selectedPair || game.pair;
  return '<form class="stack" data-form="draw"><div class="fields"><label>Equipe A<select name="teamA" required>' + teamOptions(pair[0], 'Selecione')
    + '</select></label><label>Equipe B<select name="teamB" required>' + teamOptions(pair[1], 'Selecione') + '</select></label></div>'
    + '<div>' + button('Sortear jogadores', 'submit', 'primary') + '</div></form>';
}

const canRelease = () => game.baseMode === 'duel' ? game.phase === 'draw' : is(game.phase, 'intro', 'ready');
const unused = question => !game.used.includes(question.id);

// Liberar pergunta: pelo sorteio da partida, a próxima da lista escolhida, ou uma pergunta específica de QUALQUER deck.
function releaseForm() {
  if (!canRelease()) return '';
  const shuffling = game.shuffleDecks.length > 0;
  const scope = releaseDeck || (game.manual || shuffling ? 'all' : game.deck || 'all');
  const term = nameKey(releaseSearch);
  const found = metadata.questions.filter(question => unused(question) && (scope === 'all' || question.deck === scope)
    && (!term || nameKey(question.prompt).includes(term)));
  const shown = found.slice(0, 200);
  const auto = game.manual ? 'Próxima da lista escolhida' : game.shuffleDecks.length ? 'Sorteio entre os decks escolhidos' : 'Sorteio' + (game.deck ? ' no deck atual' : ' em todos os decks');
  return '<form class="stack" data-form="release"><div class="fields"><label>Pergunta de qual deck?<select name="releaseDeck"><option value=""' + (releaseDeck === '' ? ' selected' : '') + '>'
    + (game.manual || shuffling ? 'Todos os decks' : game.deck ? 'Deck atual (' + esc(deckName(game.deck)) + ')' : 'Todos os decks') + '</option>'
    + ((!game.manual && !shuffling && game.deck) ? '<option value="all"' + (releaseDeck === 'all' ? ' selected' : '') + '>Todos os decks</option>' : '')
    + decks().map(deck => '<option value="' + esc(deck.id) + '"' + (releaseDeck === deck.id ? ' selected' : '') + '>' + esc(deck.name) + '</option>').join('') + '</select></label>'
    + '<label>Buscar pergunta<input name="releaseSearch" type="search" value="' + esc(releaseSearch) + '" placeholder="Parte da pergunta"></label>'
    + '<label class="span">Pergunta<select name="question"><option value="">' + esc(auto) + '</option>'
    + shown.map(question => '<option value="' + esc(question.id) + '"' + (selectedQuestion === question.id ? ' selected' : '') + '>' + esc(question.prompt)
      + (scope === 'all' && question.deck ? ' · ' + esc(deckName(question.deck)) : '') + '</option>').join('') + '</select></label></div>'
    + (found.length > shown.length ? '<p class="muted small-note">Mostrando 200 de ' + found.length + ' perguntas. Use a busca para achar a que você quer.</p>' : '')
    + (game.manual ? '<p class="muted small-note">Uma pergunta que não está na lista entra como extra: não gasta nenhuma das perguntas escolhidas.</p>' : '')
    + '<div>' + button('Liberar pergunta', 'submit', 'primary') + '</div></form>';
}

// Decks durante o jogo: trocar de deck, sortear entre decks, ou trazer uma pergunta de outro deck (no formulário acima).
function decksCard() {
  if (game.phase === 'final' || game.phase === 'setup') return '';
  const total = id => metadata.questions.filter(question => question.deck === id).length;
  const left = id => metadata.questions.filter(question => question.deck === id && unused(question)).length;
  const shuffling = game.shuffleDecks.length > 0;
  const status = game.manual ? 'Escolha manual ativa: as perguntas saem na ordem da lista.'
    : shuffling ? 'Sorteando entre: ' + game.shuffleDecks.map(deckName).join(', ') + '.'
    : game.deck ? 'Deck atual: ' + deckName(game.deck) + ' (' + left(game.deck) + ' de ' + total(game.deck) + ' ainda não saíram).' : 'Todos os decks (sorteio geral).';
  if (game.manual) {
    return '<section class="card stack"><div class="row between"><h2>Decks e perguntas</h2><span class="pill">Escolha manual</span></div>'
      + '<p class="muted">' + esc(status) + ' Para trazer uma pergunta de outro deck, escolha-a no formulário "Liberar pergunta". Ela entra como extra e a lista continua inteira.</p>'
      + (canRelease() ? shuffleBlock(true) : '') + '</section>';
  }
  const pick = shuffleSel ?? new Set(shuffling ? game.shuffleDecks : decks().map(deck => deck.id));
  return '<section class="card stack"><div class="row between"><h2>Decks e perguntas</h2><span class="pill' + (shuffling ? ' rose' : '') + '">' + (shuffling ? 'Sorteio de decks' : 'Deck fixo') + '</span></div>'
    + '<p class="muted">' + esc(status) + ' Você pode mudar a qualquer momento: vale a partir da próxima pergunta.</p>'
    + '<div class="row deck-switch"><label class="grow">Trocar de deck<select name="deckNow"><option value="">Todos os decks</option>'
    + decks().map(deck => '<option value="' + esc(deck.id) + '"' + ((deckNowSel ?? (shuffling ? '' : game.deck)) === deck.id ? ' selected' : '') + '>' + esc(deck.name) + ' (' + left(deck.id) + '/' + total(deck.id) + ')</option>').join('') + '</select></label>'
    + '<div class="self-end">' + button('Usar este deck', 'deckUse', 'primary') + '</div></div>'
    + '<hr class="rule">' + shuffleBlock(false, pick) + '</section>';
}

function shuffleBlock(manual, pick = null) {
  const chosen = pick ?? shuffleSel ?? new Set(decks().map(deck => deck.id));
  const shuffling = game.shuffleDecks.length > 0;
  return '<div class="stack"><strong>Sortear entre decks</strong><p class="muted small-note">Sorteia um dos decks marcados (todos com a mesma chance) e, dentro dele, uma pergunta que ainda não saiu.</p>'
    + '<div class="pick-list deck-pick">' + decks().map(deck => '<label class="pick"><input type="checkbox" name="shuffleDeck" value="' + esc(deck.id) + '"' + (chosen.has(deck.id) ? ' checked' : '') + '><span><strong>' + esc(deck.name) + '</strong><small class="muted">' + deck.count + ' perguntas</small></span></label>').join('') + '</div>'
    + '<label class="check"><input type="checkbox" name="drawAnim"' + (game.drawAnimation ? ' checked' : '') + '> Mostrar a animação do sorteio no telão (dura 5 segundos; a pergunta só começa depois dela)</label>'
    + '<div class="row">' + (canRelease() ? button('Sortear e liberar agora', 'shuffleNow', 'primary') : '<span class="muted small-note">Para sortear agora, prepare a rodada.</span>')
    + (manual ? '' : shuffling ? button('Desligar o sorteio de decks', 'shuffleOff') : button('Sortear a cada pergunta', 'shuffleOn')) + '</div></div>';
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
    + startButton() + '</div></section>';
  const round = game.round;
  const drawn = game.drawn.map(id => game.roster.find(person => person.id === id)).filter(Boolean);
  const controls = [game.scene === 'neutral' ? button('Voltar à cena da rodada', 'restore') : button('Exibir tela neutra', 'neutral')];
  if (game.phase === 'open') controls.unshift(button('Fechar respostas', 'close'));
  if (game.phase === 'closed') controls.unshift(button('Liberar resultado', 'reveal', 'primary'));
  // Arena: etapa atual, rodadas da etapa e passagem para a próxima etapa.
  const arena = game.arena;
  const stageDone = arena && arena.round >= (arena.stages[arena.stage]?.rounds || 0);
  const hasNextStage = arena && arena.stage + 1 < arena.total;
  if (game.phase === 'revealed' && (!game.manual || game.roundNumber - game.bonus < game.custom.length) && !stageDone) {
    controls.unshift(button(game.mode === 'duel' ? 'Preparar próximo duelo' : 'Preparar próxima pergunta', 'next', 'primary'));
  }
  // Ações que não têm volta ficam separadas, longe de "Preparar próxima pergunta", e pedem confirmação.
  const critical = [];
  if (arena && hasNextStage && is(game.phase, 'intro', 'ready', 'revealed')) {
    critical.push(button('Próxima etapa: ' + modes[arena.stages[arena.stage + 1].mode], 'nextStage', stageDone ? 'primary' : ''));
  }
  const stageInfo = arena ? '<p class="stage-info"><strong>Etapa ' + (arena.stage + 1) + ' de ' + arena.total + ': ' + modes[game.mode] + '</strong>, rodada '
    + Math.min(arena.round, arena.stages[arena.stage].rounds) + ' de ' + arena.stages[arena.stage].rounds
    + (stageDone ? (hasNextStage ? '. Etapa concluída: avance para a próxima.' : '. Última etapa concluída: encerre a partida.') : '') + '</p>' : '';
  // Todos por um: equipe da vez e quem responde por ela.
  const turnPerson = game.turn && game.roster.find(person => person.id === game.turn.player);
  const turnInfo = turnPerson ? '<p class="stage-info">Vez da equipe <strong>' + esc(teamName(game, game.turn.team)) + '</strong>, responde <strong>' + esc(turnPerson.name) + '</strong>.</p>' : '';
  if (game.phase !== 'final') critical.push(button('Encerrar partida', 'end', 'danger'));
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
    + releaseForm() + '<div class="row">' + controls.join('') + '</div>' + (timing ? '<hr class="rule">' + timing : '')
    + (critical.length ? '<div class="critical-zone"><span class="critical-label">Ações sem volta</span><div class="row">' + critical.join('') + '</div></div>' : '') + '</section>'
    + decksCard()
    + (round ? '<section class="card stack"><div class="row between"><span class="font-semibold text-team-a">Rodada ' + game.roundNumber + '</span><span class="pill">'
      + (round.pending ? 'Sorteando no telão' : round.answered + ' / ' + round.total + ' responderam') + '</span></div><h2>' + esc(round.prompt) + '</h2>'
      + (round.pending ? '<p class="muted small-note">O telão está sorteando o deck. Você já vê a pergunta; os jogadores só veem quando a animação termina e o tempo começa.</p>' : '') + options(round)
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
        + '<button role="tab" data-action="cadastroTab" aria-selected="' + (tab === 'cadastroTab') + '">Jogadores cadastrados</button>'
        + '<button role="tab" data-action="bankTab" aria-selected="' + (tab === 'bankTab') + '">Banco de perguntas</button></div>'
        + '<div class="dashboard">' + (tab === 'setup' ? setupMain() : tab === 'bankTab' ? questionBank() : tab === 'cadastroTab' ? cadastroPanel() : liveMain()) + linksCard() + '</div>'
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
    clearTimeout(poller);
    if (game) schedulePoll();
  } catch (error) {
    if (error.status === 401) {
      clearTimeout(poller);
      loginPage('admin', id, load);
      return;
    }
    app.innerHTML = topbar() + '<main class="wrap"><p>' + esc(error.message) + '</p><a href="/admin" class="button">Voltar às partidas</a></main>';
  }
}

// Ritmo da consulta: 1,1 s com pergunta aberta ou sorteio (contagem de respostas ao vivo), 2,5 s entre
// rodadas, 5 s com a aba em segundo plano. Menos execuções na Vercel sem atrasar o controle.
function schedulePoll() {
  clearTimeout(poller);
  const delay = document.hidden || game?.phase === 'setup' ? 5000 : game && is(game.phase, 'open', 'closed', 'draw') ? 1100 : 2500;
  poller = setTimeout(() => poll().finally(schedulePoll), delay);
}

async function poll() {
  if (polling || busy || !game) return;
  polling = true;
  const startingMutation = mutation;
  try {
    const update = await api('admin/' + game.id);
    if (!busy && startingMutation === mutation && stableKey(update) !== stableKey(game)) {
      // Na preparação a página não se redesenha (não atrapalha quem está digitando), exceto quando a
      // partida é iniciada em outro lugar (outra aba ou outro administrador): aí vai para o controle ao vivo.
      if (game.phase === 'setup' && update.phase === 'setup') return;
      const started = game.phase === 'setup' && update.phase !== 'setup';
      game = update;
      if (started) tab = 'live';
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
    if (action === 'cadastro') {
      const name = String(input.name || '').trim();
      const clash = cadastroMatch(name, editingCadastro);
      if (clash) {
        inform('Já existe um jogador cadastrado com o nome "' + clash.name + '".', true);
        return;
      }
      const photo = await photoData(input.photo);
      const body = editingCadastro
        ? { update:editingCadastro, name, ...(input.noPhoto ? { photo:'' } : photo !== undefined ? { photo } : {}) }
        : { name, photo };
      Object.assign(metadata, await api('admin/cadastro', body));
      inform(editingCadastro ? 'Jogador atualizado.' : 'Jogador cadastrado.');
      editingCadastro = '';
      render();
      return;
    }
    if (action === 'editBank') {
      const result = await api('admin/questions', { update:editingQuestion, ...inputQuestion(data), deck:input.deck || '' });
      Object.assign(metadata, { questions:result.questions, decks:result.decks });
      editingQuestion = '';
      render();
      inform('Pergunta atualizada.');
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
      if (action === 'configure') {
        payload = { ...input, duration:Number(input.duration) };
        // Quantidade só existe com escolha manual de perguntas; sem o campo, não manda nada.
        if ('count' in input) payload.count = Number(input.count);
      }
      if (action === 'addCustom') payload = inputQuestion(data);
      if (action === 'importDeck') payload = { deck:input.deck, count:Number(input.count) };
      if (action === 'setDuration') payload = { duration:Number(input.duration) };
      if (action === 'addPlayer' || action === 'editPlayer') {
        payload = { name:input.name, team:input.team, photo:await photoData(input.photo), id:editing };
      }
      if (action === 'addRegistered') payload = { ids:data.getAll('ids'), team:input.team };
      if (action === 'addPlayer') {
        // Conferência dupla: se o nome já está no cadastro, avisa antes de seguir (o servidor reaproveita o cadastro e a foto salva).
        const clash = cadastroMatch(input.name);
        if (clash && !await ask({ title:'Este jogador já está cadastrado', body:'"' + clash.name + '" já existe no cadastro' + (clash.photo ? ', com foto salva' : '') + '. Usar o cadastro existente em vez de criar outro?', confirm:'Usar o cadastro' })) return;
      }
      if (action === 'import' && game.roster.length && !await ask({ title:'Substituir os jogadores?', body:'Os jogadores e equipes desta partida serão trocados pelos da partida escolhida.', confirm:'Substituir', danger:true })) return;
      if (!await send(action, payload)) return;
      // Jogador digitado na partida entra no cadastro sozinho: atualiza a lista.
      if (['addPlayer', 'addRegistered'].includes(action)) metadata = await api('admin');
    }
    editing = '';
    render();
    if (action === 'import') inform('Jogadores reaproveitados. Confira as equipes antes de iniciar.');
    else if (action === 'importDeck') inform('Perguntas adicionadas do deck.');
    else if (action === 'deck') inform('Deck criado.');
    else if (action === 'setDuration') inform('Tempo salvo: ' + game.duration + ' segundos a partir da próxima pergunta.');
    else if (action === 'addRegistered') inform('Jogadores adicionados à partida.');
    else if (['configure','bank','addTeam','addPlayer','editPlayer','addCustom'].includes(action)) inform('Alterações salvas.');
  } catch (error) {
    inform(error.message, true);
  } finally {
    busy = false;
    submit.disabled = false;
  }
}

// Placar atual em linhas curtas, para a janela de confirmação.
function standings() {
  return game.ranking.slice(0, 4).map(item => item.rank + 'º ' + item.name + ': ' + item.score + ' pts');
}

// Janela de confirmação de cada ação sensível (false = cancelada).
async function confirmAction(action, value) {
  if (action === 'end') {
    const arena = game.arena;
    return ask({
      title: 'Encerrar a partida?', danger: true, confirm: 'Encerrar partida',
      body: 'O LED mostra o placar final e os jogadores não respondem mais. Não dá para desfazer.',
      details: ['Rodada ' + game.roundNumber + (arena ? ', etapa ' + (arena.stage + 1) + ' de ' + arena.total : ''),
        ...(game.round && game.phase === 'open' ? ['Há uma pergunta aberta: ela será descartada.'] : []), ...standings()],
    });
  }
  if (action === 'nextStage') {
    const arena = game.arena;
    const current = arena.stages[arena.stage];
    const next = arena.stages[arena.stage + 1];
    const played = Math.min(arena.round, current.rounds);
    return ask({
      title: 'Avançar para a etapa ' + (arena.stage + 2) + ': ' + modes[next.mode] + '?', confirm: 'Avançar etapa', danger: played < current.rounds,
      body: 'A etapa atual (' + modes[game.mode] + ') termina aqui e o LED mostra a apresentação da próxima. Não dá para voltar.',
      details: [played < current.rounds ? 'Atenção: a etapa atual ainda tem rodadas. Jogadas ' + played + ' de ' + current.rounds + '.' : 'Etapa atual concluída: ' + played + ' de ' + current.rounds + ' rodadas.',
        'Próxima: ' + next.rounds + ' rodada' + (next.rounds === 1 ? '' : 's') + ' de ' + modes[next.mode] + '.', ...standings()],
    });
  }
  const simple = {
    importLast: game?.roster.length && ['Substituir os jogadores?', 'Os jogadores e equipes desta partida serão trocados pelos da última partida.', 'Substituir', true],
    removePlayer: ['Remover este jogador?', 'Ele sai da partida junto com os pontos.', 'Remover', true],
    deleteBank: ['Excluir esta pergunta?', 'Ela sai do banco de perguntas.', 'Excluir', true],
    removeCustom: ['Excluir esta pergunta?', 'Ela sai das perguntas desta partida.', 'Excluir', true],
    resetPlayer: ['Liberar este perfil?', 'O aparelho atual perde o acesso e o perfil pode ser escolhido em outro dispositivo.', 'Liberar perfil', false],
    deleteDeck: ['Excluir o deck "' + deckName(value) + '"?', 'O deck e todas as perguntas dele serão excluídos. Isso não pode ser desfeito.', 'Excluir deck', true],
    cadastroRemove: ['Remover do cadastro?', 'O jogador e a foto saem do cadastro. As partidas que já usam esse jogador não mudam.', 'Remover', true],
    selClear: ['Limpar a seleção?', 'As perguntas escolhidas saem da lista desta partida. O banco de perguntas não muda.', 'Limpar seleção', true],
    removeTeam: ['Remover a equipe?', 'Os jogadores dela ficam sem equipe.', 'Remover', true],
    close: ['Fechar as respostas agora?', 'Quem ainda não respondeu fica sem pontos nesta rodada.', 'Fechar respostas', false],
  }[action];
  if (!simple) return true;
  const [title, body, confirm, danger] = simple;
  return ask({ title, body, confirm, danger });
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
  if (['setup','live','bankTab','cadastroTab'].includes(action)) {
    tab = action;
    render();
    return;
  }
  if (action === 'deckUse') {
    const deck = app.querySelector('[name=deckNow]').value;
    deckNowSel = null;
    if (await send('setDeck', { deck })) inform(deck ? 'Deck trocado para ' + deckName(deck) + '. Vale a partir da próxima pergunta.' : 'Agora as perguntas saem de todos os decks.');
    render();
    return;
  }
  if (['shuffleOn', 'shuffleOff', 'shuffleNow'].includes(action)) {
    const picked = [...app.querySelectorAll('[name=shuffleDeck]:checked')].map(box => box.value);
    shuffleSel = new Set(picked);
    if (action !== 'shuffleOff' && picked.length < 2) {
      inform('Marque pelo menos 2 decks para sortear entre eles.', true);
      return;
    }
    if (action === 'shuffleNow') {
      if (await send('release', { decks:picked })) {
        const asked = metadata.questions.find(question => question.prompt === game.round?.prompt);
        inform('Pergunta sorteada' + (asked?.deck ? ' do deck ' + deckName(asked.deck) : '') + '.');
      }
    } else if (await send('setDeckShuffle', { decks:action === 'shuffleOn' ? picked : [] })) {
      inform(action === 'shuffleOn' ? 'A cada pergunta, o deck será sorteado entre os ' + picked.length + ' marcados.' : 'Sorteio de decks desligado.');
    }
    render();
    return;
  }
  if (action === 'rankShow' || action === 'rankHide') {
    if (await send('ranking', { visible:action === 'rankShow' })) inform(action === 'rankShow' ? 'Ranking visível no telão e nos jogadores.' : 'Ranking oculto do público.');
    render();
    return;
  }
  if (action === 'manualOn' || action === 'manualOff') {
    if (await send('configure', { title:game.title, manual:action === 'manualOn', ...(action === 'manualOn' && game.baseMode !== 'arena' ? { count:game.count || 10 } : {}) })) {
      inform(action === 'manualOn' ? 'Escolha manual ligada. Escolha as perguntas no banco.' : 'Voltou ao sorteio automático.');
    }
    render();
    return;
  }
  if (['selAdd', 'selRemove', 'selUp', 'selDown'].includes(action)) {
    const ids = game.custom.map(question => question.id);
    if (action === 'selAdd') {
      if (planned() && ids.length >= planned()) {
        inform('A seleção já tem ' + planned() + ' pergunta' + (planned() === 1 ? '' : 's') + '. Remova uma antes de escolher outra.', true);
        return;
      }
      ids.push(value);
    }
    if (action === 'selRemove') ids.splice(ids.indexOf(value), 1);
    if (['selUp', 'selDown'].includes(action)) {
      const from = Number(value);
      const to = action === 'selUp' ? from - 1 : from + 1;
      if (to < 0 || to >= ids.length) return;
      [ids[from], ids[to]] = [ids[to], ids[from]];
    }
    await send('setSelection', { ids });
    render();
    return;
  }
  if (action === 'selMore') {
    selLimit += 20;
    render();
    return;
  }
  if (action === 'editQuestion' || action === 'cancelEditQuestion') {
    editingQuestion = action === 'editQuestion' ? value : '';
    render();
    if (editingQuestion) app.querySelector('[data-form=editBank] input[name=prompt]').focus();
    return;
  }
  if (action === 'cadastroEdit' || action === 'cadastroCancel') {
    editingCadastro = action === 'cadastroEdit' ? value : '';
    render();
    if (editingCadastro) app.querySelector('[data-form=cadastro] input[name=name]').focus();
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
  if (!await confirmAction(action, value)) return;
  let name;
  if (action === 'renameDeck') {
    name = prompt('Novo nome do deck', deckName(value))?.trim();
    if (!name || name === deckName(value)) return;
  }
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
    } else if (action === 'selClear') {
      if (!await send('setSelection', { ids:[] })) return;
    } else if (action === 'cadastroRemove') {
      Object.assign(metadata, await api('admin/cadastro', { remove:value }));
      if (editingCadastro === value) editingCadastro = '';
    } else if (action === 'renameDeck') {
      Object.assign(metadata, await api('admin/decks', { rename:value, name }));
      inform('Deck renomeado.');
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

export function startAdmin(renderLed) {
  if (renderLed) ledPreview = renderLed;
  document.addEventListener('visibilitychange', () => { if (game && !document.hidden) schedulePoll(); });
  app.addEventListener('submit', handleForm);
  app.addEventListener('click', handleClick);
  app.addEventListener('change', event => {
    if (event.target.name === 'question') selectedQuestion = event.target.value;
    if (event.target.dataset.stage !== undefined && arenaDraft) {
      const stage = arenaDraft[Number(event.target.dataset.stage)];
      const field = event.target.dataset.field;
      stage[field] = field === 'rounds' ? Number(event.target.value) : event.target.value;
    }
    if (event.target.name === 'releaseDeck') {
      releaseDeck = event.target.value;
      selectedQuestion = '';
      render();
    }
    if (event.target.name === 'drawAnim') {
      send('drawAnimation', { enabled:event.target.checked }).then(() => render());
    }
    if (event.target.name === 'deckNow') deckNowSel = event.target.value;
    if (event.target.name === 'shuffleDeck') shuffleSel = new Set([...app.querySelectorAll('[name=shuffleDeck]:checked')].map(box => box.value));
    if (event.target.name === 'selDeck') {
      selDeck = event.target.value;
      selLimit = 20;
      render();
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
  // Busca no banco e no cadastro: filtra enquanto digita, sem perder o foco do campo.
  app.addEventListener('input', event => {
    const field = event.target;
    // Aviso de nome repetido enquanto digita (cadastro e jogador novo na partida).
    if (field.dataset.dupCheck !== undefined) {
      const warning = field.form.querySelector('[data-dup]');
      const clash = cadastroMatch(field.value, field.dataset.dupCheck === 'game' ? '' : field.dataset.dupCheck);
      warning.hidden = !clash;
      warning.textContent = clash ? 'Já existe "' + clash.name + '" no cadastro' + (field.dataset.dupCheck === 'game' ? '. Ao adicionar, o cadastro existente (com a foto salva) será usado.' : '. Use outro nome ou edite o jogador existente.') : '';
      return;
    }
    if (!['bankSearch', 'cadastroSearch', 'selSearch', 'releaseSearch'].includes(field.name)) return;
    if (field.name === 'bankSearch') {
      bankSearch = field.value;
      bankLimit = 40;
    } else if (field.name === 'selSearch') {
      selSearch = field.value;
      selLimit = 20;
    } else if (field.name === 'releaseSearch') {
      releaseSearch = field.value;
    } else {
      cadastroSearch = field.value;
    }
    const caret = field.selectionStart;
    const checked = [...app.querySelectorAll('[name=ids]:checked')].map(box => box.value);
    render();
    for (const box of app.querySelectorAll('[name=ids]')) box.checked = checked.includes(box.value);
    const again = app.querySelector('[name=' + field.name + ']');
    again?.focus();
    again?.setSelectionRange(caret, caret);
  });
  load();
}
