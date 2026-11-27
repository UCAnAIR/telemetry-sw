// Servidor WebSocket mínimo (RFC 6455), sin dependencias.
// Solo hace lo que necesitamos: enviar texto a todos los navegadores,
// responder a ping y cerrar bien. Así no hace falta el paquete «ws».
import { createHash } from 'node:crypto';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

/** Construye una trama de texto o control. @param {number} op @param {Buffer} datos */
function trama(op, datos) {
  const n = datos.length;
  let cab;
  if (n < 126) cab = Buffer.from([0x80 | op, n]);
  else if (n < 65536) { cab = Buffer.alloc(4); cab[0] = 0x80 | op; cab[1] = 126; cab.writeUInt16BE(n, 2); }
  else { cab = Buffer.alloc(10); cab[0] = 0x80 | op; cab[1] = 127; cab.writeBigUInt64BE(BigInt(n), 2); }
  return Buffer.concat([cab, datos]);
}

/**
 * Centro de difusión: guarda los clientes conectados y les manda mensajes.
 */
export class CentroWS {
  constructor() {
    /** @type {Set<import('node:net').Socket>} */
    this.clientes = new Set();
    /** Se llama con cada cliente nuevo para enviarle el estado inicial. @type {(enviar:(t:string)=>void)=>void} */
    this.alConectar = () => {};
  }

  /**
   * Atiende la petición «upgrade» del servidor HTTP en la ruta /ws.
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:net').Socket} socket
   */
  aceptar(req, socket) {
    const clave = req.headers['sec-websocket-key'];
    if (!clave || String(req.headers.upgrade).toLowerCase() !== 'websocket') { socket.destroy(); return; }
    const acepta = createHash('sha1').update(clave + GUID).digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${acepta}\r\n\r\n`);
    socket.setNoDelay(true);
    this.clientes.add(socket);
    let buf = Buffer.alloc(0);
    socket.on('data', d => {
      buf = Buffer.concat([buf, d]);
      // Lee tramas completas del navegador (siempre llegan enmascaradas)
      while (buf.length >= 2) {
        const op = buf[0] & 0x0f; let n = buf[1] & 0x7f, p = 2;
        if (n === 126) { if (buf.length < 4) return; n = buf.readUInt16BE(2); p = 4; }
        else if (n === 127) { if (buf.length < 10) return; n = Number(buf.readBigUInt64BE(2)); p = 10; }
        const mascara = (buf[1] & 0x80) ? 4 : 0;
        if (n > 1 << 20) { socket.destroy(); return; }
        if (buf.length < p + mascara + n) return;
        const m = buf.subarray(p, p + mascara);
        const datos = Buffer.from(buf.subarray(p + mascara, p + mascara + n));
        if (mascara) for (let i = 0; i < datos.length; i++) datos[i] ^= m[i & 3];
        buf = buf.subarray(p + mascara + n);
        if (op === 0x8) { this._quitar(socket, true); return; }
        if (op === 0x9) socket.write(trama(0xA, datos));
      }
    });
    const fin = () => this._quitar(socket, false);
    socket.on('close', fin); socket.on('error', fin); socket.on('end', fin);
    this.alConectar(t => this._enviarA(socket, t));
  }

  _quitar(socket, educado) {
    if (!this.clientes.delete(socket)) return;
    try { if (educado) socket.end(trama(0x8, Buffer.alloc(0))); else socket.destroy(); } catch { /* ya cerrado */ }
  }

  _enviarA(socket, texto) {
    try { socket.write(trama(0x1, Buffer.from(texto, 'utf8'))); } catch { this._quitar(socket, false); }
  }

  /** Envía un texto a todos los navegadores conectados. @param {string} texto */
  difundir(texto) { for (const s of this.clientes) this._enviarA(s, texto); }

  /** Envía un objeto como JSON a todos. @param {object} obj */
  difundirJSON(obj) { this.difundir(JSON.stringify(obj)); }

  cerrarTodo() { for (const s of [...this.clientes]) this._quitar(s, true); }
}
