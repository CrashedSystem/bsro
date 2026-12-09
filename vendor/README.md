# vendor/

- `jsQR.js` — [cozmo/jsQR](https://github.com/cozmo/jsQR) v1.4.0 (Apache-2.0) UMD 빌드.
  브라우저에 `BarcodeDetector` 가 없는 경우(iOS Safari 등)의 QR 폴백 판독기입니다.
  `index.html` 이 `vendor/jsQR.js` 를 먼저 읽고, `sw.js` 가 프리캐시합니다.
  - 무결성 확인: `node tools/test-qr.mjs` (가짜 태그 QR 픽스처 디코딩)
  - 라이선스: Apache License 2.0 — 원문 https://github.com/cozmo/jsQR/blob/master/LICENSE
