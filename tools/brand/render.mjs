// Renders the brand kit of every hub item from tools/brand/brand.json:
//   tools/brand/out/<id>/icon.png   512x512 (glyph items: also icon.svg)
//   tools/brand/out/<id>/promo.jpg  1200x630 store-style feature graphic
// Needs Playwright (any project's install): PLAYWRIGHT_DIR=<node_modules> and CHROME=<chrome.exe> if the bundled browser is missing.
// Usage: node tools/brand/render.mjs [id ...]
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PROJECTS = process.env.PROJECTS_DIR || path.resolve(HERE, '../../..'); // folder holding all project checkouts
const OUT = path.join(HERE, 'out');
const require = createRequire(process.env.PLAYWRIGHT_DIR ? path.join(process.env.PLAYWRIGHT_DIR, 'x.js') : import.meta.url);
const { chromium } = require('playwright');

const kit = JSON.parse(await readFile(path.join(HERE, 'brand.json'), 'utf8'));
const only = process.argv.slice(2);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Glyphs on a 512 canvas; drawn with the item's accent gradient (stroke "url(#a)", fill "url(#a)").
const S = 'fill="none" stroke="url(#a)" stroke-width="26" stroke-linecap="round" stroke-linejoin="round"';
const GLYPHS = {
  headset: `<path ${S} d="M140 300v-44a116 116 0 0 1 232 0v44"/><rect x="112" y="276" width="64" height="112" rx="28" fill="url(#a)"/><rect x="336" y="276" width="64" height="112" rx="28" fill="url(#a)"/><path ${S} stroke-width="20" d="M220 344v-28M256 352v-64M292 344v-40"/>`,
  cloudlink: `<path ${S} d="M164 344h188a64 64 0 0 0 6-128 98 98 0 0 0-186-20 74 74 0 0 0-8 148z"/><path ${S} stroke-width="22" d="M232 290h-24a26 26 0 0 0 0 52h24M280 290h24a26 26 0 0 1 0 52h-24M228 316h56"/>`,
  shieldbolt: `<path ${S} d="M256 100l124 46v92c0 92-54 152-124 180-70-28-124-88-124-180v-92z"/><path fill="url(#a)" d="M276 160l-80 122h54l-20 92 86-130h-56z"/>`,
  squad: `<path ${S} stroke-width="30" d="M150 262l106-92 106 92"/><path ${S} stroke-width="30" d="M186 318l70-60 70 60" opacity=".6"/><circle cx="172" cy="380" r="22" fill="url(#a)"/><circle cx="228" cy="380" r="22" fill="url(#a)"/><circle cx="284" cy="380" r="22" fill="url(#a)"/><circle cx="340" cy="380" r="22" fill="url(#a)"/>`,
  ship: `<path fill="url(#a)" d="M96 318h320l-40 52H144z"/><path fill="url(#a)" d="M206 318v-44h40v-36h30v80z"/><path ${S} stroke-width="16" d="M150 302h52M312 302h56M262 226v-40"/><path ${S} stroke-width="14" d="M108 406q24-14 48 0t48 0 48 0 48 0 48 0 48 0 48 0"/>`,
  bulb: `<path ${S} d="M256 104a100 100 0 0 0-60 180c14 12 22 26 22 42v10h76v-10c0-16 8-30 22-42a100 100 0 0 0-60-180z"/><path ${S} d="M224 380h64M234 414h44"/><path fill="url(#a)" d="M256 160l14 36 36 14-36 14-14 36-14-36-36-14 36-14z"/>`,
  tiles: `<rect x="132" y="132" width="108" height="108" rx="26" ${S} stroke-width="22"/><rect x="272" y="132" width="108" height="108" rx="26" ${S} stroke-width="22"/><rect x="132" y="272" width="108" height="108" rx="26" ${S} stroke-width="22"/><rect x="284" y="284" width="108" height="108" rx="26" fill="url(#a)" transform="rotate(12 338 338)"/>`,
  terminal: `<rect x="100" y="132" width="312" height="248" rx="36" ${S} stroke-width="22"/><path ${S} d="M166 226l48 40-48 40"/><path ${S} d="M246 314h80"/><circle cx="364" cy="176" r="14" fill="url(#a)"/>`,
  candles: `<path ${S} stroke-width="10" d="M166 190v170M256 150v150M346 110v150"/><rect x="146" y="222" width="40" height="104" rx="8" fill="url(#a)" opacity=".55"/><rect x="236" y="182" width="40" height="92" rx="8" fill="url(#a)" opacity=".8"/><rect x="326" y="140" width="40" height="88" rx="8" fill="url(#a)"/><path ${S} stroke-width="20" d="M120 408l110-72 52 30 108-96M330 270h60v60"/>`,
};

function iconSvg(it) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
<defs>
  <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#131c31"/><stop offset="1" stop-color="#070b16"/></linearGradient>
  <radialGradient id="glow" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="${it.accent}" stop-opacity=".38"/><stop offset="1" stop-color="${it.accent}" stop-opacity="0"/></radialGradient>
  <linearGradient id="a" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${it.accent2 || it.accent}"/><stop offset="1" stop-color="${it.accent}"/></linearGradient>
  <filter id="blur" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="14"/></filter>
