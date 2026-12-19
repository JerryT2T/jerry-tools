# jerry-tools

**Version: 0.14.0**

Public hub for the tools, games and apps of [JerryT2T](https://github.com/JerryT2T): downloads, web apps, Home Assistant integrations and a one-page CV view, kept current automatically.

**Live:** https://jerry-tools.vercel.app · **CV:** https://jerry-tools.vercel.app/cv

## How it works

| Piece | Role |
|---|---|
| `catalog/allowlist.json` | The only owned data: which projects are shown (`"approved": true`), their category and links. |
| `scripts/crawl.mjs` | Reads everything else from public sources: GitHub repo metadata, README intro, latest release and download asset, website title/description/icon/OG image, and an up/down health check. |
| `data/`, `public/crawled/` | Crawler output, committed. Files are rewritten only when their content changes. |
| `scripts/build.mjs` | Renders the static site into `dist/` (hub in 8 languages: `/` German, `/en/`, `/es/`, `/fr/`, `/pt/`, `/zh/`, `/hi/`, `/ar/`; `/cv`; `/feed.xml`). UI strings live in `src/i18n.json`. No framework, no dependencies. |
| `.github/workflows/crawl.yml` | Runs the crawler every 6 hours and on allowlist changes; commits only real changes. |
| Vercel | Serves `dist/` as static files. No serverless functions; a deploy happens only when `main` changes. |

## Approve a new project

Add an entry to `catalog/allowlist.json` with `"approved": true` and push. Only approved entries live in this public file; unapproved candidates stay in the git-ignored `catalog/candidates.local.json`. The crawl workflow fills in the rest.

```json
{ "id": "my-tool", "approved": true, "category": "pc", "name": "My Tool",
  "repo": "JerryT2T/my-tool",
  "release": { "repo": "JerryT2T/my-tool", "asset": "\\.exe$" } }
```

Fields: `website` (live URL, health-checked), `repo` (public repo to crawl), `release` (`repo`, `asset` regex, optional `tag` regex, `prerelease`, `manifest`, `label`; see Releases below), `since` (YYYY-MM, for private projects), `about` (one line, only when nothing public can be crawled), `game` (the game a games item belongs to, shown as a label), `privateRepo` (`owner/name` of an approved private repo: linked with a lock and a 404 note, never crawled), `page` (an internal subpage of the hub, opened in the same tab), `stage`, `risk`, `featured`.

Private repositories are never crawled and never linked; they appear as "private, showcase only".

## Releases and downloads

Per item the crawler reads all release pages of `release.repo` (paginated, drafts ignored) and picks the **highest available channel**: a stable release wins, else the newest beta, else the newest alpha. Within a channel the highest SemVer wins (tag prefixes such as `hll-overlay-v` or `alpha/v` are stripped). The channel comes from the tag prefix (`alpha/`, `beta/`, `stable/`), else the GitHub prerelease flag.

- `release.prerelease`: **allow a prerelease when no stable release exists.** Without it, prereleases are never offered. A stable release always wins over it.
- `release.manifest` (default `latest.json`): if the chosen release has this asset, its `version` and `channel` are used, and its `assets[].sha256` as hash fallback.
- Stable and the repo own "latest" release (repo without a `tag` filter): the button links `/releases/latest/download/<asset>` **only if the asset name is versionless** (no SemVer-looking part). Otherwise the versioned URL; prereleases show a channel label on the button.
- If the chosen release has no asset matching `asset`, the download is removed (no stale link) and the status shows "partial".
- SHA-256 under the button: asset `digest` from the API, else `SHA256SUMS.txt`, else `latest.json`.
- Downloads are unsigned: Windows SmartScreen may warn once ("More info" > "Run anyway"). To verify a file, compare its hash with the one in `SHA256SUMS.txt` (release asset) or the hash shown under the button: `Get-FileHash .\<file> -Algorithm SHA256` in PowerShell.
- Link check uses HEAD (ranged GET fallback), never a full download.
- Footer "as of" is the last successful crawl (`_meta.crawledAt` in `data/status.json`).

## WoWS ship finder (`/wows/`, `/en/wows/`)

A static subpage (tile `wows-ship-finder`, `"page": "wows"`): seven playstyle questions (three quick answers each, plus an optional fine slider), then the best-matching World of Warships ship, two alternatives and places 4-10, each with reasons and trait bars. The result sits next to a live tuning sidebar (a bottom sheet on small screens) that re-ranks on every change; every question there has the same three quick answers plus "don't mind" and a fine slider. The top 3 hold one ship per nation and class (no near-twins), and submarines start at place 4 unless the submarine filter is on or the goal is Ranked. The match percentage is scaled by how many questions were answered, so few answers never look certain. Sources in `src/wows/`: `ships-all.json` (every playable ship, tiers I-XI, with stock stats), `ships.json` (curated trait profiles, 0-2 per axis, with Wargaming `ship_id`), `i18n.json` (German and English; the other hub languages link to English), `app.js` (scoring, share link `#p=…&w=…&t=…&n=…&c=…&pr=0` with values in tenths; the older `#a=…` links still open), `wows.css`.

Catalog: `scripts/wows-catalog.mjs` merges both files at build time. Curated ships keep their hand-set traits and highlight sentence; every other ship gets its ten trait axes derived from its stats relative to the same class within one tier, anchored on the curated class averages (shown as "Geschätzt" / "Estimated" with a generic highlight). Skin and collab copies (`AL`, `ARP`, `HSF`, `B`, `Golden`, renamed skins such as Danu for Duke of York, …) are not recommended separately but count as the base ship for a linked account: the build links every hull with identical stock stats in the same nation, tier and class to one representative and warns about collab names it could not link. `nx` in `ships-all.json` holds the tech-tree successors from the encyclopedia, so a linked account gets the real next ship of a branch (Pensacola leads to New Orleans, not to Helena). The page carries compact rows and the tree links as row-index pairs, no images.

Refresh the catalog by hand after a game patch, then commit the JSON (never in CI or Vercel; the build stays offline):

```sh
node scripts/wows-ships-fetch.mjs   # EU encyclopedia, uses WG_APP_ID or the public read-only id; prints what it dropped
```

The script keeps tiers I-XI and drops non-playable entries: `[bracketed]` Clan/Ranked rentals, ships with a demo (test) profile, internal `… 2` duplicate hulls, unpriced 9xx entries, any type outside DD/CA/BB/CV/SS, and duplicate name+tier+class entries.

Optional account link (a chip in the page header) uses the public Wargaming API straight from the browser (no serverless function): OpenID sign-in for the exact port contents (`ships/stats` with `in_garage`), or a player name for ships with battles on a public profile. It appears only when the Vercel environment variable `WG_APP_ID` holds a Wargaming application id of type *Mobile/Standalone* (register at developers.wargaming.net). That id is public by design, it is sent with every request. The sign-in token is used once to read the port, never stored, and removed from the URL at once; because Wargaming returns it in the query string of the redirect to the static host, it can still show up in the host's access logs, so the login asks for a 15-minute expiry (`expires_at`). The CSP allows `connect-src` to `api.worldofwarships.{eu,com,asia}` for this.

## Icons and detail images (brand kit)

Every project carries `brand/icon.png` (512x512) and `brand/promo.jpg` (1200x630, store-style feature graphic) in its own repo. The crawler picks them up on every run, so a changed file shows up on the hub by itself:

- Website items: the site's own icon and `og:image` win (the web apps serve their promo as `og:image`); the brand kit fills what is missing.
- Public repo: `brand/` on the default branch.
- Private source with a public releases repo: `brand/` on the releases repo's default branch, mirrored by release-kit on every publish. A shared releases repo (tag filter, e.g. `jerry-tools-downloads`) uses `brand/<item-id>/`.
- No public source at all (showcase-only items, hub subpages): `public/brand/<item-id>/` in this repo.

On the hub a card with a detail image shows a thumbnail that opens it large in a dialog (deep link `#d-<item-id>`); highlights show it on top. Without an image a card stays as it was.

`tools/brand/` renders the kit: `brand.json` holds icon, colours, tagline and four features per item; `node tools/brand/render.mjs [id ...]` writes `tools/brand/out/<id>/` (needs Playwright, see the script header). Copy the result into the project's `brand/`.

## Local

```sh
npm run preview                 # crawls ALL candidates into .preview/ and builds dist/ (never deploy this)
npm run crawl && npm run build  # what CI does
```

## License

MIT
