// POST /api/pagarme-webhook?token=SEGREDO
// O Pagar.me avisa aqui quando um pedido é pago.
// NÃO confiamos no que chega: conferimos o pedido direto na API do Pagar.me.

const { sb, rpc, readBody, safeEqual } = require('../lib/shared');

async function logEvent(row) {
  try { await sb('payment_events', { method: 'POST', prefer: 'return=minimal', body: row }); }
  catch (e) { console.error('Falha ao registrar evento:', e.message); }
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Use POST.' });
  }

  // 1) Só aceita quem sabe o segredo da URL
  const expected = process.env.PAGARME_WEBHOOK_TOKEN;
  if (!expected) return res.status(500).json({ error: 'PAGARME_WEBHOOK_TOKEN não configurado.' });
  if (!safeEqual(req.query?.token, expected)) return res.status(401).json({ error: 'Não autorizado.' });

  const event = readBody(req);
  const type = String(event?.type || '');

  // 2) Só o evento "pedido pago" nos interessa; os outros só ficam registrados
  if (type !== 'order.paid') {
    await logEvent({ provider: 'pagarme', event_type: type || 'desconhecido', note: 'ignorado', payload: event });
    return res.status(200).json({ ok: true, ignored: true });
  }

  try {
    const secret = process.env.PAGARME_SECRET_KEY;
    const base = (process.env.PAGARME_BASE_URL || 'https://api.pagar.me/core/v5').replace(/\/$/, '');
    const providerOrderId = String(event?.data?.id || '');
    if (!secret || !/^or_[A-Za-z0-9]+$/.test(providerOrderId)) {
      await logEvent({ provider: 'pagarme', event_type: type, note: 'sem id de pedido válido', payload: event });
      return res.status(200).json({ ok: true, matched: false });
    }

    // 3) Conferir o pedido de verdade no Pagar.me
    const check = await fetch(`${base}/orders/${providerOrderId}`, {
      headers: {
        Authorization: 'Basic ' + Buffer.from(`${secret}:`).toString('base64'),
        'User-Agent': 'pagarme-skill-generated/1.0'
      }
    });
    const verified = await check.json().catch(() => null);
    if (!check.ok || !verified || verified.status !== 'paid') {
      await logEvent({ provider: 'pagarme', event_type: type, note: `não confirmado na API (${check.status})`, payload: event });
      return res.status(200).json({ ok: true, verified: false });
    }

    // 4) Descobrir qual pedido NOSSO é: procura o id do link de pagamento (pl_...)
    const haystack = JSON.stringify(verified) + JSON.stringify(event);
    const linkIds = [...new Set(haystack.match(/pl_[A-Za-z0-9]+/g) || [])];
    let order = null;
    if (linkIds.length) {
      const q = await sb(`orders?payment_link_id=in.(${linkIds.join(',')})&select=id,total_cents,status`);
      order = q.ok && Array.isArray(q.data) ? q.data[0] : null;
    }
    if (!order) {
      await logEvent({ provider: 'pagarme', event_type: type, note: 'pedido nosso NÃO encontrado — conferir payload', payload: { event, verified } });
      return res.status(200).json({ ok: true, matched: false });
    }

    // 5) Conferir o valor (em centavos)
    if (Number(verified.amount) !== Number(order.total_cents)) {
      await logEvent({ provider: 'pagarme', event_type: type, matched_order_id: order.id,
        note: `VALOR DIFERENTE: pago ${verified.amount} x pedido ${order.total_cents}`, payload: { event, verified } });
      return res.status(200).json({ ok: true, amountMismatch: true });
    }

    // 6) Marcar como pago e baixar o estoque (uma única vez)
    await sb(`orders?id=eq.${order.id}`, { method: 'PATCH', body: { provider_order_id: providerOrderId } });
    const r = await rpc('mark_order_paid', { p_order_id: order.id });
    await logEvent({ provider: 'pagarme', event_type: type, matched_order_id: order.id,
      note: r.ok ? (r.data === true ? 'pago e estoque baixado' : 'já estava pago') : `erro ${r.status}`, payload: event });

    // Se o banco falhou, devolve 500 para o Pagar.me tentar de novo
    if (!r.ok) return res.status(500).json({ error: 'Falha ao atualizar o pedido.' });
    return res.status(200).json({ ok: true, matched: true });
  } catch (err) {
    console.error('webhook:', err);
    return res.status(500).json({ error: 'Erro inesperado.' });
  }
};
