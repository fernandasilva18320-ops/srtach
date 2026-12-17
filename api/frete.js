// POST /api/frete
// O site envia: { cep, itens: [{ id, quantidade }] }
// Esta função consulta a SuperFrete e devolve: { options: [{ id, label, company, days, price }] }
// O token da SuperFrete fica só na Vercel (nunca no site).
//
// Documentação: https://developers.superfrete.com/referencia/md/calculateShipping.md

const digits = v => String(v ?? '').replace(/\D/g, '');
const num = (v, padrao) => {
  const n = Number(String(v ?? '').replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? n : padrao;
};

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Use POST.' });
  }

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const cep = digits(body.cep);
  if (cep.length !== 8) return res.status(400).json({ error: 'CEP inválido.' });

  const itens = Array.isArray(body.itens) ? body.itens : [];
  if (itens.length === 0 || itens.length > 30) {
    return res.status(400).json({ error: 'Carrinho vazio ou grande demais.' });
  }

  let unidades = 0;
  for (const it of itens) {
    const q = Number(it?.quantidade);
    if (!Number.isInteger(q) || q < 1 || q > 20) {
      return res.status(400).json({ error: 'Item inválido.' });
    }
    unidades += q;
  }

  // MODO DE TESTE (sem SuperFrete): preços FIXOS de mentirinha.
  // Só funciona se FRETE_MODO=teste E o pagamento também for de mentirinha (PAYMENT_PROVIDER=mock).
  // Em produção (pagamento real) isto NUNCA liga, mesmo que a variável fique esquecida.
  const modoTeste =
    process.env.FRETE_MODO === 'teste' &&
    String(process.env.PAYMENT_PROVIDER || '').toLowerCase() === 'mock';

  if (modoTeste) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({
      options: [
        { id: '1', label: 'PAC (teste)', company: 'Correios', days: 6, price: 18.9 },
        { id: '2', label: 'SEDEX (teste)', company: 'Correios', days: 2, price: 32.5 }
      ]
    });
  }

  // FRETE FIXO (sem SuperFrete): um valor único, definido por você na Vercel.
  // Serve para testar o pagamento real. Precisa de FRETE_MODO=fixo E FRETE_FIXO_VALOR (ex.: 1 ou 12,90).
  // ATENÇÃO: com isto ligado, TODO cliente paga esse valor de frete. Para usar a SuperFrete,
  // apague FRETE_MODO e FRETE_FIXO_VALOR na Vercel.
  if (process.env.FRETE_MODO === 'fixo') {
    const valor = Number(String(process.env.FRETE_FIXO_VALOR ?? '').replace(',', '.'));
    if (process.env.FRETE_FIXO_VALOR && Number.isFinite(valor) && valor >= 0 && valor <= 500) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).json({
        options: [{
          id: 'fixo',
          label: String(process.env.FRETE_FIXO_NOME || 'Frete fixo').slice(0, 60),
          company: '',
          days: null,
          price: Math.round(valor * 100) / 100
        }]
      });
    }
  }

  const token = process.env.SUPERFRETE_TOKEN;
  const origem = digits(process.env.FRETE_CEP_ORIGEM);
  if (!token || origem.length !== 8) {
    console.error('Frete: configure SUPERFRETE_TOKEN e FRETE_CEP_ORIGEM (8 números) na Vercel.');
    return res.status(503).json({ error: 'Frete ainda não está configurado.' });
  }

  // Medidas de CADA peça (a SuperFrete calcula a caixa para todas). Ajuste na Vercel se precisar.
  const peca = {
    quantity: unidades,
    weight: num(process.env.FRETE_PESO_KG, 0.4),
    height: num(process.env.FRETE_ALTURA_CM, 5),
    width: num(process.env.FRETE_LARGURA_CM, 20),
    length: num(process.env.FRETE_COMPRIMENTO_CM, 25)
  };

  const base = (process.env.SUPERFRETE_BASE_URL || 'https://api.superfrete.com').replace(/\/$/, '');
  const contato = process.env.SUPERFRETE_CONTATO || 'loja@srtachic.com.br';

  try {
    const r = await fetch(`${base}/api/v0/calculator`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'User-Agent': `SrtaChic (${contato})`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from: { postal_code: origem },
        to: { postal_code: cep },
        services: process.env.SUPERFRETE_SERVICOS || '1,2,17',
        options: { own_hand: false, receipt: false, insurance_value: 0, use_insurance_value: false },
        products: [peca]
      })
    });

    const text = await r.text();
    let data = null;
    try { data = JSON.parse(text); } catch { /* resposta não era JSON */ }

    // Nenhum serviço atende esse CEP/encomenda: não é falha, é "sem opções"
    if (r.status === 400 && data?.errors && Object.keys(data.errors).some(k => k.includes('no_result'))) {
      return res.status(200).json({ options: [] });
    }

    if (!r.ok || !Array.isArray(data)) {
      console.error('SuperFrete respondeu', r.status, text.slice(0, 400));
      return res.status(502).json({ error: 'Não foi possível calcular o frete agora.' });
    }

    const options = data
      .filter(o => o && !o.error && o.has_error !== true && Number.isFinite(Number(o.price)))
      .map(o => ({
        id: String(o.id),
        label: String(o.name),
        company: o.company?.name ? String(o.company.name) : '',
        days: o.delivery_range?.max ?? o.delivery_time ?? null,
        price: Number(o.price)
      }))
      .sort((a, b) => a.price - b.price);

    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ options });
  } catch (err) {
    console.error('frete:', err.message);
    return res.status(502).json({ error: 'Não foi possível calcular o frete agora.' });
  }
};
