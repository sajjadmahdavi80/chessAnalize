import { Study, SAMPLE, grades, reviewGrade, scoreLabel, summarizeReview, terminalScore, uci, whiteShare } from './study.js';
import { Engine, positionCommand } from './engine.js';
import { findChesscomGame, parseChesscomGameUrl, recentArchiveCount } from './chesscom.js';
import { annotateMistake, annotateVariation, pieceNames } from './coach.js';

const $ = id => document.getElementById(id);
const fa = new Intl.NumberFormat('fa-IR', { useGrouping: false });
const percent = new Intl.NumberFormat('fa-IR', { style: 'percent', maximumFractionDigits: 1 });
const officialPercent = new Intl.NumberFormat('fa-IR', { style: 'percent', maximumFractionDigits: 2 });
const sides = { w: { header: 'White', label: 'سفید' }, b: { header: 'Black', label: 'سیاه' } };
const reviewBudgets = { 18: 2500, 22: 6000, 24: 12000 };
const svgNS = 'http://www.w3.org/2000/svg';
const icon = name => `<svg aria-hidden="true"><use href="#i-${name}"/></svg>`;
const action = name => document.querySelector(`[data-action="${name}"]`);

let study = Study.from(SAMPLE);
let sampleLoaded = true;
let archivedAccuracy = null;
let scores = new Map();
let flipped = false;
let selected = null;
let pendingPromotion = null;
let playback = null;
let liveEngine = null;
let liveToken = 0;
let liveLines = [];
let liveDepthTimer = null;
const liveNotes = new Map();
const reviewNotes = new WeakMap();
const mistakeNotes = new WeakMap();
let review = null;
let dragFrom = null;
let toastTimer;
let importMode = 'link';
let importRequest = null;
let chesscomUsername = '';
const usernameStorageKey = 'didban.chesscom.username';
try { chesscomUsername = localStorage.getItem(usernameStorageKey) || ''; } catch {}
const settings = { enabled: true, depth: 15, reviewDepth: 22, lines: 3, arrows: true, bar: true };

function make(tag, className = '', content = '') {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (content) element.textContent = content;
  return element;
}

function svg(tag, attributes) {
  const element = document.createElementNS(svgNS, tag);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  return element;
}

function pieceImage(color, type) {
  const image = make('img', 'piece');
  image.src = `./pieces/${color}${type.toUpperCase()}.png`;
  image.alt = '';
  image.draggable = false;
  return image;
}

function playerName(color) {
  const { header, label } = sides[color];
  const name = study.headers[header];
  return name && name !== '?' ? name : label;
}

function player(element, color, onTurn) {
  const rating = study.headers[`${sides[color].header}Elo`];
  const avatar = make('span', `player-avatar${color === 'b' ? ' dark' : ''}`);
  avatar.append(pieceImage(color, 'k'));
  const copy = make('span', 'player-copy');
  const label = make('span', 'player-name', playerName(color));
  label.dir = 'auto';
  copy.append(label);
  if (rating && rating !== '?') copy.append(make('span', 'player-rating', rating));
  element.replaceChildren(avatar, copy);
  if (onTurn) element.append(make('span', 'turn-tag', 'نوبت حرکت'));
}

function drawBoard() {
  const game = study.game();
  const legal = new Set(selected ? game.moves({ square: selected, verbose: true }).map(move => move.to) : []);
  const ranks = flipped ? '12345678' : '87654321';
  const files = flipped ? 'hgfedcba' : 'abcdefgh';
  const board = $('board');
  const focus = board.contains(document.activeElement) ? document.activeElement.dataset.square : null;
  const last = study.current.move;
  const check = game.inCheck();
  const fragment = document.createDocumentFragment();
  for (const [row, rank] of [...ranks].entries()) {
    for (const [col, file] of [...files].entries()) {
      const square = file + rank;
      const piece = game.get(square);
      const button = make('button', `square${(row + col) % 2 ? ' dark' : ''}`);
      button.type = 'button';
      button.dataset.square = square;
      button.tabIndex = square === (focus || selected || (flipped ? 'h1' : 'a8')) ? 0 : -1;
      button.setAttribute('aria-label', piece ? `${square}، ${pieceNames[piece.type]} ${piece.color === 'w' ? 'سفید' : 'سیاه'}` : square);
      button.setAttribute('aria-pressed', square === selected);
      if (square === last?.from || square === last?.to) button.classList.add('last');
      if (square === selected) button.classList.add('selected');
      if (legal.has(square)) button.classList.add('legal', ...(piece ? ['capture'] : []));
      if (piece?.type === 'k' && piece.color === game.turn() && check) button.classList.add('checked');
      if (piece) {
        const image = pieceImage(piece.color, piece.type);
        image.draggable = piece.color === game.turn();
        button.append(image);
      }
      if (col === 0) button.append(make('span', 'rank', rank));
      if (row === 7) button.append(make('span', 'file', file));
      fragment.append(button);
    }
  }
  board.replaceChildren(fragment);
  if (focus) board.querySelector(`[data-square="${focus}"]`)?.focus({ preventScroll: true });
  player($('top-player'), flipped ? 'w' : 'b', (flipped ? 'w' : 'b') === game.turn());
  player($('bottom-player'), flipped ? 'b' : 'w', (flipped ? 'b' : 'w') === game.turn());
  drawArrow();
}

