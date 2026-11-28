import { startAdmin } from './admin.js';
import { app, api, esc, inform, logo, topbar, loginPage, modes, avatar, teamName, timer, updateTimers, options, scoreList, timeText, qr, stableKey, icon, timeUp } from './ui.js';

const mode = location.pathname.split('/')[1];
const pinned = new URLSearchParams(location.search).get('partida') || '';
const role = mode === 'led' ? 'led' : 'player';
let gameId = pinned;
let view;
let token = '';
let working = false;
let loading = false;
let loggedOut = false;
let ledAuthChecked = false;
let mutation = 0;
let failure = '';
let checkedAt = 0;
let lastDraw;
let page = 0;

function home() {
  app.innerHTML = topbar('<a href="/led" class="button small">Painel de LED</a><a href="/admin" class="button small">Administração</a>')
    + '<main class="wrap"><section class="hero"><div class="hero-copy"><span class="eyebrow">Game quiz ao vivo</span><h1>Quiz na Área</h1><p class="muted">Entre na partida e acompanhe as perguntas no seu dispositivo.</p>'
    + '<a class="button primary" href="/jogador">Entrar como jogador</a></div><div class="hero-art">' + logo() + '</div></section></main>';
}

function setupLed() {
  if (document.getElementById('arena')) return;
  document.body.classList.add('led-page');
  loadFx().then(fx => fx?.startBackground(document.querySelector('.fx-canvas')));
  app.innerHTML = topbar('<button type="button" class="small" data-full>Tela cheia</button><button type="button" class="small" data-logout>Sair</button>')
    + '<main class="led-wrap"><div class="arena" id="arena" aria-label="Transmissão do quiz"><canvas class="fx-canvas" aria-hidden="true"></canvas><div id="stage"></div></div></main>';
}

function duelOnAir(game, animate) {
  const pair = game.drawn.map(id => game.roster.find(person => person.id === id)).filter(Boolean);
  if (pair.length !== 2) return '';
  return '<div class="duel-grid' + (animate ? ' animate' : '') + '">' + pair.map(person => '<div class="duel-person">' + avatar(person) + '<strong>'
    + esc(person.name) + '</strong><span>' + esc(teamName(game, person.team)) + '</span></div>').join('<b>VS</b>') + '</div>';
}

// Equipes em cena: as duas equipes com jogadores ou, no Duelo 1x1, as equipes dos sorteados.
function stageTeams(game) {
  const drawnTeams = game.drawn.map(id => game.roster.find(person => person.id === id)?.team).filter(Boolean);
  if (drawnTeams.length === 2 && drawnTeams[0] !== drawnTeams[1]) return drawnTeams.map(id => game.teams.find(team => team.id === id));
  const filled = game.teams.filter(team => game.roster.some(person => person.team === team.id));
  return filled.length === 2 ? filled : null;
}

// Raio ⚡ da referência: lâmina superior, degrau (onde a logo pousa) e lâmina inferior,
// com o degradê das equipes (ciano → violeta → magenta), camada de brilho e núcleo claro.
const BOLT_SHAPE = '168,0 194,0 84,262 186,262 96,900 146,302 34,302';
const bolt = '<div class="bolt-wrap" aria-hidden="true"><svg class="bolt" viewBox="0 0 240 900" preserveAspectRatio="none">'
  + '<defs><linearGradient id="bolt-fill" x1="0" y1="0" x2="0" y2="1">'
  + '<stop offset="0" stop-color="#7fe9ff"/><stop offset=".34" stop-color="#8b7bff"/><stop offset=".62" stop-color="#b45cf5"/><stop offset="1" stop-color="#fb58d3"/></linearGradient>'
  + '<filter id="bolt-blur" x="-80%" y="-4%" width="260%" height="108%"><feGaussianBlur stdDeviation="10"/></filter></defs>'
  // fill no próprio SVG: url(#id) dentro do CSS externo aponta para o arquivo .css, não para a página.
  + '<polygon class="bolt-glow" points="' + BOLT_SHAPE + '" fill="url(#bolt-fill)" filter="url(#bolt-blur)"/>'
  + '<polygon class="bolt-body" points="' + BOLT_SHAPE + '" fill="url(#bolt-fill)"/>'
  + '<polyline class="bolt-core" points="181,0 62,282 166,282 96,900"/></svg></div>';

