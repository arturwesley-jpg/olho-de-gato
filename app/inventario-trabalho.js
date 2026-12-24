// Olho de gato: o reconhecimento das casas do inventário roda AQUI, numa thread separada (worker).
// Por quê: a janela do overlay deixa o clique passar pro jogo com um "gancho" do mouse do Windows, que roda na thread
// principal do programa. Se a thread principal fica ocupada (comparar 60 casas com 583 ícones leva ~0,3 s), o
// Windows espera o gancho e o MOUSE TRAVA. Aqui o trabalho pesado não atrapalha o mouse (21/12/2026).
// Conversa com o main.js por mensagens:
//   main → aqui: { tipo: 'ler', id, arquivo, w, h, g, ox, oy, semBaixo, rapido } (arquivo = pixels BGRA crus da foto da grade;
//   rapido = só diz se o inventário está aberto na foto, sem reconhecer as casas)
//   (com "grades" no lugar de "g": a janela do Ritual; vale a grade que estiver na foto, e ela volta em "g")
//   aqui → main: { tipo: 'lido', id, aberto, casas, vazias, g } ou { tipo: 'lido', id, erro }
//   aqui → main: { tipo: 'texto', k, w, h, esc, bgra } (ler os números das pilhas no leitor do Windows) → { tipo: 'texto', k, linhas }
//   aqui → main: { tipo: 'buscar', k, url, headers } (baixar ícone/lista do site oficial pelo navegador do Electron) → { tipo: 'buscar', k, ok, status, buf }
'use strict';
const { parentPort, workerData } = require('worker_threads');
const fs = require('fs');
const invMod = require('./inventario.js');

let seq = 0;
const esperando = new Map();
function pedir(msg) {
  return new Promise((res) => { const k = ++seq; esperando.set(k, res); parentPort.postMessage({ ...msg, k }); });
}
// fetch pelo main (net.fetch do Electron): o mesmo caminho das outras buscas do programa
async function buscar(url, opt) {
  const r = await pedir({ tipo: 'buscar', url, headers: (opt && opt.headers) || {} });
  if (r.erro) throw new Error(r.erro);
  const buf = Buffer.from(r.buf || []);
  return { ok: r.ok, status: r.status, arrayBuffer: async () => buf, json: async () => JSON.parse(buf.toString('utf8')) };
}
const inv = invMod.criar({
  cache: workerData && workerData.cache,
  fetch: buscar,
  log: (s) => parentPort.postMessage({ tipo: 'log', s }),
});
const lerTexto = async (n) => {
  const r = await pedir({ tipo: 'texto', w: n.w, h: n.h, esc: n.esc, bgra: n.bgra });
  return r.linhas || null;
};

parentPort.on('message', async (msg) => {
  if (!msg) return;
  if ((msg.tipo === 'texto' || msg.tipo === 'buscar') && esperando.has(msg.k)) {
    const f = esperando.get(msg.k); esperando.delete(msg.k); f(msg); return;
  }
  if (msg.tipo === 'carregar') { try { await inv.carregar(); } catch (e) { parentPort.postMessage({ tipo: 'log', s: `carregar: ${e.message}` }); } return; }
  if (msg.tipo !== 'ler') return;
  try {
    const px = fs.readFileSync(msg.arquivo);
    if (px.length < msg.w * msg.h * 4) throw new Error('foto incompleta');
    for (let o = 0; o < px.length; o += 4) { const b = px[o]; px[o] = px[o + 2]; px[o + 2] = b; } // BGRA → RGBA
    if (msg.rapido) { parentPort.postMessage({ tipo: 'lido', id: msg.id, aberto: invMod.inventarioAberto({ w: msg.w, h: msg.h, px }, msg.g, msg.ox, msg.oy), rapido: true }); return; }
    const g = msg.grades ? invMod.acharRitual({ w: msg.w, h: msg.h, px }, msg.grades, msg.ox, msg.oy) : msg.g;
    if (!g) { parentPort.postMessage({ tipo: 'lido', id: msg.id, aberto: false }); return; }
    const r = await inv.lerInventario({ img: { w: msg.w, h: msg.h, px }, g, ox: msg.ox, oy: msg.oy, lerTexto, semBaixo: new Set(msg.semBaixo || []) });
    // sem os preços (o main põe, com o poe.ninja que ele já tem carregado); sig = os pixels do número, não precisa
    const casas = (r.itens || []).map(({ sig, ...c }) => c);
    parentPort.postMessage({ tipo: 'lido', id: msg.id, aberto: !!r.aberto, casas, vazias: [...(r.vazias || [])], g });
  } catch (e) {
    parentPort.postMessage({ tipo: 'lido', id: msg.id, erro: e.message });
  }
});