function drawArrow() {
  const arrows = $('arrows');
  arrows.replaceChildren();
  const move = liveLines[0]?.pv[0];
  if (!settings.arrows || !settings.enabled || !move) return;
  const point = square => {
    const file = square.charCodeAt(0) - 97;
    const rank = Number(square[1]) - 1;
    return flipped ? [7.5 - file, rank + .5] : [file + .5, 7.5 - rank];
  };
  const [x1, y1] = point(move.slice(0, 2));
  const [x2, y2] = point(move.slice(2, 4));
  const length = Math.hypot(x2 - x1, y2 - y1);
  const dx = (x2 - x1) / length;
  const dy = (y2 - y1) / length;
  const ex = x2 - dx * .28;
  const ey = y2 - dy * .28;
  const bx = ex - dx * .38;
  const by = ey - dy * .38;
  const tail = `M${x1} ${y1}L${bx} ${by}`;
  const tip = `M${ex} ${ey}L${bx - dy * .22} ${by + dx * .22}L${bx + dy * .22} ${by - dx * .22}Z`;
  const group = svg('g', { opacity: '.82', color: '#13887d' });
  group.append(svg('path', { d: tail, stroke: '#c4f9e3', 'stroke-width': '.21' }), svg('path', { d: tip, fill: '#13887d', stroke: '#c4f9e3', 'stroke-width': '.07' }), svg('path', { d: tail, 'stroke-width': '.14' }));
  arrows.append(group);
}

function drawEval() {
  const score = settings.enabled ? liveLines[0] || scores.get(study.current) : scores.get(study.current);
  const share = score ? Math.max(.035, Math.min(.965, whiteShare(score))) : .5;
  const bar = $('eval-bar');
  bar.hidden = !settings.bar;
  bar.closest('.board-stage').classList.toggle('no-eval', !settings.bar);
  bar.classList.toggle('flipped', flipped);
  bar.classList.toggle('dark-ahead', share < .5);
  $('eval-fill').style.height = `${share * 100}%`;
  $('eval-number').textContent = scoreLabel(score);
  bar.setAttribute('aria-label', `ارزیابی موقعیت ${scoreLabel(score)}`);
}

function drawMoves(keepVisible = false) {
  const list = $('moves-list');
  const scroll = list.scrollTop;
  const focusPly = list.contains(document.activeElement) ? document.activeElement.dataset.ply : null;
  const rows = new Map();
  const fragment = document.createDocumentFragment();
  for (const node of study.line.slice(1)) {
    const { color, piece, san, before } = node.move;
    const number = before.split(' ').at(-1);
    if (!rows.has(number)) {
      const row = make('div', 'move-row');
      row.append(make('span', 'move-number', number), make('span'), make('span'));
      rows.set(number, row);
      fragment.append(row);
    }
    const button = make('button', 'move-button');
    button.type = 'button';
    button.dataset.ply = node.ply;
    const start = node === study.current;
    button.classList.toggle('selected', start);
    if (start) button.setAttribute('aria-current', 'step');
    button.append(pieceImage(color, piece), make('span', 'san', san));
    const grade = reviewGrade(node, scores);
    if (grade) {
      const mark = make('span', `move-mark ${grade.key}`, grade.mark);
      mark.title = grade.label;
      button.append(mark);
    }
    if (node.parent.children.length > 1) button.title = `${san}، چند ادامه`;
    rows.get(number).children[color === 'w' ? 1 : 2].replaceWith(button);
  }
  if (!rows.size) fragment.append(make('div', 'moves-empty', 'مهره‌ها را روی تخته حرکت بده یا یک بازی وارد کن.'));
  list.replaceChildren(fragment);
  list.scrollTop = scroll;
  if (focusPly) list.querySelector(`[data-ply="${focusPly}"]`)?.focus({ preventScroll: true });
  if (keepVisible) {
    const active = list.querySelector('.selected');
    if (active) {
      const bounds = list.getBoundingClientRect();
      const row = active.getBoundingClientRect();
      if (row.bottom > bounds.bottom || row.top < bounds.top) list.scrollTop += row.top - bounds.top - (bounds.height - row.height) / 2;
    } else list.scrollTop = 0;
  }

  const alternatives = study.current.parent?.children.length > 1 ? study.current.parent.children : study.current.children;
  const branches = $('branches');
  branches.hidden = alternatives.length < 2;
  branches.replaceChildren();
  if (alternatives.length > 1) {
    const symbol = make('span');
    symbol.innerHTML = icon('branch');
    branches.append(symbol, make('span', '', 'ادامه‌ها'));
    for (const node of alternatives) {
      const button = make('button', 'branch-button', node.move.san);
      button.type = 'button';
      button.dir = 'ltr';
      if (node === study.current) button.setAttribute('aria-current', 'step');
      button.addEventListener('click', () => go(node));
      branches.append(button);
    }
  }

  const title = study.headers.Event;
  $('game-name').textContent = sampleLoaded ? 'بازی ایتالیایی • نمونه' : title && title !== '?' ? title : 'خط فعال';
  const origin = study.branchOrigin;
  $('branch-origin').hidden = !origin;
  if (origin) {
    const position = $('branch-origin-move');
    const move = origin.move;
    position.dir = move ? 'ltr' : 'rtl';
    position.textContent = move ? `${move.before.split(' ').at(-1)}${move.color === 'w' ? '.' : '…'} ${move.san}` : 'موقعیت شروع';
  }
}

