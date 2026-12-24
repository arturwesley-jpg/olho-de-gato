// Olho de gato: preço de moeda, runa, ômen etc. no INVENTÁRIO, pelo desenho (ícone) de cada casa.
// Só olha os pixels da tela (como um print): compara cada casa do inventário com os ícones oficiais do site de
// trade (os mesmos do jogo) e acha qual item é. Não lê a memória do jogo, não aperta tecla e não clica.
// Item raro não dá pra saber pelo desenho (o preço depende dos mods): pra ele, passe o mouse e aperte Ctrl+C.
'use strict';
const fs = require('fs');
const path = require('path');
const { lerPng } = require('./png.js');

const UA = `OlhoDeGato/${require('../package.json').version} (+https://github.com/lbfpalmieri/olho-de-gato)`; // sem acento: com o "ç" o site do trade recusava (403) e o inventário ficava sem ícones
const STATIC = 'https://www.pathofexile.com/api/trade2/data/static';
const CDN = 'https://web.poecdn.com';
const N = 16; // cada casa vira uma miniatura N x N pra comparar

// Grade do inventário (12 x 5). Medida num print em 1920x1080: casa de 52,68 px, a primeira
// em (1271, 590). A interface do PoE escala com a ALTURA da tela e fica presa na borda direita.
function grade(W, H) {
  const s = (H * 52.68) / 1080;
  return { x: W - (H * 649) / 1080, y: (H * 590) / 1080, s, colunas: 12, linhas: 5 };
}

// Grade da janela de recompensas do Ritual (FAVOURS), 12 x 10, com a casa do mesmo tamanho. Medida em 23/12/2026 em 8
// telas de verdade (1920x1080 e 1280x720): a primeira casa em (306, 266). Em 16:9 é sempre esse lugar. Em tela mais larga
// não deu pra medir: tenta presa à esquerda, ao meio e à direita, e vale a que tiver a grade desenhada na foto.
function gradesRitual(W, H) {
  const k = H / 1080, s = 52.68 * k, out = [];
  for (const x of [306.3 * k, W / 2 - 653.7 * k, W - 1613.7 * k]) {
    if (x < 0 || x + 12 * s > W || out.some((g) => Math.abs(g.x - x) < 2)) continue;
    out.push({ nome: 'ritual', x, y: 266.1 * k, s, colunas: 12, linhas: 10 });
  }
  return out;
}

// miniatura N x N da casa (x, y, lado s) de uma imagem RGBA { w, h, px }: média de cada pedaço
function miniatura(img, x, y, s, n = N) {
  const out = new Float32Array(n * n * 4);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const xa = x + (i * s) / n, xb = x + ((i + 1) * s) / n, ya = y + (j * s) / n, yb = y + ((j + 1) * s) / n;
      let r = 0, g = 0, b = 0, a = 0, k = 0;
      for (let yy = Math.floor(ya); yy < Math.ceil(yb); yy++) {
        if (yy < 0 || yy >= img.h) continue;
        for (let xx = Math.floor(xa); xx < Math.ceil(xb); xx++) {
          if (xx < 0 || xx >= img.w) continue;
          const o = (yy * img.w + xx) * 4;
          const al = img.px[o + 3] / 255;
          r += img.px[o] * al; g += img.px[o + 1] * al; b += img.px[o + 2] * al; a += al; k++;
        }
      }
      const o = (j * n + i) * 4;
      // cor média dos pixels visíveis (o ícone tem fundo transparente) e quanto do pedaço é ícone
      out[o] = a ? r / a : 0; out[o + 1] = a ? g / a : 0; out[o + 2] = a ? b / a : 0; out[o + 3] = k ? a / k : 0;
    }
  }
  return out;
}

// o canto de cima à esquerda da casa tem o número da pilha (ex.: "13"): fica fora da comparação
const ignorar = (i, j) => i < Math.ceil(N * 0.45) && j < Math.ceil(N * 0.34);

