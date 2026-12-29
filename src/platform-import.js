import { Chess } from 'chess.js';

const CHESS_COM_API = 'https://api.chess.com/pub/player';
const LICHESS_API = 'https://lichess.org/api/games/user';

async function request(url, accept = 'application/json') {
  const response = await fetch(url, { headers: { Accept: accept } });
  if (!response.ok) {
    if (response.status === 404) throw new Error('That username or game archive was not found.');
    if (response.status === 429) throw new Error('The chess platform is rate-limiting requests. Wait a minute and try again.');
    throw new Error('The chess platform returned HTTP ' + response.status + '. Please try again.');
  }
  return response;
}

export function splitPgnCollection(source) {
  const text = String(source || '').replace(/^\uFEFF/, '').trim();
  if (!text) return [];
  const starts = [...text.matchAll(/^\[Event\s/mg)].map((match) => match.index);
  if (starts.length <= 1) return [text];
  return starts.map((start, index) => text.slice(start, starts[index + 1] ?? text.length).trim()).filter(Boolean);
}

export function describePgn(pgn, source = 'PGN') {
  const game = new Chess();
  game.loadPgn(pgn, { strict: false });
  const headers = game.getHeaders();
  const white = headers.White || 'White';
  const black = headers.Black || 'Black';
  const date = headers.Date && headers.Date !== '????.??.??' ? headers.Date.replaceAll('.', '-') : '';
  const result = headers.Result || '*';
  const timeControl = headers.TimeControl && headers.TimeControl !== '-' ? headers.TimeControl : 'Time control unknown';
  return {
    pgn,
    headers,
    white,
    black,
    date,
    result,
    timeControl,
    label: white + ' vs ' + black,
    source,
    moves: game.history().length,
    sortTime: date ? Date.parse(date + 'T12:00:00Z') || 0 : 0,
  };
}

export function parseChessComGames(archiveGames, username, limit = 20) {
  const games = [];
  for (const game of archiveGames || []) {
    if (!game?.pgn || (game.rules && game.rules !== 'chess')) continue;
    try {
      games.push({
        ...describePgn(game.pgn, 'Chess.com'),
        id:game.url || String(game.end_time || '') + '-' + games.length,
        platform:'Chess.com',
        endTime:Number(game.end_time || 0),
        opponent:game.white?.username?.toLowerCase() === username.toLowerCase()
          ? game.black?.username || 'Unknown opponent'
          : game.white?.username || 'Unknown opponent',
        timeClass:game.time_class || 'chess',
        whiteRating:game.white?.rating,
        blackRating:game.black?.rating,
        gameUrl:game.url || '',
      });
    } catch {
      // Ignore a malformed individual PGN; other games in the archive remain usable.
    }
  }
  return games.sort((a, b) => b.endTime - a.endTime).slice(0, limit);
}

async function loadChessCom(username, limit) {
  const safeName = encodeURIComponent(username.trim().toLowerCase());
  const archiveResponse = await request(CHESS_COM_API + '/' + safeName + '/games/archives');
  const archiveList = (await archiveResponse.json()).archives || [];
  if (!archiveList.length) return [];

  const games = [];
  // Walk newest monthly archives first and keep requests serial.
  for (const archiveUrl of archiveList.slice(-8).reverse()) {
    const response = await request(archiveUrl);
    const data = await response.json();
    games.push(...parseChessComGames(data.games || [], username, limit));
    if (games.length >= limit) break;
  }
  return games.sort((a, b) => b.endTime - a.endTime).slice(0, limit);
}

async function loadLichess(username, limit) {
  const url = LICHESS_API + '/' + encodeURIComponent(username.trim()) + '?max=' + limit + '&sort=dateDesc&finished=true';
  const response = await request(url, 'application/x-chess-pgn');
  const text = await response.text();
  const games = [];
  for (const [index, pgn] of splitPgnCollection(text).entries()) {
    try {
      const item = describePgn(pgn, 'Lichess');
      if (item.headers.Variant && item.headers.Variant.toLowerCase() !== 'standard') continue;
      const isWhite = item.white.toLowerCase() === username.toLowerCase();
      const isBlack = item.black.toLowerCase() === username.toLowerCase();
      games.push({
        ...item,
        id: username + '-' + index,
        platform: 'Lichess',
        opponent: isWhite ? item.black : isBlack ? item.white : item.label,
        timeClass: item.headers.Event || 'Lichess game',
      });
    } catch {
      // Ignore malformed or unsupported variants in a PGN export.
    }
  }
  return games.slice(0, limit);
}

export function validatePlatformUsername(username) {
  const player = String(username || '').trim();
  if (!player) throw new Error('Enter a username first.');
  if (/[\\/\s]/.test(player)) throw new Error('Enter the username only, without a profile URL or spaces.');
  return player;
}

export async function fetchPlayerGames(platform, username, limit = 20) {
  const player = validatePlatformUsername(username);
  const boundedLimit = Math.max(1, Math.min(50, Number(limit) || 20));
  if (platform === 'chesscom') return loadChessCom(player, boundedLimit);
  if (platform === 'lichess') return loadLichess(player, boundedLimit);
  throw new Error('Choose Chess.com or Lichess.');
}