function drawChart() {
  const chart = $('chart');
  chart.querySelectorAll('.dynamic').forEach(element => element.remove());
  const total = study.line.length - 1;
  const points = study.line.map(node => {
    const score = scores.get(node);
    if (!score) return null;
    const cp = score.mate != null ? (whiteShare(score) ? 500 : -500) : Math.max(-500, Math.min(500, score.cp));
    return [total ? node.ply / total * 400 : 0, 37.5 - cp * .063];
  });
  const segments = [];
  let segment = [];
  for (const point of [...points, null]) {
    if (point) segment.push(point);
    else if (segment.length) { segments.push(segment); segment = []; }
  }
  const hasData = points.some(Boolean);
  chart.classList.toggle('has-data', hasData && total > 0);
  $('chart-empty').hidden = hasData;
  for (const group of segments) {
    if (group.length > 1) {
      const path = `M${group.map(point => point.join(' ')).join('L')}`;
      chart.append(svg('path', { d: `${path}L${group.at(-1)[0]} 37.5H${group[0][0]}Z`, class: 'chart-area dynamic' }));
      chart.append(svg('path', { d: path, class: 'chart-line dynamic' }));
    } else {
      chart.append(svg('circle', { cx: group[0][0], cy: group[0][1], r: 2.4, class: 'chart-dot dynamic' }));
    }
  }
  const current = points[study.current.ply];
  if (current) chart.append(svg('path', { d: `M${current[0]} 1V74`, class: 'chart-cursor dynamic' }), svg('circle', { cx: current[0], cy: current[1], r: 3.5, class: 'chart-dot dynamic' }));
  drawMoveReview();
  drawReviewSummary();
}

function drawReviewSummary() {
  const summary = summarizeReview(study.line, scores);
  const achieved = $('review-depth');
  achieved.hidden = !summary.depth;
  if (summary.depth) {
    const { min, max } = summary.depth;
    const range = min === max ? fa.format(max) : `${fa.format(min)} تا ${fa.format(max)}`;
    achieved.textContent = `عمق واقعی مرور ${range}`;
  }
  const official = study.line.at(-1) === study.recordedEnd ? archivedAccuracy : null;
  $('review-summary').hidden = !summary.evaluated && !official;
  if (!summary.evaluated && !official) return;
  const coverage = $('summary-coverage');
  coverage.hidden = summary.evaluated === summary.total;
  coverage.textContent = `${fa.format(summary.evaluated)} از ${fa.format(summary.total)} نیم‌حرکت بررسی شده`;

  for (const [color, id] of [['w', 'summary-white'], ['b', 'summary-black']]) {
    const name = playerName(color);
    const label = sides[color].label;
    const display = make('span', 'summary-player');
    const dot = make('i', `side-dot ${color === 'w' ? 'white-dot' : 'black-dot'}`);
    dot.setAttribute('aria-hidden', 'true');
    const text = make('bdi', '', name);
    text.dir = 'auto';
    display.append(dot, text);
    const header = $(id);
    header.title = name === label ? label : `${name} (${label})`;
    header.setAttribute('aria-label', header.title);
    header.replaceChildren(display);
  }

  const rows = document.createDocumentFragment();
  const addAccuracy = (label, values, format) => {
    const accuracy = make('tr', 'summary-accuracy');
    const title = make('th', '', label);
    title.scope = 'row';
    accuracy.append(title);
    for (const value of values) accuracy.append(make('td', '', value == null ? '—' : format(value)));
    rows.append(accuracy);
  };
  if (official) addAccuracy('دقت Chess.com', [official.w, official.b], value => officialPercent.format(value / 100));
  const showEstimate = summary.evaluated > 0 && (official?.w == null || official?.b == null);
  if (showEstimate) addAccuracy('دقت برآوردی', [summary.w.accuracy, summary.b.accuracy], value => percent.format(value));
  for (const [key, { label, mark }] of Object.entries(grades)) {
    if (!summary.evaluated) break;
    const row = make('tr');
    const heading = make('th');
    heading.scope = 'row';
    const category = make('span', 'summary-category');
    const glyph = make('span', `move-mark ${key}`, mark);
    glyph.setAttribute('aria-hidden', 'true');
    category.append(glyph, make('span', '', label));
    heading.append(category);
    row.append(heading, make('td', '', fa.format(summary.w.counts[key])), make('td', '', fa.format(summary.b.counts[key])));
    rows.append(row);
  }
  $('summary-stats').replaceChildren(rows);
  const note = $('summary-note');
  note.textContent = official
    ? 'دقت Chess.com از آرشیو همان بازی می‌آید. برآورد و شمار حرکت‌ها را Stockfish محاسبه می‌کند.'
    : 'دقت برآوردی از مرور Stockfish به دست می‌آید و به لحظه‌های تعیین‌کننده وزن بیشتری می‌دهد.';
}

