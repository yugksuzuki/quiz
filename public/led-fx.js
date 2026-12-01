// Efeitos do painel de LED. Carregado só em /led, fora do app.js dos jogadores.
import { gsap } from 'gsap';

const reduced = matchMedia('(prefers-reduced-motion: reduce)');
// Segue o relógio real: em computador lento a entrada pula quadros, mas nunca fica para trás.
gsap.ticker.lagSmoothing(0);

// Descarga do raio: avisa o fundo (led-bg.js, se carregado) por evento da página.
function strike() {
  window.dispatchEvent(new Event('quiz:strike'));
}

// Modo leve (aparelho fraco ou internet ruim): sem desfoque, entradas mais curtas.
const lite = () => document.documentElement.classList.contains('lite');

// Saída da cena anterior: aproxima, desfoca e some, enquanto uma faixa de luz nas cores das
// equipes varre a tela no ângulo do raio e as partículas descarregam.
export function leaveScene(node) {
  if (reduced.matches || !node.parentElement) {
    node.remove();
    return;
  }
  const arena = node.parentElement;
  const wipe = document.createElement('div');
  wipe.className = 'wipe';
  wipe.setAttribute('aria-hidden', 'true');
  arena.append(wipe);
  strike();
  gsap.timeline({ onComplete: () => { node.remove(); wipe.remove(); } })
    .to(node, lite() ? { opacity: 0, duration: 0.3, ease: 'power1.in' } : { scale: 1.06, opacity: 0, filter: 'blur(10px)', duration: 0.45, ease: 'power2.in' }, 0)
    .fromTo(wipe, { xPercent: -140 }, { xPercent: 140, duration: 0.75, ease: 'power2.inOut' }, 0);
}

// Placar: ganho cresce, sobe e acende em verde com "+N" subindo; perda encolhe, desce e
// fica vermelha com "−N" caindo. A contagem acompanha o movimento.
function scoreChange(timeline, node, from, at) {
  const target = Number(node.dataset.score);
  const delta = target - from;
  if (!delta) return;
  const up = delta > 0;
  node.textContent = String(from);
  const counter = { value: from };
  timeline.to(counter, { value: target, duration: 0.9, ease: 'power2.out', onUpdate: () => { node.textContent = String(Math.round(counter.value)); } }, at);
  timeline.to(node, { scale: up ? 1.45 : 0.72, yPercent: up ? -18 : 18, color: up ? '#4aedaa' : '#ff8095', duration: 0.35, ease: 'power3.out' }, at);
  timeline.to(node, { scale: 1, yPercent: 0, color: '#f4f7ff', duration: 0.7, ease: 'expo.out', clearProps: 'color,scale,transform' }, at + 0.95);
  const badge = document.createElement('span');
  badge.className = 'score-delta ' + (up ? 'is-up' : 'is-down');
  badge.textContent = (up ? '+' : '−') + Math.abs(delta);
  node.parentElement.append(badge);
  timeline.fromTo(badge, { yPercent: 0, opacity: 0, scale: 0.6 }, { yPercent: up ? -160 : 160, opacity: 1, scale: 1, duration: 0.6, ease: 'expo.out' }, at + 0.05);
  timeline.to(badge, { opacity: 0, yPercent: up ? -240 : 240, duration: 0.5, ease: 'power2.in', onComplete: () => badge.remove() }, at + 1.1);
}

// X1: as duas roletas giram com desfoque de movimento, desaceleram e param no sorteado
// (A primeiro, B meio segundo depois); cada parada dá um clarão, e o "VS" bate no centro.
function spinReels(root, timeline) {
  const reels = [...root.querySelectorAll('.reel[data-fresh="1"]')];
  if (!reels.length) return 0;
  const flash = root.querySelector('.flash');
  let end = 0;
  reels.forEach((reel, index) => {
    const track = reel.querySelector('.reel-track');
    const items = track.children.length;
    if (items < 2) return;
    const stop = 2.8 + index * 0.55;
    timeline.from(reel, { y: 40, opacity: 0, duration: 0.5 }, index * 0.1);
    const blur = lite() ? {} : { filter: 'blur(6px)' };
    timeline.fromTo(track, { yPercent: -(items - 1) / items * 100, ...blur },
      { yPercent: 0, ...(lite() ? {} : { filter: 'blur(0px)' }), duration: stop, ease: 'power4.out' }, 0.2);
    timeline.fromTo(reel.querySelector('.reel-window'), { scale: 1 }, { scale: 1.1, duration: 0.12, ease: 'power2.out', yoyo: true, repeat: 1 }, 0.2 + stop - 0.05);
    timeline.fromTo(flash, { opacity: 0 }, { opacity: 0.35, duration: 0.05, ease: 'none' }, 0.2 + stop);
    timeline.to(flash, { opacity: 0, duration: 0.5 }, 0.25 + stop);
    timeline.call(strike, [], 0.2 + stop);
    end = Math.max(end, 0.2 + stop);
  });
  timeline.from(root.querySelector('.versus'), { scale: 3, opacity: 0, duration: 0.6, ease: 'expo.out' }, end + 0.1);
  return end + 0.7;
}