// quão diferente a casa da tela é do ícone: média aparada (tira os 15% piores pedaços) do erro, só onde o ícone
// é bem visível. Com um ganho de brilho (o jogo escurece/clareia um pouco o ícone).
// corte: usa só as fileiras de cima (j < corte); embaixo pode estar o preço que o próprio overlay desenhou
function distancia(tela, icone, corte = N) {
  const erros = [];
  let st = 0, si = 0;
  for (let j = 0; j < corte; j++) for (let i = 0; i < N; i++) {
    const o = (j * N + i) * 4;
    if (icone[o + 3] < 0.8 || ignorar(i, j)) continue;
    st += tela[o] + tela[o + 1] + tela[o + 2]; si += icone[o] + icone[o + 1] + icone[o + 2];
  }
  if (!si) return Infinity;
  const ganho = Math.max(0.7, Math.min(1.4, st / si));
  for (let j = 0; j < corte; j++) for (let i = 0; i < N; i++) {
    const o = (j * N + i) * 4;
    if (icone[o + 3] < 0.8 || ignorar(i, j)) continue;
    const dr = tela[o] - icone[o] * ganho, dg = tela[o + 1] - icone[o + 1] * ganho, db = tela[o + 2] - icone[o + 2] * ganho;
    erros.push(dr * dr + dg * dg + db * db);
  }
  if (erros.length < N * corte * 0.15) return Infinity; // ícone pequeno demais pra comparar com segurança
  erros.sort((a, b) => a - b);
  const m = Math.max(1, Math.floor(erros.length * 0.85));
  let soma = 0;
  for (let k = 0; k < m; k++) soma += erros[k];
  return Math.sqrt(soma / m / 3);
}

// No Ritual, a recompensa que o tributo não paga aparece CINZA. Aí não dá pra comparar a cor: compara só a luz, com o
// ganho livre (o jogo escurece bastante). Medido: casa cinza dá até 1,8 de "cor"; colorida, 8 ou mais.
const luz = (a, o) => 0.299 * a[o] + 0.587 * a[o + 1] + 0.114 * a[o + 2];
function ehCinza(tela) {
  let soma = 0, n = 0;
  for (let k = 0; k < N * N; k++) { const o = k * 4; if (luz(tela, o) < 35) continue; soma += Math.abs(tela[o] - tela[o + 1]); n++; }
  return n > 0 && soma / n < 4;
}
function distanciaCinza(tela, icone) {
  let st = 0, si = 0;
  const usa = [];
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const o = (j * N + i) * 4;
    if (icone[o + 3] < 0.8 || ignorar(i, j)) continue;
    usa.push(o); st += luz(tela, o); si += luz(icone, o);
  }
  if (!si || !st || usa.length < N * N * 0.15) return Infinity;
  const ganho = st / si;
  const erros = usa.map((o) => ((luz(tela, o) - luz(icone, o) * ganho) / ganho) ** 2).sort((a, b) => a - b);
  const m = Math.max(1, Math.floor(erros.length * 0.85));
  let soma = 0;
  for (let k = 0; k < m; k++) soma += erros[k];
  return Math.sqrt(soma / m);
}

// O inventário está aberto? As linhas finas da grade (mais claras que o fundo das casas) aparecem nas bordas das
// casas. Devolve a fração dos pedaços de borda que têm a linha (inventário aberto: ~0,5 ou mais; fechado: perto de 0).
function linhasDaGrade(img, ox = 0, oy = 0) {
  const L = (x, y) => {
    x = Math.round(x - ox); y = Math.round(y - oy);
    if (x < 0 || y < 0 || x >= img.w || y >= img.h) return 0;
    const o = (y * img.w + x) * 4;
    return 0.299 * img.px[o] + 0.587 * img.px[o + 1] + 0.114 * img.px[o + 2];
  };
  // a linha da grade é fina e CONTÍNUA: conta o pedaço só se a linha aparece em quase todo ele (texto e desenho do
  // jogo dão bordas soltas, não uma linha reta inteira no lugar exato da grade)
  const continua = (vertical, fixo, a, b) => {
    let sim = 0, n = 0;
    for (let t = a + 6; t < b - 6; t += 2) {
      const [x, y] = vertical ? [fixo, t] : [t, fixo];
      const p = (dx, dy) => L(x + dx, y + dy);
      const linha = vertical ? Math.max(p(-1, 0), p(0, 0), p(1, 0)) : Math.max(p(0, -1), p(0, 0), p(0, 1));
      const lados = vertical ? (p(-4, 0) + p(4, 0)) / 2 : (p(0, -4) + p(0, 4)) / 2;
      if (linha - lados >= 8) sim++;
      n++;
    }
    return n && sim / n >= 0.75;
  };
  return continua;
}
function gradeVisivel(img, g, ox = 0, oy = 0, so) {
  const continua = linhasDaGrade(img, ox, oy);
  // so = 'baixo': só a última fileira (as linhas dela e a borda de baixo da grade)
  const l0 = so === 'baixo' ? g.linhas - 1 : 0;
  let tem = 0, total = 0;
  for (let k = 0; k <= g.colunas; k++) for (let lin = l0; lin < g.linhas; lin++) {
    const y = g.y + lin * g.s;
    if (continua(true, g.x + k * g.s, y, y + g.s)) tem++;
    total++;
  }
  for (let k = so === 'baixo' ? g.linhas : 0; k <= g.linhas; k++) for (let col = 0; col < g.colunas; col++) {
    const x = g.x + col * g.s;
    if (continua(false, g.y + k * g.s, x, x + g.s)) tem++;
    total++;
  }
  return tem / total;
}

