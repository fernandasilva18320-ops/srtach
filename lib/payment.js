// Camada de pagamento. O resto do sistema não sabe qual provedor está em uso.
// Para trocar de "mentirinha" para o Pagar.me real: mude só PAYMENT_PROVIDER na Vercel.

const { provider, siteOrigin } = require('./shared');

// ---------- MODO DE MENTIRINHA (só para testar o fluxo) ----------
async function createMock({ order, req }) {
  return {
    provider: 'mock',
    linkId: null,
    url: `${siteOrigin(req)}/pedido.html?id=${order.id}&t=${order.public_token}`
  };
}

// ---------- PAGAR.ME (Checkout hospedado) ----------
// Documentação: https://docs.pagar.me/docs/checkout_pagarme_skill_order
async function createPagarme({ order, items, shipping }) {
  const secret = process.env.PAGARME_SECRET_KEY;
  const base = (process.env.PAGARME_BASE_URL || 'https://api.pagar.me/core/v5').replace(/\/$/, '');
  if (!secret) throw new Error('PAGARME_SECRET_KEY não configurada.');

  const body = {
    type: 'order',
    name: `Pedido Srta. Chic`,
    payment_settings: { accepted_payment_methods: ['credit_card', 'pix'] },
    cart_settings: {
      items: [
        ...items.map(i => ({
          name: i.name,
          amount: i.unit_price_cents,          // em CENTAVOS
          description: i.name,
          default_quantity: i.quantity
        })),
        // o frete entra como mais um item, para o total do link bater com o pedido
        ...(shipping && shipping.cents > 0 ? [{
          name: `Frete - ${shipping.label}`.slice(0, 100),
          amount: shipping.cents,
          description: `Frete - ${shipping.label}`.slice(0, 100),
          default_quantity: 1
        }] : [])
      ]
    },
    max_paid_sessions: 1,                    // este link só pode ser pago uma vez
    expires_in: 60 * 24                      // expira em 24 h (valor em minutos)
  };

  const res = await fetch(`${base}/paymentlinks`, {
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + Buffer.from(`${secret}:`).toString('base64'),
      'Content-Type': 'application/json',
      'User-Agent': 'pagarme-skill-generated/1.0'
    },
    body: JSON.stringify(body)
  });

  const text = await res.text();
  let data = {};
  try { data = JSON.parse(text); } catch { /* resposta não era JSON */ }

  if (!res.ok || !data.url) {
    console.error('Pagar.me recusou o link:', res.status, text.slice(0, 600));
    throw new Error(`Pagar.me respondeu ${res.status}`);
  }

  return { provider: 'pagarme', linkId: data.id || null, url: data.url };
}

async function createPayment(args) {
  const p = provider();
  if (p === 'mock') return createMock(args);
  if (p === 'pagarme') return createPagarme(args);
  throw new Error(`PAYMENT_PROVIDER inválido: ${p}`);
}

module.exports = { createPayment };
