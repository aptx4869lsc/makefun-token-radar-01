// Renders the board into the static dashboard. Reads window.BOARD set by data.js.
(function () {
  var board = window.BOARD;
  var summary = document.getElementById('summary');
  var list = document.getElementById('rankings');
  var planList = document.getElementById('plan-list');
  var model = document.getElementById('model');
  if (!board) return;
  summary.textContent = board.summary.count + ' protocols · top score ' + board.summary.topScore + ' · median ' + board.summary.medianScore;
  board.rankings.forEach(function (row) {
    var li = document.createElement('li');
    li.textContent = row.rank + '. ' + row.name + ' — ' + row.score;
    list.appendChild(li);
  });
  if (board.plans) {
    board.plans.forEach(function (plan) {
      var li = document.createElement('li');
      li.textContent = plan;
      planList.appendChild(li);
    });
  }
  model.textContent = 'Six-signal blend: marketCap 30% · liquidity 25% · holders 15% · concentration 10% · volume24h 15% · ageDays 5%';
})();