function teamScore(game, team) {
  return game.roster.filter(person => person.team === team.id).reduce((sum, person) => sum + person.score, 0);
}

// Cores de cada lado do telão (Equipe A à esquerda em ciano, Equipe B à direita em magenta).
const tone = {
  a: { text:'text-team-a', ring:'[&_.avatar]:border-team-a!', box:'border-team-a bg-team-a-deep', pill:'border-team-a text-team-a', panel:'bg-team-a/15 outline-[.25cqw] outline-team-a/60' },
  b: { text:'text-team-b-soft', ring:'[&_.avatar]:border-team-b!', box:'border-team-b bg-team-b-deep', pill:'border-team-b text-team-b-soft', panel:'bg-team-b/15 outline-[.25cqw] outline-team-b/60' },
};

// Silhueta na cor da equipe quando o jogador não tem foto (como na referência).
function stageAvatar(person) {
  if (person.photo) return avatar(person);
  return '<div class="avatar silhouette" aria-hidden="true"><svg viewBox="0 0 40 40"><circle class="head" cx="20" cy="15.5" r="7"/>'
    + '<path class="body" d="M7 40c1.2-9.5 6.6-14.5 13-14.5S31.8 30.5 33 40z"/></svg></div>';
}

// Grade da referência: até 3 jogadores em linha, até 6 em 3 colunas, até 10 em 5 colunas.
function memberGrid(count) {
  if (count > 6) return { cols:'grid-cols-5', item:'w-[6.2cqw] [&_.avatar]:size-[5.2cqw]! [&_span]:text-[1.2cqw]' };
  if (count > 3) return { cols:'grid-cols-3', item:'w-[9cqw] [&_.avatar]:size-[6.6cqw]! [&_span]:text-[1.4cqw]' };
  return { cols:'grid-flow-col', item:'w-[9cqw] [&_.avatar]:size-[7.2cqw]! [&_span]:text-[1.5cqw]' };
}

// Marcas do resultado: quem acertou ou venceu cresce; quem errou recua e perde a cor.
const marks = {
  hit: { li:'is-hit', label:'<em class="not-italic rounded-full bg-hit px-[.7cqw] text-[1.1cqw] font-extrabold text-[#062c20]">Acertou</em>' },
  win: { li:'is-hit is-win', label:'<em class="not-italic rounded-full bg-hit px-[.9cqw] text-[1.3cqw] font-extrabold text-[#062c20]">Venceu</em>' },
  miss: { li:'is-miss', label:'<em class="not-italic rounded-full bg-[#b3324f] px-[.7cqw] text-[1.1cqw] font-extrabold text-white">Errou</em>' },
};

function stageMember(person, mark, item) {
  const state = marks[mark];
  return '<li class="member grid justify-items-center gap-[.35cqw] [&_.avatar]:border-[.22cqw]! ' + item + (state ? ' ' + state.li : '') + '">'
    + stageAvatar(person) + '<span class="max-w-full truncate font-bold">' + esc(person.name) + '</span>' + (state ? state.label : '') + '</li>';
}

