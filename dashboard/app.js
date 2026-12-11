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
  var model = radar.model || {};

  // ---- tiny helpers -------------------------------------------------------
  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k.slice(0, 2) === 'on' && typeof attrs[k] === 'function') {
          node.addEventListener(k.slice(2).toLowerCase(), attrs[k]);
        } else if (attrs[k] != null) node.setAttribute(k, attrs[k]);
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
    return '$' + String(Math.round(n));
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // ---- state --------------------------------------------------------------
  var state = { query: '', cat: 'all', sort: 'rank', open: null };

  var CATS = ['all'];
  rows.forEach(function (r) {
    if (r.category && CATS.indexOf(r.category) < 0) CATS.push(r.category);
  });

  function visible() {
    var q = state.query.trim().toLowerCase();
    var out = rows.filter(function (r) {
      if (state.cat !== 'all' && r.category !== state.cat) return false;
      if (!q) return true;
      return (r.name + ' ' + r.slug + ' ' + (r.category || '')).toLowerCase().indexOf(q) >= 0;
    });
    out.sort(function (a, b) {
      if (state.sort === 'value') return b.implied_value_usd - a.implied_value_usd;
      if (state.sort === 'name') return a.name.localeCompare(b.name);
      return a.rank - b.rank;
    });
    return out;
  }

  // ---- rendering ----------------------------------------------------------
  function render() {
    app.innerHTML = '';
    var list = visible();

    var head = el('thead', null, [el('tr', null, [
      el('th', { text: '#' }),
      el('th', { text: 'Protocol' }),
      el('th', { text: 'Category' }),
      el('th', { text: 'Implied value', class: 'num' }),
      el('th', { text: 'Farm plan' })
    ])]);

    var body = el('tbody');
    list.forEach(function (r) {
      var tr = el('tr', { class: 'row' + (state.open === r.slug ? ' open' : ''), tabindex: '0' }, [
        el('td', { class: 'rank', text: String(r.rank) }),
        el('td', { class: 'name' }, [
          el('span', { class: 'label', text: r.name }),
          el('span', { class: 'slug', text: r.slug })
        ]),
        el('td', { class: 'cat', text: r.category || '—' }),
        el('td', { class: 'val num', text: money(r.implied_value_usd) }),
        el('td', { class: 'steps-count', text: (r.farm_steps || []).length + ' steps' })
      ]);
      tr.addEventListener('click', function () { toggle(r.slug); });
      body.appendChild(tr);
    });

    var table = el('table', null, [head, body]);
    app.appendChild(table);

    if (!list.length) {
      app.appendChild(el('p', { class: 'empty', text: 'No protocol matches that filter.' }));
    }
  }

  function toggle(slug) {
    state.open = state.open === slug ? null : slug;
    render();
    if (state.open) {
      var d = document.getElementById('drawer');
      if (d) fillDrawer(d, rowBySlug(slug));
    }
  }

  function rowBySlug(slug) {
    for (var i = 0; i < rows.length; i++) if (rows[i].slug === slug) return rows[i];
    return null;
  }

  // ---- drawer -------------------------------------------------------------
  function fillDrawer(drawer, r) {
    if (!r) return;
    drawer.innerHTML = '';
    drawer.appendChild(el('h2', { text: r.name }));
    drawer.appendChild(el('p', { class: 'sub', text: r.slug + ' · rank ' + r.rank }));

    var kv = el('dl', { class: 'kv' });
    kv.appendChild(el('dt', { text: 'Implied value' }));
    kv.appendChild(el('dd', { text: money(r.implied_value_usd) }));
    kv.appendChild(el('dt', { text: 'Category' }));
    kv.appendChild(el('dd', { text: r.category || '—' }));
    drawer.appendChild(kv);

    drawer.appendChild(el('h3', { text: 'Farm plan' }));
    var ol = el('ol', { class: 'plan' });
    (r.farm_steps || []).forEach(function (s) {
      ol.appendChild(el('li', { text: s }));
    });
    drawer.appendChild(ol);

    var close = el('button', { class: 'close', text: 'Close', onclick: function () {
      state.open = null; render(); drawer.innerHTML = '';
    }});
    drawer.appendChild(close);
  }

  // ---- controls -----------------------------------------------------------
  function bindControls() {
    var search = document.getElementById('search');
    if (search) {
      search.value = state.query;
      search.addEventListener('input', function () {
        state.query = search.value; state.open = null; render();
      });
    }

    var catSel = document.getElementById('cat');
    if (catSel) {
      CATS.forEach(function (c) {
        catSel.appendChild(el('option', { value: c, text: c === 'all' ? 'All categories' : c }));
      });
      catSel.value = state.cat;
      catSel.addEventListener('change', function () {
        state.cat = catSel.value; state.open = null; render();
      });
    }

    var sortSel = document.getElementById('sort');
    if (sortSel) {
      sortSel.value = state.sort;
      sortSel.addEventListener('change', function () {
        state.sort = sortSel.value; render();
      });
    }

    var modelNote = document.getElementById('model-note');
    if (modelNote && model) {
      var bits = [];
      if (model.formula) bits.push(model.formula);
      if (model.caps) bits.push('caps: ' + JSON.stringify(model.caps));
      if (bits.length) modelNote.textContent = bits.join(' · ');
    }
  }

  // ---- boot ---------------------------------------------------------------
  document.addEventListener('DOMContentLoaded', function () {
    bindControls();
    render();
    var drawer = document.getElementById('drawer');
    if (drawer) drawer.hidden = true;
  });
})();
