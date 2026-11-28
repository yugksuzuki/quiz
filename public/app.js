import { startAdmin } from './admin.js';
import { app, api, esc, inform, logo, topbar, loginPage, modes, avatar, teamName, timer, updateTimers, options, scoreList, timeText, qr, stableKey } from './ui.js';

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
  app.innerHTML = topbar('<button type="button" class="small" data-full>Tela cheia</button><button type="button" class="small" data-logout>Sair</button>')
    + '<main class="led-wrap"><div class="arena" id="arena" aria-label="Transmissão do quiz"></div></main>';
}

function duelOnAir(game, animate) {
  const pair = game.drawn.map(id => game.roster.find(person => person.id === id)).filter(Boolean);
  if (pair.length !== 2) return '';
  return '<div class="duel-grid' + (animate ? ' animate' : '') + '">' + pair.map(person => '<div class="duel-person">' + avatar(person) + '<strong>'
    + esc(person.name) + '</strong><span>' + esc(teamName(game, person.team)) + '</span></div>').join('<b>VS</b>') + '</div>';
}

function ledContent(game) {
  if (!game) return '<section class="scene single"><div class="intro-brand">' + logo('stage-logo') + '<p>Aguardando a seleção de uma partida.</p></div></section>';
  const { scene, round } = game;
  if (scene === 'neutral') return '<section class="scene single">' + logo('stage-logo') + '</section>';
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
      + options(round) + (game.phase === 'open' ? timer(round) : '<p>Respostas encerradas</p>') + '</div></section>';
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

function renderLed() {
  setupLed();
  document.getElementById('arena').innerHTML = ledContent(view);
  updateTimers();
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
  const profile = '<div class="row player-top">' + avatar(me) + '<div class="seg"><strong>' + esc(me.name) + '</strong><span class="muted">'
    + esc(teamName(game,me.team) || game.title) + '</span></div><span class="pill">' + me.score + ' pts</span></div>';
  if (!round) {
    const chosen = game.drawn.includes(me.id);
    const waiting = phase === 'draw' && !chosen ? 'Aguardando o próximo duelo' : 'Aguardando a próxima pergunta';
    return profile + '<section class="card wait">' + logo() + '<h1>' + (chosen ? 'Você foi sorteado!' : waiting)
      + '</h1><p class="muted">' + (chosen ? 'Aguarde a liberação da pergunta.' : esc(game.title)) + '</p></section>';
  }
  const canAnswer = phase === 'open' && !round.myAnswer && !working;
  let feedback = '';
  if (round.correct !== null) {
    if (!round.myAnswer) feedback = '<p class="feedback wrong">Tempo esgotado</p>';
    else if (round.myAnswer.choice === round.correct) feedback = '<p class="feedback correct">✓ Você acertou · +10 pontos</p>';
    else feedback = '<p class="feedback wrong">✕ Resposta incorreta</p>';
    feedback += '<p class="muted">Aguardando a próxima pergunta.</p>';
  } else if (round.myAnswer) feedback = '<p class="feedback">✓ Resposta registrada</p>';
  else if (phase === 'closed') feedback = '<p class="feedback wrong">Tempo esgotado</p>';
  return profile + '<section class="card stack player-question"><span class="eyebrow">Rodada ' + game.roundNumber + '</span>'
    + '<h1>' + esc(round.prompt) + '</h1>' + (phase === 'open' ? timer(round) : '') + options(round, canAnswer)
    + '<div role="status" aria-live="polite">' + feedback + '</div></section>';
}

function renderPlayer() {
  const name = app.querySelector('#join input')?.value || '';
  app.innerHTML = topbar() + '<main class="wrap narrow">' + playerContent(view) + '</main>';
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
    document.getElementById('arena').innerHTML = '<section class="scene single"><div class="intro-brand">' + logo('stage-logo') + '<p>' + esc(message) + '</p></div></section>';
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
