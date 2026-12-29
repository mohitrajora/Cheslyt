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
    <section className="board-card">
      <div className="board-card-head">
        <div>
          <div className="eyebrow">CURRENT POSITION</div>
          <h2>Chessboard</h2>
        </div>
        <div className="turn-indicator">
          <span className={'turn-disc ' + (currentTurn === 'w' ? 'white' : 'black')}></span>
          <span>{currentTurn === 'w' ? 'White to move' : 'Black to move'}</span>
        </div>
      </div>
      <div className="board-wrap">
        <div className="chessboard" role="group" aria-label="Interactive chessboard">
          {board.map((cell, index) => {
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
                <path d="M0,0 L9,5 L0,10 Z" fill="#d59d35"></path>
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
      <div className="board-tools">
        <div className="move-stepper">
          <button type="button" onClick={() => goToPly(0)} disabled={ply === 0} aria-label="First position">⇤</button>
          <button type="button" onClick={() => goToPly(ply - 1)} disabled={ply === 0} aria-label="Previous move">‹</button>
          <span>{ply} / {moveHistory.length}</span>
          <button type="button" onClick={() => goToPly(ply + 1)} disabled={ply === moveHistory.length} aria-label="Next move">›</button>
          <button type="button" onClick={() => goToPly(moveHistory.length)} disabled={ply === moveHistory.length} aria-label="Final position">⇥</button>
        </div>
        <div className="board-actions">
          <button type="button" className="subtle-button" onClick={() => setOrientation((value) => value === 'w' ? 'b' : 'w')}>⇅ Flip</button>
          <button type="button" className="subtle-button" onClick={resetGame}>↺ Reset</button>
        </div>
      </div>
      <div className="board-meta">
        <span>{loadedName}</span>
        <span>{game.isCheckmate() ? 'Checkmate' : game.isStalemate() ? 'Stalemate' : game.isCheck() ? 'Check' : currentTurn === 'w' ? 'White to move' : 'Black to move'}</span>
      </div>
      {movePairs.length > 0 && (
        <div className="notation-block">
          <div className="notation-heading"><span>MOVE LIST</span><span>Tap a move to jump to its position</span></div>
          <div className="notation-grid">
            {movePairs.map((pair) => (
              <React.Fragment key={pair.number}>
                <span className="move-number">{pair.number}.</span>
                <button className={ply === pair.number * 2 - 1 ? 'move-current' : ''} onClick={() => goToPly(pair.number * 2 - 1)}>{pair.white}</button>
                {pair.black
                  ? <button className={ply === pair.number * 2 ? 'move-current' : ''} onClick={() => goToPly(pair.number * 2)}>{pair.black}</button>
                  : <span></span>}
              </React.Fragment>
            ))}
          </div>
        </div>
      )}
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
                <button className={platform === 'lichess' ? 'platform-choice chosen' : 'platform-choice'} onClick={() => setPlatform('lichess')}>
                  <span className="platform-mark lichess-mark">L</span><span><b>Lichess</b><small>Public player profile</small></span>
                </button>
                <div className="platform-hint">Other chess sites? Import their PGN file below.</div>
              </div>
              <div className="account-import-row">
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
                {importMessage && <div className="import-message" role="status">{importMessage}</div>}
              </div>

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
              <div
                className="pgn-dropzone"
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => handlePgnDrop(event, 'review')}
              >
                <div className="drop-icon">⇧</div>
                <div className="drop-content"><b>Drop a PGN file here</b><span>or paste your game notation in the box below</span></div>
                <button className="subtle-button" onClick={() => reviewFileRef.current?.click()}>Browse PGN</button>
                <input ref={reviewFileRef} type="file" accept=".pgn,.txt,text/plain,application/x-chess-pgn" hidden onChange={(event) => onPgnFile(event, 'review')} />
              </div>
              <textarea
                className="pgn-textarea"
                value={reviewPgnText}
                onChange={(event) => setReviewPgnText(event.target.value)}
                placeholder={'[Event "Casual Game"]\n[White "Player 1"]\n[Black "Player 2"]\n\n1. e4 e5 2. Nf3 Nc6 ...'}
                rows={4}
              ></textarea>
              <div className="pgn-actions">
                <span>PGN works with Chess.com, Lichess and other chess platforms.</span>
                <button className="outline-button" onClick={() => loadPgnText(reviewPgnText, 'review')}>Load PGN</button>
              </div>
            </section>

            {moveHistory.length > 0 && (
              <section className="analysis-layout">
                <div className="analysis-main">
                  {renderBoard(false)}
                  <section className="review-card">
                    <div className="section-heading">
                      <div><div className="eyebrow">STEP 02 · ENGINE REVIEW</div><h2>Move-by-move analysis</h2></div>
                      <span className="progress-label">{reviewProgress.done}/{reviewProgress.total || moveHistory.length} moves</span>
                    </div>
                    <div className="review-toolbar">
                      <div className="depth-picker">
                        <label htmlFor="review-depth">Engine depth</label>
                        <select id="review-depth" value={depth} onChange={(event) => setDepth(Number(event.target.value))} disabled={reviewRunning}>
                          <option value="10">10 · Faster</option>
                          <option value="12">12 · Balanced</option>
                          <option value="14">14 · Deeper</option>
                        </select>
                      </div>
                      {reviewRunning
                        ? <button className="stop-button" onClick={stopAnalysis}>Stop analysis</button>
                        : <button className="primary-button" onClick={runGameAnalysis}>✦ Analyze all moves</button>}
                    </div>
                    {reviewRunning && (
                      <div className="review-progress">
                        <div className="progress-track"><span style={{ width:(reviewProgress.total ? (reviewProgress.done / reviewProgress.total) * 100 : 0) + '%' }}></span></div>
                        <span>Evaluating move {Math.min(reviewProgress.done + 1, reviewProgress.total)} of {reviewProgress.total}. You can stop at any time.</span>
                      </div>
                    )}
                    {reviewRows.length > 0 ? (
                      <>
                        <div className="accuracy-strip">
                          <div className="accuracy-player">
                            <span className="player-token white-token"></span>
                            <span><small>WHITE ACCURACY</small><b>{whiteAccuracy == null ? '—' : whiteAccuracy + '%'}</b></span>
                          </div>
                          <div className="accuracy-player">
                            <span className="player-token black-token"></span>
                            <span><small>BLACK ACCURACY</small><b>{blackAccuracy == null ? '—' : blackAccuracy + '%'}</b></span>
                          </div>
                          <div className="accuracy-player error-summary">
                            <span><small>ERRORS FOUND</small><b>{errorCount}</b></span>
                          </div>
                        </div>
                        <section className="eval-graph-card" aria-label="Game evaluation graph">
                          <div className="eval-graph-heading"><b>Game evaluation</b><span>Estimated White win probability by move</span></div>
                          <svg className="eval-graph" viewBox="0 0 600 140" role="img" aria-label="Evaluation graph from White disadvantage to White advantage">
                            <line x1="12" y1="16" x2="588" y2="16" className="eval-grid-line" />
                            <line x1="12" y1="70" x2="588" y2="70" className="eval-grid-line middle" />
                            <line x1="12" y1="124" x2="588" y2="124" className="eval-grid-line" />
                            {evalGraphPoints.length > 1 && <polyline points={evalGraphPolyline} className="eval-graph-line" />}
                            {evalGraphPoints.map((point, index) => <circle key={index} cx={point.x} cy={point.y} r="3.5" className="eval-graph-point" />)}
                          </svg>
                          <div className="eval-graph-axis"><span>Black advantage</span><span>Equal</span><span>White advantage</span></div>
                        </section>
                        <div className="quality-legend">
                          {Object.entries(QUALITY).map(([label, info]) => <span key={label} className={'quality-legend-item ' + info.tone}><i>{info.icon}</i>{label}</span>)}
                        </div>
                        <div className="review-move-list">
                          {reviewRows.map((row) => {
                            const info = QUALITY[row.quality] || QUALITY.Good;
                            return (
                              <button key={row.index} className={reviewFocusIndex === row.index ? 'review-move active' : 'review-move'} onClick={() => { setReviewFocusIndex(row.index); goToPly(row.index); }}>
                                <span className="review-move-number">{Math.floor(row.index / 2) + 1}{row.color === 'w' ? '.' : '…'}</span>
                                <span className={'quality-icon ' + info.tone}>{info.icon}</span>
                                <span className="review-move-san">{row.san}</span>
                                <span className="review-move-quality">{row.quality}</span>
                                <span className="review-move-loss">{row.loss == null ? Math.round(row.lossProbability * 100) + '% WP' : row.loss + ' cp'}</span>
                              </button>
                            );
                          })}
                        </div>
                        <p className="review-footnote">Accuracy and move labels are Cheslyt estimates from Stockfish at the selected depth. They may differ from Chess.com or Lichess ratings.</p>
                      </>
                    ) : (
                      <div className="review-empty">
                        <span className="empty-symbol">⌁</span>
                        <b>{reviewRunning ? 'Review in progress' : 'Your move report will appear here'}</b>
                        <p>Stockfish checks each move, compares it with the strongest continuation and estimates the evaluation loss.</p>
                      </div>
                    )}
                  </section>
                </div>

                <aside className="insight-card">
                  <div className="eyebrow">GAME INSIGHTS</div>
                  <h2>{focusedReviewRow ? 'Move ' + formatMoveNumber(focusedReviewRow.index, focusedReviewRow.color) : 'Ready to review'}</h2>
                  {focusedReviewRow ? (
                    <>
                      <div className="next-mistake-control">
                        <span>{nextMistake ? 'Next issue in the game' : 'No further mistakes found'}</span>
                        <button
                          className="next-mistake-button"
                          disabled={!nextMistake}
                          onClick={() => {
                            setReviewFocusIndex(nextMistake.index);
                            goToPly(nextMistake.index);
                          }}
                        >
                          {nextMistake ? 'Next mistake · ' + formatMoveNumber(nextMistake.index, nextMistake.color) + ' ' + nextMistake.san : 'You’re up to date'}
                          {nextMistake && <span>→</span>}
                        </button>
                      </div>
                      <div className="eval-widget">
                        <div className="eval-widget-heading"><span>POSITION EVALUATION</span><b>{focusedEvaluation}</b></div>
                        <div className="eval-bar" role="img" aria-label={'White win probability ' + Math.round(focusedWhiteWinPercent) + ' percent'}>
                          <span className="eval-bar-white" style={{ width:focusedWhiteWinPercent + '%' }}></span>
                        </div>
                        <div className="eval-bar-labels"><span>Black</span><span>White</span></div>
                      </div>
                      <div className={'focus-quality ' + (QUALITY[focusedReviewRow.quality]?.tone || 'good')}>
                        <span>{QUALITY[focusedReviewRow.quality]?.icon || '●'}</span>
                        <div><b>{focusedReviewRow.quality}</b><small>{QUALITY[focusedReviewRow.quality]?.note}</small></div>
                      </div>
                      <div className="focus-move-pair">
                        <div><small>PLAYED MOVE</small><strong>{focusedReviewRow.san}</strong></div>
                        <div><small>BEST CONTINUATION</small><strong>{focusedReviewRow.bestSan}</strong></div>
                      </div>
                      <div className="loss-panel"><span>Estimated move loss</span><b>{focusedReviewRow.loss == null ? Math.round(focusedReviewRow.lossProbability * 100) + '%' : focusedReviewRow.loss + ' cp'} <small>{focusedReviewRow.loss == null ? 'win probability' : 'centipawns'}</small></b></div>
                      <button className="outline-button full-width" onClick={() => goToPly(focusedReviewRow.index)}>View position before this move</button>
                      {focusedReviewRow.candidateLines?.length > 0 && (
                        <div className="top-lines">
                          <div className="top-lines-heading"><b>Top 3 engine lines</b><span>Depth {focusedReviewRow.depth}</span></div>
                          {focusedReviewRow.candidateLines.slice(0, 3).map((line, index) => (
                            <div className="top-line" key={index}>
                              <span className="top-line-rank">{index + 1}</span>
                              <span className="top-line-moves">{uciToSanLine(focusedReviewRow.fenBefore, line.pv || []).slice(0, 8).join(' ') || 'Line unavailable'}</span>
                              <b className="top-line-score">{formatEngineScore(line.score, focusedReviewRow.color)}</b>
                            </div>
                          ))}
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="insight-empty">
                      <span className="insight-graphic">♟</span>
                      <b>See what shaped the game</b>
                      <p>Run the analysis to reveal each move’s grade, the stronger alternative and the moments where the evaluation changed.</p>
                    </div>
                  )}
                  <div className="insight-footer">
                    <span className={'engine-light ' + engineState}></span>
                    <div><b>{engineLabel}</b><small>{engineError || notice}</small></div>
                  </div>
                </aside>
              </section>
            )}
          </>
        ) : (
          <section className="next-workflow">
            <div className="next-import-card">
              <div className="section-heading">
                <div><div className="eyebrow">STEP 01 · LOAD A POSITION</div><h2>Bring in a PGN</h2></div>
                <span className="privacy-note"><span>●</span> No login required</span>
              </div>
              <div className="pgn-dropzone next-dropzone" onDragOver={(event) => event.preventDefault()} onDrop={(event) => handlePgnDrop(event, 'next')}>
                <div className="drop-icon">⇧</div>
                <div className="drop-content"><b>Drop your PGN file here</b><span>or paste the game notation below</span></div>
                <button className="subtle-button" onClick={() => nextFileRef.current?.click()}>Browse PGN</button>
                <input ref={nextFileRef} type="file" accept=".pgn,.txt,text/plain,application/x-chess-pgn" hidden onChange={(event) => onPgnFile(event, 'next')} />
              </div>
              <textarea className="pgn-textarea" value={nextPgnText} onChange={(event) => setNextPgnText(event.target.value)} placeholder={'[Event "Your game"]\n[White "White"]\n[Black "Black"]\n\n1. e4 e5 2. Nf3 Nc6 ...'} rows={4}></textarea>
              <div className="pgn-actions"><span>Load a game to choose any move position from its notation.</span><button className="outline-button" onClick={() => loadPgnText(nextPgnText, 'next')}>Load PGN</button></div>
              <div className="fen-import-row">
                <label htmlFor="fen-input">Or load a single FEN position</label>
                <div><input id="fen-input" value={fenInput} onChange={(event) => setFenInput(event.target.value)} placeholder="Paste a FEN string…" /><button className="outline-button" onClick={loadFenPosition} disabled={!fenInput.trim()}>Load FEN</button></div>
              </div>
            </div>

            {hasLoadedPosition ? (
              <div className="next-layout">
                <div className="next-board-column">
                  {renderBoard(true)}
                  <div className="turn-callout">
                    <span className="turn-disc large"></span>
                    <div><small>TO MOVE NOW</small><b>{currentTurn === 'w' ? 'White to move' : 'Black to move'}</b><p>Choose a different position from the move list if you want to calculate another turn.</p></div>
                  </div>
                </div>
                <aside className="next-engine-card">
                  <div className="eyebrow">STEP 02 · FIND THE STRONGEST MOVE</div>
                  <h2>Calculate next best move</h2>
                  <div className="next-depth-setting">
                    <label htmlFor="next-depth">Engine depth</label>
                    <select id="next-depth" value={depth} onChange={(event) => setDepth(Number(event.target.value))} disabled={engineState === 'loading' || engineState === 'thinking'}>
                      <option value="10">10 · Faster</option>
                      <option value="12">12 · Balanced</option>
                      <option value="14">14 · Deeper</option>
                    </select>
                  </div>
                  <p>Stockfish will examine the current position and draw an arrow from the piece’s starting square to the recommended destination.</p>
                  <button className="primary-button calculate-button" onClick={runNextMove} disabled={game.isGameOver() || engineState === 'loading' || engineState === 'thinking'}>
                    {engineState === 'loading' || engineState === 'thinking' ? 'Calculating…' : '✦ Calculate next best move'}
                  </button>
                  {engineState === 'thinking' && <button className="stop-button" onClick={stopAnalysis}>Stop calculation</button>}
                  {engineState === 'error' && <button className="outline-button full-width" onClick={retryEngine}>Retry Stockfish</button>}
                  {suggestionUci ? (
                    <div className="next-result">
                      <div className="next-result-kicker"><span className="result-pulse"></span> STOCKFISH RECOMMENDATION</div>
                      <div className="next-result-san">{suggestedSan || 'Best move'}</div>
                      <div className="next-result-coordinate">{suggestionUci.slice(0, 2)} → {suggestionUci.slice(2, 4)}{suggestionUci[4] ? ' = ' + suggestionUci[4].toUpperCase() : ''}</div>
                      <p>Follow the highlighted arrow on the board, or play this move directly.</p>
                      <button className="primary-button play-move-button" onClick={playSuggestedMove}>Play this move <span>→</span></button>
                    </div>
                  ) : (
                    <div className="next-empty">
                      <span className="empty-symbol">↗</span>
                      <b>Your best move will appear here</b>
                      <p>Load a PGN, navigate to a position and calculate the next move.</p>
                    </div>
                  )}
                  <div className="engine-depth-note"><span className={'engine-light ' + engineState}></span><span>{engineError || notice}</span></div>
                </aside>
              </div>
            ) : (
              <div className="next-welcome">
                <span className="next-welcome-icon">♞</span>
                <div><b>Your chessboard will appear here</b><p>After loading a PGN, Cheslyt shows the position, the side to move and the Stockfish move finder.</p></div>
              </div>
            )}
          </section>
        )}
      </main>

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
        <a className="brand footer-brand" href="#top"><span className="brand-symbol">♞</span><span>cheslyt</span></a>
        <span>Independent chess analysis workspace · Stockfish 19</span>
        <a href="/stockfish/Copying.txt" target="_blank" rel="noreferrer">GPL-3.0 licence</a>
        <a href="https://github.com/nmrugg/stockfish.js/tree/v19.0.2" target="_blank" rel="noreferrer">Engine source</a>
        <span>Not affiliated with Chess.com or Lichess.</span>
      </footer>
    </div>
  );
}

createRoot(document.getElementById('root')).render(<App />);
