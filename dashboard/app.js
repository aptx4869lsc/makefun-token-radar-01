// Renders the board into the static dashboard. Reads window.BOARD set by data.js.
(function () {
  var board = window.BOARD;
  var summary = document.getElementById('summary');
  var list = document.getElementById('rankings');
  var planList = document.getElementById('plan-list');
  var model = document.getElementById('model');
  if (!board) return;
  summary.textContent = board.protocols.length + ' protocols · model: ' + (board.model || 'six-signal blend');
  board.protocols.forEach(function (row, i) {
    var li = document.createElement('li');
    li.textContent = (i + 1) + '. ' + row.name + ' — ' + row.score;
    list.appendChild(li);
  });
  if (board.plans) {
    board.plans.forEach(function (plan) {
      var li = document.createElement('li');
      li.textContent = plan;
      planList.appendChild(li);
    });
  }
  model.textContent = 'sweep ' + board.sweepSteps + ' · rings ' + board.rings + ' · deterministic';
})();
