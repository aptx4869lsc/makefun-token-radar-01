(function () {
  'use strict';
  var DATA = window.RADAR;
  var board = [];
  if (!DATA || !document.getElementById('board')) return;

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  var num = new Intl.NumberFormat('en-US');

  function el(tag, attrs, body) {
    var n = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    if (body) n.textContent = body;
    return n;
  }

  function loadBoard() {
    var res = fetch('../board.json').then(function (r) { return r.json(); });
    return res.then(function (d) { board = d.rows || []; });
  }

  function bar(pct) {
    var wrap = el('div', { class: 'bar' });
    var fill = el('span');
    fill.style.width = Math.max(0, Math.min(100, pct)) + '%';
    wrap.appendChild(fill);
    return wrap;
  }

  function render() {
    var main = document.getElementById('board');
    main.innerHTML = '';
    main.setAttribute('aria-busy', 'false');
    main.appendChild(el('h1', null, 'Token Radar'));
    main.appendChild(el('p', { class: 'sub' }, 'Pre-token protocols ranked by implied value if the record stayed as it is.'));

    var model = el('div', { class: 'model' });
    model.appendChild(el('p', null, 'Model: TVL 18%, volume 10%, fees 14%, APR 6%, age 4%, minus emissions 8% (log-scaled).'));
    model.appendChild(el('p', null, 'Implied value = (0.12·TVL + 0.05·volume + 8·fees + 0.01·APR) in millions.'));
    model.appendChild(el('p', null, 'State: ' + DATA.state + ' across ' + DATA.count + ' protocols.'));
    main.appendChild(model);

    if (!board.length) {
      main.appendChild(el('p', null, 'No pre-token protocols in the snapshot.'));
      return;
    }

    var table = el('table');
    var thead = el('thead');
    var headRow = el('tr');
    [['Protocol', 28], ['Score', 12], ['Implied', 14], ['State', 12], ['Plan', 34]].forEach(function (c) {
      headRow.appendChild(el('th', null, c[0]));
    });
    thead.appendChild(headRow);
    table.appendChild(thead);

    var tbody = el('tbody');
    board.forEach(function (row) {
      var tr = el('tr');
      tr.appendChild(el('td', null, row.name));
      var score = el('td');
      score.appendChild(el('span', null, String(row.score)));
      score.appendChild(bar(row.score));
      tr.appendChild(score);
      tr.appendChild(el('td', null, usd.format(row.impliedValue * 1e6)));
      tr.appendChild(el('td', null, row.state)).className = 'state ' + row.state;
      tr.appendChild(el('td', { class: 'plan' }, row.plan));
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    main.appendChild(table);

    main.appendChild(el('footer', null, 'Static dashboard, no network calls beyond the local board.json.'));
  }

  loadBoard().then(render);
})();
