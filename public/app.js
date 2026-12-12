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
let page = 0;
let misses = 0;

// Modo leve: aparelho fraco, economia de dados ou internet lenta. Desliga o fundo 3D e os desfoques
// e mantém o jogo fluido. Também pode ser forçado com ?leve=1 (ou desligado com ?leve=0) no endereço.
const connection = navigator.connection || {};
// Detecção automática: economia de dados, 2G/3G, pedido do sistema ou aparelho com poucos recursos.
const autoLite = Boolean(connection.saveData) || /(^|-)2g$|^3g$/.test(connection.effectiveType || '')
  || matchMedia('(prefers-reduced-data: reduce)').matches
  || (navigator.hardwareConcurrency || 8) <= 2 || (navigator.deviceMemory || 8) <= 2
  || ((navigator.hardwareConcurrency || 8) <= 4 && (navigator.deviceMemory || 8) <= 3);

// Preferência de desempenho escolhida pela pessoa e guardada no aparelho:
// auto (decide sozinho), economia (bateria e dados) ou maximo (todos os efeitos).
// ?leve=1 / ?leve=0 no endereço continua forçando economia / máximo sem salvar.
const PERFORMANCE_KEY = 'quiz-desempenho';
const performanceModes = {
  auto: { label: 'Automático', hint: 'Ajusta sozinho ao aparelho e à internet.' },
  economia: { label: 'Economia de bateria e dados', hint: 'Menos animações e atualizações. Recomendado com internet ruim ou bateria baixa.' },
  maximo: { label: 'Desempenho máximo', hint: 'Todos os efeitos, inclusive o fundo animado do telão.' },
};
const forced = new URLSearchParams(location.search).get('leve');
let preference = forced !== null ? (forced === '1' ? 'economia' : 'maximo') : readPerformance();
let lite = false;
let performanceOpen = false;

function readPerformance() {
  try {
    const saved = localStorage.getItem(PERFORMANCE_KEY);
    return Object.hasOwn(performanceModes, saved) ? saved : 'auto';
  } catch {
    return 'auto';
  }
}

function applyPerformance() {
  lite = preference === 'economia' || (preference === 'auto' && autoLite);
  document.documentElement.classList.toggle('lite', lite);
  document.documentElement.dataset.desempenho = preference;
  if (!lite && document.getElementById('arena')) loadBackground();
  window.dispatchEvent(new Event('quiz:performance'));
}

function choosePerformance(value) {
  if (!Object.hasOwn(performanceModes, value)) return;
  preference = value;
  try { localStorage.setItem(PERFORMANCE_KEY, value); } catch {}
  applyPerformance();
  for (const node of document.querySelectorAll('[data-perf-current]')) node.textContent = currentPerformanceLabel();
  inform(performanceModes[value].label + (value === 'auto' ? ' (' + (lite ? 'modo leve' : 'efeitos completos') + ' neste aparelho)' : '') + '.');
}

function currentPerformanceLabel() {
  return preference === 'auto' ? (lite ? 'Auto: leve' : 'Auto') : preference === 'economia' ? 'Economia' : 'Máximo';
}

// Botão Desempenho na barra superior (jogador e telão). O estado aberto sobrevive às atualizações da tela.
function performanceControl() {
  return '<details class="perf"' + (performanceOpen ? ' open' : '') + '><summary class="button small" aria-label="Desempenho do aplicativo">'
    + icon('gauge') + '<span data-perf-current>' + currentPerformanceLabel() + '</span></summary>'
    + '<fieldset class="perf-menu"><legend>Desempenho do aplicativo</legend>'
    + Object.entries(performanceModes).map(([value, mode]) => '<label><input type="radio" name="perf" value="' + value + '"'
      + (preference === value ? ' checked' : '') + '><span><strong>' + mode.label + '</strong><small>' + mode.hint + '</small></span></label>').join('')
    + '</fieldset></details>';
}

applyPerformance();

// Aviso discreto de conexão: aparece depois de 2 falhas seguidas e some ao reconectar.
function connectionStatus(online) {
  let banner = document.getElementById('net');
  if (online) {
    banner?.classList.add('is-back');
    setTimeout(() => banner?.remove(), 1600);
    return;
  }
  if (!banner) {
    banner = document.createElement('div');
    banner.id = 'net';
    banner.setAttribute('role', 'status');
    document.body.append(banner);
  }
  banner.classList.remove('is-back');
  banner.textContent = 'Reconectando…';
}

function home() {
  app.innerHTML = topbar('<a href="/led" class="button small">Painel de LED</a><a href="/admin" class="button small">Administração</a>')
    + '<main class="wrap"><section class="hero"><div class="hero-copy"><h1>Quiz na Área</h1><p class="muted">Entre na partida e acompanhe as perguntas no seu dispositivo.</p>'
    + '<a class="button primary" href="/jogador">Entrar como jogador</a></div><div class="hero-art">' + logo() + '</div></section></main>';
}

// Fundo 3D só fora do modo leve, e depois que a tela já apareceu. Carrega uma vez só.
let backgroundLoading = false;
function loadBackground() {
  if (backgroundLoading) return;
  backgroundLoading = true;
  const idle = window.requestIdleCallback || (callback => setTimeout(callback, 600));
  idle(() => import(bgUrl).then(bg => bg.startBackground(document.querySelector('.fx-canvas'))).catch(() => { backgroundLoading = false; }));
}

function setupLed() {
  if (document.getElementById('arena')) return;
  document.body.classList.add('led-page');
  if (!lite) loadBackground();
  app.innerHTML = topbar(performanceControl() + '<button type="button" class="small" data-full>Tela cheia</button><button type="button" class="small" data-logout>Sair</button>')
    + '<main class="led-wrap"><div class="arena" id="arena" aria-label="Transmissão do quiz">' + ledBackground
    + '<canvas class="fx-canvas" aria-hidden="true"></canvas><div id="stage" class="stage-frame"></div>'
    // Vídeo de abertura da tela neutra: fica sempre na página (já baixado) e só aparece quando chamado.
    + '<img class="opening-still opening-backdrop" src="/media/abertura-final.webp" alt="" aria-hidden="true" decoding="async">'
    + '<img class="opening-still" src="/media/abertura-final.webp" alt="" aria-hidden="true" decoding="async">'
    + '<video class="opening" muted playsinline preload="' + (lite ? 'none' : 'auto') + '" src="/media/abertura.mp4" aria-hidden="true"></video></div></main>';
  const video = app.querySelector('.opening');
  video.addEventListener('ended', () => video.classList.remove('on'));
}

