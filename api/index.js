// Função da Vercel: recebe todas as rotas (ver vercel.json) e repassa ao mesmo servidor do Worker.
import { createClient } from '@libsql/client';
import worker from '../worker/index.js';
import { d1 } from '../vercel/d1.js';
import { SCHEMA } from '../vercel/schema.generated.js';

let ready;
let failure = '';

// A integração do Turso pode criar as variáveis com prefixo (ex.: QUIZ_TURSO_DATABASE_URL).
function setting(name) {
  if (process.env[name]) return process.env[name];
  const key = Object.keys(process.env).find(key => key.endsWith('_' + name) && process.env[key]);
  return key ? process.env[key] : '';
}

// Banco fixo da produção. A integração Turso ↔ Vercel pode criar um banco vazio a cada deploy;
// com estas duas variáveis, a produção usa sempre o mesmo, e sem elas não abre banco nenhum.
const production = process.env.VERCEL_ENV === 'production';
const fixedUrl = (process.env.QUIZ_BANCO_URL || '').trim();
const fixedToken = (process.env.QUIZ_BANCO_CHAVE || '').trim();
const fixed = Boolean(fixedUrl && fixedToken);

function database() {
  ready ??= (async () => {
    if (production && !fixed) {
      failure = 'missing-fixed';
      throw new Error('QUIZ_BANCO_URL ou QUIZ_BANCO_CHAVE não configurada na produção.');
    }
    const url = fixed ? fixedUrl : setting('TURSO_DATABASE_URL') || setting('LIBSQL_URL')
      || Object.values(process.env).find(value => /^libsql:\/\//.test(value || ''));
    if (!url) {
      failure = 'missing-url';
      throw new Error('TURSO_DATABASE_URL não configurada.');
    }
    failure = 'connection';
    const tokenKey = Object.keys(process.env).find(key => /(TURSO|LIBSQL).*TOKEN/i.test(key) && process.env[key]);
    const authToken = fixed ? fixedToken : setting('TURSO_AUTH_TOKEN') || setting('LIBSQL_AUTH_TOKEN') || (tokenKey ? process.env[tokenKey] : '');
    const client = createClient({ url, authToken: authToken || undefined });
    // Cria as tabelas na primeira execução; as instruções usam IF NOT EXISTS.
    await client.batch(SCHEMA, 'write');
    failure = '';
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
  let detail = '';
  try {
    DB = await database();
  } catch (error) {
    detail = error.message;
    console.error('Banco indisponível:', error.message);
  }
  const target = originalRequest(request);
  if (new URL(target.url).pathname === '/api/health') {
    // Diagnóstico sem segredos: diz só o que falta configurar.
    const status = DB ? 'ok' : failure === 'missing-fixed' ? 'QUIZ_BANCO_URL ou QUIZ_BANCO_CHAVE ausente'
      : failure === 'missing-url' ? 'TURSO_DATABASE_URL ausente'
      : /401|403|unauthori[sz]ed|forbidden|token/i.test(detail) ? 'token do Turso recusado' : 'falha ao conectar ao Turso';
    return Response.json({
      database: status,
      fixedDatabase: fixed,
      admin: Boolean(process.env.QUIZ_ADMIN_PASSWORD), led: Boolean(process.env.QUIZ_LED_PASSWORD),
      sessionSecret: (process.env.QUIZ_SESSION_SECRET || '').length >= 32,
      // Somente nomes de variáveis, nunca os valores.
      databaseVariables: DB ? undefined : Object.keys(process.env).filter(key => /TURSO|LIBSQL|DATABASE|DB_/i.test(key)).sort(),
    }, { headers: { 'Cache-Control': 'no-store' } });
  }
  return worker.fetch(target, {
    DB,
    QUIZ_ADMIN_PASSWORD: process.env.QUIZ_ADMIN_PASSWORD,
    QUIZ_LED_PASSWORD: process.env.QUIZ_LED_PASSWORD,
    QUIZ_SESSION_SECRET: process.env.QUIZ_SESSION_SECRET,
  });
}

export const GET = handle;
export const HEAD = handle;
export const POST = handle;