function notationSpan(san) {
  const element = make('bdi', 'review-notation', san);
  element.dir = 'ltr';
  return element;
}

function renderMistake(node, before, after) {
  const cached = mistakeNotes.get(after);
  const note = cached?.before === before ? cached.note : annotateMistake(node.move, before, after);
  if (cached?.note !== note) mistakeNotes.set(after, { before, note });

  const panel = make('section', 'mistake-note');
  const evaluation = make('div', 'mistake-evaluation');
  evaluation.title = 'امتیاز مثبت به سود سفید است.';
  for (const [label, score] of [['قبل از حرکت', before], ['بعد از حرکت', after]]) {
    const item = make('span');
    item.append(make('span', '', label), notationSpan(scoreLabel(score)));
    evaluation.append(item);
  }
  panel.append(make('h3', '', 'چرا این حرکت ضعیف بود؟'), make('p', '', note.reason), evaluation);
  if (!note.reply) return panel;

  const response = make('div', 'review-detail-line mistake-response');
  response.append(make('strong', '', 'بهترین پاسخ حریف'), notationSpan(note.reply.san));
  const continuation = make('bdi', 'mistake-notation', note.reply.notation);
  continuation.dir = 'ltr';
  const button = make('button', 'mistake-open', 'دیدن پاسخ روی تخته');
  button.type = 'button';
  button.addEventListener('click', () => openVariation(after.pv));
  panel.append(response, make('p', '', note.reply.explanation), continuation);
  const actualReply = study.line[node.ply + 1]?.move;
  if (actualReply) {
    const played = make('div', 'review-detail-line mistake-actual');
    if (uci(actualReply) === after.pv[0]) played.textContent = 'در خط فعلی هم حریف همین پاسخ را می‌دهد.';
    else played.append(make('span', '', 'پاسخ حریف در خط فعلی'), notationSpan(actualReply.san));
    panel.append(played);
  }
  panel.append(button);
  return panel;
}

function drawMoveReview() {
  const node = study.current;
  const grade = reviewGrade(node, scores);
  const element = $('move-grade');
  element.hidden = !grade;
  if (!grade) return;
  const before = scores.get(node.parent);
  if (!reviewNotes.has(before)) reviewNotes.set(before, annotateVariation(node.parent.fen, before.pv));
  const recommendation = reviewNotes.get(before);
  const played = make('div', 'review-detail-line');
  played.append(make('span', `move-mark ${grade.key}`, grade.mark), make('strong', '', grade.label), make('span', 'review-played', 'حرکت بازی'), notationSpan(node.move.san));
  element.replaceChildren(played);
  if (['inaccuracy', 'mistake', 'blunder'].includes(grade.key)) element.append(renderMistake(node, before, scores.get(node)));
  if (grade.sacrifice) {
    const { piece, square } = grade.sacrifice;
    const reason = make('p', 'review-explanation brilliant-explanation');
    reason.append(document.createTextNode(`در ادامهٔ Stockfish، حریف ${pieceNames[piece]} را در `), notationSpan(square),
      document.createTextNode(' می‌گیرد و قربانی‌کننده جبران کافی دارد.'));
    element.append(reason);
  }
  if (!recommendation) return;
  if (grade.key !== 'best' && !grade.best) {
    const suggested = make('div', 'review-detail-line review-suggestion');
    suggested.append(make('strong', '', 'پیشنهاد Stockfish'), notationSpan(recommendation.san));
    element.append(suggested);
  }
  element.append(make('p', 'review-explanation', recommendation.explanation));
}

function drawControls() {
  const { ply } = study.current;
  const total = study.line.length - 1;
  for (const name of ['first', 'prev']) action(name).disabled = ply === 0;
  for (const name of ['next', 'last']) action(name).disabled = ply === total;
  const play = action('play');
  play.disabled = total === 0;
  play.innerHTML = icon(playback ? 'pause' : 'play');
  play.title = playback ? 'توقف پخش' : 'پخش حرکت‌ها';
  play.setAttribute('aria-label', play.title);
  $('ply-counter').textContent = total ? `${fa.format(ply)} از ${fa.format(total)} نیم‌حرکت` : 'موقعیت شروع';
  action('review').disabled = total === 0 && !review;
  action('review').textContent = review ? 'توقف مرور' : 'مرور کامل';
  $('engine-toggle').setAttribute('aria-checked', settings.enabled);
}

function status(value, style = '') {
  $('engine-status').textContent = value;
  $('engine-status').className = `engine-status ${style}`;
}

