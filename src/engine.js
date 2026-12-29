const ENGINE_URL = (import.meta.env?.BASE_URL || '/') + 'stockfish/stockfish-19-lite-single.js';

function parseInfo(line, fen) {
  const depth = Number(line.match(/\bdepth (\d+)/)?.[1] ?? 0);
  const multipv = Number(line.match(/\bmultipv (\d+)/)?.[1] ?? 1);
  const cp = line.match(/\bscore cp (-?\d+)/);
  const mate = line.match(/\bscore mate (-?\d+)/);
  const pv = line.match(/\bpv (.+)$/)?.[1]?.trim().split(/\s+/) ?? [];
  let score = null;
  if (cp) score = { type:'cp', value:Number(cp[1]) };
  if (mate) score = { type:'mate', value:Number(mate[1]) };
  return { depth, multipv, score, pv, fen };
}

export class StockfishEngine {
  constructor({ workerFactory, loadTimeoutMs = 12000 } = {}) {
    this.worker = null;
    this.ready = false;
    this.readyPromise = null;
    this.readyResolve = null;
    this.readyReject = null;
    this.loadTimer = null;
    this.activeSearch = null;
    this.generation = 0;
    this.workerFactory = workerFactory || ((url, options) => new Worker(url, options));
    this.loadTimeoutMs = loadTimeoutMs;
  }

  clearLoadTimer() {
    if (this.loadTimer) clearTimeout(this.loadTimer);
    this.loadTimer = null;
  }

  detachAndTerminateWorker() {
    const worker = this.worker;
    this.worker = null;
    if (!worker) return;
    worker.onmessage = null;
    worker.onerror = null;
    worker.onmessageerror = null;
    try { worker.terminate(); } catch { /* Worker is already gone. */ }
  }

  failWorker(error) {
    const failure = error instanceof Error ? error : new Error(String(error || 'Stockfish worker failed.'));
    this.clearLoadTimer();
    const rejectReady = this.readyReject;
    this.ready = false;
    this.readyPromise = null;
    this.readyResolve = null;
    this.readyReject = null;
    this.detachAndTerminateWorker();

    const active = this.activeSearch;
    this.activeSearch = null;
    if (active) {
      active.reject(failure);
      active.complete();
    }
    rejectReady?.(failure);
  }

  ensureReady() {
    if (this.ready) return Promise.resolve();
    if (this.readyPromise) return this.readyPromise;

    let resolveReady;
    let rejectReady;
    const readyPromise = new Promise((resolve, reject) => {
      resolveReady = resolve;
      rejectReady = reject;
    });
    // Publish the promise before constructing the Worker: workerFactory can throw synchronously.
    this.readyPromise = readyPromise;
    this.readyResolve = resolveReady;
    this.readyReject = rejectReady;

    try {
      this.worker = this.workerFactory(ENGINE_URL, {
        type:'classic',
        name:'cheslyt-stockfish',
      });
      this.worker.onmessage = (event) => this.handleMessage(String(event.data ?? ''));
      this.worker.onerror = (event) => {
        event?.preventDefault?.();
        this.failWorker(new Error(event?.message || 'Stockfish failed to load. Retry the engine.'));
      };
      this.worker.onmessageerror = () => {
        this.failWorker(new Error('Stockfish sent an unreadable worker message. Retry the engine.'));
      };
      this.loadTimer = setTimeout(() => {
        this.failWorker(new Error('Stockfish did not finish loading in time. Check the WASM asset and retry.'));
      }, this.loadTimeoutMs);
      this.worker.postMessage('uci');
    } catch (error) {
      this.failWorker(error);
    }
    return readyPromise;
  }

  handleMessage(line) {
    if (line === 'uciok') {
      try {
        this.worker.postMessage('setoption name Threads value 1');
        this.worker.postMessage('setoption name Hash value 64');
        this.worker.postMessage('setoption name MultiPV value 3');
        this.worker.postMessage('isready');
      } catch (error) {
        this.failWorker(error);
      }
      return;
    }
    if (line === 'readyok') {
      this.clearLoadTimer();
      this.ready = true;
      const resolve = this.readyResolve;
      this.readyPromise = null;
      this.readyResolve = null;
      this.readyReject = null;
      resolve?.();
      return;
    }
    if (line.startsWith('info ') && this.activeSearch) {
      const info = parseInfo(line, this.activeSearch.fen);
      if (info.score) {
        this.activeSearch.lines.set(info.multipv, info);
        this.activeSearch.onUpdate?.([...this.activeSearch.lines.values()].sort((a, b) => a.multipv - b.multipv));
      }
      return;
    }
    if (line.startsWith('bestmove ') && this.activeSearch) {
      const active = this.activeSearch;
      this.activeSearch = null;
      active.resolve({
        bestmove:line.split(/\s+/)[1] || null,
        ponder:line.match(/\bponder (\S+)/)?.[1] ?? null,
        lines:[...active.lines.values()].sort((a, b) => a.multipv - b.multipv),
        cancelled:active.cancelled,
      });
      active.complete();
    }
  }

  async analyse(fen, { depth = 15, multiPV = 3, onUpdate } = {}) {
    const generation = this.generation;
    await this.ensureReady();
    if (generation !== this.generation || !this.ready) return { cancelled:true, bestmove:null, lines:[] };

    if (this.activeSearch) {
      const previous = this.activeSearch;
      previous.cancelled = true;
      try { this.worker.postMessage('stop'); }
      catch (error) { this.failWorker(error); throw error; }
      await previous.promise;
      if (generation !== this.generation || !this.ready) return { cancelled:true, bestmove:null, lines:[] };
    }

    return new Promise((resolve, reject) => {
      const active = {
        fen,
        lines:new Map(),
        onUpdate,
        cancelled:false,
        resolve,
        reject,
        complete:null,
        promise:null,
      };
      active.promise = new Promise((done) => { active.complete = done; });
      this.activeSearch = active;
      try {
        this.worker.postMessage('setoption name MultiPV value ' + Math.max(1, Math.min(3, multiPV)));
        this.worker.postMessage('position fen ' + fen);
        this.worker.postMessage('go depth ' + Math.max(1, Math.min(22, depth)));
      } catch (error) {
        this.failWorker(error);
      }
    });
  }

  stop() {
    this.generation += 1;
    const active = this.activeSearch;
    if (!active) return;
    active.cancelled = true;
    try {
      this.worker?.postMessage('stop');
    } catch (error) {
      this.failWorker(error);
    }
  }

  terminate() {
    this.generation += 1;
    this.clearLoadTimer();
    const active = this.activeSearch;
    this.activeSearch = null;
    if (active) {
      active.resolve({ bestmove:null, ponder:null, lines:[], cancelled:true });
      active.complete();
    }
    this.detachAndTerminateWorker();
    this.ready = false;
    const rejectReady = this.readyReject;
    this.readyPromise = null;
    this.readyResolve = null;
    this.readyReject = null;
    rejectReady?.(new Error('Stockfish engine was reset.'));
  }
}
