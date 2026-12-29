import test from 'node:test';
import assert from 'node:assert/strict';
import { StockfishEngine } from '../src/engine.js';

class FakeWorker {
  constructor({ timeout = false, failOnGo = false } = {}) {
    this.timeout = timeout;
    this.failOnGo = failOnGo;
    this.terminated = false;
    this.messages = [];
    this.onmessage = null;
    this.onerror = null;
    this.onmessageerror = null;
  }
  postMessage(message) {
    this.messages.push(message);
    if (message === 'uci' && !this.timeout) {
      queueMicrotask(() => this.onmessage?.({ data:'uciok' }));
    }
    if (message === 'isready') {
      queueMicrotask(() => this.onmessage?.({ data:'readyok' }));
    }
    if (message.startsWith('go depth')) {
      if (this.failOnGo) {
        queueMicrotask(() => this.onerror?.({ message:'worker crashed', preventDefault(){} }));
      } else {
        queueMicrotask(() => this.onmessage?.({ data:'bestmove e2e4' }));
      }
    }
  }
  terminate() { this.terminated = true; }
}

test('terminates a failed worker and clears the active search', async () => {
  const worker = new FakeWorker({ failOnGo:true });
  const engine = new StockfishEngine({ workerFactory:() => worker, loadTimeoutMs:100 });
  await assert.rejects(engine.analyse('start-fen', { depth:8 }), /worker crashed/);
  assert.equal(worker.terminated, true);
  assert.equal(engine.worker, null);
  assert.equal(engine.activeSearch, null);
  assert.equal(engine.ready, false);
});

test('load timeout cleans up the worker and allows retry', async () => {
  const workers = [];
  const engine = new StockfishEngine({
    workerFactory:() => {
      const worker = new FakeWorker({ timeout:workers.length === 0 });
      workers.push(worker);
      return worker;
    },
    loadTimeoutMs:10,
  });
  await assert.rejects(engine.analyse('start-fen', { depth:8 }), /did not finish loading/);
  assert.equal(workers[0].terminated, true);
  assert.equal(engine.activeSearch, null);
  const result = await engine.analyse('start-fen', { depth:8 });
  assert.equal(result.bestmove, 'e2e4');
  assert.equal(engine.ready, true);
  engine.terminate();
});


test('recovers when the Worker constructor throws synchronously', async () => {
  let attempts = 0;
  let worker;
  const engine = new StockfishEngine({
    workerFactory:() => {
      attempts += 1;
      if (attempts === 1) throw new Error('constructor failed');
      worker = new FakeWorker();
      return worker;
    },
    loadTimeoutMs:100,
  });
  await assert.rejects(engine.analyse('start-fen', { depth:8 }), /constructor failed/);
  assert.equal(engine.readyPromise, null);
  const result = await engine.analyse('start-fen', { depth:8 });
  assert.equal(result.bestmove, 'e2e4');
  assert.equal(attempts, 2);
  engine.terminate();
});
