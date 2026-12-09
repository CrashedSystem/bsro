// 브롤픽커 웹 앱 — 데이터는 전부 data/meta.json에서 온다. 하드코딩된 브롤러/승률 없음.
// 엔진은 engine.js(window.BrawlEngine). 추천 점수 계산은 앱이 아니라 엔진이 한다.
(function () {
  'use strict';
  const E = window.BrawlEngine;

  const LS_KEY_MAP = 'brawl_draft_map_v1';
  const LS_KEY_TURN = 'brawl_draft_turn_v1';
  const LS_KEY_BANNER = 'brawl_draft_banner_v1';

  let model = null;

  const state = {
    mode: 'gem',
    mapId: localStorage.getItem(LS_KEY_MAP) || null,
    turn: localStorage.getItem(LS_KEY_TURN) || 'early',
    bans: [], allies: [], enemies: [],
    modalTarget: null,
    roleFilter: '전체',
    search: '',
    banner: localStorage.getItem(LS_KEY_BANNER) || 'auto'
  };

  // ── 로딩 ────────────────────────────────────────────────────────────────
  async function load() {
    setStatus('데이터 불러오는 중…');
    let meta;
    try {
      meta = await fetchMeta();
    } catch (e) {
      setStatus('데이터를 불러오지 못했습니다: ' + e.message, true);
      return;
    }
    model = E.buildModel(meta);

    const initMap = model.mapById[state.mapId] || model.maps[0];
    state.mode = initMap.mode;
    state.mapId = initMap.id;

    document.getElementById('dataVersion').textContent = '데이터 ' + (meta.version || '?');
    setStatus('');
    renderAll();
  }

  // meta.json 우선, 실패하면 APK/오프라인용 폴백(assets). 웹에는 assets가 없으니 그대로 에러.
  async function fetchMeta() {
    const local = localStorage.getItem('bsro_meta_cache');
    const url = 'data/meta.json';
    try {
      const r = await fetch(url, { cache: 'no-cache' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const text = await r.text();
      localStorage.setItem('bsro_meta_cache', text);
      return JSON.parse(text);
    } catch (e) {
      if (local) { setStatus('오프라인 캐시 사용 중'); return JSON.parse(local); }
      throw e;
    }
  }

  function setStatus(msg, isErr) {
    const el = document.getElementById('loadStatus');
    if (!el) return;
    el.textContent = msg || '';
    el.style.display = msg ? 'block' : 'none';
    el.classList.toggle('err', !!isErr);
  }

  // ── 렌더 ────────────────────────────────────────────────────────────────
  function renderAll() {
    renderModes();
    renderMaps();
    renderControls();
    renderSlots();
    renderRecommendations();
  }

  function renderModes() {
    const el = document.getElementById('modeTabs');
    el.innerHTML = model.meta.modes.map(m =>
      `<button class="mode-pill ${m.id === state.mode ? 'active' : ''}" data-mode="${m.id}">${m.name}</button>`
    ).join('');
    el.querySelectorAll('button').forEach(btn => {
      btn.onclick = () => {
        state.mode = btn.dataset.mode;
        const first = model.maps.find(x => x.mode === state.mode);
        if (first) { state.mapId = first.id; localStorage.setItem(LS_KEY_MAP, state.mapId); }
        renderAll();
      };
    });
  }

  function renderMaps() {
    const el = document.getElementById('mapGrid');
    const list = model.maps.filter(m => m.mode === state.mode);
    el.innerHTML = list.map(m => `
      <button class="map-btn ${m.id === state.mapId ? 'active' : ''}" data-id="${m.id}">
        <div class="map-name">${m.ko}</div>
        <div class="map-en">${m.en}</div>
      </button>
    `).join('');
    el.querySelectorAll('button').forEach(btn => {
      btn.onclick = () => {
        state.mapId = btn.dataset.id;
        localStorage.setItem(LS_KEY_MAP, state.mapId);
        renderAll();
      };
    });

    const cur = model.mapById[state.mapId];
    const mm = (model.meta.mapMeta || {})[cur.id] || {};
    const topKo = cur.top.slice(0, 4).map(id => ko(id)).join(' · ');
    const src = mm.src === 'draftlookout' ? 'Draft Lookout 랭크전' : '랭크전';
    const range = mm.winRange ? mm.winRange : '';
    document.getElementById('mapInfoBar').innerHTML = `
      <div><strong>실측 상위 4픽:</strong> ${topKo}</div>
      <div style="color:var(--muted)">${cur.desc}</div>
      <div style="color:var(--muted)">${src} ${range} · 표본 ${mm.sets ? E.fmtSets(mm.sets) : '-'} · 소표본은 50%로 보정</div>
    `;
  }

  function renderControls() {
    document.querySelectorAll('#turnSeg button').forEach(b => {
      b.classList.toggle('active', b.dataset.turn === state.turn);
      b.onclick = () => {
        state.turn = b.dataset.turn;
        localStorage.setItem(LS_KEY_TURN, state.turn);
        renderAll();
      };
    });
  }

  function renderSlots() {
    const banEl = document.getElementById('banSlots');
    document.getElementById('banCount').textContent = `${state.bans.length}/6`;
    let banHtml = state.bans.map((id, i) => `
      <button class="slot-chip filled ban" data-act="rm-ban" data-i="${i}">${chip(id)} <span class="x">✕</span></button>
    `).join('');
    if (state.bans.length < 6) banHtml += `<button class="slot-chip" data-act="add-ban">+ 밴 추가</button>`;
    banEl.innerHTML = banHtml;

    const allyEl = document.getElementById('allySlots');
    document.getElementById('allyCount').textContent = `${state.allies.length}/2`;
    let allyHtml = state.allies.map((id, i) => `
      <button class="slot-chip filled ally" data-act="rm-ally" data-i="${i}">${chip(id)} <span class="x">✕</span></button>
    `).join('');
    if (state.allies.length < 2) allyHtml += `<button class="slot-chip" data-act="add-ally">+ 아군 픽</button>`;
    allyEl.innerHTML = allyHtml;

    const enemyEl = document.getElementById('enemySlots');
    document.getElementById('enemyCount').textContent = `${state.enemies.length}/3`;
    let enemyHtml = state.enemies.map((id, i) => `
      <button class="slot-chip filled enemy" data-act="rm-enemy" data-i="${i}">${chip(id)} <span class="x">✕</span></button>
    `).join('');
    if (state.enemies.length < 3) enemyHtml += `<button class="slot-chip" data-act="add-enemy">+ 상대 픽</button>`;
    enemyEl.innerHTML = enemyHtml;

    // 이 맵 밴 추천
    const qbans = E.recommendBans(model, state.mapId, 6).filter(id => !state.bans.includes(id));
    document.getElementById('quickBans').innerHTML = qbans.length
      ? qbans.map(id => `<button class="quick-tag" data-qban="${id}">+ ${ko(id)}</button>`).join('')
      : `<span style="color:var(--muted);font-size:12px">밴 추천을 모두 넣었습니다</span>`;

    document.querySelectorAll('[data-act="rm-ban"]').forEach(b => b.onclick = () => { state.bans.splice(+b.dataset.i, 1); renderAll(); });
    document.querySelectorAll('[data-act="rm-ally"]').forEach(b => b.onclick = () => { state.allies.splice(+b.dataset.i, 1); renderAll(); });
    document.querySelectorAll('[data-act="rm-enemy"]').forEach(b => b.onclick = () => { state.enemies.splice(+b.dataset.i, 1); renderAll(); });
    document.querySelectorAll('[data-act="add-ban"]').forEach(b => b.onclick = () => openModal('ban'));
    document.querySelectorAll('[data-act="add-ally"]').forEach(b => b.onclick = () => openModal('ally'));
    document.querySelectorAll('[data-act="add-enemy"]').forEach(b => b.onclick = () => openModal('enemy'));
    document.querySelectorAll('[data-qban]').forEach(b => b.onclick = () => {
      if (state.bans.length < 6) { state.bans.push(b.dataset.qban); renderAll(); }
    });
  }

  function renderRecommendations() {
    const cur = model.mapById[state.mapId];
    const used = new Set([...state.bans, ...state.allies, ...state.enemies]);
    const candidates = E.recommend(model, {
      mapId: cur.id, turn: state.turn, bans: state.bans, allies: state.allies, enemies: state.enemies
    }, 3);

    const ctx = [cur.ko];
    if (state.enemies.length) ctx.push(`상대 ${state.enemies.length}명 반영`);
    if (state.allies.length) ctx.push(`아군 ${state.allies.length}명 시너지`);
    ctx.push(state.turn === 'early' ? '선픽 기준' : '후픽 카운터 기준');
    document.getElementById('recContext').textContent = ctx.join(' · ');

    document.getElementById('recList').innerHTML = candidates.map((item, idx) => {
      const b = model.byId[item.id];
      const reasonTags = item.reasons.slice(0, 3).map(r => `<span class="reason-pill">✓ ${r}</span>`).join('');
      const warnTags = item.warns.slice(0, 1).map(w => `<span class="reason-pill warn">! ${w}</span>`).join('');
      const build = b.build || ['추천 스타파워', '추천 가젯'];
      return `
        <div class="rec-card ${idx === 0 ? 'top1' : ''}">
          <div class="rec-top">
            <div class="rec-name-wrap">
              ${portrait(b, 40)}
              <div class="rec-rank">${idx + 1}</div>
              <div class="rec-name">${b.ko}</div>
              <span class="rec-role">${b.role} · ${b.tier}</span>
            </div>
            <div class="rec-score">추천도 ${item.fitPct}%</div>
          </div>
          <div class="rec-reasons">
            ${reasonTags || `<span class="reason-pill">전역 승률 ${b.wr}%</span>`}
            ${warnTags}
          </div>
          <div class="build-row">
            <span class="build-pill"><b>스타파워</b> ${build[0]}</span>
            <span class="build-pill"><b>가젯</b> ${build[1]}</span>
          </div>
          <div class="playstyle-box">
            <div class="ps-title">플레이스타일 제안 (만렙 기준 · 기어 자유)</div>
            <div>${item.tactic || b.style || ''}</div>
          </div>
        </div>`;
    }).join('');

    const trioNames = cur.trio.map(id => ko(id)).join(' · ');
    document.getElementById('trioBox').innerHTML = `
      <strong>🏆 ${cur.ko} 실측 승률 상위 3인 조합:</strong> ${trioNames}
      <div style="color:var(--muted);margin-top:2px;">이 맵 랭크전 승률 상위 픽을 역할이 겹치지 않게 묶은 조합이에요. 밴이 안 열렸다면 위 1·2순위 픽으로 역할을 대체하세요.</div>
    `;
  }

  // ── 모달 ────────────────────────────────────────────────────────────────
  function openModal(targetType) {
    state.modalTarget = targetType;
    state.search = '';
    state.roleFilter = '전체';
    document.getElementById('searchInput').value = '';
    const titles = { ban: '🚫 밴 브롤러 선택', ally: '🟦 아군 픽 선택', enemy: '🟥 상대 픽 선택' };
    document.getElementById('modalTitle').textContent = titles[targetType];
    renderModalContent();
    document.getElementById('modalBackdrop').classList.add('open');
    setTimeout(() => document.getElementById('searchInput').focus(), 60);
  }

  function closeModal() {
    document.getElementById('modalBackdrop').classList.remove('open');
  }

  function renderModalContent() {
    const rf = document.getElementById('roleFilters');
    rf.innerHTML = model.meta.roles.map(r =>
      `<button class="role-chip ${r === state.roleFilter ? 'active' : ''}" data-role="${r}">${r}</button>`
    ).join('');
    rf.querySelectorAll('button').forEach(btn => {
      btn.onclick = () => { state.roleFilter = btn.dataset.role; renderModalContent(); };
    });

    const used = new Set([...state.bans, ...state.allies, ...state.enemies]);
    const q = state.search.trim().toLowerCase();
    const cur = model.mapById[state.mapId];

    const list = model.brawlers.filter(b => {
      if (state.roleFilter !== '전체' && b.role !== state.roleFilter) return false;
      if (q && !b.ko.toLowerCase().includes(q) && !b.name.toLowerCase().includes(q) && !b.id.toLowerCase().includes(q)) return false;
      return true;
    }).sort((a, b) => {
      const as = E.mapWrOf(model, a.id, cur.id), bs = E.mapWrOf(model, b.id, cur.id);
      return (bs ? bs.sm : b.wr) - (as ? as.sm : a.wr);
    });

    document.getElementById('brawlerGrid').innerHTML = list.map(b => {
      const isUsed = used.has(b.id);
      const st = E.mapWrOf(model, b.id, cur.id);
      const isMapTop = cur.top.includes(b.id);
      return `
        <button class="b-item ${isUsed ? 'disabled' : ''}" data-id="${b.id}">
          ${portrait(b, 34)}
          <div class="b-name">${b.ko}</div>
          <div class="b-meta ${isMapTop ? 'tier-s' : ''}">${isMapTop ? '★맵추천 ' + st.sm.toFixed(1) + '%' : b.role + ' · ' + b.tier}</div>
        </button>`;
    }).join('');

    document.getElementById('brawlerGrid').querySelectorAll('button').forEach(btn => {
      btn.onclick = () => {
        const id = btn.dataset.id;
        if (state.modalTarget === 'ban' && state.bans.length < 6) state.bans.push(id);
        if (state.modalTarget === 'ally' && state.allies.length < 2) state.allies.push(id);
        if (state.modalTarget === 'enemy' && state.enemies.length < 3) state.enemies.push(id);
        closeModal();
        renderAll();
      };
    });
  }

  // ── 헬퍼 ────────────────────────────────────────────────────────────────
  function ko(id) { const b = model.byId[id]; return b ? b.ko : id; }

  // 초상화는 bsro/assets/portraits/{id}.png 를 그대로 쓴다. 앱도 같은 파일을 쓴다.
  // 저장소에 커밋한 assets/portraits 를 우선 쓰고, 없으면 공식 CDN 으로 폴백한다.
  // (초상화를 저장소에서 빼고 CDN 만 쓰고 싶으면 여기 첫 src 를 지우면 된다.)
  const CDN = 'https://draftlookout.com/assets/brawlers';
  function portrait(b, size) {
    if (!b.officialId) return '';
    const local = `assets/portraits/${b.officialId}.png`;
    return `<img class="pt" src="${local}" width="${size}" height="${size}" alt="" loading="lazy"
      data-cdn="${CDN}/${b.officialId}.png"
      onerror="if(!this.dataset.fb){this.dataset.fb=1;this.src=this.dataset.cdn;}else{this.style.visibility='hidden'}">`;
  }
  function chip(id) {
    const b = model.byId[id];
    return b ? `${portrait(b, 22)}${b.ko}` : id;
  }

  // ── 이벤트 ──────────────────────────────────────────────────────────────
  document.getElementById('searchInput').oninput = (e) => { state.search = e.target.value; renderModalContent(); };
  document.getElementById('btnCloseModal').onclick = closeModal;
  document.getElementById('modalBackdrop').onclick = (e) => { if (e.target.id === 'modalBackdrop') closeModal(); };
  document.getElementById('btnReset').onclick = () => { state.bans = []; state.allies = []; state.enemies = []; renderAll(); };

  load();
})();
