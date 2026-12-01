import { Chess } from './vendor/chess.js';
import { mateWinner } from './study.js';

export const pieceNames = { k: 'شاه', q: 'وزیر', r: 'رخ', b: 'فیل', n: 'اسب', p: 'پیاده' };
const values = { q: 9, r: 5, b: 3, n: 3, p: 1 };
const center = ['d4', 'd5', 'e4', 'e5'];
const origins = { n: 'bg', b: 'cf' };
const ltr = text => `\u2066${text}\u2069`;
const fa = new Intl.NumberFormat('fa-IR');

function materialGain(move) {
  return (values[move.captured] || 0) + (move.promotion ? values[move.promotion] - values.p : 0);
}

function capturedSquare(move) {
  return move.isEnPassant() ? move.to[0] + move.from[1] : move.to;
}

function describe(moves) {
  const [move, reply, followUp] = moves;
  const { san, color, piece, from, to, captured, promotion } = move;
  const enemy = color === 'w' ? 'b' : 'w';
  const rank = color === 'w' ? '1' : '8';

  if (san.endsWith('#')) return 'شاه حریف را مات می‌کند.';
  if (followUp?.san.endsWith('#')) return `در خط موتور، بعد از ${ltr(reply.san)} با ${ltr(followUp.san)} مات می‌کند.`;
  if (promotion) {
    const advance = `پیاده را به ${ltr(to)} می‌رساند و به ${pieceNames[promotion]} ترفیع می‌دهد.`;
    return captured ? `${pieceNames[captured]} حریف را می‌گیرد و ${advance}` : advance;
  }
  if (move.isKingsideCastle() || move.isQueensideCastle()) {
    const short = move.isKingsideCastle();
    return `با قلعهٔ ${short ? 'کوتاه' : 'بلند'}، شاه به ${ltr(to)} و رخ به ${ltr(`${short ? 'f' : 'd'}${rank}`)} می‌رود.`;
  }
  if (move.isEnPassant()) return `پیادهٔ ${ltr(to[0] + from[1])} را آن‌پاسان می‌گیرد.`;
  if (captured) {
    const capture = `${pieceNames[captured]} حریف را در ${ltr(to)} می‌گیرد`;
    if (reply?.captured && reply.to === to) return `${capture}. در خط موتور، حریف ${pieceNames[piece]} را در همان خانه پس می‌گیرد.`;
    return san.endsWith('+') ? `${capture} و هم‌زمان کیش می‌دهد.` : `${capture}.`;
  }

  const before = new Chess(move.before);
  const after = new Chess(move.after);
  const pieces = after.board().flat().filter(Boolean);
  const newAttack = square => after.attackers(square, color).includes(to) && !before.attackers(square, color).includes(from);
  const targets = pieces.filter(target => target.color === enemy && values[target.type] >= 3 && newAttack(target.square))
    .sort((a, b) => values[b.type] - values[a.type]);

  if (san.endsWith('+') && targets.length) return `به شاه کیش می‌دهد و هم‌زمان به ${pieceNames[targets[0].type]} در ${ltr(targets[0].square)} حمله می‌کند.`;
  if (san.endsWith('+')) return 'با کیش دادن، حریف را وادار به پاسخ می‌کند.';
  if (before.inCheck()) return piece === 'k' ? 'شاه را از کیش خارج می‌کند.' : 'راه حمله به شاه را می‌بندد و کیش را برطرف می‌کند.';
  if (targets.length >= 2) {
    const [a, b] = targets;
    return `هم‌زمان به ${pieceNames[a.type]} در ${ltr(a.square)} و ${pieceNames[b.type]} در ${ltr(b.square)} حمله می‌کند.`;
  }
  if (targets.length === 1) return `به ${pieceNames[targets[0].type]} حریف در ${ltr(targets[0].square)} حمله می‌کند.`;

  const materialSwing = moves.slice(0, 3).reduce((total, item) => total + materialGain(item) * (item.color === color ? 1 : -1), 0);
  if (followUp?.captured && materialSwing > 0) return `در خط موتور، پس از ${ltr(reply.san)} با ${ltr(followUp.san)} ${pieceNames[followUp.captured]} حریف را می‌گیرد.`;

  const centralAttacks = center.filter(square => square !== to && newAttack(square));
  if (from[1] === rank && origins[piece]?.includes(from[0]) && before.moveNumber() <= 12) {
    const development = `${pieceNames[piece]} را به ${ltr(to)} گسترش می‌دهد`;
    return centralAttacks.length ? `${development} و کنترل مرکز را بیشتر می‌کند.` : `${development} و آن را از ردیف آغازین بیرون می‌آورد.`;
  }
  if (piece === 'r' && from[0] !== to[0]) {
    const pawns = pieces.filter(item => item.type === 'p' && item.square[0] === to[0]);
    if (!pawns.some(pawn => pawn.color === color)) return `رخ را به ستون ${pawns.length ? 'نیمه‌باز' : 'باز'} ${ltr(to[0])} می‌آورد.`;
  }
  if (center.includes(to)) return `${pieceNames[piece]} را به خانهٔ مرکزی ${ltr(to)} می‌آورد.`;
  const supportSquare = centralAttacks.find(square => after.get(square)?.color === color);
  if (supportSquare) return `با ${pieceNames[piece]} از ${pieceNames[after.get(supportSquare).type]} خودی در ${ltr(supportSquare)} حمایت می‌کند.`;
  if (centralAttacks.length) return `با ${pieceNames[piece]} به خانهٔ مرکزی ${ltr(centralAttacks[0])} فشار می‌آورد.`;
  if (before.isAttacked(from, enemy) && !after.isAttacked(to, enemy)) return `${pieceNames[piece]} را از خانهٔ زیر حمله به ${ltr(to)} می‌برد.`;
  const defended = pieces.find(item => item.color === color && item.type !== 'k' && newAttack(item.square) && after.isAttacked(item.square, enemy));
  if (defended) return `از ${pieceNames[defended.type]} خودی که در ${ltr(defended.square)} زیر حمله است دفاع می‌کند.`;
  const heldCenter = center.find(square => after.attackers(square, color).includes(to) && before.attackers(square, color).includes(from));
  if (heldCenter) return `${pieceNames[piece]} را به ${ltr(to)} می‌برد و کنترل خانهٔ مرکزی ${ltr(heldCenter)} را حفظ می‌کند.`;
  if (piece === 'p' && (to[0] === 'a' || to[0] === 'h')) {
    const target = `${to[0] === 'a' ? 'b' : 'g'}${Number(to[1]) + (color === 'w' ? 1 : -1)}`;
    return `پیاده را به ${ltr(to)} می‌رساند و خانهٔ ${ltr(target)} را کنترل می‌کند.`;
  }

  if (reply) return `موتور این حرکت را با پاسخ ${ltr(reply.san)} حریف${followUp ? ` و ادامهٔ ${ltr(followUp.san)}` : ''} ارزیابی کرده است.`;
  return `${pieceNames[piece]} را به ${ltr(to)} می‌برد. ارزیابی این حرکت به ادامهٔ بازی وابسته است.`;
}

