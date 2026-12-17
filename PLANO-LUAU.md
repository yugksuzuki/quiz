# Plano Luau (megaquiz 2.0)

Base: `yugksuzuki/quiz` ("Quiz na Área"). Evento: **9 de janeiro de 2027**. Hoje: 17/12/2026, **23 dias**.
Escopo: mesmas regras e telas, só escala para 10 mil+ jogadores simultâneos no modo "Cada um por si". Infra da igreja (GitLab, Kubernetes/RKE2, banco liberado pela infra).

## 1. O que o código atual já faz bem

- `join`, `claim` e `answer` já são comandos atômicos que só acrescentam dado do jogador (`worker/index.js`, ~linha 487). Resposta não disputa a linha da partida.
- Existe teste de carga (`scripts/carga.mjs`) e testes de regra (`test/quiz.test.js`).
- Regras em `worker/game.js` (715 linhas), telas em `public/` (~2 mil linhas), 9 decks em JSON.

## 2. Gargalos para 10 mil

| # | Gargalo | Efeito com 10 mil |
|---|---|---|
| 1 | Polling de 1 s (`setInterval` em `public/app.js`) | ~10 mil req/s só de leitura, mesmo parado |
| 2 | Estado inteiro da partida num JSON único, com `revision` | Admin e fim de rodada regravam um blob enorme (lista de 10 mil jogadores) |
| 3 | Ranking e placar calculados lendo tudo | Custo cresce com jogadores |
| 4 | Fotos em base64 no banco | Em "Cada um por si" não há foto, mas o snapshot não pode carregá-las |
| 5 | Banco Turso/libSQL e função serverless | Sai: o banco passa a ser o da infra |

## 3. Arquitetura (alvo mínimo viável)

```
Celular (10 mil) ──► BigIP ──► Ingress RKE2 ──► pods Node (N réplicas)
                                                   │
                                  estado quente ◄──┤──► Postgres (histórico, respostas)
                                  (Redis ou memória)
```

**Princípio para caber em 23 dias:** o jogador quase só LÊ o estado da fase (muda poucas vezes por rodada) e ESCREVE uma resposta por rodada.

1. **Leitura barata.** Trocar polling de 1 s por **SSE** (`/api/game/:id/stream`) com broadcast só quando a fase muda. Plano B se o BigIP/Ingress cortar conexões longas: polling de 2–3 s com `ETag`/`304` e cache de 1 s no servidor (a resposta `public` já tem `shared(1)`).
2. **Escrita barata.** Uma linha por resposta: `INSERT INTO answers (game_id, round, player_id, choice, ms) ... ON CONFLICT DO NOTHING`. Sem atualizar a linha da partida.
3. **Estado da partida.** Fica em memória do pod com gravação no Postgres a cada mudança de fase.
   - **Com Redis:** N réplicas, estado e pub/sub no Redis.
   - **Sem Redis (plano B):** **1 réplica** com estado em memória. 10 mil conexões SSE em um pod Node é viável; o risco é queda do pod, mitigado recarregando o estado do Postgres.
4. **Ranking.** Calculado uma vez por fim de rodada (agregação SQL por `game_id`), guardado em cache, servido a todos.
5. **Banco.** Postgres atrás de PgBouncer, se a infra oferecer. Troca do cliente libSQL por `pg`. Migrations em `drizzle/` viram migrations Postgres.

## 4. Fluxo de branches (sem repetir o bug da FJU)

Causa provável na FJU: painel commitava direto nas branches e `hml` e `main` divergiram (leitura do resumo da infra; **confirmar com você**).

Regras:
- Só existem `main` (produção) e `hml` (homologação). Nenhuma ferramenta, painel ou script grava direto nelas: ambas **protegidas** no GitLab (push proibido, só MR).
- Trabalho em `feature/x` → MR para `hml` → depois **outro MR** `feature/x` → `main`. **`hml` nunca é mergeada em `main`.**
- Conteúdo editável por painel (decks, perguntas) vive no **banco**, não em arquivo commitado. Assim nada precisa commitar sozinho.
- Migrations aplicadas por **Job do pipeline** antes do deploy, uma vez por ambiente, não por instância e não por branch.
- Um banco por ambiente (`hml`, `main`), fixos. Nada de banco por branch/preview.

## 5. Deploy

GitLab CI → build da imagem → registry → repositório gitops → ArgoCD → RKE2. Logs no Loki. Cookie de sessão `Secure` com `X-Forwarded-Proto` atrás do BigIP. Senhas admin/LED e segredo de sessão por variável de ambiente (nunca no repositório).

## 6. Cronograma (23 dias, com corte de escopo)

| Quando | Entrega | Depende de |
|---|---|---|
| 17–20/12 | Fase 0: repo no GitLab, branches protegidas, pipeline mínimo (test + build). Servidor Node (Express/Fastify) rodando o `worker/` atual **com Postgres** | acesso GitLab, Postgres da infra |
| 21–27/12 | Fase 1: tabela `answers`, ranking em cache, SSE (ou polling com ETag), 1 réplica | Fase 0 |
| 28/12–03/01 | Fase 2: deploy em `hml` via ArgoCD, **teste de carga real** (10 mil conexões simuladas, ex.: k6) contra `hml` | infra (Ingress, BigIP) |
| 04–07/01 | Fase 3: ajustes do teste, ensaio com público real pequeno (50–200 pessoas), congelar | Fase 2 |
| 08/01 | Congelamento. Só correção crítica | |
| 09/01 | Evento | |

**Risco principal:** o prazo é curto e dois itens estão fora do meu controle (Postgres/Redis liberados pela infra, e a regra de conexão longa no BigIP). Se a infra atrasar além de 28/12, o plano B é o polling com cache, que não depende do BigIP.

## 7. Pendências

**Jorge (infra):**
1. Postgres disponível? Versão, PgBouncer, limite de conexões.
2. Redis disponível? (define N réplicas ou 1 réplica)
3. BigIP/Ingress aceitam SSE/WebSocket? Timeout de conexão ociosa?
4. Quantos pods e quanta CPU/memória podemos pedir?
5. Podemos rodar teste de carga contra `hml`? Em que janela?
6. Quem cria os projetos e as branches protegidas no GitLab, e como autorizo o acesso?

**Gui:**
- Autorizar o conector do GitLab (ou me passar o caminho do repositório no GitLab).
- Confirmar a causa do bug das branches da FJU.
- Existe ensaio possível com público real antes de 9/01?

## 8. Reaproveitado e removido

Reaproveitado: `worker/game.js`, `public/`, `worker/decks/`, `test/`. Removido: `vercel/`, `api/`, `vercel.json`, cliente libSQL e o JSON único de estado.
