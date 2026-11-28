import { build } from 'esbuild';
import { mkdir, copyFile, rm } from 'node:fs/promises';
import { buildAssets, path, filePath } from './assets.mjs';

await rm(path('dist'), { recursive:true, force:true });
await mkdir(path('dist/server'), { recursive:true });
await mkdir(path('dist/.openai'), { recursive:true });
const assets = await buildAssets();
await build({
  entryPoints:[filePath('worker/index.js')], outfile:filePath('dist/server/index.js'),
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
