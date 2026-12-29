import { Chess } from 'chess.js';

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export function makeGameFromHistory(startFen, sans, ply = sans.length) {
  const game = new Chess(startFen || START_FEN);
  for (const san of sans.slice(0,ply)) game.move(san);
  return game;
}

export function parsePgn(pgn) {
  const game = new Chess();
  game.loadPgn(pgn,{strict:false});
  const headers = game.getHeaders();
  return {game,headers,startFen:headers.FEN || START_FEN,moves:game.history()};
}

export function uciToSanLine(startFen, uciMoves) {
  const game = new Chess(startFen);
  const sans = [];
  for (const uci of uciMoves) {
    if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) break;
    try {
      const move = game.move({from:uci.slice(0,2),to:uci.slice(2,4),promotion:uci[4] || 'q'});
      if (!move) break;
      sans.push(move.san);
    } catch { break; }
  }
  return sans;
}

export function uciMoveToLabel(uci) {
  if (!uci || uci === '(none)' || uci === '0000') return 'No legal move';
  return uci.slice(0,2) + ' → ' + uci.slice(2,4) + (uci.length>4 ? '=' + uci[4].toUpperCase() : '');
}

export function scoreToWhiteCp(score, turn) {
  if (!score) return null;
  const sign = turn === 'w' ? 1 : -1;
  if (score.type === 'mate') return sign * (score.value > 0 ? 10000-Math.abs(score.value) : -10000+Math.abs(score.value));
  return sign * score.value;
}

export function boardMatrixToFen(matrix, turn = 'w') {
  if (!Array.isArray(matrix) || matrix.length !== 8 || matrix.some((row) => !Array.isArray(row) || row.length !== 8)) {
    throw new Error('A chess position must contain exactly 8 ranks and 8 files.');
  }
  const valid = {k:'k',q:'q',r:'r',b:'b',n:'n',p:'p'};
  let whiteKings = 0;
  let blackKings = 0;
  const ranks = matrix.map((row) => {
    let empty = 0;
    let fenRank = '';
    for (const piece of row) {
      if (!piece) { empty++; continue; }
      const color = piece[0];
      const type = piece[1];
      if ((color !== 'w' && color !== 'b') || !valid[type]) throw new Error('Choose a valid chess piece.');
      if (type === 'k' && color === 'w') whiteKings++;
      if (type === 'k' && color === 'b') blackKings++;
      if (empty) { fenRank += String(empty); empty = 0; }
      fenRank += color === 'w' ? valid[type].toUpperCase() : valid[type];
    }
    if (empty) fenRank += String(empty);
    return fenRank;
  });
  if (whiteKings !== 1 || blackKings !== 1) throw new Error('A valid position must contain exactly one White king and one Black king.');
  if (turn !== 'w' && turn !== 'b') throw new Error('Choose which side is to move.');
  return ranks.join('/') + ' ' + turn + ' - - 0 1';
}

export function classifyMove(lossCp, playedUci, bestUci, brilliant = false) {
  if (brilliant) return 'Brilliant';
  if (playedUci && bestUci && playedUci === bestUci) return 'Best';
  if (lossCp < 25) return 'Excellent';
  if (lossCp < 60) return 'Good';
  if (lossCp < 120) return 'Inaccuracy';
  if (lossCp < 250) return 'Mistake';
  return 'Blunder';
}


export function isCurrentEngineRequest(request, current) {
  return Boolean(
    request && current &&
    request.id === current.id &&
    request.fen === current.fen &&
    request.tab === current.tab
  );
}
