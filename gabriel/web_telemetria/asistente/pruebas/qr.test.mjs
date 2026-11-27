import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generarQR, qrTexto } from '../lib/qr.mjs';

// La lectura real del QR se comprobó con OpenCV (cv2.QRCodeDetector) para
// versiones 1 a 8 y niveles L y M. Aquí se comprueba la estructura.
test('QR: tamaño, patrones de posición y temporización', () => {
  const M = generarQR('http://192.168.43.17:8787', 'M');
  assert.equal(M.length, 25); // versión 2
  const finder = (x, y) => { for (let d = 0; d < 7; d++) { assert.ok(M[y][x + d] && M[y + 6][x + d] && M[y + d][x] && M[y + d][x + 6]); } assert.ok(M[y + 3][x + 3]); assert.ok(!M[y + 1][x + 1]); };
  finder(0, 0); finder(18, 0); finder(0, 18);
  for (let i = 8; i < 17; i++) { assert.equal(M[6][i], i % 2 === 0); assert.equal(M[i][6], i % 2 === 0); }
  assert.ok(M[25 - 8][8], 'módulo oscuro fijo');
  assert.ok(qrTexto(M).split('\n').length > 10);
  assert.throws(() => generarQR('x'.repeat(400)));
});