// Fundo do telão na identidade do vídeo de abertura: índigo, chão de grade em perspectiva,
// horizonte em neon (ciano à esquerda, magenta à direita), riscos de luz, pontos e colmeias.
// Só CSS (style.css, .led-bg): leve, proporcional ao quadro e parado no modo leve.
const ledBackground = '<div class="led-bg" aria-hidden="true"><div class="bg-glow"></div><div class="bg-dots"></div>'
  + '<div class="bg-hex bg-hex-a"></div><div class="bg-hex bg-hex-b"></div><div class="bg-streaks bg-streaks-a"></div><div class="bg-streaks bg-streaks-b"></div>'
  + '<div class="bg-floor"><div class="bg-grid"></div></div><div class="bg-horizon"></div></div>';

// Tela neutra: toca o vídeo uma vez e congela na logo (a imagem final fica por baixo, igual ao último quadro).
// Ao recarregar a página com a tela neutra já ativa, mostra direto a logo parada.
let openingKey = -1;
function syncOpening() {
  const video = document.querySelector('.opening');
  if (!video) return;
  const neutral = !view || view.scene === 'neutral';
  for (const node of document.querySelectorAll('.opening-still')) node.classList.toggle('on', neutral);
  if (!neutral) {
    openingKey = -1;
    video.classList.remove('on');
    if (!video.paused) video.pause();
    return;
  }
  const key = view?.neutralAt || 0;
  if (key === openingKey) return;
  openingKey = key;
  const fresh = key && view.serverTime - key < 6000;
  if (!fresh || lite) return;
  video.currentTime = 0;
  video.classList.add('on');
  video.play().catch(() => video.classList.remove('on'));
}


// Equipes em cena: as duas equipes com jogadores ou, no X1, as equipes dos sorteados.
function stageTeams(game) {
  const drawnTeams = game.drawn.map(id => game.roster.find(person => person.id === id)?.team).filter(Boolean);
  if (drawnTeams.length === 2 && drawnTeams[0] !== drawnTeams[1]) return drawnTeams.map(id => game.teams.find(team => team.id === id));
  const filled = game.teams.filter(team => game.roster.some(person => person.team === team.id));
  return filled.length === 2 ? filled : null;
}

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

// Jogadores preenchem toda a área da equipe: escolhe colunas x linhas que dão a maior foto possível
// (o quadro do LED é sempre 16:9, então 1cqw = 1/100 da largura e a altura útil é conhecida).
// width/height: espaço da área, em cqw; tagged: reserva a linha do selo (Acertou, +10...).
function memberLayout(count, width, height, tagged) {
  let best = { cols:1, rows:count, size:0 };
  for (let cols = 1; cols <= Math.min(count, 24); cols++) {
    const rows = Math.ceil(count / cols);
    const size = Math.min(width / cols, (height / rows) / (tagged ? 1.5 : 1.3));
    if (size > best.size + 0.01) best = { cols, rows, size };
  }
  return best;
}

// Alternativas: tamanho pelo texto mais longo da rodada (todas iguais). Longas ficam empilhadas
// numa coluna, com a largura toda, para caber numa linha sem partir palavras.
function optionFit(round) {
  const longest = Math.max(...round.options.map(option => option.length));
  // Calibrado no telão: no layout de 2 colunas cabem ~12 caracteres por linha no texto grande e ~16 no médio.
  return longest > 16 ? 'l' : longest > 11 ? 'm' : 's';
}
const ledOptionText = {
  s:'[&_.answer-grid]:gap-[1.3cqw]! [&_.option]:min-h-[6cqw]! [&_.option]:text-[2.9cqw]!',
  m:'[&_.answer-grid]:gap-[1.1cqw]! [&_.option]:min-h-[5.4cqw]! [&_.option]:text-[2.4cqw]!',
  l:'[&_.answer-grid]:grid-cols-1! [&_.answer-grid]:gap-[.8cqw]! [&_.option]:min-h-[4.6cqw]! [&_.option]:text-[2.3cqw]!',
};
// No celular a área de toque continua confortável (altura mínima), mesmo com texto menor.
const tabletOptionText = {
  s:'[&_.option]:text-[clamp(1.3rem,3.6vw,2.3rem)]!',
  m:'[&_.option]:text-[clamp(1.15rem,3vw,1.9rem)]!',
  l:'[&_.answer-grid]:grid-cols-1! [&_.option]:text-[clamp(1.1rem,2.8vw,1.7rem)]!',
};

// Marcas do resultado: quem acertou ou venceu cresce (com os pontos ganhos); quem errou recua e perde a cor.
const markStyle = {
  hit: { li:'is-hit', tag:'bg-hit text-[#062c20]' },
  win: { li:'is-hit is-win', tag:'bg-hit text-[#062c20]' },
  miss: { li:'is-miss', tag:'bg-[#b3324f] text-white' },
};

// Cada jogador ocupa uma célula da grade (ver .cloud em style.css) e a foto cresce até preencher a célula.
function stageMember(person, mark, label = '') {
  const state = markStyle[mark];
  const text = label || (mark === 'win' ? 'Venceu' : mark === 'hit' ? 'Acertou' : mark === 'miss' ? 'Errou' : '');
  return '<li class="member' + (state ? ' ' + state.li + ' has-tag' : '') + '">'
    + stageAvatar(person) + '<span class="truncate font-bold">' + esc(person.name) + '</span>'
    + (state ? '<em class="not-italic rounded-full font-extrabold ' + state.tag + '">' + text + '</em>' : '') + '</li>';
}

// Resposta correta no resultado: quanto mais curta, maior; longas continuam completas e legíveis.
function answerSize(text) {
  // "!" porque a regra base .scene p (fora das camadas do Tailwind) venceria o tamanho.
  return text.length <= 18 ? 'text-[4.6cqw]!' : text.length <= 34 ? 'text-[3.6cqw]!' : text.length <= 60 ? 'text-[2.9cqw]!' : 'text-[2.4cqw]!';
}

// Arena: nome da etapa em texto simples (sem card), abaixo da logo.
function stageLabel(game) {
  const arena = game.arena;
  return arena ? '<p class="stage-label m-0 text-center text-[1.9cqw]! font-semibold text-team-a">Etapa ' + (arena.stage + 1) + ' de ' + arena.total + ': ' + modes[game.mode] + '</p>' : '';
}