function replayVariation(fen, pv) {
  const game = new Chess(fen);
  const moves = [];
  const notation = [];
  for (const coordinates of pv.slice(0, 6)) {
    try {
      const number = game.moveNumber();
      const move = game.move({ from: coordinates.slice(0, 2), to: coordinates.slice(2, 4), promotion: coordinates[4] });
      const prefix = move.color === 'w' ? `${number}. ` : moves.length ? '' : `${number}… `;
      notation.push(prefix + move.san);
      moves.push(move);
    } catch { break; }
  }
  return { moves, notation: notation.join(' ') };
}

export function annotateVariation(fen, pv) {
  const { moves, notation } = replayVariation(fen, pv);
  if (!moves.length) return null;
  return { san: moves[0].san, notation, explanation: describe(moves) };
}

function materialMistake(move, moves) {
  const gain = moves.reduce((total, step) => total + materialGain(step) * (step.color === move.color ? -1 : 1), -materialGain(move));
  if (gain <= 0) return null;
  const first = moves[0];
  if (first?.captured) {
    const square = capturedSquare(first);
    if (square === move.to) return `این حرکت ${pieceNames[first.captured]} را در ${ltr(square)} در معرض گرفتن می‌گذارد و حریف در این ادامه از نظر مهره سود می‌برد.`;
    const before = new Chess(move.before);
    const after = new Chess(move.after);
    const oldDefenders = before.attackers(square, move.color);
    const newDefenders = after.attackers(square, move.color);
    if (oldDefenders.includes(move.from) && !newDefenders.includes(move.to) && newDefenders.length < oldDefenders.length) {
      return `با جابه‌جایی ${pieceNames[move.piece]}، یکی از مدافعان ${pieceNames[first.captured]} در ${ltr(square)} کنار می‌رود و حریف آن را می‌گیرد.`;
    }
  }
  const capture = moves.filter(step => step.color !== move.color && step.captured)
    .sort((a, b) => values[b.captured] - values[a.captured])[0];
  if (capture) return `در ادامهٔ موتور، حریف با ${ltr(capture.san)} ${pieceNames[capture.captured]} را از ${ltr(capturedSquare(capture))} می‌گیرد و کفهٔ مادی به سودش تغییر می‌کند.`;
  const promotion = moves.find(step => step.color !== move.color && step.promotion);
  if (promotion) return `حریف فرصت پیدا می‌کند پیاده را به ${ltr(promotion.to)} برساند و به ${pieceNames[promotion.promotion]} ترفیع دهد.`;
  return null;
}

function mistakeReason(move, before, after, moves) {
  const beforeMate = mateWinner(before);
  const afterMate = mateWinner(after);
  if (afterMate && afterMate !== move.color) {
    const distance = Math.abs(after.mate);
    const mate = `مات در ${distance === 1 ? 'یک حرکت' : `${fa.format(distance)} حرکت`}`;
    return beforeMate === afterMate ? `حریف در خط موتور ${mate} دارد.` : `این حرکت فرصت ${mate} را به حریف می‌دهد.`;
  }
  if (beforeMate === move.color && !afterMate) return 'فرصت مات اجباری که موتور پیش از حرکت پیدا کرده بود از دست می‌رود.';
  if (!after.pv.length && after.cp === 0) return 'با این حرکت، موقعیت مساوی می‌شود و برتری قبلی از دست می‌رود.';
  const material = materialMistake(move, moves);
  if (material) return material;
  const sign = move.color === 'w' ? 1 : -1;
  if (before.cp * sign >= 35 && after.cp * sign <= -35) {
    const sides = move.color === 'w' ? ['سفید', 'سیاه'] : ['سیاه', 'سفید'];
    return `در ارزیابی موتور، برتری از ${sides[0]} به ${sides[1]} منتقل می‌شود.`;
  }
  return 'در عمق مرور، ارزیابی موقعیت به سود حریف تغییر می‌کند.';
}

export function annotateMistake(move, before, after) {
  const { moves, notation } = replayVariation(move.after, after.pv);
  const reason = mistakeReason(move, before, after, moves);
  const first = moves[0];
  if (!first) return { reason, reply: null };
  const explanation = first.san.endsWith('#')
    ? `با حرکت ${pieceNames[first.piece]} به ${ltr(first.to)} شاه را مات می‌کند.`
    : describe(moves);
  return { reason, reply: { san: first.san, notation, explanation } };
}