// Inventário aberto? A grade toda, ou só a última fileira: com o mouse num item da fileira de baixo, a caixa com os
// mods do item tapa as fileiras de cima, mas nunca a de baixo.
function inventarioAberto(img, g, ox = 0, oy = 0) {
  return gradeVisivel(img, g, ox, oy) >= 0.3 || gradeVisivel(img, g, ox, oy, 'baixo') >= 0.5;
}

// Qual das grades possíveis do Ritual está na foto? null = a janela não está aberta. (Medido: aberta 0,68 a 0,92, mesmo
// com a caixa de mods em cima; fechada, 0,05.)
function acharRitual(img, grades, ox = 0, oy = 0) {
  let achou = null, v = 0;
  for (const g of grades || []) { const t = gradeVisivel(img, g, ox, oy); if (t > v) { v = t; achou = g; } }
  return v >= 0.45 ? achou : null;
}

// tipos (do site de trade) que não empilham: não têm número no canto
const NAO_EMPILHA = new Set(['Waystones', 'UncutGems', 'LineageSupportGems']);

// pixel do número da pilha: branco ou cinza bem claro (o jogo escreve o número em branco com contorno escuro)
const ehDigito = (r, g, b) => Math.min(r, g, b) > 185 && Math.max(r, g, b) - Math.min(r, g, b) < 45;
// o algarismo inteiro, com os traços finos e as bordas em cinza (sem eles, o pé do "2" sumia e ele virava "7")
const ehTraco = (r, g, b) => Math.min(r, g, b) > 118 && Math.max(r, g, b) - Math.min(r, g, b) < 50;
// a caixa onde o jogo escreve o número da pilha, dentro da casa (x, y, lado s)
const caixaNumero = (x, y, s) => ({ x: x + 2, y: y + 1, w: s * 0.46, h: s * 0.3 });
// os pixels do número da pilha viram um texto de 0 e 1: mudou o texto, mudou o número (lê de novo)
function assinaturaNumero(img, x, y, s) {
  const c = caixaNumero(x, y, s);
  let out = '';
  for (let yy = Math.round(c.y); yy < c.y + c.h; yy++) for (let xx = Math.round(c.x); xx < c.x + c.w; xx++) {
    if (xx < 0 || yy < 0 || xx >= img.w || yy >= img.h) { out += '0'; continue; }
    const o = (yy * img.w + xx) * 4;
    out += ehDigito(img.px[o], img.px[o + 1], img.px[o + 2]) ? '1' : '0';
  }
  return out;
}
// quão diferentes duas miniaturas da mesma casa são (média do erro de cor, só nas fileiras de cima)
function diferenca(a, b, corte = N) {
  let soma = 0, n = 0;
  for (let j = 0; j < corte; j++) for (let i = 0; i < N; i++) {
    if (ignorar(i, j)) continue;
    const o = (j * N + i) * 4;
    soma += Math.abs(a[o] - b[o]) + Math.abs(a[o + 1] - b[o + 1]) + Math.abs(a[o + 2] - b[o + 2]);
    n += 3;
  }
  return n ? soma / n : 0;
}

