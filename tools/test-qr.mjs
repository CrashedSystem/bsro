#!/usr/bin/env node
// QR 판독기 검증 — vendor/jsQR.js 번들이 실제 QR 스샷에서 친구 초대 링크를 읽어 내는지 확인한다.
//
// 픽스처: tools/fixtures/qr-friend-invite.png  (가짜 태그 TESTQRTAG 로 만든 QR)
//         tools/fixtures/qr-friend-invite.rgba.z (같은 이미지의 RGBA 픽셀, zlib)
// 브라우저에서는 BarcodeDetector 가 먼저 잡고, 없으면 이 jsQR 이 폴백으로 잡는다.
// 실행: node tools/test-qr.mjs   (의존성 없음 — node 내장 zlib/vm 만 쓴다)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import vm from 'node:vm';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const fail = [];
const check = (name, cond, extra = '') => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + extra : ''));
  if (!cond) fail.push(name);
};

// jsQR 은 UMD 번들이라 module/exports 를 주면 CommonJS 로 스스로를 내보낸다.
const src = fs.readFileSync(path.join(ROOT, 'vendor', 'jsQR.js'), 'utf8');
const sandbox = { module: { exports: {} }, exports: {} };
sandbox.exports = sandbox.module.exports;
vm.createContext(sandbox);
vm.runInContext(src, sandbox, { filename: 'vendor/jsQR.js' });
const jsQR = sandbox.module.exports;
check('vendor/jsQR.js 로드(UMD)', typeof jsQR === 'function', typeof jsQR);

const rgba = zlib.inflateSync(fs.readFileSync(path.join(ROOT, 'tools', 'fixtures', 'qr-friend-invite.rgba.z')));
check('픽스처 RGBA 크기', rgba.length > 0 && rgba.length % 4 === 0, String(rgba.length));
const side = Math.sqrt(rgba.length / 4);
check('픽스처가 정사각형 이미지', Number.isInteger(side), `${side}x${side}`);

const code = jsQR(new Uint8ClampedArray(rgba), side, side, { inversionAttempts: 'attemptBoth' });
check('QR 디코딩 성공', !!code && !!code.data, code ? code.data : '판독 실패');

const text = code && code.data ? code.data : '';
const EXPECT = 'https://link.brawlstars.com/invite/friend/kr?tag=TESTQRTAG&token=faketoken123';
check('디코딩 결과 = 친구 초대 링크', text === EXPECT, text);
check('링크에서 tag= 추출', /[?&]tag=TESTQRTAG\b/.test(text), text);
check('token 은 tag 추출에 쓰이지 않음', String(text).split('tag=TESTQRTAG')[1] === '&token=faketoken123', String(text).split('tag=TESTQRTAG')[1]);
check('QR 좌표 4점 반환', !!code && Array.isArray(code.location) === false && !!code.location &&
  ['topLeftCorner', 'topRightCorner', 'bottomLeftCorner', 'bottomRightCorner'].every(k => code.location[k]));

console.log(fail.length ? `\n실패 ${fail.length}건: ${fail.join(' / ')}` : '\nALL PASS');
process.exit(fail.length ? 1 : 0);
