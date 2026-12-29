import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Chess } from 'chess.js';
import { ChessPiece } from './ChessPiece.jsx';
import { StockfishEngine } from './engine.js';
import { START_FEN, createPositionEvaluationCache, formatEngineScore, formatMoveNumber, getPromotionChoices, isCurrentEngineRequest, isEngineResultForView, isNetMaterialSacrifice, makeGameFromHistory, parsePgn, scoreToWhiteCp, scoreToWhiteWinProbability, uciToSanLine, winProbabilityLoss, classifyMove } from './chess-utils.js';
import { describePgn, fetchPlayerGames, splitPgnCollection } from './platform-import.js';
import './style.css';

const FILES = 'abcdefgh';
const QUALITY = {
  Brilliant: { icon:'✧', tone:'brilliant', note:'A standout tactical or positional idea.' },
  Best: { icon:'★', tone:'best', note:'The engine’s top choice.' },
  Excellent: { icon:'✦', tone:'excellent', label:'Great', note:'Very close to the strongest continuation.' },
  Good: { icon:'●', tone:'good', note:'A sound move with a small loss of precision.' },
  Inaccuracy: { icon:'△', tone:'inaccuracy', note:'A better continuation was available.' },
  Mistake: { icon:'!', tone:'mistake', note:'This move gives away a meaningful advantage.' },
  Blunder: { icon:'×', tone:'blunder', note:'A major error that changes the position.' },
};

function downloadText(filename, content, type = 'text/plain') {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function formatDate(value) {
  if (!value) return 'Date unavailable';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, { day:'numeric', month:'short', year:'numeric' }).format(date);
}

function getMoveUci(move) {
  return move ? move.from + move.to + (move.promotion || '') : '';
}

function getAccuracy(rows, color) {
  const moves = rows.filter((row) => row.color === color);
  if (!moves.length) return null;
  const averageLoss = moves.reduce((sum, row) => sum + (row.lossProbability ?? 0), 0) / moves.length;
  return Math.max(0, Math.min(100, Math.round(100 * (1 - averageLoss))));
}

function getGamePhase(fen, ply) {
  if (ply < 12) return 'Opening';
  const placement = String(fen || '').split(' ')[0];
  const queens = (placement.match(/[qQ]/g) || []).length;
  const activePieces = (placement.match(/[nbrqNBRQ]/g) || []).length;
  if (queens === 0 && activePieces <= 6) return 'Endgame';
  return 'Middlegame';
}

function displayQuality(quality) {
  return quality === 'Excellent' ? 'Great' : quality;
}

function ratingLabel(value) {
  if (value === null || value === undefined || value === '') return '';
  return Number.isFinite(Number(value)) ? String(Math.round(Number(value))) : String(value);
}

