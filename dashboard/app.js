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

  // ---- helpers ---------------------------------------------------------------

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else node.setAttribute(k, attrs[k]);
      });
    }
    if (children) {
      (Array.isArray(children) ? children : [children]).forEach(function (c) {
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

  // ---- state ------------------------------------------------------------------

  var state = { filter: 'all', query: '', open: null };

  var filters = [
    { id: 'all', label: 'All protocols' },
    { id: 'watchlist', label: 'Watchlist' },
    { id: 'defi', label: 'DeFi' },
    { id: 'bridge', label: 'Bridges' },
    { id: 'lending', label: 'Lending' },
    { id: 'dex', label: 'DEX' }
  ];

  function categoryOf(row) {
    var c = (row.category || '').toLowerCase();
    if (c.indexOf('bridge') >= 0) return 'bridge';
    if (c.indexOf('lend') >= 0) return 'lending';
    if (c.indexOf('dex') >= 0 || c.indexOf('swap') >= 0) return 'dex';
    if (c.indexOf('defi') >= 0 || c.indexOf('yield') >= 0) return 'defi';
    return 'defi';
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

  // ---- board rendering --------------------------------------------------------

  function renderBoard() {
    app.innerHTML = '';
    var list = visibleRows();

    var head = el('thead', null, [
      el('tr', null, [
        el('th', { text: '#' }),
        el('th', { text: 'Protocol' }),
        el('th', { text: 'Category' }),
        el('th', { text: 'TVL', class: 'num' }),
        el('th', { text: 'Implied value', class: 'num' }),
        el('th', { text: 'Farm plan' })
      ])
    ]);

    var body = el('tbody');
    if (!list.length) {
      body.appendChild(el('tr', null, [
        el('td', { colspan: 6, text: 'No protocol matches this filter.' })
      ]));
    }
    list.forEach(function (r) {
      var tr = el('tr', { class: 'row' + (r.watchlist ? ' watch' : '') + (state.open === r.slug ? ' open' : '') });
      tr.addEventListener('click', function () { toggleDrawer(r.slug); });
      tr.appendChild(el('td', { class: 'rank', text: String(r.rank) }));
      tr.appendChild(el('td', null, [
        el('div', { class: 'name', text: r.name }),
        el('div', { class: 'slug', text: r.slug })
      ]));
      tr.appendChild(el('td', { text: r.category || '—' }));
      tr.appendChild(el('td', { class: 'num', text: money(r.tvl_usd || 0) }));
      tr.appendChild(el('td', { class: 'num strong', text: money(r.implied_value_usd) }));
      tr.appendChild(el('td', { class: 'num', text: String((r.farm_steps || []).length) + ' steps' }));
      body.appendChild(tr);
    });

    var table = el('table', null, [head, body]);
    app.appendChild(table);
    renderMeta(list.length);
  }

  function renderMeta(count) {
    var meta = document.getElementById('meta');
    if (!meta) return;
    var wl = rows.filter(function (r) { return r.watchlist; }).length;
    meta.innerHTML = '';
    meta.appendChild(el('span', { class: 'pill', text: count + ' shown' }));
    meta.appendChild(el('span', { class: 'pill', text: rows.length + ' total' }));
    meta.appendChild(el('span', { class: 'pill', text: wl + ' watchlist' }));
    meta.appendChild(el('span', { class: 'pill', text: 'rank by implied value' }));
  }

  // ---- drawer ----------------------------------------------------------------

  function toggleDrawer(slug) {
    state.open = state.open === slug ? null : slug;
    renderBoard();
    renderDrawer();
  }

  function renderDrawer() {
    var d = document.getElementById('drawer');
    if (!d) return;
    if (!state.open) { d.innerHTML = ''; d.classList.remove('show'); return; }
    var r = rows.filter(function (x) { return x.slug === state.open; })[0];
    if (!r) return;
    d.innerHTML = '';
    d.classList.add('show');

    var steps = r.farm_steps || [];
    var body = el('div', { class: 'drawer-body' }, [
      el('h2', { text: r.name }),
      el('div', { class: 'drawer-sub', text: r.slug + ' · rank ' + r.rank + ' · ' + (r.category || 'uncategorised') }),
      el('div', { class: 'kv' }, [
        el('div', { class: 'k', text: 'Implied value' }),
        el('div', { class: 'v strong', text: money(r.implied_value_usd) })
      ]),
      el('div', { class: 'kv' }, [
        el('div', { class: 'k', text: 'TVL' }),
        el('div', { class: 'v', text: money(r.tvl_usd || 0) })
      ]),
      el('div', { class: 'kv' }, [
        el('div', { class: 'k', text: 'Watchlist' }),
        el('div', { class: 'v', text: r.watchlist ? 'yes' : 'no' })
      ]),
      el('h3', { text: 'Farm plan' }),
      el('ol', { class: 'steps' }, steps.map(function (s, i) {
        return el('li', null, [
          el('div', { class: 'step-title', text: (i + 1) + '. ' + (s.title || s.step || 'Step ' + (i + 1)) }),
          el('div', { class: 'step-body', text: s.body || s.text || '' })
        ]);
      }))
    ]);
    d.appendChild(body);
  }

  // ---- controls ---------------------------------------------------------------

  function renderControls() {
    var bar = document.getElementById('controls');
    if (!bar) return;
    bar.innerHTML = '';
    filters.forEach(function (f) {
      var b = el('button', {
        class: 'chip' + (state.filter === f.id ? ' active' : ''),
        text: f.label,
        onclick: function () { state.filter = f.id; renderBoard(); renderControls(); }
      });
      bar.appendChild(b);
    });
    var search = document.getElementById('search');
    if (search) {
      search.value = state.query;
      search.addEventListener('input', function () {
        state.query = search.value;
        renderBoard();
      });
    }
  }

  // ---- model blurb -------------------------------------------------------------

  function renderModel() {
    var m = document.getElementById('model');
    if (!m || !model) return;
    m.innerHTML = '';
    var bits = [];
    if (model.description) bits.push(model.description);
    if (model.formula) bits.push('Formula: ' + model.formula);
    if (model.caps) bits.push('Caps: text ' + model.caps.text_max_bytes + ' bytes · screenshots ' + model.caps.screenshots.max + ' × ' + model.caps.screenshots.max_bytes + ' bytes');
    bits.forEach(function (b) { m.appendChild(el('p', { text: b })); });
  }

  // ---- boot -------------------------------------------------------------------

  function boot() {
    renderControls();
    renderBoard();
    renderDrawer();
    renderModel();
    var close = document.getElementById('drawer-close');
    if (close) close.addEventListener('click', function () { state.open = null; renderBoard(); renderDrawer(); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && state.open) { state.open = null; renderBoard(); renderDrawer(); }
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
}());
