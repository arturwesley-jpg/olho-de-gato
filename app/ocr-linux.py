#!/usr/bin/env python3
# Olho de Gato no Linux: mesmo protocolo do app/ocr.ps1, mas lendo a tela com o Spectacle
# e o texto com o tesseract. Só olha os pixels da tela, como um print. Não lê a memória do jogo,
# não aperta tecla e não clica.
# Protocolo: uma linha por pedido no stdin, uma linha JSON por resposta no stdout.
#   captura X Y L A [mx my ml ma] -> a ÚNICA foto da tela: guarda a região X,Y,L,A (pinta de preto a região m*)
#   soltar                       -> joga a foto fora
#   zoom X Y L A                 -> região pequena da foto, lida com 4x de aumento
#   foto X Y L A CAMINHO         -> só grava os pixels da região da foto (BGRA cru) no CAMINHO
#   arq CAMINHO X Y L A [esc]    -> lê a região de um PNG (pra teste); esc = aumento (2 ou 4)
#   cru CAMINHO L A ESC          -> lê o texto de uma imagem BGRA crua de L x A
# CAMINHO vai em base64 (UTF-8).
import base64
import json
import os
import re
import subprocess
import sys
import tempfile

TMP = tempfile.mkdtemp(prefix='olho-ocr-')
QUADRO = None  # (arquivo, qx, qy, w, h)


def magick(*args, entrada=None, saida=None):
    cmd = ['magick', *args]
    if entrada:
        cmd.append(entrada)
    if saida:
        cmd.append(saida)
    subprocess.run(cmd, check=True, capture_output=True)


def tem_leitor():
    try:
        r = subprocess.run(['tesseract', '--list-langs'], capture_output=True, text=True, timeout=10)
    except Exception:
        return False
    return 'eng' in (r.stdout or '').split()


def responder(obj):
    sys.stdout.write(json.dumps(obj, ensure_ascii=False, separators=(',', ':')) + '\n')
    sys.stdout.flush()


def jogo_na_frente():
    # o PoE2 está na frente? confere o programa da janela ativa, não só o título
    try:
        wid = subprocess.run(['xdotool', 'getactivewindow'], capture_output=True, text=True, timeout=5)
        if wid.returncode != 0:
            return False
        w = wid.stdout.strip()
        nome = subprocess.run(['xdotool', 'getwindowname', w], capture_output=True, text=True, timeout=5).stdout
        if 'Path of Exile 2' in nome:
            return True
        pid = subprocess.run(['xdotool', 'getwindowpid', w], capture_output=True, text=True, timeout=5).stdout.strip()
        if pid.isdigit():
            try:
                cmd = open(f'/proc/{pid}/cmdline', 'rb').read().decode('utf-8', 'ignore')
                return 'PathOfExile' in cmd
            except OSError:
                return False
        return False
    except Exception:
        return False


def capturar(x, y, w, h):
    f = os.path.join(TMP, 'tela.png')
    out = os.path.join(TMP, 'quadro.png')
    # KWin/Spectacle é o jeito certo de fotografar a tela no Wayland (o X11 root pode vir preto)
    subprocess.run(['spectacle', '-b', '-n', '-f', '-o', f], check=True, capture_output=True, timeout=60)
    magick(f, '-crop', f'{w}x{h}+{x}+{y}', '+repage', out)
    return out


def mascarar(img, mx, my, ml, ma, x, y):
    # o próprio overlay pode estar em cima da região: pinta de preto para não ler o texto dele
    x1, y1 = mx - x, my - y
    x2, y2 = x1 + ml, y1 + ma
    magick(img, '-fill', 'black', '-draw', f'rectangle {x1},{y1} {x2},{y2}', img)


def recortar_do_quadro(x, y, w, h):
    global QUADRO
    if not QUADRO:
        raise RuntimeError('sem captura')
    q, qx, qy, fw, fh = QUADRO
    out = os.path.join(TMP, 'recorte.png')
    ix, iy = max(x, qx), max(y, qy)
    ir, ib = min(x + w, qx + fw), min(y + h, qy + fh)
    iw, ih = ir - ix, ib - iy
    if iw <= 0 or ih <= 0:
        magick('-size', f'{w}x{h}', 'xc:black', out)
        return out
    par = os.path.join(TMP, 'parte.png')
    magick(q, '-crop', f'{iw}x{ih}+{ix - qx}+{iy - qy}', '+repage', par)
    # canvas preto do tamanho pedido + pedaço da foto guardada no lugar dele (offset sempre positivo)
    magick('-size', f'{w}x{h}', 'xc:black', par, '-geometry', f'+{ix - x}+{iy - y}', '-composite', out)
    return out


