// ============================================================
//  ANGY — LÓGICA DE LOS AVISOS (qué avisar y a quién)
//  Funciones puras: reciben los datos ya cargados y devuelven los mensajes.
// ============================================================
const DIA_MS = 86400000;

// Tipos de aviso y su nivel por defecto (el administrador lo cambia en Configuración)
const TIPOS_AVISO = {
  resumen_galponero: 'obligatorio',
  resumen_staff: 'opcional',
  alerta_mortalidad: 'opcional',
  todo_en_orden: 'apagado'
};

// Fecha de hoy en Ecuador (UTC-5)
function hoyEcuador(ahora = Date.now()) {
  return new Date(ahora - 5 * 3600 * 1000).toISOString().slice(0, 10);
}
function sumarDias(iso, n) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function diasEntre(a, b) {
  return Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / DIA_MS);
}
function fechaTexto(iso) {
  const meses = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const d = new Date(iso + 'T00:00:00Z');
  return `${d.getUTCDate()} ${meses[d.getUTCMonth()]}`;
}
function normalizar(t) {
  return String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}
function mismoProducto(a, b) {
  const x = normalizar(a), y = normalizar(b);
  return !!x && !!y && (x === y || x.includes(y) || y.includes(x));
}
// Día de vida de las aves en una fecha (incluye la edad con la que ingresaron)
function edadDias(lote, fecha) {
  return diasEntre(lote.fecha_ingreso, fecha) + 1 + (Number(lote.edad_ingreso_semanas) || 0) * 7;
}
const mortDia = r => (r.mortalidad_h || 0) + (r.mortalidad_m || 0);

// ¿La mortalidad de un día es anormalmente alta?
// Alta = al menos 3 aves y el doble (o más) del promedio de los 7 días anteriores;
// en los primeros días (sin historia) = 0,5 % o más de las aves vivas.
function evaluarMortalidad(lote, registros, fecha) {
  const regs = registros.filter(r => r.lote_id === lote.id).sort((a, b) => a.fecha.localeCompare(b.fecha));
  const reg = regs.find(r => r.fecha === fecha && !r.solo_ventas);
  if (!reg) return null;
  const m = mortDia(reg);
  if (m < 3) return null;
  const anteriores = regs.filter(r => r.fecha < fecha && !r.solo_ventas && diasEntre(r.fecha, fecha) <= 7);
  const iniciales = (lote.aves_iniciales_h || 0) + (lote.aves_iniciales_m || 0);
  const salidas = regs.filter(r => r.fecha < fecha).reduce((s, r) => s + mortDia(r) + (r.salida_venta || 0), 0);
  const saldo = iniciales - salidas;
  if (anteriores.length >= 3) {
    const prom = anteriores.reduce((s, r) => s + mortDia(r), 0) / anteriores.length;
    if (m >= 2 * Math.max(prom, 1)) return { mortalidad: m, promedio: Math.round(prom * 10) / 10 };
    return null;
  }
  if (saldo > 0 && m / saldo >= 0.005) return { mortalidad: m, promedio: null };
  return null;
}

// Situación de un lote vigente para hoy
function analizarLote(ctx, lote, hoy) {
  const regs = ctx.registros.filter(r => r.lote_id === lote.id);
  const reales = regs.filter(r => !r.solo_ventas);
  const ayer = sumarDias(hoy, -1);
  const plan = (lote.razas && Array.isArray(lote.razas.plan_manejo)) ? lote.razas.plan_manejo : [];
  const edadIngreso = (Number(lote.edad_ingreso_semanas) || 0) * 7;
  const edadHoy = edadDias(lote, hoy);
  const aplicaciones = ctx.medicinas.filter(m => m.lote_id === lote.id);
  const aplicada = item => aplicaciones.some(a => mismoProducto(a.nombre, item.producto) && Math.abs(edadDias(lote, a.fecha) - item.diaVida) <= 3);
  const tipoReal = lote.razas ? lote.razas.tipo_crianza : null;
  const tipo = (ctx.formularios && ctx.formularios[tipoReal]) || tipoReal;   // formulario que usa (codornices → engorde, etc.)
  return {
    faltaAyer: lote.fecha_ingreso <= ayer && !reales.some(r => r.fecha === ayer),
    mortalidadAyer: evaluarMortalidad(lote, ctx.registros, ayer),
    vacunasHoy: plan.filter(i => i.diaVida === edadHoy && i.diaVida > edadIngreso && !aplicada(i)),
    vacunasAtrasadas: plan.filter(i => i.diaVida > edadIngreso && i.diaVida < edadHoy && i.diaVida >= edadHoy - 7 && !aplicada(i)),
    pesaje: tipo === 'engorde' && edadHoy >= 7 && !reales.some(r => r.peso_promedio_g && diasEntre(r.fecha, hoy) < 7)
  };
}

