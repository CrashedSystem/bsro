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
    free: 'bsro_free_v3',
    metaCache: 'bsro_meta_cache',
    hero: 'bsro_hero_v1'
  };

  const POOL_MIN_POWER = 11;
  const COMPACT_MAX_W = 380;   // 안드로이드 플로팅(팝업) 창 실측 최대 폭
  // 화면은 세 단으로 나뉜다(2026-12-10).
  //   float  — 안드로이드 팝업 미니창: 폭 340 이하 또는 높이 580 이하(또는 [플로팅] 직접 켬)
  //   mobile — 일반 스마트폰 세로 화면: 같은 1·2·3 스텝을 큼직하게 한 화면씩
  //   desktop— 넓은 화면: 좌(입력) · 우(추천) 2단
  const FLOAT_MAX_W = 340;
  const FLOAT_MAX_H = 580;
  const MOBILE_MAX_W = 900;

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
    // 경쟁전이 달마다 6종까지 만렙으로 빌려 주는 풀 — 11렙 풀에 합집합(union)으로 넣는다
    free: loadFree(),
    tag: localStorage.getItem(LS.tag) || '',
    apiBase: localStorage.getItem(LS.apiBase) || '',
    tagStatus: '',
    tagStatusKind: '',
    bans: [], allies: [], enemies: [],
    modalTarget: null,
    roleFilter: '전체',
    search: '',
    // null = 화면을 따름(팝업 창이면 플로팅, 폰이면 모바일, 넓으면 데스크톱)
    // true = 사용자가 [플로팅] 을 직접 켬, false = [일반뷰] 로 자동 판정에 맡김
    compact: lsCompact(),
    step: 1,
    // 내 픽 번호(1~6). 실제 경쟁전 스네이크 드래프트 순서에서 내 슬롯. null = 수동
    slot: null,
    // 픽/밴 선택 목록 정렬: reco(맵 실측 추천순) | korean(가나다) | role(역할군)
    sort: 'reco',
    // 픽 번호는 처음 것만 — 고른 뒤 다시 방문해도 6개 모드 선택 화면으로 돌아가지 않는다.
    modePicker: !localStorage.getItem(LS.map),
    // 플로팅 2단계에서 메이저 원탭 그리드가 꽂히는 팀
    pickTarget: 'ally',
    // 사용자가 [아군/상대] 토글을 직접 눌러 자동 차례를 덮어쓴 지점('아군수:상대수:번호')
    // 픽 수가 바뀌면 다시 자동 차례로 돌아간다.
    targetOverride: '',
    // 대문(히어로)를 보여 줬는지 — 처음 한 번만 크게 보여 준다
    heroDismissed: localStorage.getItem(LS.hero) === '1',
    // 모달 검색창 포커스 여부(포커스 중에는 메이저 메타 그리드를 접어 검색 결과를 위로 올린다)
    searchFocus: false,
    // 추천 카드 펼침 — 1순위는 잘린 플레이스타일 팁, 2·3순위는 근거+팁을 탭해서 연다.
    // 브롤러 ID 로 기억해 밴·픽 때문에 다시 그려도 펼친 카드는 그대로 둔다.
    recOpen: {}
  };

  function lsCompact() {
    const v = localStorage.getItem(LS.compact);
    return v === '1' ? true : v === '0' ? false : null;
  }

  // ?compact=1 — 플로팅(초컴팩트) 레이아웃을 강제로 켠다. dev/float-preview.html 이 크기별로 보여 줄 때 쓴다.
  let pendingTag = '';
  try {
    const q = new URLSearchParams(location.search);
    if (q.get('compact') === '1') state.compact = true;
    if (q.get('compact') === '0') state.compact = false;
    // ?step=2|3 — 플로팅 미리보기(dev/float-preview.html)와 점검용으로 단계를 바로 연다.
    const st = parseInt(q.get('step'), 10);
    if (st >= 1 && st <= 3) state.step = st;
    // ?tag=ABC123 — 친구 초대 링크나 QR 없이도 URL 로 내 11레벨 풀을 바로 불러온다.
    // 공개 웹이므로 코드/데이터에 태그를 박지 않고, 주소창으로만 받는다.
    const qt = q.get('tag');
    if (qt) { const t = normTag(qt); if (t) { state.tag = t; pendingTag = t; } }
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

  // ── 이달의 무료 만렙(경쟁전) ────────────────────────────────────────────
  // 경쟁전은 매달 최고 레벨 브롤러 6종을 빌려 준다. 내 계정 파워가 11 미만이어도
  // 여기 지정한 브롤러는 11렙 추천 후보에 합연산으로 들어간다. 달이 바뀌면 목록은 새로 잡는다.
  function monthKey() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
  }
  function loadFree() {
    try {
      const raw = JSON.parse(localStorage.getItem(LS.free) || 'null');
      if (!raw) return [];
      if (raw.m && raw.m !== monthKey()) return [];   // 달이 바뀌면 새 시즌 풀이다
      const ids = Array.isArray(raw) ? raw : raw.ids;
      return Array.isArray(ids) ? ids.filter(x => typeof x === 'string').slice(0, 6) : [];
    } catch (e) { return []; }
  }
  function saveFree() {
    localStorage.setItem(LS.free, JSON.stringify({ m: monthKey(), ids: state.free }));
  }
  // 내 11렙 풀 + 이달의 무료 만렙(중복 제거).
  function myPoolIds() {
    const out = state.pool.slice();
    state.free.forEach(id => { if (out.indexOf(id) === -1) out.push(id); });
    return out;
  }
  function toggleFree(id) {
    const i = state.free.indexOf(id);
    if (i !== -1) {
      state.free.splice(i, 1);
    } else {
      if (state.free.length >= 6) {
        setStatus('이달의 무료 만렙은 6종까지입니다 — 하나를 빼고 다시 눌러 주세요.', true);
        setTimeout(() => { if (String($('loadStatus').textContent).includes('6종까지')) setStatus(''); }, 2400);
        return;
      }
      state.free.push(id);
    }
    saveFree();
    renderAll();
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
    await fetchCurated();

    const initMap = model.mapById[state.mapId] || model.maps[0];
    state.mode = initMap.mode;
    state.mapId = initMap.id;
    state.pool = state.pool.filter(id => model.byId[id]);

    document.getElementById('dataVersion').textContent = '데이터 ' + (meta.version || '?');
    setStatus('');
    renderAll();
  }

  // 한국어 공식 스타파워/가젯 이름 목록(순서 = 게임 안 1·2번 자리). 빌드 칩에 '1스파 / 2가젯' 번호를 붙인다.
  let CURATED = null;
  function buildSlots(b) {
    const cb = CURATED && CURATED.builds && CURATED.builds[b.ko];
    const build = b.build || [];
    const slot = (arr, name) => {
      if (!arr || !name) return 1;
      const i = arr.indexOf(name);
      return i >= 0 ? i + 1 : 1;   // 목록에 없으면 첫 번째로 본다(빌드는 항상 첫 항목을 고른다)
    };
    return { star: slot(cb && cb.star, build[0]), gadget: slot(cb && cb.gadget, build[1]) };
  }
  async function fetchCurated() {
    try {
      const r = await fetch('./data/curated-ko.json', { cache: 'no-cache' });
      if (r && r.ok) CURATED = await r.json();
    } catch (e) { /* 없으면 번호 없이 1로 표시 */ }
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
  // 스크롤 보존 — renderAll 은 카드 여러 개를 innerHTML 로 갈아엎는다. 그 순간 문서가
  // 잠깐 짧아지면 브라우저가 scrollY 를 "새 최대값"으로 잘라 버려서, 버튼을 누를 때마다
  // 화면이 위로 튀었다. 그래서 바꾸기 전 위치를 잡아 두고 다 그린 뒤 되돌린다.
  //   · window.scrollY/scrollX        → 페이지 스크롤
  //   · 내부 스크롤러(mapGrid·poolGrid·freeGrid·brawlerGrid·roleFilters·recList)
  //     → 목록을 다시 그려도 보던 자리를 유지
  const SCROLLERS = ['#mapGrid', '#poolGrid', '#freeGrid', '#brawlerGrid', '#recList', '#roleFilters', '#modalMajor'];
  function captureScroll() {
    const box = [];
    SCROLLERS.forEach(sel => {
      document.querySelectorAll(sel).forEach(el => {
        if (el.scrollTop || el.scrollLeft) box.push([el, el.scrollTop, el.scrollLeft]);
      });
    });
    return { x: window.scrollX || 0, y: window.scrollY || 0, box: box };
  }
  function restoreScroll(sc) {
    if (!sc) return;
    // 그 사이 사용자가 손으로 굴렸으면 되돌리지 않는다(그게 "스크롤이 안 먹는" 체감의 원인).
    if (Date.now() - physicalScrollAt < 120) return;
    sc.box.forEach(it => {
      const el = it[0];
      if (!el || !el.isConnected) return;
      el.scrollTop = it[1];
      el.scrollLeft = it[2];
    });
    if ((window.scrollY || 0) !== sc.y || (window.scrollX || 0) !== sc.x) {
      window.scrollTo(sc.x, sc.y);      // 기본 동작은 instant (CSS scroll-behavior 를 쓰지 않는다)
    }
  }
  // 렌더 도중에 들어오는 중복 호출(연속 탭)은 한 번으로 합친다 — DOM 을 두 번 갈지 않는다.
  function renderAll() {
    const sc = captureScroll();
    renderPool();
    renderModes();
    renderMaps();
    renderControls();
    renderDraftSlot();
    renderSlots();
    renderPickTarget();
    renderRecommendations();
    renderSteps();
    restoreScroll(sc);
    // 브라우저는 "누른 버튼의 포커스"를 다음 프레임에 화면으로 끌어오려 한다. 그 버튼이
    // 이번 렌더로 사라졌으면 엉뚱한 곳으로 스크롤되면서 화면이 위로 튄다(모바일 제보 증상).
    // 그 프레임이 지난 뒤 한 번 더 제자리로 돌려눈다 — 단, 그 사이에 손으로 스크롤하지
    // 않았을 때만(휠·터치 스크롤은 사용자 의도다).
    if (typeof requestAnimationFrame !== 'function') return;
    const y = sc.y, x = sc.x, token = scrollToken;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (token !== scrollToken) return;   // 그 사이 단계 이동 등 다른 스크롤이 있었다
      if (Date.now() - physicalScrollAt < 150) return;
      if (Math.abs((window.scrollY || 0) - y) <= 1 && Math.abs((window.scrollX || 0) - x) <= 1) return;
      window.scrollTo(x, y);
    }));
  }

  function renderPool() {
    const n = state.pool.length;
    const mine = state.poolMode === 'mine';
    const freeAdd = state.free.filter(id => state.pool.indexOf(id) === -1).length;
    const myN = n + freeAdd;
    const badge = document.getElementById('poolBadge');
    badge.textContent = mine ? `11렙 ${myN}종` : `전체 ${model.brawlers.length}종`;
    badge.classList.toggle('all', !mine);
    document.getElementById('poolCount').textContent = String(n);

    // 플로팅 도구막대의 [11렙/전체] 칩 — 지금 기준이 무엇인지 보여 주고, 탭하면 바꾼다.
    const fb = $('fPoolMode');
    if (fb) {
      fb.textContent = mine ? `11렙 ${myN}` : `전체 ${model.brawlers.length}`;
      fb.classList.toggle('on', mine);
      fb.title = mine
        ? `내 11렙 ${n}종${freeAdd ? ` + 무료 만렙 ${freeAdd}` : ''} — 눌러서 전체 ${model.brawlers.length}종`
        : `전체 ${model.brawlers.length}종 기준 — 눌러서 내 11렙`;
    }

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
        (freeAdd ? `<span>무료 만렙 <b>${freeAdd}종</b> 합산</span>` : '') +
        (cut > 0 ? `<span class="cut">${cut}종 제외</span>` : '') +
        (state.tag ? `<span>#${esc(state.tag)}</span>` : '') +
        (countOwned() ? `<span>스타파워 ${ownedSum(0)} · 가젯 ${ownedSum(1)}</span>` : '');
    } else {
      line = `<span>전체 만렙 기준 — <b>${model.brawlers.length}종</b> 전부 후보</span>` +
        (n > 0 ? `<span>내 11렙 ${n}종은 저장돼 있음</span>` : `<span>태그를 넣으면 내 11렙만 남깁니다</span>`);
    }
    document.getElementById('poolLine').innerHTML = line;

    $('apiBaseInput').value = state.apiBase;
    // 서버 주소는 접어 둔 고급 설정 안에서만 보여 준다(기본 화면에는 노출하지 않는다).
    const baseNow = state.apiBase || defaultApiBase();
    [$('apiBaseNow'), $('apiBaseNow2')].forEach(el => { if (el) el.textContent = baseNow; });
    // 태그 입력칸은 두 곳(대문 히어로·설정 시트)에 있다 — 같은 값을 보여 준다.
    tagInputs().forEach(inp => { if (document.activeElement !== inp) inp.value = state.tag; });
    const st = $('poolStatus');
    st.className = 'pool-status ' + (state.tagStatusKind || '');
    // 서버 주소는 여기 쓰지 않는다 — 접어 둔 고급 설정 안에서만 보인다.
    // 대문(.hero-sub)이 이미 "태그나 QR 스샷이면 11레벨만"을 한 줄로 말하므로 기본값은 비운다.
    st.textContent = state.tagStatus || '';
    const st2 = $('poolStatus2');
    if (st2) {
      st2.className = st.className;
      st2.textContent = st.textContent;
    }

    // 정보 계층: 설정 전에는 히어로만, 설정 뒤에는 요약 바만.
    // (히어로는 처음 한 번만 — 한 번 닫으면 다시 크게 띄우지 않는다)
    const hero = $('poolHero'), sum = $('poolSummary');
    if (hero && sum) {
      const showHero = !poolConfigured() && !state.heroDismissed;
      hero.classList.toggle('hidden', !showHero);
      sum.classList.toggle('hidden', showHero);
    }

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
      `<button type="button" class="pool-chip ${inPool.has(b.id) ? 'on' : ''}" data-pool-id="${esc(b.id)}">${esc(b.ko)}</button>`
    ).join('');
    $('poolGrid').querySelectorAll('[data-pool-id]').forEach(btn => {
      btn.onclick = () => togglePool(btn.dataset.poolId);
    });

    // 이달의 무료 만렙(최대 6종) — 내 계정 파워와 무관하게 11렙 후보로 합연산된다.
    const freeSet = new Set(state.free);
    const fc = $('freeCount');
    if (fc) fc.textContent = `${state.free.length}/6`;
    const freeList = model.brawlers.slice().sort((a, b) => {
      const af = freeSet.has(a.id) ? 0 : 1, bf = freeSet.has(b.id) ? 0 : 1;
      if (af !== bf) return af - bf;
      const as = E.mapWrOf(model, a.id, cur.id), bs = E.mapWrOf(model, b.id, cur.id);
      return (bs ? bs.sm : b.wr) - (as ? as.sm : a.wr);
    });
    const fg = $('freeGrid');
    if (fg) {
      fg.innerHTML = freeList.map(b =>
        `<button type="button" class="pool-chip free-chip ${freeSet.has(b.id) ? 'on' : ''}" data-free-id="${esc(b.id)}">${esc(b.ko)}</button>`
      ).join('');
      fg.querySelectorAll('[data-free-id]').forEach(btn => {
        btn.onclick = () => toggleFree(btn.dataset.freeId);
      });
    }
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
    el.innerHTML = model.meta.modes.map(m => {
      const info = E.MODE_RULE[m.id] || {};
      return `<button type="button" class="mode-pill ${m.id === state.mode ? 'active' : ''}" data-mode="${esc(m.id)}">` +
        `<span class="mp-name">${esc(m.name)}</span><span class="mp-rule">${esc(info.rule || '')}</span></button>`;
    }).join('');
    el.querySelectorAll('button').forEach(btn => {
      btn.onclick = () => {
        state.mode = btn.dataset.mode;
        const first = model.maps.find(x => x.mode === state.mode);
        if (first) { state.mapId = first.id; localStorage.setItem(LS.map, state.mapId); }
        state.modePicker = false;      // 고른 뒤에는 배너 + 맵 4개
        renderAll();
      };
    });
    // 선택된 모드 배너 — 누르면 6개 모드 선택 화면으로 되돌아간다.
    const banner = $('modeBanner');
    const info = E.MODE_RULE[state.mode] || {};
    if ($('modeBannerName')) $('modeBannerName').textContent = info.ko || modeName(state.mode);
    if ($('modeBannerRule')) $('modeBannerRule').textContent = info.rule || '';
    if (banner) banner.onclick = () => { state.modePicker = true; renderAll(); };
  }

  function modeName(id) {
    const m = (model.meta.modes || []).filter(x => x.id === id)[0];
    return m ? m.name : id;
  }

  function renderMaps() {
    const el = $('mapGrid');
    const list = model.maps.filter(m => m.mode === state.mode);
    el.innerHTML = list.map(m => {
      const terr = E.terrainInfo(model, m.id);
      return `
      <button type="button" class="map-btn ${m.id === state.mapId ? 'active' : ''}" data-id="${esc(m.id)}">
        <div class="map-name">${esc(m.ko)}</div>
        <div class="map-en">${esc(m.en)}</div>
        <div class="map-terr">${esc(terr.text)}</div>
      </button>`;
    }).join('');
    el.querySelectorAll('button').forEach(btn => {
      btn.onclick = () => {
        state.mapId = btn.dataset.id;
        localStorage.setItem(LS.map, state.mapId);
        renderAll();
      };
    });
    // 선택된 맵이 스크롤 밖이면 **그 줄 안에서만** 보이게 한다(예전에는 scrollIntoView 로
    // 페이지까지 굴려서 버튼마다 화면이 위로 튀었다). 큰 카드 2×2 라 실제로는 거의 안 쓰인다.
    const act = el.querySelector('.map-btn.active');
    if (act && el.scrollWidth > el.clientWidth + 1) {
      const left = act.offsetLeft - (el.clientWidth - act.offsetWidth) / 2;
      const visible = act.offsetLeft >= el.scrollLeft - 1 &&
        act.offsetLeft + act.offsetWidth <= el.scrollLeft + el.clientWidth + 1;
      if (!visible) el.scrollLeft = Math.max(0, left);
    }

    // 모드 선택기 ↔ 배너(선택된 모드) + 맵 4개 전환
    const picking = !!state.modePicker;
    document.body.dataset.mode = state.mode;                 // 모드별 프라이머리 컬러
    document.body.dataset.picking = picking ? '1' : '0';     // 모바일: 모드 선택 전엔 밴 카드를 접는다
    const tabs = $('modeTabs'), banner = $('modeBanner'), info = $('mapInfoBar');
    if (tabs) tabs.hidden = !picking;
    if (banner) banner.hidden = picking;
    if (picking) { el.hidden = true; if (info) info.hidden = true; }
    else { el.hidden = false; if (info) info.hidden = false; }

    const cur = model.mapById[state.mapId];
    const mm = (model.meta.mapMeta || {})[cur.id] || {};
    const topKo = cur.top.slice(0, 4).map(id => ko(id)).join(' · ');
    const terr = E.terrainInfo(model, cur.id);
    const src = mm.src === 'draftlookout' ? 'Draft Lookout 랭크전' : '랭크전';
    // 핵심(지형·전략)은 크게, 출처·표본 같은 부가 메타는 아주 작게.
    $('mapInfoBar').innerHTML = `
      ${terr.tags.length ? `<div class="mi-terrain">${esc(terr.text)} <span class="mi-why">${esc(terr.why)}</span></div>` : ''}
      <div class="mi-strategy">${esc(cur.desc)}</div>
      <div class="mi-meta"><strong>실측 상위 4픽</strong> ${esc(topKo)} · ${esc(src)} ${esc(mm.winRange || '')} · 표본 ${mm.sets ? E.fmtSets(mm.sets) : '-'} · 소표본 50% 보정</div>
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
  // 전체 6픽 순서: 선공 → 후공 → 후공 → 선공 → 선공 → 후공 (A1 B1 B2 A2 A3 B3).
  // 내 픽 번호를 고르면 (1) 우리 팀이 선공(선픽)인지 후공인지, (2) 그 전까지 아군·상대가
  // 몇 명 나왔는지, (3) 지금 넣을 차례가 어느 팀인지가 전부 여기서 계산된다.
  const DRAFT_ORDER = ['first', 'second', 'second', 'first', 'first', 'second'];
  const DRAFT = (() => {
    const t = {};
    for (let n = 1; n <= 6; n++) {
      const mine = DRAFT_ORDER[n - 1];
      const before = DRAFT_ORDER.slice(0, n - 1);
      t[n] = {
        mine,                                       // 내 팀: 'first' 선공 | 'second' 후공
        first: mine === 'first',                    // 우리 팀이 선픽(선공)인가
        team: mine === 'first' ? '선공' : '후공',
        nth: before.filter(x => x === mine).length + 1,   // 우리 팀 기준 내가 몇 번째 픽인지
        allies: before.filter(x => x === mine).length,    // 내 픽 전까지 우리 팀 픽 수
        enemies: before.filter(x => x !== mine).length,   // 내 픽 전까지 상대 픽 수
        phase: n <= 2 ? 'early' : n <= 4 ? 'mid' : 'late'
      };
    }
    return t;
  })();

  // 지금 넣을 차례 — 이미 채운 픽 수가 곧 다음 턴 번호다.
  // 그 턴의 팀이 내 팀이면 아군, 아니면 상대. (내 번호를 안 골랐으면 선공부터 번갈아)
  function turnInfo() {
    const idx = state.allies.length + state.enemies.length;
    const d = state.slot ? DRAFT[state.slot] : null;
    const team = DRAFT_ORDER[Math.min(idx, 5)];
    const target = d ? (team === d.mine ? 'ally' : 'enemy') : (idx % 2 === 0 ? 'ally' : 'enemy');
    const nth = (target === 'ally' ? state.allies.length : state.enemies.length) + 1;
    return { idx, team, target, nth, done: idx >= 6, mine: d ? d.mine : null, d };
  }
  const turnKey = () => `${state.slot || 0}:${state.allies.length}:${state.enemies.length}`;

  function renderDraftSlot() {
    const seg = $('slotSeg');
    if (!seg) return;
    seg.querySelectorAll('button').forEach(b => {
      const n = +b.dataset.slot;
      b.classList.toggle('active', state.slot === n);
      b.onclick = () => {
        state.slot = (state.slot === n) ? null : n;
        state.targetOverride = '';
        if (state.slot) {
          state.phase = DRAFT[n].phase;
          localStorage.setItem(LS.phase, state.phase);
        }
        renderAll();
        autoAdvanceOnSlot();
      };
    });
    const hint = $('slotHint');
    const line = $('turnLine');
    const ti = turnInfo();
    const d = state.slot ? DRAFT[state.slot] : null;

    // 지금 넣을 차례 한 줄 — 초상화만 순서대로 톡톡 눌러도 아군/상대가 맞게 채워진다.
    if (line) {
      const mineLabel = d ? (d.first ? '우리 팀 선픽 (선공)' : '상대 팀 선픽 (후공)') : '';
      let cls = '';
      let html;
      if (!d) {
        html = `내 픽 번호(1~6)를 고르면 차례가 저절로 바뀝니다 · 지금은 <b>${ti.target === 'ally' ? '아군' : '상대'} ${ti.nth}번째</b>`;
      } else if (ti.idx === state.slot - 1) {
        cls = 'mine';
        html = `<b>지금 내 ${state.slot}번 픽 차례</b> · ${mineLabel} — 아래 추천에서 고르세요`;
      } else if (ti.done) {
        cls = 'done';
        html = `양 팀 6픽이 다 찼습니다 · ${mineLabel} · 새 판으로 다시 시작`;
      } else {
        cls = ti.target;
        html = `지금 넣을 차례: <b>${ti.target === 'ally' ? '아군' : '상대'} ${ti.nth}번째</b> · ${mineLabel}`;
      }
      line.className = 'turn-line ' + cls;
      line.innerHTML = html;
    }

    if (!hint) return;
    if (!d) {
      hint.innerHTML = '내 픽 번호를 고르면 그 시점의 아군·상대 인원과 선픽/중반/막픽 가중치가 자동으로 맞춰집니다.';
      return;
    }
    const off = state.allies.length !== d.allies || state.enemies.length !== d.enemies;
    hint.innerHTML = `<b>${state.slot}번 픽</b> — ${d.first ? '우리 팀 선픽 (선공)' : '상대 팀 선픽 (후공)'} · ` +
      `${d.team}팀 ${d.nth}번째 · 아군 ${d.allies}·상대 ${d.enemies} 보고 뽑기 · ${PHASE_LABEL[d.phase]}` +
      (off ? ` <span class="warn">(지금 입력: 아군 ${state.allies.length}·상대 ${state.enemies.length})</span>` : '');
  }

  function renderSlots() {
    const banEl = $('banSlots');
    $('banCount').textContent = `${state.bans.length}/6`;
    let banHtml = state.bans.map((id, i) =>
      `<button type="button" class="slot-chip filled ban" data-act="rm-ban" data-i="${i}">${chip(id)} <span class="x">✕</span></button>`
    ).join('');
    if (state.bans.length < 6) banHtml += `<button type="button" class="slot-chip" data-act="add-ban"><span class="plus">+</span><span class="slot-nm">+ 밴</span></button>`;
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
            <button type="button" data-qban="${esc(r.id)}">밴</button>
          </div>`).join('');
    }

    const allyEl = $('allySlots');
    $('allyCount').textContent = `${state.allies.length}/2`;    let allyHtml = state.allies.map((id, i) =>
      `<button type="button" class="slot-chip filled ally" data-act="rm-ally" data-i="${i}">${chip(id)} <span class="x">✕</span></button>`
    ).join('');
    if (state.allies.length < 2) allyHtml += `<button type="button" class="slot-chip" data-act="add-ally"><span class="plus">+</span><span class="slot-nm">+ 아군</span></button>`;
    allyEl.innerHTML = allyHtml;

    const enemyEl = $('enemySlots');
    $('enemyCount').textContent = `${state.enemies.length}/3`;
    let enemyHtml = state.enemies.map((id, i) =>
      `<button type="button" class="slot-chip filled enemy" data-act="rm-enemy" data-i="${i}">${chip(id)} <span class="x">✕</span></button>`
    ).join('');
    if (state.enemies.length < 3) enemyHtml += `<button type="button" class="slot-chip" data-act="add-enemy"><span class="plus">+</span><span class="slot-nm">+ 상대</span></button>`;
    enemyEl.innerHTML = enemyHtml;

    document.querySelectorAll('[data-act="rm-ban"]').forEach(b => b.onclick = () => { state.bans.splice(+b.dataset.i, 1); renderAll(); });
    document.querySelectorAll('[data-act="rm-ally"]').forEach(b => b.onclick = () => { state.allies.splice(+b.dataset.i, 1); renderAll(); });
    document.querySelectorAll('[data-act="rm-enemy"]').forEach(b => b.onclick = () => { state.enemies.splice(+b.dataset.i, 1); renderAll(); });
    document.querySelectorAll('[data-act="add-ban"]').forEach(b => b.onclick = () => openModal('ban'));
    document.querySelectorAll('[data-act="add-ally"]').forEach(b => b.onclick = () => openModal('ally'));
    document.querySelectorAll('[data-act="add-enemy"]').forEach(b => b.onclick = () => openModal('enemy'));
    document.querySelectorAll('[data-qban]').forEach(b => b.onclick = () => {
      if (state.bans.length < 6 && state.bans.indexOf(b.dataset.qban) === -1) {
        state.bans.push(b.dataset.qban); renderAll(); afterBanChange();
      }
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

  // 플로팅 2단계: [아군 넣기 | 상대 넣기] — 메이저 원탭 그리드가 어느 팀에 꽂힐지 정한다.
  // 스네이크 순서(선공→후공→후공→선공→선공→후공)에 따라 **자동으로** 그 팀으로 바뀐다.
  // 손으로 누르면 그 턴만 덮어쓰고, 픽 수가 바뀌면 다시 자동 차례로 돌아간다.
  function renderPickTarget() {
    const ti = turnInfo();
    const key = turnKey();
    if (state.slot && !ti.done && state.targetOverride !== key) state.pickTarget = ti.target;
    const card = document.querySelector('.picks-card');
    if (card) card.dataset.target = state.pickTarget;
    const seg = $('pickTargetSeg');
    if (seg) seg.querySelectorAll('button').forEach(b => {
      const t = b.dataset.target === 'enemy' ? 'enemy' : 'ally';
      const isAuto = ti.target === t && state.targetOverride !== key;
      b.classList.toggle('active', t === state.pickTarget);
      b.classList.toggle('auto', isAuto);
      b.onclick = () => { state.pickTarget = t; state.targetOverride = key; renderAll(); };
    });
    const fs = $('floatSearch');
    if (fs) fs.placeholder = state.pickTarget === 'enemy' ? '상대 브롤러 이름 검색' : '아군 브롤러 이름 검색';
    // 인라인 검색 목록이 열려 있으면 대상(아군/상대)·이미 픽한 브롤러 표시를 같이 갱신한다.
    const ibox = $('floatSearchResults');
    if (ibox && !ibox.hidden && fs) renderInlineSearch(fs.value);
  }

  // 맵의 픽률×승률 상위 **17종**을 초상화 그리드로 + 18번째 칸은 검색 타일.
  // used 는 디밍, 슬롯이 차면 탭 무시. 6×3 = 18칸이 딱 맞는다.
  function renderMajor(kind, elId, limit) {
    const el = $(elId);
    if (!el || !model) return;
    const cur = model.mapById[state.mapId];
    const rows = E.majorMeta(model, cur.id, 17);
    const used = new Set([...state.bans, ...state.allies, ...state.enemies]);
    const slots = kind === 'ban' ? state.bans : kind === 'ally' ? state.allies : state.enemies;
    const full = slots.length >= limit;
    const head = kind === 'ban' ? '초상화 원탭 밴' : '초상화 원탭 픽';
    el.innerHTML =
      `<div class="major-head">메이저 메타 17 <span>${head} · 픽률×승률${full ? ' · 슬롯 가득 참' : ''}</span></div>` +
      `<div class="major-grid">` + rows.map(r => {
        const b = model.byId[r.id];
        const isUsed = used.has(r.id);
        return `<button type="button" class="mj ${isUsed ? 'used' : ''}" data-mj="${esc(r.id)}" data-mj-kind="${esc(kind)}"` +
          `${isUsed ? ' disabled aria-disabled="true"' : ''}` +
          ` title="${esc(b.ko)} · 맵 승률 ${r.wr.toFixed(1)}% · 픽률 ${r.share.toFixed(1)}%">` +
          `${portrait(b, 30)}<span class="mj-n">${esc(b.ko)}</span><span class="mj-w">${r.wr.toFixed(0)}%</span></button>`;
      }).join('') +
      `<button type="button" class="mj mj-search" data-mj-search="${esc(kind)}" title="이름으로 전체 109종에서 찾기">` +
      `<span class="mj-ico">${icon('search', 22)}</span><span class="mj-n">검색</span></button>` +
      `</div>`;
    el.querySelectorAll('[data-mj]').forEach(btn => {
      btn.onclick = () => addMajor(kind, limit, btn.dataset.mj);
    });
    // 검색 타일 — **어느 레이아웃·어느 팀이든** 109종 전체 선택 모달(초상화 · 역할군 필터 ·
    // 추천순/가나다 정렬)을 연다. 초상화 그리드는 이 맵 메이저 17종만 보여 주므로, 여기서
    // 전체 로스터를 훑는 경로가 없으면 비주류 브롤러는 이름을 정확히 알아야만 고를 수 있다.
    // (검색창 #floatSearch 에 **타이핑**하는 것은 그대로 인라인 소형 목록 — 큰 모달을 띄우지 않는다.)
    el.querySelectorAll('[data-mj-search]').forEach(btn => {
      btn.onclick = () => openModal(btn.dataset.mjSearch);
    });
  }

  function addMajor(kind, limit, id) {
    const slots = kind === 'ban' ? state.bans : kind === 'ally' ? state.allies : state.enemies;
    if (!slots || slots.length >= limit || slots.indexOf(id) !== -1) return;
    slots.push(id);
    renderAll();
    // 밴 6칸을 다 채우면 스텝 UI(모바일·플로팅)는 곧바로 '2 · 픽' 으로 넘어간다.
    if (kind === 'ban' && afterBanChange()) return;
    // 아군/상대가 "내 픽 번호"가 기대하는 수만큼 찾으면 알아서 추천으로 넘어간다.
    maybeAutoAdvance();
  }

  // ── 밴 6칸 완료 → '2 · 픽' 자동 전환 ───────────────────────────────────────
  // 모바일·플로팅은 한 번에 한 단계만 보이므로, 밴을 6개 다 채운 뒤에는 다음 단계로 넘겨
  // 주는 게 맞다(데스크톱은 좌우 2단이라 그대로 둔다).
  // 2026-12-10 복구: 모바일 단이 생기면서 플로팅에만 걸려 있던 규칙이 모바일에서 빠졌고,
  // 검색 모달 · 밴 TOP 3 · 추천 카드 '밴됨' 으로 채운 경우엔 아예 발동하지 않았다.
  // 이제 밴이 들어가는 모든 경로(초상화 원탭 · 밴 TOP 3 · 109종 모달 · 밴됨)가 이 함수를 부른다.
  function afterBanChange() {
    if (!isStepwise() || state.bans.length < 6 || state.step !== 1) return false;
    goStep(2);
    return state.step === 2;
  }

  // ── 기대 픽 수가 찾으면 자동으로 추천 화면 ─────────────────────────────
  // 내 픽 번호(1~6)는 그 시점의 아군·상대 인원을 정해 준다(DRAFT). 픽을 넣어 기대치가
  // 맞는 순간, 스텝 버튼을 따로 누르지 않아도 추천으로 넘어간다.
  let lastAutoKey = '';
  function maybeAutoAdvance() {
    if (!isCompact() || inputFocused() || !state.slot) return;
    const d = DRAFT[state.slot];
    if (!d) return;
    if (state.allies.length !== d.allies || state.enemies.length !== d.enemies) return;
    const key = state.slot + ':' + state.allies.length + ':' + state.enemies.length;
    if (key === lastAutoKey) return;
    lastAutoKey = key;
    if (state.step === 2) goStep(3);
    else if (state.step === 1) goStep(3);   // 밴만 하고 픽을 바로 넣은 경우
  }

  // 내 픽 번호를 박는 순간 — 그 번호가 기대하는 아군/상대 인원이 이미 찾았으면 바로 추천으로.
  // 1번은 내가 선픽 1번이라 앞선 픽이 없다(기대 0·0) — 번호만 박으면 바로 추천이 맞다.
  // (모바일·플로팅 어느 쪽이든 같은 규칙 — 대신 사용자는 언제든 '2 · 픽' 으로 돌아올 수 있다)
  function autoAdvanceOnSlot() {
    if (!isStepwise() || inputFocused()) return;
    const d = state.slot ? DRAFT[state.slot] : null;
    if (!d) return;
    if (state.allies.length !== d.allies || state.enemies.length !== d.enemies) return;
    if (state.step !== 3) goStep(3);
  }

  const PHASE_LABEL = { early: '선픽 1~2픽 기준', mid: '일반 3~4픽 기준', late: '막픽 5~6픽 기준' };

  function renderRecommendations() {
    const cur = model.mapById[state.mapId];
    const mine = state.poolMode === 'mine';
    const myIds = myPoolIds();
    const poolIds = mine ? myIds : undefined;
    const candidates = E.recommend(model, {
      mapId: cur.id,
      turn: state.phase === 'late' ? 'late' : 'early',
      bans: state.bans, allies: state.allies, enemies: state.enemies
    }, 3, { phase: state.phase, poolIds });

    // 플로팅(280px)에서는 팩트 한 줄을 접는다 — 바로 아래 1순위 카드가 같은 이름을 보여 주고,
    // 그 22px 를 운영법 버튼(높이 여유)에 준다. 추천이 없을 때(빈 풀 안내)는 그대로 보인다.
    document.body.classList.toggle('has-rec', candidates.length > 0);

    const ctx = [cur.ko];
    if (state.enemies.length) ctx.push(`상대 ${state.enemies.length}명 반영`);
    if (state.allies.length) ctx.push(`아군 ${state.allies.length}명 시너지`);
    ctx.push(mine ? `내 11렙 ${myIds.length}종` : '전체 109종');
    ctx.push(PHASE_LABEL[state.phase] || PHASE_LABEL.early);
    if (state.slot) ctx.push(`내 ${state.slot}번 픽`);
    $('recContext').textContent = ctx.join(' · ');

    // 실측 팩트 한 줄
    const best = candidates[0];
    const fact = $('factLine');
    if (!best) {
      fact.innerHTML = mine && myIds.length === 0
        ? `<div>내 11렙 풀이 비어 있습니다. 위 <b>태그</b>로 불러오거나 <b>풀 편집</b>에서 체크하세요.</div>`
        : `<div>이 맵·상황에 남은 픽이 없습니다. 밴/픽을 지우거나 <b>전체 109종</b>으로 바꿔 보세요.</div>`;
    } else {
      const st = best.stat;
      const wrTxt = st ? `이 맵 ${st.sm.toFixed(1)}%(${E.fmtSets(st.sets)})` : `전역 ${(model.byId[best.id] || {}).wr}%`;
      const cut = model.brawlers.length - myIds.length;
      const bestWr = st ? (st.raw != null ? st.raw : st.sm) : (model.byId[best.id] || {}).wr;
      const head = mine
        ? `11레벨 <b>${myIds.length}종</b> 중 최적 픽: <b>${esc(ko(best.id))}</b>` + (cut > 0 ? ` — 풀 밖 ${cut}종은 후보에서 뺐다` : '')
        : `전체 <b>${model.brawlers.length}종</b> 기준 최적 픽: <b>${esc(ko(best.id))}</b>`;
      const sub = `${wrTxt} · 상대 ${state.enemies.length}명 · 아군 ${state.allies.length}명 반영. ` +
        (bestWr < 50
          ? (mine ? '맵 실측 50% 미만 — 네 11렙 풀에서 가장 덜 나쁜 픽이다. 풀을 늘리면 더 나은 픽이 나온다.'
                  : '맵 실측 50% 미만 — 이 맵에서 이 픽은 데이터가 밀지 않는다.')
          : (mine ? '상황이 빡세도 네 11렙 풀에선 이게 최선이다.'
                  : '유튜버 티어표는 누가 밴되고 누가 먼저 뽑히는지 모른다. 이건 맵 실측이다.'));
      fact.innerHTML = `<div>${head}</div><div class="fact-sub">${esc(sub)}</div>`;
    }

    $('recList').innerHTML = candidates.map((item, idx) => {
      const b = model.byId[item.id];
      const reasonTags = item.reasons.slice(0, 3).map(r => `<span class="reason-pill">✓ ${esc(r)}</span>`).join('');
      const warnTags = item.warns.slice(0, 1).map(w => `<span class="reason-pill warn">! ${esc(w)}</span>`).join('');
      const build = b.build || ['추천 스타파워', '추천 가젯'];
      const slots = buildSlots(b);
      const lvTag = (mine ? `<span class="lv">11렙</span>` : '') +
        (state.free.indexOf(item.id) !== -1 && state.pool.indexOf(item.id) === -1
          ? `<span class="lv free" title="경쟁전 이달의 무료 만렙">무료</span>` : '');
      const own = state.owned[b.id];
      const ownPill = Array.isArray(own)
        ? `<span class="build-pill"><b>내 보유</b> 스타파워 ${own[0]}/2 · 가젯 ${own[1]}/2</span>` : '';
      // 어거지 추천 — 이 맵 실측(원값) 승률이 50.0% 미만인데도 목록에 올라온 경우.
      // 내 11렙 풀/밴 때문에 선택지가 좁아진 결과라면 그 사실을 숨기지 않고 배지로 붙인다.
      const statWr = item.stat ? (item.stat.raw != null ? item.stat.raw : item.stat.sm) : null;
      const effWr = statWr != null ? statWr : b.wr;
      const under = effWr < 50.0;
      const underdog = under
        ? `<div class="underdog">어거지 추천 (맵 승률 ${effWr.toFixed(1)}%)` +
          `<span class="underdog-sub">${mine ? '내 11렙 풀 안에서 어쩔 수 없이 고른 차선책' : '이 맵 실측 50% 미만 — 데이터가 밀지 않는다'}</span></div>`
        : '';
      // 플레이스타일 설명은 모든 순위에서 **기본 접힘**이다(2026-12-10 개편).
      // 접힌 만큼의 자리를 스파/가젯 아이콘·큰 글자(.rec-builds)에 준다.
      // 버튼(운영법 보기)이나 카드 탭으로 펼치고, 다시 누르면 접힌다.
      const open = !!state.recOpen[item.id];
      const tipId = `ps-${idx}`;
      // 1순위는 '운영법 보기', 2·3순위는 빌드 줄 끝의 좁은 자리라 '운영법'. (플로팅은 화살표만)
      const tipClosed = idx === 0 ? '운영법 보기' : '운영법';
      const tipLabel = open ? '접기' : tipClosed;
      const tipBtn = `<button type="button" class="rec-tip-btn${open ? ' open' : ''}" data-rec-more="${esc(item.id)}"` +
        ` aria-expanded="${open ? 'true' : 'false'}" aria-controls="${tipId}" aria-label="${tipLabel}" title="${tipLabel}">` +
        `<span class="rtb-label" data-closed="${tipClosed}">${tipLabel}</span>${icon('chevron', 14)}</button>`;
      return `
        <article class="rec-card ${idx === 0 ? 'top1' : ''} ${under ? 'under' : ''}${open ? ' open' : ''}" data-rec-id="${esc(item.id)}" data-rec-wr="${effWr.toFixed(1)}">
          <div class="rec-top">
            <div class="rec-face">${portrait(b, 52)}</div>
            <div class="rec-id">
              <div class="rec-name">${esc(b.ko)}${lvTag}</div>
              <div class="rec-sub">${esc(b.role)} · ${esc(b.tier)}</div>
            </div>
            <div class="rec-tail">
              <div class="rec-score" title="이 맵 실측 승률 ${effWr.toFixed(1)}%">
                <span class="rs-lbl">추천도</span><span class="rs-v">${item.fitPct}%</span>
              </div>
              <button type="button" class="rec-ban" data-rec-ban="${esc(item.id)}" title="실제로 밴된 브롤러라면 눌러서 밴에 넣고 바로 재계산">밴됨</button>
            </div>
          </div>
          ${buildRow(b, slots, build, tipBtn)}
          <div class="rec-meta">
            ${reasonTags || `<span class="reason-pill">전역 승률 ${b.wr}%</span>`}
            ${warnTags}
            ${ownPill}
          </div>
          ${underdog}
          <div class="rec-tip" id="${tipId}" aria-hidden="${open ? 'false' : 'true'}">
            <div class="rec-tip-clip">
              <div class="playstyle-box">
                <div class="ps-title">플레이스타일 제안 · ${esc(cur.ko)} (만렙 기준)</div>
                <div class="ps-text">${esc(item.tip || item.tactic || b.style || '')}</div>
              </div>
            </div>
          </div>
        </article>`;
    }).join('');

    // 추천 카드의 '밴됨' — 이 브롤러가 실제로 밴된 상태면 한 번 눌러 밴 슬롯에 넣고 바로 재계산.
    // 2·3순위 카드는 탭하면 펼쳐지므로, 밴됨 클릭이 펼침 토글로 번지지 않게 여기서 끊는다.
    $('recList').querySelectorAll('[data-rec-ban]').forEach(btn => {
      btn.onclick = (e) => {
        if (e && e.stopPropagation) e.stopPropagation();
        banFromRec(btn.dataset.recBan);
      };
    });

    // 펼침 — 카드의 '운영법 보기' 버튼이 열고 닫는다. 모바일·플로팅에서는 카드 자체를
    // 탭해도 같은 일이 일어난다(버튼이 작은 화면에서 작아 보이는 것을 보완).
    $('recList').querySelectorAll('.rec-card').forEach(card => {
      const more = card.querySelector('[data-rec-more]');
      if (more) {
        more.onclick = (e) => {
          if (e && e.stopPropagation) e.stopPropagation();
          toggleRecCard(card);
        };
      }
      card.addEventListener('click', (e) => {
        if (!isStepwise()) return;                 // 넓은 화면은 버튼으로만 (카드 오탭 방지)
        const t = e.target;
        if (t && t.closest && t.closest('[data-rec-ban], [data-rec-more]')) return;   // 각자 뜻이 있다
        toggleRecCard(card);
      });
    });

    const trioNames = cur.trio.map(id => ko(id)).join(' · ');
    $('trioBox').innerHTML = `
      <strong>${esc(cur.ko)} 실측 승률 상위 3인 조합:</strong> ${esc(trioNames)}
      <div>역할이 겹치지 않게 묶은 실측 조합입니다. 밴이 열렸다면 위 1·2순위 픽으로 역할을 대신하세요.</div>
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
    setStatus(`${ko(id)} 밴 — 추천을 다시 계산했습니다.`);
    setTimeout(() => { if ($('loadStatus').textContent.indexOf('밴 —') !== -1) setStatus(''); }, 1800);
    renderAll();
    afterBanChange();
  }

  // ── 추천 카드 펼치기 / 접기 ───────────────────────────────────────────────
  // 카드를 다시 그리지 않고 클래스만 바꾼다 — 다시 그리면 스크롤이 튀고 애니메이션도 끊긴다.
  // 상태는 state.recOpen[브롤러ID] 에 남겨 밴·픽 변경으로 재렌더돼도 펼친 카드는 유지된다.
  // 펼침은 CSS grid-template-rows 0fr↔1fr 로 부드럽게 — 접힌 상태의 높이는 0이다.
  function toggleRecCard(card) {
    if (!card) return;
    const id = card.dataset.recId;
    if (!id) return;
    const on = !state.recOpen[id];
    if (on) state.recOpen[id] = true; else delete state.recOpen[id];
    card.classList.toggle('open', on);
    const more = card.querySelector('[data-rec-more]');
    if (more) {
      const lab = more.querySelector('.rtb-label');
      const label = on ? '접기' : ((lab && lab.dataset.closed) || '운영법 보기');
      more.setAttribute('aria-expanded', on ? 'true' : 'false');
      more.setAttribute('aria-label', label);
      more.setAttribute('title', label);
      more.classList.toggle('up', on);
      if (lab) lab.textContent = label;
    }
    const tip = card.querySelector('.rec-tip');
    if (tip) tip.setAttribute('aria-hidden', on ? 'false' : 'true');
  }

  // ── 모달 ────────────────────────────────────────────────────────────────
  function openModal(targetType, initialSearch) {
    state.modalTarget = targetType;
    state.search = String(initialSearch || '');
    state.roleFilter = '전체';
    $('searchInput').value = state.search;
    const titles = { ban: '밴 브롤러 선택', ally: '아군 픽 선택', enemy: '상대 픽 선택' };
    $('modalTitle').textContent = titles[targetType];
    renderModalContent();
    $('modalBackdrop').classList.add('open');
    // 자동 포커스는 마우스·트랙패드가 있는 화면에서만. 손가락 기기에서는 키보드가 목록을
    // 덮고, 포커스 때문에 화면이 위로 튀어 오른다.
    const finePointer = (() => { try { return window.matchMedia('(pointer: fine)').matches; } catch (e) { return false; } })();
    setTimeout(() => {
      if (finePointer && !isCompact() && !state.search && !inputFocused()) $('searchInput').focus();
    }, 60);
  }

  function closeModal() {
    $('modalBackdrop').classList.remove('open');
    // 검색창에 초점이 남아 있으면 "입력 중"으로 보여 단계 자동 전환이 막힌다 — 닫을 때 푼다.
    const si = $('searchInput');
    if (si && document.activeElement === si) { try { si.blur(); } catch (e) {} }
  }

  // 검색 중(또는 플로팅에서 검색창에 포커스 중)에는 상단 메이저 메타 18 그리드를 접어
  // 검색 결과를 모달 맨 위로 올린다. 검색어가 비면 다시 보인다.
  function syncModalMajor() {
    const el = $('modalMajor');
    if (!el) return;
    const typing = state.search.trim().length > 0 || (state.searchFocus && isCompact());
    el.style.display = typing ? 'none' : '';
  }

  // 모달 열기/정렬·역할 변경 = 전체 다시 그리기. 글자 입력은 목록만(renderModalList) —
  // 검색창 자신과 칩 DOM 을 건드리지 않아야 키보드·포커스가 안 튕긴다.
  function renderModalContent() {
    renderModalMajor();
    syncModalMajor();
    renderModalControls();
    renderModalList();
  }

  function renderModalControls() {
    const sortSeg = $('sortSeg');
    if (sortSeg) sortSeg.querySelectorAll('button').forEach(b => {
      b.classList.toggle('active', b.dataset.sort === state.sort);
      b.onclick = () => { state.sort = b.dataset.sort; renderModalList(); };
    });
    const rf = $('roleFilters');
    rf.innerHTML = model.meta.roles.map(r =>
      `<button type="button" class="role-chip ${r === state.roleFilter ? 'active' : ''}" data-role="${esc(r)}">${esc(r)}</button>`
    ).join('');
    rf.querySelectorAll('button').forEach(btn => {
      btn.onclick = () => { state.roleFilter = btn.dataset.role; renderModalList(); };
    });
  }

  // keep=true 면 목록 스크롤을 유지한다. 검색어·정렬·역할이 바뀌면 결과가 달라지므로
  // 맨 위로 올린다(보던 자리를 유지하면 결과가 화면 밖에 생긴다).
  function renderModalList(keep) {
    const used = new Set([...state.bans, ...state.allies, ...state.enemies]);
    const q = state.search.trim().toLowerCase();
    const cur = model.mapById[state.mapId];
    const pool = new Set(state.pool);

    const roleOrder = (model.meta.roles || []);
    const roleIdx = (r) => { const i = roleOrder.indexOf(r); return i === -1 ? roleOrder.length : i; };
    const mapSm = (b) => { const s = E.mapWrOf(model, b.id, cur.id); return s ? s.sm : b.wr; };
    const cmp = {
      // 추천순 — 이 맵 실측 승률(소표본 보정) 순, 기본값
      reco: (a, b) => mapSm(b) - mapSm(a),
      // 가나다 — 한글 이름 로케일 순
      korean: (a, b) => String(a.ko).localeCompare(String(b.ko), 'ko') || mapSm(b) - mapSm(a),
      // 역할군 — 전체/탱커/… 순으로 묶고 그 안에서 맵 승률 순
      role: (a, b) => (roleIdx(a.role) - roleIdx(b.role)) || (mapSm(b) - mapSm(a)) || String(a.ko).localeCompare(String(b.ko), 'ko')
    }[state.sort] || ((a, b) => mapSm(b) - mapSm(a));
    const list = model.brawlers.filter(b => {
      if (state.roleFilter !== '전체' && b.role !== state.roleFilter) return false;
      if (state.search && !searchHit(b.id, state.search)) return false;
      return true;
    }).sort(cmp);

    const grid = $('brawlerGrid');
    const keepTop = (keep && grid) ? grid.scrollTop : 0;
    grid.innerHTML = list.map(b => {
      const isUsed = used.has(b.id);
      const st = E.mapWrOf(model, b.id, cur.id);
      const isMapTop = cur.top.includes(b.id);
      const tag = isMapTop
        ? `맵추천 ${st ? st.sm.toFixed(1) + '%' : ''}`
        : `${b.role} · ${b.tier}`;
      const outOfPool = state.poolMode === 'mine' && !pool.has(b.id) ? ' · 11렙 밖' : '';
      return `
        <button type="button" class="b-item ${isUsed ? 'disabled' : ''}" data-id="${esc(b.id)}">
          ${portrait(b, 34)}
          <div class="b-name">${esc(b.ko)}</div>
          <div class="b-meta ${isMapTop ? 'tier-s' : ''}">${esc(tag + outOfPool)}</div>
        </button>`;
    }).join('');

    grid.scrollTop = keepTop;
    grid.querySelectorAll('button').forEach(btn => {
      btn.onclick = () => {
        const id = btn.dataset.id;
        if (state.modalTarget === 'ban' && state.bans.length < 6) state.bans.push(id);
        if (state.modalTarget === 'ally' && state.allies.length < 2) state.allies.push(id);
        if (state.modalTarget === 'enemy' && state.enemies.length < 3) state.enemies.push(id);
        closeModal();
        renderAll();
        afterBanChange();
        maybeAutoAdvance();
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
      `<div class="major-head">${esc(cur.ko)} 메이저 메타 18 <span>픽률×승률 · 원탭</span></div>` +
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
  // 검색 별칭 — 공식 한국어명과 달리 사람들이 더 많이 쓰는 이름. 한쪽으로만 찾히면
  // "없는 브롤러"로 보이므로 어느 쪽으로 처도 같은 브롤러가 나오게 한다.
  //   선더 프로그 ↔ 썬더 프로그 (official: Thunder Frogs)
  const SEARCH_ALIAS = {
    'Thunder Frogs': ['썬더 프로그', '썬더프로그', 'thunder frog']
  };
  function buildSearchIndex() {
    model.brawlers.forEach(b => {
      const alias = SEARCH_ALIAS[b.id] || [];
      const text = [b.ko, b.name, b.id, b.slug].concat(alias).filter(Boolean).join(' ');
      SEARCH_INDEX[b.id] = { jamo: decompose(text), cho: initials(b.ko + ' ' + b.name + ' ' + alias.join(' ')) };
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

  // ── 소형(플로팅·모바일) 인라인 검색 ────────────────────────────────
  // 예전에는 #floatSearch 에 한 글자만 쳐도 109종 큰 모달이 떴다 — 팝업 창에서는 화면을
  // 다 덮어 버렸다. 이제는 검색창 바로 아래에 작은 목록(최대 8줄)만 띄우고, 한 번 누르면
  // 지금 팀(아군/상대) 슬롯에 바로 넣는다. 이미 밴·픽된 브롤러는 디밍하고 누를 수 없게 한다.
  const INLINE_MAX = 8;
  function inlineTarget() {
    const target = state.pickTarget === 'enemy' ? 'enemy' : 'ally';
    const slots = target === 'enemy' ? state.enemies : state.allies;
    return { target: target, limit: target === 'enemy' ? 3 : 2, slots: slots };
  }

  function renderInlineSearch(raw) {
    const box = $('floatSearchResults');
    if (!box) return;
    const q = String(raw == null ? '' : raw);
    if (!model || !q.trim()) { box.hidden = true; box.innerHTML = ''; return; }
    const t = inlineTarget();
    const used = new Set([...state.bans, ...state.allies, ...state.enemies]);
    const cur = model.mapById[state.mapId];
    const term = q.trim();
    const qd = decompose(term);
    const hits = model.brawlers.filter(b => searchHit(b.id, q)).map(b => {
      const st = E.mapWrOf(model, b.id, cur.id);
      const name = String(b.ko || '');
      const en = String(b.name || '');
      return {
        b: b,
        wr: st ? st.sm : b.wr,
        used: used.has(b.id),
        exact: name === term || en.toLowerCase() === term.toLowerCase(),
        prefix: name.indexOf(term) === 0 || (!!qd && decompose(name).indexOf(qd) === 0),
        role: b.role || ''
      };
    }).sort((a, b) => (a.used - b.used) || (b.exact - a.exact) || (b.prefix - a.prefix) || (b.wr - a.wr));

    const full = t.slots.length >= t.limit;
    const view = hits.slice(0, INLINE_MAX);
    box.innerHTML = view.map(h => {
      const off = h.used || full;
      const label = h.used ? '이미 픽'
        : full ? '칸이 다 참'
          : (t.target === 'enemy' ? '상대 픽' : '아군 픽');
      return `<button type="button" class="ih ${off ? 'off' : ''}" data-inline-id="${esc(h.b.id)}"` +
        `${off ? ' disabled aria-disabled="true"' : ''}>` +
        `${portrait(h.b, 30)}<span class="ih-n">${esc(h.b.ko)}</span>` +
        `<span class="ih-m">${esc(h.role)} · ${h.wr.toFixed(1)}%</span>` +
        `<span class="ih-a">${label}</span></button>`;
    }).join('') + (hits.length ? (hits.length > INLINE_MAX
      ? `<div class="ih-more">일치 ${hits.length}종 · ${INLINE_MAX}종까지만 보입니다</div>` : '')
      : `<div class="ih-more">일치하는 브롤러가 없습니다</div>`);
    box.hidden = false;
    // 키보드가 올라와도 목록이 보이게 — 남은 보이는 높이에 맞춰 목록만 줄인다.
    // 검색창이 화면 아래쪽이면(목록이 들어갈 자리가 없으면) 입력칸 **위로** 편다.
    try {
      const vv = window.visualViewport;
      const vh = vv ? vv.height : window.innerHeight;
      const r = $('floatSearch').getBoundingClientRect();
      const below = Math.round(vh - r.bottom - 10);
      const above = Math.round(r.top - (isCompact() ? 8 : 60));
      const up = below < 200 && above > below;
      box.classList.toggle('up', up);
      const avail = up ? above : below;
      box.style.maxHeight = Math.max(120, Math.min(340, avail)) + 'px';
    } catch (e) {}
    box.querySelectorAll('[data-inline-id]').forEach(btn => {
      btn.onclick = () => addFromInline(btn.dataset.inlineId);
    });
  }

  function addFromInline(id) {
    if (!model || !model.byId[id]) return;
    const t = inlineTarget();
    if (t.slots.length >= t.limit || t.slots.indexOf(id) !== -1) return;
    addMajor(t.target, t.limit, id);
    clearInlineSearch(true);
  }

  function clearInlineSearch(keepFocus) {
    const inp = $('floatSearch'), box = $('floatSearchResults');
    if (inp) {
      inp.value = '';
      try { if (keepFocus) inp.focus(); else inp.blur(); } catch (e) {}
    }
    if (box) { box.hidden = true; box.innerHTML = ''; box.style.maxHeight = ''; }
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

  // 태그 정규화 — '#ABC123', 'abc123', 그리고 친구 초대 링크/쿼리 통째 붙여넣기까지 받는다.
  //   https://link.brawlstars.com/invite/friend/kr?tag=ABC123&token=...  →  ABC123
  // token 은 버린다(서버로도 보내지 않는다). 브롤스타즈 태그는 O 를 쓰지 않으므로 O→0.
  function normTag(raw) {
    let s = String(raw == null ? '' : raw).trim();
    const m = s.match(/[?&]tag=([^&#\s]+)/i);
    if (m) {
      s = m[1];
    } else if (/^https?:\/\//i.test(s) || /^link\./i.test(s)) {
      try { s = new URL(s, location.href).searchParams.get('tag') || ''; } catch (e) { s = ''; }
    }
    try { s = decodeURIComponent(s); } catch (e) { /* % 가 깨진 입력은 그대로 둔다 */ }
    return s.replace(/^#/, '').replace(/\s+/g, '').toUpperCase().replace(/O/g, '0');
  }

  // QR/텍스트에서 태그만 뽑기 — tag= 도, '#TAG' 도, 맨 태그도 받는다.
  function tagFromText(text) {
    const t = normTag(text);
    return /^[0-9A-Z]{6,14}$/.test(t) ? t : '';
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

  // ── 태그 입력칸(히어로·설정 시트 두 곳) ─────────────────────────────
  function tagInputs() {
    return ['tagInput', 'tagInput2'].map(id => $(id)).filter(Boolean);
  }
  function activeTagInput() {
    const list = tagInputs();
    const focused = list.filter(el => el === document.activeElement)[0];
    if (focused) return focused;
    // 사용자가 마지막으로 만진 입력칸(같은 값이 아니라 그 칸에 새로 친 태그를 쓴다)
    if (state.lastTagInput && state.lastTagInput.isConnected) return state.lastTagInput;
    // 없으면 값이 들어 있는 칸을 찾는다(히어로·설정 시트 둘 중 하나).
    const withValue = list.filter(el => String(el.value || '').trim())[0];
    if (withValue) return withValue;
    const panel = $('poolPanel');
    const open = panel && panel.style.display !== 'none';
    return (open ? $('tagInput2') : $('tagInput')) || list[0] || null;
  }

  // 내 풀이 잡혔는가(태그 또는 저장된 11렙 풀이 있으면 '설정됨')
  function poolConfigured() {
    return state.pool.length > 0 || !!state.tag;
  }

  // 새로고침 — 바깥 요약 바의 유일한 주얻벽션.
  //   태그가 있으면 11렙 풀을 다시 조회(새로 산·올린 상글 반영),
  //   없으면 데이터(meta.json)를 다시 읽는다. 서비스워커가 있으면 업데이트도 확인한다.
  async function refreshPool() {
    if (state.tag) {
      await loadTag();
      if (!state.tagStatus || state.tagStatusKind === 'err') return;
      state.tagStatus = '새로고침 됨 — ' + state.tagStatus;
    } else {
      await load();
    }
    try {
      const reg = navigator.serviceWorker && (await navigator.serviceWorker.getRegistration());
      if (reg) reg.update();
    } catch (e) {}
  }

  function openPoolPanel(on) {
    const panel = $('poolPanel');
    if (!panel) return;
    panel.style.display = on ? 'block' : 'none';
    if (on) {
      renderPool();
      syncViewport();
    }
  }

  async function loadTag() {
    // 입력창에 친구 초대 링크를 통째로 붙였어도 여기서 tag= 만 뽑아 쓴다.
    const inputEl = activeTagInput();
    if (inputEl && String(inputEl.value || '').trim()) state.tag = normTag(inputEl.value);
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

  // ── QR 스샷 · 친구 초대 링크 → 태그 ──────────────────────────────────────
  // 브롤스타즈 '내 QR 코드' 는 https://link.brawlstars.com/invite/friend/kr?tag=<TAG>&token=<TOKEN>.
  // 판독은 브라우저 안에서만 하고(서버 전송 없음), token 은 버리고 tag 만 쓴다.
  function setQrStatus(msg, isErr, ok) {
    const el = $('qrStatus');
    if (!el) return;
    el.textContent = msg || '';
    el.className = 'pool-status ' + (isErr ? 'err' : ok ? 'ok' : '');
  }

  function loadImageFromUrl(src) {
    return new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => res(img);
      img.onerror = () => rej(new Error('이미지를 열 수 없습니다'));
      img.src = src;
    });
  }

  // 1) BarcodeDetector(안드로이드 크롬) → 2) jsQR 폴백(iOS Safari 등)
  async function decodeQr(blob) {
    if (!blob) return '';
    if ('BarcodeDetector' in window) {
      try {
        const det = new window.BarcodeDetector({ formats: ['qr_code'] });
        const bmp = await createImageBitmap(blob);
        const hit = await det.detect(bmp);
        if (bmp && bmp.close) bmp.close();
        if (hit && hit.length && hit[0].rawValue) return String(hit[0].rawValue);
      } catch (e) { /* 미지원 포맷·권한 → jsQR 로 */ }
    }
    if (typeof window.jsQR !== 'function') return '';
    const url = URL.createObjectURL(blob);
    try {
      const img = await loadImageFromUrl(url);
      const max = 900;
      const scale = Math.min(1, max / Math.max(img.width || 1, img.height || 1));
      const w = Math.max(1, Math.round((img.width || 1) * scale));
      const h = Math.max(1, Math.round((img.height || 1) * scale));
      const cv = document.createElement('canvas');
      cv.width = w; cv.height = h;
      const cx = cv.getContext('2d', { willReadFrequently: true });
      if (!cx) return '';
      cx.drawImage(img, 0, 0, w, h);
      const px = cx.getImageData(0, 0, w, h);
      const found = window.jsQR(px.data, w, h, { inversionAttempts: 'attemptBoth' });
      return found && found.data ? String(found.data) : '';
    } catch (e) {
      return '';
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  // 이미지 → QR 문자열 → 태그 → 바로 조회까지. 실패하면 이유를 친절하게 남긴다.
  async function loadQrImage(blob, via) {
    if (!blob) { setQrStatus('이미지를 찾지 못했습니다 — QR 파일을 다시 올려 주세요.', true); return; }
    setQrStatus('QR 판독 중… (이 브라우저 안에서만 처리하고 이미지는 서버로 안 보냅니다)');
    const text = await decodeQr(blob);
    const tag = tagFromText(text);
    if (!tag) {
      setQrStatus('QR을 못 읽었습니다 — 브롤스타즈 “내 QR 코드” 화면을 크게 캡처해 다시 올려 주세요.', true);
      return;
    }
    state.tag = tag;
    localStorage.setItem(LS.tag, tag);
    const ti = $('tagInput');
    if (ti) ti.value = tag;
    setQrStatus(`QR에서 태그 ${tag} 를 찾았습니다 (${via || 'QR'}) — 바로 조회합니다.`, false, true);
    await loadTag();
  }

  // 태그 시트를 올리고 내린다(플로팅 전용 — 넓은 화면은 카드 그대로).
  // 설정(풀 편집·무료 만렙)은 여기서도 자동으로 펼치지 않는다 — [⚙ 설정] 을 눌러야 열린다.
  function openPoolSheet(on) {
    document.body.classList.toggle('pool-sheet', !!on);
    if (on) renderPool();
  }

  // ── 헬퍼 ────────────────────────────────────────────────────────────────
  function $(id) { return document.getElementById(id); }
  function ko(id) { const b = model.byId[id]; return b ? b.ko : id; }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
  }

  // 단색 SVG 아이콘 — 이모지 대신 쓰는 최소한의 기호. 획은 1.6px 로 통일한다.
  const ICON = {
    search: '<circle cx="11" cy="11" r="7"/><path d="M16.3 16.3 21 21"/>',
    ban: '<circle cx="12" cy="12" r="8.5"/><path d="M5.4 5.4 18.6 18.6"/>',
    star: '<path d="m12 3.2 2.7 5.5 6.1.9-4.4 4.3 1 6.1L12 17.1l-5.4 2.9 1-6.1L3.2 9.6l6.1-.9Z"/>',
    bolt: '<path d="M13 2.5 5 13.5h6l-1 8 8-11h-6z"/>',
    // 카드 펼침 화살표 — 펼치면 CSS 가 180° 돌린다
    chevron: '<path d="m6 9.5 6 6 6-6"/>'
  };
  function icon(name, size) {
    const s = size || 18;
    return `<svg class="ic" viewBox="0 0 24 24" width="${s}" height="${s}" fill="none" stroke="currentColor"` +
      ` stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[name] || ''}</svg>`;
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
    return b ? `${portrait(b, 22)}<span class="slot-nm">${esc(b.ko)}</span>`
      : `<span class="slot-nm">${esc(id)}</span>`;
  }

  // 스파/가젯 전용 줄 — 아이콘 + 자리 배지(1스파/2가젯) + 이름.
  // b.sp / b.gd 는 meta.json 의 아이콘 ID 배열이고, 게임 안 1·2번 자리 순서다
  // (tools/build-meta.mjs 가 brawlapi 의 starPowers/gadgets 배열과 대조해 채운다).
  // 아이콘은 assets/builds/{star|gadget}/{id}.png 로컬 우선, 실패하면 brawlify regular CDN.
  function buildCell(kind, slot, name, ids) {
    const word = kind === 'star' ? '스파' : '가젯';
    const list = Array.isArray(ids) ? ids : [];
    // 자리 번호 그대로 찾는다 — 배열에 그 자리가 없으면(신규·미공개) 글리프로 둔다.
    // (엉뚱한 자리 아이콘을 붙이느니 아이콘을 비우는 편이 낫다)
    const id = list[(slot || 1) - 1];
    const folder = kind === 'star' ? 'star' : 'gadget';
    const dir = kind === 'star' ? 'star-powers' : 'gadgets';
    // 아이콘이 없거나(신규 브롤러) 로컬·CDN 둘 다 실패하면 글리프가 남는다 — 깨진 이미지 없음.
    // 글리프를 먼저 깔고 이미지가 로드되면 숨긴다(onload). 실패하면 이미지만 빠진다.
    const glyph = icon(kind === 'star' ? 'star' : 'bolt', 18);
    const img = id
      ? `<img class="rb-img" src="assets/builds/${folder}/${id}.png" alt="" width="26" height="26"` +
        ` loading="lazy" decoding="async" data-cdn="https://cdn.brawlify.com/${dir}/regular/${id}.png"` +
        ` onload="var g=this.previousElementSibling;if(g)g.style.display='none'"` +
        ` onerror="if(!this.dataset.fb){this.dataset.fb=1;this.src=this.dataset.cdn}else{this.remove()}">`
      : '';
    return `<div class="rec-build" data-kind="${kind}">` +
      `<span class="rb-ico">${glyph}${img}</span>` +
      `<span class="rb-txt"><span class="rb-slot">${slot}${word}</span>` +
      `<span class="rb-name" title="${esc(name)}">${esc(name)}</span></span>` +
      `</div>`;
  }
  // 운영법 버튼은 빌드 줄 안에 둔다 — 모바일·플로팅 2·3순위에서는 같은 줄 끝의 작은 칩,
  // 1순위·데스크톱에서는 빌드 줄 아래 한 줄을 차지한다(높이 여유가 있는 곳).
  function buildRow(b, slots, build, tipBtn) {
    return `<div class="rec-builds">` +
      buildCell('star', slots.star, build[0], b.sp) +
      buildCell('gadget', slots.gadget, build[1], b.gd) +
      tipBtn +
      `</div>`;
  }

  // ── 화면 세 단(플로팅 · 모바일 · 데스크톱) ────────────────────────────────
  // 폭 420px 이하면 무조건 초압축하던 예전 규칙은 폰(360~430px)에서도 280px 용 밀도를
  // 강제해 답답했다. 이제는 팝업 미니창(≤340 폭 · ≤580 높이)만 플로팅이고, 폰은
  // 같은 1·2·3 스텝을 큼직하게 보는 '모바일' 이다. 레이아웃은 applyCompact() 가
  // 다시 그리기 직전에 한 번만 판정해 `layout` 에 남긴다 — 키보드가 올라와 높이가
  // 잠깐 줄어도 도중에 판정이 바뀌지 않는다.
  let layout = 'desktop';
  function computeLayout() {
    if (state.compact === true) return 'float';
    const w = window.innerWidth || 0;
    const h = window.innerHeight || 0;
    if (w >= 901) return 'desktop';
    if (state.compact === false) return 'mobile';
    if (w <= FLOAT_MAX_W || h <= FLOAT_MAX_H) return 'float';
    return w <= MOBILE_MAX_W ? 'mobile' : 'desktop';
  }
  function isCompact() { return layout === 'float'; }
  function isMobile() { return layout === 'mobile'; }
  // 스텝(카드 넘기기)을 쓰는 화면 — 플로팅·모바일 둘 다
  function isStepwise() { return layout !== 'desktop'; }

  // ── 키보드·뷰포트 ───────────────────────────────────────────────────────
  // 소프트웨어 키보드가 올라오면 보이는 영역(visualViewport)만 줄어든다. 그때 layout 을
  // 다시 판정하거나 다시 그리면 포커스/키보드가 튕긴다. 그래서 여기서는 CSS 변수와
  // body 클래스만 갱늨한다 — DOM 재렌더·모드 재판정 금지.
  const raf = (fn) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(fn) : setTimeout(fn, 0));
  function inputFocused() {
    const a = document.activeElement;
    if (!a) return false;
    const t = (a.tagName || '').toLowerCase();
    return t === 'input' || t === 'textarea' || t === 'select' || a.isContentEditable === true;
  }
  let vvTimer = 0;
  let listRaf = 0;
  // 마지막으로 "손으로" 스크롤한 시각 — 렌더 뒤 스크롤 복원이 사용자 스크롤을 방해하지 않게.
  let physicalScrollAt = 0;
  // 렌더 뒤 복원 예약을 무효로 만드는 토큰 — 단계 이동처럼 의도적으로 스크롤할 때 올린다.
  let scrollToken = 0;
  // 손으로 굴리기 시작하면 예약된 복원을 **즉시 취소**한다(사용자 스크롤이 앱에 되돌려지지 않게).
  // 휠·터치 스크롤만 본다 — 탭(pointerdown)까지 보면 버튼을 누를 때마다 복원이 꺼져 화면이 튄다.
  ['wheel', 'touchmove'].forEach(ev => window.addEventListener(ev, () => {
    physicalScrollAt = Date.now();
    scrollToken++;
  }, { passive: true }));
  function syncViewport() {
    if (vvTimer) return;
    vvTimer = raf(() => {
      vvTimer = 0;
      const vv = window.visualViewport;
      const h = Math.round(vv ? vv.height : window.innerHeight);
      const top = Math.round(vv ? vv.offsetTop : 0);
      const layoutH = Math.round(window.innerHeight);
      const root = document.documentElement;
      root.style.setProperty('--vvh', h + 'px');
      root.style.setProperty('--vv-top', top + 'px');
      // 키보드가 덮은 높이 > 100px 이거나, 보이는 영역 자체가 매우 낮으면(= 키보드·작은 창)
      const kb = (layoutH - h > 100) || h < 440;
      document.body.classList.toggle('kb-open', kb);
      document.body.classList.toggle('kb-focus', inputFocused());
    });
  }

  // 키보드가 올라와 있는 동안에는 레이아웃(플로팅 모드)을 바꾸지 않는다 —
  // 바꾸면 바로 그 순간 카드가 재배치되고 키보드가 닫힌다.
  let pendingCompact = false;
  function applyCompact(force) {
    if (!force && inputFocused()) { pendingCompact = true; return; }
    pendingCompact = false;
    layout = computeLayout();
    const on = layout === 'float';
    document.body.classList.toggle('compact', on);
    document.body.classList.toggle('mobile', layout === 'mobile');
    document.body.dataset.layout = layout;
    document.body.dataset.step = String(state.step);
    if (!on) document.body.classList.remove('pool-sheet');
    closeHelp();
    const btn = $('btnCompact');
    if (btn) btn.classList.toggle('on', on);
    const poolBtn = $('btnPool');
    if (poolBtn) poolBtn.classList.toggle('on', document.body.classList.contains('pool-sheet'));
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
    // 키보드가 올라와 있는 동안 단계를 바꾸면 포커스가 날아간다 — 그때는 막는다.
    if (inputFocused()) return;
    state.step = s;
    closeHelp();
    renderSteps();
    // 단계 카드는 한 장만 보이므로 바뀌면 맨 위부터 읽는 게 맞다. 문서가 짧아졌을 때
    // scrollIntoView 가 엉뚱한 곳까지 굴리지 않도록 직접 0 으로 올린다.
    scrollToken++;
    window.scrollTo(0, 0);
  }

  // ── ? 버튼 → 도구막대 버튼 안내(반투명 콜아웃) ─────────────────────────────
  // 처음 보는 사람이 "플로팅이 뭐고 새로고침이 뭐야"를 바로 알 수 있게, ? 를 누르면
  // 지금 화면에 보이는 도구막대 버튼에 링을 두르고 설명을 반투명 패널로 띄운다.
  // 4초 뒤 자동으로 닫히고, 화면 아무 데나 누르면 즉시 닫힌다(플로팅·일반뷰 공통).
  const HELP_MS = 4000;
  let helpTimer = 0;
  function helpRowList() {
    if (isMobile()) return [
      { sel: ['#slotSeg'], key: '1~6', title: '내 픽 번호 (스네이크)', desc: '선공→후공→후공→선공→선공→후공. 고르면 선공/후공과 넣을 차례가 자동으로 맞춰집니다.' },
      { sel: ['#stepNav'], key: '1·2·3', title: '맵 → 픽 → 추천', desc: '카드 한 장씩 넘겨 보세요. 단계 탭이나 화살표로 넘깁니다.' },
      { sel: ['#btnPool'], key: '내 풀', title: '내 11렙 풀 · 태그', desc: '태그·QR로 내 11렙 풀을 불러오거나 직접 고릅니다.' },
      { sel: ['#btnCompact'], key: '플로팅', title: '작은 팝업 창 전환', desc: '게임 옆에 띄우는 280px 초압축 화면으로 바꿉니다.' },
      { sel: ['#btnReset'], key: '새 판', title: '새 판 초기화', desc: '밴·픽·픽 번호를 지우고 모드·맵 선택부터 다시 시작합니다.' },
      { sel: ['#btnHelp'], key: '?', title: '이 안내', desc: '버튼 설명을 다시 띄웁니다.' }
    ];
    if (isCompact()) return [
      { sel: ['#slotSeg'], key: '1~6', title: '내 픽 번호 (스네이크)', desc: '선공→후공→후공→선공→선공→후공. 고르면 선공/후공과 넣을 차례가 자동으로 맞춰집니다.' },
      { sel: ['#fPoolMode'], key: '11렙', title: '내 풀 ↔ 전체 109', desc: '추천 후보를 내 11렙만 / 전체 109종 사이에서 바꿉니다.' },
      { sel: ['#fTag'], key: '태그', title: '내 풀 · 계정 새로고침', desc: '태그·QR로 11렙 풀을 불러오고, 새로 산·올린 브롤러는 여기서 새로고침으로 반영합니다.' },
      { sel: ['#fReset'], key: '새 판', title: '새 판 초기화', desc: '밴·픽을 지우고 모드·맵 선택부터 다시 시작합니다.' },
      { sel: ['#fExit'], key: '일반뷰', title: '플로팅 창 전환', desc: '게임 열에 띄우는 초압축 화면을 끄고 넓은 화면으로 봅니다.' },
      { sel: ['#fHelp'], key: '?', title: '이 안내', desc: '버튼 설명을 다시 띄웁니다.' }
    ];
    return [
      { sel: ['#slotSeg'], key: '1~6', title: '내 픽 번호 (스네이크)', desc: '선공→후공→후공→선공→선공→후공. 고르면 선공/후공과 넣을 차례가 자동으로 맞춰집니다.' },
      { sel: ['#btnCompact'], key: '플로팅', title: '플로팅 창 전환', desc: '게임 열에 띄우는 280~380px 초압축 화면으로 바꿉니다.' },
      { sel: ['#btnRefreshPool', '#btnLoadTag'], key: '새로고침', title: '계정 새로고침 (브롤러 반영)', desc: '내 태그를 다시 조회해 새로 산·업글한 브롤러를 추천에 바로 반영합니다.' },
      { sel: ['#btnReset'], key: '새 판', title: '새 판 초기화', desc: '밴·픽·픽 번호를 지우고 모드·맵 선택 화면부터 다시 시작합니다.' },
      { sel: ['#btnPoolSettings', '#tagInput'], key: '설정', title: '내 풀 · 태그 설정', desc: '태그·QR·이달의 무료 만렙·수동 풀 편집을 엽니다.' },
      { sel: ['#btnHelp'], key: '?', title: '이 안내', desc: '버튼 설명을 다시 띄웁니다.' }
    ];
  }

  function closeHelp() {
    if (helpTimer) { clearTimeout(helpTimer); helpTimer = 0; }
    const layer = $('helpLayer');
    if (layer) { layer.hidden = true; layer.innerHTML = ''; }
    document.body.classList.remove('helping');
    document.querySelectorAll('.help-target').forEach(el => el.classList.remove('help-target'));
  }

  function openHelp() {
    const layer = $('helpLayer');
    if (!layer) return;
    closeHelp();
    const rows = [];
    helpRowList().forEach(r => {
      const el = r.sel.map(s => document.querySelector(s)).find(e => {
        if (!e) return false;
        const b = e.getBoundingClientRect();
        return b.width > 0 && b.height > 0 && getComputedStyle(e).visibility !== 'hidden';
      });
      if (!el) return;                  // 지금 화면에 없는 버튼은 설명도 안 한다
      el.classList.add('help-target');
      rows.push({ key: r.key, title: r.title, desc: r.desc });
    });
    if (!rows.length) return;
    const head = isCompact() ? $('floatHead') : document.querySelector('header');
    const hr = head ? head.getBoundingClientRect() : { bottom: 6 };
    const panel = document.createElement('div');
    panel.className = 'help-panel';
    panel.innerHTML = `<div class="help-head"><span>버튼 안내</span>` +
      `<span class="help-hint">아무 데나 누르면 닫힘 · ${HELP_MS / 1000}초</span></div>` +
      rows.map(r => `<div class="help-row"><span class="help-key">${esc(r.key)}</span>` +
        `<span class="help-txt"><b>${esc(r.title)}</b>${esc(r.desc)}</span></div>`).join('');
    panel.style.top = Math.max(6, Math.round(hr.bottom + 6)) + 'px';
    // 화면(보이는 영역) 밖으로 나가지 않게 — 넘치면 패널 안에서 굴린다
    const vh = Math.round(window.visualViewport ? window.visualViewport.height : window.innerHeight);
    panel.style.maxHeight = Math.max(160, vh - Math.round(hr.bottom + 6) - 10) + 'px';
    layer.innerHTML = '';
    layer.appendChild(panel);
    layer.hidden = false;
    layer.onclick = () => closeHelp();
    document.body.classList.add('helping');
    helpTimer = setTimeout(closeHelp, HELP_MS);
  }

  function toggleHelp() {
    const layer = $('helpLayer');
    if (layer && !layer.hidden) closeHelp();
    else openHelp();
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
    // 글자 입력은 목록만 다시 그린다 — 검색창과 역할 칩은 그대로 두어야
    // 안드로이드 키보드/IME 가 안 끊기고 포커스가 안 튕긴다.
    $('searchInput').oninput = (e) => {
      state.search = e.target.value;
      syncModalMajor();
      if (listRaf) return;                       // 한 프레임에 한 번만
      listRaf = raf(() => { listRaf = 0; renderModalList(); });
    };
    $('searchInput').onfocus = () => { state.searchFocus = true; syncModalMajor(); syncViewport(); };
    $('searchInput').onblur = () => { state.searchFocus = false; syncModalMajor(); };
    $('btnCloseModal').onclick = closeModal;
    $('modalBackdrop').onclick = (e) => { if (e.target.id === 'modalBackdrop') closeModal(); };

    // 모든 <button> 은 폼 submit/페이지 점프를 할 수 없어야 한다.
    // 정적 HTML 은 type="button" 을 달았고, 앞으로 추가되는 동적 버튼은 여기서 막는다.
    // `#` 링크도 기본 동작(맨 위로 점프)을 쓰지 않는다.
    document.addEventListener('click', (e) => {
      const t = e.target;
      const btn = t && t.closest ? t.closest('button') : null;
      if (btn && !btn.hasAttribute('type')) btn.setAttribute('type', 'button');
      const a = t && t.closest ? t.closest('a[href="#"]') : null;
      if (a) e.preventDefault();
    }, true);
    // 새 판 — 이번 판 입력(밴·픽·번호·차례)을 지우고, 모드·맵도 첫 화면(모드 6개 선택)으로
    // 되돌린다. 내 11렙 풀·무료 만렙 같은 계정 설정은 새 판과 무관하므로 그대로 둔다.
    const doReset = () => {
      state.bans = []; state.allies = []; state.enemies = [];
      state.slot = null;
      state.phase = 'early';
      state.targetOverride = '';
      state.pickTarget = 'ally';
      state.recOpen = {};        // 펼쳤던 추천 카드도 같이 접는다
      state.step = 1;
      state.modePicker = true;
      closeModal();
      clearInlineSearch(false);
      localStorage.removeItem(LS.map);
      localStorage.setItem(LS.phase, state.phase);
      if (model && model.maps.length) {
        state.mode = model.maps[0].mode;
        state.mapId = model.maps[0].id;
      }
      renderAll();
      applyCompact(true);
      if (isStepwise()) { scrollToken++; window.scrollTo(0, 0); }
    };
    $('btnReset').onclick = doReset;

    // ? 버튼 — 지금 화면 도구막대가 뭐하는 버튼인지 잠깐 보여 준다
    ['btnHelp', 'fHelp'].forEach(id => { const b = $(id); if (b) b.onclick = () => toggleHelp(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeHelp(); });

    // ── 플로팅 1줄 도구막대 ──
    const fPool = $('fPoolMode');
    if (fPool) fPool.onclick = () => {
      state.poolMode = state.poolMode === 'mine' ? 'all' : 'mine';
      localStorage.setItem(LS.poolMode, state.poolMode);
      renderAll();
    };
    const fTag = $('fTag');
    if (fTag) fTag.onclick = () => openPoolSheet(!document.body.classList.contains('pool-sheet'));
    const fReset = $('fReset');
    if (fReset) fReset.onclick = doReset;
    const fExit = $('fExit');
    if (fExit) fExit.onclick = () => {
      state.compact = false;
      localStorage.setItem(LS.compact, '0');
      applyCompact();
    };
    const pClose = $('btnPoolClose');
    if (pClose) pClose.onclick = () => {
      openPoolPanel(false);
      if (isStepwise()) openPoolSheet(false);
      const pb = $('btnPool');
      if (pb) pb.classList.remove('on');
    };
    // 시트 전용 닫기 — 대문(히어로) 상태에는 요약 바의 [닫기] 가 없다.
    const sheetClose = $('btnPoolSheetClose');
    if (sheetClose) sheetClose.onclick = () => {
      openPoolPanel(false);
      openPoolSheet(false);
      const pb = $('btnPool');
      if (pb) pb.classList.remove('on');
    };

    // 플로팅·모바일 2단계: 이름 검색창은 큰 모달 대신 바로 아래 인라인 목록으로 찾는다.
    // (Enter = 첫 결과, Esc = 닫기. 목록 항목을 누르면 그 팀 슬롯에 들어간다.)
    const fs = $('floatSearch');
    if (fs) {
      fs.oninput = () => renderInlineSearch(fs.value);
      fs.onkeydown = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); clearInlineSearch(false); return; }
        if (e.key === 'Enter') {
          const first = document.querySelector('#floatSearchResults .ih:not([disabled])');
          if (first) { e.preventDefault(); first.click(); }
        }
      };
    }
    // 상단 [내 풀] — 폰(모바일)에서는 풀 카드를 시트로 올린다. 데스크톱에서는 카드가 늘 보인다.
    const poolBtn = $('btnPool');
    if (poolBtn) poolBtn.onclick = () => {
      const on = !document.body.classList.contains('pool-sheet');
      openPoolSheet(on);
      poolBtn.classList.toggle('on', on);
    };

    // ── QR 스샷 · 클립보드 붙여넣기 (히어로·설정 시트 둘 다) ──
    ['qrFile', 'qrFile2'].forEach(id => {
      const qf = $(id);
      if (!qf) return;
      qf.onchange = () => {
        const f = qf.files && qf.files[0];
        if (f) loadQrImage(f, 'QR 스샷');
        qf.value = '';
      };
    });
    const pasteQr = async () => {
      try {
        if (!navigator.clipboard || !navigator.clipboard.read) throw new Error('unsupported');
        const items = await navigator.clipboard.read();
        for (const it of items) {
          const type = (it.types || []).find(t => /^image\//.test(t));
          if (type) { loadQrImage(await it.getType(type), '클립보드'); return; }
        }
        setQrStatus('클립보드에 이미지가 없습니다 — QR 스샷을 복사한 뒤 다시 눌러 주세요.', true);
      } catch (e) {
        setQrStatus('브라우저가 클립보드 이미지 읽기를 막았습니다. 입력창을 길게 눌러 붙여넣거나 QR 파일을 올려 주세요.', true);
      }
    };
    ['btnQrPaste', 'btnQrPaste2'].forEach(id => { const b = $(id); if (b) b.onclick = pasteQr; });
    // 문서 어디서든 이미지를 붙여넣으면(=QR 스샷) 바로 판독한다. 텍스트는 그대로 둔다.
    document.addEventListener('paste', (ev) => {
      const dt = ev.clipboardData;
      if (!dt) return;
      const items = Array.from(dt.items || []);
      const it = items.find(x => x.kind === 'file' && /^image\//.test(x.type));
      if (!it) return;
      ev.preventDefault();
      const f = it.getAsFile ? it.getAsFile() : null;
      if (f) loadQrImage(f, '붙여넣기');
    });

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
    // 설정 시트 열기/닫기 · 바깥 요약 바의 두 주얻벽션
    const setPanel = $('btnPoolSettings');
    if (setPanel) setPanel.onclick = () => {
      const panel = $('poolPanel');
      openPoolPanel(panel && panel.style.display === 'none');
    };
    const refreshBtn = $('btnRefreshPool');
    if (refreshBtn) refreshBtn.onclick = refreshPool;
    const laterBtn = $('btnHeroLater');
    if (laterBtn) laterBtn.onclick = () => {
      state.heroDismissed = true;
      localStorage.setItem(LS.hero, '1');
      renderPool();
    };
    if ($('btnPoolEdit')) $('btnPoolEdit').onclick = () => {
      openPoolPanel(true);
    };
    // 태그 입력칸: 두 곳 모두 같은 state.tag 로 모은다. Enter 로 바로 조회.
    tagInputs().forEach(inp => {
      inp.oninput = (e) => {
        let v = e.target.value;
        state.lastTagInput = e.target;
        // 친구 초대 링크/쿼리를 통째로 붙였으면 입력창을 태그만 남기고 바꿔 준다.
        if (/[?&]tag=/i.test(v) || /^https?:\/\//i.test(v) || /^#/.test(v)) {
          const t = normTag(v);
          if (t) { v = t; e.target.value = t; }
        }
        state.tag = normTag(v);
        localStorage.setItem(LS.tag, state.tag);
      };
      inp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); loadTag(); } };
    });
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
  applyCompact(true);
  bind();
  setupPWA();
  syncViewport();
  // 창 크기·회전이 바뀌면 세 단 중 어디인지만 다시 본다(사용자가 [플로팅]·[일반뷰] 로
  // 직접 고른 뒤에는 그 선택을 존중한다). 입력 중이면 미룬다 — 키보드가 카드를 다시 깔면 안 된다.
  function syncLayout() {
    if (state.compact !== null) return;
    if (inputFocused()) return;
    if (computeLayout() !== layout) applyCompact(true);
  }
  window.addEventListener('resize', syncLayout);
  window.addEventListener('orientationchange', () => setTimeout(syncLayout, 150));
  // 키보드·주소창·회전으로 보이는 영역이 바뀌면 CSS 변수만 갱신한다.
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', syncViewport);
    window.visualViewport.addEventListener('scroll', syncViewport);
  }
  window.addEventListener('resize', syncViewport);
  window.addEventListener('orientationchange', () => setTimeout(syncViewport, 150));
  document.addEventListener('focusin', () => setTimeout(syncViewport, 120));
  document.addEventListener('focusout', () => {
    setTimeout(() => {
      syncViewport();
      if (pendingCompact && !inputFocused()) applyCompact(true);
    }, 120);
  });
  load().then(() => {
    if (!model) return;
    buildNameIndex();                 // 태그 조회가 브롤러 이름을 맞출 수 있게 먼저
    if (pendingTag) loadTag();        // ?tag= 로 들어왔으면 바로 내 11렙 풀 조회
  });

  // 점검·테스트용 최소 노출 — 태그 파싱과 빌드 자리수만 밖에서 확인할 수 있게 한다(비밀값 없음).
  window.BsroDebug = { normTag: normTag, tagFromText: tagFromText, buildSlots: buildSlots };
})();
