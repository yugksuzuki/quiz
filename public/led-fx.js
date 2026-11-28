// Efeitos do painel de LED. Carregado só em /led, fora do app.js dos jogadores.
import { gsap } from 'gsap';
import { WebGLRenderer, Scene, OrthographicCamera, BufferGeometry, Float32BufferAttribute, Points, ShaderMaterial, AdditiveBlending } from 'three';

const reduced = matchMedia('(prefers-reduced-motion: reduce)');
// Segue o relógio real: em computador lento a entrada pula quadros, mas nunca fica para trás.
gsap.ticker.lagSmoothing(0);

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
    uniforms: { time: { value: 0 }, scale: { value: 1 } },
    vertexShader: `
      attribute float seed; uniform float time; uniform float scale; varying float vSeed; varying float vSide;
      void main() {
        vec3 p = position;
        p.y = mod(p.y + 1.0 + time * (0.015 + seed * 0.03), 2.0) - 1.0;
        p.x += sin(time * 0.4 + seed * 6.28) * 0.015;
        vSeed = seed; vSide = p.x;
        gl_Position = vec4(p, 1.0);
        gl_PointSize = (1.5 + seed * 3.5) * scale;
      }`,
    fragmentShader: `
      varying float vSeed; varying float vSide;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        if (d > 0.5) discard;
        vec3 cyan = vec3(0.28, 0.89, 0.99); vec3 magenta = vec3(0.98, 0.35, 0.83);
        vec3 color = mix(cyan, magenta, smoothstep(-0.25, 0.25, vSide));
        gl_FragColor = vec4(color, (1.0 - d * 2.0) * (0.18 + vSeed * 0.35));
      }`,
  });
  scene.add(new Points(geometry, material));

  const resize = () => {
    const { clientWidth: width, clientHeight: height } = canvas;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    material.uniforms.scale.value = width / 900;
  };
  new ResizeObserver(resize).observe(canvas);
  resize();

  const start = performance.now();
  const frame = now => {
    material.uniforms.time.value = (now - start) / 1000;
    renderer.render(scene, camera);
    if (!reduced.matches && !document.hidden) requestAnimationFrame(frame);
  };
  document.addEventListener('visibilitychange', () => { if (!document.hidden) requestAnimationFrame(frame); });
  reduced.addEventListener('change', () => requestAnimationFrame(frame));
  requestAnimationFrame(frame);
}

// Uma entrada orquestrada por troca de cena; nada se move sozinho depois disso.
export function enterScene(root, scene, previousScores) {
  if (reduced.matches || !root) return;
  const pick = selector => [...root.querySelectorAll(selector)];
  const timeline = gsap.timeline({ defaults: { ease: 'power3.out' } });
  // Garantia para o telão: nenhuma entrada passa de 3 s, mesmo em computador lento.
  setTimeout(() => timeline.progress(1), 3000);
  const bolt = root.querySelector('.bolt path');
  if (bolt) {
    const length = bolt.getTotalLength();
    timeline.fromTo(bolt, { strokeDasharray: length, strokeDashoffset: length }, { strokeDashoffset: 0, duration: 0.9, ease: 'power2.inOut' }, 0);
  }
  if (scene === 'intro') {
    timeline.from(root.querySelector('.stage-core'), { scale: 0.7, opacity: 0, duration: 0.8, ease: 'back.out(1.6)' }, 0.2);
    pick('.side').forEach((side, index) => {
      timeline.from(side.querySelector('h2'), { y: -30, opacity: 0, duration: 0.6 }, 0.4);
      timeline.from(side.querySelectorAll('.member'), { x: index ? 60 : -60, opacity: 0, duration: 0.6, stagger: 0.07 }, 0.5);
    });
  }
  if (scene === 'question') {
    timeline.from(root.querySelector('.stage-main h1'), { y: 24, opacity: 0, duration: 0.6 }, 0);
    timeline.from(pick('.stage-main .option'), { y: 20, opacity: 0, duration: 0.45, stagger: 0.08 }, 0.25);
    timeline.from(root.querySelector('.timer-ring'), { scale: 0.6, opacity: 0, duration: 0.5, ease: 'back.out(2)' }, 0.55);
    timeline.from(pick('.side li'), { opacity: 0, duration: 0.4, stagger: 0.03 }, 0.2);
  }
  if (scene === 'result' || scene === 'final') {
    timeline.from(pick('.team-box'), { y: -24, opacity: 0, duration: 0.6, stagger: 0.12 }, 0);
    pick('.score').forEach(node => {
      const target = Number(node.dataset.score);
      const counter = { value: previousScores.get(node.closest('.side')?.dataset.team) ?? 0 };
      if (counter.value === target) return;
      node.textContent = String(counter.value);
      timeline.to(counter, { value: target, duration: 1.1, ease: 'power1.out', onUpdate: () => { node.textContent = String(Math.round(counter.value)); } }, 0.5);
    });
    timeline.from(pick('.member'), { scale: 0.6, opacity: 0, duration: 0.45, stagger: 0.05, ease: 'back.out(2)' }, 0.3);
    timeline.from(root.querySelector('.stage-core'), { opacity: 0, duration: 0.6 }, 0.2);
    // Destaque de quem acertou/venceu: um segundo impulso depois da entrada.
    timeline.from(pick('.member.is-hit .avatar'), { scale: 0.7, duration: 0.5, stagger: 0.04, ease: 'back.out(3)' }, 0.9);
  }
  if (scene === 'final') {
    // Os dois lados entram coloridos; depois da contagem, a equipe perdedora apaga.
    const loser = root.querySelector('.side.is-loser');
    if (loser) timeline.fromTo(loser, { opacity: 1, filter: 'grayscale(0)' }, { opacity: 0.32, filter: 'grayscale(1)', duration: 0.9, ease: 'power2.inOut' }, 1.5);
    const champion = root.querySelector('.side.is-champion');
    if (champion) timeline.from(champion, { backgroundColor: 'rgba(0,0,0,0)', duration: 0.8 }, 1.5);
    timeline.from(root.querySelector('.final-call'), { scale: 1.6, opacity: 0, duration: 0.7, ease: 'back.out(2)' }, 1.6);
  }
}
