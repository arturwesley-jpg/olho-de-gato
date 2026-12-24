const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('olho', {
  inicio: () => ipcRenderer.invoke('inicio'),
  aoEstado: (f) => ipcRenderer.on('estado', (_e, d) => f(d)),
  aoModo: (f) => ipcRenderer.on('modo', (_e, d) => f(d)),
  aoNavegar: (f) => ipcRenderer.on('navegar', (_e, d) => f(d)),
  aoOcr: (f) => ipcRenderer.on('ocr', (_e, d) => f(d)),
  aoPreco: (f) => ipcRenderer.on('preco', (_e, d) => f(d)),
  aoTela: (f) => ipcRenderer.on('tela', (_e, d) => f(d)),
  tabela: (cat) => ipcRenderer.invoke('tabela', cat),
  rebuscar: (ref, ajustes) => ipcRenderer.invoke('rebuscar', ref, ajustes),
  aoRotulos: (f) => ipcRenderer.on('rotulos', (_e, d) => f(d)),
  aoAviso: (f) => ipcRenderer.on('aviso', (_e, d, ms) => f(d, ms)),
  // janela "Teclas de atalho"
  teclas: () => ipcRenderer.invoke('teclas'),
  trocarTecla: (id, tecla) => ipcRenderer.invoke('trocar-tecla', id, tecla),
  fecharTeclas: () => ipcRenderer.send('fechar-teclas'),
  aoTeclas: (f) => ipcRenderer.on('teclas', (_e, d) => f(d)),
  novidadeLida: () => ipcRenderer.send('novidade-lida'),
  // cartão "saiu versão nova"
  atualizarInfo: () => ipcRenderer.invoke('atualizar-info'),
  atualizarAgora: () => ipcRenderer.send('atualizar-agora'),
  atualizarPagina: () => ipcRenderer.send('atualizar-pagina'),
  fecharPrograma: () => ipcRenderer.send('fechar-programa'),
  // cartão dos termos de uso
  aceitarTermos: () => ipcRenderer.send('aceitar-termos'),
  lerTermos: () => ipcRenderer.send('ler-termos'),
  aoAtualizar: (f) => ipcRenderer.on('atualizar', (_e, d) => f(d)),
  aoFoto: (f) => ipcRenderer.on('foto', (_e, sim) => f(sim)),
  aoTelaAviso: (f) => ipcRenderer.on('tela-aviso', (_e, d) => f(d)),
  aoInventario: (f) => ipcRenderer.on('inventario', (_e, d) => f(d)),
  aoRebuscarEspera: (f) => ipcRenderer.on('rebuscar-espera', (_e, d) => f(d)),
  altura: (h, pos) => ipcRenderer.send('altura', h, pos),
  caixa: (w, h, x, y) => ipcRenderer.send('caixa', { w, h, x: x || 0, y: y || 0 }),
  interativo: (v) => ipcRenderer.send('interativo', !!v),
  // janela dos preços do inventário: mouse em cima do botão/caixinha da busca detalhada, e o Buscar dela
  interativoInv: (v) => ipcRenderer.send('inv-interativo', !!v),
  caixaInv: (v) => ipcRenderer.send('inv-caixa', !!v), // caixinha aberta: os preços não somem enquanto isso
  rebuscarCasa: (k, ajustes) => ipcRenderer.invoke('rebuscar-casa', k, ajustes),
  arrastar: (v) => ipcRenderer.send('arrastar', !!v),
  botao: (b) => ipcRenderer.send('botao', b),
  progresso: (perso) => ipcRenderer.invoke('progresso', perso),
  salvarProgresso: (perso, dados) => ipcRenderer.send('salvar-progresso', perso, dados),
});
