import { Chess, DEFAULT_POSITION } from './vendor/chess.js';
import { detectBrilliant } from './brilliant.js';

export const SAMPLE = `[Event "Italian Game"]
[White "سفید"]
[Black "سیاه"]
[Result "*"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 Nf6 5. d3 d6 6. O-O O-O
7. Re1 a5 8. Nbd2 h6 9. Nf1 Be6 10. Bb5 Ne7 11. Ng3 c6 12. Ba4 Ng6
13. d4 exd4 14. cxd4 Bb4 15. Bd2 Bxd2 16. Qxd2 *`;

export const uci = move => move.from + move.to + (move.promotion || '');

export class Study {
  constructor(fen = DEFAULT_POSITION, headers = {}) {
    this.headers = headers;
    this.root = { fen, parent: null, children: [], move: null, ply: 0 };
    this.current = this.root;
    this.line = [this.root];
    this.branchHistory = [];
    this.recordedEnd = null;
  }

  static from(text) {
    const input = text.trim();
    if (!input) throw new Error('Empty position');
    if (/^[prnbqkPRNBQK1-8]+\//.test(input)) return new Study(new Chess(input).fen());
    const game = new Chess();
    game.loadPgn(input);
    const moves = game.history({ verbose: true });
    const headers = game.getHeaders();
    if (!moves.length && !/^\s*(?:\[|\*|1-0|0-1|1\/2-1\/2)/.test(input)) throw new Error('Empty game');
    const study = new Study(moves[0]?.before || game.fen(), headers);
    let tail = study.root;
    for (const move of moves) tail = study.append(tail, move);
    study.recordedEnd = tail;
    study.select(study.root);
    return study;
  }

  append(parent, move) {
    const existing = parent.children.find(child => uci(child.move) === uci(move));
    if (existing) return existing;
    const node = { fen: move.after, parent, move, children: [], ply: parent.ply + 1 };
    parent.children.push(node);
    return node;
  }

  select(node) {
    if (!node) return;
    if (!this.line.includes(node)) {
      const history = this.path(node);
      const divergence = history.findIndex((entry, index) => entry !== this.line[index]);
      const previous = this.branchHistory.findLastIndex(entry => node.ply > entry.origin.ply && entry.line[node.ply] === node);
      if (previous >= 0) {
        this.line = this.branchHistory[previous].line;
        this.branchHistory.length = previous;
      } else {
        if (divergence > 0 && divergence < this.line.length) {
          this.branchHistory.push({ origin: history[divergence - 1], line: this.line });
        }
        this.line = history;
      }
    }
    let end = this.line.at(-1);
    if (end.children.length) {
      const extended = [...this.line];
      while (end.children[0]) {
        end = end.children[0];
        extended.push(end);
      }
      this.line = extended;
    }
    this.current = node;
  }

  get branchOrigin() {
    return this.branchHistory.at(-1)?.origin ?? null;
  }

  returnToBranchOrigin() {
    const branch = this.branchHistory.pop();
    if (!branch) return null;
    this.line = branch.line;
    this.current = branch.origin;
    return this.current;
  }

  path(node = this.current) {
    const path = [];
    for (let cursor = node; cursor; cursor = cursor.parent) path.push(cursor);
    return path.reverse();
  }

  game(node = this.current) {
    return new Chess(node.fen);
  }

  play(from, to, promotion) {
    let move;
    try { move = this.game().move({ from, to, promotion }); } catch { return null; }
    const node = this.append(this.current, move);
    this.select(node);
    return node;
  }

  exportPgn() {
    const game = new Chess(this.root.fen);
    for (const [key, value] of Object.entries(this.headers)) {
      if (!['FEN', 'SetUp', 'Result'].includes(key) && value && value !== '?') game.setHeader(key, value);
    }
    for (const node of this.line.slice(1)) game.move(node.move);
    const end = this.line.at(-1);
    const terminal = game.isCheckmate() ? (game.turn() === 'w' ? '0-1' : '1-0') : game.isDraw() ? '1/2-1/2' : '*';
    game.setHeader('Result', terminal === '*' && end === this.recordedEnd ? this.headers.Result || '*' : terminal);
    return game.pgn({ maxWidth: 75 });
  }
}

export function parseEngineLine(message, turn) {
  const score = message.match(/\bscore (cp|mate) (-?\d+)/);
  const depth = message.match(/\bdepth (\d+)/);
  const pv = message.match(/\bpv ((?:[a-h][1-8][a-h][1-8][qrbn]?\s*)+)$/);
  if (!score || !depth || !pv || /\b(?:upperbound|lowerbound)\b/.test(message)) return null;
  const value = Number(score[2]) * (turn === 'b' ? -1 : 1);
  return {
    depth: Number(depth[1]), rank: Number(message.match(/\bmultipv (\d+)/)?.[1] || 1),
    cp: score[1] === 'cp' ? value : null,
    mate: score[1] === 'mate' ? value : null,
    pv: pv[1].trim().split(/\s+/),
  };
}

export function scoreLabel(score) {
  if (!score) return '—';
  if (score.mate != null) return `${mateWinner(score) === 'b' ? '−' : '+'}M${Math.abs(score.mate)}`;
  return `${score.cp < 0 ? '−' : score.cp > 0 ? '+' : ''}${(Math.abs(score.cp) / 100).toFixed(2)}`;
}

export function terminalScore(game, node) {
  if (game.isCheckmate()) return { cp: null, mate: game.turn() === 'w' ? -0 : 0, pv: [] };
  if (game.isDraw()) return { cp: 0, mate: null, pv: [] };
  if (node) {
    const [board, turn, castling, enPassant, halfmoves] = node.fen.split(' ');
    const key = `${board} ${turn} ${castling} ${enPassant} `;
    const earliest = node.ply - Number(halfmoves);
    let matches = 0;
    for (let cursor = node.parent; cursor && cursor.ply >= earliest; cursor = cursor.parent) {
      if (cursor.fen.startsWith(key) && ++matches === 2) return { cp: 0, mate: null, pv: [] };
    }
  }
  return null;
}

export function mateWinner(score) {
  const mate = score.mate;
  if (mate == null) return null;
  return mate < 0 || Object.is(mate, -0) ? 'b' : 'w';
}

export function whiteShare(score) {
  if (score.mate != null) return mateWinner(score) === 'w' ? 1 : 0;
  return 1 / (1 + Math.exp(-score.cp / 240));
}

export const grades = {
  brilliant: { label: 'درخشان', mark: '!!' },
  best: { label: 'بهترین', mark: '★' }, good: { label: 'خوب', mark: '✓' },
  inaccuracy: { label: 'بی‌دقتی', mark: '?!' }, mistake: { label: 'اشتباه', mark: '?' },
  blunder: { label: 'اشتباه بزرگ', mark: '??' },
};

export function classifyMove(before, after, color, best) {
  const loss = Math.max(0, (whiteShare(before) - whiteShare(after)) * (color === 'w' ? 1 : -1));
  const key = best ? 'best' : loss < .07 ? 'good' : loss < .15 ? 'inaccuracy' : loss < .25 ? 'mistake' : 'blunder';
  return { key, loss, ...grades[key] };
}

const brilliantReview = new WeakMap();

export function reviewGrade(node, scores) {
  if (!node.move) return null;
  const before = scores.get(node.parent);
  const after = scores.get(node);
  if (!before || !after) return null;
  const best = before.pv[0] === uci(node.move);
  const grade = classifyMove(before, after, node.move.color, best);
  if (grade.key !== 'best' && grade.key !== 'good') return grade;
  const cached = brilliantReview.get(node);
  if (cached?.before === before && cached.after === after) return cached.grade;
  const sacrifice = detectBrilliant(node.move, before, after, grade.loss);
  const result = sacrifice ? { ...grades.brilliant, key: 'brilliant', loss: grade.loss, best, sacrifice } : grade;
  brilliantReview.set(node, { before, after, grade: result });
  return result;
}

// The public Lichess move-accuracy curve reduces the weight of an already decided position.
function accuracyChance(score) {
  if (!score) return null;
  if (score.mate != null) return mateWinner(score) === 'w' ? 100 : 0;
  return 100 / (1 + Math.exp(-0.00368208 * score.cp));
}

function volatility(chances, ply, width) {
  const start = Math.max(0, Math.min(ply - Math.floor(width / 2), chances.length - width));
  const known = chances.slice(start, start + width).filter(value => value != null);
  const mean = known.reduce((sum, value) => sum + value, 0) / known.length;
  const variance = known.reduce((sum, value) => sum + (value - mean) ** 2, 0) / known.length;
  return Math.min(12, Math.max(0.5, Math.sqrt(variance)));
}

export function summarizeReview(line, scores) {
  const total = Math.max(0, line.length - 1);
  const chances = line.map(node => accuracyChance(scores.get(node)));
  const width = Math.min(8, Math.max(2, Math.floor(total / 10)));
  const counter = () => ({ evaluated: 0, weighted: 0, weights: 0, inverse: 0, counts: Object.fromEntries(Object.keys(grades).map(key => [key, 0])) });
  const players = { w: counter(), b: counter() };
  let minDepth = Infinity;
  let maxDepth = 0;
  for (const [ply, node] of line.entries()) {
    const depth = scores.get(node)?.depth;
    if (depth > 0) {
      minDepth = Math.min(minDepth, depth);
      maxDepth = Math.max(maxDepth, depth);
    }
    const grade = reviewGrade(node, scores);
    if (!grade) continue;
    const side = players[node.move.color];
    const change = (chances[ply - 1] - chances[ply]) * (node.move.color === 'w' ? 1 : -1);
    const accuracy = grade.key === 'best' || grade.best || change <= 0 ? 1 : Math.max(0, (103.1668 * Math.exp(-0.04354 * change) - 3.1669) / 100);
    const weight = volatility(chances, ply, width);
    side.evaluated++;
    side.counts[grade.key]++;
    side.weights += weight;
    side.weighted += accuracy * weight;
    side.inverse += 1 / accuracy;
  }
  const average = ({ counts, evaluated, weighted, weights, inverse }) => ({
    counts, evaluated, accuracy: evaluated ? (weighted / weights + evaluated / inverse) / 2 : null,
  });
  return {
    w: average(players.w), b: average(players.b),
    evaluated: players.w.evaluated + players.b.evaluated, total,
    depth: maxDepth ? { min: minDepth, max: maxDepth } : null,
  };
}
