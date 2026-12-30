import jsQR from 'jsqr';
import QRCode from 'qrcode';
import { describe, expect, it } from 'vitest';

// Draws a QR the way My schedule does (error correction M, 2-module quiet
// zone) as black-on-white pixels, then reads it the way the gate does.
function render(text, { moduleSize = 4, margin = 2 } = {}) {
  const { modules } = QRCode.create(text, { errorCorrectionLevel: 'M' });
  const size = (modules.size + margin * 2) * moduleSize;
  const pixels = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let row = 0; row < modules.size; row++) {
    for (let col = 0; col < modules.size; col++) {
      if (!modules.get(row, col)) continue;
      for (let dy = 0; dy < moduleSize; dy++) {
        for (let dx = 0; dx < moduleSize; dx++) {
          const y = (row + margin) * moduleSize + dy;
          const x = (col + margin) * moduleSize + dx;
          pixels.fill(0, (y * size + x) * 4, (y * size + x) * 4 + 3);
        }
      }
    }
  }
  return { pixels, size };
}

describe('pass QR', () => {
  it('is read back exactly by the gate scanner', () => {
    // A real-length token: version, ids, expiry, nonce and signature.
    const token =
      'KLP1.6f1c2b9e-3a4d-4c8e-9f21-7b5d0e8a1c34.3.1798380000.Qm9vZ2xlIG5vbmNlIQ.' +
      'a3F9c0d1e2b4a5968778695a4b3c2d1e0f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c';
    const { pixels, size } = render(token);

    const read = jsQR(pixels, size, size, { inversionAttempts: 'dontInvert' });

    expect(read?.data).toBe(token);
  });
});
