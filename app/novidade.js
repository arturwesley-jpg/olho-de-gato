// o cartão da atualização: um clique em qualquer lugar dele fecha
if (window.olho) window.olho.teclas().then((r) => { for (const k of document.querySelectorAll('[data-t]')) { const a = r.acoes.find((x) => x.id === k.dataset.t); if (a && a.cara) k.textContent = a.cara; } });
document.getElementById('cartao').addEventListener('mousedown', () => { if (window.olho) window.olho.novidadeLida(); });
