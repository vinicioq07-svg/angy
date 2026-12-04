// Cuentas de acceso (correo y contraseña) administradas desde la app.
// Solo el administrador. Usa la clave secreta de Supabase, que vive únicamente en Vercel.
// POST { accion: 'crear' | 'restablecer' | 'eliminar', email, clave? }
const s = require('./_lib/servicio');

// Contraseña segura: al menos 8 caracteres, con letras y números
function claveSegura(clave) {
  const c = String(clave || '');
  return c.length >= 8 && /[A-Za-zÁÉÍÓÚáéíóúÑñ]/.test(c) && /\d/.test(c);
}

async function buscarCuenta(db, email) {
  for (let pagina = 1; pagina <= 20; pagina++) {
    const { data, error } = await db.auth.admin.listUsers({ page: pagina, perPage: 200 });
    if (error) throw error;
    const lista = (data && data.users) || [];
    const u = lista.find(x => String(x.email || '').toLowerCase() === email);
    if (u) return u;
    if (lista.length < 200) return null;
  }
  return null;
}

async function registrarBitacora(db, admin, accion, email) {
  try {
    await db.from('bitacora').insert([{
      usuario_email: admin.email, usuario_rol: admin.rol, tabla: 'cuentas_acceso',
      accion, referencia: email, despues: { email }
    }]);
  } catch (e) { console.error('bitácora', e); }
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Usa POST' });
  const faltan = s.faltanVariables().filter(v => v.startsWith('SUPABASE'));
  if (faltan.length) return res.status(503).json({ error: 'Faltan variables de entorno en Vercel: ' + faltan.join(', ') });
  try {
    const db = s.clienteAdmin();
    const admin = await s.usuarioDeLaPeticion(db, req);
    if (!admin) return res.status(401).json({ error: 'Sesión no válida. Vuelve a iniciar sesión.' });
    if (admin.rol !== 'admin') return res.status(403).json({ error: 'Solo el administrador gestiona las cuentas de acceso.' });

    const cuerpo = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const accion = String(cuerpo.accion || '');
    const email = String(cuerpo.email || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: 'Correo no válido.' });

    if (accion === 'crear' || accion === 'restablecer') {
      if (!claveSegura(cuerpo.clave)) {
        return res.status(400).json({ error: 'La contraseña debe tener al menos 8 caracteres, con letras y números.' });
      }
      const existente = await buscarCuenta(db, email);
      if (accion === 'crear' && !existente) {
        const { error } = await db.auth.admin.createUser({
          email, password: cuerpo.clave, email_confirm: true,
          user_metadata: { debe_cambiar_clave: true }
        });
        if (error) throw error;
        await registrarBitacora(db, admin, 'CREAR_ACCESO', email);
        return res.status(200).json({ ok: true, creado: true });
      }
      if (!existente) return res.status(404).json({ error: 'Ese correo todavía no tiene cuenta de acceso.' });
      // Ya existía: se le pone la contraseña temporal nueva
      const { error } = await db.auth.admin.updateUserById(existente.id, {
        password: cuerpo.clave,
        user_metadata: { ...(existente.user_metadata || {}), debe_cambiar_clave: true }
      });
      if (error) throw error;
      await registrarBitacora(db, admin, 'RESTABLECER_CLAVE', email);
      return res.status(200).json({ ok: true, creado: false });
    }

    if (accion === 'eliminar') {
      if (email === admin.email) return res.status(400).json({ error: 'No puedes eliminar tu propia cuenta.' });
      const existente = await buscarCuenta(db, email);
      if (existente) {
        const { error } = await db.auth.admin.deleteUser(existente.id);
        if (error) throw error;
        await registrarBitacora(db, admin, 'ELIMINAR_ACCESO', email);
      }
      return res.status(200).json({ ok: true, eliminado: !!existente });
    }

    return res.status(400).json({ error: 'Acción no válida.' });
  } catch (e) {
    console.error('gestionar-acceso', e);
    return res.status(500).json({ error: e.message || String(e) });
  }
};