function drawEngine(message) {
  const rows = $('engine-lines');
  const focus = rows.contains(document.activeElement) ? document.activeElement.dataset.rank : null;
  const fragment = document.createDocumentFragment();
  for (const line of liveLines) {
    if (!line.pv.length) continue;
    const key = line.pv.slice(0, 6).join(' ');
    if (!liveNotes.has(key)) liveNotes.set(key, annotateVariation(study.current.fen, line.pv));
    const note = liveNotes.get(key);
    if (!note) continue;
    const button = make('button', 'line');
    button.type = 'button';
    button.dataset.rank = line.rank;
    button.title = 'باز کردن این ادامه روی تخته';
    const symbol = make('span');
    symbol.innerHTML = icon('branch');
    const copy = make('span', 'line-copy');
    const headline = make('span', 'line-headline');
    headline.append(make('span', 'notation', note.notation));
    if (line.rank === 1) headline.append(make('span', 'line-best', 'پیشنهاد اول'));
    const explanation = make('span', 'line-explanation', note.explanation);
    explanation.dir = 'rtl';
    copy.append(headline, explanation);
    button.append(make('strong', '', scoreLabel(line)), copy, symbol);
    fragment.append(button);
  }
  if (!fragment.childNodes.length) fragment.append(make('div', 'line-placeholder', message || 'در انتظار ادامه‌های پیشنهادی…'));
  rows.replaceChildren(fragment);
  if (focus) rows.querySelector(`[data-rank="${focus}"]`)?.focus({ preventScroll: true });
  $('engine-depth').textContent = `عمق واقعی ${liveLines[0]?.depth ? fa.format(liveLines[0].depth) : '—'}`;
  drawEval();
  drawArrow();
}

async function updateEngine({ preserveLines = false } = {}) {
  clearTimeout(liveDepthTimer);
  liveDepthTimer = null;
  const token = ++liveToken;
  if (!preserveLines || !settings.enabled) {
    liveLines = [];
    liveNotes.clear();
  }
  if (!settings.enabled) {
    liveEngine?.cancel();
    status('موتور خاموش است');
    drawEngine('برای دیدن ادامه‌ها تحلیل زنده را روشن کن.');
    return;
  }
  const game = study.game();
  const terminal = terminalScore(game, study.current);
  if (terminal) {
    liveEngine?.cancel();
    liveLines = [terminal];
    status(game.isCheckmate() ? 'کیش و مات' : 'موقعیت مساوی');
    drawEngine(game.isCheckmate() ? 'شاه مات شده است.' : 'این موقعیت مساوی است.');
    return;
  }
  status('در حال تحلیل', 'active');
  drawEngine();
  const accept = lines => {
    if (token !== liveToken || !lines?.length) return;
    liveLines = lines.sort((a, b) => a.rank - b.rank);
    drawEngine();
  };
  try {
    if (!liveEngine?.worker) liveEngine = new Engine();
    const depth = settings.depth;
    const duration = 6500 + 2000 * Math.max(0, depth - 20);
    const result = await liveEngine.search(positionCommand(study, study.current), game.turn(), {
      depth, lines: settings.lines, duration, onUpdate: accept,
    });
    if (token !== liveToken || !result) return;
    accept(result);
    status(result.length ? 'تحلیل انجام شد' : 'نتیجه‌ای به دست نیامد', result.length ? 'active' : 'error');
  } catch {
    if (token !== liveToken) return;
    status('موتور در دسترس نیست', 'error');
    drawEngine('تحلیل زنده را خاموش و دوباره روشن کن.');
  }
}

function repaint(keepVisible = false) {
  drawBoard();
  drawMoves(keepVisible);
  drawChart();
  drawControls();
  void updateEngine();
}

function stopPlayback() {
  clearInterval(playback);
  playback = null;
}

function go(node, stop = true) {
  if (!node) return;
  if (stop) stopPlayback();
  selected = null;
  const previousLine = study.line;
  study.select(node);
  if (study.line !== previousLine) invalidateReview();
  repaint(true);
}

function step(offset, stop = true) {
  go(study.line[study.current.ply + offset], stop);
}

function togglePlayback() {
  if (playback) { stopPlayback(); drawControls(); return; }
  if (study.line.length < 2) return;
  if (study.current === study.line.at(-1)) go(study.root);
  playback = setInterval(() => {
    step(1, false);
    if (study.current === study.line.at(-1)) { stopPlayback(); drawControls(); }
  }, 900);
  drawControls();
}

function toast(message) {
  clearTimeout(toastTimer);
  $('toast').textContent = message;
  $('toast').hidden = false;
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 2600);
}

function stopReview() {
  if (!review) return;
  review.engine.destroy();
  review = null;
  $('review-status').textContent = 'مرور متوقف شد';
  drawControls();
}

function invalidateReview() {
  stopReview();
  $('review-status').textContent = 'ارزیابی موقعیت‌ها در طول بازی';
}