function teamStage(game, teams) {
  const { scene, round } = game;
  const status = new Map((round?.status || []).map(item => [item.id, item]));
  const members = team => {
    const people = game.roster.filter(person => person.team === team.id);
    return round && ['question', 'result'].includes(scene) ? people.filter(person => status.has(person.id)) : people;
  };
  const title = (team, side, size = 'text-[4cqw]') => '<h2 class="font-display font-normal uppercase tracking-wide ' + size + '! ' + tone[side].text + '">' + esc(team.name) + '</h2>';
  const shell = 'scene stage font-sans grid! grid-rows-[minmax(0,1fr)]! place-items-stretch! gap-[2cqw]!';

  if (scene === 'question') {
    const column = (team, side) => {
      const people = members(team);
      const done = people.filter(person => status.get(person.id)?.answered).length;
      const mirror = side === 'b' ? ' [direction:rtl]' : '';
      return '<div class="side grid min-w-0 content-start justify-items-center gap-[1.4cqw]"><div class="flex items-center gap-[1.2cqw]' + mirror + '">' + title(team, side, 'text-[3cqw]')
        + '<div class="answer-count [direction:ltr] flex items-baseline rounded-full border-[.22cqw] px-[1.3cqw] py-[.3cqw] font-display ' + tone[side].pill + '" aria-label="' + done + ' de ' + people.length + ' responderam">'
        + '<b class="text-[3cqw] font-normal">' + done + '</b><span class="text-[1.6cqw]">/' + people.length + '</span></div></div>'
        + '<ul class="m-0 grid w-full list-none content-start p-0 ' + (people.length > 6 ? 'gap-[.45cqw] [&_.avatar]:size-[3.3cqw]!' : 'gap-[.7cqw] [&_.avatar]:size-[3.8cqw]!') + mirror + '">' + people.map(person => {
          const answered = status.get(person.id)?.answered;
          return '<li class="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-[.9cqw] [&_.avatar]:text-[1.3cqw]!">' + avatar(person)
            + '<span class="truncate text-start text-[1.45cqw] font-semibold [direction:ltr]">' + esc(person.name) + '</span>'
            + '<i class="grid w-[2.4cqw] place-items-center not-italic [&_svg]:size-[2.1cqw] ' + (answered ? 'text-hit' : 'animate-pulse text-haze') + '">'
            + icon(answered ? 'check' : 'wait', answered ? 'Respondeu' : 'Aguardando') + '</i></li>';
        }).join('') + '</ul></div>';
    };
    const expired = game.phase !== 'open' && round.answered < round.total;
    const clock = game.phase === 'open'
      ? '<div class="timer-ring" data-start="' + round.start + '" data-deadline="' + round.deadline + '"><b></b><span>tempo</span></div>'
      : '<div class="timer-ring closed"><b>0</b><span>' + (expired ? 'esgotado' : 'encerrado') + '</span></div>';
    return '<section class="' + shell + ' grid-cols-[20cqw_minmax(0,1fr)_20cqw]! px-[3cqw]! py-[2.4cqw]!">' + column(teams[0], 'a')
      + '<div class="stage-main relative grid min-w-0 content-center justify-items-center gap-[1.6cqw]">'
      + '<div class="flex items-center gap-[1.2cqw] font-display text-[3.4cqw] uppercase [&_img]:w-[5.5cqw]!">' + logo() + '<span>Quiz na Área</span></div>'
      + '<h1 class="text-[3.6cqw]! font-extrabold leading-tight tracking-tight">' + esc(round.prompt) + '</h1>'
      + '<div class="w-full [&_.answer-grid]:gap-[1.3cqw]! [&_.option]:min-h-[6.4cqw]! [&_.option]:text-[2.9cqw]! [&_.option_b]:text-[2.4cqw]">' + options(round) + '</div>' + clock
      + (expired ? timeUp('on-stage') : '') + '</div>'
      + column(teams[1], 'b') + '</section>';
  }

  const showScore = scene === 'result' || scene === 'final';
  const scores = teams.map(team => teamScore(game, team));
  const leader = scores[0] === scores[1] ? -1 : scores[0] > scores[1] ? 0 : 1;
  const winner = round?.outcome?.type === 'winner' ? round.outcome.player : '';
  const side = (team, key, index) => {
    const people = members(team);
    const grid = memberGrid(people.length);
    const mark = person => scene !== 'result' ? '' : person.id === winner ? 'win' : status.get(person.id)?.correct ? 'hit' : 'miss';
    // Final: só a equipe vencedora fica com fundo colorido; a perdedora apaga (sem cor, opaca).
    const standing = scene !== 'final' || leader === -1 ? '' : leader === index ? ' is-champion ' + tone[key].panel : ' is-loser';
    return '<div class="side side-' + key + ' relative z-[1] grid min-w-0 content-start justify-items-center gap-[2.6cqw] rounded-[2cqw] p-[1cqw]' + standing + '" data-team="' + esc(team.id) + '">'
      + '<div class="team-box grid w-full max-w-[28cqw] justify-items-center gap-[.2cqw] rounded-[1.2cqw] border-[.2cqw] px-[1.5cqw] py-[1.2cqw] ' + tone[key].box + '">'
      + title(team, key, 'text-[3.6cqw]')
      + (showScore ? '<b class="score font-display text-[4cqw] font-normal leading-none tabular-nums" data-score="' + scores[index] + '">' + scores[index] + '</b><span class="text-[1.3cqw] text-haze">pontos</span>' : '')
      + '</div><ul class="cloud m-0 grid list-none justify-center gap-x-[.7cqw] gap-y-[1.6cqw] p-0 ' + grid.cols + ' ' + tone[key].ring + '">'
      + people.map(person => stageMember(person, mark(person), grid.item)).join('') + '</ul></div>';
  };
  // Logo pousa no degrau do raio; sombra só na apresentação.
  let core = logo('stage-logo w-[20cqw]!' + (scene === 'intro' ? '' : ' filter-none!'));
  let caption = '';
  if (scene === 'intro') caption = '<p class="text-[1.4cqw] text-haze">' + modes[game.mode] + '</p><p class="text-[2.2cqw] font-extrabold">' + esc(game.title) + '</p>';
  if (scene === 'result') {
    caption = '<p class="text-[1.4cqw] text-haze">Resposta correta</p><p class="correct-answer text-[3.2cqw] font-extrabold leading-tight text-hit">' + esc(round.options[round.correct]) + '</p>';
    const outcome = round.outcome;
    if (outcome?.type === 'winner') {
      const person = game.roster.find(person => person.id === outcome.player);
      caption += '<p class="text-[2.2cqw] font-extrabold">Vitória de ' + esc(person.name) + '</p><p class="text-[1.4cqw] text-haze">'
        + esc(teamName(game, person.team)) + ', em ' + timeText(outcome.elapsed) + '</p>';
    } else if (outcome?.type === 'tie') caption += '<p class="text-[2.2cqw] font-extrabold">Empate em ' + timeText(outcome.elapsed) + '</p>';
    else if (outcome) caption += '<p class="text-[2.2cqw] font-extrabold text-haze">Sem vencedor</p>';
  }
  if (scene === 'final') {
    caption = '<p class="text-[1.4cqw] text-haze">Resultado final</p><p class="final-call font-display text-[3.4cqw] uppercase leading-none ' + (leader === -1 ? '' : tone[leader ? 'b' : 'a'].text) + '">'
      + (leader === -1 ? 'Empate' : 'Vitória de ' + esc(teams[leader].name)) + '</p>';
  }
  // A legenda fica numa placa escura para continuar legível sobre a lâmina inferior do raio.
  if (caption) core += '<div class="caption grid justify-items-center gap-[.3cqw] rounded-[1.2cqw] bg-stage/85 px-[1.6cqw] py-[.9cqw] text-center [&_p]:m-0">' + caption + '</div>';
  return '<section class="' + shell + ' scene-' + scene + ' grid-cols-[minmax(0,1fr)_24cqw_minmax(0,1fr)]! px-[3cqw]! py-[3cqw]!">' + bolt
    + side(teams[0], 'a', 0)
    + '<div class="stage-center relative z-[1] grid content-start justify-items-center pt-[15.5cqw]">'
    + '<div class="stage-core grid justify-items-center gap-[1cqw]">' + core + '</div></div>'
    + side(teams[1], 'b', 1) + '<div class="flash" aria-hidden="true"></div></section>';
}

