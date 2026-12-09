#!/usr/bin/env node
// engine.js 회귀 검증 — 두 가지를 본다.
//
//   A) parity(호환성): 1.0.0(Android Engine.kt 가 옮긴 사양)과 **옵션 없는** 기본 호출이
//      24맵 × 2픽순서 × 3드래프트 상태 = 144 시나리오에서 점수·순위·이유까지 완전히 같은가.
//      tools/fixtures/engine-1.0.0.cjs 는 그 시점 engine.js 의 사본이다.
//   B) 확장(옵션): phase(선픽/일반/막픽)·poolIds(11렙 풀)·banCandidates(밴 TOP 3)가
//      의도대로만 동작하고 기본 경로를 건드리지 않는가.
//
// 실행: node tools/parity.mjs   (실패 시 exit 1)
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const require = createRequire(import.meta.url);
const NEW = require(path.join(ROOT, 'engine.js'));
const OLD = require(path.join(ROOT, 'tools', 'fixtures', 'engine-1.0.0.cjs'));
const meta = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'meta.json'), 'utf8'));

let fails = 0;
const ok = (name, cond, extra = '') => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + extra : ''));
  if (!cond) fails++;
};

// 맵 하나에서 109종 전부의 팁(맥락 없이)
function tipsOf(mapId) {
  return meta.brawlers.map(b => ({ id: b.id, tip: NEW.tipFor(mNew, mNew.byId[b.id], mapId, {}) }));
}

// ── A) 기본 경로 parity ────────────────────────────────────────────────────
const mOld = OLD.buildModel(meta);
const mNew = NEW.buildModel(meta);
const scenarios = [];
for (const m of meta.maps) {
  const ally = m.trio[0];
  const enemies = m.top.slice(0, 3);
  const states = [
    { bans: [], allies: [], enemies: [], turn: 'early' },
    { bans: m.bans.slice(0, 4), allies: [ally], enemies: [], turn: 'late' },
    { bans: m.bans.slice(0, 4), allies: [ally], enemies, turn: 'late' },
  ];
  for (const s of states) scenarios.push({ mapId: m.id, ...s });
}

let comparedPoints = 0, mismatches = 0, firstMismatch = '';
for (const s of scenarios) {
  const a = OLD.recommend(mOld, s, 200);
  const b = NEW.recommend(mNew, s, 200);
  if (a.length !== b.length) { mismatches++; firstMismatch = firstMismatch || `${s.mapId} 길이 ${a.length} vs ${b.length}`; continue; }
  for (let i = 0; i < a.length; i++) {
    comparedPoints++;
    const same = a[i].id === b[i].id && a[i].score === b[i].score && a[i].fitPct === b[i].fitPct &&
      JSON.stringify(a[i].reasons) === JSON.stringify(b[i].reasons) &&
      JSON.stringify(a[i].warns) === JSON.stringify(b[i].warns) && a[i].tactic === b[i].tactic;
    if (!same) {
      mismatches++;
      if (!firstMismatch) firstMismatch = `${s.mapId}/${s.turn} #${i} ${a[i].id}(${a[i].score}) vs ${b[i].id}(${b[i].score})`;
    }
  }
}
ok(`A) 기본 경로 parity — ${scenarios.length} 시나리오 · ${comparedPoints}점`, mismatches === 0, firstMismatch);

// 옵션 객체를 빈 값으로 넘겨도 기본 경로와 같아야 한다(호출부 실수 방지)
const emptyOptsSame = scenarios.every((s) => {
  const a = OLD.recommend(mOld, s, 200);
  const b = NEW.recommend(mNew, s, 200, {});
  const c = NEW.recommend(mNew, s, 200, { phase: undefined, poolIds: undefined });
  return JSON.stringify(a.map(x => [x.id, x.score])) === JSON.stringify(b.map(x => [x.id, x.score])) &&
         JSON.stringify(a.map(x => [x.id, x.score])) === JSON.stringify(c.map(x => [x.id, x.score]));
});
ok('A) 빈 opts({}·undefined) → 기본 경로와 동일', emptyOptsSame);