</defs>
<rect width="512" height="512" rx="116" fill="url(#bg)"/>
<circle cx="256" cy="256" r="230" fill="url(#glow)"/>
<g filter="url(#blur)" opacity=".75">${GLYPHS[it.icon.glyph]}</g>
<g>${GLYPHS[it.icon.glyph]}</g>
<rect x="3" y="3" width="506" height="506" rx="113" fill="none" stroke="${it.accent}" stroke-opacity=".28" stroke-width="3"/>
</svg>`;
}

const CHECK = (c) => `<svg viewBox="0 0 24 24" width="22" height="22"><circle cx="12" cy="12" r="11" fill="${c}" fill-opacity=".18"/><path d="M7 12.5l3.2 3.2L17 9" fill="none" stroke="${c}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

function promoHtml(it, iconUrl, badgeUrl = '') {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
*{box-sizing:border-box;margin:0}
body{width:1200px;height:630px;overflow:hidden;font-family:"Segoe UI Variable Display","Segoe UI",Inter,system-ui,sans-serif;color:#eef2ff;background:#070a14}
.bg{position:absolute;inset:0;background:
  radial-gradient(600px 520px at 930px 300px, ${it.accent}55, transparent 70%),
  radial-gradient(520px 420px at 1100px 620px, ${it.accent2 || it.accent}33, transparent 70%),
  radial-gradient(700px 500px at 0 0, #1b2440, transparent 70%),
  linear-gradient(160deg,#0d1324,#060912)}
.grid{position:absolute;inset:0;background-image:linear-gradient(#ffffff08 1px,transparent 1px),linear-gradient(90deg,#ffffff08 1px,transparent 1px);background-size:40px 40px;mask-image:radial-gradient(600px 500px at 900px 300px,#000,transparent)}
.l{position:absolute;left:64px;top:56px;width:640px}
.kick{font-size:17px;letter-spacing:.14em;text-transform:uppercase;font-weight:700;color:${it.accent}}
h1{font-size:${it.title.length > 20 ? 50 : 62}px;line-height:1.02;font-weight:800;margin-top:14px;letter-spacing:-.02em}
.tag{font-size:26px;line-height:1.25;color:#c7d0e6;margin-top:12px;font-weight:500}
ul{list-style:none;padding:0;margin-top:30px;display:grid;gap:16px}
li{display:grid;grid-template-columns:30px 1fr;align-items:start}
li svg{margin-top:2px}
li b{display:block;font-size:21px;font-weight:700;color:#fff}
li span{display:block;font-size:17px;color:#9aa6c2;margin-top:1px}
.chips{position:absolute;left:64px;bottom:44px;display:flex;gap:10px}
.chip{font-size:15px;font-weight:600;padding:7px 14px;border-radius:999px;border:1px solid ${it.accent}66;background:${it.accent}1f;color:#fff}
.r{position:absolute;left:760px;top:105px;width:340px;height:340px;display:grid;place-items:center}
.ring{position:absolute;border-radius:50%;border:1.5px solid ${it.accent}40}
.r1{inset:-40px}.r2{inset:-90px;border-color:${it.accent}22}
.halo{position:absolute;inset:20px;border-radius:30%;background:${it.accent};filter:blur(60px);opacity:.45}
.ic{position:relative;width:300px;height:300px;border-radius:66px;box-shadow:0 30px 80px #000a,0 0 0 1px #ffffff14;object-fit:cover}
.badge{position:absolute;right:40px;bottom:28px;width:112px;height:112px;object-fit:contain}
.hand{position:absolute;right:${badgeUrl ? 172 : 48}px;bottom:42px;font-size:15px;color:#8b95b0;font-weight:600;letter-spacing:.02em}
</style></head><body><div class="bg"></div><div class="grid"></div>
<div class="l"><div class="kick">${esc(it.kicker)}</div><h1>${esc(it.title)}</h1><p class="tag">${esc(it.tagline)}</p>
<ul>${it.features.map(([b, s]) => `<li>${CHECK(it.accent)}<div><b>${esc(b)}</b><span>${esc(s)}</span></div></li>`).join('')}</ul></div>
<div class="chips">${(it.chips || []).map((c) => `<span class="chip">${esc(c)}</span>`).join('')}</div>
<div class="r"><div class="ring r2"></div><div class="ring r1"></div><div class="halo"></div><img class="ic" src="${iconUrl}"></div>
${badgeUrl ? `<img class="badge" src="${badgeUrl}">` : ''}<div class="hand">jerry-tools · JerryT2T</div>
</body></html>`;
}

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
for (const it of kit.items) {
  if (only.length && !only.includes(it.id)) continue;
  const dir = path.join(OUT, it.id);
  await mkdir(dir, { recursive: true });
  let iconPng;
  if (it.icon.glyph) {
    const svg = iconSvg(it);
    await writeFile(path.join(dir, 'icon.svg'), svg);
    await page.setViewportSize({ width: 512, height: 512 });
    await page.setContent(`<html><body style="margin:0;background:transparent">${svg}</body></html>`);
    iconPng = await page.locator('svg').screenshot({ omitBackground: true });
  } else {
    iconPng = await readFile(path.join(PROJECTS, it.icon.file));
  }
  await writeFile(path.join(dir, 'icon.png'), iconPng);
  await page.setViewportSize({ width: 1200, height: 630 });
  const badge = it.badge ? `data:image/png;base64,${(await readFile(path.join(PROJECTS, it.badge))).toString('base64')}` : '';
  await page.setContent(promoHtml(it, `data:image/png;base64,${iconPng.toString('base64')}`, badge), { waitUntil: 'load' });
  await page.screenshot({ path: path.join(dir, 'promo.jpg'), type: 'jpeg', quality: 88 });
  console.log('rendered', it.id);
}
await browser.close();
