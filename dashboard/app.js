// Token launch radar dashboard controller (authored rewrite, round 23).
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
      for (var k in attrs) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k.slice(0, 2) === 'on' && typeof attrs[k] === 'function') {
          node.addEventListener(k.slice(2), attrs[k]);
        } else if (attrs[k] != null) node.setAttribute(k, attrs[k]);
      }
    }
    if (children) {
      if (!Array.isArray(children)) children = [children];
      for (var i = 0; i < children.length; i++) {
        var c = children[i];
        if (c == null) continue;
        node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
      }
    }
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
      if (state.filter !== 'all' && r.state !== state.filter) return false;
      if (!q) return true;
      return (r.name + ' ' + r.slug).toLowerCase().indexOf(q) >= 0;
    });
  }

  function render() {
    app.innerHTML = '';
    var list = visible();
    var head = el('div', { class: 'row head' }, [
      el('span', { class: 'col-rank', text: '#' }),
      el('span', { class: 'col-name', text: 'Protocol' }),
      el('span', { class: 'col-state', text: 'State' }),
      el('span', { class: 'col-tvl', text: 'TVL' }),
      el('span', { class: 'col-value', text: 'Implied value' }),
    ]);
    app.appendChild(head);

    if (!list.length) {
      app.appendChild(el('div', { class: 'empty', text: 'No protocol matches this view.' }));
      return;
    }

    for (var i = 0; i < list.length; i++) {
      var r = list[i];
      var row = el('button', {
        class: 'row' + (state.open === r.slug ? ' open' : ''),
        onclick: function (rr) { return function () { toggle(rr.slug); }; }(r),
      }, [
        el('span', { class: 'col-rank', text: String(r.rank) }),
        el('span', { class: 'col-name' }, [
          el('strong', { text: r.name }),
          el('small', { text: r.slug }),
        ]),
        el('span', { class: 'col-state' }, [el('em', { text: r.state })]),
        el('span', { class: 'col-tvl', text: money(r.tvl_usd || 0) }),
        el('span', { class: 'col-value', text: money(r.implied_value_usd) }),
      ]);
      app.appendChild(row);
    }

    if (state.open) renderDrawer(state.open);
  }

  function toggle(slug) {
    state.open = state.open === slug ? null : slug;
    render();
  }

  function renderDrawer(slug) {
    var r = null;
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].slug === slug) { r = rows[i]; break; }
    }
    if (!r) return;

    var drawer = el('aside', { class: 'drawer', id: 'drawer' }, [
      el('header', {}, [
        el('div', {}, [
          el('h2', { text: r.name }),
          el('p', { class: 'sub', text: r.slug + ' · rank ' + r.rank + ' · ' + r.state }),
        ]),
        el('button', { class: 'close', text: '×', onclick: function () { state.open = null; render(); } }),
      ]),
      el('section', { class: 'metrics' }, [
        metric('Implied value', money(r.implied_value_usd)),
        metric('TVL', money(r.tvl_usd || 0)),
        metric('Watchlist', r.watchlisted ? 'Yes' : 'No'),
        metric('Category', r.category || '—'),
      ]),
      el('section', { class: 'plan' }, [
        el('h3', { text: 'Farm plan' }),
        el('ol', {}, (r.farm_steps || []).map(function (s, idx) {
          return el('li', { text: s });
        })),
      ]),
    ]);
    document.body.appendChild(drawer);
  }

  function metric(label, value) {
    return el('div', { class: 'metric' }, [
      el('span', { class: 'metric-label', text: label }),
      el('span', { class: 'metric-value', text: value }),
    ]);
  }

  function bindControls() {
    var search = document.getElementById('search');
    if (search) {
      search.addEventListener('input', function (e) {
        state.query = e.target.value || '';
        render();
      });
    }
    var chips = document.querySelectorAll('.chip');
    for (var i = 0; i < chips.length; i++) {
      chips[i].addEventListener('click', function () {
        state.filter = this.getAttribute('data-filter') || 'all';
        syncChips();
        render();
      });
    }
  }

  function syncChips() {
    var chips = document.querySelectorAll('.chip');
    for (var i = 0; i < chips.length; i++) {
      chips[i].classList.toggle('active', chips[i].getAttribute('data-filter') === state.filter);
    }
  }

  bindControls();
  render();
})();