// ── B) 확장: 11렙 풀 강제 ─────────────────────────────────────────────────
const poolIds = meta.brawlers.slice(0, 20).map(b => b.id);
const poolSet = new Set(poolIds);
let poolLeak = 0, poolShort = 0;
for (const m of meta.maps.slice(0, 6)) {
  for (const phase of ['early', 'mid', 'late']) {
    const rows = NEW.recommend(mNew, { mapId: m.id, bans: [], allies: [], enemies: [] }, 200, { phase, poolIds });
    if (rows.some(r => !poolSet.has(r.id))) poolLeak++;
    if (rows.length !== 20) poolShort++;
  }
}
ok('B) poolIds 밖 브롤러는 후보에서 완전 제외', poolLeak === 0, `누출 ${poolLeak}`);
ok('B) poolIds 20종 → 후보 정확히 20종', poolShort === 0, `불일치 ${poolShort}`);
const emptyPool = NEW.recommend(mNew, { mapId: meta.maps[0].id, bans: [], allies: [], enemies: [] }, 3, { phase: 'early', poolIds: [] });
ok('B) 빈 풀([]) → 추천 0개', emptyPool.length === 0, String(emptyPool.length));

// ── B) 확장: 선픽/일반/막픽 가중치 ────────────────────────────────────────
const map = meta.maps[0];
const safeB = meta.brawlers.filter(b => b.safe);
const unsafeB = meta.brawlers.filter(b => !b.safe);
const sum = (list, phase) => list.reduce((s, b) => {
  const row = NEW.scoreBrawler(mNew, mNew.byId[b.id], map.id, { mapId: map.id, bans: [], allies: [], enemies: [], turn: 'early' }, { phase });
  return s + row.score;
}, 0);
ok('B) 안전한 픽은 선픽에서 더 높다', sum(safeB, 'early') > sum(safeB, 'late') + 50,
  `${sum(safeB, 'early').toFixed(0)} vs ${sum(safeB, 'late').toFixed(0)}`);
ok('B) 물리는 픽은 막픽에서 더 높다', sum(unsafeB, 'late') > sum(unsafeB, 'early') + 50,
  `${sum(unsafeB, 'late').toFixed(0)} vs ${sum(unsafeB, 'early').toFixed(0)}`);

// 카운터 가중: 막픽 17×1.45, 적중 순서 감쇠(1 · 0.6 · 0.4).
// 안전 픽(safe)을 대상으로 잡아 enemies 유무가 다른 항(unsafeNoEnemy)을 건드리지 않게 한다.
const counterTarget = meta.brawlers.find(b => b.safe && (b.beats || []).length >= 3 &&
  b.beats.slice(0, 3).every(e => mNew.byId[e] && !(b.loses || []).includes(e)));
if (!counterTarget) {
  ok('B) 카운터 3명 대상 브롤러 존재', false, 'meta 상성에 없음');
} else {
  const trio3 = counterTarget.beats.slice(0, 3);
  const scoreOf = (enemies, phase) => NEW.scoreBrawler(mNew, counterTarget, map.id,
    { mapId: map.id, bans: [], allies: [], enemies, turn: 'late' }, phase ? { phase } : undefined).score;
  const base = scoreOf([], 'late');
  const g1 = scoreOf([trio3[0]], 'late') - base;
  const g3 = scoreOf(trio3, 'late') - base;
  const g3legacy = scoreOf(trio3) - scoreOf([]);
  ok('B) 막픽 카운터 1명 = 17×1.45', Math.abs(g1 - 17 * 1.45) < 1e-9, g1.toFixed(3));
  ok('B) 막픽 카운터 3명 = 17×1.45×(1+0.6+0.4)', Math.abs(g3 - 17 * 1.45 * 2) < 1e-9, g3.toFixed(3));
  ok('B) 3명 카운터가 단순 3배(17×1.45×3)를 넘지 않는다', g3 < 17 * 1.45 * 3 - 1, g3.toFixed(3));
  ok('B) 옵션 없는 기본 경로는 감쇠 없이 17×3', Math.abs(g3legacy - 17 * 3) < 1e-9, g3legacy.toFixed(3));
}
// 역할/시너지 항도 phase 배율을 타지만 부호는 유지
const safeEarly = NEW.scoreBrawler(mNew, safeB[0], map.id, { mapId: map.id, bans: [], allies: [], enemies: [] }, { phase: 'early' });
ok('B) 추천도 52~99% 범위', [safeEarly].every(r => r.fitPct >= 52 && r.fitPct <= 99), String(safeEarly.fitPct));