function ledContent(game) {
  if (!game) return '<section class="scene single"><div class="intro-brand">' + logo('stage-logo') + '<p>Aguardando a seleção de uma partida.</p></div></section>';
  const { scene, round } = game;
  if (scene === 'neutral') return '<section class="scene single">' + logo('stage-logo') + '</section>';
  const teams = stageTeams(game);
  if (teams && ['intro', 'question', 'result', 'final'].includes(scene) && (scene !== 'question' || round)) return teamStage(game, teams);
  if (scene === 'intro') {
    const list = game.teams.map(team => '<span>' + esc(team.name) + '</span>').join('');
    return '<section class="scene single"><div class="intro-layout"><div class="intro-brand">' + logo('stage-logo')
      + '<span class="eyebrow">' + modes[game.mode] + '</span><h1>' + esc(game.title) + '</h1>' + (list ? '<div class="stage-teams">' + list + '</div>' : '')
      + '</div>' + (game.mode === 'easy' ? '<div class="qr-box">' + qr(game.id) + '<b>Escaneie para jogar</b></div>' : '') + '</div></section>';
  }
  const head = title => '<div class="scene-head">' + logo() + '<div class="eyebrow">' + title + '</div></div>';
  if (scene === 'draw') {
    const animate = game.drawAt !== lastDraw && Date.now() - game.drawAt < 4500;
    lastDraw = game.drawAt;
    return '<section class="scene">' + head('Sorteio · Duelo 1x1') + '<div class="scene-content">' + duelOnAir(game, animate) + '</div></section>';
  }
  if (scene === 'standby') return '<section class="scene single"><div class="intro-brand">' + logo('stage-logo') + '<p>Aguardando a próxima rodada</p></div></section>';
  if (scene === 'question') {
    return '<section class="scene">' + head('Rodada ' + game.roundNumber) + '<div class="scene-content"><h1>' + esc(round.prompt) + '</h1>'
      + options(round) + (game.phase === 'open' ? timer(round) : round.answered < round.total ? timeUp('on-stage') : '<p>Respostas encerradas</p>') + '</div></section>';
  }
  const outcome = round?.outcome;
  let result = '';
  if (scene === 'result' && outcome) {
    if (outcome.type === 'winner') {
      const person = game.roster.find(person => person.id === outcome.player);
      result = '<h2 class="winner-title">Vitória de ' + esc(person.name) + '</h2><p>' + esc(teamName(game, person.team)) + ' · ' + timeText(outcome.elapsed) + '</p>';
    } else if (outcome.type === 'tie') result = '<h2>Empate · ' + timeText(outcome.elapsed) + '</h2>';
    else result = '<h2>Sem vencedor</h2>';
  }
  const size = result ? 4 : 7;
  const pages = Math.max(1, Math.ceil(game.ranking.length / size));
  return '<section class="scene">' + head(scene === 'final' ? 'Resultado final' : 'Resultado da rodada')
    + '<div class="scene-content">' + result
    + (scene === 'result' ? '<p class="result-answer">Resposta correta · ' + esc(round.options[round.correct]) + '</p>' : '<h1>' + esc(game.title) + '</h1>')
    + scoreList(game.ranking, page % pages, size)
    + (pages > 1 ? '<span class="score-page">Placar ' + (page % pages + 1) + ' de ' + pages + '</span>' : '') + '</div></section>';
}

