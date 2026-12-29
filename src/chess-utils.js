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
  if (!score || score.type === 'mate') return null;
  return (turn === 'w' ? 1 : -1) * score.value;
}

export function scoreToSideToMoveWinProbability(score) {
  if (!score) return 0.5;
  if (score.type === 'mate') return score.value > 0 ? 1 : 0;
  const cappedCp = Math.max(-1200, Math.min(1200, score.value));
  return 1 / (1 + Math.pow(10, -cappedCp / 400));
}

export function scoreToWhiteWinProbability(score, turn) {
  const sideToMoveProbability = scoreToSideToMoveWinProbability(score);
  return turn === 'w' ? sideToMoveProbability : 1 - sideToMoveProbability;
}

export function winProbabilityLoss(beforeScore, afterScore) {
  if (!beforeScore || !afterScore) return 0;
  const before = scoreToSideToMoveWinProbability(beforeScore);
  const afterPositionIsOpponentToMove = scoreToSideToMoveWinProbability(afterScore);
  return Math.max(0, Math.min(1, before - (1 - afterPositionIsOpponentToMove)));
}

export function formatEngineScore(score, turn) {
  if (!score) return '—';
  if (score.type === 'mate') {
    const whiteCanMate = (score.value > 0) === (turn === 'w');
    return (whiteCanMate ? 'M' : '−M') + Math.abs(score.value);
  }
  const whiteCp = scoreToWhiteCp(score, turn);
  return (whiteCp > 0 ? '+' : '') + (whiteCp / 100).toFixed(2);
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

export function classifyMove(lossCp, playedUci, bestUci, brilliant = false, lossProbability = null) {
  if (brilliant) return 'Brilliant';
  if (playedUci && bestUci && playedUci === bestUci) return 'Best';
  if (Number.isFinite(lossProbability)) {
    lossProbability = Math.max(0, Math.min(1, lossProbability));
    if (lossProbability < 0.005) return 'Excellent';
    if (lossProbability < 0.02) return 'Good';
    if (lossProbability < 0.06) return 'Inaccuracy';
    if (lossProbability < 0.15) return 'Mistake';
    return 'Blunder';
  }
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


const MATERIAL_VALUES = { p:1, n:3.05, b:3.25, r:5, q:9, k:0 };

function materialBalanceFor(game, color) {
  let balance = 0;
  for (const rank of game.board()) {
    for (const piece of rank) {
      if (!piece) continue;
      const value = MATERIAL_VALUES[piece.type] || 0;
      balance += piece.color === color ? value : -value;
    }
  }
  return balance;
}

export function isNetMaterialSacrifice(fenBefore, playedUci, followUpLine = [], minimumLoss = 2.8) {
  if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(playedUci || '')) return false;
  const game = new Chess(fenBefore);
  const sacrificeColor = game.turn();
  const beforeBalance = materialBalanceFor(game, sacrificeColor);
  const from = playedUci.slice(0, 2);
  const to = playedUci.slice(2, 4);
  const sacrificePiece = game.get(from);
  if (!sacrificePiece || sacrificePiece.color !== sacrificeColor || MATERIAL_VALUES[sacrificePiece.type] < 2.8) return false;
  try {
    game.move({ from, to, promotion:playedUci[4] || 'q' });
  } catch {
    return false;
  }

  let sacrificeWasCaptured = false;
  for (const uci of (followUpLine || []).slice(0, 8)) {
    if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) break;
    let reply;
    try {
      reply = game.move({ from:uci.slice(0, 2), to:uci.slice(2, 4), promotion:uci[4] || 'q' });
    } catch {
      break;
    }
    if (!reply) break;
    if (reply.color !== sacrificeColor && reply.to === to && reply.captured === sacrificePiece.type) {
      sacrificeWasCaptured = true;
    }
    if (game.isGameOver()) break;
  }

  const balanceAfterLine = materialBalanceFor(game, sacrificeColor);
  const netMaterialLoss = beforeBalance - balanceAfterLine;
  return sacrificeWasCaptured && netMaterialLoss >= minimumLoss;
}


export function createPositionEvaluationCache() {
  const entries = new Map();
  return {
    async analyse(engine, fen, { depth = 15, multiPV = 1, onUpdate } = {}) {
      const key = JSON.stringify([fen, Number(depth), Number(multiPV)]);
      if (entries.has(key)) {
        const cached = entries.get(key);
        onUpdate?.(cached.lines || []);
        return { ...cached, cached:true };
      }
      const result = await engine.analyse(fen, { depth, multiPV, onUpdate });
      if (!result.cancelled) entries.set(key, result);
      return result;
    },
    clear() { entries.clear(); },
    get size() { return entries.size; },
  };
}


export function getPromotionChoices(fen, from, to) {
  const game = new Chess(fen);
  const order = ['q','r','b','n'];
  return [...new Set(game.moves({ square:from, verbose:true })
    .filter((move) => move.to === to && move.promotion)
    .map((move) => move.promotion))]
    .sort((a, b) => order.indexOf(a) - order.indexOf(b));
}


export function formatMoveNumber(plyIndex, color) {
  return String(Math.floor(Math.max(0, Number(plyIndex) || 0) / 2) + 1) + (color === 'b' ? '…' : '.');
}


export function isEngineResultForView(result, current) {
  return Boolean(result?.request && isCurrentEngineRequest(result.request, current));
}
