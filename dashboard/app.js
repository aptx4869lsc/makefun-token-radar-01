// Token Radar dashboard controller (authored rewrite, round 18). Reads window.RADAR
// from data.js, renders the ranked board, opens a per-protocol drawer with the
// farm plan, and keeps every interaction local. No framework, no network.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA || !DATA.board || !DATA.board.rows) return;

  var app = document.getElementById('board');
  if (!app) return;

  var rows = DATA.board.rows;
  var radar = DATA.radar || {};
  var model = DATA.model || {};

  // ---- helpers ----------------------------------------------------------

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      for (var k in attrs) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k.slice(0, 2) === 'on' && typeof attrs[k] === 'function') {
          node.addEventListener(k.slice(2).toLowerCase(), attrs[k]);
        } else if (attrs[k] != null) node.setAttribute(k, attrs[k]);
      }
    }
    if (children) {
      if (!Array.isArray(children)) children = [children];
      children.forEach(function (c) {
        if (c == null) return;
        node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
      });
    }
    return node;
  }

  function money(n) {
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + n.toFixed(0);
  }

  function pct(n) { return (n * 100).toFixed(1) + '%'; }

  function slugOf(row) { return row.slug || row.name || 'protocol'; }

  // ---- state ------------------------------------------------------------

  var state = {
    query: '',
    category: 'all',
    minTvl: 0,
    sort: 'value',
    open: null
  };

  var categories = ['all'];
  rows.forEach(function (r) {
    var c = r.category || 'other';
    if (categories.indexOf(c) < 0) categories.push(c);
  });

  // ---- filtering + sorting ---------------------------------------------

  function visibleRows() {
    var q = state.query.trim().toLowerCase();
    var out = rows.filter(function (r) {
      if (state.category !== 'all' && (r.category || 'other') !== state.category) return false;
      if ((r.tvl_usd || 0) < state.minTvl) return false;
      if (!q) return true;
      var hay = (r.name + ' ' + slugOf(r) + ' ' + (r.category || '') + ' ' +
        (r.tags || []).join(' ')).toLowerCase();
      return hay.indexOf(q) >= 0;
    });
    out.sort(function (a, b) {
      if (state.sort === 'value') return b.implied_value_usd - a.implied_value_usd;
      if (state.sort === 'tvl') return (b.tvl_usd || 0) - (a.tvl_usd || 0);
      if (state.sort === 'age') return (b.age_days || 0) - (a.age_days || 0);
      if (state.sort === 'alpha') return (b.alpha || 0) - (a.alpha || 0);
      return 0;
    });
    return out;
  }

  // ---- board rendering --------------------------------------------------

  function renderBoard() {
    app.innerHTML = '';
    var list = visibleRows();

    var head = el('thead');
    var hrow = el('tr');
    [
      ['#', 46], ['Protocol', null], ['Category', 120],
      ['TVL', 96], ['Implied value', 120], ['Alpha', 84], ['Farm', 70]
    ].forEach(function (c) {
      hrow.appendChild(el('th', { text: c[0] }));
    });
    head.appendChild(hrow);

    var body = el('tbody');
    if (!list.length) {
      body.appendChild(el('tr', null,
        el('td', { colspan: 7, class: 'empty', text: 'No protocol matches this filter.' })));
    }
    list.forEach(function (r, i) {
      var tr = el('tr', { class: 'row', tabindex: '0' });
      tr.appendChild(el('td', { class: 'rank', text: String(i + 1) }));
      tr.appendChild(el('td', { class: 'name' },
        el('a', { href: '#' + encodeURIComponent(slugOf(r)), text: r.name || slugOf(r) })));
      tr.appendChild(el('td', { class: 'muted', text: r.category || 'other' }));
      tr.appendChild(el('td', { class: 'num', text: money(r.tvl_usd || 0) }));
      tr.appendChild(el('td', { class: 'num strong', text: money(r.implied_value_usd || 0) }));
      tr.appendChild(el('td', { class: 'num', text: pct(r.alpha || 0) }));
      tr.appendChild(el('td', { class: 'num', text: String((r.farm_steps || []).length) }));
      tr.addEventListener('click', function () { openDrawer(r); });
      tr.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDrawer(r); }
      });
      body.appendChild(tr);
    });

    var table = el('table', { class: 'board' }, [head, body]);
    app.appendChild(table);
    renderMeta(list.length);
  }

  function renderMeta(count) {
    var meta = document.getElementById('meta');
    if (!meta) return;
    var total = rows.length;
    var tvl = rows.reduce(function (s, r) { return s + (r.tvl_usd || 0); }, 0);
    var value = rows.reduce(function (s, r) { return s + (r.implied_value_usd || 0); }, 0);
    meta.innerHTML = '';
    meta.appendChild(el('span', { class: 'chip', text: count + ' of ' + total + ' shown' }));
    meta.appendChild(el('span', { class: 'chip', text: 'TVL ' + money(tvl) }));
    meta.appendChild(el('span', { class: 'chip', text: 'Implied ' + money(value) }));
    if (model.tvl_weight != null) {
      meta.appendChild(el('span', { class: 'chip', text: 'TVL weight ' + pct(model.tvl_weight) }));
    }
  }

  // ---- drawer -----------------------------------------------------------

  function openDrawer(r) {
    state.open = slugOf(r);
    var drawer = document.getElementById('drawer');
    var scrim = document.getElementById('scrim');
    if (!drawer) return;

    drawer.innerHTML = '';
    drawer.appendChild(el('h2', { text: r.name || slugOf(r) }));
    drawer.appendChild(el('p', { class: 'muted', text: slugOf(r) }));

    var facts = el('dl', { class: 'facts' });
    [
      ['Implied value', money(r.implied_value_usd || 0)],
      ['TVL', money(r.tvl_usd || 0)],
      ['Alpha', pct(r.alpha || 0)],
      ['Age', (r.age_days || 0) + ' days'],
      ['Watchlist', r.watchlist ? 'yes' : 'no'],
      ['Category', r.category || 'other']
    ].forEach(function (f) {
      facts.appendChild(el('dt', { text: f[0] }));
      facts.appendChild(el('dd', { text: f[1] }));
    });
    drawer.appendChild(facts);

    drawer.appendChild(el('h3', { text: 'Farm plan' }));
    var steps = r.farm_steps || [];
    if (!steps.length) {
      drawer.appendChild(el('p', { class: 'muted', text: 'No farm plan recorded.' }));
    } else {
      var ol = el('ol', { class: 'steps' });
      steps.forEach(function (s) {
        ol.appendChild(el('li', { text: s }));
      });
      drawer.appendChild(ol);
    }

    drawer.appendChild(el('button', {
      class: 'close', text: 'Close',
      onclick: function () { closeDrawer(); }
    }));

    drawer.classList.add('open');
    if (scrim) scrim.classList.add('open');
    drawer.setAttribute('aria-hidden', 'false');
  }

  function closeDrawer() {
    state.open = null;
    var drawer = document.getElementById('drawer');
    var scrim = document.getElementById('scrim');
    if (drawer) { drawer.classList.remove('open'); drawer.setAttribute('aria-hidden', 'true'); }
    if (scrim) scrim.classList.remove('open');
  }

  // ---- controls ---------------------------------------------------------

  function bindControls() {
    var search = document.getElementById('search');
    if (search) {
      search.addEventListener('input', function () {
        state.query = search.value;
        renderBoard();
      });
    }

    var cat = document.getElementById('category');
    if (cat) {
      categories.forEach(function (c) {
        cat.appendChild(el('option', { value: c, text: c }));
      });
      cat.addEventListener('change', function () {
        state.category = cat.value;
        renderBoard();
      });
    }

    var tvl = document.getElementById('tvl');
    if (tvl) {
      tvl.addEventListener('input', function () {
        state.minTvl = Number(tvl.value) || 0;
        renderBoard();
      });
    }

    var sort = document.getElementById('sort');
    if (sort) {
      [
        ['value', 'Implied value'], ['tvl', 'TVL'],
        ['age', 'Age'], ['alpha', 'Alpha']
      ].forEach(function (o) {
        sort.appendChild(el('option', { value: o[0], text: o[1] }));
      });
      sort.addEventListener('change', function () {
        state.sort = sort.value;
        renderBoard();
      });
    }

    var scrim = document.getElementById('scrim');
    if (scrim) scrim.addEventListener('click', closeDrawer);

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeDrawer();
    });
  }

  // ---- boot -------------------------------------------------------------

  bindControls();
  renderBoard();
})();
