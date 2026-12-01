import { Study, SAMPLE, classifyMove, prettyLine, scoreLabel, terminalScore, uci, whiteShare } from './study.js';
import { Engine, positionCommand } from './engine.js';

const $ = id => document.getElementById(id);
const fa = new Intl.NumberFormat('fa-IR', { useGrouping: false });
const pieceNames = { k: 'شاه', q: 'وزیر', r: 'رخ', b: 'فیل', n: 'اسب', p: 'پیاده' };
const svgNS = 'http://www.w3.org/2000/svg';
const icon = name => `<svg aria-hidden="true"><use href="#i-${name}"/></svg>`;
const action = name => document.querySelector(`[data-action="${name}"]`);

let study = Study.from(SAMPLE);
let sampleLoaded = true;
let scores = new Map();
let flipped = false;
let selected = null;
let pendingPromotion = null;
let playback = null;
let liveEngine = null;
let liveToken = 0;
let liveLines = [];
let review = null;
let reviewDepth = new WeakMap();
let dragFrom = null;
let toastTimer;
const settings = { enabled: true, depth: 15, lines: 3, arrows: true, bar: true };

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

function player(element, color, onTurn) {
  const side = color === 'w' ? 'White' : 'Black';
  const fallback = color === 'w' ? 'سفید' : 'سیاه';
  const name = study.headers[side];
  const rating = study.headers[`${side}Elo`];
  const avatar = make('span', `player-avatar${color === 'b' ? ' dark' : ''}`);
  avatar.append(pieceImage(color, 'k'));
  const copy = make('span', 'player-copy');
  const label = make('span', 'player-name', name && name !== '?' ? name : fallback);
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

function gradeFor(node) {
  const before = scores.get(node.parent);
  const after = scores.get(node);
  if (!before || !after) return null;
  return classifyMove(before, after, node.move.color, before.pv[0] === uci(node.move));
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
    const grade = gradeFor(node);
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
  const grade = gradeFor(study.current);
  const element = $('move-grade');
  element.hidden = !grade;
  if (grade) {
    const before = scores.get(study.current.parent);
    const best = prettyLine(study.current.parent.fen, before.pv, 1);
    const badge = make('span', `move-mark ${grade.key}`, grade.mark);
    const description = make('strong', '', grade.label);
    element.replaceChildren(badge, description);
    if (best && grade.key !== 'best') {
      const notation = make('bdi', '', best);
      notation.dir = 'ltr';
      element.append(make('span', '', 'بهترین ادامه'), notation);
    }
  }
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
    const button = make('button', 'line');
    button.type = 'button';
    button.dataset.rank = line.rank;
    button.title = 'باز کردن این ادامه روی تخته';
    const symbol = make('span');
    symbol.innerHTML = icon('branch');
    button.append(make('strong', '', scoreLabel(line)), make('span', 'notation', prettyLine(study.current.fen, line.pv)), symbol);
    fragment.append(button);
  }
  if (!fragment.childNodes.length) fragment.append(make('div', 'line-placeholder', message || 'در انتظار ادامه‌های پیشنهادی…'));
  rows.replaceChildren(fragment);
  if (focus) rows.querySelector(`[data-rank="${focus}"]`)?.focus({ preventScroll: true });
  $('engine-depth').textContent = `عمق ${liveLines[0]?.depth ? fa.format(liveLines[0].depth) : '—'}`;
  drawEval();
  drawArrow();
}

async function updateEngine() {
  const token = ++liveToken;
  liveLines = [];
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
    const result = await liveEngine.search(positionCommand(study, study.current), game.turn(), {
      depth: settings.depth, lines: settings.lines, duration: 6500, onUpdate: accept,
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
  const task = { engine };
  review = task;
  drawControls();
  try {
    for (const [index, node] of line.entries()) {
      if (review !== task) return;
      $('review-status').textContent = `در حال ارزیابی ${fa.format(index + 1)} از ${fa.format(line.length)} موقعیت`;
      if ((reviewDepth.get(node) || 0) >= 11) continue;
      const game = currentStudy.game(node);
      const terminal = terminalScore(game, node);
      const result = terminal || (await engine.search(positionCommand(currentStudy, node), game.turn(), { depth: 11, duration: 1300 }))?.[0];
      if (review !== task) return;
      if (!result) throw new Error('Review result missing');
      scores.set(node, result);
      reviewDepth.set(node, terminal ? 11 : result.depth);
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
      if (!scores.has(node)) { scores.set(node, evaluations[index]); reviewDepth.set(node, 11); }
    }
    drawMoves(); drawChart(); drawEval();
  }).catch(() => {});
}

function loadStudy(next, isSample = false) {
  stopReview();
  stopPlayback();
  study = next;
  sampleLoaded = isSample;
  scores = new Map();
  reviewDepth = new WeakMap();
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
  const line = liveLines.find(item => item.rank === rank);
  if (!line) return;
  const origin = study.current;
  let node = origin;
  const game = study.game();
  let first = null;
  for (const move of line.pv.slice(0, 6)) {
    try { node = study.append(node, game.move({ from: move.slice(0, 2), to: move.slice(2, 4), promotion: move[4] })); }
    catch { break; }
    first ??= node;
  }
  if (!first) return;
  invalidateReview();
  study.select(node);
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
  catch { $('import-text').value = study.current.fen; $('import-dialog').showModal(); $('import-text').select(); }
}

const handlers = {
  import: () => { $('import-text').value = ''; $('import-error').hidden = true; $('import-dialog').showModal(); },
  new: () => loadStudy(new Study()),
  sample: () => { $('import-dialog').close(); loadStudy(Study.from(SAMPLE), true); },
  settings: () => $('settings-dialog').showModal(),
  close: target => target.closest('dialog').close(),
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
  try {
    const input = $('import-text').value;
    const next = Study.from(input);
    $('import-dialog').close();
    loadStudy(next);
    toast('بازی روی تخته باز شد.');
  } catch {
    $('import-error').textContent = 'متن بازی معتبر نیست. قالب PGN یا FEN را بررسی کن.';
    $('import-error').hidden = false;
  }
});
$('import-file').addEventListener('change', async event => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    if (file.size > 2_000_000) throw new Error('File too large');
    $('import-text').value = await file.text();
    $('import-error').hidden = true;
  } catch {
    $('import-error').textContent = 'فایل قابل خواندن نیست یا بیش از ۲ مگابایت است.';
    $('import-error').hidden = false;
  } finally { event.target.value = ''; }
});
$('promotion-dialog').addEventListener('close', () => { pendingPromotion = null; });

for (const [id, key] of Object.entries({ 'depth-setting': 'depth', 'lines-setting': 'lines', 'arrow-setting': 'arrows', 'bar-setting': 'bar' })) {
  const field = $(id);
  if (field.type === 'checkbox') field.checked = settings[key];
  else field.value = settings[key];
  field.addEventListener('change', () => {
    settings[key] = field.type === 'checkbox' ? field.checked : Number(field.value);
    if (field.type === 'checkbox') { drawEval(); drawArrow(); }
    else void updateEngine();
  });
}

study.select(study.line[13]);
repaint(true);
loadSampleScores();
