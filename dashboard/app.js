// Token Radar dashboard controller (authored rewrite, round 3). Reads window.RADAR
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

  // --- DOM helpers -----------------------------------------------------------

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
    return '$' + n.toLocaleString('en-US');
  }

  function pct(n) { return (n * 100).toFixed(1) + '%'; }

  // --- state -----------------------------------------------------------------

  var state = {
    query: '',
    category: 'all',
    minWatch: 0,
    sort: 'value',
    open: null
  };

  // --- derived data ----------------------------------------------------------

  function categories() {
    var seen = {};
    rows.forEach(function (r) { seen[r.category] = true; });
    return Object.keys(seen).sort();
  }

  function filtered() {
    var q = state.query.trim().toLowerCase();
    var out = rows.filter(function (r) {
      if (q && r.name.toLowerCase().indexOf(q) < 0 && r.slug.indexOf(q) < 0) return false;
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (r.watchers < state.minWatch) return false;
      return true;
    });
    if (state.sort === 'value') {
      out.sort(function (a, b) { return b.implied_value_usd - a.implied_value_usd; });
    } else if (state.sort === 'watchers') {
      out.sort(function (a, b) { return b.watchers - a.watchers; });
    } else if (state.sort === 'tvl') {
      out.sort(function (a, b) { return b.tvl_usd - a.tvl_usd; });
    }
    return out;
  }

  // --- board rendering -------------------------------------------------------

  function rowNode(r, i) {
    var rank = el('span', { class: 'rank', text: String(i + 1) });
    var name = el('span', { class: 'name' }, [
      el('strong', { text: r.name }),
      el('small', { class: 'slug', text: r.slug })
    ]);
    var cat = el('span', { class: 'tag', text: r.category });
    var val = el('span', { class: 'value', text: money(r.implied_value_usd) });
    var tvl = el('span', { class: 'muted', text: money(r.tvl_usd) });
    var watchers = el('span', { class: 'muted', text: r.watchers.toLocaleString('en-US') });
    var openBtn = el('button', {
      class: 'open',
      text: 'Farm plan',
      onclick: function () { openDrawer(r.slug); }
    });
    return el('tr', { class: 'row' }, [rank, name, cat, val, tvl, watchers, openBtn]);
  }

  function renderBoard() {
    app.innerHTML = '';
    var visible = filtered();
    if (!visible.length) {
      app.appendChild(el('tr', {}, [el('td', { class: 'empty', colspan: '7', text: 'No protocol matches this filter.' })]));
      return;
    }
    visible.forEach(function (r, i) { app.appendChild(rowNode(r, i)); });
  }

  // --- controls ---------------------------------------------------------------

  function renderControls() {
    var bar = document.getElementById('controls');
    if (!bar) return;
    bar.innerHTML = '';

    var search = el('input', {
      type: 'search', placeholder: 'Search name or slug…',
      value: state.query,
      oninput: function (e) { state.query = e.target.value; renderBoard(); }
    });

    var catSel = el('select', {
      onchange: function (e) { state.category = e.target.value; renderBoard(); }
    }, [el('option', { value: 'all', text: 'All categories' })]);
    categories().forEach(function (c) {
      catSel.appendChild(el('option', { value: c, text: c }));
    });

    var minWatch = el('input', {
      type: 'number', min: '0', value: String(state.minWatch),
      oninput: function (e) { state.minWatch = Number(e.target.value) || 0; renderBoard(); }
    });

    var sortSel = el('select', {
      onchange: function (e) { state.sort = e.target.value; renderBoard(); }
    }, [
      el('option', { value: 'value', text: 'Sort: implied value' }),
      el('option', { value: 'watchers', text: 'Sort: watchers' }),
      el('option', { value: 'tvl', text: 'Sort: TVL' })
    ]);

    bar.appendChild(el('div', { class: 'field' }, [search]));
    bar.appendChild(el('div', { class: 'field' }, [catSel]));
    bar.appendChild(el('div', { class: 'field' }, [el('label', { text: 'Min watchers' }), minWatch]));
    bar.appendChild(el('div', { class: 'field' }, [sortSel]));
  }

  // --- drawer -----------------------------------------------------------------

  function findRow(slug) {
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].slug === slug) return rows[i];
    }
    return null;
  }

  function openDrawer(slug) {
    var r = findRow(slug);
    if (!r) return;
    state.open = slug;

    var overlay = document.getElementById('overlay');
    var panel = document.getElementById('drawer');
    if (!overlay || !panel) return;

    overlay.innerHTML = '';
    panel.innerHTML = '';

    var head = el('header', {}, [
      el('h2', { text: r.name }),
      el('p', { class: 'slug', text: r.slug + ' · ' + r.category }),
      el('div', { class: 'kv' }, [
        el('div', {}, [el('dt', { text: 'Implied value' }), el('dd', { text: money(r.implied_value_usd) })]),
        el('div', {}, [el('dt', { text: 'TVL' }), el('dd', { text: money(r.tvl_usd) })]),
        el('div', {}, [el('dt', { text: 'Watchers' }), el('dd', { text: r.watchers.toLocaleString('en-US') })]),
        el('div', {}, [el('dt', { text: 'Age' }), el('dd', { text: r.age_days + ' days' })])
      ])
    ]);

    var steps = el('ol', { class: 'steps' });
    (r.farm_steps || []).forEach(function (s) {
      steps.appendChild(el('li', { text: s }));
    });

    var close = el('button', {
      class: 'close', text: 'Close',
      onclick: function () { closeDrawer(); }
    });

    panel.appendChild(head);
    panel.appendChild(el('h3', { text: 'Farm plan' }));
    panel.appendChild(steps);
    panel.appendChild(close);
    overlay.classList.add('open');
    panel.classList.add('open');
  }

  function closeDrawer() {
    state.open = null;
    var overlay = document.getElementById('overlay');
    var panel = document.getElementById('drawer');
    if (overlay) overlay.classList.remove('open');
    if (panel) panel.classList.remove('open');
  }

  // --- model note -------------------------------------------------------------

  function renderModel() {
    var note = document.getElementById('model-note');
    if (!note) return;
    note.innerHTML = '';
    var lines = [];
    if (model.description) lines.push(model.description);
    if (model.weights) {
      var w = model.weights;
      lines.push('Weights: TVL ' + pct(w.tvl) + ' · watchers ' + pct(w.watchers) +
        ' · age ' + pct(w.age) + ' · category ' + pct(w.category));
    }
    if (model.caps) {
      lines.push('Caps: text ' + model.caps.text_max_bytes + ' bytes · screenshots ' +
        model.caps.screenshots.max + ' at ' + model.caps.screenshots.max_bytes + ' bytes');
    }
    lines.forEach(function (l) { note.appendChild(el('p', { text: l })); });
  }

  // --- boot -------------------------------------------------------------------

  function boot() {
    renderControls();
    renderBoard();
    renderModel();

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && state.open) closeDrawer();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
