# Quiz na Área

Game quiz ao vivo com três telas sincronizadas e quatro modos de jogo. A administração libera as perguntas e os resultados. O painel de LED transmite a partida e os jogadores respondem em seus próprios dispositivos.

| Tela | Rota | Acesso |
| --- | --- | --- |
| Administração | `/admin` | Senha da administração |
| Painel de LED | `/led` | Senha exclusiva do painel |
| Jogador | `/jogador` | Entrada livre na partida selecionada |

[Página publicada](https://quiz-na-area-preview.flaredcabin64.chatgpt.site/)

## Modos de jogo

- **Live** usa o banco de perguntas e aceita até 20 jogadores cadastrados, com no máximo 10 por equipe.
- **Customizado** usa perguntas, duração e quantidade configuradas pelo administrador.
- **Cada um por si** usa o banco de perguntas e recebe jogadores por QR Code e nome. O acerto vale os segundos inteiros que restavam no cronômetro de cada jogador (arredondados como o cronômetro mostra); errada, em branco ou fora do prazo vale zero.
- **Todos por um** joga por turnos: em cada vez, uma equipe recebe uma pergunta diferente e um integrante responde por ela (em rodízio; com um único jogador cadastrado, a equipe usa um só aparelho). Cada acerto vale 10 pontos.
- **Arena** é uma partida em etapas. O administrador escolhe a ordem dos modos (Cada um por si, Todos por um, X1 ou Live), o deck e as rodadas de cada etapa. Os jogadores são fixos e com equipe; os pontos individuais somam para a equipe, e o final mostra o placar por equipes, o vencedor de cada etapa e o destaque individual.
- **X1** sorteia um jogador de cada equipe, inclusive de equipes reutilizadas. Quem acerta sozinho leva 10 pontos; se os dois acertam, o mais rápido leva 10 e o outro 5; empate no mesmo décimo de segundo vale 10 para os dois; se os dois erram, ninguém pontua.

No Live, no Customizado e no Todos por um, cada acerto vale 10 pontos; no X1, 10 e 5 conforme a regra acima; no Cada um por si, os segundos restantes. O placar pode ser individual ou por equipes, conforme o modo.

## Ranking e perguntas

- **Visibilidade do ranking:** no admin, o cartão "Visibilidade do ranking" (Hide / Show) decide se o telão e os jogadores veem pontos e classificação. Toda partida nova começa oculta. Com o ranking oculto o servidor nem envia pontos acumulados, classificação, destaque ou vencedor ao público; o admin sempre recebe tudo e os pontos continuam sendo calculados.
- **TOP 3 (Cada um por si):** com o ranking visível, o telão mostra um pódio (ouro, prata e bronze) com os três primeiros e uma lista compacta da 4ª colocação em diante. Os outros modos mantêm a apresentação anterior.
- **Escolha manual de perguntas:** na preparação, "Escolher as perguntas manualmente" (sempre ligada no Customizado) abre o banco com busca por texto e filtro por deck. A quantidade selecionada precisa ser exatamente a configurada (na Arena, a soma das rodadas das etapas), na ordem definida pelo administrador, e o servidor valida isso ao iniciar. As perguntas são copiadas para a partida e o banco não é alterado.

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

## Publicar na Vercel

O mesmo servidor roda como função da Vercel (`api/index.js`), com o banco no [Turso](https://turso.tech) no lugar do D1. As tabelas são criadas automaticamente no primeiro acesso.

1. Na Vercel, importe este repositório (Add New → Project). O `vercel.json` já define o build (`npm run build:vercel`).
2. Em Storage (Marketplace), adicione um banco **Turso** e conecte ao projeto. Isso cria `TURSO_DATABASE_URL` e `TURSO_AUTH_TOKEN`.
3. Em Settings → Environment Variables, crie `QUIZ_ADMIN_PASSWORD`, `QUIZ_LED_PASSWORD` e `QUIZ_SESSION_SECRET` (mínimo de 32 caracteres).
4. Ainda em Environment Variables, só para **Production**, crie `QUIZ_BANCO_URL` (o endereço `libsql://...` do banco) e `QUIZ_BANCO_CHAVE` (o token dele). A integração pode criar um banco vazio a cada deploy; com estas duas, a produção usa sempre o mesmo. Sem elas, a produção mostra erro em vez de abrir um banco vazio.
5. Faça um novo deploy para aplicar as variáveis e confira `/api/health`: `database` deve ser `ok` e `fixedDatabase`, `true`.

As telas consultam o servidor a cada segundo, e cada consulta conta como uma execução de função na Vercel. Escolha para o banco Turso a mesma região das funções da Vercel para reduzir o atraso.

## Decks e perguntas durante o jogo

Em qualquer modo, no Controle ao vivo, o administrador pode a qualquer momento:

- **Trocar de deck** ("Usar este deck"): as próximas perguntas saem do novo deck (ou de todos). Na Arena, vale para a etapa atual. Não muda a pergunta que já está aberta.
- **Trazer uma pergunta de outro deck**: em "Liberar pergunta", escolha o deck, busque e libere uma pergunta específica. Ela não repete nesta partida. Na escolha manual, entra como extra e a lista planejada continua inteira.
- **Sortear entre decks**: marque os decks e use "Sortear e liberar agora" (uma vez) ou "Sortear a cada pergunta" (fica ligado até desligar). O deck é sorteado com a mesma chance para cada um e, dentro dele, uma pergunta que ainda não saiu. O telão mostra uma roleta de decks (5 segundos) e a pergunta só aparece, e o tempo de resposta só começa, depois dela; os celulares mostram "Sorteando a pergunta…". Dá para desligar a animação na caixa "Mostrar a animação do sorteio no telão". A pergunta comum (deck fixo, escolhida ou em ordem) continua aparecendo na hora.

## Decks de perguntas

O banco de perguntas é organizado em decks. Na aba **Banco de perguntas** do admin dá para criar, renomear e excluir decks; cadastrar, **editar** (texto, alternativas, gabarito e deck, o que também move a pergunta para outro deck) e excluir perguntas; e buscar e filtrar por deck. Editar uma pergunta do banco não muda as partidas que já copiaram essa pergunta. Na configuração da partida (Live, Cada um por si e X1) escolha o deck usado; as perguntas são sorteadas dele. No Customizado, use **Adicionar perguntas de um deck**.

Vêm com o jogo, e são carregados no banco no primeiro acesso ao admin (se um for excluído, não volta sozinho):

| Deck | Perguntas |
| --- | --- |
| PERGUNTAS BÍBLICAS | 1061 |
| QUEM DISSE ISSO? (ACF) | 87 |
| COMPLETE O VERSÍCULO (ACF) | 100 |
| JUÍZES, REIS E PROFETAS (ACF) | 100 |
| A IGREJA PRIMITIVA (ACF) | 99 |
| PROFECIAS E APOCALIPSE (ACF) | 100 |
| MULHERES DA BÍBLIA (ACF) | 99 |
| GEOGRAFIA BÍBLICA (ACF) | 98 |
| OBJETOS E SÍMBOLOS (ACF) | 100 |

Para gerar um deck a partir de um arquivo `.md` no formato `Pergunta / ítens`:

```sh
node scripts/import-deck.mjs perguntas.md worker/decks/nome-do-deck.json "NOME DO DECK"
```

Os decks temáticos (ACF) vêm de arquivos no formato `N. Pergunta / a) b) c) d)` com a certa em **negrito**. Para converter uma pasta deles (o conversor tira a caixa alta da resposta certa, embaralha as alternativas com semente fixa, tira os trechos entre parênteses das alternativas, remove alternativas repetidas e pula perguntas cortadas ou retiradas):

```sh
node scripts/import-decks-md.mjs pasta-com-os-md worker/decks
```

Depois registre cada novo arquivo em `SEED_DECKS` (`worker/index.js`).

## Teste de carga

Simula jogadores entrando ao mesmo tempo, consultando o servidor a cada segundo e respondendo em várias rodadas, usando o mesmo servidor da Vercel com um banco local e um atraso artificial por consulta (como o Turso na nuvem). Ao final confere se o placar bate com os acertos.

```sh
npm run load-test -- 100 40 5
WINDOW=1000 node scripts/carga.mjs 100 100 3
```

Argumentos: jogadores, atraso em ms por consulta ao banco e número de rodadas. `WINDOW` é a janela em ms em que todos respondem (1000 = todos no mesmo segundo).

## Tempo por pergunta

Todos os modos começam com 20 segundos e o tempo pode ser ajustado de 5 a 300 segundos na Preparação. Durante a partida, o campo **Tempo por pergunta** no Controle ao vivo muda o tempo entre uma pergunta e outra (vale a partir da próxima). Com internet ruim no local, use de 25 a 30 segundos.

## Desempenho do aplicativo

No jogador e no telão, o botão **Desempenho** na barra superior oferece três opções, guardadas no aparelho:

- **Automático** (padrão): liga o modo leve sozinho com economia de dados, internet 2G/3G ou aparelho com poucos recursos.
- **Economia de bateria e dados**: sem fundo 3D, desfoques e animações repetitivas; contagem regressiva atualizada 2 vezes por segundo e consultas a cada 10 s com a tela em segundo plano.
- **Desempenho máximo**: todos os efeitos, inclusive o fundo animado do telão, mesmo em aparelhos simples.

Com uma pergunta aberta o celular continua consultando o servidor a cada segundo em qualquer opção, para ninguém perder tempo de resposta. No endereço, `?leve=1` força a economia e `?leve=0` o máximo, sem salvar.
