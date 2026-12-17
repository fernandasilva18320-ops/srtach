// GET /api/order-status?id=...&t=...
// O cliente só vê o pedido se souber o id E o token secreto do pedido.

const { sb, UUID_RE, provider } = require('../lib/shared');

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Use GET.' });
  }
  const { id, t } = req.query || {};
  if (!UUID_RE.test(String(id)) || !UUID_RE.test(String(t))) {
    return res.status(400).json({ error: 'Pedido inválido.' });
  }

  const r = await sb(`orders?id=eq.${id}&public_token=eq.${t}&select=id,status,total_cents,created_at,paid_at`);
  if (!r.ok || !Array.isArray(r.data) || !r.data[0]) {
    return res.status(404).json({ error: 'Pedido não encontrado.' });
  }
  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).json({ ...r.data[0], testMode: provider() === 'mock' });
};
