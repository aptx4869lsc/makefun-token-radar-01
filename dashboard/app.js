// Token Radar dashboard controller (authored rewrite, round 8). Reads window.RADAR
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

  // ---- tiny helpers -------------------------------------------------------
  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }
  function money(n) {
    n = Number(n) || 0;
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(n);
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // ---- state --------------------------------------------------------------
  var state = { filter: 'all', query: '', open: null };

  var filters = [
    { id: 'all', label: 'All' },
    { id: 'watchlist', label: 'Watchlist' },
    { id: 'defi', label: 'DeFi' },
    { id: 'lending', label: 'Lending' },
    { id: 'dex', label: 'DEX' },
    { id: 'bridge', label: 'Bridge' },
    { id: 'other', label: 'Other' }
  ];

  function categoryOf(row) {
    var c = String(row.category || '').toLowerCase();
    if (c === 'lending' || c === 'money market') return 'lending';
    if (c === 'dex' || c === 'amm') return 'dex';
    if (c === 'bridge' || c === 'cross-chain') return 'bridge';
    if (c === 'defi') return 'defi';
    return 'other';
  }

  function visibleRows() {
    var q = state.query.trim().toLowerCase();
    return rows.filter(function (row) {
      if (state.filter === 'watchlist' && !row.watchlist) return false;
      if (state.filter !== 'all' && state.filter !== 'watchlist' &&
          categoryOf(row) !== state.filter) return false;
      if (!q) return true;
      return (row.name + ' ' + row.slug + ' ' + (row.category || '')).toLowerCase().indexOf(q) >= 0;
    });
  }

  // ---- board rendering ----------------------------------------------------
  function renderBoard() {
    app.innerHTML = '';
    var list = visibleRows();

    var head = el('div', 'row head');
    head.appendChild(el('span', 'c-rank', '#'));
    head.appendChild(el('span', 'c-name', 'Protocol'));
    head.appendChild(el('span', 'c-cat', 'Category'));
    head.appendChild(el('span', 'c-tvl', 'TVL'));
    head.appendChild(el('span', 'c-val', 'Implied value'));
    head.appendChild(el('span', 'c-farm', 'Farm plan'));
    app.appendChild(head);

    if (!list.length) {
      var empty = el('div', 'empty', 'No protocol matches this filter.');
      app.appendChild(empty);
      return;
    }

    list.forEach(function (row, i) {
      var r = el('div', 'row' + (row.watchlist ? ' watched' : ''));
      r.dataset.slug = row.slug;
      r.appendChild(el('span', 'c-rank', String(row.rank)));
      var name = el('span', 'c-name');
      name.appendChild(el('span', 'nm', row.name));
      if (row.watchlist) name.appendChild(el('span', 'tag', 'watchlist'));
      r.appendChild(name);
      r.appendChild(el('span', 'c-cat', row.category || '—'));
      r.appendChild(el('span', 'c-tvl', money(row.tvl_usd)));
      r.appendChild(el('span', 'c-val', money(row.implied_value_usd)));
      var farm = el('span', 'c-farm');
      farm.appendChild(el('span', 'steps', (row.farm_steps || []).length + ' steps'));
      farm.appendChild(el('span', 'caret', '▸'));
      r.appendChild(farm);
      r.addEventListener('click', function () { toggleDrawer(row.slug); });
      app.appendChild(r);
    });
  }

  // ---- filter bar ---------------------------------------------------------
  function renderFilters() {
    var bar = document.getElementById('filters');
    if (!bar) return;
    bar.innerHTML = '';
    filters.forEach(function (f) {
      var b = el('button', 'chip' + (state.filter === f.id ? ' on' : ''), f.label);
      b.type = 'button';
      b.addEventListener('click', function () {
        state.filter = f.id;
        renderFilters();
        renderBoard();
      });
      bar.appendChild(b);
    });
  }

  // ---- drawer -------------------------------------------------------------
  var drawer = document.getElementById('drawer');
  var backdrop = document.getElementById('backdrop');

  function toggleDrawer(slug) {
    if (state.open === slug) { closeDrawer(); return; }
    openDrawer(slug);
  }

  function openDrawer(slug) {
    var row = rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    state.open = slug;
    renderDrawer(row);
    if (drawer) drawer.classList.add('open');
    if (backdrop) backdrop.classList.add('on');
  }

  function closeDrawer() {
    state.open = null;
    if (drawer) drawer.classList.remove('open');
    if (backdrop) backdrop.classList.remove('on');
  }

  function renderDrawer(row) {
    if (!drawer) return;
    drawer.innerHTML = '';

    var head = el('div', 'd-head');
    var h = el('h2', 'd-title', row.name);
    head.appendChild(h);
    head.appendChild(el('div', 'd-sub', row.slug + ' · rank ' + row.rank +
      ' · ' + (row.category || 'uncategorised')));
    var close = el('button', 'd-close', '✕');
    close.type = 'button';
    close.addEventListener('click', closeDrawer);
    head.appendChild(close);
    drawer.appendChild(head);

    var stats = el('div', 'd-stats');
    stats.appendChild(stat('TVL', money(row.tvl_usd)));
    stats.appendChild(stat('Implied value', money(row.implied_value_usd)));
    stats.appendChild(stat('Watchlist', row.watchlist ? 'yes' : 'no'));
    drawer.appendChild(stats);

    var note = el('div', 'd-note', row.note || '');
    drawer.appendChild(note);

    var plan = el('div', 'd-plan');
    plan.appendChild(el('h3', '', 'Farm plan'));
    var steps = row.farm_steps || [];
    steps.forEach(function (s, i) {
      var li = el('div', 'step');
      li.appendChild(el('span', 'step-n', String(i + 1)));
      li.appendChild(el('span', 'step-t', s));
      plan.appendChild(li);
    });
    drawer.appendChild(plan);

    var foot = el('div', 'd-foot');
    foot.appendChild(el('span', '', 'Model: ' + (model.label || 'radar v1')));
    drawer.appendChild(foot);
  }

  function stat(label, value) {
    var s = el('div', 'stat');
    s.appendChild(el('span', 'stat-l', label));
    s.appendChild(el('span', 'stat-v', value));
    return s;
  }

  // ---- search -------------------------------------------------------------
  var search = document.getElementById('search');
  if (search) {
    search.addEventListener('input', function () {
      state.query = search.value;
      renderBoard();
    });
  }

  // ---- model card ---------------------------------------------------------
  function renderModel() {
    var card = document.getElementById('model-card');
    if (!card) return;
    card.innerHTML = '';
    var bits = [];
    if (model.label) bits.push(model.label);
    if (model.tvl_weight != null) bits.push('TVL weight ' + model.tvl_weight);
    if (model.age_weight != null) bits.push('age weight ' + model.age_weight);
    if (model.watch_weight != null) bits.push('watch weight ' + model.watch_weight);
    if (radar.watchlist_count != null) bits.push(radar.watchlist_count + ' watchlisted');
    if (radar.rows) bits.push(radar.rows + ' ranked');
    card.textContent = bits.join(' · ');
  }

  // ---- keyboard -----------------------------------------------------------
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeDrawer();
  });
  if (backdrop) backdrop.addEventListener('click', closeDrawer);

  // ---- boot --------------------------------------------------------------
  renderFilters();
  renderBoard();
  renderModel();
})();
