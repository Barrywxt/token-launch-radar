// Token Launch Radar dashboard: board, filters, detail view, live view.
// Reads window.RADAR from ../data.js (written by main.ts from the same board).
// No network: every byte renders from local files.
(function () {
  const D = window.RADAR;
  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);

  function money(n) {
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(0) + 'K';
    return '$' + n;
  }
  function pct(c) {
    if (c === null || c === undefined) return '—';
    const v = c.toFixed(1) + '%';
    return '<span class="' + (c >= 0 ? 'up' : 'down') + '">' + (c >= 0 ? '+' : '') + v + '</span>';
  }
  function age(a) {
    if (a === null || a === undefined) return '—';
    if (a >= 365) return (a / 365).toFixed(1) + 'y';
    return a + 'd';
  }
  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  // Header + stats.
  $('meta').innerHTML = '<b>' + D.rows.length + ' ranked</b>snapshot ' + esc(D.meta.as_of) +
    ' · floor ' + money(D.meta.floor_usd);
  const total = D.rows.reduce((s, r) => s + r.implied_value_usd, 0);
  const watch = D.rows.filter((r) => r.watchlist).length;
  $('stats').innerHTML =
    '<div class="stat"><b>' + money(total) + '</b><span>combined implied value</span></div>' +
    '<div class="stat"><b>' + watch + ' / ' + D.meta.watchlist + '</b><span>watchlist covered</span></div>' +
    '<div class="stat"><b>' + D.meta.pre_token + '</b><span>pre-token protocols in snapshot</span></div>' +
    '<div class="stat"><b>' + esc(D.rows[0].name) + '</b><span>rank 1 · ' + money(D.rows[0].implied_value_usd) + '</span></div>';
  $('fit').textContent = 'Fit: ' + D.meta.fit + '.';

  // Category filter options.
  for (const c of D.categories) {
    const o = document.createElement('option');
    o.value = c; o.textContent = c;
    $('cat').appendChild(o);
  }
  if (params.get('cat')) $('cat').value = params.get('cat');

  let selected = null;

  function filtered() {
    const q = $('q').value.trim().toLowerCase();
    const cat = $('cat').value;
    const onlyWatch = $('watch').checked;
    let rows = D.rows.filter((r) =>
      (!cat || r.category === cat) &&
      (!onlyWatch || r.watchlist) &&
      (!q || r.name.toLowerCase().includes(q) || r.slug.includes(q)));
    const sort = $('sort').value;
    const key = { implied: (r) => -r.implied_value_usd, tvl: (r) => -r.tvl_usd,
      growth: (r) => -(r.change_7d === null ? -9999 : r.change_7d), age: (r) => -(r.age_days === null ? 365 : r.age_days) }[sort];
    return rows.sort((a, b) => key(a) - key(b));
  }

  function render() {
    const rows = filtered();
    const show = rows.slice(0, 100);
    $('rows').innerHTML = show.map((r) =>
      '<tr class="row' + (selected === r.slug ? ' sel' : '') + '" data-slug="' + esc(r.slug) + '">' +
      '<td>' + r.rank + '</td>' +
      '<td><b>' + esc(r.name) + '</b>' + (r.watchlist ? ' <span class="badge">WATCHLIST</span>' : '') + '<br><span style="color:var(--mut);font-size:12px">' + esc(r.slug) + '</span></td>' +
      '<td>' + esc(r.category || '—') + '</td>' +
      '<td>' + esc(r.chains.slice(0, 3).join(', ')) + (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '') + '</td>' +
      '<td class="num">' + money(r.tvl_usd) + '</td>' +
      '<td class="num">' + pct(r.change_7d) + '</td>' +
      '<td class="num">' + age(r.age_days) + '</td>' +
      '<td class="num">' + r.multiple.toFixed(2) + 'x</td>' +
      '<td class="num">' + Math.round(r.odds * 100) + '%</td>' +
      '<td class="num"><b>' + money(r.implied_value_usd) + '</b></td></tr>').join('');
    $('count').textContent = 'Showing ' + show.length + ' of ' + rows.length + ' matching rows · ' + D.rows.length + ' on the board.';
    document.querySelectorAll('tr.row').forEach((tr) =>
      tr.addEventListener('click', () => showDetail(tr.getAttribute('data-slug'))));
  }

  function showDetail(slug) {
    const r = D.rows.find((x) => x.slug === slug);
    if (!r) return;
    selected = slug;
    render();
    const d = $('detail');
    d.hidden = false;
    d.innerHTML =
      '<h2>#' + r.rank + ' ' + esc(r.name) + ' <small>' + esc(r.slug) + ' · ' + esc(r.category || 'uncategorised') +
      (r.watchlist ? ' · <span class="badge">WATCHLIST</span>' : '') + '</small></h2>' +
      '<p style="color:var(--mut);margin:0">Records no token (no market cap, no CoinGecko id, no symbol). TVL ' + money(r.tvl_usd) +
      ' across ' + r.chains.length + ' chain' + (r.chains.length === 1 ? '' : 's') + ': ' + esc(r.chains.join(', ')) + '.</p>' +
      '<div class="grid">' +
      '<div><b>' + money(r.implied_value_usd) + '</b><span>implied value</span></div>' +
      '<div><b>' + r.multiple.toFixed(2) + 'x</b><span>category multiple</span></div>' +
      '<div><b>' + Math.round(r.odds * 100) + '%</b><span>cohort launch odds</span></div>' +
      '<div><b>' + pct(r.change_7d) + '</b><span>7-day TVL change</span></div>' +
      '<div><b>' + age(r.age_days) + '</b><span>tracked with no token</span></div></div>' +
      '<p class="formula">implied = ' + money(r.tvl_usd) + ' TVL × ' + r.multiple.toFixed(2) + 'x multiple × growth × maturity × breadth × ' +
      Math.round(r.odds * 100) + '% odds = ' + money(r.implied_value_usd) + '</p>' +
      '<h3 style="margin:14px 0 4px">How to farm it</h3><ol>' +
      r.farm_steps.map((s) => '<li>' + esc(s) + '</li>').join('') + '</ol>';
    d.scrollIntoView({ block: 'nearest' });
  }

  function renderLive() {
    $('live').hidden = false;
    $('live').innerHTML = '<h3 style="margin:4px 0">Live tokens — already trading, at market values, never ranked</h3>' +
      '<table><thead><tr><th>Protocol</th><th>Category</th><th class="num">Market cap</th><th class="num">TVL</th><th class="num">mcap / TVL</th></tr></thead><tbody>' +
      D.live.map((r) => '<tr><td><b>' + esc(r.name) + '</b></td><td>' + esc(r.category || '—') + '</td>' +
        '<td class="num">' + money(r.mcap_usd) + '</td><td class="num">' + money(r.tvl_usd) + '</td><td class="num">' + r.multiple.toFixed(2) + 'x</td></tr>').join('') +
      '</tbody></table>';
  }

  $('q').addEventListener('input', render);
  $('cat').addEventListener('change', render);
  $('sort').addEventListener('change', render);
  $('watch').addEventListener('change', render);
  $('tab-board').addEventListener('click', () => {
    $('tab-board').classList.add('on'); $('tab-live').classList.remove('on');
    $('live').hidden = true; $('board').style.display = ''; $('count').style.display = '';
  });
  $('tab-live').addEventListener('click', () => {
    $('tab-live').classList.add('on'); $('tab-board').classList.remove('on');
    renderLive();
  });

  render();
  if (params.get('detail')) {
    // Deep-link detail view (used for the detail screenshot): show the
    // protocol's panel at the top instead of scrolling the long board.
    document.body.classList.add('detail-mode');
    showDetail(params.get('detail'));
  }
})();
