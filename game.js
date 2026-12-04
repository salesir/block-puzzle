/* ===============================================================
   Wood Block Puzzle
   9x9 board. Place pieces, fill a row / column / 3x3 box to clear.
   No timer, no lives, unlimited undo.
   =============================================================== */
'use strict';

var SIZE = 9;
var SAVE_KEY = 'woodblock.save.v1';
var PREF_KEY = 'woodblock.prefs.v1';
var MAX_UNDO = 300;
var TEXT_SIZES = [18, 20, 23];

var THEMES = [
  { cls: '',           name: 'Light', icon: '\u2600' },
  { cls: 'theme-dark', name: 'Dark',  icon: '\u263E' },
  { cls: 'theme-bold', name: 'Bold',  icon: '\u25D1' }
];

/* ---------------- shape library ---------------- */

function shapeKey(cells) {
  return cells.map(function (c) { return c.join(','); }).join(' ');
}

function normalize(cells) {
  var minR = Math.min.apply(null, cells.map(function (c) { return c[0]; }));
  var minC = Math.min.apply(null, cells.map(function (c) { return c[1]; }));
  return cells
    .map(function (c) { return [c[0] - minR, c[1] - minC]; })
    .sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; });
}

function rotateCells(cells) {
  return normalize(cells.map(function (c) { return [c[1], -c[0]]; }));
}

function rotations(cells) {
  var out = [];
  var cur = normalize(cells);
  for (var i = 0; i < 4; i++) {
    var k = shapeKey(cur);
    var seen = out.some(function (o) { return shapeKey(o) === k; });
    if (!seen) out.push(cur);
    cur = rotateCells(cur);
  }
  return out;
}

/* weight = how often this family shows up; small pieces are common
   on purpose, so the board stays recoverable */
var BASE = [
  { w: 5,  cells: [[0,0]] },
  { w: 10, cells: [[0,0],[0,1]] },
  { w: 9,  cells: [[0,0],[0,1],[0,2]] },
  { w: 11, cells: [[0,0],[0,1],[1,0]] },
  { w: 9,  cells: [[0,0],[0,1],[1,0],[1,1]] },
  { w: 6,  cells: [[0,0],[0,1],[0,2],[0,3]] },
  { w: 7,  cells: [[0,0],[1,0],[2,0],[2,1]] },
  { w: 7,  cells: [[0,1],[1,1],[2,1],[2,0]] },
  { w: 7,  cells: [[0,0],[0,1],[0,2],[1,1]] },
  { w: 4,  cells: [[0,1],[0,2],[1,0],[1,1]] },
  { w: 4,  cells: [[0,0],[0,1],[1,1],[1,2]] },
  { w: 3,  cells: [[0,0],[0,1],[0,2],[0,3],[0,4]] },
  { w: 3,  cells: [[0,1],[1,0],[1,1],[1,2],[2,1]] },
  { w: 4,  cells: [[0,0],[1,0],[2,0],[2,1],[2,2]] },
  { w: 3,  cells: [[0,0],[1,1]] },
  { w: 1,  cells: [[0,0],[0,1],[0,2],[1,0],[1,1],[1,2],[2,0],[2,1],[2,2]] }
];

var PIECES = [];
BASE.forEach(function (b) {
  var rs = rotations(b.cells);
  rs.forEach(function (r) { PIECES.push({ w: b.w / rs.length, cells: r }); });
});
var TOTAL_W = PIECES.reduce(function (s, p) { return s + p.w; }, 0);

function randomShape() {
  var t = Math.random() * TOTAL_W;
  for (var i = 0; i < PIECES.length; i++) {
    t -= PIECES[i].w;
    if (t <= 0) return PIECES[i].cells;
  }
  return PIECES[0].cells;
}

function dims(cells) {
  var h = 0, w = 0;
  cells.forEach(function (c) {
    if (c[0] + 1 > h) h = c[0] + 1;
    if (c[1] + 1 > w) w = c[1] + 1;
  });
  return [h, w];
}

/* ---------------- state ---------------- */

var grid = new Array(SIZE * SIZE).fill(0);
var tray = [null, null, null];
var score = 0;            /* the true score, used by the game */
var shownScore = 0;       /* what the counter reads; cubes pay into it */
var best = 0;
var undoStack = [];
var selected = null;
var preview = null;       /* { map: {idx:true}, ok: bool } */
var flash = [];
var shaking = false;
var hintCells = [];
var cursor = { r: 4, c: 4 };
var showCursor = false;
var gameOver = false;
var doomOn = false;
var drag = null;
var suppressClickUntil = 0;
var prefs = { text: 0, theme: 0 };

