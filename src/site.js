(() => {
  // Relative times ("vor 3 Tagen"), computed in the visitor's browser.
  const rtf = new Intl.RelativeTimeFormat('de', { numeric: 'auto' });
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
})();
