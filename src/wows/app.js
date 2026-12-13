// WoWS ship finder: seven questions (each with an optional fine slider) -> profile -> weighted match against ship traits.
// Result: focus card + ranked list, next to a live tuning sidebar (a bottom sheet on small screens).
// Optional account link via the public Wargaming API (OpenID sign-in or player name), shown as a chip in the page header.
// No secrets here: the application_id of a Wargaming client app is public by design.
(() => {
  const D = JSON.parse(document.getElementById('wows-data').textContent);
  const T = D.t, APP = D.appId || '';
  const AX = ['r', 'k', 's', 'a', 'd', 'u', 'e', 'pc', 'o', 'm'];
  const AXB = ['r', 'k', 's', 'a', 'd', 'u', 'e', 'pc']; // axes drawn as bars
  // Compact rows from the build: [id, name, nation, tier, class, premium, traits (10 digits, axis x2), curated highlight?].
  // Rows without a highlight are derived from game stats (cu = 0); curated ones carry hand-written text.
  const SHIPS = D.ships.map(([id, n, nat, t, c, p, trt, h]) => {
    const s = { id, n, nat, t, c, p, cu: h ? 1 : 0, h: h || '' };
    AX.forEach((a, i) => { s[a] = +trt[i] / 2; });
    return s;
  });
  const BY_ID = new Map(SHIPS.map((s) => [s.id, s]));
  const VAR = D.variants || {}; // skin / collab copies (AL, B, Golden, ...) -> base ship id
  const baseId = (id) => VAR[id] || id;
  const MAXT = 11; // tier XI = superships
  const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'];
  const TIERS = [[1, 5], [6, 8], [9, MAXT]];
  const REG = { eu: ['eu', 'EU'], com: ['com', 'NA'], asia: ['asia', 'Asia'] };
  const HUE = { DD: 190, CA: 260, BB: 220, CV: 30, SS: 160 };
  const NATS = Object.keys(T.nat).filter((n) => SHIPS.some((s) => s.nat === n));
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
    nat: new Set(), cls: new Set(), prem: true, own: 'all', natOpen: false,
    fine: ss.get('wows-fine') === true, bars: matchMedia('(min-width: 960px)').matches, base: null, res: null, prev: null, focus: null, pin: false, shown: null, more: false, sheet: false,
    acct: ss.get('wows-acct'), pop: false, busy: false, err: '', reg: ss.get('wows-reg') || 'eu',
  };
  const ans = (id) => num(st.v[QI[id]]);
  const app = $('#wf'), slot = $('#wfa');
  const live = document.createElement('p');
  live.className = 'sr-only'; live.setAttribute('aria-live', 'polite'); document.body.append(live);
  const say = (m) => { live.textContent = ''; setTimeout(() => { live.textContent = m; }, 60); };

  // ---------- ownership (owning a variant like "AL Bismarck" counts as owning the base ship) ----------
  let ownKey = null, ownSet = new Set(), ownTop = new Map();
  function ownSync() {
    const ids = st.acct?.ids || null;
    if (ownKey === ids) return;
    ownKey = ids; ownSet = new Set((ids || []).map(baseId).filter((id) => BY_ID.has(id))); ownTop = new Map();
    for (const id of ownSet) { const s = BY_ID.get(id), k = s.nat + s.c; if (!s.p) ownTop.set(k, Math.max(ownTop.get(k) || 0, s.t)); } // tech-tree progress only
  }
  const owned = (s) => { if (!st.acct) return false; ownSync(); return ownSet.has(s.id); };
  const ownCount = () => { ownSync(); return ownSet.size; };
  const garage = () => st.acct?.src === 'garage';
  const haveLbl = () => (garage() ? T.have : T.played);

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
      && (st.prem || !s.p) && !(noSub && s.c === 'SS')
      && (own === 'all' || !st.acct || (own === 'have') === owned(s)));
  }
  function score(s, P) {
    let n = 0, d = 0;
    for (const ax of AX) if (P.w[ax]) { n += P.w[ax] * (1 - Math.abs(s[ax] - P.t[ax]) / 2); d += P.w[ax]; }
    let v = d ? n / d : 0.5;
    const ex = ans('exp');
    if (ex !== null && ex < 1 && s.p) v -= 0.06 * (1 - ex); // newcomers: prefer researchable lines
    if (st.exact) v -= 0.03 * Math.abs(s.t - st.exact);       // exact tier wins ties
    if (s.cu) v += 0.015;                                     // hand-checked profile wins ties over a derived one
    return Math.max(0, Math.min(1, v));
  }
  // Top 3 with a small penalty per repeated class or nation (real alternatives), then places 4-10 by score.
  function recommend() {
    const P = profile();
    let pad = 0, pool = candidates(0);
    while (pool.length < 3 && pad < 2) pool = candidates(++pad);
    const scored = pool.map((s) => ({ s, v: score(s, P) })).sort((a, b) => b.v - a.v);
    const picks = [];
    while (picks.length < 3 && scored.length) {
      let bi = 0, bv = -1;
      scored.forEach((x, i) => {
        const adj = x.v - picks.reduce((m, p) => m + (p.s.c === x.s.c ? 0.03 : 0) + (p.s.nat === x.s.nat ? 0.02 : 0) + (p.s.c === x.s.c && p.s.nat === x.s.nat ? 0.04 : 0), 0);
        if (adj > bv) { bv = adj; bi = i; }
      });
      picks.push(scored.splice(bi, 1)[0]);
    }
    if (picks.length === 3 && picks[2].v > picks[1].v) picks.push(picks.splice(1, 1)[0]);
    return { list: picks.concat(scored.slice(0, 10 - picks.length)), P, pad, widened: pad > 0 };
  }
  const pct = (v) => Math.round(100 * Math.pow(v, 0.6));
  const lvl = (v) => (v < 0.75 ? 0 : v < 1.5 ? 1 : 2);
  function reasons(s, P) {
    const out = [];
    for (const ax of AX) {
      if (!P.w[ax] || P.w[ax] < 1) continue;
      const m = 1 - Math.abs(s[ax] - P.t[ax]) / 2, key = ax + lvl(s[ax]);
      if (m >= 0.75 && T.w[key]) out.push({ k: P.w[ax] * m, txt: T.w[key] });
    }
    return out.sort((a, b) => b.k - a.k).slice(0, 3).map((x) => x.txt);
  }
  // Account-aware line: owned -> ready to play; researchable and the line is partly owned -> how far you are.
  function ownNote(s) {
    if (!st.acct) return null;
    if (owned(s)) return { c: 'own', txt: garage() ? T.haveWhy : T.playedWhy };
    if (s.p) return null;
    ownSync();
    const top = ownTop.get(s.nat + s.c) || 0;
    return top && top < s.t ? { c: 'line', txt: tr(garage() ? T.lineHint : T.lineHintP, { cls: T.clsP[s.c], nat: T.nat[s.nat], t: ROMAN[top] }) } : null;
  }
  // Curated ships have a hand-written line; derived ones get a generic one from their strongest axes.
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
  const snap = () => ({ v: st.v.slice(), w: st.w.slice(), exact: st.exact });
  function qChanged(i) {
    const b = st.base;
    if (!b) return false;
    const a = num(st.v[i]), c = num(b.v[i]);
    return (a === null) !== (c === null) || (a !== null && Math.abs(a - c) > 0.001) || Math.abs(st.w[i] - b.w[i]) > 0.001
      || (KIND[QS[i].id] === 'tier' && st.exact !== b.exact);
  }
  const changes = () => QS.reduce((n, q, i) => n + (qChanged(i) ? 1 : 0), 0) + (st.nat.size ? 1 : 0) + (st.cls.size ? 1 : 0) + (st.prem ? 0 : 1);
  function enterResults() { Object.assign(st, { base: snap(), prev: null, focus: null, pin: false, shown: null, more: false }); }

  // ---------- controls ----------
  const tickLbl = (i, v) => {
    const t = QS[i].t;
    if (v === null) return T.any;
    const r = Math.round(v);
    return Math.abs(v - r) < 0.13 ? t[r] : tr(T.between, { a: t[Math.floor(v)], b: t[Math.ceil(v)] });
  };
  const wLbl = (w) => T.wt[w < 0.6 ? 0 : w < 1.45 ? 1 : 2];
  // State of a quick answer: 'on' = exactly this, 'near' = a fine value closest to it.
  function optState(i, o) {
    const v = num(st.v[i]), k = KIND[QS[i].id];
    if (v === null) return '';
    if (k === 'tier') return Math.round(v) !== o ? '' : st.exact ? 'near' : 'on';
    if (Math.abs(v - o) < 0.001) return 'on';
    return k === 'ord' && Math.round(v) === o ? 'near' : '';
  }
  // One question's fine control. side = in the tuning sidebar (also shows the answer itself).
  function ctl(i, side) {
    const q = QS[i], k = KIND[q.id], v = num(st.v[i]), cls = `fs${side && qChanged(i) ? ' chg' : ''}`;
    const title = side ? q.s : T.fineTitle;
    if (k === 'ord') {
      const lb = tickLbl(i, v);
      return `<div class="${cls}" data-k="q${i}"><div class="fs-h"><span>${esc(title)}</span><output>${esc(lb)}</output></div>
        <input type="range" min="0" max="2" step="0.05" value="${v ?? 1}" data-v="${i}" data-f="v${i}" aria-label="${esc(q.s)}" aria-valuetext="${esc(lb)}"${v === null ? ' class="unset"' : ''}>
        <div class="ticks" aria-hidden="true">${q.t.map((x) => `<span>${esc(x)}</span>`).join('')}</div></div>`;
    }
    if (k === 'tier') {
      const a = v === null ? null : Math.round(v);
      const ex = st.exact ? ROMAN[st.exact] : T.any;
      return `<div class="${cls}" data-k="q${i}">${side ? `<div class="fs-h"><span>${esc(q.s)}</span></div>
        <div class="seg" role="group" aria-label="${esc(q.s)}">${[0, 1, 2, null].map((o) => { const on = !st.exact && a === o; return `<button data-tier="${o ?? 'x'}" data-f="t${o ?? 'x'}" aria-pressed="${on}"${on ? ' class="on"' : ''}>${esc(o === null ? T.tierAny : q.t[o])}</button>`; }).join('')}</div>` : ''}
        <div class="fs-h sub"><span>${esc(T.tierExact)}</span><span><output>${esc(ex)}</output>${st.exact ? ` <button class="lnk xs" data-tier-clear data-f="tc">${esc(T.tierClear)}</button>` : ''}</span></div>
        <input type="range" min="1" max="${MAXT}" step="1" value="${st.exact || 6}" data-exact data-f="ex" aria-label="${esc(T.tierExact)}" aria-valuetext="${esc(ex)}"${st.exact ? '' : ' class="unset"'}>
        <div class="ticks" aria-hidden="true"><span>I</span><span>VI</span><span>XI</span></div>
        ${side ? '' : `<small class="hint sm">${esc(T.tierTol)}</small>`}</div>`;
    }
    const a = v === null ? null : Math.round(v), wv = st.w[i];
    return `<div class="${cls}" data-k="q${i}">${side ? `<div class="fs-h"><span>${esc(q.s)}</span></div>
      <div class="seg" role="group" aria-label="${esc(q.s)}">${[0, 1, 2].map((o) => `<button data-cat="${i}" data-o="${o}" data-f="c${i}-${o}" aria-pressed="${a === o}"${a === o ? ' class="on"' : ''}>${esc(q.t[o])}</button>`).join('')}</div>` : ''}
      ${a === null ? (side ? '' : `<p class="hint sm">${esc(T.pickFirst)}</p>`) : !Object.keys(ANCH[q.id][a]).length ? '' : `<div class="fs-h sub"><span>${esc(T.weight)}</span><output>${esc(wLbl(wv))}</output></div>
      <input type="range" min="0" max="2" step="0.1" value="${wv}" data-w="${i}" data-f="w${i}" aria-label="${esc(q.s + ': ' + T.weight)}" aria-valuetext="${esc(wLbl(wv))}">
      <div class="ticks" aria-hidden="true">${T.wt.map((x) => `<span>${esc(x)}</span>`).join('')}</div>`}</div>`;
  }
  const chip = (kind, val, label) => { const on = st[kind].has(val); return `<button class="chip${on ? ' on' : ''}" data-chip="${kind}" data-val="${esc(val)}" data-f="${kind}-${esc(val)}" aria-pressed="${on}">${esc(label)}</button>`; };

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
        ${st.fine ? `<div class="wfine-b">${ctl(i, false)}<small class="hint sm">${esc(T.fineHint)}</small></div>` : ''}</div>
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
    return `<article class="ship${anim}" style="--h:${HUE[s.c]}" aria-labelledby="ship-n">
      <header class="ship-h"><span class="rank${i ? '' : ' best'}">${esc(i ? tr(T.rank, { i: i + 1 }) : T.best)}</span><span class="pct">${esc(tr(T.match, { p: pct(x.v) }))}</span></header>
      <h2 id="ship-n" class="ship-n"><span class="tier">${ROMAN[s.t]}</span>${esc(s.n)}</h2>
      <p class="tags"><span>${esc(T.nat[s.nat] || s.nat)}</span><span>${esc(T.cls[s.c])}</span><span class="${s.p ? 'prem' : 'tree'}">${esc(s.p ? T.premium : T.research)}</span>${s.cu ? '' : `<span class="auto" tabindex="0" data-tip="${esc(T.autoTip)}">${esc(T.auto)}</span>`}${has ? `<span class="have">✓ ${esc(haveLbl())}</span>` : ''}</p>
      <p class="hl">${esc(highlight(s))}</p>
      <div class="ship-cols">
        <div class="ship-why">${on ? `<p class="own-n ${on.c}">${esc(on.txt)}</p>` : ''}
          ${why.length ? `<h3>${esc(T.why)}</h3><ul class="why">${why.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
          ${dif.length ? `<h3>${esc(tr(T.vs, { b: ref.n }))}</h3><p class="dif">${esc(dif.join(' · '))}</p>` : ''}
          ${has ? '' : `<p class="get">${esc(s.p ? T.getPrem : tr(T.getTree, { nation: T.nat[s.nat], cls: T.cls[s.c] }))}</p>`}</div>
        <details class="ship-bars"${st.bars ? ' open' : ''}><summary data-f="bars"><h3>${esc(ref ? T.compare : T.profile)}</h3></summary>${bars(s, ref, P)}</details>
      </div>
    </article>`;
  }
  function rankList(list, show, fi, prev) {
    const rows = show.map((x, i) => {
      const s = x.s, d = prev ? (prev.has(s.id) ? prev.get(s.id) - i : 'n') : 0;
      const dl = d === 'n' ? `<span class="rr-d nw">${esc(T.isNew)}</span>`
        : d > 0 ? `<span class="rr-d up"><span aria-hidden="true">▲${d}</span><span class="sr-only">${esc(tr(T.up, { n: d }))}</span></span>`
          : d < 0 ? `<span class="rr-d dn"><span aria-hidden="true">▼${-d}</span><span class="sr-only">${esc(tr(T.down, { n: -d }))}</span></span>` : '';
      return `<li><button class="rr${i === fi ? ' on' : ''}${d ? ' flash' : ''}" data-focus="${s.id}" data-i="${i}" data-f="rr${s.id}" aria-pressed="${i === fi}">
        <span class="rr-i">${i + 1}</span><span class="rr-t">${ROMAN[s.t]}</span>
        <span class="rr-n"><b>${esc(s.n)}</b><small>${esc(T.cls[s.c])} · ${esc(T.nat[s.nat] || s.nat)}${s.p ? ` · ${esc(T.premShort)}` : ''}</small></span>
        ${owned(s) ? `<span class="rr-o"><span aria-hidden="true">✓</span><span class="sr-only">${esc(haveLbl())}</span></span>` : ''}${dl}
        <span class="rr-p"><span>${esc(tr(T.pct, { p: pct(x.v) }))}</span><i style="--p:${pct(x.v)}%"></i></span></button></li>`;
    }).join('');
    return `<div class="rl-w"><div class="rl-h"><h3>${esc(T.list)}</h3><small>${esc(T.listHint)}</small></div><ol class="rl">${rows}</ol>
      ${list.length > 3 ? `<button class="lnk rl-more" data-more data-f="more" aria-expanded="${show.length > 3}">${esc(show.length > 3 ? T.less : tr(T.more, { n: list.length }))}</button>` : ''}</div>`;
  }
  function viewOwn(R) {
    if (st.acct) {
      const lbl = { all: T.ownAll, have: garage() ? T.ownHave : T.ownPlayed, new: T.ownNew };
      return `<div class="wown"><span class="wown-l">${esc(T.ownLbl)}</span><div class="seg" role="group" aria-label="${esc(T.ownLbl)}">${['all', 'have', 'new'].map((o) => `<button data-own="${o}" data-f="own-${o}" aria-pressed="${st.own === o}"${st.own === o ? ' class="on"' : ''}>${esc(lbl[o])} <small>${candidates(R.pad, o).length}</small></button>`).join('')}</div></div>`;
    }
    if (APP && !ss.get('wows-inv-x')) return `<div class="winv"><span>${esc(T.invite)}</span><button class="btn sec" data-invite>${ICON_USER}${esc(T.inviteBtn)}</button><button class="wx" data-inv-x aria-label="${esc(T.close)}">×</button></div>`;
    return '';
  }
  function viewMain() {
    const R = recommend(); st.res = R;
    const { list, P } = R, prev = st.prev;
    st.prev = new Map(list.map((x, i) => [x.s.id, i]));
    if (st.pin && !list.some((x) => x.s.id === st.focus)) st.pin = false;
    if (!st.pin) st.focus = list[0]?.s.id ?? null; // following first place unless an alternative was picked
    const fi = Math.max(0, list.findIndex((x) => x.s.id === st.focus));
    const topNew = !!(prev && list[0] && prev.get(list[0].s.id) !== 0);
    if (topNew) say(tr(T.newTop, { n: list[0].s.n }));
    const anim = st.shown !== st.focus ? ' enter' : topNew ? ' bump' : '';
    st.shown = st.focus;
    const ex = ans('exp'), show = st.more || fi >= 3 ? list : list.slice(0, 3);
    return `${viewOwn(R)}
      ${R.widened ? `<p class="note sm">${esc(T.widened)}</p>` : ''}
      ${list.length ? shipCard(list[fi], fi, list[0], P, anim) + rankList(list, show, fi, prev)
        : `<div class="note">${esc(T.noRes)} <button class="lnk" data-reset-filters>${esc(T.resetFilters)}</button></div>`}
      ${ex !== null && ex < 0.5 ? `<p class="note tip sm">${esc(T.newbieTip)}</p>` : ''}`;
  }
  const topLine = (x) => (x ? `${esc(T.nowTop)} <b>${esc(x.s.n)}</b> <span>${ROMAN[x.s.t]} · ${esc(tr(T.pct, { p: pct(x.v) }))}</span>` : '');
  function viewTune() {
    const n = changes();
    const natOut = st.nat.size ? (st.nat.size <= 2 ? [...st.nat].map((x) => T.nat[x]).join(', ') : tr(T.nationsN, { n: st.nat.size })) : T.nationsAll;
    return `<div class="wt-h"><h2 id="wt-h" tabindex="-1">${ICON_TUNE}${esc(T.tune)}</h2>
        <button class="lnk xs" data-reset data-f="reset"${n ? '' : ' disabled'}>${esc(T.reset)}</button>
        <button class="wt-x" data-sheet-close aria-label="${esc(T.close)}">×</button></div>
      <p class="wt-top" id="wttop">${topLine(st.res?.list[0])}</p>
      <h3 class="wt-s">${esc(T.tuneProfile)}</h3>
      ${QS.map((q, i) => ctl(i, true)).join('')}
      <h3 class="wt-s">${esc(T.tuneFilter)}</h3>
      <div class="fs${st.cls.size ? ' chg' : ''}" data-k="cls"><div class="fs-h"><span>${esc(T.classes)}</span></div><div class="chips">${Object.keys(T.cls).map((c) => chip('cls', c, T.cls[c])).join('')}</div></div>
      <details class="fs nat${st.nat.size ? ' chg' : ''}" data-k="nat"${st.natOpen ? ' open' : ''}><summary class="fs-h"><span>${esc(T.nations)}</span><output>${esc(natOut)}</output></summary><div class="chips">${NATS.map((x) => chip('nat', x, T.nat[x])).join('')}</div></details>
      <label class="fs chk${st.prem ? '' : ' chg'}" data-k="prem"><input type="checkbox" data-prem data-f="prem"${st.prem ? ' checked' : ''}><span>${esc(T.inclPrem)}</span></label>
      <p class="keys">${esc(T.keysRes)}</p>`;
  }
  function viewResults() {
    const main = viewMain(), n = changes();
    return `<section class="wres">
      <div class="wres-head"><div><p class="kicker">${esc(T.kicker)}</p><h1 tabindex="-1">${esc(T.resTitle)}</h1></div>
        <div class="wres-acts"><button class="btn ghost" data-share data-f="share">${esc(T.share)}</button><button class="btn ghost" data-restart>↺ ${esc(T.restart)}</button></div></div>
      <div class="wres-grid"><div class="wres-main" id="wrm">${main}</div>
        <aside class="wtune${st.sheet ? ' open' : ''}" id="wtune" aria-labelledby="wt-h">${viewTune()}</aside></div>
      <button class="wsheet-tg" data-sheet aria-expanded="${st.sheet}" aria-controls="wtune">${ICON_TUNE}<span>${esc(T.tune)}</span><em id="wtcount"${n ? '' : ' hidden'}>${esc(tr(T.changed, { n }))}</em></button>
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
        <p class="hint sm">${esc(T.linkedTip)}</p>${msg}<button class="btn ghost" data-unlink data-f="unlink">${esc(T.unlink)}</button>`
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
    if (st.step >= N) syncHash();
    if (focus) app.querySelector('h1,h2')?.focus({ preventScroll: true });
  }
  function renderRes() {
    if (st.step < N) return;
    cancelAnimationFrame(raf); raf = 0;
    keepFocus(() => {
      const side = $('#wtune'), sc = side.scrollTop;
      $('#wrm').innerHTML = viewMain();
      side.innerHTML = viewTune(); side.scrollTop = sc;
    });
    paintCount(); syncHash();
  }
  function renderMain() {
    keepFocus(() => { $('#wrm').innerHTML = viewMain(); });
    const side = $('#wtune');
    side.querySelectorAll('.fs[data-k^="q"]').forEach((el) => el.classList.toggle('chg', qChanged(+el.dataset.k.slice(1))));
    side.querySelector('[data-reset]').disabled = !changes();
    $('#wttop').innerHTML = topLine(st.res?.list[0]);
    paintCount(); syncHash();
  }
  function paintCount() {
    const n = changes(), el = $('#wtcount');
    if (el) { el.hidden = !n; el.textContent = tr(T.changed, { n }); }
  }
  let raf = 0;
  const schedule = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; renderMain(); }); };
  function paintQuiz() {
    const i = st.step;
    app.querySelectorAll('.opt').forEach((b) => { const s = optState(i, +b.dataset.a); b.classList.toggle('on', s === 'on'); b.classList.toggle('near', s === 'near'); b.setAttribute('aria-checked', s === 'on'); });
    const nx = $('[data-next]', app); if (nx) nx.disabled = false;
  }
  function setSheet(open) {
    st.sheet = open;
    $('#wtune')?.classList.toggle('open', open);
    $('[data-sheet]')?.setAttribute('aria-expanded', open);
    document.body.classList.toggle('wf-sheet', open);
    if (open) $('#wt-h')?.focus({ preventScroll: true }); else $('[data-sheet]')?.focus({ preventScroll: true });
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
  function acctChanged() { renderAcct(); if (st.step >= N) renderRes(); else if (st.step < 0) render(false); }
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
    location.href = `https://api.worldoftanks.${REG[st.reg][0]}/wot/auth/login/?${new URLSearchParams({ application_id: APP, redirect_uri: back, display: 'page' })}`;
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
    if (st.step >= N && was < N) enterResults();
    render(); window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  function answer(o) {
    const i = st.step;
    st.v[i] = o;
    if (KIND[QS[i].id] === 'tier') st.exact = null;
    if (st.fine) return keepFocus(() => render(false)); // fine sliders open: stay and adjust, "Next" moves on
    go(i + 1);
  }
  function restart() {
    Object.assign(st, { v: Array(N).fill(undefined), w: Array(N).fill(1), exact: null, nat: new Set(), cls: new Set(), prem: true, own: 'all', sheet: false });
    history.replaceState(null, '', location.pathname);
    go(-1);
  }
  function cycle(dir) {
    const L = st.res?.list || [];
    if (L.length < 2) return;
    const fi = Math.max(0, L.findIndex((x) => x.s.id === st.focus)), i = (fi + dir + L.length) % L.length;
    st.focus = L[i].s.id; st.pin = i > 0;
    if (i >= 3) st.more = true;
    renderMain();
    $(`[data-f="rr${st.focus}"]`)?.focus({ preventScroll: true });
  }
  function share(b) {
    syncHash();
    const done = (txt) => { b.textContent = txt; setTimeout(() => { b.textContent = T.share; }, 1800); };
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(location.href).then(() => done(T.copied), () => done(T.copyFail));
    else done(T.copyFail);
  }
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
      st.focus = +d.focus; st.pin = +d.i > 0; renderMain();
      const card = $('.ship', app); // small screens: the card sits above the list, bring it back into view
      if (card && card.getBoundingClientRect().top < 70) card.scrollIntoView({ block: 'start', behavior: 'smooth' });
      return;
    }
    if ('more' in d) { st.more = !(st.more || $('.rl', app)?.children.length > 3); if (!st.more) st.pin = st.pin && st.res.list.slice(0, 3).some((x) => x.s.id === st.focus); return renderMain(); }
    if (d.tier !== undefined) { st.exact = null; st.v[QI.tier] = d.tier === 'x' ? null : +d.tier; return renderRes(); }
    if ('tierClear' in d) { st.exact = null; if (st.step < N) return keepFocus(() => render(false)); return renderRes(); }
    if (d.cat !== undefined) { const i = +d.cat, o = +d.o; st.v[i] = num(st.v[i]) === o ? null : o; return renderRes(); }
    if (d.chip) { const set = st[d.chip], v = d.val; set.has(v) ? set.delete(v) : set.add(v); return renderRes(); }
    if (d.own) { st.own = d.own; return renderRes(); }
    if ('reset' in d) { Object.assign(st, { v: st.base.v.slice(), w: st.base.w.slice(), exact: st.base.exact, nat: new Set(), cls: new Set(), prem: true, pin: false }); return renderRes(); }
    if ('resetFilters' in d) { Object.assign(st, { nat: new Set(), cls: new Set(), prem: true, own: 'all' }); return renderRes(); }
    if ('sheet' in d) return setSheet(!st.sheet);
    if ('sheetClose' in d) return setSheet(false);
    if ('pop' in d) return setPop(!st.pop);
    if ('invite' in d) { e.stopPropagation(); window.scrollTo({ top: 0, behavior: 'smooth' }); return setPop(true); }
    if ('invX' in d) { ss.set('wows-inv-x', true); return renderMain(); }
    if (d.reg) { st.reg = d.reg; ss.set('wows-reg', st.reg); return renderAcct(); }
    if ('login' in d) return login();
    if ('unlink' in d) { st.acct = null; st.own = 'all'; st.pop = false; ss.del('wows-acct'); acctChanged(); return slot.querySelector('[data-pop]')?.focus(); }
  });
  document.addEventListener('input', (e) => {
    const t = e.target, d = t.dataset;
    if (!app.contains(t)) return;
    let txt;
    if (d.v !== undefined) { const i = +d.v; st.v[i] = +t.value; txt = tickLbl(i, st.v[i]); }
    else if (d.w !== undefined) { const i = +d.w; st.w[i] = +t.value; txt = wLbl(st.w[i]); }
    else if ('exact' in d) {
      st.exact = +t.value; st.v[QI.tier] = st.exact <= 5 ? 0 : st.exact <= 8 ? 1 : 2; txt = ROMAN[st.exact];
      t.closest('.fs').querySelectorAll('.seg .on').forEach((b) => { b.classList.remove('on'); b.setAttribute('aria-pressed', 'false'); });
    } else return;
    t.classList.remove('unset'); t.setAttribute('aria-valuetext', txt);
    const out = t.previousElementSibling?.querySelector('output');
    if (out) out.textContent = txt;
    if (st.step < N) paintQuiz(); else schedule();
  });
  document.addEventListener('change', (e) => {
    const t = e.target;
    if (!app.contains(t) || st.step < N) return;
    if (t.matches('[data-prem]')) st.prem = t.checked;
    if (t.matches('[data-prem], input[type=range]')) renderRes(); // slider released: refresh markers and the clear button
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
    if (e.key === 'Escape') {
      if (st.pop) { setPop(false, false); slot.querySelector('[data-pop]')?.focus(); return; }
      if (st.sheet) return setSheet(false);
    }
    if (e.target.matches('input, select, textarea') || e.target.closest?.('#wfa, .wtune') || e.altKey || e.ctrlKey || e.metaKey) return;
    if (st.step >= 0 && st.step < N) {
      if (/^[1-3]$/.test(e.key)) { e.preventDefault(); answer(+e.key - 1); }
      else if (e.key === 'ArrowLeft') go(st.step - 1);
      else if (e.key === 'ArrowRight' && (st.v[st.step] !== undefined || st.step === N - 1)) go(st.step + 1);
    } else if (st.step >= N && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) { e.preventDefault(); cycle(e.key === 'ArrowRight' ? 1 : -1); }
  });

  renderAcct();
  if (!handleReturn()) {
    if (decode(location.hash.slice(1))) { st.step = N; enterResults(); }
    render(false);
  }
})();