// Uma entrada orquestrada por troca de cena. Nas cenas com o raio, o momento é a queda:
// o raio desce de cima a baixo, o telão pisca, a logo pousa no degrau e as partículas descarregam.
export function enterScene(root, scene, previousScores) {
  if (reduced.matches || !root) return;
  const pick = selector => [...root.querySelectorAll(selector)];
  const timeline = gsap.timeline({ defaults: { ease: 'expo.out' } });
  // Garantia para o telão: nenhuma entrada passa do limite, mesmo em computador lento.
  setTimeout(() => timeline.progress(1), scene === 'draw' ? 5500 : 3200);

  let start = 0;
  // Sem o raio: o telão pisca, a logo entra e as partículas descarregam.
  const flash = root.querySelector('.flash');
  if (flash) {
    timeline.fromTo(flash, { opacity: 0 }, { opacity: 0.45, duration: 0.05, ease: 'none' }, 0.1);
    timeline.to(flash, { opacity: 0, duration: 0.6 }, 0.15);
    timeline.call(strike, [], 0.1);
    timeline.from(root.querySelector('.stage-logo'), { scale: 0.55, opacity: 0, y: -50, duration: 0.8 }, 0.12);
    const caption = root.querySelector('.caption');
    if (caption) timeline.from(caption, { y: 16, opacity: 0, duration: 0.6 }, 0.45);
    start = 0.3;
  }

  if (scene === 'draw') spinReels(root, timeline);
  if (scene === 'intro') {
    pick('.side').forEach((side, index) => {
      timeline.from(side.querySelector('.team-box'), { y: -28, opacity: 0, duration: 0.7 }, start);
      timeline.from(side.querySelectorAll('.member'), { x: index ? 50 : -50, opacity: 0, duration: 0.7, stagger: 0.05 }, start + 0.15);
    });
  }
  if (scene === 'question') {
    timeline.from(root.querySelector('.stage-main h1'), { y: 24, opacity: 0, duration: 0.6 }, 0.15);
    timeline.from(pick('.stage-main .option'), { y: 20, opacity: 0, duration: 0.45, stagger: 0.08 }, 0.35);
    timeline.from(root.querySelector('.timer-ring'), { scale: 0.6, opacity: 0, duration: 0.6 }, 0.65);
    timeline.from(pick('.side li'), { opacity: 0, x: (index, node) => (node.closest('.side') === root.querySelector('.side') ? -24 : 24), duration: 0.4, stagger: 0.025 }, 0.25);
  }
  if (scene === 'result' || scene === 'final') {
    timeline.from(pick('.team-box'), { y: -28, opacity: 0, duration: 0.6, stagger: 0.1 }, start);
    pick('.score').forEach(node => scoreChange(timeline, node, previousScores.get(node.closest('.side')?.dataset.team) ?? 0, start + 0.45));
    timeline.from(pick('.member'), { scale: 0.7, opacity: 0, duration: 0.5, stagger: 0.035 }, start + 0.1);
    // Quem acertou ou venceu recebe um segundo impulso depois da entrada.
    timeline.from(pick('.member.is-hit .avatar'), { scale: 0.75, duration: 0.6, stagger: 0.03 }, start + 0.7);
  }
  if (scene === 'final') {
    // Os dois lados entram coloridos; depois da contagem, a equipe perdedora apaga.
    const loser = root.querySelector('.side.is-loser');
    if (loser) timeline.fromTo(loser, { opacity: 1, filter: 'grayscale(0)' }, { opacity: 0.32, filter: 'grayscale(1)', duration: 0.8, ease: 'power2.inOut' }, start + 1.4);
    const champion = root.querySelector('.side.is-champion');
    if (champion) timeline.from(champion, { backgroundColor: 'rgba(0,0,0,0)', duration: 0.7 }, start + 1.4);
    timeline.from(root.querySelector('.final-call'), { scale: 1.5, opacity: 0, duration: 0.7 }, start + 1.5);
  }
}

