// Se llama desde la app al guardar un día: si la mortalidad es anormalmente alta,
// avisa al instante a administradores y supervisores.
const { avisoPorRegistro, hoyEcuador, debeRecibir, staffVeGalpon, mismaEmpresa } = require('./_lib/avisos');
const s = require('./_lib/servicio');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Usa POST' });
  if (s.faltanVariables().length) return res.status(200).json({ omitido: 'notificaciones no configuradas' });
  try {
    const db = s.clienteAdmin();
    const usuario = await s.usuarioDeLaPeticion(db, req);
    if (!usuario) return res.status(401).json({ error: 'Sesión no válida' });
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const fecha = String(body.fecha || '').slice(0, 10);
    if (!body.lote_id || !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return res.status(400).json({ error: 'Faltan lote_id o fecha' });

    const ctx = await s.cargarContexto(db, hoyEcuador(), body.lote_id);
    const lote = ctx.lotes[0];
    if (!lote) return res.status(404).json({ error: 'Lote no encontrado' });
    const galponLote = ctx.galpones.find(g => g.id === lote.galpon_id);
    if (!mismaEmpresa(usuario, galponLote ? galponLote.empresa_id : null)) return res.status(403).json({ error: 'Sin permiso' });
    // Un galponero solo puede pedir avisos de sus galpones
    if (usuario.rol === 'galponero') {
      const yo = ctx.usuarios.find(u => u.id === usuario.id);
      if (!yo || !yo.galpones.includes(lote.galpon_id)) return res.status(403).json({ error: 'Sin permiso' });
    } else if (usuario.rol !== 'admin' && usuario.rol !== 'supervisor') {
      return res.status(403).json({ error: 'Sin permiso' });
    }

    const aviso = avisoPorRegistro(ctx, lote, fecha, usuario.nombre || usuario.email);
    if (!aviso) return res.status(200).json({ aviso: false });
    if (!(await s.marcarAviso(db, `mortalidad|${lote.id}|${fecha}`))) return res.status(200).json({ aviso: false, motivo: 'ya enviado' });
    s.configurarPush();
    const destinatarios = ctx.usuarios
      .filter(u => staffVeGalpon(ctx, u, lote.galpon_id) && debeRecibir('alerta_mortalidad', u.email, ctx.config, ctx.preferencias, u.empresa_id))
      .map(u => u.email);
    if (!destinatarios.length) return res.status(200).json({ aviso: false, motivo: 'alerta desactivada' });
    const r = await s.enviarA(db, destinatarios, aviso);
    return res.status(200).json({ aviso: true, ...r });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: e.message || String(e) });
  }
};