def ler_texto(img, esc, ox, oy):
    if esc > 1:
        magick(img, '-filter', 'Lanczos', '-resize', f'{esc * 100}%', img)
    r = subprocess.run(['tesseract', img, 'stdout', 'tsv'], capture_output=True, text=True, timeout=60)
    linhas = {}
    for row in (r.stdout or '').splitlines()[1:]:
        p = row.split('\t')
        if len(p) < 12 or p[0] != '5':
            continue
        txt = p[11].strip()
        if not txt:
            continue
        try:
            conf = float(p[10])
        except ValueError:
            continue
        if conf < 30:
            continue
        chave = (p[2], p[3], p[4])
        left, top, w, h = (int(p[6]) // esc + ox, int(p[7]) // esc + oy, int(p[8]) // esc, int(p[9]) // esc)
        linhas.setdefault(chave, []).append({'t': txt, 'x': left, 'y': top, 'r': left + w, 'b': top + h})
    saida = []
    for ws in linhas.values():
        x0 = min(w['x'] for w in ws)
        y0 = min(w['y'] for w in ws)
        x1 = max(w['r'] for w in ws)
        y1 = max(w['b'] for w in ws)
        saida.append({'t': ' '.join(w['t'] for w in ws), 'x': x0, 'y': y0, 'r': x1, 'b': y1, 'ws': ws})
    return saida


def caminho(b64):
    return base64.b64decode(b64).decode('utf-8')


responder({'pronto': True, 'idioma': 'eng' if tem_leitor() else '', 'pixels': True})

for linha in sys.stdin:
    linha = linha.strip()
    if not linha or linha == 'sair':
        break
    try:
        p = re.split(r'\s+', linha)
        if p[0] == 'arq':
            arq = caminho(p[1])
            x, y, w, h = (int(p[2]), int(p[3]), int(p[4]), int(p[5]))
            esc = int(p[6]) if len(p) >= 7 else 2
            img = os.path.join(TMP, 'arq.png')
            magick(arq, '-crop', f'{w}x{h}+{x}+{y}', '+repage', img)
            responder({'ok': True, 'fg': True, 'linhas': ler_texto(img, esc, x, y)})
            continue
        if p[0] == 'cru':
            arq = caminho(p[1])
            w, h, esc = int(p[2]), int(p[3]), int(p[4])
            img = os.path.join(TMP, 'cru.png')
            subprocess.run(['magick', '-size', f'{w}x{h}', '-depth', '8', f'BGRA:{arq}', img], check=True, capture_output=True)
            responder({'ok': True, 'fg': True, 'linhas': ler_texto(img, esc, 0, 0)})
            continue
        if p[0] == 'soltar':
            QUADRO = None
            responder({'ok': True, 'fg': True})
            continue
        x, y, w, h = (int(p[1]), int(p[2]), int(p[3]), int(p[4]))
        if p[0] == 'captura':
            QUADRO = None
            if not jogo_na_frente():
                responder({'ok': True, 'fg': False})
                continue
            img = capturar(x, y, w, h)
            if len(p) >= 9:
                mascarar(img, int(p[5]), int(p[6]), int(p[7]), int(p[8]), x, y)
            QUADRO = (img, x, y, w, h)
            responder({'ok': True, 'fg': True, 'w': w, 'h': h})
            continue
        img = recortar_do_quadro(x, y, w, h)
        if p[0] == 'foto':
            destino = caminho(p[5])
            subprocess.run(['magick', img, '-depth', '8', f'BGRA:{destino}'], check=True, capture_output=True)
            responder({'ok': True, 'fg': True, 'w': w, 'h': h})
            continue
        esc = 4 if p[0] == 'zoom' else 2
        responder({'ok': True, 'fg': True, 'linhas': ler_texto(img, esc, x, y)})
    except Exception as e:
        responder({'ok': False, 'erro': str(e)})