// GSAP e Three.js vêm de /led-fx.js, carregado sob demanda só no painel.
const fxUrl = '/led-fx.js';
let fxModule;
let sceneKey = '';
let shownScores = new Map();

function loadFx() {
  fxModule ??= import(fxUrl).catch(() => null);
  return fxModule;
}

function renderLed() {
  setupLed();
  const stage = document.getElementById('stage');
  stage.innerHTML = ledContent(view);
  updateTimers();
  const key = view ? view.scene + ':' + (view.round?.id || '') : '';
  if (key !== sceneKey) {
    const before = shownScores;
    sceneKey = key;
    loadFx().then(fx => fx?.enterScene(stage, view?.scene, before));
  }
  const scores = new Map([...stage.querySelectorAll('.side[data-team] .score')].map(node => [node.closest('.side').dataset.team, Number(node.dataset.score)]));
  if (scores.size) shownScores = scores;
}

function playerContent(game) {
  if (!game) return '<section class="card wait">' + logo() + '<h1>Aguardando partida</h1><p class="muted">Assim que o administrador selecionar uma partida, ela aparecerá aqui.</p></section>';
  const { me, round, phase } = game;
  if (phase === 'final') return '<section class="card stack"><div class="eyebrow">Resultado final</div><h1>' + esc(game.title) + '</h1>'
    + (me ? '<p>Você fez <strong>' + me.score + ' pontos</strong>.</p>' : '') + scoreList(game.ranking) + '</section>';
  if (!me && game.mode === 'easy') {
    return '<form class="card stack auth" id="join">' + logo() + '<span class="eyebrow center">Easy</span><h1 class="center">' + esc(game.title)
      + '</h1><label>Seu nome<input name="name" required maxlength="80" autocomplete="name"></label><button class="primary">Entrar na partida</button></form>';
  }
  if (!me) {
    return '<section class="card stack"><span class="eyebrow">' + modes[game.mode] + '</span><h1>' + esc(game.title)
      + '</h1><p>Selecione seu perfil para entrar.</p><div class="profile-grid">' + game.roster.map(person => '<button class="player-card" data-profile="' + person.id + '"'
        + (person.claimed ? ' disabled' : '') + '>' + avatar(person) + '<strong>' + esc(person.name) + '</strong><span class="muted">'
        + esc(person.claimed ? 'Em uso' : teamName(game,person.team)) + '</span></button>').join('') + '</div>'
      + (game.roster.length ? '' : '<p class="muted">Aguardando o cadastro dos jogadores.</p>') + '</section>';
  }
  // Identificação no rodapé do tablet: "jogador - Equipe".
  const team = teamName(game, me.team);
  const profile = '<footer class="player-foot mt-auto">' + avatar(me) + '<span><strong>' + esc(me.name) + '</strong>'
    + (team ? ' - ' + esc(team) : '') + '</span><span class="pill">' + me.score + ' pts</span></footer>';
  if (!round) {
    const chosen = game.drawn.includes(me.id);
    const waiting = phase === 'draw' && !chosen ? 'Aguardando o próximo duelo' : 'Aguardando a próxima pergunta';
    return '<section class="card wait">' + logo() + '<h1>' + (chosen ? 'Você foi sorteado!' : waiting)
      + '</h1><p class="muted">' + (chosen ? 'Aguarde a liberação da pergunta.' : esc(game.title)) + '</p></section>' + profile;
  }
  const canAnswer = phase === 'open' && !round.myAnswer && !working;
  let feedback = '';
  if (round.correct !== null) {
    if (!round.myAnswer) feedback = '<p class="feedback wrong">' + icon('clock') + 'Tempo esgotado</p>';
    else if (round.myAnswer.choice === round.correct) feedback = '<p class="feedback correct">' + icon('check') + 'Você acertou, +10 pontos</p>';
    else feedback = '<p class="feedback wrong">' + icon('cross') + 'Resposta incorreta</p>';
    feedback += '<p class="muted">Aguardando a próxima pergunta.</p>';
  } else if (round.myAnswer) feedback = '<p class="feedback">' + icon('check') + 'Resposta registrada</p>';
  else if (phase === 'closed') feedback = timeUp('on-card');
  return '<section class="card stack player-question relative flex-1 content-center overflow-hidden"><span class="text-sm font-semibold text-team-a">Rodada ' + game.roundNumber + '</span>'
    + '<h1>' + esc(round.prompt) + '</h1>' + (phase === 'open' ? timer(round) : '')
    + '<div class="[&_.option]:min-h-[clamp(60px,9dvh,100px)]! sm:[&_.option]:min-h-[clamp(88px,16dvh,190px)]! [&_.option]:text-[clamp(1.3rem,3.6vw,2.3rem)]! [&_.option_b]:text-[1.1em]">' + options(round, canAnswer) + '</div>'
    + '<div role="status" aria-live="polite">' + feedback + '</div></section>' + profile;
}

