import { JSDOM } from 'jsdom';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const meta = fs.readFileSync(path.join(ROOT, 'data/meta.json'), 'utf8');

const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://crashedsystem.github.io/bsro/' });
const { window } = dom;
// stub fetch for data/meta.json (site-relative), and no network for images
window.fetch = async (url) => {
  if (String(url).endsWith('data/meta.json')) return { ok: true, status: 200, text: async () => meta };
  return { ok: false, status: 404, text: async () => '' };
};
window.eval(fs.readFileSync(path.join(ROOT, 'engine.js'), 'utf8'));
window.eval(fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8'));
await new Promise(r => setTimeout(r, 400));

const $ = (s) => window.document.querySelector(s);
const $$ = (s) => [...window.document.querySelectorAll(s)];
const fail = [];
const check = (name, cond, extra = '') => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); if (!cond) fail.push(name); };

check('modes rendered 6', $$('#modeTabs button').length === 6, String($$('#modeTabs button').length));
check('maps rendered 4 for gem', $$('#mapGrid button').length === 4, String($$('#mapGrid button').length));
check('map info has top4', /실측 상위 4픽/.test($('#mapInfoBar').textContent));
check('map info shows sample', /표본/.test($('#mapInfoBar').textContent));
check('data version shown', /데이터 \d{4}-/.test($('#dataVersion').textContent), $('#dataVersion').textContent);
check('status hidden', $('#loadStatus').style.display === 'none', $('#loadStatus').textContent);
check('3 recommendations', $$('#recList .rec-card').length === 3);
check('top1 has portrait', !!$('#recList .rec-card.top1 img.pt'));
check('trio box filled', $('#trioBox').textContent.includes('3인 조합'));
check('quick bans present', $$('#quickBans [data-qban]').length > 0);
const recNames = $$('#recList .rec-name').map(e => e.textContent);
console.log('  recs:', recNames.join(', '));

// interaction: add a ban via quick tag, then verify recommendations update and exclude it
const firstBan = $('#quickBans [data-qban]');
const banId = firstBan.dataset.qban;
firstBan.onclick();
await new Promise(r => setTimeout(r, 20));
check('ban added', $('#banCount').textContent === '1/6', $('#banCount').textContent);
check('banned excluded', !$$('#recList .rec-name').map(e=>e.textContent).includes(
  [...window.document.querySelectorAll('#banSlots .slot-chip')][0].textContent.replace(' ✕','').trim()));

// open modal and pick an enemy
$$('#enemySlots [data-act="add-enemy"]')[0].onclick();
await new Promise(r => setTimeout(r, 20));
check('modal open', $('#modalBackdrop').classList.contains('open'));
check('modal grid 109', $$('#brawlerGrid .b-item').length === 109, String($$('#brawlerGrid .b-item').length));
check('modal items have portraits', $$('#brawlerGrid .b-item img.pt').length === 109);
const firstEnemy = $('#brawlerGrid .b-item');
const enemyName = firstEnemy.querySelector('.b-name').textContent;
firstEnemy.onclick();
await new Promise(r => setTimeout(r, 20));
check('enemy added', $('#enemyCount').textContent === '1/3', $('#enemyCount').textContent);
check('rec context mentions enemy', /상대 1명 반영/.test($('#recContext').textContent), $('#recContext').textContent);

// role filter
$$('#enemySlots [data-act="add-enemy"]')[0].onclick();
await new Promise(r => setTimeout(r, 5));
const roleBtns = $$('#roleFilters button');
check('role chips 8', roleBtns.length === 8, String(roleBtns.length));
roleBtns[2].onclick();
await new Promise(r => setTimeout(r, 5));
const filtered = $$('#brawlerGrid .b-item').length;
check('role filter reduces list', filtered > 0 && filtered < 109, String(filtered));

// search (reset role filter first)
$$('#roleFilters button')[0].onclick();
await new Promise(r => setTimeout(r, 5));
$('#searchInput').value = '에드거';
$('#searchInput').oninput({ target: { value: '에드거' } });
await new Promise(r => setTimeout(r, 5));
check('search Korean works', $$('#brawlerGrid .b-name').some(e=>e.textContent.includes('에드거')));

console.log(fail.length ? `\n${fail.length} FAILED` : '\nALL PASS');
process.exit(fail.length ? 1 : 0);