// Painel de sons (instant buttons): sintetizados aqui mesmo com a Web Audio API, sem arquivos de áudio.
// Cada som é uma pequena receita de tons e ruído. ctx é o AudioContext liberado pelo botão "Ativar som".
let master;
function output(ctx) {
  if (master?.context === ctx) return master;
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -14;
  compressor.ratio.value = 6;
  master = ctx.createGain();
  master.gain.value = 0.85;
  master.connect(compressor).connect(ctx.destination);
  return master;
}

function envelope(ctx, at, attack, hold, release, peak) {
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(peak, at + attack);
  gain.gain.setValueAtTime(peak, at + attack + hold);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + attack + hold + release);
  return gain;
}

function tone(ctx, { at = 0, freq, to, dur = 0.3, type = 'sine', peak = 0.3, attack = 0.005, release = 0.2, filter }) {
  const start = ctx.currentTime + at;
  const osc = ctx.createOscillator();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  if (to) osc.frequency.exponentialRampToValueAtTime(to, start + dur + release);
  const gain = envelope(ctx, start, attack, dur, release, peak);
  let node = osc;
  if (filter) {
    const lowpass = ctx.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.value = filter;
    node = node.connect(lowpass);
  }
  node.connect(gain).connect(output(ctx));
  osc.start(start);
  osc.stop(start + attack + dur + release + 0.05);
  return osc;
}

let noiseBuffer;
function noise(ctx, { at = 0, dur = 0.2, peak = 0.3, attack = 0.002, release = 0.15, type = 'bandpass', freq = 1500, q = 1, to }) {
  if (!noiseBuffer || noiseBuffer.sampleRate !== ctx.sampleRate) {
    noiseBuffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let index = 0; index < data.length; index++) data[index] = Math.random() * 2 - 1;
  }
  const start = ctx.currentTime + at;
  const source = ctx.createBufferSource();
  source.buffer = noiseBuffer;
  source.loop = true;
  const filter = ctx.createBiquadFilter();
  filter.type = type;
  filter.frequency.setValueAtTime(freq, start);
  if (to) filter.frequency.exponentialRampToValueAtTime(to, start + dur);
  filter.Q.value = q;
  source.connect(filter).connect(envelope(ctx, start, attack, dur, release, peak)).connect(output(ctx));
  source.start(start, Math.random());
  source.stop(start + attack + dur + release + 0.05);
}

