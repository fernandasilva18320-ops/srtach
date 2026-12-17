// TESTA A CHAVE DO PAGAR.ME NO SEU COMPUTADOR (não vai para o site).
// Confere: 1) a chave é aceita  2) o Pagar.me aceita criar um link de pagamento.
// O link criado é de R$ 5,00 e expira em 10 minutos. NÃO PAGUE esse link se a chave for de produção.
//
// COMO USAR (precisa do Node instalado: https://nodejs.org):
//   Windows (PowerShell):
//     $env:PAGARME_SECRET_KEY="COLE_A_CHAVE_AQUI"
//     $env:PAGARME_BASE_URL="https://api.pagar.me/core/v5"
//     node scripts/testar-pagarme.js
//   Mac / Linux:
//     PAGARME_SECRET_KEY="COLE_A_CHAVE_AQUI" PAGARME_BASE_URL="https://api.pagar.me/core/v5" node scripts/testar-pagarme.js

const secret = process.env.PAGARME_SECRET_KEY;
const base = (process.env.PAGARME_BASE_URL || 'https://api.pagar.me/core/v5').replace(/\/$/, '');

if (!secret) {
  console.log('✘ Falta a variável PAGARME_SECRET_KEY. Veja as instruções no topo deste arquivo.');
  process.exit(1);
}

const auth = 'Basic ' + Buffer.from(`${secret}:`).toString('base64');
const headers = { Authorization: auth, 'Content-Type': 'application/json', 'User-Agent': 'pagarme-skill-generated/1.0' };

(async () => {
  console.log('Tipo da chave:', secret.startsWith('sk_test_') ? 'TESTE' : secret.startsWith('sk_') ? 'PRODUÇÃO (ou outro formato sk_)' : '⚠ não começa com sk_ — confira se copiou a chave SECRETA');
  console.log('Endereço:', base, '\n');

  // 1) a chave é aceita?
  let r = await fetch(`${base}/orders?page=1&size=1`, { headers });
  console.log(r.ok ? '✔ 1) Chave aceita pelo Pagar.me.' : `✘ 1) Chave recusada (HTTP ${r.status}). ${r.status === 401 ? 'Confira a chave e o PAGARME_BASE_URL (teste x produção).' : ''}`);
  if (!r.ok) { console.log((await r.text()).slice(0, 400)); process.exit(1); }

  // 2) consegue criar um link de pagamento como o site faz?
  r = await fetch(`${base}/paymentlinks`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      type: 'order',
      name: 'Teste de integração',
      payment_settings: { accepted_payment_methods: ['credit_card', 'pix'] },
      cart_settings: { items: [{ name: 'Item de teste', amount: 500, description: 'Item de teste', default_quantity: 1 }] },
      max_paid_sessions: 1,
      expires_in: 10
    })
  });
  const text = await r.text();
  let data = {}; try { data = JSON.parse(text); } catch {}
  if (r.ok && data.url) {
    console.log('✔ 2) Link de pagamento criado.');
    console.log('   id :', data.id);
    console.log('   url:', data.url, '\n');
    console.log('TUDO CERTO. Pode cadastrar as chaves na Vercel.');
  } else {
    console.log(`✘ 2) O Pagar.me recusou criar o link (HTTP ${r.status}).`);
    console.log('   Resposta (me mande isto, SEM a chave):\n', text.slice(0, 800));
    process.exit(1);
  }
})().catch(e => { console.log('✘ Erro de conexão:', e.message); process.exit(1); });
