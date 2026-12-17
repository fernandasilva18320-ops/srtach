// GET /api/diagnostico-pagarme?token=A_SENHA_DO_WEBHOOK
// PÁGINA TEMPORÁRIA: mostra se a chave da Stone guardada na Vercel está sendo aceita.
// Não mostra a chave. APAGUE ESTE ARQUIVO quando terminar o teste.

const { safeEqual } = require('../lib/shared');

async function tentar(base, secret) {
  try {
    const r = await fetch(`${base}/orders?page=1&size=1`, {
      headers: {
        Authorization: 'Basic ' + Buffer.from(`${secret}:`).toString('base64'),
        'User-Agent': 'pagarme-skill-generated/1.0'
      }
    });
    return { status: r.status, aceita: r.ok };
  } catch (e) {
    return { status: 'sem conexão', aceita: false };
  }
}

module.exports = async function handler(req, res) {
  const senha = process.env.PAGARME_WEBHOOK_TOKEN;
  if (!senha || !safeEqual(req.query?.token, senha)) {
    return res.status(404).json({ error: 'Não encontrado.' });
  }

  const bruta = process.env.PAGARME_SECRET_KEY || '';
  const limpa = bruta.trim();

  const resultado = {
    chave_na_vercel: {
      existe: bruta.length > 0,
      tamanho: bruta.length,
      comeca_com: bruta.slice(0, 3),
      tem_espaco_ou_quebra_de_linha_nas_pontas: bruta !== limpa,
      tem_aspas: /["']/.test(bruta),
      tem_espaco_no_meio: /\s/.test(limpa)
    },
    endereco_configurado: process.env.PAGARME_BASE_URL || '(padrão: https://api.pagar.me/core/v5)'
  };

  if (!limpa) {
    resultado.conclusao = 'A chave não chegou ao site. Confira PAGARME_SECRET_KEY na Vercel e faça Reimplantar.';
    return res.status(200).json(resultado);
  }

  resultado.teste_producao = await tentar('https://api.pagar.me/core/v5', limpa);
  resultado.teste_sandbox  = await tentar('https://sdx-api.pagar.me/core/v5', limpa);

  if (resultado.teste_producao.aceita) {
    resultado.conclusao = 'A chave FUNCIONA em PRODUÇÃO. Use PAGARME_BASE_URL = https://api.pagar.me/core/v5';
  } else if (resultado.teste_sandbox.aceita) {
    resultado.conclusao = 'A chave FUNCIONA só no TESTE. Use PAGARME_BASE_URL = https://sdx-api.pagar.me/core/v5';
  } else if (resultado.chave_na_vercel.tem_espaco_ou_quebra_de_linha_nas_pontas || resultado.chave_na_vercel.tem_aspas) {
    resultado.conclusao = 'A chave tem espaço ou aspas sobrando. Cole de novo, limpinha, na Vercel.';
  } else {
    resultado.conclusao = 'A Stone NÃO reconhece esta chave nos dois ambientes. Peça à cliente para conferir/gerar uma chave nova (Secret Key do Pagar.me v5).';
  }

  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).json(resultado);
};
