/* ==ENGINE-CORE-START==
 * 브롤픽커 추천 엔진 — 웹(JS)과 Android(Kotlin)가 같은 결과를 내도록 만드는 단일 사양.
 *
 * 이 파일은 UMD 형태라 아래 어디서든 같은 코드가 돈다.
 *   - 브라우저: <script src="engine.js"></script> → window.BrawlEngine
 *   - Node/테스트: require('./engine.js')
 *   - Android: Gradle 태스크가 이 파일을 app/src/main/assets/engine.js 로 복사하고,
 *              Kotlin 쪽 Engine.kt 가 1:1로 옮긴 구현을 대조 테스트로 검증한다(scripts/parity).
 *
 * 데이터는 코드에 없다. buildMeta()가 만든 meta.json 하나만 입력으로 받는다.
 * 필드 정의는 docs/meta.schema.md 참고.
 *
 * 호환성 원칙: recommend(model, state, limit) 처럼 **옵션 없이** 부르면 1.0.0 과 점수가
 * 완전히 같다(Android Engine.kt parity 기준). 픽 순서 가중치(phase)·11렙 풀(poolIds)은
 * 네 번째 인자 opts 로만 켜진다.
 * ==ENGINE-CORE-END== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BrawlEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ── 상수 ────────────────────────────────────────────────────────────────
  // 추천 점수 가중치. Kotlin Engine.kt 의 상수와 반드시 같아야 한다(parity 테스트가 확인).
  var WEIGHTS = {
    mapWr: 6.0,            // 맵 보정 승률 1%p = 6점
    globalWr: 3.0,         // 맵 표본이 없을 때 전역 승률 계수
    priorSets: 500,        // 50% 승률 500판을 사전분포로 더함
    thinSets: 300,         // 이 표본 미만이면
    thinPenalty: 10,       // 감점
    top1: 5, top2to3: 3, top4plus: 1,   // 이 맵 상위 픽 가점
    earlySafe: 9, earlyUnsafe: -8,       // 선픽 안전도 (옵션 없는 기본 경로)
    lateCounter: 4,                      // 후픽에서 비안전 픽이 상대를 카운터할 여지
    hardCounter: 17,                      // 상대를 내가 카운터
    counteredBy: 19,                      // 상대에게 내가 약함(감점)
    synergyPerAlly: 12,                   // 아군 1명이 추천 조합과 겹칠 때
    roleClash: 9,                         // 아군과 딜러/탱커 역할 중복
    roleFill: 4,                          // 아군이 없는 역할을 채울 때
    fitBase: 52, fitScale: 0.42, fitMax: 99  // 표시용 추천도 %
  };

  // ── 픽 순서(선픽/일반/막픽) 가중치 ────────────────────────────────────────
  // feat/11lv-pool 에서 24맵 × 상황 시뮬레이션으로 검증한 값(work/brawl-draft).
  //   선픽: 맞카운터 당하는 위험(loses)을 크게, 카운터 가점(beats)은 약하게 → 맵 승률 싸움
  //   막픽: 카운터 가점·아군 시너지를 키우고, 물려도 되는 픽(unsafe)에 가점
  // opts.phase 로 넘겼을 때만 쓰인다. 안 넘기면 위 WEIGHTS 의 기본 경로 그대로.
  var PHASE_W = {
    early: { safe: 11, unsafe: -13, beats: 0.55, loses: 1.35, synergy: 0.6, unsafeNoEnemy: 0 },
    mid:   { safe: 4,  unsafe: -3,  beats: 1.00, loses: 1.00, synergy: 1.0, unsafeNoEnemy: 0 },
    late:  { safe: -2, unsafe: 6,   beats: 1.45, loses: 0.80, synergy: 1.35, unsafeNoEnemy: 3 }
  };
  // 카운터 적중 순서별 가중치(첫 명중 100% · 둘째 60% · 셋째 40%)
  var COUNTER_FALLOFF = [1, 0.6, 0.4];
  // 밴 후보 최소 표본(세트). 이보다 적으면 "잘 나와서 자를 만한 픽"이라 보기 어렵다.
  var BAN_MIN_SETS = 1000;

  // ── 맵 지형 ─────────────────────────────────────────────────────────────
  // meta.json 의 각 맵 `tags`(부쉬·벽·개활지 등, 맵 설명에서 뽑은 실측 태그)를
  // 사람이 읽는 지형 이름과 한 줄 이유로 옮긴다.
  var TERRAIN = {
    bush:      { ko: '부쉬 밀집',      why: '풀숲 시야·암살 각' },
    walled:    { ko: '벽·스로어 유리', why: '벽 반사·포킹 각' },
    open:      { ko: '개활지 저격',    why: '긴 사거리 라인전' },
    tank:      { ko: '좁은 진입로 난전', why: '근접 탱커 힘싸움' },
    sniper:    { ko: '장거리 견제',    why: '원거리 견제 우선' },
    midrange:  { ko: '중근거리 교전',  why: '중거리 딜교' },
    heist_dps: { ko: '고정 오브젝트',  why: '금고 폭딜·구조물' }
  };
  // 지형 가점은 "실측 승률을 뒤집지 않는" 보조 신호다.
  //   lift = 그 지형 맵들에서의 보정 승률 − 그 브롤러의 전체 맵 평균(둘 다 표본 가중)
  //   bonus = lift × 0.8, ±4점 상한. 맵 승률 1%p = 6점이므로 최대 0.67%p 급의 넛지다.
  // opts.terrain 이 켜졌을 때만 더해지고, 옵션 없는 경로(Android parity)는 그대로다.
  var TERRAIN_W = { scale: 0.8, cap: 4, minTags: 3, show: 0.5 };

  // ── 데이터 준비 ─────────────────────────────────────────────────────────
  // meta.json → 계산에 바로 쓰는 형태로 인덱싱한다. 원본은 건드리지 않는다.
  function buildModel(meta) {
    if (!meta || !Array.isArray(meta.brawlers) || !Array.isArray(meta.maps)) {
      throw new Error('meta.json 형식이 올바르지 않습니다 (brawlers/maps 배열 필요)');
    }
    var brawlers = meta.brawlers;
    var byId = {};
    brawlers.forEach(function (b) { byId[b.id] = b; });

    // 승률표 키는 공식 ID(초상화 파일명과 동일). 앱이 이미지로 브롤러를 식별하는 것과 같은 키를 쓴다.
    // meta.brawlers의 id(이름 기반)로도 조회할 수 있도록 두 키를 모두 받아들인다.
    var alias = {};
    brawlers.forEach(function (b) {
      if (b.officialId) { alias[b.officialId] = b.id; alias[b.id] = b.id; }
    });
    function canon(key) { return alias[key] || key; }

    var stats = {};   // mapId -> { brawlerId: {raw, sets, sm} }
    var maps = meta.maps.map(function (m) {
      var o = {};
      var table = (meta.mapWr && meta.mapWr[m.id]) || {};
      Object.keys(table).forEach(function (key) {
        var e = table[key];
        // e = [승률×10, 표본] (레거시 압축 형식) 또는 {wr, sets}
        var raw = Array.isArray(e) ? e[0] / 10 : e.wr;
        var sets = Array.isArray(e) ? e[1] : e.sets;
        o[canon(key)] = { raw: raw, sets: sets, sm: smoothed(raw, sets) };
      });
      stats[m.id] = o;
      var copy = {};
      for (var k in m) copy[k] = m[k];
      // meta.json 이 이미 계산해 둔 목록(top/trio/bans)이 있으면 그대로 쓴다.
      // 웹과 앱이 **같은 배열**을 읽게 하는 것이 100% 일치의 전제다. 없을 때만 계산한다.
      copy.top = (m.top && m.top.length) ? m.top.slice() : computeTop(m, o, byId);
      copy.trio = (m.trio && m.trio.length) ? m.trio.slice() : computeTrio(m, o, byId);
      copy.bans = (m.bans && m.bans.length) ? m.bans.slice() : computeBans(m, o);
      return copy;
    });

    var mapById = {};
    maps.forEach(function (m) { mapById[m.id] = m; });

    return { meta: meta, brawlers: brawlers, byId: byId, maps: maps, mapById: mapById, stats: stats, weights: WEIGHTS };
  }

  // 소표본 보정: (승률×표본 + 50×사전분포) / (표본 + 사전분포). 표본 1만 판 이상은 원값과 거의 같다.
  function smoothed(raw, sets) {
    var n = sets || 0;
    return (raw * n / 100 + 0.5 * WEIGHTS.priorSets) / (n + WEIGHTS.priorSets) * 100;
  }

  function mapWrOf(model, bid, mapId) {
    var s = model.stats[mapId];
    return s ? (s[bid] || null) : null;
  }

  function sortedRows(map, st) {
    return model_ids(st).map(function (id) {
      var s = st[id];
      return { id: id, sm: s.sm, sets: s.sets };
    }).sort(function (a, b) { return b.sm - a.sm; });
  }
  function model_ids(st) { return Object.keys(st); }

  function computeTop(map, st, byId) {
    var rows = sortedRows(map, st);
    var solid = rows.filter(function (r) { return r.sets >= 150; });
    if (solid.length < 5) solid = rows;
    return solid.slice(0, 5).map(function (r) { return r.id; });
  }

  function computeTrio(map, st, byId) {
    var rows = sortedRows(map, st);
    var solid = rows.filter(function (r) { return r.sets >= 150; });
    if (solid.length < 5) solid = rows;
    var trio = [], used = {};
    for (var i = 0; i < solid.length && trio.length < 3; i++) {
      var r = solid[i];
      var role = (byId[r.id] && byId[r.id].role) || '';
      if (used[role]) continue;
      used[role] = 1;
      trio.push(r.id);
    }
    for (var k = 0; trio.length < 3 && k < solid.length; k++) {
      if (trio.indexOf(solid[k].id) === -1) trio.push(solid[k].id);
    }
    return trio;
  }

  function computeBans(map, st) {
    var rows = sortedRows(map, st);
    var pool = rows.filter(function (r) { return r.sets >= 1000; });
    if (pool.length < 4) pool = rows.filter(function (r) { return r.sets >= 200; });
    return pool.slice(0, 4).map(function (r) { return r.id; });
  }

  // ── 맵 지형 계산(모델당 1회 캐시) ───────────────────────────────────────
  function terrainTable(model) {
    if (model._terrain) return model._terrain;
    var keys = [], perTag = {}, overall = {};
    model.maps.forEach(function (m) {
      (m.tags || []).forEach(function (t) { if (TERRAIN[t] && keys.indexOf(t) === -1) keys.push(t); });
    });
    function weighted(bid, maps) {
      var s = 0, n = 0;
      maps.forEach(function (mp) {
        var st = model.stats[mp.id][bid];
        if (st && st.sets > 0) { s += st.sm * st.sets; n += st.sets; }
      });
      return n ? s / n : null;
    }
    model.brawlers.forEach(function (b) { overall[b.id] = weighted(b.id, model.maps); });
    keys.forEach(function (t) {
      var maps = model.maps.filter(function (m) { return (m.tags || []).indexOf(t) !== -1; });
      var lift = {};
      model.brawlers.forEach(function (b) {
        var v = weighted(b.id, maps);
        lift[b.id] = (v == null || overall[b.id] == null) ? 0 : v - overall[b.id];
      });
      perTag[t] = { maps: maps.map(function (m) { return m.id; }), n: maps.length, lift: lift };
    });
    model._terrain = { keys: keys, perTag: perTag, overall: overall };
    return model._terrain;
  }

  // 이 맵의 지형 이름·이유 — 화면 머리말용.
  function terrainInfo(model, mapId) {
    var mp = model.mapById[mapId];
    var tags = ((mp && mp.tags) || []).filter(function (t) { return !!TERRAIN[t]; })
      .map(function (t) { return { key: t, ko: TERRAIN[t].ko, why: TERRAIN[t].why }; });
    return {
      tags: tags,
      text: tags.map(function (t) { return t.ko; }).join(' · '),
      why: tags.map(function (t) { return t.why; }).join(' / ')
    };
  }

  // 브롤러 × 맵의 지형 적합도 — bonus(점수 가산)와 이유 문구.
  function terrainFit(model, bid, mapId) {
    var mp = model.mapById[mapId], tab = terrainTable(model);
    var tags = ((mp && mp.tags) || []).filter(function (t) { return tab.perTag[t] && tab.perTag[t].n >= TERRAIN_W.minTags; });
    if (!tags.length) return { bonus: 0, lift: 0, tag: null, tags: [] };
    var sum = 0, best = null;
    var rows = tags.map(function (t) {
      var lift = tab.perTag[t].lift[bid] || 0;
      sum += lift;
      var row = { key: t, ko: TERRAIN[t].ko, why: TERRAIN[t].why, lift: lift };
      if (!best || lift > best.lift) best = row;
      return row;
    });
    var mean = sum / tags.length;
    var bonus = Math.max(-TERRAIN_W.cap, Math.min(TERRAIN_W.cap, mean * TERRAIN_W.scale));
    return { bonus: Math.round(bonus * 10) / 10, lift: best ? best.lift : 0, tag: best, tags: rows };
  }

  // ── 맵별 밴 후보 ─────────────────────────────────────────────────────────
  // "잘 나오면서(픽률) 잘 이기는(승률)" 픽을 자르는 게 이득이다.
  //   픽률 = 그 브롤러가 뽑힌 세트 수 / 그 맵 전체 세트 수(양 팀 6픽 합계 ÷ 6)
  //   점수 = (보정 승률 - 50) × 픽률 — 둘 중 하나라도 납작하면 밴 값어치가 없다.
  // opts 없이 부르는 기존 recommendBans 는 그대로 두고, 이건 UI 의 밴 TOP 3 용이다.
  function banCandidates(model, mapId, n) {
    var st = model.stats[mapId];
    if (!st) return [];
    var ids = model_ids(st), total = 0, i;
    for (i = 0; i < ids.length; i++) total += (st[ids[i]].sets || 0);
    var teams = total / 6;
    var rows = [];
    for (i = 0; i < ids.length; i++) {
      var id = ids[i], s = st[id];
      var share = teams > 0 ? (s.sets / teams) * 100 : 0;
      rows.push({ id: id, wr: s.sm, share: share, sets: s.sets, score: (s.sm - 50) * share });
    }
    rows.sort(function (a, b) { return b.score - a.score; });
    var want = n || 3;
    var pool = rows.filter(function (r) { return r.sets >= BAN_MIN_SETS && r.wr > 50; });
    if (pool.length < want) pool = rows.filter(function (r) { return r.sets >= 300 && r.wr > 50; });
    if (pool.length < want) pool = rows.filter(function (r) { return r.wr > 50; });
    return pool.slice(0, want);
  }

  // ── 메이저 메타(원탭 밴/픽 그리드) ────────────────────────────────────
  // "맨 위에 깔리는 18종" — 그 맵에서 가장 많이 뽑히면서(픽률) 이기는(승률) 픽.
  // 점수 = 픽률 × 보정 승률. 검색 없이 한 탭으로 밴/픽 슬롯에 꿍는 용도다.
  function majorMeta(model, mapId, n) {
    var st = model.stats[mapId];
    if (!st) return [];
    var ids = model_ids(st), total = 0, i;
    for (i = 0; i < ids.length; i++) total += (st[ids[i]].sets || 0);
    var teams = total / 6;
    var rows = ids.map(function (id) {
      var s = st[id];
      var share = teams > 0 ? (s.sets / teams) * 100 : 0;
      return { id: id, wr: s.sm, raw: s.raw, sets: s.sets, share: share, score: share * s.sm };
    });
    rows.sort(function (a, b) {
      return b.score - a.score || b.share - a.share || (a.id < b.id ? -1 : 1);
    });
    return rows.slice(0, n || 18);
  }

  // ── 추천 점수 ───────────────────────────────────────────────────────────
  // state = { mapId, turn: 'early'|'late', bans:[], allies:[], enemies:[] }
  // opts  = { phase: 'early'|'mid'|'late', poolIds: [id...] }  ← 없으면 1.0.0 동작
  function scoreBrawler(model, b, mapId, state, opts) {
    var W = WEIGHTS;
    var curMap = model.mapById[mapId] || model.maps[0];
    var st = mapWrOf(model, b.id, curMap.id);
    var reasons = [], warns = [], score;
    var pw = (opts && opts.phase) ? (PHASE_W[opts.phase] || null) : null;
    // 지형 가점은 opts 로 명시해야 켜진다. 웹은 늘 phase/poolIds 를 넘기므로 기본 ON,
    // opts 자체가 없거나 {} 인 기존 호출(Android Engine.kt parity)은 OFF — 1.0.0 점수 그대로.
    var terrainOn = !!(opts && opts.terrain !== false &&
      (opts.terrain === true || opts.phase != null || Array.isArray(opts.poolIds)));

    if (st && st.sets > 0) {
      score = (st.sm - 50) * W.mapWr;
      reasons.push('맵 승률 ' + st.sm.toFixed(1) + '% · ' + fmtSets(st.sets));
      if (st.sets < W.thinSets) {
        score -= W.thinPenalty;
        warns.push('이 맵 표본 적음(' + st.sets + '판)');
      }
    } else {
      score = (b.wr - 50) * W.globalWr;
      warns.push('이 맵 표본 없음');
    }

    var topIdx = curMap.top.indexOf(b.id);
    if (topIdx === 0) { score += W.top1; reasons.push('이 맵 1순위 메타픽'); }
    else if (topIdx > 0 && topIdx < 3) { score += W.top2to3; reasons.push('이 맵 상위 메타픽'); }
    else if (topIdx >= 3) { score += W.top4plus; }

    // 지형 보조 가점 — opts 로 켜졌을 때만(웹). 옵션 없는 Android 경로는 이 블록을 지나지 않는다.
    if (terrainOn) {
      var tf = terrainFit(model, b.id, curMap.id);
      if (tf.bonus) score += tf.bonus;
      if (tf.tag && tf.bonus >= TERRAIN_W.show) {
        reasons.push('지형 ' + tf.tag.ko + ' ' + signPct(tf.tag.lift));
      } else if (tf.tag && tf.bonus <= -TERRAIN_W.show) {
        warns.push('지형 불리(' + tf.tag.ko + ' ' + signPct(tf.tag.lift) + ')');
      }
    }

    if (pw) {
      // 픽 순서별 경로 (선픽·일반·막픽)
      if (b.safe) {
        score += pw.safe;
        if (pw.safe >= 9) reasons.push('선픽 안정감 높음');
      } else {
        score += pw.unsafe;
        if (pw.unsafe <= -8) warns.push('선픽 시 카운터 주의');
        if ((state.enemies || []).length === 0) score += pw.unsafeNoEnemy;
      }
    } else if (state.turn === 'early') {
      if (b.safe) { score += W.earlySafe; reasons.push('선픽 안정감 높음'); }
      else { score += W.earlyUnsafe; warns.push('선픽 시 카운터 주의'); }
    } else if (!b.safe && state.enemies.length > 0) {
      score += W.lateCounter;
    }

    // 상성: 상대에게 강하면 +, 약하면 −. phase 경로에서는 픽 순서 배율과
    // "한 픽이 여러 명을 카운터"하는 과대평가를 막는 적중 순서 감쇠를 함께 적용한다.
    var hitIdx = 0;
    (state.enemies || []).forEach(function (eid) {
      var eb = model.byId[eid];
      if (!eb) return;
      if (includes(b.beats, eid)) {
        var gain = W.hardCounter;
        if (pw) {
          gain = W.hardCounter * pw.beats * COUNTER_FALLOFF[Math.min(hitIdx, COUNTER_FALLOFF.length - 1)];
          hitIdx++;
        }
        score += gain;
        reasons.push(eb.ko + ' 하드 카운터');
      }
      if (includes(b.loses, eid)) {
        score -= pw ? (W.counteredBy * pw.loses) : W.counteredBy;
        warns.push(eb.ko + ' 상성 불리');
      }
    });

    if (curMap.trio.indexOf(b.id) !== -1) {
      var allyInTrio = (state.allies || []).filter(function (aid) { return curMap.trio.indexOf(aid) !== -1; }).length;
      if (allyInTrio > 0) {
        score += W.synergyPerAlly * (pw ? pw.synergy : 1) * allyInTrio;
        reasons.push('추천 3인 조합과 시너지');
      }
    }

    var allyRoles = (state.allies || []).map(function (aid) { return model.byId[aid] && model.byId[aid].role; });
    if (allyRoles.indexOf(b.role) !== -1 && (b.role === '아틸러리' || b.role === '마크스맨' || b.role === '탱크')) {
      score -= W.roleClash;
      warns.push('아군과 ' + b.role + ' 역할 중복');
    } else if ((state.allies || []).length > 0 && allyRoles.indexOf(b.role) === -1) {
      score += W.roleFill;
    }

    var tactic = b.style || '';
    if ((state.enemies || []).length > 0) {
      var countered = state.enemies.filter(function (eid) { return includes(b.beats, eid); })
        .map(function (eid) { return model.byId[eid] && model.byId[eid].ko; }).filter(Boolean);
      if (countered.length > 0) tactic = '상대 ' + countered.join('·') + ' 담당 마크: ' + tactic;
    }

    return {
      id: b.id, score: score, reasons: unique(reasons), warns: unique(warns),
      tactic: tactic, stat: st,
      fitPct: fitPct(score)
    };
  }

  // 추천도(%)는 표시용. 점수가 커져도 상위 카드가 99%로 뭉개지지 않게 스케일.
  function fitPct(score) {
    return Math.min(WEIGHTS.fitMax, Math.max(WEIGHTS.fitBase, Math.round(WEIGHTS.fitBase + score * WEIGHTS.fitScale)));
  }

  // opts.poolIds 를 주면 그 안의 브롤러만 후보로 남는다(10렙 이하·미보유는 점수 계산 전에 제외).
  // 옵션이 없으면 지금까지처럼 109종 전체가 후보 — 기존 호출부/앱과 100% 같은 결과.
  function recommend(model, state, limit, opts) {
    var used = {};
    (state.bans || []).concat(state.allies || [], state.enemies || []).forEach(function (id) { used[id] = 1; });
    var pool = (opts && Array.isArray(opts.poolIds)) ? toSet(opts.poolIds) : null;
    return model.brawlers.filter(function (b) {
      if (used[b.id]) return false;
      if (pool && !pool[b.id]) return false;
      return true;
    })
      .map(function (b) { return scoreBrawler(model, b, state.mapId, state, opts); })
      .sort(function (a, b) { return b.score - a.score; })
      .slice(0, limit || 3);
  }

  // 밴 추천: 실측 상위 + 상대(아직 없음) 고려 없이 맵 밴 목록.
  function recommendBans(model, mapId, limit) {
    var m = model.mapById[mapId];
    return (m ? m.bans : []).slice(0, limit || 4);
  }

  // ── 유틸 ────────────────────────────────────────────────────────────────
  function includes(arr, v) { return !!(arr && arr.indexOf(v) !== -1); }
  function unique(arr) { var out = []; arr.forEach(function (x) { if (out.indexOf(x) === -1) out.push(x); }); return out; }
  function toSet(arr) { var o = {}; arr.forEach(function (x) { o[x] = 1; }); return o; }
  function fmtSets(n) {
    if (n >= 10000) return (n / 10000).toFixed(1).replace(/\.0$/, '') + '만판';
    if (n >= 1000) return Math.round(n / 1000) + '천판';
    return n + '판';
  }
  function signPct(v) { return (v >= 0 ? '+' : '') + v.toFixed(1) + '%p'; }

  return {
    VERSION: '1.2.0',
    WEIGHTS: WEIGHTS,
    PHASE_W: PHASE_W,
    TERRAIN: TERRAIN,
    TERRAIN_W: TERRAIN_W,
    terrainInfo: terrainInfo,
    terrainFit: terrainFit,
    buildModel: buildModel,
    smoothed: smoothed,
    mapWrOf: mapWrOf,
    scoreBrawler: scoreBrawler,
    recommend: recommend,
    recommendBans: recommendBans,
    banCandidates: banCandidates,
    majorMeta: majorMeta,
    fmtSets: fmtSets
  };
});
