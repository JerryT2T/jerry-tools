(() => {
  const lang = document.documentElement.lang || 'de';
  const store = { get() { try { return localStorage.getItem('hub-lang'); } catch { return null; } }, set(v) { try { localStorage.setItem('hub-lang', v); } catch {} } };

  // First visit on the German root: follow the browser language if we have it.
  const langs = [...document.querySelectorAll('.lang a[data-lang]')].map((a) => a.dataset.lang);
  if (lang === 'de' && location.pathname === '/' && !store.get()) {
    const want = (navigator.languages || [navigator.language || '']).map((l) => l.slice(0, 2).toLowerCase()).find((l) => langs.includes(l));
    if (want && want !== 'de') { location.replace('/' + want + '/' + location.hash); return; }
  }
  document.querySelectorAll('.lang a[data-lang]').forEach((a) => a.addEventListener('click', () => store.set(a.dataset.lang)));
  const menu = document.querySelector('.lang');
  if (menu) {
    document.addEventListener('click', (e) => { if (!menu.contains(e.target)) menu.open = false; });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && menu.open) { menu.open = false; menu.querySelector('summary').focus(); } });
  }

  // Relative times ("vor 3 Tagen"), computed in the visitor's browser.
  const rtf = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' });
  const steps = [[60, 'second'], [60, 'minute'], [24, 'hour'], [7, 'day'], [4.35, 'week'], [12, 'month'], [Infinity, 'year']];
  document.querySelectorAll('time[data-rel]').forEach((t) => {
    let d = (new Date(t.dateTime) - Date.now()) / 1000;
    for (const [n, unit] of steps) {
      if (Math.abs(d) < n) { t.title = t.textContent; t.textContent = rtf.format(Math.round(d), unit); break; }
      d /= n;
    }
  });

  // Category filter + search.
  const btns = [...document.querySelectorAll('.filters button')];
  const input = document.querySelector('.search input');
  const cards = [...document.querySelectorAll('#alle .card')];
  const cats = [...document.querySelectorAll('#alle .cat')];
  let f = 'all';
  function apply() {
    const q = (input?.value || '').trim().toLowerCase();
    let shown = 0;
    cards.forEach((c) => {
      const ok = (f === 'all' || c.dataset.cat === f) && (!q || c.dataset.q.includes(q));
      c.classList.toggle('hidden', !ok);
      if (ok) shown++;
    });
    cats.forEach((s) => s.classList.toggle('hidden', !s.querySelector('.card:not(.hidden)')));
    document.getElementById('nores').hidden = shown > 0;
  }
  btns.forEach((b) => b.addEventListener('click', () => {
    f = b.dataset.f;
    btns.forEach((x) => x.classList.toggle('on', x === b));
    apply();
  }));
  input?.addEventListener('input', apply);

  // Detail image dialog: thumbnails and featured pictures open it; #d-<id> in the URL opens it on load.
  const openD = (id) => {
    const d = document.getElementById(id);
    if (!d || d.open) return;
    d.showModal();
    document.body.classList.add('modal');
    if (location.hash !== '#' + id) history.replaceState(null, '', '#' + id);
  };
  document.querySelectorAll('[data-d]').forEach((b) => b.addEventListener('click', () => openD(b.dataset.d)));
  document.querySelectorAll('dialog.dlg').forEach((d) => {
    d.addEventListener('close', () => {
      document.body.classList.remove('modal');
      if (location.hash === '#' + d.id) history.replaceState(null, '', location.pathname + location.search);
    });
    d.addEventListener('click', (e) => { if (e.target === d || e.target.closest('[data-close]')) d.close(); });
  });
  if (location.hash.startsWith('#d-')) openD(location.hash.slice(1));
})();
