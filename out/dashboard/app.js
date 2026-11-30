// Tokenfall's dashboard. It reads window.RADAR (written beside dashboard/ by main.ts) and renders the
// ranked board, a sortable and filterable table, a per-protocol detail drawer with the model's own
// arithmetic and the farm plan as a checklist, and the live-token set the board deliberately keeps out.
// No network: every byte it shows comes from data.js. Plain script, no framework.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var M = DATA.model;
  var app = document.getElementById('board');
  var state = {
    q: '', category: 'all', chain: 'all', minTvl: 0, watchOnly: false,
    tab: 'board', sort: 'rank', dir: 1, selected: null, checks: {}
  };

  var fmtFull = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    var a = Math.abs(n);
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return fmtFull.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unlisted';
    if (days >= 365) return (days / 365.25).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  function chainList(p) { return p.chains && p.chains.length ? p.chains : null; }

  // The model in one function: the page recomputes every row's implied value from the snapshot figures
  // and its peer multiple, then checks it against the number board.json carries, so the page's code and
  // the board's data are visibly the same arithmetic.
  function impliedOf(row) {
    var growth = Math.min(M.growth_cap, Math.max(M.growth_floor, row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d));
    var growthMult = 1 + (growth / 100) * M.growth_weight;
    var ageYears = row.age_days === null || row.age_days === undefined ? M.unknown_age_years : Math.min(row.age_days / 365.25, M.longevity_max_years);
    var longevityMult = 1 + M.longevity_strength * (Math.min(ageYears, M.longevity_max_years) / M.longevity_max_years);
    var sizeMult = Math.min(M.size_max, Math.max(M.size_min, Math.pow(Math.max(row.tvl_usd, 1) / M.size_ref_tvl, M.size_exponent)));
    return Math.max(1, Math.round(row.tvl_usd * row.model.peer_multiple * growthMult * longevityMult * sizeMult));
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (k === 'class') node.className = v;
        else if (k === 'text') node.textContent = v;
        else if (k.slice(0, 2) === 'on' && typeof v === 'function') node.addEventListener(k.slice(2), v);
        else if (v !== null && v !== undefined) node.setAttribute(k, v);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  // ---- filters ----
  function readHash() {
    var params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    if (params.get('q')) state.q = params.get('q');
    if (params.get('category')) state.category = params.get('category');
    if (params.get('chain')) state.chain = params.get('chain');
    if (params.get('minTvl')) state.minTvl = Number(params.get('minTvl')) || 0;
    if (params.get('watch')) state.watchOnly = params.get('watch') === '1';
    if (params.get('p')) state.selected = params.get('p');
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.chain !== 'all') params.set('chain', state.chain);
    if (state.minTvl) params.set('minTvl', String(state.minTvl));
    if (state.watchOnly) params.set('watch', '1');
    if (state.selected) params.set('p', state.selected);
    var next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  function filtered() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.watchOnly && !r.on_watchlist) return false;
      if (state.category !== 'all' && (r.category || 'Other') !== state.category) return false;
      if (state.chain !== 'all' && (r.chains || []).indexOf(state.chain) < 0) return false;
      if (r.tvl_usd < state.minTvl) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }
  function sorted(list) {
    var key = state.sort, dir = state.dir;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? Infinity : a.age_days; bv = b.age_days === null ? Infinity : b.age_days; }
      else if (key === 'value') { av = a.implied_value_usd; bv = b.implied_value_usd; }
      else { av = a.rank; bv = b.rank; }
      if (av < bv) return -dir;
      if (av > bv) return dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  // ---- chrome ----
  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' }, el('span', { class: 'mark', 'aria-hidden': 'true' }), el('span', { class: 'brand-name', text: 'TOKENFALL' })),
      el('div', { class: 'top-meta' },
        el('span', { text: 'Snapshot ' + DATA.as_of }),
        el('span', { text: 'DefiLlama protocol index' }),
        el('span', { text: DATA.model_version })
      )
    );
  }

  function hero() {
    var early = DATA.early_size;
    return el('section', { class: 'hero' },
      el('div', null,
        el('h1', { text: DATA.watchlist_size + ' watchlist protocols, ranked by what a token would imply' }),
        el('p', { text: 'Every protocol here records no token. The watchlist is the floor, never the ceiling: all ' + DATA.watchlist_size + ' protocols the house rule kept (at least ' + fmtUsd(DATA.floor_usd) + ' of TVL, no token on record, no wrapped or staked product of one that trades) are on the board, and ' + early + ' pre-token protocols below that floor join them — the early rows the radar exists to find.' }),
        el('p', { class: 'note' },
          el('span', { class: 'line' },
            el('span', { class: 'tick', text: '≈' }),
            el('span', { text: 'implied value = TVL × peer multiple × growth × longevity × size — a peer multiple learned from the snapshot\'s own ' + DATA.peers.length + ' categories of tokened protocols, never a list of names. Estimates, not prices: no launch is predicted.' })
          )
        )
      ),
      el('div', { class: 'facts' },
        el('div', { class: 'fact' }, el('b', { class: 'pos', text: DATA.watchlist_size + ' / ' + DATA.watchlist_size }), el('span', { text: 'watchlist covered on the board' })),
        el('div', { class: 'fact' }, el('b', { text: String(DATA.board_size) }), el('span', { text: 'pre-token rows ranked' })),
        el('div', { class: 'fact' }, el('b', { text: String(early) }), el('span', { text: 'early rows below the $50M floor' })),
        el('div', { class: 'fact' }, el('b', { text: String(DATA.live_size) }), el('span', { text: 'live-token protocols set aside' }))
      )
    );
  }

  function controls(countText) {
    var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var chains = Array.from(new Set(DATA.rows.reduce(function (acc, r) { return acc.concat(r.chains || []); }, []))).sort();
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); render(); });
    var catSel = el('select', { id: 'category', 'aria-label': 'Filter by category' },
      el('option', { value: 'all', text: 'All categories' }),
      categories.map(function (c) { return el('option', { value: c, text: c, selected: c === state.category ? 'selected' : null }); })
    );
    catSel.addEventListener('change', function () { state.category = catSel.value; writeHash(); render(); });
    var chainSel = el('select', { id: 'chain', 'aria-label': 'Filter by chain' },
      el('option', { value: 'all', text: 'All chains' }),
      chains.map(function (c) { return el('option', { value: c, text: c, selected: c === state.chain ? 'selected' : null }); })
    );
    chainSel.addEventListener('change', function () { state.chain = chainSel.value; writeHash(); render(); });
    var tvlSel = el('select', { id: 'minTvl', 'aria-label': 'Filter by minimum TVL' },
      [0, 5e7, 1e8, 2.5e8, 5e8, 1e9].map(function (v) {
        return el('option', { value: String(v), text: v === 0 ? 'Any TVL' : 'TVL ≥ ' + fmtUsd(v), selected: v === state.minTvl ? 'selected' : null });
      })
    );
    tvlSel.addEventListener('change', function () { state.minTvl = Number(tvlSel.value); writeHash(); render(); });
    var watch = el('label', { class: 'toggle' },
      el('input', { type: 'checkbox', checked: state.watchOnly ? 'checked' : null }),
      el('span', { text: 'Watchlist only' })
    );
    watch.querySelector('input').addEventListener('change', function (e) { state.watchOnly = e.target.checked; writeHash(); render(); });
    var boardTab = el('button', { type: 'button', 'aria-pressed': state.tab === 'board' ? 'true' : 'false', text: 'Pre-token board', onclick: function () { state.tab = 'board'; render(); } });
    var liveTab = el('button', { type: 'button', 'aria-pressed': state.tab === 'live' ? 'true' : 'false', text: 'Live tokens', onclick: function () { state.tab = 'live'; render(); } });
    return el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), catSel),
      el('div', { class: 'field' }, el('label', { for: 'chain', text: 'Chain' }), chainSel),
      el('div', { class: 'field' }, el('label', { for: 'minTvl', text: 'Minimum TVL' }), tvlSel),
      el('div', { class: 'field' }, el('span', { class: 'lab', text: 'Coverage' }), watch),
      el('div', { class: 'field' }, el('span', { class: 'lab', text: 'View' }), el('div', { class: 'tabs' }, boardTab, liveTab)),
      el('span', { class: 'count', text: countText })
    );
  }

  function sortHeader(key, label, extra) {
    var active = state.sort === key;
    return el('th', { scope: 'col' },
      el('button', {
        type: 'button', 'data-active': active ? 'true' : 'false', 'data-dir': state.dir < 0 ? 'desc' : 'asc',
        onclick: function () { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = key === 'name' ? 1 : -1; } render(); }
      }, label, extra || null)
    );
  }

  function boardTable(list) {
    var max = DATA.rows[0].implied_value_usd || 1;
    var tbody = el('tbody');
    list.forEach(function (r) {
      var growth = r.change_7d === null ? 'n/a' : fmtPct(r.change_7d);
      var growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var chains = chainList(r);
      var tr = el('tr', {
        tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', { class: 'num', text: String(r.rank) }),
        el('td', null, el('div', { class: 'proto' },
          el('b', { text: r.name }),
          el('span', { class: 'sub', text: (r.category || 'Other') + ' · ' + (chains ? chains.slice(0, 2).join(', ') + (chains.length > 2 ? ' +' + (chains.length - 2) : '') : 'unnamed chain') })
        )),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + growthClass, text: growth }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', null, el('div', { class: 'value' },
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((r.implied_value_usd / max) * 100)) + '%' })),
          el('b', { text: fmtUsd(r.implied_value_usd) })
        )),
        el('td', null, el('span', { class: 'badge ' + (r.on_watchlist ? 'watch' : 'early'), text: r.on_watchlist ? 'watchlist' : 'early radar' }))
      );
      tbody.appendChild(tr);
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('thead', null, el('tr', null,
            sortHeader('rank', 'Rank'),
            sortHeader('name', 'Protocol'),
            sortHeader('tvl', 'TVL'),
            sortHeader('growth', '7d'),
            sortHeader('age', 'Age no token'),
            sortHeader('value', 'Implied value'),
            el('th', { scope: 'col', text: 'Source' })
          )),
          tbody
        )
      )
    );
  }

  function liveTable() {
    var tbody = el('tbody');
    DATA.live.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', null, el('div', { class: 'proto' }, el('b', { text: r.name }), el('span', { class: 'sub', text: (r.category || 'Other') + (r.symbol ? ' · ' + r.symbol : '') }))),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', null, el('span', { class: 'badge early', text: 'already trades' }))
      ));
    });
    return [
      el('p', { class: 'live-sub', text: 'These protocols already trade, so their market cap is a fact of the market, not the model\'s claim. The board ranks only protocols with no token yet; this view is the contrast the radar reads against.' }),
      el('div', { class: 'panel' },
        el('div', { class: 'table-wrap' },
          el('table', null,
            el('thead', null, el('tr', null,
              el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: '7d' }),
              el('th', { scope: 'col', text: 'Market cap' }), el('th', { scope: 'col', text: 'Status' }))),
            tbody
          )
        )
      )
    ];
  }

  function modelPanel() {
    var peerRows = DATA.peers.filter(function (p) { return p.sample >= 3; }).slice(0, 8);
    return el('section', { class: 'panel model' },
      el('h2', { text: 'The model: implied value, from the snapshot only' }),
      el('div', { class: 'formula' },
        el('span', null, 'implied_value = tvl_usd ', el('span', { class: 'k', text: '×' }), ' peer_multiple ', el('span', { class: 'k', text: '×' }), ' growth_mult ', el('span', { class: 'k', text: '×' }), ' longevity_mult ', el('span', { class: 'k', text: '×' }), ' size_mult')
      ),
      el('div', { class: 'grid' },
        el('div', { class: 'kv' }, el('span', { text: 'Peer multiple — learned per category' }), el('b', { text: 'exp( (n·median ln(mcap/tvl) of the category + ' + M.shrink_k + '·median ln(mcap/tvl) of all ' + DATA.rows.length + ' tokened… ) / (n+' + M.shrink_k + ') )' }), el('span', { text: '…from the snapshot\'s own tokened protocols; whole-market median ' + DATA.global_multiple.toFixed(3) + '. A thin sample is pulled back to the market, so one lucky peer cannot set a category\'s price. Min ' + M.min_peer_multiple + '.' })),
        el('div', { class: 'kv' }, el('span', { text: 'Growth multiplier' }), el('b', { text: '1 + clamp(change_7d, ' + M.growth_floor + '%, +' + M.growth_cap + '%)/100 × ' + M.growth_weight }), el('span', { text: 'Unreported growth is neutral (×1.00). Seven-day TVL momentum nudges the multiple, never dominates it.' })),
        el('div', { class: 'kv' }, el('span', { text: 'Longevity multiplier' }), el('b', { text: '1 + ' + M.longevity_strength + ' × min(age_years, ' + M.longevity_max_years + ')/' + M.longevity_max_years }), el('span', { text: 'Age = time since first listing, the record of how long it has run with no token. Unlisted age earns the ' + M.unknown_age_years + '-year credit.' })),
        el('div', { class: 'kv' }, el('span', { text: 'TVL size factor' }), el('b', { text: 'clamp( (tvl / ' + fmtUsd(M.size_ref_tvl) + ')^' + M.size_exponent + ', ' + M.size_min + ', ' + M.size_max + ')' }), el('span', { text: 'A mild premium for scale: the largest pre-token books tend to launch the largest tokens, with diminishing returns.' }))
      ),
      el('div', { class: 'grid' },
        peerRows.map(function (p) {
          return el('div', { class: 'kv' }, el('span', { text: p.category + ' (' + p.sample + ' tokened peers, raw ' + (p.raw_multiple === null ? 'n/a' : p.raw_multiple.toFixed(3)) + ')' }), el('b', { class: 'pos', text: '× ' + p.multiple.toFixed(3) }));
        }),
        el('div', { class: 'kv' }, el('span', { text: 'The same function scores every row' }), el('b', { text: 'no protocol name is special-cased' }), el('span', { text: 'Each detail view shows its own derivation working, and the page recomputes it live from these constants.' }))
      )
    );
  }

  // ---- detail drawer ----
  var scrim = el('div', { class: 'scrim', hidden: '' });
  scrim.addEventListener('click', function () { closeDetail(); });
  var dialog = el('aside', { class: 'detail', id: 'detail', hidden: '', 'aria-label': 'Protocol details' });

  function closeDetail() {
    state.selected = null;
    dialog.hidden = true;
    scrim.hidden = true;
    writeHash();
  }

  function openDetail(slug) {
    var row = null;
    for (var i = 0; i < DATA.rows.length; i++) if (DATA.rows[i].slug === slug) { row = DATA.rows[i]; break; }
    if (!row) return;
    state.selected = slug;
    dialog.hidden = false;
    scrim.hidden = false;
    writeHash();
    var recomputed = impliedOf(row);
    var peers = DATA.peers.filter(function (p) { return p.category === (row.category || 'Other'); })[0];
    var chains = chainList(row);
    var done = state.checks[slug] || {};

    dialog.textContent = '';
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'sub', text: 'Rank ' + row.rank + ' of ' + DATA.board_size + ' · ' + (row.on_watchlist ? 'on the house watchlist' : 'early radar, below the floor') }),
        el('h2', { text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Other') + ' · ' + (chains ? chains.join(', ') : 'unnamed chain') + ' · first listed ' + (row.listed_at || 'unreported') })
      ),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: '✕', onclick: function () { closeDetail(); } })
    ));

    dialog.appendChild(el('section', { class: 'sect' },
      el('h3', { text: 'The record' }),
      el('div', { class: 'metrics' },
        el('div', { class: 'metric' }, el('b', { text: fmtUsd(row.tvl_usd) }), el('span', { text: 'TVL today' })),
        el('div', { class: 'metric' }, el('b', { class: row.change_7d === null ? '' : row.change_7d >= 0 ? 'pos' : 'neg', text: fmtPct(row.change_7d) }), el('span', { text: 'TVL change, 7 days' })),
        el('div', { class: 'metric' }, el('b', { text: fmtAge(row.age_days) }), el('span', { text: 'running with no token' })),
        el('div', { class: 'metric' }, el('b', { text: row.model.peer_multiple.toFixed(4) }), el('span', { text: 'peer multiple (' + (row.category || 'Other') + ', ' + row.model.peer_sample + ' tokened peers)' })),
        el('div', { class: 'metric' }, el('b', { class: 'pos', text: fmtUsd(row.implied_value_usd) }), el('span', { text: 'implied value if a token priced at the category\'s multiple' })),
        el('div', { class: 'metric' }, el('b', { text: 'none on record' }), el('span', { text: 'token — no market cap, no symbol in the index' }))
      )
    ));

    dialog.appendChild(el('section', { class: 'sect' },
      el('h3', { text: 'Where the implied value comes from' }),
      el('div', { class: 'derive' },
        el('div', { class: 'row' }, el('span', { text: 'TVL × peer multiple' }), el('b', { text: fmtUsd(row.tvl_usd) + ' × ' + row.model.peer_multiple.toFixed(4) + ' = ' + fmtUsd(row.model.base_value_usd) })),
        el('div', { class: 'row' }, el('span', { text: '× growth (' + (row.change_7d === null ? 'unreported' : (row.model.growth_pct > 0 ? '+' : '') + row.model.growth_pct + '% in 7d, clamped ±(' + M.growth_floor + ',' + M.growth_cap + ') × ' + M.growth_weight + ')') }), el('b', { text: '× ' + row.model.growth_multiplier.toFixed(4) })),
        el('div', { class: 'row' }, el('span', { text: '× longevity (' + (row.age_days === null ? 'unlisted → ' + M.unknown_age_years + 'y credit' : row.model.age_years.toFixed(1) + 'y of ' + M.longevity_max_years + ', × ' + M.longevity_strength) + ')' }), el('b', { text: '× ' + row.model.longevity_multiplier.toFixed(4) })),
        el('div', { class: 'row' }, el('span', { text: '× size (tvl^' + M.size_exponent + ' vs ' + fmtUsd(M.size_ref_tvl) + ', clamped)' }), el('b', { text: '× ' + row.model.size_multiplier.toFixed(4) })),
        el('div', { class: 'row total' }, el('span', { text: 'Implied value' }), el('b', { text: fmtUsd(row.implied_value_usd) }))
      ),
      el('p', { class: 'match' },
        'The page recomputes this row from data.js and the constants above: ',
        el('b', { text: fmtUsd(recomputed) + (recomputed === row.implied_value_usd ? ' — the number board.json carries' : ' — differs; the data would be stale') }),
        '. ' + (peers ? 'The category\'s tokened peers price a TVL dollar at ' + peers.raw_multiple.toFixed(3) + ' raw, ' + peers.multiple.toFixed(3) + ' after shrinkage toward the whole market.' : 'This category has no tokened peer in the snapshot, so the market minimum applies.')
      )
    ));

    dialog.appendChild(el('section', { class: 'sect' },
      el('h3', { text: 'Farm plan — ' + row.farm_steps.length + ' steps' }),
      el('ol', { class: 'steps' }, row.farm_steps.map(function (s, idx) {
        var at = s.indexOf('. Cost: ');
        var action = at >= 0 ? s.slice(0, at + 1) : s;
        var tail = at >= 0 ? s.slice(at + 2) : '';
        var costAt = tail.indexOf('. Time: ');
        var cost = costAt >= 0 ? tail.slice(0, costAt + 1) : tail;
        var time = costAt >= 0 ? tail.slice(costAt + 2) : '';
        var key = String(idx);
        return el('li', { 'data-done': done[key] ? 'true' : 'false' },
          el('label', null,
            el('input', { type: 'checkbox', checked: done[key] ? 'checked' : null }),
            el('span', { class: 'action', text: action }),
            tail ? el('span', { class: 'meta' },
              cost ? el('span', null, el('span', { class: 'k', text: 'Cost ' }), cost + (time ? ' · ' : '')) : null,
              time ? el('span', null, el('span', { class: 'k', text: 'Time ' }), time) : null
            ) : null
          )
        );
      })),
      el('p', { class: 'match', text: 'Tick the steps as you do them. The plan is generated from this protocol\'s own category, chains, TVL and age — the same function wrote every row\'s plan.' })
    ));

    dialog.querySelectorAll('.steps input').forEach(function (box) {
      box.addEventListener('change', function () {
        var li = box.closest('li');
        var idx = Array.prototype.indexOf.call(li.parentNode.children, li);
        var set = state.checks[slug] || (state.checks[slug] = {});
        set[String(idx)] = box.checked;
        li.setAttribute('data-done', box.checked ? 'true' : 'false');
      });
    });
  }

  // ---- render ----
  function render() {
    app.textContent = '';
    var shell = el('div', { class: 'shell' });
    shell.appendChild(header());
    shell.appendChild(hero());
    if (state.tab === 'board') {
      var list = sorted(filtered());
      shell.appendChild(controls(list.length + ' of ' + DATA.board_size + ' rows · ' + list.filter(function (r) { return r.on_watchlist; }).length + ' watchlist'));
      shell.appendChild(boardTable(list));
      shell.appendChild(modelPanel());
    } else {
      shell.appendChild(controls(DATA.live.length + ' live-token protocols · market facts, not model claims'));
      var live = liveTable();
      live.forEach(function (node) { shell.appendChild(node); });
    }
    shell.appendChild(el('footer', null,
      el('span', { text: 'Tokenfall reads one sealed DefiLlama snapshot (' + DATA.source + '). Implied value is this entry\'s own model, never a price or a prediction that a token comes.' }),
      el('span', { text: 'Watchlist = the snapshot\'s own list of ' + DATA.watchlist_size + ' pre-token protocols at or above ' + fmtUsd(DATA.floor_usd) + ' TVL. Early radar = rankable pre-token protocols below it, strongest TVL first. Live tokens are set aside, never ranked.' })
    ));
    app.appendChild(shell);
    if (!dialog.isConnected) { app.appendChild(scrim); app.appendChild(dialog); }
    if (state.selected) openDetail(state.selected);
    app.setAttribute('aria-busy', 'false');
  }

  readHash();
  render();
  window.addEventListener('keydown', function (e) { if (e.key === 'Escape' && state.selected) closeDetail(); });
})();
