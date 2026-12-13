// Merges the full encyclopedia catalog (ships-all.json) with the hand-curated profiles (ships.json).
// Curated ships keep their traits and highlight sentences. Every other ship gets its ten trait axes
// derived from stock stats, relative to ships of the same class within one tier, and anchored on the
// curated class average so both sources sit on the same 0-2 scale. Pure functions, no I/O.
//
// Axes (same meaning as ships.json): r range, k toughness, s stealth, a alpha/burst, d sustained damage
// and fires, u team utility, e beginner-friendly, pc pace, o Operations/PvE, m competitive value.
export const AX = ['r', 'k', 's', 'a', 'd', 'u', 'e', 'pc', 'o', 'm'];

// Primitive stats compared within class and tier (+-1). Higher = more. null = no signal (z = 0).
const shell = (s) => Math.max(s.he || 0, s.cs || 0) || (s.ap || 0) * 0.7; // AP-only cruisers still deal damage
const P = {
  gr: (s) => s.gr ?? null,                               // gun range
  td: (s) => s.td ?? null,                               // torpedo range
  sb: (s) => s.sb || 0,                                  // secondary range: brawlers
  ar: (s) => s.ar ?? null,                               // WG survivability score (health + armour)
  hp: (s) => s.hp ?? null,                               // raw health pool
  dt: (s) => (s.dt ? -s.dt : null),                      // surface detection, inverted
  sh: (s) => Math.max(s.ap || 0, s.cs || 0, s.he || 0) || null, // single-shell punch
  tq: (s) => (s.tm ? s.tm * Math.sqrt(s.tt || 1) : 0),   // torpedo spread punch
  // rate of fire x shell size (softened) x fire chance
  dpm: (s) => (s.rl ? (s.gn || 0) * 60 / s.rl * Math.sqrt(shell(s)) * (1 + (s.bp || 0) / 25) : 0),
  aa: (s) => s.aa || 0,
  sp: (s) => s.sp ?? null,
  wf: (s) => s.wf ?? null,                               // carrier aircraft score
};
// How far (in trait points) the best / worst ship of a class may sit from the class average.
const SPREAD = { r: 0.6, k: 0.6, s: 0.7, a: 0.8, d: 0.6, u: 0.8 }; // swept for lowest error vs curated
const round = (v) => Math.max(0, Math.min(2, Math.round(v * 2) / 2));

// Percentile of v among values, mapped to -1..1 (ties share the middle).
function z(v, values) {
  if (v === null || v === undefined || values.length < 3) return 0;
  let lo = 0, eq = 0;
  for (const x of values) { if (x < v) lo++; else if (x === v) eq++; }
  return 2 * ((lo + eq / 2) / values.length) - 1;
}

