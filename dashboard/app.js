(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var modelEl = document.getElementById('model');
  var state = { q: '', category: 'all', stage: 'all', sort: 'rank', dir: 1, selected: null };

  modelEl.textContent = 'Model: ' + DATA.model + ' · as of ' + DATA.as_of;
  var legend = document.getElementById('legend');
  if (!legend) {
    legend = document.createElement('p');
    legend.id = 'legend'; legend.className = 'legend';
    if (modelEl && modelEl.parentNode) modelEl.parentNode.insertBefore(legend, modelEl.nextSibling);
  }
  var facts = document.getElementById('facts');
  if (!facts) {
    facts = document.createElement('p');
    facts.id = 'facts'; facts.className = 'legend docs-facts';
    if (legend && legend.parentNode) legend.parentNode.insertBefore(facts, legend.nextSibling);
  }
  if (facts) {
    var nPre = DATA.rows.filter(function (r) { return r.stage === 'pre-token'; }).length;
    var nLive = DATA.rows.filter(function (r) { return r.stage === 'trading'; }).length;
    var nUnder = DATA.rows.filter(function (r) { return r.implied_value_usd < r.tvl_usd; }).length;
    var mults = DATA.rows.map(function (r) { return r.mult || 0; }).filter(function (x) { return x > 0; });
    var lo = mults.length ? Math.min.apply(null, mults) : 0;
    var hi = mults.length ? Math.max.apply(null, mults) : 0;
    var wl = DATA.watchlist_size || (DATA.watchlist && DATA.watchlist.length) || nPre;
    facts.textContent = 'Coverage facts: watchlist ' + nPre + '/' + wl + ' covered · ' +
      DATA.rows.length + ' rows scored · ' + nLive + ' with a market cap in the snapshot · ' + nUnder +
      ' priced below their own TVL · cap binds at ' + lo.toFixed(2) + 'x low and ' + hi.toFixed(2) +
      'x high · live tokens are kept in the board, not dropped.';
  }
  if (legend) {
    var nW = DATA.rows.filter(function (r) { return r.stage === 'pre-token'; }).length;
    var nT = DATA.rows.filter(function (r) { return r.stage === 'trading'; }).length;
    legend.textContent = 'Stage: pre-token (' + nW + ') = on the snapshot watchlist, token not issued yet · trading (' + nT + ') = snapshot carries a market cap · no record = snapshot has neither, so the value is TVL-led only';
  }

  var esc = function (s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  };
  var usd = function (n) { return n == null || !isFinite(n) ? '—' : '$' + Math.round(n).toLocaleString('en-US'); };
  var pct = function (x) { return (x * 100).toFixed(1) + '%'; };

  function categories() {
    var seen = {};
    DATA.rows.forEach(function (r) { seen[r.category] = true; });
    return Object.keys(seen).sort();
  }

  function visible() {
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.stage !== 'all' && r.stage !== state.stage) return false;
      if (state.q && (r.name + r.slug + r.category).toLowerCase().indexOf(state.q) < 0) return false;
      return true;
    }).sort(function (a, b) {
      var av = a[state.sort], bv = b[state.sort];
      if (typeof av === 'string') return state.dir * String(av).localeCompare(String(bv));
      return state.dir * ((av || 0) - (bv || 0));
    });
  }

  function stats(list) {
    var vals = list.map(function (r) { return r.implied_value_usd; }).sort(function (a, b) { return b - a; });
    var total = vals.reduce(function (s, v) { return s + v; }, 0);
    var top10 = vals.slice(0, 10).reduce(function (s, v) { return s + v; }, 0);
    var med = vals.length ? vals[Math.floor(vals.length / 2)] : 0;
    var below = list.filter(function (r) { return r.implied_value_usd < r.tvl_usd; }).length;
    var cats = {};
    list.forEach(function (r) { cats[r.category] = (cats[r.category] || 0) + 1; });
    var heavy = Object.keys(cats).sort(function (a, b) { return cats[b] - cats[a]; }).slice(0, 3);
    var out = { n: vals.length, total: total, top10: top10, med: med, below: below, heavy: heavy };
    out.share = total ? top10 / total : 0;
    out.min = vals.length ? vals[vals.length - 1] : 0;
    out.max = vals.length ? vals[0] : 0;
    return out;
  }

  function bars(list) {
    var s = list.length ? stats(list) : null;
    if (!s || !s.max) return '';
    var bins = [], i, logMin, logMax, k, B = 14;
    logMin = Math.log10(Math.max(1, s.min));
    logMax = Math.log10(Math.max(10, s.max));
    for (i = 0; i < B; i++) bins.push(0);
    list.forEach(function (r) {
      var x = Math.log10(Math.max(1, r.implied_value_usd));
      k = Math.min(B - 1, Math.max(0, Math.floor((x - logMin) / (logMax - logMin || 1) * B)));
      bins[k]++;
    });
    var peak = Math.max.apply(null, bins) || 1;
    return '<div class="bars" title="log10 distribution of implied value, low → high">' +
      bins.map(function (c) {
        return '<i style="height:' + Math.max(3, Math.round(Math.sqrt(c / peak) * 40)) + 'px"></i>';
      }).join('') + '</div>';
  }

  function briefHtml() {
    var s = stats(DATA.rows);
    return '<section class="brief">' + bars(DATA.rows) +
      '<p><b>' + s.n + '</b> protocols · top 10 hold <b>' + pct(s.share) + '</b> of ' + usd(s.total) +
      ' implied · median <b>' + usd(s.med) + '</b> · <b>' + s.below + '</b> priced under their own TVL' +
      ' · heaviest categories: ' + s.heavy.join(', ') + '</p></section>';
  }

  function headCell(key, label, cls) {
    var mark = state.sort === key ? (state.dir === 1 ? ' \u25B2' : ' \u25BC') : '';
    var aria = state.sort === key ? (state.dir === 1 ? 'ascending' : 'descending') : 'none';
    return '<th data-sort="' + key + '"' + (cls ? ' class="' + cls + '"' : '') + ' aria-sort="' + aria + '">' + label + esc(mark) + '</th>';
  }

  function render() {
    var rows = visible();
    var html = briefHtml() +
      '<div class="filters">' +
      '<input id="q" placeholder="Search name or slug" value="' + state.q + '">' +
      '<select id="cat"><option value="all">All categories</option>' +
      categories().map(function (c) { return '<option' + (c === state.category ? ' selected' : '') + '>' + c + '</option>'; }).join('') +
      '</select>' +
      '<select id="stage"><option value="all"' + (state.stage === 'all' ? ' selected' : '') + '>All stages</option>' +
      '<option value="pre-token"' + (state.stage === 'pre-token' ? ' selected' : '') + '>Pre-token only (watchlist)</option>' +
      '<option value="trading"' + (state.stage === 'trading' ? ' selected' : '') + '>Trading only</option>' +
      '</select></div>' +
      '<table><thead><tr>' +
      headCell('rank', '#') + headCell('name', 'Protocol') +
      headCell('category', 'Category') + headCell('stage', 'Stage') + headCell('chains', 'Chains') +
      headCell('implied_value_usd', 'Implied value', 'num') + headCell('tvl_usd', 'TVL', 'num') + headCell('mult', '\u00D7TVL', 'num') +
      '</tr></thead><tbody>';
    rows.forEach(function (r) {
      html += '<tr class="row" data-slug="' + esc(r.slug) + '">' +
        '<td>' + r.rank + '</td>' +
        '<td>' + esc(r.name) + '</td>' +
        '<td>' + esc(r.category) + '</td>' +
        '<td>' + esc(r.stage || '—') + '</td>' +
        '<td>' + (r.chains.length ? r.chains.slice(0, 2).map(esc).join(' · ') + (r.chains.length > 2 ? ' +' + (r.chains.length - 2) : '') : '—') + '</td>' +
        '<td class="num">' + usd(r.implied_value_usd) + '</td>' +
        '<td class="num">' + usd(r.tvl_usd) + '</td>' +
        '<td class="num">' + (r.mult ? r.mult.toFixed(2) + '\u00D7' : '\u2014') + '</td>' +
        '</tr>';
    });
    if (!rows.length) html += '<tr><td colspan="8" class="empty">No protocol matches these filters. <button id="clr" type="button">Clear filters</button></td></tr>';
    html += '</tbody></table>';
    app.innerHTML = html;
    app.removeAttribute('aria-busy');
    document.getElementById('q').addEventListener('input', function (e) { state.q = e.target.value; render(); });
    document.getElementById('cat').addEventListener('change', function (e) { state.category = e.target.value; render(); });
    document.getElementById('stage').addEventListener('change', function (e) { state.stage = e.target.value; render(); });
    var clr = document.getElementById('clr');
    if (clr) clr.addEventListener('click', function () { state.q = ''; state.category = 'all'; state.stage = 'all'; render(); });
    Array.prototype.forEach.call(document.querySelectorAll('th[data-sort]'), function (th) {
      th.addEventListener('click', function () {
        var key = th.getAttribute('data-sort');
        if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = -1; }
        render();
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll('tr.row'), function (tr) {
      tr.addEventListener('click', function () { open(tr.getAttribute('data-slug')); });
    });
  }

  function open(slug) {
    var r = DATA.rows.filter(function (x) { return x.slug === slug; })[0];
    if (!r) return;
    var d = document.createElement('div');
    d.className = 'drawer';
    d.innerHTML = '<div><h2>' + r.name + ' <small>#' + r.rank + '</small></h2>' +
      '<p>Stage: ' + esc(r.stage || 'unknown') + ' · Category: ' + esc(r.category) + ' · Chains: ' + r.chains.map(esc).join(', ') + '</p>' +
      '<p>Implied value: ' + usd(r.implied_value_usd) + ' · TVL: ' + usd(r.tvl_usd) +

      ' · Implied/TVL: ' + (r.tvl_usd ? (r.implied_value_usd / r.tvl_usd).toFixed(2) + '×' : '—') + '</p>' +
      '<p>Emissions: ' + (typeof r.emissions === "number" ? r.emissions.toLocaleString("en-US") : r.emissions) + '</p>' +
            (r.value_parts ? '<h3>How this value was built</h3><p class="deriv">Base ' + usd(r.value_parts.base || r.value_parts.tvl) +
        (r.value_parts.base && r.value_parts.base !== r.value_parts.tvl ? ' (TVL floored up)' : ' (TVL)') +
        ' × category ' + r.value_parts.cat_mult + ' (' + esc(r.value_parts.category) + ') × momentum ' + r.value_parts.mo_mult +
        ' (7d ' + r.value_parts.chg_pct + '%) × maturity ' + r.value_parts.age_mult + ' (' + r.value_parts.age_months +
        ' months) × chain spread ' + r.value_parts.chain_mult + ' (' + r.value_parts.chains + ' chains) × mcap guard ' +
        r.value_parts.mcap_mult + ' = ' + usd(r.value_parts.raw) + ', clamped into [0.1×, 3×] TVL → ' +
        usd(r.implied_value_usd) + '.</p>' : '') +
'<h3>Farm plan</h3><ol>' +
      r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') +
      '</ol><button type="button">Close</button></div>';
    d.addEventListener('click', function (e) { if (e.target === d || e.target.tagName === 'BUTTON') document.body.removeChild(d); });
    document.body.appendChild(d);
  }

  render();
})();
