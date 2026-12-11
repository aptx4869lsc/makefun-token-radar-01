// Token launch radar dashboard controller (authored rewrite, round 18).
// Reads window.RADAR from data.js, renders the ranked board, opens a per-protocol
// drawer with the farm plan, and keeps every interaction local. No framework,
// no network, no build step. Pure DOM + a tiny state machine.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA || !DATA.board || !DATA.board.rows) return;

  var app = document.getElementById('board');
  if (!app) return;

  var rows = DATA.board.rows;
  var model = DATA.model || {};
  var state = { filter: 'all', query: '', open: null };

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      for (var k in attrs) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else node.setAttribute(k, attrs[k]);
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
    return '$' + n;
  }

  function slugRank(slug) {
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].slug === slug) return i;
    }
    return -1;
  }

  function visibleRows() {
    var q = state.query.trim().toLowerCase();
    return rows.filter(function (r) {
      if (state.filter !== 'all' && r.state !== state.filter) return false;
      if (!q) return true;
      return (r.name + ' ' + r.slug + ' ' + (r.category || '')).toLowerCase().indexOf(q) >= 0;
    });
  }

  function renderBoard() {
    app.innerHTML = '';
    var list = el('ol', { class: 'rows' });
    var vis = visibleRows();
    if (!vis.length) {
      app.appendChild(el('p', { class: 'empty', text: 'No protocol matches that filter.' }));
      return;
    }
    vis.forEach(function (r) {
      var rank = slugRank(r.slug) + 1;
      var li = el('li', { class: 'row' + (state.open === r.slug ? ' open' : '') },
        el('button', {
          class: 'row-head',
          onclick: function () { toggle(r.slug); },
          children: [
            el('span', { class: 'rank', text: String(rank) }),
            el('span', { class: 'name', text: r.name }),
            el('span', { class: 'cat', text: r.category || 'uncategorized' }),
            el('span', { class: 'val', text: money(r.implied_value_usd) })
          ]
        }),
        el('div', { class: 'row-body' }, renderPlan(r))
      );
      list.appendChild(li);
    });
    app.appendChild(list);
  }

  function renderPlan(r) {
    var wrap = el('div', { class: 'plan' });
    wrap.appendChild(el('h4', { text: 'Farm plan' }));
    var steps = r.farm_steps || [];
    steps.forEach(function (s, i) {
      wrap.appendChild(el('p', { class: 'step', children: [
        el('b', { text: (i + 1) + '. ' }), document.createTextNode(s)
      ]}));
    });
    return wrap;
  }

  function toggle(slug) {
    state.open = state.open === slug ? null : slug;
    renderBoard();
  }

  function renderFilters() {
    var bar = document.getElementById('filters');
    if (!bar) return;
    bar.innerHTML = '';
    var opts = ['all'].concat(Array.from(new Set(rows.map(function (r) { return r.state; }))));
    opts.forEach(function (f) {
      bar.appendChild(el('button', {
        class: 'chip' + (state.filter === f ? ' on' : ''),
        text: f === 'all' ? 'All' : f,
        onclick: function () { state.filter = f; state.open = null; renderBoard(); }
      }));
    });
  }

  function renderModel() {
    var m = document.getElementById('model');
    if (!m) return;
    m.innerHTML = '';
    var bits = [];
    if (model.tvl_weight != null) bits.push('TVL weight ' + model.tvl_weight);
    if (model.age_weight != null) bits.push('age weight ' + model.age_weight);
    if (model.watcher_weight != null) bits.push('watcher weight ' + model.watcher_weight);
    if (model.note) bits.push(model.note);
    m.appendChild(el('p', { text: bits.join(' · ') || 'Model: implied value from the sealed record.' }));
  }

  function bindSearch() {
    var q = document.getElementById('search');
    if (!q) return;
    q.addEventListener('input', function () {
      state.query = q.value;
      renderBoard();
    });
  }

  function boot() {
    renderFilters();
    renderModel();
    bindSearch();
    renderBoard();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
}());
