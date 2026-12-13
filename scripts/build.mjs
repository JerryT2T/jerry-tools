// Renders the static site into dist/ from catalog/allowlist.json (owned) and
// data/*.json (crawled). No framework, no runtime, no serverless functions.
// Usage: node scripts/build.mjs [--all]   (--all renders unapproved items too, local preview only)
import { readFile, writeFile, mkdir, cp, rm } from 'node:fs/promises';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCatalog, compact as compactCatalog } from './wows-catalog.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const ALL = process.argv.includes('--all');
const SITE = process.env.SITE_URL || 'https://jerry-tools.vercel.app';
const HANDLE = 'JerryT2T';

const readJson = async (p, f) => { try { return JSON.parse(await readFile(path.join(ROOT, p), 'utf8')); } catch { return f; } };
const allow = await readJson('catalog/allowlist.json', { items: [], categories: [] });
if (ALL) allow.items.push(...(await readJson('catalog/candidates.local.json', { items: [] })).items);
const DATA = ALL ? '.preview/data' : 'data';
const crawled = (await readJson(`${DATA}/catalog.json`, { items: {} })).items;
const status = await readJson(`${DATA}/status.json`, {});
const crawledAt = status._meta?.crawledAt || new Date().toISOString(); // last successful crawl, not build time

// UI strings per language (src/i18n.json). German is the source; T/LANG switch per rendered page.
const I18N = JSON.parse(await readFile(path.join(ROOT, 'src/i18n.json'), 'utf8'));
const LANGS = Object.keys(I18N);
let T = I18N.de, LANG = 'de';
const tr = (s, v = {}) => s.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? '');
const langPath = (l) => (l === 'de' ? '/' : `/${l}/`);

const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hue = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
const fmtDate = (iso, locale = T.locale, opts = { day: '2-digit', month: 'short', year: 'numeric' }) => iso ? new Date(iso).toLocaleDateString(locale, opts) : '';
const fmtSize = (b) => b > 1e6 ? `${(b / 1e6).toLocaleString(T.locale, { maximumFractionDigits: 1 })} MB` : `${Math.round(b / 1e3)} KB`;
const monthOf = (it) => it.since || (it.created ? it.created.slice(0, 7) : '');

// ---------- merge owned + crawled ----------
const bust = (url) => {
  try { return `${url}?v=${createHash('sha256').update(readFileSync(path.join(ROOT, ALL ? '.preview' : 'public', url))).digest('hex').slice(0, 10)}`; } catch { return url; }
};
const items = allow.items.filter((i) => ALL || i.approved === true).map((i) => {
  const c = crawled[i.id] || {};
  const st = status[i.id] || { state: 'none' };
  const it = { ...c, ...i, description: i.about || c.description || '', status: st };
  // Legal boilerplate from the crawled text moves into a small footnote.
  const nm = it.description.match(/\s*(Not affiliated with[^.]*\.?)/i);
  if (nm) { it.note = nm[1].trim(); it.description = it.description.replace(nm[0], '').trim(); }
  it.month = monthOf(it);
  // Items without a public source (showcase-only, hub subpages) keep their brand kit here: public/brand/<id>/.
  const local = (f) => (existsSync(path.join(ROOT, 'public/brand', i.id, f)) ? `/brand/${i.id}/${f}` : '');
  it.icon = it.icon || local('icon.png');
  it.image = it.image || local('promo.jpg');
  // Crawled images keep a stable file name, so the URL carries a content hash: a changed icon is never served from a stale cache.
  if (it.icon) it.icon = bust(it.icon);
  if (it.image) it.image = bust(it.image);
  // Maturity: explicit "stage" in the allowlist wins, else derived from the crawled release.
  const major = +((c.version || '').match(/^v?(\d+)/)?.[1] ?? -1);
  it.stage = i.stage || (c.prerelease ? 'alpha' : major >= 1 ? 'stable' : major === 0 ? 'beta' : '');
  // A private repo (owned link, never crawled) is shown to collaborators; everyone else gets a 404.
  if (i.privateRepo) it.privateRepoUrl = `https://github.com/${i.privateRepo}`;
  it.isPrivate = !i.website && !i.page && !c.repoUrl && !c.download && !it.privateRepoUrl;
  it.updated = [c.released, c.pushed].filter(Boolean).sort().pop() || '';
  if (c.hacs && c.repoUrl) {
    const [owner, repo] = i.repo.split('/');
    it.hacsUrl = `https://my.home-assistant.io/redirect/hacs_repository/?owner=${owner}&repository=${repo}&category=integration`;
  }
  return it;
});
const cats = allow.categories.filter((c) => c.id !== 'featured');
const isPublic = (i) => !i.isPrivate;
// Category grids show every usable item (featured ones too, so the full list is complete); private ones live in a compact list.
const byCat = (id) => items.filter((i) => i.category === id && isPublic(i));
const privateItems = items.filter((i) => i.isPrivate);
const DAY = 864e5;
const recentReleases = items.reduce((n, i) => n + (i.releases || []).filter((r) => Date.now() - new Date(r.date) < 90 * DAY).length, 0);

