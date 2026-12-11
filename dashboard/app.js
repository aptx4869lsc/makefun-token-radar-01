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

  function money(v) {
    if (v == null) return '—';
    return usd.format(v);
  }

  function build() {
    var main = document.getElementById('board');
    main.textContent = '';
    main.setAttribute('aria-busy', 'false');

    main.appendChild(el('h1', null, 'Token Launch Radar'));
    main.appendChild(el('p', { class: 'sub' }, 'Pre-token protocols ranked by implied token value, with a farm plan each.'));

    var model = DATA.model || {};
    var mp = el('div', { class: 'panel' });
    mp.appendChild(el('h2', null, 'Model'));
    mp.appendChild(el('p', { class: 'model' }, model.description || 'Scored from the sealed snapshot.'));
    main.appendChild(mp);

    var watch = DATA.watchlist || [];
    if (watch.length) {
      var wp = el('div', { class: 'panel' });
      wp.appendChild(el('h2', null, 'Watchlist'));
      var wt = el('table');
      wt.appendChild(el('tr', null, ['Protocol', 'Signal', 'Why'].map(function (h) { return el('th', null, h); })));
      watch.forEach(function (w) {
        var tr = el('tr');
        tr.appendChild(el('td', null, w.name || '—'));
        tr.appendChild(el('td', null, w.signal || '—'));
        tr.appendChild(el('td', { class: 'plan' }, w.why || ''));
        wt.appendChild(tr);
      });
      wp.appendChild(wt);
      main.appendChild(wp);
    }

    board = DATA.rows || [];
    if (!board.length) {
      main.appendChild(el('p', { class: 'sub' }, 'No pre-token protocols in this snapshot.'));
      return;
    }

    var bp = el('div', { class: 'panel' });
    bp.appendChild(el('h2', null, 'Board'));
    var t = el('table');
    var head = el('tr');
    ['#', 'Protocol', 'Implied value', 'Confidence', 'Farm plan'].forEach(function (h, i) {
      head.appendChild(el('th', { class: i === 0 || i === 2 || i === 3 ? 'num' : '' }, h));
    });
    t.appendChild(head);
    board.forEach(function (r) {
      var tr = el('tr');
      tr.appendChild(el('td', { class: 'rank' }, String(r.rank)));
      tr.appendChild(el('td', null, r.name || '—'));
      tr.appendChild(el('td', { class: 'num' }, money(r.impliedUsd)));
      tr.appendChild(el('td', { class: 'num' }, (r.confidence != null ? (Math.round(r.confidence * 100)) + '%' : '—')));
      tr.appendChild(el('td', { class: 'plan' }, r.plan || ''));
      t.appendChild(tr);
    });
    bp.appendChild(t);
    main.appendChild(bp);

    main.appendChild(el('footer', null, 'Implied value is this entry\'s own claim from the sealed snapshot; not a make.fun claim.'));
  }

  build();
})();
