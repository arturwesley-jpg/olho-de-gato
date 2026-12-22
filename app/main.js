// Olho de gato: overlay de campanha do Path of Exile 2.
// Lê o Client.txt (o log que o próprio jogo grava) para saber em que área você está, e o painel de
// missões que aparece na tela (OCR do Windows, como um print) para saber o que você já fez.
// Price check: você aperta Ctrl+C em cima de um item (o próprio jogo copia o texto do item) e ele mostra o preço,
// pelo poe.ninja ou pelo site de trade oficial (app/preco.js).
// Não lê memória do jogo, não aperta tecla e não clica em nada no jogo.
const { app, BrowserWindow, globalShortcut, Tray, Menu, ipcMain, screen, nativeImage, dialog, clipboard, shell, net, session } = require('electron');
const fs = require('fs');
const path = require('path');
const { execFile, spawn } = require('child_process');
const precoMod = require('./preco.js');
const invMod = require('./inventario.js');
const os = require('os');

const RAIZ = path.join(__dirname, '..');
const ICONE = path.join(RAIZ, 'icone', 'olho.png');
const LARGURA = 410;
const PAGINA = 'https://github.com/lbfpalmieri/olho-de-gato/releases/latest';
const VERSOES = 'https://api.github.com/repos/lbfpalmieri/olho-de-gato/releases/latest';
// programas do Windows pelo caminho inteiro (nunca um "powershell.exe" que esteja em outra pasta)
const SYS32 = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
const POWERSHELL = path.join(SYS32, 'WindowsPowerShell', 'v1.0', 'powershell.exe');

