# Implantação do Luau (servidor Node)

Imagem: `Dockerfile` na raiz (`docker build -t luau .`). Não foi construída ainda em máquina com Docker: o primeiro build real será o do pipeline.

## Regra que não pode ser quebrada

**Uma única réplica, e nunca duas ao mesmo tempo.** Com `QUIZ_HOT=1` (padrão) a partida vive na memória do processo; dois pods teriam duas versões da mesma partida.

- `replicas: 1`
- `strategy: Recreate` (nunca `RollingUpdate`, que sobe o pod novo antes de derrubar o antigo)
- `terminationGracePeriodSeconds: 20` (o pod grava as partidas ao receber SIGTERM)

Para mais de uma réplica: `QUIZ_HOT=0` (modo antigo, estado no banco; não aguenta 10 mil) ou a futura versão com Redis.

## Variáveis de ambiente

| Variável | Para quê |
|---|---|
| `QUIZ_ADMIN_PASSWORD`, `QUIZ_LED_PASSWORD` | Senhas das telas (Secret do cluster, nunca no repositório) |
| `QUIZ_SESSION_SECRET` | Assina o cookie; mínimo 32 caracteres (Secret) |
| `DATABASE_URL` | libSQL. Padrão da imagem: `file:/dados/quiz.db` (precisa de volume em `/dados`). Também aceita `libsql://...` |
| `DATABASE_TOKEN` | Só para `libsql://` |
| `QUIZ_TRUST_PROXY=1` | Padrão da imagem. Usa `X-Forwarded-Proto/Host/For` do BigIP/Ingress: cookie `Secure`, checagem de origem e IP do login. **O BigIP/Ingress precisa enviar esses cabeçalhos** |
| `QUIZ_HOT` | `1` (padrão) ou `0` |
| `QUIZ_MIGRATE` | `1` (padrão) cria as tabelas que faltam ao iniciar; `0` quando um Job do pipeline faz isso |
| `PORT` | Padrão 8080 |

## Endereços

- `/healthz`: o processo está vivo (503 durante o encerramento). Use em `livenessProbe`.
- `/readyz`: o banco responde. Use em `readinessProbe`.
- Páginas: `/` (e `/admin`, `/led`, `/jogador`). API: `/api/...`.

## Banco

Hoje o servidor usa libSQL/SQLite (arquivo em volume ou Turso). **Postgres ainda não foi implementado**: as consultas atuais usam o dialeto SQLite (`json_extract`, `INSERT OR IGNORE`). Se o Jorge liberar Postgres, vira um passo próprio. Com `QUIZ_HOT=1` o banco quase não é usado durante o jogo (cerca de 100 consultas em 2 rodadas com 10 mil jogadores), então um volume com SQLite já serve, desde que seja persistente e de um pod só.

## Rascunho de manifesto

```yaml
apiVersion: apps/v1
kind: Deployment
metadata: { name: luau }
spec:
  replicas: 1
  strategy: { type: Recreate }
  selector: { matchLabels: { app: luau } }
  template:
    metadata: { labels: { app: luau } }
    spec:
      terminationGracePeriodSeconds: 20
      containers:
        - name: luau
          image: REGISTRY/luau:TAG
          ports: [{ containerPort: 8080 }]
          envFrom: [{ secretRef: { name: luau } }]
          livenessProbe: { httpGet: { path: /healthz, port: 8080 } }
          readinessProbe: { httpGet: { path: /readyz, port: 8080 } }
          volumeMounts: [{ name: dados, mountPath: /dados }]
      volumes:
        - name: dados
          persistentVolumeClaim: { claimName: luau-dados }
```

Ingress/BigIP: timeout de conexão ociosa de pelo menos 60 s (o servidor mantém conexões abertas por 65 s) e repasse de `X-Forwarded-Proto`, `X-Forwarded-Host` e `X-Forwarded-For`.