async function startReview() {
  if (review) { stopReview(); return; }
  if (study.line.length < 2) return;
  let engine;
  try { engine = new Engine(); } catch { $('review-status').textContent = 'موتور در دسترس نیست'; return; }
  const currentStudy = study;
  const line = [...study.line];
  const target = settings.reviewDepth;
  const duration = reviewBudgets[target];
  const task = { engine };
  review = task;
  drawControls();
  try {
    for (const [index, node] of line.entries()) {
      if (review !== task) return;
      $('review-status').textContent = `ارزیابی ${fa.format(index + 1)} از ${fa.format(line.length)} موقعیت تا عمق ${fa.format(target)}`;
      const previous = scores.get(node);
      const previousDepth = previous?.depth ?? 0;
      if (previous?.terminal || previousDepth >= target) continue;
      const game = currentStudy.game(node);
      const terminal = terminalScore(game, node);
      const result = terminal ? { ...terminal, terminal: true }
        : (await engine.search(positionCommand(currentStudy, node), game.turn(), { depth: target, duration }))?.[0];
      if (review !== task) return;
      if (!result) throw new Error('Review result missing');
      if (!result.terminal && result.depth < previousDepth) continue;
      scores.set(node, result);
      if (index % 2 === 0 || node === study.current) {
        drawChart(); drawMoves(); drawEval();
      }
    }
    $('review-status').textContent = `${fa.format(line.length - 1)} نیم‌حرکت بررسی شد`;
  } catch {
    if (review === task) $('review-status').textContent = 'مرور کامل نشد. دوباره تلاش کن.';
  } finally {
    engine.destroy();
    if (review === task) { review = null; drawControls(); drawChart(); drawMoves(); drawEval(); }
  }
}

function loadSampleScores() {
  const sample = study;
  const nodes = [...sample.line];
  fetch('./sample-review.json').then(response => response.ok ? response.json() : null).then(evaluations => {
    if (sample !== study || !Array.isArray(evaluations)) return;
    for (const [index, node] of nodes.entries()) {
      if (!evaluations[index]) break;
      if (!scores.has(node)) scores.set(node, { ...evaluations[index], depth: 11 });
    }
    drawMoves(); drawChart(); drawEval();
  }).catch(() => {});
}

function loadStudy(next, { isSample = false, accuracy = null } = {}) {
  stopReview();
  stopPlayback();
  study = next;
  sampleLoaded = isSample;
  archivedAccuracy = accuracy;
  scores = new Map();
  selected = null;
  flipped = false;
  $('review-status').textContent = 'ارزیابی موقعیت‌ها در طول بازی';
  repaint(true);
  if (isSample) loadSampleScores();
}

function playMove(from, to, promotion) {
  const line = study.line;
  const node = study.play(from, to, promotion);
  if (!node) return false;
  if (study.line !== line) invalidateReview();
  go(node);
  return true;
}

function tryMove(from, to) {
  const game = study.game();
  const moves = game.moves({ square: from, verbose: true }).filter(move => move.to === to);
  if (!moves.length) return false;
  if (!moves[0].promotion) return playMove(from, to);
  pendingPromotion = { from, to };
  const options = $('promotion-options');
  options.replaceChildren();
  for (const type of ['q', 'r', 'b', 'n']) {
    const button = make('button');
    button.type = 'button';
    button.setAttribute('aria-label', pieceNames[type]);
    button.append(pieceImage(game.turn(), type));
    button.addEventListener('click', () => {
      const request = pendingPromotion;
      $('promotion-dialog').close();
      if (request) playMove(request.from, request.to, type);
    });
    options.append(button);
  }
  $('promotion-dialog').showModal();
  return true;
}

function selectSquare(square) {
  if (selected === square) selected = null;
  else if (selected && tryMove(selected, square)) return;
  else {
    const game = study.game();
    selected = game.get(square)?.color === game.turn() ? square : null;
  }
  stopPlayback();
  drawControls();
  drawBoard();
}

function variation(rank) {
  openVariation(liveLines.find(item => item.rank === rank)?.pv);
}

function openVariation(pv) {
  if (!pv?.length) return;
  let node = study.current;
  const game = study.game();
  let first = null;
  for (const move of pv.slice(0, 6)) {
    try { node = study.append(node, game.move({ from: move.slice(0, 2), to: move.slice(2, 4), promotion: move[4] })); }
    catch { break; }
    first ??= node;
  }
  if (!first) return;
  const previousLine = study.line;
  study.select(node);
  if (study.line !== previousLine) invalidateReview();
  go(first);
}

