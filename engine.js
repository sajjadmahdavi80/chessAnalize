import { uci, parseEngineLine } from './study.js';

export function positionCommand(study, node) {
  const moves = study.path(node).slice(1).map(item => uci(item.move));
  return `position fen ${study.root.fen}${moves.length ? ` moves ${moves.join(' ')}` : ''}`;
}

export class Engine {
  constructor() {
    this.worker = new Worker(new URL('./vendor/stockfish-18-lite-single.js', import.meta.url));
    this.ready = false;
    this.pending = null;
    this.active = null;
    this.worker.onmessage = event => this.receive(event.data);
    this.worker.onerror = () => this.fail();
    this.timer = setTimeout(() => this.fail(), 20000);
    this.send('uci');
  }

  send(command) {
    this.worker?.postMessage(command);
  }

  search(position, turn, { depth, lines = 1, duration = 0, onUpdate } = {}) {
    if (!this.worker) return Promise.reject(new Error('Engine unavailable'));
    this.cancel();
    return new Promise((resolve, reject) => {
      this.pending = { position, turn, depth, lines, duration, onUpdate, resolve, reject, results: new Map() };
      this.start();
    });
  }

  start() {
    if (!this.ready || this.active || !this.pending) return;
    this.active = this.pending;
    this.pending = null;
    const { position, depth, lines, duration } = this.active;
    this.send(`setoption name MultiPV value ${lines}`);
    this.send(position);
    this.send(`go depth ${depth}${duration ? ` movetime ${duration}` : ''}`);
    this.timer = setTimeout(() => this.fail(), Math.max(duration + 15000, 20000));
  }

  receive(message) {
    if (message === 'uciok') {
      this.send('setoption name Hash value 16');
      this.send('isready');
    } else if (message === 'readyok') {
      clearTimeout(this.timer);
      this.ready = true;
      this.start();
    } else if (this.active && message.startsWith('bestmove')) {
      clearTimeout(this.timer);
      if (!this.active.cancelled) this.active.resolve([...this.active.results.values()]);
      this.active = null;
      this.start();
    } else if (this.active && !this.active.cancelled) {
      const score = parseEngineLine(message, this.active.turn);
      if (!score) return;
      this.active.results.set(score.rank, score);
      this.active.onUpdate?.([...this.active.results.values()]);
    }
  }

  cancel() {
    this.pending?.resolve(null);
    this.pending = null;
    if (this.active && !this.active.cancelled) {
      this.active.cancelled = true;
      this.active.resolve(null);
      this.send('stop');
    }
  }

  fail() {
    const error = new Error('Stockfish failed to respond');
    this.active?.reject(error);
    this.pending?.reject(error);
    this.destroy();
  }

  destroy() {
    clearTimeout(this.timer);
    this.active?.resolve(null);
    this.pending?.resolve(null);
    this.worker?.terminate();
    this.worker = this.active = this.pending = null;
  }
}
