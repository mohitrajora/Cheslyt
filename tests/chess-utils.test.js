import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { START_FEN, boardMatrixToFen, classifyMove, isCurrentEngineRequest, isNetMaterialSacrifice, makeGameFromHistory, parsePgn, scoreToWhiteCp, uciMoveToLabel, uciToSanLine } from '../src/chess-utils.js';

test('rebuilds a position from move history and selected ply', () => {
  const game=makeGameFromHistory(START_FEN,['e4','e5','Nf3'],2);
  assert.equal(game.fen(),'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2');
  assert.equal(game.turn(),'w');
});
test('loads a PGN and retains the move sequence', () => {
  const parsed=parsePgn('[Event "Test game"]\n\n1. e4 e5 2. Nf3 Nc6 1-0');
  assert.equal(parsed.headers.Event,'Test game');
  assert.deepEqual(parsed.moves,['e4','e5','Nf3','Nc6']);
  assert.equal(parsed.startFen,START_FEN);
});
test('translates legal UCI variations to SAN', () => {
  assert.deepEqual(uciToSanLine(START_FEN,['e2e4','e7e5','g1f3']),['e4','e5','Nf3']);
});
test('formats engine moves and evaluation from White perspective', () => {
  assert.equal(uciMoveToLabel('e2e4'),'e2 → e4');
  assert.equal(uciMoveToLabel('e7e8q'),'e7 → e8=Q');
  assert.equal(scoreToWhiteCp({type:'cp',value:45},'w'),45);
  assert.equal(scoreToWhiteCp({type:'cp',value:45},'b'),-45);
});
test('classifies move quality using centipawn-loss bands', () => {
  assert.equal(classifyMove(900,'e2e4','e2e4'),'Best');
  assert.equal(classifyMove(8,'e2e4','d2d4',true),'Brilliant');
  assert.equal(classifyMove(12,'e2e4','d2d4'),'Excellent');
  assert.equal(classifyMove(50,'e2e4','d2d4'),'Good');
  assert.equal(classifyMove(100,'e2e4','d2d4'),'Inaccuracy');
  assert.equal(classifyMove(180,'e2e4','d2d4'),'Mistake');
  assert.equal(classifyMove(310,'e2e4','d2d4'),'Blunder');
});
test('converts an edited board to FEN and validates both kings', () => {
  const game=new Chess();
  const matrix=game.board().map((rank)=>rank.map((piece)=>piece?piece.color+piece.type:null));
  assert.equal(boardMatrixToFen(matrix,'w'),START_FEN.replace('KQkq','-'));
  matrix[7][4]=null;
  assert.throws(()=>boardMatrixToFen(matrix,'w'),/exactly one White king/);
});

test('engine result guard rejects a changed FEN or workflow tab', () => {
  const request = { id:4, fen:'position-a', tab:'next' };
  assert.equal(isCurrentEngineRequest(request, { id:4, fen:'position-a', tab:'next' }), true);
  assert.equal(isCurrentEngineRequest(request, { id:4, fen:'position-b', tab:'next' }), false);
  assert.equal(isCurrentEngineRequest(request, { id:4, fen:'position-a', tab:'review' }), false);
  assert.equal(isCurrentEngineRequest(request, { id:5, fen:'position-a', tab:'next' }), false);
});


test('does not call Bxc6 dxc6 a Brilliant sacrifice in the Ruy Lopez', () => {
  const position = makeGameFromHistory(START_FEN, ['e4','e5','Nf3','Nc6','Bb5','a6'], 6);
  assert.equal(isNetMaterialSacrifice(position.fen(), 'b5c6', ['d7c6','d2d4','g8f6','b1c3']), false);
});

test('recognizes a genuine uncompensated rook sacrifice after the capture line', () => {
  const fen = 'r3k3/8/8/8/8/8/8/R3K3 w - - 0 1';
  assert.equal(isNetMaterialSacrifice(fen, 'a1a7', ['a8a7']), true);
});

test('does not label an equal capture and recapture as a net sacrifice', () => {
  const fen = makeGameFromHistory(START_FEN, ['e4','e5','Nf3','Nc6','Bb5','a6'], 6).fen();
  assert.equal(isNetMaterialSacrifice(fen, 'b5c6', ['d7c6']), false);
});
