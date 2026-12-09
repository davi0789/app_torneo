// Alcance de la app: cuántas personas la han visitado (por día, últimos 7/30 días y desde el inicio).
// POST (público, sin sesión): el teléfono avisa UNA vez al abrir la app, con un número al azar que guarda en el
//   teléfono (no se guarda nada personal: ni nombre, ni IP). No hay avisos repetidos ni conteo "en vivo".
// GET (solo organizadores): resumen para Ajustes; solo se consulta cuando el organizador toca "Ver / actualizar".
// Una sola consulta a la base de datos por llamada (script).
const { configured, redis, requireAdmin, readBody } = require('./_lib');

const UV = 'torneo:v:uv';           // personas distintas desde el inicio (conteo aproximado, ocupa ~12 KB máximo)
const UV_APP = 'torneo:v:app';      // personas distintas que la usan instalada (pantalla de inicio)
const TTL = String(400 * 86400);    // los datos por día se guardan ~13 meses
const READ_DAYS = 30, SHOW_DAYS = 14;

const day = (t) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/El_Salvador' }).format(new Date(t)); // AAAA-MM-DD
const kUv = (d) => 'torneo:v:uv:' + d, kVisits = (d) => 'torneo:v:n:' + d;

const PING = `
redis.call('PFADD', KEYS[1], ARGV[1])
redis.call('PFADD', KEYS[2], ARGV[1])
redis.call('EXPIRE', KEYS[2], ARGV[3])
redis.call('INCR', KEYS[3])
redis.call('EXPIRE', KEYS[3], ARGV[3])
if ARGV[2] == '1' then redis.call('PFADD', KEYS[4], ARGV[1]) end
return 1`;

// KEYS: uv, app, luego por cada día (del más nuevo al más viejo): personas, aperturas
const READ = `
local n = tonumber(ARGV[1])
local out = { redis.call('PFCOUNT', KEYS[1]), redis.call('PFCOUNT', KEYS[2]) }
local uv7, uv30 = {}, {}
for i = 0, n - 1 do
  local b = 3 + i * 2
  out[#out + 1] = redis.call('PFCOUNT', KEYS[b])
  out[#out + 1] = tonumber(redis.call('GET', KEYS[b + 1]) or '0')
  if i < 7 then uv7[#uv7 + 1] = KEYS[b] end
  uv30[#uv30 + 1] = KEYS[b]
end
out[#out + 1] = redis.call('PFCOUNT', unpack(uv7))
out[#out + 1] = redis.call('PFCOUNT', unpack(uv30))
return out`;

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!configured()) return res.status(501).json({ error: 'Base de datos no configurada' });
  try {
    const now = Date.now();
    if (req.method === 'POST') {
      const b = readBody(req);
      const id = String(b.id || '');
      if (!/^[a-z0-9]{8,32}$/.test(id)) return res.status(400).json({ error: 'id no válido' });
      const d = day(now);
      await redis(['EVAL', PING, '4', UV, kUv(d), kVisits(d), UV_APP, id, b.app ? '1' : '0', TTL]);
      return res.status(200).json({ ok: true });
    }
    if (req.method === 'GET') {
      if (!(await requireAdmin(req, res))) return;
      const days = Array.from({ length: READ_DAYS }, (_, i) => day(now - i * 864e5));
      const keys = [UV, UV_APP];
      for (const d of days) keys.push(kUv(d), kVisits(d));
      const r = (await redis(['EVAL', READ, String(keys.length), ...keys, String(READ_DAYS)])).map(Number);
      const e = 2 + READ_DAYS * 2;
      return res.status(200).json({
        total: r[0], app: r[1], week: r[e], month: r[e + 1],
        days: days.slice(0, SHOW_DAYS).map((d, i) => ({ d, people: r[2 + i * 2], visits: r[3 + i * 2] })),
        at: now,
      });
    }
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Método no permitido' });
  } catch (e) {
    return res.status(500).json({ error: String((e && e.message) || e) });
  }
};