// fração de pixels "de número" no canto da casa
function brancoNoCanto(img, x, y, s) {
  const c = caixaNumero(x, y, s);
  let b = 0, n = 0;
  for (let yy = Math.round(c.y); yy < c.y + c.h; yy++) for (let xx = Math.round(c.x); xx < c.x + c.w; xx++) {
    if (xx < 0 || yy < 0 || xx >= img.w || yy >= img.h) continue;
    const o = (yy * img.w + xx) * 4;
    if (ehDigito(img.px[o], img.px[o + 1], img.px[o + 2])) b++;
    n++;
  }
  return n ? b / n : 0;
}

// Junta o canto do número de cada casa (só os pixels do número, preto no branco) numa imagem só, uma casa embaixo
// da outra, pro leitor de texto do Windows ler todas de uma vez. Devolve { w, h, bgra, faixas: [{ y0, y1 }] }.
// suave: em vez de preto puro, os tons de cinza da borda de cada algarismo (o leitor acerta mais em algumas telas).
function montarNumeros(img, casas, ox = 0, oy = 0, suave = false) {
  const caixas = casas.map((c) => caixaNumero(c.x - ox, c.y - oy, c.s));
  const cw = Math.ceil(Math.max(10, ...caixas.map((c) => c.w))), ch = Math.ceil(Math.max(8, ...caixas.map((c) => c.h)));
  const pad = 8, passo = ch + 14;
  const w = cw + pad * 2, h = pad * 2 + passo * caixas.length;
  const bgra = Buffer.alloc(w * h * 4, 255);
  const faixas = [];
  const uns = []; // a casa tem um pedaço só, fino, da altura de um algarismo: é o "1" (o leitor não lê ele sozinho)
  caixas.forEach((c, i) => {
    const y0 = pad + i * passo;
    faixas.push({ y0: y0 - 5, y1: y0 + ch + 5 });
    // pixels claros do canto
    const m = new Uint8Array(cw * ch);
    for (let j = 0; j < ch; j++) for (let k = 0; k < cw; k++) {
      const xx = Math.round(c.x) + k, yy = Math.round(c.y) + j;
      if (xx < 0 || yy < 0 || xx >= img.w || yy >= img.h) continue;
      const o = (yy * img.w + xx) * 4;
      if ((suave ? ehTraco : ehDigito)(img.px[o], img.px[o + 1], img.px[o + 2])) m[j * cw + k] = 1;
    }
    // só ficam os pedaços da altura de um algarismo: brilho solto do ícone (ex.: o risquinho ao lado do "20")
    // atrapalha o leitor
    const rot = new Int32Array(cw * ch).fill(-1), alturas = [], larguras = [];
    for (let p = 0; p < m.length; p++) {
      if (!m[p] || rot[p] >= 0) continue;
      const id = alturas.length, pilha = [p];
      let yMin = ch, yMax = -1, xMin = cw, xMax = -1;
      rot[p] = id;
      while (pilha.length) {
        const q = pilha.pop(), qx = q % cw, qy = (q - qx) / cw;
        yMin = Math.min(yMin, qy); yMax = Math.max(yMax, qy); xMin = Math.min(xMin, qx); xMax = Math.max(xMax, qx);
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
          const nx = qx + dx, ny = qy + dy;
          if (nx < 0 || ny < 0 || nx >= cw || ny >= ch) continue;
          const r = ny * cw + nx;
          if (m[r] && rot[r] < 0) { rot[r] = id; pilha.push(r); }
        }
      }
      alturas.push(yMax - yMin + 1); larguras.push(xMax - xMin + 1);
    }
    const maior = Math.max(0, ...alturas);
    const ficam = alturas.map((a, k) => k).filter((k) => alturas[k] >= maior * 0.6);
    uns.push(ficam.length === 1 && maior >= 6 && larguras[ficam[0]] <= alturas[ficam[0]] * 0.5);
    for (let p = 0; p < m.length; p++) {
      if (!m[p] || alturas[rot[p]] < maior * 0.6) continue;
      const k = p % cw, j = (p - k) / cw;
      if (!suave) { const d = ((y0 + j) * w + pad + k) * 4; bgra[d] = bgra[d + 1] = bgra[d + 2] = 0; continue; }
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const kx = k + dx, jy = j + dy, xx = Math.round(c.x) + kx, yy = Math.round(c.y) + jy;
        if (kx < 0 || jy < 0 || kx >= cw || jy >= ch || xx < 0 || yy < 0 || xx >= img.w || yy >= img.h) continue;
        const o = (yy * img.w + xx) * 4, d = ((y0 + jy) * w + pad + kx) * 4;
        const v = Math.max(0, Math.min(255, Math.round((225 - Math.min(img.px[o], img.px[o + 1], img.px[o + 2])) * 1.6)));
        bgra[d] = bgra[d + 1] = bgra[d + 2] = v;
      }
    }
  });
  return { w, h, bgra, faixas, uns };
}

