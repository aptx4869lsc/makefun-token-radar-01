(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA || !DATA.rows) return;
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', sort: 'implied', dir: -1, selected: null };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  var pct = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });

  function money(v) { return v == null || !isFinite(v) ? '—' : usd.format(v); }
  function momentum(v) { return v == null || !isFinite(v) ? '—' : pct.format(v / 100); }

  function categories() {
    var seen = {};
    DATA.rows.forEach(function (r) { seen[r.category] = true; });
    return Object.keys(seen).sort();
  }

  function visible() {
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.q) {
        var q = state.q.toLowerCase();
        if (r.slug.toLowerCase().indexOf(q) < 0 && r.name.toLowerCase().indexOf(q) < 0) return false;
      }
      return true;
    }).sort(function (a, b) {
      var av = a[state.sort], bv = b[state.sort];
      if (av == null) return 1;
      if (bv == null) return -1;
      if (av < bv) return state.dir;
      if (av > bv) return -state.dir;
      return a.slug.localeCompare(b.slug);
    });
  }

  function rowHtml(r) {
    var mom = r.momentum == null ? '—' : (r.momentum >= 0 ? '+' : '') + momentum(r.momentum);
    var cls = r.momentum >= 0 ? 'pos' : 'neg';
    return '<tr data-slug="' + r.slug + '">' +
      '<td>' + r.rank + '</td>' +
      '<td><a class="name" href="#' + r.slug + '">' + r.name + '</a><div class="muted">' + r.slug + '</div></td>' +
      '<td>' + r.category + '</td>' +
      '<td>' + (r.chains || []).join(', ') + '</td>' +
      '<td class="num">' + money(r.implied_value_usd) + '</td>' +
      '<td class="num">' + money(r.tvl_usd) + '</td>' +
      '<td class="num ' + cls + '">' + mom + '</td>' +
      '<td class="num">' + money(r.fee_30d_usd) + '</td>' +
      '</tr>';
  }

  function detailHtml(r) {
    return '<div class="detail" id="detail-' + r.slug + '">' +
      '<strong>' + r.name + ' — farm plan</strong>' +
      '<ol>' + r.farm_steps.map(function (s) { return '<li>' + s + '</li>'; }).join('') + '</ol>' +
      '</div>';
  }

  function render() {
    var rows = visible();
    if (!rows.length) {
      app.innerHTML = '<p class="empty">No protocol matches the current filter.</p>';
      return;
    }
    var html = '<table><thead><tr>' +
      '<th>#</th><th>Protocol</th><th>Category</th><th>Chains</th>' +
      '<th class="num">Implied</th><th class="num">TVL</th><th class="num">7d</th><th class="num">Fees 30d</th>' +
      '</tr></thead><tbody>';
    rows.forEach(function (r) { html += rowHtml(r); });
    app.innerHTML = html + '</tbody></table>';
    app.innerHTML += detailHtml(rows[0]);
    app.setAttribute('aria-busy', 'false');
  }

  app.addEventListener('click', function (e) {
    var a = e.target.closest('a.name');
    if (!a) return;
    var slug = a.getAttribute('href').slice(1);
    var d = document.getElementById('detail-' + slug);
    if (d) d.classList.toggle('open');
  });

  render();
})();
