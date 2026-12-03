// Modo competición AeroCup 2027 (clase manual): botón propio, pruebas (despegue, prestaciones en vuelo, lanzamiento de agua),
// suelo de 30 m, energía en Wh, carrera frente a 60 m, piscina en el mapa, viento y vuelta a XtraChallenge.
// NODE_PATH=$(npm root -g) node tests/t12.js
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const { errores, OUT, HTML, SIN_ASISTENTE } = require('./comun');
const shot = n => path.join(OUT, n);
let fallos = 0;
const ok = (cond, txt) => { console.log((cond ? 'OK   ' : 'FALLO') + ' ' + txt); if (!cond) fallos++; };
const esperar = async (pg, fn, arg, ms = 15000) => { try { await pg.waitForFunction(fn, arg, { timeout: ms }); return true; } catch { return false; } };
const texto = async (pg, sel) => (await pg.textContent(sel)).replace(/\s+/g, ' ').trim();

(async () => {
  const b = await chromium.launch();
  const errs = [];
  try {
    const cx = await b.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    const pg = await cx.newPage(); errores(pg, 'aerocup', errs, SIN_ASISTENTE);
    await pg.goto(HTML); await pg.evaluate(() => { localStorage.setItem('ucaair-simx', '10'); localStorage.removeItem('ucaair-comp-aero'); }); await pg.reload(); await pg.waitForTimeout(400);
    await pg.click('#menu-b');
    ok((await pg.$$eval('.modo-sel [data-modo]', L => L.map(b => b.textContent))).join('|') === 'Análisis|XtraChallenge|AeroCup', 'menú: Análisis, XtraChallenge y AeroCup');
    await pg.click('[data-modo="aero"]'); await pg.waitForTimeout(300);
    ok(await pg.evaluate(() => window.__ucaair.PERFIL === 'aero') && /AEROCUP/.test(await pg.textContent('#chip-comp')), 'perfil AeroCup y cabecera «COMPETICIÓN · AEROCUP»');
    ok((await pg.$$eval('#cp-fases [data-fase]', L => L.map(b => b.textContent.trim()))).join(' | ') === 'Prueba de despegue | Prestaciones en vuelo | Lanzamiento de agua', 'botones de las tres pruebas, en orden');
    ok(await pg.$eval('[data-fase="to"]', b => b.getAttribute('aria-pressed') === 'true'), 'empieza en la prueba de despegue');
    await pg.click('#menu-b');
    ok(!(await pg.isVisible('#cp-decl')) && await pg.isVisible('#cp-z-pis') && /30 m/.test(await pg.textContent('#cp-suelo-leg')) && (await pg.inputValue('#cp-pls')) === '30', 'menú de AeroCup: suelo de 30 m, piscina, sin distancia declarada');
    await pg.fill('#cp-lim', '120'); await pg.click('#menu-x');
    // simulador con 40 s quieto: altura 0, despegue, prueba válida al llegar a 30 m
    await pg.evaluate(() => { document.querySelector('#sim-previo').checked = true; });
    await pg.click('#cp-aviso [data-cp="sim"]');
    await esperar(pg, () => window.__ucaair.CPS && window.__ucaair.ultimo());
    await pg.waitForTimeout(1500); await pg.evaluate(() => { const b = document.querySelector('#cp-aviso [data-cp="cero"]'); if (b) b.click(); });
    ok(/60 m/.test(await texto(pg, '#cp-desp .l')), 'carrera frente a 60 m');
    ok(await esperar(pg, () => window.__ucaair.CPS.to && window.__ucaair.CPS.to.valido, null, 60000), 'prueba de despegue válida al llegar a 30 m');
    ok(/VÁLIDO/.test(await texto(pg, '#cp-crono')), 'recuadro: ' + await texto(pg, '#cp-crono'));
    ok(/sin penalización|penalización/.test(await texto(pg, '#cp-desp')), 'carrera con su penalización: ' + await texto(pg, '#cp-desp .s'));
    ok(await esperar(pg, () => window.__ucaair.CPS.subido && !document.querySelector('#cp-aterr').disabled, null, 5000), 'suelo de 30 m activo y botón «Aterrizando» disponible');
    ok(/Energía/.test(await texto(pg, '#cp-aoa .l')) && /Wh/.test(await texto(pg, '#cp-aoa')), 'energía en Wh: ' + await texto(pg, '#cp-aoa .v'));
    ok(/se para con más de 8 m\/s|Sin pitot/.test(await texto(pg, '#cp-va')), 'viento con el límite de AeroCup');
    await pg.screenshot({ path: shot('a1_despegue.png') });
    // prestaciones en vuelo: banderas a mano
    await pg.click('[data-fase="mfp"]'); await pg.waitForTimeout(300);
    ok(/10 \+ 10 tramos/.test(await texto(pg, '#cp-crono .l')), 'recuadro del circuito');
    await pg.click('[data-aero="bandera"]'); await pg.waitForTimeout(1200);
    for (let i = 0; i < 3; i++) { await pg.click('[data-aero="bandera"]'); await pg.waitForTimeout(500); }
    const c1 = await pg.evaluate(() => { const C = window.__ucaair.CPS.circ; return { n: C.n, E: window.__ucaair.CPS.E - C.E0 }; });
    ok(c1.n === 3 && c1.E >= 0, 'circuito: 3 tramos (energía del tramo ' + c1.E.toFixed(3) + ' Wh)');
    const E = await pg.evaluate(() => { const U = window.__ucaair, C = U.CPS, E0 = C.E, t0 = C.tE ?? 0; let t = t0 + 10;  // 12 V · 10 A durante 360 s = 12 Wh
      for (let i = 0; i <= 360; i++) U.compPacket({ t_ms: (t + i) * 1000, alt: 50, gs: 15, vbat: 12, ibat: 10 }, t + i, true); return C.E - E0; });
    ok(Math.abs(E - 12) < 0.05, 'energía: 12 V × 10 A × 6 min = ' + E.toFixed(3) + ' Wh (esperado 12)');
    ok(/3\/20 tramos/.test(await texto(pg, '#cp-crono')) && /al ritmo actual/.test(await texto(pg, '#cp-crono')), 'circuito: tramos y previsión');
    await pg.click('[data-aero="deshacer"]');
    ok(await pg.evaluate(() => window.__ucaair.CPS.circ.n === 2), 'deshacer una bandera');
    await pg.screenshot({ path: shot('a2_circuito.png') });
    // lanzamiento de agua: 20 min, sueltas y piscina
    await pg.click('[data-fase="ad"]'); await pg.waitForTimeout(300);
    await pg.click('[data-aero="ad-ya"]'); await pg.waitForTimeout(1200);
    ok(/19:5\d quedan/.test(await texto(pg, '#cp-crono .v')), 'cuenta atrás de 20 min: ' + await texto(pg, '#cp-crono .v'));
    await pg.click('[data-aero="suelta"]'); await pg.click('[data-aero="suelta"]'); await pg.click('[data-aero="suelta-"]');
    ok(await pg.evaluate(() => window.__ucaair.CPS.ad.sueltas === 1), 'sueltas en la piscina');
    await pg.click('#menu-b'); await pg.click('#cp-z-pis'); await pg.waitForTimeout(900);
    const bx = await pg.$eval('#cp-trk canvas', c => { const r = c.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
    await pg.mouse.click(bx.x + bx.w * 0.45, bx.y + bx.h * 0.55); await pg.waitForTimeout(600);
    ok(await pg.evaluate(() => Array.isArray(window.__ucaair.COMP.zonas.piscina)) && /piscina/.test(await texto(pg, '#cp-casa .l')), 'piscina marcada y flecha hacia ella: ' + await texto(pg, '#cp-casa'));
    await pg.screenshot({ path: shot('a3_agua.png') });
    // cabe en pantalla
    for (const [w, h] of [[1920, 1080], [1366, 768]]) {
      await pg.setViewportSize({ width: w, height: h }); await pg.waitForTimeout(600);
      const m = await pg.evaluate(() => ({ sh: document.documentElement.scrollHeight, ih: innerHeight }));
      ok(m.sh <= m.ih + 1, `cabe en ${w}×${h} sin desplazar`); await pg.screenshot({ path: shot(`a4_${w}x${h}.png`) });
    }
    await pg.setViewportSize({ width: 1440, height: 900 });
    // ZIP
    await pg.click('#menu-b');
    const [dl] = await Promise.all([pg.waitForEvent('download'), pg.click('#cp-dl')]);
    const f = path.join(OUT, dl.suggestedFilename()); await dl.saveAs(f); const buf = fs.readFileSync(f);
    ok(/^competicion_aerocup_/.test(dl.suggestedFilename()) && buf.includes('AeroCup 2027') && buf.includes('"circuitos"') && buf.includes('"lanzamiento_agua"'), 'ZIP de AeroCup: ' + dl.suggestedFilename());
    // vuelta a XtraChallenge: sus recuadros y botones
    await pg.click('[data-modo="comp"]'); await pg.waitForTimeout(400);
    ok(/objetivo/.test(await texto(pg, '#cp-crono .l')) && /Ángulo de ataque/.test(await texto(pg, '#cp-aoa .l')) && (await pg.$$eval('#cp-fases [data-fase]', L => L.map(b => b.textContent.trim()))).join(' | ') === '1 · Despegue y planeo | Pitstop | 2 · Despegue y pilones', 'vuelta a XtraChallenge con sus recuadros y fases');
    ok(await pg.evaluate(() => window.__ucaair.COMP.plSuelo === 10), 'XtraChallenge conserva su suelo de 10 m');
    await pg.reload(); await pg.waitForTimeout(400);
    ok(await pg.evaluate(() => window.__ucaair.PERFIL === 'xc') && await pg.isVisible('#v-comp'), 'se recuerda el modo al recargar');
  } catch (e) { console.log('ERROR', e); fallos++; }
  ok(!errs.length, 'sin errores de JavaScript' + (errs.length ? ': ' + errs.slice(0, 3).join(' | ') : ''));
  await b.close();
  console.log(fallos ? `\n${fallos} FALLOS` : '\nTODO OK'); process.exit(fallos ? 1 : 0);
})();