function renderPlayer() {
  const name = app.querySelector('#join input')?.value || '';
  app.innerHTML = topbar() + '<main class="wrap narrow flex min-h-[calc(100dvh-72px)] flex-col gap-4 pb-6!">' + playerContent(view) + '</main>';
  const input = app.querySelector('#join input');
  if (input) input.value = name;
  updateTimers();
}

function render() {
  if (role === 'led') renderLed();
  else renderPlayer();
}

function showFailure(message) {
  if (failure === message) return;
  failure = message;
  if (view) inform(message, true);
  else if (role === 'led') {
    setupLed();
    document.getElementById('stage').innerHTML = '<section class="scene single"><div class="intro-brand">' + logo('stage-logo') + '<p>' + esc(message) + '</p></div></section>';
  } else app.innerHTML = topbar() + '<main class="wrap narrow"><section class="card wait">' + logo() + '<p>' + esc(message) + '</p></section></main>';
}

function setGame(id) {
  if (id === gameId && token) return;
  gameId = id || '';
  view = null;
  page = 0;
  token = gameId ? localStorage.getItem('quiz-player:' + gameId) || '' : '';
}

async function refresh(force = false) {
  if (loading || working || loggedOut) return;
  loading = true;
  const startingMutation = mutation;
  try {
    if (role === 'led' && !ledAuthChecked) {
      await api('auth/led');
      ledAuthChecked = true;
    }
    if (!pinned && (force || Date.now() - checkedAt > 2400)) {
      const data = await api('current');
      if (gameId !== (data.id || '')) setGame(data.id);
      checkedAt = Date.now();
    }
    const update = gameId ? await api('game/' + encodeURIComponent(gameId) + '/' + role, undefined, token) : null;
    if (!working && !loggedOut && startingMutation === mutation && (force || failure || stableKey(update) !== stableKey(view))) {
      if (update?.scene !== view?.scene) page = 0;
      view = update;
      failure = '';
      render();
    }
  } catch (error) {
    if (error.status === 401 && role === 'led') {
      loggedOut = true;
      ledAuthChecked = false;
      document.body.classList.remove('led-page');
      loginPage('led', gameId, async () => {
        loggedOut = false;
        await refresh(true);
      });
    } else showFailure(error.message);
  } finally {
    loading = false;
  }
}

