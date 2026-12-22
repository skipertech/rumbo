/*
 * Rumbo - pagina principal. Todo corre en el navegador; no se guarda nada.
 *
 * Parametros por URL (los arma GeneXus u otro sistema):
 *   o = salida            "Nombre~lat~lon"
 *   b = id de la salida   (opcional, ej. POICod de Flota)
 *   p = clientes          "cod~Nombre~lat~lon~horario~minutos~id|..."  (horario M/T/9-12, minutos e id opcionales; cod opcional)
 *   r = 1|0               volver a la salida (por defecto 1)
 *   t = HH:MM             hora de salida
 *   s = minutos           tiempo por visita
 *   c = duration|distance criterio
 *   g = URL del sistema   donde guardar la ruta calculada como plan (boton "Guardar como plan", ver armarPlan)
 * Si viene p, la ruta se calcula sola al abrir.
 */
(function () {
  'use strict';
  const OSRM = 'https://router.project-osrm.org';
  const FACTOR_CALLE = 1.3, KMH_ESTIMADA = 30, MAX_PUNTOS = 90;

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const num = (s) => parseFloat(String(s).trim().replace(',', '.'));

  // ---------- mapa ----------
  const map = L.map('map', { zoomControl: true }).setView([-34.88, -56.17], 12);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '&copy; OpenStreetMap'
  }).addTo(map);
  let capa = L.layerGroup().addTo(map);

  function pin(label, base) {
    return L.divIcon({ className: '', html: `<div class="pin${base ? ' base' : ''}">${esc(label)}</div>`, iconSize: [28, 28], iconAnchor: [14, 14] });
  }

  // ---------- lectura de puntos ----------
  // Linea: "Nombre; lat; lon" o "Nombre; lat; lon; horario; minutos"
  //   horario: M (mañana), T (tarde), "9-12", "08:30-11:00" o vacio; minutos: tiempo de visita de ese cliente
  function parseTexto(txt) {
    const pts = [], errores = [];
    txt.split(/\r?\n/).forEach((linea, i) => {
      if (!linea.trim()) return;
      const f = linea.split(';').map((s) => s.trim());
      if (f.length < 3) { errores.push(`línea ${i + 1}: faltan datos`); return; }
      let nombre, lat, lon, ven = '', min = 0;
      if (f.length >= 4) { nombre = f[0]; lat = num(f[1]); lon = num(f[2]); ven = f[3] || ''; min = parseInt(f[4], 10) || 0; }
      else { lon = num(f[f.length - 1]); lat = num(f[f.length - 2]); nombre = f.slice(0, f.length - 2).join(';'); }
      nombre = nombre || `Punto ${pts.length + 1}`;
      if (!isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180 || (lat === 0 && lon === 0)) {
        errores.push(`línea ${i + 1} (${nombre}): coordenadas inválidas`); return;
      }
      pts.push({ nombre, lat, lon, ven, min });
    });
    return { pts, errores };
  }

  // Horario de visita -> ventana en minutos del dia {a, b, txt} o null (cualquier hora)
  const aMin = (v, def) => { const x = /^(\d{1,2}):(\d{2})$/.exec(v || ''); return x ? +x[1] * 60 + +x[2] : def; };
  function ventana(ven) {
    const v = String(ven || '').trim();
    if (!v) return null;
    const mFin = aMin($('txtMFin').value, 720), tIni = aMin($('txtTIni').value, 780);
    if (/^m/i.test(v)) return { a: 0, b: mFin, txt: `mañana, hasta ${hhmm(mFin)}` };
    if (/^t/i.test(v)) return { a: tIni, b: 1440, txt: `tarde, desde ${hhmm(tIni)}` };
    // hora fija "10:30" (o "a las 10:30"): llegar a esa hora, con la tolerancia de la pantalla
    const f = /^(?:a las\s*)?(\d{1,2}):(\d{2})$/i.exec(v);
    if (f) { const a = +f[1] * 60 + +f[2], tol = Math.max(0, +$('txtTolFijo').value || 0); return { a, b: a + tol, txt: `a las ${hhmm(a)}` + (tol ? `, a más tardar ${hhmm(a + tol)}` : '') }; }
    const x = /(\d{1,2})(?::(\d{2}))?\s*(?:-|a|hasta)\s*(\d{1,2})(?::(\d{2}))?/i.exec(v);
    if (x) { const a = +x[1] * 60 + (+x[2] || 0), b = +x[3] * 60 + (+x[4] || 0); if (b > a) return { a, b, txt: `${hhmm(a)} a ${hhmm(b)}` }; }
    return null;
  }
  const venCorta = (ven) => (/^m/i.test(ven || '') ? 'Mañana' : /^t/i.test(ven || '') ? 'Tarde' : (ven || ''));

  // Los datos pueden venir en ?query o en #hash (el hash no viaja al servidor y admite listas largas)
  function parametros() {
    const h = location.hash.length > 1 ? new URLSearchParams(location.hash.slice(1)) : null;
    return h && h.get('p') ? h : new URLSearchParams(location.search);
  }
  const linea = (p) => `${String(p.nombre).replace(/;/g, ',')}; ${p.lat}; ${p.lon}` + (p.ven || p.min ? `; ${p.ven || ''}; ${p.min || ''}` : '');

  // Devuelve 'auto' (calcular ya), 'sel' (mostrar lista para elegir) o false (sin datos)
  function leerURL() {
    const q = parametros();
    if (!q.get('p')) return false;
    const o = (q.get('o') || '').split('~');
    base = o.length >= 3 ? { nombre: o.slice(0, o.length - 2).join(' ').trim() || 'Salida', lat: num(o[o.length - 2]), lon: num(o[o.length - 1]) } : null;
    if (base && (!isFinite(base.lat) || !isFinite(base.lon))) base = null;
    if (base && parseInt(q.get('b'), 10) > 0) ids.set(clave(base), parseInt(q.get('b'), 10));
    urlPlan = /^https?:\/\//i.test(q.get('g') || '') ? q.get('g') : '';   // solo http(s): nada de javascript:
    clientes = [];
    q.get('p').split('|').forEach((it) => {
      const f = it.split('~');
      if (f.length < 3) return;
      let cod = '', nom, lat, lon, ven = '', min = 0, id = 0;
      if (f.length >= 6) {          // cod~Nombre~lat~lon~horario~minutos[~id]
        cod = f[0].trim(); nom = f[1].trim(); lat = num(f[2]); lon = num(f[3]); ven = f[4].trim(); min = parseInt(f[5], 10) || 0;
        id = parseInt(f[6], 10) || 0;
      } else {
        lat = num(f[f.length - 2]); lon = num(f[f.length - 1]);
        cod = f.length >= 4 ? f[0].trim() : '';
        nom = (f.length >= 4 ? f.slice(1, f.length - 2) : f.slice(0, f.length - 2)).join(' ').trim();
      }
      if (!isFinite(lat) || !isFinite(lon) || (lat === 0 && lon === 0)) return;
      const c = { cod, nombre: cod ? `${nom} (${cod})` : nom, nom, lat, lon, ven, min, sel: false };
      if (id > 0) ids.set(clave(c), id);
      clientes.push(c);
    });
    if (q.get('pre') === '1') clientes.forEach((c) => { c.sel = true; });   // el sistema ya filtro: llegan marcados
    if (q.get('r') === '0') $('chkVuelve').checked = false;
    if (/^\d{1,2}:\d{2}$/.test(q.get('t') || '')) $('txtHora').value = q.get('t').padStart(5, '0');
    if (q.get('s') && isFinite(+q.get('s'))) $('txtServicio').value = +q.get('s');
    if (q.get('c') === 'distance') $('selCriterio').value = 'distance';
    if (q.get('sel') === '1') { mostrarSeleccion(); return 'sel'; }
    $('txtPuntos').value = (base ? [base] : []).concat(clientes).map(linea).join('\n');
    return 'auto';
  }

  // ---------- seleccion de clientes (cuando el sistema manda todos los POI) ----------
  let base = null, clientes = [];
  // id de cada punto que vino del sistema, por coordenadas: los puntos pasan por el cuadro de texto
  // y el usuario puede editarlo; los que se agregan a mano quedan sin id y no se guardan en el plan
  const ids = new Map();
  let urlPlan = '';
  const clave = (p) => `${(+p.lat).toFixed(6)},${(+p.lon).toFixed(6)}`;
  const norm =(s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

  function mostrarSeleccion() {
    $('cardSeleccion').hidden = false;
    $('lblBase').textContent = base ? base.nombre : 'sin base: se usa el primer cliente elegido';
    pintarLista();
  }
  function visibles() {
    const t = norm($('txtBuscar').value.trim());
    return clientes.filter((c) => !t || norm(c.nom).includes(t) || norm(c.cod).includes(t));
  }
  function pintarLista() {
    const vis = visibles();
    $('lstClientes').innerHTML = vis.slice(0, 400).map((c) => `
      <li><label><input type="checkbox" data-i="${clientes.indexOf(c)}"${c.sel ? ' checked' : ''}>
        <span>${esc(c.nom)}${c.ven ? ` <span class="tag">${esc(venCorta(c.ven))}</span>` : ''}</span><span class="cod">${esc(c.cod)}</span></label></li>`).join('')
      + (vis.length > 400 ? `<li><label class="muted">… ${vis.length - 400} más: afiná la búsqueda</label></li>` : '');
    contarSel();
  }
  function contarSel() {
    const n = clientes.filter((c) => c.sel).length;
    $('lblSel').textContent = `${n} seleccionado${n === 1 ? '' : 's'} de ${clientes.length}`;
    dibujarSeleccion();
  }
  // Antes de optimizar: la base y los clientes marcados en el mapa (los no marcados en gris)
  let ajustado = false;
  function dibujarSeleccion() {
    if (!$('cardResultado').hidden) return;
    capa.clearLayers();
    const b = [];
    clientes.forEach((c) => {
      L.circleMarker([c.lat, c.lon], { radius: c.sel ? 7 : 4, color: c.sel ? '#174f70' : '#98a4ae', weight: 2,
        fillColor: c.sel ? '#1f6f9c' : '#c9d1d8', fillOpacity: c.sel ? .9 : .6 }).bindTooltip(esc(c.nom)).addTo(capa);
      if (c.sel) b.push([c.lat, c.lon]);
    });
    if (base) { L.marker([base.lat, base.lon], { icon: pin('S', true) }).bindTooltip(esc(base.nombre)).addTo(capa); b.push([base.lat, base.lon]); }
    if (!ajustado && b.length) { map.fitBounds(b, { padding: [30, 30] }); ajustado = true; }
  }
  $('lstClientes').addEventListener('change', (e) => {
    const i = e.target.getAttribute('data-i');
    if (i !== null) { clientes[+i].sel = e.target.checked; contarSel(); }
  });
  $('txtBuscar').addEventListener('input', pintarLista);
  $('btnTodos').addEventListener('click', () => { visibles().forEach((c) => { c.sel = true; }); pintarLista(); });
  $('btnNinguno').addEventListener('click', () => { clientes.forEach((c) => { c.sel = false; }); pintarLista(); });
  $('btnUsarSel').addEventListener('click', () => {
    const sel = clientes.filter((c) => c.sel);
    if (!sel.length) { estado('Marcá al menos un cliente.', true); return; }
    $('txtPuntos').value = (base ? [base] : []).concat(sel).map(linea).join('\n');
    contar();
    $('cardSeleccion').hidden = true;      // se pliega la lista: queda a la vista el resultado
    $('btnCambiar').hidden = false;
    optimizar();
  });
  $('btnCambiar').addEventListener('click', () => {
    $('cardResultado').hidden = true;
    $('cardSeleccion').hidden = false;
    $('btnPrint').disabled = true;
    pintarLista();
    $('cardSeleccion').scrollIntoView({ behavior: 'smooth' });
  });

  // ---------- distancias ----------
  function haversineKm(a, b) {
    const R = 6371, rad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  function estimada(a, b) {
    const km = haversineKm(a, b) * FACTOR_CALLE;
    return { distance: km * 1000, duration: km / KMH_ESTIMADA * 3600 };
  }

  async function fetchJSON(url, ms) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms || 10000);
    try {
      const r = await fetch(url, { signal: ctl.signal });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      if (j.code && j.code !== 'Ok') throw new Error(j.code);
      return j;
    } finally { clearTimeout(t); }
  }
  const coords = (pts) => pts.map((p) => `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`).join(';');

  async function matrices(pts) {
    const n = pts.length;
    try {
      const j = await fetchJSON(`${OSRM}/table/v1/driving/${coords(pts)}?annotations=duration,distance`, 12000);
      const dur = [], dist = [];
      for (let i = 0; i < n; i++) {
        dur.push([]); dist.push([]);
        for (let k = 0; k < n; k++) {
          const e = estimada(pts[i], pts[k]);
          const d = j.durations && j.durations[i] ? j.durations[i][k] : null;
          const m = j.distances && j.distances[i] ? j.distances[i][k] : null;
          dur[i].push(d == null ? e.duration * 3 : d);        // sin camino: penalizado
          dist[i].push(m == null ? e.distance * 3 : m);
        }
      }
      return { duration: dur, distance: dist, fuente: 'calle' };
    } catch (e) {
      const dur = [], dist = [];
      for (let i = 0; i < n; i++) {
        dur.push([]); dist.push([]);
        for (let k = 0; k < n; k++) { const x = estimada(pts[i], pts[k]); dur[i].push(x.duration); dist[i].push(x.distance); }
      }
      return { duration: dur, distance: dist, fuente: 'recta', error: e.message };
    }
  }

  async function geometria(ordenPts) {
    try {
      const j = await fetchJSON(`${OSRM}/route/v1/driving/${coords(ordenPts)}?overview=full&geometries=geojson&steps=false`, 12000);
      const ruta = j.routes[0];
      return {
        linea: ruta.geometry.coordinates.map((c) => [c[1], c[0]]),
        tramos: ruta.legs.map((l) => ({ distance: l.distance, duration: l.duration }))
      };
    } catch (e) { return null; }
  }

  // ---------- formato ----------
  const hhmm = (min) => { const m = Math.round(min) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
  const durTxt = (seg) => { const m = Math.round(seg / 60); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`; };
  const kmTxt = (m) => (m / 1000).toLocaleString('es-UY', { maximumFractionDigits: 1 });
  const ll = (p) => `${p.lat.toFixed(6)},${p.lon.toFixed(6)}`;

  function linksMaps(seq) {
    const out = [];
    for (let i = 0; i < seq.length - 1; i += 9) {
      const seg = seq.slice(i, i + 10);
      if (seg.length < 2) break;
      const u = new URL('https://www.google.com/maps/dir/');
      u.searchParams.set('api', '1');
      u.searchParams.set('origin', ll(seg[0]));
      u.searchParams.set('destination', ll(seg[seg.length - 1]));
      if (seg.length > 2) u.searchParams.set('waypoints', seg.slice(1, -1).map(ll).join('|'));
      u.searchParams.set('travelmode', 'driving');
      out.push({ url: u.toString(), desde: i, hasta: i + seg.length - 1 });
    }
    return out;
  }

  // Waze no acepta paradas intermedias: un link por destino (en el celular abre la app)
  const linkWaze = (p) => `https://waze.com/ul?ll=${p.lat.toFixed(6)},${p.lon.toFixed(6)}&navigate=yes`;

  // ---------- proceso ----------
  function estado(msg, error) { const e = $('lblEstado'); e.textContent = msg || ''; e.className = 'status' + (error ? ' error' : ''); }

  async function optimizar() {
    const { pts, errores } = parseTexto($('txtPuntos').value);
    if (errores.length) { estado('Revisá: ' + errores.slice(0, 3).join(' · '), true); return; }
    if (pts.length < 2) { estado('Cargá la salida y al menos un cliente.', true); return; }
    if (pts.length > MAX_PUNTOS) { estado(`Máximo ${MAX_PUNTOS} puntos por ruta.`, true); return; }

    const vuelve = $('chkVuelve').checked, criterio = $('selCriterio').value;
    const servicioMin = Math.max(0, +$('txtServicio').value || 0);
    const [h, m] = ($('txtHora').value || '08:00').split(':').map(Number);
    $('btnOptimizar').disabled = true;
    estado('Calculando distancias…');
    try {
      const M = await matrices(pts);
      estado('Buscando el mejor orden…');
      await new Promise((r) => setTimeout(r, 20));

      // tiempo de visita de cada punto (la salida no tiene). Se guarda todo lo calculado: al cambiar
      // el orden o un horario a mano se recalcula sin volver a pedir distancias
      const serv = pts.map((p, i) => (i === 0 ? 0 : (p.min > 0 ? p.min : servicioMin)));
      ctx = { pts, M, serv, t0: h * 60 + m, vuelve, servicioMin, criterio, route: null, manual: false };
      const route = resolver(ctx);
      estado('Dibujando el recorrido…');
      await calcular(route, false, true);
    } catch (e) {
      estado('No se pudo calcular la ruta: ' + e.message, true);
    } finally {
      $('btnOptimizar').disabled = false;
    }
  }

  // Horario de cada punto (la salida no tiene; sin "Respetar horarios" ninguno)
  const ventanas = (pts) => pts.map((p, i) => (i === 0 || !$('chkHorarios').checked ? null : ventana(p.ven)));

  // Busca el mejor orden con la matriz ya calculada. Deja en c las ventanas, si es exacto y el orden optimo.
  function resolver(c) {
    const { pts, M, serv, t0, vuelve, criterio } = c;
    const win = ventanas(pts);
    c.win = win; c.conHorarios = win.some((w) => w);
    // Recorre una ruta en el tiempo: espera si llega antes del horario y acumula minutos de atraso
    function simular(route) {
      let t = t0, late = 0, dist = 0;
      for (let k = 1; k < route.length; k++) {
        const a = route[k - 1], b = route[k];
        t += M.duration[a][b] / 60; dist += M.distance[a][b];
        const w = win[b];
        if (w) { if (t < w.a) t = w.a; else if (t > w.b) late += t - w.b; }
        t += serv[b];
      }
      if (vuelve && route.length > 1) { const a = route[route.length - 1]; t += M.duration[a][0] / 60; dist += M.distance[a][0]; }
      return { t, late, dist };
    }
    let sol;
    if (c.conHorarios) {
      // primero cumplir los horarios (cada minuto de atraso pesa mucho), despues tiempo o distancia
      const costo = (r) => { const s = simular(r); return (criterio === 'distance' ? s.dist / 500 : s.t - t0) + s.late * 1000; };
      const semilla = [0].concat(pts.map((p, i) => i).slice(1).sort((x, y) => ((win[x] ? win[x].a : 0) - (win[y] ? win[y].a : 0)) || (M.duration[0][x] - M.duration[0][y])));
      sol = RumboTSP.solveWith(pts.length, costo, { timeMs: 1500, seeds: [semilla] });
    } else {
      sol = RumboTSP.solve(M[criterio], { roundTrip: vuelve, timeMs: 1500 });
    }
    c.exact = sol.exact; c.rutaOpt = sol.route.slice();
    return sol.route;
  }

  // Horario de una parada desde la lista del resultado. Queda tambien en el cuadro de puntos.
  // Con el orden puesto a mano se respeta ese orden; si no, se vuelve a optimizar.
  function editarHorario(idx) {
    const p = ctx.pts[idx];
    const v = window.prompt(`Horario de visita para ${p.nombre}\n10:30 = a esa hora · 9-12 = entre esas horas · M = mañana · T = tarde · vacío = sin horario`, p.ven || '');
    if (v === null) return;
    const nv = v.trim();
    if (nv && !ventana(nv)) { estado(`No entendí el horario "${nv}". Ejemplos: 10:30, 9-12, 08:30-11:00, M o T.`, true); return; }
    p.ven = nv;
    $('txtPuntos').value = ctx.pts.map(linea).join('\n');
    if (nv && !$('chkHorarios').checked) { $('chkHorarios').checked = true; verCortes(); }
    if (ctx.manual) {
      ctx.win = ventanas(ctx.pts); ctx.conHorarios = ctx.win.some((w) => w);
      reordenar(ctx.route);
    } else {
      estado('Buscando el mejor orden…');
      setTimeout(() => reordenar(resolver(ctx), false), 20);
    }
  }

  // Horas, km, lista, mapa y links para un orden dado (route = indices de ctx.pts, 0 = salida).
  // manual = el usuario cambio el orden; ajustar = encuadrar el mapa y llevar la vista al resultado.
  let ctx = null, calcN = 0;
  async function calcular(route, manual, ajustar) {
    const c = ctx, n = ++calcN;
    const orden = route.map((i) => c.pts[i]);
    const seq = c.vuelve ? orden.concat([orden[0]]) : orden;
    const geo = c.M.fuente === 'calle' ? await geometria(seq) : null;
    if (n !== calcN) return;   // mientras tanto llego otro cambio de orden: vale el ultimo
    const tramos = geo ? geo.tramos : seq.slice(1).map((p, k) => {
      const a = route[k], b = c.vuelve && k === seq.length - 2 ? route[0] : route[k + 1];
      return { distance: c.M.distance[a][b], duration: c.M.duration[a][b] };
    });

    // horas estimadas (con esperas por horario y el tiempo de visita de cada cliente)
    let t = c.t0, kmTot = 0, segTot = 0, fuera = 0;
    const filas = [{ p: orden[0], eta: t, base: true, label: 'S', sub: 'Salida', idx: null }];
    const paradas = [];   // para "Guardar como plan"
    tramos.forEach((tr, k) => {
      t += tr.duration / 60; kmTot += tr.distance; segTot += tr.duration;
      const destino = seq[k + 1], esRegreso = c.vuelve && k === tramos.length - 1;
      const idx = esRegreso ? 0 : route[k + 1];
      let extra = '', warn = false;
      if (!esRegreso && c.win[idx]) {
        const w = c.win[idx];
        if (t < w.a) { extra = ` · espera ${durTxt((w.a - t) * 60)} (${w.txt})`; segTot += (w.a - t) * 60; t = w.a; }
        else if (t > w.b) { extra = ` · fuera de horario (${w.txt})`; warn = true; fuera++; }
        else extra = ` · horario ${w.txt}`;
      }
      if (!esRegreso && c.pts[idx].min > 0) extra += ` · visita ${c.pts[idx].min} min`;
      filas.push({ p: destino, eta: t, base: esRegreso, warn, label: esRegreso ? 'S' : String(k + 1), idx: esRegreso ? null : idx,
        ven: esRegreso ? '' : c.pts[idx].ven,
        sub: `${kmTxt(tr.distance)} km · ${durTxt(tr.duration)} de viaje${extra}` });
      if (!esRegreso) {
        paradas.push({ id: ids.get(clave(c.pts[idx])) || 0, eta: t, win: c.win[idx], min: c.serv[idx] });
        t += c.serv[idx]; segTot += c.serv[idx] * 60;
      }
    });

    c.route = route.slice(); c.manual = manual;
    mostrar({ filas, seq, geo, kmTot, segTot, fin: t, vuelve: c.vuelve, fuente: c.M.fuente, exact: c.exact, servicioMin: c.servicioMin,
      conHorarios: c.conHorarios, manual, ajustar });
    mostrarPlan({ t0: c.t0, baseId: ids.get(clave(orden[0])) || 0, kmTot, segTot, paradas });
    if (fuera) estado(`${fuera} cliente${fuera === 1 ? '' : 's'} no llega${fuera === 1 ? '' : 'n'} dentro de su horario: ` + (manual ? 'revisá el orden.' : 'probá salir más temprano o repartir los clientes en otra ruta.'), true);
    else estado(c.M.fuente === 'calle' ? '' : 'El servidor de distancias no respondió: se usó distancia en línea recta (aproximada).', c.M.fuente !== 'calle');
  }

  // ---------- cambio de orden a mano ----------
  function reordenar(route, manual) {
    estado('Recalculando…');
    calcular(route, manual !== false, false).catch((e) => estado('No se pudo recalcular la ruta: ' + e.message, true));
  }
  // flechas: suben o bajan una parada un lugar (la salida y el regreso no se mueven)
  $('lstParadas').addEventListener('click', (e) => {
    const hb = e.target.closest('button[data-hor]');
    if (hb && ctx) { editarHorario(+hb.closest('li').dataset.idx); return; }
    const b = e.target.closest('button[data-mov]');
    if (!b || !ctx || !ctx.route) return;
    const r = ctx.route.slice(), p = r.indexOf(+b.closest('li').dataset.idx), q = p + (+b.dataset.mov);
    if (p < 1 || q < 1 || q >= r.length) return;
    [r[p], r[q]] = [r[q], r[p]];
    reordenar(r);
  });
  // arrastrar: se toma la parada por el numero
  if (window.Sortable) {
    Sortable.create($('lstParadas'), {
      handle: '.drag', draggable: 'li', animation: 150,
      onMove: (ev) => !ev.related.classList.contains('fijo'),   // nada antes de la salida ni despues del regreso
      onEnd: () => {
        if (!ctx || !ctx.route) return;
        const r = [0].concat([...$('lstParadas').querySelectorAll('li[data-idx]')].map((li) => +li.dataset.idx));
        if (r.join() !== ctx.route.join()) reordenar(r);
      }
    });
  }
  $('btnOrdenOpt').addEventListener('click', () => { if (ctx) reordenar(ctx.rutaOpt, false); });

  function mostrar(r) {
    $('cardResultado').hidden = false;
    $('btnPrint').disabled = false;
    $('kKm').textContent = kmTxt(r.kmTot);
    $('kTiempo').textContent = durTxt(r.segTot);
    $('kFin').textContent = hhmm(r.fin);
    $('kFin').nextElementSibling.textContent = r.vuelve ? 'hora de regreso' : 'hora de fin';
    $('lblFuente').textContent = (r.fuente === 'calle' ? 'Distancias por calle (OSRM). ' : 'Distancias en línea recta ×1,3 a 30 km/h. ')
      + (r.manual ? 'Orden cambiado a mano.' : r.exact ? 'Orden óptimo exacto.' : 'Orden optimizado (heurística).')
      + (r.conHorarios && !r.manual ? ' Respeta los horarios de visita.' : '')
      + (r.servicioMin ? ` Visitas de ${r.servicioMin} min salvo las que tienen su propio tiempo.` : '');
    $('btnOrdenOpt').hidden = !r.manual;

    // Waze navega a un solo destino: un boton por parada (la salida no lleva).
    // Las paradas de clientes (con idx) se pueden mover: arrastrando el numero o con las flechas.
    const nCli = r.filas.filter((f) => f.idx != null).length;
    $('lstParadas').innerHTML = r.filas.map((f, i) => {
      const mov = f.idx != null && nCli > 1;
      const cls = [f.warn ? 'warn' : '', f.idx != null ? '' : 'fijo'].filter(Boolean).join(' ');
      return `
      <li${cls ? ` class="${cls}"` : ''}${f.idx != null ? ` data-idx="${f.idx}"` : ''}><span class="n${f.base ? ' base' : ''}${mov ? ' drag' : ''}"${mov ? ' title="Arrastrá para cambiar el orden"' : ''}>${esc(f.label)}</span>
        <span><span class="nm">${esc(f.p.nombre)}</span><br><span class="sub">${esc(f.sub)}</span>${f.idx != null ? ` <button type="button" class="link hor no-print" data-hor="1">${f.ven ? 'cambiar horario' : 'poner horario'}</button>` : ''}</span>
        <span class="eta">${hhmm(f.eta)}</span>
        ${i > 0 ? `<a class="waze no-print" href="${esc(linkWaze(f.p))}" target="_blank" rel="noopener" title="Ir con Waze">Waze</a>` : '<span></span>'}
        ${mov ? `<span class="mover no-print"><button type="button" data-mov="-1" title="Subir"${i === 1 ? ' disabled' : ''}>▲</button><button type="button" data-mov="1" title="Bajar"${i === nCli ? ' disabled' : ''}>▼</button></span>` : '<span></span>'}</li>`;
    }).join('');

    const links = linksMaps(r.seq);
    $('lnkMaps').innerHTML = links.map((l, i) => `<a href="${esc(l.url)}" target="_blank" rel="noopener">Abrir en Google Maps${links.length > 1 ? ` – tramo ${i + 1} (paradas ${l.desde}–${l.hasta})` : ''}</a>`).join('');

    const texto = ['Ruta de visitas:']
      .concat(r.filas.slice(1).filter((f) => !f.base).map((f) => `${f.label}. ${f.p.nombre} (${hhmm(f.eta)}) Waze: ${linkWaze(f.p)}`))
      .concat([''], links.map((l, i) => (links.length > 1 ? `Tramo ${i + 1}: ` : 'Mapa: ') + l.url)).join('\n');
    $('lnkWhatsapp').href = 'https://wa.me/?text=' + encodeURIComponent(texto);

    capa.clearLayers();
    const bounds = [];
    if (r.geo) L.polyline(r.geo.linea, { color: '#1f6f9c', weight: 5, opacity: .85 }).addTo(capa);
    else L.polyline(r.seq.map((p) => [p.lat, p.lon]), { color: '#1f6f9c', weight: 3, dashArray: '6 6' }).addTo(capa);
    r.filas.forEach((f, i) => {
      if (i === r.filas.length - 1 && r.vuelve) return;
      L.marker([f.p.lat, f.p.lon], { icon: pin(f.label, f.base) }).bindPopup(`<b>${esc(f.p.nombre)}</b><br>${hhmm(f.eta)}`).addTo(capa);
      bounds.push([f.p.lat, f.p.lon]);
    });
    if (!r.ajustar) return;   // al reordenar a mano no se mueve el mapa ni la pagina
    if (bounds.length) map.fitBounds(bounds, { padding: [30, 30] });
    $('cardResultado').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // Plan para guardar en el sistema de origen (Flota: RumboPlanGuardar / RumboPlanGrabar):
  //   salida HH:MM | id de la salida | km | minutos totales | parada | parada ...
  //   parada = id~orden~HH:MM estimada~ventana desde~ventana hasta~minutos de visita
  //   ventana en minutos del dia; 0~0 = sin horario. Solo van los puntos con id (los cargados a mano no).
  function armarPlan(r) {
    const conId = r.paradas.filter((p) => p.id > 0);
    const items = conId.map((p, i) => [p.id, i + 1, hhmm(p.eta), p.win ? Math.round(p.win.a) : 0, p.win ? Math.round(p.win.b) : 0, Math.round(p.min)].join('~'));
    return { texto: [hhmm(r.t0), r.baseId, (r.kmTot / 1000).toFixed(1), Math.round(r.segTot / 60)].concat(items).join('|'),
      cant: conId.length, sinId: r.paradas.length - conId.length };
  }
  function mostrarPlan(r) {
    $('boxPlan').hidden = !urlPlan;
    if (!urlPlan) return;
    const plan = armarPlan(r);
    const a = $('lnkPlan');
    if (!plan.cant) {
      a.removeAttribute('href');
      $('lblPlan').textContent = 'Ninguna parada viene del sistema: no hay nada para guardar.';
      return;
    }
    a.href = urlPlan + (urlPlan.includes('?') ? '&' : '?') + 'd=' + encodeURIComponent(plan.texto);
    $('lblPlan').textContent = 'Se abre Flota para elegir el móvil y la fecha. Después se compara con el recorrido real.'
      + (plan.sinId ? ` ${plan.sinId} parada${plan.sinId === 1 ? '' : 's'} cargada${plan.sinId === 1 ? '' : 's'} a mano no se guarda${plan.sinId === 1 ? '' : 'n'}.` : '');
  }

  function contar() {
    const { pts } = parseTexto($('txtPuntos').value);
    $('lblCant').textContent = pts.length ? `${Math.max(0, pts.length - 1)} cliente(s) + salida` : '';
  }

  const EJEMPLO = [
    'Imprenta (salida); -34.8937; -56.1659',
    'Cliente Pocitos; -34.9105; -56.1500',
    'Cliente Ciudad Vieja; -34.9065; -56.2070',
    'Cliente Malvín; -34.8920; -56.1030',
    'Cliente Prado; -34.8580; -56.2010',
    'Cliente Carrasco; -34.8840; -56.0560',
    'Cliente Cordón; -34.8990; -56.1750',
    'Cliente Unión; -34.8790; -56.1400',
    'Cliente Parque Batlle; -34.8960; -56.1560'
  ].join('\n');

  $('btnEjemplo').addEventListener('click', () => { $('txtPuntos').value = EJEMPLO; contar(); });
  $('txtPuntos').addEventListener('input', contar);
  $('btnOptimizar').addEventListener('click', optimizar);
  $('btnPrint').addEventListener('click', () => window.print());
  // Sin horarios: se ocultan los cortes de mañana/tarde (los minutos de visita por cliente se siguen usando)
  const verCortes = () => document.querySelectorAll('.opts label.horario').forEach((l) => { l.hidden = !$('chkHorarios').checked; });
  $('chkHorarios').addEventListener('change', verCortes);
  if (parametros().get('h') === '0') $('chkHorarios').checked = false;   // ?h=0 / #h=0: arranca sin horarios
  verCortes();

  const modo = leerURL();
  contar();
  if (modo === 'auto') optimizar();
})();
