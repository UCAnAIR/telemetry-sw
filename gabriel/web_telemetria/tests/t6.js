// Fase 5: aviones (duplicar, motores y baterías, medidas desde STL), batería y viento en vivo,
// barra de uso de la IA, horizonte en modo claro, energía y meteo en post-vuelo y tarjeta SD de la estación.
// NODE_PATH=$(npm root -g) node tests/t6.js
const { chromium } = require('playwright');
const path = require('path');
const { servidor, errores, OUT } = require('./comun');
const shot = n => path.join(OUT, n);
let fallos = 0;
const ok = (cond, txt) => { console.log((cond ? 'OK   ' : 'FALLO') + ' ' + txt); if (!cond) fallos++; };
const esperar = async (pg, fn, arg, ms = 10000) => { try { await pg.waitForFunction(fn, arg, { timeout: ms }); return true; } catch { return false; } };
const api = async (S, ruta) => (await fetch(S.url + ruta)).json();

/** STL binario de un avión sencillo en mm: fuselaje (caja), ala (1800×250) y cola (500×120). X longitudinal, Y envergadura, Z vertical. */
function stlAvion() {
  const T = [];
  const caja = (x0, x1, y0, y1, z0, z1) => { const v = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
    for (const [a, b, c, d] of [[0, 1, 2, 3], [4, 7, 6, 5], [0, 4, 5, 1], [1, 5, 6, 2], [2, 6, 7, 3], [3, 7, 4, 0]]) T.push([v[a], v[b], v[c]], [v[a], v[c], v[d]]); };
  caja(0, 1100, -50, 50, -50, 50);        // fuselaje
  caja(250, 500, -900, 900, 40, 52);      // ala: 1800 mm × 250 mm
  caja(950, 1070, -250, 250, 30, 38);     // estabilizador: 500 × 120
  const b = Buffer.alloc(84 + T.length * 50); b.writeUInt32LE(T.length, 80);
  T.forEach((t, i) => { let o = 84 + i * 50 + 12; for (const p of t) for (const c of p) { b.writeFloatLE(c, o); o += 4; } });
  return b;
}