const args = process.argv.slice(1);
const arg = (n) => { const a = args.find((x) => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : null; };
// os modos de teste (print, OLHO_...) só existem rodando pelo código; no programa instalado ficam desligados
const AMB = app.isPackaged ? {} : process.env;
const MODO_PRINT = app.isPackaged ? null : arg('print');
// modo print (teste): a aba vem do arquivo de estado
function abaDoTeste() {
  try { return JSON.parse(fs.readFileSync(arg('estado'), 'utf8').replace(/^\uFEFF/, '')).aba || 'atos'; } catch { return 'atos'; }
}

// onde ficam a configuração, o progresso e a lista de ícones: na pasta do usuário (instalado), ao lado do programa
// (versão portátil) ou em meus-dados (rodando pelo código)
function pastaDados() {
  const opcoes = [];
  if (AMB.OLHO_DADOS) opcoes.push(path.resolve(AMB.OLHO_DADOS));
  if (!app.isPackaged) opcoes.push(path.join(RAIZ, 'meus-dados'));
  else if (process.env.PORTABLE_EXECUTABLE_DIR) opcoes.push(path.join(process.env.PORTABLE_EXECUTABLE_DIR, 'Olho de Gato - dados'));
  opcoes.push(path.join(app.getPath('userData'), 'dados'));
  for (const d of opcoes) {
    try {
      fs.mkdirSync(d, { recursive: true });
      const prova = path.join(d, `prova-${process.pid}.tmp`);
      fs.writeFileSync(prova, ''); fs.unlinkSync(prova);
      return d;
    } catch {}
  }
  return opcoes[opcoes.length - 1];
}
const DADOS = pastaDados();
const CACHE = path.join(DADOS, 'cache');
const CFG = path.join(DADOS, 'config.json');
const PROG = path.join(DADOS, 'progresso.json');

let cfg = {};
try { cfg = JSON.parse(fs.readFileSync(CFG, 'utf8')) || {}; } catch { cfg = {}; }
function salvarCfg() {
  if (MODO_PRINT) return;
  try { fs.writeFileSync(CFG, JSON.stringify(cfg, null, 1)); } catch {}
}

if (!MODO_PRINT && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  iniciar();
}

function iniciar() {
  let win = null;
  let tray = null;
  let mover = false;
  let visivel = true;
  let jogoAberto = null;
  let LOG = null;
  let pos = 0;
  let resto = '';
  // perso = código do personagem (o nome nunca sai daqui nem vai pra tela); conquistas = "Achivement stored" do log
  const estado = { area: null, nivelArea: null, nome: null, nivel: null, jogo: null, log: null, vistas: [], perso: null, conquistas: [] };

  // ---------- a tela, em pixels de verdade ----------
  // O leitor de tela e o jogo contam em pixels do monitor. As janelas do Electron contam em pixels "lógicos" (com o
  // Windows em 125% ou 150%, são menos que os do monitor). Tudo que é medido na tela fica em pixels de verdade, e só
  // vira lógico na hora de pôr uma janela. A área do jogo vem do app\clip.ps1 (vale pra qualquer resolução, janela ou
  // segundo monitor); antes de ela chegar, vale o monitor principal.
  let areaJogo = null;
  function jogoPx() {
    if (areaJogo) return areaJogo;
    return screen.dipToScreenRect(null, screen.getPrimaryDisplay().bounds);
  }
  // as medidas do jogo foram tiradas em 1080p e crescem com a altura da tela
  const escalaDe = (J) => J.height / 1080;
  const mousePx = () => screen.dipToScreenPoint(screen.getCursorScreenPoint());
  // a janela que cobre o pedaço r da tela: a posição dela (Electron), o zoom (1 px da página = 1 px de uma tela de
  // 1080p, em qualquer monitor) e as funções que levam um ponto da tela pra dentro da página
  function encaixar(r, escala) {
    const area = screen.screenToDipRect(null, { x: Math.floor(r.x), y: Math.floor(r.y), width: Math.ceil(r.width), height: Math.ceil(r.height) });
    const o = screen.dipToScreenPoint({ x: area.x, y: area.y });
    const sf = screen.getDisplayMatching(area).scaleFactor || 1;
    return { area, zoom: escala / sf, px: (x) => (x - o.x) / escala, py: (y) => (y - o.y) / escala };
  }
  function porNoLugar(w, { area, zoom }) {
    const b = w.getBounds();
    if (b.x !== area.x || b.y !== area.y || b.width !== area.width || b.height !== area.height) w.setBounds(area);
    if (Math.abs(w.webContents.getZoomFactor() - zoom) > 0.005) w.webContents.setZoomFactor(zoom);
  }
  // o pedaço da tela que o painel ocupa agora (o leitor pinta de preto, pra não ler o texto do próprio painel);
  // soVisivel = só o que aparece (recolhido, a janela é maior que a bolinha)
  function tapar(soVisivel) {
    if (!win || win.isDestroyed() || !win.isVisible()) return null;
    const b = win.getBounds();
    if (soVisivel && caixaVisivel) { b.width = Math.min(b.width, Math.ceil(caixaVisivel.w)); b.height = Math.min(b.height, Math.ceil(caixaVisivel.h)); }
    return screen.dipToScreenRect(win, b);
  }
  // tamanho do painel (menu): 1 = normal
  const tamanho = () => (MODO_PRINT ? 1 : Math.max(0.7, Math.min(2, +cfg.tamanho || 1)));

  // ---------- progresso salvo (o que você marcou ou o jogo mostrou que foi feito), por personagem ----------
  let progresso = {};
  try { progresso = JSON.parse(fs.readFileSync(AMB.OLHO_PROG || PROG, 'utf8')); } catch { progresso = {}; }
  let salvarTimer = null;
  function salvarProgresso() {
    if (MODO_PRINT) return;
    clearTimeout(salvarTimer);
    salvarTimer = setTimeout(() => { try { fs.writeFileSync(AMB.OLHO_PROG || PROG, JSON.stringify(progresso, null, 1)); } catch {} }, 600);
  }
  const codigo = (s) => { let h = 5381; for (const c of s) h = ((h * 33) ^ c.charCodeAt(0)) >>> 0; return 'p' + h.toString(36); };

  // ---------- achar o Client.txt ----------
  let logDoJogo = null; // pelo caminho do programa do jogo (app\clip.ps1): acha em qualquer pasta
  function candidatos() {
    const c = [];
    const steam = ['C:\\Program Files (x86)\\Steam', 'C:\\Program Files\\Steam'];
    for (const r of steam) {
      c.push(path.join(r, 'steamapps', 'common', 'Path of Exile 2', 'logs', 'Client.txt'));
      try {
        const v = fs.readFileSync(path.join(r, 'steamapps', 'libraryfolders.vdf'), 'utf8');
        for (const m of v.matchAll(/"path"\s+"([^"]+)"/g)) {
          c.push(path.join(m[1].replace(/\\\\/g, '\\'), 'steamapps', 'common', 'Path of Exile 2', 'logs', 'Client.txt'));
        }
      } catch {}
    }
    for (const d of 'CDEFGHIJ') {
      c.push(`${d}:\\Program Files (x86)\\Grinding Gear Games\\Path of Exile 2\\logs\\Client.txt`);
      c.push(`${d}:\\Program Files\\Grinding Gear Games\\Path of Exile 2\\logs\\Client.txt`);
      c.push(`${d}:\\SteamLibrary\\steamapps\\common\\Path of Exile 2\\logs\\Client.txt`);
      c.push(`${d}:\\Games\\Path of Exile 2\\logs\\Client.txt`);
    }
    return c;
  }
  function acharLog() {
    if (AMB.OLHO_LOG) return AMB.OLHO_LOG;
    if (cfg.logPath && fs.existsSync(cfg.logPath)) return cfg.logPath;
    for (const c of [logDoJogo, cfg.logAuto]) if (c && fs.existsSync(c)) return c;
    let melhor = null, t = 0;
    for (const c of candidatos()) {
      try { const s = fs.statSync(c); if (s.mtimeMs > t) { t = s.mtimeMs; melhor = c; } } catch {}
    }
    return melhor;
  }

  // ---------- ler o log ----------
  const reGen = /Generating level (\d+) area "([^"]+)"/;
  const reCena = /\[SCENE\] Set Source \[([^\]]+)\]/;
  const reNivel = /\) (?:is now level|chegou ao nível) (\d+)/; // jogo em inglês ou em português
  const rePerso = /\] : (\S+) \(([^)]+)\) (?:is now level|chegou ao nível) \d+/;
  const reConq = /Achivement stored: (\w+)/;

  function processar(l, silencioso) {
    let c = reConq.exec(l);
    if (c) {
      if (!estado.conquistas.some((x) => x.id === c[1])) {
        estado.conquistas.push({ id: c[1], area: estado.area });
        if (!silencioso) enviar('conquista');
      }
      return;
    }
    let m = reGen.exec(l);
    if (m) {
      estado.area = m[2];
      estado.nivelArea = +m[1];
      estado.nome = null;
      if (!estado.vistas.includes(m[2])) estado.vistas.push(m[2]);
      if (!silencioso) enviar('area');
      return;
    }
    m = reCena.exec(l);
    if (m) {
      const n = m[1];
      if (n === '(null)' || /^(Act|Ato) \d+$/i.test(n) || /^(Interlude|Interlúdio)/i.test(n)) return;
      if (!estado.nome) { estado.nome = n; if (!silencioso) enviar('nome'); }
      return;
    }
    m = reNivel.exec(l);
    if (m && l.includes('[INFO')) {
      const antes = estado.nivel;
      estado.nivel = +m[1];
      const p = rePerso.exec(l);
      const perso = p ? codigo(`${p[1]}|${p[2]}`) : estado.perso;
      if (perso !== estado.perso) { estado.perso = perso; if (!silencioso) enviar('perso'); }
      if (!silencioso && antes !== estado.nivel) enviar('nivel');
    }
  }

  function lerInicio() {
    LOG = acharLog();
    estado.log = LOG;
    estado.vistas = [];
    estado.conquistas = [];
    pos = 0; resto = '';
    if (!LOG) return;
    try {
      const st = fs.statSync(LOG);
      const ini = Math.max(0, st.size - 6 * 1024 * 1024);
      const buf = Buffer.alloc(st.size - ini);
      const fd = fs.openSync(LOG, 'r');
      fs.readSync(fd, buf, 0, buf.length, ini);
      fs.closeSync(fd);
      pos = st.size;
      for (const l of buf.toString('utf8').split(/\r?\n/)) processar(l, true);
    } catch {}
  }

  let procurouLog = 0;
  function lerNovo() {
    if (!LOG) {
      if (Date.now() - procurouLog < 10000) return; // procurar em todos os discos a cada leitura pesaria
      procurouLog = Date.now();
      lerInicio(); if (LOG) enviar('area');
      return;
    }
    let st;
    try { st = fs.statSync(LOG); } catch { return; }
    if (st.size < pos) { pos = 0; resto = ''; }
    if (st.size === pos) return;
    try {
      const len = Math.min(st.size - pos, 8 * 1024 * 1024);
      const buf = Buffer.alloc(len);
      const fd = fs.openSync(LOG, 'r');
      fs.readSync(fd, buf, 0, len, pos);
      fs.closeSync(fd);
      pos += len;
      const ls = (resto + buf.toString('utf8')).split(/\r?\n/);
      resto = ls.pop();
      for (const l of ls) processar(l, false);
    } catch {}
  }

  // ---------- jogo aberto? ----------
  function checarJogo() {
    execFile(path.join(SYS32, 'tasklist.exe'), ['/FO', 'CSV', '/NH'], { windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (e, out) => {
      const on = /PathOfExile/i.test(out || '');
      if (on !== jogoAberto) {
        jogoAberto = on; estado.jogo = on; enviar('jogo');
        if (tray) tray.setToolTip(on ? 'Olho de Gato (PoE2)' : 'Olho de Gato: esperando o PoE2 abrir');
        if (!on) { pararSeguir(); esconderRotulos(); pararInv(); }
      }
      aplicarVisibilidade();
    });
  }

  // com o PoE2 fechado a janela some (pra não ficar em cima da área de trabalho e do navegador);
  // ela aparece nos primeiros 20 s depois de abrir o app, ou 30 s depois do Ctrl+Shift+O, e volta sozinha quando o jogo abre
  let mostrarAte = Date.now() + 20000;
  function aplicarVisibilidade() {
    if (!win || win.isDestroyed() || MODO_PRINT) return;
    const mostrar = visivel && (jogoAberto !== false || mover || Date.now() < mostrarAte);
    if (mostrar && !win.isVisible()) { win.showInactive(); win.setAlwaysOnTop(true, 'screen-saver'); }
    if (!mostrar && win.isVisible()) { win.hide(); if (!visivel) { pararSeguir(); esconderRotulos(); pararInv(); } }
  }

  function enviar(tipo) {
    if (win && !win.isDestroyed()) win.webContents.send('estado', { tipo, ...estado });
  }

  // ---------- ler o painel de missões da tela (OCR do Windows) ----------
  // A cada 2,5 s, com o jogo aberto e em primeiro plano, fotografa o canto direito da tela, onde o PoE2
  // mostra as missões (embaixo do minimapa; e o painel "Quests" quando o mapa do mundo está aberto),
  // e manda o texto pra tela do overlay, que confere com os passos das missões do ato.
  // filaOcr: o que cada pedido era ('missoes' = painel de missões, 'precos' = botão "Ler os preços da tela"),
  // na ordem em que foram pedidos (o leitor responde uma linha por pedido, na mesma ordem)
  let ocr = null, ocrPronto = false, ocrOcupado = false, ocrFalhas = 0, ocrDesde = 0, filaOcr = [], semLeitor = false;
  const SEM_LEITOR = 'O Windows deste PC está sem o leitor de texto. Em Configurações › Hora e idioma › Idioma e região, adicione o idioma English (United States).';
  let avisouLeitor = false;
  function avisar(msg, ms) { if (win && !win.isDestroyed()) win.webContents.send('aviso', msg, ms); }
  // abre a busca no navegador (o site de trade oficial), pra você ajustar o filtro e comprar. Sempre avisa na tela:
  // o navegador pode ficar atrás do jogo, e clique que falha calado parece defeito
  async function abrirTrade(id) {
    const url = preco.urlBusca(id);
    if (!url) { avisar('Não deu pra abrir essa busca no trade: desligue alguns mods e busque de novo.', 8000); return; }
    try {
      await shell.openExternal(url);
      avisar('Busca aberta no navegador. Se não apareceu, ela está atrás do jogo: Alt+Tab.', 5000);
    } catch { avisar('O Windows não conseguiu abrir o navegador.', 8000); }
  }
  function ocrLigado() { return cfg.ocr !== false && !MODO_PRINT && process.platform === 'win32'; }
  function ocrIniciar(forcar) {
    if (ocr || (!ocrLigado() && !forcar) || ocrFalhas > 5 || MODO_PRINT) return;
    try {
      ocr = spawn(POWERSHELL, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'ocr.ps1')], { windowsHide: true });
    } catch { ocr = null; ocrFalhas++; return; }
    ocrPronto = false; ocrOcupado = false; ocrDesde = Date.now(); filaOcr = [];
    let buf = '';
    ocr.stdout.on('data', (d) => {
      buf += d.toString('utf8');
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!l) continue;
        let j; try { j = JSON.parse(l); } catch { continue; }
        if (j.pronto) {
          ocrPronto = true;
          semLeitor = !j.idioma; // Windows sem nenhum leitor de texto instalado (raro): o resto do programa segue
          if (semLeitor && !avisouLeitor) { avisouLeitor = true; avisar(SEM_LEITOR); }
          continue;
        }
        ocrOcupado = false;
        const tipo = filaOcr.shift() || 'missoes';
        const linhas = j.ok ? [].concat(j.linhas || []).filter((x) => x && x.t) : [];
        if (typeof tipo === 'function') { tipo(j, linhas); continue; } // leitura de perto (ocrZoom)
        if (tipo === 'precos') { telaLida(j, linhas); continue; }
        if (j.ok && j.fg && win && !win.isDestroyed()) win.webContents.send('ocr', { linhas, escala: escalaDe(jogoPx()) });
      }
    });
    ocr.stderr.on('data', () => {});
    ocr.on('exit', () => {
      ocr = null; ocrPronto = false; ocrOcupado = false; ocrFalhas++;
      const fila = filaOcr; filaOcr = [];
      for (const f of fila) if (typeof f === 'function') f({ ok: false }, []);
      if (fila.includes('precos')) telaLida({ ok: false }, []);
    });
  }
  // as posições lidas vêm em pixels da tela; as contas da lista são em pixels da área do jogo
  function noJogo(linhas, J) {
    if (!J.x && !J.y) return linhas;
    const m = (l) => ({ ...l, x: l.x - J.x, y: l.y - J.y, r: l.r - J.x, b: l.b - J.y });
    return linhas.map((l) => ({ ...m(l), ws: [].concat(l.ws || []).map(m) }));
  }
  // lê um pedaço pequeno da área do jogo com 4x de aumento (ex.: o "3x" colado no ícone da Expedição); null se falhar
  function ocrZoom(c) {
    const J = jogoPx();
    const x = Math.max(0, Math.round(c.x)), y = Math.max(0, Math.round(c.y));
    return new Promise((res) => {
      if (!ocr || !ocrPronto) { res(null); return; }
      const t = setTimeout(() => res(null), 8000);
      ocrOcupado = true; ocrDesde = Date.now();
      filaOcr.push((j, linhas) => { clearTimeout(t); res(j && j.ok && j.fg ? noJogo(linhas, J) : null); });
      try { ocr.stdin.write(`zoom ${J.x + x} ${J.y + y} ${Math.round(c.w)} ${Math.round(c.h)}\n`); } catch { clearTimeout(t); ocrOcupado = false; filaOcr.pop(); res(null); }
    });
  }
  // parar de propósito (jogo fechou) não conta como falha
  function ocrParar() {
    if (!ocr) return;
    const o = ocr; ocr = null; ocrPronto = false; ocrOcupado = false;
    const fila = filaOcr; filaOcr = [];
    for (const f of fila) if (typeof f === 'function') f({ ok: false }, []);
    o.removeAllListeners('exit');
    try { o.stdin.write('sair\n'); } catch {}
    setTimeout(() => { try { o.kill(); } catch {} }, 1500);
  }
  function ocrPedir() {
    if (!ocrLigado() || !jogoAberto) { if (!jogoAberto) ocrParar(); return; }
    if (!ocr) { ocrIniciar(); return; }
    if (!ocrPronto || semLeitor) return;
    if (ocrOcupado && Date.now() - ocrDesde < 15000) return;
    // o painel de missões fica preso no canto direito, com o tamanho pela altura da tela (vale também em monitor largo)
    const J = jogoPx();
    const w = Math.min(J.width, Math.round(J.height * 0.5333)), x = J.x + J.width - w;
    const y = J.y + Math.round(J.height * 0.07), h = Math.round(J.height * 0.68);
    let pedido = `tela ${x} ${y} ${Math.round(w * 0.983)} ${h}`;
    const b = tapar(false);
    if (b && b.x < x + w && b.x + b.width > x && b.y < y + h && b.y + b.height > y) pedido += ` ${b.x} ${b.y} ${b.width} ${b.height}`;
    ocrOcupado = true; ocrDesde = Date.now();
    filaOcr.push('missoes');
    try { ocr.stdin.write(pedido + '\n'); } catch { ocrOcupado = false; filaOcr.pop(); }
  }

  // ---------- price check ----------
  let preco = null;
  let ultimoClip = null;
  function enviarPreco(d) { if (win && !win.isDestroyed()) win.webContents.send('preco', d); }
  async function checarPreco(t, mouse) {
    const it = precoMod.analisar(t);
    if (AMB.OLHO_DEBUG) try { fs.appendFileSync(AMB.OLHO_DEBUG, `preco: Ctrl+C ${it ? `${it.raridade} ${it.nome}` : 'não é item'}\n`); } catch {}
    if (!it) return;
    // aparece mesmo com o jogo fechado (ex.: item copiado do site de trade), por 30 s
    mostrarAte = Math.max(mostrarAte, Date.now() + 30000);
    aplicarVisibilidade();
    const itemCurto = { nome: it.nome, base: it.base, raridade: it.raridade, pilha: it.pilha };
    enviarPreco({ estado: 'buscando', item: itemCurto });
    // com o mouse numa casa do inventário: "…" em cima dela já (o Ctrl+C pegou), o preço entra quando chegar
    if (mouse) marcarCasa(mouse, null);
    // a busca do trade espera a vez (fila) e o limite do site (cooldown): o aviso mostra quanto falta
    const aviso = (a) => enviarPreco({ estado: 'buscando', item: itemCurto, fila: a.fila || 0, esperaAte: a.espera ? Date.now() + a.espera * 1000 : 0 });
    let r = null;
    try { r = await preco.precificar(t, { aviso }); } catch (e) { r = { item: { nome: it.nome, base: it.base, raridade: it.raridade }, erro: e.message }; }
    if (r) enviarPreco({ estado: r.erro ? 'erro' : 'ok', ...r });
    if (mouse) { if (r && !r.erro) marcarCasa(mouse, r); else desmarcarCasa(mouse); }
  }
  // no Electron 45 o readText do clipboard pode devolver uma Promise: aceita os dois jeitos
  async function lerClipboard() {
    try { const t = await clipboard.readText(); return typeof t === 'string' ? t : ''; } catch { return null; }
  }
  // Ctrl+C no item: o app\clip.ps1 avisa CADA cópia pelo contador de cópias do Windows, sem abrir a área
  // de transferência. O jeito antigo lia o texto copiado a cada 0,3 s: (1) ler "abre" a área de transferência e, se o
  // jogo copiava bem nessa hora, o Ctrl+C dele falhava; (2) outro programa que mexe nela (ditado por voz) brigava junto;
  // (3) o Ctrl+C no MESMO item de novo não fazia nada (o texto não mudava). Agora o texto é lido uma vez, depois do aviso.
  let clipProc = null, clipQuedas = [], clipVelho = null, saindo = false;
  let ultimoItem = { t: '', em: 0 }, avisouIdioma = 0;
  function vigiarClipboard() {
    if (clipProc || clipVelho || saindo) return;
    const p = spawn(POWERSHELL, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'clip.ps1'), '-Pai', String(process.pid)], { windowsHide: true });
    clipProc = p;
    let buf = '';
    p.stdout.on('data', (d) => {
      buf += d.toString('utf8');
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        let m;
        if ((m = /^copia \d+ (jogo|outro)/.exec(l))) aoCopiar(m[1] === 'jogo', mousePx());
        else if ((m = /^frente (jogo|outro)/.exec(l))) { frenteJogo = m[1] === 'jogo'; atualizarAtalhos(); }
        else if ((m = /^janela (-?\d+) (-?\d+) (\d+) (\d+)/.exec(l))) mudouAreaJogo({ x: +m[1], y: +m[2], width: +m[3], height: +m[4] });
        else if ((m = /^exe (.+)$/.exec(l))) achouExe(m[1]);
      }
    });
    p.on('error', () => {});
    p.on('exit', () => {
      if (clipProc === p) clipProc = null;
      if (saindo) return;
      frenteJogo = null; atualizarAtalhos();
      // caiu: abre de novo; caiu 3 vezes em 1 min: volta pro jeito antigo (ler a cada 0,3 s), que funciona sempre
      clipQuedas = [...clipQuedas.filter((t) => Date.now() - t < 60000), Date.now()];
      if (clipQuedas.length >= 3) vigiarClipboardVelho(); else setTimeout(vigiarClipboard, 1500);
    });
  }
  function mudouAreaJogo(a) {
    if (a.width < 640 || a.height < 480) return; // tela de abertura do jogo
    areaJogo = a;
    dbg2(`area do jogo ${a.x} ${a.y} ${a.width} ${a.height}`);
    // primeira vez: o painel nasce no monitor em que o jogo está
    if (typeof cfg.x !== 'number' && win && !win.isDestroyed() && !mover && !arrasto) { const p = posInicial(); win.setPosition(p.x, p.y); }
  }
  function achouExe(exe) {
    const c = path.join(path.dirname(exe), 'logs', 'Client.txt');
    if (cfg.logPath || !fs.existsSync(c)) return;
    logDoJogo = c;
    if (cfg.logAuto !== c) { cfg.logAuto = c; salvarCfg(); }
    if (LOG !== c && !AMB.OLHO_LOG) { lerInicio(); enviar('area'); }
  }
  const dbg2 = (m) => { if (AMB.OLHO_DEBUG) try { fs.appendFileSync(AMB.OLHO_DEBUG, `${m}\n`); } catch {} };
  // depois do aviso: lê o texto (tenta de novo se quem copiou ainda está com a área de transferência aberta)
  async function aoCopiar(doJogo, mouse) {
    if (cfg.precos === false) return;
    for (const ms of [30, 70, 150, 300]) {
      await new Promise((ok) => setTimeout(ok, ms));
      const t = await lerClipboard();
      if (!t) continue;
      if (AMB.OLHO_DEBUG) try { fs.appendFileSync(AMB.OLHO_DEBUG, `preco: copiou (${doJogo ? 'jogo' : 'outro'}, ${t.length} letras, item=${precoMod.ehItem(t)})\n`); } catch {}
      if (!precoMod.ehItem(t)) {
        if (!doJogo) return;
        // item copiado com o jogo em espanhol, russo, coreano...: diz o porquê, em vez de não fazer nada
        if (precoMod.ehItemDeOutroIdioma(t)) {
          if (Date.now() - avisouIdioma > 60000) { avisouIdioma = Date.now(); avisar('Pra ver o preço, o jogo precisa estar em inglês ou em português (Options › Language).'); }
          return;
        }
        continue;
      }
      // o mesmo item de novo: do jogo vale sempre (Ctrl+C de novo); de outro programa só se for outro item (o ditado
      // por voz, por exemplo, devolve o texto que estava copiado depois de colar). O par de avisos de uma cópia só
      // (o jogo grava o texto em partes) não busca duas vezes.
      const igual = t === ultimoItem.t;
      if (igual && (!doJogo || Date.now() - ultimoItem.em < 700)) return;
      ultimoItem = { t, em: Date.now() };
      ultimoClip = t;
      checarPreco(t, mouse);
      return;
    }
  }
  async function vigiarClipboardVelho() {
    if (clipVelho) return;
    clipVelho = true;
    ultimoClip = (await lerClipboard()) || ''; // o que já estava copiado antes de abrir não conta
    let lendo = false;
    clipVelho = setInterval(async () => {
      if (cfg.precos === false || lendo) return;
      lendo = true;
      const t = await lerClipboard();
      lendo = false;
      if (t === null || t === ultimoClip) return;
      ultimoClip = t;
      if (precoMod.ehItem(t)) checarPreco(t, mousePx());
    }, 300);
  }

  // "Ler os preços da tela" (botão no painel ou Ctrl+Shift+E): fotografa a tela (sem o overlay) e procura nomes de
  // itens com preço. Na lista da Expedição (Runeshape Combinations, linhas "1x Nome"), o preço aparece AO LADO de
  // cada linha, na tela, e o mais valioso fica dourado. Enquanto a lista estiver aberta, ele lê de novo a cada
  // poucos segundos (acompanha quando você rola a lista) e some sozinho quando a lista fecha.
  let telaTimer = null;
  let caixaVisivel = null; // { w, h }: o pedaço da janela do overlay que aparece (recolhido = só a bolinha)
  let seguir = null; // { ate, falhas, t, largura }
  const SEGUIR_MS = 3 * 60000; // acompanha a lista por até 3 minutos; depois, aperte de novo
  function enviarTela(d) { if (win && !win.isDestroyed()) win.webContents.send('tela', d); }

  let rotWin = null, rotTimer = null;
  // partição própria: o zoom dessas janelas (que segue a resolução do jogo) não mexe no zoom do painel
  const PREF_ROTULOS = { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, partition: 'rotulos' };
  function janelaRotulos() {
    if (rotWin && !rotWin.isDestroyed()) return rotWin;
    rotWin = new BrowserWindow({
      x: 0, y: 0, width: 100, height: 100,
      frame: false, transparent: true, resizable: false, movable: false, alwaysOnTop: true,
      skipTaskbar: true, focusable: false, hasShadow: false, show: false, backgroundColor: '#00000000',
      webPreferences: PREF_ROTULOS,
    });
    rotWin.setAlwaysOnTop(true, 'screen-saver');
    rotWin.setIgnoreMouseEvents(true); // não pega clique nenhum: tudo passa pro jogo
    rotWin.loadFile(path.join(__dirname, 'rotulos.html'));
    return rotWin;
  }
  // a janela dos preços cobre só o pedaço da lista (com folga à esquerda pro preço), não a tela inteira: pesa menos
  // pro jogo. J = a área do jogo; os itens vêm em pixels dela. Devolve o lugar da janela e cada preço dentro dela.
  function layoutRotulos(itens, J) {
    const maior = Math.max(...itens.map((x) => x.div)), e = escalaDe(J);
    const x0 = Math.max(0, Math.min(...itens.map((x) => x.pos.x)) - 220 * e), x1 = Math.min(J.width, Math.max(...itens.map((x) => x.pos.r)) + 230 * e);
    const y0 = Math.max(0, Math.min(...itens.map((x) => x.pos.y)) - 20 * e), y1 = Math.min(J.height, Math.max(...itens.map((x) => x.pos.b)) + 20 * e);
    const lugar = encaixar({ x: J.x + x0, y: J.y + y0, width: Math.max(50, x1 - x0), height: Math.max(30, y1 - y0) }, e);
    const px = (x) => lugar.px(J.x + x), py = (y) => lugar.py(J.y + y);
    const lista = itens.map((x) => ({ x: px(x.pos.x), y: py(x.pos.y), r: px(x.pos.r), b: py(x.pos.b), txt: x.txt, unitTxt: x.unitTxt, qtd: x.qtd, cada: !!x.semQtd, melhor: x.div === maior }));
    return { ...lugar, lista };
  }
  function mostrarRotulos(itens) {
    const w = janelaRotulos();
    const { lista, ...lugar } = layoutRotulos(itens, jogoPx());
    const mandar = () => {
      if (w.isDestroyed()) return;
      porNoLugar(w, lugar);
      w.webContents.send('rotulos', { lista });
      if (!w.isVisible()) { w.showInactive(); w.setAlwaysOnTop(true, 'screen-saver'); }
    };
    if (w.webContents.isLoading()) w.webContents.once('did-finish-load', mandar); else mandar();
    // some sozinho se parar de ler (ex.: o jogo saiu da frente)
    clearTimeout(rotTimer); rotTimer = setTimeout(esconderRotulos, 12000);
  }
  function esconderRotulos() {
    clearTimeout(rotTimer);
    if (rotWin && !rotWin.isDestroyed() && rotWin.isVisible()) { rotWin.webContents.send('rotulos', { lista: [] }); rotWin.hide(); }
  }
  function pararSeguir() { if (seguir) clearTimeout(seguir.t); seguir = null; }

  async function telaLida(j, linhas) {
    clearTimeout(telaTimer);
    const seguindo = !!seguir;
    if (!j.ok) { pararSeguir(); esconderRotulos(); enviarTela({ erro: 'não consegui ler a tela agora' }); return; }
    if (!j.fg) {
      pararSeguir(); esconderRotulos();
      if (!seguindo) enviarTela({ erro: 'deixe o jogo na frente (clique nele) e aperte de novo' }); else enviarTela({ fim: true });
      return;
    }
    let itens = [];
    const J = jogoPx(), escala = escalaDe(J);
    linhas = noJogo(linhas, J);
    try {
      itens = await preco.precosNaTela(linhas, escala);
      // linha sem o "3x" (o leitor não pegou, colado no ícone): lê aquele pedacinho de perto
      if (itens.some((x) => x.semQtd)) itens = await preco.completarQtd(linhas, itens, ocrZoom, seguir ? (seguir.qtds = seguir.qtds || new Map()) : null, escala);
    } catch (e) { pararSeguir(); esconderRotulos(); enviarTela({ erro: e.message }); return; }
    itens = itens.map(({ linha, ...x }) => x); // a linha crua só servia pra leitura de perto
    const naLista = itens.filter((x) => x.pos);
    if (naLista.length) {
      mostrarRotulos(naLista);
      if (seguir) {
        seguir.falhas = 0;
        seguir.largura = Math.max(...naLista.map((x) => x.pos.r)) + 120 * escala; // dali pra frente lê só o lado da lista (mais leve)
        if (Date.now() < seguir.ate) { clearTimeout(seguir.t); seguir.t = setTimeout(() => lerTela(true), 2000); } else pararSeguir();
      }
    } else if (seguir && ++seguir.falhas < 2) {
      // uma leitura falhou (ex.: o mouse em cima da lista): tenta mais uma vez antes de sumir
      clearTimeout(seguir.t); seguir.t = setTimeout(() => lerTela(true), 1500);
      return;
    } else { pararSeguir(); esconderRotulos(); }
    enviarTela({ itens, linhas: linhas.length, naTela: naLista.length, seguindo: !!seguir });
    // com o painel recolhido ou na aba Atos, avisa quando não achou nada (senão parece que não fez nada)
    if (!naLista.length && !seguindo && !(invSeg && invSeg.aberto) && win && !win.isDestroyed()) win.webContents.send('tela-aviso', itens.length ? `achei ${itens.length} itens com preço, mas não a lista da Expedição` : 'não achei a lista da Expedição na tela');
  }
  function lerTela(continuar) {
    if (MODO_PRINT) return;
    if (!continuar) {
      pararSeguir();
      if (!jogoAberto) { enviarTela({ erro: 'abra o jogo e a tela com os itens (ex.: a lista da Expedição)' }); return; }
      seguir = { ate: Date.now() + SEGUIR_MS, falhas: 0, t: null, largura: 0 };
    } else if (!seguir) return;
    if (semLeitor) { pararSeguir(); enviarTela({ erro: SEM_LEITOR }); return; }
    if (!ocr) ocrIniciar(true);
    const ini = Date.now();
    const tentar = () => {
      if (!ocr) { pararSeguir(); enviarTela({ erro: 'o leitor de tela do Windows não abriu' }); return; }
      if (!ocrPronto || ocrOcupado) {
        if (Date.now() - ini > 9000) { if (!continuar) enviarTela({ erro: 'o leitor de tela está ocupado: tente de novo' }); else if (seguir) seguir.t = setTimeout(() => lerTela(true), 2000); return; }
        setTimeout(tentar, 150); return;
      }
      const J = jogoPx();
      const larg = seguir && seguir.largura ? Math.min(J.width, Math.round(seguir.largura)) : J.width;
      let pedido = `tela ${J.x} ${J.y} ${larg} ${J.height}`;
      // tapa só o que aparece do overlay (a janela é mais larga que a bolinha; tapar ela toda escondia linhas da lista)
      const b = tapar(true);
      if (b) pedido += ` ${b.x} ${b.y} ${b.width} ${b.height}`;
      ocrOcupado = true; ocrDesde = Date.now();
      filaOcr.push('precos');
      try { ocr.stdin.write(pedido + '\n'); } catch { ocrOcupado = false; filaOcr.pop(); pararSeguir(); enviarTela({ erro: 'falhou a leitura da tela' }); return; }
      clearTimeout(telaTimer);
      telaTimer = setTimeout(() => { pararSeguir(); enviarTela({ erro: 'a leitura demorou demais: tente de novo' }); }, 20000);
    };
    if (!continuar) enviarTela({ lendo: true });
    // o painel aberto fica em cima da lista da Expedição (os dois moram no lado esquerdo): recolhe na bolinha antes
    if (!continuar && !cfg.recolhido && win && !win.isDestroyed() && win.isVisible()) { alternarRecolhido(true); setTimeout(tentar, 500); return; }
    tentar();
  }
  // Ctrl+Shift+E: liga a leitura (lista da Expedição e inventário); apertando de novo com os preços na tela, desliga
  function atalhoExpedicao() {
    if (seguir || invSeg || (rotWin && !rotWin.isDestroyed() && rotWin.isVisible())) { pararTudo(); return; }
    lerTudo();
  }
  function lerTudo() { iniciarInv(); lerTela(false); }
  function pararTudo() { pararSeguir(); esconderRotulos(); pararInv(); enviarTela({ fim: true }); }

  // ---------- preço no inventário, pelo desenho de cada casa ----------
  // Com o inventário aberto, Ctrl+Shift+E (ou o botão) põe o preço em cima de cada moeda, runa, ômen... (o desenho
  // diz qual é, sem passar o mouse; o número da pilha é lido no canto). Ctrl+C num item com o inventário aberto
  // põe o preço dele em cima da casa (item raro precisa dos mods: o desenho não basta). Enquanto o inventário
  // estiver aberto, lê de novo a cada 1,5 s (só as casas que mudaram); fechou, tudo some.
  // Só fotografa a tela (os pixels da grade): não lê a memória do jogo, não aperta tecla, não clica.
  let invSeg = null; // { t, aberto, fechado, falhas, ate, itens, marcas: Map("col,lin" → preço do Ctrl+C) }
  let invWin = null;
  // a cada 1,5 s lê as casas de novo; entre uma e outra, a cada 0,25 s só confere se o inventário ainda está aberto
  // (as linhas da grade): fechou, o preço some em ~0,5 s (antes ficava uns
  // segundos na tela)
  const INV_MS = 1500, INV_RAPIDO = 250, INV_MAX = 20 * 60000;
  const tmpFoto = path.join(os.tmpdir(), `olho-de-gato-inv-${process.pid}.raw`);
  const tmpNum = path.join(os.tmpdir(), `olho-de-gato-num-${process.pid}.raw`);
  const b64 = (p) => Buffer.from(p, 'utf8').toString('base64'); // caminho com espaço ou acento chega inteiro no leitor
  function gradeTela() { // em pixels da tela
    const J = jogoPx();
    const g = invMod.grade(J.width, J.height);
    return { ...g, x: g.x + J.x, y: g.y + J.y };
  }
  // fotografa um pedaço da tela (só os pixels, BGRA); null se o jogo não está na frente ou o leitor falhou
  function ocrFoto(c) {
    return new Promise((res) => {
      if (!ocr || !ocrPronto) { res(null); return; }
      const t = setTimeout(() => res(null), 8000);
      ocrOcupado = true; ocrDesde = Date.now();
      filaOcr.push((j) => {
        clearTimeout(t);
        // os pixels ficam no arquivo: quem lê é a thread do inventário (aqui não pode pesar: trava o mouse)
        res(j && j.ok && j.fg ? { w: j.w, h: j.h } : null);
      });
      try { ocr.stdin.write(`foto ${c.x} ${c.y} ${c.w} ${c.h} ${b64(tmpFoto)}\n`); } catch { clearTimeout(t); ocrOcupado = false; filaOcr.pop(); res(null); }
    });
  }
  // lê o texto de uma imagem montada aqui (os números das pilhas)
  function ocrCru(n) {
    return new Promise((res) => {
      if (!ocr || !ocrPronto || semLeitor) { res(null); return; }
      try { fs.writeFileSync(tmpNum, n.bgra); } catch { res(null); return; }
      const t = setTimeout(() => res(null), 8000);
      ocrOcupado = true; ocrDesde = Date.now();
      filaOcr.push((j, linhas) => { clearTimeout(t); res(j && j.ok ? linhas : null); });
      try { ocr.stdin.write(`cru ${b64(tmpNum)} ${n.w} ${n.h} ${n.esc || 2}\n`); } catch { clearTimeout(t); ocrOcupado = false; filaOcr.pop(); res(null); }
    });
  }
  // A comparação das casas com os ícones roda numa thread separada (app/inventario-trabalho.js). Aqui, na thread
  // principal, não pode ter conta pesada: a janela do overlay deixa o clique passar pro jogo com um gancho do mouse
  // do Windows que roda nesta thread, e com ela ocupada o MOUSE TRAVA (dava pra sentir a cada Ctrl+C).
  let trab = null, trabSeq = 0;
  const trabPend = new Map();
  // de onde a lista e os desenhos dos itens podem vir: só dos sites oficiais do jogo
  const SITES_ICONES = /^https:\/\/(www\.pathofexile\.com|web\.poecdn\.com)\//;
  function dbgInv(m) { if (AMB.OLHO_DEBUG) try { fs.appendFileSync(AMB.OLHO_DEBUG, `inventario: ${m}\n`); } catch {} }
  function trabalhador() {
    if (trab) return trab;
    const { Worker } = require('worker_threads');
    const t = new Worker(path.join(__dirname, 'inventario-trabalho.js'), { workerData: { cache: CACHE } });
    t.on('message', async (m) => {
      if (!m) return;
      if (m.tipo === 'lido') { const f = trabPend.get(m.id); trabPend.delete(m.id); if (f) f(m); return; }
      if (m.tipo === 'log') { dbgInv(m.s); return; }
      if (m.tipo === 'texto') {
        const linhas = await ocrCru({ w: m.w, h: m.h, esc: m.esc, bgra: m.bgra });
        if (trab === t) t.postMessage({ tipo: 'texto', k: m.k, linhas });
        return;
      }
      if (m.tipo === 'buscar') {
        try {
          if (!SITES_ICONES.test(String(m.url))) throw new Error('endereço fora da lista');
          const r = await net.fetch(m.url, { headers: m.headers });
          const buf = Buffer.from(await r.arrayBuffer());
          if (trab === t) t.postMessage({ tipo: 'buscar', k: m.k, ok: r.ok, status: r.status, buf });
        } catch (e) { if (trab === t) t.postMessage({ tipo: 'buscar', k: m.k, erro: e.message }); }
      }
    });
    const caiu = (motivo) => {
      if (trab !== t) return;
      trab = null;
      dbgInv(`thread parou: ${motivo}`);
      for (const f of trabPend.values()) f({ erro: 'a leitura do inventário parou' });
      trabPend.clear();
    };
    t.on('error', (e) => caiu(e && e.message));
    t.on('exit', (c) => caiu(`saiu ${c}`));
    trab = t;
    return t;
  }
  function lerNaThread(msg) {
    return new Promise((res) => {
      const id = ++trabSeq;
      const tempo = setTimeout(() => { if (trabPend.delete(id)) res({ erro: 'demorou demais' }); }, 30000);
      trabPend.set(id, (r) => { clearTimeout(tempo); res(r); });
      try { trabalhador().postMessage({ ...msg, tipo: 'ler', id }); } catch (e) { trabPend.delete(id); clearTimeout(tempo); res({ erro: e.message }); }
    });
  }
  function iniciarInv() {
    if (MODO_PRINT) return;
    trabalhador();
    if (!ocr) ocrIniciar(true);
    if (invSeg) {
      invSeg.ate = Date.now() + INV_MAX;
      invSeg.completa = 0; // a próxima leitura é a das casas, não só a conferida
      // já está lendo: lê de novo assim que terminar (nunca duas leituras juntas: a foto é o mesmo arquivo)
      if (invSeg.lendo) invSeg.denovo = true; else { clearTimeout(invSeg.t); invSeg.t = setTimeout(invLer, 50); }
      return;
    }
    invSeg = { t: null, aberto: false, fechado: 0, falhas: 0, ate: Date.now() + INV_MAX, itens: [], marcas: new Map() };
    invSeg.t = setTimeout(invLer, 50);
  }
  function pararInv() {
    if (invSeg) clearTimeout(invSeg.t);
    invSeg = null;
    esconderInv();
    if (win && !win.isDestroyed()) win.webContents.send('inventario', null);
  }
  async function invLer() {
    const seg = invSeg;
    if (!seg) return;
    if (seg.lendo) { seg.denovo = true; return; }
    seg.lendo = true; seg.denovo = false;
    try { await invLerUmaVez(seg); } finally { seg.lendo = false; }
    if (invSeg === seg && seg.denovo) { clearTimeout(seg.t); seg.t = setTimeout(invLer, 30); }
  }
  async function invLerUmaVez(seg) {
    if (Date.now() > seg.ate) { pararInv(); return; }
    const proxima = (ms) => { if (invSeg === seg) { clearTimeout(seg.t); seg.t = setTimeout(invLer, ms); } };
    // o leitor ainda abrindo ou ocupado com outra leitura: tenta daqui a pouco
    if (!ocr || !ocrPronto) { if (!ocr) ocrIniciar(true); if (++seg.falhas > 40) pararInv(); else proxima(300); return; }
    const g = gradeTela();
    const c = { x: Math.floor(g.x - 8), y: Math.floor(g.y - 8), w: Math.ceil(g.s * g.colunas + 16), h: Math.ceil(g.s * g.linhas + 16) };
    const f = await ocrFoto(c);
    if (invSeg !== seg) return;
    if (!f) {
      // jogo fora da frente (ou falhou): esconde, e desiste depois de um tempo
      esconderInv();
      if (++seg.falhas > 20) pararInv(); else proxima(INV_MS);
      return;
    }
    seg.falhas = 0;
    const completa = !seg.completa || Date.now() - seg.completa >= INV_MS;
    let r = await lerNaThread({ arquivo: tmpFoto, w: f.w, h: f.h, g, ox: c.x, oy: c.y, semBaixo: seg.mostradas || [], rapido: !completa });
    if (r && r.erro) { dbgInv(r.erro); r = null; }
    if (r && r.aberto && completa) {
      try { r.itens = await preco.precosDasCasas(r.casas || []); } catch (e) { dbgInv(e.message); r.itens = []; }
      r.vazias = new Set(r.vazias || []);
    }
    if (invSeg !== seg) return;
    if (!r || !r.aberto) {
      // fechou? Uma leitura "fechada" sozinha pode ser engano (algo passou por cima da grade): confere de novo em 0,3 s
      // antes de tirar os preços (tirar e pôr de volta = piscar). Na 2ª seguida (ou se nunca abriu), some e para.
      if (!seg.aberto || ++seg.fechado >= 2) { pararInv(); return; }
      proxima(80);
      return;
    }
    seg.aberto = true; seg.fechado = 0;
    if (!completa) { proxima(INV_RAPIDO); return; } // só conferiu: continua aberto
    seg.completa = Date.now();
    // preços ESTÁVEIS (o que já foi precificado fica, sem piscar): a casa que não deu pra ler agora (a caixa de mods de outro item por cima) fica com o preço de antes.
    // Sai só quando a casa fica vazia de verdade (bordas da grade à vista) ou outro item aparece nela.
    const novos = new Map(r.itens.map((x) => [x.chave, x]));
    for (const x of seg.itens || []) if (!novos.has(x.chave) && !r.vazias.has(x.chave)) novos.set(x.chave, x);
    seg.itens = [...novos.values()];
    // preço do Ctrl+C: fica até a casa ficar vazia de verdade em 2 leituras seguidas (o item saiu dali) ou outro item
    // aparecer nela (o desenho é de outro nome)
    for (const [k, m] of [...seg.marcas]) {
      const d = novos.get(k);
      if (d && m.nome && d.nome !== m.nome && !m.pendente) { seg.marcas.delete(k); continue; }
      if (r.vazias.has(k)) { if (++m.vaziaN >= 2) seg.marcas.delete(k); } else m.vaziaN = 0;
    }
    mostrarInv(g);
    proxima(INV_RAPIDO);
  }
  // o preço que o Ctrl+C achou, curto, pra caber em cima da casa
  function precoCurto(r) {
    if (r.fonte === 'ninja' && r.totalTxt) return { txt: r.totalTxt, div: r.total || 0 };
    if (r.fonte === 'ninja-base' && r.possiveis && r.possiveis.length) {
      const v = r.possiveis.map((x) => x.div).filter((x) => x != null);
      // único sem identificar: pode ser mais de um; mostra o mais barato com "+"
      return { txt: v.length > 1 ? `${preco.txt(Math.min(...v))}+` : r.possiveis[0].txt, div: v.length ? Math.min(...v) : 0, duvida: v.length > 1 };
    }
    if (r.fonte === 'trade') return r.estimativa != null ? { txt: r.estimativaTxt, div: r.estimativa } : { txt: 'sem igual', div: 0, nada: true };
    return null;
  }
  // a busca do trade de um item (raro): o que a caixinha da busca detalhada precisa (filtros com o valor do item)
  function ajusteDaBusca(r) {
    if (!r || r.fonte !== 'trade' || !r.ref || !Array.isArray(r.filtros) || !r.filtros.length) return null;
    return {
      ref: r.ref, id: r.id || null, total: r.total || 0, txt: r.estimativaTxt || null,
      filtros: r.filtros.map((f) => ({ texto: f.texto, v: f.v, tipo: f.tipo, ativo: f.ativo !== false, min: f.min })),
    };
  }
  function casaDoMouse(mouse, g) {
    const col = Math.floor((mouse.x - g.x) / g.s), lin = Math.floor((mouse.y - g.y) / g.s);
    return col < 0 || lin < 0 || col >= g.colunas || lin >= g.linhas ? null : { col, lin, chave: `${col},${lin}` };
  }
  // r = null: o Ctrl+C acabou de acontecer, o preço ainda vem ("…")
  function marcarCasa(mouse, r) {
    const g = gradeTela();
    const c = casaDoMouse(mouse, g);
    if (!c) return;
    const p = r ? precoCurto(r) : { txt: '…', div: 0, pendente: true };
    if (!p) { desmarcarCasa(mouse); return; }
    const rar = r && r.item && r.item.raridade;
    if (!invSeg) iniciarInv(); // começa a olhar o inventário (a 1ª leitura confirma que ele está aberto)
    invSeg.marcas.set(c.chave, { col: c.col, lin: c.lin, ...p, nome: r && r.item ? r.item.nomeEn || r.item.nome : '', vaziaN: 0, aj: ajusteDaBusca(r), raridade: rar === 'Unique' ? 'unico' : rar === 'Rare' ? 'raro' : rar === 'Magic' ? 'magico' : rar === 'Normal' ? 'normal' : '' });
    // já sabe que o inventário está aberto: mostra na hora (senão espera a leitura confirmar)
    if (invSeg.aberto) mostrarInv(g);
  }
  function desmarcarCasa(mouse) {
    const g = gradeTela();
    const c = casaDoMouse(mouse, g);
    const m = c && invSeg && invSeg.marcas.get(c.chave);
    if (!m || !m.pendente) return;
    invSeg.marcas.delete(c.chave);
    if (invSeg.aberto) mostrarInv(g);
  }
  function janelaInv() {
    if (invWin && !invWin.isDestroyed()) return invWin;
    invWin = new BrowserWindow({
      x: 0, y: 0, width: 100, height: 100,
      frame: false, transparent: true, resizable: false, movable: false, alwaysOnTop: true,
      skipTaskbar: true, focusable: false, hasShadow: false, show: false, backgroundColor: '#00000000',
      webPreferences: PREF_ROTULOS,
    });
    invWin.setAlwaysOnTop(true, 'screen-saver');
    // não pega clique (tudo passa pro jogo), menos em cima do botão da busca detalhada e da caixinha dela: o
    // rotulos.js avisa quando o mouse entra neles (inv-interativo)
    invWin.setIgnoreMouseEvents(true, { forward: true });
    invWin.loadFile(path.join(__dirname, 'rotulos.html'));
    return invWin;
  }
  // a janela cobre só a grade do inventário. g e J (a área do jogo) em pixels da tela. Devolve o lugar da janela e
  // cada preço dentro dela.
  function layoutInv(itens, marcas, g, J) {
    const e = escalaDe(J), M = 6 * e;
    // a janela cobre a grade e sobra espaço à esquerda e acima dela pra caixinha da busca detalhada (o resto é
    // transparente e deixa o mouse passar)
    const x0 = Math.max(J.x, g.x - 340 * e), y0 = Math.max(J.y, g.y - 170 * e);
    const lugar = encaixar({ x: x0, y: y0, width: g.x + g.s * g.colunas + M - x0, height: g.y + g.s * g.linhas + M - y0 }, e);
    const s = g.s / e; // o lado da casa, dentro da página
    // casa com preço do Ctrl+C: vale o dele (leu o item inteiro), não o do desenho
    const casas = [
      ...itens.filter((x) => !marcas.has(`${x.col},${x.lin}`)).map((x) => ({ col: x.col, lin: x.lin, txt: x.txt, div: x.div, duvida: x.ambiguo, cada: x.cada, nome: x.nome, qtd: x.qtd })),
      ...[...marcas.values()].map((m) => ({ ...m, cc: true })),
    ];
    const maior = casas.length > 1 ? Math.max(...casas.map((x) => x.div || 0)) : null;
    const lista = casas.map((x) => ({
      k: `${x.col},${x.lin}`, x: lugar.px(g.x + (x.col + 0.5) * g.s), b: lugar.py(g.y + (x.lin + 1) * g.s) - 3, s,
      txt: x.txt, duvida: !!x.duvida, cada: !!x.cada, cc: !!x.cc, nada: !!x.nada, pendente: !!x.pendente, raridade: x.raridade || '',
      melhor: maior != null && maior > 0 && x.div === maior,
      // menos de 1 ex: apagadinho (menos poluição com muita moeda pequena junta)
      barato: !x.cc && x.div != null && !!preco && !!preco.exPorDiv && x.div * preco.exPorDiv() < 1,
      aj: x.cc && x.aj ? { nome: x.nome || '', id: x.aj.id, total: x.aj.total, txt: x.aj.txt, filtros: x.aj.filtros } : null,
    }));
    const grade = { x: lugar.px(g.x), y: lugar.py(g.y), s, w: s * g.colunas, h: s * g.linhas };
    return { ...lugar, casas, lista, grade };
  }
  function mostrarInv(g) {
    const seg = invSeg;
    if (!seg) return;
    const { casas, lista, grade, ...lugar } = layoutInv(seg.itens || [], seg.marcas, g, jogoPx());
    seg.mostradas = casas.map((x) => `${x.col},${x.lin}`);
    // o painel do overlay também mostra a lista (e o total)
    if (win && !win.isDestroyed()) win.webContents.send('inventario', { itens: (seg.itens || []).map((x) => ({ nome: x.nome, qtd: x.qtd, txt: x.txt, div: x.div, cada: x.cada })), marcas: [...seg.marcas.values()].filter((m) => !m.pendente).length, total: (seg.itens || []).reduce((a, x) => a + (x.div || 0), 0), totalTxt: preco && preco.txt ? preco.txt((seg.itens || []).reduce((a, x) => a + (x.div || 0), 0)) : '' });
    if (!lista.length) { esconderInv(); return; }
    const w = janelaInv();
    const mandar = () => {
      if (w.isDestroyed()) return;
      porNoLugar(w, lugar);
      w.webContents.send('rotulos', { casas: lista, grade });
      if (!w.isVisible()) { w.showInactive(); w.setAlwaysOnTop(true, 'screen-saver'); }
    };
    if (w.webContents.isLoading()) w.webContents.once('did-finish-load', mandar); else mandar();
  }
  function esconderInv() {
    if (invSeg) invSeg.mostradas = [];
    if (invWin && !invWin.isDestroyed() && invWin.isVisible()) { invWin.webContents.send('rotulos', { casas: [] }); invWin.setIgnoreMouseEvents(true, { forward: true }); invWin.hide(); }
  }

  // ---------- janela ----------
  function posInicial() {
    const area = (areaJogo ? screen.getDisplayMatching(screen.screenToDipRect(null, areaJogo)) : screen.getPrimaryDisplay()).workArea;
    let x = cfg.x, y = cfg.y;
    const ok = typeof x === 'number' && screen.getAllDisplays().some((d) => x >= d.bounds.x - 50 && x < d.bounds.x + d.bounds.width - 60 && y >= d.bounds.y - 20 && y < d.bounds.y + d.bounds.height - 60);
    if (!ok) { x = area.x + 18; y = area.y + 90; }
    return { x, y };
  }

  // altura livre do topo da janela até a faixa de baixo da tela, onde o PoE2 põe o globo de vida,
  // os frascos e as habilidades (os ~20% de baixo). O painel nunca desce sobre eles.
  function espacoLivre() { return Math.round(espacoNaTela() / tamanho()); } // em pixels da página (o painel pode ter zoom)
  function espacoNaTela() {
    if (!win) return 800;
    const wa = screen.getDisplayMatching(win.getBounds()).workArea;
    const topo = typeof cfg.y === 'number' ? cfg.y : posInicial().y;
    const reserva = Math.round(wa.height * 0.2);
    return Math.max(380, wa.y + wa.height - reserva - topo);
  }

  function travar(valor) {
    mover = valor;
    if (!win) return;
    if (mover) {
      win.setIgnoreMouseEvents(false);
      win.setFocusable(true);
    } else {
      win.setIgnoreMouseEvents(true, { forward: true });
      win.setFocusable(false);
      const [x, y] = win.getPosition();
      cfg.x = x; cfg.y = y; salvarCfg();
    }
    win.webContents.send('modo', { mover, compacto: !!cfg.compacto, recolhido: !!cfg.recolhido, espaco: espacoLivre() });
    atualizarAtalhos();
    if (!mover) mostrarAte = Date.now() + 8000;
    aplicarVisibilidade();
    montarMenu();
  }

  // ---------- atalhos: só com o jogo na frente ----------
  // Ctrl+Shift+C, Ctrl+Shift+O... são usados por navegador e editor: fora do jogo eles continuam sendo deles.
  let frenteJogo = null, atalhos = null, atalhosLigados = false; // null = ainda não se sabe (ficam ligados)
  function atualizarAtalhos() {
    if (!atalhos || MODO_PRINT) return;
    const quer = mover || frenteJogo !== false;
    if (quer === atalhosLigados) return;
    atalhosLigados = quer;
    if (!quer) { globalShortcut.unregisterAll(); return; }
    for (const [k, f] of Object.entries(atalhos)) { try { globalShortcut.register(k, f); } catch {} }
  }

  // ---------- tamanho do painel ----------
  function aplicarTamanho() {
    if (!win || win.isDestroyed()) return;
    win.webContents.setZoomFactor(tamanho());
    const b = win.getBounds(), l = Math.round(LARGURA * tamanho());
    if (b.width !== l) win.setBounds({ ...b, width: l });
  }
  function trocarTamanho(v) {
    cfg.tamanho = v; salvarCfg(); aplicarTamanho();
    win.webContents.send('modo', { mover, compacto: !!cfg.compacto, recolhido: !!cfg.recolhido, espaco: espacoLivre() });
    montarMenu();
  }

  // ---------- liga do trade ----------
  let ligas = [];
  async function carregarLigas() {
    try { await preco.acharLiga(); ligas = await preco.ligas(); } catch {}
    montarMenu();
  }
  async function trocarLiga(l) {
    if (l) cfg.liga = l; else delete cfg.liga;
    salvarCfg();
    pararTudo();
    preco.trocarLiga(l);
    await carregarLigas();
    win.webContents.reload(); // a tabela e o histórico eram da outra liga
  }

  // ---------- versão nova ----------
  // pergunta ao GitHub qual é a última versão (não baixa nem instala nada sozinho): só avisa e põe o link no menu
  let versaoNova = null;
  const maior = (a, b) => { const p = (v) => String(v).split('.').map(Number); const x = p(a), y = p(b); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
  async function verVersao() {
    try {
      const r = await net.fetch(VERSOES, { headers: { 'User-Agent': 'OlhoDeGato', Accept: 'application/vnd.github+json' } });
      if (!r.ok) return;
      const v = /^v?(\d+\.\d+\.\d+)$/.exec(String((await r.json()).tag_name || ''));
      if (!v || !maior(v[1], app.getVersion()) || versaoNova === v[1]) return;
      versaoNova = v[1];
      montarMenu();
      avisar(`Saiu a versão ${versaoNova} do Olho de Gato. Pra baixar: botão direito no olho perto do relógio.`);
    } catch {}
  }

  function alternarVisivel() {
    if (!win) return;
    visivel = !visivel;
    if (visivel) mostrarAte = Date.now() + 30000;
    aplicarVisibilidade();
    montarMenu();
  }

  function alternarCompacto() {
    cfg.compacto = !cfg.compacto; salvarCfg();
    win.webContents.send('modo', { mover, compacto: cfg.compacto, recolhido: !!cfg.recolhido });
    montarMenu();
  }

  function alternarRecolhido(v) {
    cfg.recolhido = typeof v === 'boolean' ? v : !cfg.recolhido; salvarCfg();
    win.webContents.send('modo', { mover, compacto: !!cfg.compacto, recolhido: cfg.recolhido });
    montarMenu();
  }

  // arrastar pelo topo do painel (ou pela bolinha do olho): a janela segue o mouse até soltar
  let arrasto = null;
  function pararArrasto() {
    if (!arrasto) return;
    clearInterval(arrasto.t); arrasto = null;
    if (!win || win.isDestroyed()) return;
    const [x, y] = win.getPosition();
    cfg.x = x; cfg.y = y; salvarCfg();
    win.webContents.send('modo', { mover, compacto: !!cfg.compacto, recolhido: !!cfg.recolhido, espaco: espacoLivre() });
  }

  // as duas funções do painel: "Atos" (campanha) e "Preços" (price check)
  function trocarAba(a) {
    cfg.aba = a === 'precos' ? 'precos' : 'atos';
    if (cfg.recolhido) cfg.recolhido = false;
    salvarCfg();
    if (win && !win.isDestroyed()) win.webContents.send('modo', { mover, compacto: !!cfg.compacto, recolhido: false, aba: cfg.aba, espaco: espacoLivre() });
    montarMenu();
  }

  function escolherLog() {
    const r = dialog.showOpenDialogSync({
      title: 'Onde está o Client.txt do Path of Exile 2? (pasta do jogo > logs)',
      filters: [{ name: 'Client.txt', extensions: ['txt'] }],
      properties: ['openFile'],
    });
    if (r && r[0]) { cfg.logPath = r[0]; salvarCfg(); lerInicio(); enviar('area'); }
  }

  function montarMenu() {
    if (!tray) return;
    const tam = tamanho(), auto = !preco || !preco.ligaFixa();
    tray.setContextMenu(Menu.buildFromTemplate([
      ...(versaoNova ? [{ label: `Baixar a versão nova (${versaoNova})…`, click: () => shell.openExternal(PAGINA) }, { type: 'separator' }] : []),
      { label: visivel ? 'Esconder  (Ctrl+Shift+O)' : 'Mostrar  (Ctrl+Shift+O)', click: alternarVisivel },
      { label: mover ? 'Travar no lugar  (Ctrl+Shift+M)' : 'Mover a janela  (Ctrl+Shift+M)', click: () => travar(!mover) },
      { label: cfg.compacto ? 'Modo completo  (Ctrl+Shift+C)' : 'Modo compacto  (Ctrl+Shift+C)', click: alternarCompacto },
      { label: cfg.recolhido ? 'Abrir o painel' : 'Recolher no olho', click: () => alternarRecolhido() },
      { label: 'Ler as missões da tela (OCR)', type: 'checkbox', checked: cfg.ocr !== false, click: (i) => { cfg.ocr = i.checked; salvarCfg(); if (!i.checked) ocrParar(); else ocrFalhas = 0; } },
      { label: 'Price check (Ctrl+C em cima do item)', type: 'checkbox', checked: cfg.precos !== false, click: (i) => { cfg.precos = i.checked; salvarCfg(); } },
      { label: cfg.aba === 'precos' ? 'Mostrar a aba Atos' : 'Mostrar a aba Preços', click: () => trocarAba(cfg.aba === 'precos' ? 'atos' : 'precos') },
      { label: 'Preços da Expedição na tela  (Ctrl+Shift+E)', click: atalhoExpedicao },
      { type: 'separator' },
      { label: 'Tamanho do painel', submenu: [['Pequeno', 0.85], ['Normal', 1], ['Grande', 1.25], ['Muito grande', 1.5]].map(([label, v]) => ({ label, type: 'radio', checked: Math.abs(tam - v) < 0.01, click: () => trocarTamanho(v) })) },
      { label: 'Liga do trade', submenu: [
        { label: `Automática${auto && preco && preco.liga() ? ` (${preco.liga()})` : ''}`, type: 'radio', checked: auto, click: () => trocarLiga(null) },
        ...ligas.map((l) => ({ label: l.replace(/&/g, '&&'), type: 'radio', checked: !auto && preco.liga() === l, click: () => trocarLiga(l) })),
      ] },
      { label: 'Escolher o Client.txt do jogo…', click: escolherLog },
      { label: 'Voltar a janela pro canto', click: () => { delete cfg.x; delete cfg.y; salvarCfg(); const p = posInicial(); win.setPosition(p.x, p.y); aplicarVisibilidade(); win.webContents.send('modo', { mover, compacto: !!cfg.compacto, espaco: espacoLivre() }); } },
      { type: 'separator' },
      { label: `Olho de Gato ${app.getVersion()}`, enabled: false },
      { label: 'Fechar o Olho de Gato', click: () => app.quit() },
    ]));
  }

  app.whenReady().then(() => {
    if (process.platform === 'win32') app.setAppUserModelId('buzi.olhodegato');
    // as páginas do programa são arquivos dele mesmo: não navegam pra lugar nenhum, não abrem janela e não pedem
    // câmera, microfone ou localização
    app.on('web-contents-created', (_e, c) => {
      c.on('will-navigate', (e) => e.preventDefault());
      c.on('will-attach-webview', (e) => e.preventDefault());
      c.setWindowOpenHandler(() => ({ action: 'deny' }));
    });
    for (const x of [session.defaultSession, session.fromPartition('rotulos')]) x.setPermissionRequestHandler((_c, _p, f) => f(false));
    // preços: pela rede do próprio Electron (net.fetch); o que é do site de trade (lista de mods e bases) fica na pasta cache
    preco = precoMod.criar({
      fetch: (u, o) => net.fetch(u, o),
      cache: CACHE,
      liga: cfg.liga || null,
      log: (m) => { if (AMB.OLHO_DEBUG) try { fs.appendFileSync(AMB.OLHO_DEBUG, `preco: ${m}\n`); } catch {} },
    });
    // no modo de teste (print) a janela abre fora de qualquer monitor: não aparece em cima do jogo
    const p = MODO_PRINT ? { x: -9000, y: 0 } : posInicial();
    win = new BrowserWindow({
      width: Math.round(LARGURA * tamanho()), height: 300, x: p.x, y: p.y,
      frame: false, transparent: true, resizable: false, alwaysOnTop: true,
      skipTaskbar: !MODO_PRINT, focusable: false, hasShadow: false, show: false,
      title: 'Olho de Gato', icon: ICONE, backgroundColor: '#00000000',
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
    });
    win.setAlwaysOnTop(true, 'screen-saver');
    if (!MODO_PRINT) win.setIgnoreMouseEvents(true, { forward: true });
    win.loadFile(path.join(__dirname, 'index.html'), AMB.OLHO_DEBUG ? { search: 'debug=1' } : {});

    // a janela cresce com o conteúdo; se passar do fim da tela, sobe (sem salvar a posição)
    ipcMain.on('altura', (_e, h) => {
      if (!win || win.isDestroyed() || !isFinite(h)) return;
      h *= tamanho();
      const b = win.getBounds();
      if (arrasto) { const alt = Math.max(60, Math.ceil(h)); if (Math.abs(b.height - alt) > 1) win.setSize(b.width, alt); return; }
      const wa = screen.getDisplayMatching(b).workArea;
      const alt = Math.max(60, Math.min(Math.ceil(h), MODO_PRINT ? 2000 : mover ? wa.height - 8 : espacoNaTela()));
      const yDesejado = typeof cfg.y === 'number' ? cfg.y : posInicial().y;
      const y = MODO_PRINT ? b.y : Math.max(wa.y + 4, Math.min(yDesejado, wa.y + wa.height - alt - 4));
      if (Math.abs(b.height - alt) > 1 || (!mover && b.y !== y)) win.setBounds({ x: b.x, y: mover ? b.y : y, width: b.width, height: alt });
    });
    ipcMain.handle('inicio', () => {
      const primeira = !MODO_PRINT && !cfg.jaAbriu; // boas-vindas com o passo a passo, só na primeira vez
      if (primeira) { cfg.jaAbriu = true; salvarCfg(); mostrarAte = Date.now() + 90000; } // com o jogo fechado, dá tempo de ler
      return { ...estado, primeira, mover, compacto: !!cfg.compacto, recolhido: !MODO_PRINT && !!cfg.recolhido, ocr: ocrLigado(), print: !!MODO_PRINT, espaco: MODO_PRINT ? +(arg('espaco') || 1040) - 8 : espacoLivre(), aba: MODO_PRINT ? abaDoTeste() : cfg.aba || 'atos', categorias: preco.categorias(), precos: cfg.precos !== false };
    });
    ipcMain.handle('tabela', async (_e, cat) => {
      try { return await preco.tabela(String(cat || 'Runes')); } catch (e) { return { erro: e.message, itens: [] }; }
    });
    ipcMain.on('caixa', (_e, c) => { if (c && isFinite(c.w) && isFinite(c.h)) caixaVisivel = { w: Math.max(20, +c.w * tamanho()), h: Math.max(20, +c.h * tamanho()) }; });
    // "Buscar de novo" com o filtro que você ajustou no painel (ligar/desligar mods, mínimo de cada um)
    ipcMain.handle('rebuscar', async (_e, ref, ajustes) => {
      const lista = (Array.isArray(ajustes) ? ajustes : []).slice(0, 40).map((a) => ({ ativo: !!(a && a.ativo), min: a && typeof a.min === 'number' && isFinite(a.min) ? a.min : null }));
      // espera a vez na fila do trade (cooldown): o botão "Buscar de novo" mostra quanto falta
      const aviso = (a) => { if (win && !win.isDestroyed()) win.webContents.send('rebuscar-espera', a.espera ? { esperaAte: Date.now() + a.espera * 1000 } : { fila: a.fila || 0 }); };
      try { return await preco.rebuscar(+ref, lista, aviso); } catch (e) { return { erro: e.message, calma: !!e.calma }; }
    });

    // OLHO_DEBUG=<arquivo>: grava o que o painel faz (cliques, mouse) pra achar defeito
    const dbg = (...a) => { if (AMB.OLHO_DEBUG) try { fs.appendFileSync(AMB.OLHO_DEBUG, `${new Date().toISOString().slice(11, 23)} ${a.join(' ')}\n`); } catch {} };
    if (AMB.OLHO_DEBUG) {
      win.webContents.on('console-message', (_e, _n, msg) => dbg('tela:', msg));
      for (const c of ['interativo', 'arrastar', 'botao']) ipcMain.on(c, (_e, v) => dbg('ipc', c, JSON.stringify(v)));
    }
    // botões do painel: o mouse só "pega" no overlay em cima de um botão ou tarefa; no resto passa pro jogo
    ipcMain.on('interativo', (_e, v) => {
      if (!win || win.isDestroyed() || mover || MODO_PRINT) return;
      if (v) win.setIgnoreMouseEvents(false); else win.setIgnoreMouseEvents(true, { forward: true });
    });
    // janela dos preços do inventário: o mouse em cima do botão da busca detalhada ou da caixinha dela
    ipcMain.on('inv-interativo', (_e, v) => {
      if (!invWin || invWin.isDestroyed() || MODO_PRINT) return;
      if (v) invWin.setIgnoreMouseEvents(false); else invWin.setIgnoreMouseEvents(true, { forward: true });
    });
    // "Buscar" na caixinha da busca detalhada (botão ao lado do preço do Ctrl+C no inventário): uma busca no trade com
    // os mods ligados e o mínimo de cada um (a % do valor do item). O preço novo fica na casa e aparece no aviso do olho.
    ipcMain.handle('rebuscar-casa', async (_e, k, ajustes) => {
      const m = invSeg && invSeg.marcas.get(String(k));
      if (!m || !m.aj) return { erro: 'esse preço saiu do inventário: aperte Ctrl+C no item de novo' };
      const lista = (Array.isArray(ajustes) ? ajustes : []).slice(0, 40).map((a) => ({ ativo: !!(a && a.ativo), min: a && typeof a.min === 'number' && isFinite(a.min) ? a.min : null }));
      const aviso = (a) => { if (invWin && !invWin.isDestroyed()) invWin.webContents.send('rebuscar-espera', a.espera ? { esperaAte: Date.now() + a.espera * 1000 } : { fila: a.fila || 0 }); };
      let r;
      try { r = await preco.rebuscar(m.aj.ref, lista, aviso); } catch (e) { return { erro: e.message }; }
      mostrarAte = Math.max(mostrarAte, Date.now() + 30000);
      aplicarVisibilidade();
      enviarPreco({ estado: 'ok', ...r });
      const atual = invSeg && invSeg.marcas.get(String(k));
      if (atual) {
        const p = precoCurto(r);
        if (p) Object.assign(atual, { txt: p.txt, div: p.div, nada: !!p.nada, duvida: !!p.duvida });
        const aj = ajusteDaBusca(r);
        if (aj) atual.aj = aj;
        if (invSeg.aberto) mostrarInv(gradeTela());
      }
      return { ok: true, total: r.total || 0, txt: r.estimativaTxt || null, id: r.id || null };
    });
    ipcMain.on('arrastar', (_e, v) => {
      if (!win || win.isDestroyed()) return;
      if (!v) { pararArrasto(); return; }
      if (arrasto) clearInterval(arrasto.t);
      const c = screen.getCursorScreenPoint();
      const [wx, wy] = win.getPosition();
      const dx = c.x - wx, dy = c.y - wy, ini = Date.now();
      arrasto = { t: setInterval(() => {
        if (!win || win.isDestroyed() || Date.now() - ini > 30000) { pararArrasto(); return; }
        const p = screen.getCursorScreenPoint();
        win.setPosition(p.x - dx, p.y - dy);
      }, 12) };
    });
    ipcMain.on('botao', (_e, b) => {
      b = String(b || '');
      if (b === 'compacto') alternarCompacto();
      else if (b === 'recolher') alternarRecolhido(true);
      else if (b === 'abrir') alternarRecolhido(false);
      else if (b === 'aba:atos' || b === 'aba:precos') trocarAba(b.slice(4));
      else if (b === 'ler-tela') lerTudo();
      else if (b === 'tela-parar') pararTudo();
      else if (b.startsWith('trade:') && !MODO_PRINT) abrirTrade(b.slice(6));
    });
    let progTeste = null;
    ipcMain.handle('progresso', (_e, perso) => (MODO_PRINT ? progTeste || {} : progresso[perso || 'padrao'] || {}));
    ipcMain.on('salvar-progresso', (_e, perso, dados) => {
      if (MODO_PRINT) return;
      progresso[perso || 'padrao'] = dados;
      salvarProgresso();
    });

    win.webContents.once('did-finish-load', () => {
      if (MODO_PRINT) {
        let teste = {};
        try { teste = JSON.parse(fs.readFileSync(arg('estado'), 'utf8').replace(/^﻿/, '')); } catch {}
        progTeste = teste.prog || null;
        if (teste.compacto !== undefined || teste.recolhido) win.webContents.send('modo', { mover: !!teste.mover, compacto: !!teste.compacto, recolhido: !!teste.recolhido });
        win.webContents.send('estado', { tipo: teste.tipo || 'area', jogo: true, log: 'teste', ...teste });
        if (teste.ocr) setTimeout(() => win.webContents.send('ocr', { linhas: teste.ocr.map((t, i) => (typeof t === 'string' ? { t, x: 0, y: i * 20 } : t)) }), 300);
        // teste da aba Preços: "aba", "preco" (resultado pronto) ou "item" (texto do item: busca de verdade), "tela" (linhas lidas)
        if (teste.aba) win.webContents.send('modo', { mover: false, compacto: !!teste.compacto, recolhido: !!teste.recolhido, aba: teste.aba });
        if (teste.historico) for (const h of teste.historico) win.webContents.send('preco', { estado: 'ok', ...h });
        if (teste.preco) setTimeout(() => win.webContents.send('preco', teste.preco), 200);
        if (teste.item) setTimeout(async () => { const t = fs.readFileSync(path.resolve(RAIZ, teste.item), 'utf8'); const r = await preco.precificar(t); win.webContents.send('preco', { estado: r.erro ? 'erro' : 'ok', ...r }); }, 100);
        if (teste.tela) setTimeout(async () => win.webContents.send('tela', { itens: await preco.precosNaTela(teste.tela.map((t, i) => (typeof t === 'string' ? { t, y: i * 20 } : t))) }), 150);
        // teste dos preços na tela (Expedição): "rotulos": { linhas: JSON do leitor de tela, fundo: print do jogo }.
        // Desenha fora da tela (offscreen) e grava <print>-rotulos.png: nada aparece no monitor.
        if (teste.rotulos) {
          (async () => {
            const linhas = JSON.parse(fs.readFileSync(path.resolve(RAIZ, teste.rotulos.linhas), 'utf8'));
            const itens = (await preco.precosNaTela(linhas, (teste.rotulos.altura || 1080) / 1080)).filter((x) => x.pos);
            win.webContents.send('tela', { itens, naTela: itens.length, seguindo: true });
            const W = teste.rotulos.largura || 1920, H = teste.rotulos.altura || 1080;
            // mesma conta do app de verdade: a janela só no pedaço da lista; o fundo é o print recortado nesse pedaço
            const { area, zoom, px, py, lista } = layoutRotulos(itens, { x: 0, y: 0, width: W, height: H });
            const J = { width: W }, e = H / 1080;
            const rw = new BrowserWindow({ width: area.width, height: area.height, show: false, frame: false, transparent: true, useContentSize: true, webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, offscreen: true, partition: 'rotulos' } });
            rw.webContents.setFrameRate(10);
            await rw.loadFile(path.join(__dirname, 'rotulos.html'));
            rw.webContents.setZoomFactor(zoom);
            await rw.webContents.executeJavaScript(`{ const st = document.documentElement.style; st.setProperty('--fx', '${px(0)}px'); st.setProperty('--fy', '${py(0)}px'); st.setProperty('--fl', '${J.width / e}px'); } 0`);
            rw.webContents.send('rotulos', { lista, fundo: 'data:image/png;base64,' + fs.readFileSync(path.resolve(RAIZ, teste.rotulos.fundo)).toString('base64') });
            fs.writeFileSync(MODO_PRINT.replace(/\.png$/i, '') + '-rotulos-area.json', JSON.stringify(area));
            setTimeout(async () => {
              const img = await rw.webContents.capturePage();
              fs.writeFileSync(MODO_PRINT.replace(/\.png$/i, '') + '-rotulos.png', img.toPNG());
            }, 1200);
          })().catch((e) => fs.writeFileSync(MODO_PRINT.replace(/\.png$/i, '') + '-rotulos-erro.txt', String(e && e.stack)));
        }
        // teste do preço no inventário: "inventario": { fundo: print do jogo com o inventário aberto, qtds: { "col,lin": n }
        // (o número das pilhas; no teste não há leitor de texto), marcas: [{ col, lin, txt, div, raridade }] (Ctrl+C) }.
        // Reconhece as casas pelo desenho, desenha os preços fora da tela e grava <print>-inventario.png.
        if (teste.inventario) {
          (async () => {
            const { lerPng } = require('./png.js');
            const ti = teste.inventario;
            const bytes = fs.readFileSync(path.resolve(RAIZ, ti.fundo));
            const img = lerPng(bytes);
            const g = invMod.grade(ti.largura || 1920, ti.altura || 1080);
            const m = invMod.criar({ fetch: (u, o) => net.fetch(u, o), cache: CACHE });
            const casas = await m.lerCasas(img, g, 0, 0);
            for (const c of casas) if (ti.qtds && ti.qtds[c.chave]) c.qtd = ti.qtds[c.chave];
            const itens = await preco.precosDasCasas(casas);
            // extras: preços de mentira em casas escolhidas (ex.: várias moedas baratas juntas), em ex
            for (const x of ti.extras || []) itens.push({ col: x.col, lin: x.lin, chave: x.col + ',' + x.lin, nome: x.nome || 'teste', qtd: x.qtd || 1, div: x.ex / preco.exPorDiv(), txt: preco.txt(x.ex / preco.exPorDiv()), cada: !!x.cada, ambiguo: !!x.duvida });
            const marcas = new Map((ti.marcas || []).map((x) => [`${x.col},${x.lin}`, x]));
            const total = itens.reduce((a, x) => a + (x.div || 0), 0);
            win.webContents.send('inventario', { itens: itens.map((x) => ({ nome: x.nome, qtd: x.qtd, txt: x.txt, div: x.div, cada: x.cada })), marcas: marcas.size, total, totalTxt: preco.txt(total) });
            const J = { x: 0, y: 0, width: ti.largura || 1920, height: ti.altura || 1080 }, e = J.height / 1080;
            const { area, zoom, px, py, lista, grade } = layoutInv(itens, marcas, g, J);
            const rw = new BrowserWindow({ width: area.width, height: area.height, show: false, frame: false, transparent: true, useContentSize: true, webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, offscreen: true, partition: 'rotulos' } });
            rw.webContents.setFrameRate(10);
            await rw.loadFile(path.join(__dirname, 'rotulos.html'));
            rw.webContents.setZoomFactor(zoom);
            await rw.webContents.executeJavaScript(`{ const st = document.documentElement.style; st.setProperty('--fx', '${px(0)}px'); st.setProperty('--fy', '${py(0)}px'); st.setProperty('--fl', '${J.width / e}px'); } 0`);
            rw.webContents.send('rotulos', { casas: lista, grade, abrir: ti.abrir || null, fundo: 'data:image/png;base64,' + bytes.toString('base64') });
            fs.writeFileSync(MODO_PRINT.replace(/\.png$/i, '') + '-inventario.json', JSON.stringify({ area, lista, itens: itens.map((x) => [x.chave, x.qtd, x.nome, x.txt]) }));
            setTimeout(async () => {
              const shot = await rw.webContents.capturePage();
              fs.writeFileSync(MODO_PRINT.replace(/\.png$/i, '') + '-inventario.png', shot.toPNG());
            }, 1200);
          })().catch((e) => fs.writeFileSync(MODO_PRINT.replace(/\.png$/i, '') + '-inventario-erro.txt', String(e && e.stack)));
        }
        win.showInactive();
        setTimeout(async () => {
          const img = await win.webContents.capturePage();
          fs.writeFileSync(MODO_PRINT, img.toPNG());
          // OLHO_DEBUG: grava também como estão os avisos e a janela (pra achar aviso que não aparece)
          if (AMB.OLHO_DEBUG) {
            try {
              const d = await win.webContents.executeJavaScript(`(() => { const t = document.getElementById('toasts'); const r = t.getBoundingClientRect(); const s = getComputedStyle(t); const f = t.firstElementChild; const fs2 = f ? getComputedStyle(f) : null; return JSON.stringify({ corpo: document.body.className, filhos: t.children.length, caixa: [r.x, r.y, r.width, r.height], display: s.display, vis: s.visibility, op: s.opacity, filho: f ? { cls: f.className, op: fs2.opacity, anim: fs2.animationName, caixa: (() => { const q = f.getBoundingClientRect(); return [q.x, q.y, q.width, q.height]; })(), html: f.innerHTML.slice(0, 200) } : null, janela: [innerWidth, innerHeight] }); })()`);
              fs.appendFileSync(AMB.OLHO_DEBUG, `print: ${d} bounds=${JSON.stringify(win.getBounds())}\n`);
            } catch (e) { fs.appendFileSync(AMB.OLHO_DEBUG, `print: erro ${e.message}\n`); }
          }
          app.exit(0);
        }, +(arg('espera') || 2200));
        setTimeout(() => app.exit(1), 25000); // se a foto travar, não fica uma janela de teste aberta na tela
        return;
      }
      aplicarTamanho();
      lerInicio();
      enviar('area');
      checarJogo();
      win.showInactive();
      if (arg('sair-em')) setTimeout(() => app.quit(), +arg('sair-em') * 1000);
      setInterval(lerNovo, 400);
      setInterval(checarJogo, 4000);
      setInterval(ocrPedir, 2500);
      vigiarClipboard();
      carregarLigas();
      if (app.isPackaged) { setTimeout(verVersao, 20000); setInterval(verVersao, 12 * 3600000); }
      preco.carregarTroca().catch(() => {}); // já deixa os preços do poe.ninja prontos pro 1º Ctrl+C
    });

    if (MODO_PRINT) return;
    tray = new Tray(nativeImage.createFromPath(ICONE).resize({ width: 16, height: 16 }));
    tray.setToolTip('Olho de Gato (PoE2)');
    tray.on('click', alternarVisivel);
    montarMenu();

    atalhos = {
      'CommandOrControl+Shift+O': alternarVisivel,
      'CommandOrControl+Shift+M': () => travar(!mover),
      'CommandOrControl+Shift+C': alternarCompacto,
      'CommandOrControl+Shift+Right': () => win.webContents.send('navegar', 1),
      'CommandOrControl+Shift+Left': () => win.webContents.send('navegar', -1),
      'CommandOrControl+Shift+E': atalhoExpedicao, // preço ao lado de cada linha da lista da Expedição
    };
    atualizarAtalhos();
    win.on('moved', () => { if (mover) { const [x, y] = win.getPosition(); cfg.x = x; cfg.y = y; salvarCfg(); } });
  });

  // abrir de novo mostra a janela; "--sair" fecha o que está aberto
  app.on('second-instance', (_e, argv) => {
    if (argv.includes('--sair')) { app.quit(); return; }
    if (win) { visivel = true; mostrarAte = Date.now() + 30000; aplicarVisibilidade(); montarMenu(); }
  });
  app.on('will-quit', () => {
    saindo = true;
    if (clipProc) try { clipProc.kill(); } catch {}
    globalShortcut.unregisterAll(); ocrParar();
    if (trab) try { trab.terminate(); } catch {}
    for (const a of [tmpFoto, tmpNum]) try { fs.unlinkSync(a); } catch {} // fotos temporárias do inventário
  });
  app.on('window-all-closed', () => app.quit());
}
