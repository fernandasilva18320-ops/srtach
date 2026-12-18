// Importa produtos do Grupo Destak para o Supabase.
// Roda de dois jeitos: manual (POST + senha) ou sozinho todo dia (Vercel Cron).

module.exports = async function handler(req, res) {
  const syncSecret = process.env.DESTAK_SYNC_SECRET;
  const cronSecret = process.env.CRON_SECRET;
  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!syncSecret || !supabaseUrl || !serviceKey) {
    return res.status(500).json({
      error: 'Configure DESTAK_SYNC_SECRET, SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY no Vercel.'
    });
  }

  const manual = req.method === 'POST' && req.headers['x-sync-secret'] === syncSecret;
  const cron = req.method === 'GET' && cronSecret &&
               req.headers.authorization === `Bearer ${cronSecret}`;
  if (!manual && !cron) return res.status(401).json({ error: 'Não autorizado.' });

  try {
    // 1. Token do Grupo Destak
    const tokenResponse = await fetch('https://api.grupodestak.com/TKN');
    const tokenText = await tokenResponse.text();
    if (!tokenResponse.ok) {
      return res.status(502).json({ error: 'Não foi possível obter o token.', status: tokenResponse.status });
    }
    let token;
    try { token = JSON.parse(tokenText); } catch { token = tokenText; }
    if (typeof token === 'string') token = token.trim();
    if (!token || typeof token !== 'string') {
      return res.status(502).json({ error: 'Token inválido.' });
    }

    // 2. Lista de produtos
    const productsResponse = await fetch('https://api.grupodestak.com/List-Produtos', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ descricao: '', codigo: '' })
    });
    const productsText = await productsResponse.text();
    if (!productsResponse.ok) {
      return res.status(502).json({
        error: 'Não foi possível consultar os produtos.',
        status: productsResponse.status,
        detail: productsText.slice(0, 500)
      });
    }
    let sourceProducts;
    try { sourceProducts = JSON.parse(productsText); }
    catch { return res.status(502).json({ error: 'Resposta não era JSON válido.' }); }
    if (!Array.isArray(sourceProducts)) {
      return res.status(502).json({ error: 'A API não retornou uma lista.' });
    }

    // 3. Organiza (sem códigos repetidos)
    const pick = (...vals) => {
      for (const v of vals) if (v != null && String(v).trim() !== '') return String(v).trim();
      return null;
    };

    // Vendas já pagas no site que o Grupo Destak ainda não descontou do saldo deles.
    // O estoque do site = saldo do Destak - essas vendas (assim a sincronização
    // não "devolve" para a vitrine peças que já foram vendidas).
    const pendingByCode = new Map();
    {
      const dbUrl0 = supabaseUrl.replace(/\/$/, '');
      const pr = await fetch(
        `${dbUrl0}/rest/v1/products?select=supplier_code,sold_unsynced&sold_unsynced=gt.0&supplier_code=not.is.null`,
        { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` } }
      );
      if (pr.ok) {
        for (const r of await pr.json()) {
          pendingByCode.set(String(r.supplier_code), Number(r.sold_unsynced) || 0);
        }
      } else {
        const detail = (await pr.text()).slice(0, 300);
        return res.status(502).json({
          error: 'Não consegui ler as vendas pendentes. Rodou o SQL 02-estoque.sql?',
          detail
        });
      }
    }

    const productsByCode = new Map();
    for (const p of sourceProducts) {
      if (!p || p.codigo == null) continue;
      const supplierCode = String(p.codigo).trim();
      if (!supplierCode) continue;

      const supplierStock = Math.max(0, Math.floor(Number(p.saldo) || 0));
      const stock = Math.max(0, supplierStock - (pendingByCode.get(supplierCode) || 0));

      productsByCode.set(supplierCode, {
        name: String(p.descricao || `Produto ${p.produto ?? p.codigo}`).trim(),
        description: p.referencia ? `Referência: ${p.referencia}` : null,
        category: 'Grupo Destak',
        color: p.cor == null ? null : String(p.cor),
        price: Number(p.preco1) || 0,
        stock,
        supplier_code: supplierCode,
        model_code: pick(p.produto, p.referencia),
        size: pick(p.tamanho, p.tam, p.grade),
        raw: p,
        // "active" não é enviado: quem decide se aparece é o estoque (o site esconde
        // modelos zerados) e uma peça desativada à mão continua desativada.
        updated_at: new Date().toISOString()
      });
    }

    const rows = Array.from(productsByCode.values());
    if (rows.length === 0) {
      return res.status(200).json({ success: true, received: sourceProducts.length, importedOrUpdated: 0 });
    }

    // 4. Envia ao Supabase em lotes de 100 (image_url NÃO é enviado: as fotos ficam preservadas)
    const dbUrl = supabaseUrl.replace(/\/$/, '');
    let processed = 0;
    for (let i = 0; i < rows.length; i += 100) {
      const batch = rows.slice(i, i + 100);
      const up = await fetch(`${dbUrl}/rest/v1/products?on_conflict=supplier_code`, {
        method: 'POST',
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          'Content-Type': 'application/json',
          Prefer: 'resolution=merge-duplicates,return=minimal'
        },
        body: JSON.stringify(batch)
      });
      const upText = await up.text();
      if (!up.ok) {
        return res.status(502).json({
          error: 'O Supabase não aceitou um dos lotes.',
          status: up.status,
          processedBeforeError: processed,
          detail: upText.slice(0, 800)
        });
      }
      processed += batch.length;
    }

    // 5. A API do Destak só lista itens COM saldo. Quem sumiu da lista acabou lá:
    //    zera o estoque no site (senão a vitrine continuaria vendendo peça que não existe).
    const hdr = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` };
    const seen = new Set(rows.map(r => r.supplier_code));
    let zeroed = 0;
    const allRes = await fetch(
      `${dbUrl}/rest/v1/products?select=supplier_code&supplier_code=not.is.null&stock=gt.0&limit=10000`,
      { headers: hdr }
    );
    if (allRes.ok) {
      const missing = (await allRes.json())
        .map(r => String(r.supplier_code))
        .filter(code => !seen.has(code));
      for (let i = 0; i < missing.length; i += 50) {
        const chunk = missing.slice(i, i + 50);
        const list = chunk.map(c => `"${c.replace(/"/g, '')}"`).join(',');
        const z = await fetch(
          `${dbUrl}/rest/v1/products?supplier_code=in.(${encodeURIComponent(list)})`,
          {
            method: 'PATCH',
            headers: { ...hdr, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
            body: JSON.stringify({ stock: 0, updated_at: new Date().toISOString() })
          }
        );
        if (z.ok) zeroed += chunk.length;
      }
    }

    return res.status(200).json({
      success: true,
      received: sourceProducts.length,
      importedOrUpdated: processed,
      zeroedBecauseMissing: zeroed,
      message: 'Sincronização concluída. Imagens existentes foram preservadas.'
    });
  } catch (error) {
    return res.status(500).json({ error: 'Falha inesperada.', detail: String(error.message || error) });
  }
};
