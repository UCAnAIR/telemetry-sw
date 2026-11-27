// Modo «plan de Claude» (suscripción, Agent SDK falso): el portátil usa la IA; los demás dispositivos
// solo ven lo hecho y, si cargan una SD, el análisis espera a que lo confirme el portátil.
// NODE_PATH=$(npm root -g) node tests/t5.js
const { chromium } = require('playwright');
const path = require('path');
const { servidor, errores, OUT } = require('./comun');
const shot = n => path.join(OUT, n);
let fallos = 0;
const ok = (cond, txt) => { console.log((cond ? 'OK   ' : 'FALLO') + ' ' + txt); if (!cond) fallos++; };
const esperar = async (pg, fn, arg, ms = 10000) => { try { await pg.waitForFunction(fn, arg, { timeout: ms }); return true; } catch { return false; } };
const api = async (S, ruta) => (await fetch(S.url + ruta)).json();
const MSG = 'La IA usa la cuenta personal de Daniel: pídeselo a quien tiene el portátil.';

(async () => {
  const S = await servidor(8796, '', '', 'suscripcion'), SN = await servidor(8797, '', '', 'suscripcion_sin_sesion');
  const b = await chromium.launch();
  const errs = [];
  try {
    const est = await api(S, '/api/estado');
    ok(est.iaModo === 'suscripcion' && est.cuenta.estado === 'conectada' && est.iaCompartida === false, 'el asistente arranca en modo «tu plan de Claude»: ' + JSON.stringify(est.cuenta));
    // ================= 1. Portátil =================
    const c1 = await b.newContext({ viewport: { width: 1400, height: 900 } });
    const pg = await c1.newPage(); errores(pg, 'portátil', errs);
    await pg.goto(S.url); await pg.waitForTimeout(1200);
    ok(await pg.textContent('#ai-chip') === 'IA: tu plan Claude', 'chip del portátil: ' + await pg.textContent('#ai-chip'));
    await pg.click('#t-post'); await pg.click('#demo');
    ok(await esperar(pg, () => /El despegue fue de/.test(document.querySelector('#ai-log').textContent), null, 20000), 'resumen automático al cargar la SD, con el plan de Claude');
    ok(/con tu plan de Claude/.test(await pg.textContent('#ai-st')), 'explica que gasta del plan: ' + (await pg.textContent('#ai-st')).slice(0, 90));
    ok(await esperar(pg, () => window.__ucaair.REV.ia && window.__ucaair.REV.ia.length === 2, null, 20000), 'y revisión con IA al cargar la SD');
    await pg.screenshot({ path: shot('p_portatil.png') });

    // ================= 2. Móvil (otro dispositivo) =================
    const c2 = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, extraHTTPHeaders: { 'x-ip-prueba': '192.168.43.77' } });
    const mv = await c2.newPage(); errores(mv, 'móvil', errs);
    await mv.goto(S.url); await mv.waitForTimeout(1200);
    ok(await mv.textContent('#ai-chip') === 'IA: plan de Daniel', 'chip del móvil: ' + await mv.textContent('#ai-chip'));
    await mv.tap('#menu-b'); await mv.waitForTimeout(300);
    ok(await mv.isDisabled('#m-forzar') && await mv.textContent('#m-forzar-n') === MSG, 'el móvil no puede forzar el análisis: ' + await mv.textContent('#m-forzar-n'));
    await mv.tap('#velo', { position: { x: 195, y: 30 } });
    await mv.tap('#t-post'); await mv.tap('#demo'); await mv.waitForTimeout(800);
    ok(await mv.isDisabled('#ai-sum') && (await mv.textContent('#ai-st')).includes(MSG), 'los botones de IA del móvil están apagados y dicen por qué');
    ok(await esperar(mv, () => /espera a que se confirme en el portátil/.test(document.querySelector('#rev-res').textContent) && /Análisis pendiente/.test(document.querySelector('#ai-log').textContent), null, 10000), 'el análisis automático de la SD del móvil queda pendiente del portátil');
    await mv.screenshot({ path: shot('p_movil_pendiente.png') });
    const cola = await api(S, '/api/ia/cola');
    ok(cola.filter(t => t.estado === 'espera_confirmacion').length === 2, 'en la cola: resumen y revisión esperando confirmación');
    // el portátil recibe el aviso y confirma
    ok(await esperar(pg, () => /Otro dispositivo ha cargado una SD/.test(document.querySelector('#toasts').textContent), null, 8000), 'el portátil recibe el aviso');
    await pg.screenshot({ path: shot('p_portatil_aviso.png') });
    await pg.click('#toasts .toast:has-text("Otro dispositivo") button:has-text("Confirmar")');
    const recibe = await esperar(mv, () => window.__ucaair.REV.ia && window.__ucaair.REV.ia.length === 2, null, 25000);
    ok(recibe, 'confirmado: el móvil recibe la revisión de la IA' + (recibe ? '' : ' ' + JSON.stringify((await api(S, '/api/ia/cola')).map(t => [t.tipo, t.estado, t.error])) + JSON.stringify(await mv.evaluate(() => window.__ucaair.REV))));
    const vs = await api(S, '/api/vuelos');
    ok(vs.length >= 1 && vs.some(v => /El despegue fue de/.test(v.summary || '')), 'y el resumen queda en el vuelo guardado');
    await mv.tap('#t-saved'); await mv.waitForTimeout(500);
    await mv.screenshot({ path: shot('p_movil_listo.png') });
    // la API rechaza la IA desde el móvil
    ok((await fetch(S.url + '/api/ia/chat', { method: 'POST', headers: { 'content-type': 'application/json', 'x-ip-prueba': '192.168.43.77' }, body: JSON.stringify({ mensajes: [{ role: 'user', content: 'hola' }] }) })).status === 403, '403 si otro dispositivo llama a la IA directamente');

    // ================= 3. Sin sesión =================
    const c3 = await b.newContext({ viewport: { width: 1280, height: 800 } });
    const ps = await c3.newPage(); errores(ps, 'sin sesión', errs);
    await ps.goto(SN.url); await ps.waitForTimeout(1200);
    ok(await ps.textContent('#ai-chip') === 'IA: inicia sesión', 'sin sesión: chip «IA: inicia sesión»');
    await ps.click('#t-post'); await ps.click('#demo'); await ps.waitForTimeout(800);
    ok(/Conectar cuenta Claude\.bat/.test(await ps.textContent('#ai-st')), 'dice cómo conectarla');
    await ps.click('#menu-b');
    ok(await ps.isDisabled('#m-forzar') && /Conectar cuenta Claude/.test(await ps.textContent('#m-forzar-n')), '«Forzar» apagado con la explicación');
    await ps.click('#menu-x'); await ps.screenshot({ path: shot('p_sin_sesion.png') });
  } catch (e) { console.log('FALLO excepción:', e && e.stack || e); fallos++; }
  finally { await b.close(); S.parar(); SN.parar(); }
  console.log('ERRORES', JSON.stringify(errs));
  if (errs.length) fallos++;
  console.log(fallos ? `\n${fallos} FALLOS` : '\nTODO BIEN');
  process.exit(fallos ? 1 : 0);
})();
