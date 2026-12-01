import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

export const root = new URL('../', import.meta.url);
export const path = relative => new URL(relative, root);
export const filePath = relative => fileURLToPath(path(relative));

const fonts = {
  '/fonts/anton-400.woff2': '@fontsource/anton/files/anton-latin-400-normal.woff2',
  '/fonts/outfit-400.woff2': '@fontsource/outfit/files/outfit-latin-400-normal.woff2',
  '/fonts/outfit-600.woff2': '@fontsource/outfit/files/outfit-latin-600-normal.woff2',
  '/fonts/outfit-800.woff2': '@fontsource/outfit/files/outfit-latin-800-normal.woff2',
};

// Tailwind v4 só com tema e utilitários (sem preflight), compilado pela CLI.
function tailwind() {
  const cli = filePath('node_modules/@tailwindcss/cli/dist/index.mjs');
  const result = spawnSync(process.execPath, [cli, '-i', filePath('public/tailwind.css'), '--minify'], { cwd: fileURLToPath(root), encoding: 'utf8' });
  if (result.status !== 0) throw new Error('Tailwind falhou:\n' + result.stderr);
  return result.stdout;
}

async function bundle(entry) {
  const result = await build({ entryPoints:[filePath(entry)], platform:'browser', format:'esm', bundle:true, minify:true, write:false, target:'es2022' });
  return result.outputFiles[0].text;
}

const binary = async file => (await readFile(path(file))).toString('base64');

// Arquivos do site embutidos no servidor (Cloudflare Worker ou função da Vercel).
// cache "revalidate": muda a cada deploy, o navegador confere a versão (ETag) e recebe 304 se nada mudou.
// cache "long": fontes, logo e ícone; ficam guardados no aparelho e na CDN.
// media: vídeo de abertura embutido no servidor (prévia local e Worker). Na Vercel ele vai como arquivo
// estático da CDN (ver build-vercel.mjs), que já aceita pedidos por partes e não pesa na função.
export async function buildAssets({ media = true } = {}) {
  const js = 'text/javascript; charset=utf-8';
  const css = 'text/css; charset=utf-8';
  const assets = {
    '/index.html': { mime:'text/html; charset=utf-8', data:await readFile(path('public/index.html'), 'utf8'), cache:'revalidate' },
    '/style.css': { mime:css, data:await readFile(path('public/style.css'), 'utf8'), cache:'revalidate' },
    '/tailwind.css': { mime:css, data:tailwind(), cache:'revalidate' },
    '/app.js': { mime:js, data:await bundle('public/app.js'), cache:'revalidate' },
    // Só o telão baixa estes: animações (GSAP) e, em aparelhos que aguentam, o fundo 3D (Three.js).
    '/led-fx.js': { mime:js, data:await bundle('public/led-fx.js'), cache:'revalidate' },
    '/led-bg.js': { mime:js, data:await bundle('public/led-bg.js'), cache:'revalidate' },
    '/logo.webp': { mime:'image/webp', data:await binary('public/logo.webp'), base64:true, cache:'long' },
    '/icon-192.png': { mime:'image/png', data:await binary('public/icon-192.png'), base64:true, cache:'long' },
    '/media/abertura-final.webp': { mime:'image/webp', data:await binary('public/media/abertura-final.webp'), base64:true, cache:'long' },
  };
  if (media) assets['/media/abertura.mp4'] = { mime:'video/mp4', data:await binary('public/media/abertura.mp4'), base64:true, cache:'long' };
  for (const [route, source] of Object.entries(fonts)) {
    assets[route] = { mime:'font/woff2', data:await binary('node_modules/' + source), base64:true, cache:'long' };
  }
  for (const asset of Object.values(assets)) {
    asset.etag = '"' + createHash('sha256').update(asset.data).digest('base64url').slice(0, 22) + '"';
  }
  return assets;
}
