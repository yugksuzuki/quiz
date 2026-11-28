// Função da Vercel: recebe todas as rotas (ver vercel.json) e repassa ao mesmo servidor do Worker.
import { createClient } from '@libsql/client';
import worker from '../worker/index.js';
import { d1 } from '../vercel/d1.js';
import { SCHEMA } from '../vercel/schema.generated.js';

let ready;

function database() {
  ready ??= (async () => {
    const url = process.env.TURSO_DATABASE_URL;
    if (!url) throw new Error('TURSO_DATABASE_URL não configurada.');
    const client = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN });
    // Cria as tabelas na primeira execução; as instruções usam IF NOT EXISTS.
    await client.batch(SCHEMA, 'write');
    return d1(client);
  })().catch(error => {
    ready = undefined;
    throw error;
  });
  return ready;
}

function originalRequest(request) {
  const url = new URL(request.url);
  const path = url.searchParams.get('__path');
  if (path === null) return request;
  url.searchParams.delete('__path');
  url.pathname = path || '/';
  const hasBody = !['GET', 'HEAD'].includes(request.method);
  return new Request(url, {
    method: request.method, headers: request.headers,
    body: hasBody ? request.body : undefined, duplex: hasBody ? 'half' : undefined,
  });
}

async function handle(request) {
  let DB;
  try {
    DB = await database();
  } catch (error) {
    console.error(error.message);
  }
  return worker.fetch(originalRequest(request), {
    DB,
    QUIZ_ADMIN_PASSWORD: process.env.QUIZ_ADMIN_PASSWORD,
    QUIZ_LED_PASSWORD: process.env.QUIZ_LED_PASSWORD,
    QUIZ_SESSION_SECRET: process.env.QUIZ_SESSION_SECRET,
  });
}

export const GET = handle;
export const HEAD = handle;
export const POST = handle;
