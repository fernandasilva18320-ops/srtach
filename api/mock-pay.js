// POST /api/mock-pay  — SÓ EXISTE NO MODO DE MENTIRINHA.
// Simula "pagamento aprovado". Se PAYMENT_PROVIDER não for "mock", esta rota não funciona.

const { rpc, sb, readBody, UUID_RE, provider } = require('../lib/shared');

module.exports = async function handler(req, res) {
  if (provider() !== 'mock') return res.status(404).json({ error: 'Não encontrado.' });
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Use POST.' });
  }

  const { id, t } = readBody(req);
  if (!UUID_RE.test(String(id)) || !UUID_RE.test(String(t))) {
    return res.status(400).json({ error: 'Pedido inválido.' });
  }

  const found = await sb(`orders?id=eq.${id}&public_token=eq.${t}&select=id`);
  if (!found.ok || !found.data?.[0]) return res.status(404).json({ error: 'Pedido não encontrado.' });

  const r = await rpc('mark_order_paid', { p_order_id: id });
  if (!r.ok) {
    console.error('mark_order_paid:', r.status, r.data);
    return res.status(502).json({ error: 'Não foi possível aprovar o pagamento de teste.' });
  }
  return res.status(200).json({ success: true, changed: r.data === true });
};
