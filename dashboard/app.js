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
  var model = DATA.model || {};

  var state = {
    query: '',
    category: 'all',
    sort: 'rank',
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
    (children || []).forEach(function (c) { node.appendChild(c); });
    return node;
  }

  function money(n) {
    if (n == null) return '—';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + n.toFixed(0);
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function slugOf(row) { return row.slug || row.name || ''; }

  function categories() {
    var set = {};
    rows.forEach(function (r) {
      var c = (r.category || 'other').toLowerCase();
      set[c] = (set[c] || 0) + 1;
    });
    return Object.keys(set).sort().map(function (k) {
      return { key: k, label: k, count: set[k] };
    });
  }

  function visibleRows() {
    var q = state.query.trim().toLowerCase();
    var out = rows.filter(function (r) {
      if (state.category !== 'all' && (r.category || 'other').toLowerCase() !== state.category) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category, r.summary].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
    var sorters = {
      rank: function (a, b) { return a.rank - b.rank; },
      value: function (a, b) { return b.implied_value_usd - a.implied_value_usd; },
      tvl: function (a, b) { return (b.tvl_usd || 0) - (a.tvl_usd || 0); },
      name: function (a, b) { return String(a.name).localeCompare(String(b.name)); }
    };
    out.sort(sorters[state.sort] || sorters.rank);
    return out.slice(0, state.limit);
  }

  function rowCard(row) {
    var rank = el('span', { class: 'rank', text: String(row.rank) });
    var main = el('div', { class: 'row-main' }, [
      el('div', { class: 'row-name' }, [
        el('span', { class: 'name', text: row.name || row.slug }),
        row.slug ? el('span', { class: 'slug', text: '@' + row.slug }) : null
      ].filter(Boolean)),
      el('div', { class: 'row-meta' }, [
        row.category ? el('span', { class: 'tag', text: row.category }) : null,
        row.tvl_usd != null ? el('span', { class: 'tvl', text: 'TVL ' + money(row.tvl_usd) }) : null,
        row.watchlist ? el('span', { class: 'watch', text: 'watchlist' }) : null
      ].filter(Boolean))
    ]);
    var value = el('div', { class: 'row-value' }, [
      el('span', { class: 'value', text: money(row.implied_value_usd) }),
      el('span', { class: 'value-label', text: 'implied' })
    ]);
    var card = el('button', {
      class: 'row' + (state.open === row.slug ? ' open' : ''),
      type: 'button',
      onClick: function () { toggleRow(row.slug); }
    }, [rank, main, value]);
    card.dataset.slug = row.slug;
    return card;
  }

  function toggleRow(slug) {
    state.open = state.open === slug ? null : slug;
    render();
    if (state.open) {
      var node = document.querySelector('.row[data-slug="' + cssEscape(slug) + '"]');
      if (node) node.scrollIntoView({ block: 'nearest' });
    }
  }

  function cssEscape(s) {
    return String(s).replace(/[^a-zA-Z0-9_-]/g, function (c) {
      return '\\' + c.charCodeAt(0).toString(16) + ' ';
    });
  }

  function drawer(row) {
    var panel = document.getElementById('drawer');
    if (!panel) return;
    panel.innerHTML = '';
    if (!row) {
      panel.classList.remove('show');
      return;
    }
    var steps = row.farm_steps || [];
    panel.classList.add('show');
    panel.innerHTML = '';
    panel.appendChild(el('header', { class: 'drawer-head' }, [
      el('div', {}, [
        el('h2', { text: row.name || row.slug }),
        el('p', { class: 'muted', text: '@' + row.slug + ' · rank ' + row.rank + ' · ' + money(row.implied_value_usd) + ' implied')
      ]),
      el('button', { class: 'close', type: 'button', text: '×', onClick: function () { state.open = null; render(); } })
    ]));
    panel.appendChild(el('section', { class: 'drawer-body' }, [
      el('h3', { text: 'Farm plan' }),
      el('ol', { class: 'steps' }, steps.map(function (s, i) {
        return el('li', {}, [
          el('span', { class: 'step-n', text: String(i + 1) }),
          el('p', { class: 'step-text', text: s })
        ]);
      }))
    ]));
  }

  function render() {
    app.innerHTML = '';
    var cats = categories();
    var bar = el('div', { class: 'controls' }, [
      el('input', {
        class: 'search',
        type: 'search',
        placeholder: 'Search name, slug or category…',
        value: state.query,
        onInput: function (e) { state.query = e.target.value; render(); }
      }),
      el('select', {
        class: 'select',
        onChange: function (e) { state.category = e.target.value; render(); }
      }, [el('option', { value: 'all', text: 'All categories' })].concat(cats.map(function (c) {
        return el('option', { value: c.key, text: c.label + ' (' + c.count + ')' });
      }))),
      el('select', {
        class: 'select',
        onChange: function (e) { state.sort = e.target.value; render(); }
      }, [
        el('option', { value: 'rank', text: 'Sort: rank' }),
        el('option', { value: 'value', text: 'Sort: implied value' }),
        el('option', { value: 'tvl', text: 'Sort: TVL' }),
        el('option', { value: 'name', text: 'Sort: name' })
      ]),
      el('button', { class: 'ghost', type: 'button', text: 'Show 50', onClick: function () { state.limit += 50; render(); } })
    ]);
    app.appendChild(bar);

    var list = el('div', { class: 'rows' });
    var shown = visibleRows();
    if (!shown.length) {
      list.appendChild(el('p', { class: 'empty', text: 'No protocol matches that filter.' }));
    }
    shown.forEach(function (r) { list.appendChild(rowCard(r)); });
    app.appendChild(list);

    var foot = el('footer', { class: 'foot' }, [
      el('span', { text: shown.length + ' of ' + rows.length + ' protocols' }),
      el('span', { class: 'muted', text: 'implied value is this board’s own claim, not a make.fun forecast' })
    ]);
    app.appendChild(foot);

    var row = rows.filter(function (r) { return r.slug === state.open; })[0];
    drawer(row);
  }

  render();
})();