async function playerMove(action, input) {
  if (working) return;
  working = true;
  mutation++;
  const current = gameId;
  try {
    const result = await api('game/' + encodeURIComponent(current) + '/' + action, input, token);
    if (current !== gameId) return;
    if (result.token) {
      token = result.token;
      localStorage.setItem('quiz-player:' + gameId, token);
    }
    view = result.view || result;
    failure = '';
  } catch (error) {
    inform(error.message, true);
  } finally {
    working = false;
    render();
  }
}

function startAudience() {
  setGame(pinned);
  app.addEventListener('submit', event => {
    if (event.target.id !== 'join') return;
    event.preventDefault();
    event.target.querySelector('button').disabled = true;
    playerMove('join', { name:new FormData(event.target).get('name') });
  });
  app.addEventListener('click', async event => {
    const choice = event.target.closest('[data-choice]');
    const profile = event.target.closest('[data-profile]');
    if (choice) {
      document.querySelectorAll('[data-choice]').forEach(button => { button.disabled = true; });
      playerMove('answer', { round:view.round.id, choice:Number(choice.dataset.choice) });
    }
    if (profile) {
      profile.disabled = true;
      playerMove('claim', { player:profile.dataset.profile });
    }
    if (event.target.closest('[data-full]')) {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await document.getElementById('arena').requestFullscreen();
      } catch {
        inform('O navegador não permitiu abrir a tela cheia.', true);
      }
    }
    if (event.target.closest('[data-logout]')) {
      try {
        await api('auth', { role:'led', logout:true });
        location.reload();
      } catch(error) {
        inform(error.message, true);
      }
    }
  });
  refresh(true);
  setInterval(refresh, 950);
  if (role === 'led') {
    setInterval(() => {
      if (!loggedOut && ['result','final'].includes(view?.scene) && view.ranking.length > (view.round?.outcome ? 4 : 7)) {
        page++;
        renderLed();
      }
    }, 6000);
  }
}

setInterval(updateTimers, 130);
if (mode === 'admin') startAdmin();
else if (mode === 'led' || mode === 'jogador') startAudience();
else home();
