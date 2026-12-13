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

// All pages of a list endpoint (per_page=100, follows the Link header).
async function ghAll(apiPath, maxPages = 10) {
  const out = [];
  let url = `https://api.github.com/${apiPath}${apiPath.includes('?') ? '&' : '?'}per_page=100`;
  for (let page = 0; url && page < maxPages; page++) {
    const res = await fetchT(url, { headers: { accept: 'application/vnd.github+json', ...(TOKEN ? { authorization: `Bearer ${TOKEN}` } : {}) } });
    if (res.status === 404) return page === 0 ? null : out;
    if (!res.ok) throw new Error(`GitHub ${apiPath}: ${res.status}`);
    out.push(...(await res.json()));
    url = /<([^>]+)>;\s*rel="next"/.exec(res.headers.get('link') || '')?.[1] || null;
  }
  return out;
}

// ---------- versions and channels ----------
// Strips tag prefixes such as `hll-overlay-v` or `alpha/v` and parses SemVer (patch optional).
function parseVer(tag) {
  const m = /(\d+)\.(\d+)(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?/.exec(tag.replace(/^.*?v(?=\d)/, ''));
  return m ? { n: [+m[1], +m[2], +(m[3] || 0)], pre: m[4] ? m[4].split('.') : [] } : { n: [0, 0, 0], pre: [] };
}
function cmpVer(a, b) {
  for (let i = 0; i < 3; i++) if (a.n[i] !== b.n[i]) return a.n[i] - b.n[i];
  if (!a.pre.length || !b.pre.length) return b.pre.length - a.pre.length; // release > prerelease
  for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i++) {
    const x = a.pre[i], y = b.pre[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    const nx = /^\d+$/.test(x), ny = /^\d+$/.test(y);
    if (nx && ny) return +x - +y;
    if (nx !== ny) return nx ? -1 : 1;
    return x < y ? -1 : 1;
  }
  return 0;
}
const RANK = { stable: 3, beta: 2, alpha: 1, prerelease: 0 };
// Channel from the tag prefix (alpha/, beta/, stable/), else from the prerelease flag.
function channelOf(rel) {
  const m = /^(alpha|beta|stable)\//i.exec(rel.tag_name);
  if (m) return m[1].toLowerCase();
  return rel.prerelease ? 'prerelease' : 'stable';
}
// Highest channel that exists wins (stable > beta > alpha), newest SemVer within it.
// Prereleases are only considered when the allowlist sets release.prerelease (= "allow when no stable exists").
function pickRelease(list, allowPre) {
  const cands = list.filter((x) => !x.draft && (allowPre || channelOf(x) === 'stable'));
  cands.sort((a, b) => (RANK[channelOf(b)] - RANK[channelOf(a)]) || cmpVer(parseVer(b.tag_name), parseVer(a.tag_name)) || (b.published_at || '').localeCompare(a.published_at || ''));
  return cands[0] || null;
}
async function fetchText(url) {
  try { const r = await fetchT(url, {}, 15000); return r.ok ? await r.text() : null; } catch { return null; }
}
// SHA-256 of an asset: API digest, else SHA256SUMS.txt, else the release's latest.json manifest.
async function sha256For(asset, assets, manifest) {
  const d = /^sha256:([0-9a-f]{64})$/i.exec(asset.digest || '');
  if (d) return d[1].toLowerCase();
  const sums = assets.find((a) => /^sha256sums(\.txt)?$/i.test(a.name));
  if (sums) {
    const hit = (await fetchText(sums.browser_download_url) || '').split(/\r?\n/).map((l) => /^([0-9a-f]{64})\s+\*?(.+)$/i.exec(l.trim())).find((m) => m && m[2] === asset.name);
    if (hit) return hit[1].toLowerCase();
  }
  const m = manifest?.assets?.find((a) => a.name === asset.name && /^[0-9a-f]{64}$/i.test(a.sha256 || ''));
  return m ? m.sha256.toLowerCase() : '';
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
      // Ask for HTML like a browser: sites behind a sign-in wall redirect pages to their public login page (icon, title) instead of a 401.
      const res = await fetchT(url, { method: 'GET', headers: { accept: 'text/html,application/xhtml+xml' } }, 15000);
      if (res.status < 400) return { up: true, code: res.status, res };
      if (attempt === 1) return { up: false, code: res.status };
    } catch (e) {
      if (attempt === 1) return { up: false, code: 0 };
    }
    await new Promise((r) => setTimeout(r, 5000));
  }
}

// Link check without downloading the binary: HEAD (redirects followed), else a 1-byte ranged GET.
async function checkLink(url) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      let res = await fetchT(url, { method: 'HEAD' }, 15000);
      if (res.status >= 400) res = await fetchT(url, { method: 'GET', headers: { range: 'bytes=0-0' } }, 15000);
      res.body?.cancel?.().catch(() => {});
      if (res.status < 400) return true;
    } catch {}
    if (attempt === 0) await new Promise((r) => setTimeout(r, 5000));
  }
  return false;
}

