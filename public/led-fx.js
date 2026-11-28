// Efeitos do painel de LED. Carregado só em /led, fora do app.js dos jogadores.
import { gsap } from 'gsap';
import { WebGLRenderer, Scene, OrthographicCamera, BufferGeometry, Float32BufferAttribute, Points, ShaderMaterial, AdditiveBlending } from 'three';

const reduced = matchMedia('(prefers-reduced-motion: reduce)');
// Segue o relógio real: em computador lento a entrada pula quadros, mas nunca fica para trás.
gsap.ticker.lagSmoothing(0);

// Descarga do raio: as partículas aceleram e acendem por um instante e voltam ao normal.
// Medida pelo relógio real (0,7 s), igual em qualquer computador.
let strikeAt = -Infinity;
export function strike() {
  strikeAt = performance.now();
}

// Fundo: partículas ciano à esquerda (Equipe A) e magenta à direita (Equipe B), subindo devagar.
export function startBackground(canvas) {
  let renderer;
  try {
    renderer = new WebGLRenderer({ canvas, alpha: true, antialias: false, powerPreference: 'low-power' });
  } catch {
    return;
  }
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  const scene = new Scene();
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const count = 420;
  const position = new Float32Array(count * 3);
  const seed = new Float32Array(count);
  for (let index = 0; index < count; index++) {
    position[index * 3] = Math.random() * 2 - 1;
    position[index * 3 + 1] = Math.random() * 2 - 1;
    seed[index] = Math.random();
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(position, 3));
  geometry.setAttribute('seed', new Float32BufferAttribute(seed, 1));
  const material = new ShaderMaterial({
    transparent: true, depthWrite: false, blending: AdditiveBlending,
    uniforms: { time: { value: 0 }, scale: { value: 1 }, surge: { value: 0 }, drift: { value: 0 } },
    vertexShader: `
      attribute float seed; uniform float time; uniform float scale; uniform float surge; uniform float drift; varying float vSeed; varying float vSide; varying float vSurge;
      void main() {
        vec3 p = position;
        p.y = mod(p.y + 1.0 + time * (0.015 + seed * 0.03) + drift * (0.4 + seed), 2.0) - 1.0;
        p.x += sin(time * 0.4 + seed * 6.28) * 0.015;
        vSeed = seed; vSide = p.x; vSurge = surge;
        gl_Position = vec4(p, 1.0);
        gl_PointSize = (1.2 + seed * 2.6) * scale * (1.0 + surge * 0.7);
      }`,
    fragmentShader: `
      varying float vSeed; varying float vSide; varying float vSurge;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        if (d > 0.5) discard;
        vec3 cyan = vec3(0.28, 0.89, 0.99); vec3 magenta = vec3(0.98, 0.35, 0.83);
        vec3 color = mix(cyan, magenta, smoothstep(-0.25, 0.25, vSide));
        gl_FragColor = vec4(mix(color, vec3(1.0), vSurge * 0.35), (1.0 - d * 2.0) * (0.16 + vSeed * 0.3) * (1.0 + vSurge * 1.4));
      }`,
  });
  scene.add(new Points(geometry, material));

  const resize = () => {
    const { clientWidth: width, clientHeight: height } = canvas;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    material.uniforms.scale.value = Math.min(1.4, width / 1000);
  };
  new ResizeObserver(resize).observe(canvas);
  resize();

  const start = performance.now();
  let last = start;
  const frame = now => {
    const delta = Math.min(0.1, (now - last) / 1000);
    last = now;
    const surgeLevel = Math.max(0, 1 - (now - strikeAt) / 700) ** 2;
    material.uniforms.surge.value = surgeLevel;
    material.uniforms.drift.value += surgeLevel * delta * 0.5;
    material.uniforms.time.value = (now - start) / 1000;
    renderer.render(scene, camera);
    if (!reduced.matches && !document.hidden) requestAnimationFrame(frame);
  };
  document.addEventListener('visibilitychange', () => { if (!document.hidden) requestAnimationFrame(frame); });
  reduced.addEventListener('change', () => requestAnimationFrame(frame));
  requestAnimationFrame(frame);
}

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
    .to(node, { scale: 1.06, opacity: 0, filter: 'blur(10px)', duration: 0.45, ease: 'power2.in' }, 0)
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

// Duelo 1x1: as duas roletas giram com desfoque de movimento, desaceleram e param no sorteado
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
    timeline.fromTo(track, { yPercent: -(items - 1) / items * 100, filter: 'blur(6px)' },
      { yPercent: 0, filter: 'blur(0px)', duration: stop, ease: 'power4.out' }, 0.2);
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
  const boltWrap = root.querySelector('.bolt-wrap');
  if (boltWrap) {
    const flash = root.querySelector('.flash');
    timeline.fromTo(boltWrap, { clipPath: 'inset(0% 0% 100% 0%)' }, { clipPath: 'inset(0% 0% 0% 0%)', duration: 0.42, ease: 'power3.in' }, 0);
    timeline.fromTo(flash, { opacity: 0 }, { opacity: 0.45, duration: 0.05, ease: 'none' }, 0.42);
    timeline.to(flash, { opacity: 0, duration: 0.6 }, 0.47);
    timeline.call(strike, [], 0.42);
    timeline.from(root.querySelector('.stage-logo'), { scale: 0.55, opacity: 0, y: -50, duration: 0.8 }, 0.44);
    timeline.from(root.querySelector('.caption'), { y: 16, opacity: 0, duration: 0.6 }, 0.75);
    start = 0.55;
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
