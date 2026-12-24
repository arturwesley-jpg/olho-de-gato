# Olho de gato: avisa quando alguma coisa é copiada (o Ctrl+C no item do jogo), SEM abrir a área de transferência,
# e diz se o jogo está na frente e onde a janela dele está.
# Por quê: ler o texto copiado a toda hora é "abrir" a área de transferência. Se o jogo tenta copiar o item exatamente
# nessa hora, o Ctrl+C dele falha. Aqui só se olha o "contador de cópias" do Windows (GetClipboardSequenceNumber), que
# sobe a cada cópia, inclusive quando o texto é igual ao anterior.
# Não lê a memória do jogo: só o título, o tamanho da janela e a pasta do programa (o que o Gerenciador de Tarefas mostra).
# Saída, uma linha por aviso:
#   pronto <n>
#   copia <n> jogo|outro         alguma coisa foi copiada: pelo PoE2, com ele na frente (jogo), ou não (outro)
#   frente jogo|outro            o PoE2 veio pra frente ou saiu
#   janela <x> <y> <l> <a>       onde o jogo desenha, em pixels de verdade da tela
#   exe <caminho>                a pasta do jogo (pra achar o Client.txt)
# Sai sozinho quando o programa que abriu este fecha.
param([int]$Pai = 0)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
public static class OlhoClip {
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
  [DllImport("user32.dll")] public static extern uint GetClipboardSequenceNumber();
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern IntPtr GetClipboardOwner();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint acesso, bool herda, uint pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageName(IntPtr h, uint f, StringBuilder s, ref uint n);
  // pixels de verdade, mesmo com a tela do Windows em 125% ou 150%
  public static void Pixels() { try { SetThreadDpiAwarenessContext(new IntPtr(-4)); } catch { } }
  public static string Titulo(IntPtr h) { var s = new StringBuilder(256); GetWindowText(h, s, 256); return s.ToString().Trim(); }
  // só o caminho do programa (0x1000 = PROCESS_QUERY_LIMITED_INFORMATION, a permissão mínima do Windows)
  public static string Exe(IntPtr h) {
    uint pid; GetWindowThreadProcessId(h, out pid);
    IntPtr p = OpenProcess(0x1000, false, pid);
    if (p == IntPtr.Zero) return "";
    try { var s = new StringBuilder(1024); uint n = 1024; return QueryFullProcessImageName(p, 0, s, ref n) ? s.ToString() : ""; }
    finally { CloseHandle(p); }
  }
  // o PoE2 é a janela "Path of Exile 2"; site ou vídeo com esse nome no título não conta
  public static bool EhJogo(IntPtr h) {
    string t = Titulo(h);
    if (t == "Path of Exile 2") return true;
    if (!t.StartsWith("Path of Exile")) return false;
    string e = Exe(h);
    return Path.GetFileName(e).StartsWith("PathOfExile", StringComparison.OrdinalIgnoreCase) && e.IndexOf("Path of Exile 2", StringComparison.OrdinalIgnoreCase) >= 0;
  }
  // quem copiou foi o jogo? Outro programa que copia sozinho com o jogo na frente (ditado por voz, gerenciador de cópias)
  // não conta: o jogo só copia quando você aperta Ctrl+C. Sem dono informado pelo Windows, vale a janela da frente.
  public static bool CopiaDe(IntPtr h) {
    IntPtr d = GetClipboardOwner();
    if (d == IntPtr.Zero) return true;
    uint a, b; GetWindowThreadProcessId(d, out a); GetWindowThreadProcessId(h, out b);
    return a == 0 || a == b;
  }
  public static string Area(IntPtr h) {
    RECT r; POINT p = new POINT();
    if (!GetClientRect(h, out r) || !ClientToScreen(h, ref p)) return "";
    if (r.R < 300 || r.B < 300) return "";
    return p.X + " " + p.Y + " " + r.R + " " + r.B;
  }
}
'@
[OlhoClip]::Pixels()
function Dizer($t) { [Console]::Out.WriteLine($t); [Console]::Out.Flush() }
$ultimo = [OlhoClip]::GetClipboardSequenceNumber()
Dizer "pronto $ultimo"
$volta = 0; $janela = [IntPtr]::Zero; $frente = ''; $area = ''; $exe = ''; $conta = 0
while ($true) {
  Start-Sleep -Milliseconds 100
  $h = [OlhoClip]::GetForegroundWindow()
  # trocou a janela da frente (ou de tempos em tempos, porque o título pode mudar com o jogo abrindo)
  if ($h -ne $janela -or ++$conta -ge 10) {
    $conta = 0; $janela = $h
    $f = if ([OlhoClip]::EhJogo($h)) { 'jogo' } else { 'outro' }
    if ($f -eq 'jogo') {
      $a = [OlhoClip]::Area($h)
      if ($a -and $a -ne $area) { $area = $a; Dizer "janela $a" }
      if (-not $exe) { $exe = [OlhoClip]::Exe($h); if ($exe) { Dizer "exe $exe" } }
    }
    if ($f -ne $frente) { $frente = $f; Dizer "frente $f" }
  }
  $n = [OlhoClip]::GetClipboardSequenceNumber()
  if ($n -ne $ultimo) {
    $ultimo = $n
    $de = if ($frente -eq 'jogo' -and [OlhoClip]::CopiaDe($h)) { 'jogo' } else { 'outro' }
    Dizer "copia $n $de"
  }
  # a cada ~5 s: o programa que abriu este ainda existe? Senão, sai (não fica sobrando)
  if ($Pai -gt 0 -and ++$volta -ge 50) {
    $volta = 0
    try { [void][System.Diagnostics.Process]::GetProcessById($Pai) } catch { break }
  }
}
