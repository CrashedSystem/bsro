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

  // ── 추천 점수 ───────────────────────────────────────────────────────────
  // state = { mapId, turn: 'early'|'late', bans:[], allies:[], enemies:[] }
  // opts  = { phase: 'early'|'mid'|'late', poolIds: [id...] }  ← 없으면 1.0.0 동작
  function scoreBrawler(model, b, mapId, state, opts) {
    var W = WEIGHTS;
    var curMap = model.mapById[mapId] || model.maps[0];
    var st = mapWrOf(model, b.id, curMap.id);
    var reasons = [], warns = [], score;
    var pw = (opts && opts.phase) ? (PHASE_W[opts.phase] || null) : null;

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

  return {
    VERSION: '1.1.0',
    WEIGHTS: WEIGHTS,
    PHASE_W: PHASE_W,
    buildModel: buildModel,
    smoothed: smoothed,
    mapWrOf: mapWrOf,
    scoreBrawler: scoreBrawler,
    recommend: recommend,
    recommendBans: recommendBans,
    banCandidates: banCandidates,
    fmtSets: fmtSets
  };
});
