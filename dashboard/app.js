// Token launch radar dashboard controller (authored rewrite, round 13).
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
  var state = { filter: 'all', query: '', open: null };

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k.slice(0, 2) === 'on' && typeof attrs[k] === 'function') {
          node.addEventListener(k.slice(2).toLowerCase(), attrs[k]);
        } else node.setAttribute(k, attrs[k]);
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
    return '$' + n;
  }

  function visible() {
    var q = state.query.trim().toLowerCase();
    return rows.filter(function (r) {
      if (state.filter !== 'all' && r.category !== state.filter) return false;
      if (!q) return true;
      return (r.name + ' ' + r.slug + ' ' + (r.category || '')).toLowerCase().indexOf(q) >= 0;
    });
  }

  function render() {
    app.innerHTML = '';
    var list = visible();
    app.appendChild(el('p', { class: 'lede', text: DATA.tagline || 'Pre-token protocols ranked by implied value.' }));
    app.appendChild(el('span', { class: 'count', text: list.length + ' of ' + rows.length + ' protocols' }));

    var bar = el('div', { class: 'filters' }, [
      filterBtn('all', 'All'),
      filterBtn('watchlist', 'Watchlist'),
      filterBtn('defi', 'DeFi'),
      filterBtn('lending', 'Lending'),
      filterBtn('bridge', 'Bridge'),
      filterBtn('amm', 'AMM'),
      filterBtn('other', 'Other')
    ]);
    app.appendChild(bar);

    var search = el('input', { class: 'search', type: 'search', placeholder: 'Search name or slug…',
      value: state.query,
      oninput: function (e) { state.query = e.target.value; render(); } });
    app.appendChild(search);

    if (!list.length) {
      app.appendChild(el('p', { class: 'empty', text: 'No protocol matches that filter.' }));
      return;
    }

    var table = el('table', { class: 'board' }, [
      el('thead', {}, [el('tr', {}, [
        el('th', { text: '#' }), el('th', { text: 'Protocol' }),
        el('th', { text: 'Category' }), el('th', { text: 'Implied value' }),
        el('th', { text: 'Farm plan' })
      ])]),
      el('tbody', {}, list.map(function (r, i) {
        return el('tr', { class: 'row' + (state.open === r.slug ? ' open' : ''),
          onclick: function () { toggle(r.slug); } }, [
          el('td', { class: 'rank', text: String(r.rank) }),
          el('td', {}, [el('span', { class: 'name', text: r.name }),
            el('span', { class: 'slug', text: r.slug })]),
          el('td', { text: r.category || '—' }),
          el('td', { class: 'value', text: money(r.implied_value_usd) }),
          el('td', { class: 'steps', text: (r.farm_steps || []).length + ' steps' })
        ]);
      }))
    ]);
    app.appendChild(table);

    if (state.open) {
      var r = rows.filter(function (x) { return x.slug === state.open; })[0];
      if (r) app.appendChild(drawer(r));
    }
  }

  function filterBtn(key, label) {
    return el('button', { class: 'chip' + (state.filter === key ? ' on' : ''), text: label,
      onclick: function () { state.filter = key; render(); } });
  }

  function toggle(slug) {
    state.open = state.open === slug ? null : slug;
    render();
  }

  function drawer(r) {
    var d = el('section', { class: 'drawer', 'aria-label': r.name + ' farm plan' }, [
      el('header', {}, [
        el('h2', { text: r.name }),
        el('span', { class: 'slug', text: r.slug }),
        el('button', { class: 'close', text: 'Close', onclick: function () { state.open = null; render(); } })
      ]),
      el('div', { class: 'meta' }, [
        el('span', { text: 'Implied value: ' + money(r.implied_value_usd) }),
        el('span', { text: 'Category: ' + (r.category || '—') }),
        el('span', { text: 'Rank: #' + r.rank })
      ]),
      el('h3', { text: 'Farm plan' }),
      el('ol', { class: 'plan' }, (r.farm_steps || []).map(function (s) {
        return el('li', { text: s });
      })),
      el('p', { class: 'note', text: 'A board value is this entry’s own claim, not make.fun’s.' })
    ]);
    return d;
  }

  render();
}());
