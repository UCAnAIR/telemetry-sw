// Utilidades de las pruebas de Playwright: arrancar el asistente de pruebas y recoger errores.
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const OUT = path.resolve(__dirname, 'out');
const HTML = 'file://' + path.resolve(__dirname, '../web/dist/telemetria_ucaair.html');

/** Arranca tests/servidor_prueba.mjs y espera a que diga LISTO. */
function servidor(puerto, pin = '', usb = '', modo = '') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ucaair-pw-'));
  const p = spawn(process.execPath, [path.join(__dirname, 'servidor_prueba.mjs'), String(puerto), dir, pin, usb, modo], { stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((ok, mal) => {
    const t = setTimeout(() => mal(new Error('el servidor de pruebas no arranca')), 10000);
    p.stdout.on('data', d => { if (String(d).includes('LISTO')) { clearTimeout(t); ok({ url: `http://127.0.0.1:${puerto}`, dir, parar: () => p.kill('SIGTERM'), sinInternet: v => v ? fs.writeFileSync(path.join(dir, 'sin_internet'), '') : fs.rmSync(path.join(dir, 'sin_internet'), { force: true }) }); } });
  });
}

/** Registra los errores de consola y de JS de una página. «permitir» filtra mensajes esperados. */
function errores(pagina, nombre, lista, permitir = null) {
  pagina.on('pageerror', e => lista.push(`${nombre} JS: ${e.message}`));
  pagina.on('console', m => { if (m.type() === 'error' && !(permitir && permitir.test(m.text()))) lista.push(`${nombre} consola: ${m.text()}`); });
}
/** Mensaje que da Chrome cuando no hay asistente en localhost:8787 (esperado en «sin asistente»). */
const SIN_ASISTENTE = /ERR_CONNECTION_REFUSED/;

/** PNG sencillo (fondo de un color con una cruz blanca), para subir fotos en las pruebas. */
function png(w, h, rgb) {
  const zlib = require('zlib'), fila = 1 + w * 3, raw = Buffer.alloc(fila * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const o = j * fila + 1 + i * 3, cruz = Math.abs(i - w / 2) < 3 || Math.abs(j - h / 2) < 3; raw[o] = cruz ? 255 : rgb[0]; raw[o + 1] = cruz ? 255 : rgb[1]; raw[o + 2] = cruz ? 255 : rgb[2]; }
  const trozo = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const k = Buffer.alloc(4); k.writeUInt32BE(zlib.crc32(td)); return Buffer.concat([l, td, k]); };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), trozo('IHDR', ih), trozo('IDAT', zlib.deflateSync(raw)), trozo('IEND', Buffer.alloc(0))]);
}

module.exports = { servidor, errores, OUT, HTML, SIN_ASISTENTE, png };
