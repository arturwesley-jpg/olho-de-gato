// Quando os preços saem da tela. O programa não olha a tela sozinho (regra da GGG), então não sabe quando a janela do
// jogo fechou. Quem conta é o mouse, que não é leitura da tela. Quem está lendo quase não mexe nele; quem voltou a jogar
// mexe rápido, muitas vezes por cima de onde a janela estava (no WASD, sem ter fechado nada). Então o preço sai quando:
//  - o mouse sai de cima da janela ("saiu", em ms);
//  - o mouse anda rápido no último segundo, fora dela ("andaFora") ou até em cima dela ("andaDentro"), em pixels de 1080p.
//    No inventário não vale em cima: passar o mouse de item em item é normal;
//  - parado, passou o tempo de ler: "fora" ou "dentro".
// O preço que acabou de aparecer fica pelo menos "minimo". "preco" = quanto o "…" do Ctrl+C aguenta com o mouse longe.
const TEMPOS = {
  lista: { minimo: 1500, saiu: 200, andaFora: 120, andaDentro: 300, fora: 4000, dentro: 6000, preco: 0 }, // Expedição
  ritual: { minimo: 1500, saiu: 200, andaFora: 120, andaDentro: 300, fora: 4000, dentro: 7000, preco: 0 },
  inv: { minimo: 2000, saiu: 500, andaFora: 120, andaDentro: Infinity, fora: 4000, dentro: 8000, preco: 4000 },
};
const ESPERA = 4000; // depois que a busca detalhada fechou, ainda fica isso
const JANELA = 1000; // o "último segundo" do mouse

const dentro = (a, p) => p.x >= a.x && p.x < a.x + a.width && p.y >= a.y && p.y < a.y + a.height;

// uma vida nova. antes = a que já estava na tela com o mesmo nome (o mouse que já passou por cima continua valendo)
function nova({ area, tempos, mouse, agora, escala, antes }) {
  return { area, tempos, escala, desde: agora, ateMin: 0, entrou: !!(antes && antes.entrou), fora: 0, rastro: [{ t: agora, x: mouse.x, y: mouse.y }] };
}
// quanto o mouse andou no último segundo, em pixels de 1080p
function andou(v, mouse, agora) {
  v.rastro.push({ t: agora, x: mouse.x, y: mouse.y });
  while (v.rastro.length > 1 && agora - v.rastro[0].t > JANELA) v.rastro.shift();
  let d = 0;
  for (let i = 1; i < v.rastro.length; i++) d += Math.hypot(v.rastro[i].x - v.rastro[i - 1].x, v.rastro[i].y - v.rastro[i - 1].y);
  return d / v.escala;
}
// hora de sair da tela? esperando = 'caixa' (busca detalhada aberta: fica), 'preco' (o do trade ainda vem) ou falso
function acabou(v, mouse, agora, esperando) {
  const T = v.tempos, idade = agora - v.desde, d = dentro(v.area, mouse), px = andou(v, mouse, agora);
  if (esperando === 'caixa') { v.ateMin = agora + ESPERA; v.entrou = true; v.fora = 0; v.rastro.length = 0; return false; }
  if (d) { v.entrou = true; v.fora = 0; }
  else if (v.entrou && !v.fora) {
    v.fora = agora;
    if (T.andaDentro === Infinity) { v.rastro = v.rastro.slice(-1); return false; } // o que andou em cima do inventário não conta
  }
  if (idade < T.minimo || (esperando && idade < T.preco)) return false;
  if (v.fora && agora - v.fora >= T.saiu) return true;
  if (px > (d ? T.andaDentro : T.andaFora)) return true;
  return !esperando && agora > v.ateMin && idade > (d ? T.dentro : T.fora);
}
module.exports = { TEMPOS, ESPERA, nova, acabou };
