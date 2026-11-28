# Decisões de produto

## Acesso na versão publicada

- Administração e painel de LED têm senhas independentes, configuradas no ambiente de implantação.
- Em Live, Customizado e X1, o jogador abre a partida selecionada e toca no seu perfil, com nome e foto quando cadastrada.
- No modo Cada um por si, o QR Code abre a partida específica e o ingresso pede somente o nome.
- Um perfil cadastrado pode ser usado por um dispositivo por vez. O administrador pode liberar o perfil para troca de dispositivo.

## Referências das telas

- **Administrador** cadastra perguntas, jogadores e fotos, monta equipes, escolhe o modo e comanda as fases da partida.
- **LED** mostra apresentação, rodada, resultado ou a logo centralizada, conforme o comando do administrador. No X1, também transmite o sorteio.
- **Jogador** vê as alternativas e a barra regressiva e recebe a confirmação de envio e o feedback após a liberação do resultado.

## X1

O administrador pode reutilizar as equipes do último Live ou de outra partida salva. O sorteio é acionado pelo administrador e transmitido no LED. Cada equipe sorteia primeiro entre jogadores que ainda não participaram do ciclo atual. Os dois duelistas recebem a mesma pergunta. Só o duelista que acerta mais rápido pontua (10 pontos para a equipe dele); se ambos acertarem, vence o menor tempo registrado pelo servidor e só ele pontua. O tempo é registrado em décimos de segundo, e dois acertos no mesmo décimo resultam em empate, e os dois pontuam. Sem acertadores, o duelo termina sem vencedor.
