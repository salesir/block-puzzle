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
var combo = 0;            /* placements in a row that cleared something */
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
    score: score,
    combo: combo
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
  comboRestore(s.combo || 0);
  gameOver = false;
  clearDoom();
  hideOverlay();
  shout('', false);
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
    combo++;
    var hits = clearedCells(grid);
    var chain = chainMult(combo);        /* 1, 2, 3, 4.5, 6.75 ... */
    var at_once = n > 1 ? 4 : 1;         /* several lines in one move */
    var mult = chain * at_once;
    var bonus = Math.round(18 * n * n * mult);
    score += bonus;
    hits.forEach(function (i) { grid[i] = 0; });

    if (combo >= 2) addRing();
    comboHit(combo, mult);

    if (mult > 1) {
      shout(comboWord(n, combo) + ' x' + trimMult(mult) + '  +' + bonus, true);
      say((n > 1 ? n + ' cleared at once. ' : 'Cleared. ') +
          combo + ' in a row, ' + trimMult(mult) + ' times. Plus ' + bonus + '.');
    } else {
      shout('Cleared  +' + bonus, true);
      say('Cleared. Plus ' + bonus + '.');
    }

    if (reducedMotion()) {
      shownScore = score;
    } else {
      /* hold them on screen, shake, then break them into cubes. The
         multiplier rides along: a bigger payout breaks into more and
         smaller pieces, so a long chain visibly showers the shelf. */
      flash = hits.slice();
      shaking = true;
      renderBoard();
      setTimeout(function () {
        burst(hits, bonus, mult);
        flash = [];
        shaking = false;
        renderBoard();
      }, 190);
    }
  } else {
    /* Ordinary moves get no commentary. Constant praise for routine
       actions reads as condescending, and none of the big titles do it. */
    if (combo >= 2) say('Combo ended.');
    combo = 0;
    comboBreak();
    shout('', false);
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

/* ---------------- combos ----------------
   Clear on consecutive placements and the payout chains: the second is
   worth double, and every one after that is half again on top. Clearing
   more than one line in a single move is worth four times on its own,
   and the two stack. */

function chainMult(c) {
  if (c <= 1) return 1;
  return 2 * Math.pow(1.5, c - 2);
}

/* 4.5 rather than 4.5000000000000001, and 2 rather than 2.0 */
function trimMult(m) {
  return (Math.round(m * 10) / 10).toString();
}

function comboWord(n, c) {
  if (c >= 5) return 'Unstoppable!';
  if (c >= 3) return 'On a roll!';
  if (n > 1) return n + ' at once!';
  return 'Again!';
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
  shout('No more room.', false);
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
var announceEl = document.getElementById('announce');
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
var shelf = { floorY: 0, w: 0, h: 0 };
var fxRunning = false;
var fxLast = 0;
var fxFrame = 0;   /* simulated frames, not wall clock: see tickFx */
var collectorTimer = null;
var collectorRun = 0;

/* Tuned in canvas pixels per 1/60 s frame. The solver runs SUBSTEPS
   smaller steps inside each frame, which is what keeps a deep pile from
   shivering: one big step lets cubes sink into each other, and the
   correction that pushes them back out is what you see as jitter. */
var GRAVITY      = 0.62;
var AIR          = 0.9975;  /* linear drag, per substep */
var SPIN_DRAG    = 0.988;
var WALL_BOUNCE  = 0.42;
var FLOOR_BOUNCE = 0.34;
var CUBE_BOUNCE  = 0.16;
var FRICTION     = 0.30;
var SUBSTEPS     = 3;
var RELAX        = 3;       /* separation passes per substep */
/* A cube counts as still by how far it actually moved this frame, not by
   what its velocity says. In a pile several deep the separation passes
   leave every cube with a little residual velocity for ever, so a test on
   speed had cubes hovering just above the line and a big clear took seven
   seconds to pay out. Distance moved is what the eye is judging anyway. */
var SLEEP_D      = 0.28;    /* px per frame */
var SLEEP_FRAMES = 7;
var MAX_CUBES    = 320;     /* the most one clear may break into */
var LIVE_CAP     = 360;     /* the most that may be in the air at once */
var MAX_LIFE     = 420;     /* frames, after which a cube pays out regardless */

/* Five ways a line can come apart, so the same clear never looks the
   same twice. nextStyle() always steps by at least one, so you can
   never get the same effect back to back. */
var STYLES = ['burst', 'sweep', 'fountain', 'crumble', 'float'];
var BIASES = ['random', 'left', 'right', 'small'];
var styleAt = Math.floor(Math.random() * STYLES.length);
var fxBias = 'random';
var fxBigChip = 1;
var fxCoarse = false;
var fxTight = false;

function nextStyle() {
  styleAt = (styleAt + 1 + Math.floor(Math.random() * (STYLES.length - 1))) % STYLES.length;
  return STYLES[styleAt];
}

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

  /* the badge sits over the middle of the board, in the theme's own ink */
  var b = boardEl.getBoundingClientRect();
  comboCx = b.left - pf.left + b.width / 2;
  comboCy = b.top - pf.top + b.height / 2;
  comboSize = b.width * 0.30;
  comboFont = getComputedStyle(document.body).fontFamily || 'sans-serif';
  var acc = toRgb(themeColour('--accent'));
  comboInk = rgbStr(acc);
  /* The thickness behind the number has to read against the face. Bold's
     accent is pure black, and darkening black gives black, so there the
     thickness goes lighter instead -- the same problem the blocks had. */
  comboInkDim = lumOf(acc) < 70 ? faceTone(acc, true) : faceTone(acc, false);
}

function resetShelf() {
  if (fxCtx) fxCtx.clearRect(0, 0, shelf.w, shelf.h);
  collector.classList.remove('active');
  collectorLabel.textContent = 'Points land here';
  collectorRun = 0;
}

function themeColour(name) {
  return getComputedStyle(document.body).getPropertyValue(name).trim() || '#8a5a32';
}

/* The canvas normalises any colour string for us, so the themes can keep
   using whatever notation reads best in the stylesheet. */
function toRgb(str) {
  fxCtx.fillStyle = '#8a5a32';
  fxCtx.fillStyle = str;
  var s = String(fxCtx.fillStyle);
  if (s.charAt(0) === '#') {
    return [parseInt(s.substr(1, 2), 16), parseInt(s.substr(3, 2), 16), parseInt(s.substr(5, 2), 16)];
  }
  var m = s.match(/[\d.]+/g);
  return m ? [+m[0], +m[1], +m[2]] : [138, 90, 50];
}

function rgbStr(c) {
  return 'rgb(' + c[0] + ',' + c[1] + ',' + c[2] + ')';
}

/* No two chips quite the same shade, which is what stops a pile reading
   as a single brown mass. An absolute step rather than a percentage, so
   it still varies the near-black blocks the Bold theme uses. */
function jitter(rgb, d) {
  var out = [], i, v;
  for (i = 0; i < 3; i++) {
    v = rgb[i] + d;
    out.push(v < 0 ? 0 : (v > 255 ? 255 : Math.round(v)));
  }
  return out;
}

function lumOf(rgb) {
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

/* The lit top and the shaded side of a block. Scaling the colour works
   on the wood themes, but Bold's blocks are all but black and black
   times anything is still black: every face came out the same and the
   cubes rendered as flat silhouettes. Where scaling has nothing to work
   with, step by a fixed amount instead. */
function faceTone(rgb, lit) {
  var out = [], i, v, t;
  for (i = 0; i < 3; i++) {
    v = rgb[i];
    if (lit) {
      t = v * 1.26;
      if (t - v < 40) t = v + 40;
    } else {
      t = v * 0.68;
      if (v - t < 10) t = v - 10;      /* too dark to scale: step down flat */
    }
    out.push(t < 0 ? 0 : (t > 255 ? 255 : Math.round(t)));
  }
  return rgbStr(out);
}

/* How one cleared square breaks up. Mixed sizes are the whole point: a
   pile of identical chips reads as a texture, a pile of chunks and
   crumbs reads as rubble. 6 is a 2x2 chunk plus the 5 slots around it. */
/* How finely a cleared square shatters. A combo multiplier pushes this up:
   the same square breaks into 16 or 25 or 36 pieces instead of 4, so a long
   chain visibly showers the shelf rather than just scoring more. */
function densityGrid(mult) {
  if (mult >= 10) return 6;
  if (mult >= 5.5) return 5;
  if (mult >= 2.8) return 4;
  if (mult >= 1.8) return 3;
  return 0;                 /* 0 means the usual mix */
}

function chipsFor(style, unit, coarse, tight, want) {
  var out = [];
  var i, j;

  if (want > 0) {
    /* An even grid of identical chips piles up like gravel. Vary the size
       and nudge each one off its slot so a combo's finer shatter still
       reads as broken rock rather than as a texture. */
    var base = unit / want;
    for (i = 0; i < want; i++) for (j = 0; j < want; j++) {
      out.push({
        fx: (j + 0.5 + (Math.random() - 0.5) * 0.42) / want,
        fy: (i + 0.5 + (Math.random() - 0.5) * 0.42) / want,
        size: base * (0.78 + Math.random() * 0.38)
      });
    }
    return out;
  }

  var r = Math.random();
  var n;
  /* A row-plus-column-plus-box clear is twenty-odd squares at once. Break
     those into chunks rather than crumbs: a pile that deep takes much
     longer to go quiet, and the crumbs are too small to make out anyway.
     On a phone the shelf is narrow, so the same number of chips heaps up
     far higher -- high enough to bury the line of text above it. Fewer
     and bigger there too. */
  if (coarse)                    n = r < 0.75 ? 4 : 6;
  else if (tight)                n = r < 0.7 ? 4 : 6;
  else if (style === 'fountain') n = r < 0.6 ? 9 : 6;
  else if (style === 'crumble')  n = r < 0.6 ? 4 : 6;
  else                           n = r < 0.34 ? 4 : (r < 0.72 ? 6 : 9);

  if (n === 4) {
    for (i = 0; i < 2; i++) for (j = 0; j < 2; j++) {
      out.push({ fx: (j + 0.5) / 2, fy: (i + 0.5) / 2, size: unit / 2 * 0.94 });
    }
    return out;
  }
  if (n === 9) {
    for (i = 0; i < 3; i++) for (j = 0; j < 3; j++) {
      out.push({ fx: (j + 0.5) / 3, fy: (i + 0.5) / 3, size: unit / 3 * 0.94 });
    }
    return out;
  }
  /* one fat chunk somewhere in the square, crumbs for the rest */
  var qr = Math.random() < 0.5 ? 0 : 1;
  var qc = Math.random() < 0.5 ? 0 : 1;
  out.push({ fx: (qc + 1) / 3, fy: (qr + 1) / 3, size: unit / 3 * 2 * 0.94 });
  for (i = 0; i < 3; i++) for (j = 0; j < 3; j++) {
    if (i >= qr && i <= qr + 1 && j >= qc && j <= qc + 1) continue;
    out.push({ fx: (j + 0.5) / 3, fy: (i + 0.5) / 3, size: unit / 3 * 0.94 });
  }
  return out;
}

function launch(style, q, ox, oy, idx) {
  var sp, nx, ny, len;
  /* Thrown-up chips are the whole charm of a single line going, but on a
     twenty-square clear the same throw keeps ninety bodies in the air and
     churning for seven seconds. Same shapes, less energy. */
  var lift = fxCoarse ? 0.62 : 1;
  /* A phone's shelf is a third the width, so the same throw drops
     everything in one heap in the middle instead of spreading it along
     the floor -- and a heap that tall climbs over whatever is above the
     shelf. Throw them wider there and let them slide further. */
  var spread = fxTight ? 2.3 : 1;

  if (style === 'burst') {
    len = Math.sqrt(ox * ox + oy * oy) || 1;
    nx = ox / len + (Math.random() - 0.5) * 0.5;
    ny = oy / len + (Math.random() - 0.5) * 0.5;
    sp = (2.2 + Math.random() * 2.4) * lift;
    q.vx = nx * sp * spread;
    q.vy = ny * sp - (2.6 + Math.random() * 1.6) * lift;
  } else if (style === 'sweep') {
    q.delay = Math.min(idx * 3, 31);        /* frames, staggered along the line */
    q.vx = (ox >= 0 ? 1 : -1) * (1.4 + Math.random() * 2.2) * spread;
    q.vy = (-4.2 - Math.random() * 2.2) * lift;
  } else if (style === 'fountain') {
    q.vx = (Math.random() - 0.5) * 1.8 * spread;
    q.vy = (-7.5 - Math.random() * 3.5) * lift;
  } else if (style === 'crumble') {
    q.vx = (Math.random() - 0.5) * 1.2 * spread;
    q.vy = 0.4 + Math.random() * 1.2;
  } else {                                  /* float */
    q.vx = (Math.random() - 0.5) * 1.4 * spread;
    q.vy = (-2.0 - Math.random() * 1.2) * lift;
    q.gs = fxCoarse ? 0.62 : 0.40;          /* gravity eases in, slow-motion lift */
  }
}

function burst(hits, bonus, mult) {
  sizeCanvas();

  var pf = playfield.getBoundingClientRect();
  var sample = cellEls[hits[0]].getBoundingClientRect();
  var unit = sample.width;
  var style = nextStyle();
  fxBias = BIASES[Math.floor(Math.random() * BIASES.length)];

  var topRgb = toRgb(themeColour('--woodTop'));
  var bodyRgb = toRgb(themeColour('--wood'));

  /* lay the chips out first, so every one can be told what it is worth */
  var plan = [];
  fxCoarse = hits.length > 12;
  var coarse = fxCoarse;
  fxTight = shelf.w < 560;
  var tight = fxTight;
  var want = densityGrid(mult || 1);
  if (tight && want > 4) want = 4;      /* a phone's shelf cannot take more */
  hits.forEach(function (i, ci) {
    var cr = cellEls[i].getBoundingClientRect();
    var chips = chipsFor(style, unit, coarse, tight, want);
    for (var k = 0; k < chips.length; k++) {
      plan.push({ cr: cr, chip: chips[k], ci: ci });
    }
  });

  /* What a narrow screen can take is a question of how deep the heap ends
     up, not how many pieces there are -- four times as many pieces a
     quarter of the size heap up to the same depth. So budget by area, and
     thin at random so the mix of chunks and crumbs survives the cut. A
     straight count would cap a combo's finer shatter down to nothing. */
  var k2, swap, j2;
  /* Shuffle before any cut. Taking the biggest and dropping the rest was
     tidier to write but left every survivor the same size, which is the
     gravel look the jitter above exists to avoid. */
  for (k2 = plan.length - 1; k2 > 0; k2--) {
    j2 = Math.floor(Math.random() * (k2 + 1));
    swap = plan[k2]; plan[k2] = plan[j2]; plan[j2] = swap;
  }
  if (tight) {
    var room = shelf.w * 26, used = 0, keep = [];
    for (k2 = 0; k2 < plan.length; k2++) {
      var a2 = plan[k2].chip.size * plan[k2].chip.size;
      if (used + a2 > room && keep.length >= 16) break;
      used += a2; keep.push(plan[k2]);
    }
    plan = keep;
  }
  if (plan.length > MAX_CUBES) plan.length = MAX_CUBES;

  /* Each clear caps its own pieces, but the clears themselves can overlap:
     keep a chain going and the next line breaks apart while the last lot
     is still falling. Nothing bounded that, so a quick player on a long
     combo could put six hundred bodies in the air at once. Settle up
     whatever is nearest to done to make room -- they pay out their points
     on the way, so nothing is lost but the last half second of their fall. */
  makeRoom(cubes.length + plan.length - LIVE_CAP);

  var per = bonus / plan.length;
  fxBigChip = 1;
  for (var n = 0; n < plan.length; n++) {
    if (plan[n].chip.size > fxBigChip) fxBigChip = plan[n].chip.size;
  }

  plan.forEach(function (p, idx) {
    var size = Math.max(5, p.chip.size);
    var cx = p.cr.left - pf.left + p.chip.fx * p.cr.width;
    var cy = p.cr.top - pf.top + p.chip.fy * p.cr.height;
    var base = jitter(Math.random() < 0.45 ? topRgb : bodyRgb,
                      (Math.random() - 0.5) * 26);

    var q = {
      x: cx, y: cy,
      px: cx, py: cy,
      vx: 0, vy: 0,
      r: size / 2 * 0.95,
      size: size,
      m: size * size,
      rot: Math.random() * Math.PI * 2,
      vr: (Math.random() - 0.5) * 0.34,
      yaw: Math.random() * Math.PI * 2,
      vyaw: (Math.random() - 0.5) * 0.17,
      gs: 1,
      face: rgbStr(base),
      top: faceTone(base, true),
      side: faceTone(base, false),
      /* Bold's blocks are near-black, where even a flat step leaves the
         three faces close together. Draw the edges in as well, the same
         way that theme outlines the blocks on the board. */
      edge: lumOf(base) < 70 ? faceTone(base, true) : null,
      value: per,
      state: 'fall',
      touched: false,
      still: 0,
      delay: 0,
      born: -1,
      restAt: 0, wait: 0, pop: 0, popAt: 0
    };
    launch(style, q, p.chip.fx - 0.5, p.chip.fy - 0.5, p.ci);
    cubes.push(q);
  });

  for (var b = 0; b < cubes.length; b++) {
    if (cubes[b].born === -1) cubes[b].born = fxFrame;
  }

  startFx();
}

/* pop first, then whatever has already landed, and only then anything
   still in the air -- so what disappears early is what was nearly gone */
function doneness(q) {
  return q.state === 'pop' ? 0 : (q.state === 'rest' ? 1 : 2);
}

function makeRoom(n) {
  if (n <= 0 || !cubes.length) return;
  cubes.sort(function (a, b) { return doneness(a) - doneness(b); });
  while (n > 0 && cubes.length) {
    convert(cubes.shift());
    n--;
  }
}

function startFx() {
  if (fxRunning) return;
  fxRunning = true;
  fxLast = performance.now();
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

/* Broad phase. Without it this is every cube against every other cube,
   which is 50,000 checks a frame on a big clear. The grid cell is the
   widest chip, so a pair that can touch always shares or neighbours one. */
var fxGrid = {};
var fxCell = 24;

function rebuildGrid() {
  fxGrid = {};
  fxCell = 8;
  var i, q;
  for (i = 0; i < cubes.length; i++) {
    if (cubes[i].size > fxCell) fxCell = cubes[i].size;
  }
  for (i = 0; i < cubes.length; i++) {
    q = cubes[i];
    if (q.state === 'pop') continue;
    var k = Math.floor(q.x / fxCell) + ':' + Math.floor(q.y / fxCell);
    if (fxGrid[k]) fxGrid[k].push(i); else fxGrid[k] = [i];
  }
}

function solvePair(a, b) {
  var dx = b.x - a.x, dy = b.y - a.y;
  var d2 = dx * dx + dy * dy;
  var rr = a.r + b.r;
  if (d2 >= rr * rr) return;
  if (d2 < 0.0001) { b.x += 0.3; b.y -= 0.3; return; }

  var d = Math.sqrt(d2);
  var nx = dx / d, ny = dy / d;
  /* A chip still waiting for its turn to launch is a block that has not
     broken yet: immovable, and debris bounces off it. Letting flying
     chips pass straight through it instead left them deep inside it on
     the frame it did launch, which came out as a visible jolt. */
  var ima = a.delay ? 0 : 1 / a.m;
  var imb = b.delay ? 0 : 1 / b.m;
  var ims = ima + imb;
  if (ims === 0) return;

  /* push them apart by mass share, not halfway: a crumb bounces off a
     chunk rather than shoving it aside */
  var sep = (rr - d) * 0.8 / ims;
  a.x -= nx * sep * ima; a.y -= ny * sep * ima;
  b.x += nx * sep * imb; b.y += ny * sep * imb;
  if (!a.delay) a.touched = true;
  if (!b.delay) b.touched = true;

  var rvx = b.vx - a.vx, rvy = b.vy - a.vy;
  var vn = rvx * nx + rvy * ny;
  if (vn >= 0) return;

  /* bounce fades out as the collision gets gentler, so a settling pile
     goes quiet instead of simmering forever */
  var e = CUBE_BOUNCE * Math.min(1, Math.abs(vn) / 4);
  var jn = -(1 + e) * vn / ims;
  a.vx -= nx * jn * ima; a.vy -= ny * jn * ima;
  b.vx += nx * jn * imb; b.vy += ny * jn * imb;

  var tx = -ny, ty = nx;
  var jt = -(rvx * tx + rvy * ty) * FRICTION / ims;
  a.vx -= tx * jt * ima; a.vy -= ty * jt * ima;
  b.vx += tx * jt * imb; b.vy += ty * jt * imb;
  a.vr -= jt * 0.02 * ima;
  b.vr += jt * 0.02 * imb;
}

function solveAll() {
  var i, gi, gj, k, bucket, oi, q;
  for (i = 0; i < cubes.length; i++) {
    q = cubes[i];
    if (q.state === 'pop') continue;
    var cx = Math.floor(q.x / fxCell), cy = Math.floor(q.y / fxCell);
    for (gi = -1; gi <= 1; gi++) {
      for (gj = -1; gj <= 1; gj++) {
        bucket = fxGrid[(cx + gi) + ':' + (cy + gj)];
        if (!bucket) continue;
        for (k = 0; k < bucket.length; k++) {
          oi = bucket[k];
          if (oi <= i) continue;          /* each pair once */
          solvePair(q, cubes[oi]);
        }
      }
    }
  }
}

/* Walls either side and the shelf underneath. bounce is off on the
   tidy-up pass, where only the position should be corrected. */
function bounds(q, bounce) {
  if (q.x - q.r < 0) {
    q.x = q.r;
    if (bounce) { q.vx = Math.abs(q.vx) * WALL_BOUNCE; q.vr = -q.vr * 0.7; q.touched = true; }
  } else if (q.x + q.r > shelf.w) {
    q.x = shelf.w - q.r;
    if (bounce) { q.vx = -Math.abs(q.vx) * WALL_BOUNCE; q.vr = -q.vr * 0.7; q.touched = true; }
  }

  if (q.y + q.r > shelf.floorY) {
    q.y = shelf.floorY - q.r;
    if (bounce) {
      q.touched = true;
      if (q.vy > 0) {
        q.vy = -q.vy * FLOOR_BOUNCE * Math.min(1, q.vy / 5);
        q.vx *= fxTight ? 0.94 : 0.84;      /* ground friction */
        q.vr = q.vr * 0.55 - q.vx * 0.014;  /* and it rolls rather than slides */
      }
    }
  }
}

function step(h) {
  var i, q;
  for (i = 0; i < cubes.length; i++) {
    q = cubes[i];
    if (q.state === 'pop' || q.delay) continue;

    if (q.gs < 1) q.gs += (1 - q.gs) * 0.03;
    q.vy += GRAVITY * q.gs * h;
    q.vx *= AIR; q.vy *= AIR;
    q.x += q.vx * h;
    q.y += q.vy * h;
    q.rot += q.vr * h;
    q.yaw += q.vyaw * h;
    q.vr *= SPIN_DRAG;
    q.vyaw *= SPIN_DRAG;

    bounds(q, true);
  }

  /* one grid, several separation passes over it: rebuilding the grid
     between passes costs more than it buys when nothing has moved far */
  rebuildGrid();
  /* Ease off the separation passes when the screen is swamped. Three of
     them keep a deep pile of big chunks crisp, but at this many bodies
     they are mostly very small ones in a shallow spread, where two is
     indistinguishable -- and the third would cost a dropped frame on the
     sort of tablet this is meant to be played on. */
  var passes = cubes.length > 220 ? 2 : RELAX;
  for (i = 0; i < passes; i++) solveAll();

  /* and hold the walls again afterwards: a chip squeezed in a tight pile
     gets pushed somewhere, and without this it is pushed into the shelf */
  for (i = 0; i < cubes.length; i++) {
    if (cubes[i].state !== 'pop') bounds(cubes[i], false);
  }
}

/* The 0.5-1.0s hold once a cube stops moving, counted in frames rather
   than milliseconds. Wall clock is wrong here: when the browser throttles
   its animation frames the physics slows down with it, and a cube whose
   timer kept running in real time would vanish in mid-air. Which cube
   goes first is varied per clear: left to right, right to left, crumbs
   before chunks, or no order at all. */
var POP_FRAMES = 13;                      /* ~220ms of shrinking away */
function holdFor(q) {
  var ms;
  if (fxBias === 'left')       ms = 430 + (q.x / Math.max(1, shelf.w)) * 530;
  else if (fxBias === 'right') ms = 430 + (1 - q.x / Math.max(1, shelf.w)) * 530;
  else if (fxBias === 'small') ms = 420 + (q.size / Math.max(1, fxBigChip)) * 540;
  else                         ms = 500 + Math.random() * 500;
  return Math.round(ms / 16.7);
}

/* One simulated frame: step the solver, then let every cube move along
   its fall -> rest -> pop life. Kept apart from the rAF wrapper so the
   whole effect can be stepped synchronously, which is the only way to
   measure it: a browser throttles animation frames whenever the page is
   not being painted, and that would make any timing read off it a lie. */
function fxAdvance(frames) {
  var f, i, sb, q;
  for (f = 0; f < frames; f++) {
    fxFrame++;

    for (i = 0; i < cubes.length; i++) {
      q = cubes[i];
      if (q.delay) q.delay--;
      q.px = q.x; q.py = q.y;     /* where it was, to see how far it goes */
    }
    comboStep();
    for (sb = 0; sb < SUBSTEPS; sb++) step(1 / SUBSTEPS);

    for (i = cubes.length - 1; i >= 0; i--) {
      q = cubes[i];
      if (q.delay) continue;

      if (q.state === 'fall') {
        var moved = Math.abs(q.x - q.px) + Math.abs(q.y - q.py);
        /* touched matters: a cube at the top of its arc has barely moved
           either, and that is not the same as having landed.
           Decay rather than reset: the pile slumps every time a cube
           underneath it vanishes, and a cube that was all but settled
           should not have to serve its whole wait again over one nudge. */
        if (q.touched && moved < SLEEP_D) q.still++;
        else if (q.still > 0) q.still -= 2;
        if (q.still < 0) q.still = 0;
        if (q.still >= SLEEP_FRAMES) {
          q.state = 'rest';
          q.restAt = fxFrame;
          q.wait = holdFor(q);
        } else if (fxFrame - q.born > MAX_LIFE) {
          /* a chip wedged somewhere it should not be still owes its points */
          q.state = 'rest'; q.restAt = fxFrame; q.wait = 0;
        }
      } else if (q.state === 'rest') {
        /* it keeps being simulated while it waits, so the pile slumps
           into the gaps as the cubes beneath it vanish */
        if (fxFrame - q.restAt >= q.wait) {
          q.state = 'pop';
          q.popAt = fxFrame;
        }
      } else {
        q.pop = (fxFrame - q.popAt) / POP_FRAMES;
        if (q.pop >= 1) {
          cubes.splice(i, 1);
          convert(q);
          continue;
        }
        q.y -= 0.45;                 /* a last little lift as it goes */
        q.rot += q.vr * 0.4;
      }
    }

    /* the cubes carry a fraction of a point each; once the last one has
       gone, hand over whatever rounding left behind */
    if (!cubes.length && shownScore !== score) {
      shownScore = score;
      paintScore();
    }
  }
}

function tickFx() {
  var now = performance.now();

  /* Catch up if a frame was dropped or the display runs at 120Hz, but
     never simulate more than three frames at once. */
  fxAdvance(clamp(Math.round((now - fxLast) / 16.7), 1, 3));
  fxLast = now;

  draw();

  if (cubes.length || comboVisible()) {
    requestAnimationFrame(tickFx);
  } else {
    fxRunning = false;
    fxCtx.clearRect(0, 0, shelf.w, shelf.h);
    resetShelf();
  }
}

/* ---- drawing: flat canvas, but each chip is a little solid cube ----
   Three faces, and the front one narrows as the cube turns while the
   side face widens to match. A soft shadow on the shelf tightens as a
   chip drops, which is what actually sells the height of the fall. */

function cubeFaces(ctx, q, scale) {
  var h = q.size / 2 * scale;
  var hw = h * (0.70 + 0.30 * Math.abs(Math.cos(q.yaw)));
  var dep = h * (0.22 + 0.34 * Math.abs(Math.sin(q.yaw)));
  var sgn = Math.cos(q.yaw) >= 0 ? 1 : -1;
  var dx = dep * sgn, dy = -dep * 0.85;
  var ex = sgn * hw;

  ctx.fillStyle = q.top;
  ctx.beginPath();
  ctx.moveTo(-hw, -h);
  ctx.lineTo(hw, -h);
  ctx.lineTo(hw + dx, -h + dy);
  ctx.lineTo(-hw + dx, -h + dy);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = q.side;
  ctx.beginPath();
  ctx.moveTo(ex, -h);
  ctx.lineTo(ex, h);
  ctx.lineTo(ex + dx, h + dy);
  ctx.lineTo(ex + dx, -h + dy);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = q.face;
  roundRect(ctx, -hw, -h, hw * 2, h * 2, Math.max(1, Math.min(hw, h) * 0.26));
  ctx.fill();

  if (q.edge) {
    ctx.strokeStyle = q.edge;
    ctx.lineWidth = 1;
    ctx.stroke();                    /* the front face, still in the path */
    ctx.beginPath();
    ctx.moveTo(-hw, -h); ctx.lineTo(-hw + dx, -h + dy);
    ctx.lineTo(hw + dx, -h + dy); ctx.lineTo(hw, -h);
    ctx.moveTo(hw, -h); ctx.lineTo(hw + dx, -h + dy);
    ctx.lineTo(ex + dx, h + dy); ctx.lineTo(ex, h);
    ctx.stroke();
  }
}

function draw() {
  fxCtx.clearRect(0, 0, shelf.w, shelf.h);

  /* shadows first, under everything */
  fxCtx.save();
  fxCtx.fillStyle = '#000';
  for (var i = 0; i < cubes.length; i++) {
    var q = cubes[i];
    if (q.delay) continue;
    var up = shelf.floorY - (q.y + q.r);
    if (up < 0) up = 0;
    var t = up / 240; if (t > 1) t = 1;
    var k = 1 - t * 0.65;
    var a = 0.24 * (1 - t) * (q.state === 'pop' ? 1 - q.pop : 1);
    if (a <= 0.01) continue;
    fxCtx.globalAlpha = a;
    fxCtx.beginPath();
    fxCtx.ellipse(q.x, shelf.floorY - 1, q.size * 0.55 * k, q.size * 0.19 * k, 0, 0, Math.PI * 2);
    fxCtx.fill();
  }
  fxCtx.restore();

  /* lower cubes paint last, so a pile reads front to back */
  cubes.sort(function (a, b) { return a.y - b.y; });

  for (i = 0; i < cubes.length; i++) {
    q = cubes[i];
    var scale = q.state === 'pop' ? 1 - q.pop : 1;
    if (q.size * scale <= 0.6) continue;
    fxCtx.save();
    fxCtx.globalAlpha = q.state === 'pop' ? Math.max(0, 1 - q.pop) : 1;
    fxCtx.translate(q.x, q.y);
    fxCtx.rotate(q.rot);
    cubeFaces(fxCtx, q, scale);
    fxCtx.restore();
  }

  drawCombo(fxCtx);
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


/* ---------------- the combo badge ----------------
   A number in the middle of the board with rings turning around it, the
   way a planet's rings sit at their own tilt rather than flat to you.
   Each ring is a real circle in three dimensions, spun about one fixed
   axis picked at random when the ring is added, so no two turn the same
   way. Drawn in two halves -- the half behind the number first, the half
   in front of it last -- which is what makes it read as going around the
   number rather than over it. */

var comboLevel = 0;         /* what the badge reads; 0 means hidden */
var comboMultShown = 1;
var comboAlpha = 0;         /* fades in and out */
var comboHot = 0;           /* frames left of the loud phase after a clear */
var comboRings = [];
var comboSpin = 0;          /* frames, drives every rotation */
var comboCx = 0, comboCy = 0;
var comboSize = 80;
var comboFont = 'sans-serif';
var comboInk = '#2f6b4f';
var comboInkDim = '#1d4532';
var MAX_RINGS = 5;   /* more than this and it reads as scribble */
var HOT_FRAMES = 75;

function addRing() {
  if (comboRings.length >= MAX_RINGS) comboRings.shift();
  /* An axis lying near the plane of the ring makes it tumble top over
     bottom or side over side. An axis through the ring's own face would
     spin it in place, which you cannot see. */
  var a = Math.random() * Math.PI * 2;
  var z = (Math.random() - 0.5) * 0.5;
  var len = Math.sqrt(1 + z * z);
  comboRings.push({
    u: [Math.cos(a) / len, Math.sin(a) / len, z / len],
    phase: Math.random() * Math.PI * 2,
    speed: (0.010 + Math.random() * 0.016) * (Math.random() < 0.5 ? -1 : 1),
    radius: 1 + comboRings.length * 0.11 + Math.random() * 0.07,
    grow: 0
  });
}

function comboHit(level, mult) {
  comboLevel = level;
  comboMultShown = mult;
  comboHot = HOT_FRAMES;
  if (mult > 1) startFx();        /* the badge needs the frame loop too */
}

function comboBreak() {
  comboLevel = 0;                 /* the fade is driven by comboAlpha */
}

/* Undo puts the chain back where it was, rings and all, rather than
   quietly cancelling it: taking a move back should cost nothing. */
function comboRestore(level) {
  comboReset();
  combo = level;
  if (level >= 2) {
    comboLevel = level;
    for (var i = 1; i < level && i <= MAX_RINGS; i++) addRing();
    for (var k = 0; k < comboRings.length; k++) comboRings[k].grow = 1;
    comboAlpha = 1;
    startFx();
  }
}

function comboReset() {
  combo = 0;
  comboLevel = 0;
  comboAlpha = 0;
  comboHot = 0;
  comboRings.length = 0;
}

function comboVisible() {
  return comboAlpha > 0.002 || comboLevel >= 2;
}

function comboStep() {
  var want = (comboLevel >= 2 && !gameOver) ? 1 : 0;
  comboAlpha += (want - comboAlpha) * 0.12;
  if (want === 0 && comboAlpha < 0.01) {
    comboAlpha = 0;
    comboRings.length = 0;
  }
  if (comboHot > 0) comboHot--;
  comboSpin++;
  for (var i = 0; i < comboRings.length; i++) {
    var r = comboRings[i];
    r.phase += r.speed;
    if (r.grow < 1) r.grow = Math.min(1, r.grow + 0.06);
  }
}

/* Rodrigues: turn a point about a unit axis. */
function spinPoint(px, py, pz, u, a, out) {
  var ca = Math.cos(a), sa = Math.sin(a);
  var d = (u[0] * px + u[1] * py + u[2] * pz) * (1 - ca);
  out[0] = px * ca + (u[1] * pz - u[2] * py) * sa + u[0] * d;
  out[1] = py * ca + (u[2] * px - u[0] * pz) * sa + u[1] * d;
  out[2] = pz * ca + (u[0] * py - u[1] * px) * sa + u[2] * d;
}

var _p = [0, 0, 0];
var RING_PTS = 48;
var RING_D = 340;          /* eye distance, for the perspective */

function drawRing(ctx, ring, cx, cy, R, colour, alpha, front) {
  var started = false, i, th, s, x, y;
  ctx.beginPath();
  for (i = 0; i <= RING_PTS; i++) {
    th = i / RING_PTS * Math.PI * 2;
    spinPoint(Math.cos(th) * R, Math.sin(th) * R, 0, ring.u, ring.phase, _p);
    if ((_p[2] <= 0) !== front) { started = false; continue; }
    s = RING_D / (RING_D + _p[2]);
    x = cx + _p[0] * s;
    y = cy + _p[1] * s;
    if (started) ctx.lineTo(x, y); else { ctx.moveTo(x, y); started = true; }
  }
  ctx.strokeStyle = colour;
  ctx.globalAlpha = alpha * (front ? 0.92 : 0.2);
  ctx.lineWidth = front ? 2.6 : 1.6;
  ctx.stroke();
}

/* At five in a row the number stops being a flat label and becomes a
   solid object: it turns about its upright axis and tips top over bottom
   at the same time, with its own thickness drawn behind the face. The
   squash on each axis is just the cosine of how far it has turned, and
   the thickness is drawn in screen space so it does not squash with it. */
function easeSpin(a) {
  return a - 0.42 * Math.sin(2 * a);
}

function drawComboNumber(ctx, label, cx, cy, size, solid, face, side) {
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '800 ' + Math.round(size) + 'px ' + comboFont;

  if (!solid) {
    ctx.fillStyle = face;
    ctx.fillText(label, cx, cy);
    return;
  }

  /* It turns the whole way round, but not at a constant rate: a - k sin 2a
     slows it near face-on and flicks it through edge-on, so the number is
     legible nearly all the time and still clearly a solid object turning.
     At a constant rate it spent long enough edge-on to be an unreadable
     sliver, which is no good for something whose job is to tell you a
     count. */
  var yaw = easeSpin(comboSpin * 0.05);
  var pitch = easeSpin(comboSpin * 0.034);
  var sx = Math.max(0.1, Math.abs(Math.cos(yaw)));
  var sy = Math.max(0.16, Math.abs(Math.cos(pitch)));
  var depth = size * 0.19;
  var ex = Math.sin(yaw) * depth;
  var ey = -Math.sin(pitch) * depth;
  var steps = 20, k;          /* enough copies that the edge looks solid */

  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = side;
  for (k = steps; k >= 1; k--) {
    ctx.save();
    ctx.translate(ex * k / steps, ey * k / steps);
    ctx.scale(sx, sy);
    ctx.fillText(label, 0, 0);
    ctx.restore();
  }
  ctx.fillStyle = face;
  ctx.save();
  ctx.scale(sx, sy);
  ctx.fillText(label, 0, 0);
  ctx.restore();
  ctx.restore();
}

function drawCombo(ctx) {
  if (comboAlpha <= 0.002) return;

  var level = comboLevel >= 2 ? comboLevel : 2;
  var label = level + 'x';
  var hot = comboHot / HOT_FRAMES;                 /* 1 just after a clear */
  var size = comboSize * (0.84 + 0.3 * hot);
  var alpha = comboAlpha * (0.55 + 0.45 * hot);

  /* Still at two in a row. From three it buzzes, and harder the longer
     the chain runs. */
  var buzz = level >= 3 ? Math.min(10, (level - 2) * 1.7) * (0.5 + 0.5 * hot) : 0;
  var jx = (Math.random() - 0.5) * 2 * buzz;
  var jy = (Math.random() - 0.5) * 2 * buzz;
  var cx = comboCx + jx * 0.45;
  var cy = comboCy + jy * 0.45;

  var ringR = size * (0.82 + 0.1 * hot);
  var i, r;

  ctx.save();
  for (i = 0; i < comboRings.length; i++) {
    r = comboRings[i];
    drawRing(ctx, r, cx, cy, ringR * r.radius * r.grow, comboInk, alpha, false);
  }

  ctx.globalAlpha = alpha;
  drawComboNumber(ctx, label, comboCx + jx, comboCy + jy, size,
                  level >= 5, comboInk, comboInkDim);

  for (i = 0; i < comboRings.length; i++) {
    r = comboRings[i];
    drawRing(ctx, r, cx, cy, ringR * r.radius * r.grow, comboInk, alpha, true);
  }
  ctx.restore();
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

/* say() is heard, not seen. The game used to narrate every move on screen
   -- "Now drop it on the board", "Move taken back" -- which reads as a
   tutorial that never ends, and none of the big titles do it. The words
   still reach anyone running a screen reader, who has nothing else to go
   on; they just no longer sit under the board describing what is plainly
   visible. */
function say(msg) {
  announceEl.textContent = msg;
}

/* shout() is the visible line, and it is spent only on something worth
   saying: a clear big enough to be an achievement, or a combo. */
function shout(msg, good) {
  statusEl.textContent = msg;
  statusEl.className = 'status' + (good ? ' good' : '');
  announceEl.textContent = msg;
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
  else say('Picked up. Now drop it on the board.');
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
  comboReset();
  gameOver = false;
  clearDoom();
  refill();
  hideOverlay();
  shout('', false);
  say('New game.');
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
    say('New game. Drag a piece onto the board, or tap a piece then tap the board.');
  } else {
    shout('', false);
    say('Welcome back. Your game is where you left it.');
    if (!movesLeft()) { gameOver = true; showOverlay(); }
  }
  render();
  sizeCanvas();
  resetShelf();
}

start();
