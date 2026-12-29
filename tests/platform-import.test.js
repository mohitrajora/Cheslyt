import test from 'node:test';
import assert from 'node:assert/strict';
import { describePgn, parseChessComGames, splitPgnCollection, validatePlatformUsername } from '../src/platform-import.js';

const first = '[Event "Rapid Match"]\n[White "Alpha"]\n[Black "Beta"]\n[Date "2026.12.28"]\n[Result "1-0"]\n\n1. e4 e5 2. Nf3 Nc6 1-0';
const second = '[Event "Blitz Match"]\n[White "Gamma"]\n[Black "Delta"]\n[Result "0-1"]\n\n1. d4 d5 2. c4 e6 0-1';

test('splits multi-game PGN exports into separate game records', () => {
  const games = splitPgnCollection(first + '\n\n' + second);
  assert.equal(games.length, 2);
  assert.match(games[0], /Alpha/);
  assert.match(games[1], /Gamma/);
});

test('describes a PGN with players, date, result and move count', () => {
  const game = describePgn(first, 'Test source');
  assert.equal(game.label, 'Alpha vs Beta');
  assert.equal(game.result, '1-0');
  assert.equal(game.date, '2026-12-28');
  assert.equal(game.moves, 4);
  assert.equal(game.source, 'Test source');
});


test('accepts ordinary usernames containing the letter s', () => {
  assert.equal(validatePlatformUsername('chessmaster'), 'chessmaster');
  assert.equal(validatePlatformUsername('  SPlayer  '), 'SPlayer');
});

test('rejects profile URLs and whitespace while accepting s', () => {
  assert.throws(() => validatePlatformUsername('player/name'), /username only/);
  assert.throws(() => validatePlatformUsername('player name'), /username only/);
  assert.throws(() => validatePlatformUsername(''), /Enter a username/);
});


test('skips malformed Chess.com PGNs and keeps valid archive games', () => {
  const games = parseChessComGames([
    { pgn:'not a valid PGN at all', url:'bad', end_time:2 },
    { pgn:first, url:'good', end_time:1, rules:'chess', white:{ username:'Alpha' }, black:{ username:'Beta' } },
  ], 'Alpha', 20);
  assert.equal(games.length, 1);
  assert.equal(games[0].id, 'good');
  assert.equal(games[0].label, 'Alpha vs Beta');
});
