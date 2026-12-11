// Token Radar dashboard controller (authored rewrite). Reads window.RADAR from
// data.js, renders the ranked board, opens a per-protocol drawer with the farm
// plan, and keeps every interaction local. No framework, no network: same
// data.js in, same DOM out.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA || !DATA.board || !DATA.board.rows) return;

  var app = document.getElementById('board');
  if (!app) return;

  var rows = DATA.board.rows;
  var radar = DATA.radar || {};
  var model = DATA.model || {};

  // ---- tiny helpers -------------------------------------------------------
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function money(v) {
    if (typeof v !== 'number' || !isFinite(v)) return '—';
    if (v >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B';
    if (v >= 1e6) return '$' + (v / 1e6).toFixed(2) + 'M';
    if (v >= 1e3) return '$' + (v / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(v).toLocaleString('en-US');
  }
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function slugOf(r) { return String(r.slug || ''); }

  // ---- state -------------------------------------------------------------
  var state = {
    query: '',
    cat: 'all',
    minRank: 1,
    maxRank: rows.length,
    sort: 'rank',
    open: null
  };

  // ---- derived facets ----------------------------------------------------
  function categories() {
    var seen = {}, out = [];
    rows.forEach(function (r) {
      var c = r.category || 'other';
      if (!seen[c]) { seen[c] = 1; out.push(c); }
    });
    out.sort();
    return out;
  }
  function watchlist() {
    var w = radar.watchlist || [];
    var set = {};
    w.forEach(function (s) { set[String(s)] = 1; });
    return set;
  }
  function filtered() {
    var q = state.query.trim().toLowerCase();
    var wl = watchlist();
    return rows.filter(function (r) {
      if (r.rank < state.minRank || r.rank > state.maxRank) return false;
      if (state.cat !== 'all' && (r.category || 'other') !== state.cat) return false;
      if (q) {
        var hay = (r.name + ' ' + r.slug + ' ' + (r.category || '')).toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    }).sort(function (a, b) {
      if (state.sort === 'value') return b.implied_value_usd - a.implied_value_usd;
      if (state.sort === 'name') return a.name.localeCompare(b.name);
      return a.rank - b.rank;
    });
  }

  // ---- board rendering ---------------------------------------------------
  function renderBoard() {
    app.innerHTML = '';
    var head = el('div', 'row head');
    head.appendChild(el('span', 'c-rank', '#'));
    head.appendChild(el('span', 'c-name', 'Protocol'));
    head.appendChild(el('span', 'c-cat', 'Category'));
    head.appendChild(el('span', 'c-val', 'Implied value'));
    head.appendChild(el('span', 'c-watch', 'Watch'));
    app.appendChild(head);

    var list = filtered();
    if (!list.length) {
      var empty = el('div', 'empty', 'No protocol matches this filter.');
      app.appendChild(empty);
      return;
    }
    var wl = watchlist();
    list.forEach(function (r) {
      var row = el('div', 'row' + (wl[slugOf(r)] ? ' is-watch' : ''));
      row.dataset.slug = slugOf(r);
      row.appendChild(el('span', 'c-rank', String(r.rank)));
      var name = el('span', 'c-name');
      name.appendChild(el('span', 'name', r.name || r.slug));
      name.appendChild(el('span', 'slug', slugOf(r)));
      row.appendChild(name);
      row.appendChild(el('span', 'c-cat', r.category || 'other'));
      row.appendChild(el('span', 'c-val', money(r.implied_value_usd)));
      row.appendChild(el('span', 'c-watch', wl[slugOf(r)] ? '★' : ''));
      row.addEventListener('click', function () { openDrawer(r); });
      app.appendChild(row);
    });
  }

  // ---- drawer -----------------------------------------------------------
  function openDrawer(r) {
    state.open = slugOf(r);
    document.body.classList.add('drawer-open');
    var d = document.getElementById('drawer');
    if (!d) return;
    d.innerHTML = '';
    var title = el('div', 'd-title', r.name || r.slug);
    var sub = el('div', 'd-sub', '#' + r.rank + ' · ' + (r.category || 'other') + ' · ' + slugOf(r));
    d.appendChild(title);
    d.appendChild(sub);

    var val = el('div', 'd-value', money(r.implied_value_usd));
    val.appendChild(el('span', 'd-value-label', 'implied value if the record stayed as it is'));
    d.appendChild(val);

    var steps = r.farm_steps || [];
    if (steps.length) {
      d.appendChild(el('h4', '', 'Farm plan'));
      var ol = el('ol', 'steps');
      steps.forEach(function (s) {
        var li = el('li', '', s);
        ol.appendChild(li);
      });
      d.appendChild(ol);
    }

    var close = el('button', 'd-close', 'Close');
    close.addEventListener('click', closeDrawer);
    d.appendChild(close);
  }
  function closeDrawer() {
    state.open = null;
    document.body.classList.remove('drawer-open');
  }

  // ---- controls ---------------------------------------------------------
  function wireControls() {
    var search = document.getElementById('search');
    if (search) {
      search.addEventListener('input', function () {
        state.query = search.value || '';
        renderBoard();
      });
    }
    var cats = document.getElementById('cats');
    if (cats) {
      cats.addEventListener('change', function (e) {
        state.cat = e.target.value || 'all';
        renderBoard();
      });
    }
    var sortSel = document.getElementById('sort');
    if (sortSel) {
      sortSel.addEventListener('change', function (e) {
        state.sort = e.target.value || 'rank';
        renderBoard();
      });
    }
    var minR = document.getElementById('min-rank');
    var maxR = document.getElementById('max-rank');
    function onRange() {
      state.minRank = parseInt(minR && minR.value, 10) || 1;
      state.maxRank = parseInt(maxR && maxR.value, 10) || rows.length;
      if (state.maxRank > rows.length) state.maxRank = rows.length;
      if (state.minRank > state.maxRank) state.minRank = state.maxRank;
      renderBoard();
    }
    if (minR) minR.addEventListener('input', onRange);
    if (maxR) maxR.addEventListener('input', onRange);

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeDrawer();
    });
  }

  // ---- model blurb -------------------------------------------------------
  function renderModel() {
    var box = document.getElementById('model');
    if (!box) return;
    var m = model;
    box.innerHTML = '';
    box.appendChild(el('h3', '', 'How the board is scored'));
    var lines = [];
    if (m && m.shape) lines.push(m.shape);
    if (m && m.weights) lines.push('Weights: ' + m.weights);
    if (m && m.note) lines.push(m.note);
    if (!lines.length) lines.push('TVL carries most of the weight; age and category modulate it.');
    lines.forEach(function (l) { box.appendChild(el('p', '', l)); });
  }

  // ---- boot -------------------------------------------------------------
  renderBoard();
  wireControls();
  renderModel();
})();
