#!/usr/bin/env node
// 기존 index.html 에 인라인으로 있던 데이터/엔진 상수를 한 번만 뽑아 시드로 저장한다.
// 저장소에는 이미 tools/seeds/legacy-seed.json 이 있으므로 평소에는 실행할 필요가 없다.
//
//   node tools/extract-legacy.mjs <옛 index.html> tools/seeds/legacy-seed.json
//
// 데이터/상수를 다시 추출할 때(예: 이전 배포본에서 복원)만 쓴다.
import fs from 'node:fs';
const [htmlPath, outPath] = process.argv.slice(2);
if (!htmlPath || !outPath) { console.error('사용: node tools/extract-legacy.mjs <index.html> <out.json>'); process.exit(2); }
const html = fs.readFileSync(htmlPath, 'utf8');
const start = html.indexOf('// 브롤스타즈 경쟁전 밴픽 도우미 데이터');
const end = html.indexOf('// State\nconst LS_KEY_MAP');
if (start < 0 || end < 0) throw new Error('데이터 선언 블록을 찾지 못했습니다');
const src = html.slice(start, end);
const names = ['MODES','MAPS','ROLES','BRAWLERS','BUILDS','MAP_WR_META','MW_IDS','MAP_WR','MAP_STAT','SCORE_W','THIN_SETS','THIN_PENALTY','WR_PRIOR_SETS'];
const d = new Function(src + `\nreturn {${names.join(',')}};`)();
const out = {
  _provenance: `Extracted from index.html (${new Date().toISOString().slice(0,10)}). Values unchanged.`,
  modes: d.MODES, roles: d.ROLES,
  brawlers: d.BRAWLERS.map(b => ({
    id: b.id, ko: b.ko, role: b.role, tier: b.tier, wr: b.wr, safe: b.safe,
    beats: b.beats, loses: b.loses, style: b.style, build: d.BUILDS[b.id] || null,
  })),
  maps: d.MAPS.map(m => ({
    id: m.id, mode: m.mode, ko: m.ko, en: m.en, desc: m.desc, tags: m.tags,
    top: m.top, trio: m.trio, bans: m.bans,
  })),
  mapWrMeta: d.MAP_WR_META, mwIds: d.MW_IDS, mapWr: d.MAP_WR,
  engine: { scoreW: d.SCORE_W, thinSets: d.THIN_SETS, thinPenalty: d.THIN_PENALTY, wrPriorSets: d.WR_PRIOR_SETS },
};
fs.writeFileSync(outPath, JSON.stringify(out));
console.log('brawlers', out.brawlers.length, 'maps', out.maps.length, 'bytes', fs.statSync(outPath).size);
