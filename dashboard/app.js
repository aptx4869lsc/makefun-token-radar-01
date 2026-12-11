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

  // ---- tiny helpers -------------------------------------------------------
  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    if (attrs) {
      for (var k in attrs) {
        if (k === 'class') n.className = attrs[k];
        else if (k === 'text') n.textContent = attrs[k];
        else if (k.slice(0, 2) === 'on' && typeof attrs[k] === 'function') {
          n.addEventListener(k.slice(2), attrs[k], false);
        } else if (attrs[k] != null) n.setAttribute(k, attrs[k]);
      }
    }
    if (kids) {
      if (!Array.isArray(kids)) kids = [kids];
      for (var i = 0; i < kids.length; i++) {
        if (kids[i] == null) continue;
        n.appendChild(typeof kids[i] === 'string' ? document.createTextNode(kids[i]) : kids[i]);
      }
    }
    return n;
  }

  function money(n) {
    if (n == null || isNaN(n)) return '—';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(n).toLocaleString('en-US');
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // ---- state --------------------------------------------------------------
  var state = {
    filter: 'all',
    query: '',
    cat: 'all',
    sort: 'rank',
    open: null
  };

  function visibleRows() {
    var q = state.query.trim().toLowerCase();
    var out = [];
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (state.filter === 'watchlist' && !r.watchlist) continue;
      if (state.cat !== 'all' && r.category !== state.cat) continue;
      if (q) {
        var hay = (r.slug + ' ' + r.name + ' ' + (r.category || '')).toLowerCase();
        if (hay.indexOf(q) < 0) continue;
      }
      out.push(r);
    }
    if (state.sort === 'value') {
      out.sort(function (a, b) { return b.implied_value_usd - a.implied_value_usd; });
    } else if (state.sort === 'name') {
      out.sort(function (a, b) { return a.name.localeCompare(b.name); });
    }
    return out;
  }

  // ---- render: board ------------------------------------------------------
  function renderBoard() {
    app.innerHTML = '';
    var list = visibleRows();

    var head = el('thead', null, [
      el('tr', null, [
        el('th', { text: '#' }),
        el('th', { text: 'Protocol' }),
        el('th', { text: 'Category' }),
        el('th', { class: 'num', text: 'Implied value' }),
        el('th', { class: 'num', text: 'TVL' }),
        el('th', { text: 'Farm plan' })
      ])
    ]);
    var body = el('tbody');
    for (var i = 0; i < list.length; i++) {
      body.appendChild(renderRow(list[i], i + 1));
    }
    var table = el('table', { class: 'board' }, [head, body]);
    app.appendChild(table);

    var foot = el('p', { class: 'foot', text: list.length + ' of ' + rows.length + ' protocols shown' });
    app.appendChild(foot);
  }

  function renderRow(r, idx) {
    var tr = el('tr', { class: r.watchlist ? 'watch' : '' }, [
      el('td', { class: 'rank', text: String(r.rank) }),
      el('td', { class: 'name' }, [
        el('span', { class: 'slug', text: r.slug }),
        el('span', { class: 'nm', text: r.name })
      ]),
      el('td', { text: r.category || '—' }),
      el('td', { class: 'num val', text: money(r.implied_value_usd) }),
      el('td', { class: 'num', text: money(r.tvl_usd) }),
      el('td', { class: 'steps', text: (r.farm_steps || []).length + ' steps' })
    ]);
    tr.addEventListener('click', function () { openDrawer(r); });
    return tr;
  }

  // ---- render: drawer -----------------------------------------------------
  var drawer = null;
  function openDrawer(r) {
    closeDrawer();
    drawer = el('div', { class: 'drawer', role: 'dialog', 'aria-label': r.name }, [
      el('header', null, [
        el('h2', { text: r.name }),
        el('p', { class: 'sub', text: r.slug + ' · rank ' + r.rank + ' · ' + (r.category || 'uncategorized') })
      ]),
      el('section', { class: 'kv' }, [
        kv('Implied value', money(r.implied_value_usd)),
        kv('TVL', money(r.tvl_usd)),
        kv('Age', r.age_days != null ? r.age_days + ' days' : '—'),
        kv('Watchlist', r.watchlist ? 'yes' : 'no')
      ]),
      el('h3', { text: 'Farm plan' }),
      renderSteps(r.farm_steps || []),
      el('button', { class: 'close', text: 'Close', onclick: closeDrawer })
    ]);
    document.body.appendChild(drawer);
    state.open = r.slug;
  }

  function kv(k, v) {
    return el('div', { class: 'kv-row' }, [
      el('span', { class: 'k', text: k }),
      el('span', { class: 'v', text: v })
    ]);
  }

  function renderSteps(steps) {
    var ol = el('ol', { class: 'steps' });
    for (var i = 0; i < steps.length; i++) {
      ol.appendChild(el('li', null, [
        el('span', { class: 'step-no', text: String(i + 1) }),
        el('span', { class: 'step-body', text: steps[i] })
      ]));
    }
    return ol;
  }

  function closeDrawer() {
    if (drawer && drawer.parentNode) drawer.parentNode.removeChild(drawer);
    drawer = null;
    state.open = null;
  }

  // ---- render: model card -------------------------------------------------
  function renderModel() {
    var host = document.getElementById('model');
    if (!host) return;
    host.innerHTML = '';
    var bits = [];
    if (model.name) bits.push(model.name);
    if (model.formula) bits.push(model.formula);
    if (model.caps) {
      bits.push('caps: ' + esc(JSON.stringify(model.caps)));
    }
    host.appendChild(el('p', { class: 'model-blurb', text: bits.join(' — ') }));
    if (model.disclosure) {
      host.appendChild(el('p', { class: 'model-disclosure', text: model.disclosure }));
    }
  }

  // ---- render: radar summary ---------------------------------------------
  function renderRadar() {
    var host = document.getElementById('radar');
    if (!host) return;
    host.innerHTML = '';
    var s = radar.summary || {};
    host.appendChild(el('div', { class: 'stat' }, [
      el('span', { class: 'stat-num', text: String(s.protocols != null ? s.protocols : rows.length) }),
      el('span', { class: 'stat-label', text: 'protocols scored' })
    ]));
    host.appendChild(el('div', { class: 'stat' }, [
      el('span', { class: 'stat-num', text: money(s.total_implied) }),
      el('span', { class: 'stat-label', text: 'implied value' })
    ]));
    host.appendChild(el('div', { class: 'stat' }, [
      el('span', { class: 'stat-num', text: String(s.watchlist || 0) }),
      el('span', { class: 'stat-label', text: 'on watchlist' })
    ]));
  }

  // ---- controls -----------------------------------------------------------
  function bindControls() {
    var q = document.getElementById('q');
    if (q) {
      q.addEventListener('input', function () {
        state.query = q.value;
        renderBoard();
      });
    }
    var f = document.getElementById('filter');
    if (f) {
      f.addEventListener('change', function () {
        state.filter = f.value;
        renderBoard();
      });
    }
    var c = document.getElementById('cat');
    if (c) {
      c.addEventListener('change', function () {
        state.cat = c.value;
        renderBoard();
      });
    }
    var s = document.getElementById('sort');
    if (s) {
      s.addEventListener('change', function () {
        state.sort = s.value;
        renderBoard();
      });
    }
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeDrawer();
    });
  }

  // ---- boot ---------------------------------------------------------------
  function boot() {
    renderRadar();
    renderModel();
    renderBoard();
    bindControls();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
