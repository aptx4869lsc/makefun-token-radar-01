// Token Radar dashboard. Reads window.RADAR from data.js, renders board + drawer. No network.
(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', sort: 'implied', dir: -1, selected: null };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  var num = new Intl.NumberFormat('en-US');

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function cats() {
    var s = {};
    DATA.rows.forEach(function (r) { s[r.category] = 1; });
    return Object.keys(s).sort();
  }

  function visible() {
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.q && r.name.toLowerCase().indexOf(state.q) < 0 && r.slug.toLowerCase().indexOf(state.q) < 0) return false;
      return true;
    }).sort(function (a, b) {
      var av = a[state.sort], bv = b[state.sort];
      if (typeof av === 'string') return state.dir * av.localeCompare(bv);
      return state.dir * (av - bv);
    });
  }

  function render() {
    var rows = visible();
    var opts = ['<option value="all">All categories</option>'];
    cats().forEach(function (c) {
      opts.push('<option value="' + esc(c) + '"' + (state.category === c ? ' selected' : '') + '>' + esc(c) + '</option>');
    });
    var html = '<h1>Token Radar</h1>';
    html += '<p class="sub">Pre-token protocols ranked by implied value if the record stayed as it is. Click a row for the farm plan.</p>';
    html += '<div class="controls">';
    html += '<input id="q" placeholder="Search name or slug" value="' + esc(state.q) + '">';
    html += '<select id="cat">' + opts.join('') + '</select>';
    html += '<select id="sort">';
    [['implied', 'Implied value'], ['tvl_usd', 'TVL'], ['name', 'Name']].forEach(function (p) {
      html += '<option value="' + p[0] + '"' + (state.sort === p[0] ? ' selected' : '') + '>' + p[1] + '</option>';
    });
    html += '</select></div>';
    html += '<table><thead><tr><th>#</th><th>Protocol</th><th>Category</th><th>TVL</th><th>Implied value</th></tr></thead><tbody>';
    rows.forEach(function (r, i) {
      html += '<tr class="row" data-slug="' + esc(r.slug) + '"><td>' + (i + 1) + '</td>';
      html += '<td><strong>' + esc(r.name) + '</strong><br><small>' + esc(r.slug) + '</small></td>';
      html += '<td><span class="badge">' + esc(r.category) + '</span></td>';
      html += '<td>' + usd.format(r.tvl_usd) + '</td>';
      html += '<td>' + usd.format(r.implied_value_usd) + '</td></tr>';
    });
    html += '</tbody></table>';
    app.innerHTML = html;
    app.setAttribute('aria-busy', 'false');
    document.getElementById('q').oninput = function (e) { state.q = e.target.value; render(); };
    document.getElementById('cat').onchange = function (e) { state.category = e.target.value; render(); };
    document.getElementById('sort').onchange = function (e) { state.sort = e.target.value; render(); };
    Array.prototype.forEach.call(document.querySelectorAll('tr.row'), function (tr) {
      tr.onclick = function () { open(tr.getAttribute('data-slug')); };
    });
  }

  function open(slug) {
    var r = DATA.rows.filter(function (x) { return x.slug === slug; })[0];
    if (!r) return;
    state.selected = slug;
    var d = document.createElement('div');
    d.className = 'drawer open';
    d.innerHTML = '<div class="panel"><button class="close" aria-label="Close">&times;</button>';
    d.innerHTML += '<h2>' + esc(r.name) + '</h2>';
    d.innerHTML += '<div class="meta">' + esc(r.category) + ' &middot; TVL ' + usd.format(r.tvl_usd) + ' &middot; implied ' + usd.format(r.implied_value_usd) + '</div>';
    d.innerHTML += '<div class="plan"><strong>Farm plan:</strong> ' + esc(r.farm_plan) + '</div>';
    d.onclick = function (e) { if (e.target === d || e.target.className === 'close') d.remove(); };
    document.body.appendChild(d);
  }

  render();
})();
