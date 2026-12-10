#!/usr/bin/env node
// meta.json 생성기 — 웹과 Android가 함께 쓰는 단일 데이터 소스.
//
// 입력(가능한 것만, 없으면 이전 meta.json 값을 유지):
//   1. legacy seed  : 기존 index.html에서 뽑아 둔 109종 × 24맵 승률 (tools/extract-legacy.cjs)
//   2. Draft Lookout: 최신 맵별 승률/표본 + 로스터(공식 ID). 실패해도 빌드는 계속된다.
//   3. 한국어 공식명 : curated-ko.json (공식 명칭 1:1 매핑. 발번역 금지 원칙)
//   4. 초상화        : bsro/assets/portraits/{id}.png 로 내려받아 커밋한다.
//   5. 스파/가젯     : brawlapi.com 의 starPowers/gadgets 배열(게임 안 1·2번 순서)을
//                     meta.json 의 sp/gd 에 넣고, 아이콘을 assets/builds/ 로 내려받는다.
//
// 출력:
//   data/meta.json        버전·해시 포함. 앱이 hash만 보고 갱신 여부를 판단한다.
//   data/meta-meta.json   빌드 요약(디버깅/CI 로그용)
//
// 사용:
//   node tools/build-meta.mjs [--offline] [--maps=3] [--no-portraits] [--builds-only]
//   --offline      네트워크를 쓰지 않고 legacy seed + 기존 meta.json만 사용
//   --maps=N       Draft Lookout에서 새로 긁을 맵 수 (기본 24, 테스트용)
//   --builds-only  승률·맵은 그대로 두고 스파/가젯 매핑·아이콘만 갱신(수동 보수용)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const ENGINE = require(path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'engine.js'));

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const args = process.argv.slice(2);
const OFFLINE = args.includes('--offline');
const NO_PORTRAITS = args.includes('--no-portraits');
const MAP_LIMIT = Number((args.find(a => a.startsWith('--maps=')) || '').split('=')[1] || 24);
const BUILDS_ONLY = args.includes('--builds-only');

const SEED = path.join(ROOT, 'tools', 'seeds', 'legacy-seed.json');
const CURATED = path.join(ROOT, 'data', 'curated-ko.json');
const OUT = path.join(ROOT, 'data', 'meta.json');
const OUT_META = path.join(ROOT, 'data', 'meta-meta.json');
const PORTRAITS = path.join(ROOT, 'assets', 'portraits');
const BUILDS = path.join(ROOT, 'assets', 'builds');
const BRAWLAPI = 'https://api.brawlapi.com/v1/brawlers';

const DL = 'https://draftlookout.com';
const UA = 'Mozilla/5.0 (compatible; bsro-metabuilder/1.0; +https://github.com/CrashedSystem/bsro)';

function log(...a) { console.log('[meta]', ...a); }
function readJson(p, dflt) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return dflt; } }
async function get(url, asText = true) {
  if (OFFLINE) return null;
  try {
    const r = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(30000) });
    if (!r.ok) { log('HTTP', r.status, url); return null; }
    return asText ? await r.text() : Buffer.from(await r.arrayBuffer());
  } catch (e) { log('fetch 실패', url, e.message); return null; }
}

