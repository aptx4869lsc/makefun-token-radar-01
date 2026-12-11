// Board payload for the static dashboard. In a real run main.ts writes
// /output/board.json; this file is the checked-in fallback so the page
// renders offline with the same deterministic shape.
window.BOARD = {
  sweepSteps: 360,
  rings: 4,
  summary: { count: 0, topScore: 0, medianScore: 0 },
  rankings: [],
  plans: [],
  model: 'six-signal blend'
};
