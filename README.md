# Quiz na Área

Game quiz ao vivo com três telas sincronizadas e quatro modos de jogo. A administração libera as perguntas e os resultados. O painel de LED transmite a partida e os jogadores respondem em seus próprios dispositivos.

| Tela | Rota | Acesso |
| --- | --- | --- |
| Administração | `/admin` | Senha da administração |
| Painel de LED | `/led` | Senha exclusiva do painel |
| Jogador | `/jogador` | Entrada livre na partida selecionada |

[Página publicada](https://quiz-na-area-preview.flaredcabin64.chatgpt.site/)

## Modos de jogo

- **Padrão Live** usa o banco de perguntas e aceita até 20 jogadores cadastrados.
- **Customizado** usa perguntas, duração e quantidade configuradas pelo administrador.
- **Easy** usa o banco de perguntas e recebe jogadores por QR Code e nome.
- **Duelo 1x1** sorteia um jogador de cada equipe, inclusive de equipes reutilizadas. Vence quem acertar em menos tempo.

Cada acerto vale 10 pontos. O placar pode ser individual ou por equipes, conforme o modo.

## Rodar e testar

Use Node.js 24 ou uma versão compatível com as dependências do projeto.

```sh
npm ci
npm run dev
```

A prévia local abre em `http://127.0.0.1:4173` por padrão. As senhas de teste local são `preview-admin` e `preview-led`. A prévia usa um banco temporário e começa sem partidas ou perguntas cadastradas.

```sh
npm run build
npm test
```

O build gera o Worker em `dist/server/index.js`. A implantação no Sites usa o manifesto em `.openai/hosting.json`, o banco D1 `DB` e as migrações em `drizzle/`. Configure `QUIZ_ADMIN_PASSWORD`, `QUIZ_LED_PASSWORD` e `QUIZ_SESSION_SECRET` como segredos do ambiente de implantação. A chave de sessão requer pelo menos 32 caracteres.

## Projeto e referências

- [Prompt completo](docs/PROMPT.md) e [decisões de produto](docs/DECISOES.md).
- [Protótipo HTML original](prototipo/index.html), que pode ser aberto diretamente no navegador.
- [Capturas das versões do Sites](docs/imagens/README.md).
- [Logo usada no jogo](public/logo.png).
