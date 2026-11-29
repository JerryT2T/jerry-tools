# jerry-tools

Static public hub, see README.md.

## Hard rules
- Public site: no personal information (no real name, address, email, finance details), handle `JerryT2T` only.
- Only items with `"approved": true` in `catalog/allowlist.json` may appear; unapproved candidates live only in the git-ignored `catalog/candidates.local.json` (never commit candidate names). Jerry approves each item once, explicitly. Never flip `approved` without his message.
- Never link or mirror anything from private repos unless Jerry approved it explicitly. Approved binaries of private projects are published (files only, no source) as releases in the public repo `JerryT2T/jerry-tools-downloads`, tagged `<item-id>-v<version>`; the allowlist points `release` there. Private items without a download stay showcase-only, unless Jerry approved linking the private repo itself (`privateRepo`: shown for collaborators, never crawled).
- Owned data stays minimal: links and categories in the allowlist; everything else is crawled.
- Keep Vercel usage minimal: static output only, no functions, no extra deploys (crawler commits only on change).
- `npm run preview` writes to `.preview/` (ignored) and builds unapproved items: never deploy that build.

## Language
UI of the hub: German source plus en, es, fr, pt, zh, hi, ar (strings in `src/i18n.json`, one static page per language under `/<lang>/`, Arabic is RTL). Crawled project texts stay in their source language. CV view: `/cv/` English (the link for resumes), `/<lang>/cv/` for the other 7 languages (strings in `src/i18n-cv.json`); every language must fit exactly one A4 page (check with a print-to-PDF page count).
