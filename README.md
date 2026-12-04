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
- The bonus is **not** paid straight away. Cleared blocks shake, burst into
  six cubes each, fall under gravity the full height of the playfield onto the
  shelf at the bottom, pile up in columns, rest for 0.5-1s, then vanish and
  tick into the score. `score` is the true
  value and is saved at once; `shownScore` is what the counter reads and is
  what the cubes pay into, so a lost animation can never cost a point.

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
