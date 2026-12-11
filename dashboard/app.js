// Token launch radar dashboard controller (authored rewrite, round 3).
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
  var radar = DATA.radar || {};
  var state = { filter: 'all', open: null };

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

  function slugSet() {
    var s = {};
    for (var i = 0; i < rows.length; i++) s[rows[i].slug] = true;
    return s;
  }

  function categoryOf(row) {
    var cats = radar.categories || {};
    for (var c in cats) {
      if (cats[c] && cats[c].indexOf(row.slug) >= 0) return c;
    }
    return 'other';
  }

  function filteredRows() {
    if (state.filter === 'all') return rows;
    var out = [];
    for (var i = 0; i < rows.length; i++) {
      if (categoryOf(rows[i]) === state.filter) out.push(rows[i]);
    }
    return out;
  }

  function rowNode(row, rank) {
    var steps = row.farm_steps || [];
    var card = el('article', { class: 'row', 'data-slug': row.slug },
      el('header', { class: 'row-head' }, [
        el('span', { class: 'rank', text: String(rank) }),
        el('div', { class: 'row-title' }, [
          el('h3', { text: row.name || row.slug }),
          el('p', { class: 'slug', text: row.slug })
        ]),
        el('div', { class: 'value' }, [
          el('strong', { text: money(row.implied_value_usd) }),
          el('span', { class: 'cap', text: 'implied' })
        ])
      ]),
      el('p', { class: 'meta', text: (row.tvl_usd ? 'TVL ' + money(row.tvl_usd) + '  ' : '') + (row.category || categoryOf(row)) }),
      el('ol', { class: 'steps' },
        steps.map(function (s) { return el('li', { text: s }); }))
    );
    card.addEventListener('click', function () { openDrawer(row); });
    return card;
  }

  function openDrawer(row) {
    closeDrawer();
    state.open = row.slug;
    var steps = row.farm_steps || [];
    var panel = el('section', { class: 'drawer', 'aria-hidden': 'false' }, [
      el('button', { class: 'close', text: 'Close', onclick: closeDrawer }),
      el('h2', { text: row.name || row.slug }),
      el('p', { class: 'slug', text: row.slug }),
      el('div', { class: 'value-line' }, [
        el('strong', { text: money(row.implied_value_usd) }),
        el('span', { text: ' implied value if the record stays as it is' })
      ]),
      el('h3', { text: 'Farm plan' }),
      el('ol', { class: 'steps' },
        steps.map(function (s) { return el('li', { text: s }); }))
    ]);
    panel.id = 'drawer';
    document.body.appendChild(panel);
  }

  function closeDrawer() {
    var d = document.getElementById('drawer');
    if (d) d.parentNode.removeChild(d);
    state.open = null;
  }

  function filterBar() {
    var cats = radar.categories || {};
    var names = ['all'];
    for (var c in cats) names.push(c);
    var bar = el('div', { class: 'filters' });
    names.forEach(function (name) {
      var b = el('button', {
        class: state.filter === name ? 'filter on' : 'filter',
        text: name === 'all' ? 'All' : name
      });
      b.addEventListener('click', function () {
        state.filter = name;
        render();
      });
      bar.appendChild(b);
    });
    return bar;
  }

  function render() {
    app.innerHTML = '';
    app.appendChild(filterBar());
    var list = el('div', { class: 'rows' });
    var shown = filteredRows();
    for (var i = 0; i < shown.length; i++) {
      list.appendChild(rowNode(shown[i], i + 1));
    }
    app.appendChild(list);
    var foot = el('p', { class: 'foot',
      text: shown.length + ' of ' + rows.length + ' protocols ranked by implied value' });
    app.appendChild(foot);
  }

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeDrawer();
  });

  render();
})();
