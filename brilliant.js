import { Chess } from './vendor/chess.js';

const values = { p: 1, n: 3, b: 3, r: 5, q: 9, k: Infinity };
const minimumCost = 2;

function moverScore(score, color) {
  if (Number.isFinite(score?.mate)) {
    const winner = score.mate < 0 || Object.is(score.mate, -0) ? 'b' : 'w';
    return winner === color ? Infinity : -Infinity;
  }
  return Number.isFinite(score?.cp) ? score.cp * (color === 'w' ? 1 : -1) : NaN;
}

function materialGain(move) {
  return (values[move.captured] || 0) + (move.promotion ? values[move.promotion] - values.p : 0);
}

function play(game, uci) {
  if (typeof uci !== 'string' || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) return null;
  try {
    return game.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  } catch {
    return null;
  }
}

function newlyOffered(piece, move, previous, position, opponent) {
  if (!position.isAttacked(piece.square, opponent)) return false;
  if (piece.square === move.to) return true;

  const attackers = previous.attackers(piece.square, opponent);
  if (!attackers.length) return true;

  // An unmoved piece that was already hanging is not attributed to this move.
  const defenders = previous.attackers(piece.square, move.color);
  return defenders.length >= attackers.length
    && attackers.every(square => values[previous.get(square).type] > values[piece.type] - minimumCost)
    && position.attackers(piece.square, move.color).length < defenders.length;
}

export function detectBrilliant(move, before, after, loss) {
  if (!Number.isFinite(loss) || loss < 0 || loss > .05 || !Array.isArray(after?.pv) || after.pv.length < 2) return null;
  const previousScore = moverScore(before, move.color);
  const currentScore = moverScore(after, move.color);
  if (Number.isNaN(previousScore) || Number.isNaN(currentScore) || previousScore === -Infinity || currentScore < -60) return null;
  if (previousScore - currentScore > 75) return null;
  if (previousScore === Infinity && Math.abs(after.mate) >= Math.abs(before.mate)) return null;

  const previous = new Chess(move.before);
  const game = new Chess(move.after);
  const opponent = game.turn();
  const offers = new Map();
  for (const piece of game.board().flat()) {
    if (piece?.color === move.color && piece.type !== 'p' && piece.type !== 'k'
      && newlyOffered(piece, move, previous, game, opponent)) offers.set(piece.square, piece.type);
  }

  // Check up to three opposing replies and their continuations for lasting material cost.
  let balance = materialGain(move);
  for (let index = 0; offers.size && index < 6 && index + 1 < after.pv.length; index += 2) {
    const opponentReply = play(game, after.pv[index]);
    if (!opponentReply) return null;
    const followUp = play(game, after.pv[index + 1]);
    if (!followUp) return null;

    const piece = offers.get(opponentReply.to);
    const change = materialGain(followUp) - materialGain(opponentReply);
    balance += change;
    if (piece && piece === opponentReply.captured && change <= -minimumCost && balance <= -minimumCost) {
      return { piece, square: opponentReply.to };
    }

    offers.delete(opponentReply.to);
    // A later move that relocates the offered piece is a separate decision.
    offers.delete(followUp.from);
  }
  return null;
}
