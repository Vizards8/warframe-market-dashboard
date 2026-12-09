'use strict';
// Relic box: how many of each relic you hold, and which reward each opening gave.
// Stored in settings.relicBox (this browser only). No prices or plat are calculated here.
window.RelicLedger = (() => {
  let relicData = null,
    itemIndex = new Map(),
    relicIndex = new Map(),
    loading = null,
    built = false,
    query = '',
    view = 'new',
    era = '',
    setName = '',
    sets = new Map(),
    relicSets = new Map(),
    limit = 60,
    picking = null;
  const grades = [
    ['intact', '完整'],
    ['exceptional', '优良'],
    ['flawless', '无暇'],
    ['radiant', '光辉']
  ];
  const views = [
    ['new', '新核桃'],
    ['held', '手上有的'],
    ['live', '当前可掉落'],
    ['all', '全部']
  ];
  const eras = [
    ['', '全部时代'],
    ['lith', '古纪'],
    ['meso', '前纪'],
    ['neo', '中纪'],
    ['axi', '后纪']
  ];
  // Local calendar day: the UTC date is still "yesterday" for early-morning play in UTC+8.
  const localDate = () => {
    const d = new Date();
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  };
  const box = () => settings.relicBox || { version: 1, counts: {}, opened: [], grade: 'intact' };
  const normalized = value =>
    String(value ?? '')
      .toLowerCase()
      .replace(/古纪/g, 'lith')
      .replace(/前纪/g, 'meso')
      .replace(/中纪/g, 'neo')
      .replace(/后纪/g, 'axi')
      .replace(/遗物|relic|[\s_-]/g, '');
  const rewardName = drop => itemIndex.get(drop.slug)?.name || drop.name;
  const rarityOf = relic => {
    const base = relic.grades.intact;
    return drop => {
      const chance = base.find(x => x.name === drop.name)?.chance ?? drop.chance;
      return chance < 5 ? 'gold' : chance < 20 ? 'silver' : 'bronze';
    };
  };
  function change(mutate, checkpoint = false) {
    if (checkpoint) window.Desk?.checkpoint();
    const next = structuredClone(box());
    mutate(next);
    settings.relicBox = next;
    queueSave();
  }
  async function ensureData() {
    if (relicData) return;
    loading ||= request('/api/relics')
      .then(async data => {
        relicData = data;
        relicIndex = new Map(data.items.map(x => [x.id, x]));
        // Names and pictures are optional: the list works without the item catalog.
        try {
          itemIndex = new Map((await request('/api/items')).map(x => [x.slug, x]));
        } catch {}
      })
      .finally(() => {
        loading = null;
      });
    await loading;
  }
  // Sets come from reward names, so relics holding a brand new item are covered too.
  function buildSets() {
    sets = new Map();
    relicSets = new Map();
    for (const r of relicData.items) {
      const own = new Set(r.grades.intact.map(d => DeskCore.rewardSet(d.name)).filter(Boolean));
      relicSets.set(r.id, own);
      for (const name of own) {
        const s = sets.get(name) || { name, count: 0, fresh: true };
        s.count++;
        if (!r.since) s.fresh = false;
        sets.set(name, s);
      }
    }
  }
  function setLabel(s) {
    const slug = s.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') + '_set',
      zh = itemIndex.get(slug)?.name?.replace(/\s*(一套|Set)$/, '');
    return `${s.fresh ? '新 · ' : ''}${zh && zh !== s.name ? zh + ' · ' : ''}${s.name} (${s.count})`;
  }
  function fillSets() {
    const list = [...sets.values()].sort(
      (a, b) => Number(b.fresh) - Number(a.fresh) || a.name.localeCompare(b.name)
    );
    $('rl-set').innerHTML =
      '<option value="">全部套装</option>' +
      list
        .map(
          s => `<option value="${esc(s.name)}"${s.name === setName ? ' selected' : ''}>${esc(setLabel(s))}</option>`
        )
        .join('');
  }
  function visible() {
    const counts = box().counts,
      q = normalized(query);
    return relicData.items.filter(r => {
      if (era && !r.id.startsWith(era + '_')) return false;
      if (setName && !relicSets.get(r.id)?.has(setName)) return false;
      if (q)
        return (
          normalized(r.id).includes(q) ||
          normalized(r.zh).includes(q) ||
          r.grades.intact.some(d => normalized(d.name + (itemIndex.get(d.slug)?.name || '')).includes(q))
        );
      if (view === 'new') return !!r.since;
      if (view === 'held') return counts[r.id] > 0;
      if (view === 'live') return !r.vaulted;
      return true;
    });
  }
  function rowHtml(r) {
    const n = box().counts[r.id] || 0,
      rare = [...r.grades.intact].sort((a, b) => a.chance - b.chance)[0];
    return `<article class="relic-advice-card" data-relic="${esc(r.id)}"><div class="relic-advice-title"><div><h4>${esc(r.zh)}${r.since ? ' <span class="pill">新</span>' : ''}</h4><small>${esc(r.name)} · <b class="relic-vault-${r.vaulted ? 'in' : 'out'}">${r.vaulted ? '入库' : '出库'}</b> · 稀有：${esc(rewardName(rare))}</small></div></div><div class="rl-actions"><div class="rl-count"><button type="button" class="plain-button" data-rl-minus aria-label="减少 ${esc(r.name)}"${n ? '' : ' disabled'}>−</button><input type="number" min="0" max="100000" step="1" value="${n}" data-rl-input aria-label="${esc(r.name)} 数量"><button type="button" class="plain-button" data-rl-plus aria-label="增加 ${esc(r.name)}">+</button></div><button type="button" class="plain-button rl-open" data-rl-open${n ? '' : ' disabled'}>开启</button></div></article>`;
  }
  function renderList() {
    const rows = visible(),
      shown = rows.slice(0, limit);
    $('rl-list').innerHTML =
      shown.map(rowHtml).join('') ||
      `<p class="relic-advice-empty">${
        view === 'held' && !query && !era && !setName
          ? '手上还没有核桃，在“新核桃”里点 + 记数量。'
          : '没有匹配的核桃' + (view !== 'all' && !query ? '；把分类改成“全部”再看看。' : '。')
      }</p>`;
    $('rl-count-text').textContent = `${rows.length} 个核桃${query ? ' · 搜索时不限分类' : ''}`;
    $('rl-more').hidden = rows.length <= limit;
  }
  function renderPicker() {
    const panel = $('rl-picker'),
      relic = picking && relicIndex.get(picking);
    panel.hidden = !relic;
    if (!relic) return;
    const grade = box().grade,
      rarity = rarityOf(relic),
      drops = [...relic.grades[grade]]
        .map(d => ({ ...d, chance0: relic.grades.intact.find(x => x.name === d.name)?.chance ?? d.chance }))
        .sort((a, b) => a.chance0 - b.chance0);
    panel.innerHTML = `<div class="rl-picker-head"><h3>开启 ${esc(relic.name)} · 剩 ${box().counts[relic.id] || 0} 个</h3><label>精炼 <select data-rl-grade aria-label="精炼等级">${grades.map(([k, v]) => `<option value="${k}"${k === grade ? ' selected' : ''}>${v}</option>`).join('')}</select></label><button type="button" class="plain-button" data-rl-cancel>取消</button></div><p>选这次掉出的奖励；选完自动减 1 个。</p><div class="relic-drops">${drops
      .map((d, i) => {
        const item = itemIndex.get(d.slug) || { name: d.slug ? d.name : 'Forma 蓝图', kind: d.slug ? '' : 'forma' };
        return `<button type="button" class="drop-row ${rarity(d)}" data-rl-pick="${i}" data-rl-name="${esc(d.name)}"><span class="drop-rarity"></span>${itemImage(item)}<span class="drop-name"><span>${esc(item.name)}</span><small>${esc(d.name)} · ${number(d.chance, 2)}%</small></span></button>`;
      })
      .join('')}</div>`;
    panel.scrollIntoView?.({ block: 'nearest' });
  }
  function renderSummary() {
    const s = DeskCore.relicBoxSummary(box()),
      recent = [...box().opened].reverse().slice(0, 8);
    $('rl-summary').innerHTML = `<div class="relic-advice-head"><h3>已开 ${s.opened} 个 · 手上 ${s.held} 个</h3></div><div class="rl-summary-body">${
      s.opened
        ? `<div class="table-scroll"><table><thead><tr><th>开出的奖励</th><th>次数</th></tr></thead><tbody>${s.rewards.map(r => `<tr><td>${esc(itemIndex.get(r.slug)?.name || r.name)}<br><small>${esc(r.name)}</small></td><td>${r.count}</td></tr>`).join('')}</tbody></table></div><h3>最近开启</h3><ul class="rl-recent">${recent.map(e => `<li>${esc(e.date)} · ${esc(relicIndex.get(e.relic)?.name || e.relic)}（${esc(Object.fromEntries(grades)[e.grade])}）→ ${esc(itemIndex.get(e.slug)?.name || e.name)}</li>`).join('')}</ul><button type="button" class="plain-button" data-rl-undo>撤销上一次开启</button>`
        : '<p class="relic-advice-empty">还没有开启记录。</p>'
    }</div>`;
  }
  function render() {
    if (!built || !relicData || tab !== 'relic-ledger') return;
    renderList();
    renderPicker();
    renderSummary();
  }
  function build() {
    if (built) return;
    built = true;
    $('relic-ledger-section').innerHTML = `<section class="relic-advice"><div class="relic-advice-head"><div><h3>核桃账本</h3><p>用 + / − 记手上的核桃数量；开完一个点“开启”，再选掉出的奖励。这里不算白金，价格去 Warframe Market 看。记录只存在当前浏览器。</p></div></div><div class="relic-advice-controls"><input id="rl-search" type="search" placeholder="搜核桃或奖励，例如 Axi A24、Kullervo" aria-label="搜索核桃或奖励"><select id="rl-era" aria-label="核桃时代">${eras.map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select><select id="rl-set" aria-label="按套装筛选"><option value="">全部套装</option></select><select id="rl-view" aria-label="核桃分类">${views.map(([k, v]) => `<option value="${k}"${k === view ? ' selected' : ''}>${v}</option>`).join('')}</select></div><p id="rl-count-text" class="relic-advice-summary"></p><div id="rl-picker" class="rl-picker" hidden></div><div id="rl-list" class="relic-advice-list"></div><button id="rl-more" type="button" class="plain-button relic-advice-more" hidden>再显示 60 个</button><div id="rl-summary" class="rl-summary"></div><p id="rl-source" class="relic-advice-summary"></p></section>`;
    const panel = $('relic-ledger-section');
    $('rl-search').oninput = e => {
      query = e.target.value.trim();
      limit = 60;
      renderList();
    };
    $('rl-more').onclick = () => {
      limit += 60;
      renderList();
    };
    panel.addEventListener('click', e => {
      const id = e.target.closest('[data-relic]')?.dataset.relic;
      if (id && e.target.closest('[data-rl-plus]')) return setCount(id, (box().counts[id] || 0) + 1);
      if (id && e.target.closest('[data-rl-minus]')) return setCount(id, (box().counts[id] || 0) - 1);
      if (id && e.target.closest('[data-rl-open]')) {
        picking = id;
        return renderPicker();
      }
      if (e.target.closest('[data-rl-cancel]')) {
        picking = null;
        return renderPicker();
      }
      const pick = e.target.closest('[data-rl-pick]');
      if (pick) return open(pick.dataset.rlName);
      if (e.target.closest('[data-rl-undo]')) return undoLast();
    });
    $('rl-era').onchange = e => {
      era = e.target.value;
      limit = 60;
      renderList();
    };
    $('rl-set').onchange = e => {
      setName = e.target.value;
      limit = 60;
      renderList();
    };
    $('rl-view').onchange = e => {
      view = e.target.value;
      limit = 60;
      renderList();
    };
    panel.addEventListener('change', e => {
      if (e.target.matches('[data-rl-grade]')) {
        change(b => {
          b.grade = e.target.value;
        });
        renderPicker();
      }
      if (e.target.matches('[data-rl-input]')) {
        const id = e.target.closest('[data-relic]').dataset.relic,
          n = Number(e.target.value);
        if (!Number.isInteger(n) || n < 0 || n > 100000) {
          notify('数量要在 0 到 100000 之间的整数。');
          e.target.value = box().counts[id] || 0;
          return;
        }
        setCount(id, n);
      }
    });
  }
  function setCount(id, n) {
    n = Math.max(0, Math.min(100000, n));
    change(b => {
      if (n) b.counts[id] = n;
      else delete b.counts[id];
    });
    // Counts changed: the "held" view and the open button depend on them.
    renderList();
    if (picking === id && !n) picking = null;
    renderPicker();
    renderSummary();
  }
  function open(name) {
    const relic = relicIndex.get(picking),
      grade = box().grade,
      drop = relic?.grades[grade].find(d => d.name === name);
    if (!drop || !(box().counts[picking] > 0)) return;
    change(b => {
      b.counts[picking]--;
      if (!b.counts[picking]) delete b.counts[picking];
      b.opened.push({
        id: crypto.randomUUID(),
        date: localDate(),
        relic: picking,
        grade,
        slug: drop.slug ?? null,
        name: drop.name
      });
    }, true);
    notify(`已记录：${relic.name} 开出 ${rewardName(drop)}。`, true);
    picking = null;
    render();
  }
  function undoLast() {
    const last = box().opened.at(-1);
    if (!last) return;
    change(b => {
      b.opened.pop();
      b.counts[last.relic] = (b.counts[last.relic] || 0) + 1;
    }, true);
    notify('已撤销上一次开启，核桃数量已加回。', true);
    render();
  }
  async function activate() {
    if (tab !== 'relic-ledger') return;
    build();
    $('relic-ledger-section').hidden = false;
    if (!relicData) $('rl-count-text').textContent = '正在读取掉落表…';
    try {
      await ensureData();
      buildSets();
      fillSets();
      $('rl-source').textContent =
        `掉落表 ${relicData.as_of} · ${relicData.vaulted_note || '官方掉落表'}`;
      render();
    } catch (error) {
      $('rl-count-text').textContent = '掉落表读取失败，重新点击“核桃账本”重试。';
      notify(error.message);
    }
  }
  function update() {
    // Do not rebuild while the user is typing.
    if (tab !== 'relic-ledger' || document.activeElement?.matches?.('#relic-ledger-section input, #relic-ledger-section select'))
      return;
    render();
  }
  return { activate, update };
})();