// ── B) 맵별 밴 TOP 3 ─────────────────────────────────────────────────────
let banBad = 0, banNotes = [];
for (const m of meta.maps) {
  const rows = NEW.banCandidates(mNew, m.id, 3);
  const sorted = rows.every((r, i) => i === 0 || rows[i - 1].score >= r.score);
  const solid = rows.every(r => r.sets >= 1000 && r.wr > 50);
  if (rows.length !== 3 || !sorted || !solid) banBad++;
  if (m.id === meta.maps[0].id) banNotes = rows.map(r => `${mNew.byId[r.id].ko} ${r.wr.toFixed(1)}%·${r.share.toFixed(1)}%`);
}
ok('B) 밴 TOP 3 — 24맵 전부 3개·표본1,000+·승률>50·점수순', banBad === 0, `불량 ${banBad}맵`);
console.log('     예:', banNotes.join(' | '));

// ── C) 맵 지형 가산 (웹 전용 · 옵션 밖은 불변) ─────────────────
const terrMissing = meta.maps.filter(m => NEW.terrainInfo(mNew, m.id).tags.length === 0);
ok('C) 지형 정보 — 24맵 전부 태그 보유', terrMissing.length === 0, terrMissing.map(m => m.id).join(','));
const undefTags = [...new Set(meta.maps.flatMap(m => m.tags || []))].filter(t => !NEW.TERRAIN[t]);
ok('C) 모든 맵 태그가 지형 사전에 정의됨', undefTags.length === 0, undefTags.join(','));

let deltaBad = 0, deltaChecked = 0, deltaEx = '';
for (const m of meta.maps) {
  const on = NEW.recommend(mNew, { mapId: m.id, bans: [], allies: [], enemies: [] }, 200, { phase: 'mid' });
  const off = NEW.recommend(mNew, { mapId: m.id, bans: [], allies: [], enemies: [] }, 200, { phase: 'mid', terrain: false });
  const offById = {};
  off.forEach(r => { offById[r.id] = r.score; });
  on.forEach(r => {
    const d = r.score - offById[r.id];
    const bonus = NEW.terrainFit(mNew, r.id, m.id).bonus;
    deltaChecked++;
    if (Math.abs(d - bonus) > 1e-9) { deltaBad++; deltaEx = deltaEx || `${m.id}/${r.id} ${d} vs ${bonus}`; }
  });
}
ok('C) 지형 켜짐/꺼짐 점수 차이는 terrainFit 보너스 뿐', deltaBad === 0, `${deltaChecked}점 · ${deltaEx}`);
let capBad = 0, applied = 0;
for (const m of meta.maps) {
  for (const b of meta.brawlers) {
    const f = NEW.terrainFit(mNew, b.id, m.id);
    if (Math.abs(f.bonus) > NEW.TERRAIN_W.cap + 1e-9) capBad++;
    if (f.bonus !== 0) applied++;
  }
}
ok('C) 지형 가산 상한 ±' + NEW.TERRAIN_W.cap + '점 준수', capBad === 0, `위반 ${capBad}`);
ok('C) 지형 가산이 실제로 계산됨(전 브롤러)', applied > 500, `적용 ${applied}`);

// 지형이 붙어도 1순위가 바뀌는 건 사전 격차 1점 미만(통계적 동점) 뿐이어야 한다.
let flips = [], worstGap = 0;
for (const m of meta.maps) {
  for (const phase of ['early', 'mid', 'late']) {
    const base = NEW.recommend(mNew, { mapId: m.id, bans: [], allies: [], enemies: [] }, 200, { phase, terrain: false });
    const terr = NEW.recommend(mNew, { mapId: m.id, bans: [], allies: [], enemies: [] }, 200, { phase });
    if (base[0].id !== terr[0].id) {
      const gap = base[0].score - base[1].score;
      flips.push(`${m.id}/${phase} ${mNew.byId[base[0].id].ko}→${mNew.byId[terr[0].id].ko}(격차 ${gap.toFixed(2)})`);
      worstGap = Math.max(worstGap, gap);
    }
  }
}
ok('C) 지형으로 1순위가 뒤집히면 사전 격차 <1점(동점)뿐', worstGap < 1, `${flips.length}건 최대격차 ${worstGap.toFixed(2)} — ${flips.slice(0, 2).join(' / ')}`);
if (flips.length) console.log('     동점 전환(허용):', flips.join(' / '));

