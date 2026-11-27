// Cuenta de Claude: ☰ → «Cuenta de Claude» (solo en el portátil): cerrar sesión y entrar con otra.
// NODE_PATH=$(npm root -g) node tests/t8.js
const { chromium } = require('playwright');
const path = require('path');
const { servidor, OUT } = require('./comun');
let fallos = 0;
const ok = (c, t) => { console.log((c ? 'OK   ' : 'FALLO') + ' ' + t); if (!c) fallos++; };
(async () => {
  const S = await servidor(8798, '', '', 'suscripcion');
  const b = await chromium.launch();
  try {
    const pg = await b.newPage({ viewport: { width: 1280, height: 900 } });
    const errs = []; pg.on('pageerror', e => errs.push(e.message));
    pg.on('dialog', d => d.accept());
    await pg.goto(S.url); await pg.waitForFunction(() => document.querySelector('#ai-chip').textContent === 'IA: tu plan Claude', null, { timeout: 15000 });
    await pg.click('#menu-b'); await pg.waitForTimeout(400);
    const vis = await pg.$eval('#m-cuenta-sec', e => !e.hidden);
    ok(vis, 'la sección «Cuenta de Claude» se ve en el portátil');
    ok(/dani@ejemplo\.es/.test(await pg.textContent('#m-cuenta-st')), 'enseña qué cuenta hay: ' + (await pg.textContent('#m-cuenta-st')));
    await pg.$eval('#m-cuenta-sec', e => e.scrollIntoView({ block: 'center' }));
    await pg.screenshot({ path: path.join(OUT, 't8_cuenta_antes.png') });
    await pg.click('#m-cuenta-otra');
    await pg.waitForFunction(() => /companero@ejemplo\.es/.test(document.querySelector('#m-cuenta-st').textContent), null, { timeout: 20000 }).catch(() => {});
    ok(/companero@ejemplo\.es/.test(await pg.textContent('#m-cuenta-st')), 'tras «Entrar con otra cuenta» se ve la cuenta nueva: ' + (await pg.textContent('#m-cuenta-st')));
    await pg.$eval('#m-cuenta-sec', e => e.scrollIntoView({ block: 'center' }));
    await pg.screenshot({ path: path.join(OUT, 't8_cuenta_despues.png') });
    await pg.click('#m-cuenta-cerrar');
    await pg.waitForFunction(() => /Sin sesión/.test(document.querySelector('#m-cuenta-st').textContent), null, { timeout: 15000 }).catch(() => {});
    ok(/Sin sesión/.test(await pg.textContent('#m-cuenta-st')), 'cerrar sesión deja «Sin sesión»');
    // Un móvil (otra IP) no ve la sección
    const est = await (await fetch(S.url + '/api/estado', { headers: { 'x-ip-prueba': '192.168.43.20' } })).json();
    ok(!est.admin && !est.cuenta.correo, 'otro dispositivo no es admin ni ve el correo');
    ok(errs.length === 0, 'sin errores de JS: ' + JSON.stringify(errs));
  } finally { await b.close(); S.parar(); }
  console.log(fallos ? `FALLOS: ${fallos}` : 'TODO BIEN'); process.exit(fallos ? 1 : 0);
})();
