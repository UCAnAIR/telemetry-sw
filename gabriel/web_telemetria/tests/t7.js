// Volar con los sensores que haya: apartado Sensores, tarjetas por capacidades («necesita: IMU»), fallo en vuelo, referencias en tierra (auto, sensor, a mano, deshacer,
// dispersión con triángulo de peligro), mini-gráfica con leyenda, marcas del ayudante y análisis con lo recibido.
// NODE_PATH=$(npm root -g) node tests/t7.js
const { chromium } = require('playwright');
const path = require('path');
const { servidor, errores, OUT, HTML, SIN_ASISTENTE } = require('./comun');
const shot = n => path.join(OUT, n);
let fallos = 0;
const ok = (cond, txt) => { console.log((cond ? 'OK   ' : 'FALLO') + ' ' + txt); if (!cond) fallos++; };
const esperar = async (pg, fn, arg, ms = 10000) => { try { await pg.waitForFunction(fn, arg, { timeout: ms }); return true; } catch { return false; } };
const visibles = pg => pg.$eval('#rg-cv', c => c.dataset.visibles);
const pulsadas = pg => pg.$$eval('#rg-leg button[aria-pressed=true]', b => b.map(x => x.dataset.k).join(','));

(async () => {
  const b = await chromium.launch();
  const errs = [];
  let S = null;
  try {
    // ================= 1. Sin portátil: simulador «solo GPS» en este navegador =================
    const c0 = await b.newContext({ viewport: { width: 1300, height: 900 } });
    const pg = await c0.newPage(); errores(pg, 'escritorio', errs, SIN_ASISTENTE);
    await pg.goto(HTML); await pg.evaluate(() => localStorage.setItem('ucaair-simx', '25')); await pg.reload(); await pg.waitForTimeout(500);
    // caja con GPS, brújula, SD y pilas (sin IMU, barómetro, INA219 ni mandos); la brújula falla a los 60 s de vuelo
    await pg.click('#sim-sens summary');
    for (const k of ['imu', 'baro', 'ina', 'rc']) await pg.uncheck(`#sim-sens [data-s="${k}"]`);
    await pg.selectOption('#sim-fallo', 'mag'); await pg.fill('#sim-fallo-t', '60'); await pg.check('#sim-previo');
    await pg.click('#c-sim');
    ok(await esperar(pg, () => document.querySelector('#k-pitch')?.classList.contains('sinsensor')), 'cabeceo atenuado');
    ok(/necesita: IMU/.test(await pg.textContent('#k-aoa')), 'ángulo de ataque: «necesita: IMU»');
    ok(!(await pg.$eval('#k-alt', e => e.classList.contains('sinsensor'))) && /solo con GPS/.test(await pg.textContent('#k-vz')), 'v_z calculada «solo con GPS: menos preciso»');
    ok(await pg.$eval('#lc-att', e => e.classList.contains('sinsensor')) && /necesita: Mandos/.test(await pg.textContent('#k-thr')), 'actitud y acelerador atenuados');
    ok(await esperar(pg, () => /Sensores 3\/3/.test(document.querySelector('#sens-txt').textContent), null, 5000), 'cabecera: ' + await pg.textContent('#sens-txt'));
    await pg.click('#chip-sens');
    const filaS = async k => (await pg.textContent(`#sens-t tr[data-s="${k}"]`)).replace(/\s+/g, ' ');
    ok(/no detectado/.test(await filaS('imu')) && /actitud/.test(await filaS('imu')), 'Sensores: IMU no detectada y qué se pierde');
    ok(/funciona/.test(await filaS('gps')) && /satélites/.test(await filaS('gps')) && /Hz/.test(await filaS('gps')), 'Sensores: GPS funcionando, con satélites y Hz: ' + await filaS('gps'));
    ok(/0x0D/.test(await filaS('mag')), 'Sensores: dirección I2C de la brújula');
    ok(/firmware 2\.0/.test(await pg.textContent('#sens-intro')), 'según la propia caja (firmware)');
    ok(/Ángulo de ataque.*necesita: IMU/.test(await pg.textContent('#caps-t')), 'tabla de qué se puede calcular');
    await pg.locator('#dlg-sens').screenshot({ path: shot('f8_sensores.png') });
    await pg.click('#dlg-sens form button');
    ok(await esperar(pg, () => /Referencias fijadas automáticamente/.test(document.querySelector('#toasts').textContent), null, 15000), 'referencias automáticas tras ~25 s quieto con buen GPS (aviso)');
    ok(/Referencias: fijadas \(auto/.test(await pg.textContent('#ref-txt')), 'cabecera: ' + await pg.textContent('#ref-txt'));
    ok(/V$/.test((await pg.textContent('#k-vpil .v')).trim()), 'pilas de la electrónica: ' + (await pg.textContent('#k-vpil .v')).trim());
    // marca local y análisis con lo recibido
    // eventos: en automático no hay botonera; el interruptor del menú ☰ pasa a manual
    ok(await pg.$eval('#ev-manual', e => e.hidden) && /Automático/.test(await pg.textContent('#ev-modo')), 'modo automático: sin botonera');
    await pg.click('#menu-b'); await pg.check('#m-evmodo'); await pg.click('#menu-x');
    ok(!(await pg.$eval('#ev-manual', e => e.hidden)) && /Manual/.test(await pg.textContent('#ev-modo')), 'modo manual: botonera en la tarjeta Eventos');
    ok((await pg.$$eval('#ev-bot button', b => b.map(x => x.dataset.et))).join('|') === 'Despegue|Motor parado / Planeo|Círculo izq.|Círculo der.|Pasada a favor|Pasada en contra|Pérdida|Otro|Vuelo normal|Aterrizaje', 'botonera completa (sin «Fin»)');
    await pg.fill('#mk-nota', 'prueba'); await pg.click('#ev-bot button[data-et="Motor parado / Planeo"]');
    ok(await esperar(pg, () => /En curso: Motor parado \/ Planeo · \d+ s/.test(document.querySelector('#mk-abierta').textContent), null, 3000), 'maniobra en curso');
    ok(/Motor parado \/ Planeo — prueba/.test(await pg.textContent('#log')), 'evento con su nota y tiempo en la lista');
    await pg.click('#ev-bot button[data-et="Vuelo normal"]');
    ok(await esperar(pg, () => /En curso: Vuelo normal/.test(document.querySelector('#mk-abierta').textContent), null, 3000), '«Vuelo normal» cierra la maniobra anterior');
    // editar (con deshacer) y borrar (con deshacer) un evento manual
    await pg.click('#log [aria-label="Editar el evento Vuelo normal"]'); await pg.selectOption('#log .ev-ed select', 'Círculo der.'); await pg.fill('#log .ev-ed input', 'era un círculo'); await pg.click('#log .ev-ed button:has-text("Guardar")');
    ok(/Círculo der\. — era un círculo/.test(await pg.textContent('#log')), 'evento editado');
    await pg.click('#log [aria-label="Borrar el evento Círculo der."]');
    ok(!/Círculo der\./.test(await pg.textContent('#log')), 'evento borrado');
    await pg.click('#toasts .toast:has-text("Evento borrado") button:has-text("Deshacer")');
    ok(await esperar(pg, () => /Círculo der\./.test(document.querySelector('#log').textContent), null, 2000), 'deshacer el borrado');
    ok(await esperar(pg, () => /El sistema detectó: Despegue detectado/.test(document.querySelector('#log').textContent), null, 15000), 'en manual, el despegue detectado queda como sugerencia');
    await pg.click('#log .sug button:has-text("Aceptar")');
    ok(/Despegue \(sugerencia aceptada\)/.test(await pg.textContent('#log')), 'sugerencia aceptada con un toque');
    ok(await esperar(pg, () => /Falla el sensor: Brújula/.test(document.querySelector('#toasts').textContent + document.querySelector('#log').textContent), null, 15000), 'aviso: la brújula falla en vuelo');
    await pg.click('#chip-sens'); ok(/con fallos/.test(await filaS('mag')), 'Sensores: brújula con fallos'); await pg.click('#dlg-sens form button');
    ok(/Sensores 2\/3/.test(await pg.textContent('#sens-txt')), 'cabecera tras el fallo: ' + await pg.textContent('#sens-txt'));
    await pg.waitForTimeout(1500);
    await pg.click('#sg-b');
    ok(/Análisis con lo recibido por radio/.test(await pg.textContent('#sg-res')) && /Planeos|Mejor planeo/.test(await pg.textContent('#sg-res')), 'análisis con lo recibido');
    await pg.locator('#dlg-sg').screenshot({ path: shot('f7_analisis_gps.png') });
    await pg.click('#dlg-sg form button');
    ok(await esperar(pg, () => /Aterrizaje detectado|Simulación terminada/.test(document.querySelector('#log').textContent + document.querySelector('#st-txt').textContent), null, 20000), 'aterrizaje');
    // (con el avión ya en el suelo) fijar a mano + validación + deshacer, por fila
    await pg.click('#ref-b');
    const fila = k => `#refs-lista .ref[data-k="${k}"]`;
    await pg.fill(fila('rumbo_pista') + ' .ref-in', '400'); await pg.click(fila('rumbo_pista') + ' .ref-fij');
    ok(/entre 0 y 360/.test(await pg.textContent(fila('rumbo_pista') + ' .ref-err')), 'validación del rumbo (400°)');
    await pg.fill(fila('rumbo_pista') + ' .ref-in', '75'); await pg.click(fila('rumbo_pista') + ' .ref-fij'); await pg.waitForTimeout(150);
    ok(/75 °/.test(await pg.textContent(fila('rumbo_pista') + ' .ref-val')) && /a mano/.test(await pg.textContent(fila('rumbo_pista') + ' .ref-org')), 'rumbo de pista fijado a mano');
    ok(!(await pg.isChecked(fila('rumbo_pista') + ' .ref-auto')), 'al fijarlo a mano se apaga su «auto»');
    ok(await pg.isChecked(fila('alt0') + ' .ref-auto'), 'el «auto» de las demás sigue');
    await pg.fill(fila('casa') + ' .ref-in', '91, 0'); await pg.click(fila('casa') + ' .ref-fij');
    ok(/Latitud/.test(await pg.textContent(fila('casa') + ' .ref-err')), 'validación de la casa');
    await pg.click(fila('rumbo_pista') + ' .ref-des'); await pg.waitForTimeout(150);
    ok(/automático/.test(await pg.textContent(fila('rumbo_pista') + ' .ref-org')), 'deshacer la fila del rumbo: vuelve el del despegue (auto)');
    await pg.click(fila('rumbo_pista') + ' .ref-des'); await pg.waitForTimeout(150);
    ok(/sin fijar/.test(await pg.textContent(fila('rumbo_pista') + ' .ref-val')), '… y otra vez: sin fijar');
    await pg.locator('#dlg-refs').screenshot({ path: shot('f7_referencias.png') });
    await pg.click('#dlg-refs form button');
    await pg.screenshot({ path: shot('f7_vivo.png'), fullPage: false });
    // abrir una sesión .tlm descargada de la caja (con una marca)
    const tlm = ['# UCA&Air · DUMP de la caja', ...Array.from({ length: 30 }, (_, i) => `$TLM,${i + 1},${i * 1000},${(i > 15 ? 20 : 0.3).toFixed(1)},,${i > 12 ? 12 : 0},75.0,36.5296${String(i).padStart(3, '0')},-6.2156000,,,,,,,,3,13,,,,,${i > 15 ? '0.80' : '0.00'},1.2,74.0,4.40`), '# MARCA {"id":"x1","t_ms":20000,"etiqueta":"Pasada a favor","nota":""}'].join('\n');
    await pg.setInputFiles('#tlm-in', { name: 'vuelo_c3.tlm', mimeType: 'text/plain', buffer: Buffer.from(tlm) });
    ok(await esperar(pg, () => /Sesión «vuelo_c3\.tlm»: 30 paquetes/.test(document.querySelector('#st-txt').textContent), null, 4000), 'sesión .tlm abierta');
    ok(/Pasada a favor/.test(await pg.textContent('#log')), 'con sus eventos');

    for (const w of [1400, 1024]) { await pg.setViewportSize({ width: w, height: 900 }); await pg.waitForTimeout(300);
      const [m, e] = await Promise.all([pg.$eval('#lc-trk', x => x.getBoundingClientRect().toJSON()), pg.$eval('.eventos-vivo', x => x.getBoundingClientRect().toJSON())]);
      ok(Math.abs(m.top - e.top) < 2 && m.width > 1.6 * e.width && Math.abs(m.height - e.height) < 3, `${w} px: mapa y eventos en la misma fila (${Math.round(m.width)}×${Math.round(m.height)} y ${Math.round(e.width)}×${Math.round(e.height)})`);
      await pg.locator('.vivo-fila').screenshot({ path: shot(`f8_fila_${w}.png`) }); }
    await pg.setViewportSize({ width: 1300, height: 900 });

    // ================= 2. Dispersión y mini-gráfica (datos inyectados: con IMU e INA219 para tener 4 series) =================
    const p2 = await c0.newPage(); errores(p2, 'dispersión', errs, SIN_ASISTENTE);
    await p2.goto(HTML); await p2.evaluate(() => localStorage.removeItem('ucaair-refs')); await p2.reload(); await p2.waitForTimeout(400);
    await p2.evaluate(() => { resetLive(); for (let i = 0; i < 16; i++) onPacket({ seq: i + 1, t_ms: 1000 * i, alt: 2 + 0.2 * (i % 2), lat: 36.5 + 1e-6 * (i % 3), lon: -6.2, fix: 3, sats: 12, hacc: 1.1, gs: 0.1, vz_gps: 0, pitch: 2 + 0.05 * (i % 2), roll: 0.1, thr: 0, ibat: 0.3 + 0.01 * (i % 2), vbat: 12.4 }); });
    await p2.click('#ref-b'); await p2.selectOption('#refs-seg', '20');
    const series = await p2.$$eval('#rg-leg button', b => b.map(x => x.dataset.k).join(','));
    ok(series === 'alt0,casa,actitud,ibat0', 'mini-gráfica con todas las series: ' + series);
    ok(await visibles(p2) === series && await pulsadas(p2) === '', 'estado inicial: todas visibles, ninguna seleccionada');
    await p2.click('#rg-leg button[data-k="casa"]');
    ok(await visibles(p2) === 'casa' && await pulsadas(p2) === 'casa', '1.er clic: solo esa serie');
    await p2.click('#rg-leg button[data-k="ibat0"]');
    ok(await visibles(p2) === 'casa,ibat0', 'otro clic: se añade para comparar');
    await p2.click('#rg-leg button[data-k="casa"]');
    ok(await visibles(p2) === 'ibat0' && await pulsadas(p2) === 'ibat0', 'clic en una elegida: se quita');
    await p2.click('#rg-leg button[data-k="ibat0"]');
    ok(await visibles(p2) === series && await pulsadas(p2) === '', 'ninguna seleccionada: vuelven todas');
    for (const k of ['alt0', 'casa', 'actitud', 'ibat0']) await p2.click(`#rg-leg button[data-k="${k}"]`);
    ok(await visibles(p2) === series && await pulsadas(p2) === '', 'todas seleccionadas: vuelven todas');
    await p2.focus('#rg-leg button[data-k="actitud"]'); await p2.keyboard.press('Enter');
    ok(await visibles(p2) === 'actitud', 'con teclado (Enter en el botón de la leyenda)');
    await p2.keyboard.press('Space');
    ok(await visibles(p2) === series, '… y Espacio la quita (reset)');
    // tomar del sensor con datos estables: se fija «del sensor»
    await p2.selectOption('#refs-seg', '5');
    await p2.evaluate(() => { let i = 16; const tm = setInterval(() => { onPacket({ seq: i + 1, t_ms: 1000 * i, alt: 2 + 0.1 * (i % 2), lat: 36.5, lon: -6.2, fix: 3, sats: 12, hacc: 1.1, gs: 0.1, vz_gps: 0 }); if (++i > 40) clearInterval(tm); }, 120); });
    await p2.click('#refs-lista .ref[data-k="alt0"] .ref-sen');
    ok(await esperar(p2, () => /del sensor/.test(document.querySelector('#refs-lista .ref[data-k="alt0"]').textContent), null, 8000), 'altura tomada del sensor (promedio con progreso)');
    await p2.click('#refs-lista .ref[data-k="alt0"] .ref-res'); await p2.waitForTimeout(100);
    // altura con un salto de 12 m en la ventana: peligro → no se fija, triángulo rojo y opciones
    await p2.selectOption('#refs-seg', '5');
    await p2.evaluate(() => { let i = 16;  const tm = setInterval(() => { onPacket({ seq: i + 100, t_ms: 1000 * (i + 100), alt: i % 2 ? 2 : 14, lat: 36.5, lon: -6.2, fix: 3, sats: 12, hacc: 1.1, gs: 0.1, vz_gps: 0 }); if (++i > 40) clearInterval(tm); }, 150); });
    await p2.click('#refs-lista .ref[data-k="alt0"] .ref-sen');
    ok(await esperar(p2, () => !!document.querySelector('#refs-lista .ref[data-k="alt0"] .ref-tri.peligro'), null, 8000), 'triángulo rojo de peligro en la fila de la altura');
    ok(/sin fijar/.test(await p2.textContent('#refs-lista .ref[data-k="alt0"] .ref-val')), 'con dispersión peligrosa NO se fija sola la medida');
    ok(/no es representativo/.test(await p2.textContent('#refs-lista .ref[data-k="alt0"] .ref-alerta')), 'globo con la explicación y la recomendación');
    ok(/Peligro/.test(await p2.getAttribute('#refs-lista .ref[data-k="alt0"] .ref-tri', 'aria-label')), 'triángulo accesible (aria-label)');
    await p2.click('#refs-lista .ref[data-k="alt0"] .ref-tri'); await p2.click('#refs-lista .ref[data-k="alt0"] .ref-tri');
    ok(await visibles(p2) === 'alt0', 'pulsar el triángulo deja en la mini-gráfica solo esa serie');
    await p2.locator('#dlg-refs').screenshot({ path: shot('f7_dispersion.png') });
    await p2.click('#refs-lista .ref[data-k="alt0"] .ref-mano');
    ok(await p2.evaluate(() => document.activeElement.classList.contains('ref-in')), '«Fijar a mano» lleva al campo');
    await p2.click('#refs-lista .ref[data-k="alt0"] .ref-acep'); await p2.waitForTimeout(150);
    ok(/aceptada con dispersión alta/.test(await p2.textContent('#refs-lista .ref[data-k="alt0"]')), 'aceptada igualmente: queda marcada');
    ok(/revisar/.test(await p2.textContent('#ref-txt')), 'cabecera: ' + await p2.textContent('#ref-txt'));
    await p2.close();

    // ================= 3. Con el portátil: simulación solo GPS para todos, referencias del portátil y marcas =================
    S = await servidor(8799, '4321');
    const c1 = await b.newContext({ viewport: { width: 1300, height: 900 } });
    const pp = await c1.newPage(); errores(pp, 'portátil', errs);
    await pp.goto(S.url); await pp.waitForTimeout(1200);
    const c2 = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const mv = await c2.newPage(); errores(mv, 'móvil', errs);
    await mv.goto(S.url.replace('127.0.0.1', 'localhost')); await mv.waitForTimeout(1200);
    const r = await fetch(S.url + '/api/admin/simular', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ velocidad: 10, sensores: { imu: false, baro: false, ina: false, rc: false }, previo_s: 40 }) });
    ok(r.ok && (await r.json()).sensores.imu === false, 'simulación para todos con los sensores elegidos');
    ok(await esperar(mv, () => /Referencias: fijadas \(auto/.test(document.querySelector('#ref-txt').textContent), null, 15000), 'el móvil ve las referencias fijadas por el portátil');
    ok(await esperar(pp, () => /Despegue detectado/.test(document.querySelector('#log').textContent), null, 20000), 'despegue (portátil)');
    await fetch(S.url + '/api/eventos/modo', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ modo: 'manual' }) });
    ok(await esperar(mv, () => /Manual/.test(document.querySelector('#ev-modo').textContent), null, 3000), 'el modo manual llega a todos por /ws');
    await mv.click('#ev-bot button[data-et="Círculo izq."]');
    ok(await esperar(pp, () => /Círculo izq\./.test(document.querySelector('#log').textContent), null, 5000), 'el evento del móvil llega al portátil por /ws');
    ok(/Sensores 3\/3/.test(await mv.textContent('#sens-txt')), 'el móvil ve los sensores (estado de la caja por /ws)');
    await mv.click('#chip-sens'); await mv.waitForTimeout(200); await mv.screenshot({ path: shot('f8_sensores_movil.png') }); await mv.click('#dlg-sens form button');
    await mv.screenshot({ path: shot('f7_movil.png') });
    ok(await esperar(pp, () => /terminado/.test(document.querySelector('#toasts').textContent), null, 40000), 'vuelo terminado');
    await pp.click('#t-saved'); await pp.waitForTimeout(800);
    ok(await pp.$('.pend .pd-g') != null, 'el pendiente trae «Análisis»');
    if (await pp.$('.pend .pd-g')) { await pp.click('.pend .pd-g'); ok(/Análisis con lo recibido por radio/.test(await pp.textContent('#sv-detail')) && /Sensores: GPS/.test(await pp.textContent('#sv-detail')) && /Círculo izq\./.test(await pp.textContent('#sv-detail')), 'análisis GPS del vuelo con la marca'); await pp.locator('#sv-detail').screenshot({ path: shot('f7_pendiente_gps.png') }); }
  } catch (e) { fallos++; console.log('EXCEPCIÓN', e.message.slice(0,1500).replace(/\n\s*-\s*(retrying|waiting|done|scrolling|attempting)[^\n]*/g,'')); } finally {
    console.log('ERRORES', JSON.stringify(errs));
    await b.close(); if (S) S.parar();
    console.log(fallos || errs.length ? `\n${fallos} FALLOS, ${errs.length} errores de consola` : '\nTODO BIEN');
    process.exit(fallos || errs.length ? 1 : 0);
  }
})();
