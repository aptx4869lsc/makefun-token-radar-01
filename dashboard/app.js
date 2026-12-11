// Token Radar dashboard controller (authored rewrite, round 23). Reads window.RADAR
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
    (children || []).forEach(function (c) {
      if (c == null) return;
      node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    });
    return node;
  }

  function money(n) {
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(n).toLocaleString();
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // ---- state --------------------------------------------------------------

  var state = { filter: 'all', query: '', open: null };

  var filters = [
    { id: 'all', label: 'All protocols' },
    { id: 'watchlist', label: 'Watchlist' },
    { id: 'high', label: 'Implied value > $10M' },
    { id: 'mid', label: '$1M – $10M' },
    { id: 'low', label: '< $1M' }
  ];

  // ---- board rendering ----------------------------------------------------

  function visibleRows() {
    var q = state.query.trim().toLowerCase();
    return rows.filter(function (r) {
      if (state.filter === 'watchlist' && !r.watchlist) return false;
      if (state.filter === 'high' && !(r.implied_value_usd > 1e7)) return false;
      if (state.filter === 'mid' && !(r.implied_value_usd >= 1e6 && r.implied_value_usd <= 1e7)) return false;
      if (state.filter === 'low' && !(r.implied_value_usd < 1e6)) return false;
      if (!q) return true;
      return (r.name + ' ' + r.slug + ' ' + (r.category || '')).toLowerCase().indexOf(q) >= 0;
    });
  }

  function render() {
    app.innerHTML = '';
    var vis = visibleRows();

    var head = el('thead', null, [
      el('tr', null, [
        el('th', { text: '#', class: 'col-rank' }),
        el('th', { text: 'Protocol' }),
        el('th', { text: 'Category' }),
        el('th', { text: 'Implied value', class: 'col-val' }),
        el('th', { text: 'Farm plan', class: 'col-steps' })
      ])
    ]);

    var body = el('tbody');
    vis.forEach(function (r) {
      var tr = el('tr', { class: r.watchlist ? 'row watch' : 'row', onclick: function () { openDrawer(r); } }, [
        el('td', { class: 'col-rank', text: String(r.rank) }),
        el('td', { class: 'col-name' }, [
          el('span', { class: 'name', text: r.name }),
          el('span', { class: 'slug', text: r.slug })
        ]),
        el('td', { class: 'col-cat', text: r.category || '—' }),
        el('td', { class: 'col-val', text: money(r.implied_value_usd) }),
        el('td', { class: 'col-steps', text: (r.farm_steps || []).length + ' steps' })
      ]);
      body.appendChild(tr);
    });

    var table = el('table', null, [head, body]);
    app.appendChild(table);

    var foot = el('p', { class: 'foot' }, [
      document.createTextNode(vis.length + ' of ' + rows.length + ' protocols shown. ')
    ]);
    app.appendChild(foot);
  }

  // ---- drawer -------------------------------------------------------------

  function openDrawer(r) {
    var existing = document.getElementById('drawer');
    if (existing) existing.parentNode.removeChild(existing);
    if (state.open === r.slug) { state.open = null; render(); return; }
    state.open = r.slug;

    var overlay = el('div', { class: 'overlay', onclick: function (e) {
      if (e.target === overlay) closeDrawer();
    }}, [
      el('section', { class: 'drawer' }, [
        el('header', null, [
          el('h2', { text: r.name }),
          el('p', { class: 'sub' }, [
            el('code', { text: r.slug }),
            document.createTextNode(' · rank ' + r.rank + ' · ' + money(r.implied_value_usd))
          ]),
          el('button', { class: 'close', text: '×', onclick: closeDrawer })
        ]),
        el('div', { class: 'metrics' }, [
          metric('Implied value', money(r.implied_value_usd)),
          metric('Category', r.category || '—'),
          metric('Watchlist', r.watchlist ? 'yes' : 'no'),
          metric('Farm steps', String((r.farm_steps || []).length))
        ]),
        el('h3', { text: 'Farm plan' }),
        el('ol', { class: 'steps' }, (r.farm_steps || []).map(function (s, i) {
          return el('li', { class: 'step' }, [
            el('span', { class: 'step-n', text: String(i + 1) }),
            el('span', { class: 'step-body', text: s })
          ]);
        }))
      ])
    ]);
    document.body.appendChild(overlay);
  }

  function closeDrawer() {
    state.open = null;
    var d = document.getElementById('drawer');
    if (d) d.parentNode.removeChild(d);
  }

  function metric(label, value) {
    return el('div', { class: 'metric' }, [
      el('span', { class: 'm-label', text: label }),
      el('span', { class: 'm-value', text: value })
    ]);
  }

  // ---- controls -----------------------------------------------------------

  function renderControls() {
    var bar = document.getElementById('controls');
    if (!bar) return;
    bar.innerHTML = '';
    filters.forEach(function (f) {
      bar.appendChild(el('button', {
        class: state.filter === f.id ? 'chip on' : 'chip',
        text: f.label,
        onclick: function () { state.filter = f.id; renderControls(); render(); }
      }));
    });
  }

  function bindSearch() {
    var box = document.getElementById('search');
    if (!box) return;
    box.addEventListener('input', function () {
      state.query = box.value;
      render();
    });
  }

  // ---- model note ---------------------------------------------------------

  function renderModel() {
    var note = document.getElementById('model');
    if (!note) return;
    var bits = [];
    if (model.tvl_weight != null) bits.push('TVL weight ' + model.tvl_weight);
    if (model.age_weight != null) bits.push('age weight ' + model.age_weight);
    if (model.watch_weight != null) bits.push('watch weight ' + model.watch_weight);
    if (radar.generated_at) bits.push('snapshot ' + radar.generated_at);
    note.textContent = bits.length ? bits.join(' · ') : 'Model details in the snapshot.';
  }

  // ---- boot ---------------------------------------------------------------

  renderControls();
  bindSearch();
  renderModel();
  render();

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeDrawer();
  });
})();
