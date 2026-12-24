// Onde a janela do Olho de Gato fica na tela, pra nada sair cortado (23/12: com o olho embaixo na tela, o painel só usava
// o pedaço que sobrava abaixo dele e cortava o resto). Só contas, sem Electron: o main.js, o render.js e o teste usam daqui.
//
// A ÂNCORA é o lugar que a pessoa escolheu (o canto do olho). Ela só muda quando a pessoa arrasta; a janela anda em volta dela.
// - painel aberto: usa a altura toda da tela, menos a faixa de baixo (globo de vida, frascos, habilidades). Se não couber da
//   âncora pra baixo, ele SOBE; perto da borda direita, vai pra esquerda.
// - recolhido: o olho não sai do lugar. O aviso abre do lado em que cabe e escorrega pra cima ou pra baixo.
(function (raiz) {
  const BEIRA = 4;          // respiro até a borda da tela
  const FAIXA_DE_BAIXO = 0.2;
  const OLHO = 76;          // lado da caixa do olho recolhido (62 + 6 de cada lado, style.css)
  const LADO_AVISO = 12;    // entre o olho e o aviso
  const FOLGA_AVISO = 220;  // quanto a janela do olho já deixa livre em cima e embaixo pro aviso (transparente)
  const MIN_SUAVE = 380;
  const entre = (v, a, b) => Math.max(a, Math.min(b, v));

  // a âncora sempre com o olho inteiro dentro da tela
  function prender(area, ancora, tam) {
    const o = Math.ceil(OLHO * (tam || 1));
    return { x: entre(ancora.x, area.x, Math.max(area.x, area.x + area.width - o)), y: entre(ancora.y, area.y + BEIRA, Math.max(area.y + BEIRA, area.y + area.height - BEIRA - o)) };
  }

  // o espaço em volta da âncora, em pixels da página (a tela dividida pelo tamanho escolhido no menu)
  function folgas(area, ancora, tam) {
    const t = tam || 1;
    const fundo = area.y + area.height, limite = fundo - Math.round(area.height * FAIXA_DE_BAIXO);
    const { x: ax, y: ay } = prender(area, ancora, t);
    const alto = Math.max(200, Math.floor((limite - area.y - BEIRA) / t));
    const abaixoDaAncora = Math.floor((limite - ay) / t);
    return {
      esq: Math.floor((ax - area.x) / t), dir: Math.floor((area.x + area.width - ax) / t),
      acima: Math.max(0, Math.floor((ay - area.y - BEIRA) / t)), abaixo: Math.floor((fundo - BEIRA - ay) / t),
      alto,
      // sem subir: o que cabe da âncora até a faixa de baixo (pouco demais = vale a altura toda)
      suave: abaixoDaAncora >= MIN_SUAVE ? Math.min(alto, abaixoDaAncora) : alto,
    };
  }

  // recolhido: onde o olho e o aviso ficam DENTRO da janela. aviso = { w, h } ou null.
  // A janela já nasce com folga em cima e embaixo do olho, pra ele não tremer quando o aviso chega.
  function recolhido(f, aviso, largura) {
    const lado = f.dir >= largura || f.dir >= f.esq + OLHO ? 'dir' : 'esq';
    const h = aviso ? aviso.h : 0;
    const centro = OLHO / 2 - h / 2;                                     // topo do aviso contado do topo do olho
    const topo = aviso ? Math.round(Math.max(-f.acima, Math.min(centro, f.abaixo - h - 2))) : 0;    // 2 = o arredondamento do zoom
    const cima = Math.min(f.acima, Math.max(FOLGA_AVISO, -topo));
    const baixo = Math.max(OLHO, Math.min(f.abaixo, Math.max(OLHO + FOLGA_AVISO, topo + h)));
    const dx = lado === 'dir' ? 0 : Math.max(0, largura - OLHO), dy = Math.max(0, Math.round(cima));
    return { lado, dx, dy, alt: Math.round(dy + baixo), avisoTopo: dy + topo };
  }

  // a janela na tela (pixels da tela). pos = { dx, dy } do olho dentro dela; aberto = painel aberto;
  // topoAntes = topo do painel desde que abriu: ele sobe se precisar e não desce de novo a cada mudança de tamanho
  function janela(area, onde, tam, larg, alt, pos, aberto, topoAntes) {
    const t = tam || 1, w = Math.round(larg * t), fundo = area.y + area.height, ancora = prender(area, onde, t);
    if (!aberto) {
      const h = Math.max(60, Math.ceil(alt * t));
      return { x: Math.round(ancora.x - pos.dx * t), y: Math.round(ancora.y - pos.dy * t), width: w, height: h };
    }
    const limite = fundo - Math.round(area.height * FAIXA_DE_BAIXO);
    const h = Math.max(60, Math.min(Math.ceil(alt * t), area.height - 2 * BEIRA));
    let y = Math.min(ancora.y, limite - h);
    if (typeof topoAntes === 'number') y = Math.min(y, topoAntes);
    y = entre(y, area.y + BEIRA, Math.max(area.y + BEIRA, fundo - h - BEIRA));
    const x = entre(ancora.x, area.x, Math.max(area.x, area.x + area.width - w));
    return { x: Math.round(x), y: Math.round(y), width: w, height: h };
  }

  // janelas de tamanho fixo (teclas, novidade, termos, atualização): menores que a tela, encolhem o conteúdo junto
  function caber(area, larg, alt) {
    const z = Math.max(0.5, Math.floor(Math.min(1, (area.width - 2 * BEIRA) / larg, (area.height - 2 * BEIRA) / alt) * 100) / 100);
    return { zoom: z, width: Math.floor(larg * z), height: Math.floor(alt * z) };
  }

  // os preços do inventário: a janela cobre a grade g e sobra espaço (transparente) acima e do lado pra caixinha da busca
  // detalhada. e = 1 px da página em pixels da tela. Sem espaço à esquerda da grade (Ritual), ela abre à direita
  const CAIXINHA = 340, ALTURA_INV = 740;
  function areaInv(J, g, e) {
    const dirG = g.x + g.s * g.colunas, peG = g.y + g.s * g.linhas, M = 6 * e;
    const naDir = g.x - J.x < CAIXINHA * e;
    const x0 = Math.max(J.x, g.x - (naDir ? 40 : CAIXINHA) * e), x1 = Math.min(J.x + J.width, dirG + (naDir ? CAIXINHA : 40) * e);
    const y1 = Math.min(J.y + J.height, peG + M), y0 = Math.max(J.y, Math.min(g.y - 170 * e, y1 - ALTURA_INV * e));
    return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  }

  const lugar = { areaInv, prender, folgas, recolhido, janela, caber, OLHO, LADO_AVISO, BEIRA };
  if (typeof module !== 'undefined' && module.exports) module.exports = lugar;
  else raiz.lugar = lugar;
})(typeof window !== 'undefined' ? window : globalThis);