// texto lido da imagem dos números → número de cada casa (null se não leu)
function numerosLidos(linhas, faixas) {
  const out = faixas.map(() => null);
  for (const l of linhas || []) {
    const meio = ((l.y || 0) + (l.b || l.y || 0)) / 2;
    const i = faixas.findIndex((f) => meio >= f.y0 && meio <= f.y1);
    if (i < 0) continue;
    const t = String(l.t || '').replace(/[Il|]/g, '1').replace(/[Oo]/g, '0').replace(/[^\d]/g, '');
    if (t && +t > 0) out[i] = +t;
  }
  return out;
}

// Quantas das 4 bordas da casa mostram a linha fina da grade (0 a 4). Casa vazia DE VERDADE mostra as bordas; a caixa
// de mods de outro item (mouse em cima dele) também parece "casa vazia", mas tapa as bordas junto. Sem isso, o preço
// de uma casa tapada sumia e voltava (piscava) e o do Ctrl+C se perdia.
function bordasDaCasa(continua, g, col, lin) {
  const x0 = g.x + col * g.s, y0 = g.y + lin * g.s;
  return [continua(true, x0, y0, y0 + g.s), continua(true, x0 + g.s, y0, y0 + g.s), continua(false, y0, x0, x0 + g.s), continua(false, y0 + g.s, x0, x0 + g.s)].filter(Boolean).length;
}

// casa vazia: quase sem variação de cor (corte: só as fileiras de cima, como em distancia)
function vazia(tela, corte = N) {
  let s = 0, s2 = 0, n = 0;
  for (let k = 0; k < N * corte; k++) { const v = (tela[k * 4] + tela[k * 4 + 1] + tela[k * 4 + 2]) / 3; s += v; s2 += v * v; n++; }
  const m = s / n;
  return Math.sqrt(Math.max(0, s2 / n - m * m)) < 9;
}