// ---------- brand kit ----------
// Every project keeps brand/icon.png and brand/promo.(jpg|png|webp) in its public repo; private sources mirror
// them into their public releases repo on each release (release-kit). A releases repo shared by several items
// (tag filter) keeps them under brand/<item-id>/.
async function brandOf(repo, prefix) {
  const r = await gh(`repos/${repo}`);
  if (!r || r.private) return {};
  const tree = await gh(`repos/${repo}/git/trees/${r.default_branch}?recursive=1`);
  const files = (tree?.tree || []).filter((f) => f.type === 'blob').map((f) => f.path);
  const find = (name, ext) => files.find((p) => new RegExp(`^${prefix}/${name}\\.(${ext})$`, 'i').test(p));
  const raw = (p) => (p ? `https://raw.githubusercontent.com/${repo}/${r.default_branch}/${p}` : null);
  return { icon: raw(find('icon', 'png')), promo: raw(find('promo', 'jpe?g|png|webp')) };
}

// ---------- per item ----------
async function crawlItem(item) {
  const out = { id: item.id };
  const status = {};
  const brandRepo = item.repo || item.release?.repo;
  const brand = brandRepo ? await brandOf(brandRepo, !item.repo && item.release?.tag ? `brand/${item.id}` : 'brand').catch(() => ({})) : {};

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
  // The site's own icon and og:image win; the repo's brand kit fills what is missing.
  if (!out.icon && brand.icon) out.icon = await grabImage(brand.icon, `${item.id}-icon`);
  if (!out.image && brand.promo) out.image = await grabImage(brand.promo, `${item.id}-promo`);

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
    const rel = await ghAll(`repos/${relCfg.repo}/releases`);
    const tagRe = relCfg.tag ? new RegExp(relCfg.tag) : null;
    const list = (rel || []).filter((x) => !x.draft && (relCfg.prerelease || channelOf(x) === 'stable') && (!tagRe || tagRe.test(x.tag_name)));
    const latest = pickRelease(list, !!relCfg.prerelease);
    if (latest) {
      const manifestAsset = latest.assets.find((a) => a.name.toLowerCase() === (relCfg.manifest || 'latest.json').toLowerCase());
      let manifest = null;
      if (manifestAsset) { try { manifest = JSON.parse(await fetchText(manifestAsset.browser_download_url)); } catch {} }
      const asset = relCfg.asset ? latest.assets.find((a) => new RegExp(relCfg.asset, 'i').test(a.name)) : null;
      out.version = manifest?.version ? `v${String(manifest.version).replace(/^v/, '')}` : latest.tag_name.replace(/^.*?v(?=\d)/, 'v');
      out.released = latest.published_at;
      out.prerelease = latest.prerelease;
      out.channel = /^(alpha|beta|stable)$/.test(manifest?.channel || '') ? manifest.channel : channelOf(latest);
      out.releaseUrl = latest.html_url;
      out.releaseCount = list.length;
      if (asset) {
        // Stable AND the repo's own "latest" release: stable URL. Otherwise the versioned URL.
        let url = asset.browser_download_url;
        // Only versionless asset names: a versioned name changes per release, so /latest/download/<name> would break or point at the wrong file.
        const versionless = !/(^|[^0-9])v?\d+\.\d+(\.\d+)?([-+.][0-9A-Za-z.-]+)?/.test(asset.name);
        if (versionless && !latest.prerelease && out.channel === 'stable' && !relCfg.tag) { // shared repos (tag filter) have a meaningless repo-wide latest
          const repoLatest = await gh(`repos/${relCfg.repo}/releases/latest`).catch(() => null);
          if (repoLatest?.id === latest.id) url = `https://github.com/${relCfg.repo}/releases/latest/download/${encodeURIComponent(asset.name)}`;
        }
        out.download = { url, name: asset.name, size: asset.size, label: relCfg.label || '', channel: out.channel, sha256: await sha256For(asset, latest.assets, manifest) };
        status.download = await checkLink(url);
      } else {
        out.download = null; // the chosen release has no matching asset: the old link must go
        if (relCfg.asset) status.download = false;
      }
      out.releases = list.slice(0, 8).map((x) => ({
        tag: x.tag_name.replace(/^.*?v(?=\d)/, 'v'), date: x.published_at, url: x.html_url, pre: x.prerelease, summary: summarize(x.body),
      }));
    } else if (rel) {
      out.download = null;
      if (relCfg.asset) status.download = false;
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
  if (r.out.download === null) delete catalog.items[item.id].download; // never keep a stale download
  const prev = prevStatus[item.id];
  const since = prev && prev.state === r.state ? prev.since : new Date().toISOString();
  status[item.id] = { state: r.state, since, checks: r.checks };
  if (prev && prev.state !== r.state) console.log(`status ${item.id}: ${prev.state} -> ${r.state}`);
}

// Footer "as of": time of this successful crawl.
status._meta = { crawledAt: new Date().toISOString() };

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
