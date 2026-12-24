// o cartão "saiu versão nova": o botão Atualizar agora, o andamento e o que fazer se der errado
const $ = (id) => document.getElementById(id);
const mb = (n) => Math.round(n / 1048576);

function mostrar(d) {
  if (d.versao) $('versao').textContent = d.versao;
  if (d.motivo !== undefined) { $('motivo').textContent = d.motivo; $('motivo').hidden = !d.motivo; }
  if (d.tamanho) $('tamanho').textContent = mb(d.tamanho);
  if (!d.fase) return;
  document.body.dataset.fase = d.fase;
  if (d.fase === 'baixando') {
    const p = d.total ? Math.min(100, Math.floor((d.feito / d.total) * 100)) : 0;
    $('cheio').style.width = `${p}%`;
    $('andamento').textContent = `Baixando: ${p}% (${mb(d.feito)} de ${mb(d.total)} MB)`;
  } else if (d.fase === 'instalando') {
    $('cheio').style.width = '100%';
    $('andamento').textContent = 'Instalando. Ele fecha e abre de novo sozinho.';
  } else if (d.fase === 'erro') {
    $('erro').textContent = `Não deu certo: ${d.erro}`;
    $('atualizar').textContent = 'Tentar de novo';
  }
}

if (window.olho) {
  window.olho.aoAtualizar(mostrar);
  window.olho.atualizarInfo().then(mostrar);
  $('atualizar').addEventListener('click', () => window.olho.atualizarAgora());
  $('pagina').addEventListener('click', () => window.olho.atualizarPagina());
  $('fechar').addEventListener('click', () => window.olho.fecharPrograma());
}
