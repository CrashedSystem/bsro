// bsro 웹 앱 — 데이터는 전부 data/meta.json 에서 오고, 추천 점수는 engine.js 가 계산한다.
// 공개 웹이므로 계정 프리셋이 없다: 방문자가 자기 태그를 넣으면 bsro-api 에서 11레벨 풀만
// 받아 localStorage 에 저장하고, 태그를 넣기 전에는 109종 전체 기준으로 추천한다.
(function () {
  'use strict';
  const E = window.BrawlEngine;

  const LS = {
    map: 'bsro_map_v2',
    phase: 'bsro_phase_v2',
    poolMode: 'bsro_poolmode_v2',
    pool: 'bsro_pool_v2',
    owned: 'bsro_owned_v2',
    tag: 'bsro_tag_v2',
    apiBase: 'bsro_api_v2',
    compact: 'bsro_compact_v2',
    metaCache: 'bsro_meta_cache'
  };

  const POOL_MIN_POWER = 11;
  const COMPACT_MAX_W = 380;   // 안드로이드 플로팅(팝업) 창 실측 최대 폭

  let model = null;

  // API 기본 주소: 같은 서버에서 서빙되면(파이·사설 IP) 상대 경로, 바깥(GitHub Pages)이면 공개 주소.
  function defaultApiBase() {
    const h = (location.hostname || '').toLowerCase();
    const sameOriginHosts = ['indev.asuscomm.com', 'crashedsystem.me', 'www.crashedsystem.me', 'bsro.crashedsystem.me'];
    const isPrivate = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h);
    return (sameOriginHosts.indexOf(h) !== -1 || isPrivate) ? '/bsro-api' : 'https://indev.asuscomm.com/bsro-api';
  }

  const state = {
    mode: 'gem',
    mapId: localStorage.getItem(LS.map) || null,
    phase: localStorage.getItem(LS.phase) || 'early',
    poolMode: localStorage.getItem(LS.poolMode) === 'mine' ? 'mine' : 'all',
    pool: loadPool(),
    owned: loadOwned(),
    tag: localStorage.getItem(LS.tag) || '',
    apiBase: localStorage.getItem(LS.apiBase) || '',
    tagStatus: '',
    tagStatusKind: '',
    bans: [], allies: [], enemies: [],
    modalTarget: null,
    roleFilter: '전체',
    search: '',
    // null = 화면 폭을 따름(≤420px 이면 자동 초컴팩트), true/false = 사용자가 직접 켜고 끔
    compact: lsCompact(),
    step: 1,
    // 내 픽 번호(1~6). 실제 경쟁전 스네이크 드래프트 순서에서 내 슬롯. null = 수동
    slot: null
  };

  function lsCompact() {
    const v = localStorage.getItem(LS.compact);
    return v === '1' ? true : v === '0' ? false : null;
  }

  // ?compact=1 — 플로팅(초컴팩트) 레이아웃을 강제로 켠다. dev/float-preview.html 이 크기별로 보여 줄 때 쓴다.
  try {
    const q = new URLSearchParams(location.search);
    if (q.get('compact') === '1') state.compact = true;
    if (q.get('compact') === '0') state.compact = false;
    // ?step=2|3 — 플로팅 미리보기(dev/float-preview.html)와 점검용으로 단계를 바로 연다.
    const st = parseInt(q.get('step'), 10);
    if (st >= 1 && st <= 3) state.step = st;
  } catch (e) {}

  function loadPool() {
    try {
      const raw = JSON.parse(localStorage.getItem(LS.pool) || '[]');
      return Array.isArray(raw) ? raw.filter(x => typeof x === 'string') : [];
    } catch (e) { return []; }
  }
  function loadOwned() {
    try {
      const raw = JSON.parse(localStorage.getItem(LS.owned) || '{}');
      return (raw && typeof raw === 'object') ? raw : {};
    } catch (e) { return {}; }
  }
  function savePool() {
    localStorage.setItem(LS.pool, JSON.stringify(state.pool));
    localStorage.setItem(LS.owned, JSON.stringify(state.owned));
  }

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
    state.pool = state.pool.filter(id => model.byId[id]);

    document.getElementById('dataVersion').textContent = '데이터 ' + (meta.version || '?');
    setStatus('');
    renderAll();
  }

  // meta.json 우선, 실패하면 localStorage 캐시(오프라인·서비스워커 밖)로 폴백.
  async function fetchMeta() {
    const local = localStorage.getItem(LS.metaCache);
    try {
      const r = await fetch('./data/meta.json', { cache: 'no-cache' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const text = await r.text();
      localStorage.setItem(LS.metaCache, text);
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
    renderPool();
    renderModes();
    renderMaps();
    renderControls();
    renderDraftSlot();
    renderSlots();
    renderRecommendations();
    renderSteps();
  }

  function renderPool() {
    const n = state.pool.length;
    const mine = state.poolMode === 'mine';
    const badge = document.getElementById('poolBadge');
    badge.textContent = mine ? `11렙 ${n}종` : `전체 ${model.brawlers.length}종`;
    badge.classList.toggle('all', !mine);
    document.getElementById('poolCount').textContent = String(n);

    document.querySelectorAll('#poolSeg button').forEach(b => {
      b.classList.toggle('active', b.dataset.pool === state.poolMode);
      b.onclick = () => {
        state.poolMode = b.dataset.pool;
        localStorage.setItem(LS.poolMode, state.poolMode);
        renderAll();
      };
    });

    const cut = model.brawlers.length - n;
    let line;
    if (mine) {
      line = `<span>내 11렙 <b>${n}종</b>만 추천</span>` +
        (cut > 0 ? `<span class="cut">${cut}종 제외</span>` : '') +
        (state.tag ? `<span>#${esc(state.tag)}</span>` : '') +
        (countOwned() ? `<span>스타파워 ${ownedSum(0)} · 가젯 ${ownedSum(1)}</span>` : '');
    } else {
      line = `<span>전체 만렙 기준 — <b>${model.brawlers.length}종</b> 전부 후보</span>` +
        (n > 0 ? `<span>내 11렙 ${n}종은 저장돼 있음</span>` : `<span>태그를 넣으면 내 11렙만 남깁니다</span>`);
    }
    document.getElementById('poolLine').innerHTML = line;

    $('apiBaseInput').value = state.apiBase;
    if (document.activeElement !== $('tagInput')) $('tagInput').value = state.tag;
    const st = $('poolStatus');
    st.className = 'pool-status ' + (state.tagStatusKind || '');
    st.textContent = state.tagStatus ||
      `태그를 넣으면 ${defaultApiBase()}/v1/players/%23TAG 에서 내 브롤러를 받아 파워 11만 남깁니다. ` +
      `API 가 막혀도 아래 목록에서 직접 체크하면 그대로 동작합니다.`;

    // 11렙 편집 그리드: 내 풀 → 맵 승률 순
    const cur = model.mapById[state.mapId];
    const inPool = new Set(state.pool);
    const list = model.brawlers.slice().sort((a, b) => {
      const ao = inPool.has(a.id) ? 0 : 1, bo = inPool.has(b.id) ? 0 : 1;
      if (ao !== bo) return ao - bo;
      const as = E.mapWrOf(model, a.id, cur.id), bs = E.mapWrOf(model, b.id, cur.id);
      return (bs ? bs.sm : b.wr) - (as ? as.sm : a.wr);
    });
    $('poolGrid').innerHTML = list.map(b =>
      `<button class="pool-chip ${inPool.has(b.id) ? 'on' : ''}" data-pool-id="${esc(b.id)}">${esc(b.ko)}</button>`
    ).join('');
    $('poolGrid').querySelectorAll('[data-pool-id]').forEach(btn => {
      btn.onclick = () => togglePool(btn.dataset.poolId);
    });
  }

  function countOwned() { return Object.keys(state.owned).length; }
  function ownedSum(idx) {
    let have = 0, max = 0;
    Object.keys(state.owned).forEach(id => {
      const o = state.owned[id];
      if (!Array.isArray(o)) return;
      have += +o[idx] || 0; max += 2;
    });
    return max ? `${have}/${max}` : '';
  }

  function togglePool(id) {
    const i = state.pool.indexOf(id);
    if (i === -1) state.pool.push(id); else state.pool.splice(i, 1);
    state.poolMode = 'mine';
    localStorage.setItem(LS.poolMode, state.poolMode);
    savePool();
    renderAll();
  }

  function renderModes() {
    const el = $('modeTabs');
    el.innerHTML = model.meta.modes.map(m =>
      `<button class="mode-pill ${m.id === state.mode ? 'active' : ''}" data-mode="${esc(m.id)}">${esc(m.name)}</button>`
    ).join('');
    el.querySelectorAll('button').forEach(btn => {
      btn.onclick = () => {
        state.mode = btn.dataset.mode;
        const first = model.maps.find(x => x.mode === state.mode);
        if (first) { state.mapId = first.id; localStorage.setItem(LS.map, state.mapId); }
        renderAll();
      };
    });
  }

  function renderMaps() {
    const el = $('mapGrid');
    const list = model.maps.filter(m => m.mode === state.mode);
    el.innerHTML = list.map(m => `
      <button class="map-btn ${m.id === state.mapId ? 'active' : ''}" data-id="${esc(m.id)}">
        <div class="map-name">${esc(m.ko)}</div>
        <div class="map-en">${esc(m.en)}</div>
      </button>
    `).join('');
    el.querySelectorAll('button').forEach(btn => {
      btn.onclick = () => {
        state.mapId = btn.dataset.id;
        localStorage.setItem(LS.map, state.mapId);
        renderAll();
      };
    });
    // 선택된 맵이 화면 밖(가로 스크롤)에 있으면 보이게
    const act = el.querySelector('.map-btn.active');
    try { if (act && act.scrollIntoView) act.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (e) {}

    const cur = model.mapById[state.mapId];
    const mm = (model.meta.mapMeta || {})[cur.id] || {};
    const topKo = cur.top.slice(0, 4).map(id => ko(id)).join(' · ');
    const terr = E.terrainInfo(model, cur.id);
    const src = mm.src === 'draftlookout' ? 'Draft Lookout 랭크전' : '랭크전';
    $('mapInfoBar').innerHTML = `
      <div class="mi-top"><strong>실측 상위 4픽:</strong> ${esc(topKo)}</div>
      ${terr.tags.length ? `<div class="mi-terrain"><strong>지형:</strong> ${esc(terr.text)} <span class="mi-why">— ${esc(terr.why)}</span></div>` : ''}
      <div class="map-desc" style="color:var(--muted)">${esc(cur.desc)}</div>
      <div class="mi-src" style="color:var(--muted)">${esc(src)} ${esc(mm.winRange || '')}</div>
      <div class="mi-sample" style="color:var(--muted)">표본 ${mm.sets ? E.fmtSets(mm.sets) : '-'} · 소표본 50% 보정</div>
    `;
  }

  function renderControls() {
    document.querySelectorAll('#phaseSeg button').forEach(b => {
      b.classList.toggle('active', b.dataset.phase === state.phase);
      b.onclick = () => {
        // 선픽/일반/막픽을 직접 고르면 픽 번호 연동은 해제(수동 모드)
        state.slot = null;
        state.phase = b.dataset.phase;
        localStorage.setItem(LS.phase, state.phase);
        renderAll();
      };
    });
  }

  // ── 실제 경쟁전 스네이크 드래프트(1-2-2-1) ───────────────────────────────
  // 전체 6픽: A1 B1 B2 A2 A3 B3. 내 번호를 고르면 그 전까지 아군·상대가 몇 명 뽑혔는지와
  // 내 픽의 순서(선픽/일반/막픽)가 정해진다. 마지막 1(6번)은 후공팀 3번째.
  const DRAFT = {
    1: { team: '선공팀', nth: 1, allies: 0, enemies: 0, phase: 'early' },
    2: { team: '후공팀', nth: 1, allies: 0, enemies: 1, phase: 'early' },
    3: { team: '후공팀', nth: 2, allies: 1, enemies: 1, phase: 'mid' },
    4: { team: '선공팀', nth: 2, allies: 1, enemies: 2, phase: 'mid' },
    5: { team: '선공팀', nth: 3, allies: 2, enemies: 2, phase: 'late' },
    6: { team: '후공팀', nth: 3, allies: 2, enemies: 3, phase: 'late' }
  };

  function renderDraftSlot() {
    const seg = $('slotSeg');
    if (!seg) return;
    seg.querySelectorAll('button').forEach(b => {
      const n = +b.dataset.slot;
      b.classList.toggle('active', state.slot === n);
      b.onclick = () => {
        state.slot = (state.slot === n) ? null : n;
        if (state.slot) {
          state.phase = DRAFT[n].phase;
          localStorage.setItem(LS.phase, state.phase);
        }
        renderAll();
      };
    });
    const hint = $('slotHint');
    if (!hint) return;
    if (!state.slot) {
      hint.innerHTML = '내 픽 번호를 고르면 그 시점의 아군·상대 인원과 선픽/중반/막픽 가중치가 자동으로 맞춰집니다.';
      return;
    }
    const d = DRAFT[state.slot];
    const off = state.allies.length !== d.allies || state.enemies.length !== d.enemies;
    hint.innerHTML = `<b>${state.slot}번 픽</b> — ${d.team} ${d.nth}번째 · 아군 ${d.allies}·상대 ${d.enemies} 보고 뽑기 · ` +
      `${PHASE_LABEL[d.phase]}` +
      (off ? ` <span class="warn">(지금 입력: 아군 ${state.allies.length}·상대 ${state.enemies.length})</span>` : '');
  }

  function renderSlots() {
    const banEl = $('banSlots');
    $('banCount').textContent = `${state.bans.length}/6`;
    let banHtml = state.bans.map((id, i) =>
      `<button class="slot-chip filled ban" data-act="rm-ban" data-i="${i}">${chip(id)} <span class="x">✕</span></button>`
    ).join('');
    if (state.bans.length < 6) banHtml += `<button class="slot-chip" data-act="add-ban">+ 밴</button>`;
    banEl.innerHTML = banHtml;

    // 맵별 밴 TOP 3 — 잘 나오면서(픽률) 잘 이기는(승률) 픽. 원탭으로 밴 슬롯에 넣는다.
    const used = new Set([...state.bans, ...state.allies, ...state.enemies]);
    const box = $('banBox');
    if (state.bans.length >= 6) {
      box.innerHTML = '';
    } else {
      const cands = E.banCandidates(model, state.mapId, 24).filter(r => !used.has(r.id)).slice(0, 3);
      box.innerHTML = (cands.length ? `
        <div class="ban-head">${state.bans.length === 0 ? '드래프트 전 — 자르면 이득인 밴 TOP 3' : '남은 밴 추천'}
          <span>승률×픽률 실측</span></div>` : '') +
        cands.map((r, i) => `
          <div class="ban-row">
            <span class="bi">${i + 1}</span>
            <span class="bn">${esc(ko(r.id))}</span>
            <span class="bm">승률 ${r.wr.toFixed(1)}% · 픽률 ${r.share.toFixed(1)}%</span>
            <button data-qban="${esc(r.id)}">밴</button>
          </div>`).join('');
    }

    const allyEl = $('allySlots');
    $('allyCount').textContent = `${state.allies.length}/2`;    let allyHtml = state.allies.map((id, i) =>
      `<button class="slot-chip filled ally" data-act="rm-ally" data-i="${i}">${chip(id)} <span class="x">✕</span></button>`
    ).join('');
    if (state.allies.length < 2) allyHtml += `<button class="slot-chip" data-act="add-ally">+ 아군</button>`;
    allyEl.innerHTML = allyHtml;

    const enemyEl = $('enemySlots');
    $('enemyCount').textContent = `${state.enemies.length}/3`;
    let enemyHtml = state.enemies.map((id, i) =>
      `<button class="slot-chip filled enemy" data-act="rm-enemy" data-i="${i}">${chip(id)} <span class="x">✕</span></button>`
    ).join('');
    if (state.enemies.length < 3) enemyHtml += `<button class="slot-chip" data-act="add-enemy">+ 상대</button>`;
    enemyEl.innerHTML = enemyHtml;

    document.querySelectorAll('[data-act="rm-ban"]').forEach(b => b.onclick = () => { state.bans.splice(+b.dataset.i, 1); renderAll(); });
    document.querySelectorAll('[data-act="rm-ally"]').forEach(b => b.onclick = () => { state.allies.splice(+b.dataset.i, 1); renderAll(); });
    document.querySelectorAll('[data-act="rm-enemy"]').forEach(b => b.onclick = () => { state.enemies.splice(+b.dataset.i, 1); renderAll(); });
    document.querySelectorAll('[data-act="add-ban"]').forEach(b => b.onclick = () => openModal('ban'));
    document.querySelectorAll('[data-act="add-ally"]').forEach(b => b.onclick = () => openModal('ally'));
    document.querySelectorAll('[data-act="add-enemy"]').forEach(b => b.onclick = () => openModal('enemy'));
    document.querySelectorAll('[data-qban]').forEach(b => b.onclick = () => {
      if (state.bans.length < 6 && state.bans.indexOf(b.dataset.qban) === -1) { state.bans.push(b.dataset.qban); renderAll(); }
    });

    // 스네이크 드래프트: 고른 내 번호에 기대되는 아군·상대 인원을 슬롯 라벨에 보여 준다.
    const d = state.slot ? DRAFT[state.slot] : null;
    const ax = $('allyExpect'), ex = $('enemyExpect');
    if (ax) ax.textContent = d ? `기대 ${d.allies}` : '';
    if (ex) ex.textContent = d ? `기대 ${d.enemies}` : '';

    // 메이저 메타 원탭 그리드 — 검색 없이 초상화 한 번으로 밴/픽 슬롯에 꿍는다.
    renderMajor('ban', 'banMajor', 6);
    renderMajor('ally', 'allyMajor', 2);
    renderMajor('enemy', 'enemyMajor', 3);
  }

  // 맵의 픽률×승률 상위 18종을 초상화 그리드로. used 는 디밍, 슬롯이 차면 탭 무시.
  function renderMajor(kind, elId, limit) {
    const el = $(elId);
    if (!el || !model) return;
    const cur = model.mapById[state.mapId];
    const rows = E.majorMeta(model, cur.id, 18);
    const used = new Set([...state.bans, ...state.allies, ...state.enemies]);
    const slots = kind === 'ban' ? state.bans : kind === 'ally' ? state.allies : state.enemies;
    const full = slots.length >= limit;
    const head = kind === 'ban' ? '초상화 원탭 밴' : '초상화 원탭 픽';
    el.innerHTML =
      `<div class="major-head">⚡ 메이저 메타 18 <span>${head} · 픽률×승률${full ? ' · 슬롯 가득 참' : ''}</span></div>` +
      `<div class="major-grid">` + rows.map(r => {
        const b = model.byId[r.id];
        const isUsed = used.has(r.id);
        return `<button type="button" class="mj ${isUsed ? 'used' : ''}" data-mj="${esc(r.id)}" data-mj-kind="${esc(kind)}"` +
          `${isUsed ? ' disabled aria-disabled="true"' : ''}` +
          ` title="${esc(b.ko)} · 맵 승률 ${r.wr.toFixed(1)}% · 픽률 ${r.share.toFixed(1)}%">` +
          `${portrait(b, 30)}<span class="mj-n">${esc(b.ko)}</span><span class="mj-w">${r.wr.toFixed(0)}%</span></button>`;
      }).join('') + `</div>`;
    el.querySelectorAll('[data-mj]').forEach(btn => {
      btn.onclick = () => addMajor(kind, limit, btn.dataset.mj);
    });
  }

  function addMajor(kind, limit, id) {
    const slots = kind === 'ban' ? state.bans : kind === 'ally' ? state.allies : state.enemies;
    if (!slots || slots.length >= limit || slots.indexOf(id) !== -1) return;
    slots.push(id);
    renderAll();
    // 밴 6개를 다 채우면 플로팅에서는 다음 단계(아군/상대)로 넘겨 준다.
    if (kind === 'ban' && state.bans.length >= limit && isCompact() && state.step === 1) goStep(2);
  }

  const PHASE_LABEL = { early: '선픽 1~2픽 기준', mid: '일반 3~4픽 기준', late: '막픽 5~6픽 기준' };

  function renderRecommendations() {
    const cur = model.mapById[state.mapId];
    const mine = state.poolMode === 'mine';
    const poolIds = mine ? state.pool.slice() : undefined;
    const candidates = E.recommend(model, {
      mapId: cur.id,
      turn: state.phase === 'late' ? 'late' : 'early',
      bans: state.bans, allies: state.allies, enemies: state.enemies
    }, 3, { phase: state.phase, poolIds });

    const ctx = [cur.ko];
    if (state.enemies.length) ctx.push(`상대 ${state.enemies.length}명 반영`);
    if (state.allies.length) ctx.push(`아군 ${state.allies.length}명 시너지`);
    ctx.push(mine ? `내 11렙 ${state.pool.length}종` : '전체 109종');
    ctx.push(PHASE_LABEL[state.phase] || PHASE_LABEL.early);
    if (state.slot) ctx.push(`내 ${state.slot}번 픽`);
    $('recContext').textContent = ctx.join(' · ');

    // 실측 팩트 한 줄
    const best = candidates[0];
    const fact = $('factLine');
    if (!best) {
      fact.innerHTML = mine && state.pool.length === 0
        ? `<div>내 11렙 풀이 비어 있습니다. 위 <b>태그</b>로 불러오거나 <b>풀 편집</b>에서 체크하세요.</div>`
        : `<div>이 맵·상황에 남은 픽이 없습니다. 밴/픽을 지우거나 <b>전체 109종</b>으로 바꿔 보세요.</div>`;
    } else {
      const st = best.stat;
      const wrTxt = st ? `이 맵 ${st.sm.toFixed(1)}%(${E.fmtSets(st.sets)})` : `전역 ${(model.byId[best.id] || {}).wr}%`;
      const cut = model.brawlers.length - state.pool.length;
      const bestWr = st ? (st.raw != null ? st.raw : st.sm) : (model.byId[best.id] || {}).wr;
      const head = mine
        ? `11레벨 <b>${state.pool.length}종</b> 중 최적 픽: <b>${esc(ko(best.id))}</b>` + (cut > 0 ? ` — 풀 밖 ${cut}종은 후보에서 뺐다` : '')
        : `전체 <b>${model.brawlers.length}종</b> 기준 최적 픽: <b>${esc(ko(best.id))}</b>`;
      const sub = `${wrTxt} · 상대 ${state.enemies.length}명 · 아군 ${state.allies.length}명 반영. ` +
        (bestWr < 50
          ? (mine ? '⚠ 맵 실측 50% 미만 — 네 11렙 풀에서 가장 덜 나쁜 픽이다. 풀을 늘리면 더 나은 픽이 나온다.'
                  : '⚠ 맵 실측 50% 미만 — 이 맵에서 이 픽은 데이터가 밀지 않는다.')
          : (mine ? '상황이 빡세도 네 11렙 풀에선 이게 최선이다.'
                  : '유튜버 티어표는 누가 밴되고 누가 먼저 뽑히는지 모른다. 이건 맵 실측이다.'));
      fact.innerHTML = `<div>${head}</div><div class="fact-sub">${esc(sub)}</div>`;
    }

    $('recList').innerHTML = candidates.map((item, idx) => {
      const b = model.byId[item.id];
      const reasonTags = item.reasons.slice(0, 3).map(r => `<span class="reason-pill">✓ ${esc(r)}</span>`).join('');
      const warnTags = item.warns.slice(0, 1).map(w => `<span class="reason-pill warn">! ${esc(w)}</span>`).join('');
      const build = b.build || ['추천 스타파워', '추천 가젯'];
      const lvTag = mine ? `<span class="lv">11렙</span>` : '';
      const own = state.owned[b.id];
      const ownPill = Array.isArray(own)
        ? `<span class="build-pill"><b>내 보유</b> 스타파워 ${own[0]}/2 · 가젯 ${own[1]}/2</span>` : '';
      // 어거지 추천 — 이 맵 실측(원값) 승률이 50.0% 미만인데도 목록에 올라온 경우.
      // 내 11렙 풀/밴 때문에 선택지가 좁아진 결과라면 그 사실을 숨기지 않고 배지로 붙인다.
      const statWr = item.stat ? (item.stat.raw != null ? item.stat.raw : item.stat.sm) : null;
      const effWr = statWr != null ? statWr : b.wr;
      const under = effWr < 50.0;
      const underdog = under
        ? `<div class="underdog">⚠ 어거지 추천 (맵 승률 ${effWr.toFixed(1)}%)` +
          `<span class="underdog-sub">${mine ? '내 11렙 풀 안에서 어쩔 수 없이 고른 차선책' : '이 맵 실측 50% 미만 — 데이터가 밀지 않는다'}</span></div>`
        : '';
      return `
        <div class="rec-card ${idx === 0 ? 'top1' : ''} ${under ? 'under' : ''}" data-rec-id="${esc(item.id)}" data-rec-wr="${effWr.toFixed(1)}">
          <div class="rec-top">
            <div class="rec-name-wrap">
              ${portrait(b, 40)}
              <div class="rec-rank">${idx + 1}</div>
              <div class="rec-name">${esc(b.ko)}${lvTag}</div>
              <span class="rec-role">${esc(b.role)} · ${esc(b.tier)}</span>
            </div>
            <div class="rec-actions">
              <div class="rec-score"><span class="rs-lbl">추천도 </span>${item.fitPct}%</div>
              <button type="button" class="rec-ban" data-rec-ban="${esc(item.id)}" title="실제로 밴된 브롤러라면 눌러서 밴에 넣고 바로 재계산">🚫 밴됨</button>
            </div>
          </div>
          ${underdog}
          <div class="rec-reasons">
            ${reasonTags || `<span class="reason-pill">전역 승률 ${b.wr}%</span>`}
            ${warnTags}
          </div>
          <div class="build-row">
            <span class="build-pill"><b>스타파워</b> ${esc(build[0])}</span>
            <span class="build-pill"><b>가젯</b> ${esc(build[1])}</span>
            ${ownPill}
          </div>
          <div class="playstyle-box">
            <div class="ps-title">플레이스타일 제안 (만렙 기준 · 기어 자유)</div>
            <div>${esc(item.tactic || b.style || '')}</div>
          </div>
        </div>`;
    }).join('');

    // 추천 카드의 '밴됨' — 이 브롤러가 실제로 밴된 상태면 한 번 눌러 밴 슬롯에 넣고 바로 재계산.
    $('recList').querySelectorAll('[data-rec-ban]').forEach(btn => {
      btn.onclick = () => banFromRec(btn.dataset.recBan);
    });

    const trioNames = cur.trio.map(id => ko(id)).join(' · ');
    $('trioBox').innerHTML = `
      <strong>🏆 ${esc(cur.ko)} 실측 승률 상위 3인 조합:</strong> ${esc(trioNames)}
      <div style="color:var(--muted);margin-top:2px;">역할이 겹치지 않게 묶은 실측 조합입니다. 밴이 열렸다면 위 1·2순위 픽으로 역할을 대체하세요.</div>
    `;
  }

  // 추천 카드 → 밴으로 바로 넣고 재계산. 6칸이 가득 차면 넣지 않고 알린다.
  function banFromRec(id) {
    if (!model || !model.byId[id]) return;
    if (state.bans.indexOf(id) !== -1) return;
    if (state.bans.length >= 6) {
      setStatus('밴 슬롯이 가득 찼습니다 (6/6) — 밴 하나를 지우고 다시 눌러 주세요.', true);
      setTimeout(() => setStatus(''), 2800);
      return;
    }
    state.bans.push(id);
    setStatus(`🚫 ${ko(id)} 밴 — 추천을 다시 계산했습니다.`);
    setTimeout(() => { if ($('loadStatus').textContent.startsWith('🚫')) setStatus(''); }, 1800);
    renderAll();
  }

  // ── 모달 ────────────────────────────────────────────────────────────────
  function openModal(targetType) {
    state.modalTarget = targetType;
    state.search = '';
    state.roleFilter = '전체';
    $('searchInput').value = '';
    const titles = { ban: '🚫 밴 브롤러 선택', ally: '🟦 아군 픽 선택', enemy: '🟥 상대 픽 선택' };
    $('modalTitle').textContent = titles[targetType];
    renderModalContent();
    $('modalBackdrop').classList.add('open');
    setTimeout(() => $('searchInput').focus(), 60);
  }

  function closeModal() { $('modalBackdrop').classList.remove('open'); }

  function renderModalContent() {
    renderModalMajor();
    const rf = $('roleFilters');
    rf.innerHTML = model.meta.roles.map(r =>
      `<button class="role-chip ${r === state.roleFilter ? 'active' : ''}" data-role="${esc(r)}">${esc(r)}</button>`
    ).join('');
    rf.querySelectorAll('button').forEach(btn => {
      btn.onclick = () => { state.roleFilter = btn.dataset.role; renderModalContent(); };
    });

    const used = new Set([...state.bans, ...state.allies, ...state.enemies]);
    const q = state.search.trim().toLowerCase();
    const cur = model.mapById[state.mapId];
    const pool = new Set(state.pool);

    const list = model.brawlers.filter(b => {
      if (state.roleFilter !== '전체' && b.role !== state.roleFilter) return false;
      if (state.search && !searchHit(b.id, state.search)) return false;
      return true;
    }).sort((a, b) => {
      const as = E.mapWrOf(model, a.id, cur.id), bs = E.mapWrOf(model, b.id, cur.id);
      return (bs ? bs.sm : b.wr) - (as ? as.sm : a.wr);
    });

    $('brawlerGrid').innerHTML = list.map(b => {
      const isUsed = used.has(b.id);
      const st = E.mapWrOf(model, b.id, cur.id);
      const isMapTop = cur.top.includes(b.id);
      const tag = isMapTop
        ? `★맵추천 ${st ? st.sm.toFixed(1) + '%' : ''}`
        : `${b.role} · ${b.tier}`;
      const outOfPool = state.poolMode === 'mine' && !pool.has(b.id) ? ' · 11렙 밖' : '';
      return `
        <button class="b-item ${isUsed ? 'disabled' : ''}" data-id="${esc(b.id)}">
          ${portrait(b, 34)}
          <div class="b-name">${esc(b.ko)}</div>
          <div class="b-meta ${isMapTop ? 'tier-s' : ''}">${esc(tag + outOfPool)}</div>
        </button>`;
    }).join('');

    $('brawlerGrid').querySelectorAll('button').forEach(btn => {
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

  // 모달 맨 위에도 같은 메이저 메타 18종 — 검색 없이 바로 꽂을 수 있게.
  function renderModalMajor() {
    const el = $('modalMajor');
    if (!el || !model) return;
    const kind = state.modalTarget;
    const limit = kind === 'ban' ? 6 : kind === 'ally' ? 2 : 3;
    const cur = model.mapById[state.mapId];
    const rows = E.majorMeta(model, cur.id, 18);
    const used = new Set([...state.bans, ...state.allies, ...state.enemies]);
    el.innerHTML =
      `<div class="major-head">⚡ ${esc(cur.ko)} 메이저 메타 18 <span>픽률×승률 · 원탭</span></div>` +
      `<div class="major-grid">` + rows.map(r => {
        const b = model.byId[r.id];
        const isUsed = used.has(r.id);
        return `<button type="button" class="mj ${isUsed ? 'used' : ''}" data-mj="${esc(r.id)}"` +
          `${isUsed ? ' disabled aria-disabled="true"' : ''}` +
          ` title="${esc(b.ko)} · 맵 승률 ${r.wr.toFixed(1)}% · 픽률 ${r.share.toFixed(1)}%">` +
          `${portrait(b, 30)}<span class="mj-n">${esc(b.ko)}</span><span class="mj-w">${r.wr.toFixed(0)}%</span></button>`;
      }).join('') + `</div>`;
    el.querySelectorAll('[data-mj]').forEach(btn => {
      btn.onclick = () => {
        addMajor(kind, limit, btn.dataset.mj);
        closeModal();
        renderAll();
      };
    });
  }

  // ── 한글 검색: 자모 분해 · 초성 · 부분 일치 ──────────────────────────────
  // '콜트' 를 '콡'(ㅋㅗㄹㅌ)으로 처도, '쉘리'를 '쉐'(ㅅㅞ)로 처도, '스프'·'드거'·'ㅅㄹ'·'ㅇㄷㄱ'로도 찾는다.
  const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
  const JUNG = 'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ';
  const JONG = ['', 'ㄱ', 'ㄲ', 'ㄳ', 'ㄴ', 'ㄵ', 'ㄶ', 'ㄷ', 'ㄹ', 'ㄺ', 'ㄻ', 'ㄼ', 'ㄽ', 'ㄾ', 'ㄿ', 'ㅀ',
    'ㅁ', 'ㅂ', 'ㅄ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];
  // 겹받침은 두 자모로 풀어 준다 — '콡'(ㅋㅗㄾ)이 '콜트'(ㅋㅗㄹㅌㅡ)와 매칭되게.
  const JONG_PART = {
    'ㄳ': 'ㄱㅅ', 'ㄵ': 'ㄴㅈ', 'ㄶ': 'ㄴㅎ', 'ㄺ': 'ㄹㄱ', 'ㄻ': 'ㄹㅁ', 'ㄼ': 'ㄹㅂ',
    'ㄽ': 'ㄹㅅ', 'ㄾ': 'ㄹㅌ', 'ㄿ': 'ㄹㅍ', 'ㅀ': 'ㄹㅎ', 'ㅄ': 'ㅂㅅ'
  };

  // 음절 → 초성·중성·종성 자모. 한글이 아닌 글자는 영소문자·숫자·낱자 자모만 남긴다.
  function decompose(s) {
    let out = '';
    for (const ch of String(s || '').toLowerCase()) {
      const c = ch.charCodeAt(0);
      if (c >= 0xAC00 && c <= 0xD7A3) {
        const i = c - 0xAC00;
        const jong = JONG[i % 28];
        out += CHO[Math.floor(i / 588)] + JUNG[Math.floor((i % 588) / 28)] + (JONG_PART[jong] || jong);
      } else if (/[a-z0-9ㄱ-ㅎㅏ-ㅣ]/.test(ch)) {
        out += ch;
      }
    }
    return out;
  }
  // 음절들의 첫소리만 이어 붙인 열 — 순수 초성 검색용
  function initials(s) {
    let out = '';
    for (const ch of String(s || '').toLowerCase()) {
      const c = ch.charCodeAt(0);
      if (c >= 0xAC00 && c <= 0xD7A3) out += CHO[Math.floor((c - 0xAC00) / 588)];
    }
    return out;
  }
  const SEARCH_INDEX = {};
  const CHO_ONLY = /^[ㄱ-ㅎ]+$/;
  function buildSearchIndex() {
    model.brawlers.forEach(b => {
      const text = [b.ko, b.name, b.id, b.slug].filter(Boolean).join(' ');
      SEARCH_INDEX[b.id] = { jamo: decompose(text), cho: initials(b.ko + ' ' + b.name) };
    });
  }
  function searchHit(bid, raw) {
    const q = String(raw || '').trim();
    if (!q) return true;
    const qj = decompose(q);
    if (!qj) return true;
    const e = SEARCH_INDEX[bid];
    if (!e) return false;
    if (e.jamo.indexOf(qj) !== -1) return true;          // 자모 열 부분 일치(콡→콜트, 쉐→쉘리, 스프, 드거)
    if (CHO_ONLY.test(q) && e.cho.indexOf(q) !== -1) return true;  // 순수 초성(ㅅㄹ, ㅇㄷㄱ)
    return false;
  }

  // ── 태그 → 11렙 풀 ──────────────────────────────────────────────────────
  const NAME_INDEX = {};       // 정규화 이름/공식ID → 브롤러 id (meta 로딩 후 채움)
  function buildNameIndex() {
    const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    model.brawlers.forEach(b => {
      [b.name, b.ko, b.id, b.slug].forEach(k => { const n = norm(k); if (n) NAME_INDEX[n] = b.id; });
      if (b.officialId) NAME_INDEX[String(b.officialId)] = b.id;
    });
    NAME_INDEX.mrp = 'Mr. P';
    NAME_INDEX['8bit'] = '8-Bit';
    NAME_INDEX.larrylawrie = 'Larry & Lawrie';
    buildSearchIndex();
  }

  function normTag(raw) {
    return String(raw || '').trim().replace(/^#/, '').toUpperCase().replace(/O/g, '0');
  }

  // 공식 API(/v1/players/%23TAG) JSON → 내 풀(파워 11만) + 보유 스타파워/가젯 수
  function poolFromApi(json) {
    const arr = (json && json.brawlers) || [];
    const pool = [], owned = {};
    let matched = 0;
    arr.forEach(item => {
      if (!item) return;
      let id = NAME_INDEX[String(item.id || '')];
      if (!id) {
        const n = String(item.name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        id = NAME_INDEX[n];
      }
      if (!id) return;
      matched++;
      const power = +item.power || 0;
      if (power >= POOL_MIN_POWER && pool.indexOf(id) === -1) pool.push(id);
      owned[id] = [(item.starPowers && item.starPowers.length) || 0, (item.gadgets && item.gadgets.length) || 0];
    });
    return { pool, owned, matched, name: (json && json.name) || '' };
  }

  async function loadTag() {
    const tag = normTag(state.tag);
    const base = (state.apiBase || defaultApiBase()).replace(/\/+$/, '');
    if (!tag) {
      state.tagStatus = '태그를 먼저 넣어 주세요.';
      state.tagStatusKind = 'err';
      return renderPool();
    }
    const url = base + '/v1/players/%23' + encodeURIComponent(tag);
    state.tagStatus = '조회 중 · ' + url;
    state.tagStatusKind = '';
    renderPool();
    try {
      const res = await fetch(url, { headers: { accept: 'application/json' } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const parsed = poolFromApi(await res.json());
      if (!parsed.matched) throw new Error('브롤러 이름을 하나도 못 맞췄습니다(응답 형식 확인)');
      if (!parsed.pool.length) throw new Error('파워 11 브롤러가 하나도 없습니다(태그/데이터 확인)');
      state.pool = parsed.pool;
      state.owned = parsed.owned;
      state.poolMode = 'mine';
      state.tag = tag;
      localStorage.setItem(LS.tag, tag);
      localStorage.setItem(LS.poolMode, state.poolMode);
      savePool();
      state.tagStatus = `#${tag} 반영 완료 — 11렙 ${parsed.pool.length}종 ` +
        `(매칭 ${parsed.matched}종) · 10렙 이하·미보유는 후보에서 제외했습니다.`;
      state.tagStatusKind = 'ok';
      renderAll();
    } catch (e) {
      state.tagStatus = `조회 실패(${e.message}) — API 가 막혀도 아래에서 직접 체크하면 그대로 씁니다.`;
      state.tagStatusKind = 'err';
      renderPool();
    }
  }

  // ── 헬퍼 ────────────────────────────────────────────────────────────────
  function $(id) { return document.getElementById(id); }
  function ko(id) { const b = model.byId[id]; return b ? b.ko : id; }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
  }

  // 초상화: 저장소의 assets/portraits/{공식ID}.png 우선, 없으면 공식 CDN 폴백.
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
    return b ? `${portrait(b, 22)}${esc(b.ko)}` : esc(id);
  }

  // ── 플로팅(초컴팩트) ────────────────────────────────────────────────────
  // 폭 420px 이하면 자동으로 켜지고, 우측 상단 '플로팅' 버튼으로 언제든 직접 켜고 끈다.
  function autoCompact() {
    try { return window.matchMedia('(max-width: 420px)').matches; } catch (e) { return false; }
  }
  function isCompact() { return state.compact === null ? autoCompact() : state.compact; }

  function applyCompact() {
    const on = isCompact();
    document.body.classList.toggle('compact', on);
    document.body.dataset.step = String(state.step);
    const btn = $('btnCompact');
    if (btn) btn.classList.toggle('on', on);
    renderSteps();
  }

  // ── 카드 스텝(◀ / ▶ · 스텝 탭) ────────────────────────────────────────────
  // 플로팅 창에서만 보인다. 1) 맵·밴  2) 아군/상대  3) 추천
  const STEP_LABEL = { 1: '맵 & 6밴', 2: '아군 / 상대 픽', 3: '11렙 추천 결과' };
  function renderSteps() {
    document.body.dataset.step = String(state.step);
    document.querySelectorAll('#stepTabs button').forEach(b => {
      const on = +b.dataset.step === state.step;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
      b.onclick = () => goStep(+b.dataset.step);
    });
    const prev = $('stepPrev'), next = $('stepNext');
    if (prev) { prev.disabled = state.step <= 1; prev.onclick = () => goStep(state.step - 1); }
    if (next) { next.disabled = state.step >= 3; next.onclick = () => goStep(state.step + 1); }
    const nav = $('stepNav');
    if (nav) nav.setAttribute('aria-valuetext', STEP_LABEL[state.step] || '');
  }

  function goStep(n) {
    const s = Math.max(1, Math.min(3, n || 1));
    if (s === state.step) return;
    state.step = s;
    renderSteps();
    const el = document.querySelector('[data-step-panel="' + s + '"]');
    try { if (el && el.scrollIntoView) el.scrollIntoView({ block: 'start' }); } catch (e) {}
  }

  // ── PWA ─────────────────────────────────────────────────────────────────
  function setupPWA() {
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
      // updateViaCache:'none' — sw.js 자체를 HTTP 캐시에 물리지 않아 업데이트 확인이 즉시 된다
      navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
    }
    let deferred = null;
    const install = $('btnInstall');
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferred = e;
      if (install) install.classList.add('show');
    });
    if (install) install.onclick = async () => {
      if (!deferred) return;
      deferred.prompt();
      deferred = null;
      install.classList.remove('show');
    };
  }

  // ── 이벤트 ──────────────────────────────────────────────────────────────
  function bind() {
    $('searchInput').oninput = (e) => { state.search = e.target.value; renderModalContent(); };
    $('btnCloseModal').onclick = closeModal;
    $('modalBackdrop').onclick = (e) => { if (e.target.id === 'modalBackdrop') closeModal(); };
    $('btnReset').onclick = () => { state.bans = []; state.allies = []; state.enemies = []; renderAll(); };
    $('btnCompact').onclick = () => {
      state.compact = !isCompact();
      localStorage.setItem(LS.compact, state.compact ? '1' : '0');
      applyCompact();
    };
    // 화살표 키로도 스텝 이동(입력 중이 아닐 때만)
    document.addEventListener('keydown', (e) => {
      if (!isCompact()) return;
      const tag = (e.target && e.target.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      if (e.key === 'ArrowRight') goStep(state.step + 1);
      if (e.key === 'ArrowLeft') goStep(state.step - 1);
    });
    $('btnTagPanel').onclick = () => {
      const p = $('poolPanel');
      p.style.display = p.style.display === 'none' ? 'block' : 'none';
    };
    $('btnPoolEdit').onclick = () => {
      $('poolPanel').style.display = 'block';
      try { if ($('poolGrid').scrollIntoView) $('poolGrid').scrollIntoView({ block: 'nearest' }); } catch (e) {}
    };
    $('tagInput').oninput = (e) => {
      state.tag = normTag(e.target.value);
      localStorage.setItem(LS.tag, state.tag);
    };
    $('apiBaseInput').oninput = (e) => {
      state.apiBase = e.target.value.trim();
      localStorage.setItem(LS.apiBase, state.apiBase);
    };
    $('btnLoadTag').onclick = loadTag;
    $('btnAll11').onclick = () => {
      state.pool = model.brawlers.map(b => b.id);
      state.poolMode = 'mine';
      state.owned = {};
      savePool();
      localStorage.setItem(LS.poolMode, state.poolMode);
      state.tagStatus = '전부 11렙으로 바꿨습니다 — 태그와 무관한 수동 풀입니다.';
      state.tagStatusKind = 'ok';
      renderAll();
    };
    $('btnNone11').onclick = () => {
      state.pool = [];
      state.poolMode = 'mine';
      state.owned = {};
      savePool();
      localStorage.setItem(LS.poolMode, state.poolMode);
      state.tagStatus = '풀을 비웠습니다 — 필요한 브롤러만 다시 체크하세요.';
      state.tagStatusKind = 'err';
      renderAll();
    };
  }

  // ── 시작 ────────────────────────────────────────────────────────────────
  applyCompact();
  bind();
  setupPWA();
  try {
    const mq = window.matchMedia('(max-width: 420px)');
    const onChange = () => { if (state.compact === null) applyCompact(); };
    if (mq.addEventListener) mq.addEventListener('change', onChange);
    else if (mq.addListener) mq.addListener(onChange);
  } catch (e) {}
  load().then(() => { if (model) buildNameIndex(); });
})();
