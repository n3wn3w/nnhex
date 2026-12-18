'use strict';

/* ==========================================================================
   海克斯大乱斗数据镜像（AramHex 数据）
   纯静态前端：数据来自 site/data/files/*.json（由 scripts/sync_data.py 生成）
   ========================================================================== */

(() => {
  const DATA_ROOT = 'data';
  const FILES_ROOT = `${DATA_ROOT}/files`;
  const CHAMPION_ICON = (id) =>
    `https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/v1/champion-icons/${encodeURIComponent(id)}.png`;

  const BANDS = [
    { id: 'all', label: '全体' },
    { id: 'casual', label: '娱乐' },
    { id: 'mid', label: '中分' },
    { id: 'high', label: '前5%' },
  ];
  const RARITY = {
    prismatic: { label: '棱彩', cls: 'prismatic' },
    gold: { label: '黄金', cls: 'gold' },
    silver: { label: '白银', cls: 'silver' },
  };
  const SPELL_NAMES = {
    '1': '净化', '3': '虚弱', '4': '闪现', '6': '幽灵疾步', '7': '治疗术',
    '11': '惩戒', '12': '传送', '13': '清晰术', '14': '引燃', '21': '屏障', '32': '标记（雪球）',
  };
  const BAND_FILE = {
    champions: { all: 'heroes.json', band: 'bands/{band}/heroes.json' },
    augments: { all: 'hero_augments.json', band: 'bands/{band}/hero_augments.json' },
    spells: { all: 'hero_spells.json', band: 'bands/{band}/hero_spells.json' },
  };

  /* ------------------------------ state ------------------------------ */

  const readStorage = (key, fallback) => {
    try {
      const value = localStorage.getItem(key);
      return value == null ? fallback : value;
    } catch {
      return fallback;
    }
  };
  const writeStorage = (key, value) => {
    try { localStorage.setItem(key, value); } catch { /* private mode */ }
  };

  const state = {
    band: BANDS.some((b) => b.id === readStorage('aramhex.band', 'all')) ? readStorage('aramhex.band', 'all') : 'all',
    latest: null,
    meta: null,
    status: null,
    itemMeta: {},
    augmentMeta: {},
    heroSort: { key: 'rank', dir: 1 },
    heroSearch: '',
    augSort: { key: 'win_rate', dir: -1 },
    augSearch: '',
    augRarity: 'all',
    augHideTiny: true,
    heroTab: 'augments',
    lastHeroId: null,
    heroAugHideLow: true,
    heroItemsOnlyComplete: true,
  };

  /* ------------------------------ helpers ------------------------------ */

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const esc = (value) =>
    String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  const pct = (value, digits = 1) =>
    typeof value === 'number' && Number.isFinite(value) ? `${(value * 100).toFixed(digits)}%` : '—';

  const formatInt = (value) => Number(value || 0).toLocaleString('en-US');

  const formatCount = (value) => {
    const n = Number(value);
    if (!Number.isFinite(n)) return '—';
    if (n >= 1e8) return `${(n / 1e8).toFixed(2)}亿`;
    if (n >= 1e4) return `${(n / 1e4).toFixed(1)}万`;
    return String(Math.round(n));
  };

  const formatDateTime = (iso) => {
    if (!iso) return '—';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return String(iso);
    try {
      const parts = new Intl.DateTimeFormat('zh-CN', {
        timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
      }).formatToParts(date);
      const part = (type) => (parts.find((p) => p.type === type) || {}).value || '';
      return `${part('year')}-${part('month')}-${part('day')} ${part('hour')}:${part('minute')}`;
    } catch {
      return String(iso);
    }
  };

  const signedPctPoints = (diff) => {
    if (typeof diff !== 'number' || !Number.isFinite(diff)) return '—';
    const points = diff * 100;
    return `${points >= 0 ? '+' : ''}${points.toFixed(1)}pp`;
  };

  const diffTag = (diff) => {
    if (typeof diff !== 'number' || !Number.isFinite(diff)) return '<span class="muted">—</span>';
    return `<span class="tag ${diff >= 0 ? 'tag-diff-up' : 'tag-diff-down'}">${signedPctPoints(diff)}</span>`;
  };

  const bandLabel = (id = state.band) => (BANDS.find((b) => b.id === id) || BANDS[0]).label;

  const bandPath = (kind, band = state.band) => {
    const spec = BAND_FILE[kind];
    if (band === 'all') return spec.all;
    return spec.band.replace('{band}', band);
  };

  /* ------------------------------ data ------------------------------ */

  const dataCache = new Map();
  const load = (path) => {
    if (!dataCache.has(path)) {
      const promise = fetch(path, { cache: 'no-cache' }).then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}: ${path}`);
        return res.json();
      });
      promise.catch(() => dataCache.delete(path));
      dataCache.set(path, promise);
    }
    return dataCache.get(path);
  };
  const file = (name) => load(`${FILES_ROOT}/${name}`);

  /**
   * Load champions + hero_augments for a band. If the band files are missing
   * (older upstream releases), fall back to the "all" dataset and switch the UI.
   */
  async function loadBandBundle(band) {
    try {
      const [champions, heroAugments] = await Promise.all([
        file(bandPath('champions', band)),
        file(bandPath('augments', band)),
      ]);
      return { band, champions, heroAugments, notice: '' };
    } catch (err) {
      if (band === 'all') throw err;
      setBand('all');
      const [champions, heroAugments] = await Promise.all([file('heroes.json'), file('hero_augments.json')]);
      return { band: 'all', champions, heroAugments, notice: '当前版本没有该分段数据，已切换为全体数据。' };
    }
  }

  function setBand(band) {
    state.band = band;
    writeStorage('aramhex.band', band);
  }

  /* ------------------------------ fragments ------------------------------ */

  function avatar(id, name, cls = '') {
    const initial = esc(String(name || '?').trim().slice(0, 1) || '?');
    return `<span class="avatar ${cls}" data-initial="${initial}"><img loading="lazy" alt="" src="${CHAMPION_ICON(id)}" onerror="this.parentNode.classList.add('fallback');this.remove();"></span>`;
  }

  function itemMetaOf(id) {
    return (state.itemMeta && state.itemMeta[String(id)]) || null;
  }

  function itemIcon(id) {
    const meta = itemMetaOf(id);
    if (!meta || !meta.icon) return '';
    return `<img class="item-icon" loading="lazy" alt="" src="${esc(meta.icon)}" onerror="this.classList.add('fallback');this.removeAttribute('src');">`;
  }

  function itemName(id) {
    const meta = itemMetaOf(id);
    return meta && meta.name ? meta.name : `#${id}`;
  }

  function itemCell(id, extraTag = '') {
    return `<span class="item-cell">${itemIcon(id)}<span>${esc(itemName(id))}</span>${extraTag}</span>`;
  }

  function itemChain(ids) {
    return `<span class="item-list">${ids.map((id) => itemCell(id)).join('<span class="sep">→</span>')}</span>`;
  }

  function rateCell(rate, extraClass = '') {
    const width = Math.max(0, Math.min(100, (Number(rate) || 0) * 100));
    return `<span class="rate ${extraClass}"><span class="bar"><i style="width:${width.toFixed(1)}%"></i></span><b>${pct(rate)}</b></span>`;
  }

  function rarityBadge(rarity, fallbackLabel = '') {
    const spec = RARITY[rarity];
    if (!spec) return fallbackLabel ? `<span class="tag tag-soft">${esc(fallbackLabel)}</span>` : '';
    return `<span class="rarity ${spec.cls}">${spec.label}</span>`;
  }

  function emptyRow(colspan, text = '暂无数据') {
    return `<tr><td colspan="${colspan}" class="center muted" style="padding:28px">${esc(text)}</td></tr>`;
  }

  function bandToolbar(extraHtml = '') {
    return `<div class="toolbar">
      <div class="bands" role="tablist" aria-label="分段">
        ${BANDS.map((b) => `<button type="button" data-band="${b.id}" class="${state.band === b.id ? 'active' : ''}">${b.label}</button>`).join('')}
      </div>
      ${extraHtml}
    </div>`;
  }

  function bindBandButtons(root, onClick) {
    $$('.bands button', root).forEach((btn) => {
      btn.addEventListener('click', () => {
        if (state.band === btn.dataset.band) return;
        setBand(btn.dataset.band);
        onClick();
      });
    });
  }

  /* ------------------------------ header / footer ------------------------------ */

  function renderStatbar() {
    const latest = state.latest || {};
    const meta = state.meta || {};
    const matches = meta.matches || latest.matches_detail || {};
    const regions = Array.isArray(meta.regions) ? meta.regions.length : 0;
    const pills = [];
    pills.push(`<span class="stat-pill accent">版本 <b>${esc(latest.patch || meta.patch || '—')}</b> · ${esc(latest.mode_label || meta.mode_label || '常规')}</span>`);
    pills.push(`<span class="stat-pill">数据截至 <b>${esc(formatDateTime(latest.snapshot_at || meta.snapshot_at))}</b></span>`);
    if (matches.valid != null) {
      pills.push(`<span class="stat-pill" title="采集 ${formatInt(matches.collected)} 局，排除 ${formatInt(matches.excluded)} 局">有效对局 <b>${formatCount(matches.valid)}</b> 局</span>`);
    }
    if (regions) pills.push(`<span class="stat-pill">大区 <b>${regions}</b> 个</span>`);
    if (latest.seq != null) pills.push(`<span class="stat-pill">上游 <b>seq ${esc(latest.seq)}</b></span>`);
    $('#statbar').innerHTML = pills.join('');
  }

  function renderFooterSync() {
    const status = state.status || {};
    const parts = [];
    if (state.latest && state.latest.seq != null) parts.push(`上游发布 seq ${state.latest.seq}`);
    if (status.checkedAt) parts.push(`最近检查 ${formatDateTime(status.checkedAt)}（UTC+8）`);
    if (status.message) parts.push(status.message);
    $('#footerSync').textContent = parts.length
      ? `同步状态：${parts.join(' · ')}`
      : '同步状态：尚未运行同步脚本（site/data 为空）。';
  }

  /* ------------------------------ routing ------------------------------ */

  function parseRoute() {
    const hash = location.hash.replace(/^#\/?/, '');
    if (!hash || hash === 'heroes') return { view: 'heroes' };
    const heroMatch = hash.match(/^hero\/(\d+)$/);
    if (heroMatch) return { view: 'hero', id: heroMatch[1] };
    if (hash === 'augments') return { view: 'augments' };
    if (hash === 'about') return { view: 'about' };
    return { view: 'heroes' };
  }

  let renderToken = 0;

  function updateNav(view) {
    const active = view === 'hero' ? 'heroes' : view;
    $$('#nav a').forEach((link) => link.classList.toggle('active', link.dataset.nav === active));
  }

  async function route() {
    const token = ++renderToken;
    const current = parseRoute();
    updateNav(current.view);
    const app = $('#app');
    try {
      if (current.view === 'hero') await renderHeroDetail(app, current.id, token);
      else if (current.view === 'augments') await renderAugments(app, token);
      else if (current.view === 'about') renderAbout(app, token);
      else await renderHeroes(app, token);
    } catch (err) {
      console.error(err);
      if (token === renderToken) {
        app.innerHTML = `<div class="panel empty">加载失败：${esc(err && err.message ? err.message : err)}</div>`;
      }
    }
  }

  /* ============================== 英雄榜 ============================== */

  async function renderHeroes(app, token) {
    app.innerHTML = '<div class="panel"><div class="loading">正在加载英雄榜…</div></div>';
    const bundle = await loadBandBundle(state.band);
    if (token !== renderToken) return;
    const { champions, notice } = bundle;
    const entries = Object.entries(champions).map(([id, hero]) => ({ id, ...hero }));

    app.innerHTML = `<section class="panel">
      ${bandToolbar(`<div class="search"><input id="heroSearch" type="search" placeholder="搜索英雄 / 称号" autocomplete="off" value="${esc(state.heroSearch)}"><span class="count" id="heroCount"></span></div>`)}
      ${notice ? `<div class="note-line">${esc(notice)}</div>` : ''}
      <div class="table-wrap">
        <table class="data-table" id="heroTable">
          <thead>
            <tr>
              <th class="sortable" data-sort="rank">排名<span class="arrow"></span></th>
              <th>英雄</th>
              <th class="sortable" data-sort="win_rate">胜率<span class="arrow"></span></th>
              <th class="sortable hide-sm" data-sort="pick_rate">选取率<span class="arrow"></span></th>
              <th class="sortable num" data-sort="games">场次<span class="arrow"></span></th>
            </tr>
          </thead>
          <tbody id="heroRows"></tbody>
        </table>
      </div>
    </section>`;

    const computeRows = () => {
      const query = state.heroSearch.trim().toLowerCase();
      const rows = entries.filter((hero) => {
        if (!query) return true;
        return String(hero.name || '').toLowerCase().includes(query)
          || String(hero.title || '').toLowerCase().includes(query)
          || String(hero.id) === query;
      });
      const { key, dir } = state.heroSort;
      rows.sort((a, b) => {
        const av = a[key];
        const bv = b[key];
        if (key === 'rank' || key === 'games') return ((av ?? 1e9) - (bv ?? 1e9)) * dir;
        return ((av ?? -1) - (bv ?? -1)) * dir;
      });
      return rows;
    };

    const paintRows = () => {
      const rows = computeRows();
      $('#heroCount').textContent = `${rows.length} / ${entries.length} 位英雄`;
      $('#heroRows').innerHTML = rows.length
        ? rows.map((hero) => {
          const rankCls = hero.rank <= 3 ? ` top${hero.rank}` : '';
          return `<tr class="clickable" data-id="${esc(hero.id)}" tabindex="0">
            <td><span class="rank${rankCls}">${hero.rank ?? '—'}</span></td>
            <td><div class="hero-cell">${avatar(hero.id, hero.name)}<div>
              <div class="hero-name">${esc(hero.name)}${hero.low_sample ? '<span class="tag tag-low">样本少</span>' : ''}</div>
              <div class="hero-title">${esc(hero.title || '')}</div>
            </div></div></td>
            <td>${rateCell(hero.win_rate)}</td>
            <td class="muted hide-sm">${pct(hero.pick_rate)}</td>
            <td class="num" title="${formatInt(hero.games)} 场">${formatCount(hero.games)}</td>
          </tr>`;
        }).join('')
        : emptyRow(5, '没有匹配的英雄');

      $$('#heroTable th.sortable').forEach((th) => {
        const active = th.dataset.sort === state.heroSort.key;
        th.classList.toggle('sorted', active);
        const arrow = $('.arrow', th);
        if (arrow) arrow.textContent = active ? (state.heroSort.dir > 0 ? '▲' : '▼') : '';
      });
    };

    const searchInput = $('#heroSearch');
    searchInput.addEventListener('input', () => {
      state.heroSearch = searchInput.value;
      paintRows();
    });

    $$('#heroTable th.sortable').forEach((th) => {
      th.addEventListener('click', () => {
        const key = th.dataset.sort;
        if (state.heroSort.key === key) state.heroSort.dir *= -1;
        else state.heroSort = { key, dir: key === 'rank' ? 1 : -1 };
        paintRows();
      });
    });

    const openHero = (row) => {
      if (row && row.dataset.id) location.hash = `#/hero/${row.dataset.id}`;
    };
    $('#heroRows').addEventListener('click', (event) => openHero(event.target.closest('tr.clickable')));
    $('#heroRows').addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        openHero(event.target.closest('tr.clickable'));
      }
    });

    bindBandButtons(app, route);
    paintRows();
  }

  /* ============================== 海克斯榜 ============================== */

  function aggregateAugments(heroAugments) {
    const map = new Map();
    for (const perHero of Object.values(heroAugments)) {
      for (const [augId, stat] of Object.entries(perHero || {})) {
        let row = map.get(augId);
        if (!row) {
          row = { id: augId, games: 0, wins: 0, heroes: 0 };
          map.set(augId, row);
        }
        row.games += stat.games || 0;
        row.wins += stat.wins || 0;
        row.heroes += 1;
      }
    }
    return Array.from(map.values()).map((row) => ({
      ...row,
      win_rate: row.games ? row.wins / row.games : 0,
    }));
  }

  function openAugmentDialog(augId, row, champions, heroAugments) {
    let dialog = document.getElementById('augDialog');
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.id = 'augDialog';
      dialog.className = 'aug-dialog';
      document.body.appendChild(dialog);
    }
    const meta = state.augmentMeta[augId] || {};
    const rarity = RARITY[meta.rarity] || { label: '未知', cls: '' };
    const perHeroRows = [];
    for (const [heroId, perHero] of Object.entries(heroAugments)) {
      const stat = perHero && perHero[augId];
      const hero = champions[heroId];
      if (stat && stat.games > 0 && hero) perHeroRows.push({ heroId, hero, ...stat });
    }
    perHeroRows.sort((a, b) => b.games - a.games);
    const top = perHeroRows.slice(0, 15);

    dialog.innerHTML = `<div class="dialog-head">
        <h3><span class="rarity ${esc(rarity.cls)}">${esc(rarity.label)}</span>${esc(meta.name || row.name || `#${augId}`)}</h3>
        <button type="button" class="dialog-close" data-close aria-label="关闭">×</button>
      </div>
      <div class="dialog-body">
        <div class="note-line">综合胜率 <b>${pct(row.win_rate)}</b> · 出场 <b>${formatInt(row.games)}</b> 局 · 覆盖 <b>${row.heroes}</b> 位英雄（各英雄该海克斯的胜场之和 ÷ 出场之和）</div>
        <div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>英雄</th><th>持有该海克斯胜率</th><th>相对英雄</th><th class="num">场次</th></tr></thead>
            <tbody>
              ${top.map((item) => `<tr class="clickable" data-id="${esc(item.heroId)}" tabindex="0">
                <td><div class="hero-cell">${avatar(item.heroId, item.hero.name)}<div>
                  <div class="hero-name">${esc(item.hero.name)}${item.low_sample ? '<span class="tag tag-low">样本少</span>' : ''}</div>
                  <div class="hero-title">${esc(item.hero.title || '')}</div>
                </div></div></td>
                <td>${rateCell(item.win_rate)}</td>
                <td>${diffTag(item.win_rate - (item.hero.win_rate || 0))}</td>
                <td class="num">${formatCount(item.games)}</td>
              </tr>`).join('') || emptyRow(4)}
            </tbody>
          </table>
        </div>
      </div>`;

    dialog.showModal();
    $('[data-close]', dialog).addEventListener('click', () => dialog.close());
    $$('tbody tr.clickable', dialog).forEach((tr) => {
      tr.addEventListener('click', () => {
        dialog.close();
        location.hash = `#/hero/${tr.dataset.id}`;
      });
    });
    dialog.onclick = (event) => {
      if (event.target === dialog) dialog.close();
    };
  }

  async function renderAugments(app, token) {
    app.innerHTML = '<div class="panel"><div class="loading">正在加载海克斯榜…</div></div>';
    const bundle = await loadBandBundle(state.band);
    if (token !== renderToken) return;
    const { champions, heroAugments, notice } = bundle;

    const rowsAll = aggregateAugments(heroAugments).map((row) => {
      const meta = state.augmentMeta[row.id] || {};
      return { ...row, name: meta.name || `#${row.id}`, rarity: meta.rarity || '' };
    });

    app.innerHTML = `<section class="panel">
      ${bandToolbar(`<div class="filters" id="rarityFilters">
          ${[['all', '全部'], ['prismatic', '棱彩'], ['gold', '黄金'], ['silver', '白银']]
            .map(([value, label]) => `<button type="button" data-rarity="${value}" class="${state.augRarity === value ? 'active' : ''}">${label}</button>`).join('')}
        </div>
        <div class="search"><input id="augSearch" type="search" placeholder="搜索海克斯" autocomplete="off" value="${esc(state.augSearch)}"><span class="count" id="augCount"></span></div>`)}
      ${notice ? `<div class="note-line">${esc(notice)}</div>` : ''}
      <div class="note-line">
        综合胜率 = 各英雄持有该海克斯的胜场之和 ÷ 出场之和（加权，非简单平均）；“覆盖英雄”为有该海克斯记录的英雄数。
        <button type="button" class="mini-btn" id="toggleTiny">${state.augHideTiny ? '已隐藏出场 < 100 的海克斯' : '显示全部海克斯'}</button>
      </div>
      <div class="table-wrap">
        <table class="data-table" id="augTable">
          <thead><tr>
            <th class="sortable" data-sort="win_rate">综合胜率<span class="arrow"></span></th>
            <th>强化符文</th>
            <th class="sortable" data-sort="games">出场<span class="arrow"></span></th>
            <th class="sortable hide-sm" data-sort="heroes">覆盖英雄<span class="arrow"></span></th>
          </tr></thead>
          <tbody id="augRows"></tbody>
        </table>
      </div>
    </section>`;

    const paintRows = () => {
      const query = state.augSearch.trim().toLowerCase();
      const minGames = state.augHideTiny ? 100 : 0;
      const rows = rowsAll.filter((row) => {
        if (row.games < minGames) return false;
        if (state.augRarity !== 'all' && row.rarity !== state.augRarity) return false;
        if (query && !String(row.name).toLowerCase().includes(query) && String(row.id) !== query) return false;
        return true;
      });
      const { key, dir } = state.augSort;
      rows.sort((a, b) => ((a[key] ?? -1) - (b[key] ?? -1)) * dir || (b.games - a.games));
      $('#augCount').textContent = `${rows.length} / ${rowsAll.length} 个海克斯`;
      $('#augRows').innerHTML = rows.length
        ? rows.map((row) => `<tr class="clickable" data-id="${esc(row.id)}" tabindex="0">
            <td>${rateCell(row.win_rate)}</td>
            <td><div class="hero-name">${esc(row.name)} ${rarityBadge(row.rarity)}</div></td>
            <td class="num">${formatCount(row.games)}</td>
            <td class="muted hide-sm">${row.heroes}</td>
          </tr>`).join('')
        : emptyRow(4, '没有匹配的海克斯');
      $$('#augTable th.sortable').forEach((th) => {
        const active = th.dataset.sort === state.augSort.key;
        th.classList.toggle('sorted', active);
        const arrow = $('.arrow', th);
        if (arrow) arrow.textContent = active ? (state.augSort.dir > 0 ? '▲' : '▼') : '';
      });
    };

    $$('#augTable th.sortable').forEach((th) => {
      th.addEventListener('click', () => {
        const key = th.dataset.sort;
        if (state.augSort.key === key) state.augSort.dir *= -1;
        else state.augSort = { key, dir: -1 };
        paintRows();
      });
    });

    $$('#rarityFilters button').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.augRarity = btn.dataset.rarity;
        $$('#rarityFilters button').forEach((b) => b.classList.toggle('active', b === btn));
        paintRows();
      });
    });

    const searchInput = $('#augSearch');
    searchInput.addEventListener('input', () => {
      state.augSearch = searchInput.value;
      paintRows();
    });

    $('#toggleTiny').addEventListener('click', (event) => {
      state.augHideTiny = !state.augHideTiny;
      event.target.textContent = state.augHideTiny ? '已隐藏出场 < 100 的海克斯' : '显示全部海克斯';
      paintRows();
    });

    const openRow = (row) => {
      if (!row) return;
      const found = rowsAll.find((item) => item.id === row.dataset.id);
      if (found) openAugmentDialog(found.id, found, champions, heroAugments);
    };
    $('#augRows').addEventListener('click', (event) => openRow(event.target.closest('tr.clickable')));
    $('#augRows').addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        openRow(event.target.closest('tr.clickable'));
      }
    });

    bindBandButtons(app, route);
    paintRows();
  }

  /* ============================== 英雄详情 ============================== */

  async function renderHeroDetail(app, heroId, token) {
    app.innerHTML = '<div class="panel"><div class="loading">正在加载英雄数据…</div></div>';

    const requestedBand = state.band;
    let bandUsed = requestedBand;
    let champions;
    let heroAugments;
    let heroSpells;
    let notice = '';
    try {
      [champions, heroAugments, heroSpells] = await Promise.all([
        file(bandPath('champions', requestedBand)),
        file(bandPath('augments', requestedBand)),
        file(bandPath('spells', requestedBand)),
      ]);
    } catch (err) {
      if (requestedBand === 'all') throw err;
      bandUsed = 'all';
      setBand('all');
      notice = '当前版本没有该分段数据，已切换为全体数据。';
      [champions, heroAugments, heroSpells] = await Promise.all([
        file('heroes.json'), file('hero_augments.json'), file('hero_spells.json'),
      ]);
    }
    if (token !== renderToken) return;

    const hero = champions[heroId];
    if (!hero) {
      app.innerHTML = '<div class="panel empty">没有找到该英雄的数据。<a href="#/heroes">返回英雄榜</a></div>';
      return;
    }
    if (state.lastHeroId !== heroId) {
      state.lastHeroId = heroId;
      state.heroTab = 'augments';
    }

    const winClass = hero.win_rate >= 0.5 ? 'good' : 'bad';
    const tabs = [
      ['augments', '海克斯'],
      ['spells', '召唤师技能'],
      ['core', '三件套'],
      ['items', '装备推荐'],
      ['holdings', '装备持有'],
    ];

    app.innerHTML = `
      <div class="backline">
        <a class="backlink" href="#/heroes">← 返回英雄榜</a>
        <div class="bands" role="tablist" aria-label="分段">
          ${BANDS.map((b) => `<button type="button" data-band="${b.id}" class="${state.band === b.id ? 'active' : ''}">${b.label}</button>`).join('')}
        </div>
      </div>
      ${notice ? `<div class="note-line" style="padding-left:4px">${esc(notice)}</div>` : ''}
      <section class="panel">
        <div class="hero-hero">
          <div class="hero-ident">
            ${avatar(heroId, hero.name, 'lg')}
            <div>
              <h2>${esc(hero.name)}${hero.low_sample ? '<span class="tag tag-low" style="margin-left:8px;vertical-align:middle">样本少</span>' : ''}</h2>
              <div class="subtitle">${esc(hero.title || '')} · 当前分段：${esc(bandLabel(bandUsed))}</div>
            </div>
          </div>
          <div class="hero-stats">
            <div class="stat-card"><div class="label">胜率</div><div class="value ${winClass}">${pct(hero.win_rate)}</div></div>
            <div class="stat-card"><div class="label">选取率</div><div class="value">${pct(hero.pick_rate)}</div></div>
            <div class="stat-card"><div class="label">场次</div><div class="value">${formatCount(hero.games)}</div></div>
            <div class="stat-card"><div class="label">排名</div><div class="value">#${hero.rank ?? '—'}</div></div>
          </div>
        </div>
        <div class="subtabs" role="tablist">
          ${tabs.map(([id, label]) => `<button type="button" data-tab="${id}" class="${state.heroTab === id ? 'active' : ''}">${label}</button>`).join('')}
        </div>
        <div class="subpanel" id="heroTabBody"></div>
      </section>`;

    const body = $('#heroTabBody');

    const paintTab = async () => {
      $$('.subtabs button', app).forEach((btn) => btn.classList.toggle('active', btn.dataset.tab === state.heroTab));
      body.innerHTML = '<div class="loading">加载中…</div>';
      const tab = state.heroTab;

      try {
        if (tab === 'augments') {
          const perHero = heroAugments[heroId] || {};
          const all = Object.entries(perHero).map(([augId, stat]) => ({
            id: augId, ...stat, meta: state.augmentMeta[augId] || {},
          }));
          const visible = all
            .filter((item) => !state.heroAugHideLow || !item.low_sample)
            .sort((a, b) => (b.win_rate - a.win_rate) || (b.games - a.games));
          const hidden = all.length - visible.length;
          body.innerHTML = `
            <div class="note-line" style="border-bottom:0">
              胜率为持有该海克斯时的对局胜率；“相对英雄”= 该海克斯胜率 − 英雄总体胜率（${pct(hero.win_rate)}）。
              <button type="button" class="mini-btn" id="toggleHeroLow">${state.heroAugHideLow ? `已隐藏低样本（少于 ${state.meta?.low_sample_threshold || 3000} 场）` : '显示全部海克斯'}</button>
            </div>
            <div class="table-wrap">
              <table class="data-table">
                <thead><tr><th>强化符文</th><th>胜率</th><th>相对英雄</th><th class="num">场次</th></tr></thead>
                <tbody>
                  ${visible.length ? visible.map((item) => `<tr>
                    <td><div class="hero-name">${esc(item.meta.name || `#${item.id}`)} ${rarityBadge(item.meta.rarity)}${item.low_sample ? '<span class="tag tag-low">样本少</span>' : ''}</div></td>
                    <td>${rateCell(item.win_rate)}</td>
                    <td>${diffTag(item.win_rate - hero.win_rate)}</td>
                    <td class="num" title="${formatInt(item.games)} 场">${formatCount(item.games)}</td>
                  </tr>`).join('') : emptyRow(4, '暂无该英雄的海克斯数据')}
                </tbody>
              </table>
            </div>
            ${hidden > 0 ? `<div class="note-line" style="border-bottom:0">已隐藏 ${hidden} 条低样本记录。</div>` : ''}`;
          const toggle = $('#toggleHeroLow', body);
          if (toggle) {
            toggle.addEventListener('click', () => {
              state.heroAugHideLow = !state.heroAugHideLow;
              paintTab();
            });
          }
          return;
        }

        if (tab === 'spells') {
          const perHero = heroSpells[heroId] || {};
          const rows = Object.entries(perHero).map(([key, stat]) => {
            const [a, b] = key.split('+');
            const names = [SPELL_NAMES[a] || `技能 ${a}`, SPELL_NAMES[b] || `技能 ${b}`];
            return { key, names, ...stat };
          }).sort((a, b) => b.games - a.games).slice(0, 12);
          body.innerHTML = rows.length
            ? `<div class="note-line" style="border-bottom:0">按场次降序，最多显示 12 组；占比 = 该组合场次 ÷ 英雄总场次（${formatCount(hero.games)}）。</div>
               <div class="spell-grid">${rows.map((row) => `<div class="spell-card">
                  <div class="names">${esc(row.names[0])} + ${esc(row.names[1])}</div>
                  <div class="row"><span>胜率</span><b>${pct(row.win_rate)}</b></div>
                  <div class="row"><span>场次</span><b>${formatCount(row.games)}</b></div>
                  <div class="row"><span>占比</span><b>${pct(hero.games ? row.games / hero.games : 0)}</b></div>
                </div>`).join('')}</div>`
            : '<div class="empty">暂无召唤师技能数据</div>';
          return;
        }

        if (tab === 'core') {
          const core = await file('core_builds.json');
          if (token !== renderToken) return;
          const rows = (core[heroId] || []).slice().sort((a, b) => b.games - a.games).slice(0, 12);
          body.innerHTML = `<div class="note-line" style="border-bottom:0">三件套与装备统计仅提供全体数据（上游未按分段拆分）；按场次降序，最多显示 12 套。</div>
            ${rows.length ? `<div class="build-grid">${rows.map((row) => `<div class="build-card">
                <div>${itemChain(row.items || [])}</div>
                <div class="meta"><b>${pct(row.win)}</b>${formatCount(row.games)} 场 · 选用 ${pct(row.pick)}</div>
              </div>`).join('')}</div>` : '<div class="empty">暂无三件套数据</div>'}`;
          return;
        }

        if (tab === 'items') {
          const rec = await file('hero_item_recommendations.json');
          if (token !== renderToken) return;
          const perHero = rec[heroId] || {};
          const all = Object.entries(perHero).map(([itemId, stat]) => ({
            itemId, ...stat, meta: itemMetaOf(itemId) || {},
          }));
          const visible = all
            .filter((item) => !state.heroItemsOnlyComplete || item.meta.category === 'complete_equipment')
            .sort((a, b) => b.games - a.games)
            .slice(0, 24);
          body.innerHTML = `<div class="note-line" style="border-bottom:0">
              装备推荐统计仅提供全体数据；按场次降序，最多显示 24 件。“相对英雄”= 持有该装备胜率 − 英雄总体胜率。
              <button type="button" class="mini-btn" id="toggleItemCat">${state.heroItemsOnlyComplete ? '仅显示成装' : '显示全部装备'}</button>
            </div>
            <div class="table-wrap">
              <table class="data-table">
                <thead><tr><th>装备</th><th>胜率</th><th>相对英雄</th><th class="num">场次</th></tr></thead>
                <tbody>
                  ${visible.length ? visible.map((item) => `<tr>
                    <td>${itemCell(item.itemId)} ${item.meta.category === 'complete_equipment' ? '<span class="tag tag-soft">成装</span>' : ''}${item.low_sample ? '<span class="tag tag-low">样本少</span>' : ''}</td>
                    <td>${rateCell(item.win_rate)}</td>
                    <td>${diffTag(item.win_rate - hero.win_rate)}</td>
                    <td class="num" title="${formatInt(item.games)} 场">${formatCount(item.games)}</td>
                  </tr>`).join('') : emptyRow(4, '暂无装备推荐数据')}
                </tbody>
              </table>
            </div>`;
          const toggle = $('#toggleItemCat', body);
          if (toggle) {
            toggle.addEventListener('click', () => {
              state.heroItemsOnlyComplete = !state.heroItemsOnlyComplete;
              paintTab();
            });
          }
          return;
        }

        if (tab === 'holdings') {
          const holdings = await file('hero_item_holdings.json');
          if (token !== renderToken) return;
          const perHero = holdings[heroId] || {};
          const rows = Object.entries(perHero).map(([itemId, stat]) => ({
            itemId, ...stat, meta: itemMetaOf(itemId) || {},
          })).sort((a, b) => b.games - a.games).slice(0, 24);
          body.innerHTML = `<div class="note-line" style="border-bottom:0">装备持有统计仅提供全体数据：对局中持有过（至少 300 秒）即计入，按场次降序，最多显示 24 件。</div>
            <div class="table-wrap">
              <table class="data-table">
                <thead><tr><th>装备</th><th>持有胜率</th><th class="num">场次</th></tr></thead>
                <tbody>
                  ${rows.length ? rows.map((item) => `<tr>
                    <td>${itemCell(item.itemId)} ${item.low_sample ? '<span class="tag tag-low">样本少</span>' : ''}</td>
                    <td>${rateCell(item.win_rate)}</td>
                    <td class="num" title="${formatInt(item.games)} 场">${formatCount(item.games)}</td>
                  </tr>`).join('') : emptyRow(3, '暂无装备持有数据')}
                </tbody>
              </table>
            </div>`;
          return;
        }
      } catch (err) {
        console.error(err);
        if (token === renderToken) body.innerHTML = `<div class="empty">加载失败：${esc(err.message || err)}</div>`;
      }
    };

    $$('.subtabs button', app).forEach((btn) => {
      btn.addEventListener('click', () => {
        state.heroTab = btn.dataset.tab;
        paintTab();
      });
    });
    bindBandButtons(app, route);
    paintTab();
  }

  /* ============================== 数据说明 ============================== */

  function renderAbout(app, token) {
    if (token !== renderToken) return;
    const meta = state.meta || {};
    const latest = state.latest || {};
    const matches = meta.matches || latest.matches_detail || {};
    const win = meta.window || latest.window || {};
    const status = state.status || {};
    const regions = Array.isArray(meta.regions) ? meta.regions : [];
    const limitations = Array.isArray(meta.limitations) ? meta.limitations : [];
    const notes = Array.isArray(meta.notes) ? meta.notes : [];
    const bands = (meta.bands && meta.bands.bands) || {};
    const bandRows = Object.entries(bands)
      .filter(([, item]) => !item.alias_of)
      .map(([id, item]) => `<li><b>${esc(item.label || id)}</b>：${item.min_score != null ? `≥ ${item.min_score} 分` : item.max_score_exclusive != null ? `< ${item.max_score_exclusive} 分` : '—'}，英雄出场 ${formatCount(item.hero_participations)} 次</li>`);

    app.innerHTML = `<section class="panel about">
      <div>
        <h2>数据说明</h2>
        <p>本站是 AramHex 统计数据的静态镜像：不采集原始对局，不修改数据，只把上游 <code>czgreat/aramhex-data</code> 发布的聚合结果同步下来并展示。</p>
      </div>

      <div class="attribution">
        <p><b>数据来源：</b><a href="https://github.com/czgreat/aramhex/" target="_blank" rel="noopener">AramHex</a>（桌面助手）与 <a href="https://github.com/czgreat/aramhex-data" target="_blank" rel="noopener">aramhex-data</a>（统计数据），许可为 <a href="https://creativecommons.org/licenses/by-nc/4.0/" target="_blank" rel="noopener">CC BY-NC 4.0</a>：需署名、不可商用。本站为非官方镜像，仅作同步与展示，与 Riot Games、腾讯无关。</p>
      </div>

      <div>
        <h3>本版快照</h3>
        <dl class="kv">
          <dt>版本 / 规则</dt><dd>${esc(latest.patch || meta.patch || '—')} · ${esc(latest.mode_label || meta.mode_label || '—')}</dd>
          <dt>数据截至</dt><dd>${esc(formatDateTime(latest.snapshot_at || meta.snapshot_at))}（北京时间）</dd>
          <dt>样本对局时间</dt><dd>${esc(formatDateTime(win.start))} 至 ${esc(formatDateTime(win.end_exclusive))}</dd>
          <dt>有效对局</dt><dd>${formatInt(matches.valid)} 局（采集 ${formatInt(matches.collected)} 局，排除 ${formatInt(matches.excluded)} 局）</dd>
          <dt>大区</dt><dd>${regions.length ? esc(regions.join('、')) + (meta.regions_combined ? '（合并统计）' : '') : '—'}</dd>
          <dt>覆盖</dt><dd>${formatInt(meta.heroes)} 位英雄${meta.low_sample_threshold ? `；少于 ${formatInt(meta.low_sample_threshold)} 场标记“样本少”` : ''}</dd>
          <dt>上游发布</dt><dd>seq ${esc(latest.seq ?? '—')} · ${esc(latest.path || '—')}</dd>
          <dt>本地同步</dt><dd>${status.checkedAt ? `${esc(formatDateTime(status.checkedAt))}（UTC+8）· ${esc(status.message || '')}` : '尚未同步'}</dd>
        </dl>
      </div>

      ${matches.validity_rule ? `<div><h3>计入规则</h3><p>${esc(matches.validity_rule)}</p>${meta.augment_exposure ? `<p><b>海克斯口径：</b>${esc(meta.augment_exposure)}</p>` : ''}</div>` : ''}

      ${bandRows.length ? `<div><h3>分段</h3><ul>${bandRows.join('')}</ul>${meta.bands && meta.bands.note ? `<p>${esc(meta.bands.note)}</p>` : ''}</div>` : ''}

      ${limitations.length ? `<div><h3>上游说明的局限</h3><ul>${limitations.map((text) => `<li>${esc(text)}</li>`).join('')}</ul></div>` : ''}

      ${notes.length ? `<div><h3>本期备注</h3><ul>${notes.map((text) => `<li>${esc(text)}</li>`).join('')}</ul></div>` : ''}

      <div>
        <h3>技术与署名</h3>
        <p>同步脚本只读取上游 <code>latest.json</code>，校验路径、文件大小与 SHA-256 后落盘，任一校验失败即保留旧快照；分段数据文件缺失时页面自动退回全体数据。英雄头像来自 CommunityDragon，装备图标来自上游元数据中的公开 CDN 链接，版权归相应权利人所有。</p>
      </div>
    </section>`;
  }

  /* ============================== boot ============================== */

  async function boot() {
    try {
      state.latest = await load(`${DATA_ROOT}/latest.json`);
      state.status = await load(`${DATA_ROOT}/update-status.json`).catch(() => null);
      const [meta, itemMeta, augmentMeta] = await Promise.all([
        file('meta.json').catch(() => null),
        file('item_metadata.json').catch(() => ({})),
        file('augments.json').catch(() => ({})),
      ]);
      state.meta = meta;
      state.itemMeta = itemMeta || {};
      state.augmentMeta = augmentMeta || {};

      renderStatbar();
      renderFooterSync();
      window.addEventListener('hashchange', route);
      if (!location.hash) location.replace('#/heroes');
      await route();
    } catch (err) {
      console.error(err);
      $('#app').innerHTML = `<div class="panel empty-state">
        <h2>数据尚未同步</h2>
        <p>页面需要 <code>site/data</code> 下的快照文件。先在仓库根目录运行：</p>
        <pre>python scripts/sync_data.py</pre>
        <p>本地预览请用 HTTP 服务：<code>python -m http.server -d site 8000</code>（直接双击 HTML 文件时浏览器会拦截 fetch）。<br>部署到 GitHub Pages 后，Actions 会每 30 分钟自动检查上游更新。</p>
      </div>`;
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