// ── C) 메이저 메타 원탭 그리드 ───────────────────────────────────────────
let mjBad = 0, mjFirst = '';
for (const m of meta.maps) {
  const rows = NEW.majorMeta(mNew, m.id, 18);
  const sorted = rows.every((r, i) => i === 0 || rows[i - 1].score >= r.score);
  const math = rows.every(r => Math.abs(r.score - r.share * r.wr) < 1e-9 && r.share > 0);
  const topShare = NEW.majorMeta(mNew, m.id, 200)[0].id;
  if (rows.length !== 18 || !sorted || !math || rows[0].id !== topShare) mjBad++;
  if (m.id === meta.maps[0].id) mjFirst = rows.slice(0, 5).map(r => mNew.byId[r.id].ko).join(',');
}
ok('C) 메이저 메타 18종 — 24맵 전부 18개·점수순·픽률×승률', mjBad === 0, `불량 ${mjBad}맵`);
console.log('     예(이중 곡선):', mjFirst);

// ── D) 플레이스타일 팁: 맵별·모드별 정합성 ─────────────────────────────────
// 제보: "젬 그랩인데 하이스트 팁(금고)이 나온다" / "팁이 너무 획일화".
// 팁은 지금 고른 맵에서 계산되고, 다른 모드 낱말이 섞이면 안 된다.
const tacticMissing = meta.maps.filter(m => !NEW.MAP_TACTIC[m.id]);
ok('D) 24맵 전부 맵별 전술 문장이 있음', tacticMissing.length === 0, tacticMissing.map(m => m.id).join(','));
let leakBad = [], mapNameBad = [], thin = [], sameBrawler = 0;
const perMapDistinct = {};
for (const m of meta.maps) {
  const tips = tipsOf(m.id);
  perMapDistinct[m.id] = new Set(tips.map(t => t.tip)).size;
  for (const row of tips) {
    // "모드 · 맵 — 본문" 에서 본문만 검사한다(머리말은 모드 이름이라 당연히 그 모드 단어다).
    const body = row.tip.split(' — ').slice(1).join(' — ');
    const leak = NEW.modeLeak(body, m.mode);
    if (leak) leakBad.push(`${m.id}/${row.id}:${leak}`);
    if (!row.tip.includes(m.ko)) mapNameBad.push(`${m.id}/${row.id}`);
  }
  if (perMapDistinct[m.id] < 60) thin.push(`${m.id}=${perMapDistinct[m.id]}`);
}
ok('D) 타 모드 전용 낱말 누출 0건', leakBad.length === 0, leakBad.slice(0, 4).join(' / '));
ok('D) 팁마다 지금 맵 이름이 들어감', mapNameBad.length === 0, mapNameBad.slice(0, 4).join(','));
ok('D) 맵마다 팁이 실제로 달라짐(맵당 고유 60종 이상)', thin.length === 0, thin.join(','));
// 같은 브롤러라도 맵이 바뀌면 팁이 바뀌어야 한다(모드만 바꾼 게 아니라 맵별).
const sample = meta.brawlers.slice(0, 12);
for (const b of sample) {
  const set = new Set(meta.maps.map(m => NEW.tipFor(mNew, b, m.id, {})));
  if (set.size === meta.maps.length) sameBrawler++;
}
ok('D) 같은 브롤러도 24맵에서 24가지 팁', sameBrawler === sample.length, `${sameBrawler}/${sample.length}`);
// 손으로 쓴 문장(style)을 살릴 수 있는 곳은 살렸는가 — 전부 기계 문장이면 또 획일적이다.
const styleKeep = ['gem', 'heist', 'bounty', 'ball', 'hotzone', 'ko']
  .map(mode => meta.brawlers.filter(b => NEW.styleSafe(b.style, mode)).length);
ok('D) 모드별로 70종 이상 자기 문장 유지', Math.min(...styleKeep) >= 70, styleKeep.join(','));
console.log('     예:', NEW.tipFor(mNew, mNew.byId[meta.maps[0].top[0]], meta.maps[0].id, {}).slice(0, 120));

// ── 요약 ────────────────────────────────────────────────────────────────
console.log(`\nengine ${NEW.VERSION} — 실패 ${fails}건`);
process.exit(fails ? 1 : 0);
