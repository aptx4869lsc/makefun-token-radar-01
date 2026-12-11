// Token Radar dashboard controller (authored rewrite, round 13). Reads window.RADAR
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

  // ---- helpers -----------------------------------------------------------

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
    if (children) {
      (Array.isArray(children) ? children : [children]).forEach(function (c) {
        if (c == null) return;
        node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
      });
    }
    return node;
  }

  function money(n) {
    if (n == null || isNaN(n)) return '—';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(n).toLocaleString('en-US');
  }

  function esc(s) {
    var d = document.createElement('div');
    d.textContent = s == null ? '' : String(s);
    return d.innerHTML;
  }

  function slugOf(row) {
    return row.slug || row.id || row.name || '';
  }

  // ---- board rendering ---------------------------------------------------

  function renderBoard() {
    app.innerHTML = '';
    var head = el('thead', null, el('tr', null,
      ['#', 'Protocol', 'Category', 'TVL', 'Implied value', 'Watch'].map(function (t) {
        return el('th', { text: t });
      })
    ));
    var body = el('tbody');
    rows.forEach(function (row, i) {
      var tr = el('tr', { class: 'row', 'data-slug': slugOf(row) },
        [
          el('td', { class: 'rank', text: String(row.rank || i + 1) }),
          el('td', { class: 'name' }, [
            el('span', { class: 'pname', text: row.name || slugOf(row) }),
            el('span', { class: 'pslug', text: slugOf(row) })
          ]),
          el('td', { class: 'cat', text: row.category || '—' }),
          el('td', { class: 'tvl', text: money(row.tvl_usd) }),
          el('td', { class: 'val strong', text: money(row.implied_value_usd) }),
          el('td', { class: 'watch' }, [
            el('span', {
              class: 'pill ' + (row.watch ? 'on' : 'off'),
              text: row.watch ? 'on' : 'off'
            })
          ])
        ]
      );
      tr.addEventListener('click', function () { openDrawer(row); });
      body.appendChild(tr);
    });
    app.appendChild(head);
    app.appendChild(body);
  }

  // ---- drawer / farm plan ------------------------------------------------

  function openDrawer(row) {
    var existing = document.getElementById('drawer');
    if (existing) existing.remove();

    var steps = row.farm_steps || [];
    var stepNodes = steps.map(function (s, i) {
      return el('li', { class: 'step' }, [
        el('span', { class: 'step-n', text: String(i + 1) }),
        el('div', { class: 'step-body' }, [
          el('div', { class: 'step-title', text: s.title || s.step || ('Action ' + (i + 1)) }),
          el('div', { class: 'step-detail', text: s.detail || s.text || '' })
        ])
      ]);
    });

    var drawer = el('section', { class: 'drawer', id: 'drawer' }, [
      el('header', { class: 'drawer-head' }, [
        el('h2', { text: row.name || slugOf(row) }),
        el('button', { class: 'close', text: '×', onclick: closeDrawer })
      ]),
      el('div', { class: 'drawer-meta' }, [
        el('span', { class: 'meta-item' }, [
          el('b', { text: 'Implied value: ' }),
          el('span', { class: 'strong', text: money(row.implied_value_usd) })
        ]),
        el('span', { class: 'meta-item' }, [
          el('b', { text: 'TVL: ' }),
          el('span', { text: money(row.tvl_usd) })
        ]),
        el('span', { class: 'meta-item' }, [
          el('b', { text: 'Rank: ' }),
          el('span', { text: String(row.rank || '—') })
        ])
      ]),
      el('div', { class: 'drawer-note', text: row.note || '' }),
      el('h3', { class: 'farm-h', text: 'Farm plan' }),
      el('ol', { class: 'farm-list' }, stepNodes),
      el('div', { class: 'drawer-foot' }, [
        el('span', { class: 'model-tag', text: 'Model: ' + (model.label || 'radar v1') })
      ])
    ]);

    document.body.appendChild(drawer);
    drawer.scrollIntoView({ block: 'start' });
  }

  function closeDrawer() {
    var d = document.getElementById('drawer');
    if (d) d.remove();
  }

  // ---- filter bar --------------------------------------------------------

  function renderFilter() {
    var bar = document.getElementById('filters');
    if (!bar) return;
    bar.innerHTML = '';
    var cats = {};
    rows.forEach(function (r) {
      var c = r.category || 'other';
      cats[c] = (cats[c] || 0) + 1;
    });
    var allBtn = el('button', {
      class: 'chip active', text: 'All (' + rows.length + ')',
      onclick: function () { setFilter(null, allBtn); }
    });
    bar.appendChild(allBtn);
    Object.keys(cats).sort().forEach(function (c) {
      var btn = el('button', {
        class: 'chip', text: c + ' (' + cats[c] + ')',
        onclick: function () { setFilter(c, btn); }
      });
      bar.appendChild(btn);
    });
  }

  function setFilter(cat, btn) {
    var chips = document.querySelectorAll('#filters .chip');
    chips.forEach(function (c) { c.classList.remove('active'); });
    if (btn) btn.classList.add('active');
    var trs = document.querySelectorAll('#board tbody tr');
    trs.forEach(function (tr) {
      var show = !cat || (tr.getAttribute('data-cat') === cat);
      tr.style.display = show ? '' : 'none';
    });
  }

  // ---- summary strip ------------------------------------------------------

  function renderSummary() {
    var strip = document.getElementById('summary');
    if (!strip) return;
    var total = 0, top = 0, watched = 0;
    rows.forEach(function (r) {
      total += (r.tvl_usd || 0);
      if (r.rank === 1) top = r.implied_value_usd || 0;
      if (r.watch) watched++;
    });
    strip.innerHTML = '';
    [
      ['Protocols', rows.length],
      ['Total TVL', money(total)],
      ['Top implied', money(top)],
      ['Watchlist', watched]
    ].forEach(function (kv) {
      strip.appendChild(el('div', { class: 'stat' }, [
        el('span', { class: 'stat-label', text: kv[0] }),
        el('span', { class: 'stat-val', text: String(kv[1]) })
      ]));
    });
  }

  // ---- model note --------------------------------------------------------

  function renderModel() {
    var note = document.getElementById('model-note');
    if (!note || !model) return;
    note.innerHTML = '';
    var bits = [];
    if (model.label) bits.push(model.label);
    if (model.weights) {
      var w = model.weights;
      bits.push('weights: TVL ' + (w.tvl || 0) + ' · age ' + (w.age || 0) + ' · watch ' + (w.watch || 0));
    }
    if (model.formula) bits.push(model.formula);
    if (bits.length) {
      note.appendChild(el('p', { class: 'model-line', text: bits.join(' — ') }));
    }
  }

  // ---- boot ---------------------------------------------------------------

  function boot() {
    renderSummary();
    renderFilter();
    renderBoard();
    renderModel();
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeDrawer();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
