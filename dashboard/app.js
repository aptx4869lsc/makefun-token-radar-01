(function () {
  'use strict';
  var DATA = window.RADAR;
  var app = document.getElementById('board');
  if (!DATA || !app) return;

  var state = { q: '', category: 'all', sort: 'score', dir: -1 };
  var SORTS = {
    score: 'implied_value_usd',
    momentum: 'momentum',
    tvl: 'tvl_usd',
    fees: 'fee_30d_usd',
    emissions: 'emissions'
  };

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function money(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    var a = Math.abs(n);
    if (a >= 1e9) return (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return (n / 1e6).toFixed(2) + 'M';
    if (a >= 1e3) return (n / 1e3).toFixed(1) + 'K';
    return n.toFixed(0);
  }

  function pct(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    return (n >= 0 ? '+' : '') + n.toFixed(2) + '%';
  }

  function rows() {
    var out = DATA.rows.slice();
    if (state.q) {
      var q = state.q.toLowerCase();
      out = out.filter(function (r) {
        return (r.slug + ' ' + r.name + ' ' + (r.category || '')).toLowerCase().indexOf(q) >= 0;
      });
    }
    if (state.category !== 'all') {
      out = out.filter(function (r) { return r.category === state.category; });
    }
    var key = SORTS[state.sort] || SORTS.score;
    out.sort(function (a, b) {
      var av = a[key], bv = b[key];
      if (av === null || av === undefined) av = -Infinity;
      if (bv === null || bv === undefined) bv = -Infinity;
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
    return out;
  }

  function render() {
    var cats = ['all'].concat(
      DATA.rows.map(function (r) { return r.category; }).filter(function (c, i, arr) { return c && arr.indexOf(c) === i; })
    );
    var html = '';
    html += '<header>';
    html += '<div><h1>Token launch radar</h1>';
    html += '<p class="sub">' + esc(DATA.title || 'Pre-token protocols ranked by implied value') + '</p></div>';
    html += '<div class="controls">';
    html += '<input id="q" type="search" placeholder="Search protocol" value="' + esc(state.q) + '">';
    html += '<select id="cat">';
    cats.forEach(function (c) {
      html += '<option value="' + esc(c) + '"' + (c === state.category ? ' selected' : '') + '>' + esc(c) + '</option>';
    });
    html += '</select>';
    html += '<select id="sort">';
    [['score', 'Implied value'], ['momentum', 'Momentum'], ['tvl', 'TVL'], ['fees', 'Fees 30d'], ['emissions', 'Emissions']].forEach(function (s) {
      html += '<option value="' + s[0] + '"' + (s[0] === state.sort ? ' selected' : '') + '>' + s[1] + '</option>';
    });
    html += '<button id="dir" type="button">' + (state.dir === -1 ? 'Desc' : 'Asc') + '</button>';
    html += '</div></header>';

    html += '<section class="panel"><h2>Model</h2><p class="model">' + esc(DATA.model || '') + '</p></section>';

    var r = rows();
    if (!r.length) {
      html += '<p class="empty">No protocols match this view.</p>';
    } else {
      html += '<table><thead><tr>';
      ['#', 'Protocol', 'Category', 'Implied value', 'Momentum', 'TVL', 'Fees 30d', 'Emissions', 'Farm plan'].forEach(function (h, i) {
        if (i === 0) return;
        html += '<th' + (i >= 3 && i <= 7 ? ' class="num"' : '') + '>' + h + '</th>';
      });
      html += '</tr></thead><tbody>';
      r.forEach(function (row, i) {
        html += '<tr>';
        html += '<td class="num">' + (i + 1) + '</td>';
        html += '<td><strong>' + esc(row.name || row.slug) + '</strong><div class="plan">' + esc(row.slug) + '</div></td>';
        html += '<td>' + esc(row.category || '—') + '</td>';
        html += '<td class="num"><strong>' + money(row.implied_value_usd) + '</strong></td>';
        html += '<td class="num ' + (row.momentum >= 0 ? 'pos' : 'neg') + '">' + pct(row.momentum) + '</td>';
        html += '<td class="num">' + money(row.tvl_usd) + '</td>';
        html += '<td class="num">' + money(row.fee_30d_usd) + '</td>';
        html += '<td class="num">' + money(row.emissions) + '</td>';
        html += '<td class="plan">' + esc(row.farm_plan || '—') + '</td>';
        html += '</tr>';
      });
      html += '</tbody></table>';
    }

    html += '<footer>' + esc(DATA.footer || '') + '</footer>';
    app.innerHTML = html;
    app.setAttribute('aria-busy', 'false');

    var q = document.getElementById('q');
    if (q) q.addEventListener('input', function () { state.q = q.value; render(); });
    var cat = document.getElementById('cat');
    if (cat) cat.addEventListener('change', function () { state.category = cat.value; render(); });
    var sort = document.getElementById('sort');
    if (sort) sort.addEventListener('change', function () { state.sort = sort.value; render(); });
    var dir = document.getElementById('dir');
    if (dir) dir.addEventListener('click', function () { state.dir = state.dir === -1 ? 1 : -1; render(); });
  }

  render();
})();