// ---------- news ----------
const news = [];
for (const it of items) {
  for (const r of it.releases || []) news.push({ type: 'release', it, date: r.date, title: `${it.name} ${r.tag}`, text: r.summary, url: r.url, pre: r.pre });
  if (it.status.state === 'down' || it.status.state === 'partial') news.push({ type: 'status', it, date: it.status.since, title: it.name, state: it.status.state });
}
news.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
const lastChange = news[0]?.date || new Date().toISOString();
// Hub list: at most two entries per project, so one busy project does not drown the others.
const perItem = {};
const hubNews = news.filter((n) => n.type === 'status' || (perItem[n.it.id] = (perItem[n.it.id] || 0) + 1) <= 2);

// ---------- icons ----------
let monoN = 0; // unique gradient ids: the same monogram appears in news, cards and the CV
function monogram(it, size = 56) {
  const h = hue(it.id);
  const gid = `g-${it.id}-${++monoN}`;
  const letters = it.name.replace(/[^A-Za-z0-9 ]/g, '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  return `<svg class="mono" viewBox="0 0 56 56" width="${size}" height="${size}" aria-hidden="true"><defs><linearGradient id="${gid}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${h} 80% 62%)"/><stop offset="1" stop-color="hsl(${(h + 50) % 360} 75% 45%)"/></linearGradient></defs><rect width="56" height="56" rx="14" fill="url(#${gid})"/><text x="28" y="35.5" text-anchor="middle" font-size="20" font-weight="700" fill="#fff" font-family="system-ui,Segoe UI,sans-serif">${esc(letters)}</text></svg>`;
}
const gameTag = (it) => (it.game ? `<span class="game" dir="ltr">${ICONS.pad}${esc(it.game)}</span>` : '');
const stageChip = (it) => it.stage ? `<span class="stage stage-${it.stage}" title="${esc(T[it.stage + 'Tip'])}">${esc(T[it.stage])}</span>` : '';
const icon = (it, size = 56) => it.icon ? `<img class="ico" src="${esc(it.icon)}" alt="" width="${size}" height="${size}" loading="lazy" decoding="async">` : monogram(it, size);

// ---------- status ----------
function statusBadge(it) {
  const s = it.status.state;
  if (s === 'none' || s === 'up') return ''; // only problems are worth a badge
  const label = s === 'down' ? T.statusDown : T.statusPartial;
  return `<span class="st st-${s}" title="${esc(label)} ${esc(T.statusSince)} ${esc(fmtDate(it.status.since))}"><i></i>${esc(label)}</span>`;
}

// ---------- actions ----------
const ICONS = {
  dl: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M12 3v12m0 0-5-5m5 5 5-5M4 19h16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  open: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M14 4h6v6m0-6L10 14M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  gh: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M12 2a10 10 0 0 0-3.16 19.49c.5.09.68-.22.68-.48v-1.7c-2.78.6-3.37-1.34-3.37-1.34-.45-1.16-1.11-1.47-1.11-1.47-.9-.62.07-.6.07-.6 1 .07 1.53 1.03 1.53 1.03.9 1.52 2.34 1.08 2.91.83.09-.65.35-1.09.63-1.34-2.22-.25-4.55-1.11-4.55-4.94 0-1.09.39-1.98 1.03-2.68-.1-.25-.45-1.27.1-2.64 0 0 .84-.27 2.75 1.02a9.5 9.5 0 0 1 5 0c1.91-1.3 2.75-1.02 2.75-1.02.55 1.37.2 2.39.1 2.64.64.7 1.03 1.59 1.03 2.68 0 3.84-2.34 4.68-4.57 4.93.36.31.68.92.68 1.85v2.74c0 .27.18.58.69.48A10 10 0 0 0 12 2Z"/></svg>',
  ha: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M3 11.5 12 4l9 7.5M5.5 9.5V20h13V9.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  pad: '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M7 8h10a5 5 0 0 1 4.9 6l-.7 3.3a2.2 2.2 0 0 1-3.9.9L15.5 16h-7l-1.8 2.2a2.2 2.2 0 0 1-3.9-.9L2.1 14A5 5 0 0 1 7 8Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M7 11v3M5.5 12.5h3" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="16" cy="11.5" r="1" fill="currentColor"/><circle cx="18" cy="13.5" r="1" fill="currentColor"/></svg>',
  lock: '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
};
function actions(it) {
  const a = [];
  const btn = (href, label, kind, ic, extra = '') => `<a class="btn ${kind}" href="${esc(href)}" rel="noopener" target="_blank" ${extra}>${ICONS[ic]}<span>${label}</span></a>`;
  // An internal subpage of the hub (e.g. the WoWS ship finder) opens in the same tab.
  if (it.page) a.push(`<a class="btn pri" href="${esc(pagePath(it.page))}">${ICONS.open}<span>${esc(T.open)}</span></a>`);
  if (it.website) a.push(btn(it.website, esc(T.open), 'pri', 'open'));
  if (it.download) a.push(btn(it.download.url, `${esc(T.download)} ${esc(it.version || '')}`.trim() + (it.download.channel && it.download.channel !== 'stable' ? ` <em class="ch">${esc(T[it.download.channel] || it.download.channel)}</em>` : ''), it.website ? 'sec' : 'pri', 'dl', `title="${esc(it.download.name)} · ${fmtSize(it.download.size)}"`));
  if (it.hacsUrl) a.push(btn(it.hacsUrl, esc(T.hacs), a.length ? 'sec' : 'pri', 'ha'));
  if (it.repoUrl) a.push(btn(it.repoUrl, 'GitHub', a.length ? 'ghost' : 'pri', 'gh'));
  if (it.privateRepoUrl) a.push(btn(it.privateRepoUrl, `GitHub ${ICONS.lock}`, a.length ? "ghost" : "pri", "gh", `title="${esc(T.privRepo)}"`));
  if (!a.length) a.push(`<span class="priv">${ICONS.lock}${esc(T.privOnly)}</span>`);
  const notes = [];
  if (it.download) notes.push(`${esc(it.download.name.split('.').pop().toUpperCase())} · ${fmtSize(it.download.size)} · ${esc(T.dlNote)}`);
  if (it.download?.sha256) notes.push(`<span class="sha" dir="ltr" title="SHA-256 ${esc(it.download.sha256)}">SHA-256 <code>${esc(it.download.sha256.slice(0, 12))}…</code></span>`);
  if (it.privateRepoUrl) notes.push(esc(T.privRepo));
  if (it.risk) notes.push(esc(T.risk));
  if (it.note) notes.push(`<bdi>${esc(it.note)}</bdi>`);
  return `<div class="acts">${a.join('')}</div>${notes.map((n) => `<p class="fine">${n}</p>`).join('')}`;
}
function metaLine(it) {
  const m = [];
  if (it.version) m.push(`<span class="chip">${esc(it.version)}</span>`);
  if (it.updated) m.push(`<span>${esc(T.updated)} <time datetime="${esc(it.updated)}" data-rel>${esc(fmtDate(it.updated))}</time></span>`);
  else if (it.month) m.push(`<span>${esc(T.since)} ${esc(fmtDate(it.month + '-01', T.locale, { month: 'short', year: 'numeric' }))}</span>`);
  if (it.language) m.push(`<span>${esc(it.language)}</span>`);
  return m.length ? `<div class="meta">${m.join('<b>·</b>')}</div>` : '';
}

function card(it) {
  return `<article class="card" id="${esc(it.id)}" data-cat="${esc(it.category)}" data-q="${esc((it.name + ' ' + (it.game || '') + ' ' + it.description + ' ' + (it.topics || []).join(' ')).toLowerCase())}">
  <header>${icon(it)}<div class="hd">${gameTag(it)}<h3>${esc(it.name)}</h3><div class="badges">${stageChip(it)}${statusBadge(it)}</div></div></header>
  <p dir="auto">${thumb(it)}${esc(it.description)}</p>
  ${metaLine(it)}
  ${actions(it)}
</article>`;
}

// Detail image (promo graphic): a thumbnail on the card opens it large in a dialog. Without an image the card stays as it is.
const thumb = (it) => it.image ? `<button class="thumb" type="button" data-d="d-${esc(it.id)}" aria-label="${esc(tr(T.details, { n: it.name }))}"><img src="${esc(it.image)}" alt="" width="96" height="50" loading="lazy" decoding="async"></button>` : '';
function detail(it) {
  if (!it.image) return '';
  const rel = (it.releases || []).slice(0, 3);
  return `<dialog class="dlg" id="d-${esc(it.id)}" aria-labelledby="dt-${esc(it.id)}">
  <button class="x" type="button" data-close aria-label="${esc(T.close)}">×</button>
  <img class="dimg" src="${esc(it.image)}" alt="${esc(it.name)}" width="1200" height="630" loading="lazy" decoding="async">
  <div class="dbody">
    <div class="dhead">${icon(it, 48)}<div class="hd">${gameTag(it)}<h3 id="dt-${esc(it.id)}">${esc(it.name)}</h3><div class="badges">${stageChip(it)}${statusBadge(it)}</div></div></div>
    <p dir="auto">${esc(it.description)}</p>
    ${it.intro && it.intro !== it.description ? `<p class="intro" dir="auto">${esc(it.intro)}</p>` : ''}
    ${metaLine(it)}
    ${rel.length ? `<ul class="drel">${rel.map((r) => `<li><a href="${esc(r.url)}" target="_blank" rel="noopener"><span class="chip">${esc(r.tag)}</span>${r.summary ? `<span dir="auto">${esc(r.summary)}</span>` : ''}<time datetime="${esc(r.date)}" data-rel>${esc(fmtDate(r.date))}</time></a></li>`).join('')}</ul>` : ''}
    ${actions(it)}
  </div>
</dialog>`;
}

function featured(it) {
  const h = hue(it.id);
  // A promo graphic is a picture with its own text: shown whole on top, not as a darkened background.
  const bg = it.image ? `<button class="fimg" type="button" data-d="d-${esc(it.id)}" aria-label="${esc(tr(T.details, { n: it.name }))}"><img src="${esc(it.image)}" alt="" width="1200" height="630" loading="eager" decoding="async"></button>` : `<div class="fbg fgrad" style="--h:${h}"></div>`;
  return `<article class="feat${it.image ? ' has-img' : ''}" id="top-${esc(it.id)}" data-cat="${esc(it.category)}" data-q="${esc((it.name + ' ' + (it.game || '') + ' ' + it.description).toLowerCase())}">
  ${bg}${it.image ? '' : '<div class="fshade"></div>'}
  <div class="fbody">
    <div class="fhead">${icon(it, 64)}<div><span class="kicker">${esc(T.cats[it.category] || '')}</span>${gameTag(it)}<h3>${esc(it.name)}</h3></div><div class="badges">${stageChip(it)}${statusBadge(it)}</div></div>
    <p dir="auto">${esc(it.description)}</p>
    ${metaLine(it)}
    ${actions(it)}
  </div>
</article>`;
}

function newsList(list, limit = 10) {
  if (!list.length) return `<p class="empty">${esc(T.noNews)}</p>`;
  return `<ol class="news">${list.slice(0, limit).map((n) => `<li class="n-${n.type}">
    <a href="${esc(n.url || '#' + n.it.id)}" ${n.url ? 'target="_blank" rel="noopener"' : ''}>
      <span class="nico">${icon(n.it, 32)}</span>
      <span class="ntext"><strong>${esc(n.type === 'status' ? `${n.title} ${n.state === 'down' ? T.newsDown : T.newsPartial}` : n.title)}</strong>${n.pre ? `<em>${esc(T.alpha)}</em>` : ''}${(n.type === 'status' ? T.newsChecked : n.text) ? `<span dir="auto">${esc(n.type === 'status' ? T.newsChecked : n.text)}</span>` : ''}</span>
      <time datetime="${esc(n.date)}" data-rel>${esc(fmtDate(n.date))}</time>
    </a></li>`).join('')}</ol>`;
}

// ---------- shared ----------
const CSS = await readFile(path.join(ROOT, 'src/site.css'), 'utf8');
const CV_CSS = await readFile(path.join(ROOT, 'src/cv.css'), 'utf8');
const JS = await readFile(path.join(ROOT, 'src/site.js'), 'utf8');
const LOGO = `<svg viewBox="0 0 32 32" width="30" height="30" aria-hidden="true"><defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8b5cf6"/><stop offset=".55" stop-color="#6366f1"/><stop offset="1" stop-color="#22d3ee"/></linearGradient></defs><rect width="32" height="32" rx="9" fill="url(#lg)"/><path d="M9 11h14M16 11v12M11 17l-3 3 3 3M21 17l3 3-3 3" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const FAVICON = 'data:image/svg+xml,' + encodeURIComponent(LOGO.replace('width="30" height="30"', ''));

const counts = {
  items: items.length,
  releases: items.reduce((n, i) => n + (i.releases?.length || 0), 0),
  live: items.filter(isPublic).length,
  recent: recentReleases,
  online: items.filter((i) => i.status.state === 'up').length,
  checked: items.filter((i) => i.status.state !== 'none').length,
};

// ---------- hub ----------
const feats = items.filter((i) => i.featured);
function renderHub() {
  const others = LANGS.map((l) => `<link rel="alternate" hreflang="${l}" href="${SITE}${langPath(l)}">`).join('');
  return `<!doctype html><html lang="${LANG}" dir="${T.dir}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${HANDLE} · ${esc(T.title)}</title>
<meta name="description" content="${esc(tr(T.metaDesc, { h: HANDLE }))}">${others}<link rel="alternate" hreflang="x-default" href="${SITE}/">
<meta property="og:title" content="${HANDLE} · ${esc(T.title)}"><meta property="og:description" content="${esc(T.ogDesc)}">
<meta name="theme-color" content="#0b0d14"><link rel="icon" href="${FAVICON}"><link rel="alternate" type="application/atom+xml" title="Feed" href="/feed.xml">
<style>${CSS}</style></head><body>
<div class="aurora" aria-hidden="true"></div>
<header class="top"><div class="wrap">
  <a class="brand" href="${langPath(LANG)}">${LOGO}<span>${HANDLE}<small>${esc(T.brandSub)}</small></span></a>
  <nav><a href="#neu">${esc(T.navNew)}</a><a href="#alle">${esc(T.navAll)}</a>${langMenu()}<a href="${cvPath(LANG)}" class="cvlink">CV</a></nav>
</div></header>
<main>
<section class="hero wrap">
  <p class="eyebrow"><span class="pulse${counts.online < counts.checked ? ' warn' : ''}"></span>${esc(counts.online < counts.checked ? tr(T.degraded, { n: counts.checked - counts.online }) : T.allOnline)} · ${esc(T.lastUpdated)} <time datetime="${esc(lastChange)}" data-rel>${esc(fmtDate(lastChange))}</time></p>
  <h1>${esc(T.h1a)}<br><span class="grad">${esc(T.h1b)}</span></h1>
  <p class="lead">${esc(T.lead)}</p>
  <div class="stats"><div><b>${counts.live}</b><span>${esc(T.statUse)}</span></div><div><b>${counts.recent}</b><span>${esc(T.statRecent)}</span></div><div><b>${counts.items}</b><span>${esc(T.statTotal)}</span></div></div>
</section>
${feats.length ? `<section class="wrap hl" aria-labelledby="hl-h"><h2 class="sec-h" id="hl-h">${esc(T.featTitle)}</h2><div class="feats">${feats.map(featured).join('')}</div></section>` : ''}
<section class="wrap split" id="neu">
  <div class="panel"><div class="ph"><h2>${esc(T.newsTitle)}</h2><a href="/feed.xml" class="rss" title="${esc(T.feedTip)}">Feed</a></div>${newsList(hubNews, 7)}</div>
  <div class="panel howto"><div class="ph"><h2>${esc(T.howTitle)}</h2></div>
    <ul class="how">
      <li><b>${ICONS.open}${esc(T.howOpen)}</b><span>${esc(T.howOpenD)}</span></li>
      <li><b>${ICONS.dl}${esc(T.howDl)}</b><span>${esc(T.howDlD)}</span></li>
      <li><b>${ICONS.ha}${esc(T.howHa)}</b><span>${esc(T.howHaD)}</span></li>
      <li><b>${ICONS.lock}${esc(T.howPriv)}</b><span>${esc(T.howPrivD)}</span></li>
    </ul></div>
</section>
<section class="wrap" id="alle">
  <div class="filters" role="toolbar" aria-label="Filter">
    <button class="on" data-f="all">${esc(T.filterAll)} <i>${items.filter(isPublic).length}</i></button>
    ${cats.filter((c) => byCat(c.id).length).map((c) => `<button data-f="${c.id}">${esc(T.cats[c.id] || c.de)} <i>${byCat(c.id).length}</i></button>`).join('')}
    <label class="search"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" stroke-width="2"/><path d="m20 20-3.5-3.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg><input type="search" placeholder="${esc(T.search)}" aria-label="${esc(T.searchAria)}"></label>
  </div>
  ${cats.filter((c) => byCat(c.id).length).map((c) => `<div class="cat" data-cat="${c.id}"><h2>${esc(T.cats[c.id] || c.de)}</h2><div class="grid">${byCat(c.id).map(card).join('')}</div></div>`).join('')}
  <p class="empty" hidden id="nores">${esc(T.nothing)}</p>
  ${privateItems.length ? `<details class="more"><summary><span>${esc(T.more)}</span><i>${privateItems.length}</i></summary>
    <p class="fine">${esc(T.moreNote)}</p>
    <ul class="plist">${privateItems.map((it) => `<li id="${esc(it.id)}">${icon(it, 36)}<div><strong>${esc(it.name)} ${stageChip(it)}</strong><span dir="auto">${esc(it.description)}</span></div><em>${esc(it.game || T.cats[it.category] || '')}</em></li>`).join('')}</ul>
  </details>` : ''}
</section>
${items.filter((i) => isPublic(i) || i.featured).map(detail).join('')}
</main>
<footer class="wrap foot">
  <p>${esc(T.foot)}${T.descNote ? ` ${esc(T.descNote)}` : ''}</p>
  <p><a href="${cvPath(LANG)}">${esc(T.cvView)}</a> · <a href="/feed.xml">Feed</a> · <a href="https://github.com/${HANDLE}" rel="noopener" target="_blank">GitHub</a> · ${esc(T.asOf)} ${esc(fmtDate(crawledAt))}</p>
</footer>
<script>${JS}</script>
</body></html>`;
}
function langMenu() {
  const globe = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3Z" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>';
  return `<details class="lang"><summary aria-label="${esc(T.language)}">${globe}<span>${LANG.toUpperCase()}</span></summary><ul>${LANGS.map((l) => `<li><a href="${langPath(l)}" hreflang="${l}" lang="${l}" data-lang="${l}"${l === LANG ? ' aria-current="true"' : ''}>${esc(I18N[l].name)}</a></li>`).join('')}</ul></details>`;
}

// ---------- CV (one A4 page per language; /cv/ is English, the link people put in a resume) ----------
const CVT = JSON.parse(await readFile(path.join(ROOT, 'src/i18n-cv.json'), 'utf8'));
const cvPath = (l) => (l === 'en' ? '/cv/' : `/${l}/cv/`);
const looksGerman = (t) => /[äöüß]|\b(und|mit|für|der|die|das)\b/i.test(t);
const enText = (it) => (looksGerman(it.description) ? (it.title && it.title !== it.name && !looksGerman(it.title) ? it.title : '') : it.description);
const clip = (t, n) => (t.length > n ? t.slice(0, t.lastIndexOf(' ', n - 1)) + '…' : t);
const months = [...new Set(items.map((i) => i.month).filter(Boolean))].sort();
const first = months[0];
const monthSpan = first ? Math.max(1, Math.round((Date.now() - new Date(first + '-01')) / (30.44 * DAY))) : 0;
const shipped = items.reduce((n, i) => n + (i.releaseCount || 0), 0);
const shippedCapped = items.some((i) => i.releaseCount >= 100);
const langs = [...new Set(items.map((i) => i.language).filter(Boolean))];
const score = (i) => (enText(i) ? 0 : -500) + (i.featured ? 1000 : 0) + (i.releaseCount || 0) + (i.website ? 20 : 0) + (i.hacsUrl ? 5 : 0);
const highlights = items.filter(isPublic).sort((a, b) => score(b) - score(a)).slice(0, 4);
const rest = items.filter((i) => !highlights.includes(i)).sort((a, b) => (a.month || '9999').localeCompare(b.month || '9999'));

// Category accent colours for the CV (one hue per domain).
const CAT_COLOR = { friends: '#db2777', games: '#7c3aed', smarthome: '#059669', pc: '#2563eb', ai: '#d97706' };

function renderCv() {
  const C = CVT[LANG];
  const cvCat = (id) => (LANG === 'en' ? cats.find((c) => c.id === id)?.en : T.cats[id]) || '';
  const relCount = (it) => (it.releaseCount ? `${it.releaseCount}${it.releaseCount >= 100 ? '+' : ''} ${it.releaseCount === 1 ? C.release : C.releases}` : '');
  const cvStage = (it) => (it.stage ? (LANG === 'en' ? { alpha: 'Alpha', beta: 'Beta', stable: 'Stable' }[it.stage] : T[it.stage]) : '');
  const cvState = (it) => esc(it.website ? C.web : it.download ? `${C.download} ${it.version || ''}` : it.hacsUrl ? C.hacs : it.repoUrl ? C.oss : C.private);
  const cvLink = (it) => {
    const u = it.website || it.repoUrl || it.releaseUrl || it.privateRepoUrl;
    if (!u) return '';
    const label = it.website ? new URL(u).hostname : 'GitHub';
    return `<a href="${esc(u)}" dir="ltr">${esc(label)} ↗</a>`;
  };
  const stage = (it) => (it.stage ? `<em class="sg sg-${it.stage}">${esc(cvStage(it))}</em>` : '');
  const catTag = (it) => `<span class="cat" style="--c:${CAT_COLOR[it.category] || '#6366f1'}">${esc(it.game || cvCat(it.category))}</span>`;
  const mLabel = (m) => (m ? fmtDate(m + '-01', T.locale, { month: 'short', year: 'numeric' }) : '');
  const now = fmtDate(new Date().toISOString(), T.locale, { month: 'short', year: 'numeric' });
  const usedCats = cats.filter((c) => items.some((i) => i.category === c.id));
  const others = LANGS.map((l) => `<link rel="alternate" hreflang="${l}" href="${SITE}${cvPath(l)}">`).join('');
  const switcher = `<nav class="langs" aria-label="${esc(T.language)}">${LANGS.map((l) => `<a href="${cvPath(l)}" hreflang="${l}" lang="${l}"${l === LANG ? ' aria-current="true"' : ''}>${l.toUpperCase()}</a>`).join('')}</nav>`;
  return `<!doctype html><html lang="${LANG}" dir="${T.dir}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${HANDLE} · ${esc(C.title)}</title>
<meta name="description" content="${esc(tr(C.metaDesc, { since: mLabel(first) }))}">${others}
<link rel="icon" href="${FAVICON}"><style>${CV_CSS}</style></head><body>
<div class="bar"><a href="${langPath(LANG)}">${esc(C.back)}</a>${switcher}<button onclick="print()">${esc(C.print)}</button></div>
<article class="sheet">
  <aside class="side">
    <div class="id">${LOGO.replace('width="30" height="30"', 'width="44" height="44"')}<h1>${HANDLE}</h1><p>${esc(C.title)}</p><p class="period">${esc(mLabel(first))} – ${esc(now)}</p></div>
    <ul class="kpi"><li><b>${counts.live}</b><span>${esc(C.kpiProducts)}</span></li><li><b>${shipped}${shippedCapped ? '+' : ''}</b><span>${esc(C.kpiReleases)}</span></li><li><b>${monthSpan}</b><span>${esc(C.kpiMonths)}</span></li></ul>
    <section><h3>${esc(C.howLabel.replace(/[:：]\s*$/, ''))}</h3><p>${esc(C.how)}</p></section>
    ${langs.length ? `<section><h3>${esc(C.langs.replace(/[:：]\s*$/, ''))}</h3><div class="chips">${langs.map((l) => `<span dir="ltr">${esc(l)}</span>`).join('')}<span dir="ltr">Claude Code</span><span dir="ltr">GitHub Actions</span></div></section>` : ''}
    <section><div class="legend">${usedCats.map((c) => `<span style="--c:${CAT_COLOR[c.id]}"><i></i>${esc(LANG === 'en' ? c.en : T.cats[c.id])}</span>`).join('')}</div></section>
    <p class="note">${esc(tr(C.footPrivate, { h: HANDLE }))}${C.descNote ? ` ${esc(C.descNote)}` : ''}</p>
  </aside>
  <main class="main">
    <h2>${esc(C.highlights)}</h2>
    <div class="hl">${highlights.map((it) => `<section style="--c:${CAT_COLOR[it.category] || '#6366f1'}">
      <div class="hlh">${icon(it, 30)}<div><strong>${esc(it.name)}</strong><span>${catTag(it)} ${stage(it)}</span></div></div>
      <p dir="auto">${esc(clip(enText(it), 118))}</p>
      <div class="hlm"><span>${[cvState(it), esc(relCount(it))].filter(Boolean).join(' · ')}</span>${cvLink(it)}</div>
    </section>`).join('')}</div>
    <h2>${esc(C.all)}</h2>
    <ol class="tl">${rest.map((it) => `<li style="--c:${CAT_COLOR[it.category] || '#6366f1'}">
      <time>${esc(mLabel(it.month))}</time>
      <div class="row"><div class="rh"><strong>${esc(it.name)}</strong>${catTag(it)}${stage(it)}<span class="st">${cvState(it)}</span></div>
      <div class="dl"><p dir="auto" title="${esc(enText(it))}">${esc(enText(it))}</p>${cvLink(it)}</div></div>
    </li>`).join('')}</ol>
    <footer class="cvf"><span>${esc(C.footGen)} · ${esc(fmtDate(new Date().toISOString(), T.locale))}</span><bdi>${esc(SITE.replace(/^https?:\/\//, ''))}${cvPath(LANG)}</bdi></footer>
  </main>
</article></body></html>`;
}

// ---------- internal subpages (WoWS ship finder) ----------
const WOWS_T = JSON.parse(await readFile(path.join(ROOT, 'src/wows/i18n.json'), 'utf8'));
// Full catalog: every playable ship from the encyclopedia (refreshed by hand with scripts/wows-ships-fetch.mjs),
// curated profiles win, the rest get traits derived from their stats.
const WOWS_CATALOG = buildCatalog(
  JSON.parse(await readFile(path.join(ROOT, 'src/wows/ships-all.json'), 'utf8')).ships,
  JSON.parse(await readFile(path.join(ROOT, 'src/wows/ships.json'), 'utf8')).ships,
);
const WOWS_JS = await readFile(path.join(ROOT, 'src/wows/app.js'), 'utf8');
const WOWS_CSS = await readFile(path.join(ROOT, 'src/wows/wows.css'), 'utf8');
// Public Wargaming client app id (set WG_APP_ID in Vercel). Not a secret: browsers send it with every API call.
const WG_APP_ID = /^[0-9a-f]{32}$/i.test(process.env.WG_APP_ID || '') ? process.env.WG_APP_ID : '';
const WOWS_LANGS = Object.keys(WOWS_T);
function pagePath(page) {
  const l = WOWS_LANGS.includes(LANG) ? LANG : 'en';
  return l === 'de' ? `/${page}/` : `/${l}/${page}/`;
}
function renderWows() {
  const W = WOWS_T[LANG];
  const { rows, variants, next } = compactCatalog(WOWS_CATALOG, LANG);
  const data = JSON.stringify({ lang: LANG, t: W, ships: rows, variants, next, appId: WG_APP_ID }).replace(/</g, '\\u003c');
  const alt = WOWS_LANGS.map((l) => `<link rel="alternate" hreflang="${l}" href="${SITE}${l === 'de' ? '' : '/' + l}/wows/">`).join('');
  return `<!doctype html><html lang="${LANG}" dir="ltr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(W.title)} · ${HANDLE}</title>
<meta name="description" content="${esc(W.metaDesc)}">${alt}
<meta property="og:title" content="${esc(W.title)}"><meta property="og:description" content="${esc(W.metaDesc)}">
<meta name="theme-color" content="#0b0d14"><link rel="icon" href="${FAVICON}">
<style>${CSS}${WOWS_CSS}</style></head><body>
<div class="aurora" aria-hidden="true"></div>
<header class="top"><div class="wrap">
  <a class="brand" href="${langPath(LANG)}#wows-ship-finder">${LOGO}<span>${HANDLE}<small>${esc(W.back)}</small></span></a>
  <div class="wacct" id="wfa" hidden></div>
  <nav>${WOWS_LANGS.map((l) => `<a href="${l === 'de' ? '' : '/' + l}/wows/" hreflang="${l}" lang="${l}"${l === LANG ? ' aria-current="true"' : ''}>${l.toUpperCase()}</a>`).join('')}</nav>
</div></header>
<main class="wrap wf" id="wf"></main>
<footer class="wrap foot wfoot"><p>${esc(W.foot)}</p></footer>
<script type="application/json" id="wows-data">${data}</script>
<script>${WOWS_JS}</script>
</body></html>`;
}

// ---------- Atom feed ----------
const feed = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom"><title>${HANDLE} · Neuigkeiten</title><link href="${SITE}/"/><link rel="self" href="${SITE}/feed.xml"/><id>${SITE}/</id><updated>${esc(lastChange)}</updated>
${news.slice(0, 30).map((n) => `<entry><title>${esc(n.title)}</title><link href="${esc(n.url || SITE + '/#' + n.it.id)}"/><id>${esc((n.url || SITE + '/#' + n.it.id) + '#' + n.date)}</id><updated>${esc(n.date)}</updated><summary>${esc(n.text || '')}</summary></entry>`).join('\n')}
</feed>`;

await rm(DIST, { recursive: true, force: true });
await mkdir(path.join(DIST, 'cv'), { recursive: true });
await cp(path.join(ROOT, 'public'), DIST, { recursive: true });
if (ALL) await cp(path.join(ROOT, '.preview/crawled'), path.join(DIST, 'crawled'), { recursive: true }).catch((e) => console.warn('preview images:', e.message));
for (const l of LANGS) {
  T = I18N[l]; LANG = l;
  const dir = l === 'de' ? DIST : path.join(DIST, l);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'index.html'), renderHub());
  const cvDir = path.join(DIST, cvPath(l));
  await mkdir(cvDir, { recursive: true });
  await writeFile(path.join(cvDir, 'index.html'), renderCv());
}
if (items.some((i) => i.page === 'wows')) {
  for (const l of WOWS_LANGS) {
    T = I18N[l]; LANG = l;
    const dir = path.join(DIST, l === 'de' ? '' : l, 'wows');
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, 'index.html'), renderWows());
  }
}
T = I18N.de; LANG = 'de';
await writeFile(path.join(DIST, 'feed.xml'), feed);
console.log(`built ${items.length} items, ${news.length} news${ALL ? ' (preview: ALL items, do not deploy)' : ''}`);