// Alimento que se acaba: menos de 4 días al ritmo de consumo de la última semana
function stockBajo(ctx, hoy) {
  const desde = sumarDias(hoy, -7);
  const res = [];
  (ctx.existencias || []).forEach(e => {
    const p = (ctx.productos || []).find(x => x.id === e.producto_id);
    if (!p || p.categoria !== 'alimento') return;
    const consumo = (ctx.movimientos || [])
      .filter(m => m.tipo === 'consumo' && m.bodega_id === e.bodega_id && m.producto_id === e.producto_id && m.fecha >= desde)
      .reduce((s, m) => s - Number(m.cantidad_kg), 0);
    const diario = consumo / 7;
    if (diario <= 0) return;
    const dias = Number(e.cantidad_kg) / diario;
    if (dias < 4) {
      const b = (ctx.bodegas || []).find(x => x.id === e.bodega_id);
      res.push({ producto: p.nombre, bodega: b ? b.nombre : 'bodega', granjaId: b ? b.granja_id : null, dias: Math.max(0, Math.round(dias * 10) / 10) });
    }
  });
  return res;
}

// "1,3 días" → "≈ 1 día"; menos de un día → "menos de 1 día"
function diasTexto(d) {
  if (!(d >= 1)) return 'menos de 1 día';
  const n = Math.round(d);
  return `≈ ${n} ${n === 1 ? 'día' : 'días'}`;
}
// Fecha corta con día de la semana para el título: "jue 17 dic"
function fechaTitulo(iso) {
  const dias = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
  const d = new Date(iso + 'T00:00:00Z');
  return `${dias[d.getUTCDay()]} ${fechaTexto(iso)}`;
}

function armarCuerpo(lineas, max = 5) {
  const visibles = lineas.slice(0, max);
  if (lineas.length > max) visibles.push(`+${lineas.length - max} aviso(s) más en la app`);
  return visibles.join('\n');
}

// Resumen de la mañana para cada usuario con rol
// ¿El administrador o supervisor ve este galpón? (supervisor con granjas asignadas: solo esas)
// Multiempresa: nunca se avisa de un galpón de otra empresa
function mismaEmpresa(u, empresaId) {
  return u.empresa_id == null || empresaId == null || u.empresa_id === empresaId;
}
function staffVeGalpon(ctx, u, galponId) {
  const gal = ctx.galpones.find(x => x.id === galponId);
  if (!mismaEmpresa(u, gal ? gal.empresa_id : null)) return false;
  if (u.rol === 'admin') return true;
  if (u.rol !== 'supervisor') return false;
  if (!u.granjas || !u.granjas.length) return true;
  const g = ctx.galpones.find(x => x.id === galponId);
  return !!g && u.granjas.includes(g.granja_id);
}
function staffVeGranja(ctx, u, granjaId) {
  if (!mismaEmpresa(u, ctx.empresaDeGranja ? ctx.empresaDeGranja[granjaId] : null)) return false;
  return u.rol === 'admin' || !u.granjas || !u.granjas.length || u.granjas.includes(granjaId);
}

