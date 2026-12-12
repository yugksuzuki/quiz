// Efeitos do painel de LED. Carregado só em /led, fora do app.js dos jogadores.
import { gsap } from 'gsap';

const reduced = matchMedia('(prefers-reduced-motion: reduce)');
// Segue o relógio real: em computador lento a entrada pula quadros, mas nunca fica para trás.
gsap.ticker.lagSmoothing(0);

// Pulso das partículas: avisa o fundo (led-bg.js, se carregado) por evento da página.
function pulse() {
  window.dispatchEvent(new Event('quiz:pulse'));
}

// Modo leve (aparelho fraco ou internet ruim): sem desfoque, entradas mais curtas.
const lite = () => document.documentElement.classList.contains('lite');

// Saída da cena anterior: aproxima, desfoca e some, enquanto as partículas pulsam.
export function leaveScene(node) {
  if (reduced.matches || !node.parentElement) {
    node.remove();
    return;
  }
  pulse();
  gsap.timeline({ onComplete: () => node.remove() })
    .to(node, lite() ? { opacity: 0, duration: 0.3, ease: 'power1.in' } : { scale: 1.06, opacity: 0, filter: 'blur(10px)', duration: 0.45, ease: 'power2.in' }, 0);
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
// (A primeiro, B meio segundo depois); cada parada dá um pulso nas partículas, e o "VS" bate no centro.
function spinReels(root, timeline) {
  const reels = [...root.querySelectorAll('.reel[data-fresh="1"]')];
  if (!reels.length) return 0;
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
    timeline.call(pulse, [], 0.2 + stop);
    end = Math.max(end, 0.2 + stop);
  });
  timeline.from(root.querySelector('.versus'), { scale: 3, opacity: 0, duration: 0.6, ease: 'expo.out' }, end + 0.1);
  return end + 0.7;
}

// Uma entrada orquestrada por troca de cena.
// Roleta do sorteio de decks: gira pela lista e para no deck sorteado (centro), com um pulso nas partículas.
// A tela já nasce no estado final; a animação vai de uma posição girada até ele. Se a página abrir no meio do
// sorteio (recarregou), segue de onde o servidor está.
function deckDraw(scene) {
  const ms = Number(scene.dataset.ms);
  const elapsed = Number(scene.dataset.elapsed);
  if (reduced.matches || scene.classList.contains('is-done')) {
    scene.classList.add('is-done');
    return;
  }
  const track = scene.querySelector('.draw-track');
  const rows = track.children.length;
  const spin = 3.4;
  const timeline = gsap.timeline();
  timeline.from(scene.querySelector('.draw-head'), { y: -30, opacity: 0, duration: 0.6, ease: 'expo.out' }, 0);
  timeline.from(scene.querySelector('.draw-stage'), { scale: 0.86, opacity: 0, duration: 0.7, ease: 'expo.out' }, 0.1);
  timeline.fromTo(track, { yPercent: -((rows - 3) / rows) * 100 }, { yPercent: 0, duration: spin, ease: 'power4.out' }, 0.5);
  if (!lite()) timeline.fromTo(track, { filter: 'blur(7px)' }, { filter: 'blur(0px)', duration: spin * 0.8, ease: 'power2.out' }, 0.5);
  const stop = 0.5 + spin;
  timeline.call(() => { pulse(); scene.classList.add('is-done'); }, [], stop - 0.05);
  timeline.fromTo(scene.querySelector('.draw-frame'), { scale: 1 }, { scale: 1.07, duration: 0.18, yoyo: true, repeat: 1, ease: 'power2.out' }, stop - 0.05);
  timeline.from(scene.querySelector('.draw-result'), { y: 14, opacity: 0, duration: 0.5, ease: 'expo.out' }, stop);
  if (elapsed > 0) timeline.time(Math.min(elapsed / 1000, timeline.duration()));
  // Garantia: ao fim do prazo do sorteio, o estado final vale, mesmo em computador lento.
  setTimeout(() => { timeline.progress(1); scene.classList.add('is-done'); }, Math.max(0, ms - elapsed));
}

export function enterScene(root, scene, previousScores) {
  const deck = root?.querySelector('.deck-draw');
  if (deck) {
    deckDraw(deck);
    return;
  }
  if (reduced.matches || !root) return;
  const pick = selector => [...root.querySelectorAll(selector)];
  const timeline = gsap.timeline({ defaults: { ease: 'expo.out' } });
  // Garantia para o telão: nenhuma entrada passa do limite, mesmo em computador lento.
  setTimeout(() => timeline.progress(1), scene === 'draw' ? 5500 : 3200);

  let start = 0;
  // A logo entra e as partículas pulsam.
  if (root.querySelector('.stage-center')) {
    timeline.call(pulse, [], 0.1);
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
