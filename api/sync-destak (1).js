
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
      error: 'Variáveis do Vercel não configuradas.'
    });
  }

  if (req.headers['x-sync-secret'] !== syncSecret) {
    return res.status(401).json({ error: 'Não autorizado.' });
  }

  try {
    // 1. Obter token do Grupo Destak
    const tokenResponse = await fetch(
      'https://api.grupodestak.com/TKN'
    );

    const tokenText = await tokenResponse.text();

    if (!tokenResponse.ok) {
      throw new Error('Falha ao obter token: ' + tokenText.slice(0, 300));
    }

    let token;
    try {
      token = JSON.parse(tokenText);
    } catch {
      token = tokenText;
    }

    if (typeof token !== 'string' || !token.trim()) {
      throw new Error('Token inválido retornado pela API.');
    }

    // 2. Consultar produtos do fornecedor
    const productsResponse = await fetch(
      'https://api.grupodestak.com/List-Produtos',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token.trim()}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          descricao: '',
          codigo: ''
        })
      }
    );

    const productsText = await productsResponse.text();

    if (!productsResponse.ok) {
      throw new Error(
        'Erro ao consultar produtos: ' + productsText.slice(0, 500)
      );
    }

    let sourceProducts;
    try {
      sourceProducts = JSON.parse(productsText);
    } catch {
      throw new Error('A API não retornou JSON válido.');
    }

    if (!Array.isArray(sourceProducts)) {
      throw new Error('A API não retornou uma lista de produtos.');
    }

    // 3. Preparar produtos usando somente colunas existentes
    const rows = sourceProducts
      .filter(p => p && p.codigo != null)
      .map(p => ({
        name: String(
          p.descricao || `Produto ${p.produto ?? p.codigo}`
        ).trim(),
        description: p.referencia
          ? `Referência: ${p.referencia}`
          : null,
        category: 'Grupo Destak',
        color: p.cor == null ? null : String(p.cor),
        price: Number(p.preco1) || 0,
        stock: Math.max(0, Math.floor(Number(p.saldo) || 0)),
        supplier_code: String(p.codigo),
        active: (Number(p.saldo) || 0) > 0,
        updated_at: new Date().toISOString()
      }));

    if (rows.length === 0) {
      return res.status(200).json({
        success: true,
        received: sourceProducts.length,
        importedOrUpdated: 0,
        message: 'Nenhum produto com código foi retornado.'
      });
    }

    // 4. Inserir novos produtos e atualizar os existentes
    const dbUrl = supabaseUrl.replace(/\/$/, '');
    let processed = 0;

    for (let i = 0; i < rows.length; i += 100) {
      const batch = rows.slice(i, i + 100);

      const dbResponse = await fetch(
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

      const dbText = await dbResponse.text();

      if (!dbResponse.ok) {
        throw new Error(
          `Erro no lote ${Math.floor(i / 100) + 1}: ${dbText}`
        );
      }

      processed += batch.length;
    }

    return res.status(200).json({
      success: true,
      receivedFromSupplier: sourceProducts.length,
      importedOrUpdated: processed,
      message: 'Sincronização concluída.'
    });

  } catch (error) {
    return res.status(500).json({
      success: false,
      error: error.message
    });
  }
};
