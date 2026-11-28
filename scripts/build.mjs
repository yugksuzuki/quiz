import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { mkdir, readFile, writeFile, copyFile, rm } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const path = relative => new URL(relative, root);
await rm(path('dist'), { recursive:true, force:true });
await mkdir(path('dist/server'), { recursive:true });
await mkdir(path('dist/.openai'), { recursive:true });
const app = await build({ entryPoints:[fileURLToPath(path('public/app.js'))], platform:'browser', bundle:true, minify:true, write:false });
const assets = {
  '/index.html': { mime:'text/html; charset=utf-8', data:await readFile(path('public/index.html'), 'utf8') },
  '/style.css': { mime:'text/css; charset=utf-8', data:await readFile(path('public/style.css'), 'utf8') },
  '/app.js': { mime:'text/javascript; charset=utf-8', data:app.outputFiles[0].text },
  '/logo.png': { mime:'image/png', data:(await readFile(path('public/logo.png'))).toString('base64'), base64:true },
};
await build({
  entryPoints:[fileURLToPath(path('worker/index.js'))], outfile:fileURLToPath(path('dist/server/index.js')),
  platform:'browser', format:'esm', target:'es2022', bundle:true,
  plugins:[{
    name:'quiz-assets',
    setup(builder) {
      builder.onResolve({ filter:/assets\.generated\.js$/ }, () => ({ path:'quiz-assets', namespace:'embedded-assets' }));
      builder.onLoad({ filter:/.*/, namespace:'embedded-assets' }, () => ({ contents:'export const ASSETS = ' + JSON.stringify(assets), loader:'js' }));
    },
  }],
});
await copyFile(path('.openai/hosting.json'), path('dist/.openai/hosting.json'));
