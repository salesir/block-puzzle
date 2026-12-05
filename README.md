# Wood Block Puzzle

A 9x9 block puzzle built for older players. Drag or tap one of three pieces
onto the board; fill a row, a column, or one of the nine 3x3 boxes to clear it.

## Run it

Double-click `index.html` — that's it, there is no build step.

Because it is plain static files, GitHub Pages serves it as-is: push the
repo, then Settings → Pages → Deploy from a branch → `main` / `root`.

To serve it over http instead (needed if you want to test on your phone over
the local network):

```
python -m http.server 4173
```

Then open <http://127.0.0.1:4173>.

## Files

| File | What's in it |
|---|---|
| `index.html` | Page shell — board, tray, buttons, game-over dialog |
| `style.css` | All styling, including the high-contrast theme |
| `game.js` | Shapes, placement rules, scoring, undo, hints, saving |

## The design rules this follows

These are deliberate, so don't undo them by accident:

- **No timer, no lives, no energy.** Nothing punishes playing slowly or
  walking away mid-game.
- **Unlimited undo**, never gated behind an ad or a counter. Undo also works
  from the game-over dialog, so a game never ends against your will.
- **Colour carries no information.** Every filled block is the same colour;
  only occupancy matters. Safe for colour blindness.
- **Every control is at least 56px tall.** Base text is 18px, with a size
  toggle up to 23px.
- **Forgiving placement.** A tap centres the piece on the cell you touched,
  then searches up to 2 cells outward for a spot that fits — a shaky tap
  still lands where you meant.
- **Two input styles.** Tap-to-select-then-tap-to-place *and* drag. Dragging
  is hard with tremor or arthritis, so tapping is a full-strength path, not a
  fallback. On touch the dragged piece is lifted ~1.8 cells above the finger
  so a thumb never covers what you are aiming.
- **The preview is always the whole piece.** The target position is clamped to
  the board before anything is drawn, so the outline can never be clipped,
  wrapped to the far side, or shown as a different shape from the one in hand.
- **Three themes, chosen by a labelled button**, not a mystery icon: Light,
  Dark (warm, dim, glowing blocks) and Bold (maximum-contrast black on white).
  The choice is saved.
- **You can't be dealt a dead hand.** Refills retry until at least one of the
  three pieces fits the board.
- **Keyboard playable.** Arrow keys move a cursor, 1/2/3 pick a piece,
  Enter places it.
- **No praise for ordinary moves.** The status line stays quiet unless it has
  something real to say: an instruction, an error, or an actual clear. The big
  titles work this way too, and constant congratulation for routine taps reads
  as condescending - a particular risk with this audience.
- **Losing is never a jump scare.** When no move is left the board holds still
  for half a second, then a slow red wave sweeps down the diagonal over every
  placed block, and only after ~3 seconds does the dialog open. You get to see
  how the board actually ended up before being asked what to do next.
- **Controls sit away from the pieces.** On a wide screen the three options
  (Undo, Show a move, New game) are a column on the left and the pieces are a
  column on the right, with the board between them - so a hand reaching for a
  piece is never near the button that restarts the game. Below 880px there is
  no room for three columns, so it stacks: board, then pieces, then options.
- Respects `prefers-reduced-motion` (no wave, no cubes, instant payout).

## Scoring

- 1 point per block placed, paid immediately.
- 18 x n² bonus for clearing n lines/boxes at once, so a double clear is
  worth 72 and a triple 162.
- The bonus is **not** paid straight away. Cleared blocks shake, break into
  chunks and crumbs, and fall under a real rigid-body solver onto the shelf at
  the bottom: gravity, walls, a floor, and every chip colliding with every
  other chip. They bounce, roll, slide, and heap up at whatever angle the pile
  happens to take, then rest 0.5-1s and vanish, each paying its share.
- `score` is the real total and is saved the moment you earn it. `shownScore`
  is what the counter reads and what the cubes pay into, so a lost animation
  can never cost a point.

## Combos

Clear on consecutive placements and the payout chains. The second clear in
a row is worth double, and every one after that is half again on top of the
last: x2, x3, x4.5, x6.75, and so on. Clearing more than one line in a
single move is worth four times on its own, and the two stack.

