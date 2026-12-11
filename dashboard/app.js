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

  var state = {
    filter: 'all',
    query: '',
    limit: 50,
    open: null
  };

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k.indexOf('on') === 0) node.addEventListener(k.slice(2), attrs[k]);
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
    return '$' + String(n);
  }

  function pct(n) {
    if (!isFinite(n)) return '—';
    return (n * 100).toFixed(1) + '%';
  }

  function slugOf(row) {
    return row.slug || row.name || 'protocol';
  }

  function matches(row) {
    if (state.filter !== 'all') {
      var cat = row.category || 'other';
      if (state.filter === 'watchlist' && !row.watchlist) return false;
      if (state.filter === 'watchlist' && row.watchlist !== true) return false;
      if (state.filter !== 'watchlist' && cat !== state.filter) return false;
    }
    if (state.query) {
      var q = state.query.toLowerCase();
      var hay = (row.name + ' ' + slugOf(row) + ' ' + (row.category || '')).toLowerCase();
      if (hay.indexOf(q) < 0) return false;
    }
    return true;
  }

  function visibleRows() {
    var out = [];
    for (var i = 0; i < rows.length; i++) {
      if (matches(rows[i])) out.push(rows[i]);
    }
    return out;
  }

  function badges(row) {
    var out = [];
    if (row.watchlist) out.push(el('span', { class: 'badge badge-watch', text: 'watchlist' }));
    if (row.category) out.push(el('span', { class: 'badge', text: row.category }));
    if (row.tvl != null) out.push(el('span', { class: 'badge badge-tvl', text: money(row.tvl) }));
    return out;
  }

  function rowNode(row, rank) {
    var steps = row.farm_steps || [];
    var stepText = steps.length
      ? steps.map(function (s, i) { return (i + 1) + '. ' + s; }).join('\n')
      : 'No farm plan recorded for this protocol.';
    var open = function () {
      state.open = state.open === row.slug ? null : row.slug;
      render();
    };
    var main = el('div', { class: 'row-main' }, [
      el('span', { class: 'rank', text: String(rank) }),
      el('div', { class: 'row-title' }, [
        el('span', { class: 'name', text: row.name || slugOf(row) }),
        el('span', { class: 'slug', text: slugOf(row) })
      ]),
      el('div', { class: 'badges' }, badges(row))
    ]);
    var value = el('div', { class: 'row-value' }, [
      el('span', { class: 'value', text: money(row.implied_value_usd) }),
      el('span', { class: 'value-label', text: 'implied' })
    ]);
    var rowEl = el('article', {
      class: 'row' + (state.open === row.slug ? ' row-open' : ''),
      onclick: open
    }, [main, value]);
    if (state.open === row.slug) {
      rowEl.appendChild(el('pre', { class: 'farm-plan', text: stepText }));
      rowEl.appendChild(el('p', { class: 'model-note', text: model.note || '' }));
    }
    return rowEl;
  }

  function render() {
    app.innerHTML = '';
    var list = visibleRows();
    var shown = list.slice(0, state.limit);

    var head = el('header', { class: 'board-head' }, [
      el('h2', { text: 'Ranked board' }),
      el('p', { class: 'muted', text: (model.name || 'Token launch radar') + ' · ' + rows.length + ' protocols · ' + list.length + ' shown' })
    ]);
    app.appendChild(head);

    var controls = el('div', { class: 'controls' }, [
      el('input', {
        type: 'search',
        placeholder: 'Filter by name or slug',
        value: state.query,
        oninput: function (e) { state.query = e.target.value; render(); }
      }),
      el('button', { class: 'btn', text: 'All', onclick: function () { state.filter = 'all'; render(); } }),
      el('button', { class: 'btn', text: 'Watchlist', onclick: function () { state.filter = 'watchlist'; render(); } })
    ]);
    app.appendChild(controls);

    if (!shown.length) {
      app.appendChild(el('p', { class: 'empty', text: 'No protocols match this filter.' }));
      return;
    }

    var listEl = el('div', { class: 'rows' });
    shown.forEach(function (row, i) {
      listEl.appendChild(rowNode(row, i + 1));
    });
    app.appendChild(listEl);

    if (list.length > state.limit) {
      app.appendChild(el('button', {
        class: 'btn btn-more',
        text: 'Show ' + Math.min(50, list.length - state.limit) + ' more',
        onclick: function () { state.limit += 50; render(); }
      }));
    }
  }

  render();
})();
