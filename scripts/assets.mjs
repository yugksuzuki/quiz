import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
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

// Arquivos do site embutidos no servidor (Cloudflare Worker ou função da Vercel).
export async function buildAssets() {
  const js = 'text/javascript; charset=utf-8';
  const assets = {
    '/index.html': { mime:'text/html; charset=utf-8', data:await readFile(path('public/index.html'), 'utf8') },
    '/style.css': { mime:'text/css; charset=utf-8', data:await readFile(path('public/style.css'), 'utf8') },
    '/tailwind.css': { mime:'text/css; charset=utf-8', data:tailwind() },
    '/app.js': { mime:js, data:await bundle('public/app.js') },
    // GSAP e Three.js ficam fora do app.js: só o painel de LED carrega este arquivo.
    '/led-fx.js': { mime:js, data:await bundle('public/led-fx.js') },
    '/logo.png': { mime:'image/png', data:(await readFile(path('public/logo.png'))).toString('base64'), base64:true },
  };
  for (const [route, source] of Object.entries(fonts)) {
    assets[route] = { mime:'font/woff2', data:(await readFile(path('node_modules/' + source))).toString('base64'), base64:true };
  }
  return assets;
}