function avisosDiarios(ctx, hoy) {
  const nombreGalpon = id => { const g = ctx.galpones.find(x => x.id === id); return g ? g.nombre : 'Galpón'; };
  const vigentes = ctx.lotes.filter(l => !l.finalizado);
  const analisis = vigentes.map(l => ({ lote: l, galpon: nombreGalpon(l.galpon_id), a: analizarLote(ctx, l, hoy) }));
  const bajos = stockBajo(ctx, hoy);
  const mensajes = [];

  ctx.usuarios.forEach(u => {
    if (!u.email) return;
    if (u.rol === 'galponero') {
      const mios = analisis.filter(x => (u.galpones || []).includes(x.lote.galpon_id));
      const lineas = [];
      mios.forEach(({ galpon, a }) => {
        if (a.faltaAyer) lineas.push(`📅 ${galpon}: falta registrar ayer (aún puedes completarlo)`);
        a.vacunasHoy.forEach(v => lineas.push(`💉 ${galpon}: hoy toca ${v.producto}`));
        a.vacunasAtrasadas.forEach(v => lineas.push(`💉 ${galpon}: ${v.producto} atrasada (día ${v.diaVida})`));
        if (a.pesaje) lineas.push(`⚖️ ${galpon}: toca pesaje semanal`);
      });
      if (lineas.length) mensajes.push({ tipo: 'resumen_galponero', email: u.email, empresa_id: u.empresa_id, titulo: `Para hoy · ${fechaTitulo(hoy)}`, cuerpo: armarCuerpo(lineas), url: '/' });
    } else if (u.rol === 'admin' || u.rol === 'supervisor') {
      const lineas = [];
      const visibles = analisis.filter(x => staffVeGalpon(ctx, u, x.lote.galpon_id));
      const bajosVisibles = bajos.filter(b => staffVeGranja(ctx, u, b.granjaId));
      visibles.forEach(({ galpon, a }) => {
        if (a.mortalidadAyer) lineas.push(`⚠️ ${galpon}: mortalidad alta ayer (${a.mortalidadAyer.mortalidad} aves${a.mortalidadAyer.promedio != null ? `; promedio ${a.mortalidadAyer.promedio}/día` : ''})`);
      });
      visibles.forEach(({ galpon, a }) => {
        if (a.vacunasAtrasadas.length) lineas.push(`💉 ${galpon}: vacuna atrasada (${a.vacunasAtrasadas.map(v => v.producto).join(', ')})`);
      });
      const sinRegistro = visibles.filter(x => x.a.faltaAyer).map(x => x.galpon);
      if (sinRegistro.length) lineas.push(`📅 Sin registro de ayer: ${sinRegistro.join(', ')}`);
      bajosVisibles.forEach(b => lineas.push(`🌾 Se acaba el alimento: ${b.producto} en ${b.bodega} (${diasTexto(b.dias)})`));
      mensajes.push({
        tipo: lineas.length ? 'resumen_staff' : 'todo_en_orden',
        email: u.email, empresa_id: u.empresa_id,
        titulo: lineas.length ? `Resumen del día · ${fechaTitulo(hoy)}` : `✅ Todo en orden · ${fechaTitulo(hoy)}`,
        cuerpo: lineas.length ? armarCuerpo(lineas) : `${visibles.length} lote(s) vigente(s) sin alertas. ¡Buen día!`,
        url: '/'
      });
    }
  });
  return mensajes;
}

// Aviso inmediato cuando se guarda un día con mortalidad alta (para administrador y supervisor)
function avisoPorRegistro(ctx, lote, fecha, registradoPor) {
  const r = evaluarMortalidad(lote, ctx.registros, fecha);
  if (!r) return null;
  const g = ctx.galpones.find(x => x.id === lote.galpon_id);
  const galpon = g ? g.nombre : 'galpón';
  return {
    tipo: 'alerta_mortalidad',
    titulo: `⚠️ Mortalidad alta en ${galpon}`,
    cuerpo: `${fechaTexto(fecha)}: ${r.mortalidad} aves${r.promedio != null ? ` (promedio ${r.promedio}/día)` : ''}. Lote ${lote.numero_lote}.${registradoPor ? ` Registró: ${registradoPor}` : ''}`,
    url: '/'
  };
}

// ¿Este usuario debe recibir este tipo de aviso?
//   apagado → nadie; obligatorio → todos; opcional → salvo que el usuario lo haya silenciado
function debeRecibir(tipo, email, config, preferencias, empresaId) {
  // Con multiempresa cada empresa tiene su propia configuración
  const fila = (config || []).find(c => c.tipo === tipo && (c.empresa_id == null || empresaId == null || c.empresa_id === empresaId));
  const estado = fila ? fila.estado : (TIPOS_AVISO[tipo] || 'opcional');
  if (estado === 'apagado') return false;
  if (estado === 'obligatorio') return true;
  const pref = (preferencias || []).find(p => p.tipo === tipo && String(p.usuario_email).toLowerCase() === String(email).toLowerCase());
  return !pref || pref.activo !== false;
}
function aplicarPreferencias(mensajes, config, preferencias) {
  return mensajes.filter(m => debeRecibir(m.tipo, m.email, config, preferencias, m.empresa_id));
}

module.exports = { TIPOS_AVISO, mismaEmpresa, staffVeGranja, debeRecibir, aplicarPreferencias, hoyEcuador, sumarDias, diasEntre, mismoProducto, edadDias, evaluarMortalidad, analizarLote, stockBajo, avisosDiarios, avisoPorRegistro, staffVeGalpon };
