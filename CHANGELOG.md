# Changelog

All notable changes to this project are documented here.

## [0.16.0] — 2026-12-23

### Changed
- WARDOGS Companion is listed as Stable with the stable download; its beta and alpha versions are never offered here.

## [0.15.0] — 2026-12-22

### Removed
- StretchTimer is no longer listed in the hub or the CV view.

## [0.14.1] — 2026-12-20

### Added
- WARDOGS Companion: download link (Windows exe, alpha 0.4.1).

## [0.14.0] — 2026-12-19

### Added
- WARDOGS Companion is listed under Games, marked as Alpha.

## [0.13.0] — 2026-12-14

### Removed
- B-Controller is no longer listed in the hub.

## [0.12.0] — 2026-12-13

### Added
- Detail images: cards with a promo image show a thumbnail that opens it large in a dialog (`#d-<id>` deep link); highlights show it on top. Cards without one stay as before.
- Crawler reads each project's brand kit (`brand/icon.png`, `brand/promo.*`) from its public repo or releases repo.
- `tools/brand/`: renders a matching icon and a store-style promo image per item.

## [0.11.3] — 2026-12-13

### Added
- Section heading "Highlights" above the featured projects, in all eight languages.

## [0.11.2] — 2026-12-13

### Changed
- More compact hub layout: smaller hero with stats beside the text, lower highlight tiles, denser cards (four per row on wide screens). The page is about 20% shorter on desktop.
- Phones: compact highlight tiles, stats in one row, a filter bar that no longer sticks to the top, and touch targets of at least 44 px.

## [0.11.1] — 2026-12-13

### Changed
- Verse Companion and HatchIt are marked as Alpha.

## [0.11.0] — 2026-12-13

### Added
- Kinetiq (installable personal-training web app) in "Apps für Freunde".

### Changed
- The full list ("Alle Projekte") also shows the highlighted projects, so HatchIt and Verse Companion appear in their category.
- "Neu & Updates" shows at most 7 entries.

### Fixed
- Crawled icons carry a content hash in their URL, so an updated icon is never served from the one-day cache.
- The crawler requests HTML, so sites behind a sign-in wall still provide their icon.
- Duplicate element ids on the hub page.

## [0.10.0] — 2026-12-13

### Added
- WoWS Ship Finder v2: all 1000 playable ships (tiers I–XI) from the Wargaming encyclopedia; ships without a hand-made profile get traits derived from their stats (`scripts/wows-ships-fetch.mjs`, `scripts/wows-catalog.mjs`).
- Fine sliders per question; result view with top 3, detail card and a sticky tuning sidebar (bottom sheet on phones) that re-ranks live; compare alternatives and show places 4–10.
- Linked account: owned ships marked (copies count as the base ship), All / Played / New toggle, account chip in the header.
- Project rule `.claude/rules/mobile.md`: what mobile-ready means for hub pages.

### Changed
- Share link carries sliders and filters; "Only researchable" keeps premium ships you own.

## [0.9.0] — 2026-12-12

### Added
- WoWS Ship Finder: hub tile and internal subpage (`/wows/`, `/en/wows/`) with seven playstyle questions, a best-matching ship plus two alternatives with reasons, fine-tune filters (tier, nation, type, premium) and a share link.
- Optional Wargaming account link (OpenID sign-in or player name) marks ships already owned; enabled by the Vercel env var `WG_APP_ID`.
- Allowlist field `page` for internal subpages; CSP allows `connect-src` to the Wargaming API.

## [0.8.0] — 2026-11-29

### Added
- Downloads come from each app's public release repo (`JerryT2T/<app>-releases`, Verse: `StarOrga/Verse-Companion-Binaries`); `releaseNext` block for the Anno mod.
- SHA-256 under the download button; channel label for prereleases; `release.manifest`.
- Footer shows the last successful crawl.

### Changed
- Releases chosen by highest channel (stable > beta > alpha), then SemVer, with pagination. Stable links use `/releases/latest/download/`.
- Link check uses HEAD instead of downloading every binary.
- `release.prerelease` now means "allow when no stable exists".

### Fixed
- A release without a matching asset no longer keeps the old download link.
- Crawl workflow rebases and retries its push; README example is valid JSON; allowlist regexes escape dots.

## [0.7.0] — 2026-11-29

### Added
- Games show which game they belong to (Star Citizen, Anno 1800, Paladins, Hell Let Loose, Battlefield 6), on the hub and in the CV.

## [0.6.0] — 2026-11-29

### Added
- Squadline links its private GitHub repo for collaborators, with a lock and a note that others will see a 404.

## [0.5.0] — 2026-11-29

### Added
- Downloads for AutoUnpackDownloads, OneDriveLinker, Paladins Macros, HLL Overlay and the TMM mod.

### Fixed
- Maturity badges in the showcase list no longer stretch.

## [0.4.0] — 2026-11-29

### Changed
- CV redesigned with a coloured sidebar, category accents and a timeline.

## [0.3.0] — 2026-11-29

### Added
- CV view in eight languages with a language bar; /cv/ stays English.

## [0.2.0] — 2026-11-29

### Added
- Hub available in eight languages (de, en, es, fr, pt, zh, hi, ar) with a language menu; first visits follow the browser language.
- Right-to-left layout for Arabic.

### Changed
- News summaries skip install instructions and commit prefixes.

## [0.1.0] — 2026-11-29

### Added
- Public hub with highlights, categories, search, news feed and maturity badges.
- One-page CV view at /cv, print-ready on A4.
- Crawler for GitHub and website metadata, releases and health checks, run every 6 hours by a GitHub Action.
- Allowlist-based publishing: only approved projects appear.
