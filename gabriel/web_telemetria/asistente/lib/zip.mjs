// ZIP sin compresión y sin dependencias, para descargar la carpeta de un vuelo entera.
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { crc32 } from 'node:zlib';

/** Fecha y hora en el formato de MS-DOS que usa el ZIP. */
function dos(d) {
  return { t: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), d: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() };
}

/** @param {{nombre:string, datos:Buffer, fecha?:Date}[]} archivos @returns {Buffer} */
export function crearZip(archivos) {
  const locales = [], central = []; let pos = 0;
  for (const a of archivos) {
    const nombre = Buffer.from(a.nombre, 'utf8'), { t, d } = dos(a.fecha || new Date()), c = crc32(a.datos) >>> 0, n = a.datos.length;
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(0, 8); h.writeUInt16LE(t, 10); h.writeUInt16LE(d, 12);
    h.writeUInt32LE(c, 14); h.writeUInt32LE(n, 18); h.writeUInt32LE(n, 22); h.writeUInt16LE(nombre.length, 26); h.writeUInt16LE(0, 28);
    locales.push(h, nombre, a.datos);
    const cd = Buffer.alloc(46); cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt16LE(0x0800, 8); cd.writeUInt16LE(0, 10); cd.writeUInt16LE(t, 12); cd.writeUInt16LE(d, 14);
    cd.writeUInt32LE(c, 16); cd.writeUInt32LE(n, 20); cd.writeUInt32LE(n, 24); cd.writeUInt16LE(nombre.length, 28); cd.writeUInt32LE(pos, 42);
    central.push(cd, nombre);
    pos += 30 + nombre.length + n;
  }
  const cdBuf = Buffer.concat(central), fin = Buffer.alloc(22);
  fin.writeUInt32LE(0x06054b50, 0); fin.writeUInt16LE(archivos.length, 8); fin.writeUInt16LE(archivos.length, 10); fin.writeUInt32LE(cdBuf.length, 12); fin.writeUInt32LE(pos, 16);
  return Buffer.concat([...locales, cdBuf, fin]);
}

/** ZIP de una carpeta (sin las copias internas para la IA). @param {string} dir @param {string} raiz nombre de la carpeta dentro del ZIP */
export async function zipCarpeta(dir, raiz) {
  const archivos = [];
  const recorrer = async d => {
    for (const e of await readdir(d, { withFileTypes: true })) {
      if (e.name.startsWith('.')) continue;
      const r = join(d, e.name);
      if (e.isDirectory()) await recorrer(r);
      else archivos.push({ nombre: `${raiz}/${relative(dir, r).split(sep).join('/')}`, datos: await readFile(r), fecha: (await stat(r)).mtime });
    }
  };
  await recorrer(dir);
  return crearZip(archivos);
}