function criar(opcoes = {}) {
  const pasta = opcoes.cache || null;
  const buscar = opcoes.fetch || ((u, o) => fetch(u, o));
  const log = opcoes.log || (() => {});
  // quanto do lado da casa o ícone ocupa (medido num print)
  const ocupa = opcoes.ocupa || 1;
  let icones = null, carregando = null;

  async function json(url) {
    const r = await buscar(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  }
  async function dadosStatic() {
    const arq = pasta ? path.join(pasta, 'trade-static.json') : null;
    if (arq) try { const st = fs.statSync(arq); if (Date.now() - st.mtimeMs < 2 * 86400000) return JSON.parse(fs.readFileSync(arq, 'utf8')); } catch {}
    const j = await json(STATIC);
    if (arq) try { fs.mkdirSync(pasta, { recursive: true }); fs.writeFileSync(arq, JSON.stringify(j)); } catch {}
    return j;
  }
  async function baixarIcone(caminho, arq) {
    try { return fs.readFileSync(arq); } catch {}
    const r = await buscar(CDN + caminho, { headers: { 'User-Agent': UA } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const b = Buffer.from(await r.arrayBuffer());
    try { fs.writeFileSync(arq, b); } catch {}
    return b;
  }

  // Lista de ícones (uma vez; os PNGs ficam na pasta cache/icones). Itens com o MESMO desenho (ex.: Chaos Orb,
  // Greater e Perfect) viram um grupo: o desenho sozinho não diz qual é.
  async function carregar() {
    if (icones) return icones;
    if (carregando) return carregando;
    carregando = (async () => {
      const j = await dadosStatic();
      const dir = pasta ? path.join(pasta, 'icones') : null;
      if (dir) try { fs.mkdirSync(dir, { recursive: true }); } catch {}
      const porImagem = new Map();
      for (const c of j.result || []) {
        for (const e of c.entries || []) {
          if (!e.image || !e.text) continue;
          const chave = String(e.image).split('/').pop();
          // o caminho vem da internet: só vale desenho .png com nome comum (vira nome de arquivo na pasta cache)
          if (!/^\/[\w\-./%]+$/.test(e.image) || !/^[\w\-]+\.png$/i.test(chave)) continue;
          if (!porImagem.has(chave)) porImagem.set(chave, { caminho: e.image, arquivo: chave, nomes: [], cat: c.id });
          porImagem.get(chave).nomes.push(e.text);
        }
      }
      const lista = [...porImagem.values()];
      const out = [];
      for (let i = 0; i < lista.length; i += 8) {
        await Promise.all(lista.slice(i, i + 8).map(async (it) => {
          try {
            const b = await baixarIcone(it.caminho, dir ? path.join(dir, it.arquivo) : null);
            const img = lerPng(b);
            // o ícone ocupa "ocupa" do lado da casa, centralizado: a miniatura é tirada no mesmo enquadramento da casa
            const lado = img.w / ocupa, marg = (lado - img.w) / 2;
            out.push({ nomes: it.nomes, cat: it.cat, sig: miniatura(img, -marg, -marg, lado) });
          } catch (e) { log(`ícone ${it.arquivo}: ${e.message}`); }
        }));
      }
      icones = out;
      return out;
    })();
    try { return await carregando; } finally { carregando = null; }
  }

  // Lê as casas do inventário numa imagem RGBA (o print da tela ou só o pedaço da grade, com o canto em ox, oy).
  // Devolve [{ col, lin, nomes, cat, dist, segundo, numero, x, y, s }] das casas reconhecidas com segurança.
  // Regras (medidas em print):
  //   - o mais parecido tem que ser bem mais parecido que o 2º (senão é pedaço de item grande, ex.: escudo);
  //   - item que empilha (moeda, runa, ômen...) mostra o número da pilha no canto: sem número, não é ele
  //     (anel que parece "Sevira's Signet", por exemplo). Mapa (Waystone) e gema não empilham: valem sem número,
  //     com regra mais dura.
  // debug = true devolve todas as casas não vazias, com o motivo de terem sido recusadas.
  // opc.semBaixo: casas ("col,lin") com o preço desenhado embaixo pelo overlay: compara só a parte de cima.
  // opc.vazias: Set que recebe as casas vazias. Casa que não mudou desde a última leitura não é comparada de novo
  // (memo): com o inventário aberto, ler de novo a cada 1,5 s fica leve.
  const memo = new Map();
  async function lerCasas(img, g, ox = 0, oy = 0, debug = false, opc = {}) {
    const lista = await carregar();
    const achados = [];
    const continua = linhasDaGrade(img, ox, oy);
    const ritual = g.nome === 'ritual', pre = g.nome ? `${g.nome}:` : ''; // cada janela com a memória dela
    for (let lin = 0; lin < g.linhas; lin++) {
      for (let col = 0; col < g.colunas; col++) {
        const chave = `${col},${lin}`, noMemo = pre + chave;
        const corte = opc.semBaixo && opc.semBaixo.has(chave) ? 11 : N;
        const x = g.x + col * g.s - ox, y = g.y + lin * g.s - oy;
        const tela = miniatura(img, x + 1, y + 1, g.s - 2);
        // sem desenho: vazia de verdade (bordas da grade à vista) ou tapada (caixa de mods de outro item por cima)
        if (vazia(tela, corte)) { memo.delete(noMemo); if (bordasDaCasa(continua, g, col, lin) >= 2) { if (opc.vazias) opc.vazias.add(chave); } else if (opc.tapadas) opc.tapadas.add(chave); continue; }
        let melhor = null, d1 = Infinity, d2 = Infinity;
        const cinza = ritual && ehCinza(tela);
        const m = memo.get(noMemo);
        if (m && m.cinza === cinza && diferenca(m.tela, tela, corte) < 4) ({ melhor, d1, d2 } = m);
        else {
          for (const ic of lista) {
            const d = cinza ? distanciaCinza(tela, ic.sig) : distancia(tela, ic.sig, corte);
            if (d < d1) { d2 = d1; d1 = d; melhor = ic; } else if (d < d2) d2 = d;
          }
          memo.set(noMemo, { tela, cinza, melhor, d1, d2 });
        }
        if (!melhor) continue;
        const numero = brancoNoCanto(img, x, y, g.s) >= 0.03;
        const razao = d2 / Math.max(1, d1);
        let motivo = '';
        // ômen do Ritual: numa foto menor o "1" do canto some; vale sem número, com regra mais dura
        const omen = ritual && melhor.cat === 'Ritual';
        if (cinza) motivo = d1 > 9 || razao < 1.35 ? 'cinza e pouco parecido' : !numero && !omen ? 'sem número de pilha' : '';
        else if (omen && !numero) motivo = d1 > 13 || razao < 1.5 ? 'sem número e pouco parecido' : '';
        else if (d1 > 22) motivo = 'pouco parecido';
        else if (razao < 1.3) motivo = 'parece com mais de um';
        else if (!numero && !NAO_EMPILHA.has(melhor.cat)) motivo = 'sem número de pilha';
        else if (!numero && (d1 > 14 || razao < 1.4)) motivo = 'sem número e pouco parecido';
        if (motivo && !debug) continue;
        achados.push({ col, lin, chave, nomes: melhor.nomes, cat: melhor.cat, dist: Math.round(d1), segundo: Math.round(d2), numero, cinza, motivo, x: g.x + col * g.s, y: g.y + lin * g.s, s: g.s });
      }
    }
    return achados;
  }

  // Tudo de uma vez: o inventário está aberto? quais casas são o quê? quanto tem em cada pilha? quanto vale?
  // img: RGBA da tela (ou de um pedaço dela, com o canto em ox, oy); lerTexto({ w, h, bgra }) → linhas lidas
  // (o leitor de texto do Windows); precos: o módulo preco.js (precosDasCasas); semBaixo: ver lerCasas.
  // Devolve { aberto, itens, vazias }: vazias = casas vazias ("col,lin").
  const qtdMemo = new Map(); // casa → { sig, qtd }: o número só é lido de novo quando muda
  async function lerInventario({ img, g, ox = 0, oy = 0, lerTexto, precos, semBaixo }) {
    const aberto = gradeVisivel(img, g, ox, oy), pre = g.nome ? `${g.nome}:` : '';
    if (!(g.nome === 'ritual' ? aberto >= 0.45 : inventarioAberto(img, g, ox, oy))) return { aberto: false, nota: aberto, itens: [], vazias: new Set() };
    const vazias = new Set();
    const casas = await lerCasas(img, g, ox, oy, false, { semBaixo, vazias });
    for (const c of casas) {
      if (!c.numero) continue;
      c.sig = assinaturaNumero(img, c.x - ox, c.y - oy, c.s);
      const q = qtdMemo.get(pre + c.chave);
      if (q && q.sig === c.sig && q.qtd) c.qtd = q.qtd;
    }
    const comNumero = casas.filter((c) => c.numero && !c.qtd);
    if (comNumero.length && lerTexto) {
      const m = montarNumeros(img, comNumero, ox, oy, true);
      // número lido errado é preço errado: só vale o que sai igual em 2 aumentos diferentes. O que não bater fica sem
      // número (o preço de um só).
      const qtds = comNumero.map(() => null), votos = comNumero.map(() => new Map());
      for (const esc of [2, 3, 4, 6]) {
        let linhas = null;
        try { linhas = await lerTexto({ ...m, esc }); } catch (e) { log(`números: ${e.message}`); }
        numerosLidos(linhas, m.faixas).forEach((q, i) => {
          if (!q || qtds[i]) return;
          const n = (votos[i].get(q) || 0) + 1; votos[i].set(q, n);
          if (n >= 2) qtds[i] = q;
        });
        if (qtds.every(Boolean)) break;
      }
      comNumero.forEach((c, i) => {
        if (!qtds[i] && !votos[i].size && m.uns && m.uns[i]) qtds[i] = 1; // o "1" sozinho
        c.qtd = qtds[i]; if (qtds[i]) qtdMemo.set(pre + c.chave, { sig: c.sig, qtd: qtds[i] });
      });
    }
    for (const k of vazias) qtdMemo.delete(pre + k);
    const itens = precos ? await precos.precosDasCasas(casas) : casas;
    return { aberto: true, nota: aberto, casas: casas.length, itens, vazias };
  }

  return { carregar, lerCasas, lerInventario, grade };
}

module.exports = { criar, grade, gradesRitual, acharRitual, gradeVisivel, bordasDaCasa, linhasDaGrade, inventarioAberto, montarNumeros, numerosLidos, miniatura, distancia, N };
