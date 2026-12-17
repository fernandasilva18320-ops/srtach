// Vercel Function: importa produtos do Grupo Destak para o Supabase.
// Segredos ficam nas Environment Variables do Vercel.

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Use POST.' });
  }

  const syncSecret = process.env.DESTAK_SYNC_SECRET;
  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!syncSecret || !supabaseUrl || !serviceKey) {
    return res.status(500).json({
      error: 'Configure DESTAK_SYNC_SECRET, SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY no Vercel.'
    });
  }

  if (req.headers['x-sync-secret'] !== syncSecret) {
    return res.status(401).json({ error: 'Não autorizado.' });
  }

  try {
    // 1. Obtém token do Grupo Destak.
    const tokenResponse = await fetch('https://api.grupodestak.com/TKN');
    const tokenText = await tokenResponse.text();

    if (!tokenResponse.ok) {
      return res.status(502).json({
        error: 'Não foi possível obter o token do Grupo Destak.',
        status: tokenResponse.status
      });
    }

    let token;
    try {
      token = JSON.parse(tokenText);
    } catch {
      token = tokenText;
    }

    if (typeof token === 'string') {
      token = token.trim();
    }

    if (!token || typeof token !== 'string') {
      return res.status(502).json({
        error: 'A resposta de /TKN não continha um token válido.'
      });
    }

    // 2. Busca produtos no fornecedor.
    const productsResponse = await fetch(
      'https://api.grupodestak.com/List-Produtos',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ descricao: '', codigo: '' })
      }
    );

    const productsText = await productsResponse.text();

    if (!productsResponse.ok) {
      return res.status(502).json({
        error: 'Não foi possível consultar os produtos do Grupo Destak.',
        status: productsResponse.status,
        detail: productsText.slice(0, 500)
      });
    }

    let sourceProducts;

    try {
      sourceProducts = JSON.parse(productsText);
    } catch {
      return res.status(502).json({
        error: 'A resposta de produtos não era um JSON válido.'
      });
    }

    if (!Array.isArray(sourceProducts)) {
      return res.status(502).json({
        error: 'A API não retornou uma lista de produtos.'
      });
    }

    // TEMPORÁRIO: mostra 3 itens da API e para aqui, sem gravar nada.
    // Depois de copiar o resultado, APAGUE esta linha.
    return res.status(200).json(sourceProducts.slice(0, 3));

    // 3. Organiza os produtos usando o código do fornecedor.
    // Remove códigos repetidos na própria resposta da API.
    const productsByCode = new Map();

    for (const p of sourceProducts) {
      if (!p || p.codigo === undefined || p.codigo === null) {
        continue;
      }

      const supplierCode = String(p.codigo).trim();

      if (!supplierCode) continue;

      const stock = Math.max(0, Math.floor(Number(p.saldo) || 0));

      productsByCode.set(supplierCode, {
        name: String(
          p.descricao || `Produto ${p.produto ?? p.codigo}`
        ).trim(),

        description: p.referencia
          ? `Referência: ${p.referencia}`
          : null,

        category: 'Grupo Destak',
        color: p.cor == null ? null : String(p.cor),
        price: Number(p.preco1) || 0,
        stock: stock,
        supplier_code: supplierCode,
        active: stock > 0,
        updated_at: new Date().toISOString()
      });
    }

    const rows = Array.from(productsByCode.values());

    if (rows.length === 0) {
      return res.status(200).json({
        success: true,
        received: sourceProducts.length,
        importedOrUpdated: 0,
        message: 'Nenhum produto com código válido foi encontrado.'
      });
    }

    // 4. Envia ao Supabase em lotes de 100.
    // Não envia size nem image_url, pois size não existe na tabela
    // e image_url deve ser preservado nos produtos já cadastrados.
    const dbUrl = supabaseUrl.replace(/\/$/, '');
    const batchSize = 100;
    let processed = 0;

    for (let i = 0; i < rows.length; i += batchSize) {
      const batch = rows.slice(i, i + batchSize);

      const upsertResponse = await fetch(
        `${dbUrl}/rest/v1/products?on_conflict=supplier_code`,
        {
          method: 'POST',
          headers: {
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`,
            'Content-Type': 'application/json',
            Prefer: 'resolution=merge-duplicates,return=minimal'
          },
          body: JSON.stringify(batch)
        }
      );

      const upsertText = await upsertResponse.text();

      if (!upsertResponse.ok) {
        return res.status(502).json({
          error: 'O Supabase não aceitou um dos lotes.',
          status: upsertResponse.status,
          processedBeforeError: processed,
          detail: upsertText.slice(0, 800)
        });
      }

      processed += batch.length;
    }

    return res.status(200).json({
      success: true,
      received: sourceProducts.length,
      importedOrUpdated: processed,
      message: 'Sincronização concluída. Imagens existentes foram preservadas.'
    });

  } catch (error) {
    return res.status(500).json({
      error: 'Falha inesperada na integração.',
      detail: String(error.message || error)
    });
  }
};
