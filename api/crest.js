// Logo de un equipo guardado aparte (ver _lib.js). La clave sale del contenido de la imagen, así que nunca cambia:
// la red de Vercel y el teléfono lo guardan por un año y casi nunca se consulta la base de datos.
const { configured, redis, CRESTS } = require('./_lib');

module.exports = async function handler(req, res) {
  if (!configured()) return res.status(501).end();
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return res.status(405).end(); }
  const h = String((req.query && req.query.h) || '');
  if (!/^[a-f0-9]{24}$/.test(h)) return res.status(400).end();
  try {
    const img = await redis(['HGET', CRESTS, h]);
    const m = img && img.match(/^data:(image\/(?:png|jpeg|webp));base64,(.+)$/i);
    if (!m) { res.setHeader('Cache-Control', 'public, max-age=60'); return res.status(404).end(); }
    res.setHeader('Content-Type', m[1]);
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    return res.status(200).send(Buffer.from(m[2], 'base64'));
  } catch (e) {
    return res.status(500).end();
  }
};
