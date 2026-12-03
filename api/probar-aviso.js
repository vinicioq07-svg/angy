// Notificación de prueba al usuario que acaba de activar los avisos
const s = require('./_lib/servicio');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Usa POST' });
  const faltan = s.faltanVariables();
  if (faltan.length) return res.status(503).json({ error: 'Faltan variables de entorno en Vercel: ' + faltan.join(', ') });
  try {
    const db = s.clienteAdmin();
    const usuario = await s.usuarioDeLaPeticion(db, req);
    if (!usuario) return res.status(401).json({ error: 'Sesión no válida' });
    s.configurarPush();
    const r = await s.enviarA(db, [usuario.email], {
      titulo: '🔔 Avisos de Angy activados',
      cuerpo: `Hola ${usuario.nombre || ''}, desde ahora recibirás aquí los avisos de tus galpones.`.replace('  ', ' '),
      url: '/'
    });
    return res.status(200).json(r);
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: e.message || String(e) });
  }
};
