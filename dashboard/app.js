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

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // ---- state ------------------------------------------------------------

  var state = { filter: 'all', query: '', open: null };

  var filters = ['all', 'watchlist', 'defi', 'game', 'infra', 'other'];

  function categoryOf(row) {
    var c = (row.category || '').toLowerCase();
    if (c.indexOf('defi') >= 0) return 'defi';
    if (c.indexOf('game') >= 0 || c.indexOf('gaming') >= 0) return 'game';
    if (c.indexOf('infra') >= 0 || c.indexOf('tool') >= 0) return 'infra';
    return 'other';
  }

  function visibleRows() {
    var q = state.query.trim().toLowerCase();
    return rows.filter(function (r) {
      if (state.filter === 'watchlist' && !r.watchlist) return false;
      if (state.filter !== 'all' && state.filter !== 'watchlist' && categoryOf(r) !== state.filter) return false;
      if (q) {
        var hay = (r.slug + ' ' + r.name + ' ' + (r.category || '')).toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
  }

  // ---- render: board ----------------------------------------------------

  function renderBoard() {
    app.innerHTML = '';
    var list = visibleRows();

    if (!list.length) {
      app.appendChild(el('p', { class: 'empty', text: 'No protocol matches that filter.' }));
      return;
    }

    var head = el('thead');
    var headRow = el('tr');
    [['Rank', 8], ['Protocol', null], ['Category', null], ['TVL', null], ['Implied value', null], ['Farm plan', null]].forEach(function (c) {
      headRow.appendChild(el('th', { text: c[0], style: c[1] ? 'width:' + c[1] + '%' : null }));
    });
    head.appendChild(headRow);

    var body = el('tbody');
    list.forEach(function (r) {
      var tr = el('tr', {
        class: r.watchlist ? 'watch' : '',
        onclick: function () { openDrawer(r); }
      });
      tr.appendChild(el('td', { class: 'rank', text: String(r.rank) }));
      tr.appendChild(el('td', { class: 'name' }, [
        el('span', { class: 'slug', text: r.slug }),
        r.watchlist ? el('span', { class: 'tag', text: 'watch' }) : null
      ]));
      tr.appendChild(el('td', { class: 'cat', text: r.category || '—' }));
      tr.appendChild(el('td', { class: 'tvl', text: money(r.tvl_usd || 0) }));
      tr.appendChild(el('td', { class: 'value', text: money(r.implied_value_usd) }));
      tr.appendChild(el('td', { class: 'steps-count', text: (r.farm_steps || []).length + ' steps' }));
      body.appendChild(tr);
    });

    var table = el('table', {}, [head, body]);
    app.appendChild(table);
  }

  // ---- render: drawer ---------------------------------------------------

  var drawer = document.getElementById('drawer');
  var backdrop = document.getElementById('backdrop');

  function openDrawer(r) {
    state.open = r.slug;
    if (drawer) {
      drawer.innerHTML = '';
      drawer.appendChild(el('h2', {}, [el('span', { class: 'd-name', text: r.name }), el('span', { class: 'd-slug', text: r.slug })]));
      var meta = el('div', { class: 'd-meta' });
      meta.appendChild(el('span', { class: 'chip', text: 'rank ' + r.rank }));
      meta.appendChild(el('span', { class: 'chip', text: money(r.implied_value_usd) }));
      meta.appendChild(el('span', { class: 'chip', text: money(r.tvl_usd || 0) + ' TVL' }));
      if (r.watchlist) meta.appendChild(el('span', { class: 'chip watch', text: 'watchlist' }));
      drawer.appendChild(meta);

      var steps = el('ol', { class: 'farm' });
      (r.farm_steps || []).forEach(function (s) {
        steps.appendChild(el('li', { text: s }));
      });
      drawer.appendChild(el('h3', { text: 'Farm plan' }));
      drawer.appendChild(steps);

      drawer.appendChild(el('p', { class: 'disclaimer', text: model.disclaimer || 'Implied value is the board\'s own claim, not a prediction of issuance.' }));
      drawer.classList.add('open');
      if (backdrop) backdrop.classList.add('open');
    }
  }

  function closeDrawer() {
    state.open = null;
    if (drawer) drawer.classList.remove('open');
    if (backdrop) backdrop.classList.remove('open');
  }

  // ---- render: model card -----------------------------------------------

  function renderModel() {
    var host = document.getElementById('model-card');
    if (!host) return;
    host.innerHTML = '';
    if (model.name) host.appendChild(el('h2', { text: model.name }));
    if (model.summary) host.appendChild(el('p', { class: 'model-summary', text: model.summary }));
    if (model.formula) {
      host.appendChild(el('pre', { class: 'formula', text: model.formula }));
    }
    if (model.caps) {
      var caps = el('ul', { class: 'caps' });
      Object.keys(model.caps).forEach(function (k) {
        caps.appendChild(el('li', {}, [el('strong', { text: k }), ' — ', String(model.caps[k])]));
      });
      host.appendChild(caps);
    }
  }

  // ---- render: radar summary --------------------------------------------

  function renderRadar() {
    var host = document.getElementById('radar-summary');
    if (!host) return;
    host.innerHTML = '';
    var items = [
      ['Protocols scored', rows.length],
      ['Watchlist', rows.filter(function (r) { return r.watchlist; }).length],
      ['Total implied value', money(rows.reduce(function (a, r) { return a + (r.implied_value_usd || 0); }, 0))],
      ['Median implied value', money(median(rows.map(function (r) { return r.implied_value_usd; })))]
    ];
    items.forEach(function (it) {
      host.appendChild(el('div', { class: 'stat' }, [
        el('span', { class: 'stat-label', text: it[0] }),
        el('span', { class: 'stat-value', text: String(it[1]) })
      ]));
    });
  }

  function median(arr) {
    if (!arr.length) return 0;
    var s = arr.slice().sort(function (a, b) { return a - b; });
    var m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
  }

  // ---- wire up controls --------------------------------------------------

  function wireControls() {
    var bar = document.getElementById('filters');
    if (bar) {
      bar.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-filter]');
        if (!btn) return;
        state.filter = btn.getAttribute('data-filter');
        Array.prototype.forEach.call(bar.querySelectorAll('[data-filter]'), function (b) {
          b.classList.toggle('active', b === btn);
        });
        renderBoard();
      });
    }

    var search = document.getElementById('search');
    if (search) {
      search.addEventListener('input', function () {
        state.query = search.value;
        renderBoard();
      });
    }

    var closeBtn = document.getElementById('drawer-close');
    if (closeBtn) closeBtn.addEventListener('click', closeDrawer);
    if (backdrop) backdrop.addEventListener('click', closeDrawer);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && state.open) closeDrawer();
    });
  }

  // ---- boot --------------------------------------------------------------

  function boot() {
    wireControls();
    renderModel();
    renderRadar();
    renderBoard();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