function at(r, c) { return r * SIZE + c; }
function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

function reducedMotion() {
  return window.matchMedia &&
         window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/* ---------------- rules ---------------- */

function canPlace(cells, r0, c0) {
  for (var i = 0; i < cells.length; i++) {
    var r = r0 + cells[i][0];
    var c = c0 + cells[i][1];
    if (r < 0 || r >= SIZE || c < 0 || c >= SIZE) return false;
    if (grid[at(r, c)]) return false;
  }
  return true;
}

function anyPlacement(cells) {
  for (var r = 0; r < SIZE; r++) {
    for (var c = 0; c < SIZE; c++) {
      if (canPlace(cells, r, c)) return { r: r, c: c };
    }
  }
  return null;
}

function clearedCells(g) {
  var hits = [];
  var r, c, br, bc, full;

  for (r = 0; r < SIZE; r++) {
    full = true;
    for (c = 0; c < SIZE; c++) if (!g[at(r, c)]) { full = false; break; }
    if (full) for (c = 0; c < SIZE; c++) hits.push(at(r, c));
  }
  for (c = 0; c < SIZE; c++) {
    full = true;
    for (r = 0; r < SIZE; r++) if (!g[at(r, c)]) { full = false; break; }
    if (full) for (r = 0; r < SIZE; r++) hits.push(at(r, c));
  }
  for (br = 0; br < 3; br++) {
    for (bc = 0; bc < 3; bc++) {
      full = true;
      for (r = 0; r < 3; r++) {
        for (c = 0; c < 3; c++) if (!g[at(br * 3 + r, bc * 3 + c)]) full = false;
      }
      if (full) {
        for (r = 0; r < 3; r++) {
          for (c = 0; c < 3; c++) hits.push(at(br * 3 + r, bc * 3 + c));
        }
      }
    }
  }
  /* a cell can sit in a cleared row AND a cleared box - burst it once */
  return hits.filter(function (v, i) { return hits.indexOf(v) === i; });
}

function countClears(g) {
  var n = 0, r, c, br, bc, full;
  for (r = 0; r < SIZE; r++) {
    full = true;
    for (c = 0; c < SIZE; c++) if (!g[at(r, c)]) { full = false; break; }
    if (full) n++;
  }
  for (c = 0; c < SIZE; c++) {
    full = true;
    for (r = 0; r < SIZE; r++) if (!g[at(r, c)]) { full = false; break; }
    if (full) n++;
  }
  for (br = 0; br < 3; br++) {
    for (bc = 0; bc < 3; bc++) {
      full = true;
      for (r = 0; r < 3; r++) {
        for (c = 0; c < 3; c++) if (!g[at(br * 3 + r, bc * 3 + c)]) full = false;
      }
      if (full) n++;
    }
  }
  return n;
}

/* ---------------- tray ---------------- */

function refill() {
  for (var attempt = 0; attempt < 60; attempt++) {
    var t = [
      { cells: randomShape() },
      { cells: randomShape() },
      { cells: randomShape() }
    ];
    var fits = t.some(function (p) { return anyPlacement(p.cells); });
    if (fits) { tray = t; return; }
  }
  tray = [{ cells: [[0, 0]] }, { cells: randomShape() }, { cells: randomShape() }];
}

function movesLeft() {
  return tray.some(function (p) { return p && anyPlacement(p.cells); });
}

/* ---------------- undo ---------------- */

function snapshot() {
  return {
    grid: grid.slice(),
    tray: tray.map(function (p) { return p ? { cells: p.cells } : null; }),
    score: score
  };
}

function pushUndo() {
  undoStack.push(snapshot());
  if (undoStack.length > MAX_UNDO) undoStack.shift();
}

function undo() {
  if (!undoStack.length) { say('Nothing to undo yet.'); return; }
  var s = undoStack.pop();
  grid = s.grid.slice();
  tray = s.tray.map(function (p) { return p ? { cells: p.cells } : null; });
  score = s.score;
  shownScore = score;
  selected = null;
  preview = null;
  hintCells = [];
  flash = [];
  cubes.length = 0;
  resetShelf();
  gameOver = false;
  clearDoom();
  hideOverlay();
  say('Move taken back.');
  render();
  save();
}

/* ---------------- placing ---------------- */

/* Centre the piece on the chosen cell, keep the WHOLE piece on the board,
   then look outward for a spot that fits. Clamping to the board is what
   stops a preview from ever showing a different shape than you hold. */
function targetFor(cells, r, c, radius) {
  var d = dims(cells);
  var h = d[0], w = d[1];
  var baseR = clamp(r - Math.floor((h - 1) / 2), 0, SIZE - h);
  var baseC = clamp(c - Math.floor((w - 1) / 2), 0, SIZE - w);

  if (canPlace(cells, baseR, baseC)) return { r: baseR, c: baseC, ok: true };

  var offs = [];
  for (var dr = -radius; dr <= radius; dr++) {
    for (var dc = -radius; dc <= radius; dc++) offs.push([dr, dc]);
  }
  offs.sort(function (a, b) {
    return (Math.abs(a[0]) + Math.abs(a[1])) - (Math.abs(b[0]) + Math.abs(b[1]));
  });
  for (var i = 0; i < offs.length; i++) {
    var rr = clamp(baseR + offs[i][0], 0, SIZE - h);
    var cc = clamp(baseC + offs[i][1], 0, SIZE - w);
    if (canPlace(cells, rr, cc)) return { r: rr, c: cc, ok: true };
  }
  return { r: baseR, c: baseC, ok: false };
}

function setPreview(slot, r, c, radius) {
  var p = tray[slot];
  if (!p) { clearPreview(); return; }
  var t = targetFor(p.cells, r, c, radius);
  var map = {};
  /* every cell of the piece goes in, fitting or not, so the outline on the
     board is always exactly the shape in your hand */
  p.cells.forEach(function (x) { map[at(t.r + x[0], t.c + x[1])] = true; });
  preview = { map: map, ok: t.ok };
  renderBoard();
}

function clearPreview() {
  if (preview) { preview = null; renderBoard(); }
}

function tryPlace(slot, r, c, radius) {
  if (gameOver) return;
  var p = tray[slot];
  if (!p) return;

  var t = targetFor(p.cells, r, c, radius);
  if (!t.ok) { say('That piece will not fit there.'); return; }

  pushUndo();
  hintCells = [];
  preview = null;

  p.cells.forEach(function (x) { grid[at(t.r + x[0], t.c + x[1])] = 1; });
  score += p.cells.length;
  shownScore += p.cells.length;
  tray[slot] = null;
  selected = null;

  var n = countClears(grid);
  if (n > 0) {
    var hits = clearedCells(grid);
    var bonus = 18 * n * n;
    score += bonus;
    hits.forEach(function (i) { grid[i] = 0; });
    say(n === 1 ? 'Nice! Cleared. +' + bonus
                : 'Wonderful! ' + n + ' cleared at once. +' + bonus, true);

    if (reducedMotion()) {
      shownScore = score;
    } else {
      /* hold them on screen, shake, then break them into cubes */
      flash = hits.slice();
      shaking = true;
      renderBoard();
      setTimeout(function () {
        burst(hits, bonus);
        flash = [];
        shaking = false;
        renderBoard();
      }, 190);
    }
  } else {
    /* Ordinary moves get no commentary. Constant praise for routine
       actions reads as condescending, and none of the big titles do it. */
    say('');
  }

  if (!tray.some(function (x) { return x; })) refill();
  if (score > best) best = score;

  if (!movesLeft()) {
    gameOver = true;
    startDoom();
  }

  render();
  save();
}

/* ---------------- end of game ---------------- */

/* No jump scare. Hold still for half a second, wash a slow red wave down the
   diagonal over every block that is on the board, and only then open the
   dialog - so there is time to see how the board actually ended up. */
function startDoom() {
  if (reducedMotion()) { setTimeout(showOverlay, 600); return; }

  doomOn = true;
  var maxDelay = 0;
  for (var r = 0; r < SIZE; r++) {
    for (var c = 0; c < SIZE; c++) {
      var i = at(r, c);
      if (!grid[i]) continue;
      var d = 500 + (r + c) * 78;        /* pause, then sweep */
      cellEls[i].style.setProperty('--d', d + 'ms');
      if (d > maxDelay) maxDelay = d;
    }
  }
  say('No more room. This is how the board ended up.');
  renderBoard();
  setTimeout(showOverlay, maxDelay + 1200);
}

function clearDoom() {
  doomOn = false;
  for (var i = 0; i < cellEls.length; i++) cellEls[i].style.removeProperty('--d');
}

/* ---------------- hint ---------------- */

function hint() {
  if (gameOver) return;
  var fallback = null;
  for (var s = 0; s < 3; s++) {
    var p = tray[s];
    if (!p) continue;
    for (var r = 0; r < SIZE; r++) {
      for (var c = 0; c < SIZE; c++) {
        if (!canPlace(p.cells, r, c)) continue;
        if (!fallback) fallback = { s: s, r: r, c: c, cells: p.cells };
        var test = grid.slice();
        p.cells.forEach(function (x) { test[at(r + x[0], c + x[1])] = 1; });
        if (countClears(test) > 0) {
          applyHint({ s: s, r: r, c: c, cells: p.cells });
          return;
        }
      }
    }
  }
  if (fallback) applyHint(fallback);
  else say('No room left for these pieces.');
}

function applyHint(h) {
  selected = h.s;
  hintCells = h.cells.map(function (x) { return at(h.r + x[0], h.c + x[1]); });
  say('Try the glowing squares.');
  render();
  setTimeout(function () { hintCells = []; renderBoard(); }, 4000);
}

/* ---------------- elements ---------------- */

var boardEl = document.getElementById('board');
var trayEl = document.getElementById('tray');
var statusEl = document.getElementById('status');
var scoreEl = document.getElementById('score');
var bestEl = document.getElementById('best');
var undoBtn = document.getElementById('undoBtn');
var hintBtn = document.getElementById('hintBtn');
var newBtn = document.getElementById('newBtn');
var textBtn = document.getElementById('textBtn');
var themeBtn = document.getElementById('themeBtn');
var themeIcon = document.getElementById('themeIcon');
var themeName = document.getElementById('themeName');
var overlay = document.getElementById('overlay');
var ovText = document.getElementById('ovText');
var ovUndo = document.getElementById('ovUndo');
var ovNew = document.getElementById('ovNew');
var playfield = document.getElementById('playfield');
var collector = document.getElementById('collector');
var collectorLabel = document.getElementById('collectorLabel');
var ghost = document.getElementById('ghost');
var fxCanvas = document.getElementById('fx');
var fxCtx = fxCanvas.getContext('2d');

var cellEls = [];

/* ===============================================================
   Cleared blocks shake, burst into cubes, fall onto the shelf,
   rest there, then vanish and turn into points.
   =============================================================== */

var cubes = [];
var shelf = { floorY: 0, cols: 0, colW: 18, heights: [], w: 0, h: 0 };
var fxRunning = false;
var collectorTimer = null;
var collectorRun = 0;
var CUBES_PER_CELL = 6;
var GRAVITY = 0.52;

function sizeCanvas() {
  var pf = playfield.getBoundingClientRect();
  var dpr = Math.min(window.devicePixelRatio || 1, 2);
  shelf.w = pf.width;
  shelf.h = pf.height;
  fxCanvas.width = Math.max(1, Math.round(pf.width * dpr));
  fxCanvas.height = Math.max(1, Math.round(pf.height * dpr));
  fxCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

  var col = collector.getBoundingClientRect();
  shelf.floorY = col.top - pf.top + 3;
}

function resetShelf() {
  shelf.heights = [];
  for (var i = 0; i < shelf.cols; i++) shelf.heights[i] = 0;
  if (fxCtx) fxCtx.clearRect(0, 0, shelf.w, shelf.h);
  collector.classList.remove('active');
  collectorLabel.textContent = 'Points land here';
  collectorRun = 0;
}

function themeColour(name) {
  return getComputedStyle(document.body).getPropertyValue(name).trim() || '#8a5a32';
}

function burst(hits, bonus) {
  sizeCanvas();

  var pf = playfield.getBoundingClientRect();
  var sample = cellEls[hits[0]].getBoundingClientRect();
  var size = Math.max(6, sample.width / 3.1);

  shelf.colW = size;
  shelf.cols = Math.max(1, Math.floor(shelf.w / size));
  if (shelf.heights.length !== shelf.cols) resetShelf();

  var total = hits.length * CUBES_PER_CELL;
  var per = bonus / total;
  var top = themeColour('--woodTop');
  var body = themeColour('--wood');

  hits.forEach(function (i) {
    var cr = cellEls[i].getBoundingClientRect();
    for (var k = 0; k < CUBES_PER_CELL; k++) {
      cubes.push({
        x: cr.left - pf.left + Math.random() * Math.max(1, cr.width - size),
        y: cr.top - pf.top + Math.random() * Math.max(1, cr.height - size),
        vx: (Math.random() - 0.5) * 2.6,
        vy: -Math.random() * 3.2 - 0.6,
        rot: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 0.3,
        size: size,
        value: per,
        colour: Math.random() < 0.5 ? top : body,
        state: 'fall',
        col: 0, restAt: 0, wait: 0, pop: 0, popAt: 0
      });
    }
  });

  startFx();
}

function startFx() {
  if (fxRunning) return;
  fxRunning = true;
  requestAnimationFrame(tickFx);
}

function convert(q) {
  shownScore = Math.min(score, shownScore + q.value);
  collectorRun += q.value;
  collector.classList.add('active');
  collectorLabel.textContent = '+' + Math.round(collectorRun);
  paintScore();

  if (collectorTimer) clearTimeout(collectorTimer);
  collectorTimer = setTimeout(function () {
    collector.classList.remove('active');
    collectorLabel.textContent = 'Points land here';
    collectorRun = 0;
  }, 900);
}

function tickFx() {
  var now = performance.now();
  var i, q;

  for (i = cubes.length - 1; i >= 0; i--) {
    q = cubes[i];

    if (q.state === 'fall') {
      q.vy += GRAVITY;
      q.x += q.vx;
      q.y += q.vy;
      q.rot += q.vr;

      if (q.x < 0) { q.x = 0; q.vx = -q.vx * 0.5; }
      if (q.x + q.size > shelf.w) { q.x = shelf.w - q.size; q.vx = -q.vx * 0.5; }

      var col = clamp(Math.floor((q.x + q.size / 2) / shelf.colW), 0, shelf.cols - 1);
      var rest = shelf.floorY - (shelf.heights[col] || 0) - q.size;

      if (q.y >= rest) {
        q.y = rest;
        if (Math.abs(q.vy) > 2.6) {
          q.vy = -q.vy * 0.3;      /* one lively bounce, then it settles */
          q.vx *= 0.6;
          q.vr *= 0.5;
        } else {
          q.vy = 0; q.vx = 0; q.vr = 0;
          q.col = col;
          shelf.heights[col] = (shelf.heights[col] || 0) + q.size * 0.9;
          q.state = 'rest';
          q.restAt = now;
          q.wait = 500 + Math.random() * 500;   /* 0.5 - 1.0s once still */
        }
      }
    } else if (q.state === 'rest') {
      if (now - q.restAt >= q.wait) {
        q.state = 'pop';
        q.popAt = now;
        shelf.heights[q.col] = Math.max(0, shelf.heights[q.col] - q.size * 0.9);
      }
    } else {
      q.pop = (now - q.popAt) / 200;
      if (q.pop >= 1) {
        cubes.splice(i, 1);
        convert(q);
        continue;
      }
    }
  }

  fxCtx.clearRect(0, 0, shelf.w, shelf.h);
  for (i = 0; i < cubes.length; i++) {
    q = cubes[i];
    var s = q.size * (q.state === 'pop' ? (1 - q.pop) : 1);
    if (s <= 0.5) continue;
    fxCtx.save();
    fxCtx.globalAlpha = q.state === 'pop' ? Math.max(0, 1 - q.pop) : 1;
    fxCtx.translate(q.x + q.size / 2, q.y + q.size / 2);
    fxCtx.rotate(q.rot);
    fxCtx.fillStyle = q.colour;
    roundRect(fxCtx, -s / 2, -s / 2, s, s, Math.max(1, s * 0.24));
    fxCtx.fill();
    fxCtx.restore();
  }

  if (cubes.length) {
    requestAnimationFrame(tickFx);
  } else {
    fxRunning = false;
    shownScore = score;      /* never let rounding leave a point behind */
    paintScore();
    resetShelf();
  }
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/* ---------------- rendering ---------------- */

function buildBoard() {
  boardEl.innerHTML = '';
  cellEls = [];
  for (var r = 0; r < SIZE; r++) {
    for (var c = 0; c < SIZE; c++) {
      var d = document.createElement('div');
      var base = 'cell';
      if (r % 3 === 0 && r > 0) base += ' bt';
      if (c % 3 === 0 && c > 0) base += ' bl';
      d.dataset.base = base;
      d.dataset.r = r;
      d.dataset.c = c;
      d.className = base;
      boardEl.appendChild(d);
      cellEls.push(d);
    }
  }
}

function renderBoard() {
  var map = preview ? preview.map : null;
  for (var i = 0; i < cellEls.length; i++) {
    var el = cellEls[i];
    var cls = el.dataset.base;

    if (map && map[i]) {
      /* preview wins over everything, so the shape is never broken up */
      cls += preview.ok ? ' preview' : ' bad';
    } else if (flash.indexOf(i) !== -1) {
      cls += ' flash' + (shaking ? ' shake' : '');
    } else if (grid[i]) {
      cls += ' filled';
      if (doomOn) cls += ' doom';
    } else if (hintCells.indexOf(i) !== -1) {
      cls += ' hint';
    }
    if (showCursor && i === at(cursor.r, cursor.c)) cls += ' cursor';
    if (el.className !== cls) el.className = cls;
  }
}

function pieceGrid(cells) {
  var d = dims(cells);
  var g = document.createElement('div');
  g.className = 'pieceGrid';
  g.style.gridTemplateColumns = 'repeat(' + d[1] + ', var(--pc))';
  var set = {};
  cells.forEach(function (x) { set[x[0] + ',' + x[1]] = true; });
  for (var r = 0; r < d[0]; r++) {
    for (var c = 0; c < d[1]; c++) {
      var b = document.createElement('div');
      b.className = set[r + ',' + c] ? 'pc' : 'pc empty';
      g.appendChild(b);
    }
  }
  return g;
}

/* The tray DOM is rebuilt only when the PIECES change. Rebuilding it on
   selection used to delete the button mid-gesture, which killed dragging. */
var traySig = null;

function renderTray() {
  var sig = tray.map(function (p) { return p ? shapeKey(p.cells) : '-'; }).join('|');

  if (sig !== traySig) {
    traySig = sig;
    trayEl.innerHTML = '';
    for (var s = 0; s < 3; s++) {
      var btn = document.createElement('button');
      btn.className = 'piece';
      btn.dataset.slot = s;
      var p = tray[s];
      if (!p) {
        btn.disabled = true;
        btn.setAttribute('aria-label', 'Empty slot');
      } else {
        btn.appendChild(pieceGrid(p.cells));
        var fits = !!anyPlacement(p.cells);
        btn.setAttribute('aria-label',
          'Piece ' + (s + 1) + ', ' + p.cells.length + ' blocks' +
          (fits ? '' : ', does not fit anywhere'));
      }
      trayEl.appendChild(btn);
    }
  }

  for (var i = 0; i < trayEl.children.length; i++) {
    var b = trayEl.children[i];
    b.classList.toggle('selected', selected === i);
    b.classList.toggle('dragging', !!(drag && drag.active && drag.slot === i));
    if (tray[i]) b.setAttribute('aria-pressed', selected === i ? 'true' : 'false');
  }
}

function paintScore() {
  scoreEl.textContent = Math.round(shownScore);
  bestEl.textContent = best;
}

function render() {
  renderBoard();
  renderTray();
  paintScore();
  undoBtn.disabled = undoStack.length === 0;
  hintBtn.disabled = gameOver;
}

function say(msg, good) {
  statusEl.textContent = msg;
  statusEl.className = 'status' + (good ? ' good' : '');
}

function showOverlay() {
  shownScore = score;
  paintScore();
  ovText.textContent = 'You scored ' + score + '.' +
    (score >= best ? ' That is your best yet!' : ' Your best is ' + best + '.');
  overlay.hidden = false;
  ovNew.focus();
}

function hideOverlay() { overlay.hidden = true; }

/* ---------------- dragging ---------------- */

function cellFromPoint(x, y) {
  var el = document.elementFromPoint(x, y);
  if (!el || !el.dataset || el.dataset.r === undefined) return null;
  return { r: +el.dataset.r, c: +el.dataset.c };
}

function cellSize() {
  var r = cellEls.length ? cellEls[0].getBoundingClientRect() : null;
  return r && r.width ? r.width : 30;
}

function showGhost(slot) {
  var p = tray[slot];
  if (!p) return;
  ghost.innerHTML = '';
  ghost.style.setProperty('--pc', Math.round(cellSize()) + 'px');
  ghost.appendChild(pieceGrid(p.cells));
  ghost.hidden = false;
}

function moveGhost(x, y) {
  ghost.style.transform =
    'translate(' + Math.round(x) + 'px,' + Math.round(y) + 'px) translate(-50%, -50%)';
}

function hideGhost() {
  ghost.hidden = true;
  ghost.innerHTML = '';
}

function selectSlot(s) {
  if (!tray[s]) return;
  selected = s;
  hintCells = [];
  if (!anyPlacement(tray[s].cells)) say('This one will not fit. Try another.');
  else say('Now drop it on the board.');
  render();
}

trayEl.addEventListener('pointerdown', function (e) {
  var btn = e.target.closest ? e.target.closest('.piece') : null;
  if (!btn || btn.disabled) return;
  var s = +btn.dataset.slot;
  selectSlot(s);
  /* lift the piece above the finger on touch, so a thumb never covers it */
  var lift = e.pointerType === 'touch' ? cellSize() * 1.8 + 16 : 0;
  drag = { slot: s, active: false, lift: lift, x0: e.clientX, y0: e.clientY };
});

window.addEventListener('pointermove', function (e) {
  if (!drag) return;

  if (!drag.active) {
    var moved = Math.abs(e.clientX - drag.x0) + Math.abs(e.clientY - drag.y0);
    if (moved < 6) return;          /* a steady tap is not a drag */
    drag.active = true;
    showGhost(drag.slot);
    renderTray();
  }

  var px = e.clientX;
  var py = e.clientY - drag.lift;
  moveGhost(px, py);

  var cell = cellFromPoint(px, py);
  if (cell) setPreview(drag.slot, cell.r, cell.c, 1);
  else clearPreview();
});

window.addEventListener('pointerup', function (e) {
  if (!drag) return;
  var d = drag;
  drag = null;
  hideGhost();

  if (d.active) {
    var cell = cellFromPoint(e.clientX, e.clientY - d.lift);
    suppressClickUntil = Date.now() + 400;
    if (cell) tryPlace(d.slot, cell.r, cell.c, 1);
    else say('Dropped outside the board. The piece is still yours.');
  }
  clearPreview();
  render();
});

window.addEventListener('pointercancel', function () {
  drag = null;
  hideGhost();
  clearPreview();
  render();
});

boardEl.addEventListener('pointermove', function (e) {
  if (drag || selected === null) return;
  if (e.pointerType === 'touch') return;
  var cell = cellFromPoint(e.clientX, e.clientY);
  if (cell) setPreview(selected, cell.r, cell.c, 2);
});

boardEl.addEventListener('pointerleave', clearPreview);

boardEl.addEventListener('click', function (e) {
  if (Date.now() < suppressClickUntil) return;
  if (!e.target.dataset || e.target.dataset.r === undefined) return;
  if (selected === null) { say('Pick one of the three pieces first.'); return; }
  tryPlace(selected, +e.target.dataset.r, +e.target.dataset.c, 2);
});

/* ---------------- keyboard ---------------- */

var CURSOR_KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', ' ', '1', '2', '3'];

boardEl.addEventListener('focus', function () { renderBoard(); });
boardEl.addEventListener('blur', function () {
  showCursor = false; clearPreview(); renderBoard();
});

boardEl.addEventListener('keydown', function (e) {
  var k = e.key;
  var moved = false;
  if (CURSOR_KEYS.indexOf(k) !== -1) showCursor = true;

  if (k === 'ArrowUp')    { cursor.r = Math.max(0, cursor.r - 1); moved = true; }
  if (k === 'ArrowDown')  { cursor.r = Math.min(SIZE - 1, cursor.r + 1); moved = true; }
  if (k === 'ArrowLeft')  { cursor.c = Math.max(0, cursor.c - 1); moved = true; }
  if (k === 'ArrowRight') { cursor.c = Math.min(SIZE - 1, cursor.c + 1); moved = true; }
  if (k === '1' || k === '2' || k === '3') { selectSlot(+k - 1); e.preventDefault(); return; }
  if (k === 'Enter' || k === ' ') {
    if (selected !== null) tryPlace(selected, cursor.r, cursor.c, 2);
    else say('Press 1, 2 or 3 to pick a piece.');
    e.preventDefault();
    return;
  }
  if (moved) {
    e.preventDefault();
    if (selected !== null) setPreview(selected, cursor.r, cursor.c, 1);
    renderBoard();
  }
});

/* ---------------- buttons ---------------- */

undoBtn.addEventListener('click', undo);
hintBtn.addEventListener('click', hint);
ovUndo.addEventListener('click', undo);
ovNew.addEventListener('click', function () { newGame(); });
newBtn.addEventListener('click', function () {
  if (score > 0 && !gameOver && !window.confirm('Start over? This game will be lost.')) return;
  newGame();
});

textBtn.addEventListener('click', function () {
  prefs.text = (prefs.text + 1) % TEXT_SIZES.length;
  applyPrefs();
  savePrefs();
  say('Text size ' + (prefs.text + 1) + ' of ' + TEXT_SIZES.length + '.');
});

themeBtn.addEventListener('click', function () {
  prefs.theme = (prefs.theme + 1) % THEMES.length;
  applyPrefs();
  savePrefs();
  say(THEMES[prefs.theme].name + ' colours.');
});

function applyPrefs() {
  document.documentElement.style.fontSize = TEXT_SIZES[prefs.text] + 'px';
  THEMES.forEach(function (t) {
    if (t.cls) document.body.classList.remove(t.cls);
  });
  var th = THEMES[prefs.theme];
  if (th.cls) document.body.classList.add(th.cls);
  themeIcon.textContent = th.icon;
  themeName.textContent = th.name;
  themeBtn.setAttribute('aria-label', 'Colours: ' + th.name + '. Tap to change.');
  setTimeout(sizeCanvas, 0);
}

/* ---------------- persistence ---------------- */

function save() {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify({
      grid: grid, tray: tray, score: score, best: best,
      undo: undoStack.slice(-40)
    }));
  } catch (err) { /* private mode or file:// - play on without saving */ }
}

