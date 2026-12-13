#!/usr/bin/env node
// Refreshes src/wows/ships-all.json from the public Wargaming encyclopedia (EU realm).
// Manual only: run it after a game patch and commit the result. CI and Vercel builds never call it,
// the site stays static and builds offline from the committed file.
//
//   node scripts/wows-ships-fetch.mjs            (uses WG_APP_ID, else the public read-only id below)
//
// Kept: every ship a player can have in port, tiers I-XI (superships are tier XI).
// Dropped, so the finder never recommends something nobody can sail:
//   1. names in [brackets]          rental copies for Clan Battles / Ranked, never owned
//   2. has_demo_profile             ships still in testing, stats not final
//   3. names ending in " 2"         internal duplicate hulls ("Iowa 2", "Balao 2")
//   4. index 9xx without any price  unreleased or internal entries ("Comodoro", second "Schlieffen")
//   5. any type outside DD/CA/BB/CV/SS  (Auxiliary, Operation bots, event "ships", if the API ever lists them)
//   6. duplicates of name+tier+class, keeping the priced / researchable entry
// Variants with identical stats (Azur Lane "AL", Blue Archive "BA", "STAR", "GQ", "B", "Golden", "BF",
// "CLR", "TE") are kept for the account match but point to their base ship via `v`.
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'src/wows/ships-all.json');
// Public by design: a Wargaming application id is sent by every browser request. Read-only calls only.
const PUBLIC_ID = 'f221d97727866f4773cda7a1b179b4d4';
const APP = /^[0-9a-f]{32}$/i.test(process.env.WG_APP_ID || '') ? process.env.WG_APP_ID : PUBLIC_ID;
const API = 'https://api.worldofwarships.eu/wows';
const CLS = { Destroyer: 'DD', Cruiser: 'CA', Battleship: 'BB', AirCarrier: 'CV', Submarine: 'SS' };
const NAT = { pan_asia: 'panasia', pan_america: 'panamerica' }; // others keep the API key
const FIELDS = [
  'ship_id', 'ship_id_str', 'name', 'tier', 'type', 'nation', 'is_premium', 'is_special', 'has_demo_profile',
  'price_credit', 'price_gold', 'next_ships',
  'default_profile.hull.health', 'default_profile.armour.total',
  'default_profile.mobility', 'default_profile.concealment',
  'default_profile.artillery.distance', 'default_profile.artillery.shot_delay', 'default_profile.artillery.slots',
  'default_profile.artillery.shells', 'default_profile.torpedoes', 'default_profile.atbas.distance',
  'default_profile.anti_aircraft.defense', 'default_profile.weaponry',
  'default_profile.torpedo_bomber.squadrons', 'default_profile.dive_bomber.squadrons', 'default_profile.fighters.squadrons',
  'default_profile.submarine_sonar.total', 'default_profile.submarine_battery.total',
].join(',');

