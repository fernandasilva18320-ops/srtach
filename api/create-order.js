// POST /api/create-order
// Recebe do site: itens (id + quantidade) e dados do cliente.
// O PREÇO NUNCA vem do navegador: é lido do Supabase aqui no servidor.

const { sb, readBody, provider, siteOrigin } = require('../lib/shared');
const { createPayment } = require('../lib/payment');

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const clean = (v, max = 200) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);
const digits = v => String(v ?? '').replace(/\D/g, '');

function validate(body) {
  const c = body.customer || {};
  const a = body.address || {};

  const customer = {
    name: clean(c.name, 120),
    email: clean(c.email, 160).toLowerCase(),
    phone: digits(c.phone)
  };
  const address = {
    zip: digits(a.zip),
    street: clean(a.street, 160),
    number: clean(a.number, 20),
    complement: clean(a.complement, 80),
    district: clean(a.district, 80),
    city: clean(a.city, 80),
    state: clean(a.state, 2).toUpperCase()
  };

  if (customer.name.length < 3) return { error: 'Informe seu nome completo.' };
  if (!EMAIL_RE.test(customer.email)) return { error: 'Informe um e-mail válido.' };
  if (customer.phone.length < 10 || customer.phone.length > 13) return { error: 'Informe um telefone com DDD.' };
  if (address.zip.length !== 8) return { error: 'Informe um CEP com 8 números.' };
  if (!address.street || !address.number || !address.district || !address.city) {
    return { error: 'Preencha rua, número, bairro e cidade.' };
  }
  if (!/^[A-Z]{2}$/.test(address.state)) return { error: 'Informe a sigla do estado (ex.: PE).' };

  if (!Array.isArray(body.items) || body.items.length === 0 || body.items.length > 30) {
    return { error: 'Carrinho vazio ou grande demais.' };
  }

  // junta itens repetidos
  const qtyById = new Map();
  for (const it of body.items) {
    const id = String(it?.id ?? '').trim();
    const qty = Number(it?.quantity);
    if (!ID_RE.test(id) || !Number.isInteger(qty) || qty < 1 || qty > 20) {
      return { error: 'Item inválido no carrinho.' };
    }
    qtyById.set(id, (qtyById.get(id) || 0) + qty);
  }

  // frete escolhido (só a ESCOLHA vem do navegador; o preço é conferido no servidor)
  const s = body.shipping || {};
  const shipping = {
    cep: digits(s.cep),
    id: s.id == null || s.id === '' ? null : clean(s.id, 80),
    label: clean(s.label, 120),
    company: s.company == null ? '' : clean(s.company, 80)
  };
  if (shipping.cep.length !== 8 || !shipping.label) {
    return { error: 'Calcule o frete e escolha uma opção de entrega.' };
  }
  if (shipping.cep !== address.zip) {
    return { error: 'O CEP da entrega precisa ser o mesmo do frete calculado.' };
  }

  return { customer, address, qtyById, shipping };
}