// X1: cada equipe ganha uma roleta que gira pelos seus jogadores e para no sorteado.
// O sorteio é do servidor; aqui só se encena a revelação. O sorteado é o 1º item da trilha,
// então sem animação (recarregar a página, reduzir movimento) a roleta já mostra o resultado.
function shuffled(list) {
  const copy = [...list];
  for (let index = copy.length - 1; index > 0; index--) {
    const other = Math.floor(Math.random() * (index + 1));
    [copy[index], copy[other]] = [copy[other], copy[index]];
  }
  return copy;
}

function duelStage(game) {
  const pair = game.drawn.map(id => game.roster.find(person => person.id === id)).filter(Boolean);
  if (pair.length !== 2) return '';
  const fresh = game.serverTime - game.drawAt < 8000;
  const reel = (person, key) => {
    const mates = game.roster.filter(other => other.team === person.team && other.id !== person.id);
    // Voltas da roleta: vários giros pela equipe e, no fim (topo da trilha), o sorteado.
    const spins = fresh && mates.length ? Array.from({ length: Math.max(3, Math.ceil(14 / (mates.length + 1))) }, () => shuffled([...mates, person])).flat() : [];
    const track = [person, ...spins];
    return '<div class="reel side-' + key + ' relative z-[1] grid justify-items-center gap-[1.4cqw]" data-fresh="' + (fresh ? 1 : 0) + '">'
      + '<div class="team-box grid w-[26cqw] justify-items-center rounded-[1.2cqw] border-[.2cqw] px-[1.5cqw] py-[1cqw] ' + tone[key].box + '">'
      + '<h2 class="font-display font-normal uppercase tracking-wide text-[3.2cqw]! ' + tone[key].text + '">' + esc(teamName(game, person.team)) + '</h2></div>'
      + '<div class="reel-window relative h-[19cqw] w-[22cqw] overflow-hidden rounded-[1.6cqw] border-[.25cqw] ' + tone[key].box + '">'
      + '<ul class="reel-track m-0 list-none p-0 ' + tone[key].ring + '">' + track.map(other => '<li class="reel-item grid h-[19cqw] content-center justify-items-center gap-[.8cqw] [&_.avatar]:size-[11cqw]! [&_.avatar]:border-[.3cqw]!">'
        + stageAvatar(other) + '<strong class="max-w-[20cqw] truncate text-[2.4cqw] font-extrabold">' + esc(other.name) + '</strong></li>').join('') + '</ul></div></div>';
  };
  return '<section class="scene stage scene-draw font-sans grid! grid-rows-[minmax(0,1fr)]! grid-cols-[minmax(0,1fr)_24cqw_minmax(0,1fr)]! place-items-center! px-[3cqw]! py-[3cqw]!">'
    + reel(pair[0], 'a')
    + '<div class="relative z-[1] grid justify-items-center gap-[1cqw]">' + logo('stage-logo w-[17cqw]! filter-none!')
    + '<p class="m-0 rounded-[1cqw] bg-stage/85 px-[1.2cqw] py-[.3cqw] text-[1.6cqw] text-haze">X1</p><b class="versus font-display text-[7cqw] font-normal leading-none">VS</b></div>'
    + reel(pair[1], 'b') + '</section>';
}

