// Crawls public sources for every approved item and writes data/catalog.json,
// data/status.json and public/crawled/*. Writes a file only when its content
// changed, so the scheduled workflow commits (and Vercel rebuilds) only on real change.
//
// Usage: node scripts/crawl.mjs [--all]   (--all also crawls unapproved items, for local preview only)
import { readFile, writeFile, mkdir, readdir, unlink } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ALL = process.argv.includes('--all');
const TOKEN = process.env.GITHUB_TOKEN || '';
const UA = 'tool-hub-crawler (+https://github.com/JerryT2T/jerry-tools)';
const MAX_IMG = 1_500_000;
// Preview crawls (--all) never touch the committed data: they go to .preview/ (git-ignored).
const DATA = path.join(ROOT, ALL ? '.preview/data' : 'data');
const IMG = path.join(ROOT, ALL ? '.preview/crawled' : 'public/crawled');

const allow = JSON.parse(await readFile(path.join(ROOT, 'catalog/allowlist.json'), 'utf8'));
// Preview also reads the git-ignored candidate list; CI only ever sees the public allowlist.
if (ALL) allow.items.push(...(await readJson(path.join(ROOT, 'catalog/candidates.local.json'), { items: [] })).items);
const items = allow.items.filter((i) => ALL || i.approved === true);
const prevStatus = await readJson(path.join(DATA, 'status.json'), {});
const prevCatalog = await readJson(path.join(DATA, 'catalog.json'), { items: {} });

async function readJson(p, fallback) {
  try { return JSON.parse(await readFile(p, 'utf8')); } catch { return fallback; }
}
async function writeIfChanged(p, content) {
  let old = null;
  try { old = await readFile(p); } catch {}
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(content);
  if (old && Buffer.compare(old, buf) === 0) return false;
  await mkdir(path.dirname(p), { recursive: true });
  await writeFile(p, buf);
  return true;
}

async function fetchT(url, opts = {}, ms = 12000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    return await fetch(url, { redirect: 'follow', ...opts, signal: ctl.signal, headers: { 'user-agent': UA, ...(opts.headers || {}) } });
  } finally { clearTimeout(t); }
}