// 슬러그: 'Mr. P' → 'mr-p', 'Larry & Lawrie' → 'larry-lawrie'
function slug(name) {
  return String(name).toLowerCase().replace(/&/g, ' ').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

// ── 1. 로스터 ─────────────────────────────────────────────────────────────
// Draft Lookout /brawlers/ 에서 이름·슬러그·공식 ID를 읽는다. 실패하면 seed로 대체.
async function fetchRoster() {
  const html = await get(`${DL}/brawlers/`);
  if (!html) return null;
  const rows = [...html.matchAll(/brawlers\/([a-z0-9-]+)\/"><img[^>]*?(\d+)\.png"[^>]*>.*?<span>([^<]+)<\/span>/gs)];
  if (rows.length < 100) { log('로스터 파싱 부족', rows.length); return null; }
  return rows.map(m => ({ slug: m[1], officialId: m[2], name: m[3].trim() }));
}

// ── 2. 맵 페이지 ─────────────────────────────────────────────────────────
// <li ... data-wr="60.075" data-pr="..." data-sets="268" data-rank="1">
//   <a href="../../brawlers/damian/"><img ... src=".../16000104.png" ...><span>Damian</span>
async function fetchMap(mapId) {
  const html = await get(`${DL}/maps/${mapId}/`);
  if (!html) return null;
  const totalM = html.match(/([\d,]+)\s+decided Ranked sets/);
  const rangeM = html.match(/sets on this map,\s*([^<]+?)\.<\/p>/);
  const stats = {};
  // 한 <li> = 한 브롤러. li 밖으로 정규식이 넘어가면 다른 행과 섞이므로 블록 단위로 자른다.
  const blocks = html.match(/<li[^>]*data-wr="[\d.]+".*?<\/li>/gs) || [];
  for (const b of blocks) {
    const wr = b.match(/data-wr="([\d.]+)"/);
    const pr = b.match(/data-pr="([\d.]+)"/);
    const sets = b.match(/data-sets="(\d+)"/);
    const img = b.match(/(\d+)\.png/);
    const nm = b.match(/<span>([^<]+)<\/span>/);
    if (!wr || !img) continue;
    stats[img[1]] = {
      wr: Number(wr[1]),
      pr: pr ? Number(pr[1]) : null,
      sets: sets ? Number(sets[1]) : 0,
      name: nm ? nm[1].trim() : null,
    };
  }
  return {
    totalSets: totalM ? Number(totalM[1].replace(/,/g, '')) : null,
    range: rangeM ? rangeM[1].trim() : null,
    stats,
  };
}

// ── 3. 초상화 ────────────────────────────────────────────────────────────
// bsro/assets/portraits/{officialId}.png — 웹과 Android가 같은 경로를 참조한다.
async function downloadPortrait(officialId) {
  const dest = path.join(PORTRAITS, `${officialId}.png`);
  if (fs.existsSync(dest) && fs.statSync(dest).size > 1000) return 'cached';
  const buf = await get(`${DL}/assets/brawlers/${officialId}.png`, false);
  if (!buf || buf.length < 500) return 'failed';
  fs.writeFileSync(dest, buf);
  return 'downloaded';
}

// ── 4. 스파/가젯 ─────────────────────────────────────────────────────────
// brawlapi.com: 브롤러마다 starPowers / gadgets 가 **게임 안 1·2번 자리 순서**로 온다.
// data/curated-ko.json 의 한국어 이름 배열도 같은 순서다(109종 대조).
// meta.json 에는 아이콘을 그릴 숫자 ID 만 sp / gd 로 넣는다(파일 크기를 아끼고,
// 이름은 이미 build 에 있다). 아이콘은 assets/builds/{star|gadget}/{id}.png.
async function fetchBuildMap() {
  if (OFFLINE) return null;
  const text = await get(BRAWLAPI);
  if (!text) return null;
  try {
    const list = (JSON.parse(text).list) || [];
    const map = new Map();
    for (const b of list) {
      map.set(String(b.id), {
        sp: (b.starPowers || []).map(s => Number(s.id)).filter(Boolean),
        gd: (b.gadgets || []).map(g => Number(g.id)).filter(Boolean),
      });
    }
    log('brawlapi 스파/가젯', map.size, '종');
    return map;
  } catch (e) {
    log('brawlapi 파싱 실패', e.message);
    return null;
  }
}

function buildIconUrl(kind, id) {
  const dir = kind === 'star' ? 'star-powers' : 'gadgets';
  // borderless(투명)는 최신 브롤러에 아직 없다. regular 는 109종 전부 있고,
  // 금별(스파)/초록(가젯) 테두리가 붙어 있어 어느 쪽인지 더 빨리 읽힌다.
  return `https://cdn.brawlify.com/${dir}/regular/${id}.png`;
}

async function downloadBuildIcon(kind, id) {
  const dir = path.join(BUILDS, kind === 'star' ? 'star' : 'gadget');
  const dest = path.join(dir, `${id}.png`);
  if (fs.existsSync(dest) && fs.statSync(dest).size > 500) return 'cached';
  fs.mkdirSync(dir, { recursive: true });
  const buf = await get(buildIconUrl(kind, id), false);
  if (!buf || buf.length < 500) return 'failed';
  fs.writeFileSync(dest, buf);
  return 'downloaded';
}

// brawlers 배열에 sp/gd 를 붙인다. brawlapi 에 없는 브롤러(신규·미공개)는
// 이전 meta.json 값을 유지하고, 그것도 없으면 null 로 둔다(화면은 글리프로 대체).
async function attachBuilds(brawlers, buildMap, prevBrawlers) {
  const prevById = new Map((prevBrawlers || []).map(b => [b.id, b]));
  let mapped = 0, kept = 0, none = 0;
  for (const b of brawlers) {
    const a = buildMap && b.officialId ? buildMap.get(String(b.officialId)) : null;
    const old = prevById.get(b.id);
    if (a && a.sp.length) {
      b.sp = a.sp;
      b.gd = a.gd;
      mapped++;
    } else if (old && Array.isArray(old.sp) && old.sp.length) {
      b.sp = old.sp;
      b.gd = old.gd || null;
      kept++;
    } else {
      b.sp = null;
      b.gd = null;
      none++;
    }
  }
  const stats = { mapped, kept, none, icons: { downloaded: 0, cached: 0, failed: 0 } };
  if (NO_PORTRAITS) return stats;
  for (const b of brawlers) {
    for (const [kind, ids] of [['star', b.sp], ['gadget', b.gd]]) {
      for (const id of ids || []) {
        const r = await downloadBuildIcon(kind, id);
        stats.icons[r === 'downloaded' ? 'downloaded' : r === 'cached' ? 'cached' : 'failed']++;
      }
    }
  }
  log('스파/가젯 매핑', JSON.stringify({ mapped, kept, none }), '· 아이콘', JSON.stringify(stats.icons));
  return stats;
}

// ── main ────────────────────────────────────────────────────────────────
const seed = readJson(SEED, null);
if (!seed) { console.error('legacy seed 없음:', SEED); process.exit(1); }
const curated = readJson(CURATED, { names: {}, aliases: {} });
const prev = readJson(OUT, null);

// --builds-only: 승률·맵 데이터는 그대로 두고 스파/가젯 매핑·아이콘만 갱신한다.
// (6시간 자동 갱신이 아니라, brawlapi 에 새 브롤러가 올라왔을 때 수동으로 돌리는 보수 경로)
if (BUILDS_ONLY) {
  if (!prev) { console.error('meta.json 없음:', OUT); process.exit(1); }
  const brawlers = prev.brawlers || [];
  const map = await fetchBuildMap();
  const stats = await attachBuilds(brawlers, map, brawlers);
  const core = { ...prev };
  delete core.version;
  delete core.hash;
  core.counts = { ...(prev.counts || {}), withBuilds: brawlers.filter(b => Array.isArray(b.sp) && b.sp.length).length };
  const hash = crypto.createHash('sha256').update(JSON.stringify(core)).digest('hex');
  const meta = { ...core, version: new Date().toISOString().slice(0, 10) + '+' + hash.slice(0, 12), hash };
  fs.writeFileSync(OUT, JSON.stringify(meta, null, 1) + '\n');
  fs.writeFileSync(OUT_META, JSON.stringify({
    version: meta.version, hash, generatedAt: meta.generatedAt, counts: meta.counts, builds: stats,
  }, null, 2) + '\n');
  log('완료(빌드만)', meta.version, JSON.stringify(meta.counts));
  process.exit(0);
}

// 로스터: seed(109종, 검증된 한국어명/상성/스타일)이 기준. 공식 ID는 DL에서 보강.
const roster = await fetchRoster();
const officialBySlug = new Map();
const officialByName = new Map();
if (roster) {
  roster.forEach(r => { officialBySlug.set(r.slug, r); officialByName.set(r.name, r); });
  log('Draft Lookout 로스터', roster.length, '종');
} else {
  log('로스터 소스 없음 — 공식 ID는 기존 meta.json/curated에서 가져옵니다');
}

const prevById = new Map();
if (prev) (prev.brawlers || []).forEach(b => prevById.set(b.id, b));

function resolveOfficial(name) {
  const r = officialByName.get(name) || officialBySlug.get(slug(name));
  if (r) return r;
  const alias = curated.aliases && curated.aliases[name];
  if (alias) {
    const a = officialByName.get(alias) || officialBySlug.get(slug(alias));
    if (a) return a;
  }
  return null;
}

// 맵 승률: Draft Lookout 최신값을 우선하고, 못 가져온 맵은 seed 값을 그대로 둔다.
const mapIds = seed.maps.map(m => m.id);
const live = {};
let fetchedMaps = 0;
if (!OFFLINE) {
  for (const id of mapIds.slice(0, MAP_LIMIT)) {
    const r = await fetchMap(id);
    if (r && Object.keys(r.stats).length >= 30) {
      live[id] = r;
      fetchedMaps++;
      log('맵 갱신', id, Object.keys(r.stats).length, '종', r.totalSets ? `표본 ${r.totalSets}` : '');
    }
  }
  log('Draft Lookout에서 갱신한 맵', fetchedMaps, '/', MAP_LIMIT);
}

// 브롤러 목록 구성
const brawlers = seed.brawlers.map(b => {
  const off = resolveOfficial(b.id);
  const old = prevById.get(b.id);
  const known = curated.names[b.id] || (old && old.ko) || null;
  // 한국어 공식명: curated 매핑이 있을 때만 신뢰. 없으면 seed 값 유지, 신규는 name 그대로 표시(임시).
  const ko = known || b.ko;
  return {
    id: b.id,
    ko,
    name: off ? off.name : (old && old.name) || b.id,
    slug: off ? off.slug : (old && old.slug) || slug(b.id),
    officialId: off ? off.officialId : (old && old.officialId) || null,
    role: b.role,
    tier: b.tier,
    wr: b.wr,
    safe: b.safe,
    beats: b.beats,
    loses: b.loses,
    style: b.style,
    // 공식 스타파워/가젯 명칭(curated)이 있으면 그것을 쓰고, 없으면 시드의 추천 조합을 유지한다.
    build: (() => {
      const cb = curated.builds && curated.builds[ko];
      if (cb && cb.star && cb.star.length && cb.gadget && cb.gadget.length) return [cb.star[0], cb.gadget[0]];
      return b.build;
    })(),
    koVerified: !!curated.names[b.id] || !!(old && old.koVerified),
  };
});

// 로스터에는 있지만 seed에 없는 브롤러(신규 추가분) — 승률 데이터가 붙기 전까지 'unknown'
const seedIds = new Set(seed.brawlers.map(b => b.id));
const extras = [];
if (roster) {
  roster.forEach(r => {
    const matched = brawlers.find(b => b.officialId === r.officialId || b.id === r.name || b.id === r.slug);
    if (!matched) extras.push(r.name);
  });
}
if (extras.length) log('seed에 없는 신규 브롤러', extras.length, extras.slice(0, 10));

// ── 스파/가젯 아이콘 매핑 (2026-12-10) ─────────────────────────────────
// 모든 브롤러에 sp(스파 ID 배열)·gd(가젯 ID 배열)를 붙인다. 실패하면 이전 meta.json 값 유지.
const buildMap = await fetchBuildMap();
const buildStats = await attachBuilds(brawlers, buildMap, prev ? prev.brawlers : []);

// 맵별 승률 테이블 (공식 ID 기준 → 앱 이미지 매칭과 같은 키)
const mapWr = {};
const mapMeta = {};
seed.maps.forEach(m => {
  const flat = seed.mapWr[m.id] || [];
  const table = {};
  let total = 0;
  seed.mwIds.forEach((bid, i) => {
    const b = brawlers.find(x => x.id === bid);
    const key = (b && b.officialId) || bid;
    const wr = flat[i * 2] / 10;
    const sets = flat[i * 2 + 1] || 0;
    table[key] = [Math.round(wr * 10), sets];   // 레거시와 같은 압축 형식 [승률×10, 표본]
    total += sets;
  });
  // 실제 데이터가 있으면 Draft Lookout 최신값으로 덮어쓴다(있을 때만).
  const lv = live[m.id];
  if (lv) {
    Object.entries(lv.stats).forEach(([oid, s]) => { table[oid] = [Math.round(s.wr * 10), s.sets]; });
  }
  mapWr[m.id] = table;
  mapMeta[m.id] = {
    sets: lv && lv.totalSets ? lv.totalSets : Math.round(total / 6),
    src: lv ? 'draftlookout' : 'legacy-seed',
    winRange: lv ? lv.range : `${seed.mapWrMeta.from} ~ ${seed.mapWrMeta.to}`,
  };
});

// ── 초상화 ───────────────────────────────────────────────────────────────
let portraitStats = { downloaded: 0, cached: 0, failed: 0 };
if (!NO_PORTRAITS) {
  fs.mkdirSync(PORTRAITS, { recursive: true });
  for (const b of brawlers) {
    if (!b.officialId) { portraitStats.failed++; continue; }
    const r = await downloadPortrait(b.officialId);
    portraitStats[r === 'downloaded' ? 'downloaded' : r === 'cached' ? 'cached' : 'failed']++;
  }
  log('초상화', JSON.stringify(portraitStats));
} else {
  log('초상화 다운로드 건너뜀 (--no-portraits)');
}

// ── 출력 ─────────────────────────────────────────────────────────────────
const now = new Date().toISOString();
// top/trio/bans 는 **내부 id**(이름 기반)로 저장한다.
// mapWr 키만 공식 ID(초상화 파일명)이고, 엔진 입력은 내부 id로 통일한다.
// 웹과 앱이 같은 배열을 읽어야 점수가 100% 같아진다.
// 값은 최종 승률표(라이브 + 레거시 병합)에서 엔진과 같은 알고리즘으로 계산한다.
const internalTable = {};
seed.maps.forEach(m => {
  const t = {};
  Object.entries(mapWr[m.id]).forEach(([oid, v]) => {
    const b = brawlers.find(x => x.officialId === oid) || brawlers.find(x => x.id === oid);
    t[b ? b.id : oid] = v;
  });
  internalTable[m.id] = t;
});
const listModel = ENGINE.buildModel({
  brawlers: brawlers.map(b => ({ id: b.id, role: b.role })),
  maps: seed.maps.map(m => ({ id: m.id })),
  mapWr: internalTable,
});
const maps = seed.maps.map(m => {
  const lm = listModel.mapById[m.id];
  return {
    id: m.id, mode: m.mode,
    // 맵 한국어 이름: curated.mapNames(인게임 리소스에서 추출)를 최우선으로 쓴다.
    ko: (curated.mapNames && curated.mapNames[m.id]) || m.ko,
    en: m.en, desc: m.desc, tags: m.tags,
    top: lm.top, trio: lm.trio, bans: lm.bans,
  };
});

const metaCore = {
  schema: 1,
  generatedAt: now,
  engine: { version: ENGINE.VERSION, weights: ENGINE.WEIGHTS },
  modes: seed.modes,
  roles: seed.roles,
  maps,
  mapWr,
  mapMeta,
  brawlers,
  sources: {
    roster: roster ? 'draftlookout.com/brawlers' : 'legacy-seed',
    mapWr: fetchedMaps ? `draftlookout.com/maps (${fetchedMaps} maps)` : 'legacy-seed (2026-11-23~12-07)',
    legacy: seed._provenance,
  },
  counts: { brawlers: brawlers.length, maps: maps.length, withOfficialId: brawlers.filter(b => b.officialId).length,
            withBuilds: brawlers.filter(b => Array.isArray(b.sp) && b.sp.length).length },
};
const hash = crypto.createHash('sha256').update(JSON.stringify(metaCore)).digest('hex');
const meta = { ...metaCore, version: now.slice(0, 10) + '+' + hash.slice(0, 12), hash };

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(meta, null, 1) + '\n');
fs.writeFileSync(OUT_META, JSON.stringify({
  version: meta.version, hash, generatedAt: now, counts: meta.counts,
  sources: meta.sources, mapsFetched: fetchedMaps, portraits: portraitStats, builds: buildStats, extras,
}, null, 2) + '\n');

log('완료', meta.version);
log('브롤러', meta.counts.brawlers, '· 맵', meta.counts.maps, '· 공식ID', meta.counts.withOfficialId);
log('출력', path.relative(ROOT, OUT), (fs.statSync(OUT).size / 1024).toFixed(1) + ' KB');

