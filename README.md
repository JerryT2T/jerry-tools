# jerry-tools

**Version: 0.7.0**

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
  "release": { "repo": "JerryT2T/my-tool", "asset": "\.exe$" } }
```

Fields: `website` (live URL, health-checked), `repo` (public repo to crawl), `release` (`repo`, `asset` regex, optional `tag` regex, `prerelease`, `label`), `since` (YYYY-MM, for private projects), `about` (one line, only when nothing public can be crawled), `game` (the game a games item belongs to, shown as a label), `privateRepo` (`owner/name` of an approved private repo: linked with a lock and a 404 note, never crawled), `stage`, `risk`, `featured`.

Private repositories are never crawled and never linked; they appear as "private, showcase only".

## Local

```sh
npm run preview                 # crawls ALL candidates into .preview/ and builds dist/ (never deploy this)
npm run crawl && npm run build  # what CI does
```

## License

MIT
