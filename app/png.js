// Olho de gato: lê PNG simples (8 bits, RGB ou RGBA, sem entrelaçamento) sem biblioteca de fora.
// Serve pros ícones do site oficial (64x64 RGBA) e pros prints de teste. Devolve { w, h, px } com px em RGBA.
'use strict';
const zlib = require('zlib');

function lerPng(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('não é PNG');
  let p = 8, w = 0, h = 0, prof = 0, tipo = 0, entrel = 0;
  const dados = [];
  let paleta = null, trns = null;
  while (p < buf.length) {
    const n = buf.readUInt32BE(p), t = buf.toString('ascii', p + 4, p + 8), d = buf.subarray(p + 8, p + 8 + n);
    if (t === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); prof = d[8]; tipo = d[9]; entrel = d[12]; }
    else if (t === 'PLTE') paleta = d;
    else if (t === 'tRNS') trns = d;
    else if (t === 'IDAT') dados.push(d);
    else if (t === 'IEND') break;
    p += 12 + n;
  }
  if (prof !== 8 || entrel) throw new Error(`PNG não suportado (prof ${prof}, entrel ${entrel})`);
  const canais = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[tipo];
  if (!canais) throw new Error(`PNG tipo ${tipo} não suportado`);
  const cru = zlib.inflateSync(Buffer.concat(dados));
  const lin = w * canais, sai = Buffer.alloc(w * h * 4);
  let ant = Buffer.alloc(lin), at = Buffer.alloc(lin), q = 0;
  for (let y = 0; y < h; y++) {
    const f = cru[q++];
    for (let i = 0; i < lin; i++) {
      const a = i >= canais ? at[i - canais] : 0, b = ant[i], c = i >= canais ? ant[i - canais] : 0;
      let v = cru[q++];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      at[i] = v & 255;
    }
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4, s = x * canais;
      if (tipo === 6) { sai[o] = at[s]; sai[o + 1] = at[s + 1]; sai[o + 2] = at[s + 2]; sai[o + 3] = at[s + 3]; }
      else if (tipo === 2) { sai[o] = at[s]; sai[o + 1] = at[s + 1]; sai[o + 2] = at[s + 2]; sai[o + 3] = 255; }
      else if (tipo === 0) { sai[o] = sai[o + 1] = sai[o + 2] = at[s]; sai[o + 3] = 255; }
      else if (tipo === 4) { sai[o] = sai[o + 1] = sai[o + 2] = at[s]; sai[o + 3] = at[s + 1]; }
      else { const k = at[s]; sai[o] = paleta[k * 3]; sai[o + 1] = paleta[k * 3 + 1]; sai[o + 2] = paleta[k * 3 + 2]; sai[o + 3] = trns && k < trns.length ? trns[k] : 255; }
    }
    const tmp = ant; ant = at; at = tmp;
  }
  return { w, h, px: sai };
}

module.exports = { lerPng };