const recipes = {
  acerto(ctx) {
    tone(ctx, { freq: 880, dur: 0.08, type: 'triangle', peak: 0.35, release: 0.25 });
    tone(ctx, { at: 0.1, freq: 1318, dur: 0.12, type: 'triangle', peak: 0.35, release: 0.5 });
  },
  erro(ctx) {
    tone(ctx, { freq: 150, to: 110, dur: 0.55, type: 'sawtooth', peak: 0.3, release: 0.15, filter: 900 });
    tone(ctx, { freq: 156, to: 114, dur: 0.55, type: 'square', peak: 0.12, release: 0.15, filter: 700 });
  },
  tempo(ctx) {
    for (const at of [0, 0.32]) tone(ctx, { at, freq: 220, dur: 0.22, type: 'square', peak: 0.22, release: 0.06, filter: 1600 });
    tone(ctx, { at: 0.64, freq: 220, dur: 0.8, type: 'square', peak: 0.25, release: 0.3, filter: 1600 });
  },
  aplausos(ctx) {
    // Muitas palmas curtas e aleatórias, com volume que cresce e some.
    for (let index = 0; index < 160; index++) {
      const at = Math.random() * 2.8;
      const swell = Math.sin(Math.PI * Math.min(1, at / 2.8)) * 0.8 + 0.2;
      noise(ctx, { at, dur: 0.01, release: 0.05 + Math.random() * 0.04, peak: 0.18 * swell, freq: 900 + Math.random() * 1800, q: 1.4 });
    }
  },
  tambores(ctx) {
    // Rufar que acelera e cresce, com prato no final.
    let at = 0;
    for (let index = 0; index < 46; index++) {
      const strength = 0.06 + (index / 46) * 0.22;
      noise(ctx, { at, dur: 0.01, release: 0.06, peak: strength, type: 'highpass', freq: 1200, q: 0.7 });
      tone(ctx, { at, freq: 190, to: 140, dur: 0.01, peak: strength * 0.8, release: 0.06 });
      at += 0.055 - index * 0.0004;
    }
    noise(ctx, { at: at + 0.05, dur: 0.05, release: 1.6, peak: 0.32, type: 'highpass', freq: 5000, q: 0.5 });
    tone(ctx, { at: at + 0.05, freq: 120, to: 60, dur: 0.05, peak: 0.45, release: 0.4 });
  },
  suspense(ctx) {
    // Zumbido grave que sobe, com batidas de coração.
    tone(ctx, { freq: 55, to: 82, dur: 3, type: 'sawtooth', peak: 0.16, attack: 0.6, release: 0.8, filter: 420 });
    tone(ctx, { freq: 58, to: 87, dur: 3, type: 'sawtooth', peak: 0.12, attack: 0.6, release: 0.8, filter: 420 });
    for (const at of [0.2, 0.42, 1.2, 1.42, 2.2, 2.42, 3.1, 3.32]) tone(ctx, { at, freq: 70, to: 40, dur: 0.02, peak: 0.45, release: 0.18 });
  },
  tictac(ctx) {
    for (let index = 0; index < 10; index++) {
      tone(ctx, { at: index * 0.5, freq: index % 2 ? 1500 : 2100, dur: 0.005, type: 'square', peak: 0.2, release: 0.04, filter: 4000 });
    }
  },
  vitoria(ctx) {
    // Fanfarra: arpejo de metais e acorde final.
    const notes = [[0, 523], [0.14, 659], [0.28, 784], [0.42, 1046]];
    for (const [at, freq] of notes) tone(ctx, { at, freq, dur: 0.1, type: 'sawtooth', peak: 0.16, release: 0.08, filter: 2600 });
    for (const freq of [523, 659, 784, 1046]) tone(ctx, { at: 0.6, freq, dur: 0.9, type: 'sawtooth', peak: 0.1, attack: 0.03, release: 0.6, filter: 2400 });
    noise(ctx, { at: 0.6, dur: 0.05, release: 1.2, peak: 0.12, type: 'highpass', freq: 6000 });
  },
  buzina(ctx) {
    // Buzina de estádio: três toques, o último longo.
    for (const [at, dur] of [[0, 0.16], [0.24, 0.16], [0.48, 0.9]]) {
      for (const freq of [466, 587, 698]) tone(ctx, { at, freq, dur, type: 'sawtooth', peak: 0.09, attack: 0.02, release: 0.08, filter: 3000 });
    }
  },
  badumtss(ctx) {
    tone(ctx, { freq: 200, to: 110, dur: 0.03, peak: 0.5, release: 0.18 });
    tone(ctx, { at: 0.2, freq: 150, to: 80, dur: 0.03, peak: 0.5, release: 0.22 });
    noise(ctx, { at: 0.45, dur: 0.03, release: 1.3, peak: 0.3, type: 'highpass', freq: 6500, q: 0.6 });
  },
  whoosh(ctx) {
    noise(ctx, { dur: 0.5, attack: 0.25, release: 0.4, peak: 0.4, freq: 300, to: 3500, q: 2.5 });
  },
  atencao(ctx) {
    // Ding-dong de aviso.
    for (const [at, freq] of [[0, 659], [0.45, 523]]) {
      tone(ctx, { at, freq, dur: 0.02, peak: 0.32, release: 1.2 });
      tone(ctx, { at, freq: freq * 2.01, dur: 0.02, peak: 0.08, release: 0.6 });
    }
  },
};

export function playSound(ctx, name) {
  if (!ctx || !recipes[name]) return;
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  recipes[name](ctx);
}