function savePrefs() {
  try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); } catch (err) {}
}

function load() {
  try {
    var p = JSON.parse(localStorage.getItem(PREF_KEY) || 'null');
    if (p) {
      prefs.text = p.text | 0;
      /* older saves stored a plain high-contrast flag */
      prefs.theme = typeof p.theme === 'number' ? p.theme : (p.hc ? 2 : 0);
      if (prefs.theme < 0 || prefs.theme >= THEMES.length) prefs.theme = 0;
    }
  } catch (err) {}

  try {
    var s = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null');
    if (!s || !s.grid || s.grid.length !== SIZE * SIZE) return false;
    grid = s.grid.map(function (v) { return v ? 1 : 0; });
    tray = (s.tray || []).slice(0, 3).map(function (p) {
      return p && p.cells ? { cells: p.cells } : null;
    });
    while (tray.length < 3) tray.push(null);
    score = s.score | 0;
    shownScore = score;
    best = s.best | 0;
    undoStack = Array.isArray(s.undo) ? s.undo : [];
    if (!tray.some(function (x) { return x; })) refill();
    return true;
  } catch (err) { return false; }
}

/* ---------------- lifecycle ---------------- */

function newGame() {
  grid = new Array(SIZE * SIZE).fill(0);
  score = 0;
  shownScore = 0;
  undoStack = [];
  selected = null;
  preview = null;
  hintCells = [];
  flash = [];
  cubes.length = 0;
  resetShelf();
  gameOver = false;
  clearDoom();
  refill();
  hideOverlay();
  say('New game. Drag a piece onto the board.');
  render();
  save();
}

window.addEventListener('resize', function () {
  sizeCanvas();
  if (!cubes.length) resetShelf();
});

/* Leaving the tab pauses the animation frames. Rather than let the counter
   sit behind the real score until they come back, pay it all out now. */
document.addEventListener('visibilitychange', function () {
  if (document.hidden && cubes.length) {
    cubes.length = 0;
    resetShelf();
    shownScore = score;
    paintScore();
  }
});

function start() {
  buildBoard();
  /* load BEFORE applying: prefs must be read off disk first, or the saved
     theme and text size are overwritten by the defaults on every visit */
  var resumed = load();
  applyPrefs();
  if (!resumed) {
    refill();
    say('Drag a piece onto the board, or tap it, then tap the board.');
  } else {
    say('Welcome back. Your game is where you left it.');
    if (!movesLeft()) { gameOver = true; showOverlay(); }
  }
  render();
  sizeCanvas();
  resetShelf();
}

start();