async function gh(apiPath) {
  const res = await fetchT(`https://api.github.com/${apiPath}`, {
    headers: { accept: 'application/vnd.github+json', ...(TOKEN ? { authorization: `Bearer ${TOKEN}` } : {}) },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GitHub ${apiPath}: ${res.status}`);
  return res.json();
}

// ---------- text helpers ----------
function decode(s) {
  return s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).trim();
}
function metaContent(html, key) {
  const re = new RegExp(`<meta[^>]+(?:name|property)=["']${key}["'][^>]*>`, 'i');
  const tag = html.match(re)?.[0];
  return tag ? decode(tag.match(/content=["']([^"']*)["']/i)?.[1] || '') : '';
}
// First meaningful line of release notes, with links, mentions and PR refs removed.
function summarize(body) {
  if (!body) return '';
  for (let line of body.split(/\r?\n/)) {
    line = line.trim();
    if (!line || /^#|^\*\*full changelog|^<!--|^---|^\d+\.\s|->/i.test(line)) continue; // headings, install steps
    line = line.replace(/^[-*]\s+/, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/\s+by @[\w-]+( in \S+)?/gi, '')
      .replace(/https?:\/\/\S+/g, '')
      .replace(/\(#\d+\)|#\d+/g, '')
      .replace(/^(feat|fix|chore|docs|perf|refactor|test|ci|build|style)(\([^)]*\))?!?:\s*/i, '')
      .replace(/[*_`]/g, '').trim();
    if (line.length < 4 || /^download|\.(exe|zip|msi|tar\.gz|appimage)\b/i.test(line)) continue;
    line = line[0].toUpperCase() + line.slice(1);
    return line.length > 140 ? line.slice(0, 137).trimEnd() + '…' : line;
  }
  return '';
}

// First prose paragraph of a README (skips headings, badges, images, quotes, tables, html).
function readmeIntro(md) {
  const paras = md.replace(/\r/g, '').replace(/<!--[\s\S]*?-->/g, '').split(/\n\s*\n/);
  for (let p of paras) {
    p = p.trim();
    if (!p || /^(#|!\[|\[!\[|<|\||```|>|---|\*\*version)/i.test(p)) continue;
    p = p.replace(/\n/g, ' ').replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim();
    if (p.length < 30) continue;
    return p.length > 260 ? p.slice(0, p.lastIndexOf(' ', 257)) + '…' : p;
  }
  return '';
}

// ---------- images ----------
async function grabImage(url, base) {
  if (!url) return null;
  try {
    const res = await fetchT(url);
    if (!res.ok) return null;
    const type = (res.headers.get('content-type') || '').split(';')[0];
    if (!/^image\//.test(type)) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_IMG || buf.length < 60) return null;
    const ext = { 'image/svg+xml': 'svg', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/x-icon': 'ico', 'image/vnd.microsoft.icon': 'ico', 'image/gif': 'gif' }[type] || 'png';
    const file = `${base}.${ext}`;
    await writeIfChanged(path.join(IMG, file), buf);
    return `/crawled/${file}`;
  } catch { return null; }
}

function pickIcon(html, pageUrl) {
  const links = [...html.matchAll(/<link[^>]+>/gi)].map((m) => m[0]).filter((t) => /rel=["'][^"']*icon/i.test(t));
  const scored = links.map((t) => {
    const href = t.match(/href=["']([^"']+)["']/i)?.[1];
    const size = +(t.match(/sizes=["'](\d+)/i)?.[1] || 0);
    let score = size;
    if (/apple-touch/i.test(t)) score += 500;
    if (/\.svg/i.test(href || '')) score += 300;
    return { href, score };
  }).filter((x) => x.href).sort((a, b) => b.score - a.score);
  const href = scored[0]?.href || '/favicon.ico';
  return new URL(href, pageUrl).href;
}

// ---------- health ----------
async function check(url) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetchT(url, { method: 'GET' }, 15000);
      if (res.status < 400) return { up: true, code: res.status, res };
      if (attempt === 1) return { up: false, code: res.status };
    } catch (e) {
      if (attempt === 1) return { up: false, code: 0 };
    }
    await new Promise((r) => setTimeout(r, 5000));
  }
}

// ---------- per item ----------
async function crawlItem(item) {
  const out = { id: item.id };
  const status = {};

  if (item.website) {
    const h = await check(item.website);
    status.website = h.up;
    if (h.up) {
      const html = (await h.res.text()).slice(0, 400_000);
      out.title = decode(html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] || '');
      out.description = metaContent(html, 'description') || metaContent(html, 'og:description');
      const og = metaContent(html, 'og:image');
      out.icon = await grabImage(pickIcon(html, item.website), `${item.id}-icon`);
      if (og) out.image = await grabImage(new URL(og, item.website).href, `${item.id}-og`);
    }
  }

  if (item.repo) {
    const r = await gh(`repos/${item.repo}`);
    if (r && !r.private) {
      out.repoUrl = r.html_url;
      out.description = out.description || r.description || '';
      out.language = r.language || '';
      out.topics = r.topics || [];
      out.license = r.license?.spdx_id && r.license.spdx_id !== 'NOASSERTION' ? r.license.spdx_id : '';
      out.stars = r.stargazers_count;
      out.created = r.created_at;
      out.pushed = r.pushed_at;
      if (r.homepage && !item.website) out.homepage = r.homepage;
      const tree = await gh(`repos/${item.repo}/git/trees/${r.default_branch}?recursive=1`);
      const files = (tree?.tree || []).filter((f) => f.type === 'blob').map((f) => f.path);
      out.hacs = files.includes('hacs.json');
      const readme = files.find((p) => /^readme\.md$/i.test(p));
      if (readme) {
        const res = await fetchT(`https://raw.githubusercontent.com/${item.repo}/${r.default_branch}/${readme}`);
        if (res.ok) out.intro = readmeIntro(await res.text());
      }
      if (!out.description) out.description = out.intro || '';
      if (!out.icon) {
        const cand = files.filter((p) => !/node_modules|test|fixture|vendor|third.?party|\.github/i.test(p))
          .filter((p) => /(^|\/)(icon|logo|app-?icon)[^/]*\.(png|svg)$/i.test(p))
          .sort((a, b) => (/icon/i.test(b) - /icon/i.test(a)) || a.split('/').length - b.split('/').length || a.length - b.length);
        if (cand[0]) out.icon = await grabImage(`https://raw.githubusercontent.com/${item.repo}/${r.default_branch}/${cand[0]}`, `${item.id}-icon`);
      }
      status.repo = true;
    } else {
      status.repo = false;
    }
  }

  // Public repos without an explicit release config still get their latest version and notes.
  const relCfg = item.release || (item.repo && status.repo ? { repo: item.repo } : null);
  if (relCfg) {
    const rel = await gh(`repos/${relCfg.repo}/releases?per_page=100`);
    const tagRe = relCfg.tag ? new RegExp(relCfg.tag) : null;
    const list = (rel || []).filter((x) => !x.draft && (relCfg.prerelease || !x.prerelease) && (!tagRe || tagRe.test(x.tag_name)));
    if (list[0]) {
      const latest = list[0];
      const asset = relCfg.asset ? latest.assets.find((a) => new RegExp(relCfg.asset, 'i').test(a.name)) : null;
      out.version = latest.tag_name.replace(/^.*?v(?=\d)/, 'v');
      out.released = latest.published_at;
      out.prerelease = latest.prerelease;
      out.releaseUrl = latest.html_url;
      out.releaseCount = list.length; // capped at 100 by the API page size
      if (asset) {
        out.download = { url: asset.browser_download_url, name: asset.name, size: asset.size, label: relCfg.label || '' };
        const h = await check(asset.browser_download_url.replace('/download/', '/download/'));
        status.download = h.up;
      } else if (relCfg.asset) status.download = false;
      out.releases = list.slice(0, 8).map((x) => ({
        tag: x.tag_name.replace(/^.*?v(?=\d)/, 'v'), date: x.published_at, url: x.html_url, pre: x.prerelease, summary: summarize(x.body),
      }));
    }
  }

  const up = Object.values(status);
  const state = up.length === 0 ? 'none' : up.every(Boolean) ? 'up' : up.some(Boolean) ? 'partial' : 'down';
  return { out, state, checks: status };
}

const catalog = { items: {} };
const status = {};
const results = await Promise.all(items.map(async (item) => {
  try { return [item, await crawlItem(item)]; }
  catch (e) { console.error(`! ${item.id}: ${e.message}`); return [item, null]; }
}));

for (const [item, r] of results) {
  if (!r) { // keep previous data on a crawl error, never wipe
    if (prevCatalog.items?.[item.id]) catalog.items[item.id] = prevCatalog.items[item.id];
    if (prevStatus[item.id]) status[item.id] = prevStatus[item.id];
    continue;
  }
  // A transient fetch error must not erase what we knew: merge over previous values.
  catalog.items[item.id] = { ...(prevCatalog.items?.[item.id] || {}), ...Object.fromEntries(Object.entries(r.out).filter(([, v]) => v !== undefined && v !== null && v !== '')) };
  const prev = prevStatus[item.id];
  const since = prev && prev.state === r.state ? prev.since : new Date().toISOString();
  status[item.id] = { state: r.state, since, checks: r.checks };
  if (prev && prev.state !== r.state) console.log(`status ${item.id}: ${prev.state} -> ${r.state}`);
}

const body = JSON.stringify(catalog, null, 2) + '\n';
const hash = createHash('sha256').update(body).digest('hex').slice(0, 12);
const changedCatalog = await writeIfChanged(path.join(DATA, 'catalog.json'), body);
const changedStatus = await writeIfChanged(path.join(DATA, 'status.json'), JSON.stringify(status, null, 2) + '\n');

// Remove crawled images of items that are no longer listed.
const keep = new Set(Object.values(catalog.items).flatMap((i) => [i.icon, i.image]).filter(Boolean).map((p) => path.basename(p)));
for (const f of await readdir(IMG).catch(() => [])) {
  if (!keep.has(f) && !f.startsWith('.')) await unlink(path.join(IMG, f));
}
console.log(`crawled ${items.length} items · catalog ${changedCatalog ? 'changed' : 'unchanged'} (${hash}) · status ${changedStatus ? 'changed' : 'unchanged'}`);
