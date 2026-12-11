// Renders the board into the static dashboard. Reads window.BOARD set by data.js.
(function () {
  var board = window.BOARD;
  var summary = document.getElementById('summary');
  var list = document.getElementById('rankings');
  var planList = document.getElementById('plan-list');
  if (!board) return;
  summary.textContent = board.summary.count + ' protocols · top score ' + board.summary.topScore + ' · median ' + board.summary.medianScore;
  board.rankings.forEach(function (row) {
    var li = document.createElement('li');
    li.textContent = row.rank + '. ' + row.name + ' — ' + row.score;
    list.appendChild(li);
    var plan = document.createElement('li');
    plan.textContent = row.rank + '. ' + row.name + ' — farm plan: ' + planFor(row.score);
    planList.appendChild(plan);
  });
  function planFor(score) {
    if (score >= 75) return 'watch closely, farm after launch';
    if (score >= 50) return 'monitor, farm before launch';
    return 'skip unless thesis changes';
  }
}());
