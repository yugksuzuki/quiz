// Fundo do telão (Three.js): partículas ciano à esquerda (Equipe A) e magenta à direita (Equipe B).
// Arquivo separado: aparelhos fracos ou com economia de dados nem baixam este código.
import { WebGLRenderer, Scene, OrthographicCamera, BufferGeometry, Float32BufferAttribute, Points, ShaderMaterial, AdditiveBlending, PlaneGeometry, Mesh } from 'three';

const reduced = matchMedia('(prefers-reduced-motion: reduce)');

export function startBackground(canvas) {
  let renderer;
  try {
    renderer = new WebGLRenderer({ canvas, alpha: true, antialias: false, powerPreference: 'low-power' });
  } catch {
    return;
  }
  // Qualidade pelo aparelho: menos partículas e menos pixels quando há poucos núcleos.
  const cores = navigator.hardwareConcurrency || 4;
  const capacity = cores >= 8 ? 420 : cores >= 6 ? 300 : 200;
  renderer.setPixelRatio(Math.min(devicePixelRatio, cores >= 8 ? 1.5 : 1));
  const scene = new Scene();
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const position = new Float32Array(capacity * 3);
  const seed = new Float32Array(capacity);
  for (let index = 0; index < capacity; index++) {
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
  // Flares de luz (azul em cima à esquerda, vermelho embaixo à direita): núcleo, faixa horizontal
  // de lente e um anel fraco. Respiram devagar, fora de fase, e acendem junto com a descarga do raio.
  const flares = new ShaderMaterial({
    transparent: true, depthWrite: false, depthTest: false, blending: AdditiveBlending,
    uniforms: { time: { value: 0 }, surge: { value: 0 }, aspect: { value: 16 / 9 } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `
      varying vec2 vUv; uniform float time; uniform float surge; uniform float aspect;
      vec3 flare(vec2 p, vec2 center, vec3 color, float size, float streakWidth) {
        vec2 d = p - center; d.x *= aspect;
        float r = length(d);
        float core = exp(-r * r / (size * size));
        float streak = exp(-abs(d.y) * streakWidth) * exp(-abs(d.x) * 0.9);
        float ring = exp(-pow((r - size * 2.4) * 16.0, 2.0)) * 0.18;
        return color * (core * 1.1 + streak * 0.85 + ring);
      }
      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float t = time * 0.12;
        vec2 blue = vec2(-0.86 + 0.05 * sin(t), 0.80 + 0.04 * cos(t * 1.3));
        vec2 red = vec2(0.86 + 0.05 * cos(t * 0.9), -0.78 + 0.04 * sin(t * 1.1));
        float breathe = 0.5 + 0.5 * sin(time * 0.7);
        float width = 55.0 / (1.0 + surge * 1.5);
        vec3 color = flare(p, blue, vec3(0.18, 0.52, 1.0), 0.26, width) * (0.7 + 0.3 * breathe)
                   + flare(p, red, vec3(1.0, 0.16, 0.24), 0.26, width) * (1.0 - 0.3 * breathe);
        color *= 0.85 + surge * 0.9;
        gl_FragColor = vec4(color, max(color.r, max(color.g, color.b)));
      }`,
  });
  const flareMesh = new Mesh(new PlaneGeometry(2, 2), flares);
  flareMesh.renderOrder = -1;
  scene.add(flareMesh);
  scene.add(new Points(geometry, material));

  const resize = () => {
    const { clientWidth: width, clientHeight: height } = canvas;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    material.uniforms.scale.value = Math.min(1.4, width / 1000);
    flares.uniforms.aspect.value = width / height;
  };
  new ResizeObserver(resize).observe(canvas);
  resize();

  // Descarga do raio (evento enviado pelas animações): medida pelo relógio real, 0,7 s.
  let strikeAt = -Infinity;
  window.addEventListener('quiz:strike', () => { strikeAt = performance.now(); });

  // Se o aparelho não sustenta ~30 quadros por segundo, reduz as partículas pela metade (até 60).
  let count = capacity;
  let slowFrames = 0;
  const start = performance.now();
  let last = start;
  const frame = now => {
    const delta = Math.min(0.1, (now - last) / 1000);
    last = now;
    slowFrames = delta > 0.034 ? slowFrames + 1 : Math.max(0, slowFrames - 1);
    if (slowFrames > 45 && count > 60) {
      count = Math.max(60, Math.floor(count / 2));
      geometry.setDrawRange(0, count);
      slowFrames = 0;
    }
    const surgeLevel = Math.max(0, 1 - (now - strikeAt) / 700) ** 2;
    material.uniforms.surge.value = surgeLevel;
    material.uniforms.drift.value += surgeLevel * delta * 0.5;
    material.uniforms.time.value = (now - start) / 1000;
    flares.uniforms.time.value = material.uniforms.time.value;
    flares.uniforms.surge.value = surgeLevel;
    renderer.render(scene, camera);
    if (paused()) return;
    requestAnimationFrame(frame);
  };
  // Economia (modo leve), movimento reduzido ou tela em segundo plano: para de desenhar (poupa bateria).
  const paused = () => reduced.matches || document.hidden || document.documentElement.classList.contains('lite');
  let running = true;
  const resume = () => {
    if (paused()) {
      running = false;
      return;
    }
    if (!running) {
      running = true;
      last = performance.now();
      requestAnimationFrame(frame);
    }
  };
  window.addEventListener('quiz:performance', resume);
  document.addEventListener('visibilitychange', resume);
  reduced.addEventListener('change', resume);
  requestAnimationFrame(frame);
}