// Pergunta ao seu próprio /api/frete (SuperFrete) o preço REAL da opção escolhida.
async function confirmShipping(req, v) {
  const r = await fetch(`${siteOrigin(req)}/api/frete`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      cep: v.shipping.cep,
      itens: [...v.qtyById].map(([id, quantidade]) => ({ id, quantidade }))
    })
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || !Array.isArray(data.options)) {
    console.error('Falha ao conferir frete:', r.status, JSON.stringify(data).slice(0, 300));
    throw new Error('frete-indisponivel');
  }

  const w = v.shipping;
  const opt =
    (w.id != null && data.options.find(o => o.id != null && String(o.id) === String(w.id))) ||
    data.options.find(o => String(o.label) === w.label && String(o.company || '') === w.company);

  const cents = opt ? Math.round(Number(opt.price) * 100) : NaN;
  if (!opt || !Number.isFinite(cents) || cents < 0) throw new Error('frete-mudou');

  return { cents, label: String(opt.label).slice(0, 120), company: String(opt.company || '').slice(0, 80) };
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Use POST.' });
  }

  // Pagamento real ainda sem chave: recusa ANTES de gravar qualquer coisa.
  if (provider() === 'pagarme' && !process.env.PAGARME_SECRET_KEY) {
    return res.status(503).json({ error: 'Pagamento online ainda não está disponível.' });
  }

  try {
    const v = validate(readBody(req));
    if (v.error) return res.status(400).json({ error: v.error });

    // 1) Buscar produtos REAIS no Supabase
    const ids = [...v.qtyById.keys()];
    const prod = await sb(`products?select=id,name,price,stock,active,color,size&id=in.(${ids.join(',')})`);
    if (!prod.ok || !Array.isArray(prod.data)) {
      console.error('Erro ao ler produtos:', prod.status, prod.data);
      return res.status(502).json({ error: 'Não foi possível conferir os produtos agora.' });
    }

    const byId = new Map(prod.data.map(p => [String(p.id), p]));
    const items = [];
    for (const [id, quantity] of v.qtyById) {
      const p = byId.get(id);
      if (!p || p.active !== true) {
        return res.status(409).json({ error: 'Um dos produtos não está mais disponível. Atualize a página.' });
      }
      if ((Number(p.stock) || 0) < quantity) {
        return res.status(409).json({ error: `Estoque insuficiente para "${p.name}".` });
      }
      const unit = Math.round(Number(p.price) * 100);
      if (!Number.isFinite(unit) || unit <= 0) {
        return res.status(409).json({ error: `Produto "${p.name}" sem preço válido.` });
      }
      const extra = [p.color, p.size].map(x => String(x ?? '').trim()).filter(Boolean).join(' / ');
      const fullName = extra ? `${p.name} (${extra})` : String(p.name);
      items.push({ product_id: String(p.id), name: fullName.slice(0, 200), unit_price_cents: unit, quantity });
    }

    const subtotal = items.reduce((s, i) => s + i.unit_price_cents * i.quantity, 0);

    let ship;
    try {
      ship = await confirmShipping(req, v);
    } catch (err) {
      if (err.message === 'frete-mudou') {
        return res.status(409).json({ error: 'O frete mudou. Volte ao carrinho e calcule o frete novamente.' });
      }
      return res.status(502).json({ error: 'Não foi possível conferir o frete agora. Tente novamente em instantes.' });
    }
    const total = subtotal + ship.cents;

    // 2) Gravar o pedido (pendente)
    const ins = await sb('orders', {
      method: 'POST',
      prefer: 'return=representation',
      body: {
        status: 'pending',
        customer_name: v.customer.name,
        customer_email: v.customer.email,
        customer_phone: v.customer.phone,
        address_zip: v.address.zip,
        address_street: v.address.street,
        address_number: v.address.number,
        address_complement: v.address.complement || null,
        address_district: v.address.district,
        address_city: v.address.city,
        address_state: v.address.state,
        subtotal_cents: subtotal,
        shipping_cents: ship.cents,
        shipping_label: ship.label,
        shipping_company: ship.company || null,
        total_cents: total,
        payment_provider: provider()
      }
    });
    if (!ins.ok || !Array.isArray(ins.data) || !ins.data[0]) {
      console.error('Erro ao criar pedido:', ins.status, ins.data);
      return res.status(502).json({ error: 'Não foi possível registrar o pedido.' });
    }
    const order = ins.data[0];

    const insItems = await sb('order_items', {
      method: 'POST',
      prefer: 'return=minimal',
      body: items.map(i => ({ ...i, order_id: order.id }))
    });
    if (!insItems.ok) {
      console.error('Erro ao gravar itens:', insItems.status, insItems.data);
      await sb(`orders?id=eq.${order.id}`, { method: 'DELETE' });
      return res.status(502).json({ error: 'Não foi possível registrar os itens do pedido.' });
    }

    // 3) Criar a cobrança no provedor
    let payment;
    try {
      payment = await createPayment({ order, items, shipping: ship, req });
    } catch (err) {
      console.error('Falha ao criar pagamento:', err.message);
      await sb(`orders?id=eq.${order.id}`, { method: 'PATCH', body: { status: 'failed' } });
      return res.status(502).json({ error: 'Não foi possível iniciar o pagamento agora. Tente novamente em instantes.' });
    }

    await sb(`orders?id=eq.${order.id}`, {
      method: 'PATCH',
      body: { payment_link_id: payment.linkId, payment_url: payment.url }
    });

    return res.status(200).json({
      orderId: order.id,
      paymentUrl: payment.url,
      testMode: payment.provider === 'mock'
    });
  } catch (err) {
    console.error('create-order:', err);
    return res.status(500).json({ error: 'Erro inesperado. Tente novamente.' });
  }
};
