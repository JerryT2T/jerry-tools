// WoWS ship finder: seven questions -> profile -> weighted match against curated ship traits.
// Optional account link via the public Wargaming API (OpenID sign-in or player name).
// No secrets here: the application_id of a Wargaming client app is public by design.
(() => {
  const D = JSON.parse(document.getElementById('wows-data').textContent);
  const T = D.t, APP = D.appId || '';
  const AX = ['r', 'k', 's', 'a', 'd', 'u', 'e', 'pc', 'o', 'm'];
  // Compact rows from the build: [id, name, nation, tier, class, premium, traits (10 digits, axis x2), curated highlight?].
  // Rows without a highlight are derived from game stats (cu = 0); curated ones carry hand-written text.
  const SHIPS = D.ships.map(([id, n, nat, t, c, p, tr, h]) => {
    const s = { id, n, nat, t, c, p, cu: h ? 1 : 0, h: h || '' };
    AX.forEach((a, i) => { s[a] = +tr[i] / 2; });
    return s;
  });
  const BY_ID = new Map(SHIPS.map((s) => [s.id, s]));
  const VAR = D.variants || {}; // skin / collab copies (AL, B, Golden, ...) -> base ship id
  const baseId = (id) => VAR[id] || id;
  const MAXT = 11; // tier XI = superships
  const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'];
  const TIERS = [[1, 5], [6, 8], [9, MAXT]];
  const REG = { eu: ['eu', 'EU'], com: ['com', 'NA'], asia: ['asia', 'Asia'] };
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const tr = (s, v = {}) => s.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? '');
  const ss = { get(k) { try { return JSON.parse(sessionStorage.getItem(k)); } catch { return null; } }, set(k, v) { try { sessionStorage.setItem(k, JSON.stringify(v)); } catch {} }, del(k) { try { sessionStorage.removeItem(k); } catch {} } };

  const N = T.q.length;
  const st = {
    step: -1, ans: Array(N).fill(undefined), exact: null,
    nat: new Set(), cls: new Set(), prem: true, own: 'all',
    acct: ss.get('wows-acct'), busy: false, err: '', reg: ss.get('wows-reg') || 'eu',
  };
  const app = $('#wf');

  // ---------- profile + scoring ----------
  function profile() {
    const t = {}, w = {};
    const set = (ax, target, weight) => { t[ax] = target; w[ax] = (w[ax] || 0) + weight; };
    const [exp, goal, , range, hit, fun, pace] = st.ans;
    if (exp === 0) set('e', 2, 3); else if (exp === 1) set('e', 1.5, 1); else if (exp === 2) { set('e', 0.5, 1); set('m', 2, 0.5); }
    if (goal === 1) set('o', 2, 3); else if (goal === 2) set('m', 2, 2.5);
    if (range === 0) set('r', 0, 2); else if (range === 1) set('r', 1, 1); else if (range === 2) set('r', 2, 2);
    if (hit === 0) { set('k', 2, 2); set('s', 0.5, 0.5); } else if (hit === 1) { set('k', 1, 1.5); set('s', 1, 1); } else if (hit === 2) { set('s', 2, 2); set('k', 0, 1); }
    if (fun === 0) set('a', 2, 2); else if (fun === 1) set('d', 2, 2); else if (fun === 2) set('u', 2, 2);
    if (pace === 0) set('pc', 0, 2); else if (pace === 1) set('pc', 1, 1); else if (pace === 2) set('pc', 2, 2);
    return { t, w };
  }
  function tierWindow(pad = 0) {
    if (st.exact) return [Math.max(1, st.exact - 1 - pad), Math.min(MAXT, st.exact + 1 + pad)];
    const a = st.ans[2];
    const [lo, hi] = a === undefined || a === null ? [1, MAXT] : TIERS[a];
    return [Math.max(1, lo - pad), Math.min(MAXT, hi + pad)];
  }
  // Owning a variant (e.g. "AL Bismarck") counts as owning the base ship.
  let ownSet = null, ownKey = null;
  const owned = (s) => {
    const ids = st.acct?.ids;
    if (!ids) return false;
    if (ownKey !== ids) { ownKey = ids; ownSet = new Set(ids.map(baseId)); }
    return ownSet.has(s.id);
  };
  const matched = (ids = []) => new Set(ids.map(baseId).filter((id) => BY_ID.has(id))).size;
  function candidates(pad) {
    const [lo, hi] = tierWindow(pad);
    return SHIPS.filter((s) => s.t >= lo && s.t <= hi
      && (!st.nat.size || st.nat.has(s.nat)) && (!st.cls.size || st.cls.has(s.c))
      && (st.prem || !s.p) && !(st.ans[1] === 1 && s.c === 'SS')
      && (st.own === 'all' || !st.acct || (st.own === 'have') === owned(s)));
  }
  function score(s, P) {
    let num = 0, den = 0;
    for (const ax of AX) if (P.w[ax]) { num += P.w[ax] * (1 - Math.abs(s[ax] - P.t[ax]) / 2); den += P.w[ax]; }
    let v = den ? num / den : 0.5;
    if (st.ans[0] === 0 && s.p) v -= 0.06;            // newcomers: prefer researchable lines
    if (st.exact) v -= 0.03 * Math.abs(s.t - st.exact); // exact tier wins ties
    if (s.cu) v += 0.015;                               // hand-checked profile wins ties over a derived one
    return Math.max(0, Math.min(1, v));
  }
  function recommend() {
    const P = profile();
    let pad = 0, list = candidates(0);
    while (list.length < 3 && pad < 2) list = candidates(++pad);
    const scored = list.map((s) => ({ s, v: score(s, P) })).sort((a, b) => b.v - a.v);
    const picks = [];
    while (picks.length < 3 && scored.length) {
      // Alternatives should be real alternatives: small penalty per repeated class or nation.
      let bi = 0, bv = -1;
      scored.forEach((x, i) => {
        const adj = x.v - picks.reduce((n, p) => n + (p.s.c === x.s.c ? 0.03 : 0) + (p.s.nat === x.s.nat ? 0.02 : 0) + (p.s.c === x.s.c && p.s.nat === x.s.nat ? 0.04 : 0), 0);
        if (adj > bv) { bv = adj; bi = i; }
      });
      picks.push(scored.splice(bi, 1)[0]);
    }
    if (picks.length === 3 && picks[2].v > picks[1].v) picks.push(picks.splice(1, 1)[0]); // alternatives by match
    return { picks, P, widened: pad > 0 };
  }
  const lvl = (v) => (v < 0.75 ? 0 : v < 1.5 ? 1 : 2);
  function reasons(s, P) {
    const out = [];
    for (const ax of AX) {
      if (!P.w[ax] || P.w[ax] < 1) continue;
      const m = 1 - Math.abs(s[ax] - P.t[ax]) / 2;
      const key = ax + lvl(s[ax]);
      if (m >= 0.75 && T.w[key]) out.push({ k: P.w[ax] * m, txt: T.w[key] });
    }
    return out.sort((a, b) => b.k - a.k).slice(0, 3).map((x) => x.txt);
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

  // ---------- views ----------
  const progress = () => `<div class="wprog" role="progressbar" aria-valuemin="0" aria-valuemax="${N}" aria-valuenow="${st.step + 1}"><i style="width:${((st.step + 1) / N) * 100}%"></i></div>`;
  function viewIntro() {
    return `<section class="wcard wintro">
      <p class="kicker">${esc(T.kicker)}</p><h1>${esc(T.h1)}</h1><p class="lead">${esc(T.lead)}</p>
      <div class="acts"><button class="btn pri big" data-go="0">${esc(T.start)} →</button></div>
    </section>${viewAccount()}`;
  }
  function viewQuestion() {
    const q = T.q[st.step], a = st.ans[st.step];
    const tierQ = q.id === 'tier';
    return `<section class="wcard wq">
      ${progress()}
      <p class="wstep">${esc(tr(T.step, { i: st.step + 1, n: N }))}</p>
      <h2>${esc(q.q)}</h2>${q.hint ? `<p class="hint">${esc(q.hint)}</p>` : ''}
      <div class="opts" role="radiogroup">${q.o.map(([l, d], i) => `<button class="opt${a === i && !(tierQ && st.exact) ? ' on' : ''}" role="radio" aria-checked="${a === i}" data-a="${i}"><b>${esc(l)}</b><span>${esc(d)}</span><em>${i + 1}</em></button>`).join('')}</div>
      ${tierQ ? `<details class="exact"${st.exact ? ' open' : ''}><summary>${esc(T.precise)}</summary>
        <label>${esc(T.tierExact)}: <output>${st.exact ? ROMAN[st.exact] : '–'}</output>
        <input type="range" min="1" max="${MAXT}" step="1" value="${st.exact || 6}" data-exact></label><small>${esc(T.tierTol)}</small></details>` : ''}
      <div class="wnav"><button class="btn ghost" data-go="${st.step - 1}">← ${esc(T.prev)}</button>
        <button class="lnk" data-skip>${esc(T.skip)}</button>
        ${st.step === N - 1 ? `<button class="btn pri" data-go="${N}">${esc(T.show)}</button>` : `<button class="btn sec" data-go="${st.step + 1}"${a === undefined && !(tierQ && st.exact) ? ' disabled' : ''}>${esc(T.next)} →</button>`}</div>
    </section>`;
  }
  function shipCard({ s, v }, i, best, P) {
    const why = reasons(s, P);
    const dif = i ? diffs(s, best.s, P) : [];
    const has = st.acct && owned(s);
    return `<article class="ship${i ? '' : ' top'}" style="--h:${{ DD: 190, CA: 260, BB: 220, CV: 30, SS: 160 }[s.c]}">
      <header><span class="rank">${i ? `${esc(T.alt)} ${i}` : esc(T.best)}</span><span class="pct">${esc(tr(T.match, { p: Math.round(100 * Math.pow(v, 0.6)) }))}</span></header>
      <h3><span class="tier">${ROMAN[s.t]}</span>${esc(s.n)}</h3>
      <p class="tags"><span>${esc(T.nat[s.nat] || s.nat)}</span><span>${esc(T.cls[s.c])}</span><span>${esc(T.tierLabel)} ${ROMAN[s.t]}</span><span class="${s.p ? 'prem' : 'tree'}">${esc(s.p ? T.premium : T.research)}</span>${s.cu ? '' : `<span class="auto" title="${esc(T.autoTip)}">${esc(T.auto)}</span>`}${has ? `<span class="have">✓ ${esc(T.have)}</span>` : ''}</p>
      <p class="hl" dir="auto">${esc(highlight(s))}</p>
      ${why.length ? `<h4>${esc(T.why)}</h4><ul class="why">${why.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
      ${dif.length ? `<h4>${esc(T.diff)}</h4><p class="dif">${esc(dif.join(' · '))}</p>` : ''}
      <p class="get">${esc(s.p ? T.getPrem : tr(T.getTree, { nation: T.nat[s.nat], cls: T.cls[s.c] }))}</p>
    </article>`;
  }
  function viewResults() {
    const { picks, P, widened } = recommend();
    const nats = [...new Set(SHIPS.map((s) => s.nat))];
    const chip = (kind, val, label) => `<button class="chip${st[kind].has(val) ? ' on' : ''}" data-chip="${kind}" data-v="${esc(val)}" aria-pressed="${st[kind].has(val)}">${esc(label)}</button>`;
    return `<section class="wres">
      <div class="wresh"><h1>${esc(T.resTitle)}</h1><button class="btn ghost" data-restart>${esc(T.restart)}</button></div>
      ${widened ? `<p class="note">${esc(T.widened)}</p>` : ''}
      ${st.ans[0] === 0 ? `<p class="note tip">${esc(T.newbieTip)}</p>` : ''}
      ${picks.length ? `<div class="ships">${picks.map((p, i) => shipCard(p, i, picks[0], P)).join('')}</div>` : `<p class="note">${esc(T.noRes)}</p>`}
      <details class="wcard refine"${st.nat.size || st.cls.size || !st.prem || st.exact || st.own !== 'all' ? ' open' : ''}><summary>${esc(T.refine)}</summary>
        <p class="hint">${esc(T.refineHint)}</p>
        <label class="row">${esc(T.tierExact)}: <output>${st.exact ? ROMAN[st.exact] : '–'}</output><input type="range" min="1" max="${MAXT}" value="${st.exact || 6}" data-exact></label>
        <div class="row"><b>${esc(T.nations)}</b><div class="chips">${nats.map((n) => chip('nat', n, T.nat[n])).join('')}</div></div>
        <div class="row"><b>${esc(T.classes)}</b><div class="chips">${Object.keys(T.cls).map((c) => chip('cls', c, T.cls[c])).join('')}</div></div>
        <label class="row chk"><input type="checkbox" data-prem${st.prem ? ' checked' : ''}> ${esc(T.inclPrem)}</label>
        ${st.acct ? `<div class="row"><b>${esc(T.own)}</b><div class="chips">${['all', 'new', 'have'].map((o) => `<button class="chip${st.own === o ? ' on' : ''}" data-own="${o}">${esc(T['own' + o[0].toUpperCase() + o.slice(1)])}</button>`).join('')}</div></div>` : ''}
      </details>
      ${viewAccount()}
    </section>`;
  }
  function viewAccount() {
    if (!APP) return '';
    if (st.acct) return `<section class="wcard acct linked"><p><b>${esc(tr(T.linked, { nick: st.acct.nick, n: matched(st.acct.ids) }))}</b> · ${esc(st.acct.src === 'garage' ? T.linkedGarage : T.linkedPlayed)} · ${REG[st.acct.reg]?.[1] || ''}</p><button class="lnk" data-unlink>${esc(T.unlink)}</button>${st.busy ? `<p class="note">${esc(T.loading)}</p>` : ''}${st.err ? `<p class="note bad">${esc(st.err)}</p>` : ''}</section>`;
    return `<details class="wcard acct"${st.err || st.busy ? ' open' : ''}><summary>${esc(T.acct)} <small>${esc(T.acctOpt)}</small></summary>
      <p class="hint">${esc(T.acctLead)}</p>
      <label class="row">${esc(T.region)} <select data-reg>${Object.entries(REG).map(([k, [, l]]) => `<option value="${k}"${st.reg === k ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
      <div class="row"><button class="btn pri" data-login>${esc(T.login)}</button><small>${esc(T.loginNote)}</small></div>
      <form class="row nick" data-nick><input name="nick" minlength="3" maxlength="24" autocomplete="off" spellcheck="false" placeholder="${esc(T.nick)}" aria-label="${esc(T.nick)}"><button class="btn sec">${esc(T.nickGo)}</button></form>
      <small>${esc(T.nickNote)}</small>
      ${st.busy ? `<p class="note">${esc(T.loading)}</p>` : ''}${st.err ? `<p class="note bad">${esc(st.err)}</p>` : ''}
    </details>`;
  }
  function render(focus = true) {
    app.innerHTML = st.step < 0 ? viewIntro() : st.step < N ? viewQuestion() : viewResults();
    if (st.step >= N) syncHash();
    if (focus) (app.querySelector('h1,h2') || app).focus?.({ preventScroll: true });
  }

  // ---------- share link: #a=0.1.2.x.1.0.2&t=8 ----------
  function syncHash() {
    const a = st.ans.map((v) => (v === undefined || v === null ? 'x' : v)).join('.');
    history.replaceState(null, '', `#a=${a}${st.exact ? `&t=${st.exact}` : ''}`);
  }
  function readHash() {
    const p = new URLSearchParams(location.hash.slice(1));
    const a = (p.get('a') || '').split('.');
    if (a.length !== N) return false;
    st.ans = a.map((v) => (/^[0-2]$/.test(v) ? +v : null));
    const t = +p.get('t');
    st.exact = t >= 1 && t <= MAXT ? t : null;
    st.step = N;
    return true;
  }

  // ---------- Wargaming API ----------
  const api = (reg, method, params) => fetch(`https://api.worldofwarships.${REG[reg][0]}/wows/${method}/?${new URLSearchParams({ application_id: APP, ...params })}`)
    .then((r) => r.json()).then((j) => { if (j.status !== 'ok') throw new Error(j.error?.message || 'api'); return j.data; });
  async function loadShips(reg, accountId, nick, token) {
    st.busy = true; st.err = ''; render(false);
    try {
      const p = { account_id: accountId, fields: 'ship_id' };
      if (token) Object.assign(p, { access_token: token, in_garage: '1' });
      const data = await api(reg, 'ships/stats', p);
      const rows = data?.[accountId];
      if (!rows) { st.err = T.hidden; return; }
      st.acct = { nick, reg, src: token ? 'garage' : 'played', ids: rows.map((r) => r.ship_id) };
      ss.set('wows-acct', st.acct);
    } catch { st.err = T.apiErr; } finally { st.busy = false; render(false); }
  }
  async function byNick(nick) {
    st.busy = true; st.err = ''; render(false);
    try {
      const list = await api(st.reg, 'account/list', { search: nick, type: 'exact' });
      if (!list?.length) { st.err = T.notFound; st.busy = false; render(false); return; }
      await loadShips(st.reg, list[0].account_id, list[0].nickname);
    } catch { st.err = T.apiErr; st.busy = false; render(false); }
  }
  function login() {
    ss.set('wows-return', { ans: st.ans, exact: st.exact, step: st.step, reg: st.reg });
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
    Object.assign(st, { ans: ret.ans || st.ans, exact: ret.exact ?? null, step: ret.step ?? -1, reg: ret.reg || st.reg });
    if (q.get('status') === 'ok' && /^\d+$/.test(q.get('account_id') || '')) {
      loadShips(st.reg, q.get('account_id'), (q.get('nickname') || '').slice(0, 40), q.get('access_token'));
    } else { st.err = T.apiErr; render(false); }
    return true;
  }

  // ---------- events ----------
  function go(n) { st.step = Math.max(-1, Math.min(N, n)); st.err = ''; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); }
  app.addEventListener('click', (e) => {
    const b = e.target.closest('button, [data-go]');
    if (!b) return;
    if (b.dataset.go !== undefined) return go(+b.dataset.go);
    if (b.dataset.a !== undefined) {
      st.ans[st.step] = +b.dataset.a;
      if (T.q[st.step].id === 'tier') st.exact = null;
      return go(st.step + 1);
    }
    if (b.hasAttribute('data-skip')) { st.ans[st.step] = null; if (T.q[st.step].id === 'tier') st.exact = null; return go(st.step + 1); }
    if (b.hasAttribute('data-restart')) { st.ans = Array(N).fill(undefined); st.exact = null; st.nat.clear(); st.cls.clear(); st.prem = true; st.own = 'all'; history.replaceState(null, '', location.pathname); return go(-1); }
    if (b.dataset.chip) { const s = st[b.dataset.chip], v = b.dataset.v; s.has(v) ? s.delete(v) : s.add(v); return render(false); }
    if (b.dataset.own) { st.own = b.dataset.own; return render(false); }
    if (b.hasAttribute('data-login')) return login();
    if (b.hasAttribute('data-unlink')) { st.acct = null; st.own = 'all'; ss.del('wows-acct'); return render(false); }
  });
  app.addEventListener('input', (e) => {
    const t = e.target;
    if (t.matches('[data-exact]')) {
      st.exact = +t.value;
      t.closest('label').querySelector('output').textContent = ROMAN[st.exact];
      if (st.step === 2) { st.ans[2] = st.exact <= 5 ? 0 : st.exact <= 8 ? 1 : 2; const nx = app.querySelector('.wnav .btn.sec'); if (nx) nx.disabled = false; app.querySelectorAll('.opt').forEach((o) => o.classList.remove('on')); }
    }
  });
  app.addEventListener('change', (e) => {
    if (e.target.matches('[data-exact]') && st.step >= N) render(false); // re-rank once the slider is released
    if (e.target.matches('[data-prem]')) { st.prem = e.target.checked; render(false); }
    if (e.target.matches('[data-reg]')) { st.reg = e.target.value; ss.set('wows-reg', st.reg); }
  });
  app.addEventListener('submit', (e) => {
    if (!e.target.matches('[data-nick]')) return;
    e.preventDefault();
    const nick = e.target.nick.value.trim();
    if (/^[\w-]{3,24}$/.test(nick)) byNick(nick); else { st.err = T.notFound; render(false); }
  });
  document.addEventListener('keydown', (e) => {
    if (st.step < 0 || st.step >= N || e.target.matches('input, select, textarea') || e.altKey || e.ctrlKey || e.metaKey) return;
    if (/^[1-3]$/.test(e.key)) app.querySelector(`.opt[data-a="${+e.key - 1}"]`)?.click();
  });

  if (!handleReturn()) { readHash(); render(false); }
})();
