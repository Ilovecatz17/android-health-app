// SPDX-License-Identifier: GPL-3.0-only
'use strict';
/* The arithmetic behind the Insights tab. Pure functions so tools/test_ui.py can check them. */
const Insights = (() => {
  const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
  const median = a => { const s = [...a].sort((x, y) => x - y), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };

  /* Mann-Whitney U as a z score: how separated two groups are, ignoring how the values are distributed. */
  function separation(a, b) {
    const all = [...a.map(v => [v, 0]), ...b.map(v => [v, 1])].sort((x, y) => x[0] - y[0]);
    const n = all.length; let ra = 0, tie = 0;
    for (let i = 0; i < n;) {
      let j = i; while (j < n && all[j][0] === all[i][0]) j++;
      const rank = (i + j + 1) / 2, t = j - i; tie += t ** 3 - t;
      for (; i < j; i++) if (!all[i][1]) ra += rank;
    }
    const na = a.length, nb = b.length, u = ra - na * (na + 1) / 2;
    const sd = Math.sqrt(na * nb / 12 * (n + 1 - tie / (n * (n - 1))));
    return sd ? (u - na * nb / 2) / sd : 0;
  }

  const CLEAR = 2.8; // strict on purpose: dozens of pairs get checked, and chance would pass a loose test
  /* pairs: [{when, other, y, a: [values with], b: [values without]}] -> the ones that hold up, strongest first */
  function connections(pairs) {
    return pairs.filter(p => p.a.length >= p.min && p.b.length >= 10)
      .map(p => ({ ...p, z: separation(p.a, p.b), ma: mean(p.a), mb: mean(p.b) }))
      .filter(p => Math.abs(p.z) >= CLEAR).sort((p, q) => Math.abs(q.z) - Math.abs(p.z));
  }
  function experiment(before, during) {
    if (before.length < 4 || during.length < 4) return null;
    const z = separation(during, before);
    return { before: mean(before), during: mean(during), nb: before.length, nd: during.length, clear: Math.abs(z) >= 2.3 };
  }

  /* Today's shape: one spoke per reading. Between the rings is usual; bulges are above it, dents below. */
  function blob(z, cx, cy, R, ring) {
    const n = z.length, reach = v => { const a = Math.min(Math.abs(v), 2.5); return R + Math.sign(v) * (a <= 1 ? a * ring : ring + (a - 1) * ring * 1.15); };
    const at = i => { const t = -Math.PI / 2 + i * 2 * Math.PI / n, r = reach(z[(i % n + n) % n]); return [cx + r * Math.cos(t), cy + r * Math.sin(t)]; };
    const f = v => v.toFixed(1);
    let s = `M${at(0).map(f).join(' ')}`;
    // Catmull-Rom through the spokes, with handles sized so equal spokes make a near-perfect circle
    const k = 4 / 3 * Math.tan(Math.PI / (2 * n)) / (2 * Math.sin(2 * Math.PI / n)) ;
    for (let i = 0; i < n; i++) {
      const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
      s += `C${f(b[0] + (c[0] - a[0]) * k)} ${f(b[1] + (c[1] - a[1]) * k)} ${f(c[0] - (d[0] - b[0]) * k)} ${f(c[1] - (d[1] - b[1]) * k)} ${f(c[0])} ${f(c[1])}`;
    }
    return s + 'Z';
  }
  return { mean, median, separation, connections, experiment, blob };
})();
