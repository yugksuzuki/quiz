import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

export const root = new URL('../', import.meta.url);
export const path = relative => new URL(relative, root);
export const filePath = relative => fileURLToPath(path(relative));

// Arquivos do site embutidos no servidor (Cloudflare Worker ou função da Vercel).
export async function buildAssets() {
  const app = await build({ entryPoints:[filePath('public/app.js')], platform:'browser', bundle:true, minify:true, write:false });
  return {
    '/index.html': { mime:'text/html; charset=utf-8', data:await readFile(path('public/index.html'), 'utf8') },
    '/style.css': { mime:'text/css; charset=utf-8', data:await readFile(path('public/style.css'), 'utf8') },
    '/app.js': { mime:'text/javascript; charset=utf-8', data:app.outputFiles[0].text },
    '/logo.png': { mime:'image/png', data:(await readFile(path('public/logo.png'))).toString('base64'), base64:true },
  };
}
