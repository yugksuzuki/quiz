# Decisões de produto

## Acesso na versão publicada

- Administração e painel de LED têm senhas independentes, configuradas no ambiente de implantação.
- Em Padrão Live, Customizado e Duelo 1x1, o jogador abre a partida selecionada e toca no seu perfil, com nome e foto quando cadastrada.
- No Easy, o QR Code abre a partida específica e o ingresso pede somente o nome.
- Um perfil cadastrado pode ser usado por um dispositivo por vez. O administrador pode liberar o perfil para troca de dispositivo.

## Referências das telas

- **Administrador** cadastra perguntas, jogadores e fotos, monta equipes, escolhe o modo e comanda as fases da partida.
- **LED** mostra apresentação, rodada, resultado ou a logo centralizada, conforme o comando do administrador. No Duelo 1x1, também transmite o sorteio.
- **Jogador** vê as alternativas e a barra regressiva e recebe a confirmação de envio e o feedback após a liberação do resultado.

## Duelo 1x1

O administrador pode reutilizar as equipes do último Padrão Live ou de outra partida salva. O sorteio é acionado pelo administrador e transmitido no LED. Cada equipe sorteia primeiro entre jogadores que ainda não participaram do ciclo atual. Os dois duelistas recebem a mesma pergunta. Se ambos acertarem, cada equipe recebe 10 pontos e o menor tempo registrado pelo servidor vence. O tempo é registrado em décimos de segundo, e dois acertos no mesmo décimo resultam em empate. Sem acertadores, o duelo termina sem vencedor.
