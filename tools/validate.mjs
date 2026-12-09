#!/usr/bin/env node
// meta.json 무결성 검증. CI 와 로컬에서 같은 규칙을 본다.
//   - 필수 필드/개수
//   - 24맵 × 109종 승률표
//   - top/trio/bans 가 실제 브롤러를 가리키는지
//   - 초상화 파일이 로스터의 모든 공식 ID 에 대해 존재하는지
//   - 한국어 이름이 비어 있지 않고 중복이 없는지
import fs from 'node:fs';
import path from 'node:path';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const meta = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'meta.json'), 'utf8'));
const errs = [];
const ok = (c, m) => { if (!c) errs.push(m); };

ok(meta.schema === 1, 'schema != 1');
ok(typeof meta.hash === 'string' && meta.hash.length === 64, 'hash 없음/형식 오류');
ok(meta.maps.length === 24, `맵 ${meta.maps.length}개 (24 기대)`);
ok(meta.brawlers.length === 109, `브롤러 ${meta.brawlers.length}종 (109 기대)`);

const ids = new Set(meta.brawlers.map(b => b.id));
const kos = new Set();
for (const b of meta.brawlers) {
  ok(b.id && b.ko && b.name && b.role && b.tier, `필드 누락: ${b.id}`);
  ok(!!b.officialId, `공식 ID 없음: ${b.id}`);
  ok(!kos.has(b.ko), `한국어 이름 중복: ${b.ko}`);
  kos.add(b.ko);
  for (const r of [...(b.beats || []), ...(b.loses || [])]) ok(ids.has(r), `상성 대상 없음: ${b.id} → ${r}`);
  ok(Array.isArray(b.build) && b.build.length === 2, `빌드 누락: ${b.id}`);
  if (Array.isArray(b.build)) {
    // '강화'는 정식 명칭에도 들어간다(예: 지지 '플리에 강화').
    // 자리표시 문구만 잡는다: '... 스타파워', '... 가젯', '추천 ...'
    const bad = b.build.some(v => /스타파워$|가젯$|^추천|강화 스타파워|보조 가젯|유틸 가젯/.test(v));
    ok(!bad, `임시 빌드 명칭: ${b.ko} ${JSON.stringify(b.build)}`);
  }
}
const curated = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'curated-ko.json'), 'utf8'));
for (const m of meta.maps) {
  const official = curated.mapNames && curated.mapNames[m.id];
  ok(!official || official === m.ko, `맵 이름 불일치: ${m.id} (${m.ko} != ${official})`);
  ok(meta.mapWr[m.id], `승률표 없음: ${m.id}`);
  const t = meta.mapWr[m.id] || {};
  ok(Object.keys(t).length === 109, `${m.id} 승률 항목 ${Object.keys(t).length}개 (109 기대)`);
  for (const key of [...m.top, ...m.trio, ...m.bans]) ok(ids.has(key), `${m.id} 목록에 없는 브롤러: ${key}`);
  ok(m.top.length === 5, `${m.id} top ${m.top.length}개 (5 기대)`);
  ok(m.trio.length === 3, `${m.id} trio ${m.trio.length}개 (3 기대)`);
  ok(m.bans.length === 4, `${m.id} bans ${m.bans.length}개 (4 기대)`);
}
const portraitDir = path.join(ROOT, 'assets', 'portraits');
for (const b of meta.brawlers) {
  const f = path.join(portraitDir, `${b.officialId}.png`);
  ok(fs.existsSync(f), `초상화 없음: ${b.officialId}.png (${b.ko})`);
}
const extra = fs.readdirSync(portraitDir).filter(f => f.endsWith('.png') &&
  !meta.brawlers.some(b => `${b.officialId}.png` === f));
if (extra.length) console.log('참고: 로스터에 없는 초상화 파일', extra.length, '개');

if (errs.length) {
  console.error('검증 실패', errs.length, '건');
  errs.slice(0, 30).forEach(e => console.error('  -', e));
  process.exit(1);
}
console.log(`검증 OK — ${meta.version} · 브롤러 ${meta.brawlers.length} · 맵 ${meta.maps.length} · 초상화 ${meta.brawlers.length}`);
