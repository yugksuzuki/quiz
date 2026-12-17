import test from 'node:test';
import assert from 'node:assert/strict';
import { newGame, snapshot, ranking, rankOf, joinEasy, RANKING_PUBLIC_LIMIT, PLAYER_LIMIT } from '../worker/game.js';

function bigGame(total) {
  const game = newGame({ mode: 'easy', title: 'Escala' }, Date.now());
  game.rankingVisible = true;
  game.phase = 'final';
  for (let i = 0; i < total; i++) {
    game.players.push({ id: 'id-' + i, token: 'tk-' + i, name: 'Jogador ' + String(i).padStart(5, '0'), team: '', photo: '', score: i % 40, claimed: true });
  }
  return game;
}

test('Escala: celular e telão recebem só o topo; o jogador vê a própria posição', () => {
  const game = bigGame(5000);
  const view = snapshot(game, 'player', 'tk-123', Date.now());
  assert.equal(view.ranking.length, RANKING_PUBLIC_LIMIT);
  assert.equal(view.ranking[0].rank, 1);
  assert.equal(view.me.rank, rankOf(game, game.players[123]));
  assert.equal(view.rankingTotal, 5000);
  assert.ok(JSON.stringify(view).length < 20_000);
  const led = snapshot(game, 'led', '', Date.now());
  assert.equal(led.ranking.length, RANKING_PUBLIC_LIMIT);
  assert.equal(led.roster.length, 0);
});

test('Escala: o topo limitado é igual ao começo do ranking completo', () => {
  const game = bigGame(3000);
  assert.deepEqual(ranking(game, 50), ranking(game).slice(0, 50));
});

test('Escala: o administrador continua recebendo o ranking completo', () => {
  const game = bigGame(1000);
  assert.equal(snapshot(game, 'admin', '', Date.now()).ranking.length, 1000);
});

test('Escala: entrada por nome aceita mais de 200 jogadores até o limite', () => {
  const game = newGame({ mode: 'easy', title: 'Entrada' }, Date.now());
  for (let i = 0; i < 250; i++) joinEasy(game, { name: 'Pessoa ' + i });
  assert.equal(game.players.length, 250);
  assert.ok(PLAYER_LIMIT >= 10_000);
});