function App() {
  const engineRef = useRef(null);
  if (!engineRef.current) engineRef.current = new StockfishEngine();
  const engine = engineRef.current;
  const reviewFileRef = useRef(null);
  const nextFileRef = useRef(null);
  const cancelReviewRef = useRef(false);
  const evaluationCacheRef = useRef(null);
  if (!evaluationCacheRef.current) evaluationCacheRef.current = createPositionEvaluationCache();

  const [activeTab, setActiveTab] = useState('review');
  const [pageTab, setPageTab] = useState('report');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [loadedGameMeta, setLoadedGameMeta] = useState(null);
  const [startFen, setStartFen] = useState(START_FEN);
  const [moveHistory, setMoveHistory] = useState([]);
  const [ply, setPly] = useState(0);
  const [orientation, setOrientation] = useState('w');
  const [selectedSquare, setSelectedSquare] = useState(null);
  const [legalTargets, setLegalTargets] = useState([]);
  const [suggestion, setSuggestion] = useState(null);
  const [engineState, setEngineState] = useState('idle');
  const [engineError, setEngineError] = useState('');
  const [depth, setDepth] = useState(12);
  const [notice, setNotice] = useState('Choose a game to get started.');

  const [platform, setPlatform] = useState('chesscom');
  const [username, setUsername] = useState('');
  const [gameLimit, setGameLimit] = useState('20');
  const [accountLoading, setAccountLoading] = useState(false);
  const [accountGames, setAccountGames] = useState([]);
  const [selectedGameId, setSelectedGameId] = useState('');
  const [importMessage, setImportMessage] = useState('');
  const [reviewPgnText, setReviewPgnText] = useState('');
  const [nextPgnText, setNextPgnText] = useState('');
  const [fenInput, setFenInput] = useState('');
  const [promotionRequest, setPromotionRequest] = useState(null);
  const [loadedName, setLoadedName] = useState('No game loaded');
  const [hasLoadedPosition, setHasLoadedPosition] = useState(false);

  const [reviewRows, setReviewRows] = useState([]);
  const [reviewRunning, setReviewRunning] = useState(false);
  const [reviewProgress, setReviewProgress] = useState({ done:0, total:0 });
  const [reviewFocusIndex, setReviewFocusIndex] = useState(-1);
  const searchRequestRef = useRef(0);
  const viewStateRef = useRef(null);

  const game = useMemo(() => makeGameFromHistory(startFen, moveHistory, ply), [startFen, moveHistory, ply]);
  const currentFen = game.fen();
  const currentTurn = game.turn();
  viewStateRef.current = { id:searchRequestRef.current, fen:currentFen, tab:activeTab };
  const selectedAccountGame = accountGames.find((item) => item.id === selectedGameId) || null;
  const focusedReviewRow = reviewRows.find((row) => row.index === reviewFocusIndex) || null;
  const currentSuggestion = isEngineResultForView(suggestion, {
    id:searchRequestRef.current,
    fen:currentFen,
    tab:activeTab + ':' + pageTab,
  }) ? suggestion : null;
  const suggestionUci = currentSuggestion?.bestmove && /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(currentSuggestion.bestmove) ? currentSuggestion.bestmove : null;
  const suggestedSan = suggestionUci ? uciToSanLine(currentFen, [suggestionUci])[0] : null;
  const whiteAccuracy = getAccuracy(reviewRows, 'w');
  const blackAccuracy = getAccuracy(reviewRows, 'b');
  const errorCount = reviewRows.filter((row) => ['Inaccuracy','Mistake','Blunder'].includes(row.quality)).length;
  const nextMistake = reviewRows.find((row) =>
    row.index > (focusedReviewRow?.index ?? -1) &&
    ['Inaccuracy','Mistake','Blunder'].includes(row.quality)
  ) || null;
  const nextBlunder = reviewRows.find((row) =>
    row.index > (focusedReviewRow?.index ?? -1) && row.quality === 'Blunder'
  ) || reviewRows.find((row) => row.quality === 'Blunder') || null;
  const focusedWhiteWinPercent = focusedReviewRow
    ? scoreToWhiteWinProbability(focusedReviewRow.beforeScore, focusedReviewRow.color) * 100
    : 50;
  const focusedEvaluation = focusedReviewRow
    ? formatEngineScore(focusedReviewRow.beforeScore, focusedReviewRow.color)
    : '—';
  const evalGraphValues = reviewRows.map((row) =>
    scoreToWhiteWinProbability(row.beforeScore, row.color) * 100
  );
  const evalGraphPoints = evalGraphValues.map((value, index) => ({
    index,
    value,
    phase:getGamePhase(reviewRows[index]?.fenBefore, reviewRows[index]?.index ?? index),
    quality:reviewRows[index]?.quality || '',
    x:evalGraphValues.length <= 1 ? 300 : 16 + (index / (evalGraphValues.length - 1)) * 568,
    y:124 - (value / 100) * 108,
  }));
  const evalGraphPolyline = evalGraphPoints.map((point) => point.x + ',' + point.y).join(' ');
  const phaseMarkers = evalGraphPoints.filter((point, index) => index === 0 || point.phase !== evalGraphPoints[index - 1]?.phase);
  const currentPositionRow = ply > 0
    ? reviewRows.find((row) => row.index === ply - 1)
    : reviewRows.find((row) => row.index === 0);
  const currentPositionScore = ply > 0 ? currentPositionRow?.afterScore : currentPositionRow?.beforeScore;
  const currentPositionTurn = ply > 0
    ? (currentPositionRow?.color === 'w' ? 'b' : 'w')
    : currentPositionRow?.color;
  const boardWhiteProbability = currentPositionScore
    ? scoreToWhiteWinProbability(currentPositionScore, currentPositionTurn) * 100
    : null;
  const boardScoreLabel = currentPositionScore ? formatEngineScore(currentPositionScore, currentPositionTurn) : '—';
  const moveRailEntries = moveHistory.map((san, index) => {
    const initialSide = startFen.split(' ')[1] === 'b' ? 'b' : 'w';
    const color = index % 2 === 0 ? initialSide : (initialSide === 'w' ? 'b' : 'w');
    const row = reviewRows.find((item) => item.index === index);
    return { index, san, color, row };
  });
  const countQuality = (color, quality) => reviewRows.filter((row) => row.color === color && row.quality === quality).length;
  const blunderCount = reviewRows.filter((row) => row.quality === 'Blunder').length;
  const worstMove = reviewRows.reduce((worst, row) => !worst || row.lossProbability > worst.lossProbability ? row : worst, null);
  const coachSummary = reviewRows.length
    ? (blunderCount
      ? (blunderCount + ' blunder' + (blunderCount === 1 ? '' : 's') + ' changed the game. Start with ' + (worstMove?.color === 'w' ? (loadedGameMeta?.white || 'White') : (loadedGameMeta?.black || 'Black')) + ' on move ' + formatMoveNumber(worstMove.index, worstMove.color) + '.')
      : (reviewRows.filter((row) => ['Brilliant','Best','Excellent'].includes(row.quality)).length + ' high-quality moves found. Your strongest moments and turning points are marked in the report.'))
    : reviewRunning
      ? 'Stockfish is evaluating the game move by move. Your report will fill in as positions are scored.'
      : 'Import a game, then start the engine review to reveal real move grades, accuracy and turning points.';
  const whiteName = loadedGameMeta?.white || 'White';
  const blackName = loadedGameMeta?.black || 'Black';
  const whiteRating = ratingLabel(loadedGameMeta?.whiteRating);
  const blackRating = ratingLabel(loadedGameMeta?.blackRating);

  const board = useMemo(() => {
    const cells = [];
    for (let row = 0; row < 8; row += 1) {
      const rank = orientation === 'w' ? 7 - row : row;
      for (let col = 0; col < 8; col += 1) {
        const file = orientation === 'w' ? col : 7 - col;
        const square = FILES[file] + (rank + 1);
        const piece = game.get(square);
        cells.push({ square, piece, light:(rank + file) % 2 === 1, row, col });
      }
    }
    return cells;
  }, [game, orientation]);

  const lastPlayedMove = useMemo(() => ply > 0 ? makeGameFromHistory(startFen, moveHistory, ply).history({ verbose:true }).at(-1) : null, [startFen, moveHistory, ply]);

  const arrowPoint = (square) => {
    const file = FILES.indexOf(square[0]);
    const rank = Number(square[1]) - 1;
    const x = (orientation === 'w' ? file : 7 - file) * 100 + 50;
    const y = (orientation === 'w' ? 7 - rank : rank) * 100 + 50;
    return { x, y };
  };
  const arrowStart = suggestionUci ? arrowPoint(suggestionUci.slice(0, 2)) : null;
  const arrowEnd = suggestionUci ? arrowPoint(suggestionUci.slice(2, 4)) : null;

  const invalidateEngineRequests = () => {
    searchRequestRef.current += 1;
    engine.stop();
    setSuggestion(null);
    setEngineState(engine.ready ? 'ready' : 'idle');
    return searchRequestRef.current;
  };

  const isRequestCurrent = (request) => isCurrentEngineRequest(request, {
    ...viewStateRef.current,
    id:searchRequestRef.current,
    tab:activeTab + ':' + pageTab,
  });

  useEffect(() => () => engine.terminate(), [engine]);
  useEffect(() => {
    cancelReviewRef.current = true;
    invalidateEngineRequests();
    setReviewRunning(false);
    setSelectedSquare(null);
    setLegalTargets([]);
  }, [currentFen, activeTab, pageTab]);

  const stopCurrentTask = () => {
    cancelReviewRef.current = true;
    invalidateEngineRequests();
    setReviewRunning(false);
  };

  const changeTab = (tab) => {
    if (tab === activeTab && pageTab === 'report') return;
    stopCurrentTask();
    setSuggestion(null);
    setEngineError('');
    setActiveTab(tab);
    setPageTab('report');
    setNotice(tab === 'review' ? 'Game report selected.' : 'Next-move finder selected.');
  };

  const openImport = (workflow = activeTab) => {
    if (workflow !== activeTab) changeTab(workflow);
    setPageTab('review');
  };

  const clearSelection = () => {
    setSelectedSquare(null);
    setLegalTargets([]);
  };

  const goToPly = (value) => {
    const nextPly = Math.max(0, Math.min(moveHistory.length, value));
    if (nextPly !== ply) invalidateEngineRequests();
    setPly(nextPly);
    setSuggestion(null);
    clearSelection();
  };

  useEffect(() => {
    const handleBoardKeys = (event) => {
      if (pageTab !== 'report' || !moveHistory.length) return;
      const target = event.target;
      if (target?.matches?.('input,textarea,select,[contenteditable="true"]')) return;
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        goToPly(ply - 1);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        goToPly(ply + 1);
      } else if (event.key === 'Home') {
        event.preventDefault();
        goToPly(0);
      } else if (event.key === 'End') {
        event.preventDefault();
        goToPly(moveHistory.length);
      }
    };
    window.addEventListener('keydown', handleBoardKeys);
    return () => window.removeEventListener('keydown', handleBoardKeys);
  }, [pageTab, moveHistory.length, ply]);

  const movePiece = (from, to, promotion) => {
    if (!from || !to || game.isGameOver() || engineState === 'loading' || reviewRunning) return false;
    const promotionChoices = getPromotionChoices(currentFen, from, to);
    if (promotionChoices.length && !promotion) {
      setPromotionRequest({ from, to, color:currentTurn });
      return false;
    }
    invalidateEngineRequests();
    const next = new Chess(currentFen);
    try {
      const played = next.move({ from, to, ...(promotion ? { promotion } : {}) });
      if (!played) return false;
      const updated = moveHistory.slice(0, ply).concat(played.san);
      setMoveHistory(updated);
      setPly(updated.length);
      setSuggestion(null);
      setReviewRows([]);
      setReviewFocusIndex(-1);
      setNotice(played.san + ' played. The position is ready for the next calculation.');
      clearSelection();
      return true;
    } catch {
      return false;
    }
  };

  const handleSquareClick = (square) => {
    if (selectedSquare && movePiece(selectedSquare, square)) return;
    const piece = game.get(square);
    if (piece && piece.color === currentTurn && !game.isGameOver()) {
      setSelectedSquare(square);
      setLegalTargets(game.moves({ square, verbose:true }).map((move) => move.to));
    } else {
      clearSelection();
    }
  };

  const loadImportedGame = (item, tab = 'review') => {
    try {
      const parsed = parsePgn(item.pgn);
      invalidateEngineRequests();
      cancelReviewRef.current = true;
      setStartFen(parsed.startFen);
      setMoveHistory(parsed.moves);
      setPly(tab === 'next' ? Math.max(0, parsed.moves.length - 1) : parsed.moves.length);
      setLoadedName(item.label || parsed.headers.Event || 'Imported game');
      setHasLoadedPosition(true);
      setReviewRows([]);
      setReviewProgress({ done:0, total:parsed.moves.length });
      setReviewFocusIndex(-1);
      setSuggestion(null);
      setEngineState('ready');
      setReviewRunning(false);
      setActiveTab(tab);
      setPageTab('report');
      setNotice('Loaded ' + parsed.moves.length + ' half-moves. ' + (tab === 'review' ? 'Start the full game analysis when ready.' : 'Calculate the next move when ready.'));
      clearSelection();
      return true;
    } catch (error) {
      setImportMessage(error.message || 'This PGN could not be read.');
      return false;
    }
  };

  const loadPgnText = (sourceText, tab) => {
    const blocks = splitPgnCollection(sourceText);
    if (!blocks.length) {
      setImportMessage('Paste or select a PGN file first.');
      return;
    }
    const entries = [];
    for (let index = 0; index < blocks.length; index += 1) {
      try {
        entries.push({ ...describePgn(blocks[index], 'PGN file'), id:'pgn-' + index });
      } catch {
        // Skip malformed games while keeping valid games from the same PGN collection.
      }
    }
    if (!entries.length) {
      setImportMessage('No valid chess games were found in that PGN.');
      return;
    }
    setAccountGames(entries);
    setSelectedGameId(entries[0].id);
    setImportMessage(entries.length > 1 ? entries.length + ' games found. The first game is loaded; select another from the list.' : 'PGN loaded successfully.');
    loadImportedGame(entries[0], tab);
  };

  const onPgnFile = async (event, tab) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      if (tab === 'review') setReviewPgnText(text);
      else setNextPgnText(text);
      loadPgnText(text, tab);
    } catch {
      setImportMessage('The selected file could not be read.');
    }
    event.target.value = '';
  };

  const importAccountGames = async () => {
    setAccountLoading(true);
    setAccountGames([]);
    setSelectedGameId('');
    setImportMessage('Connecting to ' + (platform === 'chesscom' ? 'Chess.com' : 'Lichess') + ' public games…');
    try {
      const games = await fetchPlayerGames(platform, username, Number(gameLimit));
      setAccountGames(games);
      setSelectedGameId(games[0]?.id || '');
      setImportMessage(games.length ? games.length + ' recent standard games found. Select one to load it.' : 'No standard chess games were found for that profile.');
    } catch (error) {
      setImportMessage(error.message || 'Could not load games from that profile.');
    } finally {
      setAccountLoading(false);
    }
  };

  const loadSelectedAccountGame = () => {
    if (!selectedAccountGame) return;
    loadImportedGame(selectedAccountGame, 'review');
  };

  const runNextMove = async () => {
    if (game.isGameOver()) {
      setNotice('This position has no legal move. Step back to an earlier move in the PGN.');
      return;
    }
    invalidateEngineRequests();
    const request = { id:searchRequestRef.current, fen:currentFen, tab:activeTab + ':' + pageTab };
    setEngineError('');
    setEngineState('loading');
    setNotice('Starting Stockfish and calculating the strongest move…');
    try {
      const result = await evaluationCacheRef.current.analyse(engine, currentFen, {
        depth:Number(depth),
        multiPV:3,
        onUpdate:() => { if (isRequestCurrent(request)) setEngineState('thinking'); },
      });
      if (!result.cancelled && isRequestCurrent(request)) {
        setSuggestion({ ...result, request:{ ...request } });
        setEngineState('ready');
        setNotice(result.bestmove && result.bestmove !== '(none)' ? 'Best continuation found. Follow the arrow or play the move.' : 'There is no legal move in this position.');
      }
    } catch (error) {
      if (!isRequestCurrent(request)) return;
      setEngineState('error');
      setEngineError(error.message || 'Stockfish could not start.');
      setNotice('The engine could not start. Refresh the page and try again.');
    } finally {
      if (isRequestCurrent(request) && (engineState === 'loading' || engineState === 'thinking')) setEngineState('ready');
    }
  };

  const playSuggestedMove = () => {
    if (!suggestionUci) return;
    movePiece(suggestionUci.slice(0, 2), suggestionUci.slice(2, 4), suggestionUci[4] || 'q');
  };

  const choosePromotion = (piece) => {
    const pending = promotionRequest;
    setPromotionRequest(null);
    if (pending) movePiece(pending.from, pending.to, piece);
  };

  const loadFenPosition = () => {
    try {
      const parsed = new Chess(fenInput.trim());
      stopCurrentTask();
      setStartFen(parsed.fen());
      setMoveHistory([]);
      setPly(0);
      setReviewRows([]);
      setReviewFocusIndex(-1);
      setSuggestion(null);
      setLoadedName('Imported FEN position');
      setLoadedGameMeta({ white:'White', black:'Black', whiteRating:null, blackRating:null, youColor:null, source:'FEN', result:'*' });
      setHasLoadedPosition(true);
      setPromotionRequest(null);
      setActiveTab('next');
      setPageTab('report');
      setImportMessage('FEN position loaded. ' + (parsed.turn() === 'w' ? 'White' : 'Black') + ' to move.');
      setNotice('FEN loaded. Calculate the next best move when ready.');
      clearSelection();
    } catch {
      setImportMessage('Invalid FEN. Check the six FEN fields and try again.');
    }
  };

  const runGameAnalysis = async () => {
    if (!moveHistory.length) {
      setNotice('Load a PGN or select a player game before running the analysis.');
      return;
    }
    cancelReviewRef.current = false;
    invalidateEngineRequests();
    const request = { id:searchRequestRef.current, fen:currentFen, tab:activeTab + ':' + pageTab };
    setReviewRunning(true);
    setReviewRows([]);
    setReviewFocusIndex(-1);
    setReviewProgress({ done:0, total:moveHistory.length });
    setSuggestion(null);
    setEngineError('');
    setEngineState('loading');
    setNotice('Reviewing the game move by move with Stockfish…');
    const rows = [];
    try {
      for (let index = 0; index < moveHistory.length; index += 1) {
        if (cancelReviewRef.current || !isRequestCurrent(request)) break;
        const beforePosition = makeGameFromHistory(startFen, moveHistory, index);
        const beforeFen = beforePosition.fen();
        const mover = beforePosition.turn();
        const beforeResult = await evaluationCacheRef.current.analyse(engine, beforeFen, {
          depth:Number(depth),
          multiPV:3,
          onUpdate:() => { if (isRequestCurrent(request)) setEngineState('thinking'); },
        });
        if (cancelReviewRef.current || beforeResult.cancelled || !isRequestCurrent(request)) break;

        const bestUci = beforeResult.bestmove;
        const playedMove = beforePosition.move(moveHistory[index]);
        if (!playedMove) continue;
        const playedUci = getMoveUci(playedMove);
        const afterResult = await evaluationCacheRef.current.analyse(engine, beforePosition.fen(), {
          depth:Number(depth),
          multiPV:3,
          onUpdate:() => { if (isRequestCurrent(request)) setEngineState('thinking'); },
        });
        if (cancelReviewRef.current || afterResult.cancelled || !isRequestCurrent(request)) break;

        const beforeScore = beforeResult.lines?.[0]?.score || null;
        const afterScore = afterResult.lines?.[0]?.score || null;
        const beforeWhite = scoreToWhiteCp(beforeScore, mover);
        const afterWhite = scoreToWhiteCp(afterScore, beforePosition.turn());
        const beforeForMover = beforeWhite == null ? null : (mover === 'w' ? beforeWhite : -beforeWhite);
        const afterForMover = afterWhite == null ? null : (mover === 'w' ? afterWhite : -afterWhite);
        const loss = beforeForMover == null || afterForMover == null
          ? null
          : Math.max(0, Math.round(beforeForMover - afterForMover));
        const lossProbability = winProbabilityLoss(beforeScore, afterScore);
        const bestSan = bestUci ? uciToSanLine(beforeFen, [bestUci])[0] || bestUci : 'Unavailable';
        const followingLine = afterResult.lines?.[0]?.pv || [];
        const brilliant = lossProbability <= 0.03 && isNetMaterialSacrifice(beforeFen, playedUci, followingLine);
        const quality = classifyMove(loss, playedUci, bestUci, brilliant, lossProbability);

        rows.push({
          index,
          color:mover,
          san:playedMove.san,
          playedUci,
          bestUci,
          bestSan,
          loss,
          lossProbability,
          beforeScore,
          afterScore,
          candidateLines:beforeResult.lines || [],
          quality,
          fenBefore:beforeFen,
          depth:Number(depth),
        });
        setReviewRows(rows.slice());
        setReviewProgress({ done:index + 1, total:moveHistory.length });
        setReviewFocusIndex((current) => current < 0 ? index : current);
      }
      setNotice(!cancelReviewRef.current && rows.length === moveHistory.length
        ? 'Analysis complete. Move grades and accuracy are estimates based on the selected Stockfish depth.'
        : 'Analysis paused. Completed move evaluations have been kept.');
    } catch (error) {
      if (isRequestCurrent(request)) {
        setEngineError(error.message || 'The engine returned an error.');
        setNotice('The analysis stopped because Stockfish returned an error.');
      }
    } finally {
      if (isRequestCurrent(request)) {
        setReviewRunning(false);
        setEngineState('ready');
      }
    }
  };

  const retryEngine = () => {
    invalidateEngineRequests();
    engine.terminate();
    setEngineError('');
    setEngineState('idle');
    setNotice('Stockfish was reset. Start the calculation again to retry.');
  };

  const stopAnalysis = () => {
    if (reviewRunning) {
      cancelReviewRef.current = true;
      engine.stop();
      setNotice('Stopping after the current engine search…');
    } else {
      engine.stop();
      setEngineState('ready');
      setNotice('Engine search stopped.');
    }
  };

  const resetGame = () => {
    stopCurrentTask();
    setStartFen(START_FEN);
    setMoveHistory([]);
    setPly(0);
    setReviewRows([]);
    setReviewFocusIndex(-1);
    setReviewProgress({ done:0, total:0 });
    setSuggestion(null);
    setLoadedName('No game loaded');
    setLoadedGameMeta(null);
    setHasLoadedPosition(false);
    setPageTab('report');
    setNotice('Board reset to the standard starting position.');
  };

  const handlePgnDrop = (event, tab) => {
    event.preventDefault();
    const file = event.dataTransfer.files?.[0];
    if (!file) return;
    file.text().then((text) => {
      if (tab === 'review') setReviewPgnText(text);
      else setNextPgnText(text);
      loadPgnText(text, tab);
    }).catch(() => setImportMessage('The dropped PGN file could not be read.'));
  };

  const movePairs = [];
  for (let i = 0; i < moveHistory.length; i += 2) {
    movePairs.push({ number:Math.floor(i / 2) + 1, white:moveHistory[i], black:moveHistory[i + 1] });
  }

  const engineLabel = {
    idle:'ENGINE READY',
    loading:'LOADING ENGINE',
    thinking:'ENGINE THINKING',
    ready:'ENGINE READY',
    error:'ENGINE ERROR',
  }[engineState];

  const renderBoard = (showArrow = false) => (
    <section className="board-card" aria-label="Chessboard">
      <div className="board-wrap">
        <div className="chessboard" role="group" aria-label="Interactive chessboard">
          {board.map((cell) => {
            const isArrowFrom = showArrow && suggestionUci && cell.square === suggestionUci.slice(0, 2);
            const isArrowTo = showArrow && suggestionUci && cell.square === suggestionUci.slice(2, 4);
            const isLastMove = lastPlayedMove && (lastPlayedMove.from === cell.square || lastPlayedMove.to === cell.square);
            return (
              <button
                key={cell.square}
                type="button"
                className={'square ' + (cell.light ? 'light' : 'dark') +
                  (selectedSquare === cell.square ? ' selected' : '') +
                  (legalTargets.includes(cell.square) ? ' legal-target' : '') +
                  (isArrowFrom ? ' arrow-from' : '') +
                  (isArrowTo ? ' arrow-to' : '') +
                  (isLastMove ? ' last-move' : '')}
                aria-label={cell.square + (cell.piece ? ' ' + (cell.piece.color === 'w' ? 'white ' : 'black ') + cell.piece.type : '')}
                draggable={Boolean(cell.piece && cell.piece.color === currentTurn && !game.isGameOver() && !reviewRunning)}
                onClick={() => handleSquareClick(cell.square)}
                onDragStart={(event) => {
                  if (!cell.piece || cell.piece.color !== currentTurn || game.isGameOver()) return;
                  setSelectedSquare(cell.square);
                  setLegalTargets(game.moves({ square:cell.square, verbose:true }).map((move) => move.to));
                  event.dataTransfer.setData('text/plain', cell.square);
                }}
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault();
                  const from = event.dataTransfer.getData('text/plain') || selectedSquare;
                  if (movePiece(from, cell.square)) clearSelection();
                }}
              >
                {cell.col === 0 && <span className="rank-coordinate">{orientation === 'w' ? 8 - cell.row : cell.row + 1}</span>}
                {cell.piece && <ChessPiece color={cell.piece.color} type={cell.piece.type} />}
                {cell.row === 7 && <span className="file-coordinate">{cell.square[0]}</span>}
                {legalTargets.includes(cell.square) && !cell.piece && <span className="legal-dot"></span>}
              </button>
            );
          })}
        </div>
        {showArrow && suggestionUci && arrowStart && arrowEnd && (
          <svg className="move-arrow-overlay" viewBox="0 0 800 800" aria-label="Stockfish best move arrow">
            <defs>
              <marker id="next-move-arrow-head" markerWidth="10" markerHeight="10" refX="7" refY="5" orient="auto">
                <path d="M0,0 L9,5 L0,10 Z" fill="#F2B134"></path>
              </marker>
            </defs>
            <line
              x1={arrowStart.x} y1={arrowStart.y}
              x2={arrowEnd.x} y2={arrowEnd.y}
              className="best-move-arrow"
              markerEnd="url(#next-move-arrow-head)"
              onClick={playSuggestedMove}
            />
            <circle
              cx={arrowEnd.x} cy={arrowEnd.y} r="43"
              className="best-move-hit"
              role="button" tabIndex="0"
              aria-label="Play the suggested move"
              onClick={playSuggestedMove}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  playSuggestedMove();
                }
              }}
            ></circle>
          </svg>
        )}
      </div>
    </section>
  );

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="#top" aria-label="Cheslyt home">
          <span className="brand-symbol">♞</span>
          <span>cheslyt</span>
        </a>
        <nav className="main-tabs" aria-label="Main workflows">
          <button className={activeTab === 'review' ? 'tab active' : 'tab'} onClick={() => changeTab('review')}>
            <span className="tab-icon">▤</span> Analyze your game
          </button>
          <button className={activeTab === 'next' ? 'tab active' : 'tab'} onClick={() => changeTab('next')}>
            <span className="tab-icon">↗</span> Guess the next move
          </button>
        </nav>
        <div className="engine-status"><span className={'engine-light ' + engineState}></span>{engineLabel}</div>
      </header>

      <main id="top">
        <section className="hero">
          <div>
            <div className="eyebrow">CHESS STUDY, WITHOUT THE NOISE</div>
            <h1>{activeTab === 'review' ? <>Understand every move.<br /><em>Improve every game.</em></> : <>Find the move<br /><em>that matters.</em></>}</h1>
            <p>{activeTab === 'review'
              ? 'Bring in a game from your chess platform or PGN. See the turning points, the missed chances and the moves worth remembering.'
              : 'Load a PGN, move to any position and ask Stockfish to show the strongest continuation on the board.'}</p>
          </div>
          <div className="hero-note">
            <span className="hero-note-icon">✦</span>
            <div><b>Powered by Stockfish 19</b><small>Analysis runs in your browser on your device.</small></div>
          </div>
        </section>

        {activeTab === 'review' ? (
          <>
            <section className="import-card">
              <div className="section-heading">
                <div><div className="eyebrow">STEP 01 · BRING IN A GAME</div><h2>Import your games</h2></div>
                <span className="privacy-note"><span>●</span> Public games only · No password needed</span>
              </div>
              <div className="platform-row">
                <button className={platform === 'chesscom' ? 'platform-choice chosen' : 'platform-choice'} onClick={() => setPlatform('chesscom')}>
                  <span className="platform-mark chesscom-mark">C</span><span><b>Chess.com</b><small>Public player profile</small></span>
                </button>
               return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="#top" aria-label="Cheslyt home">
          <span className="brand-symbol"><ChessPiece color="w" type="n" /></span>
          <span className="brand-word">cheslyt<span className="brand-period">.</span></span>
        </a>
        <nav className="main-tabs" aria-label="Main navigation">
          <button className={pageTab === 'report' ? 'tab active' : 'tab'} onClick={() => setPageTab('report')}>Report</button>
          <button className={pageTab === 'review' ? 'tab active' : 'tab'} onClick={() => setPageTab('review')}>Review</button>
        </nav>
        <button className="top-next-button" onClick={() => openImport('next')} aria-label="Guess the next move">
          <span aria-hidden="true">↗</span> Next move
        </button>
        <div className="engine-status" aria-live="polite">
          <span className={'engine-light ' + engineState}></span>
          <span>{engineLabel}</span>
        </div>
        <div className="settings-wrap">
          <button className="settings-button" onClick={() => setSettingsOpen((value) => !value)} aria-label="Settings" aria-expanded={settingsOpen}>⚙</button>
          {settingsOpen && (
            <div className="settings-popover">
              <div className="settings-title">Analysis settings</div>
              <label htmlFor="settings-depth">Stockfish depth</label>
              <select id="settings-depth" value={depth} onChange={(event) => setDepth(Number(event.target.value))}>
                <option value="10">10 · Fast</option>
                <option value="12">12 · Balanced</option>
                <option value="14">14 · Deeper</option>
              </select>
              <button onClick={() => setOrientation((value) => value === 'w' ? 'b' : 'w')}>Flip board</button>
              <button onClick={() => { resetGame(); setSettingsOpen(false); }}>Reset board</button>
            </div>
          )}
        </div>
      </header>

      {pageTab === 'review' ? (
        <main className="import-screen" id="top">
          <div className="import-screen-head">
            <div>
              <div className="eyebrow">CHESSLYT · GAME REVIEW</div>
              <h1>Bring your game in.</h1>
              <p>Import a public game or drop in a PGN. Analysis stays in your browser.</p>
            </div>
            <div className="privacy-note"><span>●</span> Public games only · No password needed</div>
          </div>

          <div className="import-workflow-switch" role="group" aria-label="Import workflow">
            <button className={activeTab === 'review' ? 'workflow-option selected' : 'workflow-option'} onClick={() => setActiveTab('review')}>
              <span className="workflow-option-icon">▤</span>
              <span><b>Analyze a game</b><small>Review every move with Stockfish</small></span>
            </button>
            <button className={activeTab === 'next' ? 'workflow-option selected' : 'workflow-option'} onClick={() => setActiveTab('next')}>
              <span className="workflow-option-icon">↗</span>
              <span><b>Guess the next move</b><small>Find the strongest continuation</small></span>
            </button>
          </div>

          {activeTab === 'review' ? (
            <section className="import-panel">
              <div className="import-panel-heading">
                <div><span className="step-index">01</span><div><b>Import from a chess platform</b><small>Choose a source and enter a public username.</small></div></div>
                <span className="source-lock">No login required</span>
              </div>
              <div className="platform-row">
                <button className={platform === 'chesscom' ? 'platform-choice chosen' : 'platform-choice'} onClick={() => setPlatform('chesscom')}>
                  <span className="platform-mark chesscom-mark">C</span><span><b>Chess.com</b><small>Public player profile</small></span>
                </button>
                <button className={platform === 'lichess' ? 'platform-choice chosen' : 'platform-choice'} onClick={() => setPlatform('lichess')}>
                  <span className="platform-mark lichess-mark">L</span><span><b>Lichess</b><small>Public player profile</small></span>
                </button>
              </div>
              <label className="field-label" htmlFor="player-username">{platform === 'chesscom' ? 'Chess.com username' : 'Lichess username'}</label>
              <div className="account-input-group">
                <input
                  id="player-username"
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  onKeyDown={(event) => { if (event.key === 'Enter') importAccountGames(); }}
                  placeholder="Enter username"
                  autoComplete="off"
                />
                <select aria-label="Number of recent games" value={gameLimit} onChange={(event) => setGameLimit(event.target.value)}>
                  <option value="10">Last 10</option>
                  <option value="20">Last 20</option>
                  <option value="50">Last 50</option>
                </select>
                <button className="primary-button" onClick={importAccountGames} disabled={accountLoading || !username.trim()}>
                  {accountLoading ? <><span className="button-spinner"></span> Loading</> : 'Load games'}
                </button>
              </div>
              {importMessage && <div className={'import-message ' + (/could not|not found|invalid|error|enter a username/i.test(importMessage) ? 'is-error' : '')} role={/could not|not found|invalid|error|enter a username/i.test(importMessage) ? 'alert' : 'status'}>{importMessage}</div>}

              {accountGames.length > 0 && (
                <div className="account-games">
                  <div className="list-heading"><b>Available games</b><span>{accountGames.length} found</span></div>
                  <div className="game-picker-list">
                    {accountGames.map((item) => (
                      <button key={item.id} className={selectedGameId === item.id ? 'game-picker selected' : 'game-picker'} onClick={() => setSelectedGameId(item.id)}>
                        <span className="game-picker-main">
                          <b>{item.label}</b>
                          <small>{item.source || item.platform || 'Imported PGN'} · {item.moves} half-moves · {item.timeControl || item.timeClass || 'Chess'}</small>
                        </span>
                        <span className="game-picker-detail">
                          <small>{formatDate(item.date || (item.endTime ? new Date(item.endTime * 1000).toISOString() : ''))}</small>
                          <b>{item.result || '*'}</b>
                        </span>
                        <span className="radio-dot"></span>
                      </button>
                    ))}
                  </div>
                  <div className="selected-game-action">
                    <span>{selectedAccountGame ? selectedAccountGame.label : 'Select a game to continue'}</span>
                    <button className="primary-button" disabled={!selectedAccountGame} onClick={loadSelectedAccountGame}>Load selected game <span>→</span></button>
                  </div>
                </div>
              )}

              <div className="import-divider"><span>OR IMPORT A PGN FILE</span></div>
              <div className="pgn-dropzone" onDragOver={(event) => event.preventDefault()} onDrop={(event) => handlePgnDrop(event, 'review')}>
                <div className="drop-icon">⇧</div>
                <div className="drop-content"><b>Drop a PGN file here</b><span>or paste your game notation below</span></div>
                <button className="subtle-button" onClick={() => reviewFileRef.current?.click()}>Browse PGN</button>
                <input ref={reviewFileRef} type="file" accept=".pgn,.txt,text/plain,application/x-chess-pgn" hidden onChange={(event) => onPgnFile(event, 'review')} />
              </div>
              <textarea className="pgn-textarea" value={reviewPgnText} onChange={(event) => setReviewPgnText(event.target.value)} placeholder={'[Event "Casual Game"]\n[White "Player 1"]\n[Black "Player 2"]\n\n1. e4 e5 2. Nf3 Nc6 ...'} rows={4}></textarea>
              <div className="pgn-actions">
                <span>Works with Chess.com, Lichess and other PGN exports.</span>
                <button className="outline-button" onClick={() => loadPgnText(reviewPgnText, 'review')}>Load PGN <span>→</span></button>
              </div>
            </section>
          ) : (
            <section className="import-panel next-import-card">
              <div className="import-panel-heading">
                <div><span className="step-index">01</span><div><b>Load a game or position</b><small>Paste a PGN collection, upload a file, or use FEN.</small></div></div>
                <span className="source-lock">No account needed</span>
              </div>
              <div className="pgn-dropzone next-dropzone" onDragOver={(event) => event.preventDefault()} onDrop={(event) => handlePgnDrop(event, 'next')}>
                <div className="drop-icon">⇧</div>
                <div className="drop-content"><b>Drop your PGN file here</b><span>or paste the game notation below</span></div>
                <button className="subtle-button" onClick={() => nextFileRef.current?.click()}>Browse PGN</button>
                <input ref={nextFileRef} type="file" accept=".pgn,.txt,text/plain,application/x-chess-pgn" hidden onChange={(event) => onPgnFile(event, 'next')} />
              </div>
              <textarea className="pgn-textarea" value={nextPgnText} onChange={(event) => setNextPgnText(event.target.value)} placeholder={'[Event "Your game"]\n[White "White"]\n[Black "Black"]\n\n1. e4 e5 2. Nf3 Nc6 ...'} rows={5}></textarea>
              <div className="pgn-actions"><span>Move through the game to choose a position.</span><button className="outline-button" onClick={() => loadPgnText(nextPgnText, 'next')}>Load PGN <span>→</span></button></div>
              <div className="fen-import-row">
                <label htmlFor="fen-input">Or load a single FEN position</label>
                <div><input id="fen-input" value={fenInput} onChange={(event) => setFenInput(event.target.value)} placeholder="Paste a FEN string…" /><button className="outline-button" onClick={loadFenPosition} disabled={!fenInput.trim()}>Load FEN</button></div>
              </div>
            </section>
          )}

          <div className="import-bottom-note">
            <span className="privacy-dot"></span>
            <span>Stockfish runs locally in your browser. Cheslyt never asks for your chess account password.</span>
          </div>
        </main>
      ) : (
        <main className="report-screen" id="top">
          <div className="report-heading">
            <div className="report-title-block">
              <div className="eyebrow">GAME REPORT</div>
              <h1>{loadedName === 'No game loaded' ? 'Your next game' : loadedName}</h1>
              <div className="report-subtitle">
                {hasLoadedPosition
                  ? (loadedGameMeta?.source || 'Imported game') + ' · ' + moveHistory.length + ' half-moves'
                  : 'Import a game to unlock move quality, accuracy and turning points.'}
              </div>
            </div>
            <div className="report-heading-actions">
              <button className={activeTab === 'next' ? 'mode-chip selected' : 'mode-chip'} onClick={() => changeTab(activeTab === 'next' ? 'review' : 'next')}>
                {activeTab === 'next' ? '↗ Next move mode' : '↗ Guess the next move'}
              </button>
              <button className="subtle-button" onClick={() => openImport(activeTab)}>Import game</button>
            </div>
          </div>

          {engineError && <div className="error-banner" role="alert"><span>!</span><div><b>Stockfish stopped unexpectedly</b><small>{engineError}</small></div><button className="outline-button" onClick={retryEngine}>Retry engine</button></div>}

          <div className="report-workspace">
            <section className="report-board-column" aria-label="Game board and move navigation">
              <div className="board-stage">
                <div className="board-evaluation-rail" aria-label={currentPositionScore ? 'Position evaluation ' + boardScoreLabel : 'Position evaluation unavailable'}>
                  <span className="board-eval-score">{boardScoreLabel}</span>
                  <div className="eval-vertical-track">
                    <div className="eval-vertical-dark"></div>
                    <div className="eval-vertical-white" style={{ height:(boardWhiteProbability == null ? 50 : boardWhiteProbability) + '%' }}></div>
                  </div>
                  <span className="board-eval-caption">EVAL</span>
                </div>
                {renderBoard(activeTab === 'next')}
              </div>

              <div className="board-navigation">
                <div className="navigation-buttons">
                  <button onClick={() => goToPly(0)} disabled={ply === 0} aria-label="First position" title="First position">⏮</button>
                  <button onClick={() => goToPly(ply - 1)} disabled={ply === 0} aria-label="Previous move" title="Previous move">‹</button>
                  <span className="navigation-count">{ply}<i>/</i>{moveHistory.length}</span>
                  <button onClick={() => goToPly(ply + 1)} disabled={ply === moveHistory.length} aria-label="Next move" title="Next move">›</button>
                  <button onClick={() => goToPly(moveHistory.length)} disabled={ply === moveHistory.length} aria-label="Final position" title="Final position">⏭</button>
                </div>
                <div className="board-navigation-tools">
                  <span className="keyboard-hint">← → navigate</span>
                  <button className="subtle-button" onClick={() => setOrientation((value) => value === 'w' ? 'b' : 'w')}>⇅ Flip</button>
                </div>
              </div>

              <div className="move-strip-wrap">
                <div className="move-strip-heading"><span>MOVE TIMELINE</span><span>{moveHistory.length ? moveHistory.length + ' plies' : 'No moves loaded'}</span></div>
                <div className="move-strip" role="list" aria-label="Game move list">
                  {moveRailEntries.length ? moveRailEntries.map((entry) => {
                    const info = entry.row ? QUALITY[entry.row.quality] : null;
                    return (
                      <button
                        key={entry.index}
                        role="listitem"
                        className={'move-chip ' + (ply === entry.index ? 'active' : '') + (entry.color === 'b' ? ' black-move' : '')}
                        onClick={() => { if (entry.row) setReviewFocusIndex(entry.index); goToPly(entry.index); }}
                        aria-label={'Move ' + formatMoveNumber(entry.index, entry.color) + ' ' + entry.san + (info ? ', ' + displayQuality(entry.row.quality) : '')}
                      >
                        <span className="move-chip-number">{formatMoveNumber(entry.index, entry.color)}</span>
                        <span className={'move-chip-quality ' + (info ? info.tone : 'ungraded')}>{info?.icon || '·'}</span>
                        <span className="move-chip-san">{entry.san}</span>
                      </button>
                    );
                  }) : <div className="move-strip-empty">Load a PGN to see every move here.</div>}
                </div>
              </div>
            </section>

            <aside className="report-panel" aria-label="Game report details">
              <div className="report-panel-scroll">
                <section className="coach-card">
                  <div className="coach-mark"><ChessPiece color="w" type="r" /></div>
                  <div className="coach-content">
                    <div className="panel-kicker">CHESLYT COACH</div>
                    <p>{activeTab === 'next'
                      ? (suggestionUci ? 'Stockfish recommends ' + (suggestedSan || suggestionUci) + '. Follow the highlighted line or play the move to continue.' : (hasLoadedPosition ? 'The board is ready. Ask Stockfish to calculate the strongest move for the side to move.' : 'Load a PGN or FEN position to begin a move calculation.'))
                      : coachSummary}</p>
                    {reviewRunning && (
                      <div className="coach-progress">
                        <div className="coach-progress-top"><span>ENGINE REVIEW</span><b>{reviewProgress.done}/{reviewProgress.total}</b></div>
                        <div className="progress-track"><span style={{ width:(reviewProgress.total ? reviewProgress.done / reviewProgress.total * 100 : 0) + '%' }}></span></div>
                      </div>
                    )}
                    {engineError && <div className="coach-error">{engineError}</div>}
                  </div>
                </section>

                {reviewRows.length > 0 && (
                  <section className="evaluation-section">
                    <div className="panel-section-heading"><b>GAME EVALUATION</b><span>White's win probability estimate</span></div>
                    <div className="evaluation-graph-wrap">
                      <svg className="evaluation-graph" viewBox="0 0 600 150" role="img" aria-label="Evaluation graph. Select a dot to jump to that move.">
                        <line x1="12" y1="18" x2="588" y2="18" className="graph-grid-line"></line>
                        <line x1="12" y1="75" x2="588" y2="75" className="graph-grid-line center"></line>
                        <line x1="12" y1="132" x2="588" y2="132" className="graph-grid-line"></line>
                        {phaseMarkers.map((marker) => (
                          <g key={marker.index}>
                            <line x1={marker.x} y1="10" x2={marker.x} y2="136" className="graph-phase-line"></line>
                            <text x={Math.min(540, marker.x + 5)} y="12" className="graph-phase-label">{marker.phase.toUpperCase()}</text>
                          </g>
                        ))}
                        {evalGraphPoints.length > 1 && <polyline points={evalGraphPolyline} className="evaluation-graph-line"></polyline>}
                        {evalGraphPoints.map((point) => (
                          <circle
                            key={point.index}
                            cx={point.x}
                            cy={point.y}
                            r="5.5"
                            className={'evaluation-point ' + (['Inaccuracy','Mistake','Blunder'].includes(point.quality) ? (point.quality || '').toLowerCase() : 'normal') + (reviewFocusIndex === point.index ? ' selected' : '')}
                            role="button"
                            tabIndex="0"
                            aria-label={'Jump to move ' + formatMoveNumber(point.index, reviewRows[point.index]?.color) + ' ' + reviewRows[point.index]?.san}
                            onClick={() => { setReviewFocusIndex(point.index); goToPly(point.index); }}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter' || event.key === ' ') {
                                event.preventDefault();
                                setReviewFocusIndex(point.index);
                                goToPly(point.index);
                              }
                            }}
                          ></circle>
                        ))}
                      </svg>
                    </div>
                    <div className="graph-axis-labels"><span>Black advantage</span><span>Equal</span><span>White advantage</span></div>
                    <div className="phase-legend">{['Opening','Middlegame','Endgame'].map((phase) => <span key={phase} className={phaseMarkers.some((marker) => marker.phase === phase) ? 'phase-present' : 'phase-muted'}>{phase}</span>)}</div>
                  </section>
                )}

                <section className="players-card">
                  <div className="panel-section-heading"><b>PLAYERS</b><span>{reviewRows.length ? (reviewRunning ? 'Partial analysis' : 'Analysis complete') : 'Accuracy appears after review'}</span></div>
                  <div className="players-grid">
                    <div className="player-stat white-player">
                      <div className="player-name-row"><span className="player-disc white-disc"></span><span className="player-name">{whiteName}</span>{loadedGameMeta?.youColor === 'w' && <span className="you-tag">YOU</span>}</div>
                      {whiteRating && <div className="player-rating">Rating {whiteRating}</div>}
                      <div className="player-accuracy">{whiteAccuracy == null ? '—' : whiteAccuracy.toFixed(1)}</div>
                      <div className="accuracy-caption">ACCURACY</div>
                    </div>
                    <div className="player-stat black-player">
                      <div className="player-name-row"><span className="player-disc black-disc"></span><span className="player-name">{blackName}</span>{loadedGameMeta?.youColor === 'b' && <span className="you-tag">YOU</span>}</div>
                      {blackRating && <div className="player-rating">Rating {blackRating}</div>}
                      <div className="player-accuracy">{blackAccuracy == null ? '—' : blackAccuracy.toFixed(1)}</div>
                      <div className="accuracy-caption">ACCURACY</div>
                    </div>
                  </div>
                </section>

                <section className="quality-table-card">
                  <div className="panel-section-heading"><b>MOVE QUALITY</b><span>{reviewRows.length ? reviewRows.length + ' moves graded' : 'No engine grades yet'}</span></div>
                  <table className="quality-table">
                    <thead><tr><th>Classification</th><th>{whiteName}</th><th>{blackName}</th></tr></thead>
                    <tbody>
                      {[
                        ['Brilliant','Brilliant'],['Great','Excellent'],['Best','Best'],['Good','Good'],
                        ['Inaccuracy','Inaccuracy'],['Mistake','Mistake'],['Blunder','Blunder'],
                      ].map(([label, key]) => (
                        <tr key={key}>
                          <td><span className={'table-quality-icon ' + (QUALITY[key]?.tone || '')}>{QUALITY[key]?.icon || '·'}</span>{label}</td>
                          <td>{reviewRows.length ? countQuality('w', key) : '—'}</td>
                          <td>{reviewRows.length ? countQuality('b', key) : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </section>

                {focusedReviewRow && (
                  <section className="move-insight-card">
                    <div className="move-insight-heading">
                      <span className={'quality-icon ' + (QUALITY[focusedReviewRow.quality]?.tone || '')}>{QUALITY[focusedReviewRow.quality]?.icon || '·'}</span>
                      <div><span>SELECTED MOVE</span><b>{formatMoveNumber(focusedReviewRow.index, focusedReviewRow.color)} {focusedReviewRow.san} · {displayQuality(focusedReviewRow.quality)}</b></div>
                    </div>
                    <div className="move-insight-lines">
                      <div><small>PLAYED</small><b>{focusedReviewRow.san}</b></div>
                      <div><small>BEST LINE</small><b>{focusedReviewRow.bestSan}</b></div>
                    </div>
                    {focusedReviewRow.candidateLines?.length > 0 && (
                      <div className="candidate-lines">
                        {focusedReviewRow.candidateLines.slice(0, 3).map((line, index) => (
                          <div className="candidate-line" key={index}>
                            <span>{index + 1}</span>
                            <b>{uciToSanLine(focusedReviewRow.fenBefore, line.pv || []).slice(0, 8).join(' ') || 'Line unavailable'}</b>
                            <strong>{formatEngineScore(line.score, focusedReviewRow.color)}</strong>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                )}

                {activeTab === 'next' && (
                  <section className="next-analysis-card">
                    <div className="panel-section-heading"><b>NEXT MOVE FINDER</b><span>{currentTurn === 'w' ? 'White to move' : 'Black to move'}</span></div>
                    <div className="next-depth-control">
                      <label htmlFor="next-depth">Engine depth</label>
                      <select id="next-depth" value={depth} onChange={(event) => setDepth(Number(event.target.value))} disabled={engineState === 'loading' || engineState === 'thinking'}>
                        <option value="10">10 · Faster</option>
                        <option value="12">12 · Balanced</option>
                        <option value="14">14 · Deeper</option>
                      </select>
                    </div>
                    <button className="primary-button calculate-button" onClick={runNextMove} disabled={!hasLoadedPosition || game.isGameOver() || engineState === 'loading' || engineState === 'thinking'}>
                      {engineState === 'loading' || engineState === 'thinking' ? 'Calculating…' : 'Calculate next best move'}
                    </button>
                    {engineState === 'thinking' && <button className="stop-button full-width" onClick={stopAnalysis}>Stop calculation</button>}
                    {engineState === 'error' && <button className="outline-button full-width" onClick={retryEngine}>Retry Stockfish</button>}
                    {suggestionUci && (
                      <div className="next-result">
                        <div className="next-result-kicker">STOCKFISH RECOMMENDATION</div>
                        <div className="next-result-san">{suggestedSan || 'Best move'}</div>
                        <div className="next-result-coordinate">{suggestionUci.slice(0, 2)} → {suggestionUci.slice(2, 4)}{suggestionUci[4] ? ' = ' + suggestionUci[4].toUpperCase() : ''}</div>
                        {currentSuggestion?.lines?.slice(0, 3).map((line, index) => (
                          <div className="next-candidate" key={index}><span>{index + 1}</span><b>{uciToSanLine(currentFen, line.pv || []).slice(0, 7).join(' ')}</b><strong>{formatEngineScore(line.score, currentTurn)}</strong></div>
                        ))}
                        <button className="primary-button play-move-button" onClick={playSuggestedMove}>Play this move</button>
                      </div>
                    )}
                  </section>
                )}

                {!hasLoadedPosition && (
                  <div className="report-empty-state">
                    <div className="empty-state-mark">♞</div>
                    <b>Your report starts with a game.</b>
                    <p>Import a Chess.com or Lichess username, or upload a PGN to get real engine analysis.</p>
                    <button className="outline-button" onClick={() => openImport('review')}>Import a game</button>
                  </div>
                )}
                {hasLoadedPosition && !reviewRows.length && activeTab === 'review' && (
                  <div className="report-empty-state compact">
                    <b>Analysis has not started.</b>
                    <p>No accuracy or move grades are shown until Stockfish has evaluated the positions.</p>
                  </div>
                )}
              </div>

              <div className="report-actions">
                <button
                  className="primary-button report-start-button"
                  onClick={reviewRunning ? stopAnalysis : runGameAnalysis}
                  disabled={!hasLoadedPosition || !moveHistory.length || (engineState === 'loading' && !reviewRunning && activeTab === 'next')}
                >
                  {reviewRunning ? 'Stop review' : reviewRows.length ? 'Restart review' : 'Start review'}
                </button>
                <button className="report-action-link" onClick={() => { if (reviewRunning || engineState === 'thinking') stopCurrentTask(); setActiveTab('review'); goToPly(0); setPageTab('report'); setNotice('Reviewing without engine. Use the move timeline or arrow keys to navigate.'); }}>
                  Review without engine first
                </button>
                {blunderCount > 0 && nextBlunder && (
                  <button className="report-action-link blunder-link" onClick={() => { setActiveTab('review'); setReviewFocusIndex(nextBlunder.index); goToPly(nextBlunder.index); }}>
                    Practise your blunders <span>→</span>
                  </button>
                )}
              </div>
            </aside>
          </div>
        </main>
      )}

      {promotionRequest && (
        <div className="promotion-backdrop" role="presentation" onClick={() => setPromotionRequest(null)}>
          <div className="promotion-dialog" role="dialog" aria-modal="true" aria-label="Choose promotion piece" onClick={(event) => event.stopPropagation()}>
            <b>Promote pawn to</b>
            <div className="promotion-options">
              {['q','r','b','n'].map((piece) => <button key={piece} onClick={() => choosePromotion(piece)} aria-label={'Promote to ' + piece}>
                <ChessPiece color={promotionRequest.color} type={piece} />
                <small>{({ q:'Queen', r:'Rook', b:'Bishop', n:'Knight' })[piece]}</small>
              </button>)}
            </div>
            <button className="promotion-cancel" onClick={() => setPromotionRequest(null)}>Cancel</button>
          </div>
        </div>
      )}
      <footer className="site-footer">
        <a className="brand footer-brand" href="#top"><span className="brand-symbol"><ChessPiece color="w" type="n" /></span><span className="brand-word">cheslyt<span className="brand-period">.</span></span></a>
        <span>Independent chess analysis · Stockfish 19</span>
        <a href="/stockfish/Copying.txt" target="_blank" rel="noreferrer">GPL-3.0 licence</a>
        <a href="https://github.com/nmrugg/stockfish.js/tree/v19.0.2" target="_blank" rel="noreferrer">Engine source</a>
      </footer>
    </div>
  );

}

createRoot(document.getElementById('root')).render(<App />);
