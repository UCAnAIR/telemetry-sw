// Modo competición: interruptor en el menú, una sola pantalla, colores por nivel, barra de altura, cronómetro de 60 s, planeo,
// límite respecto al suelo o al mar, sensores que faltan en gris, pitidos y descarga del ZIP.
// NODE_PATH=$(npm root -g) node tests/t11.js
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const { errores, OUT, HTML, SIN_ASISTENTE } = require('./comun');
const shot = n => path.join(OUT, n);
let fallos = 0;
const ok = (cond, txt) => { console.log((cond ? 'OK   ' : 'FALLO') + ' ' + txt); if (!cond) fallos++; };
const esperar = async (pg, fn, arg, ms = 15000) => { try { await pg.waitForFunction(fn, arg, { timeout: ms }); return true; } catch { return false; } };

(async () => {
  const b = await chromium.launch();
  const errs = [];
  try {
    const cx = await b.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    const pg = await cx.newPage(); errores(pg, 'competición', errs, SIN_ASISTENTE);
    await pg.goto(HTML); await pg.evaluate(() => { localStorage.setItem('ucaair-simx', '10'); localStorage.removeItem('ucaair-comp'); }); await pg.reload(); await pg.waitForTimeout(400);
    // el modo análisis no cambia: pestañas visibles y la vista de competición oculta
    ok(await pg.isVisible('nav[role=tablist]') && !(await pg.isVisible('#v-comp')), 'modo análisis por defecto, sin cambios');
    await pg.click('#menu-b'); await pg.click('[data-modo="comp"]'); await pg.waitForTimeout(300);
    ok(await pg.isVisible('#v-comp') && !(await pg.isVisible('nav[role=tablist]')) && !(await pg.isVisible('#v-live')), 'competición: solo su pantalla, sin pestañas');
    ok(await pg.isVisible('#chip-comp'), 'cabecera: aviso COMPETICIÓN');
    ok(/Falta la altura 0/.test(await pg.textContent('#cp-aviso')) && /Sin conexión/.test(await pg.textContent('#cp-aviso')), 'aviso de arriba: sin conexión y falta la altura 0');
    await pg.click('#menu-b'); await pg.waitForTimeout(200);
    const secs = await pg.$$eval('#menu-p .lat-sec', L => L.filter(s => s.offsetParent).map(s => s.querySelector('h3')?.textContent || ''));
    ok(secs.join('|') === 'Modo de la web|Competición|Ajustes', 'menú en competición: ' + secs.join(', '));
    // límite bajo para ver ámbar y rojo con el simulador (sube a ~60-80 m)
    await pg.selectOption('#cp-decl', '40');
    await pg.fill('#cp-lim', '60'); await pg.fill('#cp-amb', '20'); await pg.fill('#cp-rojo', '10');
    await pg.screenshot({ path: shot('c1_menu.png') });
    await pg.click('#menu-x');
    // simulador con 40 s quieto para poner la altura 0
    await pg.evaluate(() => { document.querySelector('#sim-previo').checked = true; });
    await pg.click('#cp-aviso [data-cp="sim"]');
    ok(await esperar(pg, () => window.__ucaair.CPS && document.querySelector('#cp-link ul').textContent.includes('Paquetes')), 'llegan datos');
    await pg.waitForTimeout(1500);
    // poner la altura 0 a mano (si no la ha puesto sola)
    await pg.evaluate(() => { const b = document.querySelector('#cp-aviso [data-cp="cero"]'); if (b) b.click(); });
    ok(await esperar(pg, () => !/altura 0/.test(document.querySelector('#cp-aviso').textContent)), 'altura 0 fijada');
    ok(await esperar(pg, () => window.__ucaair.CPS.despT != null, null, 40000), 'despegue: arranca el cronómetro');
    ok(/Prevista/.test(await pg.textContent('#cp-crono')), 'cronómetro: ' + (await pg.textContent('#cp-crono .s')));
    ok(await esperar(pg, () => window.__ucaair.CPS.carrera && window.__ucaair.CPS.carrera.estado === 'hecha', null, 15000), 'carrera de despegue calculada');
    const car = await pg.evaluate(() => { const C = window.__ucaair.CPS.carrera; return { d: C.dLo, dur: C.dur, v: C.vLo }; });
    ok(car.d > 5 && car.d < 200 && car.v > 4, 'carrera de despegue: ' + JSON.stringify(car));
    ok(Math.abs(car.d - await pg.evaluate(() => window.__ucaair.sim().truth.sLO)) < 3, 'carrera frente a la verdad del simulador (±3 m)');
    ok(/Dejó el suelo/.test(await pg.textContent('#cp-desp')), 'recuadro de carrera: ' + (await pg.textContent('#cp-desp')).replace(/\s+/g, ' '));
    await pg.screenshot({ path: shot('c2_ascenso.png') });
    ok(await esperar(pg, () => document.querySelector('#cp-alt').classList.contains('rojo'), null, 40000), 'altura en rojo cerca del límite de 60 m');
    const col = await pg.$eval('#cp-alt', e => e.style.getPropertyValue('--c'));
    ok(/rgb\(215, ?38, ?61\)/.test(col), 'color rojo: ' + col);
    ok(await pg.$eval('#cp-barra svg', s => /LÍMITE/.test(s.textContent)), 'barra vertical con el límite');
    await pg.screenshot({ path: shot('c3_rojo.png') });
    ok(await esperar(pg, () => window.__ucaair.CPS.a60 != null, null, 60000), 'altura a los 60 s: ' + await pg.evaluate(() => window.__ucaair.CPS.a60));
    ok(await esperar(pg, () => !!window.__ucaair.CPS.planeo || !!window.__ucaair.CPS.plHecho, null, 60000), 'planeo que puntúa detectado (corriente < 1 A, tras los 60 s)');
    ok(await pg.evaluate(() => { const C = window.__ucaair.CPS, P = C.planeo || C.plHecho; return P.t0 - C.despT >= 60; }), 'el planeo empieza después de los 60 s del ascenso');
    ok(/7:00/.test(await pg.textContent('#cp-fase')) || /Planeo:/.test(await pg.textContent('#cp-fase')), 'cronómetro de 7 min del planeo');
    await pg.waitForTimeout(1500);
    ok(/PLANEO|Mejor planeo/.test(await pg.textContent('#cp-fase')), 'fase: ' + (await pg.textContent('#cp-fase')).replace(/\s+/g, ' '));
    await pg.screenshot({ path: shot('c4_planeo.png') });
    // botón «Aterrizando»: activo en el planeo, calla el suelo de 10 m
    ok(await esperar(pg, () => !document.querySelector('#cp-aterr').disabled && !!window.__ucaair.CPS.planeo, null, 5000), 'botón Aterrizando activo en el planeo');
    await pg.click('#cp-aterr'); await pg.waitForTimeout(500);
    ok(await pg.evaluate(() => window.__ucaair.CPS.aterrizando && !Number.isFinite(window.__ucaair.CPS.niv.suelo)) && /en pausa/.test(await pg.textContent('#cp-alt')), 'Aterrizando: suelo en pausa');
    await pg.screenshot({ path: shot('c4a_aterrizando.png') });
    await pg.click('#cp-aterr');
    // fases a mano: 1 · Despegue y planeo (por defecto), Pitstop, 2 · Despegue y pilones, en ese orden
    ok((await pg.$$eval('.cp-fases [data-fase]', L => L.map(b => b.textContent.trim()))).join(' | ') === '1 · Despegue y planeo | Pitstop | 2 · Despegue y pilones' && await pg.$eval('[data-fase="1"]', b => b.getAttribute('aria-pressed') === 'true'), 'botones de fase en orden, con la 1 pulsada');
    ok(/OBJETIVO 60 s|objetivo/i.test(await pg.textContent('#cp-crono')), 'cronómetro con el objetivo de 81 m');
    const pil = await pg.evaluate(() => { const U = window.__ucaair, C = U.CPS; U.compReset();
      const P = (t, air, crs = 270, extra = {}) => U.compPacket({ t_ms: t * 1000, alt: air ? 40 : 0, gs: air ? 12 : 0, crs, ibat: 8, ...extra }, t, air);
      P(0, false); P(1, true); P(5, false); P(10, true); const reintento = C.despT;          // despegue abortado y repetido: el cronómetro vuelve a empezar
      for (let t = 12; t < 90; t += 2) P(t, true); P(100, false);
      P(120, true); P(125, false); const sinFase2 = !!C.desp2;                                   // un rebote en la fase 1 no es el despegue 2
      U.ponerFase('pit'); U.ponerFase(2); P(200, true, 270);
      for (let t = 202; t <= 206; t += 2) P(t, true, 270); const aun = !!C.pil; P(210, true, 95);
      const r = { reintento, sinFase2, aun, empieza: C.pil && C.pil.t0 }; P(280, false); r.fin = C.pilHecho && C.pilHecho.t1; return r; });
    await pg.evaluate(() => { window.confirm = () => true; window.__ucaair.ponerFase(1); });
    ok(pil.reintento === 10 && !pil.sinFase2 && !pil.aun && pil.empieza === 210 && pil.fin === 280, 'reintento de despegue, fase 2 a mano, pilones con viento en cola y fin al aterrizar ' + JSON.stringify(pil));
    const pil60 = await pg.evaluate(() => { const U = window.__ucaair, C = U.CPS; U.compReset(); const P = (t, air, crs) => U.compPacket({ t_ms: t * 1000, alt: air ? 40 : 0, gs: air ? 12 : 0, crs, ibat: 8 }, t, air);
      U.ponerFase('pit'); U.ponerFase(2); P(199, false); P(200, true, 270); for (let t = 202; t <= 262; t += 2) P(t, true, 300); const r = C.pil && C.pil.t0; window.confirm = () => true; U.ponerFase(1); return r; });
    ok(pil60 === 260, 'pilones: como mucho a los 60 s del despegue 2 (' + pil60 + ')');
    // zonas: dibujar una zona prohibida tocando tres esquinas en el mapa, alrededor del avión
    await pg.click('#menu-b'); await pg.click('#cp-z-pro');
    ok(/Dibujando/.test(await pg.textContent('#cp-aviso')), 'modo dibujar zona'); await pg.waitForTimeout(900);
    const bx = await pg.$eval('#cp-trk canvas', c => { const r = c.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
    for (const [fx, fy] of [[.25, .35], [.7, .35], [.45, .8]]) { await pg.mouse.click(bx.x + bx.w * fx, bx.y + bx.h * fy); await pg.waitForTimeout(150); }
    await pg.click('#cp-aviso [data-cp="z-ok"]');
    ok(await pg.evaluate(() => window.__ucaair.COMP.zonas.prohibida.length === 3), 'zona prohibida guardada con 3 esquinas');
    await pg.screenshot({ path: shot('c4b_zona.png') });
    ok(await esperar(pg, () => { const z = window.__ucaair.CPS.zona; return z && z.B && Number.isFinite(z.B.d); }, null, 15000), 'distancia a la zona dibujada: ' + await pg.evaluate(() => Math.round(window.__ucaair.CPS.zona.B.d)) + ' m');
    // zona prohibida alrededor del avión: rojo y aviso arriba
    await pg.evaluate(() => { const o = window.__ucaair.ultimo(), d = 0.003; window.__ucaair.COMP.zonas = { area: [], prohibida: [[o.lat - d, o.lon - d], [o.lat - d, o.lon + d], [o.lat + d, o.lon + d], [o.lat + d, o.lon - d]] }; });
    ok(await esperar(pg, () => window.__ucaair.CPS.zona && window.__ucaair.CPS.zona.xB >= 2 && /ZONA PROHIBIDA/.test(document.querySelector('#cp-aviso').textContent), null, 10000), 'dentro de la zona prohibida: rojo y aviso');
    await pg.click('#menu-b'); await pg.click('#cp-z-del'); await pg.click('#menu-x');
    // límite respecto al mar: el de suelo se calcula con la altitud del campo
    await pg.click('#menu-b'); await pg.fill('#cp-elev', '50'); await pg.$eval('#cp-limmar', e => { if (!e.checked) e.click(); });
    ok(/Equivale a 60 m sobre el suelo|Equivale a 60,0 m sobre el suelo/.test(await pg.textContent('#cp-lim-otro')) && (await pg.inputValue('#cp-lim')) === '110', 'límite al mar 110 m ⇄ 60 m al suelo: ' + await pg.textContent('#cp-lim-otro'));
    await pg.$eval('#cp-barmar', e => { if (!e.checked) e.click(); });
    // pitidos: el interruptor y los botones de prueba
    ok((await pg.$$('#cp-prueba [data-bip]')).length === 6, 'seis pitidos distintos para probar');
    await pg.$eval('#cp-bip', e => { if (!e.checked) e.click(); }); await pg.click('#cp-prueba [data-bip="bat"]');
    // descarga
    const [dl] = await Promise.all([pg.waitForEvent('download'), pg.click('#cp-dl')]);
    const f = path.join(OUT, dl.suggestedFilename()); await dl.saveAs(f); const buf = fs.readFileSync(f);
    ok(/^competicion_xtrachallenge_\d{4}-\d\d-\d\d_\d\dh\d\d\.zip$/.test(dl.suggestedFilename()) && buf.includes('sesion_en_vivo.csv') && buf.includes('competicion.json') && buf.includes('"altura_60s_m"'), 'ZIP descargado: ' + dl.suggestedFilename());
    await pg.click('#menu-x'); await pg.waitForTimeout(600);
    ok(await pg.$eval('#cp-barra svg', s => /sobre el mar/.test(s.textContent)), 'barra en altura sobre el mar');
    await pg.screenshot({ path: shot('c5_mar.png') });
    // tema oscuro
    await pg.click('#theme'); await pg.waitForTimeout(500); await pg.screenshot({ path: shot('c6_noche.png') }); await pg.click('#theme');
    // todo cabe en la ventana, sin desplazarse, en pantallas de ordenador
    for (const [w, h] of [[1920, 1080], [1440, 900], [1366, 768]]) {
      await pg.setViewportSize({ width: w, height: h }); await pg.waitForTimeout(700);
      const m = await pg.evaluate(() => ({ sh: document.documentElement.scrollHeight, ih: innerHeight, bajo: Math.max(...[...document.querySelectorAll('#v-comp .cp-t, #cp-trk, #cp-barra')].map(e => e.getBoundingClientRect().bottom)) }));
      ok(m.sh <= m.ih + 1 && m.bajo <= m.ih, `cabe en ${w}×${h} sin desplazar (página ${m.sh}, ventana ${m.ih}, último recuadro ${Math.round(m.bajo)})`);
      await pg.screenshot({ path: shot(`c9_${w}x${h}.png`) });
    }
    await pg.setViewportSize({ width: 1440, height: 900 });
    // el modo se recuerda al recargar y se vuelve a análisis
    ok(true, '');
    await pg.reload(); await pg.waitForTimeout(500);
    ok(await pg.isVisible('#v-comp'), 'se recuerda el modo competición al recargar');
    await pg.click('#menu-b'); await pg.click('[data-modo="analisis"]'); await pg.waitForTimeout(300);
    ok(await pg.isVisible('nav[role=tablist]') && await pg.isVisible('#v-live') && !(await pg.isVisible('#v-comp')), 'vuelta al modo análisis');
    ok(await pg.isVisible('#k-carrera'), 'modo análisis: recuadro «Carrera de despegue» en En vivo');

    // caja solo con GPS: lo que no tiene sensor sale en gris
    const p2 = await cx.newPage(); errores(p2, 'solo GPS', errs, SIN_ASISTENTE);
    await p2.goto(HTML); await p2.evaluate(() => localStorage.setItem('ucaair-modo', 'comp')); await p2.reload(); await p2.waitForTimeout(400);
    await p2.evaluate(() => { for (const k of ['imu', 'baro', 'ina', 'rc']) document.querySelector(`#sim-sens [data-s="${k}"]`).checked = false; });
    await p2.click('#cp-aviso [data-cp="sim"]');
    ok(await esperar(p2, () => document.querySelector('#cp-aoa').classList.contains('sinsensor'), null, 15000), 'solo GPS: ángulo de ataque en gris (sin IMU)');
    ok(await p2.$eval('#cp-hzt', e => e.classList.contains('sinsensor')), 'solo GPS: actitud y factor de carga en gris');
    ok(/sin sensor de corriente/.test(await p2.textContent('#cp-fase')) && /sin sensor de tensión/.test(await p2.textContent('#cp-bat')), 'solo GPS: planeo y batería avisan de que falta el sensor');
    await p2.waitForTimeout(2500); await p2.screenshot({ path: shot('c7_solo_gps.png') });
    // móvil
    const p3 = await b.newPage({ viewport: { width: 400, height: 860 } }); errores(p3, 'móvil', errs, SIN_ASISTENTE);
    await p3.goto(HTML); await p3.evaluate(() => { localStorage.setItem('ucaair-modo', 'comp'); localStorage.setItem('ucaair-simx', '10'); }); await p3.reload(); await p3.waitForTimeout(300);
    await p3.click('#cp-aviso [data-cp="sim"]'); await p3.waitForTimeout(4000); await p3.screenshot({ path: shot('c8_movil.png'), fullPage: true });
    const ancho = await p3.evaluate(() => document.documentElement.scrollWidth); ok(ancho <= 402, 'móvil sin desbordar: ' + ancho);
  } catch (e) { console.log('ERROR', e); fallos++; }
  ok(!errs.length, 'sin errores de JavaScript' + (errs.length ? ': ' + errs.join(' | ') : ''));
  await b.close();
  console.log(fallos ? `\n${fallos} FALLOS` : '\nTODO OK'); process.exit(fallos ? 1 : 0);
})();
