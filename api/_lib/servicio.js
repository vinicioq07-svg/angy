// ============================================================
//  ANGY — ACCESO A DATOS Y ENVÍO DE NOTIFICACIONES (solo en el servidor)
//  Variables de entorno en Vercel: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
//  VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT, CRON_SECRET
// ============================================================
const { createClient } = require('@supabase/supabase-js');
const webpush = require('web-push');
const { sumarDias } = require('./avisos');

// Valor de una variable de entorno sin espacios ni saltos de línea accidentales
const env = k => String(process.env[k] || '').trim();

function faltanVariables() {
  return ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY'].filter(k => !env(k));
}

function clienteAdmin() {
  return createClient(env('SUPABASE_URL').replace(/\/+$/, ''), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false, autoRefreshToken: false } });
}

function configurarPush() {
  let sujeto = env('VAPID_SUBJECT') || 'mailto:avisos@angy.app';
  if (!/^(mailto:|https:)/i.test(sujeto)) sujeto = 'mailto:' + sujeto.replace(/^mailto:?/i, '');
  webpush.setVapidDetails(sujeto, env('VAPID_PUBLIC_KEY'), env('VAPID_PRIVATE_KEY'));
}

// Usuario que hace la petición (a partir de su sesión) y su perfil
async function usuarioDeLaPeticion(db, req) {
  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return null;
  const { data, error } = await db.auth.getUser(token);
  if (error || !data || !data.user) return null;
  const email = String(data.user.email || '').toLowerCase();
  const { data: perfiles } = await db.from('usuarios').select('*').ilike('email', email).limit(1);
  const perfil = (perfiles || []).find(p => String(p.email).toLowerCase() === email);
  return perfil ? { ...perfil, email } : null;
}

// Carga lo necesario para decidir los avisos (lotes vigentes, últimos 30 días de registros, inventario)
async function cargarContexto(db, hoy, soloLoteId) {
  const desde = sumarDias(hoy, -30);
  let qLotes = db.from('lotes').select('*, razas(nombre, tipo_crianza, plan_manejo)');
  qLotes = soloLoteId != null ? qLotes.eq('id', soloLoteId) : qLotes.eq('finalizado', false);
  const [lotes, galpones, usuarios, asignaciones, asigGranjas, granjas, empresas] = await Promise.all([
    qLotes, db.from('galpones').select('id, nombre, granja_id'),
    db.from('usuarios').select('*'), db.from('usuario_galpones').select('usuario_id, galpon_id'),
    db.from('usuario_granjas').select('usuario_id, granja_id'),
    db.from('granjas').select('*'), db.from('empresa').select('*')
  ]);
  for (const r of [lotes, galpones, usuarios, asignaciones]) if (r.error) throw r.error;
  const granjasDe = id => (asigGranjas.error ? [] : (asigGranjas.data || [])).filter(a => a.usuario_id === id).map(a => a.granja_id);
  const ids = lotes.data.map(l => l.id);
  let registros = [], medicinas = [];
  if (ids.length) {
    const regs = await db.from('registros_diarios')
      .select('id, lote_id, fecha, mortalidad_h, mortalidad_m, salida_venta, peso_promedio_g, solo_ventas')
      .in('lote_id', ids).gte('fecha', desde);
    if (regs.error) throw regs.error;
    registros = regs.data;
    const regIds = registros.map(r => r.id);
    if (regIds.length) {
      const meds = await db.from('medicinas_aplicadas').select('registro_id, productos(nombre)').in('registro_id', regIds);
      if (!meds.error) medicinas = meds.data.map(m => {
        const r = registros.find(x => x.id === m.registro_id);
        return { lote_id: r.lote_id, fecha: r.fecha, nombre: m.productos ? m.productos.nombre : '' };
      });
    }
  }
  // Configuración de avisos y preferencias de cada usuario (si las tablas existen)
  const [config, preferencias, tipos] = await Promise.all([
    db.from('config_avisos').select('*'), db.from('preferencias_avisos').select('*'), db.from('tipos_crianza').select('*')
  ]);
  // Formulario que usa cada tipo de crianza (engorde, ponedora o reproductora)
  const formularios = {};
  (tipos.error ? [] : (tipos.data || [])).forEach(t => { if (t.formulario) formularios[t.id] = t.formulario; });
  // Inventario (si existe)
  const [existencias, bodegas, productos, movimientos] = await Promise.all([
    db.from('existencias').select('*'), db.from('bodegas').select('*'),
    db.from('productos').select('id, nombre, categoria'),
    db.from('movimientos_inventario').select('bodega_id, producto_id, cantidad_kg, tipo, fecha').eq('tipo', 'consumo').gte('fecha', sumarDias(hoy, -7))
  ]);
  // Multiempresa (paso 22): empresa de cada granja; los usuarios de empresas suspendidas no reciben avisos
  const empresaDeGranja = {};
  (granjas.error ? [] : (granjas.data || [])).forEach(g => { empresaDeGranja[g.id] = g.empresa_id != null ? g.empresa_id : null; });
  const suspendidas = (empresas.error ? [] : (empresas.data || [])).filter(e => e.activa === false).map(e => e.id);
  const usuariosActivos = usuarios.data.filter(u => u.superadmin || !suspendidas.includes(u.empresa_id));
  return {
    lotes: lotes.data, galpones: galpones.data.map(g => ({ ...g, empresa_id: empresaDeGranja[g.granja_id] != null ? empresaDeGranja[g.granja_id] : null })),
    registros, medicinas, empresaDeGranja,
    usuarios: usuariosActivos.map(u => ({ ...u, galpones: asignaciones.data.filter(a => a.usuario_id === u.id).map(a => a.galpon_id), granjas: u.rol === 'supervisor' ? granjasDe(u.id) : [] })),
    existencias: existencias.error ? [] : existencias.data, bodegas: bodegas.error ? [] : bodegas.data,
    productos: productos.error ? [] : productos.data, movimientos: movimientos.error ? [] : movimientos.data,
    config: config.error ? [] : config.data, preferencias: preferencias.error ? [] : preferencias.data,
    formularios
  };
}

