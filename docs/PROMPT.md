# Prompt completo do Quiz na Área

Transforme o protótipo Quiz na Área em um game quiz ao vivo com quatro modos de jogo: Padrão Live, Customizado, Easy e Duelo 1x1. Use o protótipo como base e reaproveite a logo, a identidade visual e os componentes adequados ao novo fluxo. [Quiz na Área — Protótipo](sites-project://appgprj_6b0a2af64d4c8191ac936124e16dfb23)

O jogo deve ter três telas sincronizadas em tempo real, cada uma com seu próprio endereço: Administrador, Painel de LED e Jogador. As telas devem funcionar ao mesmo tempo em dispositivos diferentes conectados à mesma partida. O administrador controla o início do jogo, a liberação das perguntas, a revelação dos resultados e o encerramento.

## 1. Tela do administrador

Separe a interface em Preparação da partida e Controle ao vivo.
### Preparação da partida

- Cadastre perguntas no banco com enunciado, alternativas e uma resposta correta.
- Cadastre jogadores com nome e foto e organize os participantes em equipes.
- Permita selecionar equipes salvas de partidas anteriores. Disponibilize o atalho Usar equipes do último Padrão Live no modo Duelo 1x1. Carregue os nomes e as fotos disponíveis e permita ajustar a formação para a partida atual, preservando o histórico anterior.
- Selecione o modo de jogo e apresente os ajustes correspondentes.
- No modo Easy, gere um QR Code exclusivo para a entrada na partida.
### Controle ao vivo

- Iniciar quiz. Exiba a apresentação no LED e deixe os jogadores na tela de espera.
- Liberar pergunta. Abra a pergunta nos dispositivos habilitados e coloque a cena de pergunta no LED. Inicie a contagem regressiva nas telas ao mesmo tempo.
- Acompanhar respostas. Mostre o tempo restante e quais jogadores já responderam. No Duelo 1x1, mostre o tempo registrado de cada duelista.
- Liberar resultado. Disponibilize o comando após o fechamento das respostas. Ao acioná-lo, revele o gabarito, atualize o placar e, no Duelo 1x1, anuncie o resultado do confronto.
- Preparar próxima pergunta ou duelo. Deixe a próxima etapa pronta para liberação manual.
- Exibir tela neutra. Mostre somente a logo no LED a qualquer momento, com a rodada seguindo normalmente nos dispositivos dos jogadores. Permita voltar à cena correspondente à etapa atual.
- Encerrar partida. Finalize o jogo e exiba o resultado final no LED.
Mostre ao administrador a etapa atual da rodada, a cena que está no LED e os comandos disponíveis naquele momento.

## 2. Painel de LED — transmissão

Crie uma tela horizontal 16:9, com opção de tela cheia, alto contraste e textos legíveis à distância. As cenas mudam em tempo real conforme os comandos do administrador.

| Cena | O que aparece no LED |
| --- | --- |
| Apresentação | Logo e identidade do Quiz na Área. No Easy, inclua o QR Code de entrada. |
| Sorteio | No Duelo 1x1, anime o sorteio e apresente os dois selecionados lado a lado com nome, equipe e foto, quando disponível. |
| Pergunta | Enunciado, alternativas e cronômetro sincronizado com os dispositivos habilitados para responder. |
| Resultado da rodada | Resposta correta e placar. No Duelo 1x1, mostre o vencedor, sua equipe e o tempo registrado. Exiba Empate ou Sem vencedor quando for o caso. |
| Resultado final | Placar final da partida, com classificação individual ou por equipes conforme a configuração. |
| Tela neutra | Apenas a logo centralizada. |

Reserve os comandos de operação à tela do administrador. Mantenha o gabarito e o resultado da rodada ocultos até a liberação.

## 3. Tela do jogador — tablet ou celular

- Mostre uma tela de espera até a liberação da pergunta. No Easy, peça somente o nome na entrada pelo QR Code.
- Exiba o enunciado, as alternativas em botões grandes e uma barra de tempo regressiva.
- Aceite uma resposta por jogador em cada pergunta. Após o envio, mostre Resposta registrada e bloqueie novos envios. Ao zerar o cronômetro, desabilite as alternativas.
- Quando o administrador liberar o resultado, destaque a alternativa escolhida em verde se estiver correta ou em vermelho se estiver errada. Use também texto ou ícone para comunicar o resultado. Em caso de erro, indique a alternativa correta. Para quem deixou o prazo expirar, mostre Tempo esgotado.
- Mantenha o feedback visível até a próxima pergunta, com a indicação Aguardando a próxima pergunta.
- No Duelo 1x1, avise os dois sorteados de que foram escolhidos. Somente eles recebem a pergunta e podem responder. Os demais ficam na tela de espera durante o duelo.

## 4. Modos de jogo

| Modo | Regras |
| --- | --- |
| Padrão Live | Até 20 jogadores cadastrados pelo administrador. Use perguntas do banco de dados e adote 20 segundos como tempo padrão por pergunta. |
| Customizado | O administrador insere as perguntas, as alternativas e o gabarito da partida e define a quantidade de perguntas e o tempo de resposta. |
| Easy | Use perguntas do banco e adote 20 segundos como tempo padrão por pergunta. Os jogadores entram por QR Code informando apenas o nome, sem foto. Quem entrar com uma rodada em andamento começa a responder na rodada seguinte. O jogo termina quando o administrador acionar Encerrar partida. |
| Duelo 1x1 | O administrador escolhe duas equipes e aciona o sorteio de um jogador de cada uma. Os dois recebem a mesma pergunta ao mesmo tempo. Vence quem acertar em menos tempo. |

## 5. Fluxo do Duelo 1x1

1. Selecionar equipes. O administrador escolhe duas equipes novas ou reutiliza equipes de partidas anteriores, inclusive do último Padrão Live.
2. Sortear jogadores. Ao acionar Sortear jogadores, o sistema escolhe aleatoriamente um jogador de cada equipe e transmite o sorteio no LED. Em cada equipe, sorteie entre os jogadores que ainda não participaram do ciclo atual. Quando todos daquela equipe já tiverem duelado, reinicie o ciclo dela.
3. Liberar pergunta. O LED e os dois dispositivos exibem a mesma pergunta e começam a contagem regressiva juntos. O servidor mede o tempo de cada resposta a partir da liberação.
4. Fechar respostas. O duelo fecha quando os dois responderem ou quando o tempo acabar. O sistema aguarda o comando do administrador para revelar o resultado.
5. Revelar o resultado. Se ambos acertarem, vence quem tiver o menor tempo registrado. Se só um acertar, ele vence. Se ambos acertarem com o mesmo tempo registrado, declare empate. Se nenhum acertar, encerre o duelo sem vencedor.
6. Preparar próximo duelo. O administrador pode manter as mesmas equipes ou selecionar outras e acionar um novo sorteio.

## 6. Pontuação, sincronização e validação

- Cada acerto vale 10 pontos. Respostas erradas, em branco ou fora do prazo valem zero. Em jogos por equipes, some os pontos dos integrantes ao placar da equipe. Em caso de igualdade de pontos, os participantes ou equipes dividem a posição.
- No Duelo 1x1, a velocidade define o vencedor da rodada. Se os dois acertarem, cada equipe soma 10 pontos, mesmo que apenas um duelista vença. A vitória no duelo não gera pontos extras.
- Use um estado compartilhado e persistente por partida. O servidor define o início e o prazo de cada pergunta, valida quem pode responder e aceita somente um envio válido por jogador. Aplique os pontos uma única vez por pergunta, inclusive se houver reenvio ou repetição de comando.
- Nos modos com vários jogadores, feche a rodada quando todos os participantes habilitados para aquela pergunta responderem ou quando o tempo acabar. Após o fechamento, aguarde Liberar resultado.
- Proteja o acesso aos comandos de administração. Envie o gabarito às telas do LED e do jogador somente após a liberação do resultado.
- Ao recarregar a página ou reconectar, recupere a cena, a etapa da partida, o tempo restante e a resposta já registrada, conforme a tela.
- Antes de entregar, teste os quatro modos com administrador, LED e jogadores em dispositivos diferentes. Inclua entrada por QR Code, reutilização das equipes do último Padrão Live, sorteio no LED, passagem para um novo ciclo de sorteios, acertos, erros, empate, tempo esgotado, recarregamento de tela e revelação manual do vencedor.
