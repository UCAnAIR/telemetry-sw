// Menú principal (☰), «Forzar análisis con IA», revisión de valores (reglas + IA) y fórmulas.
// Con el asistente real y el cliente de IA falso. Escritorio y móvil, día y noche.
// NODE_PATH=$(npm root -g) node tests/t4.js
const { chromium } = require('playwright');
const path = require('path');
const { servidor, errores, OUT } = require('./comun');
const shot = n => path.join(OUT, n);
let fallos = 0;
const ok = (cond, txt) => { console.log((cond ? 'OK   ' : 'FALLO') + ' ' + txt); if (!cond) fallos++; };
const esperar = async (pg, fn, arg, ms = 10000) => { try { await pg.waitForFunction(fn, arg, { timeout: ms }); return true; } catch { return false; } };
const api = async (S, ruta) => (await fetch(S.url + ruta)).json();

(async () => {
  const S = await servidor(8794);
  const b = await chromium.launch();
  const errs = [];
  try {
    // ================= 1. Menú en el escritorio =================
    const c1 = await b.newContext({ viewport: { width: 1400, height: 900 } });
    const pg = await c1.newPage(); errores(pg, 'escritorio', errs);
    await pg.goto(S.url); await pg.waitForTimeout(1200);
    const mb = await pg.$('#menu-b');
    ok(await mb.getAttribute('aria-label') === 'Menú' && await mb.isVisible(), 'botón ☰ visible con aria-label «Menú»');
    const caja = await mb.boundingBox();
    ok(caja.y < 80 && caja.x > 1200 && Math.abs(caja.width - caja.height) < 2, `botón cuadrado arriba a la derecha (${Math.round(caja.x)},${Math.round(caja.y)} ${Math.round(caja.width)}×${Math.round(caja.height)})`);
    await pg.click('#menu-b');
    ok(await pg.isVisible('#menu-p') && await mb.getAttribute('aria-expanded') === 'true', 'el menú se abre (panel lateral)');
    ok(await pg.evaluate(() => document.activeElement.id === 'menu-x'), 'el foco va al botón de cerrar');
    ok(await pg.isDisabled('#m-forzar') && /nada que analizar/.test(await pg.textContent('#m-forzar-n')), '«Forzar análisis» desactivado y explica por qué: ' + await pg.textContent('#m-forzar-n'));
    const pb = await pg.$eval('#menu-p', e => { const r = e.getBoundingClientRect(); return { x: r.x, w: r.width, h: r.height }; });
    ok(pb.x + pb.w >= 1399 && pb.h >= 899, 'en el escritorio es un panel a la derecha de toda la altura');
    // el foco no se escapa del panel
    for (let i = 0; i < 40; i++) await pg.keyboard.press('Tab');
    ok(await pg.evaluate(() => document.querySelector('#menu-p').contains(document.activeElement)), 'con Tab el foco se queda dentro del menú');
    await pg.screenshot({ path: shot('m_menu_escritorio.png') });
    await pg.keyboard.press('Escape');
    ok(await pg.isHidden('#menu-p') && await pg.evaluate(() => document.activeElement.id === 'menu-b'), 'Esc cierra el menú y devuelve el foco al ☰');

    // ================= 2. Ajustes del portátil =================
    await pg.click('#menu-b');
    ok(await pg.isChecked('#aj-autoSD') && await pg.isChecked('#aj-revSD') && await pg.isChecked('#aj-autoVivo') && await pg.isChecked('#aj-revVivo'), 'interruptores con los valores del portátil (todo activado)');
    await pg.click('label:has(#aj-autoSD)'); await pg.click('label:has(#aj-revSD)');
    ok(await esperar(pg, () => /Guardado en el portátil/.test(document.querySelector('#aj-st').textContent)), 'los ajustes se guardan en el portátil');
    const aj = await api(S, '/api/ajustes');
    ok(aj.autoSD === false && aj.revSD === false && aj.revVivo === true, 'GET /api/ajustes refleja el cambio: ' + JSON.stringify(aj));
    await pg.click('#menu-x');

    // ================= 3. Vuelo de la SD solo con reglas (IA al cargar apagada) =================
    await pg.click('#t-post'); await pg.click('#demo'); await pg.waitForTimeout(500); await pg.fill('#sv-n', 'Ensayo menú');
    await esperar(pg, () => !document.querySelector('#rev-res').hidden);
    await pg.waitForTimeout(800);
    const n0 = await pg.evaluate(() => window.__ucaair.REV.ia);
    ok(n0 === null && /apagada/.test(await pg.textContent('#rev-res')) && /nada raro/.test(await pg.textContent('#rev-res')), 'con la revisión al cargar la SD apagada no se llama a la IA: ' + (await pg.textContent('#rev-res')).slice(0, 120));

    // ================= 4. Forzar análisis con IA =================
    await pg.click('#menu-b');
    ok(!(await pg.isDisabled('#m-forzar')) && /vuelo cargado en Post-vuelo/.test(await pg.textContent('#m-forzar-n')), 'forzar: objetivo = el vuelo cargado en Post-vuelo');
    await pg.click('#m-forzar');
    ok(await esperar(pg, () => !document.querySelector('#m-forzar-p').hidden && /Analizando/.test(document.querySelector('#m-forzar-t').textContent), null, 3000), 'se ve el progreso («Analizando… n s»)');
    await pg.screenshot({ path: shot('m_forzando.png') });
    ok(await esperar(pg, () => /Análisis terminado/.test(document.querySelector('#toasts').textContent), null, 30000), 'forzar: aviso de análisis terminado');
    ok(await pg.isHidden('#menu-p'), 'el menú se cierra al terminar y se ve el resultado');
    ok(/El despegue fue de/.test(await pg.textContent('#ai-log')), 'forzar: resumen nuevo de la IA (cliente falso)');
    const rev = await pg.evaluate(() => window.__ucaair.REV);
    ok(rev.ia && rev.ia.length === 2, 'forzar: revisión de la IA con 2 avisos');
    ok(await pg.isVisible('#strip [data-k="CL_despegue"] .rev.ia.error, #r-to [data-k="CL_despegue"] .rev.ia.error'), 'circulito rojo (de la IA) sobre el C_L');
    const txtRev = await pg.textContent('#rev-res');
    ok(/Prueba de aviso general de la IA/.test(txtRev), 'el aviso «general» de la IA sale en la lista de la revisión');
    // ================= 5. Globo con el motivo (ratón) y marcas =================
    const dot = await pg.$('#r-to [data-k="CL_despegue"] > .rev.ia');
    await dot.scrollIntoViewIfNeeded(); await dot.hover();
    ok(await esperar(pg, () => !document.querySelector('#globo').hidden, null, 2000), 'al pasar el ratón sale el globo');
    const g = await pg.textContent('#globo');
    ok(/Lo ha detectado la IA/.test(g) && /Qué hacer:/.test(g) && /Marcar como revisado/.test(g), 'el globo dice motivo, quién lo detectó, sugerencia y los botones');
    ok(/<b>sin negrita<\/b>/.test(g) && !(await pg.$('#globo b:text("sin negrita")')), 'el texto de la IA en el globo va escapado');
    await pg.waitForTimeout(400); await pg.screenshot({ path: shot('m_globo.png') });
    await pg.mouse.move(5, 5); await pg.waitForTimeout(600);
    ok(await pg.isHidden('#globo'), 'el globo se esconde al quitar el ratón');
    // marcar el aviso general como revisado (desde la lista) antes de guardar
    await pg.click('#rev-res button[data-marca="revisado"]');
    ok(await esperar(pg, () => !/Prueba de aviso general/.test(document.querySelector('#rev-res').textContent)), 'marcado como revisado: desaparece de la lista');
    ok(/Se guardará con el vuelo/.test(await pg.textContent('#toasts')), 'sin guardar todavía: la marca se guarda con el vuelo');
    ok(/Ver también los revisados o ignorados \(1\)/.test(await pg.textContent('#rev-res')), 'se pueden volver a ver los revisados');
    await pg.click('#sv-b');
    await esperar(pg, () => /Guardado/.test(document.querySelector('#sv-st').textContent));
    const vs = await api(S, '/api/vuelos'); const v = vs.find(x => x.name === 'Ensayo menú');
    ok(v && v.revisionIA && v.revisionIA.items.length === 2 && Object.values(v.revisionMarcas || {}).some(m => m.estado === 'revisado'), 'el vuelo guardado lleva la revisión de la IA y la marca');
    // ignorar uno de las reglas o de la IA con el vuelo ya guardado: va directo al portátil
    await dot.hover(); await esperar(pg, () => !document.querySelector('#globo').hidden, null, 2000);
    await pg.click('#globo button[data-marca="ignorado"]');
    ok(await esperar(pg, () => /Guardado en el vuelo/.test(document.querySelector('#toasts').textContent)), 'con el vuelo guardado, «Ignorar» se guarda en el portátil');
    const v2 = await api(S, '/api/vuelos/' + encodeURIComponent(v.id));
    ok(Object.values(v2.revisionMarcas).some(m => m.estado === 'ignorado'), 'la marca «ignorado» está en el vuelo');
    ok(!(await pg.$('#r-to [data-k="CL_despegue"] > .rev.ia')), 'el circulito ignorado ya no se ve');
    // volver a mostrar (desde «ver los revisados»)
    await pg.click('#rev-ver');
    ok(await pg.isVisible('#r-to [data-k="CL_despegue"] > .rev.ia'), '«Ver los revisados» vuelve a enseñar los circulitos');
    await pg.click('#rev-ver');

    // ================= 6. Fórmulas y «¿Cómo se calcula?» =================
    await pg.click('#menu-b'); await pg.click('#m-form');
    ok(await pg.isVisible('#dlg-form') && await pg.$$eval('#form-fichas .ficha', e => e.length) >= 12, 'diálogo de fórmulas con una ficha por magnitud');
    ok(await pg.isVisible('#fx-alfa svg.alfa-svg') && /6 − 3 \+ 2 = 5°/.test(await pg.textContent('#fx-alfa')), 'la ficha de α trae el dibujo y el ejemplo 6 − 3 + 2 = 5°');
    await pg.screenshot({ path: shot('m_formulas.png') });
    await pg.keyboard.press('Escape');
    await pg.hover('#strip [data-k="alfa_critico_deg"]'); await pg.click('#strip [data-k="alfa_critico_deg"] .mas');
    await pg.click('.menu button:has-text("¿Cómo se calcula?")');
    ok(await esperar(pg, () => document.querySelector('#dlg-form').open && document.activeElement.id === 'fx-alfa'), 'menú del dato → «¿Cómo se calcula?» abre la ficha de α');
    await pg.keyboard.press('Escape');

    // ================= 7. Reglas: casos límite =================
    const R = await pg.evaluate(() => {
      const U = window.__ucaair, A = { CLlo: 2.3, VLO: 6, rho: 1.2, aCrit: 30, opt: { aOpt: 8, ldOpt: 30, aStar: NaN, CLa: 0.3 }, wind: { v: 16, how: 'a mano' }, glides: [], nzMax: 7, tdPeak: 4, vbat: Float64Array.from([3.6, 2.9, 3.4]), sTO: 10, sGPS: 30, h: [0, 130], i0: 0, iLO: 3000, iTD: 0 };
      const r = U.reglasSD(A, { m: 3, S: 0.4 }, { nombre: 'X', masa_despegue_kg: 2, alargamiento: 7 }).map(x => x.clave + ':' + x.nivel);
      const ok0 = U.reglasSD({ CLlo: 1.1, VLO: 12, rho: 1.2, aCrit: 12, opt: { aOpt: 8, ldOpt: 11, aStar: 7, CLa: 0.08 }, wind: { v: 2 }, glides: [], nzMax: 2, tdPeak: 1.5, vbat: [3.9], sTO: 17, sGPS: 18, h: [0, 90], iLO: 0, iTD: 0 }, { m: 3, S: 0.4 }, null).filter(x => x.clave !== 'general');
      const vivo = U.reglasVivo({ alt: 125, vbat: 3.2, nz: 2, aoa: 3, loss: 0, rssi: -80 }).map(x => x.clave + ':' + x.nivel);
      return { r, ok0: ok0.length, vivo };
    });
    const tiene = k => R.r.includes(k);
    ok(['CL_despegue:error', 'v_aire_despegue_ms:aviso', 'alfa_critico_deg:error', 'viento_cara_ms:error', 'LD_en_optimo:error', 'n_max_g:error', 'pico_aterrizaje_g:aviso', 'bateria_min_v:error', 'dist_despegue_m:aviso', 'altura_max_m:error', 'CLalfa_por_grado:error', 'CL_despegue:aviso'].every(tiene), 'reglas de la SD: detecta C_L, V<Vs, α, viento, L/D, n, toma, batería, IMU≠GPS, altura, C_Lα y masa≠ficha: ' + R.r.join(' '));
    ok(R.ok0 === 0, 'reglas de la SD: un vuelo normal no da avisos');
    ok(R.vivo.join() === 'alt:error,vbat:aviso', 'reglas en vivo: altura > 120 m (error) y batería < 3,3 V (aviso): ' + R.vivo.join());
    // umbral «solo errores»: los avisos dejan de pintarse
    await pg.click('#menu-b'); await pg.selectOption('#aj-umbral', 'errores');
    await esperar(pg, () => /Guardado en el portátil/.test(document.querySelector('#aj-st').textContent));
    ok(await pg.evaluate(() => [...document.querySelectorAll('#post-out .rev')].every(b => b.classList.contains('error'))), '«Solo errores»: solo quedan circulitos rojos');
    await pg.selectOption('#aj-umbral', 'todo'); await pg.waitForTimeout(400); await pg.click('#menu-x');

    // ================= 8. Modo noche =================
    await pg.click('#menu-b'); await pg.click('#m-tema'); await pg.waitForTimeout(300);
    ok(await pg.evaluate(() => document.documentElement.dataset.theme === 'dark') && /modo día/.test(await pg.textContent('#m-tema')), 'el menú cambia a modo noche');
    await pg.screenshot({ path: shot('m_menu_noche.png') });
    await pg.click('#menu-x');
    await (await pg.$('#r-to [data-k="CL_despegue"]')).scrollIntoViewIfNeeded();
    await pg.click('#rev-ver'); const d2 = await pg.$('#r-to [data-k="CL_despegue"] > .rev.ia'); await d2.hover(); await pg.waitForTimeout(500);
    await pg.screenshot({ path: shot('m_globo_noche.png') });
    await pg.mouse.move(5, 5); await pg.click('#rev-ver');
    await pg.click('#menu-b'); await pg.click('#m-tema'); await pg.click('#menu-x');

    // ================= 9. Móvil: hoja inferior y globo al tocar =================
    const c2 = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    const mv = await c2.newPage(); errores(mv, 'móvil', errs);
    await mv.goto(S.url); await mv.waitForTimeout(1200);
    await mv.tap('#menu-b'); await mv.waitForTimeout(500);
    const hb = await mv.$eval('#menu-p', e => { const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, w: r.width }; });
    ok(Math.abs(hb.bottom - 844) < 2 && hb.top > 60 && hb.w >= 389, `en el móvil el menú es una hoja que sube desde abajo (arriba en ${Math.round(hb.top)} px)`);
    ok(/último vuelo en vivo|nada que analizar|vuelo cargado/.test(await mv.textContent('#m-forzar-n')), 'el móvil también puede forzar el análisis (explicado)');
    await mv.waitForTimeout(400);
    await mv.screenshot({ path: shot('m_menu_movil.png') });
    await mv.tap('#velo', { position: { x: 195, y: 30 } });
    ok(await mv.isHidden('#menu-p'), 'tocar fuera cierra la hoja');
    // abrir el vuelo guardado: recupera la revisión y las marcas del portátil
    await mv.tap('#t-saved'); await esperar(mv, () => document.querySelectorAll('#sv-tb .sv-o, .sv-o').length > 0);
    await mv.tap('.sv-o');
    ok(await esperar(mv, () => !document.querySelector('#rev-res').hidden && window.__ucaair.REV.ia && window.__ucaair.REV.ia.length === 2), 'el móvil abre el vuelo guardado con su revisión de la IA');
    ok(/Ver también los revisados o ignorados \(2\)/.test(await mv.textContent('#rev-res')), 'y con las dos marcas guardadas (revisado + ignorado)');
    await mv.tap('#rev-ver');
    const d3 = await mv.$('#r-to [data-k="CL_despegue"] > .rev.ia'); await d3.scrollIntoViewIfNeeded(); await d3.tap();
    ok(await esperar(mv, () => !document.querySelector('#globo').hidden, null, 2000), 'al tocar el circulito sale el globo');
    ok(/ignorado/.test(await mv.textContent('#globo')) && /Volver a mostrar/.test(await mv.textContent('#globo')), 'el globo dice que está ignorado y deja volver a mostrarlo');
    await mv.waitForTimeout(400); await mv.screenshot({ path: shot('m_globo_movil.png') });
    await mv.tap('#globo button[data-marca=""]');
    ok(await esperar(mv, () => /vuelve a verse/.test(document.querySelector('#toasts').textContent)), '«Volver a mostrar» quita la marca');
    const v3 = await api(S, '/api/vuelos/' + encodeURIComponent(v.id));
    ok(Object.keys(v3.revisionMarcas).length === 1, 'en el portátil queda solo una marca');

    // ================= 10. Forzar con datos en vivo (simulación en el aire) =================
    const c3 = await b.newContext({ viewport: { width: 1280, height: 860 } });
    const pv = await c3.newPage(); errores(pv, 'vivo', errs);
    await pv.goto(S.url); await pv.waitForTimeout(1000);
    await pv.evaluate(() => fetch('/api/admin/simular', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ velocidad: 2 }) }));
    ok(await esperar(pv, () => window.__ucaair.Asis.e && window.__ucaair.Asis.e.fase === 'aire' || +document.querySelector('#rec-n').textContent.split(' ')[0] > 40, null, 30000), 'simulación en el aire');
    // sin vuelo cargado ni vuelos en vivo terminados, pero hay un vuelo guardado de la SD: el objetivo es lo que llega en vivo
    await pv.click('#menu-b');
    ok(/datos en vivo de ahora mismo/.test(await pv.textContent('#m-forzar-n')), 'forzar: objetivo = los datos en vivo: ' + await pv.textContent('#m-forzar-n'));
    await pv.click('#m-forzar');
    ok(await esperar(pv, () => document.querySelector('#dlg-forzar').open && /Vuelo en vivo de/.test(document.querySelector('#forzar-txt').textContent), null, 20000), 'forzar en vivo: resumen en el diálogo');
    ok(await esperar(pv, () => /Se perdió el/.test(document.querySelector('#forzar-rev').textContent), null, 20000), 'forzar en vivo: revisión de la IA en el diálogo');
    ok(await pv.isVisible('#forzar-aviso'), 'avisa de que el avión sigue volando');
    ok(await esperar(pv, () => !!document.querySelector('#k-loss > .rev.ia'), null, 5000), 'circulito de la IA sobre «Paquetes perdidos»');
    await pv.waitForTimeout(300); await pv.screenshot({ path: shot('m_forzar_vivo.png') });
    await pv.keyboard.press('Escape');
    await pv.evaluate(() => fetch('/api/admin/simular', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ accion: 'parar' }) }));
    await pg.waitForTimeout(500);
  } catch (e) { console.log('FALLO excepción:', e && e.stack || e); fallos++; }
  finally { await b.close(); S.parar(); }
  console.log('ERRORES', JSON.stringify(errs));
  if (errs.length) fallos++;
  console.log(fallos ? `\n${fallos} FALLOS` : '\nTODO BIEN');
  process.exit(fallos ? 1 : 0);
})();