// Registra un aviso para no repetirlo; devuelve false si ya se había enviado
async function marcarAviso(db, clave) {
  const { error } = await db.from('avisos_enviados').insert([{ clave }]);
  if (error) {
    if (String(error.code) === '23505' || /duplicate key/i.test(error.message || '')) return false;
    throw error;
  }
  return true;
}

// Envía una notificación a todos los celulares suscritos de esos correos.
// Las suscripciones vencidas (el celular ya no existe o se desinstaló) se eliminan.
async function enviarA(db, emails, mensaje) {
  const lista = [...new Set(emails.map(e => String(e).toLowerCase()))];
  if (!lista.length) return { enviados: 0, eliminados: 0 };
  const { data: subs, error } = await db.from('push_suscripciones').select('*');
  if (error) throw error;
  const destino = subs.filter(s => lista.includes(String(s.usuario_email).toLowerCase()));
  let enviados = 0, eliminados = 0, ultimoError = '';
  await Promise.all(destino.map(async s => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify({ titulo: mensaje.titulo, cuerpo: mensaje.cuerpo, url: mensaje.url || '/' }), { TTL: 12 * 3600 });
      enviados++;
    } catch (e) {
      if (e && (e.statusCode === 404 || e.statusCode === 410)) {
        await db.from('push_suscripciones').delete().eq('id', s.id);
        eliminados++;
      } else {
        console.error('Error enviando aviso', s.usuario_email, e && e.statusCode, e && e.body);
        ultimoError = 'El servicio de notificaciones respondió ' + ((e && e.statusCode) || '') + ': ' + ((e && (e.body || e.message)) || '');
      }
    }
  }));
  return ultimoError ? { enviados, eliminados, error: ultimoError } : { enviados, eliminados };
}

module.exports = { faltanVariables, clienteAdmin, configurarPush, usuarioDeLaPeticion, cargarContexto, marcarAviso, enviarA };