function teamStage(game, teams) {
  const { scene, round } = game;
  const status = new Map((round?.status || []).map(item => [item.id, item]));
  const squad = game.mode === 'squad';
  // Todos por um: equipe da vez (a rodada aberta ou a próxima) e quem responde por ela.
  const turnTeam = squad ? game.turn?.team : '';
  const turnPlayer = squad ? game.turn?.player : '';
  const members = team => {
    const people = game.roster.filter(person => person.team === team.id);
    // Todos por um mostra a equipe inteira; nos outros modos, só quem participa da rodada.
    return round && !squad && ['question', 'result'].includes(scene) ? people.filter(person => status.has(person.id)) : people;
  };
  const title = (team, side, size = 'text-[4cqw]') => '<h2 class="font-display font-normal uppercase tracking-wide ' + size + '! ' + tone[side].text + '">' + esc(team.name) + '</h2>';
  const shell = 'scene stage font-sans grid! grid-rows-[minmax(0,1fr)]! place-items-stretch! gap-[2cqw]!';

  if (scene === 'question') {
    const column = (team, side) => {
      const people = members(team);
      const done = people.filter(person => status.get(person.id)?.answered).length;
      const mirror = side === 'b' ? ' [direction:rtl]' : '';
      const waiting = squad && turnTeam !== team.id;
      // Contador: quantos já responderam; no Todos por um, o selo "Vez" na equipe que está respondendo.
      const counter = squad
        ? (waiting ? '' : '<div class="answer-count [direction:ltr] rounded-full border-[.22cqw] px-[1.3cqw] py-[.3cqw] font-display text-[2.2cqw] uppercase ' + tone[side].pill + '">Vez</div>')
        : '<div class="answer-count [direction:ltr] flex items-baseline rounded-full border-[.22cqw] px-[1.3cqw] py-[.3cqw] font-display ' + tone[side].pill + '" aria-label="' + done + ' de ' + people.length + ' responderam">'
          + '<b class="text-[3cqw] font-normal">' + done + '</b><span class="text-[1.6cqw]">/' + people.length + '</span></div>';
      return '<div class="side side-' + side + ' grid min-w-0 content-start justify-items-center gap-[1.4cqw]' + (waiting ? ' opacity-45' : '') + '"><div class="flex items-center gap-[1.2cqw]' + mirror + '">' + title(team, side, 'text-[3cqw]')
        + counter + '</div>'
        // Cards no mesmo padrão nos dois lados: foto, nome, ícone de status (sem espelhar).
        + '<ul class="m-0 grid w-full list-none content-start p-0 ' + (people.length > 6 ? 'gap-[.4cqw] [&_.avatar]:size-[3.2cqw]! [&_.badge]:size-[2.7cqw]' : 'gap-[.7cqw] [&_.avatar]:size-[3.8cqw]! [&_.badge]:size-[3.3cqw]') + '">' + people.map(person => {
          const inRound = status.has(person.id);
          const answered = status.get(person.id)?.answered;
          const badge = !inRound ? '' : '<i class="badge grid place-items-center rounded-full not-italic [&_svg]:size-[62%] '
            + (answered ? 'bg-hit text-[#062c20]' : 'animate-pulse border-[.16cqw] border-haze/60 text-haze') + '">'
            + icon(answered ? 'check' : 'wait', answered ? 'Respondeu' : 'Aguardando') + '</i>';
          return '<li class="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-[.9cqw] rounded-[1cqw] border-[.12cqw] px-[.6cqw] py-[.3cqw] [&_.avatar]:text-[1.3cqw]! '
            + (answered ? 'border-hit/45 bg-hit/10' : person.id === turnPlayer ? 'border-team-a/60 bg-team-a/10' : 'border-white/10 bg-white/[.04]') + '">' + stageAvatar(person)
            + '<span class="truncate text-start text-[1.5cqw] font-semibold">' + esc(person.name) + (person.id === turnPlayer ? '<small class="block text-[1.1cqw] font-semibold text-team-a">responde</small>' : '') + '</span>'
            + badge + '</li>';
        }).join('') + '</ul></div>';
    };
    const expired = game.phase !== 'open' && round.answered < round.total;
    const clock = game.phase === 'open'
      ? '<div class="timer-ring" data-start="' + round.start + '" data-deadline="' + round.deadline + '"><b></b><span>tempo</span></div>'
      : '<div class="timer-ring closed"><b>0</b><span>' + (expired ? 'esgotado' : 'encerrado') + '</span></div>';
    return '<section class="' + shell + ' grid-cols-[20cqw_minmax(0,1fr)_20cqw]! px-[3cqw]! py-[2.4cqw]!">' + column(teams[0], 'a')
      + '<div class="stage-main relative grid w-full min-w-0 max-w-[64cqw] content-center justify-items-center gap-[1.6cqw] justify-self-center">'
      + '<div class="flex items-center gap-[1.2cqw] font-display text-[3.4cqw] uppercase [&_img]:w-[5.5cqw]!">' + logo() + '<span>Quiz na Área</span></div>'
      + '<h1 class="text-[3.6cqw]! font-extrabold leading-tight tracking-tight">' + esc(round.prompt) + '</h1>'
      + '<div class="w-full ' + ledOptionText[optionFit(round)] + ' [&_.option_b]:text-[2.4cqw]">' + options(round) + '</div>' + clock
      + '</div>'
      + column(teams[1], 'b') + (expired ? timeUp('on-stage') : '') + '</section>';
  }

  // Ranking oculto: o servidor nem envia os pontos; aqui só se omite o que dependeria deles.
  const rankingOn = game.rankingVisible !== false;
  const showScore = (scene === 'result' || scene === 'final') && rankingOn;
  const scores = teams.map(team => showScore ? teamScore(game, team) : 0);
  const leader = scores[0] === scores[1] ? -1 : scores[0] > scores[1] ? 0 : 1;
  const winner = round?.outcome?.type === 'winner' ? round.outcome.player : '';
  const gains = round?.gains || {};
  // Medidas do quadro 16:9 (em cqw): coluna central, largura de cada lado e altura útil abaixo do nome da equipe.
  const centerWidth = scene === 'intro' ? 30 : 36;
  const sideWidth = (100 - 6 - centerWidth - 4) / 2;
  const areaHeight = 56.25 - 6 - 2 - 6.5 - 2.2;
  const side = (team, key, index) => {
    const people = members(team);
    const tagged = scene === 'result';
    const layout = memberLayout(people.length, sideWidth - 2, areaHeight - (showScore ? 6.2 : 0) - 2, tagged);
    // Resultado: no Todos por um, a equipe da vez inteira acerta ou erra junto; nos outros, cada um.
    const mark = person => {
      if (scene !== 'result') return '';
      if (squad) return team.id !== turnTeam ? '' : status.get(turnPlayer)?.correct ? 'hit' : 'miss';
      if (!status.has(person.id)) return '';
      return person.id === winner ? 'win' : status.get(person.id)?.correct ? 'hit' : 'miss';
    };
    // Pontos ganhos na rodada aparecem no selo ("+12"); no X1 o vencedor mostra "Venceu +10".
    const label = person => {
      const value = gains[person.id];
      if (!value) return '';
      return person.id === winner ? 'Venceu +' + value : '+' + value;
    };
    // Final: só a equipe vencedora fica com fundo colorido; a perdedora apaga (sem cor, opaca).
    const standing = scene !== 'final' || leader === -1 ? '' : leader === index ? ' is-champion ' + tone[key].panel : ' is-loser';
    return '<div class="side side-' + key + ' relative z-[1] grid min-h-0 min-w-0 grid-rows-[auto_minmax(0,1fr)] justify-items-center gap-[2.2cqw] rounded-[2cqw] p-[1cqw]' + standing + '" data-team="' + esc(team.id) + '">'
      + '<div class="team-box grid w-full max-w-[28cqw] justify-items-center gap-[.2cqw] rounded-[1.2cqw] border-[.2cqw] px-[1.5cqw] py-[1.2cqw] ' + tone[key].box + '">'
      + title(team, key, 'text-[3.6cqw]')
      + (showScore ? '<b class="score font-display text-[4cqw] font-normal leading-none tabular-nums" data-score="' + scores[index] + '">' + scores[index] + '</b><span class="text-[1.3cqw] text-haze">pontos</span>' : '')
      + '</div><ul class="cloud ' + tone[key].ring + '" data-cols="' + layout.cols + '" data-rows="' + layout.rows + '">'
      + people.map(person => stageMember(person, mark(person), label(person))).join('') + '</ul></div>';
  };
  // Logo grande no centro; sombra só na apresentação.
  const brand = logo('stage-logo ' + (scene === 'intro' ? 'w-[29cqw]!' : 'w-[23cqw]! filter-none!'));
  // Apresentação sem o card com o modo e o nome da partida; na Arena, só o nome da etapa em texto simples.
  let caption = '';
  if (scene === 'result') {
    const answerText = round.options[round.correct];
    caption = '<p class="text-[1.5cqw]! text-haze">Resposta correta</p><p class="correct-answer ' + answerSize(answerText) + ' font-extrabold leading-[1.08] text-hit [text-wrap:balance]">' + esc(answerText) + '</p>';
    const outcome = round.outcome;
    if (outcome?.type === 'winner') {
      const person = game.roster.find(person => person.id === outcome.player);
      caption += '<p class="text-[2.2cqw]! font-extrabold">Vitória de ' + esc(person.name) + '</p><p class="text-[1.4cqw]! text-haze">'
        + esc(teamName(game, person.team)) + ', em ' + timeText(outcome.elapsed) + '</p>';
    } else if (outcome?.type === 'tie') caption += '<p class="text-[2.2cqw]! font-extrabold">Empate em ' + timeText(outcome.elapsed) + '</p>';
    else if (outcome) caption += '<p class="text-[2.2cqw]! font-extrabold text-haze">Sem vencedor</p>';
  }
  if (scene === 'final') {
    caption = '<p class="text-[1.4cqw]! text-haze">Resultado final</p><p class="final-call font-display text-[3.4cqw]! uppercase leading-none ' + (!rankingOn || leader === -1 ? '' : tone[leader ? 'b' : 'a'].text) + '">'
      + (!rankingOn ? 'Fim de jogo' : leader === -1 ? 'Empate' : 'Vitória de ' + esc(teams[leader].name)) + '</p>';
    // Arena: vencedor de cada etapa e o destaque individual (só com o ranking visível).
    for (const result of rankingOn ? game.arena?.results || [] : []) {
      const names = result.winners.map(id => teamName(game, id)).filter(Boolean);
      caption += '<p class="text-[1.35cqw]!"><span class="text-haze">Etapa ' + (result.index + 1) + ', ' + modes[result.mode] + ':</span> '
        + (names.length ? esc(names.join(' e ')) : 'sem pontos') + '</p>';
    }
    if (rankingOn && game.mvp) caption += '<p class="text-[1.5cqw]! font-semibold">Destaque: ' + esc(game.mvp.name) + ', ' + game.mvp.score + ' pontos</p>';
  }
  const label = scene === 'intro' ? stageLabel(game) : '';
  // A coluna central tem 3 faixas em volta da legenda: a legenda fica no centro vertical da tela e a
  // logo logo acima. Sem legenda (apresentação), a logo fica sozinha no centro.
  const wide = scene === 'intro' ? 'w-[30cqw]' : 'w-[36cqw]';
  return '<section class="' + shell + ' scene-' + scene + ' ' + (scene === 'intro' ? 'grid-cols-[minmax(0,1fr)_30cqw_minmax(0,1fr)]!' : 'grid-cols-[minmax(0,1fr)_36cqw_minmax(0,1fr)]!') + ' px-[3cqw]! py-[3cqw]!">'
    + side(teams[0], 'a', 0)
    + '<div class="stage-center absolute inset-y-0 left-1/2 z-[1] grid ' + wide + ' -translate-x-1/2 grid-rows-[1fr_auto_1fr] justify-items-center">'
    + (caption
      ? '<div class="stage-core grid content-end justify-items-center pb-[1.2cqw]">' + brand + '</div>'
        + '<div class="caption grid justify-items-center gap-[.3cqw] rounded-[1.2cqw] bg-stage/85 px-[1.8cqw] py-[1cqw] text-center [&_p]:m-0">' + caption + '</div><div></div>'
      : '<div></div><div class="stage-core grid justify-items-center gap-[1cqw]">' + brand + label + '</div><div></div>')
    + '</div>'
    + '<div aria-hidden="true"></div>'
    + side(teams[1], 'b', 1) + '</section>';
}

