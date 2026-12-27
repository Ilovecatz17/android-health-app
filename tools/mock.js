// Stand-in for the Android bridge, used only by tools/test_ui.py. Never shipped in the APK.
(() => {
  const q = new URLSearchParams(window.__mock || ''), mode = q.get('mode') || 'full';
  let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const g = (m, s) => m + s * (rnd() + rnd() + rnd() - 1.5) * 1.15;
  const now = Date.now(), D = 864e5, pad = n => String(n).padStart(2, '0');
  const key = t => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const mid = n => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - n); return +d; };
  const R = {}, daily = {}; let id = 0;
  const add = (m, o) => (R[m] ||= []).push({ id: 'r' + ++id, src: 'com.garmin.android.apps.connectmobile', own: false, ...o });
  for (const m of ['steps', 'distance', 'energy', 'floors', 'heart', 'water']) daily[m] = {};
  if (mode === 'full') for (let n = 399; n >= 0; n--) {
    const t = mid(n), k = key(t), st = Math.round(Math.max(900, g(8200, 2600)) * (n ? 1 : .45));
    daily.steps[k] = { v: st }; daily.distance[k] = { v: st * .74 }; daily.energy[k] = { v: st * .045 + 90 };
    daily.heart[k] = { v: g(71, 5), lo: g(49, 3), hi: g(142, 20) };
    add('resting', { t: t + 7 * 36e5, v: n ? Math.round(g(56, 2.4)) : 64 });
    add('hrv', { t: t + 7 * 36e5, v: n ? g(58, 9) : 33 });
    add('resp', { t: t + 7 * 36e5, v: g(14.4, .5) });
    if (n % 2 === 0) add('weight', { t: t + 7.2 * 36e5 > now ? now - 6e4 : t + 7.2 * 36e5, v: 81 - (399 - n) * .008 + g(0, .5), src: n % 8 ? 'com.withings.wiscale2' : 'app.baseline.health', own: n % 8 === 0 });
    if (n % 3 === 1) add('bp', { t: t + 8 * 36e5, v: Math.round(g(118, 6)), v2: Math.round(g(75, 5)), src: 'app.baseline.health', own: true });
    const len = Math.max(4, g(7.2, .8)), e = t + 6.8 * 36e5, s = e - len * 36e5, st2 = []; let c = s;
    while (c < e) { for (const [ty, f] of [[4, .9], [5, .5], [4, .3], [6, .4], [1, .06]]) { const x = Math.min(e, c + f * 36e5); if (x > c) st2.push([ty, c, x]); c = x; } }
    if (e < now) add('sleep', { t: s, e, stages: st2 });
    if ([1, 2, 4, 5].includes(new Date(t).getDay()) && n) add('workout', { t: t + 17 * 36e5, e: t + 18.1 * 36e5, type: 55, title: n % 5 ? undefined : '<b>Push</b> & "pull"', src: 'com.hevy' });
  }
  if (mode === 'full') add('height', { t: mid(300), v: 1.803, src: 'app.baseline.health', own: true });
  const perms = 'STEPS DISTANCE ACTIVE_CALORIES_BURNED FLOORS_CLIMBED EXERCISE HEART_RATE RESTING_HEART_RATE HEART_RATE_VARIABILITY BLOOD_PRESSURE OXYGEN_SATURATION RESPIRATORY_RATE VO2_MAX SLEEP WEIGHT HEIGHT BODY_FAT BODY_TEMPERATURE HYDRATION BLOOD_GLUCOSE'.split(' ').flatMap(p => ['READ_' + p, 'WRITE_' + p]);
  let granted = mode === 'none' || mode === 'missing' ? [] : perms;
  window.__log = []; window.__exports = [];
  const at = k => { const [y, m, d] = k.split('-').map(Number); return +new Date(y, m - 1, d); };
  const themes = window.__themes || {}, state = JSON.parse(q.get('state') || '{}');
  if (q.get('tags')) { state.tags = {}; for (const w of R.workout || []) if (Math.floor(w.t / D) % 3 === 0) state.tags[key(w.t)] = ['Late caffeine']; for (const r of R.hrv || []) if ((state.tags[key(r.t - D)] || []).length) r.v -= 14; }
  window.Native = {
    theme: () => JSON.stringify(themes[q.get('seed')] || {}),
    inset: () => 24,
    load: () => window.__state || JSON.stringify(state),
    save: s => { window.__state = s; },
    status: () => JSON.stringify({ available: mode !== 'missing', granted }),
    requestPermissions(h) { __log.push(['perm', h]); granted = granted.concat(h ? ['READ_HEALTH_DATA_HISTORY'] : perms); setTimeout(() => { App.resume(); App.permissionsChanged(); }, 20); },
    openHealthConnect() { __log.push(['manage']); },
    export(n, t) { __exports.push([n, t]); },
    call(n, op, m, a) {
      __log.push([op, m, JSON.parse(a)]); a = JSON.parse(a); let r;
      if (q.get('fail') === m) r = { error: 'Rate limit <exceeded>' };
      else if (op === 'daily') r = { points: Object.entries(q.get('unranked') === 'low' ? { [key(now)]: { v: 14 } } : q.get('unranked') ? {} : daily[m]).filter(([k]) => k >= a.from && k < a.to).sort().map(([k, p]) => ({ k, ...p })) };
      else if (op === 'hourly') r = { points: [...Array(24).keys()].filter(h => h > 6 && h < 22 && !q.get('unranked') && daily[m][a.day]).map(h => m === 'heart' ? { k: h, v: 60 + h, lo: 50 + h, hi: 80 + 2 * h } : { k: h, v: daily[m][a.day].v / 15 }) };
      else if (op === 'sources' && (q.get('rawfail') === 'all' || (q.get('rawfail') === 'old' && a.to < key(now)))) r = { error: 'quota exceeded' };
      else if (op === 'sources') {
        const e = Object.entries(daily[m]).filter(([k]) => k >= a.from && k < a.to);
        r = { sources: e.length ? [{ src: 'nodomain.freeyourgadget.gadgetbridge', last: now - 36e5, sums: a.hourly ? { 9: 1200, 14: 800 } : Object.fromEntries(e.map(([k, p]) => [k, p.v])) }, { src: 'android', last: now - 72e5, sums: a.hourly ? { 9: 100 } : { [e[e.length - 1][0]]: 150 } }] : [] };
      }
      else if (op === 'records') r = { records: (R[m] || []).filter(x => x.t >= at(a.from) && x.t < at(a.to)).map(x => ({ ...x })) };
      else if (op === 'insert') { add(m, { t: a.t, e: a.e, v: a.v, v2: a.v2, type: a.type, stages: [], src: 'app.baseline.health', own: true }); r = R[m][R[m].length - 1].id; if (daily[m]) (daily[m][key(a.t)] ||= { v: 0 }).v += a.v; r = { ok: true, id: r }; }
      else if (op === 'delete') { const x = R[m].find(q => q.id === a.id); if (x && daily[m]) daily[m][key(x.t)].v -= x.v; R[m] = R[m].filter(x => x.id !== a.id); r = { ok: true }; }
      setTimeout(() => App.reply(n, JSON.parse(JSON.stringify(r))), 5);
    },
  };
})();
