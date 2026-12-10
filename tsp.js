/*
 * Rumbo - orden de visitas (problema del viajante) sobre una matriz de costos.
 * El nodo 0 es la salida. roundTrip = true vuelve a la salida al final.
 * La matriz puede ser asimetrica (tiempos por calle: ida y vuelta no cuestan igual).
 *   - hasta 12 clientes: resultado exacto (programacion dinamica, Held-Karp)
 *   - mas clientes: vecino mas cercano + arranques aleatorios + mejoras 2-opt y Or-opt
 */
(function (global) {
  'use strict';

  function routeCost(c, route, roundTrip) {
    let s = 0;
    for (let i = 0; i + 1 < route.length; i++) s += c[route[i]][route[i + 1]];
    if (roundTrip && route.length > 1) s += c[route[route.length - 1]][route[0]];
    return s;
  }

  // Exacto: dp[mask][j] = costo minimo saliendo de 0, visitando 'mask' y terminando en j
  function heldKarp(c, roundTrip) {
    const k = c.length - 1;                 // clientes (nodos 1..k)
    if (k === 0) return [0];
    const FULL = 1 << k;
    const dp = new Float64Array(FULL * k).fill(Infinity);
    const par = new Int8Array(FULL * k).fill(-1);
    for (let j = 0; j < k; j++) dp[(1 << j) * k + j] = c[0][j + 1];
    for (let mask = 1; mask < FULL; mask++) {
      for (let j = 0; j < k; j++) {
        if (!(mask & (1 << j))) continue;
        const cur = dp[mask * k + j];
        if (cur === Infinity) continue;
        for (let n = 0; n < k; n++) {
          if (mask & (1 << n)) continue;
          const nm = mask | (1 << n), v = cur + c[j + 1][n + 1];
          if (v < dp[nm * k + n]) { dp[nm * k + n] = v; par[nm * k + n] = j; }
        }
      }
    }
    let best = Infinity, last = -1;
    const all = FULL - 1;
    for (let j = 0; j < k; j++) {
      const v = dp[all * k + j] + (roundTrip ? c[j + 1][0] : 0);
      if (v < best) { best = v; last = j; }
    }
    const order = [];
    let mask = all, j = last;
    while (j !== -1) { order.push(j + 1); const p = par[mask * k + j]; mask ^= (1 << j); j = p; }
    order.reverse();
    return [0].concat(order);
  }

  function nearestNeighbor(c) {
    const n = c.length, used = new Array(n).fill(false), r = [0];
    used[0] = true;
    for (let s = 1; s < n; s++) {
      const a = r[r.length - 1];
      let best = -1, bv = Infinity;
      for (let b = 1; b < n; b++) if (!used[b] && c[a][b] < bv) { bv = c[a][b]; best = b; }
      used[best] = true; r.push(best);
    }
    return r;
  }

  function shuffled(n, rnd) {
    const a = [];
    for (let i = 1; i < n; i++) a.push(i);
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return [0].concat(a);
  }

  function improve(c, route, roundTrip, deadline) {
    return improveWith((r) => routeCost(c, r, roundTrip), route, deadline);
  }

  // Mejora local: 2-opt (invertir un tramo) y Or-opt (mover 1 a 3 paradas a otro lugar).
  // Se recalcula el costo completo en cada intento: sirve para matriz asimetrica y para costos con
  // horarios (esperas, llegadas tarde), y es rapido para N <= 100.
  function improveWith(cost, route, deadline) {
    let best = route.slice(), bestCost = cost(best), improved = true;
    const n = best.length;
    while (improved && Date.now() < deadline) {
      improved = false;
      for (let i = 1; i < n - 1 && !improved; i++) {
        for (let j = i + 1; j < n; j++) {
          const cand = best.slice(0, i).concat(best.slice(i, j + 1).reverse(), best.slice(j + 1));
          const v = cost(cand);
          if (v < bestCost - 1e-9) { best = cand; bestCost = v; improved = true; break; }
        }
      }
      for (let len = 1; len <= 3 && !improved; len++) {
        for (let i = 1; i + len <= n && !improved; i++) {
          const seg = best.slice(i, i + len), rest = best.slice(0, i).concat(best.slice(i + len));
          for (let p = 1; p <= rest.length; p++) {
            if (p === i) continue;
            const cand = rest.slice(0, p).concat(seg, rest.slice(p));
            const v = cost(cand);
            if (v < bestCost - 1e-9) { best = cand; bestCost = v; improved = true; break; }
          }
        }
      }
    }
    return { route: best, cost: bestCost };
  }

  function mulberry32(seed) {
    return function () {
      seed |= 0; seed = seed + 0x6D2B79F5 | 0;
      let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  /**
   * @param {number[][]} c   matriz de costos (c[i][j] = costo de ir de i a j), nodo 0 = salida
   * @param {{roundTrip?: boolean, timeMs?: number}} opt
   * @returns {{route: number[], cost: number, exact: boolean}}
   */
  function solve(c, opt) {
    const roundTrip = !!(opt && opt.roundTrip), timeMs = (opt && opt.timeMs) || 1500;
    const n = c.length;
    if (n <= 2) return { route: n === 2 ? [0, 1] : [0], cost: routeCost(c, n === 2 ? [0, 1] : [0], roundTrip), exact: true };
    if (n - 1 <= 12) { const r = heldKarp(c, roundTrip); return { route: r, cost: routeCost(c, r, roundTrip), exact: true }; }
    const deadline = Date.now() + timeMs, rnd = mulberry32(12345);
    let best = improve(c, nearestNeighbor(c), roundTrip, deadline);
    while (Date.now() < deadline) {
      const r = improve(c, shuffled(n, rnd), roundTrip, deadline);
      if (r.cost < best.cost - 1e-9) best = r;
    }
    return { route: best.route, cost: best.cost, exact: false };
  }

  /**
   * Orden de visitas con una funcion de costo cualquiera (por ejemplo, con horarios de entrega).
   * @param {number} n          cantidad de nodos (0 = salida)
   * @param {(route:number[])=>number} cost   costo de una ruta que empieza en 0
   * @param {{timeMs?: number, seeds?: number[][]}} opt   seeds: ordenes iniciales sugeridos
   * hasta 8 clientes prueba todas las combinaciones (exacto); si no, arranques + 2-opt / Or-opt
   */
  function solveWith(n, cost, opt) {
    const timeMs = (opt && opt.timeMs) || 1500;
    if (n <= 2) { const r = n === 2 ? [0, 1] : [0]; return { route: r, cost: cost(r), exact: true }; }
    if (n - 1 <= 8) {
      const idx = []; for (let i = 1; i < n; i++) idx.push(i);
      let best = null, bv = Infinity;
      (function perm(l) {
        if (l === idx.length) { const r = [0].concat(idx), v = cost(r); if (v < bv) { bv = v; best = r; } return; }
        for (let i = l; i < idx.length; i++) { [idx[l], idx[i]] = [idx[i], idx[l]]; perm(l + 1); [idx[l], idx[i]] = [idx[i], idx[l]]; }
      })(0);
      return { route: best, cost: bv, exact: true };
    }
    const deadline = Date.now() + timeMs, rnd = mulberry32(777);
    const starts = ((opt && opt.seeds) || []).concat([shuffled(n, rnd).sort((a, b) => a - b)]);
    let best = null;
    starts.forEach((s) => { const r = improveWith(cost, s, deadline); if (!best || r.cost < best.cost) best = r; });
    while (Date.now() < deadline) {
      const r = improveWith(cost, shuffled(n, rnd), deadline);
      if (r.cost < best.cost - 1e-9) best = r;
    }
    return { route: best.route, cost: best.cost, exact: false };
  }

  global.RumboTSP = { solve: solve, solveWith: solveWith, routeCost: routeCost };
  if (typeof module !== 'undefined') module.exports = global.RumboTSP;
})(typeof window !== 'undefined' ? window : globalThis);
