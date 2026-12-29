import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Chess } from 'chess.js';
import { StockfishEngine } from './engine.js';
import { START_FEN, boardMatrixToFen, classifyMove, makeGameFromHistory, parsePgn, scoreToWhiteCp, uciMoveToLabel, uciToSanLine } from './chess-utils.js';
import './style.css';

const GLYPHS = {wk:'♔',wq:'♕',wr:'♖',wb:'♗',wn:'♘',wp:'♙',bk:'♚',bq:'♛',br:'♜',bb:'♝',bn:'♞',bp:'♟'};
const FILES = 'abcdefgh';
const DEPTHS = [10,12,14,16,18];

function formatEval(score,turn) {
  if (!score) return '—';
  if (score.type === 'mate') {
    const value = turn === 'w' ? score.value : -score.value;
    return value > 0 ? 'M'+Math.abs(value) : '−M'+Math.abs(value);
  }
  const cp = scoreToWhiteCp(score,turn);
  return (cp>0?'+':'')+(cp/100).toFixed(2);
}
function evalWidth(score,turn) {
  if (!score) return 50;
  const cp = scoreToWhiteCp(score,turn);
  if (Math.abs(cp)>=9000) return cp>0?96:4;
  return Math.max(4,Math.min(96,50+46*(2/(1+Math.exp(-cp/230))-1)));
}
function downloadText(filename,content,type) {
  const blob = new Blob([content],{type:type||'text/plain'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href=url; a.download=filename; document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
}

function App() {
  const engineRef = useRef(null);
  if (!engineRef.current) engineRef.current = new StockfishEngine();
  const engine = engineRef.current;
  const fileInputRef = useRef(null);
  const cancelReviewRef = useRef(false);
  const [startFen,setStartFen] = useState(START_FEN);
  const [moveHistory,setMoveHistory] = useState([]);
  const [ply,setPly] = useState(0);
  const [orientation,setOrientation] = useState('w');
  const [selected,setSelected] = useState(null);
  const [targets,setTargets] = useState([]);
  const [fenInput,setFenInput] = useState('');
  const [pgnInput,setPgnInput] = useState('');
  const [notice,setNotice] = useState('Choose a mode to get started.');
  const [mode,setMode] = useState('guess');
  const [guessResult,setGuessResult] = useState(null);
  const [engineState,setEngineState] = useState('idle');
  const [engineError,setEngineError] = useState('');
  const [lines,setLines] = useState([]);
  const [depth,setDepth] = useState(15);
  const [reviewRows,setReviewRows] = useState([]);
  const [reviewProgress,setReviewProgress] = useState({done:0,total:0});
  const [reviewRunning,setReviewRunning] = useState(false);
  const [lastImportName,setLastImportName] = useState('Starting position');
  const [isEditing,setIsEditing] = useState(false);
  const [editMatrix,setEditMatrix] = useState(null);
  const [editorPiece,setEditorPiece] = useState('wp');
  const [editorTurn,setEditorTurn] = useState('w');

  const game = useMemo(() => makeGameFromHistory(startFen,moveHistory,ply),[startFen,moveHistory,ply]);
  const currentFen = game.fen();
  const currentTurn = game.turn();
  const currentEval = lines[0] ? lines[0].score : null;
  const suggestionUci = guessResult && /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(guessResult.bestmove || '') ? guessResult.bestmove : null;
  const suggestedSan = suggestionUci ? uciToSanLine(currentFen,[suggestionUci])[0] : null;
  const squareCenter = (square) => {
    const file = FILES.indexOf(square[0]);
    const rank = Number(square[1]) - 1;
    const column = orientation === 'w' ? file : 7-file;
    const row = orientation === 'w' ? 7-rank : rank;
    return {x:column*100+50,y:row*100+50};
  };
  const arrowStart = suggestionUci ? squareCenter(suggestionUci.slice(0,2)) : null;
  const arrowEnd = suggestionUci ? squareCenter(suggestionUci.slice(2,4)) : null;

  useEffect(() => () => engine.terminate(),[engine]);
  useEffect(() => { setLines([]); setGuessResult(null); },[currentFen]);

  const board = useMemo(() => {
    const result = [];
    for (let row=0;row<8;row++) {
      const rank = orientation==='w' ? 7-row : row;
      const cells = [];
      for (let col=0;col<8;col++) {
        const file = orientation==='w' ? col : 7-col;
        const square = FILES[file]+(rank+1);
        const token = isEditing && editMatrix ? editMatrix[7-rank][file] : null;
        const piece = isEditing ? (token ? {color:token[0],type:token[1]} : null) : game.get(square);
        cells.push({square,piece,light:(rank+file)%2===1});
      }
      result.push(cells);
    }
    return result;
  },[game,orientation,isEditing,editMatrix]);

  const clearSelection = () => {setSelected(null);setTargets([]);};
  const switchMode = (nextMode) => {
    if (nextMode===mode) return;
    if (reviewRunning) cancelReviewRef.current=true;
    engine.stop();
    setEngineState((state)=>state==='loading'||state==='thinking'?'ready':state);
    setReviewRunning(false);
    if (nextMode==='guess') { setGuessResult(null); setLines([]); }
    if (nextMode==='analyse') { setGuessResult(null); setLines([]); }
    if (nextMode==='review') { setGuessResult(null); setLines([]); }
    setMode(nextMode);
  };
  const movePiece = (from,to,promotion='q') => {
    if (isEditing || engineState==='loading' || !from || !to || game.isGameOver()) return false;
    engine.stop();
    if (engineState==='thinking') setEngineState('ready');
    const next = new Chess(currentFen);
    try {
      const move = next.move({from,to,promotion});
      if (!move) return false;
      const updated = moveHistory.slice(0,ply).concat(move.san);
      setMoveHistory(updated); setPly(updated.length); setNotice(move.san+' played. Find the next move or analyse the new position.'); clearSelection();
      return true;
    } catch {return false;}
  };
  const handleSquare = (square) => {
    if (isEditing) {
      const file=FILES.indexOf(square[0]); const row=8-Number(square[1]);
      setEditMatrix((matrix)=>matrix.map((rank,index)=>rank.map((piece,fileIndex)=>index===row&&fileIndex===file?editorPiece:piece)));
      return;
    }
    if (selected && movePiece(selected,square)) return;
    const piece=game.get(square);
    if (piece&&piece.color===currentTurn&&!game.isGameOver()) {
      setSelected(square); setTargets(game.moves({square,verbose:true}).map((move)=>move.to));
    } else clearSelection();
  };
  const goToPly = (value) => {setPly(Math.max(0,Math.min(moveHistory.length,value)));clearSelection();};

  const resetGame = () => {
    engine.stop(); setEngineState('ready'); cancelReviewRef.current=true;
    setIsEditing(false);setEditMatrix(null);setStartFen(START_FEN);setMoveHistory([]);setPly(0);
    setReviewRows([]);setReviewProgress({done:0,total:0});setLastImportName('Starting position');setMode('guess');setGuessResult(null);
    setNotice('New game started. White to move.');clearSelection();
  };
  const loadFen = () => {
    try {
      const parsed=new Chess(fenInput.trim());engine.stop();setEngineState('ready');
      setStartFen(parsed.fen());setMoveHistory([]);setPly(0);setIsEditing(false);setEditMatrix(null);
      setLastImportName('Custom FEN position');setNotice('FEN position loaded successfully.');setMode('analyse');clearSelection();
    } catch {setNotice('Invalid FEN. Check the notation and try again.');}
  };
  const loadPgnText = (pgn,name) => {
    try {
      const parsed=parsePgn(pgn);engine.stop();setEngineState('ready');
      setStartFen(parsed.startFen);setMoveHistory(parsed.moves);setPly(parsed.moves.length);
      setIsEditing(false);setEditMatrix(null);setLastImportName(parsed.headers.Event||name||'Imported PGN game');
      setNotice('Loaded '+parsed.moves.length+' half-moves from PGN.');setMode('review');setReviewRows([]);clearSelection();
    } catch {setNotice('Could not parse this PGN. Check the file or pasted game text.');}
  };
  const onPgnFile = async (event) => {
    const file=event.target.files&&event.target.files[0];if(!file)return;
    try {loadPgnText(await file.text(),file.name);} catch {setNotice('Unable to read the selected PGN file.');}
    event.target.value='';
  };

  const beginPositionEdit = () => {
    engine.stop();setEngineState('ready');
    setEditMatrix(game.board().map((rank)=>rank.map((piece)=>piece?piece.color+piece.type:null)));
    setEditorTurn(game.turn());setIsEditing(true);clearSelection();
    setNotice('Position editor: choose a piece, then click a square.');
  };
  const saveEditedPosition = () => {
    try {
      const fen=boardMatrixToFen(editMatrix,editorTurn);const parsed=new Chess(fen);
      engine.stop();setEngineState('ready');setStartFen(parsed.fen());setMoveHistory([]);setPly(0);
      setIsEditing(false);setEditMatrix(null);setLastImportName('Custom edited position');
      setNotice('Custom position saved. Analyse it when ready.');
    } catch(error) {setNotice(error.message||'Invalid position. Check the kings and try again.');}
  };
  const cancelPositionEdit = () => {setIsEditing(false);setEditMatrix(null);setNotice('Position editing cancelled.');};

  const runGuess = async () => {
    if (isEditing) {setNotice('Save or cancel the position editor before finding a move.');return;}
    if (game.isGameOver()) {setNotice('This position has no legal next move.');return;}
    setGuessResult(null);setLines([]);setEngineState('loading');setEngineError('');setNotice('Finding the strongest next move…');
    try {
      const result=await engine.analyse(currentFen,{depth:14,multiPV:1,onUpdate:()=>setEngineState('thinking')});
      if (!result.cancelled) {
        setGuessResult(result);setEngineState('ready');
        setNotice(result.bestmove && result.bestmove!=='(none)' ? 'Best move found. Follow the arrow or play the suggested move.' : 'No legal move is available.');
      }
    } catch(error) {
      setEngineError(error.message||'Stockfish worker failed.');setNotice('The engine could not start. Check the Stockfish browser files.');setEngineState('error');
    }
  };
  const playSuggestedMove = () => {
    if (!suggestionUci) return;
    const played=movePiece(suggestionUci.slice(0,2),suggestionUci.slice(2,4),suggestionUci[4]||'q');
    if (played) setNotice('Played '+(suggestedSan||'the suggested move')+'. Your turn to continue.');
  };

  const runAnalysis = async () => {
    if (isEditing) {setNotice('Save or cancel the position editor before analysing.');return;}
    setGuessResult(null);setLines([]);setEngineState('loading');setEngineError('');setNotice('Analysing this position with Stockfish…');
    try {
      const result=await engine.analyse(currentFen,{depth,multiPV:3,onUpdate:(value)=>{setLines(value);setEngineState('thinking');}});
      if (!result.cancelled) {
        setLines(result.lines);
        setNotice(result.bestmove?'Analysis complete at depth '+depth+'.':'No legal moves in this position.');
        setEngineState('ready');
      }
    } catch(error) {
      setEngineError(error.message||'Stockfish worker failed.');setNotice('The engine could not start. Check the Stockfish files copied during install.');setEngineState('error');
    }
  };
  const stopAnalysis = () => {engine.stop();setEngineState('ready');setNotice('Analysis stopped.');};

  const startReview = async () => {
    if (!moveHistory.length) {setNotice('Play or import a game before starting a review.');return;}
    cancelReviewRef.current=false;setReviewRunning(true);setReviewRows([]);setReviewProgress({done:0,total:moveHistory.length});setMode('review');
    setNotice('Reviewing each move with Stockfish…');
    const rows=[];
    try {
      for (let index=0;index<moveHistory.length;index++) {
        if (cancelReviewRef.current) break;
        const position=makeGameFromHistory(startFen,moveHistory,index);const mover=position.turn();
        const before=await engine.analyse(position.fen(),{depth:10,multiPV:1});
        if (cancelReviewRef.current||before.cancelled) break;
        const best=before.bestmove;const played=position.move(moveHistory[index]);
        const playedUci=played?played.from+played.to+(played.promotion||''):'';
        const after=await engine.analyse(position.fen(),{depth:10,multiPV:1});
        if (cancelReviewRef.current||after.cancelled) break;
        const beforeScore=scoreToWhiteCp(before.lines[0]&&before.lines[0].score,mover);
        const afterScore=scoreToWhiteCp(after.lines[0]&&after.lines[0].score,position.turn());
        const loss=beforeScore==null||afterScore==null?0:Math.max(0,mover==='w'?beforeScore-afterScore:afterScore-beforeScore);
        rows.push({index,san:moveHistory[index],color:mover,best:uciMoveToLabel(best),played:uciMoveToLabel(playedUci),loss:Math.round(loss),quality:classifyMove(loss,playedUci,best)});
        setReviewRows(rows.slice());setReviewProgress({done:index+1,total:moveHistory.length});
      }
      setNotice(!cancelReviewRef.current&&rows.length===moveHistory.length?'Game review complete. Grades are approximate centipawn-loss estimates.':'Review stopped. Completed move grades are retained.');
    } catch(error) {setEngineError(error.message||'Game review failed.');setNotice('Review stopped because the engine returned an error.');}
    finally {setReviewRunning(false);setEngineState('ready');}
  };
  const cancelReview = () => {cancelReviewRef.current=true;engine.stop();};
  const copyFen = async () => {
    try {await navigator.clipboard.writeText(currentFen);setNotice('Current FEN copied to clipboard.');}
    catch {setFenInput(currentFen);setNotice('FEN placed in the import field. Select and copy it.');}
  };
  const exportPgn = () => {
    const exportGame=makeGameFromHistory(startFen,moveHistory,moveHistory.length);
    if (startFen!==START_FEN) { exportGame.setHeader('SetUp','1'); exportGame.setHeader('FEN',startFen); }
    downloadText('cheslyt-game.pgn',exportGame.pgn({maxWidth:80}),'application/x-chess-pgn');setNotice('PGN downloaded.');
  };

  const pairs=[];for(let i=0;i<moveHistory.length;i+=2)pairs.push({number:Math.floor(i/2)+1,white:moveHistory[i],black:moveHistory[i+1]});
  const averageLoss=reviewRows.length?Math.round(reviewRows.reduce((sum,row)=>sum+row.loss,0)/reviewRows.length):null;
  const accuracy=averageLoss==null?null:Math.max(0,Math.min(100,Math.round(100*Math.exp(-averageLoss/190))));
  const engineLabel={idle:'Engine ready to load',loading:'Starting Stockfish',thinking:'Analysing position',ready:'Stockfish ready',error:'Engine unavailable'}[engineState];

  return <div className="app-shell">
    <header className="topbar"><a className="brand" href="#top"><span className="brand-mark">♞</span><span>cheslyt</span></a>
      <nav aria-label="Main navigation"><a className="active" href="#analysis">Analysis</a><a href="#review">Game review</a><a href="#tools">Tools</a></nav>
      <div className="top-actions"><span className={'engine-pill '+engineState}><i/>{engineLabel}</span><button className="ghost small" onClick={()=>setOrientation((value)=>value==='w'?'b':'w')}>⇅ Flip board</button></div>
    </header>
    <main id="top">
      <section className="intro"><div><div className="eyebrow">YOUR CHESS WORKSPACE</div><h1>Think deeper.<br/><em>Play better.</em></h1><p>Study positions, find stronger moves and understand your games.</p></div>
        <div className="intro-note"><span className="note-icon">✦</span><div><b>Clarity over clutter</b><small>Focused tools for thoughtful analysis.</small></div></div></section>
      <section className="mode-switcher" id="review" aria-label="Choose a chess mode">
        <button className={mode==='guess'?'mode-option active':'mode-option'} onClick={()=>switchMode('guess')}>
          <span className="mode-icon">↗</span><span className="mode-copy"><b>Guess the next move</b><small>Reveal one strong move and play it on the board.</small></span><span className="mode-index">01</span>
        </button>
        <button className={mode==='analyse'?'mode-option active':'mode-option'} onClick={()=>switchMode('analyse')}>
          <span className="mode-icon">⌕</span><span className="mode-copy"><b>Analyse position</b><small>See evaluation, best lines and alternatives.</small></span><span className="mode-index">02</span>
        </button>
        <button className={mode==='review'?'mode-option active':'mode-option'} onClick={()=>switchMode('review')}>
          <span className="mode-icon">▤</span><span className="mode-copy"><b>Game review</b><small>Review the moves from your complete game.</small></span><span className="mode-index">03</span>
        </button>
      </section>
      <section className="workspace" id="analysis">
        <div className="board-panel">
          <div className="board-head"><div><span className="eyebrow">LIVE POSITION</span><h2>Analysis board</h2></div><span className="turn"><span className={'turn-dot '+(currentTurn==='w'?'white':'black')}/>{isEditing?'Position editor':currentTurn==='w'?'White to move':'Black to move'}</span></div>
          {isEditing&&<div className="editor-panel"><div className="editor-pieces">{['wk','wq','wr','wb','wn','wp','bk','bq','br','bb','bn','bp'].map((piece)=><button key={piece} className={editorPiece===piece?'piece-choice active':'piece-choice'} onClick={()=>setEditorPiece(piece)}>{GLYPHS[piece]}</button>)}<button className={editorPiece===null?'piece-choice active erase-choice':'piece-choice erase-choice'} onClick={()=>setEditorPiece(null)}>⌫</button></div>
            <div className="editor-actions"><label>Side to move <select value={editorTurn} onChange={(event)=>setEditorTurn(event.target.value)}><option value="w">White</option><option value="b">Black</option></select></label><button className="outline" onClick={saveEditedPosition}>Save position</button><button className="text-action" onClick={cancelPositionEdit}>Cancel</button></div></div>}
          <div className="board-wrap"><div className="chessboard" role="group" aria-label="Interactive chessboard">
            {board.flat().map((cell,index)=>{
              const bestFrom=suggestionUci&&suggestionUci.slice(0,2)===cell.square;const bestTo=suggestionUci&&suggestionUci.slice(2,4)===cell.square;
              return <button key={cell.square} type="button" aria-label={cell.square+(cell.piece?' '+(cell.piece.color==='w'?'white ':'black ')+cell.piece.type:'')}
                draggable={Boolean(!isEditing&&engineState!=='loading'&&cell.piece&&cell.piece.color===currentTurn&&!game.isGameOver())}
                onClick={()=>handleSquare(cell.square)}
                onDragStart={(event)=>{if(!isEditing&&cell.piece&&cell.piece.color===currentTurn){setSelected(cell.square);setTargets(game.moves({square:cell.square,verbose:true}).map((move)=>move.to));event.dataTransfer.setData('text/plain',cell.square);}}}
                onDragOver={(event)=>event.preventDefault()}
                onDrop={(event)=>{event.preventDefault();if(isEditing)return;const from=event.dataTransfer.getData('text/plain')||selected;if(movePiece(from,cell.square))clearSelection();}}
                className={'square '+(cell.light?'light':'dark')+(selected===cell.square?' selected':'')+(targets.includes(cell.square)?' target':'')+(bestFrom?' best-from':'')+(bestTo?' best-to':'')}>
                {index%8===0&&<span className="coord">{orientation==='w'?8-Math.floor(index/8):Math.floor(index/8)+1}</span>}
                {cell.piece&&<span className={'piece '+(cell.piece.color==='w'?'white-piece':'black-piece')}>{GLYPHS[cell.piece.color+cell.piece.type]}</span>}
                {index>=56&&<span className="filecoord">{cell.square[0]}</span>}{targets.includes(cell.square)&&!cell.piece&&<span className="legal-dot"/>}
              </button>;
            })}
          </div>
            {mode==='guess' && suggestionUci && arrowStart && arrowEnd && <svg className="move-arrow-overlay" viewBox="0 0 800 800" aria-label="Suggested move arrow">
              <defs><marker id="cheslyt-arrow-head" markerWidth="9" markerHeight="9" refX="6" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 Z" fill="#e4d36f"/></marker></defs>
              <line x1={arrowStart.x} y1={arrowStart.y} x2={arrowEnd.x} y2={arrowEnd.y} className="suggested-arrow" markerEnd="url(#cheslyt-arrow-head)" onClick={playSuggestedMove} />
              <circle cx={arrowEnd.x} cy={arrowEnd.y} r="42" className="suggested-arrow-hit" role="button" tabIndex="0" aria-label="Play suggested move" onClick={playSuggestedMove} onKeyDown={(event)=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();playSuggestedMove();}}}/>
            </svg>}
          </div>
          <div className="board-controls"><button className="ghost" onClick={()=>goToPly(ply-1)} disabled={ply===0||isEditing}>↶ Back</button><button className="ghost" onClick={()=>goToPly(ply+1)} disabled={ply>=moveHistory.length||isEditing}>Forward ↷</button><button className="ghost" onClick={()=>goToPly(0)} disabled={isEditing}>⇤ Start</button><button className="ghost" onClick={()=>goToPly(moveHistory.length)} disabled={isEditing}>End ⇥</button>
            {isEditing?<button className="outline edit-mode-button" onClick={saveEditedPosition}>Save position</button>:<button className="ghost" onClick={beginPositionEdit}>✎ Edit position</button>}
            {engineState==='thinking'&&<button className="stop-button" onClick={stopAnalysis}>Stop engine</button>}</div>
          <div className="board-foot"><span>{isEditing?'Editing custom position':game.isCheckmate()?'Checkmate':game.isStalemate()?'Stalemate':game.isCheck()?'Check':game.isDraw()?'Draw':'Standard chess'} · {currentTurn==='w'?'White':'Black'} to move</span><span>{ply}/{moveHistory.length} half-moves</span></div>
          <div className="move-navigation"><div className="move-navigation-head"><span>GAME MOVES</span><span>{lastImportName}</span></div>
            {pairs.length?<div className="move-grid">{pairs.map((pair)=><React.Fragment key={pair.number}><span className="move-number">{pair.number}.</span><button className={ply===pair.number*2-1?'move-active':''} onClick={()=>goToPly(pair.number*2-1)}>{pair.white}</button>{pair.black?<button className={ply===pair.number*2?'move-active':''} onClick={()=>goToPly(pair.number*2)}>{pair.black}</button>:<span/>}</React.Fragment>)}</div>:<p className="muted">Your moves appear here. Play on the board or import a PGN game.</p>}
          </div>
        </div>
        <aside className="side-panel mode-panel">
          {mode==='guess' && <div className="mode-content">
            <div className="panel-heading"><span className="eyebrow">MOVE FINDER · SINGLE SUGGESTION</span><span className="panel-chip">PRACTICE</span></div>
            <h3>Guess the next move</h3>
            <p className="panel-description">Cheslyt searches the current position and points to one strong continuation. The arrow is clickable — or use the play button below.</p>
            <button className="primary mode-primary" onClick={runGuess} disabled={isEditing||game.isGameOver()||engineState==='loading'||engineState==='thinking'||reviewRunning}>
              {engineState==='loading'?'Loading engine…':engineState==='thinking'?'Finding the move…':'✦ Find the best move'}
            </button>
            {engineState==='thinking' && <button className="panel-stop" onClick={stopAnalysis}>Stop search</button>}
            {guessResult && suggestionUci ? <div className="suggestion-card">
              <div className="suggestion-label"><span className="status-dot"/>ENGINE SUGGESTION</div>
              <div className="suggestion-san">{suggestedSan||'Best move'}</div>
              <div className="suggestion-coordinates">{uciMoveToLabel(suggestionUci)}{guessResult.lines?.[0]?.depth ? ' · depth '+guessResult.lines[0].depth : ''}</div>
              <p>Follow the arrow on the board. Click the arrow or play the move here.</p>
              <button className="primary play-suggested" onClick={playSuggestedMove}>Play suggested move <span>↗</span></button>
            </div> : <div className="mode-empty">
              <span className="empty-chess-icon">♞</span>
              <b>{guessResult ? 'No legal move' : 'Your move suggestion appears here'}</b>
              <p>{guessResult ? 'This position is already finished.' : 'Choose “Find the best move” to calculate a move and show its arrow.'}</p>
            </div>}
            <div className="mode-tip"><b>How it works</b><span>1. Calculate a suggestion</span><span>2. Follow the arrow</span><span>3. Click to play it immediately</span></div>
            <div className="engine-footer"><span className={'status-dot '+(engineState==='error'?'error':'')}/><div><b>{engineLabel}</b><small>{engineError||(engineState==='ready'?'Runs privately in this browser':'Stockfish 19 · single-threaded WASM')}</small></div></div>
          </div>}

          {mode==='analyse' && <div className="mode-content">
            <div className="panel-heading"><span className="eyebrow">ENGINE WORKSPACE · FULL ANALYSIS</span><span className="panel-chip">ANALYSE</span></div>
            <h3>Analyse position</h3>
            <p className="panel-description">Get a position evaluation, the engine’s top continuation and alternative lines. This does not play a move for you.</p>
            <div className="analysis-toolbar"><label htmlFor="depth">Search depth</label><select id="depth" value={depth} onChange={(event)=>setDepth(Number(event.target.value))}>{DEPTHS.map((value)=><option key={value} value={value}>Depth {value}</option>)}</select></div>
            <button className="primary mode-primary" onClick={runAnalysis} disabled={isEditing||game.isGameOver()||engineState==='loading'||engineState==='thinking'||reviewRunning}>
              {engineState==='loading'?'Loading engine…':engineState==='thinking'?'Analysing…':'✦ Analyse position'}
            </button>
            {engineState==='thinking' && <button className="panel-stop" onClick={stopAnalysis}>Stop analysis</button>}
            <div className="analysis-result">
              <div className="analysis-eval-head"><span>POSITION EVALUATION</span><strong>{formatEval(currentEval,currentTurn)}</strong></div>
              <div className="eval-meter"><div className="eval-white" style={{width:evalWidth(currentEval,currentTurn)+'%'}}/><div className="eval-black"/></div>
              {lines.length ? <div className="engine-lines">{lines.map((line)=><div className="engine-line" key={line.multipv}><div className="engine-line-head"><b>{line.multipv===1?'Best line':'Alternative '+(line.multipv-1)}</b><span>{formatEval(line.score,currentTurn)} · depth {line.depth}</span></div><p>{uciToSanLine(currentFen,line.pv).join(' ')||'Searching…'}</p></div>)}</div> : <div className="mode-empty analysis-empty"><span className="empty-chess-icon">♟</span><b>Analysis will appear here</b><p>Run Analyse position to calculate the evaluation and up to three candidate lines.</p></div>}
            </div>
            <div className="engine-footer"><span className={'status-dot '+(engineState==='error'?'error':'')}/><div><b>{engineLabel}</b><small>{engineError||(engineState==='ready'?'Runs privately in this browser':'Stockfish 19 · single-threaded WASM')}</small></div></div>
          </div>}

          {mode==='review' && <div className="mode-content">
            <div className="panel-heading"><span className="eyebrow">GAME REVIEW · MOVE BY MOVE</span><span className="panel-chip">REVIEW</span></div>
            <h3>Understand your game</h3>
            <p className="panel-description">Stockfish compares each played move with its top choice. Grades and accuracy are estimates at a limited search depth.</p>
            {reviewRows.length>0 && <div className="review-stats"><div><strong>{accuracy}%</strong><span>Estimated accuracy*</span></div><div><strong>{reviewRows.filter((row)=>row.quality==='Blunder').length}</strong><span>Blunders</span></div><div><strong>{reviewRows.length}</strong><span>Moves reviewed</span></div></div>}
            {reviewRunning && <div className="progress-track"><div style={{width:(reviewProgress.total?reviewProgress.done/reviewProgress.total*100:0)+'%'}}/></div>}
            <button className={reviewRunning?'panel-stop':'primary mode-primary'} onClick={reviewRunning?cancelReview:startReview} disabled={!moveHistory.length&&!reviewRunning}>{reviewRunning?'Stop review':'✦ Review this game ('+moveHistory.length+' plies)'}</button>
            {reviewRows.length ? <div className="review-list">{reviewRows.map((row)=><div className="review-row" key={row.index}><span>{Math.floor(row.index/2)+1}{row.color==='w'?'.':'…'}</span><b>{row.san}</b><span className={'grade grade-'+row.quality.toLowerCase()}>{row.quality}</span><small>{row.loss} cp loss · Best: {row.best}</small></div>)}</div> : <div className="mode-empty"><span className="empty-chess-icon">▤</span><b>No review yet</b><p>Play a game or import a PGN, then start the review here.</p></div>}
            <small className="review-disclaimer">*Accuracy and move grades are approximate centipawn-loss estimates.</small>
            {reviewRunning && <span className="review-progress-text">{reviewProgress.done}/{reviewProgress.total} half-moves reviewed</span>}
          </div>}
        </aside>
      </section>
      <section className="tools" id="tools"><div className="section-title"><div><span className="eyebrow">POSITION TOOLS</span><h2>Bring your own position</h2></div><span className="muted">Import · Explore · Export</span></div>
        <div className="tool-grid">
          <div className="tool-card"><div className="tool-icon">⌘</div><h3>Load a FEN</h3><p>Jump directly into any legal chess position.</p><textarea value={fenInput} onChange={(event)=>setFenInput(event.target.value)} placeholder="Paste FEN notation here…" aria-label="FEN notation"/><button className="outline" onClick={loadFen}>Load position ↗</button><button className="text-action" onClick={copyFen}>Copy current FEN</button></div>
          <div className="tool-card"><div className="tool-icon">▤</div><h3>Import a PGN</h3><p>Paste a game or upload a .pgn file.</p><textarea value={pgnInput} onChange={(event)=>setPgnInput(event.target.value)} placeholder="Paste PGN moves here…" aria-label="PGN text"/><button className="outline" onClick={()=>loadPgnText(pgnInput,'Pasted PGN game')}>Load pasted game ↗</button><button className="text-action" onClick={()=>fileInputRef.current&&fileInputRef.current.click()}>Choose PGN file</button><input ref={fileInputRef} type="file" accept=".pgn,.txt,text/plain" hidden onChange={onPgnFile}/></div>
          <div className="tool-card compact"><div className="tool-icon">⇧</div><h3>Export & controls</h3><p>Save your game, switch board perspective or start over.</p><div className="side-choice"><button className={orientation==='w'?'side-selected':''} onClick={()=>setOrientation('w')}>White view</button><button className={orientation==='b'?'side-selected':''} onClick={()=>setOrientation('b')}>Black view</button></div><button className="outline" onClick={exportPgn} disabled={!moveHistory.length}>Download PGN ↧</button><button className="text-action" onClick={resetGame}>New game ↻</button></div>
        </div>
      </section>
    </main>
    <div className="toast" role="status" aria-live="polite">{notice}</div>
    <footer><a className="brand" href="#top"><span className="brand-mark">♞</span><span>cheslyt</span></a><span>Chess, clearly analysed.</span><a href="/stockfish/Copying.txt" target="_blank" rel="noreferrer">Stockfish GPL-3.0 licence</a><span>Built for curious players.</span></footer>
  </div>;
}
createRoot(document.getElementById('root')).render(<App/>);