export function buildCatalog(all, curated) {
  const cur = new Map(curated.map((s) => [s.id, s]));
  // Curated class averages anchor the derived scale (same 0-2 meaning as the hand-set profiles).
  const mean = {};
  for (const c of ['DD', 'CA', 'BB', 'CV', 'SS']) {
    const L = curated.filter((s) => s.c === c);
    mean[c] = Object.fromEntries(AX.map((a) => [a, L.length ? L.reduce((n, s) => n + s[a], 0) / L.length : 1]));
  }
  const pool = new Map(); // `${class}|${tier}` -> base ships of that class within one tier
  const peers = (c, t) => {
    const key = `${c}|${t}`;
    if (!pool.has(key)) pool.set(key, all.filter((x) => x.c === c && !x.v && Math.abs(x.t - t) <= 1));
    return pool.get(key);
  };
  const zOf = (ship, key) => {
    const f = P[key], v = f(ship.st);
    if (v === null || v === undefined) return 0;
    return z(v, peers(ship.c, ship.t).map((x) => f(x.st)).filter((x) => x !== null && x !== undefined));
  };

  // Per-class mix of primitives into the axes, each a weighted sum of z in -1..1 (weights sum to ~1).
  // Calibrated against the curated profiles; class differences mirror how each class actually plays.
  function mix(c, Z) {
    const k = 0.5 * Z.ar + 0.5 * Z.hp, s = Z.dt;
    switch (c) {
      case 'DD': return { r: 0.7 * Z.td + 0.3 * Z.gr, k, s, a: Z.tq, d: Z.dpm, u: Z.aa };
      case 'CA': return { r: 0.7 * Z.gr - 0.3 * Z.sb, k, s, a: 0.8 * Z.sh + 0.2 * Z.tq, d: Z.dpm, u: Z.aa };
      case 'BB': return { r: 0.6 * Z.gr - 0.4 * Z.sb, k, s, a: Z.sh, d: 0.6 * Z.dpm + 0.4 * Z.sb, u: Z.aa };
      case 'CV': return { r: 0, k, s, a: 0, d: Z.wf, u: Z.aa };
      default: return { r: Z.td, k, s, a: Z.tq, d: 0, u: 0 }; // SS
    }
  }

  function derive(ship) {
    const base = mean[ship.c], Z = {};
    for (const key of Object.keys(P)) Z[key] = zOf(ship, key);
    const m = mix(ship.c, Z), t = {};
    for (const ax of Object.keys(SPREAD)) t[ax] = base[ax] + SPREAD[ax] * m[ax];
    t.e = base.e + 0.4 * m.k - 0.2 * Z.sp + (ship.t <= 5 ? 0.25 : 0) - (ship.t >= 9 ? 0.15 * (ship.t - 8) : 0); // tough, calm, low tier = forgiving
    t.pc = base.pc + 0.3 * Z.sp - 0.1 * m.k;                             // fast, fragile ships play hectic
    t.o = base.o + 0.35 * m.k + 0.35 * m.d;                              // bots punish weak hulls, reward dpm
    t.m = base.m + 0.3 * m.s + 0.25 * m.u;                               // spotting control and support win games
    if (ship.t < 5) t.o = Math.min(t.o, 0.5);                            // no Operations below tier V
    if (ship.t < 6 || ship.t > 10) t.m = Math.min(t.m, 0.5);             // Ranked/Clan Battles run VI-X
    if (ship.t > 10) t.o = Math.min(t.o, 0.5);                           // superships: Randoms only
    return Object.fromEntries(AX.map((a) => [a, round(t[a])]));
  }

  const curatedRow = (c) => ({ id: c.id, n: c.n, nat: c.nat, t: c.t, c: c.c, p: c.p, ...Object.fromEntries(AX.map((a) => [a, c[a]])), cu: 1, hd: c.hd, he: c.he });
  const out = all.map((s) => {
    const c = cur.get(s.id);
    if (c) return curatedRow(c); // curated wins: traits, name spelling, premium flag, highlight
    const o = { id: s.id, n: s.n, nat: s.nat, t: s.t, c: s.c, p: s.p };
    if (s.v) o.v = s.v;
    return { ...o, ...derive(s) };
  });
  // A curated ship the encyclopedia no longer lists stays in the finder.
  const known = new Set(all.map((s) => s.id));
  for (const c of curated) if (!known.has(c.id)) out.push(curatedRow(c));
  return out;
}

// Compact rows for the page: [id, name, nation, tier, class, premium, traits, highlight?].
// traits = ten digits, each axis x2 (0-4), in AX order. highlight only for curated ships (current language).
// Variants are not rows: `variants` maps their id to the base id for the account match.
export function compact(catalog, lang) {
  const rows = [], variants = {};
  for (const s of catalog) {
    if (s.v) { variants[s.id] = s.v; continue; }
    const row = [s.id, s.n, s.nat, s.t, s.c, s.p, AX.map((a) => Math.round(s[a] * 2)).join('')];
    if (s.cu) row.push(lang === 'de' ? s.hd : s.he);
    rows.push(row);
  }
  return { rows, variants };
}
