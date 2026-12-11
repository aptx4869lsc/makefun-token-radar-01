// Token Radar dashboard controller. Reads window.RADAR from data.js, renders the
// ranked board, opens a per-protocol drawer with the farm plan, and keeps every
// interaction local. No framework, no network: same data.js in, same DOM out.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA || !DATA.board || !DATA.board.rows) return;

  var app = document.getElementById('board');
  if (!app) return;

  var rows = DATA.board.rows;
  var radar = DATA.radar || {};
  var model = DATA.model || {};

  var state = {
    query: '',
    category: 'all',
    watchlistOnly: false,
    sort: 'rank',
    page: 1,
    pageSize: 40,
    openSlug: null
  };

  // ---- helpers ----------------------------------------------------------

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function money(n) {
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + n.toFixed(0);
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function slugify(s) {
    return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  }

  function categories() {
    var seen = {};
    rows.forEach(function (r) {
      if (r.category) seen[r.category] = true;
    });
    return Object.keys(seen).sort();
  }

  function filtered() {
    var q = state.query.trim().toLowerCase();
    return rows.filter(function (r) {
      if (state.watchlistOnly && !r.watchlist) return false;
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (!q) return true;
      var hay = (r.slug + ' ' + r.name + ' ' + (r.category || '')).toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }

  function sorted(list) {
    var copy = list.slice();
    if (state.sort === 'value') {
      copy.sort(function (a, b) { return b.implied_value_usd - a.implied_value_usd; });
    } else if (state.sort === 'name') {
      copy.sort(function (a, b) { return a.name.localeCompare(b.name); });
    } else {
      copy.sort(function (a, b) { return a.rank - b.rank; });
    }
    return copy;
  }

  // ---- header / model card ---------------------------------------------

  function renderHeader() {
    var head = document.getElementById('head');
    if (!head) return;
    head.innerHTML = '';
    var title = el('h1', 'title', 'Token launch radar');
    head.appendChild(title);
    var sub = el('p', 'sub',
      'Pre-token protocols ranked by implied value — what the record is worth if it stays as it is, ' +
      'and what to farm before or after a token is issued.');
    head.appendChild(sub);
    if (model && model.label) {
      head.appendChild(el('p', 'model', 'Model: ' + esc(model.label)));
    }
    if (radar.watchlist && radar.watchlist.length) {
      head.appendChild(el('p', 'model',
        'Watchlist: ' + radar.watchlist.length + ' protocols'));
    }
  }

  // ---- controls ---------------------------------------------------------

  function renderControls() {
    var bar = document.getElementById('controls');
    if (!bar) return;
    bar.innerHTML = '';

    var search = el('input', 'search');
    search.type = 'search';
    search.placeholder = 'Filter by name, slug or category…';
    search.value = state.query;
    search.addEventListener('input', function () {
      state.query = search.value;
      state.page = 1;
      renderTable();
    });
    bar.appendChild(search);

    var cat = el('select', 'select');
    cat.appendChild(el('option', null, 'All categories'));
    cat.value = 'all';
    categories().forEach(function (c) {
      var opt = el('option', null, c);
      opt.value = c;
      cat.appendChild(opt);
    });
    cat.value = state.category;
    cat.addEventListener('change', function () {
      state.category = cat.value;
      state.page = 1;
      renderTable();
    });
    bar.appendChild(cat);

    var watch = el('button', 'btn', 'Watchlist only');
    watch.type = 'button';
    watch.setAttribute('aria-pressed', String(state.watchlistOnly));
    watch.addEventListener('click', function () {
      state.watchlistOnly = !state.watchlistOnly;
      state.page = 1;
      renderControls();
      renderTable();
    });
    bar.appendChild(watch);

    var sortSel = el('select', 'select');
    [['rank', 'Rank'], ['value', 'Value'], ['name', 'Name']].forEach(function (pair) {
      var opt = el('option', null, pair[1]);
      opt.value = pair[0];
      sortSel.appendChild(opt);
    });
    sortSel.value = state.sort;
    sortSel.addEventListener('change', function () {
      state.sort = sortSel.value;
      renderTable();
    });
    bar.appendChild(sortSel);
  }

  // ---- table ------------------------------------------------------------

  function renderTable() {
    var table = document.getElementById('rows');
    if (!table) return;
    var list = sorted(filtered());
    var total = list.length;
    var pages = Math.max(1, Math.ceil(total / state.pageSize));
    if (state.page > pages) state.page = pages;
    var start = (state.page - 1) * state.pageSize;
    var slice = list.slice(start, start + state.pageSize);

    table.innerHTML = '';
    var head = el('thead');
    var headRow = el('tr');
    [['#', 'rank'], ['Protocol', 'name'], ['Category', 'cat'], ['Value', 'val'], ['Farm', 'farm']].forEach(function (col) {
      var th = el('th', col[1], col[0]);
      headRow.appendChild(th);
    });
    head.appendChild(headRow);
    table.appendChild(head);

    var body = el('tbody');
    slice.forEach(function (r) {
      var tr = el('tr');
      tr.dataset.slug = r.slug;
      tr.tabIndex = 0;
      tr.appendChild(el('td', 'rank', String(r.rank)));
      var nameCell = el('td', 'name');
      var nameLink = el('button', 'name-link', r.name);
      nameLink.type = 'button';
      nameLink.addEventListener('click', function () { openDrawer(r.slug); });
      nameCell.appendChild(nameLink);
      if (r.watchlist) nameCell.appendChild(el('span', 'tag', 'watch'));
      tr.appendChild(nameCell);
      tr.appendChild(el('td', 'cat', r.category || '—'));
      tr.appendChild(el('td', 'val', money(r.implied_value_usd)));
      tr.appendChild(el('td', 'farm', (r.farm_steps || []).length + ' steps'));
      tr.addEventListener('click', function () { openDrawer(r.slug); });
      tr.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDrawer(r.slug); }
      });
      body.appendChild(tr);
    });
    table.appendChild(body);

    renderPager(total, pages);
    renderSummary(total, list.length);
  }

  function renderPager(total, pages) {
    var pager = document.getElementById('pager');
    if (!pager) return;
    pager.innerHTML = '';
    if (pages <= 1) {
      pager.appendChild(el('span', 'muted', total + ' protocols'));
      return;
    }
    var prev = el('button', 'btn', 'Prev');
    prev.type = 'button';
    prev.disabled = state.page <= 1;
    prev.addEventListener('click', function () { state.page--; renderTable(); });
    pager.appendChild(prev);
    pager.appendChild(el('span', 'muted', 'Page ' + state.page + ' / ' + pages));
    var next = el('button', 'btn', 'Next');
    next.type = 'button';
    next.disabled = state.page >= pages;
    next.addEventListener('click', function () { state.page++; renderTable(); });
    pager.appendChild(next);
  }

  function renderSummary(total, shown) {
    var sum = document.getElementById('summary');
    if (!sum) return;
    var top = sorted(filtered())[0];
    sum.innerHTML = '';
    sum.appendChild(el('span', 'muted', shown + ' shown / ' + total + ' matched'));
    if (top) {
      sum.appendChild(el('span', 'muted', ' · top: ' + esc(top.name) + ' at ' + money(top.implied_value_usd)));
    }
  }

  // ---- drawer -----------------------------------------------------------

  function openDrawer(slug) {
    state.openSlug = slug;
    var row = null;
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].slug === slug) { row = rows[i]; break; }
    }
    if (!row) return;

    var drawer = document.getElementById('drawer');
    var overlay = document.getElementById('overlay');
    if (!drawer || !overlay) return;

    drawer.innerHTML = '';
    drawer.appendChild(el('h2', 'drawer-title', row.name));
    drawer.appendChild(el('p', 'drawer-sub', row.slug + (row.category ? ' · ' + row.category : '')));

    var facts = el('div', 'facts');
    [['Implied value', money(row.implied_value_usd)],
     ['Rank', String(row.rank) + ' of ' + rows.length],
     ['Watchlist', row.watchlist ? 'yes' : 'no'],
     ['Farm steps', (row.farm_steps || []).length]].forEach(function (pair) {
      var dt = el('dt', null, pair[0]);
      var dd = el('dd', null, pair[1]);
      facts.appendChild(dt);
      facts.appendChild(dd);
    });
    drawer.appendChild(facts);

    var h3 = el('h3', null, 'Farm plan');
    drawer.appendChild(h3);
    var steps = row.farm_steps || [];
    steps.forEach(function (step, idx) {
      var li = el('li', 'step');
      li.appendChild(el('span', 'step-n', String(idx + 1)));
      li.appendChild(el('span', 'step-t', step));
      drawer.appendChild(li);
    });
    if (!steps.length) drawer.appendChild(el('p', 'muted', 'No farm plan recorded.'));

    var close = el('button', 'btn primary', 'Close');
    close.type = 'button';
    close.addEventListener('click', closeDrawer);
    drawer.appendChild(close);

    drawer.classList.add('open');
    overlay.classList.add('open');
    if (drawer.focus) drawer.focus();
  }

  function closeDrawer() {
    state.openSlug = null;
    var drawer = document.getElementById('drawer');
    var overlay = document.getElementById('overlay');
    if (drawer) drawer.classList.remove('open');
    if (overlay) overlay.classList.remove('open');
  }

  // ---- boot -------------------------------------------------------------

  function boot() {
    renderHeader();
    renderControls();
    renderTable();

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeDrawer();
    });
    var overlay = document.getElementById('overlay');
    if (overlay) {
      overlay.addEventListener('click', closeDrawer);
    }
    var filterInput = document.querySelector('.search');
    if (filterInput) {
      filterInput.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') { filterInput.value = ''; state.query = ''; renderTable(); }
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
}());
