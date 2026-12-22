// SENVARA simulation logic (JavaScript port of senvara_sim.py).
// Simulated data only. Runs in the browser or in Node.
(function (root) {
  const T = 1800, GAS_T = 0.5, GAS_SEV = 0.75, DEADLINE = 15, RETRIES = 4;
  const PRIO_CRIT = 0, PRIO_ADV = 1, PRIO_TELE = 2;

  // Seeded random generator (mulberry32) so a seed always gives the same factory.
  function rng(seed) {
    let a = seed >>> 0;
    const r = () => {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    r.uniform = (lo, hi) => lo + (hi - lo) * r();
    r.normal = (mu, sd) => {
      let u = 0, v = 0; while (u === 0) u = r(); v = r();
      return mu + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    };
    r.poisson = (lam) => { // Knuth
      const L = Math.exp(-lam); let k = 0, p = 1;
      do { k++; p *= r(); } while (p > L);
      return k - 1;
    };
    return r;
  }

  function makeEpisode(seed, opts) {
    const clutterRate = (opts && opts.clutterRate != null) ? opts.clutterRate : 3;
    const R = rng(seed);
    const gasTrue = new Float64Array(T).fill(0.2);
    const person = new Uint8Array(T);
    const events = [];
    const n = R.poisson(4);
    for (let i = 0; i < n; i++) {
      const s = Math.floor(R.uniform(30, T - 200));
      const d = Math.floor(R.uniform(60, 150));
      const amp = R.uniform(0.4, 0.9);
      const danger = R.uniform(0, 1) < 0.75;
      for (let t = s; t < Math.min(T, s + d); t++) gasTrue[t] += amp;
      if (danger) for (let t = Math.max(0, s - 5); t < Math.min(T, s + d + 5); t++) person[t] = 1;
      events.push({ start: s, dur: d, amp: +amp.toFixed(2), danger });
    }
    const gas = new Float64Array(T);
    for (let t = 0; t < T; t++) gas[t] = gasTrue[t] + R.normal(0, 0.02);

    const score = new Float64Array(T);
    for (let t = 0; t < T; t++) score[t] = person[t] ? R.normal(0.8, 0.1) : R.normal(0.1, 0.08);
    for (let t = 0; t < T; t++) if (person[t] && R.uniform(0, 1) < 0.06) score[t] = R.normal(0.2, 0.05);
    const bursts = R.poisson(clutterRate);
    for (let b = 0; b < bursts; b++) {
      const c = Math.floor(R.uniform(0, T - 10));
      for (let t = c; t < c + 8; t++) score[t] = R.normal(0.7, 0.08);
    }
    // 3-second centred moving average, zero-padded at the edges (as numpy 'same').
    const presence = new Uint8Array(T);
    for (let t = 0; t < T; t++) {
      let sum = 0;
      for (let k = -1; k <= 1; k++) if (t + k >= 0 && t + k < T) sum += score[t + k];
      presence[t] = sum / 3 > 0.5 ? 1 : 0;
    }
    const danger = new Uint8Array(T);
    for (let t = 0; t < T; t++) danger[t] = person[t] && gasTrue[t] > GAS_T ? 1 : 0;
    return { events, gas, gasTrue, presence, person, danger };
  }

  function rising(x) {
    const r = new Uint8Array(T);
    r[0] = x[0];
    for (let t = 1; t < T; t++) r[t] = x[t] && !x[t - 1] ? 1 : 0;
    return r;
  }

  function generateAlerts(ep, system) {
    const gasHi = new Uint8Array(T), gasSev = new Uint8Array(T);
    for (let t = 0; t < T; t++) { gasHi[t] = ep.gas[t] > GAS_T ? 1 : 0; gasSev[t] = ep.gas[t] > GAS_SEV ? 1 : 0; }
    const alerts = [];
    const push = (arr, kind, prio) => { for (let t = 0; t < T; t++) if (arr[t]) alerts.push({ t, kind, prio }); };
    if (system === "baseline") {
      push(rising(gasHi), "gas", PRIO_CRIT);
      push(rising(ep.presence), "presence", PRIO_CRIT);
    } else {
      const fused = new Uint8Array(T), adv = new Uint8Array(T);
      for (let t = 0; t < T; t++) { fused[t] = gasHi[t] & ep.presence[t]; adv[t] = gasSev[t] & (1 - ep.presence[t]); }
      push(rising(fused), "fused_critical", PRIO_CRIT);
      push(rising(adv), "gas_advisory", PRIO_ADV);
    }
    return alerts;
  }

  function runLink(ep, alerts, system, seed) {
    const R = rng(seed);
    const loss = new Float64Array(T).fill(0.05);
    const cong = (ep.congestionLoss != null) ? ep.congestionLoss : 0.35;
    for (let w = 0; w < 2; w++) {
      const c = Math.floor(R.uniform(0, T - 90));
      for (let t = c; t < c + 90; t++) loss[t] = cong;
    }
    const gen = [];
    for (let t = 0; t < T; t++) if (R.uniform(0, 1) < 0.8) gen.push({ t, prio: PRIO_TELE, kind: "telemetry", isTrue: false, retries: 0 });
    for (const a of alerts) {
      let isTrue = false;
      for (let k = Math.max(0, a.t - 5); k <= Math.min(T - 1, a.t + 5); k++) if (ep.danger[k]) { isTrue = true; break; }
      gen.push({ t: a.t, prio: a.prio, kind: a.kind, isTrue, retries: system === "senvara" ? RETRIES : 0 });
    }
    gen.sort((x, y) => x.t - y.t);
    let queue = [], gi = 0;
    const delivered = [], sentLost = [];
    for (let t = 0; t < T; t++) {
      while (gi < gen.length && gen[gi].t <= t) queue.push(Object.assign({}, gen[gi++]));
      if (!queue.length) continue;
      if (system === "senvara") queue.sort((x, y) => (x.prio - y.prio) || (x.t - y.t));
      const m = queue.shift();
      const ok = R.uniform(0, 1) > loss[t];
      if (ok) {
        if (m.kind !== "telemetry") delivered.push({ gen: m.t, done: t, kind: m.kind, isTrue: m.isTrue });
      } else if (m.kind !== "telemetry") {
        if (m.retries > 0) queue.unshift(Object.assign({}, m, { retries: m.retries - 1 }));
        else sentLost.push({ gen: m.t, kind: m.kind });
      }
    }
    return { delivered, lost: sentLost.length };
  }

  function score(ep, delivered, lost) {
    const hours = T / 3600;
    const dangerEvents = ep.events.filter(e => e.danger);
    let caught = 0;
    for (const e of dangerEvents) {
      if (delivered.some(d => d.isTrue && d.done >= e.start && d.done <= e.start + DEADLINE + 15)) caught++;
    }
    const falseAlarms = delivered.filter(d => !d.isTrue).length;
    const lat = delivered.filter(d => d.isTrue).map(d => d.done - d.gen).sort((a, b) => a - b);
    const total = delivered.length + lost;
    const p95 = lat.length ? lat[Math.min(lat.length - 1, Math.floor(0.95 * (lat.length - 1) + 0.5))] : NaN;
    return {
      dangerEvents: dangerEvents.length,
      caught,
      recall: dangerEvents.length ? caught / dangerEvents.length : NaN,
      falseAlarmsPerHour: falseAlarms / hours,
      deliveryRate: total ? delivered.length / total : NaN,
      p95LatencyS: p95,
    };
  }

  function runOne(seed, opts) {
    const ep = makeEpisode(seed, opts);
    ep.congestionLoss = opts && opts.congestionLoss;
    const out = {};
    for (const system of ["baseline", "senvara"]) {
      const al = generateAlerts(ep, system);
      const { delivered, lost } = runLink(ep, al, system, seed + 90000);
      out[system] = { delivered, score: score(ep, delivered, lost) };
    }
    return { ep, out };
  }

  function batch(n, opts) {
    const acc = { baseline: [], senvara: [] };
    for (let i = 0; i < n; i++) {
      const { out } = runOne(1000 + i, opts);
      acc.baseline.push(out.baseline.score); acc.senvara.push(out.senvara.score);
    }
    const mean = (arr, k) => { const v = arr.map(x => x[k]).filter(x => !Number.isNaN(x)); return v.reduce((a, b) => a + b, 0) / v.length; };
    const summarise = (arr) => ({
      recall: mean(arr, "recall"), falseAlarmsPerHour: mean(arr, "falseAlarmsPerHour"),
      deliveryRate: mean(arr, "deliveryRate"), p95LatencyS: mean(arr, "p95LatencyS"),
    });
    return { baseline: summarise(acc.baseline), senvara: summarise(acc.senvara) };
  }

  const api = { T, makeEpisode, generateAlerts, runLink, score, runOne, batch };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.SENVARA = api;
})(typeof window !== "undefined" ? window : globalThis);
