// Notificación de prueba al usuario que acaba de activar los avisos.
// GET  /api/probar-aviso  → diagnóstico de la configuración (no muestra ninguna clave)
// POST /api/probar-aviso  → envía un aviso de prueba a los celulares del usuario
const s = require('./_lib/servicio');

// Debe ser la misma clave pública que usa app.js (VAPID_PUBLIC_KEY)
const CLAVE_PUBLICA_APP = 'BM1KXRiKbw-51OeVRKi9imt9YuGLQgP-zc2tGR5YmqvO8CxpvNmAskHzU-rhXK6Q4ikW516JXd9hpAQghSbidks';

const limpio = v => String(v || '').trim();

async function diagnostico() {
  const r = { variables: {}, supabase: '', claves_vapid: '', clave_publica_igual_a_la_app: false, suscripciones_guardadas: null };
  for (const k of ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT', 'CRON_SECRET']) {
    const v = process.env[k];
    r.variables[k] = !v ? 'FALTA' : (v !== v.trim() ? 'tiene espacios al inicio o al final' : 'ok');
  }
  r.clave_publica_igual_a_la_app = limpio(process.env.VAPID_PUBLIC_KEY) === CLAVE_PUBLICA_APP;
  const sujeto = limpio(process.env.VAPID_SUBJECT);
  if (sujeto && !/^(mailto:|https:)/i.test(sujeto)) r.variables.VAPID_SUBJECT = 'le falta "mailto:" al inicio (se corrige automáticamente)';
  try { s.configurarPush(); r.claves_vapid = 'ok'; }
  catch (e) { r.claves_vapid = 'ERROR: ' + e.message; }
  try {
    const db = s.clienteAdmin();
    const u = await db.from('usuarios').select('id', { count: 'exact', head: true });
    if (u.error) throw u.error;
    r.supabase = 'ok (' + u.count + ' usuarios)';
    const p = await db.from('push_suscripciones').select('id', { count: 'exact', head: true });
    r.suscripciones_guardadas = p.error ? 'ERROR: ' + p.error.message : p.count;
  } catch (e) { r.supabase = 'ERROR: ' + (e.message || String(e)); }
  return r;
}

module.exports = async (req, res) => {
  if (req.method === 'GET') {
    try { return res.status(200).json(await diagnostico()); }
    catch (e) { return res.status(500).json({ error: e.message || String(e) }); }
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Usa POST' });
  const faltan = s.faltanVariables();
  if (faltan.length) return res.status(503).json({ error: 'Faltan variables de entorno en Vercel: ' + faltan.join(', ') });
  try {
    const db = s.clienteAdmin();
    const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!token) return res.status(401).json({ error: 'La app no envió la sesión. Cierra sesión y vuelve a entrar.' });
    const { data, error } = await db.auth.getUser(token);
    if (error || !data || !data.user) {
      console.error('probar-aviso: no se pudo validar la sesión', error && error.message);
      return res.status(401).json({ error: 'No se pudo validar la sesión en el servidor (' + (error ? error.message : 'sin usuario') + '). Revisa SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY en Vercel.' });
    }
    const usuario = await s.usuarioDeLaPeticion(db, req);
    if (!usuario) return res.status(401).json({ error: 'Tu correo no tiene perfil en la tabla usuarios.' });
    try { s.configurarPush(); }
    catch (e) {
      console.error('probar-aviso: claves VAPID inválidas', e.message);
      return res.status(500).json({ error: 'Claves VAPID inválidas en Vercel: ' + e.message });
    }
    const r = await s.enviarA(db, [usuario.email], {
      titulo: '🔔 Avisos de Angy activados',
      cuerpo: `Hola ${usuario.nombre || ''}, desde ahora recibirás aquí los avisos de tus galpones.`.replace('  ', ' '),
      url: '/'
    });
    if (!r.enviados) {
      console.error('probar-aviso: no se entregó', usuario.email, r);
      return res.status(500).json({ error: r.error || (r.eliminados ? 'La suscripción de este celular había vencido; vuelve a activar los avisos.' : 'No hay ningún celular suscrito con tu correo (' + usuario.email + ').'), ...r });
    }
    return res.status(200).json(r);
  } catch (e) {
    console.error('probar-aviso', e);
    return res.status(500).json({ error: e.message || String(e) });
  }
};