// Sorteio de decks no telão: roleta que gira pelos decks candidatos e para no sorteado. A pergunta só
// aparece quando o servidor libera (a animação dura DRAW_DECK_MS e o tempo de resposta começa depois).
// O estado parado (sem animação, ou depois dela) já mostra o deck sorteado no centro da roleta.
function drawScene(game) {
  const { draw } = game.round;
  const elapsed = Math.max(0, (game.serverTime ?? Date.now()) - draw.at);
  // Sequência fixa por sorteio (mesma ordem se a tela redesenhar): [antes, SORTEADO, depois, ...giros].
  let seed = Math.floor(draw.at / 1000) % 2147483647 || 7;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const others = draw.candidates.filter(name => name !== draw.chosen);
  const pool = others.length ? others : draw.candidates;
  const rows = [pool[Math.floor(random() * pool.length)] ?? draw.chosen, draw.chosen];
  while (rows.length < 24) {
    const name = draw.candidates[Math.floor(random() * draw.candidates.length)] ?? draw.chosen;
    if (name !== rows[rows.length - 1]) rows.push(name);
  }
  return '<section class="scene single deck-draw font-sans' + (elapsed >= draw.ms - 600 ? ' is-done' : '') + '" data-ms="' + draw.ms + '" data-elapsed="' + Math.round(elapsed) + '">'
    + '<div class="draw-head">' + logo() + '<span>Sorteio de decks</span></div>'
    + '<div class="draw-stage"><div class="draw-window"><ul class="draw-track">' + rows.map(name => '<li><span>' + esc(name) + '</span></li>').join('') + '</ul></div>'
    + '<div class="draw-frame" aria-hidden="true"></div></div>'
    + '<p class="draw-caption" role="status"><span class="draw-sorting">Sorteando o deck…</span><span class="draw-result">Deck sorteado</span></p></section>';
}

