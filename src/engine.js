const ENGINE_URL = import.meta.env.BASE_URL + 'stockfish/stockfish-19-lite-single.js';

function parseInfo(line, fen) {
  const depth = Number(line.match(/\bdepth (\d+)/)?.[1] ?? 0);
  const multipv = Number(line.match(/\bmultipv (\d+)/)?.[1] ?? 1);
  const cp = line.match(/\bscore cp (-?\d+)/);
  const mate = line.match(/\bscore mate (-?\d+)/);
  const pv = line.match(/\bpv (.+)$/)?.[1]?.trim().split(/\s+/) ?? [];
  let score = null;
  if (cp) score = { type: 'cp', value: Number(cp[1]) };
  if (mate) score = { type: 'mate', value: Number(mate[1]) };
  return { depth, multipv, score, pv, fen };
}

export class StockfishEngine {
  constructor() {
    this.worker = null;
    this.ready = false;
    this.readyPromise = null;
    this.readyResolve = null;
    this.activeSearch = null;
  }

  async ensureReady() {
    if (this.ready) return;
    if (this.readyPromise) return this.readyPromise;
    this.readyPromise = new Promise((resolve, reject) => {
      this.readyResolve = resolve;
      try {
        this.worker = new Worker(ENGINE_URL, { type: 'classic', name: 'cheslyt-stockfish' });
      } catch (error) {
        this.readyPromise = null;
        reject(error);
        return;
      }
      this.worker.onmessage = (event) => this.handleMessage(String(event.data ?? ''));
      this.worker.onerror = (event) => {
        const error = new Error(event.message || 'Stockfish worker failed to load.');
        this.ready = false;
        this.readyPromise = null;
        if (this.activeSearch) this.activeSearch.reject(error);
        reject(error);
      };
      this.worker.postMessage('uci');
    });
    return this.readyPromise;
  }

  handleMessage(line) {
    if (line === 'uciok') {
      this.worker.postMessage('setoption name Threads value 1');
      this.worker.postMessage('setoption name Hash value 64');
      this.worker.postMessage('setoption name MultiPV value 3');
      this.worker.postMessage('isready');
      return;
    }
    if (line === 'readyok') {
      this.ready = true;
      if (this.readyResolve) this.readyResolve();
      this.readyResolve = null;
      return;
    }
    if (line.startsWith('info ') && this.activeSearch) {
      const info = parseInfo(line, this.activeSearch.fen);
      if (info.score) {
        this.activeSearch.lines.set(info.multipv, info);
        this.activeSearch.onUpdate?.([...this.activeSearch.lines.values()].sort((a,b) => a.multipv-b.multipv));
      }
      return;
    }
    if (line.startsWith('bestmove ') && this.activeSearch) {
      const active = this.activeSearch;
      this.activeSearch = null;
      active.resolve({
        bestmove: line.split(/\s+/)[1] || null,
        ponder: line.match(/\bponder (\S+)/)?.[1] ?? null,
        lines: [...active.lines.values()].sort((a,b) => a.multipv-b.multipv),
        cancelled: active.cancelled,
      });
    }
  }

  async analyse(fen, { depth = 15, multiPV = 3, onUpdate } = {}) {
    await this.ensureReady();
    if (this.activeSearch) {
      const previous = this.activeSearch;
      previous.cancelled = true;
      this.worker.postMessage('stop');
      await previous.promise;
    }
    return new Promise((resolve,reject) => {
      const active = { fen, lines:new Map(), onUpdate, reject, cancelled:false };
      active.promise = new Promise((done) => {
        active.resolve = (result) => { resolve(result); done(result); };
      });
      this.activeSearch = active;
      this.worker.postMessage('setoption name MultiPV value ' + Math.max(1,Math.min(3,multiPV)));
      this.worker.postMessage('position fen ' + fen);
      this.worker.postMessage('go depth ' + Math.max(1,Math.min(22,depth)));
    });
  }

  stop() {
    if (!this.activeSearch || !this.worker) return;
    this.activeSearch.cancelled = true;
    this.worker.postMessage('stop');
  }

  terminate() {
    this.stop();
    if (this.worker) this.worker.terminate();
    this.worker = null;
    this.ready = false;
    this.readyPromise = null;
    this.readyResolve = null;
    this.activeSearch = null;
  }
}