async function get(method, params) {
  for (let attempt = 1; ; attempt++) {
    try {
      const r = await fetch(`${API}/${method}/?${new URLSearchParams({ application_id: APP, ...params })}`);
      const j = await r.json();
      if (j.status !== 'ok') throw new Error(j.error?.message || `HTTP ${r.status}`);
      return j;
    } catch (e) {
      if (attempt >= 3) throw e;
      await new Promise((res) => setTimeout(res, 1500 * attempt));
    }
  }
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const r1 = (v) => Math.round(v * 10) / 10;
const sum = (o, f) => Object.values(o || {}).reduce((n, x) => n + f(x), 0);

function stats(dp = {}) {
  const art = dp.artillery, tp = dp.torpedoes, mob = dp.mobility || {}, con = dp.concealment || {}, w = dp.weaponry || {};
  const o = {
    hp: num(dp.hull?.health), ar: num(dp.armour?.total),
    sp: num(mob.max_speed), tr: num(mob.turning_radius), rd: num(mob.rudder_time), mo: num(mob.total),
    dt: num(con.detect_distance_by_ship), dp: num(con.detect_distance_by_plane), co: num(con.total),
    aa: num(dp.anti_aircraft?.defense), sb: num(dp.atbas?.distance),
    wa: num(w.artillery), wt: num(w.torpedoes), wf: num(w.aircraft),
  };
  if (art) {
    Object.assign(o, {
      gr: num(art.distance), rl: num(art.shot_delay), gn: sum(art.slots, (s) => num(s.barrels) * num(s.guns)),
      he: num(art.shells?.HE?.damage), bp: num(art.shells?.HE?.burn_probability), ap: num(art.shells?.AP?.damage),
      cs: num(art.shells?.CS?.damage), // SAP
    });
  }
  if (tp) Object.assign(o, { td: num(tp.distance), tm: num(tp.max_damage), tt: sum(tp.slots, (s) => num(s.barrels) * num(s.guns)), tl: num(tp.reload_time) });
  const sq = num(dp.torpedo_bomber?.squadrons) + num(dp.dive_bomber?.squadrons) + num(dp.fighters?.squadrons);
  if (sq) o.sq = sq;
  if (dp.submarine_sonar) o.so = num(dp.submarine_sonar.total);
  for (const k of Object.keys(o)) { if (!o[k]) delete o[k]; else o[k] = r1(o[k]); }
  return o;
}

const raw = {};
let page = 1, pages = 1, game = '';
try { game = (await get('encyclopedia/info', { fields: 'game_version' })).data.game_version; } catch {}
do {
  const j = await get('encyclopedia/ships', { limit: 100, page_no: page, fields: FIELDS });
  pages = j.meta.page_total;
  Object.assign(raw, j.data);
  process.stdout.write(`\rpage ${page}/${pages}`);
} while (++page <= pages);
const all = Object.values(raw);
console.log(`\n${all.length} encyclopedia entries (game ${game || '?'})`);

// Tech tree = tier I starters plus everything some ship unlocks via next_ships. The rest is premium/special.
const researchable = new Set();
for (const s of all) for (const id of Object.keys(s.next_ships || {})) researchable.add(+id);
for (const s of all) if (s.tier === 1 && !s.is_premium && !s.is_special) researchable.add(s.ship_id);

const dropped = {};
const drop = (s, why) => { (dropped[why] ??= []).push(s.name); return false; };
const priced = (s) => s.price_credit > 0 || s.price_gold > 0 || researchable.has(s.ship_id);
let kept = all.filter((s) => {
  if (!CLS[s.type]) return drop(s, 'type');
  if (!(s.tier >= 1 && s.tier <= 11)) return drop(s, 'tier');
  if (/^\[.*\]$/.test(s.name)) return drop(s, 'rental');
  if (s.has_demo_profile) return drop(s, 'testing');
  if (/\s2$/.test(s.name)) return drop(s, 'duplicate hull');
  if (+String(s.ship_id_str).slice(4) >= 900 && !priced(s)) return drop(s, 'unreleased');
  return true;
});
const seen = new Map();
for (const s of kept) {
  const key = `${s.name}|${s.tier}|${s.type}`;
  const prev = seen.get(key);
  if (!prev) seen.set(key, s);
  else if (priced(s) && !priced(prev)) { drop(prev, 'duplicate'); seen.set(key, s); } else drop(s, 'duplicate');
}
kept = [...seen.values()];

// Same ship, other skin or collab: link to the base so recommendations show each hull once.
const byKey = new Map(kept.map((s) => [`${s.name}|${s.tier}|${s.type}`, s]));
const VARIANT = [/^(?:AL|BA|STAR|GQ|ARP|HSF)\s+(.+)$/, /^(.+?)\s+(?:B|Golden|BF|CLR|TE)$/];
// ARP / HSF hulls are sometimes real premium ships of their own (ARP Kongō is stronger than Kongō): link only identical stats.
const same = (a, b) => JSON.stringify(stats(a.default_profile)) === JSON.stringify(stats(b.default_profile));
function baseOf(s) {
  for (const re of VARIANT) {
    const m = s.name.match(re);
    const b = m && byKey.get(`${m[1]}|${s.tier}|${s.type}`);
    if (b && b !== s && (!/^(?:ARP|HSF)\s/.test(s.name) || same(s, b))) return b.ship_id;
  }
  return 0;
}

const keptIds = new Set(kept.map((s) => s.ship_id));
const ships = kept.map((s) => {
  const o = { id: s.ship_id, n: s.name, nat: NAT[s.nation] || s.nation, t: s.tier, c: CLS[s.type], p: researchable.has(s.ship_id) ? 0 : 1 };
  const v = baseOf(s);
  if (v) o.v = v;
  // Tech-tree successors (only kept ships): the finder tells the real next ship of a branch, not just "same nation and class".
  const nx = Object.keys(s.next_ships || {}).map(Number).filter((id) => keptIds.has(id)).sort((a, b) => a - b);
  if (nx.length) o.nx = nx;
  o.st = stats(s.default_profile);
  return o;
}).sort((a, b) => a.c.localeCompare(b.c) || a.t - b.t || a.nat.localeCompare(b.nat) || a.n.localeCompare(b.n));

const head = {
  $comment: 'Generated by scripts/wows-ships-fetch.mjs from the Wargaming encyclopedia (EU). Do not edit by hand: curated profiles live in ships.json and win over the traits derived from these stats (scripts/wows-catalog.mjs). st = stock-profile stats: hp health, ar armour score, sp speed kn, tr turning radius m, rd rudder s, mo mobility score, dt/dp detection by ship/plane km, co concealment score, aa AA score, sb secondary range km, wa/wt/wf weaponry scores, gr gun range km, rl reload s, gn guns, he/ap/cs shell damage, bp HE fire %, td torp range km, tm torp damage, tt tubes, tl torp reload s, sq squadrons, so sonar score. v = variant of this base ship_id. nx = tech-tree successors (ship ids this ship unlocks).',
  source: 'api.worldofwarships.eu/wows/encyclopedia/ships', game, fetched: new Date().toISOString().slice(0, 10),
};
const body = ships.map((s) => '    ' + JSON.stringify(s)).join(',\n');
const json = JSON.stringify(head, null, 2).replace(/\n}$/, `,\n  "ships": [\n${body}\n  ]\n}\n`);
await writeFile(OUT, json);

const cnt = (f) => ships.reduce((m, s) => ((m[f(s)] = (m[f(s)] || 0) + 1), m), {});
console.log(`kept ${ships.length} (${ships.filter((s) => s.v).length} variants) -> ${path.relative(ROOT, OUT)}`);
console.log('by class', cnt((s) => s.c), 'by tier', cnt((s) => s.t));
for (const [why, names] of Object.entries(dropped)) console.log(`dropped ${names.length} ${why}: ${names.slice(0, 12).join(', ')}${names.length > 12 ? ', …' : ''}`);
