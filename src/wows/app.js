// WoWS ship finder: seven questions (each with an optional fine slider) -> profile -> weighted match against ship traits.
// Result: top-3 tabs over one focus card, places 4-10 on demand, next to a live tuning sidebar
// (a bottom sheet under a slim sticky bar on small screens).
// Optional account link via the public Wargaming API (OpenID sign-in or player name), shown as a chip in the page header.
// No secrets here: the application_id of a Wargaming client app is public by design.
(() => {
  const D = JSON.parse(document.getElementById('wows-data').textContent);
  const T = D.t, APP = D.appId || '';
  const AX = ['r', 'k', 's', 'a', 'd', 'u', 'e', 'pc', 'o', 'm'];
  const AXB = ['r', 'k', 's', 'a', 'd', 'u', 'e', 'pc']; // axes drawn as bars
  // Compact rows from the build: [id, name, nation, tier, class, premium, traits (10 digits, axis x2), curated highlight?].
  // Rows without a highlight are estimated from game stats (cu = 0); curated ones carry hand-written text.
  const SHIPS = D.ships.map(([id, n, nat, t, c, p, trt, h]) => {
    const s = { id, n, nat, t, c, p, cu: h ? 1 : 0, h: h || '' };
    AX.forEach((a, i) => { s[a] = +trt[i] / 2; });
    return s;
  });
  const BY_ID = new Map(SHIPS.map((s) => [s.id, s]));
  const VAR = D.variants || {}; // skin / collab copies (AL, ARP, B, Golden, renamed skins, ...) -> base ship id
  const baseId = (id) => VAR[id] || id;
  // Tech tree: ship id -> the ship it is researched from (one predecessor per ship), so "next step" follows the real branch.
  const PRED = new Map();
  const NX = D.next || [];
  for (let i = 0; i + 1 < NX.length; i += 2) PRED.set(SHIPS[NX[i + 1]].id, SHIPS[NX[i]].id);
  const MAXT = 11; // tier XI = superships
  const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'];
  const TIERS = [[1, 5], [6, 8], [9, MAXT]];
  const REG = { eu: ['eu', 'EU'], com: ['com', 'NA'], asia: ['asia', 'Asia'] };
  const HUE = { DD: 190, CA: 260, BB: 220, CV: 30, SS: 160 };
  const NATS = Object.keys(T.nat).filter((n) => SHIPS.some((s) => s.nat === n));
  const PREM = 0.05;  // premium / special ships: paid or event-bound, so researchable ships win close calls (not if owned)
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const tr = (s, v = {}) => s.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? '');
  const ss = { get(k) { try { return JSON.parse(sessionStorage.getItem(k)); } catch { return null; } }, set(k, v) { try { sessionStorage.setItem(k, JSON.stringify(v)); } catch {} }, del(k) { try { sessionStorage.removeItem(k); } catch {} } };
  const ICON_TUNE = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/></svg>';
  const ICON_USER = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/></svg>';

  // ---------- questions ----------
  // ord: the three answers lie on one scale, the fine slider picks any point in between.
  // cat: three different things; the fine slider sets how much the chosen answer counts.
  // tier: answers are ranges, the fine slider picks an exact tier (± 1).
  const QS = T.q, N = QS.length;
  const QI = Object.fromEntries(QS.map((q, i) => [q.id, i]));
  const KIND = { exp: 'ord', goal: 'cat', tier: 'tier', range: 'ord', hit: 'ord', fun: 'cat', pace: 'ord' };
  // Per answer: { axis: [target 0-2, weight] }. Ordinal answers are interpolated between neighbours.
  const ANCH = {
    exp: [{ e: [2, 3] }, { e: [1.5, 1] }, { e: [0.5, 1], m: [2, 0.5] }],
    goal: [{}, { o: [2, 3] }, { m: [2, 2.5] }],
    range: [{ r: [0, 2] }, { r: [1, 1] }, { r: [2, 2] }],
    hit: [{ k: [2, 2], s: [0.5, 0.5] }, { k: [1, 1.5], s: [1, 1] }, { s: [2, 2], k: [0, 1] }],
    fun: [{ a: [2, 2] }, { d: [2, 2] }, { u: [2, 2] }],
    pace: [{ pc: [0, 2] }, { pc: [1, 1] }, { pc: [2, 2] }],
  };
  const num = (v) => (typeof v === 'number' ? v : null);

  const st = {
    step: -1, v: Array(N).fill(undefined), w: Array(N).fill(1), exact: null, // v: undefined = open, null = "don't mind"
    nat: new Set(), cls: new Set(), prem: true, own: 'all', natOpen: false, openQ: new Set(),
    fine: ss.get('wows-fine') === true, bars: matchMedia('(min-width: 960px)').matches, base: null, res: null, focus: null, pin: false, shown: null, more: false, sheet: false,
    ord0: null, tb: undefined, what: '', // order + place 1 when the current tuning gesture started (change markers, diff line)
    acct: ss.get('wows-acct'), pop: false, busy: false, err: '', reg: ss.get('wows-reg') || 'eu',
  };
  if (st.acct && ['have', 'new'].includes(ss.get('wows-own'))) st.own = ss.get('wows-own');
  const ans = (id) => num(st.v[QI[id]]);
  const app = $('#wf'), slot = $('#wfa');
  const live = document.createElement('p');
  live.className = 'sr-only'; live.setAttribute('aria-live', 'polite'); document.body.append(live);
  const say = (m) => { live.textContent = ''; setTimeout(() => { live.textContent = m; }, 60); };

  // ---------- ownership (owning a copy like "AL Bismarck" counts as owning the base ship) ----------
  let ownKey = null, ownSet = new Set(), lineCache = new Map();
  function ownSync() {
    const ids = st.acct?.ids || null;
    if (ownKey === ids) return;
    ownKey = ids; ownSet = new Set((ids || []).map(baseId).filter((id) => BY_ID.has(id))); lineCache = new Map();
  }
  const owned = (s) => { if (!st.acct) return false; ownSync(); return ownSet.has(s.id); };
  const ownCount = () => { ownSync(); return ownSet.size; };
  const garage = () => st.acct?.src === 'garage';
  const haveLbl = () => (garage() ? T.have : T.played);
  // Nearest owned ship up this ship's tech-tree branch: { from, k } with k = tiers still to research, or null.
  function lineOf(s) {
    if (!st.acct || s.p || owned(s)) return null;
    if (lineCache.has(s.id)) return lineCache.get(s.id);
    let id = PRED.get(s.id), k = 1, out = null;
    while (id && k < 12) { if (ownSet.has(id)) { out = { from: BY_ID.get(id), k }; break; } id = PRED.get(id); k++; }
    lineCache.set(s.id, out);
    return out;
  }
  const nextStep = (s) => lineOf(s)?.k === 1;
  const ownLbls = () => ({ all: T.ownAll, have: garage() ? T.ownHave : T.ownPlayed, new: T.ownNew });

  // ---------- profile + scoring ----------
  function profile() {
    const t = {}, w = {};
    const add = (ax, tg, wt) => {
      if (!(wt > 0)) return;
      t[ax] = w[ax] ? (t[ax] * w[ax] + tg * wt) / (w[ax] + wt) : tg;
      w[ax] = (w[ax] || 0) + wt;
    };
    QS.forEach((q, i) => {
      const v = num(st.v[i]), A = ANCH[q.id];
      if (v === null || !A) return;
      if (KIND[q.id] === 'cat') { for (const [ax, [tg, wt]] of Object.entries(A[Math.round(v)])) add(ax, tg, wt * st.w[i]); return; }
      const i0 = Math.min(1, Math.floor(v)), f = v - i0, a = A[i0], b = A[i0 + 1];
      for (const ax of new Set([...Object.keys(a), ...Object.keys(b)])) {
        const ta = (a[ax] || b[ax])[0], tb = (b[ax] || a[ax])[0];
        add(ax, ta + (tb - ta) * f, (a[ax]?.[1] || 0) * (1 - f) + (b[ax]?.[1] || 0) * f);
      }
    });
    return { t, w };
  }
  function tierWindow(pad = 0) {
    if (st.exact) return [Math.max(1, st.exact - 1 - pad), Math.min(MAXT, st.exact + 1 + pad)];
    const a = ans('tier');
    const [lo, hi] = a === null ? [1, MAXT] : TIERS[Math.round(a)];
    return [Math.max(1, lo - pad), Math.min(MAXT, hi + pad)];
  }
  function candidates(pad, own = st.own) {
    const [lo, hi] = tierWindow(pad), goal = ans('goal');
    const noSub = goal !== null && Math.round(goal) === 1 && st.w[QI.goal] > 0; // no submarines in Operations
    return SHIPS.filter((s) => s.t >= lo && s.t <= hi
      && (!st.nat.size || st.nat.has(s.nat)) && (!st.cls.size || st.cls.has(s.c))
      && (st.prem || !s.p || owned(s)) && !(noSub && s.c === 'SS')
      && (own === 'all' || !st.acct || (own === 'have') === owned(s)));
  }
  function score(s, P) {
    let n = 0, d = 0;
    for (const ax of AX) if (P.w[ax]) { n += P.w[ax] * (1 - Math.abs(s[ax] - P.t[ax]) / 2); d += P.w[ax]; }
    let v = d ? n / d : 0.5;
    const ex = ans('exp'), has = owned(s), rookie = ex !== null && ex < 1 ? 1 - ex : 0;
    if (s.p && !has) v -= PREM + 0.06 * rookie;                    // newcomers: even more towards researchable lines
    if (!s.cu) v -= 0.02 + (s.p && !has ? 0.04 * rookie : 0);       // estimated profile loses ties; estimated paid ships rarely suit newcomers
    if (st.exact) v -= 0.03 * Math.abs(s.t - st.exact);            // exact tier wins ties
    if (nextStep(s)) v += st.own === 'new' ? 0.05 : 0.025;         // linked account: the real next ship of a branch you climb
    return Math.max(0, Math.min(1, v));
  }
  // How much the answers say (0-1): answered questions (tier excluded, it only filters), each counted by its weight up to 1.
  function coverage() {
    let n = 0;
    QS.forEach((q, i) => { if (KIND[q.id] !== 'tier' && num(st.v[i]) !== null) n += Math.min(1, st.w[i]); });
    return n / (N - 1);
  }
  const answeredN = () => QS.filter((q, i) => KIND[q.id] !== 'tier' && num(st.v[i]) !== null).length;
  // Shown match: linear around 50 % and shrunk by coverage, so few answers never look certain. Never 100 %.
  let cov = 1;
  const pct = (v) => Math.max(1, Math.min(98, Math.round(50 + 50 * (2 * v - 1) * cov)));
  // Place 1 = best score. Places 2-3 prefer another class or nation (real alternatives) within 0.05 of the best remaining
  // score. One ship per nation + class in the top 3 (Bismarck / Tirpitz or Hatsuharu / Kagero play alike), and no
  // submarine unless the SS chip is on or the goal is Ranked: those start at place 4. If filters leave nothing else,
  // the rule gives way. Places 4-10 strictly by score.
  function recommend() {
    const P = profile();
    cov = coverage();
    let pad = 0, pool = candidates(0);
    while (pool.length < 3 && pad < 2) pool = candidates(++pad);
    const scored = pool.map((s) => ({ s, v: score(s, P) })).sort((a, b) => b.v - a.v);
    const g = ans('goal'), subOK = st.cls.has('SS') || (g !== null && Math.round(g) === 2 && st.w[QI.goal] > 0);
    const picks = [];
    const fits = (x) => (subOK || x.s.c !== 'SS') && !picks.some((p) => p.s.c === x.s.c && p.s.nat === x.s.nat);
    while (picks.length < 3 && scored.length) {
      let idx = scored.map((x, i) => (fits(x) ? i : -1)).filter((i) => i >= 0);
      if (!idx.length) idx = scored.map((x, i) => i); // tiny pool: take what there is
      const top = scored[idx[0]].v;
      let bi = idx[0], bv = -1;
      if (picks.length) for (const i of idx) {
        const x = scored[i];
        if (top - x.v >= 0.05) break;
        const pen = picks.reduce((m, p) => m + (p.s.c === x.s.c ? 0.03 : 0) + (p.s.nat === x.s.nat ? 0.02 : 0) + (p.s.c === x.s.c && p.s.nat === x.s.nat ? 0.06 : 0)
          + (p.s.p && x.s.p && !owned(x.s) ? 0.02 : 0), 0); // at most one paid ship in the top 3 when it is close
        if (x.v - pen > bv) { bv = x.v - pen; bi = i; }
      }
      picks.push(scored.splice(bi, 1)[0]);
    }
    if (picks.length === 3 && picks[2].v > picks[1].v) picks.push(picks.splice(1, 1)[0]);
    return { list: picks.concat(scored.slice(0, 10 - picks.length)), P, pad, widened: pad > 0 };
  }
  const lvl = (v) => (v <= 0.5 ? 0 : v >= 1.75 ? 2 : 1);
  function reasons(s, P) {
    const out = [];
    for (const ax of AX) {
      if (!P.w[ax] || P.w[ax] < 1) continue;
      const m = 1 - Math.abs(s[ax] - P.t[ax]) / 2, key = ax + lvl(s[ax]);
      if (m >= 0.75 && T.w[key]) out.push({ k: P.w[ax] * m, txt: T.w[key] });
    }
    return out.sort((a, b) => b.k - a.k).slice(0, 3).map((x) => x.txt);
  }
  // Account-aware line: owned -> ready to play; on a branch you climb -> from which of your ships and how far.
  function ownNote(s) {
    if (!st.acct) return null;
    if (owned(s)) return { c: 'own', txt: garage() ? T.haveWhy : T.playedWhy };
    const L = lineOf(s);
    if (!L) return null;
    const v = { prev: L.from.n, t: ROMAN[L.from.t], k: L.k };
    return { c: 'line', txt: tr(L.k === 1 ? T.nextStepWhy : garage() ? T.lineHint : T.lineHintP, v) };
  }
  // How to get a ship you do not own: the ship it is researched from, a starter, or a premium source.
  function getNote(s) {
    if (s.p) return T.getPrem;
    const pr = BY_ID.get(PRED.get(s.id)), v = { nation: T.nat[s.nat] || s.nat, cls: T.cls[s.c] };
    if (pr) return tr(T.getTree, { ...v, prev: pr.n, t: ROMAN[pr.t] });
    return s.t === 1 ? T.getTreeStart : tr(T.getTreeX, v);
  }
  // Curated ships have a hand-written line; estimated ones get a generic one from their strongest axes.
  function highlight(s) {
    if (s.h) return s.h;
    const top = ['r', 'k', 's', 'a', 'd', 'u'].filter((a) => s[a] >= 1.5).sort((x, y) => s[y] - s[x]).slice(0, 2);
    return tr(T.gen.hl, { list: top.length ? top.map((a) => T.gen.hs[a]).join(T.gen.and) : T.gen.even });
  }
  function diffs(s, best, P) {
    const out = [];
    if (s.c !== best.c) out.push(tr(T.d.cls, { cls: T.cls[s.c] }));
    const ax = AX.filter((a) => a !== 'o' && a !== 'm').map((a) => ({ a, d: s[a] - best[a], w: P.w[a] || 0.5 }))
      .filter((x) => Math.abs(x.d) >= 1).sort((x, y) => Math.abs(y.d) * y.w - Math.abs(x.d) * x.w);
    for (const x of ax.slice(0, 2)) out.push(T.d[x.a + (x.d > 0 ? '+' : '-')]);
    if (out.length < 2 && s.nat !== best.nat) out.push(tr(T.d.nat, { nat: T.nat[s.nat] }));
    if (out.length < 2 && s.t !== best.t) out.push(tr(T.d[s.t > best.t ? 't+' : 't-'], { t: ROMAN[s.t] }));
    return out.slice(0, 3);
  }

  // ---------- tuning state ----------
  const snap = () => ({ v: st.v.slice(), w: st.w.slice(), exact: st.exact, prem: st.prem });
  function qChanged(i) {
    const b = st.base;
    if (!b) return false;
    const a = num(st.v[i]), c = num(b.v[i]);
    return (a === null) !== (c === null) || (a !== null && Math.abs(a - c) > 0.001) || Math.abs(st.w[i] - b.w[i]) > 0.001
      || (KIND[QS[i].id] === 'tier' && st.exact !== b.exact);
  }
  const changes = () => QS.reduce((n, q, i) => n + (qChanged(i) ? 1 : 0), 0) + (st.nat.size ? 1 : 0) + (st.cls.size ? 1 : 0) + (st.base && st.prem !== st.base.prem ? 1 : 0);
  function enterResults() { quiet(); Object.assign(st, { base: snap(), focus: null, pin: false, shown: null, more: false, ordLast: null }); }
  // Start of a tuning gesture: remember order and place 1, so markers and the diff line compare against it.
  let clearT = 0;
  function mark(what) {
    if (clearT) { clearTimeout(clearT); clearT = 0; st.ord0 = null; st.tb = undefined; }
    if (!st.ord0 && st.res) { st.ord0 = new Map(st.res.list.map((x, i) => [x.s.id, i])); st.tb = st.res.list[0]?.s || null; }
    st.what = what;
  }
  // Whole list replaced (own toggle, account, reset): no markers.
  function quiet() { clearTimeout(clearT); clearT = 0; st.ord0 = null; st.tb = undefined; st.what = ''; }
  // End of a gesture: say what happened to place 1, then let markers fade.
  function settle() {
    if (!st.ord0) return;
    const top = st.res?.list[0]?.s, el = $('#wdiff');
    if (el && st.what && top) {
      el.textContent = st.tb && st.tb.id !== top.id ? tr(T.changeTop, { what: st.what, n: top.n, o: st.tb.n }) : tr(T.changeSame, { what: st.what, n: top.n });
      el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
    }
    clearT = setTimeout(() => {
      clearT = 0; st.ord0 = null; st.tb = undefined;
      app.querySelectorAll('.rr-d').forEach((e) => e.remove());
    }, 1700);
  }

  // ---------- controls ----------
  const tickLbl = (i, v) => {
    const t = QS[i].t;
    if (v === null) return T.any;
    const r = Math.round(v);
    return Math.abs(v - r) < 0.13 ? t[r] : tr(T.between, { a: t[Math.floor(v)], b: t[Math.ceil(v)] });
  };
  const wLbl = (w) => T.wt[w < 0.6 ? 0 : w < 1.45 ? 1 : 2];
  const tierLbl = () => { const a = ans('tier'); return st.exact ? ROMAN[st.exact] : a === null ? T.tierAll : tr(T.tierRange, { r: QS[QI.tier].t[Math.round(a)] }); };
  // Short value for a collapsed question row in the sidebar.
  function valText(i) {
    const q = QS[i], k = KIND[q.id], v = num(st.v[i]);
    if (k === 'ord') return tickLbl(i, v);
    if (k === 'tier') return st.exact ? `${T.tierExact} ${ROMAN[st.exact]}` : v === null ? T.tierAll : q.t[Math.round(v)];
    if (v === null) return T.any;
    const w = st.w[i], a = Math.round(v);
    return Math.abs(w - 1) > 0.001 && Object.keys(ANCH[q.id][a]).length ? `${q.t[a]} · ${wLbl(w)}` : q.t[a];
  }
  // State of a quick answer: 'on' = exactly this, 'near' = a fine value closest to it.
  function optState(i, o) {
    const v = num(st.v[i]), k = KIND[QS[i].id];
    if (v === null) return '';
    if (k === 'tier') return Math.round(v) !== o ? '' : st.exact ? 'near' : 'on';
    if (Math.abs(v - o) < 0.001) return 'on';
    return k === 'ord' && Math.round(v) === o ? 'near' : '';
  }
  // Range input with a filled track (--p) and a hollow thumb while unset.
  const rng = (attrs, val, min, max, unset, label, txt) => `<input type="range" class="rng${unset ? ' unset' : ''}" min="${min}" max="${max}" value="${val}" style="--p:${((val - min) / (max - min)) * 100}%" ${attrs} aria-label="${esc(label)}" aria-valuetext="${esc(txt)}">`;
  // Quick answers as a segmented control in the sidebar: the three answers plus "don't mind".
  // 'near' = a fine value whose closest answer is this one.
  function seg(i) {
    const q = QS[i], v = num(st.v[i]), ord = KIND[q.id] === 'ord';
    return `<div class="seg" role="group" aria-label="${esc(q.s)}">${[0, 1, 2, null].map((o) => {
      const on = o === null ? v === null : v !== null && Math.abs(v - o) < 0.001;
      const near = !on && o !== null && ord && v !== null && Math.round(v) === o;
      return `<button data-q="${i}" data-o="${o ?? 'x'}" data-f="s${i}-${o ?? 'x'}" aria-pressed="${on}"${on ? ' class="on"' : near ? ' class="near"' : ''}>${esc(o === null ? T.any : q.t[o])}</button>`;
    }).join('')}</div>`;
  }
  function paintSeg(i) {
    const v = num(st.v[i]);
    app.querySelectorAll(`[data-q="${i}"]`).forEach((b) => {
      const o = b.dataset.o === 'x' ? null : +b.dataset.o;
      const on = o === null ? v === null : v !== null && Math.abs(v - o) < 0.001;
      b.classList.toggle('on', on); b.classList.toggle('near', !on && o !== null && v !== null && Math.round(v) === o); b.setAttribute('aria-pressed', on);
    });
  }
  // One question's fine control. side = in the tuning sidebar (with the quick answers on top, same as the quiz).
  function ctl(i, side) {
    const q = QS[i], k = KIND[q.id], v = num(st.v[i]);
    if (k === 'ord') {
      const lb = tickLbl(i, v);
      return `<div class="fs" data-k="q${i}">${side ? seg(i) : `<div class="fs-h"><span>${esc(T.fineTitle)}</span><output>${esc(lb)}</output></div>`}
        ${rng(`step="0.1" data-v="${i}" data-f="v${i}"`, v ?? 1, 0, 2, v === null, q.s, lb)}
        ${side ? '' : `<div class="ticks" aria-hidden="true">${q.t.map((x) => `<span>${esc(x)}</span>`).join('')}</div><small class="hint sm">${esc(T.fineHint)}</small>`}</div>`;
    }
    if (k === 'tier') {
      const a = v === null ? null : Math.round(v), ex = tierLbl();
      return `<div class="fs" data-k="q${i}">${side ? `<div class="seg" role="group" aria-label="${esc(q.s)}">${[0, 1, 2, null].map((o) => { const on = !st.exact && a === o; return `<button data-tier="${o ?? 'x'}" data-f="t${o ?? 'x'}" aria-pressed="${on}"${on ? ' class="on"' : ''}>${esc(o === null ? T.tierAny : q.t[o])}</button>`; }).join('')}</div>` : ''}
        <div class="fs-h sub"><span>${esc(T.tierExact)}</span><span><output>${esc(ex)}</output>${st.exact ? ` <button class="lnk xs" data-tier-clear data-f="tc">${esc(T.tierClear)}</button>` : ''}</span></div>
        ${rng('step="1" data-exact data-f="ex"', st.exact || (a === null ? 6 : [3, 7, 10][a]), 1, MAXT, !st.exact, T.tierExact, ex)}
        <div class="ticks" aria-hidden="true"><span>I</span><span>VI</span><span>XI</span></div>
        <small class="hint sm tol"${st.exact ? '' : ' hidden'}>${esc(T.tierTol)}</small></div>`;
    }
    const a = v === null ? null : Math.round(v), wv = st.w[i];
    const body = side && a === null ? ''
      : a !== null && !Object.keys(ANCH[q.id][a]).length ? `<p class="hint sm">${esc(tr(T.noWeight, { a: q.o[a][0] }))}</p>`
        : `<div class="fs-h sub"><span>${esc(T.weight)}</span><output>${esc(wLbl(wv))}</output></div>
      ${rng(`step="0.1" data-w="${i}" data-f="w${i}"`, wv, 0, 2, false, q.s + ': ' + T.weight, wLbl(wv))}
      <div class="ticks" aria-hidden="true">${T.wt.map((x) => `<span>${esc(x)}</span>`).join('')}</div>${side ? '' : `<small class="hint sm">${esc(T.fineHint)}</small>`}`;
    return `<div class="fs" data-k="q${i}">${side ? seg(i) : ''}${body}</div>`;
  }
  const chip = (kind, val, label) => { const on = st[kind].has(val); return `<button class="wchip-f${on ? ' on' : ''}" data-chip="${kind}" data-val="${esc(val)}" data-f="${kind}-${esc(val)}" aria-pressed="${on}">${esc(label)}</button>`; };

  // ---------- views ----------
  const progress = () => `<div class="wprog" role="progressbar" aria-valuemin="0" aria-valuemax="${N}" aria-valuenow="${st.step + 1}"><i style="width:${((st.step + 1) / N) * 100}%"></i></div>`;
  function viewIntro() {
    const a = st.acct;
    return `<section class="wcard wintro">
      <p class="kicker">${esc(T.kicker)}</p><h1 tabindex="-1">${esc(T.h1)}</h1><p class="lead">${esc(T.lead)}</p>
      <div class="acts"><button class="btn pri big" data-go="0">${esc(T.start)} →</button><span class="wmeta">${esc(tr(T.meta, { n: SHIPS.length }))}</span></div>
      ${a ? `<p class="winv-i ok">✓ ${esc(tr(T.hello, { nick: a.nick, n: ownCount() }))}</p>` : APP ? `<p class="winv-i">${esc(T.invite)} <button class="lnk" data-invite>${esc(T.inviteBtn)} →</button></p>` : ''}
    </section>`;
  }
  function viewQuestion() {
    const i = st.step, q = QS[i];
    const answered = st.v[i] !== undefined;
    return `<section class="wcard wq">${progress()}
      <p class="wstep">${esc(tr(T.step, { i: i + 1, n: N }))}</p>
      <h2 tabindex="-1">${esc(q.q)}</h2>${q.hint ? `<p class="hint">${esc(q.hint)}</p>` : ''}
      <div class="opts" role="radiogroup" aria-label="${esc(q.q)}">${q.o.map(([l, d], o) => { const s = optState(i, o); return `<button class="opt${s ? ' ' + s : ''}" role="radio" aria-checked="${s === 'on'}" data-a="${o}" data-f="a${o}"><b>${esc(l)}</b><span>${esc(d)}</span><em aria-hidden="true">${o + 1}</em></button>`; }).join('')}</div>
      <div class="wfine${st.fine ? ' open' : ''}"><button class="lnk fine-tg" data-fine data-f="fine" aria-expanded="${st.fine}">${ICON_TUNE}${esc(st.fine ? T.fineOff : T.fine)}</button>
        ${st.fine ? `<div class="wfine-b">${ctl(i, false)}</div>` : ''}</div>
      <div class="wnav"><button class="btn ghost" data-go="${i - 1}">← ${esc(T.prev)}</button>
        <button class="lnk" data-skip>${esc(T.skip)}</button>
        ${i === N - 1 ? `<button class="btn pri" data-go="${N}" data-next>${esc(T.show)} →</button>` : `<button class="btn sec" data-go="${i + 1}" data-next${answered ? '' : ' disabled'}>${esc(T.next)} →</button>`}</div>
      <p class="keys">${esc(T.keys)}</p></section>`;
  }
  function bars(s, ref, P) {
    const row = (ax) => {
      const want = (P.w[ax] || 0) >= 0.5;
      const sr = `${T.lv[lvl(s[ax])]}${ref ? ` / ${ref.n}: ${T.lv[lvl(ref[ax])]}` : ''}${want ? ` / ${T.lgYou}: ${T.lv[lvl(P.t[ax])]}` : ''}`;
      return `<li${want ? ' class="want"' : ''}><span class="bl">${esc(T.ax[ax])}</span><span class="bt" aria-hidden="true"><i class="b" style="width:${s[ax] * 50}%"></i>${ref ? `<i class="g" style="width:${ref[ax] * 50}%"></i>` : ''}${want ? `<i class="m" style="left:${P.t[ax] * 50}%"></i>` : ''}</span><span class="sr-only">${esc(sr)}</span></li>`;
    };
    return `<ul class="bars${ref ? ' cmp' : ''}">${AXB.map(row).join('')}</ul>
      <p class="lg" aria-hidden="true"><span><i class="b"></i>${esc(s.n)}</span>${ref ? `<span><i class="g"></i>${esc(ref.n)}</span>` : ''}<span><i class="m"></i>${esc(T.lgYou)}</span></p>`;
  }
  function shipCard(x, i, best, P, anim) {
    const s = x.s, ref = i > 0 ? best.s : null, why = reasons(s, P), on = ownNote(s), dif = ref ? diffs(s, ref, P) : [], has = owned(s);
    const sp = ref && ref.c !== s.c ? T.spreadCls : ''; // the alternative that matters: another class than place 1
    return `<article class="ship${anim}" id="wship" role="tabpanel" style="--h:${HUE[s.c]}" aria-labelledby="ship-n">
      <header class="ship-h"><span class="rank${i ? '' : ' best'}">${esc(i ? tr(T.rank, { i: i + 1 }) : T.best)}</span>${sp ? `<span class="flag">${esc(sp)}</span>` : ''}${nextStep(s) ? `<span class="flag nx">${esc(T.nextStep)}</span>` : ''}<span class="pct">${esc(tr(T.match, { p: pct(x.v) }))}</span></header>
      <h2 id="ship-n" class="ship-n"><span class="tier">${ROMAN[s.t]}</span>${esc(s.n)}</h2>
      <p class="tags"><span>${esc(T.nat[s.nat] || s.nat)}</span><span>${esc(T.cls[s.c])}</span><span class="${s.p ? 'prem' : 'tree'}">${esc(s.p ? T.premium : T.research)}</span>${has ? `<span class="have">✓ ${esc(haveLbl())}</span>` : ''}${s.cu ? '' : `<span class="auto" tabindex="0" data-tip="${esc(T.autoTip)}">${esc(T.auto)}</span>`}</p>
      <p class="hl">${esc(highlight(s))}</p>
      <div class="ship-cols">
        <div class="ship-why">${on ? `<p class="own-n ${on.c}">${esc(on.txt)}</p>` : ''}
          ${why.length ? `<h3>${esc(T.why)}</h3><ul class="why">${why.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
          ${dif.length ? `<h3>${esc(tr(T.vs, { b: ref.n }))}</h3><p class="dif">${esc(dif.join(' · '))}</p>` : ''}
          ${has || on ? '' : `<p class="get">${esc(getNote(s))}</p>`}</div>
        <details class="ship-bars"${st.bars ? ' open' : ''}><summary data-f="bars"><h3>${esc(ref ? T.compare : T.profile)}</h3></summary>${bars(s, ref, P)}</details>
      </div>
    </article>`;
  }
  let flashFrom = null; // order of the previous render: rows that just moved flash once
  const moved = (id, i) => !!(flashFrom && st.ord0 && flashFrom.get(id) !== i);
  // Change marker of one ship against the order when the current tuning gesture started.
  function delta(id, i) {
    const o = st.ord0;
    if (!o) return '';
    if (!o.has(id)) return `<span class="rr-d nw">${esc(T.isNew)}</span>`;
    const d = o.get(id) - i;
    if (d > 0) return `<span class="rr-d up"><span aria-hidden="true">▲${d}</span><span class="sr-only">${esc(tr(T.up, { n: d }))}</span></span>`;
    if (d < 0) return `<span class="rr-d dn"><span aria-hidden="true">▼${-d}</span><span class="sr-only">${esc(tr(T.down, { n: -d }))}</span></span>`;
    return '';
  }
  // Top 3 as tabs above the card: one click swaps a pick into focus.
  function picks(list, fi) {
    return `<div class="picks" role="tablist" aria-label="${esc(T.picks)}">${list.slice(0, 3).map((x, i) => {
      const s = x.s, d = delta(s.id, i), sel = i === fi || (fi >= 3 && i === 0); // roving tabindex: one tab stop for the tablist
      return `<button class="pk${i === fi ? ' on' : ''}${moved(s.id, i) ? ' flash' : ''}" role="tab" aria-selected="${i === fi}" tabindex="${sel ? 0 : -1}" aria-controls="wship" data-focus="${s.id}" data-i="${i}" data-f="pk${s.id}" style="--h:${HUE[s.c]}">
        <span class="pk-r" aria-hidden="true">${i + 1}</span>
        <span class="pk-n"><b>${esc(s.n)}</b><small>${ROMAN[s.t]} · ${esc(T.cls[s.c])}</small></span>
        <span class="pk-p">${owned(s) ? `<span class="rr-o"><span aria-hidden="true">✓</span><span class="sr-only">${esc(haveLbl())}</span></span> ` : ''}${esc(tr(T.pct, { p: pct(x.v) }))}</span>${d}</button>`;
    }).join('')}</div>`;
  }
  // Places 4-10 on demand.
  function moreList(list, fi) {
    if (list.length <= 3) return '';
    const open = st.more || fi >= 3;
    const rows = !open ? '' : list.slice(3).map((x, j) => {
      const i = j + 3, s = x.s, d = delta(s.id, i);
      return `<li><button class="rr${i === fi ? ' on' : ''}${moved(s.id, i) ? ' flash' : ''}" data-focus="${s.id}" data-i="${i}" data-f="rr${s.id}" aria-pressed="${i === fi}">
        <span class="rr-i">${i + 1}</span><span class="rr-t">${ROMAN[s.t]}</span>
        <span class="rr-n"><b>${esc(s.n)}</b><small>${esc(T.cls[s.c])} · ${esc(T.nat[s.nat] || s.nat)}${s.p ? ` · ${esc(T.premShort)}` : ''}</small></span>
        ${owned(s) ? `<span class="rr-o"><span aria-hidden="true">✓</span><span class="sr-only">${esc(haveLbl())}</span></span>` : ''}${d}
        <span class="rr-p"><span>${esc(tr(T.pct, { p: pct(x.v) }))}</span><i style="--p:${pct(x.v)}%"></i></span></button></li>`;
    }).join('');
    return `<div class="rl-w"><button class="lnk rl-more" data-more data-f="more" aria-expanded="${open}">${esc(open ? T.less : tr(T.more, { n: list.length }))}</button>
      ${open ? `<h3 class="rl-h">${esc(tr(T.moreList, { n: list.length }))}</h3>${list.slice(3).some((x) => x.v > list[2].v) ? `<p class="hint sm">${esc(T.moreNote)}</p>` : ''}<ol class="rl" start="4">${rows}</ol>` : ''}</div>`;
  }
  // All / played / new: in the result column, and again inside the phone sheet (data-f prefix keeps focus targets unique).
  function ownSeg(R, f) {
    const lbl = ownLbls();
    return `<div class="seg" role="group" aria-label="${esc(T.ownLbl)}">${['all', 'have', 'new'].map((o) => `<button data-own="${o}" data-f="${f}-${o}" aria-pressed="${st.own === o}"${st.own === o ? ' class="on"' : ''}>${esc(lbl[o])} <small>${candidates(R.pad, o).length}</small></button>`).join('')}</div>`;
  }
  function viewOwn(R) {
    if (st.acct) {
      return `<div class="wown"><span class="wown-l">${esc(T.ownLbl)}</span>${ownSeg(R, 'own')}</div>${ownBest(R)}`;
    }
    if (APP && !ss.get('wows-inv-x')) return `<div class="winv">${ICON_USER}<span>${esc(T.invite)}</span><button class="lnk" data-invite>${esc(T.inviteBtn)} →</button><button class="wx" data-inv-x aria-label="${esc(T.close)}">×</button></div>`;
    return '';
  }
  // Linked account, but nothing you own in the top 3: name the best ship you could sail right now (one click shows it).
  function ownBest(R) {
    if (st.own === 'have' || R.list.slice(0, 3).some((x) => owned(x.s))) return '';
    let b = null;
    for (const s of candidates(R.pad, 'have')) { const v = score(s, R.P); if (!b || v > b.v) b = { s, v }; }
    return b ? `<p class="wbest"><span>${esc(T.ownBest)}</span> <button class="lnk" data-own-best="${b.s.id}" data-f="ownbest"><b>${esc(b.s.n)}</b> ${ROMAN[b.s.t]} · ${esc(tr(T.pct, { p: pct(b.v) }))} →</button></p>` : '';
  }
  function viewMain() {
    const R = recommend(); st.res = R;
    const { list, P } = R;
    if (st.pin && !list.some((x) => x.s.id === st.focus)) st.pin = false;
    if (!st.pin) st.focus = list[0]?.s.id ?? null; // following first place unless an alternative was picked
    const fi = Math.max(0, list.findIndex((x) => x.s.id === st.focus));
    if (st.ordLast && list[0] && st.ordLast.get(list[0].s.id) !== 0) say(tr(T.newTop, { n: list[0].s.n }));
    flashFrom = st.ordLast; st.ordLast = new Map(list.map((x, i) => [x.s.id, i]));
    const anim = st.shown !== st.focus ? ' enter' : '';
    st.shown = st.focus;
    const ex = ans('exp');
    return `${viewOwn(R)}
      ${R.widened ? `<p class="note sm">${esc(T.widened)}</p>` : ''}
      ${list.length && answeredN() < 3 ? `<p class="note sm">${esc(T.lowInfo)}</p>` : ''}
      ${list.length ? picks(list, fi) + `<p class="wdiff" id="wdiff" aria-hidden="true"></p>` + shipCard(list[fi], fi, list[0], P, anim) + moreList(list, fi)
        : `<div class="note">${esc(T.noRes)} <button class="lnk" data-reset-filters>${esc(T.resetFilters)}</button></div>`}
      ${ex !== null && ex < 0.5 ? `<p class="note tip sm">${esc(T.newbieTip)}</p>` : ''}`;
  }
  const topLine = (x) => (x ? `<span class="wb-l">${esc(T.nowTop)}</span> <b>${esc(x.s.n)}</b> <span class="wb-m">${ROMAN[x.s.t]} · ${esc(tr(T.pct, { p: pct(x.v) }))}</span>` : '');
  function qRow(i) {
    const q = QS[i], open = st.openQ.has(i), chg = qChanged(i);
    return `<div class="qrow${open ? ' open' : ''}${chg ? ' chg' : ''}" data-k="q${i}">
      <button class="qr-h" data-qopen="${i}" data-f="qo${i}" aria-expanded="${open}" aria-controls="qb${i}"><span class="qr-l">${esc(q.s)}</span><output>${esc(valText(i))}</output></button>
      <div class="qr-b" id="qb${i}"${open ? '' : ' hidden'}>${open ? ctl(i, true) : ''}</div></div>`;
  }
  function viewTune() {
    const n = changes();
    const natOut = st.nat.size ? (st.nat.size <= 2 ? [...st.nat].map((x) => T.nat[x]).join(', ') : tr(T.nationsN, { n: st.nat.size })) : T.nationsAll;
    return `<div class="wt-h"><h2 id="wt-h" tabindex="-1">${ICON_TUNE}${esc(T.tune)}</h2>
        <button class="lnk xs" data-reset data-f="reset"${n ? '' : ' hidden'}>${esc(T.reset)}</button>
        <button class="wt-x" data-sheet-close data-f="sx" aria-label="${esc(T.close)}">×</button></div>
      <div class="wt-f">
        ${st.acct && st.res ? `<div class="fs wt-own" data-k="own"><div class="fs-h"><span>${esc(T.ownLbl)}</span></div>${ownSeg(st.res, 'sown')}</div>` : ''}
        <div class="fs${st.cls.size ? ' chg' : ''}" data-k="cls"><div class="fs-h"><span>${esc(T.classes)}</span></div><div class="chips">${Object.keys(T.cls).map((c) => chip('cls', c, T.cls[c])).join('')}</div></div>
        <div class="fs${st.base && st.prem !== st.base.prem ? ' chg' : ''}" data-k="prem"><div class="fs-h"><span>${esc(T.premLbl)}</span></div><div class="seg" role="group" aria-label="${esc(T.premLbl)}">${[false, true].map((o) => `<button data-prem="${o ? 1 : 0}" data-f="prem${o ? 1 : 0}" aria-pressed="${st.prem === o}"${st.prem === o ? ' class="on"' : ''}>${esc(o ? T.premAll : T.premTree)}</button>`).join('')}</div>${st.base?.prem === false && !st.prem && st.premAuto ? `<small class="hint sm">${esc(T.premHint)}</small>` : ''}</div>
        <details class="fs nat${st.nat.size ? ' chg' : ''}" data-k="nat"${st.natOpen ? ' open' : ''}><summary class="fs-h" data-f="natsum"><span>${esc(T.nations)}</span><output>${esc(natOut)}</output></summary><div class="chips">${NATS.map((x) => chip('nat', x, T.nat[x])).join('')}</div></details>
      </div>
      <h3 class="wt-s">${esc(T.tuneQs)}</h3>
      <div class="qrows">${QS.map((q, i) => qRow(i)).join('')}</div>
      <p class="keys">${esc(T.keysRes)}</p>`;
  }
  function viewResults() {
    const main = viewMain(), n = changes();
    return `<section class="wres">
      <div class="wbar" id="wbar"><p class="wb-top" id="wbtop">${topLine(st.res?.list[0])}</p>
        <button class="wsheet-tg" data-sheet data-f="sheet" aria-expanded="${st.sheet}" aria-controls="wtune">${ICON_TUNE}<span>${esc(T.tune)}</span><em id="wtcount"${n ? '' : ' hidden'}>${n}</em></button></div>
      <div class="wres-grid">
        <div class="wres-col">
          <div class="wres-head"><h1 tabindex="-1">${esc(T.resTitle)}</h1>
            <div class="wres-acts"><button class="btn ghost" data-share data-f="share">${esc(T.share)}</button><button class="btn ghost" data-restart title="${esc(T.restart)}" aria-label="${esc(T.restart)}">↺<span class="rs-l"> ${esc(T.restart)}</span></button></div></div>
          <div class="wres-main" id="wrm">${main}</div></div>
        <aside class="wtune${st.sheet ? ' open' : ''}" id="wtune" aria-labelledby="wt-h">${viewTune()}</aside></div>
      <div class="wscrim" data-sheet-close></div>
    </section>`;
  }

  // ---------- account chip + popover (header) ----------
  function renderAcct() {
    if (!slot) return;
    if (!APP) { slot.hidden = true; return; }
    slot.hidden = false;
    const a = st.acct, reg = REG[a?.reg || st.reg]?.[1] || '';
    const chipHtml = a ? `<span class="dot" aria-hidden="true"></span><b>${esc(a.nick)}</b><span class="n">${ownCount()}</span>`
      : `${ICON_USER}<span class="l">${esc(T.acctBtn)}</span><span class="s">${esc(T.acctShort)}</span>`;
    const msg = `${st.busy ? `<p class="note sm">${esc(T.loading)}</p>` : ''}${st.err ? `<p class="note sm bad" role="alert">${esc(st.err)}</p>` : ''}`;
    const body = a ? `<h2>${esc(tr(T.linkedAs, { nick: a.nick, reg }))}</h2>
        <p><b>${esc(tr(T.linkedOf, { n: ownCount(), total: SHIPS.length }))}</b> · ${esc(a.src === 'garage' ? T.linkedGarage : T.linkedPlayed)}</p>
        <p class="hint sm">${esc(tr(T.linkedTip, { modes: Object.values(ownLbls()).join(' / ') }))}</p>${msg}
        ${a.src === 'garage' ? '' : `<button class="lnk" data-login data-f="login">${esc(T.loginGarage)} →</button>`}
        <button class="btn ghost" data-unlink data-f="unlink">${esc(T.unlink)}</button>`
      : `<h2>${esc(T.acct)} <small>${esc(T.acctOpt)}</small></h2><p class="hint sm">${esc(T.acctLead)}</p>
        <div class="prow"><span>${esc(T.region)}</span><div class="seg" role="group" aria-label="${esc(T.region)}">${Object.entries(REG).map(([k, [, l]]) => `<button data-reg="${k}" data-f="reg-${k}" aria-pressed="${st.reg === k}"${st.reg === k ? ' class="on"' : ''}>${l}</button>`).join('')}</div></div>
        <button class="btn pri wide" data-login data-f="login"${st.busy ? ' disabled' : ''}>${esc(T.login)}</button><small>${esc(T.loginNote)}</small>
        <div class="or"><span>${esc(T.or)}</span></div>
        <form class="nick" data-nick><input name="nick" data-f="nick" minlength="3" maxlength="24" autocomplete="off" spellcheck="false" placeholder="${esc(T.nick)}" aria-label="${esc(T.nick)}"><button class="btn sec"${st.busy ? ' disabled' : ''}>${esc(T.nickGo)}</button></form>
        <small>${esc(T.nickNote)}</small>${msg}`;
    keepFocus(() => {
      slot.innerHTML = `<button class="wchip${a ? ' on' : ''}${st.busy ? ' busy' : ''}" data-pop data-f="pop" aria-expanded="${st.pop}" aria-controls="wpop" aria-label="${esc(a ? tr(T.linked, { nick: a.nick, n: ownCount() }) : T.acct)}">${chipHtml}</button>
        <div class="wpop" id="wpop" role="dialog" aria-label="${esc(T.acct)}"${st.pop ? '' : ' hidden'}>${body}</div>`;
    });
  }
  function setPop(open, focusIn = open) {
    st.pop = open; renderAcct();
    if (focusIn) $('#wpop .btn')?.focus();
  }

  // ---------- rendering ----------
  // Re-renders replace DOM; keep keyboard focus on the control with the same data-f key.
  function keepFocus(fn) {
    const f = document.activeElement?.dataset?.f;
    fn();
    if (!f) return;
    const el = document.querySelector(`[data-f="${CSS.escape(f)}"]`);
    if (el && el !== document.activeElement) el.focus({ preventScroll: true });
  }
  function render(focus = true) {
    app.innerHTML = st.step < 0 ? viewIntro() : st.step < N ? viewQuestion() : viewResults();
    document.body.classList.toggle('wf-res', st.step >= N);
    document.body.classList.toggle('wf-sheet', st.step >= N && st.sheet);
    if (st.step >= N) { syncHash(); sheetAttrs(); }
    if (focus) app.querySelector('h1,h2')?.focus({ preventScroll: true });
  }
  // Full results refresh (main column + sidebar), e.g. after a click.
  function renderRes() {
    if (st.step < N) return;
    cancelAnimationFrame(raf); raf = 0;
    keepFocus(() => {
      const side = $('#wtune'), sc = side.scrollTop;
      $('#wrm').innerHTML = viewMain();
      side.innerHTML = viewTune(); side.scrollTop = sc;
    });
    paintBar(); syncHash(); settle();
  }
  // Main column only (live while a slider moves); the sidebar keeps the dragged control.
  function renderMain() {
    keepFocus(() => { $('#wrm').innerHTML = viewMain(); });
    const side = $('#wtune');
    side.querySelectorAll('.qrow').forEach((el) => {
      const i = +el.dataset.k.slice(1);
      el.classList.toggle('chg', qChanged(i));
      const o = el.querySelector('.qr-h output'); if (o) o.textContent = valText(i);
    });
    side.querySelector('[data-reset]').hidden = !changes();
    paintBar(); syncHash();
  }
  function paintBar() {
    const n = changes(), el = $('#wtcount'), top = $('#wbtop');
    if (el) { el.hidden = !n; el.textContent = n; }
    if (top) {
      const x = st.res?.list[0], was = top.dataset.id;
      top.innerHTML = topLine(x); top.dataset.id = x?.s.id || '';
      if (was && x && was !== String(x.s.id)) { top.classList.remove('bump'); void top.offsetWidth; top.classList.add('bump'); }
    }
  }
  let raf = 0;
  const schedule = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; renderMain(); }); };
  function paintQuiz() {
    const i = st.step;
    app.querySelectorAll('.opt').forEach((b) => { const s = optState(i, +b.dataset.a); b.classList.toggle('on', s === 'on'); b.classList.toggle('near', s === 'near'); b.setAttribute('aria-checked', s === 'on'); });
    const nx = $('[data-next]', app); if (nx && st.v[i] !== undefined) nx.disabled = false;
  }
  const isSheet = () => matchMedia('(max-width: 959px)').matches;
  function sheetAttrs() {
    const el = $('#wtune');
    if (!el) return;
    if (st.sheet && isSheet()) { el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); } else { el.removeAttribute('role'); el.removeAttribute('aria-modal'); }
  }
  function setSheet(open) {
    st.sheet = open;
    $('#wtune')?.classList.toggle('open', open);
    $('[data-sheet]')?.setAttribute('aria-expanded', open);
    document.body.classList.toggle('wf-sheet', open);
    sheetAttrs();
    if (open) {
      // The sheet covers the lower part only: bring the top 3 and the "what changed" line up under the sticky bar.
      const pk = $('.picks', app), bar = $('#wbar');
      if (pk && bar) window.scrollTo({ top: Math.max(0, pk.getBoundingClientRect().top + scrollY - bar.getBoundingClientRect().bottom - 8), behavior: 'smooth' });
      $('#wt-h')?.focus({ preventScroll: true });
    } else $('[data-sheet]')?.focus({ preventScroll: true });
  }

  // ---------- share link: #p=0.10.20.x.15.0.20&w=10.15&t=8&n=germany&c=BB&pr=0 (values in tenths) ----------
  function encode() {
    const p = new URLSearchParams();
    p.set('p', st.v.map((v) => (num(v) === null ? 'x' : Math.round(v * 10))).join('.'));
    if (st.w.some((w) => w !== 1)) p.set('w', st.w.map((w) => Math.round(w * 10)).join('.'));
    if (st.exact) p.set('t', st.exact);
    if (st.nat.size) p.set('n', [...st.nat].join('.'));
    if (st.cls.size) p.set('c', [...st.cls].join('.'));
    if (!st.prem) p.set('pr', '0');
    return p.toString();
  }
  function decode(str) {
    const p = new URLSearchParams(str);
    const old = p.get('a'), cur = p.get('p'); // a = first version: whole answers 0-2
    const parts = (cur ?? old ?? '').split('.');
    if (parts.length !== N) return false;
    st.v = parts.map((x, i) => {
      if (old !== null) return /^[0-2]$/.test(x) ? +x : null;
      if (!/^\d{1,2}$/.test(x)) return null;
      const v = Math.min(2, +x / 10);
      return KIND[QS[i].id] === 'ord' ? v : Math.round(v);
    });
    const w = (p.get('w') || '').split('.');
    st.w = QS.map((q, i) => (/^\d{1,2}$/.test(w[i] || '') ? Math.min(2, +w[i] / 10) : 1));
    const t = +p.get('t');
    st.exact = t >= 1 && t <= MAXT ? t : null;
    st.nat = new Set((p.get('n') || '').split('.').filter((x) => NATS.includes(x)));
    st.cls = new Set((p.get('c') || '').split('.').filter((x) => x in T.cls));
    st.prem = p.get('pr') !== '0';
    return true;
  }
  const syncHash = () => history.replaceState(null, '', `#${encode()}`);

  // ---------- Wargaming API ----------
  const api = (reg, method, params) => fetch(`https://api.worldofwarships.${REG[reg][0]}/wows/${method}/?${new URLSearchParams({ application_id: APP, ...params })}`)
    .then((r) => r.json()).then((j) => { if (j.status !== 'ok') throw new Error(j.error?.message || 'api'); return j.data; });
  function acctChanged() { quiet(); renderAcct(); if (st.step >= N) renderRes(); else if (st.step < 0) render(false); }
  async function loadShips(reg, accountId, nick, token) {
    st.busy = true; st.err = ''; renderAcct();
    try {
      const p = { account_id: accountId, fields: 'ship_id' };
      if (token) Object.assign(p, { access_token: token, in_garage: '1' });
      const data = await api(reg, 'ships/stats', p);
      const rows = data?.[accountId];
      if (!rows) { st.err = T.hidden; st.pop = true; return; }
      st.acct = { nick, reg, src: token ? 'garage' : 'played', ids: rows.map((r) => r.ship_id) };
      ss.set('wows-acct', st.acct);
      st.pop = false;
      say(tr(T.linkedDone, { n: ownCount() }));
    } catch { st.err = T.apiErr; st.pop = true; } finally { st.busy = false; acctChanged(); }
  }
  async function byNick(nick) {
    st.busy = true; st.err = ''; renderAcct();
    try {
      const list = await api(st.reg, 'account/list', { search: nick, type: 'exact' });
      if (!list?.length) { st.err = T.notFound; st.busy = false; renderAcct(); return; }
      await loadShips(st.reg, list[0].account_id, list[0].nickname);
    } catch { st.err = T.apiErr; st.busy = false; renderAcct(); }
  }
  function login() {
    ss.set('wows-return', { h: encode(), step: st.step, reg: st.reg });
    const back = location.origin + location.pathname;
    // The token is used once to read the port and never stored; a 15-minute expiry limits it if it ends up in a log.
    const exp = Math.floor(Date.now() / 1000) + 900;
    location.href = `https://api.worldoftanks.${REG[st.reg][0]}/wot/auth/login/?${new URLSearchParams({ application_id: APP, redirect_uri: back, display: 'page', expires_at: exp })}`;
  }
  // Coming back from the Wargaming sign-in: read the token once, then drop it from the URL.
  function handleReturn() {
    const q = new URLSearchParams(location.search);
    if (!q.has('status')) return false;
    const ret = ss.get('wows-return') || {};
    ss.del('wows-return');
    history.replaceState(null, '', location.pathname);
    if (ret.reg in REG) st.reg = ret.reg;
    if (ret.h && decode(ret.h)) st.step = Math.max(-1, Math.min(N, ret.step ?? -1));
    if (st.step >= N) enterResults();
    render(false);
    if (q.get('status') === 'ok' && /^\d+$/.test(q.get('account_id') || '')) {
      loadShips(st.reg, q.get('account_id'), (q.get('nickname') || '').slice(0, 40), q.get('access_token'));
    } else { st.err = T.apiErr; setPop(true, false); }
    return true;
  }

  // ---------- events ----------
  function go(n) {
    const was = st.step;
    st.step = Math.max(-1, Math.min(N, n)); st.err = '';
    if (st.step >= N && was < N) {
      const ex = ans('exp');
      st.prem = !(ex !== null && ex < 0.75); st.premAuto = !st.prem; // newcomers start with researchable ships only (visible in the sidebar)
      enterResults();
    }
    render(); window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  // A quick answer always moves on (also with the fine slider open); only slider moves stay on the question.
  function answer(o) {
    const i = st.step;
    st.v[i] = o;
    if (KIND[QS[i].id] === 'tier') st.exact = null;
    go(i + 1);
  }
  function restart() {
    Object.assign(st, { v: Array(N).fill(undefined), w: Array(N).fill(1), exact: null, nat: new Set(), cls: new Set(), prem: true, premAuto: false, sheet: false, openQ: new Set() });
    history.replaceState(null, '', location.pathname);
    go(-1);
  }
  function focusShip(id, i) {
    st.focus = id; st.pin = i > 0;
    if (i >= 3) st.more = true;
    renderMain();
  }
  function cycle(dir) {
    const L = st.res?.list || [];
    if (L.length < 2) return;
    const fi = Math.max(0, L.findIndex((x) => x.s.id === st.focus)), i = (fi + dir + L.length) % L.length;
    focusShip(L[i].s.id, i);
    $(`[data-f="${i < 3 ? 'pk' : 'rr'}${st.focus}"]`)?.focus({ preventScroll: true });
  }
  function share(b) {
    syncHash();
    const done = (txt) => { b.textContent = txt; setTimeout(() => { b.textContent = T.share; }, 1800); };
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(location.href).then(() => done(T.copied), () => done(T.copyFail));
    else done(T.copyFail);
  }
  const setOwn = (o) => { st.own = o; if (o === 'all') ss.del('wows-own'); else ss.set('wows-own', o); };
  document.addEventListener('click', (e) => {
    const t = e.target;
    if (st.pop && !t.closest('#wfa')) setPop(false, false);
    if (t.closest('.wscrim')) return setSheet(false);
    const b = t.closest('button');
    if (!b || !(app.contains(b) || slot?.contains(b))) return;
    const d = b.dataset;
    if (d.go !== undefined) return go(+d.go);
    if (d.a !== undefined) return answer(+d.a);
    if ('skip' in d) { st.v[st.step] = null; if (KIND[QS[st.step].id] === 'tier') st.exact = null; return go(st.step + 1); }
    if ('fine' in d) { st.fine = !st.fine; ss.set('wows-fine', st.fine); return keepFocus(() => render(false)); }
    if ('restart' in d) return restart();
    if ('share' in d) return share(b);
    if (d.focus !== undefined) {
      focusShip(+d.focus, +d.i);
      const card = $('.ship', app); // the card sits below the tabs / above places 4-10: bring it into view when needed
      if (card && card.getBoundingClientRect().top < 100) card.scrollIntoView({ block: 'start', behavior: 'smooth' });
      return;
    }
    if ('more' in d) { const open = st.more || $('.rl', app); st.more = !open; if (!st.more && st.pin) st.pin = st.res.list.slice(0, 3).some((x) => x.s.id === st.focus); return renderMain(); }
    if (d.qopen !== undefined) { const i = +d.qopen; st.openQ.has(i) ? st.openQ.delete(i) : st.openQ.add(i); return keepFocus(() => { const r = b.closest('.qrow'); r.outerHTML = qRow(i); }); }
    if (d.tier !== undefined) { mark(QS[QI.tier].s); st.exact = null; st.v[QI.tier] = d.tier === 'x' ? null : +d.tier; return renderRes(); }
    if ('tierClear' in d) { if (st.step < N) { st.exact = null; return keepFocus(() => render(false)); } mark(QS[QI.tier].s); st.exact = null; return renderRes(); }
    if (d.q !== undefined) { const i = +d.q; mark(QS[i].s); st.v[i] = d.o === 'x' ? null : +d.o; return renderRes(); }
    if (d.chip) { const set = st[d.chip], v = d.val; mark(d.chip === 'cls' ? T.classes : T.nations); set.has(v) ? set.delete(v) : set.add(v); return renderRes(); }
    if (d.prem !== undefined) { if (st.prem === (d.prem === '1')) return; mark(T.premLbl); st.prem = d.prem === '1'; return renderRes(); }
    if (d.own) { quiet(); setOwn(d.own); return renderRes(); }
    if ('reset' in d) { quiet(); Object.assign(st, { v: st.base.v.slice(), w: st.base.w.slice(), exact: st.base.exact, nat: new Set(), cls: new Set(), prem: st.base.prem, pin: false }); renderRes(); return $('#wt-h')?.focus({ preventScroll: true }); }
    if ('resetFilters' in d) { quiet(); Object.assign(st, { nat: new Set(), cls: new Set(), prem: true }); setOwn('all'); return renderRes(); }
    if (d.ownBest) { quiet(); setOwn('have'); Object.assign(st, { focus: +d.ownBest, pin: true }); return renderRes(); }
    if ('sheet' in d) return setSheet(!st.sheet);
    if ('sheetClose' in d) return setSheet(false);
    if ('pop' in d) return setPop(!st.pop);
    if ('invite' in d) { e.stopPropagation(); window.scrollTo({ top: 0, behavior: 'smooth' }); return setPop(true); }
    if ('invX' in d) { ss.set('wows-inv-x', true); return renderMain(); }
    if (d.reg) { st.reg = d.reg; ss.set('wows-reg', st.reg); return renderAcct(); }
    if ('login' in d) { if (st.acct?.reg in REG) st.reg = st.acct.reg; return login(); }
    if ('unlink' in d) { st.acct = null; setOwn('all'); st.pop = false; ss.del('wows-acct'); acctChanged(); return slot.querySelector('[data-pop]')?.focus(); }
  });
  const fill = (t) => t.style.setProperty('--p', `${((t.value - t.min) / (t.max - t.min)) * 100}%`);
  document.addEventListener('input', (e) => {
    const t = e.target, d = t.dataset;
    if (!app.contains(t)) return;
    let txt, qi;
    if (d.v !== undefined) { qi = +d.v; st.v[qi] = +t.value; txt = tickLbl(qi, st.v[qi]); paintSeg(qi); }
    else if (d.w !== undefined) { qi = +d.w; st.w[qi] = +t.value; txt = wLbl(st.w[qi]); }
    else if ('exact' in d) {
      qi = QI.tier; st.exact = +t.value; st.v[qi] = st.exact <= 5 ? 0 : st.exact <= 8 ? 1 : 2; txt = ROMAN[st.exact];
      t.closest('.fs').querySelectorAll('.seg .on').forEach((b) => { b.classList.remove('on'); b.setAttribute('aria-pressed', 'false'); });
      const tol = t.closest('.fs').querySelector('.tol'); if (tol) tol.hidden = false;
    } else return;
    if (st.step >= N) mark(QS[qi].s);
    t.classList.remove('unset'); t.setAttribute('aria-valuetext', txt); fill(t);
    const out = t.previousElementSibling?.querySelector('output');
    if (out) out.textContent = txt;
    if (st.step < N) paintQuiz(); else schedule();
  });
  document.addEventListener('change', (e) => {
    const t = e.target;
    if (!app.contains(t) || st.step < N) return;
    if (t.matches('input[type=range]')) renderRes(); // slider released: refresh markers, clear button and diff line
  });
  document.addEventListener('toggle', (e) => {
    if (e.target.matches?.('details.nat')) st.natOpen = e.target.open;
    if (e.target.matches?.('details.ship-bars')) st.bars = e.target.open;
  }, true);
  document.addEventListener('submit', (e) => {
    if (!e.target.matches('[data-nick]')) return;
    e.preventDefault();
    const nick = e.target.nick.value.trim();
    if (/^[\w-]{3,24}$/.test(nick)) byNick(nick); else { st.err = T.notFound; renderAcct(); }
  });
  document.addEventListener('keydown', (e) => {
    // Fine sliders: Page Up / Down jump half an answer (arrows move 0.1).
    if ((e.key === 'PageUp' || e.key === 'PageDown') && e.target.matches?.('.rng[data-v], .rng[data-w]')) {
      e.preventDefault();
      const t = e.target;
      t.value = Math.max(0, Math.min(2, +t.value + (e.key === 'PageUp' ? 0.5 : -0.5)));
      t.dispatchEvent(new Event('input', { bubbles: true })); t.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }
    if (e.key === 'Escape') {
      if (st.pop) { setPop(false, false); slot.querySelector('[data-pop]')?.focus(); return; }
      if (st.sheet) return setSheet(false);
    }
    // Bottom sheet is modal on small screens: keep Tab inside it.
    if (e.key === 'Tab' && st.sheet && isSheet()) {
      const f = [...$('#wtune').querySelectorAll('button:not([disabled]), input, summary, [tabindex="0"]')].filter((x) => x.offsetParent !== null);
      if (f.length && (e.shiftKey ? document.activeElement === f[0] : document.activeElement === f[f.length - 1])) { e.preventDefault(); f[e.shiftKey ? f.length - 1 : 0].focus(); }
      else if (f.length && !$('#wtune').contains(document.activeElement)) { e.preventDefault(); f[0].focus(); }
      return;
    }
    if (e.target.matches('input, select, textarea') || e.target.closest?.('#wfa, .wtune') || e.altKey || e.ctrlKey || e.metaKey) return;
    if (st.step >= 0 && st.step < N) {
      if (/^[1-3]$/.test(e.key)) { e.preventDefault(); answer(+e.key - 1); }
      else if (e.key === 'ArrowLeft') go(st.step - 1);
      else if (e.key === 'ArrowRight' && (st.v[st.step] !== undefined || st.step === N - 1)) go(st.step + 1);
    } else if (st.step >= N && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
      e.preventDefault();
      const pk = e.target.closest?.('.pk'), dir = e.key === 'ArrowRight' ? 1 : -1;
      if (!pk) return cycle(dir);
      const L = st.res?.list || [], n = Math.min(3, L.length), i = (+pk.dataset.i + dir + n) % n; // tablist: move within the top 3
      focusShip(L[i].s.id, i); $(`[data-f="pk${L[i].s.id}"]`)?.focus({ preventScroll: true });
    }
  });
  // A pasted share link in the same tab opens its result.
  window.addEventListener('hashchange', () => {
    if (!decode(location.hash.slice(1))) return;
    st.step = N; enterResults(); render(false);
  });
  matchMedia('(max-width: 959px)').addEventListener?.('change', () => { if (st.sheet && !isSheet()) setSheet(false); else sheetAttrs(); });

  renderAcct();
  if (!handleReturn()) {
    if (decode(location.hash.slice(1))) { st.step = N; enterResults(); }
    render(false);
  }
})();