The multiplier is not only score. It decides how finely the cleared blocks
shatter, so the same row that breaks into nine pieces on its own breaks
into twenty-five on a long chain: a big combo visibly showers the shelf
rather than just printing a bigger number.

A badge shows the chain in the middle of the board: the count, with a ring
around it for every clear beyond the first. Each ring is a real circle in
three dimensions turning about one fixed axis, picked at random when the
ring is added, so no two turn the same way -- the look of a planet's rings
rather than a flat halo. Each is drawn in two halves, the half behind the
number before the number and the half in front of it after, which is what
makes it read as going *around* rather than over. From three in a row the
badge buzzes, harder the longer the chain runs. From five the number itself
becomes a solid object, turning on its upright axis and tipping top over
bottom with its own thickness drawn behind the face.

It turns the whole way round, but not at a constant rate: slow near
face-on, flicking through edge-on. At a constant rate it spent half the
cycle as an unreadable sliver, which is no good for something whose job is
to tell you a count. The easing takes it from legible 50% of the time to
70%.

## The rubble

The thing that falls out of a cleared line is simulated, not scripted.

- **A real solver.** Each chip is a body with a mass, a radius and a spin.
  Three substeps a frame, three separation passes a substep, impulse response
  with friction, and a uniform grid for the broad phase so a hundred chips do
  not cost ten thousand comparisons. A settled heap sits with under 1px of
  overlap and never sinks through the shelf.
- **It sleeps on distance, not speed.** A chip counts as still once it has
  stopped *moving*, not once its velocity reads low. Deep in a pile the solver
  leaves every body a little residual velocity for ever, so a test on speed
  left chips hovering just above the line and a big clear took seven seconds
  to pay out instead of four.
- **Frames, not milliseconds.** Every timer runs on simulated frames. A
  browser throttles animation frames whenever it is not painting, and a chip
  whose wait kept running in real time would vanish in mid-air.
- **Five ways a line comes apart** — burst, sweep, fountain, crumble, float —
  and it never picks the same one twice running. Squares break into 4, 6 or 9
  pieces at random, mixing chunks with crumbs, and the order they vanish in
  varies too: left to right, right to left, or smallest first.
- **Each chip is drawn as a cube**, not a square: a lit top face, a shaded
  side, and a front face that narrows as it turns while the side widens to
  match. A shadow on the shelf tightens as a chip drops, which is what
  actually sells the height of the fall.
- **It is sized to the screen.** A phone's shelf is a third as wide, so the
  same throw drops everything in one heap in the middle. There the chips are
  chunkier, thrown wider and given less grip, and the shelf moves up under
  the board so the rubble never rains across the pieces and the buttons. The
  narrow-screen budget is measured in area rather than count, because four
  times as many pieces a quarter of the size heap up to the same depth -- a
  straight count would have capped a combo's finer shatter down to nothing.
- **It is bounded.** Each clear breaks into at most 320 pieces, and at most
  360 may be in the air at once. Clears overlap -- keep a chain going and the
  next line shatters while the last is still falling -- and nothing bounded
  that, so a quick player on a long combo could put six hundred bodies on
  screen and cost a dropped frame. Over the limit, whatever is nearest to
  done settles up early; it pays out its points on the way, so nothing is
  lost but the last half second of its fall.

## No running commentary

The game used to narrate every move under the board: "Now drop it on the
board", "Move taken back", "Nice! Cleared". None of the big titles in this
genre do that, and after the first minute it reads as a tutorial that will
not stop.

The visible line is now spent only on a clear and on combos. Everything
else still goes to a screen reader through a hidden live region, because
somebody playing without sight has nothing else to go on -- it just no
longer sits on screen describing what is plainly visible.

## Saving

Board, tray, score, best score and the last 40 undo steps go to
`localStorage` after every move. Closing the tab mid-game loses nothing.
Wrapped in try/catch, so it degrades to a normal game if storage is blocked.

## Ideas for next

- Daily puzzle with a fixed seed, so two people can compare scores.
- A "relax" mode that auto-clears the board instead of ending the game.
- Bigger piece previews on the board while dragging (finger occlusion).
- Sound: a soft click on place, a chime on clear. Must be optional.
- Native wrapper (Capacitor/Tauri) once the feel is right.
