// Quando os preços saem da tela. O programa não olha a tela sozinho (regra da GGG), então não sabe quando a janela do
// jogo fechou. Quem conta é a posição do mouse, que não é leitura da tela:
//  - saiu de cima da janela: some em seguida ("saiu");
//  - nunca passou por cima dela e está andando pelo jogo: some logo ("andando");
//  - parado do lado de fora, só lendo: some depois de um tempo curto ("fora");
//  - em cima da janela: fica mais ("dentro").
// E o preço que acabou de aparecer fica pelo menos "minimo", pra dar tempo de ler.
const TEMPOS = {
  lista: { minimo: 2500, saiu: 600, andando: 1500, fora: 6000, dentro: 10000 }, // Expedição
  ritual: { minimo: 2500, saiu: 600, andando: 1500, fora: 6000, dentro: 15000 },
  inv: { minimo: 3000, saiu: 1200, andando: 1500, fora: 8000, dentro: 15000 },
};
const ESPERA = 8000; // depois que o preço do trade chegou (ou a busca detalhada fechou), ainda fica isso

const dentro = (a, p) => p.x >= a.x && p.x < a.x + a.width && p.y >= a.y && p.y < a.y + a.height;

// uma vida nova. antes = a que já estava na tela com o mesmo nome (o mouse que já passou por cima continua valendo)
function nova({ area, tempos, mouse, agora, passo, antes }) {
  return { area, tempos, passo, de: mouse, desde: agora, ateMin: 0, entrou: !!(antes && antes.entrou), fora: 0, andando: 0 };
}
// hora de sair da tela? (esperando = busca aberta ou preço ainda vindo do trade)
function acabou(v, mouse, agora, esperando) {
  const T = v.tempos;
  if (esperando) { v.ateMin = agora + ESPERA; v.fora = 0; v.andando = 0; v.de = mouse; return false; }
  const idade = agora - v.desde, naTela = idade >= T.minimo;
  if (dentro(v.area, mouse)) { v.entrou = true; v.fora = 0; v.andando = 0; return agora > v.ateMin && idade > T.dentro; }
  if (v.entrou) { if (!v.fora) v.fora = agora; return naTela && agora - v.fora >= T.saiu; }
  if (!v.andando && Math.hypot(mouse.x - v.de.x, mouse.y - v.de.y) > v.passo) v.andando = agora;
  if (v.andando) return naTela && agora - v.andando >= T.andando;
  return agora > v.ateMin && idade > T.fora;
}
module.exports = { TEMPOS, ESPERA, nova, acabou };