function ledContent(game) {
  // Tela neutra e espera: o último quadro do vídeo de abertura (a logo), com um brilho que pulsa devagar.
  const still = '<section class="scene single neutral-scene"><img class="neutral-still" src="/media/abertura-final.webp" alt="Quiz na Área" decoding="async"></section>';
  if (!game) return still;
  const { scene, round } = game;
  if (scene === 'neutral') return still;
  if (scene === 'question' && round?.pending && round.draw) return drawScene(game);
  const teams = stageTeams(game);
  if (teams && ['intro', 'question', 'result', 'final'].includes(scene) && (scene !== 'question' || round)) return teamStage(game, teams);
  if (scene === 'intro') {
    const list = game.teams.map(team => '<span>' + esc(team.name) + '</span>').join('');
    return '<section class="scene single"><div class="intro-layout"><div class="intro-brand">' + logo('stage-logo')
      + '<span class="text-[1.8cqw] font-semibold text-team-a">' + modes[game.mode] + '</span><h1>' + esc(game.title) + '</h1>' + (list ? '<div class="stage-teams">' + list + '</div>' : '')
      + '</div>' + (game.mode === 'easy' ? '<div class="qr-box">' + qr(game.id) + '<b>Escaneie para jogar</b></div>' : '') + '</div></section>';
  }
  // Cabeçalho das cenas sem equipes: logo + título em texto normal (sem rótulo em caixa alta espaçada).
  const head = title => '<div class="scene-head">' + logo() + '<span class="text-[2cqw] font-semibold text-haze">' + title + '</span></div>';
  if (scene === 'draw') return duelStage(game) || '<section class="scene single"><div class="intro-brand">' + logo('stage-logo') + '<p>Sorteando o duelo</p></div></section>';
  if (scene === 'standby') {
    // Todos por um: entre as rodadas, o telão anuncia a próxima equipe e quem vai responder.
    const next = game.mode === 'squad' && game.turn ? game.roster.find(person => person.id === game.turn.player) : null;
    return '<section class="scene single"><div class="intro-brand">' + logo('stage-logo') + stageLabel(game)
      + (next ? '<p>Próxima vez: <strong>' + esc(teamName(game, game.turn.team)) + '</strong>, responde ' + esc(next.name) + '</p>' : '<p>Aguardando a próxima rodada</p>')
      + '</div></section>';
  }
  if (scene === 'question') {
    return '<section class="scene">' + head('Rodada ' + game.roundNumber) + '<div class="scene-content"><h1>' + esc(round.prompt) + '</h1>'
      + '<div class="w-full ' + ledOptionText[optionFit(round)] + '">' + options(round) + '</div>' + (game.phase === 'open'
        ? '<div class="timer-ring justify-self-center" data-start="' + round.start + '" data-deadline="' + round.deadline + '"><b></b><span>tempo</span></div>'
        : '<div class="timer-ring closed justify-self-center"><b>0</b><span>encerrado</span></div>') + '</div>'
      + (game.phase !== 'open' && round.answered < round.total ? timeUp('on-stage') : '') + '</section>';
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
  // Cada um por si com o ranking visível: TOP 3 em pódio e o resto numa lista compacta.
  const podium = game.baseMode === 'easy' && game.mode === 'easy';
  const rankingOn = game.rankingVisible !== false && game.ranking.length > 0;
  const size = ledListSize(game);
  const rest = podium ? game.ranking.slice(3) : game.ranking;
  const pages = Math.max(1, Math.ceil(rest.length / size));
  let board = '';
  if (game.rankingVisible === false) {
    board = scene === 'final' ? '<p class="result-answer">Fim de jogo</p>' : '';
  } else if (podium && rankingOn) {
    board = podiumMarkup(game.ranking.slice(0, 3)) + (rest.length ? scoreList(rest, page % pages, size) : '')
      + (pages > 1 ? '<span class="score-page">Placar ' + (page % pages + 1) + ' de ' + pages + '</span>' : '');
  } else {
    board = scoreList(game.ranking, page % pages, size) + (pages > 1 ? '<span class="score-page">Placar ' + (page % pages + 1) + ' de ' + pages + '</span>' : '');
  }
  return '<section class="scene' + (podium && rankingOn ? ' has-podium' : '') + '">' + head(scene === 'final' ? 'Resultado final' : 'Resultado da rodada')
    + '<div class="scene-content">' + result
    + (scene === 'result' ? '<p class="result-answer">Resposta correta · ' + esc(round.options[round.correct]) + '</p>' : (podium && rankingOn ? '' : '<h1>' + esc(game.title) + '</h1>'))
    + board + '</div></section>';
}

// Itens por página da lista de ranking do telão (no pódio, a lista compacta começa na 4ª colocação).
function ledListSize(game) {
  // No pódio, a lista compacta tem menos linhas no resultado da rodada (cabe a linha da resposta correta).
  if (game.baseMode === 'easy' && game.mode === 'easy') return game.scene === 'result' ? 4 : 6;
  return game.round?.outcome ? 4 : 7;
}

// Pódio do TOP 3: 1º no centro e mais alto, 2º à esquerda e 3º à direita; ouro, prata e bronze.
// Só existem as posições que têm participantes (sem posições fictícias).
function podiumMarkup(items) {
  const names = ['gold', 'silver', 'bronze'];
  const order = items.length >= 3 ? [1, 0, 2] : items.length === 2 ? [1, 0] : [0];
  return '<ol class="podium podium-' + items.length + '" aria-label="Três primeiros colocados">' + order.map(index => {
    const item = items[index];
    return '<li class="podium-step ' + names[Math.min(index, 2)] + ' place-' + (index + 1) + '"><span class="podium-rank">' + item.rank + 'º</span>'
      + stageAvatar(item) + '<strong class="podium-name">' + esc(item.name) + '</strong>'
      + '<span class="podium-score"><b>' + item.score + '</b> pts</span></li>';
  }).join('') + '</ol>';
}


// GSAP e Three.js vêm de /led-fx.js, carregado sob demanda só no painel.
const fxUrl = '/led-fx.js';
const bgUrl = '/led-bg.js';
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
  const key = view ? view.scene + ':' + (view.round?.id || '') + (view.round?.pending ? ':sorteio' : '') : '';
  const changed = key !== sceneKey;
  // Troca de cena: a cena antiga sai por cima (zoom, desfoque e varredura) enquanto a nova entra.
  let leaving = null;
  if (changed && sceneKey && stage.firstElementChild) {
    leaving = stage.cloneNode(true);
    leaving.removeAttribute('id');
    leaving.classList.add('stage-exit');
    leaving.setAttribute('aria-hidden', 'true');
    stage.after(leaving);
  }
  stage.innerHTML = ledContent(view);
  updateTimers();
  syncOpening();
  if (changed) {
    const before = shownScores;
    sceneKey = key;
    loadFx().then(fx => {
      if (leaving) fx ? fx.leaveScene(leaving) : leaving.remove();
      fx?.enterScene(stage, view?.scene, before);
    });
  }
  const scores = new Map([...stage.querySelectorAll('.side[data-team] .score')].map(node => [node.closest('.side').dataset.team, Number(node.dataset.score)]));
  if (scores.size) shownScores = scores;
}

