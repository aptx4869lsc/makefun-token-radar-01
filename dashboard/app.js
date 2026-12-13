(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', sort: 'implied', dir: -1, selected: null };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  var pct = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });

  function money(v) { return v == null || !isFinite(v) ? '—' : usd.format(v); }
  function momentum(v) { return v == null || !isFinite(v) ? '—' : pct.format(v / 100); }

  function categories() {
    var seen = {};
    DATA.rows.forEach(function (r) { seen[r.category] = 1; });
    return Object.keys(seen).sort();
  }

  function visible() {
    var q = state.q.toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (q && (r.slug + r.name + r.category).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
  }

  function sorted(rows) {
    var key = state.sort;
    return rows.slice().sort(function (a, b) {
      var av = a[key], bv = b[key];
      if (typeof av === 'string') { av = av.toLowerCase(); bv = String(bv).toLowerCase(); }
      if (av < bv) return -1 * state.dir;
      if (av > bv) return 1 * state.dir;
      return 0;
    });
  }

  function rowHtml(r) {
    var mom = r.momentum;
    var cls = mom >= 0 ? 'pos' : 'neg';
    return '<tr data-slug="' + r.slug + '">' +
      '<td>' + r.rank + '</td>' +
      '<td><a class="pick" href="#' + r.slug + '">' + r.name + '</a></td>' +
      '<td>' + r.category + '</td>' +
      '<td>' + (r.chains || []).join(', ') + '</td>' +
      '<td class="num">' + money(r.implied_value_usd) + '</td>' +
      '<td class="num">' + money(r.tvl_usd) + '</td>' +
      '<td class="num ' + cls + '">' + momentum(mom) + '</td>' +
      '<td class="num">' + money(r.fee_30d_usd) + '</td>' +
      '</tr>';
  }

  function render() {
    var rows = sorted(visible());
    var head = '<tr><th>#</th><th>Protocol</th><th>Category</th><th>Chains</th>' +
      '<th class="num sortable" data-sort="implied_value_usd">Implied</th>' +
      '<th class="num">TVL</th><th class="num sortable" data-sort="momentum">Momentum</th>' +
      '<th class="num">Fee 30d</th></tr>';
    var body = rows.map(rowHtml).join('');
    app.innerHTML =
      '<h1>Token Radar</h1>' +
      '<p class="sub">as of ' + DATA.as_of + ' · ' + DATA.rows.length + ' protocols · ' + DATA.model + '</p>' +
      '<div class="controls">' +
      '<input id="q" placeholder="Filter by name or slug" value="' + state.q + '">' +
      '<select id="cat"><option value="all">All categories</option>' +
      categories().map(function (c) { return '<option value="' + c + '">' + c + '</option>'; }).join('') +
      '</select>' +
      '<button class="ghost" id="reset">Reset</button>' +
      '</div>' +
      '<div class="panel"><table><thead>' + head + '</thead><tbody>' + body + '</tbody></table></div>' +
      '<p class="sub">Click a protocol for the farm plan.</p>';
    bind();
  }

  function bind() {
    var q = document.getElementById('q');
    var cat = document.getElementById('cat');
    q.addEventListener('input', function () { state.q = q.value; render(); });
    cat.addEventListener('change', function () { state.category = cat.value; render(); });
    document.getElementById('reset').addEventListener('click', function () {
      state.q = ''; state.category = 'all'; render();
    });
    Array.prototype.forEach.call(document.querySelectorAll('.sortable'), function (th) {
      th.addEventListener('click', function () {
        var key = th.getAttribute('data-sort');
        if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = -1; }
        render();
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll('.pick'), function (a) {
      a.addEventListener('click', function (e) {
        e.preventDefault();
        open(a.getAttribute('href').slice(1));
      });
    });
  }

  function open(slug) {
    var r = DATA.rows.filter(function (x) { return x.slug === slug; })[0];
    if (!r) return;
    state.selected = slug;
    var steps = (r.farm_steps || []).map(function (s) { return '<li>' + s + '</li>'; }).join('');
    var drawer = document.getElementById('drawer');
    drawer.innerHTML =
      '<div class="panel">' +
      '<h2>' + r.name + ' <span class="sub">#' + r.rank + ' · ' + r.category + '</span></h2>' +
      '<dl class="kv">' +
      '<dt>Slug</dt><dd>' + r.slug + '</dd>' +
      '<dt>Implied value</dt><dd>' + money(r.implied_value_usd) + '</dd>' +
      '<dt>TVL</dt><dd>' + money(r.tvl_usd) + '</dd>' +
      '<dt>Momentum</dt><dd>' + momentum(r.momentum) + '</dd>' +
      '<dt>Fee 30d</dt><dd>' + money(r.fee_30d_usd) + '</dd>' +
      '<dt>Emissions</dt><dd>' + money(r.emissions) + '</dd>' +
      '<dt>Chains</dt><dd>' + (r.chains || []).join(', ') + '</dd>' +
      '</dl>' +
      '<h3>Farm plan</h3>' +
      '<ol class="steps">' + steps + '</ol>' +
      '<button class="ghost" id="close">Close</button>' +
      '</div>';
    drawer.className = 'drawer open';
    document.getElementById('close').addEventListener('click', close);
  }

  function close() {
    var drawer = document.getElementById('drawer');
    if (drawer) drawer.className = 'drawer';
  }

  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });
  render();
})();