(async () => {
  const S = await servidor(8798, '', 'estacion');
  const b = await chromium.launch();
  const errs = [];
  try {
    const c1 = await b.newContext({ viewport: { width: 1400, height: 900 } });
    const pg = await c1.newPage(); errores(pg, 'portátil', errs);
    await pg.goto(S.url); await pg.waitForTimeout(1200);

    // ================= 1. Motores, baterías y aviones =================
    await pg.click('#t-av');
    await pg.click('#mo-nuevo');
    const mo = { nombre: 'Sunnysky X2212', modelo: 'X2212 980 kV', kv: '980', rm_ohm: '0.09', i0_a: '0.5', imax_a: '20', celdas_min: '2', celdas_max: '3' };
    for (const [k, v] of Object.entries(mo)) await pg.fill(`#mo-f [name=${k}]`, v);
    await pg.fill('#mo-f [name=banco]', '11.1, 18, 1100, 8800\n7.4, 11, 600, 6200');
    await pg.click('#mo-f button[type=submit]');
    ok(await esperar(pg, () => document.querySelectorAll('#libs [data-mo]').length === 1), 'motor guardado en la biblioteca ' + await pg.textContent('#mo-st'));
    await pg.click('#avs ~ .bar #av-nuevo, #av-nuevo');
    await pg.fill('#av-f [name=nombre]', 'Halcón');
    await pg.fill('#av-f [name=masa_despegue_kg]', '3.2');
    await pg.fill('#av-f [name=helice_diametro_in]', '10'); await pg.fill('#av-f [name=helice_paso_in]', '6');
    await pg.selectOption('#av-f [name=motorId]', { label: 'Sunnysky X2212 · 980 kV' });
    // batería nueva desde la propia ficha del avión
    await pg.selectOption('#av-f [name=bateriaId]', '__nuevo');
    ok(await pg.isVisible('#dlg-bat'), '«＋ Registrar batería nueva» abre su formulario desde la ficha del avión');
    for (const [k, v] of Object.entries({ nombre: '3S 2200 mAh 30C', celdas: '3', capacidad_mah: '2200', c_descarga: '30' })) await pg.fill(`#ba-f [name=${k}]`, v);
    await pg.click('#ba-f button[type=submit]');
    ok(await esperar(pg, () => { const s = document.querySelector('#av-f [name=bateriaId]'); return s.value && s.selectedOptions[0].textContent.includes('3S 2200'); }), 'y queda elegida en el avión');
    // medidas desde STL
    ok(await pg.isVisible('label[for=stl-f]') && /CATIA no se puede leer directamente/.test(await pg.textContent('#stl-box')), 'botón visible «Importar medidas desde STL» con la ayuda de CATIA');
    await pg.setInputFiles('#stl-f', { name: 'halcon.stl', mimeType: 'model/stl', buffer: stlAvion() });
    ok(await esperar(pg, () => /Envergadura/.test(document.querySelector('#stl-res').textContent)), 'el STL se lee en el navegador');
    const res = await pg.textContent('#stl-res');
    ok(/Envergadura1,800 m/.test(res), 'envergadura 1,800 m (mm → m): ' + res.slice(0, 60));
    ok(/Superficie alar \(franja[^)]*\)0,4[56]\d\d m²/.test(res), 'superficie alar del ala (franja automática sin la cola): ' + (res.match(/Superficie alar[^²]*²/) || [''])[0]);
    await pg.screenshot({ path: shot('f_stl.png'), fullPage: false });
    await (await pg.$('#stl-box')).screenshot({ path: shot('f_stl_caja.png') });
    await pg.check('#stl-ala');
    ok(/todo el archivo/.test(await pg.textContent('#stl-res')), '«solo el ala»: usa todo el archivo');
    await pg.uncheck('#stl-ala');
    await pg.click('#stl-usar');
    ok(await pg.inputValue('#av-f [name=envergadura_m]') === '1.800' && await pg.$eval('#av-f [name=superficie_m2]', e => e.classList.contains('del-stl')), 'las medidas pasan a la ficha marcadas «del STL, revisa»');
    await pg.click('#av-f button[type=submit]');
    ok(await esperar(pg, () => document.querySelectorAll('#avs .av').length === 1), 'avión guardado');
    const av = (await api(S, '/api/aviones'))[0];
    ok(av.stl && av.stl.medidas.envergadura_m === 1.8 && av.motorId && av.bateriaId, 'la ficha guarda las medidas del STL, el motor y la batería');
    ok((await fetch(S.url + `/api/aviones/${av.id}/stl`)).status === 200, 'el STL queda guardado con el avión');
    // duplicar
    await pg.click('#avs .av-d');
    ok(await pg.inputValue('#av-f [name=nombre]') === 'Halcón (copia)' && /Basado en «Halcón»/.test(await pg.textContent('#av-base')), 'Duplicar: copia con «(copia)» y «basado en»');
    await pg.fill('#av-f [name=envergadura_m]', '2.0'); await pg.fill('#av-f [name=superficie_m2]', '0.48');
    await pg.click('#av-f button[type=submit]');
    ok(await esperar(pg, () => /cambia: superficie alar, envergadura/.test(document.querySelector('#avs').textContent)), 'la copia dice de qué avión deriva y qué cambia');
    await pg.click('#libs .mo-d');
    ok(await pg.inputValue('#mo-f [name=nombre]') === 'Sunnysky X2212 (copia)', 'duplicar motor');
    await pg.click('#mo-f button[value=cancel]');
    await pg.screenshot({ path: shot('f_aviones.png'), fullPage: true });
    // avión que vuela ahora
    await pg.click('#t-live'); await pg.selectOption('#adm-av', av.id); await pg.waitForTimeout(300);

    // ================= 2. Tarjeta SD de la estación =================
    ok(await esperar(pg, () => /Otro|Tarjeta SD detectada/.test(document.querySelector('#toasts').textContent), null, 8000), 'aviso: tarjeta SD detectada en la estación');
    await pg.click('#t-post');
    ok(await pg.isVisible('#sdcard') && /2 vuelos nuevos/.test(await pg.textContent('#sdcard')), 'Post-vuelo: «Tarjeta SD en la estación: 2 vuelos nuevos»');
    await pg.screenshot({ path: shot('f_sd.png') });
    await pg.click('#sdcard li[data-r="/UCAAIR/VUELO_001.CSV"] .sd-i');
    ok(await esperar(pg, () => window.__ucaair.RES && /VUELO_001/.test(document.querySelector('#post-title').textContent), null, 30000), 'importado por USB (con un bloque estropeado y reintento) y analizado como si se subiera a mano');
    ok(/Importado/.test(await pg.textContent('#sdcard')) && /1 vuelo nuevo/.test(await pg.textContent('#sdcard')), 'queda marcado como importado');
    ok(await esperar(pg, () => !document.querySelector('#energia').hidden), 'post-vuelo: tarjeta de energía de la batería');
    const en = await pg.textContent('#energia');
    ok(/Carrera de despegue/.test(en) && /Frente al modelo del motor/.test(en) && /mAh/.test(en), 'energía por fases y comparación con el modelo del motor');
    ok(await esperar(pg, () => /Open-Meteo/.test(document.querySelector('#meteo-l').textContent), null, 5000), 'meteorología del momento (Open-Meteo falso) y «manda el medido»');
    await (await pg.$('#energia')).scrollIntoViewIfNeeded();
    await pg.screenshot({ path: shot('f_energia.png') });

    // ================= 3. En vivo: batería, viento, fases, horizonte claro =================
    await pg.click('#t-live');
    // la estación falsa mandó telemetría durante la descarga: el portátil no deja simular hasta 10 s después
    for (let i = 0; i < 30; i++) { const st = (await fetch(S.url + '/api/admin/simular', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ velocidad: 20 }) })).status; if (st === 200) break; await pg.waitForTimeout(1000); }
    ok(await esperar(pg, () => { const v = document.querySelector('#k-ibat .v').textContent; return /\d/.test(v); }, null, 15000), 'tarjeta de corriente en vivo');
    ok(await esperar(pg, () => /3S \(de la ficha\)/.test(document.querySelector('#k-vcel-s').textContent), null, 5000), 'tensión por celda con las celdas de la batería del avión');
    ok(await esperar(pg, () => /de 2200 mAh/.test(document.querySelector('#k-mah-s').textContent)), 'consumo frente a la capacidad de la batería');
    ok(await esperar(pg, () => /corregida por viento \(círculo de las/.test(document.querySelector('#k-va-s').textContent), null, 25000), 'velocidad del aire corregida por el viento del círculo (en vivo)');
    const va = await pg.textContent('#k-va-s');
    ok(/2,0 m\/s del 7[3-7]°/.test(va), 'viento en vivo ≈ 2,0 m/s del 75°: ' + va);
    ok(await pg.$$eval('#fases .fz', L => L.length >= 3), 'franja de fases debajo del mapa');
    const orden = await pg.evaluate(() => ['#gauges', '#batp', '#lc-trk', '#fases', '#kpis'].map(s => document.querySelector(s).getBoundingClientRect().top));
    ok(orden.every((y, i) => !i || y > orden[i - 1]), 'orden: datos principales → batería → mapa → fases → resto');
    const cielo = await pg.evaluate(() => { const c = document.querySelector('#hz'), g = c.getContext('2d'); let m = [0, 0, 0]; for (const fx of [.3, .4, .6, .7]) for (const fy of [.12, .18, .24]) { const d = g.getImageData(Math.round(c.width * fx), Math.round(c.height * fy), 1, 1).data; if (d[2] > m[2]) m = [d[0], d[1], d[2]]; } return m; });
    ok(cielo[2] > 180 && cielo[0] > 90, 'horizonte en modo claro: cielo azul claro ' + cielo);
    await pg.waitForTimeout(500);
    await pg.screenshot({ path: shot('f_vivo_claro.png') });
    await pg.click('#theme'); await pg.waitForTimeout(400);
    const cieloN = await pg.evaluate(() => { const c = document.querySelector('#hz'), g = c.getContext('2d'), L = []; for (const fx of [.3, .4, .6, .7]) for (const fy of [.12, .18, .24]) { const d = g.getImageData(Math.round(c.width * fx), Math.round(c.height * fy), 1, 1).data; L.push([d[0], d[1], d[2]]); } return L; });
    ok(!cieloN.some(([r, g, b]) => Math.abs(r - 140) < 12 && Math.abs(g - 200) < 12 && Math.abs(b - 236) < 12) && await pg.evaluate(() => getComputedStyle(document.querySelector('.hz')).backgroundImage.includes('rgb(11, 29, 40)')), 'en modo noche, el horizonte vuelve a los colores oscuros');
    await pg.screenshot({ path: shot('f_vivo_noche.png') });
    await pg.click('#theme');
    await pg.evaluate(() => fetch('/api/admin/simular', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ accion: 'parar' }) }));

    // ================= 4. Barra de uso de la IA =================
    await pg.click('#t-post'); await pg.waitForTimeout(300);
    ok(await esperar(pg, () => !document.querySelector('#uso').hidden && /hoy: [^·]*\(\d+ análisis\)/.test(document.querySelector('#uso').textContent), null, 15000), 'barra de uso visible con tokens de hoy');
    const uso = await pg.$eval('#uso', e => ({ t: e.textContent, title: e.title }));
    ok(/último: \S/.test(uso.t) && /sesión:/.test(uso.t), 'último análisis y sesión: ' + uso.t.slice(0, 120));
    await pg.click('#menu-b'); await pg.waitForTimeout(300);
    ok(/Hoy:/.test(await pg.textContent('#uso-det')), 'detalle del uso en el menú');
    await (await pg.$('#uso-det')).scrollIntoViewIfNeeded();
    await pg.screenshot({ path: shot('f_uso_menu.png') });
    await pg.click('#menu-x');
    await pg.click('#t-fmt');
    ok(/ibat/.test(await pg.textContent('#fmt-tl')) && /hdg_mag/.test(await pg.textContent('#fmt-sd')), 'Formato: campos nuevos (batería, GPS M10 y brújula)');

    // ================= 5. Móvil =================
    const c2 = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, extraHTTPHeaders: { 'x-ip-prueba': '192.168.43.77' } });
    const mv = await c2.newPage(); errores(mv, 'móvil', errs);
    await mv.goto(S.url); await mv.waitForTimeout(1500);
    ok(await mv.isHidden('#sdcard'), 'la tarjeta de la estación solo se ve en el portátil');
    ok(!(await mv.isHidden('#uso')), 'la barra de uso la ven todos (solo lectura)');
    await mv.screenshot({ path: shot('f_movil_vivo.png'), fullPage: false });
    await mv.tap('#t-av'); await mv.waitForTimeout(400);
    await mv.screenshot({ path: shot('f_movil_aviones.png'), fullPage: true });
  } catch (e) { console.log('FALLO excepción:', e && e.stack || e); fallos++; }
  finally { await b.close(); S.parar(); }
  console.log('ERRORES', JSON.stringify(errs));
  if (errs.length) fallos++;
  console.log(fallos ? `\n${fallos} FALLOS` : '\nTODO BIEN');
  process.exit(fallos ? 1 : 0);
})();
