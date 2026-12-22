// Acceso de organizadores: crear la primera cuenta, ingresar y administrar organizadores.
const { configured, redis, hashPass, checkPass, signToken, verify, readBody, USERS, ROLES, ROLE_NAMES, roleOf, SCOPE, scopeOf, SCOPED_MSG, readAll } = require('./_lib');

const cleanUser = (u) => String(u || '').trim().toLowerCase();
const validUser = (u) => /^[a-z0-9._-]{3,30}$/.test(u);
const validPass = (p) => typeof p === 'string' && p.length >= 6 && p.length <= 100;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Crea el primer usuario solo si aún no existe ninguno (atómico).
const SETUP = `
if redis.call('HLEN', KEYS[1]) > 0 then return 0 end
redis.call('HSET', KEYS[1], ARGV[1], ARGV[2])
return 1`;

/* Usuario root: siempre existe (organizador) para crear los primeros usuarios. Ya no hay pantalla de "crear organizador".
   Aquí solo se guarda el hash de su contraseña inicial (nunca la contraseña). Se puede cambiar con la variable ROOT_PASS_HASH
   o desde la app con "Cambiar contraseña" (el cambio se respeta: solo se crea si no existe). Nadie puede eliminarlo ni quitarle el rol. */
const ROOT = 'root';
const ROOT_HASH = process.env.ROOT_PASS_HASH || 'ab3d09a2b2a7e55f18ff72f5f482a8a8:98e2566c298eba974b9a5029a9fd18527485f2f0f4c8d24403dadc1cc41483383a745afd20ce904aaa388235bf33c34f3914d97d2b1762ba6b6d9b115530e8c2';
let rootReady = false;
async function ensureRoot() {
  if (rootReady) return;
  await redis(['HSETNX', USERS, ROOT, ROOT_HASH]);
  await redis(['HDEL', ROLES, ROOT]); // root siempre es organizador
  await redis(['HDEL', SCOPE, ROOT]); // …y general (todos los torneos)
  rootReady = true;
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!configured()) return res.status(501).json({ error: 'Base de datos no configurada' });

  try {
    await ensureRoot();
    if (req.method === 'GET') return res.status(200).json({ setup: false });
    if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });

    const b = readBody(req);
    const action = b.action;
    const user = cleanUser(b.user);

    if (action === 'setup' || action === 'login') {
      if (action === 'setup') {
        if (!validUser(user)) return res.status(400).json({ error: 'Usuario: 3 a 30 letras o números, sin espacios' });
        if (!validPass(b.pass)) return res.status(400).json({ error: 'La contraseña debe tener al menos 6 caracteres' });
        const ok = Number(await redis(['EVAL', SETUP, '1', USERS, user, hashPass(b.pass)]));
        if (!ok) return res.status(409).json({ error: 'Ya existe un organizador. Use Ingresar.' });
      } else {
        const stored = user ? await redis(['HGET', USERS, user]) : null;
        if (!stored || !checkPass(b.pass || '', stored)) {
          await sleep(700);
          return res.status(401).json({ error: 'Usuario o contraseña incorrectos' });
        }
      }
      const role = await roleOf(user);
      return res.status(200).json({ user, role, tor: role === 'admin' ? await scopeOf(user) : '', token: await signToken(user) });
    }

    // Acciones que requieren sesión
    const me = await verify(req);
    if (!me) return res.status(401).json({ error: 'Sesión no válida' });
    const myRole = await roleOf(me);
    const myTor = myRole === 'admin' ? await scopeOf(me) : '';

    // Cualquier usuario: saber su rol (y su torneo, si es organizador de uno solo) y cambiar su propia contraseña
    if (action === 'me') return res.status(200).json({ user: me, role: myRole, tor: myTor });
    if (action === 'password') {
      if (!validPass(b.pass)) return res.status(400).json({ error: 'La contraseña debe tener al menos 6 caracteres' });
      await redis(['HSET', USERS, me, hashPass(b.pass)]);
      return res.status(200).json({ ok: true });
    }

    // El resto: solo organizadores (un árbitro no administra usuarios ni reinicia datos)
    if (myRole !== 'admin') return res.status(403).json({ error: 'Su usuario es de árbitro: no tiene permiso para esta acción' });
    const list = async () => {
      const users = (await redis(['HKEYS', USERS])).sort();
      const pairs = async (k) => { const flat = (await redis(['HGETALL', k])) || []; const o = {}; for (let i = 0; i < flat.length; i += 2) if (users.includes(flat[i])) o[flat[i]] = flat[i + 1]; return o; };
      const [roles, scopes] = await Promise.all([pairs(ROLES), pairs(SCOPE)]);
      for (const u of Object.keys(scopes)) if (roles[u]) delete scopes[u]; // un árbitro no tiene torneo
      // Organizador de un torneo: solo ve a los árbitros (para asignarlos a sus partidos) y a sí mismo
      if (myTor) { const vis = users.filter((u) => u === me || roles[u] === 'arbitro'); return { me, users: vis, roles: Object.fromEntries(vis.filter((u) => roles[u]).map((u) => [u, roles[u]])), scopes: { [me]: myTor } }; }
      return { me, users, roles, scopes };
    };
    const validRole = (r) => ROLE_NAMES.includes(r);

    if (action === 'list') return res.status(200).json(await list());

    // Usuarios, roles y reinicio: solo organizadores generales
    if (myTor) return res.status(403).json({ error: SCOPED_MSG });
    /** Torneo de un organizador: '' = todos; si no, debe existir. Devuelve null si no es válido. */
    const scopeArg = async (role, tor) => {
      if (role !== 'admin' || !tor) return '';
      const { data } = await readAll();
      return data && data.torneos && data.torneos[tor] ? String(tor) : null;
    };
    const setScope = async (u, tor) => (tor ? redis(['HSET', SCOPE, u, tor]) : redis(['HDEL', SCOPE, u]));

    if (action === 'add') {
      if (!validUser(user)) return res.status(400).json({ error: 'Usuario: 3 a 30 letras o números, sin espacios' });
      if (!validPass(b.pass)) return res.status(400).json({ error: 'La contraseña debe tener al menos 6 caracteres' });
      const role = b.role || 'admin';
      if (!validRole(role)) return res.status(400).json({ error: 'Rol no válido' });
      const tor = await scopeArg(role, b.tor);
      if (tor == null) return res.status(400).json({ error: 'Ese torneo no existe' });
      const ok = Number(await redis(['HSETNX', USERS, user, hashPass(b.pass)]));
      if (!ok) return res.status(409).json({ error: 'Ese usuario ya existe' });
      if (role === 'admin') await redis(['HDEL', ROLES, user]); else await redis(['HSET', ROLES, user, role]);
      await setScope(user, tor);
      return res.status(200).json(await list());
    }

    if (action === 'setRole') {
      if (user === me) return res.status(400).json({ error: 'No puede cambiar su propio rol' });
      if (user === ROOT) return res.status(400).json({ error: 'El usuario root siempre es organizador' });
      if (!validRole(b.role)) return res.status(400).json({ error: 'Rol no válido' });
      if (Number(await redis(['HEXISTS', USERS, user])) !== 1) return res.status(404).json({ error: 'Ese usuario no existe' });
      const tor = await scopeArg(b.role, b.tor);
      if (tor == null) return res.status(400).json({ error: 'Ese torneo no existe' });
      if (b.role === 'admin') await redis(['HDEL', ROLES, user]); else await redis(['HSET', ROLES, user, b.role]);
      await setScope(user, tor);
      return res.status(200).json(await list());
    }

    if (action === 'remove') {
      if (user === me) return res.status(400).json({ error: 'No puede eliminar su propio usuario' });
      if (user === ROOT) return res.status(400).json({ error: 'El usuario root no se puede eliminar' });
      await redis(['HDEL', USERS, user]);
      await redis(['HDEL', ROLES, user]);
      await redis(['HDEL', SCOPE, user]);
      return res.status(200).json(await list());
    }

    // Reiniciar toda la base de datos: deja un torneo vacío, borra el historial, las inscripciones en línea y deja solo al usuario que lo hace.
    // Exige la contraseña del usuario además de la sesión.
    if (action === 'resetAll') {
      const stored = await redis(['HGET', USERS, me]);
      if (!stored || !checkPass(b.pass || '', stored)) { await sleep(700); return res.status(403).json({ error: 'Contraseña incorrecta' }); }
      const data = b.data;
      const tors = data && data.torneos && typeof data.torneos === 'object' ? Object.values(data.torneos) : [];
      const okData = tors.length === 1 && tors.every((t) => t && t.cats && Object.values(t.cats).every((c) => c && Array.isArray(c.teams) && c.teams.length === 0 && Array.isArray(c.matches) && c.matches.length === 0));
      if (!okData) return res.status(400).json({ error: 'Datos de reinicio no válidos' });
      const others = (await redis(['HKEYS', USERS])).filter((u) => u !== me && u !== ROOT); // root se conserva
      for (const u of others) await redis(['HDEL', USERS, u]);
      await redis(['DEL', 'torneo:hist', 'torneo:insc', 'torneo:bajas', 'torneo:invit', 'torneo:crests', ROLES, SCOPE]);
      const rev = Number((await redis(['GET', 'torneo:rev'])) || 0) + 1;
      await redis(['SET', 'torneo:data', JSON.stringify(data)]);
      await redis(['SET', 'torneo:meta', JSON.stringify({ at: Date.now(), by: me, reset: true })]);
      await redis(['SET', 'torneo:rev', String(rev)]);
      return res.status(200).json({ ok: true, rev, removedUsers: others });
    }

    return res.status(400).json({ error: 'Acción no válida' });
  } catch (e) {
    return res.status(500).json({ error: String((e && e.message) || e) });
  }
};