function exportGame() {
  const blob = new Blob([study.exportPgn()], { type: 'application/x-chess-pgn;charset=utf-8' });
  const link = make('a');
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = 'didban-analysis.pgn';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function copyFen() {
  try { await navigator.clipboard.writeText(study.current.fen); toast('موقعیت FEN کپی شد.'); }
  catch { openImport('pgn', study.current.fen); $('import-text').select(); }
}

function setImportBusy(busy) {
  $('import-link-fields').disabled = busy;
  $('import-submit').disabled = busy;
  $('import-progress').hidden = !busy;
}

function cancelChesscomImport() {
  importRequest?.abort();
  importRequest = null;
  setImportBusy(false);
}

function setImportMode(mode) {
  cancelChesscomImport();
  importMode = mode;
  const isLink = mode === 'link';
  $('import-link-fields').hidden = !isLink;
  $('import-pgn-fields').hidden = isLink;
  $('import-file-button').hidden = isLink;
  $('import-error').hidden = true;
  action('import-link').setAttribute('aria-pressed', isLink);
  action('import-pgn').setAttribute('aria-pressed', !isLink);
  $('import-submit').textContent = isLink ? 'دریافت و باز کردن بازی' : 'باز کردن روی تخته';
}

function openImport(mode = 'link', value = '') {
  $('chesscom-url').value = '';
  $('chesscom-user').value = chesscomUsername;
  $('forget-chesscom-user').hidden = !chesscomUsername;
  $('chesscom-month').value = '';
  $('import-text').value = value;
  setImportMode(mode);
  $('import-dialog').showModal();
  $(mode === 'link' ? 'chesscom-url' : 'import-text').focus();
}

function showImportError(message) {
  $('import-error').textContent = message;
  $('import-error').hidden = false;
}

function openImportedGame(next, { reviewImmediately = false, accuracy = null } = {}) {
  cancelChesscomImport();
  $('import-dialog').close();
  loadStudy(next, { accuracy });
  toast('بازی روی تخته باز شد.');
  if (reviewImmediately) void startReview();
}

async function importChesscomGame() {
  const username = $('chesscom-user').value.trim();
  const month = $('chesscom-month').value;
  const request = new AbortController();
  const messages = {
    'invalid-link': 'لینک مستقیم یک بازی زنده یا روزانهٔ Chess.com را وارد کن.',
    'invalid-user': 'نام کاربری یکی از بازیکنان را وارد کن.',
    'invalid-month': 'ماه میلادی پایان بازی را بررسی کن.',
    'unknown-user': 'آرشیوی برای این نام کاربری پیدا نشد. املای نام را بررسی کن.',
    'rate-limit': 'Chess.com درخواست‌های زیادی دریافت کرده است. کمی بعد دوباره امتحان کن.',
    'unavailable': 'ارتباط با آرشیو Chess.com برقرار نشد. دوباره امتحان کن یا فایل بازی را وارد کن.',
    'unsupported': 'این لینک به گونه‌ای از شطرنج اشاره دارد که تخته پشتیبانی نمی‌کند.',
    'missing-pgn': 'حرکت‌های این بازی هنوز در آرشیو Chess.com در دسترس نیستند.',
    'not-found': month ? 'بازی در ماه انتخابی پیدا نشد. نام بازیکن و ماه پایان بازی را بررسی کن.' : `بازی در ${fa.format(recentArchiveCount)} آرشیو ماهانهٔ اخیر پیدا نشد. نام بازیکن را بررسی کن یا ماه پایان بازی را وارد کن.`,
  };
  try {
    const game = parseChesscomGameUrl($('chesscom-url').value);
    importRequest = request;
    $('import-progress').textContent = 'در حال دریافت فهرست آرشیوها…';
    setImportBusy(true);
    const { pgn, accuracy } = await findChesscomGame(game, username, {
      month, signal: request.signal,
      onProgress: (index, total) => { $('import-progress').textContent = `در حال بررسی آرشیو ${fa.format(index)} از ${fa.format(total)}…`; },
    });
    if (importRequest !== request || !$('import-dialog').open) return;
    const next = Study.from(pgn);
    chesscomUsername = username;
    try { localStorage.setItem(usernameStorageKey, username); } catch {}
    openImportedGame(next, { reviewImmediately: true, accuracy });
  } catch (error) {
    if (request.signal.aborted || !$('import-dialog').open) return;
    showImportError(messages[error.code] || 'حرکت‌های دریافت‌شده از Chess.com قابل خواندن نیستند.');
  } finally {
    if (importRequest === request) cancelChesscomImport();
  }
}

const handlers = {
  import: () => openImport(),
  'import-link': () => setImportMode('link'),
  'import-pgn': () => setImportMode('pgn'),
  'forget-chesscom-user': () => {
    chesscomUsername = '';
    try { localStorage.removeItem(usernameStorageKey); } catch {}
    $('chesscom-user').value = '';
    $('forget-chesscom-user').hidden = true;
    $('chesscom-user').focus();
  },
  new: () => loadStudy(new Study()),
  'return-branch': () => {
    const origin = study.returnToBranchOrigin();
    if (!origin) return;
    invalidateReview();
    go(origin);
  },
  sample: () => { cancelChesscomImport(); $('import-dialog').close(); loadStudy(Study.from(SAMPLE), { isSample: true }); },
  settings: () => $('settings-dialog').showModal(),
  close: target => {
    const dialog = target.closest('dialog');
    if (dialog === $('import-dialog')) cancelChesscomImport();
    dialog.close();
  },
  flip: () => { flipped = !flipped; drawBoard(); drawEval(); },
  copy: copyFen,
  export: exportGame,
  review: startReview,
  first: () => go(study.root),
  prev: () => step(-1),
  play: togglePlayback,
  next: () => step(1),
  last: () => go(study.line.at(-1)),
  engine: () => { settings.enabled = !settings.enabled; drawControls(); void updateEngine(); },
};

document.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  const { action: command, square, ply, rank } = button.dataset;
  if (command) handlers[command](button);
  else if (square) selectSquare(square);
  else if (ply) go(study.line[Number(ply)]);
  else if (rank) variation(Number(rank));
});

