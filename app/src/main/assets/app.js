// SPDX-License-Identifier: GPL-3.0-only
'use strict';
const App = (() => {
  const $ = s => document.querySelector(s);
  const view = $('#view'), sheet = $('#sheet'), scrim = $('#scrim');
  const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const metric = id => METRICS.find(m => m.id === id);

  // ---- dates: days are local 'YYYY-MM-DD' keys ----
  const pad = n => String(n).padStart(2, '0');
  const key = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const day = k => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
  const plus = (k, n) => { const d = day(k); d.setDate(d.getDate() + n); return key(d); };
  const today = () => key(new Date());
  const show = (k, o) => day(k).toLocaleDateString(undefined, o);
  const short = k => show(k, { month: 'short', day: 'numeric' });
  const relative = k => k === today() ? 'Today' : k === plus(today(), -1) ? 'Yesterday' : short(k);
  const clock = t => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

  // ---- numbers ----
  const num = (v, dp) => v.toLocaleString(undefined, { minimumFractionDigits: dp, maximumFractionDigits: dp });
  const hm = h => { const t = Math.round(h * 60); return `${Math.floor(t / 60)}h ${pad(t % 60)}m`; };
  function text(m, p) { // plain value without unit
    if (m.kind === 'sleep') return hm(p.v);
    const u = m.u();
    if (m.kind === 'bp') return `${num(p.v, 0)}/${num(p.v2, 0)}`;
    return num(u.to(p.v), u.dp);
  }
  const unit = m => m.kind === 'sleep' ? '' : m.u().unit;
  const withUnit = (m, p) => `${text(m, p)}${unit(m) === '%' ? '' : ' '}${unit(m)}`.trim();
  const big = (m, p) => `<span class="num"><b>${text(m, p)}</b>${unit(m) ? `<i>${unit(m)}</i>` : ''}</span>`;
  const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
  function quantile(sorted, q) {
    const i = (sorted.length - 1) * q, lo = Math.floor(i);
    return sorted[lo] + (sorted[Math.min(lo + 1, sorted.length - 1)] - sorted[lo]) * (i - lo);
  }

  // ---- native bridge ----
  let seq = 0;
  const waiting = new Map();
  function call(op, id, args) {
    return new Promise((ok, fail) => {
      const n = ++seq;
      waiting.set(n, { ok, fail });
      Native.call(n, op, id, JSON.stringify(args));
    });
  }
  function reply(n, r) {
    const w = waiting.get(n);
    if (!w) return;
    waiting.delete(n);
    if (r.error) w.fail(new Error(r.error)); else w.ok(r);
  }
  let status = { available: false, granted: [] };
  const can = (verb, m) => status.granted.includes(`${verb}_${m.perm}`);

  // ---- turning records into one point per day ----
  function byDay(m, records) {
    const days = new Map();
    const at = (k, make) => { if (!days.has(k)) days.set(k, make()); return days.get(k); };
    if (m.kind === 'sleep') {
      for (const r of records) {
        const d = at(key(new Date(r.e)), () => ({}));
        const s = d[r.src] ||= { v: 0, deep: 0, rem: 0, light: 0, other: 0, s: r.t, e: r.e, segs: [] };
        s.s = Math.min(s.s, r.t); s.e = Math.max(s.e, r.e); s.segs.push(...r.stages);
        const part = { deep: 0, rem: 0, light: 0, other: 0 };
        for (const [type, a, b] of r.stages) {
          const name = { 5: 'deep', 6: 'rem', 4: 'light', 2: 'other' }[type];
          if (name) part[name] += (b - a) / 36e5;
        }
        let total = part.deep + part.rem + part.light + part.other;
        if (!total) total = part.other = (r.e - r.t) / 36e5;
        for (const k in part) s[k] += part[k];
        s.v += total;
      }
      return [...days].map(([k, src]) => ({ k, ...Object.values(src).sort((a, b) => b.v - a.v)[0] })).sort((a, b) => a.k < b.k ? -1 : 1);
    }
    for (const r of records) {
      const d = at(key(new Date(r.t)), () => []);
      d.push(m.kind === 'workout' ? { v: (r.e - r.t) / 6e4 } : r);
    }
    return [...days].map(([k, a]) => {
      const vs = a.map(x => x.v);
      const p = { k, v: m.kind === 'workout' ? vs.reduce((s, x) => s + x, 0) : mean(vs), lo: Math.min(...vs), hi: Math.max(...vs), n: a.length };
      if (m.kind === 'bp') p.v2 = mean(a.map(x => x.v2));
      return p;
    }).sort((a, b) => a.k < b.k ? -1 : 1);
  }
  /* Health Connect's totals leave out apps missing from the user's priority list, and
     count a phone in a drawer over a watch if it ranks higher. Compare the last week with raw
     records; on days when a single app recorded more than the total, use that app. */
  const best = (sources, k) => Math.max(0, ...sources.map(s => s.sums[k] || 0));
  async function fillGaps(m, days, from, to) {
    try {
      const probe = plus(to, -7) > from ? plus(to, -7) : from, total = new Map(days.map(p => [p.k, p.v]));
      const { sources } = await call('sources', m.id, { from: probe, to });
      const gap = list => [...new Set(list.flatMap(s => Object.keys(s.sums)))].filter(k => best(list, k) > (total.get(k) || 0) * 1.001);
      const filled = gap(sources).length > 0;
      const hcToday = total.get(today()) || 0;
      for (const k of gap(sources)) total.set(k, best(sources, k));
      if (filled && probe > from) { // enough history for the usual range; failing here mustn't lose this week
        const start = plus(to, -40) > from ? plus(to, -40) : from;
        try {
          const all = (await call('sources', m.id, { from: start, to: probe })).sources;
          for (const k of gap(all)) total.set(k, best(all, k));
        } catch (e) { /* older days keep Health Connect's total */ }
      }
      return { days: [...total].map(([k, v]) => ({ k, v })).sort((a, b) => a.k < b.k ? -1 : 1), sources, filled, hcToday };
    } catch (e) { return { days, rawError: e.message }; } // the totals alone are still valid
  }
  async function load(m, from, to) { // `to` is exclusive
    if (m.kind === 'sum' || m.kind === 'heart') {
      const { points } = await call('daily', m.id, { from, to });
      const days = points.filter(p => p.v > 0);
      return m.raw ? fillGaps(m, days, from, to) : { days };
    }
    // A night that ends inside the window can start the day before it.
    const { records } = await call('records', m.id, { from: m.kind === 'sleep' ? plus(from, -1) : from, to });
    return { days: byDay(m, records).filter(p => p.k >= from), records: records.sort((a, b) => b.t - a.t) };
  }

  /* Usual range: the middle 90% of the 28 days before the day being judged.
     Needs 7 of them. Daily totals are judged on the last finished day. */
  const NO_RANGE = new Set(['workout', 'height']);
  function usual(m, days) {
    if (NO_RANGE.has(m.id)) return null;
    const done = m.kind === 'sum' ? days.filter(p => p.k < today()) : days;
    const last = done[done.length - 1];
    if (!last) return null;
    const start = plus(last.k, -28);
    const past = done.filter(p => p.k >= start && p.k < last.k);
    if (past.length < 7) return null;
    const span = f => { const s = past.map(f).sort((a, b) => a - b); return [quantile(s, .05), quantile(s, .95)]; };
    const [lo, hi] = span(p => p.v);
    const out = { lo, hi, last, state: last.v > hi ? 'above' : last.v < lo ? 'below' : 'in' };
    if (m.kind === 'bp') {
      [out.lo2, out.hi2] = span(p => p.v2);
      if (out.state === 'in') out.state = last.v2 > out.hi2 ? 'above' : last.v2 < out.lo2 ? 'below' : 'in';
    }
    // A difference too small to show isn't worth flagging.
    if (out.state !== 'in' && m.kind !== 'bp' && [lo, hi].some(v => text(m, { v }) === text(m, last))) out.state = 'in';
    return out;
  }
  function usualText(m, r) {
    if (m.kind === 'bp') return `${num(r.lo, 0)}–${num(r.hi, 0)} over ${num(r.lo2, 0)}–${num(r.hi2, 0)}`;
    const a = text(m, { v: r.lo }), b = text(m, { v: r.hi });
    return a === b ? `about ${a}` : `${a}–${b}`;
  }

  // ---- icons ----
  const icon = Object.fromEntries(Object.entries(ICONS).map(([k, d]) => [k, `<svg class="i" viewBox="0 -960 960 960" aria-hidden="true"><path d="${d}"/></svg>`]));
  const head = (title, back, extra = '') => `<header>${back ? `<button class="icon back" data-do="back" aria-label="Back">${icon.back}</button>` : ''}${title ? `<h1>${title}</h1>` : '<span style="flex:1"></span>'}${extra}</header>`;

  // ---- small charts for the summary ----
  function spark(m, days, r) {
    const W = 92, H = 46, bars = m.kind !== 'point', n = bars ? 7 : 14, back = m.kind === 'sum' ? 1 : 0, zero = isBars(m);
    const from = plus(today(), 1 - n - back), pts = days.filter(p => p.k >= from && (!back || p.k < today()));
    if (!pts.length) return `<svg width="${W}" height="${H}" aria-hidden="true"></svg>`;
    const sw = W / n, x = k => (Math.round((day(k) - day(from)) / 864e5) + .5) * sw;
    const lows = pts.map(p => m.kind === 'heart' ? p.lo ?? p.v : m.kind === 'bp' ? p.v2 : p.v), highs = pts.map(p => m.kind === 'heart' ? p.hi ?? p.v : p.v);
    let lo = zero ? 0 : Math.min(...lows, ...(r && !bars ? [r.lo] : [])), hi = Math.max(...highs, ...(r && !bars ? [r.hi] : []));
    if (hi - lo < 1e-9) { lo -= 1; hi += 1; }
    const y = v => 6 + (hi - v) / (hi - lo) * (H - 12), end = pts[pts.length - 1];
    if (bars) return `<svg width="${W}" height="${H}" aria-hidden="true">${pts.map((p, i) => { const t = y(highs[i]), h = Math.max(8, (zero ? H - 2 : y(lows[i])) - t); return `<rect x="${x(p.k) - 4}" y="${Math.min(t, H - 2 - h)}" width="7" height="${h}" rx="3.5" fill="var(${p === end ? '--data' : '--past'})"/>`; }).join('')}</svg>`;
    return `<svg width="${W}" height="${H}" aria-hidden="true">${r ? `<rect width="${W}" y="${y(r.hi)}" height="${Math.max(3, y(r.lo) - y(r.hi))}" fill="var(--band)"/>` : ''}
      <path d="${curve(pts.map(p => [x(p.k), y(p.v)]))}" fill="none" stroke="var(--data)" stroke-width="2.25" stroke-linecap="round"/>
      <circle cx="${x(end.k)}" cy="${y(end.v)}" r="5" fill="var(${outside(end, r) ? '--mark' : '--data'})" stroke="var(--bg)" stroke-width="2"/></svg>`;
  }
  function strip(days) { // the last 7 days, today in the strong colour
    const from = plus(today(), -6), max = Math.max(1, ...days.filter(p => p.k >= from).map(p => p.v));
    return `<div class="strip" aria-hidden="true">${[0, 1, 2, 3, 4, 5, 6].map(i => {
      const k = plus(from, i), p = days.find(q => q.k === k);
      return `<div class="${i === 6 ? 'now' : ''}"><i style="height:${p ? Math.max(8, p.v / max * 72) : 3}px"></i>${show(k, { weekday: 'narrow' })}</div>`;
    }).join('')}</div>`;
  }
  const STAGES = [['deep', 'Deep', '--deep'], ['rem', 'REM', '--rem'], ['light', 'Light', '--light'], ['other', 'Unspecified', '--other']];
  const stageLegend = p => `<div class="legend">${STAGES.filter(([k]) => p[k] > .01).map(([k, n, c]) => `<span style="--c:var(${c})">${n} ${hm(p[k])}</span>`).join('')}</div>`;
  const nightBar = p => p.v - p.other > .01
    ? `<svg viewBox="0 0 320 64" width="100%" height="64" preserveAspectRatio="none" aria-hidden="true">${hypnogram(p, 320, 64, false)}</svg><div class="ends-time"><span>${clock(p.s)}</span><span>${clock(p.e)}</span></div>${stageLegend(p)}`
    : `<div class="ends-time"><span>${clock(p.s)}</span><span>${clock(p.e)}</span></div>`;

  // ---- summary screen ----
  let data = {}; // id -> {days, records, error}
  let loadedAt = 0;
  async function refresh() {
    const to = plus(today(), 1);
    const next = {};
    await Promise.all(METRICS.filter(m => can('READ', m)).map(async m => {
      try { next[m.id] = await load(m, m.long ? '2000-01-01' : plus(today(), -90), to); }
      catch (e) { next[m.id] = { days: [], error: e.message }; }
    }));
    data = next;
    loadedAt = Date.now();
  }
  // ---- things kept outside Health Connect: units, day tags, experiments ----
  const TAGS = ['Late caffeine', 'Late meal', 'Late screens', 'Stressful', 'Sick', 'Travel', 'Sore'];
  const S = (() => {
    let s = {};
    try { s = JSON.parse(Native.load()) || {}; } catch (e) { /* start fresh */ }
    return { units: s.units || null, tags: s.tags || {}, custom: s.custom || [], exps: s.exps || [] };
  })();
  Units.value = S.units;
  const keep = () => Native.save(JSON.stringify(S));
  const tagsOn = k => S.tags[k] || [];
  let tagDay = 0; // 0 today, -1 yesterday

  // ---- Today ----
  let ranges = new Map();
  const has = id => data[id] && data[id].days.length > 0;
  const lastOf = id => data[id].days[data[id].days.length - 1];
  const fresh = m => { const r = ranges.get(m.id); return r && r.last.k >= plus(today(), -2); };
  function judgedNow() {
    ranges = new Map(METRICS.filter(m => has(m.id)).map(m => [m.id, usual(m, data[m.id].days)]));
    // Distance, energy and floors move with steps, so one quiet day should count once.
    const echo = new Set(ranges.get('steps') ? ['distance', 'energy', 'floors'] : []);
    return METRICS.filter(m => fresh(m) && !echo.has(m.id));
  }
  function howFar(m) { // 0 = middle of the usual range, ±1 = its edges
    const r = ranges.get(m.id), z = (v, lo, hi) => (v - (lo + hi) / 2) / Math.max((hi - lo) / 2, 1e-6);
    const a = z(r.last.v, r.lo, r.hi), b = r.lo2 != null ? z(r.last.v2, r.lo2, r.hi2) : a, v = Math.abs(b) > Math.abs(a) ? b : a;
    return r.state === 'in' ? Math.max(-1, Math.min(1, v)) : r.state === 'above' ? Math.max(1.05, v) : Math.min(-1.05, v);
  }
  function shapeArt(z, inner = '') {
    const ring = 13, R = 104;
    return `<div class="shape"><svg class="art" viewBox="0 0 380 380" aria-hidden="true"><circle cx="190" cy="190" r="${R}" fill="none" stroke="var(--sc-highest)" stroke-width="${ring * 2}"/><path class="blob" d="${Insights.blob(z, 190, 190, R, ring)}"/>
      ${[-1, 1].map(s => `<circle cx="190" cy="190" r="${R + s * ring}" fill="none" stroke="var(--outline)" stroke-width="1.5" stroke-dasharray="1 6" stroke-linecap="round"/>`).join('')}</svg>${inner}</div>`;
  }
  function shapeCard(judged) {
    const off = judged.filter(m => ranges.get(m.id).state !== 'in'), state = id => ranges.get(id) && fresh(metric(id)) ? ranges.get(id).state : '';
    let art = '';
    if (judged.length >= 4) {
      art = shapeArt(judged.map(howFar), judged.map((m, i) => {
        const t = -Math.PI / 2 + i * 2 * Math.PI / judged.length, st = ranges.get(m.id).state;
        return `<button class="${st === 'in' ? '' : 'out'}" style="left:${50 + 44 * Math.cos(t)}%;top:${50 + 44 * Math.sin(t)}%" data-show="metric" data-id="${m.id}" aria-label="${m.name}, ${st === 'in' ? 'usual' : `${st} usual`}">${icon[m.id]}</button>`;
      }).join('') + `<div class="mid"><b>${judged.length - off.length}/${judged.length}</b><span>as usual</span></div>`);
    }
    const strain = [state('resting') === 'above' && 'resting heart rate', state('hrv') === 'below' && 'heart rate variability', state('resp') === 'above' && 'breathing rate', state('temp') === 'above' && 'temperature'].filter(Boolean);
    const say = !off.length ? '<b>You’re right in your usual range</b>Everything measured lately looks like your last four weeks.'
      : `<b>${off.length === 1 ? 'One thing is' : `${off.length} things are`} different from usual</b>` + (strain.length > 1
        ? `Your ${strain.slice(0, -1).join(', ')} and ${strain[strain.length - 1]} moved together. That often follows hard training or short sleep, or comes with getting sick.`
        : 'The shape bulges where you’re above usual and dents where you’re below.');
    return `${art}<div class="say">${say}</div>` + (off.length ? `<div class="group">${off.map(m => {
      const r = ranges.get(m.id);
      return `<button class="row flag" data-show="metric" data-id="${m.id}"><span class="badge out">${icon[m.id]}</span><span><b>${m.name}</b><small>Usually ${usualText(m, r)}</small></span><span class="num"><b>${text(m, r.last)}</b>${unit(m) ? `<i>${unit(m)}</i>` : ''}<small>${r.state === 'above' ? 'Above' : 'Below'}, ${relative(r.last.k).toLowerCase()}</small></span></button>`;
    }).join('')}</div>` : '');
  }
  function tagCard() {
    const k = plus(today(), tagDay), on = tagsOn(k), all = [...new Set([...TAGS, ...S.custom, ...on])];
    return `<div class="cardhead" style="margin:0"><div><h3>What was ${tagDay ? 'yesterday' : 'today'} like?</h3><p class="sub">Tags show on your graphs and feed Insights</p></div><button class="link" style="margin:-10px -12px 0 0" data-do="tag-day">${tagDay ? 'Today' : 'Yesterday'}</button></div>
      <div class="chips">${all.map(t => `<button class="chip" data-do="tag" data-id="${esc(t)}" aria-pressed="${on.includes(t)}">${on.includes(t) ? icon.check : ''}${esc(t)}</button>`).join('')}<button class="chip" data-do="new-tag">${icon.plus}Your own</button></div>`;
  }
  const POUR = () => Units.imperial() ? [8, 12, 20].map(v => [`${v} oz`, v / 33.8140227]) : [250, 350, 500].map(v => [`${v} mL`, v / 1000]);
  function waterCard() {
    const m = metric('water'), p = has('water') && lastOf('water').k === today() ? lastOf('water') : { v: 0 };
    return `<div class="cardhead"><div><h3>Water today</h3><p class="sub">Tap to log a drink</p></div>${big(m, p)}</div><div class="three">${POUR().map(([n, v]) => `<button class="tonal" data-do="pour" data-id="${v}">${icon.plus}${n}</button>`).join('')}</div>`;
  }
  function gate() {
    if (!status.available) return `<div class="first"><p class="big">Health Connect isn’t available here</p><p>Baseline keeps its data in Health Connect, which is built into Android 14 and newer. If you disabled it, turn it back on in Android Settings, then reopen the app.</p></div>`;
    if (METRICS.some(m => can('READ', m) || can('WRITE', m))) return '';
    return `<div class="first">${shapeArt([.3, -.5, 1.9, .2, -.4, .6, -1.6, .1, .5])}<p class="big">See each reading against your own normal</p>
      <p>Baseline reads from Health Connect, the health store built into Android. Google Health, Garmin Connect, Gadgetbridge and most trackers can share data with it.</p>
      <p>This app has no internet permission, so what it reads can’t leave your phone through it.</p>
      <button class="btn" data-do="grant">Choose what to share</button><button class="btn plain" style="margin-top:8px" data-do="manage">Open Health Connect settings</button>
      <p style="margin-top:16px;font-size:14.5px">If nothing appears when you tap the first button, use the second one. Android stops asking after you decline twice.</p></div>`;
  }
  const failedNote = () => {
    const f = METRICS.filter(m => data[m.id] && data[m.id].error);
    return f.length ? `<div class="note err" style="margin:0 0 14px">Couldn’t read ${f.map(m => m.name.toLowerCase()).join(', ')}. ${esc(data[f[0].id].error)}</div>` : '';
  };
  const tabHead = title => head('', false, `<button class="icon" data-show="settings" aria-label="Settings">${icon.gear}</button>`) + `<div class="large"><p>${new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</p><h1>${title}</h1></div>`;
  function home() {
    let html = tabHead('Today');
    if (!loadedAt) return html + '<p class="say">Reading from Health Connect…</p>';
    const judged = judgedNow();
    html += failedNote();
    if (judged.length) html += shapeCard(judged);
    else if (METRICS.some(m => has(m.id))) html += '<div class="say"><b>Still learning your normal</b>Once something has 7 days of readings, Baseline shows its usual range here.</div>';
    else html += '<div class="say"><b>No readings yet</b>Turn on Health Connect sync in your tracker’s app, or add a reading with the plus button. On up-to-date phones, Android starts counting steps itself once this app has step access.</div>';
    html += '<div style="height:14px"></div>';
    if (has('steps')) {
      const m = metric('steps'), last = lastOf('steps'), r = ranges.get('steps');
      html += `<button class="card" data-show="metric" data-id="steps"><span class="cardhead"><div><h3>Steps</h3><p class="sub">${last.k !== today() ? `None yet. Latest: ${relative(last.k)}, ${text(m, last)}` : r ? `Usually ${usualText(m, r)} a day` : 'Last 7 days'}</p></div>${big(m, last.k === today() ? last : { v: 0 })}</span>${strip(data.steps.days)}</button>`;
    }
    if (has('sleep')) {
      const m = metric('sleep'), last = lastOf('sleep'), r = ranges.get('sleep');
      html += `<button class="card" data-show="metric" data-id="sleep"><span class="cardhead"><div><h3>${last.k === today() ? 'Last night' : `Night to ${short(last.k)}`}</h3><p class="sub">${r ? `Usually ${usualText(m, r)}` : 'Time asleep'}</p></div>${big(m, last)}</span>${nightBar(last)}</button>`;
    }
    html += `<div class="card" id="tagcard">${tagCard()}</div>`;
    if (can('WRITE', metric('water'))) html += `<div class="card" id="watercard">${waterCard()}</div>`;
    return html;
  }

  // ---- All data ----
  function explore() {
    let html = tabHead('All data');
    if (!loadedAt) return html + '<p class="say">Reading from Health Connect…</p>';
    judgedNow();
    html += failedNote();
    const have = METRICS.filter(m => has(m.id));
    for (const g of [...new Set(METRICS.map(m => m.group))]) {
      const list = have.filter(m => m.group === g);
      if (!list.length) continue;
      html += `<h2>${g}</h2><div class="group">` + list.map(m => {
        const days = data[m.id].days, last = days[days.length - 1], r = ranges.get(m.id), out = r && r.state !== 'in' && r.last === last;
        const n = m.kind === 'workout' && data[m.id].records.filter(x => key(new Date(x.t)) > plus(today(), -7)).length;
        return `<button class="row" data-show="metric" data-id="${m.id}"><span class="badge${out ? ' out' : ''}">${icon[m.id]}</span><span><span class="name">${m.name}</span>${m.kind === 'workout' ? `<span class="num"><b>${n}</b><i>in 7 days</i></span>` : big(m, last)}<span class="when${out ? ' out' : ''}">${relative(last.k)}${out ? `, ${r.state} usual` : ''}</span></span>${m.kind === 'workout' ? '' : spark(m, days, r)}</button>`;
      }).join('') + '</div>';
    }
    const none = METRICS.filter(m => !has(m.id) && !(data[m.id] && data[m.id].error));
    if (none.length) html += `<h2>Nothing recorded in 90 days</h2><div class="quiet">${none.map(m => `<button class="chip" data-show="metric" data-id="${m.id}">${icon[m.id]}${m.name}</button>`).join('')}</div>`;
    return html;
  }

  // ---- Insights ----
  const OUTCOMES = ['sleep', 'resting', 'hrv', 'steps'];
  const byKey = id => new Map(has(id) ? finished(metric(id), data[id].days).map(p => [p.k, p]) : []);
  function candidatePairs() {
    /* Each cause is a day -> true/false/undefined. Overnight outcomes are read the morning after. */
    const out = [], maps = Object.fromEntries(OUTCOMES.map(id => [id, byKey(id)])), first = plus(today(), -90);
    const add = (when, other, test, lag, ys, min = 10) => {
      for (const id of ys) {
        const a = [], b = [];
        for (const [k, p] of maps[id]) { const t = test(plus(k, -lag)); if (t !== undefined) (t ? a : b).push(p.v); }
        out.push({ when, other, y: id, a, b, min });
      }
    };
    const split = (id, f = p => p.v) => { // above or below your own median
      const m = byKey(id), mid = m.size ? Insights.median([...m.values()].map(f)) : 0;
      return [mid, k => m.has(k) ? f(m.get(k)) > mid : undefined];
    };
    const [sm, longNight] = split('sleep'), [st, bigDay] = split('steps');
    add(`after sleeping more than ${hm(sm)}`, 'after less sleep', longNight, 0, ['resting', 'hrv', 'steps']);
    add(`the morning after more than ${num(st, 0)} steps`, 'after fewer steps', bigDay, 1, ['sleep', 'resting', 'hrv']);
    const bed = p => { const d = new Date(p.s), h = d.getHours() + d.getMinutes() / 60; return h < 12 ? h + 24 : h; };
    const [bt, late] = split('sleep', bed);
    if (has('sleep')) add(`after falling asleep later than ${clock(+new Date(2000, 0, 1, Math.floor(bt % 24), Math.round(bt % 1 * 60)))}`, 'after an earlier night', late, 0, ['sleep', 'resting', 'hrv', 'steps']);
    if (has('workout')) {
      const w = new Set(data.workout.days.map(p => p.k)), from = data.workout.days[0].k;
      add('the morning after a workout', 'after no workout', k => k < from ? undefined : w.has(k), 1, ['sleep', 'resting', 'hrv']);
    }
    const used = Object.keys(S.tags).filter(k => k >= first && tagsOn(k).length).sort();
    for (const t of new Set(used.flatMap(tagsOn))) {
      const on = k => k < used[0] ? undefined : tagsOn(k).includes(t);
      add(`the morning after “${t}”`, 'after other days', on, 1, ['sleep', 'resting', 'hrv'], 5);
      add(`on “${t}” days`, 'on other days', on, 0, ['steps'], 5);
    }
    return out;
  }
  function dots(m, a, b) { // every day as a dot, so the overlap is visible too
    const W = 320, all = [...a, ...b], lo = Math.min(...all), hi = Math.max(...all), x = v => 6 + (v - lo) / ((hi - lo) || 1) * (W - 12);
    const row = (vs, y, col) => vs.map(v => `<circle cx="${x(v).toFixed(1)}" cy="${y}" r="5" fill="var(${col})" opacity=".32"/>`).join('') + `<rect x="${x(Insights.mean(vs)) - 2}" y="${y - 12}" width="4" height="24" rx="2" fill="var(--ink)"/>`;
    return `<svg class="strips" viewBox="0 0 ${W} 60" width="100%" aria-hidden="true">${row(a, 14, '--primary')}${row(b, 46, '--outline')}</svg>`;
  }
  const cap = s => s[0].toUpperCase() + s.slice(1);
  function connectionCards() {
    const pairs = candidatePairs(), tested = pairs.filter(p => p.a.length >= p.min && p.b.length >= 10), found = Insights.connections(pairs).slice(0, 5);
    if (!tested.length) return `<div class="card"><h3>Not enough history yet</h3><p class="sub" style="margin-top:6px">This compares days with and without something, like workouts or short nights. It needs at least 10 of each${status.granted.includes('READ_HEALTH_DATA_HISTORY') ? '' : ', and Android only shares 30 days until you allow older records'}.</p>${status.granted.includes('READ_HEALTH_DATA_HISTORY') ? '' : '<button class="link" data-do="history">Allow older records</button>'}</div>`;
    const cards = found.map(p => {
      const m = metric(p.y), word = p.y === 'sleep' ? (p.ma > p.mb ? 'longer' : 'shorter') : (p.ma > p.mb ? 'higher' : 'lower');
      return `<div class="card"><h3>${m.name} ${m.id === 'steps' ? 'are' : 'is'} ${word} ${esc(p.when)}</h3><div class="versus"><div><small>${esc(cap(p.when))}</small><b>${withUnit(m, { v: p.ma })}</b></div><div><small>${cap(p.other)}</small><b>${withUnit(m, { v: p.mb })}</b></div></div>${dots(m, p.a, p.b)}<p class="sub">${p.a.length} days against ${p.b.length}. Each dot is a day, and the mark is the average.</p></div>`;
    }).join('');
    return (cards || `<div class="card"><h3>Nothing stands out</h3><p class="sub" style="margin-top:6px">None of the ${tested.length} comparisons checked showed a clear difference. Tagging your days gives it more to look for.</p></div>`) +
      `<p class="about">Baseline checked ${tested.length} comparisons over the last 90 days and shows only the clear ones. They’re patterns, not proof: something else may explain them.</p>`;
  }
  function recap() {
    const ids = ['steps', 'sleep', 'workout', 'resting', 'hrv', 'weight'].filter(has), rows = [];
    for (const id of ids) {
      const m = metric(id), end = m.kind === 'sum' ? plus(today(), -1) : today(), a0 = plus(end, -6), b0 = plus(end, -13);
      const now = data[id].days.filter(p => p.k >= a0 && p.k <= end), was = data[id].days.filter(p => p.k >= b0 && p.k < a0);
      let v, d, same;
      if (id === 'workout') {
        const n = l => data[id].records.filter(r => l.some(p => p.k === key(new Date(r.t)))).length;
        if (!now.length && !was.length) continue;
        v = `${n(now)} session${n(now) === 1 ? '' : 's'}`; d = n(now) - n(was); same = !d; d = String(Math.abs(d)); rows.push([m, v, n(now) > n(was), same, d]); continue;
      }
      if (now.length < 2 || was.length < 2) continue;
      const x = mean(now.map(p => p.v)), y = mean(was.map(p => p.v)), u = m.u();
      const diff = m.kind === 'sleep' ? hm(Math.abs(x - y)).replace(/^0h 0?/, '') : num(Math.abs(u.to(x) - u.to(y)), u.dp);
      rows.push([m, `${withUnit(m, { v: x })}`, x > y, text(m, { v: x }) === text(m, { v: y }), diff]);
    }
    if (!rows.length) return '<div class="card"><p class="sub">This fills in once you have two weeks with readings.</p></div>';
    return `<div class="group">${rows.map(([m, v, up, same, d]) => `<button class="recap" data-show="metric" data-id="${m.id}">${icon[m.id]}<span>${v}<small>${m.name}${m.kind === 'workout' ? '' : ', daily average'}</small></span><span class="delta${same ? ' same' : ''}" aria-label="${same ? 'no change' : `${up ? 'up' : 'down'} ${d}`}">${same ? 'Same' : `${up ? icon.up : icon.down}${d}`}</span></button>`).join('')}</div>`;
  }
  function expData(x) {
    const m = metric(x.metric), days = has(m.id) ? finished(m, data[m.id].days) : [], end = plus(x.start, x.days);
    const pull = (a, b) => days.filter(p => p.k >= a && p.k < b).map(p => p.v);
    return Insights.experiment(pull(plus(x.start, -x.days), x.start), pull(x.start, end));
  }
  function expCard(x) {
    const m = metric(x.metric), gone = Math.round((day(today()) - day(x.start)) / 864e5), done = gone >= x.days;
    if (done && !x.result && loadedAt) { const r = expData(x); if (r) { x.result = r; keep(); } } // keep it once the readings age out
    const r = x.result || expData(x), diff = r && r.during - r.before;
    const said = !r ? (done ? 'There weren’t enough readings to compare. It needs 4 days before and 4 during.' : 'The comparison appears after 4 days of readings.')
      : !r.clear ? `${done ? 'No clear difference.' : 'No clear difference so far.'} The change is within your normal day-to-day variation.`
      : `${m.name} ${done ? 'was' : 'is'} clearly ${m.kind === 'sleep' ? (diff > 0 ? 'longer' : 'shorter') : diff > 0 ? 'higher' : 'lower'}${done ? '' : ' so far'}. Other things may have changed too, so repeat it to be surer.`;
    return `<div class="card"><div class="cardhead" style="margin:0"><div><h3>${esc(x.name)}</h3><p class="sub">${done ? `Finished ${short(plus(x.start, x.days - 1))}` : `Day ${gone + 1} of ${x.days}`}, watching ${m.name.toLowerCase()}</p></div><button class="icon" style="margin:-10px -10px 0 0" data-do="end-exp" data-id="${x.id}" aria-label="Delete this experiment">${icon.bin}</button></div>
      ${done ? '' : `<div class="progress"><i style="width:${Math.max(4, (gone + 1) / x.days * 100)}%"></i></div>`}${r ? `<div class="versus"><div><small>${done ? 'During' : 'So far'} (${r.nd} days)</small><b>${withUnit(m, { v: r.during })}</b></div><div><small>Before (${r.nb} days)</small><b>${withUnit(m, { v: r.before })}</b></div></div>` : ''}<p class="sub" style="margin-top:12px">${said}</p></div>`;
  }
  function insights() {
    let html = tabHead('Insights');
    if (!loadedAt) return html + '<p class="say">Reading from Health Connect…</p>';
    return html + `<h2 style="margin-top:0">This week against last week</h2>${recap()}<h2>Your experiments</h2>` +
      (S.exps.length ? S.exps.map(expCard).join('') : '<div class="card"><h3>Test something on yourself</h3><p class="sub" style="margin-top:6px">Pick one change, like no caffeine after 2 PM, and one thing to watch. Baseline compares it with the same number of days before.</p></div>') +
      `<button class="btn plain" style="margin-top:4px" data-do="new-exp">${icon.plus}New experiment</button><h2>What goes together</h2>${connectionCards()}`;
  }
  function expSheet() {
    const list = METRICS.filter(m => !NO_RANGE.has(m.id) && m.kind !== 'bp' && has(m.id));
    if (!list.length) return toast('You need some readings first.');
    openWith(`<h2 id="sheet-title">New experiment</h2><form data-form="exp" novalidate><label>What will you change?<input name="name" maxlength="60" autocomplete="off" placeholder="No caffeine after 2 PM"></label><label>What should Baseline watch?<select name="metric">${list.map(m => `<option value="${m.id}"${m.id === 'sleep' ? ' selected' : ''}>${m.name}</option>`).join('')}</select></label><div class="two"><label>First day<input type="date" name="start" value="${today()}"></label><label>Length<select name="days"><option value="7">1 week</option><option value="14" selected>2 weeks</option><option value="28">4 weeks</option></select></label></div><div class="err" role="alert"></div><button class="btn" style="margin-top:4px">Start</button></form>`);
  }
  function tagSheet() {
    openWith(`<h2 id="sheet-title">Your own tags</h2><form data-form="tag" novalidate><label>New tag<input name="tag" maxlength="24" autocomplete="off" placeholder="Creatine, leg day, cold shower"></label><div class="err" role="alert"></div><button class="btn" style="margin-top:4px">Add and tag ${tagDay ? 'yesterday' : 'today'}</button></form>${S.custom.length ? `<h2 style="font-size:15px;margin:20px 0 4px">Tap to remove</h2><div class="chips" style="margin-top:8px">${S.custom.map(t => `<button class="chip" data-do="drop-tag" data-id="${esc(t)}">${icon.close}${esc(t)}</button>`).join('')}</div>` : ''}`);
  }
  function toggleTag(t, k = plus(today(), tagDay)) {
    const on = tagsOn(k), next = on.includes(t) ? on.filter(q => q !== t) : [...on, t];
    if (next.length) S.tags[k] = next; else delete S.tags[k];
    keep();
    if ($('#tagcard')) $('#tagcard').innerHTML = tagCard();
  }
  function saveForm(form) {
    const f = new FormData(form), fail = s => { form.querySelector('.err').textContent = s; };
    if (form.dataset.form === 'tag') {
      const t = f.get('tag').trim();
      if (!t) return fail('Type a name for the tag.');
      const known = [...TAGS, ...S.custom].find(q => q.toLowerCase() === t.toLowerCase());
      if (!known) S.custom.push(t);
      if (!tagsOn(plus(today(), tagDay)).includes(known || t)) toggleTag(known || t);
      return closeSheet();
    }
    const name = f.get('name').trim(), start = f.get('start');
    if (!name) return fail('Say what you’ll change.');
    if (!start) return fail('Pick the first day.');
    if (start > today()) return fail('The first day can’t be in the future.');
    if (start < plus(today(), -45)) return fail('Pick a day in the last 45 days, so there’s something to compare with.');
    S.exps.unshift({ id: Date.now().toString(36), name, metric: f.get('metric'), start, days: Number(f.get('days')) });
    keep(); closeSheet(); render();
  }
  async function pour(litres) {
    const t = Date.now();
    try {
      const { id } = await call('insert', 'water', { t: t - 1000, e: t, v: litres });
      const again = async () => { data.water = { ...data.water, ...await load(metric('water'), plus(today(), -90), plus(today(), 1)) }; if ($('#watercard')) $('#watercard').innerHTML = waterCard(); };
      await again();
      toast(`Logged ${withUnit(metric('water'), { v: litres })} of water.`, id && ['Undo', async () => { try { await call('delete', 'water', { id }); await again(); toast('Removed.'); } catch (e) { toast(`Couldn’t undo: ${e.message}`); } }]);
    } catch (e) { toast(`Couldn’t save: ${e.message}`); }
  }

  // Today's running total isn't comparable with finished days.
  const finished = (m, days) => { const a = m.kind === 'sum' ? days.filter(p => p.k < today()) : days; return a.length ? a : days; };
  // ---- detail screen: one long timeline you swipe through ----
  // per: slots on screen, step: days per slot (0 = calendar month), total: slots to load
  const RANGES = {
    D: { name: 'Day' }, W: { name: 'Week', per: 7, step: 1, total: 91 }, M: { name: 'Month', per: 30, step: 1, total: 360 },
    H: { name: '6 mo', per: 26, step: 7, total: 104 }, Y: { name: 'Year', per: 12, step: 0, total: 48 },
  };
  let det = null; // {id, range, day, points, days, records, start, slots, sel, fromEnd}
  const isBars = m => ['sum', 'sleep', 'workout'].includes(m.kind);
  const hasDay = m => ['sum', 'heart', 'sleep'].includes(m.kind);
  const hour = h => new Date(2000, 0, 1, h % 24).toLocaleTimeString(undefined, { hour: 'numeric' });
  const monthNo = k => Number(k.slice(0, 4)) * 12 + Number(k.slice(5, 7)) - 1;
  const slotOf = (d, k) => d.step ? Math.floor(Math.round((day(k) - day(d.start)) / 864e5) / d.step) : monthNo(k) - monthNo(d.start);
  const slotDay = (d, i) => { // first day in slot i
    if (d.step) return plus(d.start, i * d.step);
    const n = monthNo(d.start) + i; return `${Math.floor(n / 12)}-${pad(n % 12 + 1)}-01`;
  };
  const Phase = { 1: 0, 3: 0, 7: 0, 6: 1, 4: 2, 2: 2, 5: 3 }; // sleep stage -> lane

  function openRange(range, dayKey) {
    det = { id: det.id, range, day: dayKey || today(), points: [], days: [], busy: true, sel: null, fromEnd: 0 };
    render();
    return loadDetail();
  }
  async function loadDetail() {
    const d = det, m = metric(d.id), R = RANGES[d.range], token = d.token = {};
    let next;
    try {
      if (!can('READ', m)) throw new Error('Baseline doesn’t have permission to read this.');
      if (d.range === 'D' && m.kind === 'sleep') {
        const { days } = await load(m, plus(today(), -90), plus(today(), 1));
        const night = days.find(p => p.k === d.day) || (d.anyNight === undefined && days[days.length - 1]) || null;
        next = { nights: days.map(p => p.k), night, day: night ? night.k : d.day, points: [], days: night ? [night] : [], anyNight: true };
      } else if (d.range === 'D') {
        let points = (await call('hourly', m.id, { day: d.day })).points.filter(p => p.v > 0);
        if (m.raw) {
          const { sources } = await call('sources', m.id, { from: d.day, to: plus(d.day, 1), hourly: true });
          const total = s => Object.values(s.sums).reduce((a, b) => a + b, 0);
          const top = sources.sort((a, b) => total(b) - total(a))[0];
          if (top && total(top) > points.reduce((s, p) => s + p.v, 0) * 1.001) points = Object.entries(top.sums).map(([k, v]) => ({ k: Number(k), v })).filter(p => p.v > 0).sort((a, b) => a.k - b.k);
        }
        next = { points: points.map(p => ({ ...p, x: p.k, label: `${hour(p.k)} – ${hour(p.k + 1)}` })), days: [], slots: 24, per: 24 };
      } else {
        const now = today(), first = R.step ? plus(now, 1 - R.total * R.step) : slotDay({ step: 0, start: now }, 1 - R.total);
        const got = await load(m, first, plus(now, 1));
        const base = { start: first, step: R.step };
        // Don't make people scroll through years of nothing: start at the first reading, in whole screens.
        const used = got.days.length ? R.total - slotOf(base, got.days[0].k) : 0;
        const slots = Math.min(Math.ceil(Math.max(used, 1) / R.per) * R.per, Math.floor(R.total / R.per) * R.per);
        base.start = slotDay(base, R.total - slots);
        const days = got.days.filter(p => p.k >= base.start), groups = new Map();
        for (const p of R.step === 1 ? days : finished(m, days)) { const i = slotOf(base, p.k); if (!groups.has(i)) groups.set(i, []); groups.get(i).push(p); }
        const points = [...groups].map(([x, a]) => {
          if (R.step === 1) return { ...a[0], x, label: show(a[0].k, { weekday: 'long', month: 'short', day: 'numeric' }) };
          const k = slotDay(base, x), p = { x, k, v: mean(a.map(q => q.v)), label: R.step ? `Average, ${short(k)} – ${short(plus(k, 6))}` : `Average, ${show(k, { month: 'long', year: 'numeric' })}` };
          if (a[0].v2 != null) p.v2 = mean(a.map(q => q.v2));
          if (a[0].lo != null) { p.lo = Math.min(...a.map(q => q.lo)); p.hi = Math.max(...a.map(q => q.hi)); }
          if (m.kind === 'sleep') for (const [s] of STAGES) p[s] = mean(a.map(q => q[s]));
          return p;
        });
        let records = got.records || null;
        if (m.records) records = (await call('records', m.id, { from: base.start, to: plus(now, 1) })).records.sort((a, b) => b.t - a.t);
        next = { ...base, points, days, records, slots, per: R.per };
      }
      next.error = null;
    } catch (e) { next = { points: [], days: [], records: null, error: e.message }; }
    if (det !== d || d.token !== token) return;
    Object.assign(d, next, { busy: false, limit: 10, sel: null });
    if (current().name === 'metric') render();
  }

  function ticks(lo, hi, zero) {
    if (zero) lo = 0;
    if (hi - lo < 1e-9) { hi += 1; if (!zero) lo -= 1; }
    const raw = (hi - lo) / 3, mag = 10 ** Math.floor(Math.log10(raw));
    const s = [1, 2, 2.5, 5, 10].map(k => k * mag).find(k => k >= raw);
    const a = [];
    for (let v = Math.floor(lo / s + 1e-9) * s; ; v += s) { a.push(+v.toPrecision(10)); if (v >= hi - 1e-9) break; }
    return a;
  }
  const CH = { h: 270, top: 14, bottom: 40, axis: 46 };
  const usualFor = (m, d) => d.step === 1 && data[m.id] ? usual(m, data[m.id].days) : null;
  const outside = (p, r) => r && (p.v > r.hi || p.v < r.lo);

  function view0(d) { // slots on screen right now
    const s = $('#scroller');
    if (!s || !d.sw || d.range === 'D') return [0, d.slots || 24];
    const a = Math.max(0, Math.min(d.slots - d.per, Math.round(s.scrollLeft / d.sw)));
    return [a, a + d.per];
  }
  function draw() {
    const d = det, m = metric(d.id), box = $('#scroller');
    if (!box) return;
    if (d.night) return void ($('#plot').outerHTML = `<svg id="plot" width="${box.clientWidth}" height="${CH.h}" role="img" aria-label="Sleep stages">${hypnogram(d.night, box.clientWidth, CH.h - 26, true)}</svg>`);
    if (!d.slots) return;
    const W = box.clientWidth || 300, sw = d.sw = W / d.per, bottom = CH.h - CH.bottom, ih = bottom - CH.top;
    const [a, b] = view0(d), r = usualFor(m, d), c = m.kind === 'sleep' ? v => v : m.u().to, bars = isBars(m);
    const seen = d.points.filter(p => p.x >= a && p.x < b), src = seen.length ? seen : d.points;
    const vals = src.flatMap(p => m.kind === 'heart' ? [p.lo ?? p.v, p.hi ?? p.v] : [p.v, p.v2]).filter(v => v != null).map(c);
    if (r && vals.length) { vals.push(c(r.lo), c(r.hi)); if (r.lo2) vals.push(c(r.lo2), c(r.hi2)); }
    const tk = vals.length ? ticks(Math.min(...vals), Math.max(...vals), bars) : [];
    const y0 = tk[0] ?? 0, y1 = tk[tk.length - 1] ?? 1, yy = t => CH.top + (y1 - t) / (y1 - y0) * ih, y = v => yy(c(v)), x = i => (i + .5) * sw;
    const dp = Math.max(0, ...tk.map(t => (String(t).split('.')[1] || '').length));

    // fixed layer: grid and usual range stay put while the data slides over them
    const band = (lo, hi) => `<rect width="${W}" y="${y(hi)}" height="${Math.max(3, y(lo) - y(hi))}" fill="var(--band)"/>`;
    $('#under').innerHTML = (r && tk.length ? band(r.lo, r.hi) + (r.lo2 ? band(r.lo2, r.hi2) : '') : '') +
      tk.map(t => `<line x2="${W}" y1="${yy(t)}" y2="${yy(t)}" stroke="var(--line)"/>`).join('');
    $('#axis').innerHTML = tk.map(t => `<text x="8" y="${yy(t) + 4.5}">${y1 >= 1e4 && t ? num(t / 1e3, t % 1e3 ? 1 : 0) + 'k' : num(t, dp)}</text>`).join('');

    let s = '';
    if (d.sel) s += `<rect x="${d.sel.x * sw}" width="${sw}" y="0" height="${CH.h}" rx="${Math.min(8, sw / 3)}" fill="var(--pick)"/>`;
    for (let i = 0; i < d.slots; i++) s += slotLabel(d, i, x(i), bottom);
    if (d.step === 1) for (const k of Object.keys(S.tags)) if (k >= d.start && slotOf(d, k) < d.slots) s += `<circle cx="${x(slotOf(d, k))}" cy="6" r="${d.per > 7 ? 3 : 4}" fill="none" stroke="var(--ink)" stroke-width="2"/>`;
    const w = Math.max(3, Math.min(28, sw * .62)), fade = p => d.sel && d.sel.x !== p.x ? ' opacity=".4"' : '';
    const pill = (p, lo, hi, col, width = w) => { const t = y(hi), h = Math.max(width, y(lo) - t); return `<rect x="${x(p.x) - width / 2}" width="${width}" y="${t}" height="${h}" rx="${width / 2}" fill="var(${col})"${fade(p)}/>`; };
    const dot = (p, v, rad, out) => `<circle cx="${x(p.x)}" cy="${y(v)}" r="${rad}" fill="var(${out ? '--mark' : '--data'})" stroke="var(--bg)" stroke-width="2"${fade(p)}/>`;
    if (bars) for (const p of d.points) {
      const top = y(p.v), h = Math.max(2, bottom - top), q = Math.min(w / 2, 7, h), left = x(p.x) - w / 2;
      const shape = `M${left} ${bottom}V${bottom - h + q}q0 ${-q} ${q} ${-q}h${w - 2 * q}q${q} 0 ${q} ${q}V${bottom}z`;
      if (m.kind !== 'sleep' || p.v - p.other < .01) { s += `<path d="${shape}" fill="var(--data)"${fade(p)}/>`; continue; }
      let base = 0; const id = `c${p.x}`;
      s += `<clipPath id="${id}"><path d="${shape}"/></clipPath><g clip-path="url(#${id})"${fade(p)}>`;
      for (const [k, , col] of STAGES) { if (!(p[k] > .01)) continue; const lo = y(base), hi = y(base += p[k]); s += `<rect x="${left}" width="${w}" y="${hi}" height="${Math.max(1, lo - hi - 1.5)}" fill="var(${col})"/>`; }
      s += '</g>';
    } else if (m.kind === 'heart') for (const p of d.points) {
      const cw = Math.min(w, 14);
      s += pill(p, p.lo ?? p.v, p.hi ?? p.v, '--past', cw) + `<rect x="${x(p.x) - cw / 2 - 1}" width="${cw + 2}" y="${y(p.v) - 2}" height="4" rx="2" fill="var(--ink)"${fade(p)}/>`;
    } else if (m.kind === 'bp') for (const p of d.points) {
      const cw = Math.min(w, 12), out = r && r.lo2 && (outside(p, r) || p.v2 > r.hi2 || p.v2 < r.lo2);
      s += pill(p, p.v2, p.v, out ? '--mark' : '--data', cw);
    } else {
      s += `<path d="${curve(d.points.map(p => [x(p.x), y(p.v)]))}" fill="none" stroke="var(--data)" stroke-width="2.5" stroke-linecap="round"${d.sel ? ' opacity=".4"' : ''}/>`;
      const all = d.per <= 12 || seen.length < 12;
      s += d.points.map((p, i) => all || outside(p, r) || (d.sel && d.sel.x === p.x) || i === d.points.length - 1 ? dot(p, p.v, all ? 5 : 4.5, outside(p, r)) : '').join('');
    }
    $('#plot').setAttribute('width', d.slots * sw);
    $('#plot').innerHTML = s;
  }
  function slotLabel(d, i, cx, bottom) {
    const at = (t, dx = 0, cls = '', dy = 18, anchor = 'middle') => `<text x="${cx + dx}" y="${bottom + dy}" text-anchor="${anchor}" class="${cls}">${t}</text>`;
    if (d.range === 'D') return i % 6 ? '' : at(hour(i), -d.sw / 2, '', 18, 'start');
    const k = slotDay(d, i), now = k === today() ? 'now' : '';
    if (d.range === 'W') return at(show(k, { weekday: 'short' }), 0, now) + at(Number(k.slice(8)), 0, now || 'soft', 34);
    if (d.range === 'M') return day(k).getDay() === 1 ? at(short(k), 0, '', 18, i > d.slots - 3 ? 'end' : i < 2 ? 'start' : 'middle') : '';
    const y = k.slice(0, 4), first = !i || slotDay(d, i - 1).slice(0, 7) !== k.slice(0, 7);
    if (!first || (d.range === 'H' && (!i && slotDay(d, 2).slice(0, 7) !== k.slice(0, 7) || i > d.slots - 2))) return '';
    return at(show(k, { month: 'short' }), 0, '', 18) + (k.slice(5, 7) === '01' ? at(y, 0, 'soft', 34) : '');
  }
  function curve(pts) { // smooth line that never overshoots the readings
    if (pts.length < 2) return pts.length ? `M${pts[0]}h.01` : '';
    const n = pts.length, sl = [], t = [];
    for (let i = 0; i < n - 1; i++) sl.push((pts[i + 1][1] - pts[i][1]) / (pts[i + 1][0] - pts[i][0]));
    for (let i = 0; i < n; i++) t.push(!i ? sl[0] : i === n - 1 ? sl[n - 2] : sl[i - 1] * sl[i] <= 0 ? 0 : 2 * sl[i - 1] * sl[i] / (sl[i - 1] + sl[i]));
    const f = v => v.toFixed(1);
    let s = `M${f(pts[0][0])} ${f(pts[0][1])}`;
    for (let i = 0; i < n - 1; i++) { const [x0, a] = pts[i], [x1, b] = pts[i + 1], h = (x1 - x0) / 3; s += `C${f(x0 + h)} ${f(a + t[i] * h)} ${f(x1 - h)} ${f(b - t[i + 1] * h)} ${f(x1)} ${f(b)}`; }
    return s;
  }
  function hypnogram(p, W, H, labels) { // the night as it happened: awake on top, deep at the bottom
    const segs = [...(p.segs || [])].sort((a, b) => a[1] - b[1]), t0 = p.s, t1 = p.e, staged = segs.some(s => s[0] !== 2);
    const LANES = [['Awake', '--other'], ['REM', '--rem'], ['Light', '--light'], ['Deep', '--deep']];
    const top = labels ? 6 : 0, lh = (H - top) / 4, x = t => (t - t0) / (t1 - t0) * W, bh = lh * (labels ? .62 : .8);
    let s = '', prev = null;
    if (!staged) s = `<rect width="${W}" y="${top + H / 2 - 20}" height="40" rx="10" fill="var(--data)"/>`;
    else {
      if (labels) for (let i = 0; i < 4; i++) s += `<line x2="${W}" y1="${top + lh * (i + 1)}" y2="${top + lh * (i + 1)}" stroke="var(--line)"/>`;
      for (const [type, a, b] of segs) {
        const l = Phase[type]; if (l === undefined) continue;
        const cy = top + lh * (l + .5), xa = x(a), xb = x(b);
        if (prev !== null && prev !== l && labels) s += `<line x1="${xa}" x2="${xa}" y1="${top + lh * (prev + .5)}" y2="${cy}" stroke="var(--other)" stroke-width="1.5" opacity=".6"/>`;
        prev = l;
        s += `<rect x="${xa}" width="${Math.max(2, xb - xa)}" y="${cy - bh / 2}" height="${bh}" rx="${Math.min(labels ? 5 : 3, (xb - xa) / 2)}" fill="var(${LANES[l][1]})"/>`;
      }
    }
    if (labels) {
      $('#axis').innerHTML = staged ? LANES.map(([n], i) => `<text x="6" y="${top + lh * (i + .5) + 4}">${n}</text>`).join('') : '';
      const step = t1 - t0 > 6 * 36e5 ? 2 : 1, h = new Date(t0); h.setMinutes(0, 0, 0);
      for (h.setHours(h.getHours() + 1); +h < t1; h.setHours(h.getHours() + step)) if (x(+h) > 14 && x(+h) < W - 18) s += `<text x="${x(+h)}" y="${H + 20}" text-anchor="middle">${hour(h.getHours())}</text>`;
    }
    return s;
  }

  function windowOf(d) { // days and dates on screen
    if (d.range === 'D' || !d.slots) return { days: d.days, from: d.day, to: d.day };
    const [a, b] = view0(d), from = slotDay(d, a), end = plus(slotDay(d, b), -1), to = end > today() ? today() : end;
    return { days: d.days.filter(p => p.k >= from && p.k <= to), from, to };
  }
  function heroHtml() {
    const d = det, m = metric(d.id), w = windowOf(d), year = k => k.slice(0, 4) !== today().slice(0, 4) ? `, ${k.slice(0, 4)}` : '';
    const out = (what, value, when, extra = '') => `<p>${what}</p>${value}<p class="when">${when}</p>${extra}`;
    if (d.sel) {
      const p = d.sel, extra = d.step === 1 && hasDay(m) ? `<button class="tonal" data-do="open-day" data-id="${p.k}">${m.kind === 'sleep' ? 'See this night' : 'Hour by hour'}</button>` : '';
      return out(d.step === 1 ? m.name : d.range === 'D' ? 'This hour' : 'Average', big(m, p), p.label.replace('Average, ', '') + (d.step === 1 && tagsOn(p.k).length ? `<br>${tagsOn(p.k).map(esc).join(', ')}` : '') + (m.kind === 'heart' && p.lo != null ? `<br>${num(p.lo, 0)} to ${num(p.hi, 0)} bpm` : ''), extra);
    }
    const when = d.range === 'D' ? (d.day === today() || d.day === plus(today(), -1) ? relative(d.day) : show(d.day, { weekday: 'long', month: 'short', day: 'numeric' }) + year(d.day))
      : d.range === 'Y' ? `${show(w.from, { month: 'short', year: 'numeric' })} – ${show(w.to, { month: 'short', year: 'numeric' })}` : `${short(w.from)} – ${short(w.to)}${year(w.to)}`;
    const none = '<span class="num"><b>–</b></span>';
    if (d.busy) return out('Loading', none, when);
    if (d.night) return out('Time asleep', big(m, d.night), `${when}, ${clock(d.night.s)} – ${clock(d.night.e)}`);
    const src = d.range === 'D' ? d.points : finished(m, w.days);
    if (!src.length) return out('No readings', none, when);
    if (d.range === 'D' && m.kind === 'sum') return out('Total', big(m, { v: src.reduce((s, p) => s + p.v, 0) }), when);
    if (m.kind === 'workout') { const n = d.records.filter(q => inWindow(m, q, w)).length; return out('Workouts', `<span class="num"><b>${n}</b><i>${hm(src.reduce((s, p) => s + p.v, 0) / 60)} total</i></span>`, when); }
    if (m.id === 'height') return out('Latest', big(m, src[src.length - 1]), when);
    const p = { v: mean(src.map(q => q.v)) };
    if (m.kind === 'bp') p.v2 = mean(src.map(q => q.v2));
    return out(d.range === 'D' ? 'Average' : m.kind === 'sleep' ? 'Average night' : 'Daily average', big(m, p), when);
  }
  const inWindow = (m, q, w) => { const k = key(new Date(m.kind === 'sleep' ? q.e : q.t)); return k >= w.from && k <= w.to; };
  function lowerHtml() { // everything under the chart that depends on what's on screen
    const d = det, m = metric(d.id), w = windowOf(d), r = usualFor(m, d);
    let html = '';
    if (m.kind === 'sleep' && w.days.length) {
      const src = w.days, avg = {}; for (const [k] of STAGES) avg[k] = mean(src.map(p => p[k]));
      if (src.some(p => p.v - p.other > .01)) html += stageLegend(avg);
    }
    if (r) html += `<div class="legend"><span style="--c:var(--band)">Your usual range, ${usualText(m, r)}${unit(m) === '%' ? '' : ' '}${unit(m)}</span>${!isBars(m) && m.kind !== 'heart' ? '<span style="--c:var(--mark)">Outside it</span>' : ''}</div>`;
    if (d.step === 1 && Object.keys(S.tags).some(k => k >= w.from && k <= w.to)) html += '<div class="legend"><span class="ringed">Tagged day (tap it to see the tags)</span></div>';
    if (d.error) html += `<div class="note err">${esc(d.error)}</div>`;
    const src = d.range === 'D' ? [] : finished(m, w.days);
    if (src.length > 1 && m.id !== 'height') {
      const s = [...src].sort((a, b) => a.v - b.v), a = s[0], b = s[s.length - 1];
      const cell = (n, p) => `<div><small>${n}</small><b>${withUnit(m, p)}</b><small>${show(p.k, { weekday: 'short', month: 'short', day: 'numeric' })}</small></div>`;
      html += `<div class="ends">${cell('Lowest', a)}${cell('Highest', b)}</div>`;
    }
    if (!d.busy && d.range !== 'D' && d.range !== 'W' && !status.granted.includes('READ_HEALTH_DATA_HISTORY')) {
      html += '<div class="note">Android hides other apps’ records from more than 30 days before you first gave access.<br><button class="link" data-do="history">Allow older records</button></div>';
    }
    if (d.records && d.range !== 'D') {
      const list = d.records.filter(q => inWindow(m, q, w));
      if (list.length) html += '<h2>Records</h2><div class="group">' + list.slice(0, d.limit).map(q => {
        const what = m.kind === 'workout' ? esc(q.title || EXERCISE[q.type] || 'Workout') : m.kind === 'sleep' ? `${clock(q.t)} – ${clock(q.e)}` : withUnit(m, q);
        const k = key(new Date(m.kind === 'sleep' ? q.e : q.t));
        const when = m.kind === 'sleep' ? relative(k) : `${relative(k)}, ${clock(q.t)}`;
        return `<div class="rec"><div class="num">${what}<small>${when}${m.kind === 'workout' ? `, ${num((q.e - q.t) / 6e4, 0)} min` : ''}, ${esc(SOURCES[q.src] || q.src)}</small></div>${q.own ? `<button class="icon" data-do="delete" data-id="${esc(q.id)}" aria-label="Delete this record">${icon.bin}</button>` : ''}</div>`;
      }).join('') + (list.length ? '</div>' : '');
      if (list.length > d.limit) html += `<button class="btn plain" data-do="more">Show ${Math.min(50, list.length - d.limit)} more</button>`;
    }
    return html;
  }
  const sourceName = p => SOURCES[p] || p;
  function sourceList(m) {
    const x = data[m.id];
    if (m.raw && x && x.rawError) return `<div class="note err">Couldn’t check individual apps, so this is Health Connect’s total only. ${esc(x.rawError)}</div>`;
    if (!m.raw || !x || !x.sources) return '';
    if (!x.sources.length) return `<h2>Which apps wrote this</h2><p>No app has written ${m.name.toLowerCase()} to Health Connect in the last 7 days.</p><p class="about" style="margin-top:8px">In Gadgetbridge, open Settings, External Integrations, Health Connect. Turn on the export, select your device, and turn on “Sync after device sync”, which is off by default.</p>`;
    return `<h2>What’s in Health Connect, last 7 days</h2><div class="group"><div class="rec"><div class="num">Health Connect’s combined total<small>${withUnit(m, { v: x.hcToday })} today</small></div></div>` + x.sources.map(s => `<div class="rec"><div class="num">${esc(sourceName(s.src))}<small>${withUnit(m, { v: s.sums[today()] || 0 })} today, ${text(m, { v: Object.values(s.sums).reduce((a, b) => a + b, 0) })} in 7 days<br>Latest ${relative(key(new Date(s.last))).toLowerCase()} at ${clock(s.last)}</small></div></div>`).join('') + '</div>' +
      `<p class="about" style="margin-top:8px">${x.filled ? 'On at least one day, one app recorded more than Health Connect’s combined total, so Baseline used that app’s number. To fix it for other apps too, add your watch’s app under App priority in Health Connect and move it to the top.' : 'If the wrong app is being counted, change App priority in Health Connect.'}<br><button class="link" data-do="manage">Open Health Connect</button></p>`;
  }
  function detail() {
    const d = det, m = metric(d.id);
    return head(m.name, true, m.write ? `<button class="icon" data-do="add" data-id="${m.id}" aria-label="Add ${m.name.toLowerCase()}">${icon.plus}</button>` : '') +
      `<div class="tabs">${Object.keys(RANGES).filter(k => k !== 'D' || hasDay(m)).map(k => `<button data-range="${k}" aria-pressed="${k === d.range}">${k === 'D' && m.kind === 'sleep' ? 'Night' : RANGES[k].name}</button>`).join('')}</div>
      <div class="hero" id="hero" aria-live="polite">${heroHtml()}</div>
      <div class="chart" id="chart"><svg id="under" aria-hidden="true"></svg><div id="scroller" tabindex="0" role="group" aria-label="${m.name} chart, scrolls sideways"><svg id="plot" height="${CH.h}" width="100%" role="img" aria-label="${m.name}"></svg></div><svg id="axis" aria-hidden="true"></svg></div>
      <div class="nav"><button class="tonal" data-page="-1">${icon.left}Earlier</button><button data-page="0" class="tonal latest">Latest</button><button class="tonal" data-page="1">Later${icon.right}</button></div>
      <div id="lower">${lowerHtml()}</div>${d.busy ? '' : sourceList(m)}<p class="about">${m.about}${d.step === 1 ? ' Your usual range is where 90% of the 28 days before your latest reading fell. It describes you and isn’t a medical target.' : ''}</p>`;
  }
  // ---- chart behaviour ----
  function navState() {
    const d = det, bs = [...document.querySelectorAll('.nav button')];
    if (!bs.length) return;
    let older, newer;
    if (d.range === 'D') {
      older = d.nights ? d.nights.some(k => k < d.day) : true;
      newer = d.nights ? d.nights.some(k => k > d.day) : d.day < today();
    } else { const [a, b] = view0(d); older = !!d.slots && a > 0; newer = !!d.slots && b < d.slots; }
    bs[0].disabled = !older; bs[1].style.visibility = newer ? '' : 'hidden'; bs[2].disabled = !newer;
  }
  function mount() { // after every render of the detail screen
    const s = $('#scroller'), d = det;
    if (!s) return;
    draw();
    if (d.sw && d.range !== 'D') { s.scrollLeft = s.scrollWidth - s.clientWidth - d.fromEnd * d.sw; draw(); refreshText(); }
    navState();
    let timer, frame;
    s.addEventListener('scroll', () => {
      if (det !== d || !d.sw || d.range === 'D') return;
      d.fromEnd = (s.scrollWidth - s.clientWidth - s.scrollLeft) / d.sw;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => { if ($('#scroller') === s) { $('#hero').innerHTML = heroHtml(); navState(); } });
      clearTimeout(timer);
      timer = setTimeout(() => { // settled: line up with a whole slot, rescale, update the rest
        if ($('#scroller') !== s) return;
        const want = Math.round(s.scrollLeft / d.sw) * d.sw;
        if (Math.abs(want - s.scrollLeft) > 1.5) return s.scrollTo({ left: want, behavior: 'smooth' });
        d.limit = 10; draw(); refreshText();
      }, 130);
    }, { passive: true });
  }
  function refreshText() { $('#hero').innerHTML = heroHtml(); $('#lower').innerHTML = lowerHtml(); navState(); }
  function pick(e) {
    const d = det, s = $('#scroller');
    if (!d.points.length || !d.sw) return;
    const i = (e.clientX - s.getBoundingClientRect().left + s.scrollLeft) / d.sw - .5;
    const p = d.points.reduce((a, b) => Math.abs(b.x - i) < Math.abs(a.x - i) ? b : a);
    const reach = Math.max(.75, 24 / d.sw); // at least a fingertip wide
    d.sel = Math.abs(p.x - i) > reach || (d.sel && d.sel.x === p.x) ? null : p;
    draw(); $('#hero').innerHTML = heroHtml();
  }
  function page(dir) {
    const d = det;
    if (d.range === 'D') {
      let k;
      if (d.nights) k = !dir ? d.nights[d.nights.length - 1] : dir < 0 ? d.nights.filter(q => q < d.day).pop() : d.nights.find(q => q > d.day);
      else k = !dir ? today() : plus(d.day, dir);
      return k && k <= today() ? openRange('D', k) : null;
    }
    const s = $('#scroller'), calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
    d.sel = null;
    s.scrollTo({ left: dir ? s.scrollLeft + dir * d.per * d.sw : s.scrollWidth, behavior: calm ? 'auto' : 'smooth' });
  }

  // ---- settings and privacy ----
  function settings() {
    const reads = METRICS.filter(m => can('READ', m)).length, imp = Units.imperial();
    return head('', true) + `<div class="large"><h1>Settings</h1></div><div class="group">
      <div class="set"><span>Units<small>${imp ? 'lb, mi, °F' : 'kg, km, °C'}</small></span><span class="seg"><button data-units="imperial" aria-pressed="${imp}">US</button><button data-units="metric" aria-pressed="${!imp}">Metric</button></span></div></div>
      <h2>Data</h2><div class="group">
      <button class="set" data-do="grant"><span>Permissions<small>Reading ${reads} of ${METRICS.length} types</small></span></button>
      <button class="set" data-do="manage"><span>Open Health Connect<small>Change access, pick which app wins when two overlap, or delete data</small></span></button>
      ${status.granted.includes('READ_HEALTH_DATA_HISTORY') ? '' : '<button class="set" data-do="history"><span>Allow older records<small>Android limits new apps to the last 30 days until you do this</small></span></button>'}
      <button class="set" data-do="export"><span>Export a year as CSV<small>Readings and day tags, in metric units. The file isn’t encrypted.</small></span></button></div>
      <h2>Getting data in</h2><div class="card"><p>Turn on Health Connect in your tracker’s app. Google Health, Garmin Connect, Gadgetbridge, Samsung Health and many others support it. Readings you add here go to Health Connect too, so other apps can pick them up.</p></div>
      <h2>About</h2><div class="group"><button class="set" data-show="privacy"><span>Privacy<small>What’s kept, and where</small></span></button></div>
      <p class="about">Baseline 2.0.0. Free software under the GNU GPL, version 3, with no warranty. Icons: Material Symbols, Apache License 2.0. Colours come from your wallpaper. Baseline is for keeping track and doesn’t diagnose anything.</p>`;
  }
  const privacy = () => head('Privacy', true) + `<div class="prose">
    <p>Baseline asks for health permissions so it can chart your readings and save the ones you type in. It uses them for nothing else.</p>
    <p>It doesn’t request Android’s internet permission, so it has no way to send anything to a server. There are no accounts, ads, analytics or crash reports.</p>
    <p>Your records stay in Health Connect, Android’s own health store. Baseline itself keeps your units, day tags and experiments on this phone, in its own private storage. Uninstalling the app deletes those.</p>
    <p>Data leaves the app in two ways, both up to you: when you export a CSV file, and when another app you’ve allowed reads Health Connect. Apps like Google Health may upload what they read, under their own policies.</p>
    <p>You can withdraw access at any time in Health Connect.</p></div>`;

  async function exportCsv() {
    toast('Collecting a year of data…');
    const cell = v => /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
    const base = { steps: 'steps', distance: 'm', energy: 'kcal', floors: 'floors', workout: 'min', sleep: 'h', water: 'L', weight: 'kg', height: 'm', temp: '°C', glucose: 'mmol/L' };
    const rows = ['date,measurement,value,diastolic,min,max,unit'], skipped = [];
    const f = v => v == null ? '' : String(+v.toFixed(3));
    for (const m of METRICS.filter(q => can('READ', q))) {
      try {
        const { days } = await load(m, plus(today(), -365), plus(today(), 1));
        for (const p of days) rows.push([p.k, cell(m.name), f(p.v), f(p.v2), m.kind === 'heart' ? f(p.lo) : '', m.kind === 'heart' ? f(p.hi) : '', base[m.id] || m.u().unit].join(','));
      } catch (e) { skipped.push(m.name.toLowerCase()); }
    }
    for (const k of Object.keys(S.tags).sort()) for (const t of tagsOn(k)) rows.push([k, 'Tag', cell(t), '', '', '', ''].join(','));
    if (rows.length === 1) return toast(skipped.length ? 'Health Connect didn’t return any data. Try again in a few minutes.' : 'There’s nothing to export yet.');
    if (skipped.length) toast(`Left out: ${skipped.join(', ')}. Health Connect refused to read them.`);
    Native.export(`baseline-${today()}.csv`, rows.join('\r\n') + '\r\n');
  }

  // ---- adding a reading ----
  const localInput = d => `${key(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  function openSheet(id) {
    const writable = METRICS.filter(m => m.write && can('WRITE', m));
    if (!writable.length) return toast('Allow Baseline to write to Health Connect first.'), Native.requestPermissions(false);
    if (id && !writable.some(m => m.id === id)) return toast('Baseline doesn’t have permission to write this.'), Native.requestPermissions(false);
    const m = id && metric(id), now = new Date();
    if (!m) {
      sheet.innerHTML = `<h2 id="sheet-title">Add a reading</h2><div class="pick">${writable.map(w => `<button data-do="add" data-id="${w.id}">${icon[w.id]}<span>${w.name}</span></button>`).join('')}</div>`;
    } else {
      const u = m.u(), when = (n, label, d) => `<label>${label}<input type="datetime-local" name="${n}" value="${localInput(d)}" required></label>`;
      const field = (n, label) => `<label>${label}<input name="${n}" inputmode="decimal" autocomplete="off" required></label>`;
      let f;
      if (m.kind === 'sleep') {
        const a = new Date(now), b = new Date(now); a.setDate(a.getDate() - 1); a.setHours(23, 0); b.setHours(7, 0);
        f = when('t', 'Fell asleep', a) + when('e', 'Woke up', b < now ? b : now);
      } else if (m.kind === 'workout') {
        f = `<label>Type<select name="type">${Object.entries(EXERCISE).sort((a, b) => a[1].localeCompare(b[1])).map(([k, n]) => `<option value="${k}"${k === '55' ? ' selected' : ''}>${n}</option>`).join('')}</select></label>` + when('t', 'Started', new Date(now - 36e5)) + field('min', 'Length in minutes');
      } else if (m.kind === 'bp') f = `<div class="two">${field('v', 'Systolic (top)')}${field('v2', 'Diastolic (bottom)')}</div>` + when('t', 'Measured', now);
      else f = field('v', `${m.name} (${u.unit})`) + when('t', m.id === 'water' ? 'Drank it' : 'Measured', now);
      sheet.innerHTML = `<h2 id="sheet-title">${m.name}</h2><form data-id="${m.id}" novalidate>${f}<div class="err" role="alert"></div><button class="btn" style="margin-top:4px">Save</button></form>`;
    }
    reveal();
  }
  function openWith(html) { sheet.innerHTML = html; reveal(); }
  function reveal() {
    $('#toast').classList.remove('on');
    sheet.hidden = scrim.hidden = false;
    const first = sheet.querySelector('input[inputmode],input[placeholder]') || sheet.querySelector('button,select,input');
    if (first) first.focus();
  }
  function closeSheet() { sheet.hidden = scrim.hidden = true; sheet.innerHTML = ''; }
  function parse(s) { // accepts 72.5 and 72,5
    s = s.trim();
    return /^-?\d+([.,]\d+)?$/.test(s) ? Number(s.replace(',', '.')) : NaN;
  }
  async function save(form) {
    const m = metric(form.dataset.id), f = new FormData(form), err = form.querySelector('.err'), u = m.u();
    const fail = s => { err.textContent = s; };
    const out = { t: new Date(f.get('t')).getTime() };
    if (!out.t) return fail('Enter a date and time.');
    if (out.t > Date.now()) return fail('That time is in the future.');
    const bounded = (raw, label) => {
      const v = u.from(parse(raw));
      if (Number.isNaN(v)) { fail(label === 'a value' ? 'Enter a number.' : `Enter a number for ${label}.`); return null; }
      if (v < m.min - 1e-9 || v > m.max + 1e-9) { fail(`Enter ${label} between ${num(u.to(m.min), u.dp)} and ${num(u.to(m.max), u.dp)} ${u.unit}.`); return null; }
      return v;
    };
    if (m.kind === 'sleep') {
      out.e = new Date(f.get('e')).getTime();
      if (!out.e) return fail('Enter when you woke up.');
      if (out.e > Date.now()) return fail('The wake-up time is in the future.');
      if (out.e <= out.t) return fail('The wake-up time has to be after you fell asleep.');
      if (out.e - out.t > 24 * 36e5) return fail('That’s more than 24 hours. Check the dates.');
    } else if (m.kind === 'workout') {
      const min = parse(f.get('min'));
      if (!(min > 0 && min <= 1440)) return fail('Enter a length between 1 and 1,440 minutes.');
      out.type = Number(f.get('type')); out.e = out.t + min * 6e4;
      if (out.e > Date.now()) return fail('That workout would end in the future. Check the start time.');
    } else {
      out.v = bounded(f.get('v'), m.kind === 'bp' ? 'systolic' : 'a value');
      if (out.v == null) return;
      if (m.kind === 'bp') {
        out.v2 = bounded(f.get('v2'), 'diastolic');
        if (out.v2 == null) return;
        if (out.v2 >= out.v) return fail('Systolic (top) should be higher than diastolic (bottom).');
        if (out.v2 > 180) return fail('Enter diastolic between 20 and 180 mmHg.');
        if (out.v > 200) return fail('Health Connect accepts systolic up to 200 mmHg.');
      }
      if (m.id === 'water') { out.e = out.t; out.t -= 1000; }
    }
    const btn = form.querySelector('.btn');
    btn.disabled = true;
    try {
      await call('insert', m.id, out);
      closeSheet(); toast(`${m.name} saved.`);
      await reload(true);
    } catch (e) { btn.disabled = false; fail(`Couldn’t save: ${e.message}`); }
  }
  let armed = null;
  async function remove(btn) {
    if (armed !== btn.dataset.id) { // two taps, because this can't be undone
      armed = btn.dataset.id;
      btn.style.color = 'var(--error)';
      return toast('Tap the bin again to delete this record for good.');
    }
    armed = null;
    try { await call('delete', det.id, { id: btn.dataset.id }); toast('Deleted.'); await reload(true); }
    catch (e) { toast(`Couldn’t delete: ${e.message}`); }
  }

  // ---- navigation ----
  const stack = [{ name: 'home' }];
  const current = () => stack[stack.length - 1];
  const TABS = [['home', 'Today', 'today'], ['explore', 'All data', 'explore'], ['insights', 'Insights', 'insights']];
  function render(arriving) {
    const name = current().name, blocked = name !== 'privacy' && name !== 'settings' && gate(), tabbed = !blocked && TABS.some(t => t[0] === name), bar = $('#tabs');
    view.innerHTML = blocked || { home, explore, insights, metric: detail, settings, privacy }[name]();
    view.classList.toggle('still', !arriving);
    if (arriving) { view.classList.remove('enter'); void view.offsetWidth; view.classList.add('enter'); }
    document.body.classList.toggle('tabbed', tabbed);
    bar.hidden = !tabbed;
    if (tabbed) {
      if (!bar.innerHTML) bar.innerHTML = TABS.map(([id, label]) => `<button class="tab" data-tab="${id}"></button>`).join('') + `<button class="fab" data-do="add" aria-label="Add a reading">${icon.plus}</button>`;
      for (const [id, label, ic] of TABS) {
        const b = bar.querySelector(`[data-tab=${id}]`), on = id === name;
        if (on === (b.getAttribute('aria-current') === 'page') && b.innerHTML) continue;
        b.innerHTML = `<span class="pill">${icon[on ? `${ic}On` : ic]}</span>${label}`;
        if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
      }
    }
    if (name === 'metric' && !blocked) mount();
  }
  function tab(name) {
    if (stack.length === 1 && current().name === name) return scrollTo({ top: 0, behavior: 'smooth' });
    stack.splice(0, stack.length, { name });
    render(true); scrollTo(0, 0);
  }
  function go(name, id) {
    current().scroll = scrollY;
    stack.push({ name, id });
    if (name === 'metric') { det = { id }; return scrollTo(0, 0), openRange(id === 'height' ? 'Y' : 'W'); }
    render(true); scrollTo(0, 0);
  }
  function back() {
    if (!sheet.hidden) { closeSheet(); return true; }
    if (stack.length === 1) { if (current().name === 'home') return false; tab('home'); return true; }
    stack.pop();
    render(); scrollTo(0, current().scroll || 0);
    return true;
  }
  let inflight = null; // resuming and a permission result often arrive together
  function reload(force) {
    const seen = Native.status();
    if (!force && inflight && inflight.seen === seen) return inflight.done;
    const mine = inflight = { seen };
    mine.done = reloadNow(seen).finally(() => { if (inflight === mine) inflight = null; });
    return mine.done;
  }
  async function reloadNow(seen) {
    status = JSON.parse(seen);
    if (!status.available) return render();
    const inDetail = current().name === 'metric';
    await Promise.all([refresh(), inDetail ? loadDetail() : null]);
    render();
  }
  let toastTimer;
let undo = null;
  function toast(s, action) { // action: [label, function]
    const t = $('#toast');
    undo = action ? action[1] : null;
    t.innerHTML = `<span>${esc(s)}</span>${action ? `<button data-do="undo">${esc(action[0])}</button>` : ''}`;
    t.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), action ? 7000 : 4000);
  }
  document.addEventListener('pointerdown', e => { // Material ripple
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    const box = b.getBoundingClientRect(), x = e.clientX - box.left, y = e.clientY - box.top, r = Math.hypot(Math.max(x, box.width - x), Math.max(y, box.height - y));
    const dot = document.createElement('span');
    dot.className = 'ripple'; dot.style.cssText = `left:${x - r}px;top:${y - r}px;width:${2 * r}px;height:${2 * r}px`;
    b.append(dot); setTimeout(() => dot.remove(), 500);
  });

  document.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (e.target === scrim) return closeSheet();
    if (!b && current().name === 'metric' && sheet.hidden && e.target.closest('#scroller')) return pick(e);
    if (!b || b.disabled) return;
    const { do: act, show: to, range, page: move, id, tab: toTab, units } = b.dataset;
    if (toTab) return tab(toTab);
    if (units) { S.units = Units.value = units; keep(); return render(); }
    if (to) return go(to, id);
    if (range) return openRange(range);
    if (move) return page(Number(move));
    if (act === 'open-day') return openRange('D', id);
    if (act === 'back') back();
    if (act === 'tag') toggleTag(id);
    if (act === 'tag-day') { tagDay = tagDay ? 0 : -1; $('#tagcard').innerHTML = tagCard(); }
    if (act === 'new-tag') tagSheet();
    if (act === 'drop-tag') { S.custom = S.custom.filter(t => t !== id); keep(); $('#tagcard').innerHTML = tagCard(); tagSheet(); }
    if (act === 'pour') pour(Number(id));
    if (act === 'undo') { const f = undo; undo = null; $('#toast').classList.remove('on'); if (f) f(); }
    if (act === 'new-exp') expSheet();
    if (act === 'end-exp') { const x = S.exps.find(q => q.id === id), at = S.exps.indexOf(x); S.exps.splice(at, 1); keep(); render(); toast('Experiment deleted.', ['Undo', () => { S.exps.splice(at, 0, x); keep(); render(); }]); }
    if (act === 'add') openSheet(id);
    if (act === 'grant') Native.requestPermissions(false);
    if (act === 'history') Native.requestPermissions(true);
    if (act === 'manage') Native.openHealthConnect();
    if (act === 'export') exportCsv();
    if (act === 'delete') remove(b);
    if (act === 'more') { det.limit += 50; $('#lower').innerHTML = lowerHtml(); }
  });
  document.addEventListener('submit', e => { e.preventDefault(); if (e.target.dataset.form) saveForm(e.target); else save(e.target); });
  // Day view has nothing to scroll, so a sideways swipe changes the day.
  let touch = null;
  document.addEventListener('touchstart', e => { touch = e.target.closest('#chart') && det && det.range === 'D' ? e.touches[0] : null; }, { passive: true });
  document.addEventListener('touchend', e => {
    if (!touch) return;
    const t = e.changedTouches[0], dx = t.clientX - touch.clientX, dy = t.clientY - touch.clientY;
    touch = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > 1.5 * Math.abs(dy)) page(dx > 0 ? -1 : 1);
  }, { passive: true });
  let width = innerWidth;
  addEventListener('resize', () => { if (innerWidth !== width && sheet.hidden) { width = innerWidth; render(); } });

  const inset = n => document.documentElement.style.setProperty('--inset-b', `${n}px`);
  inset(Native.inset());
  status = JSON.parse(Native.status());
  if (location.hash === '#privacy') stack.push({ name: 'privacy' });
  render();
  if (status.available) reload();

  return {
    reply, back, toast, inset,
    show: name => { if (current().name !== name) go(name); },
    resume: () => { if (loadedAt && Date.now() - loadedAt > 5e3 && sheet.hidden) reload(); else if (!loadedAt || Native.status() !== JSON.stringify(status)) reload(); },
    permissionsChanged: () => reload(),
  };
})();
