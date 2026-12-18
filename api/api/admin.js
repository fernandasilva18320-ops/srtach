// Painel de fotos (admin.html): lista os produtos do Destak e sobe as fotos de cada cor.
// Protegido pela senha ADMIN_SECRET (variável da Vercel). Não use a mesma senha de outras coisas.
const { sb, readBody, safeEqual } = require('../lib/shared');

async function fetchAll(path) {
  const out = [];
  const size = 1000;
  for (let off = 0; off < 100000; off += size) {
    const sep = path.includes('?') ? '&' : '?';
    const r = await sb(`${path}${sep}limit=${size}&offset=${off}`);
    if (!r.ok) throw new Error(`Supabase ${r.status}: ${JSON.stringify(r.data).slice(0, 200)}`);
    out.push(...r.data);
    if (r.data.length < size) break;
  }
  return out;
}

const norm = v => String(v ?? '').trim();

async function listModels() {
  const products = await fetchAll(
    'products?select=id,name,model_code,color,size,stock&model_code=not.is.null&order=id'
  );
  const images = await fetchAll(
    'product_images?select=product_id,image_url,position&order=product_id,position,image_url'
  );

  const imgByProduct = new Map();
  for (const im of images) {
    const k = String(im.product_id);
    if (!imgByProduct.has(k)) imgByProduct.set(k, []);
    imgByProduct.get(k).push(im);
  }

  const groups = new Map();
  for (const p of products) {
    const key = `${norm(p.model_code)}|${norm(p.color).toUpperCase()}`;
    if (!groups.has(key)) {
      groups.set(key, {
        model_code: norm(p.model_code),
        color: norm(p.color),
        name: norm(p.name),
        stock_total: 0,
        sizes: [],
        photos: []
      });
    }
    const g = groups.get(key);
    const stock = Number(p.stock) || 0;
    g.stock_total += stock;
    g.sizes.push({ size: norm(p.size), stock });
    if (!g.photos.length) {
      const imgs = (imgByProduct.get(String(p.id)) || [])
        .sort((a, b) => (a.position || 0) - (b.position || 0))
        .map(i => norm(i.image_url))
        .filter(Boolean);
      if (imgs.length) g.photos = imgs;
    }
  }

  const items = [...groups.values()]
    .filter(g => g.stock_total > 0)
    .sort((a, b) =>
      a.model_code.localeCompare(b.model_code, 'pt-BR', { numeric: true }) ||
      a.color.localeCompare(b.color, 'pt-BR'));

  const base = process.env.SUPABASE_URL.replace(/\/$/, '');
  return { items, publicBase: `${base}/storage/v1/object/public/product-images/` };
}

async function savePhoto(b, res) {
  const model = norm(b.model_code);
  const color = norm(b.color);
  const pos = Math.max(1, Math.min(20, parseInt(b.position, 10) || 1));
  const data = String(b.data || '').replace(/^data:[^,]+,/, '');
  if (!model || !data) return res.status(400).json({ error: 'Dados incompletos.' });

  const buf = Buffer.from(data, 'base64');
  if (!buf.length) return res.status(400).json({ error: 'Imagem vazia.' });
  if (buf.length > 4_000_000) return res.status(413).json({ error: 'Imagem grande demais.' });

  const safe = s => s.replace(/[^\w.-]+/g, '-');
  const colorPart = color ? `_${safe(color.toUpperCase().replace(/\s+/g, '-'))}` : '';
  const path = `${safe(model)}${colorPart}${pos > 1 ? '_' + pos : ''}.jpg`;

  const colorFilter = color ? `color=eq.${encodeURIComponent(color)}` : 'color=is.null';
  const vr = await sb(
    `products?select=id&model_code=eq.${encodeURIComponent(model)}&${colorFilter}&limit=1000`
  );
  if (!vr.ok) throw new Error(`Supabase ${vr.status}`);
  const ids = vr.data.map(r => r.id);
  if (!ids.length) return res.status(404).json({ error: 'Produto não encontrado.' });

  const url = process.env.SUPABASE_URL.replace(/\/$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const up = await fetch(`${url}/storage/v1/object/product-images/${encodeURI(path)}`, {
    method: 'POST',
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'image/jpeg',
      'x-upsert': 'true'
    },
    body: buf
  });
  if (!up.ok) {
    const t = (await up.text()).slice(0, 300);
    throw new Error(`Storage ${up.status}: ${t}`);
  }

  const inList = `in.(${ids.join(',')})`;
  // 1ª foto: apaga as fotos antigas dessa cor. Demais: só troca a mesma posição.
  const del = pos === 1
    ? await sb(`product_images?product_id=${inList}`, { method: 'DELETE' })
    : await sb(`product_images?product_id=${inList}&image_url=eq.${encodeURIComponent(path)}`, { method: 'DELETE' });
  if (!del.ok) throw new Error(`Supabase DELETE ${del.status}`);

  const ins = await sb('product_images', {
    method: 'POST',
    prefer: 'return=minimal',
    body: ids.map(id => ({ product_id: id, image_url: path, position: pos }))
  });
  if (!ins.ok) throw new Error(`Supabase INSERT ${ins.status}: ${JSON.stringify(ins.data).slice(0, 200)}`);

  // Peça "nova" no site: sobe para o topo da vitrine (a loja mostra as mais recentes primeiro).
  if (pos === 1) {
    await sb(`products?model_code=eq.${encodeURIComponent(model)}`, {
      method: 'PATCH',
      prefer: 'return=minimal',
      body: { created_at: new Date().toISOString() }
    });
  }

  return res.status(200).json({ ok: true, path, variants: ids.length });
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Use POST.' });
  }

  const secret = process.env.ADMIN_SECRET;
  if (!secret) return res.status(500).json({ error: 'Configure ADMIN_SECRET na Vercel.' });
  if (!safeEqual(req.headers['x-admin-secret'], secret)) {
    return res.status(401).json({ error: 'Senha incorreta.' });
  }

  const body = readBody(req);
  try {
    if (body.action === 'list') return res.status(200).json(await listModels());
    if (body.action === 'photo') return await savePhoto(body, res);
    return res.status(400).json({ error: 'Ação inválida.' });
  } catch (err) {
    console.error('admin:', err);
    return res.status(500).json({ error: String(err.message || err) });
  }
};