function playerContent(game) {
  if (!game) return '<section class="card wait">' + logo() + '<h1>Aguardando partida</h1><p class="muted">Assim que o administrador selecionar uma partida, ela aparecerá aqui.</p></section>';
  const { me, round, phase } = game;
  if (phase === 'final') return '<section class="card stack"><span class="pill">Resultado final</span><h1>' + esc(game.title) + '</h1>'
    + (me && me.score !== undefined ? '<p>Você fez <strong>' + me.score + ' pontos</strong>.</p>' : '')
    + (game.rankingVisible === false ? '<p class="muted">Fim de jogo. O placar será divulgado pelo administrador.</p>' : scoreList(game.ranking)) + '</section>';
  // Entrada por nome só no Cada um por si de verdade; na Arena (mesmo numa etapa Cada um por si) o jogador escolhe o perfil.
  if (!me && game.baseMode === 'easy') {
    return '<form class="card stack auth" id="join">' + logo() + '<span class="pill mx-auto">' + modes.easy + '</span><h1 class="center">' + esc(game.title)
      + '</h1><label>Seu nome<input name="name" required maxlength="80" autocomplete="name"></label><button class="primary">Entrar na partida</button></form>';
  }
  if (!me) {
    return '<section class="card stack"><span class="pill">' + modes[game.mode] + '</span><h1>' + esc(game.title)
      + '</h1><p>Selecione seu perfil para entrar.</p><div class="profile-grid">' + game.roster.map(person => '<button class="player-card" data-profile="' + person.id + '"'
        + (person.claimed ? ' disabled' : '') + '>' + avatar(person) + '<strong>' + esc(person.name) + '</strong><span class="muted">'
        + esc(person.claimed ? 'Em uso' : teamName(game,person.team)) + '</span></button>').join('') + '</div>'
      + (game.roster.length ? '' : '<p class="muted">Aguardando o cadastro dos jogadores.</p>') + '</section>';
  }
  // Identificação no rodapé do tablet: "jogador - Equipe".
  const team = teamName(game, me.team);
  const profile = '<footer class="player-foot mt-auto">' + avatar(me) + '<span><strong>' + esc(me.name) + '</strong>'
    + (team ? ' - ' + esc(team) : '') + '</span>' + (me.score !== undefined ? '<span class="pill">' + me.score + ' pts</span>' : '') + '</footer>';
  if (!round) {
    const chosen = game.drawn.includes(me.id);
    // Todos por um: quem responde agora (ou na próxima vez) e de qual equipe é a vez.
    const turnPerson = game.mode === 'squad' && game.turn ? game.roster.find(person => person.id === game.turn.player) : null;
    const myTurn = game.mode === 'squad' && game.turn?.player === me.id;
    const stage = game.arena ? 'Etapa ' + (game.arena.stage + 1) + ' de ' + game.arena.total + ': ' + modes[game.mode] : '';
    const heading = chosen ? 'Você foi sorteado!' : myTurn ? 'Sua vez de responder pela equipe'
      : game.mode === 'squad' && game.turn ? 'Vez da equipe ' + teamName(game, game.turn.team)
      : phase === 'draw' ? 'Aguardando o próximo duelo' : 'Aguardando a próxima pergunta';
    const detail = chosen ? 'Aguarde a liberação da pergunta.' : myTurn ? 'Prepare-se: a pergunta aparece aqui quando for liberada.'
      : turnPerson ? esc(turnPerson.name) + ' responde pela equipe.' : esc(stage || game.title);
    return '<section class="card wait">' + logo() + (stage ? '<span class="pill">' + esc(stage) + '</span>' : '') + '<h1>' + esc(heading)
      + '</h1><p class="muted">' + detail + '</p></section>' + profile;
  }
  if (round.pending) {
    return '<section class="card wait">' + logo() + '<h1>Sorteando a pergunta…</h1><p class="muted">O deck está sendo sorteado no telão. A pergunta já aparece aqui.</p></section>' + profile;
  }
  const canAnswer = phase === 'open' && !round.myAnswer && !working;
  let feedback = '';
  if (round.correct !== null) {
    if (!round.myAnswer) feedback = '<p class="feedback wrong">' + icon('clock') + 'Tempo esgotado</p>';
    else if (round.myAnswer.choice === round.correct) {
      // X1: só o acerto mais rápido pontua (empate no mesmo décimo pontua os dois).
      const outcome = round.outcome;
      const gained = round.gains?.[me.id] || 0;
      const slower = game.mode === 'duel' && outcome?.type === 'winner' && outcome.player !== me.id;
      // Pontos reais da rodada: Cada um por si vale os segundos restantes; os demais, 10.
      feedback = slower
        ? '<p class="feedback correct">' + icon('check') + 'Você acertou, mas o adversário foi mais rápido: +' + gained + ' pontos.</p>'
        : '<p class="feedback correct">' + icon('check') + (game.mode === 'duel' && outcome?.type === 'tie' ? 'Empate! Vocês dois acertaram no mesmo tempo, +' + gained + ' pontos'
          : game.mode === 'duel' ? 'Você foi o mais rápido, +' + gained + ' pontos'
          : game.mode === 'easy' ? 'Você acertou com ' + gained + ' s restantes, +' + gained + ' pontos'
          : game.mode === 'squad' ? 'Você acertou pela equipe, +' + gained + ' pontos'
          : 'Você acertou, +' + gained + ' pontos') + '</p>';
    }
    else feedback = '<p class="feedback wrong">' + icon('cross') + 'Resposta incorreta</p>';
    feedback += '<p class="muted">Aguardando a próxima pergunta.</p>';
  } else if (round.myAnswer) feedback = '<p class="feedback">' + icon('check') + 'Resposta registrada</p>';
  else if (phase === 'closed') feedback = timeUp('on-card');
  return '<section class="card stack player-question relative flex-1 content-center overflow-hidden"><span class="text-sm font-semibold text-team-a">Rodada ' + game.roundNumber + '</span>'
    + '<h1>' + esc(round.prompt) + '</h1>' + (phase === 'open' ? timer(round) : '')
    + '<div class="[&_.option]:min-h-[clamp(60px,9dvh,100px)]! sm:[&_.option]:min-h-[clamp(88px,16dvh,190px)]! ' + tabletOptionText[optionFit(round)] + ' [&_.option_b]:text-[1.1em]">' + options(round, canAnswer) + '</div>'
    + '<div role="status" aria-live="polite">' + feedback + '</div></section>' + profile;
}

