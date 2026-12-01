import { Chess, DEFAULT_POSITION } from './vendor/chess.js';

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
    if (!this.line.includes(node) || this.line.at(-1).children.length) {
      const history = this.path(node);
      let end = node;
      while (end.children[0]) {
        end = end.children[0];
        history.push(end);
      }
      this.line = history;
    }
    this.current = node;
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
  if (score.mate != null) return `${score.mate < 0 || Object.is(score.mate, -0) ? '−' : '+'}M${Math.abs(score.mate)}`;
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

export function whiteShare(score) {
  if (score.mate != null) return score.mate < 0 || Object.is(score.mate, -0) ? 0 : 1;
  return 1 / (1 + Math.exp(-score.cp / 240));
}

export const grades = {
  best: { label: 'بهترین', mark: '★' }, good: { label: 'خوب', mark: '✓' },
  inaccuracy: { label: 'بی‌دقتی', mark: '?!' }, mistake: { label: 'اشتباه', mark: '?' },
  blunder: { label: 'اشتباه بزرگ', mark: '??' },
};

export function classifyMove(before, after, color, best) {
  const loss = Math.max(0, (whiteShare(before) - whiteShare(after)) * (color === 'w' ? 1 : -1));
  const key = best ? 'best' : loss < .07 ? 'good' : loss < .15 ? 'inaccuracy' : loss < .25 ? 'mistake' : 'blunder';
  return { key, loss, ...grades[key] };
}

export function prettyLine(fen, pv, limit = 6) {
  const game = new Chess(fen);
  const moves = [];
  for (const coordinates of pv.slice(0, limit)) {
    try {
      const number = game.moveNumber();
      const move = game.move({ from: coordinates.slice(0, 2), to: coordinates.slice(2, 4), promotion: coordinates[4] });
      moves.push(`${move.color === 'w' ? `${number}. ` : moves.length ? '' : `${number}… `}${move.san}`);
    } catch { break; }
  }
  return moves.join(' ');
}