$('board').addEventListener('dragstart', event => {
  const image = event.target;
  if (!image.draggable) return;
  dragFrom = image.closest('[data-square]')?.dataset.square;
  if (dragFrom) event.dataTransfer.setData('text/plain', dragFrom);
});
$('board').addEventListener('dragover', event => { if (dragFrom) event.preventDefault(); });
$('board').addEventListener('drop', event => {
  if (!dragFrom) return;
  event.preventDefault();
  const square = event.target.closest('[data-square]')?.dataset.square;
  if (square) tryMove(dragFrom, square);
  dragFrom = null;
});
document.addEventListener('dragend', () => { dragFrom = null; });

document.addEventListener('keydown', event => {
  if (event.ctrlKey || event.metaKey || event.altKey || document.querySelector('dialog[open]')) return;
  if (event.target.matches?.('input, select, textarea, [contenteditable]')) return;
  const key = event.key;
  const arrows = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -8, ArrowDown: 8 };
  if (event.target.dataset.square && key in arrows) {
    event.preventDefault();
    const squares = [...$('board').children];
    const selectedIndex = squares.indexOf(event.target);
    const target = squares[selectedIndex + arrows[key]];
    const crossingEdge = Math.abs(arrows[key]) === 1 && target && Math.floor(squares.indexOf(target) / 8) !== Math.floor(selectedIndex / 8);
    if (target && !crossingEdge) { event.target.tabIndex = -1; target.tabIndex = 0; target.focus(); }
  } else if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) {
    event.preventDefault();
    const commands = { ArrowLeft: 'prev', ArrowRight: 'next', Home: 'first', End: 'last' };
    handlers[commands[key]]();
  }
});

$('chart').addEventListener('click', event => {
  if (!$('chart').classList.contains('has-data')) return;
  const rect = $('chart').getBoundingClientRect();
  const ply = Math.max(0, Math.min(study.line.length - 1, Math.round((event.clientX - rect.left) / rect.width * (study.line.length - 1))));
  go(study.line[ply]);
});

$('import-form').addEventListener('submit', event => {
  event.preventDefault();
  if (importRequest) return;
  $('import-error').hidden = true;
  if (importMode === 'link') { void importChesscomGame(); return; }
  try {
    openImportedGame(Study.from($('import-text').value));
  } catch {
    showImportError('متن بازی معتبر نیست. قالب PGN یا FEN را بررسی کن.');
  }
});
$('import-dialog').addEventListener('cancel', cancelChesscomImport);
$('import-file').addEventListener('change', async event => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    if (file.size > 2_000_000) throw new Error('File too large');
    $('import-text').value = await file.text();
    $('import-error').hidden = true;
  } catch {
    showImportError('فایل قابل خواندن نیست یا بیش از ۲ مگابایت است.');
  } finally { event.target.value = ''; }
});
$('promotion-dialog').addEventListener('close', () => { pendingPromotion = null; });

for (const [id, key] of Object.entries({ 'lines-setting': 'lines', 'arrow-setting': 'arrows', 'bar-setting': 'bar' })) {
  const field = $(id);
  if (field.type === 'checkbox') field.checked = settings[key];
  else field.value = settings[key];
  field.addEventListener('change', () => {
    settings[key] = field.type === 'checkbox' ? field.checked : Number(field.value);
    if (field.type === 'checkbox') { drawEval(); drawArrow(); }
    else void updateEngine();
  });
}

const liveDepthRange = $('live-depth-range');
const liveDepthSetting = $('depth-setting');
function showLiveDepthTarget() {
  const label = fa.format(settings.depth);
  liveDepthRange.value = settings.depth;
  liveDepthSetting.value = settings.depth;
  liveDepthRange.setAttribute('aria-valuetext', label);
  $('live-depth-value').value = label;
}
function setLiveDepth(event) {
  const depth = Number(event.target.value);
  if (depth === settings.depth) return;
  settings.depth = depth;
  showLiveDepthTarget();
  clearTimeout(liveDepthTimer);
  liveDepthTimer = setTimeout(() => { void updateEngine({ preserveLines: true }); }, 140);
}
showLiveDepthTarget();
liveDepthRange.addEventListener('input', setLiveDepth);
liveDepthSetting.addEventListener('change', setLiveDepth);

$('review-depth-setting').value = settings.reviewDepth;
$('review-depth-setting').addEventListener('change', event => { settings.reviewDepth = Number(event.target.value); });

study.select(study.line[13]);
repaint(true);
loadSampleScores();