function renderPlayer() {
  const name = app.querySelector('#join input')?.value || '';
  app.innerHTML = topbar(performanceControl()) + '<main class="wrap narrow flex min-h-[calc(100dvh-72px)] flex-col gap-4 pb-6!">' + playerContent(view) + '</main>';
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

// Jogador: a parte da partida que é igual para todos vem de uma consulta pública que a CDN guarda
// por 1 s (todos os celulares dividem a mesma execução). A parte pessoal (perfil, pontos, a própria
// resposta) só é consultada quando a rodada ou a fase muda, ao entrar e a cada 30 s.
let mine = null;
let mineKey = '';
let mineAt = 0;
async function playerView(force) {
  const id = encodeURIComponent(gameId);
  const shared = await api('game/' + id + '/public');
  delete shared.generatedAt;
  // rankingVisible entra na chave: mostrar ou ocultar o ranking atualiza na hora os pontos do próprio jogador.
  const key = gameId + ':' + shared.phase + ':' + shared.roundNumber + ':' + (shared.round?.id || '') + ':' + shared.scene + ':' + shared.rankingVisible;
  if (token && (force || !mine || key !== mineKey || Date.now() - mineAt > 30000)) {
    mine = await api('game/' + id + '/player', undefined, token);
    mineKey = key;
    mineAt = Date.now();
  }
  return mergePlayer(shared, token ? mine : null);
}

function mergePlayer(shared, own) {
  let me = own?.id === shared.id ? own.me : null;
  // Ranking oculto: mesmo que o aparelho já tenha recebido os pontos antes, a tela não os mostra.
  if (me && shared.rankingVisible === false) {
    me = { ...me };
    delete me.score;
  }
  const { round: open, ...rest } = shared;
  const merged = { ...rest, me, serverTime: own?.serverTime, round: null };
  // Na fila de quem responde: a pergunta pública com a resposta deste aparelho.
  if (me && open && open.eligible?.includes(me.id)) {
    const { eligible, ...round } = open;
    merged.round = { ...round, myAnswer: own.round?.id === round.id ? own.round.myAnswer : null };
  }
  return merged;
}

async function refresh(force = false) {
  if (loading || working || loggedOut) return true;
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
    const update = gameId ? role === 'led' ? await api('game/' + encodeURIComponent(gameId) + '/led') : await playerView(force) : null;
    if (!working && !loggedOut && startingMutation === mutation && (force || failure || stableKey(update) !== stableKey(view))) {
      if (update?.scene !== view?.scene) page = 0;
      view = update;
      failure = '';
      render();
    }
    if (misses >= 2) connectionStatus(true);
    misses = 0;
    return true;
  } catch (error) {
    if (error.network) {
      misses++;
      if (misses >= 2) connectionStatus(false);
      if (!view) showFailure(error.message);
      return false;
    }
    if (error.status === 401 && role === 'led') {
      loggedOut = true;
      ledAuthChecked = false;
      document.body.classList.remove('led-page');
      loginPage('led', gameId, async () => {
        loggedOut = false;
        await refresh(true);
      });
    } else showFailure(error.message);
    return false;
  } finally {
    loading = false;
  }
}

// Ritmo da consulta ao servidor: 1 s com a partida em andamento (a pergunta precisa aparecer na hora),
// 3 s antes de começar ou depois de encerrar, 5 s com a tela em segundo plano;
// sem conexão, espera cada vez mais (2, 4, 8 s) para não congestionar uma rede já ruim.
function nextDelay() {
  if (document.hidden) return lite ? 10000 : 5000;
  if (misses) return Math.min(8000, 1000 * 2 ** Math.min(misses, 3));
  // O telão é um único aparelho: consulta a cada 1 s sempre, para reagir na hora ao "Iniciar quiz" do admin.
  if (role === 'led') return 1000;
  return !view || ['setup', 'final'].includes(view.phase) ? 3000 : 1000;
}

function poll() {
  refresh().finally(() => setTimeout(poll, nextDelay()));
}

async function playerMove(action, input) {
  if (working) return;
  working = true;
  mutation++;
  const current = gameId;
  try {
    // Resposta é segura de reenviar (o servidor aceita o mesmo envio de novo): até 4 tentativas.
    const attempts = action === 'answer' ? 4 : 1;
    let result;
    for (let attempt = 1; ; attempt++) {
      try {
        result = await api('game/' + encodeURIComponent(current) + '/' + action, input, token);
        break;
      } catch (error) {
        if (!error.network || attempt >= attempts) throw error;
        inform('Enviando sua resposta…');
        await new Promise(resolve => setTimeout(resolve, 700 * attempt));
      }
    }
    if (current !== gameId) return;
    if (result.token) {
      token = result.token;
      localStorage.setItem('quiz-player:' + gameId, token);
    }
    view = result.view || result;
    // A resposta do servidor já é a visão pessoal completa: vale como a última consulta própria.
    if (view?.me) {
      mine = view;
      mineAt = Date.now();
    }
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
  refresh(true).finally(() => setTimeout(poll, nextDelay()));
  // Voltou para a tela (celular desbloqueado, aba reaberta): atualiza na hora.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  window.addEventListener('online', () => refresh(true));
  if (role === 'led') {
    setInterval(() => {
      const podium = view?.baseMode === 'easy' && view?.mode === 'easy';
      if (!loggedOut && ['result','final'].includes(view?.scene) && view.rankingVisible !== false && view.ranking.length - (podium ? 3 : 0) > ledListSize(view)) {
        page++;
        renderLed();
      }
    }, 6000);
  }
}

// Contagem regressiva: 8 atualizações por segundo, ou 2 no modo leve (poupa bateria).
(function tick() {
  updateTimers();
  setTimeout(tick, lite ? 500 : 130);
})();

// Escolha de desempenho: muda na hora, sem recarregar; fecha o menu ao escolher ou tocar fora.
document.addEventListener('change', event => {
  if (event.target.name !== 'perf') return;
  performanceOpen = false;
  event.target.closest('details')?.removeAttribute('open');
  choosePerformance(event.target.value);
});
document.addEventListener('toggle', event => {
  if (event.target.classList?.contains('perf')) performanceOpen = event.target.open;
}, true);
document.addEventListener('click', event => {
  const menu = document.querySelector('details.perf[open]');
  if (menu && !menu.contains(event.target)) {
    menu.removeAttribute('open');
    performanceOpen = false;
  }
});
if (mode === 'admin') startAdmin(ledContent);
else if (mode === 'led' || mode === 'jogador') startAudience();
else home();
