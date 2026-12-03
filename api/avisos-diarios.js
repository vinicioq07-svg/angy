// Resumen de la mañana. Lo ejecuta Vercel automáticamente (ver vercel.json).
const { hoyEcuador, avisosDiarios, aplicarPreferencias } = require('./_lib/avisos');
const s = require('./_lib/servicio');

module.exports = async (req, res) => {
  // Solo Vercel (con CRON_SECRET) puede ejecutarlo
  if (!process.env.CRON_SECRET || req.headers.authorization !== `Bearer ${process.env.CRON_SECRET}`) {
    return res.status(401).json({ error: 'No autorizado' });
  }
  const faltan = s.faltanVariables();
  if (faltan.length) return res.status(500).json({ error: 'Faltan variables de entorno: ' + faltan.join(', ') });
  try {
    const db = s.clienteAdmin();
    s.configurarPush();
    const hoy = hoyEcuador();
    const ctx = await s.cargarContexto(db, hoy);
    // Solo los tipos activos y que cada usuario no haya silenciado
    const mensajes = aplicarPreferencias(avisosDiarios(ctx, hoy), ctx.config, ctx.preferencias);
    let enviados = 0;
    for (const m of mensajes) {
      if (!(await s.marcarAviso(db, `diario|${m.email}|${hoy}`))) continue;   // ya se envió hoy
      enviados += (await s.enviarA(db, [m.email], m)).enviados;
    }
    return res.status(200).json({ fecha: hoy, mensajes: mensajes.length, notificaciones: enviados });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: e.message || String(e) });
  }
};
