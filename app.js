// ============================================================
//  ANGY — LÓGICA DE LA APLICACIÓN
//  Prototipo visual para gestión avícola
//  Versión completa con edición de razas y logo integrado
// ============================================================

// ============================================================
//  VERSIÓN Y DERECHOS
//  Al publicar un cambio: 1.0.1 = arreglo pequeño, 1.1.0 = función nueva, 2.0.0 = cambio grande.
// ============================================================
const APP_VERSION = '1.0.0';
const DERECHOS_ANIO = 2027;
const DERECHOS_TITULAR = 'Angy';
function pintarVersion(){
  document.querySelectorAll('[data-version]').forEach(el => {
    el.innerHTML = `Versión ${APP_VERSION}<br>© ${DERECHOS_ANIO} ${DERECHOS_TITULAR}. Todos los derechos reservados.`;
  });
}
if (typeof document !== 'undefined'){
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', pintarVersion);
  else pintarVersion();
}

// ============================================================
//  VARIABLES GLOBALES
// ============================================================
let productosDisponibles = []; 
let consumosTactilesTemp = [];
let semanaActual = 36;
let loteActual = null;
let rolActual = 'admin';
let galponeroAsignado = null;
let _galponParaNuevoLote = null;
let _razaEnEdicion = null;
let chartsDetalleActivos = [];
let _semanaExpandida = null;
let _vistaSemanaActual = {};
let _chartError = window._chartError || typeof Chart === 'undefined';

const diasSemana = ['Sáb 06','Dom 07','Lun 08','Mar 09','Mié 10','Jue 11','Vie 12'];
// Barra fina de actividad: aparece arriba cuando una consulta a la nube tarda (señal lenta)
(function(){
  if (typeof window.fetch !== 'function') return;
  const original = window.fetch.bind(window);
  let activas = 0, timer = null;
  const actualizar = () => {
    const barra = document.getElementById('barraRed');
    if (!barra) return;
    if (activas > 0 && !timer && !barra.classList.contains('visible')){
      timer = setTimeout(() => { timer = null; if (activas > 0 && !document.body.classList.contains('cargando-app')) barra.classList.add('visible'); }, 350);
    } else if (activas === 0){
      clearTimeout(timer); timer = null;
      barra.classList.remove('visible');
    }
  };
  window.fetch = function(recurso, opciones){
    const url = String((recurso && recurso.url) || recurso || '');
    const cuenta = /supabase\.co|\/api\//.test(url);
    if (cuenta){ activas++; actualizar(); }
    const p = original(recurso, opciones);
    if (cuenta) p.then(() => {}, () => {}).finally(() => { activas = Math.max(0, activas - 1); actualizar(); });
    return p;
  };
})();

// INICIALIZACIÓN DE SUPABASE
const SUPABASE_URL = 'https://mwvswuddpqbjzpzceacf.supabase.co';
const SUPABASE_KEY = 'sb_publishable_oF-OhoAeyQPpV3r785lGjQ_ynzhqNZA';
const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: {
    storage: window.localStorage, // Guarda la sesión en el celular
    autoRefreshToken: true,
    persistSession: true,          // Mantiene la sesión activa
    detectSessionInUrl: false
  }
});
// ============================================================
//  DATOS DE EJEMPLO
// ============================================================
const semana36 = {
  saldoHInicial: 4903, saldoMInicial: 469, saldoAlimInicial: 274,
  dias: [
    { estado:'guardado', mortH:3, mortM:1, ing:145, cons:23, fer:3646, com:291, ext:13, rot:27 },
    { estado:'guardado', mortH:0, mortM:0, ing:0,   cons:23, fer:3646, com:249, ext:25, rot:34 },
    { estado:'guardado', mortH:0, mortM:0, ing:0,   cons:25, fer:0,    com:0,   ext:0,  rot:0  },
    { estado:'guardado', mortH:0, mortM:1, ing:0,   cons:24, fer:0,    com:0,   ext:0,  rot:0  },
    { estado:'hoy' },
    { estado:'futuro' },
    { estado:'futuro' },
  ]
};

function semanaVacia(saldoH, saldoM, saldoAlim){
  return { 
    saldoHInicial: saldoH, 
    saldoMInicial: saldoM, 
    saldoAlimInicial: saldoAlim,
    dias: [
      {estado:'hoy'},{estado:'futuro'},{estado:'futuro'},
      {estado:'futuro'},{estado:'futuro'},{estado:'futuro'},{estado:'futuro'}
    ] 
  };
}

const semanas = { 36: semana36 };
const registrosSimple = {};

// ============================================================
//  DATOS DE NEGOCIO
// ============================================================
// Variables dinámicas (se llenan desde Supabase)
let granjas = [];
let galpones = [];
let lotes = [];
let granjaActual = null;
let granjasPermitidas = null;   // supervisor con granjas asignadas (null = todas)
let razasDB = [];            // [{id, nombre, tipo_crianza, guia_semanas, plan_manejo}]
let bodegasDB = [];          // bodegas visibles para el usuario
let existenciasDB = [];      // stock por bodega y producto
let proveedoresDB = [];      // solo administrador y supervisor
let movimientosDB = [];      // últimos movimientos (solo administrador y supervisor)
let inventarioDisponible = true;   // false si aún no se ejecutó el SQL 05
let usuarioActualEmail = null;

// ============================================================
//  UTILIDADES GENERALES
// ============================================================
// Escapa texto antes de meterlo en innerHTML (evita que un nombre con < > rompa o inyecte código)
function esc(v){
  return String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
}

function esStaff(){ return rolActual === 'admin' || rolActual === 'supervisor'; }

const NOMBRES_SEXO = { mixto: 'Mixto', hembras: 'Hembras', machos: 'Machos' };

// Sexo del lote: ponedoras siempre hembras, reproductoras siempre mixto; engorde según se eligió
function sexoDeLote(l){
  if (l.tipo === 'ponedora') return 'hembras';
  if (l.tipo === 'reproductora') return 'mixto';
  if (l.sexo) return l.sexo;
  if (l.numInicialH > 0 && l.numInicialM > 0) return 'mixto';
  return l.numInicialM > 0 ? 'machos' : 'hembras';
}

// Texto de aves iniciales: "4.940 H + 490 M" en lotes mixtos, total en los demás
function textoAves(l){
  return sexoDeLote(l) === 'mixto'
    ? `${l.numInicialH.toLocaleString('es')} H + ${l.numInicialM.toLocaleString('es')} M`
    : l.numInicial.toLocaleString('es');
}

// "Engorde · Machos" (en ponedora y reproductora el sexo es obvio y no se repite)
// Cada tipo de crianza usa uno de los tres formularios (engorde, ponedora, reproductora).
// Un tipo nuevo (codornices, patos...) se comporta como el formulario que se le asignó.
const FORMULARIOS = ['engorde', 'ponedora', 'reproductora'];
let formularioPorTipo = { engorde: 'engorde', ponedora: 'ponedora', reproductora: 'reproductora' };
function formularioDe(tipo){ return formularioPorTipo[tipo] || (FORMULARIOS.includes(tipo) ? tipo : 'engorde'); }
function nombreTipoLote(l){ const t = l.tipoCrianza || l.tipo; return nombresTipo[t] || t; }

function etiquetaTipo(l){
  const base = nombreTipoLote(l);
  return l.tipo === 'engorde' || !['ponedora', 'reproductora'].includes(l.tipo)
    ? `${base} · ${NOMBRES_SEXO[sexoDeLote(l)]}` : base;
}

// Bodega de la que sale el alimento de un galpón: la propia del galpón o la central de su granja
function bodegaParaGalpon(galponId){
  const propia = bodegasDB.find(b => b.activa !== false && b.galpon_id != null && String(b.galpon_id) === String(galponId));
  if (propia) return propia;
  const galpon = galpones.find(g => String(g.id) === String(galponId));
  if (!galpon) return null;
  return bodegasDB.find(b => b.activa !== false && b.galpon_id == null && String(b.granja_id) === String(galpon.granjaId)) || null;
}

function existenciaDe(bodegaId, productoId){
  return existenciasDB.find(e => String(e.bodega_id) === String(bodegaId) && String(e.producto_id) === String(productoId)) || null;
}

// Plural de la presentación: frasco → frascos, galón → galones
function pluralPresentacion(p, n){
  if (!p) return '';
  if (n === 1) return p;
  if (p === 'galón') return 'galones';
  return /[aeiou]$/i.test(p) ? p + 's' : p + 'es';
}
// "2 frascos (1.000 ml)" / "1.000 ml"
function textoCantidadProducto(p, cantidad, presentaciones){
  const unidad = p && p.unidad_medida ? p.unidad_medida : 'unidad';
  if (presentaciones != null && p && p.presentacion) {
    return `${fmtNum(presentaciones, 2)} ${pluralPresentacion(p.presentacion, presentaciones)} (${fmtNum(cantidad)} ${unidad})`;
  }
  return `${fmtNum(cantidad)} ${unidad}`;
}

function fmtNum(n, dec = 1){
  return Number(n || 0).toLocaleString('es', { maximumFractionDigits: dec, minimumFractionDigits: 0 });
}
function fmtDinero(n){
  const v = Number(n || 0);
  return (v < 0 ? '-$' : '$') + Math.abs(v).toLocaleString('es', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
// "3 sacos (120 kg)" o "120 kg"
function textoCantidadConsumo(c){
  return c.sacos ? `${fmtNum(c.sacos, 2)} saco${c.sacos === 1 ? '' : 's'} (${fmtNum(c.cantidad)} kg)` : `${fmtNum(c.cantidad)} kg`;
}

// Carga bodegas y existencias (todos los roles; el galponero solo recibe las suyas)
async function cargarExistencias(){
  const { data: dbBodegas, error: errB } = await supabaseClient.from('bodegas').select('*').order('id');
  if (errB){
    // Si la tabla no existe todavía (falta el SQL 05) el resto de la app sigue funcionando
    if (/does not exist|schema cache|relation/i.test(errB.message || '')) { inventarioDisponible = false; return; }
    throw errB;
  }
  inventarioDisponible = true;
  bodegasDB = (dbBodegas || []).filter(b => !granjasPermitidas || granjasPermitidas.includes(b.granja_id));
  const { data: dbExist, error: errE } = await supabaseClient.from('existencias').select('*');
  if (errE) throw errE;
  const idsBodegas = bodegasDB.map(b => b.id);
  existenciasDB = (dbExist || []).filter(e => idsBodegas.includes(e.bodega_id));
}

// ¿El producto sirve para este tipo de crianza? (sin tipos asignados = sirve para todos)
function productoAplicaA(p, tipo){
  return !Array.isArray(p.tipos_crianza) || p.tipos_crianza.length === 0 || p.tipos_crianza.includes(tipo);
}

function num(v){ const n = parseFloat(v); return isNaN(n) ? 0 : n; }

// Convierte una fila de registros_diarios (con sus consumos y medicinas) al formato que usa la app
// Fecha (AAAA-MM-DD) de un instante en la hora de Ecuador
function diaEcuador(ts){ try { return new Date(ts).toLocaleDateString('en-CA', { timeZone: 'America/Guayaquil' }); } catch (e) { return String(ts).slice(0, 10); } }
// Hasta cuántos días atrás el galponero puede completar un día que quedó vacío
const DIAS_OLVIDO_GALPONERO = 2;
const MARCA_TARDIO_DESDE = '2026-12-17';
function marcaTardio(e){
  if (!e || !e.tardio) return '';
  const cuando = e.creadoEn ? new Date(e.creadoEn).toLocaleString('es-EC', { timeZone: 'America/Guayaquil', weekday: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
  return ` <span class="marca-tardio" title="Registrado tarde${cuando ? ': ' + cuando : ''}${e.creadoPor ? ' por ' + e.creadoPor : ''}">⏰ tarde</span>`;
}
function mapearRegistro(reg){
  const consumos = (reg.registros_consumos || []).map(c => ({
    producto_id: c.producto_id,
    nombre: c.productos ? c.productos.nombre : 'Desconocido',
    cantidad: num(c.cantidad),
    sacos: c.sacos != null ? num(c.sacos) : null,
    kg_por_saco: c.kg_por_saco != null ? num(c.kg_por_saco) : null
  }));
  const medicinas = (reg.medicinas_aplicadas || []).map(m => ({
    producto_id: m.producto_id,
    nombre: m.productos ? m.productos.nombre : 'Desconocido',
    cantidad: num(m.cantidad)
  }));
  // El consumo total sale del detalle por producto; si no hay detalle, de las columnas antiguas
  const totalDetalle = consumos.reduce((s, c) => s + c.cantidad, 0);
  const cons = consumos.length ? totalDetalle : num(reg.consumo_alimento_a) + num(reg.consumo_alimento_b);
  const mortH = reg.mortalidad_h || 0, mortM = reg.mortalidad_m || 0;
  return {
    mort: mortH + mortM, mortH, mortM,
    salida: reg.salida_venta || 0,
    ing: num(reg.ingreso_alimento_kg),
    cons,
    peso: reg.peso_promedio_g,
    tempMin: reg.temp_min_c,
    tempMax: reg.temp_max_c,
    humedad: reg.humedad_pct,
    postura: (reg.huevo_comercial || 0) + (reg.huevo_fertil || 0) + (reg.huevo_extra || 0) + (reg.huevo_roto || 0),
    huevoComercial: reg.huevo_comercial || 0,
    huevosDetalle: reg.huevos_detalle || null,
    huevoFertil: reg.huevo_fertil || 0,
    huevoExtra: reg.huevo_extra || 0,
    huevoRoto: reg.huevo_roto || 0,
    agua: reg.agua_litros != null ? num(reg.agua_litros) : null,
    soloVentas: !!reg.solo_ventas,
    pesoHuevo: reg.peso_huevo_g != null ? num(reg.peso_huevo_g) : null,   // día que solo tiene ventas de aves (falta el registro del galponero)
    pesosMuestra: Array.isArray(reg.pesos_muestra) ? reg.pesos_muestra.map(Number) : [],
    uniformidad: reg.uniformidad_pct != null ? num(reg.uniformidad_pct) : null,
    cv: reg.cv_pct != null ? num(reg.cv_pct) : null,
    // Registrado tarde: se guardó en un día posterior a su fecha (hora de Ecuador)
    // (solo desde que existe esta marca: los registros cargados antes no se marcan)
    tardio: !reg.solo_ventas && reg.creado_en && reg.fecha ? (diaEcuador(reg.creado_en) > reg.fecha && diaEcuador(reg.creado_en) >= MARCA_TARDIO_DESDE) : false,
    creadoEn: reg.creado_en || null, creadoPor: reg.creado_por || null,
    consumos, medicinas
  };
}

// Estadística de una muestra de pesos: promedio, uniformidad (% dentro de ±10%) y CV
function calcularMuestra(pesos){
  const v = (pesos || []).map(Number).filter(x => x > 0);
  if (!v.length) return null;
  const prom = v.reduce((a, b) => a + b, 0) / v.length;
  const dentro = v.filter(x => x >= prom * 0.9 && x <= prom * 1.1).length;
  let cv = null;
  if (v.length > 1){
    const varianza = v.reduce((a, x) => a + (x - prom) ** 2, 0) / (v.length - 1);
    cv = Math.round((Math.sqrt(varianza) / prom) * 1000) / 10;
  }
  return { n: v.length, promedio: Math.round(prom), uniformidad: Math.round((dentro / v.length) * 1000) / 10, cv };
}

const SELECT_REGISTRO = `*,
  registros_consumos ( *, productos(nombre) ),
  medicinas_aplicadas ( producto_id, cantidad, productos(nombre) )`;

// ¿El error es por falta de internet (y vale la pena reintentar luego)?
function esErrorDeRed(err){
  if (!navigator.onLine) return true;
  const msg = String((err && (err.message || err)) || '').toLowerCase();
  return msg.includes('failed to fetch') || msg.includes('networkerror') || msg.includes('network request failed') || msg.includes('load failed');
}

// Traduce los errores de la base de datos a mensajes claros
function mensajeError(err){
  const msg = String((err && err.message) || err || '');
  const m = msg.match(/(YA_GUARDADO|SIN_PERMISO|DATOS_INVALIDOS|LOTE_FINALIZADO|LIMITE_PLAN):\s*(.*)/);
  if (m) return m[2];
  if (msg.includes('row-level security')) return 'No tienes permiso para esta acción.';
  if (msg.includes('usuarios_email_unico')) return 'Ese correo ya está registrado en Angy (puede pertenecer a otra empresa).';
  if (msg.includes('duplicate key')) return 'Ya existe un registro igual (si se repite, ejecuta en Supabase el archivo sql/07_corregir_contadores.sql).';
  if (msg.includes('DELETE requires a WHERE')) return 'Falta una corrección en la base: ejecuta en Supabase el archivo sql/06_correccion_recalculo.sql.';
  return msg || 'Error desconocido';
}

// Guarda un día completo en la nube mediante la función segura de la base de datos
async function guardarDiaEnNube(registro, consumos, medicinas){
  const { data, error } = await supabaseClient.rpc('guardar_registro_dia', {
    p_registro: registro,
    p_consumos: consumos,
    p_medicinas: medicinas
  });
  if (error) throw error;
  return data;
}

// Copia local de los datos para poder abrir la app sin internet
function guardarCacheLocal(){
  try {
    localStorage.setItem('angy_cache_datos', JSON.stringify({
      email: usuarioActualEmail, granjas, galpones, lotes, productosDisponibles, razasDB, registrosSimple, bodegasDB, existenciasDB
    }));
  } catch (e) { console.warn('No se pudo guardar la copia local', e); }
}

function leerCacheLocal(){
  try {
    const c = JSON.parse(localStorage.getItem('angy_cache_datos') || 'null');
    if (!c || c.email !== usuarioActualEmail) return false;
    granjas = c.granjas || []; galpones = c.galpones || []; lotes = c.lotes || [];
    productosDisponibles = c.productosDisponibles || []; razasDB = c.razasDB || [];
    bodegasDB = c.bodegasDB || []; existenciasDB = c.existenciasDB || [];
    Object.assign(registrosSimple, c.registrosSimple || {});
    return true;
  } catch (e) { return false; }
}

const nombresTipo = { 
  engorde:'Engorde', 
  ponedora:'Ponedora — huevo comercial', 
  reproductora:'Reproductora — huevo fértil' 
};
let tiposCrianza = ['engorde', 'ponedora', 'reproductora'];

let catalogoMedicinas = ['Vitamina AD3E', 'Newcastle + Bronquitis', 'Antibiótico Enrofloxacina', 'Gumboro'];

let preciosMedicinas = {
  'Vitamina AD3E': { categoria:'vitamina', um:'ml', precioUnitario:0.02 },
  'Newcastle + Bronquitis': { categoria:'vacuna', um:'dosis', precioUnitario:0.01 },
  'Antibiótico Enrofloxacina': { categoria:'antibiotico', um:'ml', precioUnitario:0.02 },
  'Gumboro': { categoria:'vacuna', um:'dosis', precioUnitario:0.01 },
};

// ============================================================
//  GUÍAS DE RAZA CON TABLAS DE MANEJO REALES
// ============================================================
const guiasRaza = {
  'Ross 308': { 
    tipo:'engorde', 
    semanas: {
      1:{pesoEsperadoG:190, tempIdealC:33, mortAcumPct:0.5, consumoAcumG:150}, 
      2:{pesoEsperadoG:480, tempIdealC:29, mortAcumPct:1.0, consumoAcumG:400},
      3:{pesoEsperadoG:850, tempIdealC:26, mortAcumPct:1.5, consumoAcumG:820}, 
      4:{pesoEsperadoG:1350, tempIdealC:24, mortAcumPct:2.0, consumoAcumG:1420},
      5:{pesoEsperadoG:1950, tempIdealC:22, mortAcumPct:2.5, consumoAcumG:2200}, 
      6:{pesoEsperadoG:2550, tempIdealC:21, mortAcumPct:3.0, consumoAcumG:3150},
    }, 
    manejo: [
      { diaVida:7, producto:'Gumboro + Newcastle + Bronquitis', dosis:'Vía ocular' },
      { diaVida:14, producto:'Gumboro', dosis:'Vía oral' },
      { diaVida:18, producto:'Newcastle', dosis:'Vía oral' },
    ]
  },
  
  'Hy-Line Brown': { 
    tipo:'ponedora', 
    semanas: {
      1:{pesoEsperadoG:70}, 2:{pesoEsperadoG:120}, 3:{pesoEsperadoG:190},
      4:{pesoEsperadoG:265}, 5:{pesoEsperadoG:360}, 6:{pesoEsperadoG:460},
      7:{pesoEsperadoG:560}, 8:{pesoEsperadoG:670}, 9:{pesoEsperadoG:780},
      10:{pesoEsperadoG:890}, 11:{pesoEsperadoG:990}, 12:{pesoEsperadoG:1080},
      13:{pesoEsperadoG:1160}, 14:{pesoEsperadoG:1230}, 15:{pesoEsperadoG:1295},
      16:{pesoEsperadoG:1360}, 17:{pesoEsperadoG:1440}, 18:{pesoEsperadoG:1477, produccionPct:5},
      19:{pesoEsperadoG:1500, produccionPct:25}, 20:{pesoEsperadoG:1550, produccionPct:55},
      21:{pesoEsperadoG:1580, produccionPct:78}, 22:{pesoEsperadoG:1600, produccionPct:88}, 
      23:{pesoEsperadoG:1620, produccionPct:92}, 24:{pesoEsperadoG:1630, produccionPct:94},
    }, 
    manejo: [
      { diaVida:1, producto:'Marek + Newcastle/Bronquitis + Coccidia', dosis:'Subcutánea / Spray' },
      { diaVida:14, producto:'Newcastle + Bronquitis', dosis:'Vía ocular' },
      { diaVida:21, producto:'Gumboro', dosis:'Agua de bebida' },
      { diaVida:42, producto:'Newcastle + Bronquitis + Salmonella', dosis:'Ocular / Subcutánea' },
      { diaVida:49, producto:'Viruela Aviar', dosis:'Punción alar' },
      { diaVida:70, producto:'Newcastle + Bronquitis', dosis:'Vía ocular' },
      { diaVida:84, producto:'Salmonella Enteritidis/Typhimurium', dosis:'Intramuscular' },
      { diaVida:98, producto:'Newcastle + Bronquitis + EDS + Coriza', dosis:'Intramuscular' },
    ]
  },
  
  'Lohmann Brown': { 
    tipo:'ponedora', 
    semanas: {
      18:{pesoEsperadoG:1420, produccionPct:10}, 19:{pesoEsperadoG:1480, produccionPct:30},
      20:{pesoEsperadoG:1520, produccionPct:60}, 21:{pesoEsperadoG:1550, produccionPct:80},
      22:{pesoEsperadoG:1570, produccionPct:90}, 23:{pesoEsperadoG:1580, produccionPct:93},
      24:{pesoEsperadoG:1590, produccionPct:95},
    }, 
    manejo: [
      { diaVida:1, producto:'Marek', dosis:'Subcutánea/Intramuscular' },
      { diaVida:7, producto:'Newcastle + Bronquitis', dosis:'Spray/Ocular' },
      { diaVida:14, producto:'Gumboro', dosis:'Agua de bebida' },
      { diaVida:42, producto:'Coriza + Cólera', dosis:'Subcutánea' },
      { diaVida:56, producto:'Viruela Aviar', dosis:'Punción alar' },
      { diaVida:84, producto:'Coriza + Cólera (refuerzo)', dosis:'Subcutánea' },
      { diaVida:98, producto:'Newcastle + Bronquitis (inactivada)', dosis:'Intramuscular' },
    ]
  },
  
  'Hy-Line Brown (reproductora)': {
    tipo:'reproductora',
    semanas: {
      1:{pesoEsperadoG:70}, 2:{pesoEsperadoG:120}, 3:{pesoEsperadoG:190},
      4:{pesoEsperadoG:265}, 5:{pesoEsperadoG:360}, 6:{pesoEsperadoG:460},
      8:{pesoEsperadoG:650}, 10:{pesoEsperadoG:890}, 12:{pesoEsperadoG:1080},
      14:{pesoEsperadoG:1230}, 16:{pesoEsperadoG:1360}, 18:{pesoEsperadoG:1477},
      20:{pesoEsperadoG:1650}, 22:{pesoEsperadoG:1750}, 24:{pesoEsperadoG:1850},
    },
    manejo: [
      { diaVida:1, producto:'Marek + Newcastle/Bronquitis + Coccidia', dosis:'Subcutánea / Spray' },
      { diaVida:11, producto:'Newcastle + Bronquitis + Gumboro', dosis:'Aerosol' },
      { diaVida:15, producto:'Newcastle (inactivada) + Viruela', dosis:'Subcutánea / Punción alar' },
      { diaVida:56, producto:'Coriza + Cólera + Anemia Infecciosa', dosis:'Intramuscular/Subcutánea' },
      { diaVida:98, producto:'Viruela + Encefalomielitis + Newcastle', dosis:'Punción alar / Ocular' },
      { diaVida:126, producto:'Newcastle + Bronquitis + Reovirus (inactivada) + Coriza', dosis:'Subcutánea / Intramuscular' },
    ]
  },
};

let usuarios = [];   // se llena desde Supabase (solo para el administrador)

// ============================================================
//  SISTEMA DE TOAST
// ============================================================
function mostrarToast(mensaje, tipo = 'info', duracion = 3500){
  const container = document.getElementById('toastContainer');
  if (!container) return;
  
  const toast = document.createElement('div');
  toast.className = `toast ${tipo}`;
  
  const iconos = { info: 'ℹ️', exito: '✅', error: '❌', advertencia: '⚠️' };
  
  toast.innerHTML = `<span>${iconos[tipo] || 'ℹ️'}</span><span>${mensaje}</span>`;
  container.appendChild(toast);
  
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateX(100%)';
    toast.style.transition = 'all 0.3s ease';
    setTimeout(() => toast.remove(), 300);
  }, duracion);
}

// ============================================================
//  FUNCIONES AUXILIARES
// ============================================================
function loteVigente(galponId){ return lotes.find(l => l.galponId === galponId && !l.finalizado); }
function lotesDeGalpon(galponId){ return lotes.filter(l => l.galponId === galponId); }
function galponDeLote(lote){ return galpones.find(g => g.id === lote.galponId); }

function hoyISO(){
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
}

function esFechaCalculable(fechaIngreso){
  return /^\d{4}-\d{2}-\d{2}$/.test(fechaIngreso || '');
}

function calcularSemanaDesdeIngreso(fechaIngresoISO){
  if (!fechaIngresoISO) return 0;
  const ingreso = new Date(fechaIngresoISO + 'T00:00:00');
  if (isNaN(ingreso)) return 0;
  const hoy = new Date();
  hoy.setHours(0,0,0,0);
  if (hoy < ingreso) return 0;
  const diffDias = Math.floor((hoy - ingreso) / 86400000);
  return Math.floor(diffDias / 7);
}

// Semanas y días de vida de las aves: incluyen la edad con la que ingresaron al galpón
// (pollitas de 16-18 semanas en ponedoras/reproductoras; 0 en pollitos de un día)
function edadIngresoDias(g){ return (Number(g && g.edadIngresoSemanas) || 0) * 7; }
function edadIngresoSem(g){ return Number(g && g.edadIngresoSemanas) || 0; }

function semanaDeGalpon(g){
  return esFechaCalculable(g.fechaIngreso) ? calcularSemanaDesdeIngreso(g.fechaIngreso) + 1 + edadIngresoSem(g) : g.semana;
}

function fechaDelDia(fechaIngresoISO, semana, indiceDia){
  const ingreso = new Date(fechaIngresoISO + 'T00:00:00');
  const fecha = new Date(ingreso);
  fecha.setDate(ingreso.getDate() + semana * 7 + indiceDia);
  return fecha;
}

const DIAS_CORTOS = ['dom','lun','mar','mié','jue','vie','sáb'];
const MESES_CORTOS = ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'];

function formatearFechaCorta(fecha){
  return `${DIAS_CORTOS[fecha.getDay()]} ${fecha.getDate()} ${MESES_CORTOS[fecha.getMonth()]}`;
}

function esHoy(fecha){
  const hoy = new Date(); hoy.setHours(0,0,0,0);
  return fecha.getTime() === hoy.getTime();
}

function esFuturo(fecha){
  const hoy = new Date(); hoy.setHours(0,0,0,0);
  return fecha.getTime() > hoy.getTime();
}

function opcionesCatalogoMedicinas(seleccionado){
  return catalogoMedicinas.map(p => `<option value="${esc(p)}" ${p===seleccionado?'selected':''}>${esc(p)}</option>`).join('')
    + `<option value="__otra__">+ Agregar producto nuevo...</option>`;
}

function agregarProductoAlCatalogo(nombre){
  const limpio = nombre.trim();
  if (limpio && !catalogoMedicinas.includes(limpio)) catalogoMedicinas.push(limpio);
  if (limpio && !preciosMedicinas[limpio]) preciosMedicinas[limpio] = { categoria:'medicina', um:'unid', precioUnitario:0 };
  return limpio;
}

function obtenerMortalidadSerie(lote){
  if (esFechaCalculable(lote.fechaIngreso)){
    const entradas = registrosSimple[lote.id] || {};
    return Object.keys(entradas).sort().map(k => entradas[k].mort);
  } else {
    return [];
  }
}

function obtenerAplicacionesMedicina(lote){
  if (!esFechaCalculable(lote.fechaIngreso)) return [];
  const ingreso = new Date(lote.fechaIngreso + 'T00:00:00');
  const entradas = registrosSimple[lote.id] || {};
  const resultado = [];
  Object.keys(entradas).forEach(key => {
    const d = entradas[key];
    if (d.medicinas && d.medicinas.length){
      const fecha = new Date(key + 'T00:00:00');
      const diaVida = Math.round((fecha - ingreso) / 86400000) + 1 + edadIngresoDias(lote);
      d.medicinas.forEach(med => {
        resultado.push({ diaVida, producto: med.nombre, cantidad: med.cantidad || 0 });
      });
    }
  });
  return resultado;
}

// Compara nombres de productos sin importar mayúsculas, tildes ni espacios ("Gumboro" = "gumboro ")
function normalizarNombre(t){
  return String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}
function mismoProducto(a, b){
  const x = normalizarNombre(a), y = normalizarNombre(b);
  return !!x && !!y && (x === y || x.includes(y) || y.includes(x));
}

function calcularEstadoManejo(lote){
  const guia = guiaDe(lote);
  if (!guia || !guia.manejo || !guia.manejo.length || !esFechaCalculable(lote.fechaIngreso)) return [];

  const ingreso = new Date(lote.fechaIngreso + 'T00:00:00');
  const hoy = new Date(); hoy.setHours(0,0,0,0);
  const diaVidaHoy = Math.round((hoy - ingreso) / 86400000) + 1 + edadIngresoDias(lote);
  const aplicaciones = obtenerAplicacionesMedicina(lote);

  // Las aplicaciones previas al ingreso al galpón (hechas en la cría) no se evalúan
  return guia.manejo.filter(item => item.diaVida > edadIngresoDias(lote)).map(item => {
    let mejorDiff = null, aplicacion = null;
    // Solo cuenta la aplicación del MISMO producto (antes cualquier medicina cercana marcaba la vacuna como aplicada)
    aplicaciones.filter(ap => mismoProducto(ap.producto, item.producto)).forEach(ap => {
      const diffDias = ap.diaVida - item.diaVida;
      if (mejorDiff === null || Math.abs(diffDias) < Math.abs(mejorDiff)){ mejorDiff = diffDias; aplicacion = ap; }
    });

    let estado;
    if (aplicacion && Math.abs(mejorDiff) <= 3){
      if (mejorDiff === 0) estado = 'verde';
      else if (Math.abs(mejorDiff) === 1) estado = 'amarillo';
      else estado = 'rojo';
    } else {
      const diasVencido = diaVidaHoy - item.diaVida;
      if (diasVencido < 0) estado = 'pendiente';
      else if (diasVencido <= 1) estado = 'amarillo';
      else estado = 'rojo';
      aplicacion = null;
    }

    return { ...item, estado, aplicacion };
  });
}

function obtenerMedicinasPendientesParaDia(lote, numDia) {
  const guia = guiaDe(lote);
  if (!guia || !guia.manejo || !guia.manejo.length || !esFechaCalculable(lote.fechaIngreso)) return [];
  
  const ingreso = new Date(lote.fechaIngreso + 'T00:00:00');
  const fechaDia = new Date(ingreso);
  fechaDia.setDate(ingreso.getDate() + numDia - 1);
  const diaVida = Math.round((fechaDia - ingreso) / 86400000) + 1 + edadIngresoDias(lote);
  
  const aplicaciones = obtenerAplicacionesMedicina(lote);
  
  return guia.manejo.filter(item => {
    const aplicada = aplicaciones.some(ap => 
      mismoProducto(ap.producto, item.producto) && Math.abs(ap.diaVida - diaVida) <= 2
    );
    return !aplicada && Math.abs(item.diaVida - diaVida) <= 0;
  });
}

function evaluarAlertasLote(g, mortalidadSerie){
  const alertas = [];
  const guia = guiaDe(g);
  // Cada dato se compara con la guía de la semana en que se registró (no con la semana de hoy)
  const clavesLote = Object.keys(registrosSimple[g.id] || {}).sort();
  const semanaDe = fecha => Math.max(1, Math.ceil(diaDeVida(g, fecha) / 7));
  const semanaUltimo = clavesLote.length ? semanaDe(clavesLote[clavesLote.length - 1]) : semanaDeGalpon(g);
  const avesIniciales = g.tipo === 'reproductora' ? ((g.numInicialH||0) + (g.numInicialM||0)) : (g.numInicial||0);

  if (guia && avesIniciales && mortalidadSerie.length){
    const totalMuertas = mortalidadSerie.reduce((a,b)=>a+b,0);
    const mortRealPct = (totalMuertas / avesIniciales) * 100;
    const filaGuia = guia.semanas[semanaUltimo];
    if (filaGuia && filaGuia.mortAcumPct != null && mortRealPct > filaGuia.mortAcumPct * 1.3){
      alertas.push(`Mortalidad real ${mortRealPct.toFixed(1)}% vs. guía ${filaGuia.mortAcumPct}%`);
    }
  }

  if (guia && avesIniciales && esFechaCalculable(g.fechaIngreso)){
    const entradas = registrosSimple[g.id] || {};
    const claves = Object.keys(entradas).sort();
    if (claves.length){
      let saldo = avesIniciales, ultimoGramosAve = 0;
      claves.forEach(key => {
        const d = entradas[key];
        saldo -= d.mort + (d.salida||0);
        ultimoGramosAve = saldo > 0 ? (d.cons * 1000) / saldo : 0;
      });
      const semanaNum = semanaUltimo;
      const filaGuia = guia.semanas[semanaNum];
      const filaAnterior = guia.semanas[semanaNum - 1];
      const progDia = guiaDelDia(g, diaDeVida(g, claves[claves.length - 1]));
      if (progDia && progDia.alimentoG){
        const esperadoDiaG = progDia.alimentoG;
        if (ultimoGramosAve > 0 && (ultimoGramosAve > esperadoDiaG * 1.3 || ultimoGramosAve < esperadoDiaG * 0.7)){
          alertas.push(`Consumo ${Math.round(ultimoGramosAve)} g/ave/día vs. programa ${Math.round(esperadoDiaG)} g/ave/día (día ${diaDeVida(g, claves[claves.length - 1])})`);
        }
      } else if (filaGuia && filaGuia.consumoAcumG != null){
        const incremento = filaGuia.consumoAcumG - (filaAnterior && filaAnterior.consumoAcumG != null ? filaAnterior.consumoAcumG : 0);
        const esperadoDiaG = incremento / 7;
        if (esperadoDiaG > 0 && (ultimoGramosAve > esperadoDiaG * 1.3 || ultimoGramosAve < esperadoDiaG * 0.7)){
          alertas.push(`Consumo ${Math.round(ultimoGramosAve)} g/ave/día vs. guía ${Math.round(esperadoDiaG)} g/ave/día`);
        }
      }
    }
  }

  if (guia && esFechaCalculable(g.fechaIngreso)){
    const entradas = registrosSimple[g.id] || {};
    const claves = Object.keys(entradas).sort();
    if (claves.length){
      const ultimaClave = claves[claves.length - 1];
      const ultimoDia = entradas[ultimaClave];
      const filaGuia = guia.semanas[semanaDe(ultimaClave)];
      if (ultimoDia.tempMax != null && filaGuia && filaGuia.tempIdealC != null){
        const exceso = ultimoDia.tempMax - filaGuia.tempIdealC;
        if (exceso >= 4){
          const huboMortalidad = ultimoDia.mort > 0;
          alertas.push(`Posible estrés calórico: ${ultimoDia.tempMax}°C vs. ideal ${filaGuia.tempIdealC}°C`);
        }
      }
    }
  }

  // Agua: caída brusca frente a los días anteriores y relación agua:alimento
  if (esFechaCalculable(g.fechaIngreso)){
    const entradas = registrosSimple[g.id] || {};
    const conAgua = Object.keys(entradas).sort().map(k => entradas[k]).filter(d => d.agua != null && d.agua > 0);
    if (conAgua.length >= 4){
      const ultimo = conAgua[conAgua.length - 1];
      const previos = conAgua.slice(-4, -1);
      const promPrevio = previos.reduce((a, d) => a + d.agua, 0) / previos.length;
      const caida = ((promPrevio - ultimo.agua) / promPrevio) * 100;
      if (caida >= 10){
        alertas.push(`El agua bajó ${caida.toFixed(0)}% frente a los 3 registros anteriores: revisar bebederos y salud del lote`);
      }
    }
    // Agua por ave contra el programa diario de la guía (si lo tiene)
    if (conAgua.length){
      const claves = Object.keys(entradas).sort();
      let saldo = g.numInicial || 0, ultimo = null;
      claves.forEach(k => {
        const d = entradas[k], antes = saldo;
        saldo -= (d.mort || 0) + (d.salida || 0);
        if (!d.soloVentas && d.agua > 0 && antes > 0) ultimo = { k, mlAve: d.agua * 1000 / antes };
      });
      const prog = ultimo && guiaDelDia(g, diaDeVida(g, ultimo.k));
      if (prog && prog.aguaMl && (ultimo.mlAve < prog.aguaMl * 0.75 || ultimo.mlAve > prog.aguaMl * 1.4)){
        alertas.push(`Agua ${Math.round(ultimo.mlAve)} ml/ave/día vs. programa ${Math.round(prog.aguaMl)} ml/ave/día: ${ultimo.mlAve < prog.aguaMl ? 'revisar bebederos, presión y salud del lote' : 'revisar fugas o calor excesivo'}`);
      }
    }
    // Relación agua:alimento del último día que tenga ambos datos
    const conAmbos = conAgua.filter(d => d.cons > 0);
    if (conAmbos.length){
      const ultimo = conAmbos[conAmbos.length - 1];
      const relacion = ultimo.agua / ultimo.cons;
      if (relacion < 1.5 || relacion > 2.5){
        alertas.push(`Relación agua:alimento ${relacion.toFixed(2)} (normal 1,6 a 2,2)`);
      }
    }
    // Uniformidad del último pesaje por muestra (solo con muestras de 10 aves o más)
    const conMuestra = Object.keys(entradas).sort().map(k => entradas[k]).filter(d => d.uniformidad != null && (d.pesosMuestra || []).length >= 10);
    if (conMuestra.length){
      const u = conMuestra[conMuestra.length - 1].uniformidad;
      if (u < 75) alertas.push(`Uniformidad ${u}% en el último pesaje (meta 80% o más)`);
    }
  }

  const atrasados = calcularEstadoManejo(g).filter(item => item.estado === 'rojo');
  if (atrasados.length){
    alertas.push(`${atrasados.length} aplicación(es) atrasada(s): ${atrasados.map(a => a.producto).join(', ')}`);
  }

  if (guia && esFechaCalculable(g.fechaIngreso)){
    const entradas = registrosSimple[g.id] || {};
    const claves = Object.keys(entradas).sort();
    if (claves.length){
      const ultimaClave = claves[claves.length - 1];
      const ultimoDia = entradas[ultimaClave];
      const filaGuia = guia.semanas[semanaDe(ultimaClave)];
      if (ultimoDia.peso != null && filaGuia && filaGuia.pesoEsperadoG != null){
        const difPct = ((ultimoDia.peso - filaGuia.pesoEsperadoG) / filaGuia.pesoEsperadoG) * 100;
        if (difPct < -8){   // solo preocupa el peso por debajo de la guía
          alertas.push(`Peso ${ultimoDia.peso}g vs. guía ${filaGuia.pesoEsperadoG}g (${difPct.toFixed(1)}%)`);
        }
      }
    }
  }

  return alertas;
}

function calcularMetricasLote(lote){
  const avesIniciales = lote.tipo === 'reproductora' ? ((lote.numInicialH||0) + (lote.numInicialM||0)) : (lote.numInicial||0);
  const mortalidadSerie = obtenerMortalidadSerie(lote);
  const totalMuertas = mortalidadSerie.reduce((a,b)=>a+b,0);
  const mortalidadPct = avesIniciales ? (totalMuertas / avesIniciales) * 100 : null;

  let consumoPromedio = null, pesoFinal = null, dias = [];
  if (esFechaCalculable(lote.fechaIngreso)){
    const entradas = registrosSimple[lote.id] || {};
    const claves = Object.keys(entradas).sort();
    dias = claves.map(k => entradas[k]);
  }

  if (dias.length){
    let saldo = avesIniciales, sumaGramos = 0, nDias = 0;
    dias.forEach(d => {
      saldo -= d.mort + (d.salida||0);
      if (saldo > 0){ sumaGramos += (d.cons*1000)/saldo; nDias++; }
      if (d.peso != null) pesoFinal = d.peso;
    });
    consumoPromedio = nDias ? Math.round(sumaGramos / nDias) : null;
  }

  const offsetSemana = esFechaCalculable(lote.fechaIngreso) ? 1 : 0;
  const duracionSemanas = lote.finalizado ? (lote.semanaFinal ?? 0) + offsetSemana : semanaDeGalpon(lote);
  return { avesIniciales, mortalidadPct, consumoPromedio, pesoFinal, duracionSemanas };
}

// ============================================================
//  NAVEGACIÓN
// ============================================================
function mostrarTab(id, el){
  document.querySelectorAll('.tab-content').forEach(t => { 
    t.classList.remove('active'); 
    t.style.display = 'none'; 
  });
  const destino = document.getElementById('tab-'+id);
  if (destino) {
    destino.classList.add('active');
    destino.style.display = 'block';
  }
  if (id === 'inventario') cargarInventario();
  // Dentro de un lote, en el celular se oculta la barra superior (ahorra espacio)
  document.body.classList.toggle('en-lote', id === 'registros');
  if (rolActual === 'galponero') actualizarSelectorGranja();
  // Fuera de un lote, el encabezado no muestra datos de lote
  if (id !== 'registros') { const info = document.getElementById('infoLote'); if (info) info.innerHTML = ''; }
  
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
  document.querySelectorAll(`[data-tab="${id}"]`).forEach(n => n.classList.add('active'));
}

function volverAGalpones(){
  autoguardarTactil();
  document.body.classList.remove('modo-galponero');
  // La línea de información del lote solo se muestra dentro de un lote
  const info = document.getElementById('infoLote');
  if (info) info.innerHTML = '';
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
  document.querySelectorAll('[data-tab="lotes"]').forEach(n => n.classList.add('active'));
  mostrarTab('lotes', document.querySelector('[data-tab="lotes"]'));
}

function volverAResumenDashboard(){
  document.getElementById('panelResumenDashboard').style.display = 'block';
  renderHoy();
  renderRanking();
  cargarEconomiaGranja();
  document.getElementById('panelDetalleDashboard').style.display = 'none';
  chartsDetalleActivos.forEach(c => c.destroy());
  chartsDetalleActivos = [];
}

function aplicarRol(){
  // El rol SOLO viene de la sesión (tabla usuarios); nunca de un selector en pantalla
  const esAdmin = rolActual === 'admin';
  const esSupervisor = rolActual === 'supervisor';
  const esGalponero = rolActual === 'galponero';
  
  // ESCUDO 1: Elementos de la interfaz
  const navConfig = document.getElementById('navConfig');
  const navConfigMovil = document.getElementById('navConfigMovil');
  const btnNuevoGalpon = document.getElementById('btnNuevoGalpon');
  const btnNuevoLote = document.getElementById('btnNuevoLote');
  const labelSimular = document.getElementById('labelGalponAsignado'); // Selector de simulación

  // Ocultar configuración y creación de lotes si NO es admin
  if (navConfig) navConfig.style.display = esAdmin ? 'flex' : 'none';
  if (navConfigMovil) navConfigMovil.style.display = esAdmin ? 'flex' : 'none';
  ['navInventario', 'navInventarioMovil'].forEach(idNav => {
    const el = document.getElementById(idNav);
    if (el) el.style.display = (esAdmin || esSupervisor) ? 'flex' : 'none';
  });
  if (btnNuevoGalpon) btnNuevoGalpon.style.display = esAdmin ? 'inline-flex' : 'none';
  if (btnNuevoLote) btnNuevoLote.style.display = (esAdmin || esSupervisor) ? 'inline-flex' : 'none';

  // Ocultar el selector de "Simular Galponero" (ya que ahora el rol es real)
  if (labelSimular) labelSimular.style.display = 'none'; // Lo ocultamos para todos en producción

  // ESCUDO 2: Si es galponero y está en la pantalla de configuración, lo pateamos al Dashboard
  if (esGalponero && document.getElementById('tab-inventario').classList.contains('active')) {
    mostrarTab('dashboard', document.querySelector('.nav-item[data-tab="dashboard"]'));
  }
  if (!esAdmin && document.getElementById('tab-config').classList.contains('active')) {
    mostrarTab('dashboard', document.querySelector('.nav-item[data-tab="dashboard"]'));
  }

  // ESCUDO 3: Paneles de la vista de registros (Finalizar lote, Costos)
  const panelFinalizarRepro = document.getElementById('panelFinalizarRepro');
  const panelFinalizarSimple = document.getElementById('panelFinalizarSimple');
  const panelCostos = document.getElementById('panelCostosSimple');
  
  if (panelFinalizarRepro) panelFinalizarRepro.style.display = esAdmin ? 'block' : 'none';
  if (panelFinalizarSimple) panelFinalizarSimple.style.display = (esAdmin || esSupervisor) ? 'block' : 'none';
  const btnFinalizarLote = document.getElementById('btnFinalizarLote');
  if (btnFinalizarLote) btnFinalizarLote.style.display = esAdmin ? '' : 'none';
  if (panelCostos) panelCostos.style.display = esAdmin ? 'block' : 'none';

  // ESCUDO 4: Limpiar paneles abiertos si cambia de rol
  if (!esAdmin){
    const panelLotesCerrados = document.getElementById('panelLotesCerrados');
    const panelNuevoLote = document.getElementById('panelNuevoLote');
    const panelNuevoGalpon = document.getElementById('panelNuevoGalpon');
    const panelNuevaRaza = document.getElementById('panelNuevaRaza');
    if (panelLotesCerrados) panelLotesCerrados.style.display = 'none';
    if (panelNuevoLote && !esSupervisor) panelNuevoLote.style.display = 'none';
    if (panelNuevoGalpon) panelNuevoGalpon.style.display = 'none';
    if (panelNuevaRaza) panelNuevaRaza.style.display = 'none';
  }

  // Actualizamos las vistas
  actualizarSelectorGranja();
  renderGridGalpones();
  if (typeof renderDashboardResumen === 'function') renderDashboardResumen();
}

function seleccionarGranja(id){
  // Se compara como texto para que funcione con ids numéricos o uuid
  const elegida = granjas.find(x => String(x.id) === String(id));
  if (!elegida) return;
  granjaActual = elegida;
  loteActual = null;
  // Se cierran los formularios abiertos de la granja anterior
  ['panelNuevoLote', 'panelNuevoGalpon', 'panelLotesCerrados', 'panelDetalleCerrado'].forEach(idPanel => {
    const panel = document.getElementById(idPanel);
    if (panel) panel.style.display = 'none';
  });
  actualizarSelectorGranja();
  renderGridGalpones();
  volverAResumenDashboard();
  renderDashboardResumen();
  if (document.getElementById('tab-inventario').classList.contains('active')) { cerrarFormMovimiento(); renderInventario(); }
  // Si estaba dentro de un lote, vuelve a la lista de galpones; si no, se queda en la pestaña actual
  const enRegistros = document.getElementById('tab-registros').classList.contains('active');
  if (enRegistros) volverAGalpones();
}

function actualizarSelectorGranja(){
  const cont = document.getElementById('contenedorGranja');
  if (!cont) return;
    // BLINDAJE: Si no hay granja cargada aún, mostramos un mensaje de carga
  if (!granjaActual) {
    cont.innerHTML = granjas.length === 0 && rolActual === 'admin'
      ? `<h2>${esc((empresaDB && empresaDB.nombre) || 'Nueva empresa')}</h2>`
      : `<h2>Cargando granja...</h2>`;
    return;
  }
  if (rolActual === 'galponero' || granjas.length <= 1){
    // Galponero con galpones en varias granjas: en la lista dice "Mis galpones"; dentro del lote, la granja de ese lote
    const variasGranjas = rolActual === 'galponero' && new Set(galpones.map(x => String(x.granjaId))).size > 1;
    const enLote = document.body.classList.contains('en-lote');
    cont.innerHTML = `<h2>${esc(variasGranjas && !enLote ? 'Mis galpones' : granjaActual.nombre)}</h2>`;
  } else {
    cont.innerHTML = `<div style="position:relative; display:inline-block;">
      <select id="selectorGranja" onchange="seleccionarGranja(this.value)"
        style="appearance:none; -webkit-appearance:none; font-family:'Fraunces',serif; font-size:22px; font-weight:600;
        color:var(--texto); border:1px solid var(--borde); background:var(--blanco); border-radius:8px;
        padding:8px 40px 8px 14px; width:auto; cursor:pointer;">
        ${granjas.map(g => `<option value="${g.id}" ${g.id===granjaActual.id?'selected':''}>${esc(g.nombre)}</option>`).join('')}
      </select>
    </div>`;
  }
}

// ============================================================
//  GALPONES Y LOTES
// ============================================================
function renderGridGalpones(){
  const grid = document.getElementById('gridGalpones');
  if (!grid) return;
  const subG = document.getElementById('subGalpones');
  if (subG) subG.textContent = rolActual === 'galponero' ? 'Toca tu galpón para registrar el día.' : 'Toca un galpón para entrar a su lote, o inicia un lote nuevo.';
  grid.innerHTML = '';
  
  // Administrador y supervisor ven los galpones de la granja elegida;
  // el galponero ve todos los suyos (ya vienen filtrados por asignación)
  const visibles = (rolActual === 'galponero' || !granjaActual)
    ? galpones
    : galpones.filter(g => String(g.granjaId) === String(granjaActual.id));

  if (visibles.length === 0){
    grid.innerHTML = rolActual === 'galponero'
      ? '<div class="estado-vacio"><p>No tienes galpones asignados todavía. Contacta al administrador.</p></div>'
      : '<div class="estado-vacio"><p>Esta granja todavía no tiene galpones.' + (rolActual === 'admin' ? ' Usa "+ Agregar galpón".' : '') + '</p></div>';
    agregarTarjetaNuevoGalpon(grid);
    return;
  }

  // Galponero con galpones en varias granjas: se agrupan con el nombre de cada granja
  const idsGranjas = [...new Set(visibles.map(x => String(x.granjaId)))];
  const agrupar = rolActual === 'galponero' && idsGranjas.length > 1;
  const ordenGranja = id => { const i = granjas.findIndex(x => String(x.id) === id); return i < 0 ? 999 : i; };
  const ordenados = agrupar ? visibles.slice().sort((a, b) => ordenGranja(String(a.granjaId)) - ordenGranja(String(b.granjaId))) : visibles;
  let granjaPrevia = null;

  ordenados.forEach(galpon => {
    if (agrupar && String(galpon.granjaId) !== granjaPrevia){
      granjaPrevia = String(galpon.granjaId);
      const gr = granjas.find(x => String(x.id) === granjaPrevia);
      const titulo = document.createElement('div');
      titulo.className = 'titulo-grupo-granja';
      titulo.textContent = gr ? gr.nombre : 'Granja';
      grid.appendChild(titulo);
    }
    const lote = loteVigente(galpon.id);
    const div = document.createElement('div');
    div.className = 'card-galpon';

    if (lote){
      const aves = textoAves(lote);
      
      // Las alertas las ven administrador y supervisor
      const alertas = esStaff() ? evaluarAlertasLote(lote, obtenerMortalidadSerie(lote)) : [];
      const badgeAlerta = alertas.length ? `<span class="badge-alerta" title="${esc(alertas.join(' | '))}">⚠ Revisar (${alertas.length})</span>` : '';

      // Toda la tarjeta abre el lote
      div.style.cursor = 'pointer';
      div.setAttribute('role', 'button');
      div.tabIndex = 0;
      div.onclick = () => seleccionarLote(lote.id);
      div.onkeydown = e => { if (e.key === 'Enter') seleccionarLote(lote.id); };
      if (rolActual === 'galponero'){
        // Tarjeta compacta que parece un botón
        div.classList.add('card-boton');
        div.innerHTML = `<h4>${esc(galpon.nombre)}</h4>
          <div class="datos-galpon">
            <div><span class="pill ${esc(lote.tipo)}">${esc(nombreTipoLote(lote))}</span> · Raza: ${esc(lote.raza)}</div>
            <div>Lote ${lote.numero}${lote.tipo === 'engorde' ? ' · ' + NOMBRES_SEXO[sexoDeLote(lote)] : ''}</div>
            <div>Aves inicial: ${aves}</div>
            <div>Semana ${semanaDeGalpon(lote)}</div>
          </div>
          ${htmlAvesVivasTarjeta(lote)}
          ${htmlComoVaLote(lote)}`;
        if (_comoVa.abiertos[lote.id]) setTimeout(() => dibujarComoVaLote(lote.id), 0);
      } else {
        div.innerHTML = `<h4 class="cabecera-galpon">${esc(galpon.nombre)}${rolActual === 'admin' ? `<button type="button" class="btn-renombrar" title="Cambiar nombre" aria-label="Cambiar nombre del galpón" onclick="event.stopPropagation(); abrirRenombrarGalpon(${galpon.id})">✏️</button>` : ''}
            <button class="btn-secundario btn-historial" onclick="event.stopPropagation(); verHistorialGalpon(${galpon.id})">📊 Historial</button>
            <span class="flecha-galpon" aria-hidden="true">›</span></h4>
          ${badgeAlerta ? `<div style="margin:2px 0 6px;">${badgeAlerta}</div>` : ''}
          <div class="sub"><span class="pill ${esc(lote.tipo)}">${esc(nombreTipoLote(lote))}</span> · Lote ${lote.numero}${lote.tipo === 'engorde' ? ' · ' + NOMBRES_SEXO[sexoDeLote(lote)] : ''}</div>
          <div class="datos-con-vivas"><div class="sub">Raza: ${esc(lote.raza)}<br>Aves inicial: ${aves}<br>Semana ${semanaDeGalpon(lote)}</div>${htmlAvesVivasTarjeta(lote)}</div>
          ${htmlComoVaLote(lote)}
          ${htmlProyeccionLote(lote)}`;
        if (_comoVa.abiertos[lote.id]) setTimeout(() => dibujarComoVaLote(lote.id), 0);
        if (_proyAbiertos[lote.id]) div.classList.add('card-ancha');
      }
    } else {
      // Si no tiene lote, dependiendo del rol mostramos diferente info
      if (esStaff()) {
        div.innerHTML = `<h4 class="cabecera-galpon">${esc(galpon.nombre)}${rolActual === 'admin' ? `<button type="button" class="btn-renombrar" title="Cambiar nombre" aria-label="Cambiar nombre del galpón" onclick="event.stopPropagation(); abrirRenombrarGalpon(${galpon.id})">✏️</button>` : ''}
            ${lotesDeGalpon(galpon.id).length ? `<button class="btn-secundario btn-historial" onclick="verHistorialGalpon(${galpon.id})">📊 Historial</button>` : ''}</h4>
          <div class="sub">Sin lote activo</div>
          ${htmlUltimoLote(galpon.id)}
          <button id="btnNuevoLote-${galpon.id}" class="btn-nuevo-lote" onclick="toggleFormNuevoLote(${galpon.id})">+ Iniciar nuevo lote</button>`;
      } else {
        div.innerHTML = `<h4>${esc(galpon.nombre)}</h4>
          <div class="sub">Este galpón no tiene un lote vigente.</div>
          ${htmlUltimoLote(galpon.id)}`;
      }
    }
    grid.appendChild(div);
  });
  agregarTarjetaNuevoGalpon(grid);
}

// Al final de la lista: "+ Agregar galpón" (solo el administrador)
function agregarTarjetaNuevoGalpon(grid){
  if (rolActual !== 'admin' || !grid) return;
  const tarjeta = document.createElement('div');
  tarjeta.className = 'card-galpon tarjeta-agregar';
  tarjeta.innerHTML = '<button class="btn-secundario" onclick="toggleFormNuevoGalpon()">+ Agregar galpón</button>';
  grid.appendChild(tarjeta);
}
async function verDetalleLoteCerrado(id){
  if (!esStaff()) return;
  const g = lotes.find(x => x.id === id);
  if (!g) return;
  const galpon = galponDeLote(g);
  await cargarRegistrosDelLote(id);
  
  // Título dinámico
  document.getElementById('tituloDetalleCerrado').textContent = `${galpon ? galpon.nombre : ''} · Lote ${g.numero} · ${nombreTipoLote(g)} · Raza: ${g.raza}`;
  
  let filas = '';
  const entradas = registrosSimple[g.id] || {};
  const claves = Object.keys(entradas).sort(); // Ordena por fecha
  
  if (claves.length === 0){ 
    filas = '<div class="sub">No hay datos capturados para este lote.</div>'; 
  } else {
    let saldo = g.numInicial;
    const conHuevos = g.tipo === 'ponedora' || g.tipo === 'reproductora';
    filas = `<div class="tabla-scroll"><table class="tabla-semana">
      <tr>
        <th>Fecha</th><th>Mort.</th><th>Salida</th><th>Saldo aves</th>
        <th>Ing. alim</th><th>Cons. alim</th><th>Peso (g)</th>${conHuevos ? '<th>Postura</th>' : ''}<th>Medicinas</th>
      </tr>`;
    
    claves.forEach(key => {
      const d = entradas[key];
      saldo -= d.mort + (d.salida||0);
      
      let medHtml = '—';
      if (d.medicinas && d.medicinas.length) {
        medHtml = d.medicinas.map(m => `<span class="med-tag">${esc(m.nombre)} <span class="med-cant">${m.cantidad||0}</span></span>`).join(' ');
      }

      filas += `<tr>
        <td>${formatearFechaCorta(new Date(key+'T00:00:00'))}</td>
        <td>${d.mort}</td>
        <td>${d.salida||0}</td>
        <td>${saldo.toLocaleString('es')}</td>
        <td>${d.ing||0} kg</td>
        <td>${d.cons||0} kg</td>
        <td>${d.peso != null ? d.peso+' g' : '—'}</td>
        ${conHuevos ? `<td>${d.postura||0}</td>` : ''}
        <td>${medHtml}</td>
      </tr>`;
    });
    filas += '</table></div>';
  }

  // Liquidación guardada al cerrar el lote
  let liquidacion = '';
  const { data: liq } = await supabaseClient.from('liquidaciones').select('*').eq('lote_id', g.id).maybeSingle();
  if (liq && liq.resumen){
    const r = { ...liq.resumen, fecha_cierre: liq.fecha_cierre };
    liquidacion = `<div class="seccion-titulo">Liquidación (cerrado el ${esc(liq.fecha_cierre)})</div>
      <div class="kpis" style="margin-bottom:10px;">${htmlKpisEconomicos(r)}</div>${htmlResumenEconomico(r)}
      <div class="seccion-titulo">Registros diarios</div>`;
  }
  // Reabrir (solo administrador): por si faltó un gasto, una venta, etc.
  const botonReabrir = rolActual === 'admin'
    ? `<div class="rol-nota" style="margin:0 0 12px; display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap;">
        <span>¿Faltó registrar un gasto o una venta? Puedes reabrir el lote, corregir y volver a finalizarlo.</span>
        <button class="btn-secundario" onclick="reabrirLote(${g.id})">↺ Reabrir lote</button>
      </div>` : '';
  const botonPDF = `<div class="botones-fila" style="margin:0 0 12px;"><button onclick="descargarLiquidacionPDF(${g.id})">📄 Descargar liquidación en PDF</button></div>`;
  document.getElementById('contenidoDetalleCerrado').innerHTML = botonPDF + botonReabrir + liquidacion + filas;
  const panelDet = document.getElementById('panelDetalleCerrado');
  panelDet.style.display = 'block';
  if (typeof panelDet.scrollIntoView === 'function') panelDet.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function finalizarLote(){
  if (!loteActual || rolActual !== 'admin') return;
  const g = loteActual;
  const revisar = await revisionAntesDeFinalizar(g);
  if (!confirm('¿Finalizar este lote? Se guardará su liquidación (costos, ventas y rentabilidad) y ya no se podrá capturar ni editar nada más.'
    + (revisar.length ? '\n\nAntes de finalizar, revisa:\n' + revisar.map(t => '• ' + t).join('\n') : ''))) return;
  const { data, error } = await supabaseClient.rpc('finalizar_lote', { p_lote_id: g.id });
  if (error && funcionNoExiste(error)){
    mostrarToast('Para finalizar con liquidación, primero ejecuta en Supabase el archivo sql/08_costos_ventas_liquidacion.sql.', 'advertencia', 7000);
    return;
  }
  if (error){
    console.error(error);
    mostrarToast('No se pudo finalizar el lote: ' + mensajeError(error), 'error');
    return;
  }
  g.finalizado = true;
  g.semanaFinal = calcularSemanaDesdeIngreso(g.fechaIngreso);
  renderGridGalpones();
  volverAGalpones();
  const util = data ? num(data.utilidad) : 0;
  mostrarToast(`Lote finalizado. ${util >= 0 ? 'Utilidad' : 'Pérdida'}: ${fmtDinero(util)}. Quedó en el historial del galpón.`, 'exito', 8000);
  verHistorialGalpon(g.galponId);
}
// Lo que conviene revisar antes de cerrar un lote: la liquidación vale lo que valen los datos registrados
async function revisionAntesDeFinalizar(g){
  const items = [];
  try {
    await cargarRegistrosDelLote(g.id);
    const quedan = saldoAvesHasta(g, hoyISO()).total;
    if (quedan > 0) items.push(`Quedan ${fmtNum(quedan, 0)} aves en el saldo: registra su venta o su mortalidad.`);
    const [ventas, costos] = await Promise.all([
      supabaseClient.from('ventas_lote').select('tipo, peso_kg, cantidad').eq('lote_id', g.id),
      supabaseClient.from('costos_lote').select('categoria').eq('lote_id', g.id)
    ]);
    const vAves = (ventas.data || []).filter(v => v.tipo === 'aves' || v.tipo === 'descarte');
    if (g.tipo === 'engorde' && !ventas.error){
      if (!vAves.length) items.push('No hay ventas de aves registradas.');
      else if (vAves.some(v => !(num(v.peso_kg) > 0))) items.push('Hay ventas de aves sin los kg vendidos: sin ese dato la conversión final queda incompleta.');
    }
    if (!costos.error){
      const tiene = new Set((costos.data || []).map(x => x.categoria));
      const faltan = ['gas', 'cama', 'mano_obra', 'luz', 'transporte'].filter(k => !tiene.has(k)).map(k => CATEGORIAS_COSTO[k].toLowerCase());
      if (faltan.length) items.push(`Costos sin registrar: ${faltan.join(', ')}. Si los hubo, cárgalos para que la utilidad sea real.`);
    }
  } catch (e) { console.warn('Revisión antes de finalizar', e); }
  items.push('Haz un conteo físico de la bodega (Inventario > Movimientos > Ajuste por conteo) para que el alimento que sobra quede bien para el próximo lote.');
  items.push('Después de finalizar, descarga una copia de seguridad (Configuración > Respaldo y bitácora).');
  return items;
}

async function reabrirLote(id){
  if (rolActual !== 'admin') return;
  const g = lotes.find(x => x.id === id);
  if (!g) return;
  if (loteVigente(g.galponId)){
    mostrarToast('Este galpón ya tiene otro lote vigente; no se puede reabrir este lote.', 'advertencia', 6000);
    return;
  }
  const motivo = prompt(`¿Por qué se reabre el Lote ${g.numero}? (queda registrado en la bitácora)`, '');
  if (motivo === null) return;
  if (!motivo.trim()){ mostrarToast('Indica el motivo para reabrir el lote.', 'advertencia'); return; }
  const { error } = await supabaseClient.rpc('reabrir_lote', { p_lote_id: g.id, p_motivo: motivo.trim() });
  if (error && funcionNoExiste(error)){
    mostrarToast('Para reabrir lotes, primero ejecuta en Supabase el archivo sql/09_reabrir_lote.sql.', 'advertencia', 7000);
    return;
  }
  if (error){ mostrarToast('No se pudo reabrir: ' + mensajeError(error), 'error', 6000); return; }
  g.finalizado = false;
  g.semanaFinal = null;
  document.getElementById('panelDetalleCerrado').style.display = 'none';
  document.getElementById('panelLotesCerrados').style.display = 'none';
  renderGridGalpones();
  renderDashboardResumen();
  mostrarToast(`Lote ${g.numero} reabierto. Corrige lo que falte y vuelve a finalizarlo para generar la nueva liquidación.`, 'exito', 8000);
  await seleccionarLote(g.id);
}

// ============================================================
//  CARGAR REGISTROS DE UN LOTE DESDE SUPABASE
// ============================================================
async function cargarRegistrosDelLote(loteId) {
  try {
    const { data, error } = await supabaseClient
      .from('registros_diarios')
      .select(SELECT_REGISTRO)
      .eq('lote_id', loteId);

    if (error) throw error;

    registrosSimple[loteId] = {};
    data.forEach(reg => { registrosSimple[loteId][reg.fecha] = mapearRegistro(reg); });
    guardarCacheLocal();
  } catch (err) {
    console.error("❌ Error al cargar registros del lote:", err);
    // Sin internet seguimos con la copia local que ya teníamos
    if (!esErrorDeRed(err)) mostrarToast('Error al cargar el historial del lote.', 'error');
  }
}
async function seleccionarLote(id){
  const g = lotes.find(x => x.id === id);
  if (!g) return;
  if (loteActual && loteActual !== g) autoguardarTactil();
  const galpon = galponDeLote(g);

  if (g.finalizado){
    if (esStaff()) verDetalleLoteCerrado(id);
    return;
  }
  // El galponero puede tener galpones en varias granjas: la granja activa es la del lote que abre
  if (rolActual === 'galponero' && galpon){
    const granjaDelLote = granjas.find(x => String(x.id) === String(galpon.granjaId));
    if (granjaDelLote && granjaDelLote !== granjaActual){ granjaActual = granjaDelLote; actualizarSelectorGranja(); }
  }
  // Traemos los datos reales de la nube antes de mostrar la pantalla
  await cargarRegistrosDelLote(id);
  loteActual = g;
  semanaActual = semanaDeGalpon(g);   // ya viene contada desde 1
  actualizarEncabezados();

  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
  document.querySelectorAll('[data-tab="lotes"]').forEach(n => n.classList.add('active'));
  mostrarTab('registros', document.querySelector('[data-tab="lotes"]'));

  const esRepro = g.tipo === 'reproductora';
  document.getElementById('modoReproductora').style.display = 'none';
  document.getElementById('modoSimple').style.display = 'block';

  const aves = `${textoAves(g)} aves`;
  document.getElementById('infoLote').innerHTML = `${esc(galpon.nombre)} · Lote ${g.numero} · ${esc(etiquetaTipo(g))} · Raza: ${esc(g.raza)} · Ingreso: ${esc(g.fechaIngreso)} · Aves inicial: ${aves}${edadIngresoSem(g) ? ` · Ingresaron con ${edadIngresoSem(g)} semanas` : ''} · <b>Semana <span class="semana-num">${semanaActual}</span></b><span id="mortLoteCab">${htmlMortCabecera(g)}</span>`;

  // --- LÓGICA PARA MOSTRAR U OCULTAR LA VISTA TÁCTIL ---
  const vistaTactil = document.getElementById('vistaGalponeroTactil');
  const contenedorBotones = document.getElementById('botonesAccionTactil');
  const tablaSemanas = document.getElementById('semanasContainer');

  document.getElementById('loteNombreTituloSimple').textContent = `${galpon.nombre} — Lote ${g.numero} (${nombreTipoLote(g)})`;
  // Datos clave del lote en una línea (en el celular reemplaza a la barra superior)
  const compacta = document.getElementById('infoLoteCompacta');
  if (compacta){
    const ents = registrosSimple[g.id] || {};
    const vivas = Object.values(ents).reduce((v, e) => v - (e.mort || 0) - (e.salida || 0), g.numInicial || 0);
    compacta.textContent = `${g.raza} · ingresó ${fechaCorta(g.fechaIngreso)} · día ${diaDeVida(g, hoyISO())} · ${fmtNum(vivas, 0)} aves`;
  }

  if (rolActual === 'galponero') {
    if (tablaSemanas) tablaSemanas.style.display = 'none';
    if (contenedorBotones) contenedorBotones.style.display = 'flex';
    inicializarVistaTactil();
  } else {
    if (vistaTactil) vistaTactil.style.display = 'none';
    if (contenedorBotones) contenedorBotones.style.display = 'none';
    if (tablaSemanas) tablaSemanas.style.display = 'block';
    // La misma tabla tipo papel para engorde, ponedora y reproductora
    renderizarSemanas();
  }
  aplicarRol();
  mostrarPestanaLote('registros');
  cerrarFormEconomia();
  cargarEconomiaLote();
  renderCopilotoLote();
  cerrarFormIncubacion();
  cargarIncubaciones();
  cargarSecciones(g);
}

function actualizarEncabezados(){
  document.querySelectorAll('.semana-num').forEach(el => el.textContent = semanaActual);
}
// ============================================================
//  TOGGLES DE FORMULARIOS
// ============================================================
function toggleFormNuevoGalpon(){
  if (rolActual !== 'admin') return;
  const panel = document.getElementById('panelNuevoGalpon');
  panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
  document.getElementById('ngNombre').value = '';
}

async function crearGalpon(){
  if (rolActual !== 'admin' || !granjaActual) return;
  const nombre = document.getElementById('ngNombre').value.trim();
  if (!nombre){ mostrarToast('Ponle un nombre al galpón.', 'advertencia'); return; }
  const { data, error } = await supabaseClient
    .from('galpones')
    .insert([{ nombre, granja_id: granjaActual.id }])
    .select()
    .single();
  if (error){
    console.error(error);
    mostrarToast('No se pudo crear el galpón: ' + mensajeError(error), 'error');
    return;
  }
  galpones.push({ ...data, granjaId: data.granja_id });
  document.getElementById('panelNuevoGalpon').style.display = 'none';
  renderGridGalpones();
  guardarCacheLocal();
  mostrarToast(`Galpón "${nombre}" agregado.`, 'exito');
}

// Devuelve el id de la raza en la base; si no existe, la crea (solo admin)
async function obtenerOCrearRaza(nombre, tipo){
  const existente = razasDB.find(r => r.nombre.toLowerCase() === nombre.toLowerCase());
  if (existente) return existente.id;
  const guia = guiasRaza[nombre];
  const { data, error } = await supabaseClient
    .from('razas')
    .insert([{
      nombre,
      tipo_crianza: tipo,
      guia_semanas: guia ? guia.semanas : null,
      plan_manejo: guia ? guia.manejo : null
    }])
    .select()
    .single();
  if (error) throw error;
  razasDB.push(data);
  if (!guiasRaza[nombre]) guiasRaza[nombre] = { tipo, semanas: {}, manejo: [] };
  return data.id;
}

function galponesDisponibles(){
  return galpones.filter(g => String(g.granjaId) === String(granjaActual.id) && !loteVigente(g.id));
}

function actualizarSelectRazas(){
  const tipo = document.getElementById('nlTipo').value;
  const select = document.getElementById('nlRaza');
  const razasDelTipo = Object.keys(guiasRaza).filter(nombre => guiasRaza[nombre].tipo === tipo && !esGuiaPropia(nombre));
  select.innerHTML = razasDelTipo.map(r => `<option value="${esc(r)}">${esc(r)}</option>`).join('')
    + `<option value="__otra__">Otra raza...</option>`;
  document.getElementById('nlRazaOtra').style.display = 'none';
}

function toggleFormNuevoLote(galponId){
  if (!esStaff()) return;
  const panel = document.getElementById('panelNuevoLote');
  const abrir = panel.style.display === 'none';
  panel.style.display = abrir ? 'block' : 'none';
  if (!abrir) return;

  actualizarCamposNuevoLote();
  const noche = document.getElementById('nlNoche'); if (noche) noche.checked = false;
  actualizarAvisoNoche();
  _galponParaNuevoLote = galponId || null;
  const campoSelect = document.getElementById('campoSelectGalpon');
  const campoNombre = document.getElementById('campoNombreGalpon');

  if (_galponParaNuevoLote){
    const galpon = galpones.find(g => g.id === _galponParaNuevoLote);
    const numeroSiguiente = siguienteNumeroLote(galpon.id);
    document.getElementById('tituloNuevoLote').textContent = `Iniciar lote ${numeroSiguiente} — ${galpon.nombre}`;
    campoSelect.style.display = 'none';
    campoNombre.style.display = 'block';
    document.getElementById('nlGalpon').value = galpon.nombre;
  } else {
    document.getElementById('tituloNuevoLote').textContent = 'Iniciar lote nuevo';
    campoNombre.style.display = 'none';
    campoSelect.style.display = 'block';
    const disponibles = galponesDisponibles();
    const select = document.getElementById('nlGalponId');
    if (disponibles.length === 0){
      select.innerHTML = '<option value="">No hay galpones disponibles</option>';
      mostrarToast('No hay galpones libres.', 'advertencia');
    } else {
      select.innerHTML = disponibles.map(g => `<option value="${g.id}">${g.nombre}</option>`).join('');
    }
  }
  actualizarNumeroNuevoLote();
}

// Muestra los campos según el tipo de crianza y el sexo del lote.
// soloSexo = true cuando solo cambió el sexo (no se recarga la lista de razas)
function actualizarCamposNuevoLote(soloSexo){
  const tipo = formularioDe(document.getElementById('nlTipo').value);
  const sexo = sexoNuevoLote();
  // Ponedora (hembras) y reproductora (mixto) tienen el sexo definido; el resto lo elige
  document.getElementById('campoSexoLote').style.display = ['ponedora', 'reproductora'].includes(tipo) ? 'none' : 'block';
  // Edad al ingreso: pollitas que llegan criadas (ponedoras y reproductoras)
  const campoEdad = document.getElementById('campoEdadIngreso');
  if (campoEdad) campoEdad.style.display = ['ponedora', 'reproductora'].includes(tipo) ? 'block' : 'none';
  const doble = sexo === 'mixto';
  document.getElementById('nlAvesSimple').style.display = doble ? 'none' : 'flex';
  document.getElementById('nlAvesDoble').style.display = doble ? 'flex' : 'none';
  const labelAves = document.querySelector('#nlAvesSimple .campo label');
  if (labelAves) labelAves.textContent = sexo === 'machos' ? 'Número de machos' : (tipo === 'ponedora' || sexo === 'hembras' ? 'Número de hembras' : 'Número de aves');
  if (!soloSexo) actualizarSelectRazas();
}

function sexoNuevoLote(){
  const tipo = formularioDe(document.getElementById('nlTipo').value);
  if (tipo === 'ponedora') return 'hembras';
  if (tipo === 'reproductora') return 'mixto';
  return document.getElementById('nlSexo').value || 'mixto';
}

// Llegada de tarde o de noche: muestra desde qué día se cuenta el día 1
function actualizarAvisoNoche(){
  const aviso = document.getElementById('nlNocheAviso');
  if (!aviso) return;
  const f = document.getElementById('nlFecha').value || hoyISO();
  aviso.textContent = document.getElementById('nlNoche')?.checked
    ? `Día 1: ${fechaCortaDia(fechaMasDias(f, 1))}. Lo de esta noche (alimento, alguna baja) se anota ese día.`
    : `Día 1: ${fechaCortaDia(f)}, el mismo día que llegan.`;
}

async function crearLote(){
  if (!esStaff()) return;
  const tipo = document.getElementById('nlTipo').value;
  const sexo = sexoNuevoLote();
  const esRepro = sexo === 'mixto';   // usa los campos de hembras + machos
  // Si llegaron de tarde o de noche, ese día no cuenta: el día 1 es el día siguiente
  const fechaLlegada = document.getElementById('nlFecha').value || hoyISO();
  const deNoche = !!document.getElementById('nlNoche')?.checked;
  const fechaIngreso = deNoche ? fechaMasDias(fechaLlegada, 1) : fechaLlegada;

  // Obtenemos el ID del galpón
  let galponId;
  if (_galponParaNuevoLote) {
    galponId = _galponParaNuevoLote;
  } else {
    const selectVal = document.getElementById('nlGalponId').value;
    if (!selectVal) { mostrarToast('Elige un galpón primero.', 'advertencia'); return; }
    galponId = parseInt(selectVal);
  }

  // Obtenemos la Raza seleccionada
  let razaSeleccionada = document.getElementById('nlRaza').value;
  if (razaSeleccionada === '__otra__') {
    razaSeleccionada = document.getElementById('nlRazaOtra').value.trim();
    if (!razaSeleccionada) { mostrarToast('Escribe el nombre de la raza nueva.', 'advertencia'); return; }
  }
  if (!razaSeleccionada) { mostrarToast('Elige una raza.', 'advertencia'); return; }

  // Capturamos los números de aves
  let numH = 0, numM = 0;
  if (esRepro) {
    numH = parseInt(document.getElementById('nlNumHembras').value) || 0;
    numM = parseInt(document.getElementById('nlNumMachos').value) || 0;
  } else {
    const n = parseInt(document.getElementById('nlNumAves').value) || 0;
    if (sexo === 'machos') numM = n; else numH = n;
  }
  if (sexo === 'mixto' && (numH <= 0 || numM <= 0)) { mostrarToast('En un lote mixto indica cuántas hembras y cuántos machos ingresan.', 'advertencia'); return; }
  if (numH + numM <= 0) { mostrarToast('Ingresa el número de aves.', 'advertencia'); return; }
  if (fechaLlegada > hoyISO()) { mostrarToast('La fecha de ingreso no puede ser futura.', 'advertencia'); return; }
  const edadIngreso = ['ponedora', 'reproductora'].includes(formularioDe(tipo)) ? (parseInt(document.getElementById('nlEdadIngreso').value) || 0) : 0;
  if (edadIngreso < 0 || edadIngreso > 120) { mostrarToast('La edad al ingreso debe estar entre 0 y 120 semanas.', 'advertencia'); return; }

  const precioAve = parseFloat(document.getElementById(esRepro ? 'nlPrecioAveRepro' : 'nlPrecioAve').value);

  // Número de lote: el siguiente al mayor que tenga ese galpón
  const numeroLote = siguienteNumeroLote(galponId);

  try {
    // Busca la raza en Supabase (o la crea si es nueva)
    const razaId = await obtenerOCrearRaza(razaSeleccionada, tipo);

    // Insertamos el lote en Supabase
    const { data, error } = await supabaseClient
      .from('lotes')
      .insert([{
        galpon_id: galponId,
        raza_id: razaId,
        numero_lote: numeroLote,
        fecha_ingreso: fechaIngreso,
        aves_iniciales_h: numH,
        aves_iniciales_m: numM,
        sexo,
        ...(edadIngreso > 0 ? { edad_ingreso_semanas: edadIngreso } : {}),
        precio_ave: isNaN(precioAve) ? null : precioAve,
        finalizado: false
      }])
      .select();

    if (error) throw error;

    mostrarToast(deNoche ? `Lote ${numeroLote} creado. Como llegaron de noche, el día 1 es el ${fechaCortaDia(fechaIngreso)}: lo de esta noche se anota en ese registro.` : `Lote ${numeroLote} creado y guardado en la nube.`, 'exito', deNoche ? 8000 : 4000);
    
    // Recargamos los datos desde Supabase para que aparezca el lote nuevo
    await cargarDatosDesdeNube();
    
    document.getElementById('panelNuevoLote').style.display = 'none';
    
    // Si se creó correctamente, abrimos el lote
    if (data && data.length > 0) {
      seleccionarLote(data[0].id);
    }

  } catch (err) {
    console.error("Error creando lote:", err);
    mostrarToast('No se pudo crear el lote: ' + mensajeError(err), 'error');
  }
}

// ============================================================
//  REPRODUCTORAS
// ============================================================
function renderizarSemana(){
  const g = loteActual;
  const datos = semanas[semanaActual];
  const cuerpo = document.getElementById('filasSemana');
  if (!cuerpo || !datos) return;
  cuerpo.innerHTML = '';
  let saldoH = datos.saldoHInicial, saldoM = datos.saldoMInicial, saldoAlim = datos.saldoAlimInicial;
  let totMortH=0, totMortM=0, totIng=0, totCons=0, totFer=0, totCom=0, totExt=0, totRot=0;
  let hayHoyPendiente = false;
  const conFecha = g && esFechaCalculable(g.fechaIngreso);

  datos.dias.forEach((d, i) => {
    const tr = document.createElement('tr');
    const diaTxt = conFecha ? formatearFechaCorta(fechaDelDia(g.fechaIngreso, semanaActual, i)) : diasSemana[i];
    if (d.estado === 'guardado'){
      saldoH -= d.mortH + (d.salidaH||0); saldoM -= d.mortM + (d.salidaM||0); saldoAlim += d.ing - d.cons;
      const totalHuevosDia = d.fer + d.com + d.ext + d.rot;
      const pct = saldoH > 0 ? ((totalHuevosDia/saldoH)*100).toFixed(1)+'%' : '—';
      tr.className = 'fila-bloqueada';
      tr.innerHTML = `<td><span class="dia-label">🔒 ${diaTxt}</span></td>
        <td>${d.mortH}</td><td>${saldoH.toLocaleString('es')}</td><td>${d.mortM}</td><td>${saldoM.toLocaleString('es')}</td>
        <td>${d.ing}</td><td>${d.cons}</td><td>${saldoAlim.toLocaleString('es')}</td>
        <td>${d.fer}</td><td>${d.com}</td><td>${d.ext}</td><td>${d.rot}</td><td>${totalHuevosDia}</td><td>${pct}</td>`;
      totMortH+=d.mortH; totMortM+=d.mortM; totIng+=d.ing; totCons+=d.cons;
      totFer+=d.fer; totCom+=d.com; totExt+=d.ext; totRot+=d.rot;
    } else if (d.estado === 'hoy'){
      const fecha = conFecha ? fechaDelDia(g.fechaIngreso, semanaActual, i) : null;
      const bloqueadoPorFecha = conFecha && esFuturo(fecha);
      if (bloqueadoPorFecha){
        tr.className = 'fila-futuro';
        tr.innerHTML = `<td>${diaTxt}</td><td colspan="13">Aún no llega esta fecha</td>`;
      } else {
        hayHoyPendiente = true;
        const etiqueta = conFecha && !esHoy(fecha) ? 'ATRASADO' : 'HOY';
        tr.className = 'fila-hoy';
        tr.innerHTML = `<td>${diaTxt} — ${etiqueta}</td><td colspan="13">Pendiente de capturar — usa el formulario de abajo</td>`;
      }
    } else {
      tr.className = 'fila-futuro';
      tr.innerHTML = `<td>${diaTxt}</td>` + '<td>—</td>'.repeat(13);
    }
    cuerpo.appendChild(tr);
  });

  document.getElementById('totMortH').textContent = totMortH;
  document.getElementById('totMortM').textContent = totMortM;
  document.getElementById('totIng').textContent = totIng.toLocaleString('es');
  document.getElementById('totCons').textContent = totCons.toLocaleString('es');
  document.getElementById('totFer').textContent = totFer.toLocaleString('es');
  document.getElementById('totCom').textContent = totCom.toLocaleString('es');
  document.getElementById('totExt').textContent = totExt.toLocaleString('es');
  document.getElementById('totRot').textContent = totRot.toLocaleString('es');
  const totalHuevosSem = totFer+totCom+totExt+totRot;
  document.getElementById('totHuevosSem').textContent = totalHuevosSem.toLocaleString('es');
  document.getElementById('pctSem').textContent = saldoH > 0 ? ((totalHuevosSem/saldoH)*100).toFixed(1)+'%' : '—';

  document.getElementById('panelHoy').style.display = hayHoyPendiente ? 'block' : 'none';
  document.getElementById('formHoy').style.display = 'none';
  document.getElementById('btnAbrirHoy').style.display = 'inline-flex';

  window._saldoHActual = saldoH;
  window._saldoMActual = saldoM;
  window._saldoAlimActual = saldoAlim;
}

function abrirFormHoy(){
  document.getElementById('formHoy').style.display = 'block';
  document.getElementById('btnAbrirHoy').style.display = 'none';
  calcular();
}

function guardarHoy(){
  const mortH = [...document.querySelectorAll('.mortH')].reduce((s,i)=> s + (parseFloat(i.value)||0), 0);
  const mortM = [...document.querySelectorAll('.mortM')].reduce((s,i)=> s + (parseFloat(i.value)||0), 0);
  const salidaH = parseFloat(document.getElementById('salidaH').value) || 0;
  const salidaM = parseFloat(document.getElementById('salidaM').value) || 0;
  const ing = parseFloat(document.getElementById('ingAlim').value) || 0;
  const cons = parseFloat(document.getElementById('consAlim').value) || 0;
  const fer = parseFloat(document.getElementById('fer').value) || 0;
  const com = parseFloat(document.getElementById('com').value) || 0;
  const ext = parseFloat(document.getElementById('ext').value) || 0;
  const rot = parseFloat(document.getElementById('rot').value) || 0;

  const datos = semanas[semanaActual];
  const idx = datos.dias.findIndex(d => d.estado === 'hoy');
  datos.dias[idx] = { estado:'guardado', mortH, mortM, salidaH, salidaM, ing, cons, fer, com, ext, rot };
  if (idx + 1 < datos.dias.length) datos.dias[idx+1].estado = 'hoy';

  renderizarSemana();
  mostrarToast('Registro guardado y bloqueado.', 'exito');
}

function cambiarSemana(delta){
  const g = loteActual;
  if (g && g.tipo !== 'reproductora') return;
  const destino = semanaActual + delta;
  if (destino === 37 && !semanas[37]){
    semanas[37] = semanaVacia(window._saldoHActual, window._saldoMActual, window._saldoAlimActual);
    semanaActual = 37;
  } else if (semanas[destino]){
    semanaActual = destino;
  } else {
    mostrarToast('No hay más semanas.', 'info');
    return;
  }
  actualizarEncabezados();
  renderizarSemana();
}

function calcular(){
  let totalSaldoH = 0, totalSaldoM = 0;

  document.querySelectorAll('#tablaSeccionesHoy tr').forEach(fila => {
    const inputH = fila.querySelector('.mortH');
    const inputM = fila.querySelector('.mortM');
    if (!inputH || !inputM) return;
    const saldoAntH = parseFloat(inputH.dataset.saldoant) || 0;
    const mortH = parseFloat(inputH.value) || 0;
    const saldoH = saldoAntH - mortH;
    const celdaH = fila.querySelector('.saldoH');
    if (celdaH) celdaH.textContent = saldoH.toLocaleString('es');
    totalSaldoH += saldoH;

    const saldoAntM = parseFloat(inputM.dataset.saldoant) || 0;
    const mortM = parseFloat(inputM.value) || 0;
    const saldoM = saldoAntM - mortM;
    const celdaM = fila.querySelector('.saldoM');
    if (celdaM) celdaM.textContent = saldoM.toLocaleString('es');
    totalSaldoM += saldoM;
  });

  const totalSaldoHEl = document.getElementById('totalSaldoH');
  const totalSaldoMEl = document.getElementById('totalSaldoM');
  if (totalSaldoHEl) totalSaldoHEl.textContent = totalSaldoH.toLocaleString('es');
  if (totalSaldoMEl) totalSaldoMEl.textContent = totalSaldoM.toLocaleString('es');

  const saldoAnteriorAlim = window._saldoAlimActual || 0;
  const ing = parseFloat(document.getElementById('ingAlim')?.value) || 0;
  const cons = parseFloat(document.getElementById('consAlim')?.value) || 0;
  const saldoAlimEl = document.getElementById('saldoAlim');
  if (saldoAlimEl) saldoAlimEl.value = (saldoAnteriorAlim + ing - cons).toLocaleString('es') + ' kg';

  const fer = parseFloat(document.getElementById('fer')?.value) || 0;
  const com = parseFloat(document.getElementById('com')?.value) || 0;
  const ext = parseFloat(document.getElementById('ext')?.value) || 0;
  const rot = parseFloat(document.getElementById('rot')?.value) || 0;
  const total = fer + com + ext + rot;
  const totalHuevosEl = document.getElementById('totalHuevos');
  const pctHuevosEl = document.getElementById('pctHuevos');
  if (totalHuevosEl) totalHuevosEl.value = total.toLocaleString('es');
  const pct = totalSaldoH > 0 ? ((total / totalSaldoH) * 100).toFixed(1) : '0.0';
  if (pctHuevosEl) pctHuevosEl.value = pct + '%';
}
// ============================================================
//  MODO SIMPLE - VISTA DE SEMANAS COLAPSABLES
// ============================================================
// Columnas del resumen semanal según el tipo de crianza (movil: las que se ven en el celular)
function columnasSemana(g){
  const postura = g.tipo === 'ponedora' || g.tipo === 'reproductora';
  return postura ? [
    { k: 'mort', t: 'Mortalidad', movil: true },
    { k: 'saldo', t: 'Saldo aves', movil: true, destacado: true },
    { k: 'cons', t: 'Alimento (sacos)', movil: true },
    { k: 'gave', t: 'g/ave/día' },
    { k: 'huevos', t: 'Huevos' },
    { k: 'postura', t: 'Postura %', movil: true },
    { k: 'peso', t: 'Peso (g)' }
  ] : [
    { k: 'mort', t: 'Mortalidad', movil: true },
    { k: 'salida', t: 'Salida/venta' },
    { k: 'saldo', t: 'Saldo aves', movil: true, destacado: true },
    { k: 'cons', t: 'Alimento (sacos)', movil: true },
    { k: 'gave', t: 'g/ave/día' },
    { k: 'peso', t: 'Peso (g)', movil: true }
  ];
}
let _verTodasLasSemanas = {};          // loteId → true para ver también las semanas antiguas
const SEMANAS_VISIBLES = 8;

// Arma los días de una semana con el saldo de aves (total y hembras) de cada día
function calcularSemanasLote(g){
  const entradas = registrosSimple[g.id] || {};
  const ingreso = new Date(g.fechaIngreso + 'T00:00:00');
  const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
  const diasTotales = Math.max(0, Math.floor((hoy - ingreso) / 86400000) + 1);
  const semanasMostrar = Math.max(Math.ceil(diasTotales / 7), 2);
  let saldo = g.numInicial, saldoH = g.tipo === 'reproductora' ? (g.numInicialH || 0) : g.numInicial;
  let saco = 40;   // tamaño de saco de referencia para lo registrado solo en kg
  const semanas = [];
  for (let s = 0; s < semanasMostrar; s++){
    const sem = { num: s + 1, dias: [], mort: 0, salida: 0, cons: 0, sacos: 0, huevos: 0, avesDia: 0, avesDiaH: 0, peso: null, pendiente: false, gaveSuma: 0, gaveN: 0 };
    for (let d = 0; d < 7; d++){
      const numDia = s * 7 + d + 1;
      const fecha = new Date(ingreso); fecha.setDate(ingreso.getDate() + numDia - 1);
      const key = fechaISO(fecha);
      const e = entradas[key];
      const inicio = saldo;
      let estado = 'futuro', data = null;
      if (e && e.soloVentas){
        sem.salida += e.salida || 0; saldo -= e.salida || 0; saldoH -= g.tipo === 'reproductora' ? 0 : (e.salida || 0);
      }
      if (e && !e.soloVentas){
        estado = 'guardado'; data = e;
        sem.mort += e.mort || 0; sem.salida += e.salida || 0; sem.cons += num(e.cons); sem.sacos += sacosDeEntrada(e, saco);
        (e.consumos || []).forEach(c => { if (c.kg_por_saco) saco = num(c.kg_por_saco); });
        if (inicio > 0 && num(e.cons) > 0){ sem.gaveSuma += num(e.cons) * 1000 / inicio; sem.gaveN++; }
        const huevos = (e.huevoComercial || 0) + (e.huevoFertil || 0) + (e.huevoExtra || 0) + (e.huevoRoto || 0);
        sem.huevos += huevos;
        if (huevos > 0 || g.tipo !== 'engorde'){ sem.avesDia += inicio; sem.avesDiaH += saldoH; }
        saldo -= (e.mort || 0) + (e.salida || 0);
        saldoH -= g.tipo === 'reproductora' ? (e.mortH || 0) : (e.mort || 0) + (e.salida || 0);
        if (e.peso != null) sem.peso = e.peso;
      } else if (fecha <= hoy){
        estado = fecha.getTime() === hoy.getTime() ? 'hoy' : 'atrasado';
        sem.pendiente = true;
      }
      sem.dias.push({ numDia, fecha, fechaTxt: formatearFechaCorta(fecha), key, estado, data, saldoAcumulado: saldo, saldoInicio: inicio, saldoH });
    }
    sem.saldo = saldo;
    sem.futura = sem.dias.every(d => d.estado === 'futuro');
    sem.gave = sem.gaveN ? sem.gaveSuma / sem.gaveN : null;
    sem.posturaPct = sem.avesDiaH > 0 && sem.huevos > 0 ? 100 * sem.huevos / sem.avesDiaH : null;
    semanas.push(sem);
  }
  return semanas;
}

// Sacos de alimento de un día: los registrados en sacos, y lo registrado en kg convertido al tamaño de su saco
function sacosDeEntrada(e, sacoRef){
  if (e.consumos && e.consumos.length){
    return e.consumos.reduce((a, c) => {
      if (c.sacos != null && num(c.sacos) > 0) return a + num(c.sacos);
      const p = productoPorId(c.producto_id);
      const t = num(c.kg_por_saco) || (p && num(p.kg_por_saco)) || sacoRef || 40;
      return a + num(c.cantidad) / t;
    }, 0);
  }
  return num(e.cons) / (sacoRef || 40);
}

function valorColumnaSemana(c, s){
  switch (c.k){
    case 'mort': return fmtNum(s.mort, 0);
    case 'salida': return fmtNum(s.salida, 0);
    case 'saldo': return fmtNum(s.saldo, 0);
    case 'cons': return s.sacos ? `<span title="${fmtNum(s.cons, 0)} kg">${fmtNum(s.sacos, s.sacos >= 100 ? 0 : 1)}</span>` : '—';
    case 'gave': return s.gave != null ? fmtNum(s.gave, 0) : '—';
    case 'huevos': return s.huevos ? fmtNum(s.huevos, 0) : '—';
    case 'postura': return s.posturaPct != null ? fmtNum(s.posturaPct, 1) : '—';
    case 'peso': return s.peso != null ? fmtNum(s.peso, 0) : '—';
  }
  return '';
}

function renderizarSemanas() {
  const g = loteActual;
  if (!esFechaCalculable(g.fechaIngreso)) return;
  renderCalendarioManejo(g);
  const cabMort = document.getElementById('mortLoteCab');
  if (cabMort) cabMort.innerHTML = htmlMortCabecera(g);
  const container = document.getElementById('semanasContainer');
  if (!container) return;
  container.classList.add('semanas-v2');

  const cols = columnasSemana(g);
  const nMovil = cols.filter(c => c.movil).length;
  container.style.setProperty('--cols-pc', `118px repeat(${cols.length}, minmax(0, 1fr)) 96px 22px`);
  container.style.setProperty('--cols-movil', `46px repeat(${nMovil}, minmax(0, 1fr)) 14px`);
  const celda = (c, html) => `<span class="sem-celda col-${c.k}${c.movil ? '' : ' solo-pc'}${c.destacado ? ' destacado' : ''}">${html}</span>`;

  const semanas = calcularSemanasLote(g);
  // En lotes largos se muestran las últimas semanas; las anteriores, a pedido
  const ocultas = !_verTodasLasSemanas[g.id] && semanas.length > SEMANAS_VISIBLES + 2 ? semanas.length - SEMANAS_VISIBLES : 0;
  const off = edadIngresoSem(g);

  let html = `<div class="sem-fila sem-enc"><span class="sem-celda col-semana">Semana</span>${cols.map(c => celda(c, c.t)).join('')}<span class="sem-celda solo-pc"></span><span class="sem-celda"></span></div>`;
  if (ocultas){
    html += `<button type="button" class="ver-semanas-anteriores" onclick="verTodasLasSemanas(true)">▲ Ver las semanas ${1 + off} a ${ocultas + off} (${ocultas} semanas anteriores)</button>`;
  } else if (_verTodasLasSemanas[g.id] && semanas.length > SEMANAS_VISIBLES + 2){
    html += `<button type="button" class="ver-semanas-anteriores" onclick="verTodasLasSemanas(false)">▼ Mostrar solo las últimas ${SEMANAS_VISIBLES} semanas</button>`;
  }
  semanas.slice(ocultas).forEach(s => {
    const badge = s.futura ? ['futura', 'Próxima'] : s.pendiente ? ['pendiente', 'Pendiente'] : ['completa', 'Completa'];
    const vista = _vistaSemanaActual[s.num] || 'tabla';
    html += `<div class="semana-item${_semanaExpandida === s.num ? ' expandida' : ''}" id="semana-item-${s.num}">
      <div class="sem-fila sem-cab" onclick="toggleSemana(${s.num})">
        <span class="sem-celda col-semana semana-titulo ${badge[0]}"><span class="txt-semana">Semana </span>${s.num + off}</span>
        ${cols.map(c => celda(c, valorColumnaSemana(c, s))).join('')}
        <span class="sem-celda solo-pc"><span class="semana-badge ${badge[0]}">${badge[1]}</span></span>
        <span class="sem-celda flecha">▼</span>
      </div>
      <div class="semana-contenido">
        <div class="sub">
          <span>${s.dias.filter(d => d.estado === 'guardado').length} de 7 días registrados</span>
          <button class="toggle-vista-semana" onclick="cambiarVistaSemana(${s.num}, event)">${vista === 'tabla' ? '📇 Ver tarjetas' : '📊 Ver tabla'}</button>
        </div>
        <div class="tabla-scroll"><div id="semana-${s.num}-contenido"></div></div>
      </div>
    </div>`;
  });

  // Totales del lote
  const tot = { mort: 0, salida: 0, cons: 0, sacos: 0, huevos: 0, avesDiaH: 0, gaveSuma: 0, gaveN: 0, peso: null };
  semanas.forEach(s => {
    tot.mort += s.mort; tot.salida += s.salida; tot.cons += s.cons; tot.sacos += s.sacos; tot.huevos += s.huevos; tot.avesDiaH += s.avesDiaH;
    tot.gaveSuma += s.gaveSuma; tot.gaveN += s.gaveN; if (s.peso != null) tot.peso = s.peso;
  });
  tot.saldo = semanas.length ? semanas[semanas.length - 1].saldo : g.numInicial;
  tot.gave = tot.gaveN ? tot.gaveSuma / tot.gaveN : null;
  tot.posturaPct = tot.avesDiaH > 0 && tot.huevos > 0 ? 100 * tot.huevos / tot.avesDiaH : null;
  html += `<div class="sem-fila totales-v2"><span class="sem-celda col-semana">Total</span>${cols.map(c => celda(c, valorColumnaSemana(c, tot))).join('')}<span class="sem-celda solo-pc"></span><span class="sem-celda"></span></div>`;
  container.innerHTML = html;

  semanas.slice(ocultas).forEach(s => {
    const div = document.getElementById(`semana-${s.num}-contenido`);
    if (!div || _semanaExpandida !== s.num) return;   // solo se dibuja el detalle de la semana abierta
    if ((_vistaSemanaActual[s.num] || 'tabla') === 'tabla') renderSemanaTabla(div, s.dias, g);
    else renderSemanaTarjetas(div, s.dias, g);
  });
}

function verTodasLasSemanas(si){
  if (!loteActual) return;
  _verTodasLasSemanas[loteActual.id] = !!si;
  renderizarSemanas();
}

// Detalle de un día para la tabla y las tarjetas
function datosDiaTexto(d, g){
  const e = d.data;
  const postura = g.tipo === 'ponedora' || g.tipo === 'reproductora';
  const mixto = sexoDeLote(g) === 'mixto';
  const huevos = (e.huevoComercial || 0) + (e.huevoFertil || 0) + (e.huevoExtra || 0) + (e.huevoRoto || 0);
  const base = g.tipo === 'reproductora' ? d.saldoH : d.saldoInicio;
  return {
    mort: mixto && (e.mortM || 0) > 0 ? `${e.mort} <small>(${e.mortH || 0} H · ${e.mortM} M)</small>` : String(e.mort || 0),
    alimento: (e.consumos && e.consumos.length)
      ? e.consumos.map(c => `<div>${esc(textoCantidadConsumo(c))} <span class="sub-dato">${esc(c.nombre)}</span></div>`).join('')
      : (num(e.cons) > 0 ? `${fmtNum(e.cons)} kg` : '—'),
    gave: d.saldoInicio > 0 && num(e.cons) > 0 ? fmtNum(num(e.cons) * 1000 / d.saldoInicio, 0) : '—',
    agua: e.agua != null && num(e.agua) > 0 ? fmtNum(e.agua) : '—',
    peso: e.peso ? `${fmtNum(e.peso, 0)}${e.uniformidad != null ? ` <small>U ${e.uniformidad}%</small>` : ''}` : '—',
    huevos: postura ? (huevos ? fmtNum(huevos, 0) + (g.tipo === 'reproductora' && e.huevoFertil ? ` <small>${fmtNum(e.huevoFertil, 0)} fért.</small>` : '') : '0') : '',
    pct: postura && base > 0 ? fmtNum(100 * huevos / base, 1) + ' %' : '—',
    pesoHuevo: e.pesoHuevo ? fmtNum(e.pesoHuevo, 1) : '—',
    med: e.medicinas && e.medicinas.length ? e.medicinas.map(m => `<span class="med-tag">${esc(m.nombre)} <span class="med-cant">${fmtNum(m.cantidad, 2)}</span></span>`).join(' ') : '—'
  };
}

function renderSemanaTabla(container, dias, g) {
  const postura = g.tipo === 'ponedora' || g.tipo === 'reproductora';
  const nCols = 10 + (postura ? 3 : 0);
  let html = `<table class="tabla-semana"><tr>
    <th>Día</th><th>Fecha</th><th>Mortalidad</th><th>Salida</th><th>Saldo aves</th><th>Alimento</th><th>g/ave</th><th>Agua (L)</th><th>Peso (g)</th>
    ${postura ? '<th>Huevos</th><th>Postura</th><th>Peso huevo</th>' : ''}<th>Medicina</th></tr>`;
  let tMort = 0, tSal = 0, tCons = 0, tSacos = 0, tAgua = 0, tHuevos = 0;
  const off = edadIngresoDias(g);
  dias.forEach(d => {
    const diaVida = d.numDia + off;
    if (d.estado === 'guardado' && d.data){
      const t = datosDiaTexto(d, g), e = d.data;
      const editable = esStaff() ? ` title="Clic para editar" onclick="abrirModalEdicion(${d.numDia}, '${d.key}')"` : '';
      html += `<tr class="fila-bloqueada${esStaff() ? ' fila-editable' : ''}"${editable}>
        <td><span class="dia-label">Día ${diaVida}</span>${marcaTardio(e)}</td><td>${d.fechaTxt}</td>
        <td>${t.mort}</td><td>${e.salida || 0}</td><td>${fmtNum(d.saldoAcumulado, 0)}</td>
        <td class="celda-alimento">${t.alimento}</td><td>${t.gave}</td><td>${t.agua}</td><td>${t.peso}</td>
        ${postura ? `<td>${t.huevos}</td><td>${t.pct}</td><td>${t.pesoHuevo}</td>` : ''}
        <td>${t.med}</td></tr>`;
      tMort += e.mort || 0; tSal += e.salida || 0; tCons += num(e.cons); tSacos += sacosDeEntrada(e, 40); tAgua += num(e.agua);
      tHuevos += (e.huevoComercial || 0) + (e.huevoFertil || 0) + (e.huevoExtra || 0) + (e.huevoRoto || 0);
    } else if (d.estado === 'hoy' || d.estado === 'atrasado'){
      html += `<tr class="fila-hoy"${esStaff() ? ` onclick="abrirModalEdicion(${d.numDia}, '${d.key}')"` : ''}>
        <td>${d.estado === 'hoy' ? '🔽' : '⚠️'} Día ${diaVida}</td><td>${d.fechaTxt}</td>
        <td colspan="${nCols - 2}">📝 ${d.estado === 'hoy' ? 'Hoy: clic para registrar' : 'Sin registrar: clic para registrar'}</td></tr>`;
    } else {
      html += `<tr class="fila-futuro"><td>Día ${diaVida}</td><td>${d.fechaTxt}</td><td colspan="${nCols - 2}">—</td></tr>`;
    }
  });
  html += `<tr class="fila-total"><td>Total</td><td></td><td>${fmtNum(tMort, 0)}</td><td>${fmtNum(tSal, 0)}</td><td></td>
    <td class="celda-alimento">${tCons ? `${fmtNum(tSacos, 1)} sacos <span class="sub-dato">(${fmtNum(tCons, 0)} kg)</span>` : ''}</td><td></td><td>${tAgua ? fmtNum(tAgua) : ''}</td><td></td>
    ${postura ? `<td>${tHuevos ? fmtNum(tHuevos, 0) : ''}</td><td></td><td></td>` : ''}<td></td></tr></table>`;
  container.innerHTML = html;
}

function renderSemanaTarjetas(container, dias, g) {
  const postura = g.tipo === 'ponedora' || g.tipo === 'reproductora';
  const off = edadIngresoDias(g);
  let html = '<div class="registros-grid">';
  dias.forEach(d => {
    const diaVida = d.numDia + off;
    if (d.estado === 'guardado' && d.data){
      const t = datosDiaTexto(d, g), e = d.data;
      const editable = esStaff() ? ` style="cursor:pointer;" title="Clic para editar" onclick="abrirModalEdicion(${d.numDia}, '${d.key}')"` : '';
      html += `<div class="registro-card"${editable}>
        <div class="card-header"><span class="dia">Día ${diaVida}${marcaTardio(e)}</span><span class="fecha">${d.fechaTxt}</span></div>
        <div class="card-body">
          <div class="item"><span class="label">Mortalidad</span><span class="value">${t.mort}</span></div>
          <div class="item"><span class="label">Saldo aves</span><span class="value destacado">${fmtNum(d.saldoAcumulado, 0)}</span></div>
          <div class="item"><span class="label">Alimento</span><span class="value">${num(e.cons) ? fmtNum(e.cons) + ' kg' : '—'}</span></div>
          <div class="item"><span class="label">g/ave</span><span class="value">${t.gave}</span></div>
          <div class="item"><span class="label">Agua</span><span class="value">${t.agua !== '—' ? t.agua + ' L' : '—'}</span></div>
          <div class="item"><span class="label">Peso</span><span class="value">${t.peso}</span></div>
          ${postura ? `<div class="item"><span class="label">Huevos</span><span class="value">${t.huevos}</span></div>
          <div class="item"><span class="label">Postura</span><span class="value">${t.pct}</span></div>` : ''}
        </div>
        ${e.medicinas && e.medicinas.length ? `<div class="medicinas">${t.med}</div>` : ''}
        <div class="card-footer"><span>🔒 Guardado${esStaff() ? ' · clic para editar' : ''}</span></div>
      </div>`;
    } else if (d.estado === 'hoy' || d.estado === 'atrasado'){
      html += `<div class="registro-card ${d.estado}"${esStaff() ? ` onclick="abrirModalEdicion(${d.numDia}, '${d.key}')"` : ''}>
        <div class="card-header"><span class="dia">${d.estado === 'hoy' ? '🔽' : '⚠️'} Día ${diaVida}</span><span class="${d.estado === 'hoy' ? 'badge-hoy' : 'badge-atrasado'}">${d.estado === 'hoy' ? 'HOY' : 'ATRASADO'}</span></div>
        <div class="card-body"><div class="item-full" style="border-bottom:none; padding:4px 0;">📝 Clic para registrar</div></div>
        <div class="card-footer"><span>Saldo: ${fmtNum(d.saldoAcumulado, 0)} aves</span></div>
      </div>`;
    } else {
      html += `<div class="registro-card futuro"><div class="card-header"><span class="dia">Día ${diaVida}</span><span class="fecha">${d.fechaTxt}</span></div>
        <div class="card-body"><div class="item-full" style="color:var(--texto-secundario); border-bottom:none; padding:4px 0;">⏳ Próximamente</div></div></div>`;
    }
  });
  container.innerHTML = html + '</div>';
}

function cambiarVistaSemana(semanaNum, event) {
  if (event) event.stopPropagation();
  const actual = _vistaSemanaActual[semanaNum] || 'tabla';
  _vistaSemanaActual[semanaNum] = actual === 'tabla' ? 'tarjetas' : 'tabla';
  renderizarSemanas();
}

function toggleSemana(num) {
  if (_semanaExpandida === num) {
    _semanaExpandida = null;
  } else {
    _semanaExpandida = num;
  }
  renderizarSemanas();
}

function renderCalendarioManejo(lote){
  const panel = document.getElementById('panelCalendarioManejo');
  const items = calcularEstadoManejo(lote);
  if (!items.length){ panel.style.display = 'none'; return; }
  panel.style.display = 'block';

  const nombresEstado = { 
    verde:'Aplicado a tiempo', 
    amarillo:'Aplicado con 1 día de diferencia', 
    rojo:'Atrasado (2+ días) o sin aplicar', 
    pendiente:'Aún no llega ese día' 
  };
  document.getElementById('contenidoCalendarioManejo').innerHTML = items.map(item => {
    const detalleAplicacion = item.aplicacion ? ` · Aplicado el día ${item.aplicacion.diaVida}` : '';
    return `<div class="fila-manejo">
      <span class="punto-semaforo punto-${item.estado}" title="${nombresEstado[item.estado]}"></span>
      <div>
        <b>${item.producto}</b><br>
        <span class="sub" style="margin:0;">Programado: día ${item.diaVida} de vida${detalleAplicacion}</span>
      </div>
    </div>`;
  }).join('');
}

// ============================================================
//  MODAL DE EDICIÓN
// ============================================================
let _medicinasEditando = [];
let _valoresEditando = {};
let _diaEditando = null;
let _keyEditando = null;

function renderModalBody(g, esPonedora, badgePeso, datosExistentes) {
  const body = document.getElementById('modalBody');
  
  const sugeridas = _medicinasEditando.filter(m => m.sugerida);
  const manuales = _medicinasEditando.filter(m => !m.sugerida);
  
  let medHtml = '';
  
  if (sugeridas.length > 0) {
    sugeridas.forEach((med) => {
      const realIdx = _medicinasEditando.indexOf(med);
      medHtml += `
        <div class="sugerencia-medicina">
          <span class="badge-sugerencia">📋 Sugerida</span>
          <span style="font-weight:500;">${esc(med.nombre)}</span>
          <span style="font-size:10px; color:var(--texto-secundario);">(programada para este día)</span>
          <input type="number" class="med-cantidad" data-idx="${realIdx}" value="${med.cantidad || 0}" placeholder="Cant." min="0" step="0.01" onchange="guardarMedicinaValor(${realIdx}, 'cantidad', this.value)">
          <span class="med-label">unidad</span>
        </div>
      `;
    });
  }
  
  if (manuales.length > 0) {
    manuales.forEach((med) => {
      const realIdx = _medicinasEditando.indexOf(med);
      medHtml += `
        <div class="fila-medicina">
          <select class="med-select" data-idx="${realIdx}" onchange="guardarMedicinaValor(${realIdx}, 'nombre', this.value); marcarNoSugerida(${realIdx})">
            ${opcionesCatalogoMedicinas(med.nombre || '')}
          </select>
          <input type="number" class="med-cantidad" data-idx="${realIdx}" value="${med.cantidad || 0}" placeholder="Cant." min="0" step="0.01" onchange="guardarMedicinaValor(${realIdx}, 'cantidad', this.value)">
          <span class="med-label">unidad</span>
          <button class="btn-remove-med" onclick="eliminarMedicinaModal(${realIdx})">✕</button>
        </div>
      `;
    });
  }
  
  if (_medicinasEditando.length === 0) {
    medHtml = `<div class="empty-med">No hay medicinas agregadas</div>`;
  }
  
  // Si el usuario ya escribió algo (y se redibuja al agregar/quitar medicinas), se respeta lo escrito
  const v = (campo, porDefecto) => (_valoresEditando[campo] !== undefined ? _valoresEditando[campo] : porDefecto);
  const mortVal = v('editMort', datosExistentes ? datosExistentes.mort : 0);
  const salidaVal = v('editSalida', datosExistentes ? (datosExistentes.salida || 0) : 0);
  const ingVal = v('editIng', datosExistentes ? (datosExistentes.ing || 0) : 0);
  const consVal = v('editCons', datosExistentes ? (datosExistentes.cons || 0) : Math.round((g.numInicial || 0) * 0.005));
  const pesoVal = v('editPeso', datosExistentes && datosExistentes.peso ? datosExistentes.peso : '');
  const posturaVal = v('editPostura', datosExistentes ? (datosExistentes.postura || 0) : 0);
  const tempMinVal = v('climaMinModal', datosExistentes && datosExistentes.tempMin ? datosExistentes.tempMin : '');
  const tempMaxVal = v('climaMaxModal', datosExistentes && datosExistentes.tempMax ? datosExistentes.tempMax : '');
  const aguaVal = v('editAgua', datosExistentes && datosExistentes.agua != null ? datosExistentes.agua : '');
  const humedadVal = v('climaHumedadModal', datosExistentes && datosExistentes.humedad ? datosExistentes.humedad : '');
  
  body.innerHTML = `
    <div class="editando-grid">
      <div class="campo-edicion">
        <label>Mortalidad</label>
        <input type="number" id="editMort" value="${mortVal}" min="0">
      </div>
      <div class="campo-edicion">
        <label>Salida</label>
        <input type="number" id="editSalida" value="${salidaVal}" min="0">
      </div>
      <div class="campo-edicion">
        <label>Ing. alimento (kg)</label>
        <input type="number" id="editIng" value="${ingVal}" min="0" step="1">
      </div>
      <div class="campo-edicion">
        <label>Cons. alimento (kg)</label>
        <input type="number" id="editCons" value="${consVal}" min="0" step="1">
      </div>
      <div class="campo-edicion">
        <label>Agua (L)</label>
        <input type="number" id="editAgua" value="${aguaVal}" min="0" step="0.1" placeholder="Ej: 180">
      </div>
      <div class="campo-edicion">
        <label>Peso (g) ${badgePeso}${datosExistentes && datosExistentes.uniformidad != null ? ` <span class="badge-peso-referencia">U ${datosExistentes.uniformidad}% · ${datosExistentes.pesosMuestra.length} aves</span>` : ''}</label>
        <input type="number" id="editPeso" value="${pesoVal}" min="0" step="1" placeholder="Ej: 1350">
      </div>
      ${esPonedora ? `
        <div class="campo-edicion">
          <label>Postura</label>
          <input type="number" id="editPostura" value="${posturaVal}" min="0">
        </div>
      ` : ''}
      
      <div class="med-section">
        <div class="med-header">
          <label>💉 Medicinas aplicadas</label>
          <button class="btn-add-med" onclick="agregarMedicinaModal()">+ Agregar</button>
        </div>
        <div class="med-list" id="medListContainer">
          ${medHtml}
        </div>
      </div>
      
      <div class="clima-section">
        <div class="campo-edicion">
          <label>T° min</label>
          <input type="number" id="climaMinModal" step="0.1" placeholder="22" value="${tempMinVal}">
        </div>
        <div class="campo-edicion">
          <label>T° max</label>
          <input type="number" id="climaMaxModal" step="0.1" placeholder="33" value="${tempMaxVal}">
        </div>
        <div class="campo-edicion">
          <label>Humedad %</label>
          <input type="number" id="climaHumedadModal" step="0.1" placeholder="60" value="${humedadVal}">
        </div>
      </div>
      
      <div class="modal-actions">
        <button class="btn-secundario" onclick="cerrarModal()">Cancelar</button>
        <button onclick="guardarEdicionModal()">✅ Guardar registro</button>
      </div>
    </div>
  `;
  
  const items = calcularEstadoManejo(g).filter(item =>
    !item.aplicacion && (item.estado === 'amarillo' || item.estado === 'rojo')
  );
  const notaRapida = document.createElement('div');
  notaRapida.className = 'rol-nota';
  if (items.length){
    notaRapida.innerHTML = `📅 Pendiente: <b>${items.map(i=>i.producto).join(', ')}</b> (aparecen sugeridas arriba)`;
  } else if (_medicinasEditando.some(m => m.sugerida)) {
    notaRapida.innerHTML = `💡 Las medicinas sugeridas están marcadas con "📋 Sugerida". Ingresa la cantidad y guarda.`;
  } else {
    notaRapida.innerHTML = '💡 Completa los campos y guarda el registro.';
  }
  body.appendChild(notaRapida);
}

function cerrarModal() {
  if (_claveObligatoria) return;   // primero debe crear su contraseña
  const modal = document.getElementById('modalEdicion');
  modal.classList.remove('active');
  const contenido = modal.querySelector('.modal-content');
  if (contenido) contenido.classList.remove('modal-registro');
  _regAdmin = null;
  _medicinasEditando = [];
  _valoresEditando = {};
  _diaEditando = null;
  _keyEditando = null;
}

function guardarMedicinaValor(idx, campo, valor) {
  if (_medicinasEditando[idx]) {
    _medicinasEditando[idx][campo] = valor;
  }
}

function marcarNoSugerida(idx) {
  if (_medicinasEditando[idx]) {
    _medicinasEditando[idx].sugerida = false;
  }
}

// Guarda lo que el usuario ya escribió en el modal antes de redibujarlo
function capturarValoresModal(){
  ['editMort','editSalida','editIng','editCons','editAgua','editPeso','editPostura','climaMinModal','climaMaxModal','climaHumedadModal'].forEach(id => {
    const el = document.getElementById(id);
    if (el) _valoresEditando[id] = el.value;
  });
}

function agregarMedicinaModal() {
  capturarValoresModal();
  _medicinasEditando.push({ 
    nombre: catalogoMedicinas[0] || 'Vitamina AD3E', 
    cantidad: 0, 
    sugerida: false 
  });
  
  if (_diaEditando !== null) {
    const g = loteActual;
    const esPonedora = g.tipo === 'ponedora';
    const guia = guiaDe(g);
    const semanaNum = semanaDeGalpon(g);
    const pesoEsperado = guia && guia.semanas[semanaNum] ? guia.semanas[semanaNum].pesoEsperadoG : null;
    const badgePeso = pesoEsperado ? `<span class="badge-peso-referencia">Guía: ${pesoEsperado}g</span>` : '';
    const entradas = registrosSimple[g.id] || {};
    const datosExistentes = entradas[_keyEditando] || null;
    renderModalBody(g, esPonedora, badgePeso, datosExistentes);
  }
}

function eliminarMedicinaModal(idx) {
  capturarValoresModal();
  _medicinasEditando.splice(idx, 1);
  if (_diaEditando !== null) {
    const g = loteActual;
    const esPonedora = g.tipo === 'ponedora';
    const guia = guiaDe(g);
    const semanaNum = semanaDeGalpon(g);
    const pesoEsperado = guia && guia.semanas[semanaNum] ? guia.semanas[semanaNum].pesoEsperadoG : null;
    const badgePeso = pesoEsperado ? `<span class="badge-peso-referencia">Guía: ${pesoEsperado}g</span>` : '';
    const entradas = registrosSimple[g.id] || {};
    const datosExistentes = entradas[_keyEditando] || null;
    renderModalBody(g, esPonedora, badgePeso, datosExistentes);
  }
}

// ============================================================
//  REGISTRO DEL DÍA (administrador y supervisor): formulario completo
//  Aves, alimento por producto, producción de huevos, peso y ambiente, medicinas
// ============================================================
var _regAdmin = null;   // { numDia, key, consumos: [], medicinas: [], muestra: [] | null }

const FILAS_HUEVO_ADMIN = {
  ponedora: [['g', 'Comercial G'], ['m', 'Comercial M'], ['p', 'Comercial P'], ['roto', 'Roto / sucio']],
  reproductora: [['fertil', 'Fértil (incubable)'], ['g', 'Comercial G'], ['p', 'Comercial P'], ['extra', 'Extra (doble yema)'], ['roto', 'Roto / sucio']]
};

function opcionesProductos(categoria, g, seleccionado){
  const tipo = g.tipoCrianza || g.tipo;
  const lista = productosDisponibles.filter(p => (categoria === 'alimento' ? p.categoria === 'alimento' : p.categoria !== 'alimento') && productoAplicaA(p, tipo));
  if (seleccionado && !lista.some(p => String(p.id) === String(seleccionado))){
    const p = productoPorId(seleccionado);
    if (p) lista.push(p);
  }
  return `<option value="">${categoria === 'alimento' ? 'Sin producto (total)' : 'Elige…'}</option>` +
    lista.map(p => `<option value="${esc(p.id)}" ${String(p.id) === String(seleccionado) ? 'selected' : ''}>${esc(p.nombre)}</option>`).join('');
}
function opcionesUnidadAlimento(prodId, unidad){
  const p = productoPorId(prodId);
  const habitual = p && p.kg_por_saco ? num(p.kg_por_saco) : 40;
  const tamanos = [...new Set([habitual, 40, 45].concat(unidad && unidad.startsWith('s:') ? [parseFloat(unidad.slice(2))] : []))].sort((a, b) => a - b);
  const sel = unidad || `s:${habitual}`;
  return tamanos.map(t => `<option value="s:${t}" ${sel === 's:' + t ? 'selected' : ''}>saco ${fmtNum(t)} kg</option>`).join('')
    + `<option value="kg" ${sel === 'kg' ? 'selected' : ''}>kg</option>`;
}

// Aves vivas al inicio de un día (total, hembras y machos)
function avesAlInicioDe(g, key){
  const ents = registrosSimple[g.id] || {};
  let t = g.numInicial || 0, h = g.numInicialH || 0, m = g.numInicialM || 0;
  Object.keys(ents).filter(k => k < key).forEach(k => {
    const e = ents[k];
    t -= (e.mort || 0) + (e.salida || 0); h -= (e.mortH || 0); m -= (e.mortM || 0);
  });
  if (sexoDeLote(g) !== 'mixto'){ h = t; m = 0; }
  return { t, h, m };
}

function abrirModalEdicion(numDia, key) {
  const g = loteActual;
  if (!g || !esStaff()) return;   // el galponero usa su propia vista táctil
  const previo = (registrosSimple[g.id] || {})[key];
  const existe = previo && !previo.soloVentas;
  const consumos = existe && previo.consumos && previo.consumos.length
    ? previo.consumos.map(c => ({ producto_id: c.producto_id, cantidad: c.sacos ? c.sacos : c.cantidad, unidad: c.sacos ? `s:${c.kg_por_saco || num(c.cantidad) / num(c.sacos)}` : 'kg' }))
    : (existe && num(previo.cons) > 0 ? [{ producto_id: '', cantidad: num(previo.cons), unidad: 'kg' }] : []);
  if (!consumos.length){
    // Día nuevo: se propone el último alimento usado, sin cantidad
    const ents = registrosSimple[g.id] || {};
    const ult = Object.keys(ents).filter(k => k < key && (ents[k].consumos || []).length).sort().pop();
    const c = ult ? ents[ult].consumos[ents[ult].consumos.length - 1] : null;
    consumos.push({ producto_id: c ? c.producto_id : '', cantidad: '', unidad: c && c.kg_por_saco ? `s:${c.kg_por_saco}` : null });
  }
  const medicinas = existe && previo.medicinas ? previo.medicinas.map(m => ({ producto_id: m.producto_id, nombre: m.nombre, cantidad: m.cantidad })) : [];
  // Medicinas y vacunas programadas para ese día (del plan de la raza)
  obtenerMedicinasPendientesParaDia(g, numDia).forEach(item => {
    if (medicinas.some(m => (m.nombre || '').toLowerCase() === String(item.producto).toLowerCase())) return;
    const p = productosDisponibles.find(x => x.nombre.toLowerCase() === String(item.producto).toLowerCase());
    medicinas.push({ producto_id: p ? p.id : '', nombre: item.producto, cantidad: '', sugerida: true, dosis: item.dosis || '' });
  });
  _regAdmin = { numDia, key, consumos, medicinas, muestra: existe && previo.pesosMuestra && previo.pesosMuestra.length ? [...previo.pesosMuestra] : null, muestraCambiada: false };

  const fecha = new Date(key + 'T00:00:00');
  const diaVida = numDia + edadIngresoDias(g);
  document.getElementById('modalTitulo').innerHTML = `${existe ? '✏️ Editar registro' : '📝 Registrar día'} <span class="sub-titulo-modal">${esc(formatearFechaLarga(fecha))} · día ${diaVida} · semana ${Math.ceil(diaVida / 7)}</span>`;
  const modal = document.getElementById('modalEdicion');
  modal.querySelector('.modal-content').classList.add('modal-registro');
  renderRegistroAdmin(g, existe ? previo : null);
  modal.classList.add('active');
}

function formatearFechaLarga(f){
  try { return f.toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }); }
  catch (e) { return fechaISO(f); }
}

function renderRegistroAdmin(g, previo){
  const r = _regAdmin;
  const v = (x, def = '') => (x === null || x === undefined ? def : x);
  const aves = avesAlInicioDe(g, r.key);
  const mixto = sexoDeLote(g) === 'mixto';
  const postura = g.tipo === 'ponedora' || g.tipo === 'reproductora';
  const det = (previo && previo.huevosDetalle) || {};
  const filaGuia = guiaDe(g) && guiaDe(g).semanas ? guiaDe(g).semanas[Math.ceil((r.numDia + edadIngresoDias(g)) / 7)] : null;

  // Valores de huevos: con detalle por tamaño, o el comercial en G si es un registro antiguo
  const huevo = { fertil: v(previo && previo.huevoFertil, ''), extra: v(previo && previo.huevoExtra, ''), roto: v(previo && previo.huevoRoto, ''),
    g: v(det.g, ''), m: v(det.m, ''), p: v(det.p, '') };
  if (previo && previo.huevoComercial && !det.g && !det.m && !det.p) huevo.g = previo.huevoComercial;
  const pesoH = { fertil: v(det.peso_fertil, ''), g: v(det.peso_g, ''), m: v(det.peso_m, ''), p: v(det.peso_p, '') };

  const mues = r.muestra && r.muestra.length ? calcularMuestra(r.muestra) : null;
  const guiaPeso = filaGuia && filaGuia.pesoEsperadoG ? `<span class="badge-peso-referencia">Guía ${fmtNum(filaGuia.pesoEsperadoG, 0)} g</span>` : '';

  document.getElementById('modalBody').innerHTML = `
  <div class="form-registro">
    <section class="bloque-registro">
      <h4>🐔 Aves <span class="sub-dato">al inicio del día: ${fmtNum(aves.t, 0)}${mixto ? ` (${fmtNum(aves.h, 0)} H · ${fmtNum(aves.m, 0)} M)` : ''}</span></h4>
      <div class="campos-registro">
        ${mixto ? `
          <label>Mortalidad hembras<input type="number" id="rgMortH" min="0" inputmode="numeric" value="${v(previo && previo.mortH, 0)}"></label>
          <label>Mortalidad machos<input type="number" id="rgMortM" min="0" inputmode="numeric" value="${v(previo && previo.mortM, 0)}"></label>`
        : `<label>Mortalidad<input type="number" id="rgMort" min="0" inputmode="numeric" value="${v(previo && previo.mort, 0)}"></label>`}
      </div>
      <div class="sub-dato" style="margin-top:8px;">Salidas por venta este día: <b>${fmtNum(v(previo && previo.salida, 0), 0)}</b> · se registran en Economía → Registrar venta.</div>
    </section>

    <section class="bloque-registro">
      <h4>🌾 Alimento <span class="sub-dato" id="rgAlimTotal"></span></h4>
      <div id="rgConsumos"></div>
      <button type="button" class="btn-secundario btn-chico" onclick="agregarFilaConsumoAdmin()">+ Agregar alimento</button>
      ${filaGuia && (filaGuia.alimentoHembraG || filaGuia.consumoAcumG) ? `<div class="sub-dato" style="margin-top:8px;">${htmlGuiaAlimentoDia(g, r, filaGuia, aves)}</div>` : ''}
    </section>

    ${postura ? `
    <section class="bloque-registro">
      <h4>🥚 Producción <span class="sub-dato" id="rgHuevosTotal"></span></h4>
      <div class="tabla-huevos-admin">
        <div class="enc"><span></span><span>Huevos</span><span>Peso (g)</span></div>
        ${FILAS_HUEVO_ADMIN[g.tipo].map(([k, t]) => `<div class="fila">
          <span>${t}</span>
          <input type="number" id="rgHuevo_${k}" min="0" inputmode="numeric" value="${huevo[k]}" placeholder="0" oninput="actualizarTotalesRegistroAdmin()">
          ${k in pesoH ? `<input type="number" id="rgPesoHuevo_${k}" min="0" step="0.1" inputmode="decimal" value="${pesoH[k]}" placeholder="opcional">` : '<span></span>'}
        </div>`).join('')}
      </div>
      ${filaGuia && (filaGuia.produccionPct || filaGuia.pesoHuevoG) ? `<div class="sub-dato" style="margin-top:6px;">Guía de la semana: ${filaGuia.produccionPct ? `postura ${fmtNum(filaGuia.produccionPct, 1)} %` : ''}${filaGuia.produccionPct && filaGuia.pesoHuevoG ? ' · ' : ''}${filaGuia.pesoHuevoG ? `huevo de ${fmtNum(filaGuia.pesoHuevoG, 1)} g` : ''}</div>` : ''}
    </section>` : ''}

    <section class="bloque-registro">
      <h4>⚖️ Peso y ambiente</h4>
      <div class="campos-registro">
        <label>Peso promedio (g) ${guiaPeso}<input type="number" id="rgPeso" min="0" inputmode="numeric" value="${mues ? mues.promedio : v(previo && previo.peso, '')}" ${mues ? 'disabled' : ''} placeholder="—"></label>
        <label>Agua (L)<input type="number" id="rgAgua" min="0" step="0.1" inputmode="decimal" value="${v(previo && previo.agua, '')}" placeholder="—"></label>
        <label>T° mínima (°C)<input type="number" id="rgTMin" step="0.1" inputmode="decimal" value="${v(previo && previo.tempMin, '')}" placeholder="—"></label>
        <label>T° máxima (°C)<input type="number" id="rgTMax" step="0.1" inputmode="decimal" value="${v(previo && previo.tempMax, '')}" placeholder="—"></label>
        <label>Humedad (%)<input type="number" id="rgHumedad" step="0.1" inputmode="decimal" value="${v(previo && previo.humedad, '')}" placeholder="—"></label>
      </div>
      <details class="muestra-admin" ${mues ? 'open' : ''}>
        <summary>Pesaje por muestra ${mues ? `· ${mues.n} aves · U ${fmtNum(mues.uniformidad, 1)} %${mues.cv != null ? ` · CV ${fmtNum(mues.cv, 1)} %` : ''}` : (previo && previo.uniformidad != null ? `· U ${previo.uniformidad} % (guardada)` : '(opcional)')}</summary>
        <textarea id="rgMuestra" rows="2" placeholder="Pesos en gramos separados por espacio o coma: 1820 1905 1760 …" oninput="actualizarMuestraAdmin()">${mues ? r.muestra.join(' ') : ''}</textarea>
        <div class="sub-dato" id="rgMuestraInfo">${mues ? 'Con muestra, el peso promedio se calcula solo.' : 'Si escribes los pesos, Angy calcula el promedio, la uniformidad y el CV.'}</div>
      </details>
    </section>

    <section class="bloque-registro">
      <h4>💉 Medicinas y vacunas</h4>
      <div id="rgMedicinas"></div>
      <button type="button" class="btn-secundario btn-chico" onclick="agregarFilaMedicinaAdmin()">+ Agregar medicina</button>
    </section>
  </div>
  <div class="acciones-registro">
    <span class="sub-dato">${previo ? 'Los cambios quedan en la bitácora.' : ''}</span>
    <button type="button" class="btn-secundario" onclick="cerrarModal()">Cancelar</button>
    <button type="button" id="rgGuardar" onclick="guardarEdicionModal()">${previo ? 'Guardar cambios' : 'Guardar registro'}</button>
  </div>`;
  renderConsumosAdmin();
  renderMedicinasAdmin();
  actualizarTotalesRegistroAdmin();
}

function htmlGuiaAlimentoDia(g, r, fila, aves){
  if (fila.alimentoHembraG){
    const kg = (aves.h * num(fila.alimentoHembraG) + aves.m * num(fila.alimentoMachoG || fila.alimentoHembraG)) / 1000;
    return `Programa de la guía: hembras ${fmtNum(fila.alimentoHembraG, 0)} g/ave/día${aves.m ? `, machos ${fmtNum(fila.alimentoMachoG || fila.alimentoHembraG, 0)} g` : ''} ≈ <b>${fmtNum(kg, 0)} kg</b>`;
  }
  const prog = guiaDelDia(g, r.numDia + edadIngresoDias(g));
  if (prog && prog.alimentoG){
    return `Programa del día ${r.numDia + edadIngresoDias(g)}: ${fmtNum(prog.alimentoG, 0)} g/ave${prog.aguaMl ? `, agua ${fmtNum(prog.aguaMl, 0)} ml/ave` : ''} ≈ <b>${fmtNum(prog.alimentoG * aves.t / 1000, 0)} kg</b>${prog.fase ? ` · fase ${esc(prog.fase)}` : ''}`;
  }
  const sem = Math.ceil((r.numDia + edadIngresoDias(g)) / 7);
  const semanas = guiaDe(g).semanas;
  const prev = sem > 1 && semanas[sem - 1] ? num(semanas[sem - 1].consumoAcumG) : 0;
  const gDia = (num(fila.consumoAcumG) - prev) / 7;
  return gDia > 0 ? `Guía de la semana: ${fmtNum(gDia, 0)} g/ave/día ≈ <b>${fmtNum(gDia * aves.t / 1000, 0)} kg</b>` : '';
}

// ----- Alimento -----
function renderConsumosAdmin(){
  const g = loteActual, cont = document.getElementById('rgConsumos');
  if (!cont || !_regAdmin) return;
  cont.innerHTML = _regAdmin.consumos.map((c, i) => `<div class="fila-producto-admin">
    <select onchange="_regAdmin.consumos[${i}].producto_id=this.value; _regAdmin.consumos[${i}].unidad=null; renderConsumosAdmin()">${opcionesProductos('alimento', g, c.producto_id)}</select>
    <input type="number" min="0" step="0.5" inputmode="decimal" value="${c.cantidad}" placeholder="0" oninput="_regAdmin.consumos[${i}].cantidad=this.value; actualizarTotalesRegistroAdmin()">
    <select onchange="_regAdmin.consumos[${i}].unidad=this.value; actualizarTotalesRegistroAdmin()">${opcionesUnidadAlimento(c.producto_id, c.unidad)}</select>
    <button type="button" class="btn-icono-borrar" title="Quitar" onclick="_regAdmin.consumos.splice(${i},1); renderConsumosAdmin()">✕</button>
  </div>`).join('') || '<div class="sub-dato">Sin alimento registrado.</div>';
  // Si la unidad quedó vacía, se toma la del selector (sacos del tamaño habitual)
  cont.querySelectorAll('.fila-producto-admin').forEach((fila, i) => { const s = fila.querySelectorAll('select')[1]; if (!_regAdmin.consumos[i].unidad) _regAdmin.consumos[i].unidad = s.value; });
  actualizarTotalesRegistroAdmin();
}
function agregarFilaConsumoAdmin(){ _regAdmin.consumos.push({ producto_id: '', cantidad: '', unidad: null }); renderConsumosAdmin(); }
function kgConsumoAdmin(c){
  const q = parseFloat(c.cantidad) || 0;
  return c.unidad && c.unidad.startsWith('s:') ? q * parseFloat(c.unidad.slice(2)) : q;
}

// ----- Medicinas -----
function renderMedicinasAdmin(){
  const g = loteActual, cont = document.getElementById('rgMedicinas');
  if (!cont || !_regAdmin) return;
  cont.innerHTML = _regAdmin.medicinas.map((m, i) => {
    const p = productoPorId(m.producto_id);
    return `<div class="fila-producto-admin medicina">
      ${m.producto_id || !m.nombre ? `<select onchange="_regAdmin.medicinas[${i}].producto_id=this.value; _regAdmin.medicinas[${i}].nombre=''; renderMedicinasAdmin()">${opcionesProductos('medicina', g, m.producto_id)}</select>`
        : `<span class="nombre-sin-producto">${esc(m.nombre)}</span>`}
      <input type="number" min="0" step="0.01" inputmode="decimal" value="${m.cantidad}" placeholder="0" oninput="_regAdmin.medicinas[${i}].cantidad=this.value">
      <span class="unidad">${esc((p && p.unidad_medida) || 'unid.')}</span>
      <button type="button" class="btn-icono-borrar" title="Quitar" onclick="_regAdmin.medicinas.splice(${i},1); renderMedicinasAdmin()">✕</button>
      ${m.sugerida ? `<div class="sugerida">📋 Programada para este día${m.dosis ? ` · ${esc(m.dosis)}` : ''}: escribe la cantidad para registrarla</div>` : ''}
    </div>`;
  }).join('') || '<div class="sub-dato">Sin medicinas este día.</div>';
}
function agregarFilaMedicinaAdmin(){ _regAdmin.medicinas.push({ producto_id: '', nombre: '', cantidad: '' }); renderMedicinasAdmin(); }

// ----- Muestra y totales -----
function leerMuestraTexto(){
  const t = (document.getElementById('rgMuestra') || {}).value || '';
  return t.split(/[\s,;]+/).map(x => parseFloat(x.replace(',', '.'))).filter(x => x > 0);
}
function actualizarMuestraAdmin(){
  const pesos = leerMuestraTexto();
  _regAdmin.muestra = pesos.length ? pesos : null;
  _regAdmin.muestraCambiada = true;
  const est = pesos.length ? calcularMuestra(pesos) : null;
  const peso = document.getElementById('rgPeso');
  if (peso){ peso.disabled = !!est; if (est) peso.value = est.promedio; }
  const info = document.getElementById('rgMuestraInfo');
  if (info) info.innerHTML = est ? `${est.n} aves · promedio <b>${fmtNum(est.promedio, 0)} g</b> · uniformidad <b>${fmtNum(est.uniformidad, 1)} %</b>${est.cv != null ? ` · CV <b>${fmtNum(est.cv, 1)} %</b>` : ''}` : 'Si escribes los pesos, Angy calcula el promedio, la uniformidad y el CV.';
}
function actualizarTotalesRegistroAdmin(){
  const g = loteActual;
  if (!_regAdmin || !g) return;
  const aves = avesAlInicioDe(g, _regAdmin.key);
  const kg = _regAdmin.consumos.reduce((a, c) => a + kgConsumoAdmin(c), 0);
  const el = document.getElementById('rgAlimTotal');
  if (el) el.textContent = kg > 0 ? `${fmtNum(kg)} kg · ${aves.t > 0 ? fmtNum(kg * 1000 / aves.t, 0) + ' g/ave' : ''}` : '';
  const eh = document.getElementById('rgHuevosTotal');
  if (eh && FILAS_HUEVO_ADMIN[g.tipo]){
    const tot = FILAS_HUEVO_ADMIN[g.tipo].reduce((a, [k]) => a + (parseInt((document.getElementById('rgHuevo_' + k) || {}).value) || 0), 0);
    const base = g.tipo === 'reproductora' ? aves.h : aves.t;
    eh.textContent = tot ? `${fmtNum(tot, 0)} huevos${base > 0 ? ' · postura ' + fmtNum(100 * tot / base, 1) + ' %' : ''}` : '';
  }
}

async function guardarEdicionModal() {
  const g = loteActual, r = _regAdmin;
  if (!g || !r || !esStaff()) return;
  const previo = (registrosSimple[g.id] || {})[r.key];
  const existe = previo && !previo.soloVentas;
  const val = id => { const el = document.getElementById(id); return el ? el.value : ''; };
  const numOrNull = id => { const x = parseFloat(String(val(id)).replace(',', '.')); return isNaN(x) ? null : x; };
  const ent = id => parseInt(val(id)) || 0;

  const mixto = sexoDeLote(g) === 'mixto';
  let mortH = 0, mortM = 0;
  if (mixto){ mortH = ent('rgMortH'); mortM = ent('rgMortM'); }
  else if (sexoDeLote(g) === 'machos') mortM = ent('rgMort');
  else mortH = ent('rgMort');
  const aves = avesAlInicioDe(g, r.key);
  if (mortH < 0 || mortM < 0){ mostrarToast('La mortalidad no puede ser negativa.', 'advertencia'); return; }
  if (mortH + mortM > aves.t){ mostrarToast(`La mortalidad supera las ${aves.t} aves de ese día.`, 'advertencia'); return; }

  // Alimento: con producto → detalle (descuenta del inventario); sin producto → total del día
  const filas = r.consumos.filter(c => kgConsumoAdmin(c) > 0);
  const consumos = filas.filter(c => c.producto_id).map(c => {
    const kg = Math.round(kgConsumoAdmin(c) * 100) / 100;
    const saco = c.unidad && c.unidad.startsWith('s:') ? parseFloat(c.unidad.slice(2)) : null;
    return { producto_id: Number(c.producto_id) || c.producto_id, cantidad: kg, sacos: saco ? parseFloat(c.cantidad) : null, kg_por_saco: saco };
  });
  const sinProducto = filas.filter(c => !c.producto_id).reduce((a, c) => a + kgConsumoAdmin(c), 0);

  const registro = {
    lote_id: g.id, fecha: r.key,
    mortalidad_h: mortH, mortalidad_m: mortM,
    consumo_alimento_a: Math.round(sinProducto * 100) / 100, consumo_alimento_b: 0,
    agua_litros: numOrNull('rgAgua'), temp_min_c: numOrNull('rgTMin'), temp_max_c: numOrNull('rgTMax'), humedad_pct: numOrNull('rgHumedad')
  };
  if ([registro.agua_litros, ...consumos.map(c => c.cantidad)].some(x => x != null && x < 0)){ mostrarToast('Los valores no pueden ser negativos.', 'advertencia'); return; }

  // Peso: con muestra la base calcula promedio, uniformidad y CV
  if (r.muestra && r.muestra.length){
    if (r.muestra.some(p => p > 10000)){ mostrarToast('Los pesos de la muestra van en gramos.', 'advertencia'); return; }
    if (r.muestraCambiada || !existe) registro.pesos_muestra = r.muestra;
    registro.peso_promedio_g = calcularMuestra(r.muestra).promedio;
  } else {
    registro.peso_promedio_g = numOrNull('rgPeso');
    if (existe && previo.pesosMuestra && previo.pesosMuestra.length){
      Object.assign(registro, { pesos_muestra: null, n_muestra: null, uniformidad_pct: null, cv_pct: null });
    }
  }

  // Producción
  if (FILAS_HUEVO_ADMIN[g.tipo]){
    const h = k => parseInt(val('rgHuevo_' + k)) || 0;
    const ph = k => { const x = numOrNull('rgPesoHuevo_' + k); return x && x > 0 ? x : null; };
    const c = { fertil: h('fertil'), g: h('g'), m: h('m'), p: h('p'), extra: h('extra'), roto: h('roto') };
    if (Object.values(c).some(x => x < 0)){ mostrarToast('Los huevos no pueden ser negativos.', 'advertencia'); return; }
    const pesos = { fertil: ph('fertil'), g: ph('g'), m: ph('m'), p: ph('p') };
    Object.keys(pesos).forEach(k => { if (!c[k]) pesos[k] = null; });
    if (Object.values(pesos).some(x => x != null && (x < 20 || x > 120))){ mostrarToast('El peso del huevo va en gramos (normalmente entre 40 y 75 g).', 'advertencia'); return; }
    let suma = 0, cuenta = 0;
    Object.keys(pesos).forEach(k => { if (pesos[k] != null){ suma += pesos[k] * c[k]; cuenta += c[k]; } });
    const d = {};
    ['g', 'm', 'p'].forEach(k => { if (c[k]) d[k] = c[k]; if (pesos[k] != null) d['peso_' + k] = pesos[k]; });
    if (pesos.fertil != null) d.peso_fertil = pesos.fertil;
    Object.assign(registro, {
      huevo_comercial: c.g + c.m + c.p, huevo_fertil: c.fertil, huevo_extra: c.extra, huevo_roto: c.roto,
      peso_huevo_g: cuenta ? Math.round(suma / cuenta * 10) / 10 : null,
      huevos_detalle: Object.keys(d).length ? d : null
    });
  }

  const medicinas = r.medicinas.filter(m => (parseFloat(m.cantidad) || 0) > 0 && (m.producto_id || m.nombre))
    .map(m => ({ producto_id: m.producto_id ? (Number(m.producto_id) || m.producto_id) : null, nombre: m.producto_id ? (productoPorId(m.producto_id) || {}).nombre : m.nombre, cantidad: parseFloat(m.cantidad) }));

  const btn = document.getElementById('rgGuardar');
  if (btn){ btn.disabled = true; btn.textContent = 'Guardando…'; }
  try {
    await guardarDiaEnNube(registro, consumos, medicinas);
    await cargarRegistrosDelLote(g.id);
    try { await cargarExistencias(); } catch (e) { console.warn(e); }
    avisarRegistro(g.id, r.key);
    cerrarModal();
    renderizarSemanas();
    renderCopilotoLote();
    mostrarToast(existe ? 'Cambios guardados (quedaron en la bitácora).' : 'Registro guardado.', 'exito');
  } catch (err) {
    console.error(err);
    mostrarToast('No se pudo guardar: ' + mensajeError(err), 'error', 6000);
    if (btn){ btn.disabled = false; btn.textContent = existe ? 'Guardar cambios' : 'Guardar registro'; }
  }
}

// ============================================================
//  CONFIGURACIÓN — TIPOS DE CRIANZA
// ============================================================
function renderListaTiposCrianza(){
  const cont = document.getElementById('listaTiposCrianza');
  if (!cont) return;
  const NOMBRE_FORM = { engorde: 'formulario de engorde', ponedora: 'formulario de ponedoras', reproductora: 'formulario de reproductoras' };
  cont.innerHTML = tiposCrianza.map(t => {
    const f = formularioDe(t);
    const extra = FORMULARIOS.includes(t) ? '' : ` <span style="opacity:.75; font-weight:500;">· ${NOMBRE_FORM[f]}</span>`;
    return `<span class="pill ${f}" style="margin:3px 6px 3px 0; display:inline-block;">${esc(nombresTipo[t] || t)}${extra}</span>`;
  }).join('');
  actualizarSelectTipos();
}

// Agrega a los selectores los tipos nuevos (los existentes se dejan tal cual)
function actualizarSelectTipos(){
  ['nlTipo', 'razaTipo'].forEach(idSelect => {
    const select = document.getElementById(idSelect);
    if (!select) return;
    const presentes = [...select.options].map(o => o.value);
    tiposCrianza.forEach(t => {
      if (!presentes.includes(t)){
        const opt = document.createElement('option');
        opt.value = t;
        opt.textContent = nombresTipo[t] || t;
        select.appendChild(opt);
      }
    });
  });
}

async function agregarTipoCrianza(){
  if (rolActual !== 'admin') return;
  const input = document.getElementById('nuevoTipoCrianza');
  const nombre = input.value.trim();
  if (!nombre) return;
  const id = nombre.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g, '');
  if (!id || tiposCrianza.includes(id)){ mostrarToast('Ese tipo ya existe.', 'advertencia'); return; }
  const formulario = (document.getElementById('nuevoTipoFormulario') || {}).value || 'engorde';
  let idFinal = id;
  let { error } = await supabaseClient.from('tipos_crianza').insert([{ id, nombre, formulario }]);
  if (error && (String(error.code) === '23505' || /duplicate key/i.test(error.message || '')) && empresaActualId != null){
    // Ese código ya lo usa otra empresa: se guarda con el número de la empresa
    idFinal = `${id}-${empresaActualId}`;
    ({ error } = await supabaseClient.from('tipos_crianza').insert([{ id: idFinal, nombre, formulario }]));
  }
  if (error && /formulario/i.test(error.message || '')){
    mostrarToast('Primero ejecuta en Supabase el archivo sql/17_huevos_por_tamano_y_tipos_de_crianza.sql.', 'error', 8000);
    return;
  }
  if (error){
    console.error(error);
    mostrarToast('No se pudo guardar el tipo: ' + mensajeError(error), 'error');
    return;
  }
  tiposCrianza.push(idFinal);
  nombresTipo[idFinal] = nombre;
  formularioPorTipo[idFinal] = formulario;
  input.value = '';
  renderListaTiposCrianza();
  mostrarToast(`Tipo "${nombre}" agregado.`, 'exito');
}

// ============================================================
//  CONFIGURACIÓN — PRODUCTOS E INSUMOS
// ============================================================
let _productoEnEdicion = null;
const NOMBRES_CATEGORIA = { alimento: 'Alimento', medicina: 'Medicina / vacuna', otro: 'Otro insumo', ave_bb: 'Pollito bebé' };

let _buscarProductos = '';
function renderListaProductos(){
  const cont = document.getElementById('listaProductos');
  if (!cont) return;
  document.querySelectorAll('.solo-admin-prod').forEach(b => { b.style.display = rolActual === 'admin' ? '' : 'none'; });
  if (!productosDisponibles.length){ cont.innerHTML = '<div class="sub">Todavía no hay productos.</div>'; return; }
  const orden = ['alimento', 'medicina', 'otro', 'ave_bb'];
  const grupos = {};
  productosDisponibles.forEach(p => { (grupos[p.categoria || 'otro'] = grupos[p.categoria || 'otro'] || []).push(p); });
  const cats = Object.keys(grupos).sort((a, b) => (orden.indexOf(a) < 0 ? 9 : orden.indexOf(a)) - (orden.indexOf(b) < 0 ? 9 : orden.indexOf(b)));
  const esAdmin = rolActual === 'admin';
  const corto = t => String(nombresTipo[t] || t).split(' — ')[0];   // "Ponedora — huevo comercial" → "Ponedora"
  // Una fila por producto: nombre | presentación | para qué crianza | acciones; en el celular, dos renglones
  cont.innerHTML = `<div class="prod-barra"><input type="search" class="prod-buscar" placeholder="🔎 Buscar producto…" aria-label="Buscar producto" value="${esc(_buscarProductos)}" oninput="filtrarProductos(this.value)"><span class="prod-total">${productosDisponibles.length} productos</span></div>` +
    cats.map(cat => `
    <details class="prod-grupo" data-cat="${esc(cat)}" open>
      <summary class="prod-cat">${esc(NOMBRES_CATEGORIA[cat] || cat)} <small>· <span class="prod-cuenta">${grupos[cat].length}</span></small></summary>
      <div class="prod-lista">
        <div class="prod-fila prod-encabezado"><span>Producto</span><span>Presentación</span><span>Para</span><span></span></div>
        ${grupos[cat].sort((a, b) => String(a.nombre).localeCompare(String(b.nombre), 'es')).map(p => {
          const lista = Array.isArray(p.tipos_crianza) && p.tipos_crianza.length ? p.tipos_crianza : null;
          const tipos = lista ? lista.map(t => `<span class="pill ${['engorde','ponedora','reproductora'].includes(t) ? t : 'engorde'}">${esc(corto(t))}</span>`).join('') : '<span class="prod-todos">Todos</span>';
          const unidad = `${esc(p.unidad_medida || '—')}${p.categoria === 'alimento' && p.kg_por_saco ? ` · saco ${fmtNum(p.kg_por_saco)} kg` : ''}${p.categoria !== 'alimento' && p.presentacion ? ` · ${esc(p.presentacion)} de ${fmtNum(p.contenido_presentacion)} ${esc(p.unidad_medida || '')}` : ''}${p.dias_retiro ? ` · retiro ${p.dias_retiro} días` : ''}`;
          const busca = [p.nombre, ...(lista || ['todos']).map(t => nombresTipo[t] || t)].join(' ');
          return `<div class="prod-fila" data-busca="${esc(busca)}">
            <b class="prod-nombre">${esc(p.nombre)}</b>
            <span class="prod-unidad">${unidad}</span>
            <span class="prod-tipos">${tipos}</span>
            ${esAdmin ? `<span class="prod-acciones">
              <button class="btn-icono" title="Editar" aria-label="Editar ${esc(p.nombre)}" onclick="toggleFormProducto('${esc(p.id)}')">✏️</button>
              <button class="btn-icono rojo" title="Eliminar (solo si aún no tiene movimientos)" aria-label="Eliminar ${esc(p.nombre)}" onclick="eliminarProducto('${esc(p.id)}')">🗑️</button>
            </span>` : '<span></span>'}
          </div>`;
        }).join('')}
      </div>
    </details>`).join('') + '<div class="sub prod-sin" hidden>Ningún producto coincide con la búsqueda.</div>';
  if (_buscarProductos) filtrarProductos(_buscarProductos);
}

// Buscar por nombre o tipo de crianza, sin importar tildes ni mayúsculas
function filtrarProductos(texto){
  _buscarProductos = texto || '';
  const cont = document.getElementById('listaProductos');
  if (!cont) return;
  const sinTildes = t => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const q = sinTildes(_buscarProductos.trim());
  let total = 0;
  cont.querySelectorAll('.prod-grupo').forEach(gr => {
    let n = 0;
    gr.querySelectorAll('.prod-fila:not(.prod-encabezado)').forEach(f => { const ok = !q || sinTildes(f.dataset.busca).includes(q); f.hidden = !ok; if (ok) n++; });
    gr.hidden = n === 0;
    if (q && n) gr.open = true;
    gr.querySelector('.prod-cuenta').textContent = n;
    total += n;
  });
  cont.querySelector('.prod-sin').hidden = total > 0;
}

// Eliminar un producto: solo si todavía no aparece en el inventario ni en registros
async function eliminarProducto(id){
  if (rolActual !== 'admin') return;
  const p = productosDisponibles.find(x => String(x.id) === String(id));
  if (!p) return;
  const usado = (existenciasDB || []).some(e => String(e.producto_id) === String(id)) || (movimientosDB || []).some(m => String(m.producto_id) === String(id));
  if (usado){ mostrarToast(`"${p.nombre}" ya tiene movimientos en inventario: no se puede eliminar.`, 'advertencia', 6000); return; }
  if (!confirm(`¿Eliminar el producto "${p.nombre}"? Esta acción no se puede deshacer.`)) return;
  const { data, error } = await supabaseClient.from('productos').delete().eq('id', p.id).select('id');
  if (error){
    const enUso = error.code === '23503' || /foreign key|violates/i.test(error.message || '');
    mostrarToast(enUso ? `"${p.nombre}" ya se usó en inventario o en registros del galponero: no se puede eliminar.` : 'No se pudo eliminar: ' + mensajeError(error), enUso ? 'advertencia' : 'error', 7000);
    return;
  }
  if (!data || !data.length){ mostrarToast('Este producto es común a todas las empresas o no tienes permiso para eliminarlo.', 'advertencia', 6000); return; }
  productosDisponibles = productosDisponibles.filter(x => String(x.id) !== String(p.id));
  renderListaProductos();
  mostrarToast(`Producto "${p.nombre}" eliminado.`, 'exito');
}

function toggleFormProducto(id){
  if (rolActual !== 'admin') return;
  const panel = document.getElementById('panelProducto');
  const prod = id != null ? productosDisponibles.find(p => String(p.id) === String(id)) : null;
  // Si se pulsa "Agregar" con el formulario abierto en modo nuevo, se cierra
  if (!prod && panel.style.display !== 'none' && !_productoEnEdicion){ panel.style.display = 'none'; return; }
  _productoEnEdicion = prod;
  panel.style.display = 'block';
  document.getElementById('tituloProducto').textContent = prod ? `Editar producto: ${prod.nombre}` : 'Agregar producto';
  document.getElementById('prodNombre').value = prod ? prod.nombre : '';
  document.getElementById('prodDescripcion').value = prod && prod.descripcion ? prod.descripcion : '';
  const selCat = document.getElementById('prodCategoria');
  if (prod && prod.categoria && ![...selCat.options].some(o => o.value === prod.categoria)){
    selCat.insertAdjacentHTML('beforeend', `<option value="${esc(prod.categoria)}">${esc(NOMBRES_CATEGORIA[prod.categoria] || prod.categoria)}</option>`);
  }
  selCat.value = prod ? prod.categoria : 'alimento';
  const selUni = document.getElementById('prodUnidad');
  if (prod && prod.unidad_medida && ![...selUni.options].some(o => o.value === prod.unidad_medida)){
    selUni.insertAdjacentHTML('beforeend', `<option value="${esc(prod.unidad_medida)}">${esc(prod.unidad_medida)}</option>`);
  }
  selUni.value = prod ? (prod.unidad_medida || 'kg') : 'kg';
  document.getElementById('prodKgSaco').value = prod && prod.kg_por_saco ? prod.kg_por_saco : '';
  document.getElementById('prodPresentacion').value = prod && prod.presentacion ? prod.presentacion : '';
  document.getElementById('prodContenido').value = prod && prod.contenido_presentacion ? prod.contenido_presentacion : '';
  document.getElementById('prodDiasRetiro').value = prod && prod.dias_retiro != null ? prod.dias_retiro : '';
  actualizarCamposProducto();
  const marcados = prod && Array.isArray(prod.tipos_crianza) ? prod.tipos_crianza : [];
  document.getElementById('prodTiposCrianza').innerHTML = tiposCrianza.map(t => `
    <label style="display:inline-flex; align-items:center; gap:6px; margin:4px 16px 4px 0; color:var(--texto);">
      <input type="checkbox" value="${esc(t)}" ${marcados.includes(t) ? 'checked' : ''} style="width:auto; min-height:auto;">
      ${esc(nombresTipo[t] || t)}
    </label>`).join('');
  if (typeof panel.scrollIntoView === 'function') panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// Alimentos: saco habitual. Medicinas e insumos: presentación de compra y su contenido
function actualizarCamposProducto(){
  const esAlimento = document.getElementById('prodCategoria').value === 'alimento';
  const hayColumnas = productosDisponibles.length === 0 || 'presentacion' in productosDisponibles[0];
  document.getElementById('campoKgSaco').style.display = esAlimento ? 'block' : 'none';
  document.getElementById('campoPresentacion').style.display = !esAlimento && hayColumnas ? 'block' : 'none';
  const hayRetiro = productosDisponibles.length === 0 || 'dias_retiro' in productosDisponibles[0];
  document.getElementById('campoRetiro').style.display = document.getElementById('prodCategoria').value === 'medicina' && hayRetiro ? 'block' : 'none';
  const pres = document.getElementById('prodPresentacion').value;
  document.getElementById('campoContenido').style.display = !esAlimento && hayColumnas && pres ? 'block' : 'none';
  const unidad = document.getElementById('prodUnidad').value;
  document.getElementById('etqContenido').textContent = pres ? `Contenido de cada ${pres} (${unidad})` : 'Contenido de cada una';
}

async function guardarProducto(){
  if (rolActual !== 'admin') return;
  const nombre = document.getElementById('prodNombre').value.trim();
  if (!nombre){ mostrarToast('Ponle un nombre al producto.', 'advertencia'); return; }
  const repetido = productosDisponibles.find(p => p.nombre.toLowerCase() === nombre.toLowerCase()
    && (!_productoEnEdicion || String(p.id) !== String(_productoEnEdicion.id)));
  if (repetido){ mostrarToast('Ya existe un producto con ese nombre.', 'advertencia'); return; }
  const tipos = [...document.querySelectorAll('#prodTiposCrianza input:checked')].map(i => i.value);
  const fila = {
    nombre,
    categoria: document.getElementById('prodCategoria').value,
    unidad_medida: document.getElementById('prodUnidad').value,
    descripcion: document.getElementById('prodDescripcion').value.trim() || null,
    tipos_crianza: tipos.length ? tipos : null
  };
  // Tamaño habitual del saco (solo alimentos; se guarda si la columna ya existe tras el SQL 05)
  const kgSaco = parseFloat(document.getElementById('prodKgSaco').value);
  if (fila.categoria === 'alimento' && inventarioDisponible) fila.kg_por_saco = kgSaco > 0 ? kgSaco : 40;
  // Presentación de compra (solo si la base ya tiene las columnas del SQL 08)
  if ('presentacion' in (productosDisponibles[0] || {})) {
    const pres = fila.categoria !== 'alimento' ? document.getElementById('prodPresentacion').value : '';
    const contenido = parseFloat(document.getElementById('prodContenido').value);
    if (pres && !(contenido > 0)) { mostrarToast(`Indica cuánto contiene cada ${pres}.`, 'advertencia'); return; }
    fila.presentacion = pres || null;
    fila.contenido_presentacion = pres ? contenido : null;
  }
  // Días de retiro (solo medicinas; columna del SQL 10)
  if ('dias_retiro' in (productosDisponibles[0] || {})) {
    const retiro = parseInt(document.getElementById('prodDiasRetiro').value);
    fila.dias_retiro = fila.categoria === 'medicina' && retiro > 0 ? retiro : null;
  }
  const consulta = _productoEnEdicion
    ? supabaseClient.from('productos').update(fila).eq('id', _productoEnEdicion.id).select().single()
    : supabaseClient.from('productos').insert([fila]).select().single();
  const { data, error } = await consulta;
  if (error){
    console.error(error);
    mostrarToast('No se pudo guardar el producto: ' + mensajeError(error), 'error');
    return;
  }
  if (_productoEnEdicion) Object.assign(_productoEnEdicion, data); else productosDisponibles.push(data);
  if (data.categoria === 'medicina' && !catalogoMedicinas.includes(data.nombre)) catalogoMedicinas.push(data.nombre);
  _productoEnEdicion = null;
  document.getElementById('panelProducto').style.display = 'none';
  renderListaProductos();
  guardarCacheLocal();
  mostrarToast(`Producto "${nombre}" guardado.`, 'exito');
}

// ============================================================
//  CONFIGURACIÓN — RAZAS (CON EDITAR/CREAR)
// ============================================================
function razaEsComun(nombre){
  const r = razasDB.find(x => x.nombre === nombre);
  return !!(r && Object.prototype.hasOwnProperty.call(r, 'empresa_id') && r.empresa_id === null);
}

let _filtroRazas = 'todas';
function renderListaRazas(){
  const cont = document.getElementById('listaRazas');
  if (!cont) return;
  document.querySelectorAll('.solo-admin-raza').forEach(b => { b.style.display = rolActual === 'admin' ? '' : 'none'; });
  const nombres = Object.keys(guiasRaza).sort((a, b) => a.localeCompare(b, 'es'));
  // Filtro por tipo de crianza: solo los tipos que tienen razas
  const tipos = [...new Set(nombres.map(n => guiasRaza[n].tipo))];
  if (_filtroRazas !== 'todas' && !tipos.includes(_filtroRazas)) _filtroRazas = 'todas';
  const filtros = document.getElementById('filtrosRazas');
  if (filtros) filtros.innerHTML = tipos.length > 1 ? ['todas', ...tipos].map(t => {
    const n = t === 'todas' ? nombres.length : nombres.filter(x => guiasRaza[x].tipo === t).length;
    return `<button type="button" class="crz-filtro ${_filtroRazas === t ? 'on' : ''}" onclick="filtrarRazas('${esc(t)}')">${t === 'todas' ? 'Todas' : esc(String(nombresTipo[t] || t).split(' — ')[0])} <small>${n}</small></button>`;
  }).join('') : '';
  const lista = nombres.filter(n => _filtroRazas === 'todas' || guiasRaza[n].tipo === _filtroRazas);
  if (!lista.length){ cont.innerHTML = '<div class="sub">Todavía no hay razas. Crea la primera con «+ Nueva raza».</div>'; return; }
  // Una tarjeta por raza: qué tiene y qué le falta, de un vistazo
  cont.innerHTML = '<div class="crz-razas">' + lista.map(nombre => {
    const r = guiasRaza[nombre];
    const numSemanas = Object.keys(r.semanas || {}).length;
    const numManejo = (r.manejo || []).length;
    const enUso = lotes.filter(l => l.raza === nombre && !l.finalizado).length;
    const comun = razaEsComun(nombre), propia = esGuiaPropia(nombre);
    const nom = JSON.stringify(nombre).replace(/"/g, '&quot;');
    const f = formularioDe(r.tipo);
    return `<div class="crz-raza">
      <div class="crz-raza-cab"><b>${esc(nombre)}</b><span class="pill ${esc(f)}">${esc(String(nombresTipo[r.tipo] || r.tipo).split(' — ')[0])}</span></div>
      <div class="crz-raza-etq">${comun ? '<span class="pill-comun" title="Catálogo común de Angy: lo mantiene el superadmin">Catálogo común</span>' : '<span class="pill-propia-emp">De tu empresa</span>'}${propia ? ' <span class="pill-propia" title="Calculada con los mejores lotes de la granja">Guía propia</span>' : ''}</div>
      <ul class="crz-raza-estado">
        <li class="${numSemanas ? 'ok' : 'falta'}">${numSemanas ? `Guía de crecimiento: ${numSemanas} semana${numSemanas === 1 ? '' : 's'}` : 'Sin guía de crecimiento'}</li>
        <li class="${numManejo ? 'ok' : 'falta'}">${numManejo ? `Plan de vacunas: ${numManejo} aplicaci${numManejo === 1 ? 'ón' : 'ones'}` : 'Sin plan de vacunas'}</li>
        <li class="uso">${enUso ? `En uso: ${enUso} lote${enUso === 1 ? '' : 's'} activo${enUso === 1 ? '' : 's'}` : 'Sin lotes activos'}</li>
      </ul>
      <button type="button" class="btn-secundario btn-chico" onclick="toggleFormNuevaRaza(${nom})">${comun && !esSuperadmin ? '👁 Ver' : '✏️ Editar'}</button>
    </div>`;
  }).join('') + '</div>';
}
function filtrarRazas(t){ _filtroRazas = t; renderListaRazas(); }

// El editor de raza va en tres pasos: datos, guía de crecimiento y plan de vacunas
function pasoRaza(paso){
  const panel = document.getElementById('panelNuevaRaza');
  if (!panel) return;
  panel.querySelectorAll('.crz-pasos button').forEach(b => b.classList.toggle('on', b.dataset.paso === paso));
  panel.querySelectorAll('.crz-paso-cont').forEach(x => { x.hidden = x.dataset.paso !== paso; });
}
function ayudaRazaComun(){
  const a = document.getElementById('ayudaRazaComun'), chk = document.getElementById('razaComun');
  if (!a || !chk) return;
  a.textContent = chk.checked ? 'Un cambio en esta raza lo ven todas las empresas.' : 'Solo la ve y la usa tu empresa.';
}
function cerrarFormRaza(){
  const panel = document.getElementById('panelNuevaRaza');
  if (panel) panel.style.display = 'none';
  _razaEnEdicion = null;
}
const AYUDA_TIPO_RAZA = {
  engorde: 'Engorde: se compara el peso, el consumo y la mortalidad con la guía; la columna de postura no se usa.',
  ponedora: 'Ponedora: además del peso, la guía lleva el % de postura de cada semana.',
  reproductora: 'Reproductora: además del peso, la guía lleva el % de postura (huevo fértil) de cada semana.',
};
function ajustarGuiaSegunTipo(){
  const tipo = (document.getElementById('razaTipo') || {}).value || 'engorde';
  const f = formularioDe(tipo);
  const tabla = document.getElementById('tablaGuiaNuevaRaza');
  if (tabla) tabla.dataset.tipo = f;
  const ayuda = document.getElementById('ayudaTipoRaza');
  if (ayuda) ayuda.textContent = AYUDA_TIPO_RAZA[f] || '';
}
// Cuántas semanas y aplicaciones lleva escritas, en las pestañas y junto a Guardar
function contarRaza(){
  const sem = [...document.querySelectorAll('#tablaGuiaNuevaRaza tr:not(:first-child)')].filter(tr => parseInt(tr.querySelector('input').value)).length;
  const man = [...document.querySelectorAll('#tablaManejoNuevaRaza tr:not(:first-child)')].filter(tr => parseInt(tr.querySelector('input[type="number"]').value)).length;
  const a = document.getElementById('cuentaGuiaRaza'), b = document.getElementById('cuentaManejoRaza'), r = document.getElementById('resumenRaza');
  if (a) a.textContent = sem ? `· ${sem}` : '';
  if (b) b.textContent = man ? `· ${man}` : '';
  if (r) r.textContent = `${sem} semana${sem === 1 ? '' : 's'} de guía · ${man} aplicaci${man === 1 ? 'ón' : 'ones'}`;
}

function toggleFormNuevaRaza(nombreExistente){
  const panel = document.getElementById('panelNuevaRaza');
  if (!panel) return;
  const abrir = panel.style.display === 'none' || !!nombreExistente;
  panel.style.display = abrir ? 'block' : 'none';
  if (!abrir) return;
  
  document.getElementById('tablaGuiaNuevaRaza').querySelectorAll('tr:not(:first-child)').forEach(tr => tr.remove());
  document.getElementById('tablaManejoNuevaRaza').querySelectorAll('tr:not(:first-child)').forEach(tr => tr.remove());
  _razaEnEdicion = nombreExistente || null;
  
  const titulo = document.getElementById('tituloNuevaRaza');
  if (titulo) {
    titulo.textContent = nombreExistente ? (razaEsComun(nombreExistente) && !esSuperadmin ? `Raza: ${nombreExistente}` : `Editar raza: ${nombreExistente}`) : 'Nueva raza';
  }
  
  if (nombreExistente){
    const r = guiasRaza[nombreExistente];
    document.getElementById('razaNombre').value = nombreExistente;
    document.getElementById('razaTipo').value = r.tipo;
    
    Object.keys(r.semanas).sort((a,b) => a-b).forEach(semana => {
      agregarFilaGuia(true);
      const filas = document.querySelectorAll('#tablaGuiaNuevaRaza tr:not(:first-child)');
      const inputs = filas[filas.length - 1].querySelectorAll('input');
      inputs[0].value = semana;
      const fila = r.semanas[semana];
      if (fila.pesoEsperadoG != null) inputs[1].value = fila.pesoEsperadoG;
      if (fila.tempIdealC != null) inputs[2].value = fila.tempIdealC;
      if (fila.mortAcumPct != null) inputs[3].value = fila.mortAcumPct;
      if (fila.consumoAcumG != null) inputs[4].value = fila.consumoAcumG;
      if (fila.produccionPct != null) inputs[5].value = fila.produccionPct;
    });
    
    (r.manejo || []).forEach(item => {
      agregarFilaManejo();
      const filas = document.querySelectorAll('#tablaManejoNuevaRaza tr:not(:first-child)');
      const ultimaFila = filas[filas.length - 1];
      ultimaFila.querySelector('input[type="number"]').value = item.diaVida;
      if (!catalogoMedicinas.includes(item.producto)) catalogoMedicinas.push(item.producto);
      const select = ultimaFila.querySelector('.manejo-producto');
      if (select) select.innerHTML = opcionesCatalogoMedicinas(item.producto);
      const dosisInput = ultimaFila.querySelector('.manejo-dosis');
      if (dosisInput && item.dosis) dosisInput.value = item.dosis;
    });
    
    const conPrograma = Object.values(r.semanas).some(f => Array.isArray(f.alimentoDiaG) || Array.isArray(f.aguaDiaMl) || f.avesM2 || f.faseAlimento);
    const nota = document.getElementById('notaProgramaDiario');
    if (nota) nota.style.display = conPrograma ? '' : 'none';
    if (!Object.keys(r.semanas).length) agregarFilaGuia();
    if (!(r.manejo || []).length) agregarFilaManejo();
  } else {
    document.getElementById('razaNombre').value = '';
    const nota = document.getElementById('notaProgramaDiario');
    if (nota) nota.style.display = 'none';
    agregarFilaGuia();
    agregarFilaManejo();
  }
  // La casilla muestra de quién es la raza de verdad (nueva: de tu empresa)
  const chk = document.getElementById('razaComun');
  if (chk) chk.checked = nombreExistente ? razaEsComun(nombreExistente) : false;
  ayudaRazaComun();
  ajustarGuiaSegunTipo();
  pasoRaza('datos');
  contarRaza();
  if (!panel._contando){ panel.addEventListener('input', contarRaza); panel._contando = true; }
  panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// cargando: true al llenar una raza guardada (no propone número de semana)
function agregarFilaGuia(cargando){
  const tabla = document.getElementById('tablaGuiaNuevaRaza');
  if (!tabla) return;
  const previas = [...tabla.querySelectorAll('tr:not(:first-child)')].map(tr => parseInt(tr.querySelector('input').value) || 0);
  const siguiente = cargando ? '' : (previas.length ? Math.max(...previas) + 1 : 1);
  const tr = document.createElement('tr');
  tr.innerHTML = `<td><input type="number" min="1" style="width:64px;" placeholder="1" value="${siguiente}"></td>
    <td><input type="number" style="width:84px;" placeholder="g"></td>
    <td class="col-temp"><input type="number" style="width:72px;" placeholder="°C"></td>
    <td><input type="number" style="width:80px;" placeholder="%"></td>
    <td><input type="number" style="width:92px;" placeholder="g/ave"></td>
    <td class="col-prod"><input type="number" style="width:72px;" placeholder="%"></td>
    <td><button type="button" class="btn-icono rojo" title="Quitar esta semana" onclick="this.closest('tr').remove(); contarRaza()">✕</button></td>`;
  tabla.appendChild(tr);
  if (!cargando) contarRaza();
}

function agregarFilaManejo(){
  const tabla = document.getElementById('tablaManejoNuevaRaza');
  if (!tabla) return;
  const tr = document.createElement('tr');
  tr.innerHTML = `<td><input type="number" min="1" style="width:76px;" placeholder="Día 1"></td>
    <td>
      <select class="manejo-producto">
        ${opcionesCatalogoMedicinas()}
      </select>
    </td>
    <td><input type="text" class="manejo-dosis" placeholder="Ej: 1 ml/L, ocular" style="width:140px;"></td>
    <td><button type="button" class="btn-icono rojo" title="Quitar esta aplicación" onclick="this.closest('tr').remove(); contarRaza()">✕</button></td>`;
  tabla.appendChild(tr);
}

async function guardarNuevaRaza(){
  if (rolActual !== 'admin') return;
  const nombre = document.getElementById('razaNombre').value.trim();
  const tipo = document.getElementById('razaTipo').value;
  if (!nombre){ mostrarToast('Ponle un nombre a la raza.', 'advertencia'); return; }
  
  const semanasData = {};
  document.querySelectorAll('#tablaGuiaNuevaRaza tr:not(:first-child)').forEach(tr => {
    const inputs = tr.querySelectorAll('input');
    const semana = parseInt(inputs[0].value);
    if (!semana) return;
    // Se conservan los datos extra de la guía oficial (machos, alimento, huevo, nacimiento)
    const previa = razasDB.find(r => r.nombre.toLowerCase() === (_razaEnEdicion || nombre).toLowerCase()) || razasDB.find(r => r.nombre.toLowerCase() === nombre.toLowerCase());
    const fila = { ...((previa && previa.guia_semanas && previa.guia_semanas[semana]) || {}) };
    ['pesoEsperadoG', 'tempIdealC', 'mortAcumPct', 'consumoAcumG', 'produccionPct'].forEach(k => delete fila[k]);
    if (inputs[1].value) fila.pesoEsperadoG = parseFloat(inputs[1].value);
    if (inputs[2].value) fila.tempIdealC = parseFloat(inputs[2].value);
    if (inputs[3].value) fila.mortAcumPct = parseFloat(inputs[3].value);
    if (inputs[4].value) fila.consumoAcumG = parseFloat(inputs[4].value);
    if (inputs[5].value) fila.produccionPct = parseFloat(inputs[5].value);
    semanasData[semana] = fila;
  });
  
  const manejoData = [];
  document.querySelectorAll('#tablaManejoNuevaRaza tr:not(:first-child)').forEach(tr => {
    const diaVida = parseInt(tr.querySelector('input[type="number"]').value);
    const select = tr.querySelector('.manejo-producto');
    const dosis = tr.querySelector('.manejo-dosis')?.value || '';
    const producto = select.value;
    if (!diaVida || !producto || producto === '__otra__') return;
    manejoData.push({ diaVida, producto, dosis });
  });
  
  // Guardar en Supabase (si la raza ya existe se actualiza; si no, se crea)
  const nombreOriginal = _razaEnEdicion || nombre;
  const existente = razasDB.find(r => r.nombre.toLowerCase() === nombreOriginal.toLowerCase())
                 || razasDB.find(r => r.nombre.toLowerCase() === nombre.toLowerCase());
  const filaRaza = { nombre, tipo_crianza: tipo, guia_semanas: semanasData, plan_manejo: manejoData };
  let editable = existente;
  if (existente && existente.empresa_id === null && !esSuperadmin){
    // Raza del catálogo común: solo el superadmin la cambia; con otro nombre se guarda como raza propia
    if (nombre.toLowerCase() === existente.nombre.toLowerCase()){
      mostrarToast('Esta raza es del catálogo común y solo la modifica el superadmin. Para ajustarla, guárdala con otro nombre: quedará como raza propia de tu empresa.', 'advertencia', 8000);
      return;
    }
    editable = null;
  }
  // El superadmin decide con la casilla si la raza es del catálogo común o de su empresa
  if (esSuperadmin){
    const quiereComun = !!(document.getElementById('razaComun') || {}).checked;
    if (!editable){
      if (quiereComun) filaRaza.empresa_id = null;
    } else if (editable.empresa_id === null && !quiereComun){
      if (empresaActualId == null){ mostrarToast('Abre primero la empresa a la que pasará esta raza.', 'advertencia'); return; }
      // Si la usan lotes de otra empresa, no puede dejar de ser común (esos lotes quedarían con una raza ajena)
      const { data: usos } = await supabaseClient.from('lotes').select('id, galpon_id').eq('raza_id', editable.id);
      const mios = new Set(galpones.map(x => String(x.id)));
      if ((usos || []).some(u => !mios.has(String(u.galpon_id)))){
        mostrarToast('Esta raza la usan lotes de otras empresas, así que debe seguir en el catálogo común. Si quieres una versión solo para tu empresa, guárdala con otro nombre.', 'advertencia', 9000);
        return;
      }
      if (!confirm(`¿Pasar "${nombre}" a raza de tu empresa? Dejará de aparecer para las demás empresas.`)) return;
      filaRaza.empresa_id = empresaActualId;
    } else if (editable.empresa_id !== null && editable.empresa_id !== undefined && quiereComun){
      if (!confirm(`¿Pasar "${nombre}" al catálogo común? La verán y la usarán todas las empresas.`)) return;
      filaRaza.empresa_id = null;
    }
  }
  const consulta = editable
    ? supabaseClient.from('razas').update(filaRaza).eq('id', existente.id).select().single()
    : supabaseClient.from('razas').insert([filaRaza]).select().single();
  const { data, error } = await consulta;
  if (error){
    console.error(error);
    const repetida = String(error.code) === '23505' || /duplicate key/i.test(error.message || '');
    mostrarToast(repetida ? `Ya hay otra raza llamada "${nombre}" ${filaRaza.empresa_id === null ? 'en el catálogo común' : 'en tu empresa'}. Usa otro nombre.` : 'No se pudo guardar la raza: ' + mensajeError(error), repetida ? 'advertencia' : 'error', 7000);
    return;
  }
  if (editable) Object.assign(editable, data); else razasDB.push(data);
  // Si se renombró, los lotes que la usan muestran el nombre nuevo
  if (editable && nombreOriginal !== nombre) lotes.forEach(l => { if (l.raza === nombreOriginal) l.raza = nombre; });

  if (editable && _razaEnEdicion && _razaEnEdicion !== nombre) delete guiasRaza[_razaEnEdicion];
  guiasRaza[nombre] = { tipo, semanas: semanasData, manejo: manejoData };
  invalidarGuias();
  
  cerrarFormRaza();
  renderListaRazas();
  mostrarToast(`Raza "${nombre}" guardada (${Object.keys(semanasData).length} semanas, ${manejoData.length} aplicaciones).`, 'exito');
}

// ============================================================
//  USUARIOS
// ============================================================
// Carga los perfiles de usuario y sus galpones asignados (solo admin)
async function cargarUsuarios(){
  if (rolActual !== 'admin') return;
  try {
    const { data: dbUsuarios, error } = await supabaseClient.from('usuarios').select('*').order('nombre');
    if (error) throw error;
    const { data: asignaciones, error: errA } = await supabaseClient.from('usuario_galpones').select('usuario_id, galpon_id');
    if (errA) throw errA;
    const { data: asigGranjas, error: errG } = await supabaseClient.from('usuario_granjas').select('usuario_id, granja_id');
    _granjasSupervisorDisponible = !errG;
    // La cuenta del superadmin no se gestiona desde las empresas
    usuarios = (dbUsuarios || []).filter(u => !u.superadmin).map(u => ({
      id: u.id, nombre: u.nombre, email: u.email, rol: u.rol,
      galpones: (asignaciones || []).filter(a => a.usuario_id === u.id).map(a => a.galpon_id),
      granjas: (errG ? [] : (asigGranjas || [])).filter(a => a.usuario_id === u.id).map(a => a.granja_id)
    }));
  } catch (err) {
    console.error('Error cargando usuarios', err);
  }
  renderListaUsuarios();
}

function renderListaUsuarios(){
  const cont = document.getElementById('listaUsuarios');
  if (!cont) return;
  if (usuarios.length === 0){ cont.innerHTML = '<div class="sub">Todavía no hay usuarios.</div>'; return; }
  // Filtros: granja, rol y texto
  const selG = document.getElementById('filtroUsuarioGranja');
  if (selG){
    const actual = selG.value;
    selG.innerHTML = '<option value="">Todas las granjas</option>' + granjas.map(gr => `<option value="${esc(gr.id)}">${esc(gr.nombre)}</option>`).join('');
    if ([...selG.options].some(o => o.value === actual)) selG.value = actual;
  }
  const fGranja = selG ? selG.value : '';
  const fRol = (document.getElementById('filtroUsuarioRol') || {}).value || '';
  const fTexto = ((document.getElementById('filtroUsuarioTexto') || {}).value || '').trim().toLowerCase();
  const granjasDeUsuario = u => u.rol === 'galponero'
    ? [...new Set((u.galpones || []).map(id => (galpones.find(g => g.id === id) || {}).granjaId).filter(x => x != null).map(String))]
    : u.rol === 'supervisor' && (u.granjas || []).length ? u.granjas.map(String) : null;   // null = todas
  const orden = { admin: 0, supervisor: 1, galponero: 2 };
  const lista = usuarios.filter(u => {
    if (fRol && u.rol !== fRol) return false;
    if (fGranja){ const gs = granjasDeUsuario(u); if (gs && !gs.includes(String(fGranja))) return false; }
    if (fTexto && !(`${u.nombre || ''} ${u.email || ''}`.toLowerCase().includes(fTexto))) return false;
    return true;
  }).sort((a, b) => (orden[a.rol] ?? 9) - (orden[b.rol] ?? 9) || String(a.nombre).localeCompare(String(b.nombre)));
  const contador = document.getElementById('contadorUsuarios');
  if (contador) contador.textContent = lista.length === usuarios.length ? `${usuarios.length} usuario(s)` : `${lista.length} de ${usuarios.length} usuario(s)`;
  if (!lista.length){ cont.innerHTML = '<div class="sub">Ningún usuario coincide con el filtro.</div>'; return; }
  cont.innerHTML = '<div class="grid-usuarios">' + lista.map(u => {
    const susGalpones = (u.galpones || []).map(id => galpones.find(g => g.id === id)).filter(Boolean);
    const granjasIds = [...new Set(susGalpones.map(g => g.granjaId))];
    const granja = u.rol === 'galponero'
      ? (granjasIds.map(id => granjas.find(g => g.id === id)?.nombre).filter(Boolean).join(', ') || '—')
      : u.rol === 'supervisor' && (u.granjas || []).length
        ? u.granjas.map(id => granjas.find(g => g.id === id)?.nombre).filter(Boolean).join(', ')
        : 'Todas';
    const galponTxt = susGalpones.map(g => g.nombre).join(', ') || '—';
    return `<div class="card-galpon" style="margin-bottom:10px;">
      <h4>${esc(u.nombre)}</h4>
      <div class="sub"><span class="pill ${u.rol === 'admin' ? 'engorde' : u.rol === 'supervisor' ? 'ponedora' : 'reproductora'}">${u.rol === 'admin' ? 'Administrador' : u.rol === 'supervisor' ? 'Supervisor' : 'Galponero'}</span></div>
      <div class="sub">${esc(u.email || '')}<br>Granja: ${esc(granja)}${u.rol === 'galponero' ? ' · Galpón: ' + esc(galponTxt) : ''}</div>
      <button class="btn-secundario" onclick="toggleFormNuevoUsuario('${esc(u.id)}')">✏️ Editar</button>
    </div>`;
  }).join('') + '</div>';
}

let _usuarioEnEdicion = null;
let _granjasSupervisorDisponible = true;   // false si aún no se ejecutó el SQL 14

function toggleFormNuevoUsuario(id){
  if (rolActual !== 'admin') return;
  const panel = document.getElementById('panelNuevoUsuario');
  const usuario = id != null ? usuarios.find(u => String(u.id) === String(id)) : null;
  // "+ Agregar usuario" con el formulario de alta ya abierto: se cierra
  if (!usuario && panel.style.display !== 'none' && !_usuarioEnEdicion){ panel.style.display = 'none'; return; }
  _usuarioEnEdicion = usuario;
  panel.style.display = 'block';
  const esYoMismo = usuario && (usuario.email || '').toLowerCase() === usuarioActualEmail;
  document.getElementById('tituloUsuario').textContent = usuario ? `Editar usuario: ${usuario.nombre}` : 'Agregar usuario';
  document.getElementById('uNombre').value = usuario ? usuario.nombre : '';
  const email = document.getElementById('uEmail');
  email.value = usuario ? (usuario.email || '') : '';
  email.disabled = !!usuario;   // el correo enlaza con la cuenta de acceso: no se cambia aquí
  const rol = document.getElementById('uRol');
  rol.value = usuario ? usuario.rol : 'galponero';
  rol.disabled = !!esYoMismo;   // nadie se quita a sí mismo el rol de administrador
  document.getElementById('btnQuitarAcceso').style.display = usuario && !esYoMismo ? 'inline-flex' : 'none';
  document.getElementById('btnRestablecerClave').style.display = usuario && !esYoMismo ? 'inline-flex' : 'none';
  document.getElementById('campoClaveUsuario').style.display = usuario ? 'none' : 'block';
  document.getElementById('uClave').value = usuario ? '' : generarClave();
  actualizarCamposUsuario(usuario ? usuario.galpones : [], usuario ? (usuario.granjas || []) : []);
  if (typeof panel.scrollIntoView === 'function') panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// Lista de galpones con casillas, agrupada por granja
function actualizarCamposUsuario(seleccionados, granjasSeleccionadas){
  const esGalponero = document.getElementById('uRol').value === 'galponero';
  const esSupervisor = document.getElementById('uRol').value === 'supervisor';
  document.getElementById('campoGalponUsuario').style.display = esGalponero ? 'block' : 'none';
  const campoGranjas = document.getElementById('campoGranjasUsuario');
  if (campoGranjas){
    campoGranjas.style.display = esSupervisor ? 'block' : 'none';
    const contG = document.getElementById('uGranjas');
    const marcadasG = Array.isArray(granjasSeleccionadas)
      ? granjasSeleccionadas.map(String)
      : [...contG.querySelectorAll('input:checked')].map(i => i.value);
    contG.innerHTML = granjas.map(gr => `<label style="display:inline-flex; align-items:center; gap:6px; margin:4px 16px 4px 0; color:var(--texto);">
        <input type="checkbox" value="${esc(gr.id)}" ${marcadasG.includes(String(gr.id)) ? 'checked' : ''} style="width:auto; min-height:auto;">
        ${esc(gr.nombre)}</label>`).join('') || '<div class="sub">Todavía no hay granjas creadas.</div>';
  }
  const cont = document.getElementById('uGalpones');
  const marcados = Array.isArray(seleccionados)
    ? seleccionados.map(String)
    : [...cont.querySelectorAll('input:checked')].map(i => i.value);   // al cambiar el rol se respeta lo marcado
  cont.innerHTML = granjas.map(gr => {
    const suyos = galpones.filter(g => String(g.granjaId) === String(gr.id));
    if (!suyos.length) return '';
    return `<div class="sub" style="margin:8px 0 4px; font-weight:600;">${esc(gr.nombre)}</div>` +
      suyos.map(g => `<label style="display:inline-flex; align-items:center; gap:6px; margin:4px 16px 4px 0; color:var(--texto);">
        <input type="checkbox" value="${esc(g.id)}" ${marcados.includes(String(g.id)) ? 'checked' : ''} style="width:auto; min-height:auto;">
        ${esc(g.nombre)}</label>`).join('');
  }).join('') || '<div class="sub">Todavía no hay galpones creados.</div>';
}

async function guardarUsuario(){
  if (rolActual !== 'admin') return;
  const editando = _usuarioEnEdicion;
  const nombre = document.getElementById('uNombre').value.trim();
  const email = editando ? editando.email : document.getElementById('uEmail').value.trim().toLowerCase();
  if (!nombre){ mostrarToast('Ponle un nombre al usuario.', 'advertencia'); return; }
  if (!editando){
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){ mostrarToast('Escribe un correo válido.', 'advertencia'); return; }
    if (usuarios.some(u => (u.email || '').toLowerCase() === email)){ mostrarToast('Ya existe un usuario con ese correo.', 'advertencia'); return; }
  }
  const rol = document.getElementById('uRol').value;
  // Los ids se toman de la lista de galpones para conservar su tipo original
  const marcados = [...document.querySelectorAll('#uGalpones input:checked')].map(i => i.value);
  const galponIds = rol === 'galponero'
    ? galpones.filter(g => marcados.includes(String(g.id))).map(g => g.id)
    : [];
  if (rol === 'galponero' && !galponIds.length){ mostrarToast('Marca al menos un galpón para el galponero.', 'advertencia'); return; }
  const claveTemporal = editando ? '' : document.getElementById('uClave').value.trim();
  if (!editando && !claveSegura(claveTemporal)){ mostrarToast('La contraseña temporal debe tener al menos 8 caracteres, con letras y números.', 'advertencia'); return; }

  // 1. Perfil
  let usuarioId;
  if (editando){
    const { error } = await supabaseClient.from('usuarios').update({ nombre, rol }).eq('id', editando.id);
    if (error){ console.error(error); mostrarToast('No se pudo actualizar el usuario: ' + mensajeError(error), 'error'); return; }
    usuarioId = editando.id;
  } else {
    const { data, error } = await supabaseClient.from('usuarios').insert([{ nombre, email, rol }]).select().single();
    if (error){ console.error(error); mostrarToast('No se pudo crear el usuario: ' + mensajeError(error), 'error'); return; }
    usuarioId = data.id;
  }

  // 2. Galpones asignados: se quitan los desmarcados y se agregan los nuevos
  const actuales = editando ? (editando.galpones || []).map(String) : [];
  const quitar = actuales.filter(id => !galponIds.map(String).includes(id));
  const agregar = galponIds.filter(id => !actuales.includes(String(id)));
  let errorAsignacion = null;
  if (quitar.length){
    const idsQuitar = galpones.filter(g => quitar.includes(String(g.id))).map(g => g.id);
    const { error } = await supabaseClient.from('usuario_galpones').delete().eq('usuario_id', usuarioId).in('galpon_id', idsQuitar);
    if (error) errorAsignacion = error;
  }
  if (agregar.length && !errorAsignacion){
    const { error } = await supabaseClient.from('usuario_galpones').insert(agregar.map(galpon_id => ({ usuario_id: usuarioId, galpon_id })));
    if (error) errorAsignacion = error;
  }
  if (errorAsignacion){
    console.error(errorAsignacion);
    mostrarToast('El usuario se guardó, pero no se pudieron actualizar sus galpones: ' + mensajeError(errorAsignacion), 'error', 7000);
  }

  // 3. Granjas que supervisa (solo supervisor; sin ninguna = todas)
  const marcadasG = rol === 'supervisor' ? [...document.querySelectorAll('#uGranjas input:checked')].map(i => i.value) : [];
  const granjaIds = granjas.filter(g => marcadasG.includes(String(g.id))).map(g => g.id);
  const actualesG = editando ? (editando.granjas || []).map(String) : [];
  const quitarG = actualesG.filter(id => !granjaIds.map(String).includes(id));
  const agregarG = granjaIds.filter(id => !actualesG.includes(String(id)));
  if (!errorAsignacion && (quitarG.length || agregarG.length)){
    if (!_granjasSupervisorDisponible){
      errorAsignacion = new Error('Primero ejecuta en Supabase el archivo sql/14_editar_lote_y_supervisor_por_granja.sql.');
    } else {
      if (quitarG.length){
        const { error } = await supabaseClient.from('usuario_granjas').delete().eq('usuario_id', usuarioId)
          .in('granja_id', granjas.filter(g => quitarG.includes(String(g.id))).map(g => g.id));
        if (error) errorAsignacion = error;
      }
      if (agregarG.length && !errorAsignacion){
        const { error } = await supabaseClient.from('usuario_granjas').insert(agregarG.map(granja_id => ({ usuario_id: usuarioId, granja_id })));
        if (error) errorAsignacion = error;
      }
    }
    if (errorAsignacion){
      console.error(errorAsignacion);
      mostrarToast('El usuario se guardó, pero no se pudieron actualizar sus granjas: ' + mensajeError(errorAsignacion), 'error', 8000);
    }
  }

  document.getElementById('panelNuevoUsuario').style.display = 'none';
  _usuarioEnEdicion = null;
  await cargarUsuarios();
  if (editando){
    if (!errorAsignacion) mostrarToast(`Usuario "${nombre}" actualizado. Verá los cambios la próxima vez que abra la app.`, 'exito', 6000);
    return;
  }
  // 4. Cuenta de acceso (correo y contraseña temporal)
  const r = await gestionarAcceso('crear', email, claveTemporal);
  if (r.ok) mostrarCredenciales(nombre, email, claveTemporal, true);
  else mostrarToast(`Perfil de "${nombre}" creado, pero no se pudo crear su cuenta de acceso: ${r.motivo}. Puedes intentarlo con "🔑 Nueva contraseña temporal".`, 'error', 10000);
}

// ============================================================
//  CUENTAS DE ACCESO Y CONTRASEÑAS
// ============================================================
// Contraseña segura: al menos 8 caracteres, con letras y números
function claveSegura(clave){
  const c = String(clave || '');
  return c.length >= 8 && /[A-Za-zÁÉÍÓÚáéíóúÑñ]/.test(c) && /\d/.test(c);
}

// Contraseña temporal fácil de dictar: palabra + 4 números (ej. Maiz-4821)
function generarClave(){
  const palabras = ['Gallina', 'Pollito', 'Maiz', 'Granja', 'Huevo', 'Plumas', 'Corral', 'Trigo', 'Galpon', 'Campo'];
  const azar = n => { try { const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] % n; } catch (e) { return Math.floor(Math.random() * n); } };
  return palabras[azar(palabras.length)] + '-' + String(1000 + azar(9000));
}
function generarClaveTemporal(){ document.getElementById('uClave').value = generarClave(); }

// Llama al servidor (Vercel) que crea, cambia o elimina cuentas de acceso. Devuelve { ok, status, motivo }
async function gestionarAcceso(accion, email, clave){
  try {
    const token = await tokenSesion();
    const r = await fetch('/api/gestionar-acceso', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ accion, email, clave })
    });
    let cuerpo = {};
    try { cuerpo = await r.json(); } catch (e) {}
    const motivo = r.status === 404 && !cuerpo.error ? 'falta subir a GitHub el archivo api/gestionar-acceso.js' : (cuerpo.error || 'error ' + r.status);
    return { ok: r.ok, status: r.status, motivo };
  } catch (e) {
    return { ok: false, status: 0, motivo: 'sin conexión con el servidor' };
  }
}

function mostrarCredenciales(nombre, email, clave, nuevo){
  document.getElementById('modalTitulo').textContent = nuevo ? '✅ Acceso creado' : '🔑 Nueva contraseña temporal';
  document.getElementById('modalBody').innerHTML = `
    <div class="sub" style="margin-bottom:12px;">Entrégale estos datos a <b>${esc(nombre)}</b>. Al entrar, Angy le pedirá crear su propia contraseña.</div>
    <div class="rol-nota" style="text-align:left; font-size:15px; line-height:1.9;">
      <div>Correo: <b>${esc(email)}</b></div>
      <div>Contraseña temporal: <b style="font-size:18px; letter-spacing:0.03em;">${esc(clave)}</b></div>
    </div>
    <div class="sub" style="margin-top:10px;">Por seguridad, esta contraseña no se vuelve a mostrar.</div>
    <div class="modal-actions"><button onclick="cerrarModal()">Listo</button></div>`;
  document.getElementById('modalEdicion').classList.add('active');
}

async function restablecerClaveUsuario(){
  const u = _usuarioEnEdicion;
  if (rolActual !== 'admin' || !u) return;
  if (!confirm(`¿Dar a ${u.nombre} una contraseña temporal nueva? La que tiene ahora dejará de funcionar.`)) return;
  const clave = generarClave();
  const r = await gestionarAcceso('crear', u.email, clave);   // si no tenía cuenta, se crea
  if (!r.ok){ mostrarToast('No se pudo cambiar la contraseña: ' + r.motivo, 'error', 8000); return; }
  mostrarCredenciales(u.nombre, u.email, clave, false);
}

// Cambiar mi contraseña (obligatorio la primera vez, o cuando el administrador puso una temporal)
let _claveObligatoria = false;
function abrirCambiarClave(obligatorio){
  _claveObligatoria = !!obligatorio;
  document.getElementById('modalTitulo').textContent = obligatorio ? '🔒 Crea tu contraseña' : '🔑 Cambiar mi contraseña';
  document.getElementById('modalBody').innerHTML = `
    <div class="sub" style="margin-bottom:12px;">${obligatorio
      ? 'Entraste con una contraseña temporal. Crea ahora la tuya: solo tú la sabrás.'
      : 'Escribe tu nueva contraseña dos veces.'}</div>
    <div class="campo"><label>Nueva contraseña</label><input type="password" id="claveNueva" autocomplete="new-password" placeholder="Mínimo 8, con letras y números"></div>
    <div class="campo"><label>Repite la contraseña</label><input type="password" id="claveRepetida" autocomplete="new-password"></div>
    <div class="sub">Usa al menos 8 caracteres, con letras y números. Evita tu nombre o tu cédula.</div>
    <div class="modal-actions">
      ${obligatorio ? '' : '<button class="btn-secundario" onclick="cerrarModal()">Cancelar</button>'}
      <button onclick="guardarNuevaClave()">Guardar contraseña</button>
    </div>`;
  const cerrar = document.querySelector('#modalEdicion .btn-cerrar-modal');
  if (cerrar) cerrar.style.display = obligatorio ? 'none' : '';
  document.getElementById('modalEdicion').classList.add('active');
}

async function guardarNuevaClave(){
  const nueva = document.getElementById('claveNueva').value;
  const repetida = document.getElementById('claveRepetida').value;
  if (!claveSegura(nueva)){ mostrarToast('La contraseña debe tener al menos 8 caracteres, con letras y números.', 'advertencia'); return; }
  if (nueva !== repetida){ mostrarToast('Las dos contraseñas no coinciden.', 'advertencia'); return; }
  const { error } = await supabaseClient.auth.updateUser({ password: nueva, data: { debe_cambiar_clave: false } });
  if (error){
    const msg = String(error.message || '');
    mostrarToast(/different|distinta|same/i.test(msg) ? 'La nueva contraseña debe ser distinta de la anterior.' : 'No se pudo cambiar la contraseña: ' + (esErrorDeRed(error) ? 'sin conexión.' : msg), 'error', 7000);
    return;
  }
  _claveObligatoria = false;
  const cerrar = document.querySelector('#modalEdicion .btn-cerrar-modal');
  if (cerrar) cerrar.style.display = '';
  cerrarModal();
  mostrarToast('Contraseña guardada. Úsala la próxima vez que entres.', 'exito', 6000);
}

async function revisarCambioDeClave(){
  try {
    const { data } = await supabaseClient.auth.getSession();
    const meta = data && data.session && data.session.user && data.session.user.user_metadata;
    if (meta && meta.debe_cambiar_clave) abrirCambiarClave(true);
  } catch (e) {}
}

// Quita el perfil del usuario: ya no podrá entrar a Angy (su historial y la bitácora se conservan)
async function quitarAccesoUsuario(){
  const u = _usuarioEnEdicion;
  if (rolActual !== 'admin' || !u) return;
  if ((u.email || '').toLowerCase() === usuarioActualEmail){ mostrarToast('No puedes quitarte el acceso a ti mismo.', 'advertencia'); return; }
  if (!confirm(`¿Quitar el acceso a ${u.nombre}? Ya no podrá entrar a Angy. Los registros que hizo se conservan.`)) return;
  const { error: errA } = await supabaseClient.from('usuario_galpones').delete().eq('usuario_id', u.id);
  if (errA){ mostrarToast('No se pudo quitar el acceso: ' + mensajeError(errA), 'error'); return; }
  if (_granjasSupervisorDisponible) await supabaseClient.from('usuario_granjas').delete().eq('usuario_id', u.id);
  const { error } = await supabaseClient.from('usuarios').delete().eq('id', u.id);
  if (error){ mostrarToast('No se pudo quitar el acceso: ' + mensajeError(error), 'error'); return; }
  document.getElementById('panelNuevoUsuario').style.display = 'none';
  _usuarioEnEdicion = null;
  await cargarUsuarios();
  const r = await gestionarAcceso('eliminar', u.email);
  mostrarToast(r.ok
    ? `${u.nombre} ya no tiene acceso a Angy. Su cuenta de acceso también se eliminó.`
    : `${u.nombre} ya no tiene acceso a Angy. Su cuenta de acceso no se pudo eliminar (${r.motivo}); puedes borrarla en Supabase → Authentication → Users.`, 'exito', 9000);
}

// ============================================================
//  COPILOTO DEL LOTE
//  Lee los registros y avisa en palabras simples cómo va el lote,
//  qué hay que atender y qué toca en los próximos días.
// ============================================================
const _historicoGalpon = {};   // clave galpón|tipo -> { lotes: [{ lote, dias: [...] }] }
const _ultimoLoteGalpon = {};  // galpónId -> { actual, anterior } (resumen productivo, sin dinero)

function fechaCorta(iso){
  return iso ? formatearFechaCorta(new Date(iso + 'T00:00:00')) : '';
}

function diaDeVida(g, fechaIso){
  return Math.round((new Date(fechaIso + 'T00:00:00') - new Date(g.fechaIngreso + 'T00:00:00')) / 86400000) + 1 + edadIngresoDias(g);
}

// Convierte los registros (por fecha) en un arreglo por día de vida, con el saldo de aves de cada día
function diasDeVida(g, entradas){
  const claves = Object.keys(entradas || {}).sort();
  const dias = [];
  let saldo = g.numInicial;
  claves.forEach(k => {
    const e = entradas[k];
    const dia = diaDeVida(g, k);
    if (dia < 1) return;
    const saldoAntes = saldo;
    saldo -= (e.mort || 0) + (e.salida || 0);
    if (e.soloVentas) return;   // día con solo ventas: cuenta para el saldo, no tiene datos del galpón
    dias.push({ fecha: k, dia, saldoAntes, saldo, ...e });
  });
  return dias;
}

function previosOGuia(ev){ return ev.previos != null ? 'tus lotes' : 'guía'; }
// Desde qué día de vida tienen sentido la conversión y el IEP (antes el pollito pesa tan poco que se disparan)
const DIA_MIN_IEP = 7;
// IEP (índice de eficiencia productiva): viabilidad % × peso kg ÷ (edad días × conversión) × 100
function calcularIep(viabilidadPct, pesoG, dia, conversion){
  if (!(viabilidadPct > 0) || !(pesoG > 0) || !(dia > 0) || !(conversion > 0)) return null;
  return viabilidadPct * (pesoG / 1000) / (dia * conversion) * 100;
}
// IEP que daría la guía de la raza en el día D (interpola peso, consumo y mortalidad acumulados entre semanas)
function iepGuiaEnDia(g, D){
  const sem = guiaDe(g) && guiaDe(g).semanas;
  if (!sem || !(D >= 8)) return null;
  const w = Math.ceil(D / 7), f = (D - 7 * (w - 1)) / 7;
  const val = (k, s) => s === 0 ? (k === 'pesoEsperadoG' ? 42 : 0) : (sem[s] && sem[s][k] != null && sem[s][k] !== '' ? num(sem[s][k]) : null);
  const interp = k => { const a = val(k, w - 1), b = val(k, w); return a == null || b == null ? null : a + (b - a) * f; };
  const peso = interp('pesoEsperadoG'), cons = interp('consumoAcumG');
  let mort = interp('mortAcumPct');
  if (mort == null && g.tipo === 'engorde' && !Object.values(sem).some(x => x && x.mortAcumPct != null)) mort = REF_MORT_ENGORDE_SEMANA * D / 7;
  if (!(peso > 0) || !(cons > 0) || mort == null) return null;
  const conv = cons / peso;
  if (conv < 0.8) return null;                                // guía incompleta o con datos que no cuadran
  return calcularIep(100 - mort, peso, D, conv);
}
// Conversión que daría la guía en el día D (consumo acumulado ÷ peso)
function convGuiaEnDia(g, D){
  const sem = guiaDe(g) && guiaDe(g).semanas;
  const peso = pesoGuiaEnDia(g, D);
  if (!sem || !peso) return null;
  const w = Math.max(1, Math.ceil(D / 7)), f = Math.min(1, (D - 7 * (w - 1)) / 7);
  const v = k => k === 0 ? 0 : (sem[k] && Number(sem[k].consumoAcumG) > 0 ? Number(sem[k].consumoAcumG) : null);
  const a = v(w - 1), b = v(w);
  if (a == null || b == null) return null;
  const conv = (a + (b - a) * f) / peso;
  return conv >= 0.8 ? conv : null;
}
// Indicadores de un lote anterior al día D: peso, conversión, mortalidad % e IEP (si llegó a esa edad)
function indicadoresHistEnDia(h, D){
  if (!h.dias.length || !h.lote.numInicial) return null;
  const ini = h.lote.numInicial;
  const hasta = h.dias.filter(d => d.dia <= D);
  const mort = hasta.reduce((t, d) => t + (d.mort || 0), 0), kg = hasta.reduce((t, d) => t + num(d.cons), 0);
  const llego = h.dias[h.dias.length - 1].dia >= D;
  const peso = llego ? pesoCercaDe(h, D) : null;
  const prod = ini - mort;
  const conv = peso && kg > 0 && prod > 0 ? kg / (prod * peso / 1000) : null;
  return { peso, conv, mortPct: llego ? 100 * mort / ini : null, iep: conv ? calcularIep(100 * prod / ini, peso, D, conv) : null };
}

// IEP de un lote anterior en el día D (si llegó a esa edad y se pesó cerca de ese día)
function iepHistoricoEnDia(h, D){
  if (!h.dias.length || h.dias[h.dias.length - 1].dia < D || !h.lote.numInicial) return null;
  const peso = pesoCercaDe(h, D);
  if (!peso) return null;
  const hasta = h.dias.filter(d => d.dia <= D);
  const mort = hasta.reduce((s, d) => s + (d.mort || 0), 0), kg = hasta.reduce((s, d) => s + num(d.cons), 0);
  const prod = h.lote.numInicial - mort;
  if (prod <= 0 || kg <= 0) return null;
  const conv = kg / (prod * peso / 1000);
  return calcularIep(100 * prod / h.lote.numInicial, peso, D, conv);
}
// Compara el IEP del lote con la guía y con sus lotes anteriores a la misma edad.
// Devuelve { iep, dia, guia, previos, nPrevios, ref, bueno, dif, texto }
function evaluarIep(g, ind, hist){
  if (!ind || !ind.iep || !ind.diaIep) return null;
  const D = ind.diaIep;
  const guia = iepGuiaEnDia(g, D);
  const valsPrev = hist && hist.lotes ? hist.lotes.map(h => iepHistoricoEnDia(h, D)).filter(v => v != null) : [];
  const previos = valsPrev.length ? promedio(valsPrev) : null;
  const ref = previos != null ? previos : guia;                // los lotes propios mandan: misma raza, clima y manejo
  const dif = ref ? 100 * (ind.iep / ref - 1) : null;
  const bueno = ref ? ind.iep >= ref * 0.95 : null;            // hasta 5 % por debajo se considera en camino
  const partes = [];
  if (guia != null) partes.push(`guía ${fmtNum(guia, 0)}`);
  if (previos != null) partes.push(`tus lotes anteriores ${fmtNum(previos, 0)}`);
  const texto = partes.length ? `día ${D} · ${partes.join(' · ')}` : `día ${D} · aún sin con qué comparar`;
  return { iep: ind.iep, dia: D, guia, previos, nPrevios: valsPrev.length, ref, bueno, dif, texto };
}

// Indicadores productivos del lote (sin dinero)
// ---------- Modo colas ----------
// Después de la venta principal quedan las colas (aves chicas que se venden después). El supervisor o el
// administrador marca la fecha de esa venta: la crianza se califica con los datos hasta ese día, y lo que
// pasa después (alimento, mortalidad, días extra de las colas) se muestra aparte.
function enColas(g){ return !!(g && g.ventaPrincipal); }
// ¿Este día cuenta para calificar la crianza? (hasta la venta principal, inclusive)
function diaDeCrianza(g, fecha){ return !enColas(g) || fecha <= g.ventaPrincipal; }
function resumenColas(g){
  if (!enColas(g)) return null;
  const vp = g.ventaPrincipal, ent = registrosSimple[g.id] || {};
  let saldo = g.numInicial || 0, aves = null, mort = 0, vendidas = 0, kg = 0, ultPeso = null, ultFecha = null;
  Object.keys(ent).sort().forEach(k => {
    const e = ent[k];
    if (k > vp){
      if (aves == null) aves = saldo;
      mort += e.mort || 0; vendidas += e.salida || 0;
      if (!e.soloVentas){ kg += num(e.cons); if (e.peso) ultPeso = { fecha: k, peso: num(e.peso) }; ultFecha = k; }
    }
    saldo -= (e.mort || 0) + (e.salida || 0);
  });
  if (aves == null) aves = saldo;       // aún no hay días después de la venta
  const fin = g.finalizado && ultFecha ? ultFecha : hoyISO();
  return { desde: vp, aves, mort, vendidas, quedan: saldo, kg, ultPeso, dias: Math.max(0, diasEntre(vp, fin)) };
}
// Aviso del modo colas en el tablero del lote (solo engorde, solo administrador y supervisor).
// La app solo sugiere: la decisión la toma una persona, porque lo que queda puede ser otra venta ya pactada.
function htmlAvisoColas(g){
  if (!esStaff() || !g || g.tipo !== 'engorde' || g.finalizado) return '';
  const idJs = esc(JSON.stringify(g.id));
  if (enColas(g)){
    const c = resumenColas(g);
    return `<div class="aviso-colas en-colas">
      <div><b>🐣 Lote en colas</b> desde la venta principal del ${esc(fechaCortaDia(c.desde))}: quedan <b>${fmtNum(c.quedan, 0)} aves</b>${c.dias ? ` · ${c.dias} día(s) · ${fmtNum(c.kg, 0)} kg de alimento${c.mort ? ` · ${fmtNum(c.mort, 0)} muertas` : ''}` : ''}.
      <small>La conversión, el IEP y el peso frente a la guía se calculan hasta la venta principal. Finaliza el lote cuando salga la última ave.</small></div>
      <button type="button" class="btn-secundario btn-chico" onclick="quitarModoColas(${idJs})">Quitar</button>
    </div>`;
  }
  const vendidas = avesVendidasLote(g);
  if (!vendidas || !g.numInicial) return '';
  const pct = 100 * vendidas / g.numInicial;
  const fecha = fechaVentaMasGrande(g) || hoyISO();
  const fuerte = pct >= 70;
  return `<details class="aviso-colas ${fuerte ? 'sugerido' : ''}" ${fuerte ? 'open' : ''}>
    <summary>${fuerte ? `<b>Ya se vendió el ${fmtNum(pct, 0)} % de las aves.</b> ¿Las que quedan son colas?` : '¿Ya fue la venta principal? Marcar las colas'}</summary>
    <div class="aviso-colas-cuerpo">
      <small>Si las aves que quedan son colas (las más chicas, que se venden después), marca la fecha de la venta principal.
      Así la conversión y el IEP califican la crianza con los datos hasta ese día, y los pesos de las colas no los bajan.
      Si lo que queda es otra venta ya pactada, no hace falta.</small>
      <div class="aviso-colas-fila">
        <label>Venta principal <input type="date" id="fechaVentaPrincipal" value="${esc(fecha)}" min="${esc(g.fechaIngreso || '')}" max="${esc(hoyISO())}"></label>
        <button type="button" class="btn-primario btn-chico" onclick="marcarModoColas(${idJs})">Pasar a colas</button>
      </div>
    </div>
  </details>`;
}
async function guardarVentaPrincipal(g, fecha){
  const { error } = await supabaseClient.rpc('marcar_venta_principal', { p_lote_id: g.id, p_fecha: fecha });
  if (error && funcionNoExiste(error)){
    mostrarToast('Primero ejecuta en Supabase el archivo sql/37_modo_colas.sql.', 'advertencia', 7000);
    return false;
  }
  if (error){ mostrarToast('No se pudo guardar: ' + mensajeError(error), 'error', 6000); return false; }
  g.ventaPrincipal = fecha || null;
  renderGridGalpones();
  if (window._galponDetalleActual === g && document.getElementById('panelDetalleDashboard')?.style.display !== 'none') mostrarDetalleGalpon(g.id);
  return true;
}
async function marcarModoColas(id){
  const g = lotes.find(l => String(l.id) === String(id));
  const f = document.getElementById('fechaVentaPrincipal')?.value;
  if (!g || !f) { mostrarToast('Indica la fecha de la venta principal.', 'advertencia'); return; }
  if (f > hoyISO() || (g.fechaIngreso && f <= g.fechaIngreso)) { mostrarToast('Revisa la fecha: debe ser después del ingreso y no futura.', 'advertencia'); return; }
  if (await guardarVentaPrincipal(g, f)) mostrarToast(`Lote en colas desde la venta del ${fechaCorta(f)}.`, 'exito');
}
async function quitarModoColas(id){
  const g = lotes.find(l => String(l.id) === String(id));
  if (!g || !confirm('¿Quitar el modo colas? Los indicadores volverán a usar todos los pesajes, incluidos los de las colas.')) return;
  if (await guardarVentaPrincipal(g, null)) mostrarToast('Modo colas quitado.', 'exito');
}

// Qué tanto se vendió (para sugerir el modo colas)
function avesVendidasLote(g){
  return Object.values(registrosSimple[g.id] || {}).reduce((t, e) => t + (e.salida || 0), 0);
}
function fechaVentaMasGrande(g){
  let f = null, max = 0;
  Object.entries(registrosSimple[g.id] || {}).forEach(([k, e]) => { if ((e.salida || 0) > max){ max = e.salida; f = k; } });
  return f;
}

function indicadoresProductivos(g){
  const dias = diasDeVida(g, registrosSimple[g.id] || {});
  if (!dias.length) return null;
  const ini = g.numInicial || 0;
  const mort = dias.reduce((s, d) => s + (d.mort || 0), 0);
  const ultimo = dias[dias.length - 1];
  const kgAlimento = dias.reduce((s, d) => s + num(d.cons), 0);
  let pesoUlt = null, diaPeso = null;
  // En colas, el peso que califica la crianza es el último hasta la venta principal
  dias.forEach(d => { if (d.peso && diaDeCrianza(g, d.fecha)) { pesoUlt = num(d.peso); diaPeso = d.dia; } });
  const ind = {
    edad: ultimo.dia,
    mortalidadPct: ini ? 100 * mort / ini : null,
    viabilidadPct: ini ? 100 * (ini - mort) / ini : null,
    saldo: ultimo.saldo,
    kgAlimento, pesoUlt, diaPeso
  };
  // Conversión e IEP (engorde), calculados AL DÍA DEL ÚLTIMO PESAJE: mortalidad y alimento hasta ese día.
  // (Si se usara la edad de hoy con un peso de hace varios días, el IEP saldría más bajo de lo real.)
  if (g.tipo === 'engorde' && pesoUlt && diaPeso >= DIA_MIN_IEP){
    const hasta = dias.filter(d => d.dia <= diaPeso);
    const mortP = hasta.reduce((s, d) => s + (d.mort || 0), 0);
    const kgP = hasta.reduce((s, d) => s + num(d.cons), 0);
    const avesProductivas = ini - mortP;                       // vivas o vendidas
    if (avesProductivas > 0 && kgP > 0){
      ind.conversion = kgP / (avesProductivas * pesoUlt / 1000);
      ind.viabilidadIep = 100 * avesProductivas / ini;
      ind.iep = calcularIep(ind.viabilidadIep, pesoUlt, diaPeso, ind.conversion);
      ind.diaIep = diaPeso;
    }
  }
  if (enColas(g)) ind.colas = resumenColas(g);
  return ind;
}

// Indicadores de postura (ponedoras y reproductoras), calculados sobre las aves que ponen (hembras)
function indicadoresPostura(g){
  if (g.tipo !== 'ponedora' && g.tipo !== 'reproductora') return null;
  const entradas = registrosSimple[g.id] || {};
  const claves = Object.keys(entradas).sort();
  if (!claves.length) return null;
  const hembrasIni = g.tipo === 'reproductora' ? (g.numInicialH || 0) : (g.numInicial || 0);
  let hembras = hembrasIni, machos = g.numInicialM || 0;
  const dias = [];
  claves.forEach(k => {
    const e = entradas[k];
    const hembrasAntes = hembras;
    if (g.tipo === 'reproductora'){ hembras -= e.mortH || 0; machos -= e.mortM || 0; }
    else hembras -= (e.mort || 0) + (e.salida || 0);
    if (e.soloVentas) return;
    const total = (e.huevoComercial || 0) + (e.huevoFertil || 0) + (e.huevoExtra || 0) + (e.huevoRoto || 0);
    dias.push({ fecha: k, total, fertil: e.huevoFertil || 0, roto: e.huevoRoto || 0, cons: num(e.cons), pesoHuevo: e.pesoHuevo ? num(e.pesoHuevo) : null,
      hd: hembrasAntes > 0 ? 100 * total / hembrasAntes : null });
  });
  if (!dias.some(d => d.total > 0)) return null;
  const suma = (arr, k) => arr.reduce((s, d) => s + (d[k] || 0), 0);
  const ult7 = dias.slice(-7), prev7 = dias.slice(-14, -7);
  const total7 = suma(ult7, 'total');
  const ind = {
    hdDia: dias[dias.length - 1].hd,
    hd7: promedio(ult7.map(d => d.hd)),
    hdPrev7: prev7.length >= 4 ? promedio(prev7.map(d => d.hd)) : null,
    huevosTotales: suma(dias, 'total'),
    haa: hembrasIni ? suma(dias, 'total') / hembrasIni : null,                       // huevos por ave alojada
    pctRoto: total7 ? 100 * suma(ult7, 'roto') / total7 : null,
    kgDocena: total7 && suma(ult7, 'cons') ? suma(ult7, 'cons') / (total7 / 12) : null,  // kg de alimento por docena
    hembrasVivas: hembras
  };
  const pesos = dias.filter(d => d.pesoHuevo).slice(-7).map(d => d.pesoHuevo);
  if (pesos.length){
    ind.pesoHuevo = promedio(pesos);
    if (ind.hd7 != null) ind.masaHuevo = ind.hd7 / 100 * ind.pesoHuevo;              // g de huevo por ave al día
  }
  if (g.tipo === 'reproductora'){
    ind.pctIncubable = total7 ? 100 * suma(ult7, 'fertil') / total7 : null;
    ind.higa = hembrasIni ? suma(dias, 'fertil') / hembrasIni : null;                // huevos incubables por gallina alojada
    ind.relacionMH = hembras > 0 ? 100 * machos / hembras : null;                    // machos por cada 100 hembras
  }
  return ind;
}

// Carga (una vez) los registros de los lotes cerrados del mismo galpón y tipo de crianza
async function cargarHistoricoGalpon(g){
  if (!esStaff()) return null;
  const clave = `${g.galponId}|${g.tipo}`;
  if (_historicoGalpon[clave]) return _historicoGalpon[clave];
  const anteriores = lotes.filter(l => String(l.galponId) === String(g.galponId) && l.tipo === g.tipo && l.finalizado && l.id !== g.id && esFechaCalculable(l.fechaIngreso));
  const hist = { lotes: [] };
  if (anteriores.length){
    const { data, error } = await supabaseClient.from('registros_diarios').select(SELECT_REGISTRO).in('lote_id', anteriores.map(l => l.id));
    if (error){ console.warn('No se pudo cargar el historial del galpón', error); return hist; }
    anteriores.forEach(l => {
      const entradas = {};
      (data || []).filter(r => r.lote_id === l.id).forEach(r => { entradas[r.fecha] = mapearRegistro(r); });
      const dias = diasDeVida(l, entradas);
      if (dias.length) hist.lotes.push({ lote: l, dias });
    });
  }
  _historicoGalpon[clave] = hist;
  return hist;
}

function promedio(valores){
  const v = valores.filter(x => x != null && !isNaN(x));
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}
// Mortalidad acumulada (%) de un lote histórico hasta el día D (solo si ese lote llegó a esa edad)
function mortAcumHasta(h, D){
  if (!h.dias.length || h.dias[h.dias.length - 1].dia < D) return null;
  const m = h.dias.filter(d => d.dia <= D).reduce((s, d) => s + (d.mort || 0), 0);
  return h.lote.numInicial ? 100 * m / h.lote.numInicial : null;
}
// Peso promedio registrado cerca del día D (±3 días)
function pesoCercaDe(h, D){
  return promedio(h.dias.filter(d => d.peso && Math.abs(d.dia - D) <= 3).map(d => num(d.peso)));
}
// Series semanales de un lote histórico (para dibujar la curva propia del galpón)
function seriesSemanalesHistoricas(h){
  const s = { chartD1: [], chartD2: [], chartD4: [] };
  const gramosPorSemana = [];
  h.dias.forEach(d => {
    const w = Math.floor((d.dia - 1) / 7);
    s.chartD1[w] = (s.chartD1[w] || 0) + (d.mort || 0);
    if (d.cons && d.saldoAntes > 0) (gramosPorSemana[w] = gramosPorSemana[w] || []).push(num(d.cons) * 1000 / d.saldoAntes);
    if (d.peso) s.chartD4[w] = num(d.peso);
  });
  gramosPorSemana.forEach((arr, w) => { if (arr) s.chartD2[w] = Math.round(promedio(arr)); });
  return s;
}
function curvaPropiaSemanal(hist){
  if (!hist || !hist.lotes.length) return null;
  const todas = hist.lotes.map(seriesSemanalesHistoricas);
  const curva = {};
  ['chartD1', 'chartD2', 'chartD4'].forEach(id => {
    const largo = Math.max(...todas.map(t => t[id].length));
    curva[id] = Array.from({ length: largo }, (_, w) => {
      const p = promedio(todas.map(t => t[id][w]));
      return p == null ? null : Math.round(p * 10) / 10;
    });
  });
  return curva;
}

// Retiros de medicamentos vigentes: no vender antes de la fecha indicada
function retirosVigentes(g){
  const hoy = hoyISO();
  const fines = {};
  Object.entries(registrosSimple[g.id] || {}).forEach(([fecha, e]) => {
    (e.medicinas || []).forEach(m => {
      const p = productoPorId(m.producto_id) || productosDisponibles.find(x => x.nombre === m.nombre);
      const dias = p && p.dias_retiro ? Number(p.dias_retiro) : 0;
      if (!dias) return;
      const fin = new Date(fecha + 'T00:00:00'); fin.setDate(fin.getDate() + dias);
      const finIso = fechaISO(fin);
      if (finIso > hoy && (!fines[p.nombre] || fines[p.nombre].hasta < finIso)) fines[p.nombre] = { producto: p.nombre, aplicado: fecha, hasta: finIso };
    });
  });
  return Object.values(fines).sort((a, b) => b.hasta.localeCompare(a.hasta));
}

// Agenda de los próximos días: vacunas/medicinas programadas y pesaje
function agendaLote(g){
  const agenda = [];
  if (!esFechaCalculable(g.fechaIngreso)) return agenda;
  const diaHoy = diaDeVida(g, hoyISO());
  calcularEstadoManejo(g).forEach(item => {
    if (item.aplicacion) return;
    const falta = item.diaVida - diaHoy;
    if (item.estado === 'pendiente' && falta <= 3){
      agenda.push({ nivel: 'ok', cuando: falta === 0 ? 'Hoy' : falta === 1 ? 'Mañana' : `En ${falta} días`, orden: falta,
        texto: `${item.producto}${item.dosis ? ' · ' + item.dosis : ''} (día ${item.diaVida})` });
    } else if (item.estado === 'amarillo' || item.estado === 'rojo'){
      agenda.push({ nivel: falta === 0 ? 'atencion' : 'alerta', cuando: falta === 0 ? 'Hoy' : `Atrasada ${-falta} día(s)`, orden: falta,
        texto: `${item.producto}${item.dosis ? ' · ' + item.dosis : ''} (día ${item.diaVida})` });
    }
  });
  const dias = diasDeVida(g, registrosSimple[g.id] || {});
  let diaPeso = null;
  dias.forEach(d => { if (d.peso) diaPeso = d.dia; });
  if (diaHoy >= 7 && (diaPeso == null || diaHoy - diaPeso >= 7)){
    agenda.push({ nivel: 'atencion', cuando: 'Hoy', orden: 0,
      texto: diaPeso == null ? 'Pesaje semanal: pesar al menos 30 aves' : `Pesaje semanal (último pesaje: día ${diaPeso})` });
  }
  const recSecciones = recordatorioPesajeSecciones(g);
  if (recSecciones) agenda.push(recSecciones);
  return agenda.sort((a, b) => a.orden - b.orden);
}

// Mensajes del copiloto, ordenados: alerta → atención → bien
function copilotoLote(g, hist){
  const msgs = [];
  const add = (nivel, texto) => msgs.push({ nivel, texto });
  const entradas = registrosSimple[g.id] || {};
  const hoy = hoyISO();
  const guia = guiaDe(g);

  // 1. Días sin registrar
  if (esFechaCalculable(g.fechaIngreso)){
    const faltan = [];
    for (let f = new Date(g.fechaIngreso + 'T00:00:00'); fechaISO(f) < hoy; f.setDate(f.getDate() + 1)){
      const k = fechaISO(f);
      if (!entradas[k] || entradas[k].soloVentas) faltan.push(k);
    }
    if (faltan.length){
      add(faltan.length >= 3 ? 'alerta' : 'atencion',
        `Faltan registrar ${faltan.length} día(s): ${faltan.slice(-3).map(fechaCorta).join(', ')}${faltan.length > 3 ? '…' : ''}`);
    }
  }

  // En colas: lo que importa es venderlas pronto (y no vender con retiro de medicamento)
  if (enColas(g) && !g.finalizado){
    const c = resumenColas(g);
    add('atencion', `Lote en colas: ${fmtNum(c.quedan, 0)} aves después de la venta principal (${fechaCorta(c.desde)}). `
      + `${c.dias ? `Llevan ${c.dias} día(s), ${fmtNum(c.kg, 0)} kg de alimento${c.mort ? ` y ${fmtNum(c.mort, 0)} muertas` : ''}. ` : ''}`
      + `La conversión y el IEP de la crianza quedaron con los datos hasta la venta principal.`);
    if (esStaff()) retirosVigentes(g).forEach(r => add('atencion',
      `No vender aves antes del ${fechaCorta(r.hasta)}: retiro de ${r.producto} (aplicado el ${fechaCorta(r.aplicado)}).`));
    const orden0 = { alerta: 0, atencion: 1, ok: 2 };
    return msgs.sort((a, b) => orden0[a.nivel] - orden0[b.nivel]);
  }

  // 2. Alertas contra la guía de la raza, agua, consumo, uniformidad, vacunas atrasadas
  evaluarAlertasLote(g, obtenerMortalidadSerie(g)).forEach(a => add('alerta', a));

  const dias = diasDeVida(g, entradas);
  if (dias.length){
    const ultimo = dias[dias.length - 1];

    // 3. Tendencia de mortalidad: últimos 3 días contra los 7 anteriores
    if (dias.length >= 6){
      const ult3 = promedio(dias.slice(-3).map(d => d.mort || 0));
      const prev = promedio(dias.slice(-10, -3).map(d => d.mort || 0));
      if (ult3 >= 2 && prev != null && ult3 >= prev * 2){
        add('alerta', `La mortalidad de los últimos 3 días (${fmtNum(ult3)} aves/día) es más del doble del promedio anterior (${fmtNum(prev)} aves/día). Revisar el galpón.`);
      }
    }

    // 4. Mortalidad acumulada contra los lotes anteriores del mismo galpón (a la misma edad)
    if (hist && hist.lotes.length && g.numInicial){
      const D = ultimo.dia;
      const actual = 100 * dias.reduce((s, d) => s + (d.mort || 0), 0) / g.numInicial;
      const ref = promedio(hist.lotes.map(h => mortAcumHasta(h, D)));
      if (ref != null){
        if (actual > ref * 1.25 && actual - ref >= 0.3){
          add('atencion', `Mortalidad acumulada ${fmtNum(actual, 2)} %: más alta que tus lotes anteriores de este galpón a la misma edad (${fmtNum(ref, 2)} % al día ${D}).`);
        } else if (actual < ref * 0.8){
          add('ok', `Mortalidad acumulada ${fmtNum(actual, 2)} %: mejor que tus lotes anteriores de este galpón a la misma edad (${fmtNum(ref, 2)} %).`);
        }
      }
    }

    // 4b. IEP (eficiencia) contra la guía o los lotes anteriores, a la misma edad
    {
      const ev = evaluarIep(g, indicadoresProductivos(g), hist);
      if (ev && ev.ref != null){
        const contra = ev.previos != null ? `tus lotes anteriores de este galpón a la misma edad (${fmtNum(ev.previos, 0)})` : `la guía a la misma edad (${fmtNum(ev.guia, 0)})`;
        if (!ev.bueno) add('atencion', `Eficiencia (IEP) ${fmtNum(ev.iep, 0)} al día ${ev.dia}: ${fmtNum(-ev.dif, 0)} % por debajo de ${contra}. Suele deberse a poco peso, mucho alimento por kilo (desperdicio o mala conversión) o mortalidad alta.`);
        else if (ev.dif >= 5) add('ok', `Eficiencia (IEP) ${fmtNum(ev.iep, 0)} al día ${ev.dia}: ${fmtNum(ev.dif, 0)} % por encima de ${contra}. Buen desempeño.`);
        else add('ok', `Eficiencia (IEP) ${fmtNum(ev.iep, 0)} al día ${ev.dia}: en línea con ${contra}.`);
      }
    }

    // 4c. Uniformidad del último pesaje con muestra (CV y % dentro de ±10 %)
    {
      const u = ultimaUniformidad(g);
      if (u){
        const malo = (u.cv != null && u.cv > 12) || (u.unif != null && u.unif < 70);
        const regular = !malo && ((u.cv != null && u.cv > 10) || (u.unif != null && u.unif < 80));
        const datos = [u.cv != null ? `CV ${fmtNum(u.cv, 1)} %` : '', u.unif != null ? `${fmtNum(u.unif, 0)} % dentro de ±10 %` : ''].filter(Boolean).join(', ');
        if (malo || regular) add(malo ? 'alerta' : 'atencion', `Lote disparejo en el pesaje del día ${u.dia} (${datos}). Revisa espacio en comederos y bebederos, densidad y que el alimento llegue a todos; si viene desde la llegada, compáralo con la ficha de recepción.`);
        else add('ok', `Lote parejo en el pesaje del día ${u.dia} (${datos}).`);
      }
    }

    // 5. Peso: contra la guía (si está dentro de lo normal) y contra los lotes anteriores
    const conPeso = dias.filter(d => d.peso);
    if (conPeso.length){
      const p = conPeso[conPeso.length - 1];
      const filaGuia = guia && guia.semanas ? guia.semanas[Math.ceil(p.dia / 7)] : null;
      if (filaGuia && filaGuia.pesoEsperadoG){
        const dif = 100 * (num(p.peso) - filaGuia.pesoEsperadoG) / filaGuia.pesoEsperadoG;
        if (Math.abs(dif) <= 8) add('ok', `Peso ${fmtNum(p.peso, 0)} g el día ${p.dia}: acorde a la guía (${dif >= 0 ? '+' : ''}${fmtNum(dif)} %).`);
      }
      if (hist && hist.lotes.length){
        const ref = promedio(hist.lotes.map(h => pesoCercaDe(h, p.dia)));
        if (ref){
          const dif = 100 * (num(p.peso) - ref) / ref;
          if (dif <= -5) add('atencion', `El peso va ${fmtNum(-dif)} % por debajo de tus lotes anteriores a la misma edad (${fmtNum(ref, 0)} g).`);
          else if (dif >= 5) add('ok', `El peso va ${fmtNum(dif)} % por encima de tus lotes anteriores a la misma edad (${fmtNum(ref, 0)} g).`);
        }
      }
    }

    // 6. Postura (ponedoras y reproductoras)
    const post = indicadoresPostura(g);
    if (post){
      const semana = Math.ceil(ultimo.dia / 7);
      const fila = guia && guia.semanas ? guia.semanas[semana] : null;
      if (post.hd7 != null && fila && fila.produccionPct != null){
        if (post.hd7 < fila.produccionPct - 5){
          add('atencion', `Postura ${fmtNum(post.hd7)} % (promedio de 7 días), por debajo de la guía (${fila.produccionPct} % en la semana ${semana}).`);
        } else {
          add('ok', `Postura ${fmtNum(post.hd7)} %: acorde a la guía (${fila.produccionPct} % en la semana ${semana}).`);
        }
      }
      // Una caída brusca de la postura suele ser la primera señal de un problema
      if (post.hd7 != null && post.hdPrev7 != null && post.hdPrev7 - post.hd7 >= 5){
        add('alerta', `La postura bajó de ${fmtNum(post.hdPrev7)} % a ${fmtNum(post.hd7)} % en la última semana. Revisar alimento, agua, luz, temperatura y salud.`);
      }
      if (post.pctRoto != null && post.pctRoto > 5){
        add('atencion', `Huevo roto o sucio: ${fmtNum(post.pctRoto)} % en los últimos 7 días (conviene mantenerlo bajo el 3-5 %). Revisar nidos, recolección y calidad de cáscara.`);
      }
      const filaH = guia && guia.semanas ? guia.semanas[semanaDeGalpon(g)] : null;
      if (post.pesoHuevo && filaH && Number(filaH.pesoHuevoG) > 0){
        const dh = (post.pesoHuevo / Number(filaH.pesoHuevoG) - 1) * 100;
        if (dh < -4) add('atencion', `Peso del huevo ${fmtNum(post.pesoHuevo, 1)} g (7 días), ${fmtNum(-dh, 0)} % bajo la guía (${fmtNum(Number(filaH.pesoHuevoG), 1)} g en la semana ${semanaDeGalpon(g)}). Revisar alimento (proteína, energía), agua y temperatura.`);
        else add('ok', `Peso del huevo ${fmtNum(post.pesoHuevo, 1)} g: acorde a la guía (${fmtNum(Number(filaH.pesoHuevoG), 1)} g).`);
      }
      if (g.tipo === 'reproductora' && post.relacionMH != null && (post.relacionMH < 7 || post.relacionMH > 12)){
        add('atencion', `Relación macho:hembra de ${fmtNum(post.relacionMH)} machos por cada 100 hembras (lo habitual es 8 a 10). ${post.relacionMH < 7 ? 'Puede bajar la fertilidad.' : 'Exceso de machos: puede haber estrés y peleas.'}`);
      }
    }
  }

  // 6b. Control de la mortalidad (solo administrador y supervisor)
  if (esStaff()) mensajesControlMortalidad(g).forEach(m => add(m.nivel, m.texto));

  // 6b2. Recepción del pollito y primera semana
  mensajesRecepcion(g).forEach(m => add(m.nivel, m.texto));

  // 6c. Tendencia de la granja: los últimos lotes frente a los mejores (guía propia)
  if (esStaff()){ const t = tendenciaGuiaPropia(g); if (t) add('atencion', t); }

  // 7. Secciones del levante: uniformidad, guía, traspasos y CV a las 20 semanas
  mensajesSeccionesCopiloto(g).forEach(m => add(m.nivel, m.texto));

  // 8. Retiro de medicamentos (solo para quien vende)
  if (esStaff()){
    retirosVigentes(g).forEach(r => add('atencion',
      `No vender ${g.tipo === 'engorde' ? 'aves' : 'aves ni huevos'} antes del ${fechaCorta(r.hasta)}: retiro de ${r.producto} (aplicado el ${fechaCorta(r.aplicado)}).`));
  }

  if (!msgs.some(m => m.nivel !== 'ok')) msgs.unshift({ nivel: 'ok', texto: 'Todo en orden: sin alertas en los registros del lote.' });
  const orden = { alerta: 0, atencion: 1, ok: 2 };
  return msgs.sort((a, b) => orden[a.nivel] - orden[b.nivel]);
}

// ---------- Control de la mortalidad: señales de que el dato no cuadra ----------
// No acusan a nadie: avisan cuándo conviene que el supervisor verifique en el galpón.
function mortalidadHastaDia(lote, D){
  const ini = lote.numInicial || 0;
  if (!ini) return null;
  const dias = diasDeVida(lote, registrosSimple[lote.id] || {});
  if (!dias.length || dias[dias.length - 1].dia < D) return null;
  return 100 * dias.filter(d => d.dia <= D).reduce((s, d) => s + (d.mort || 0), 0) / ini;
}

function mensajesControlMortalidad(g){
  const msgs = [];
  const dias = diasDeVida(g, registrosSimple[g.id] || {});
  if (dias.length < 7 || !g.numInicial) return msgs;
  const ultimo = dias[dias.length - 1];
  const guia = guiaDe(g);

  // a) Engorde: el alimento lo comen las aves que de verdad están. Si cada ave "viva" come
  //    bastante más que la guía y en ese tiempo hubo mortalidad, puede haber más aves que las registradas.
  if (g.tipo === 'engorde' && guia && guia.semanas){
    const tramo = dias.slice(-14).filter(d => num(d.cons) > 0 && d.saldoAntes > 0);
    if (tramo.length >= 7){
      let gReal = 0, gGuia = 0, avesDia = 0;
      tramo.forEach(d => {
        const sem = Math.max(1, Math.ceil(d.dia / 7));
        const f = guia.semanas[sem], fa = guia.semanas[sem - 1];
        if (!f || f.consumoAcumG == null) return;
        const esperado = (num(f.consumoAcumG) - (fa && fa.consumoAcumG != null ? num(fa.consumoAcumG) : 0)) / 7;
        if (!(esperado > 0)) return;
        gReal += num(d.cons) * 1000; gGuia += esperado * d.saldoAntes; avesDia += d.saldoAntes;
      });
      const muertas = tramo.reduce((s, d) => s + (d.mort || 0), 0);
      if (gGuia > 0 && avesDia > 0){
        const exceso = (gReal / gGuia - 1) * 100;
        if (exceso >= 12 && muertas >= Math.max(5, g.numInicial * 0.003)){
          msgs.push({ nivel: 'atencion', texto: `En los últimos ${tramo.length} días cada ave registrada comió ${fmtNum(gReal / avesDia, 0)} g/día, ${fmtNum(exceso, 0)} % más que la guía (${fmtNum(gGuia / avesDia, 0)} g), y se registraron ${fmtNum(muertas, 0)} muertes. Si no hay desperdicio de alimento, puede haber más aves vivas que las registradas: conviene un conteo o verificar la mortalidad.` });
        }
      }
    }
  }

  // b) Contra los otros galpones con lotes del mismo tipo y edad parecida
  const otros = lotes.filter(x => x.id !== g.id && !x.finalizado && x.tipo === g.tipo && x.numInicial && registrosSimple[x.id]);
  const comparables = [];
  otros.forEach(x => {
    const dx = diasDeVida(x, registrosSimple[x.id]);
    if (!dx.length) return;
    const edadX = dx[dx.length - 1].dia;
    if (Math.abs(edadX - ultimo.dia) > 14) return;
    const D = Math.min(edadX, ultimo.dia);
    if (D < 7) return;
    const m = mortalidadHastaDia(x, D), mio = mortalidadHastaDia(g, D);
    if (m != null && mio != null) comparables.push({ x, D, m, mio });
  });
  if (comparables.length){
    const mio = promedio(comparables.map(c => c.mio));
    const ordenados = comparables.map(c => c.m).sort((a, b) => a - b);
    const mediana = ordenados[Math.floor((ordenados.length - 1) / 2)];
    if (mio - mediana >= 0.8 && mio >= mediana * 1.6){
      const nombres = comparables.slice(0, 3).map(c => (galponDeLote(c.x) || {}).nombre || 'otro galpón').join(', ');
      msgs.push({ nivel: 'atencion', texto: `La mortalidad de este lote (${fmtNum(mio, 1)} %) es bastante más alta que la de los otros galpones con lotes de edad parecida (${fmtNum(mediana, 1)} %: ${nombres}). Si no hay una causa clara (enfermedad, calor, falla de equipo), conviene que el supervisor verifique la mortalidad en el galpón.` });
    }
  }

  // c) Cifras demasiado parejas: la mortalidad real varía bastante de un día a otro
  const recientes = dias.slice(-21);
  if (recientes.length >= 14){
    const v = recientes.map(d => d.mort || 0);
    const media = v.reduce((a, b) => a + b, 0) / v.length;
    const varianza = v.reduce((a, b) => a + (b - media) ** 2, 0) / (v.length - 1);
    if (media >= 1.5 && varianza / media < 0.35){
      const min = Math.min(...v), max = Math.max(...v);
      msgs.push({ nivel: 'atencion', texto: `La mortalidad diaria de los últimos ${v.length} días es muy pareja (casi siempre entre ${min} y ${max} aves). La mortalidad real suele variar más de un día a otro: conviene que el supervisor cuente las aves muertas en sus próximas visitas.` });
    }
  }

  // d) Verificaciones del supervisor que no cuadraron
  const hace30 = fechaISO(new Date(Date.now() - 30 * 86400000));
  const ver = (_controlMort.verificaciones[g.id] || []).filter(v => v.contadas < v.reportadas && v.hasta >= hace30);
  if (ver.length){
    const v = ver[0];
    msgs.push({ nivel: 'alerta', texto: `En la verificación del ${fechaCorta(v.hasta)} se contaron ${fmtNum(v.contadas, 0)} aves muertas, pero se registraron ${fmtNum(v.reportadas, 0)} (${fmtNum(v.reportadas - v.contadas, 0)} sin respaldo) entre el ${fechaCorta(v.desde)} y el ${fechaCorta(v.hasta)}.` });
  }
  return msgs;
}

const PUNTO_NIVEL = { alerta: 'punto-rojo', atencion: 'punto-amarillo', ok: 'punto-verde' };

function htmlMensajesCopiloto(lista){
  return lista.map(m => `<div class="fila-manejo"><span class="punto-semaforo ${PUNTO_NIVEL[m.nivel]}"></span><div>${esc(m.texto)}</div></div>`).join('');
}

// Panel del copiloto dentro del lote (administrador y supervisor)
async function renderCopilotoLote(){
  const panel = document.getElementById('panelCopiloto');
  if (!panel) return;
  const g = loteActual;
  if (!g || !esStaff()){ panel.style.display = 'none'; return; }
  panel.style.display = 'block';
  const pintar = (hist) => {
    if (loteActual !== g) return;
    const diaHoy = esFechaCalculable(g.fechaIngreso) ? diaDeVida(g, hoyISO()) : null;
    document.getElementById('tituloCopiloto').textContent = `Copiloto del lote${diaHoy ? ' — día ' + diaHoy + ' de vida' : ''}`;
    const ind = indicadoresProductivos(g);
    const chips = [];
    if (ind){
      if (ind.viabilidadPct != null) chips.push(`Viabilidad <b>${fmtNum(ind.viabilidadPct, 1)} %</b>`);
      if (ind.conversion) chips.push(`Conversión <b>${fmtNum(ind.conversion, 2)}</b>`);
      if (ind.iep){
        const ev = evaluarIep(g, ind, hist);
        chips.push(`IEP <b style="${ev && ev.bueno != null ? (ev.bueno ? 'color:var(--verde);' : 'color:var(--amarillo);') : ''}">${fmtNum(ind.iep, 0)}</b>${ev && ev.ref != null ? ` (${previosOGuia(ev)} ${fmtNum(ev.ref, 0)} al día ${ev.dia})` : ''}`);
      }
      const post = indicadoresPostura(g);
      if (post){
        if (post.hd7 != null) chips.push(`Postura <b>${fmtNum(post.hd7, 1)} %</b> (7 días)`);
        if (post.haa != null) chips.push(`Huevos por ave alojada <b>${fmtNum(post.haa, 1)}</b>`);
        if (post.masaHuevo != null) chips.push(`Masa de huevo <b>${fmtNum(post.masaHuevo, 1)} g</b>/ave/día`);
        if (post.kgDocena != null) chips.push(`<b>${fmtNum(post.kgDocena, 2)} kg</b> de alimento por docena`);
        if (post.pctRoto != null) chips.push(`Roto/sucio <b>${fmtNum(post.pctRoto, 1)} %</b>`);
        if (post.pctIncubable != null) chips.push(`Incubable <b>${fmtNum(post.pctIncubable, 1)} %</b>`);
        if (post.higa != null) chips.push(`Incubables por gallina alojada <b>${fmtNum(post.higa, 1)}</b>`);
        if (post.relacionMH != null) chips.push(`Machos por 100 hembras <b>${fmtNum(post.relacionMH, 1)}</b>`);
      }
      if (ind.pesoUlt) chips.push(`Último peso <b>${fmtNum(ind.pesoUlt, 0)} g</b> (día ${ind.diaPeso})`);
    }
    if (hist && hist.lotes.length) chips.push(`Comparando con <b>${hist.lotes.length}</b> lote(s) anterior(es) de este galpón`);
    document.getElementById('indicadoresCopiloto').innerHTML = chips.length ? chips.join(' · ') : '';
    document.getElementById('mensajesCopiloto').innerHTML = htmlMensajesCopiloto(copilotoLote(g, hist));
    const agenda = agendaLote(g);
    document.getElementById('agendaCopiloto').innerHTML = agenda.length
      ? `<div class="seccion-titulo">Próximos días</div>` + agenda.map(a => `<div class="fila-manejo"><span class="punto-semaforo ${PUNTO_NIVEL[a.nivel]}"></span><div><b>${esc(a.cuando)}:</b> ${esc(a.texto)}</div></div>`).join('')
      : '';
  };
  pintar(null);                       // primero con lo que ya hay
  const [hist] = await Promise.all([cargarHistoricoGalpon(g), cargarControlMortalidad(g), cargarRecepcion(g)]);
  pintar(hist);                       // luego con la comparación del galpón y las verificaciones
  renderControlMortalidad();
}

// Recuadro "Para hoy" del galponero (vacunas y pesaje)
function renderParaHoyGalponero(){
  const cont = document.getElementById('paraHoyTactil');
  if (!cont) return;
  const g = loteActual;
  if (!g || rolActual !== 'galponero'){ cont.innerHTML = ''; return; }
  const agenda = agendaLote(g).filter(a => a.cuando === 'Hoy' || a.cuando === 'Mañana' || a.cuando.startsWith('Atrasada'));
  // Recordatorio amable si el administrador definió las tareas del día como obligatorias y aquí no están activas
  let ocultoHoy = false;
  try { ocultoHoy = localStorage.getItem('angy_recordatorio_avisos') === hoyISO(); } catch (e) {}
  const recordatorio = (!ocultoHoy && typeof estadoAviso === 'function' && estadoAviso('resumen_galponero') === 'obligatorio' && !_avisosActivos && (pushDisponible() || esIphoneSinInstalar()))
    ? `<div class="rol-nota recordatorio-avisos" style="margin:0 0 12px; display:flex; align-items:center; gap:10px;">
        <span style="flex:1;">🔔 Activa los avisos para recibir cada mañana tus tareas.</span>
        <button type="button" class="btn-secundario" style="padding:6px 12px; min-height:auto; font-size:13px;" onclick="activarAvisos()">Activar</button>
        <button type="button" class="cerrar-recordatorio" aria-label="Ocultar por hoy" onclick="ocultarRecordatorioAvisos()">✕</button>
      </div>` : '';
  cont.innerHTML = '';
  renderInfoTactil(g);
  // Los avisos van a la campana de arriba (más limpio)
  const items = [];
  if (recordatorio) items.push({ icono: '🔔', nivel: 'atencion', html: 'Activa los avisos para recibir cada mañana tus tareas.',
    botones: `<button type="button" class="btn-chico" onclick="activarAvisos()">Activar</button><button type="button" class="btn-secundario btn-chico" onclick="ocultarRecordatorioAvisos()">Hoy no</button>` });
  const recep = itemRecepcionGalponero(g);
  if (recep) items.push(recep);
  const faltanTodos = diasSinRegistrarGalponero(g);
  // Los de los últimos 2 días los puede completar él; los más antiguos, el supervisor
  const limiteOlvido = fechaMasDias(hoyISO(), -DIAS_OLVIDO_GALPONERO);
  const faltan = faltanTodos.filter(f => f >= limiteOlvido), viejos = faltanTodos.filter(f => f < limiteOlvido);
  if (faltan.length) items.push({ icono: '📅', nivel: 'alerta',
    html: `Olvidaste registrar ${faltan.length === 1 ? 'el día' : faltan.length + ' días'}: <b>${faltan.map(fechaCorta).join(', ')}</b>. Aún puedes completarlo${faltan.length > 1 ? 's' : ''} (hasta ${DIAS_OLVIDO_GALPONERO} días atrás).`,
    botones: `<button type="button" class="btn-chico" onclick="irADiaTactil('${faltan[0]}')">Registrar ${esc(fechaCorta(faltan[0]))}</button>` });
  if (viejos.length) items.push({ icono: '🔒', nivel: 'atencion',
    html: `${viejos.length === 1 ? 'Un día quedó' : viejos.length + ' días quedaron'} sin registro y ya pasó el plazo${viejos.length > 3 ? ' (los más recientes)' : ''}: <b>${viejos.slice(-3).map(fechaCorta).join(', ')}</b>. Avísale al supervisor para que lo${viejos.length > 1 ? 's' : ''} complete.` });
  agenda.forEach(a => items.push({ icono: '📋', nivel: a.cuando.startsWith('Atrasada') ? 'alerta' : a.cuando === 'Hoy' ? 'atencion' : 'ok',
    html: `<b>${esc(a.cuando)}:</b> ${esc(a.texto)}` }));
  renderCampanaAvisos(items);
}

function ocultarRecordatorioAvisos(){
  try { localStorage.setItem('angy_recordatorio_avisos', hoyISO()); } catch (e) {}
  renderParaHoyGalponero();
}

// ============================================================
//  MENÚ "MI CUENTA" (avisos, contraseña y cerrar sesión)
// ============================================================
function iniciales(nombre){
  const partes = String(nombre || '').trim().split(/\s+/).filter(Boolean);
  return ((partes[0] || '?')[0] + (partes.length > 1 ? partes[partes.length - 1][0] : '')).toUpperCase();
}
function actualizarBotonPerfil(){
  const btn = document.getElementById('btnPerfil');
  if (!btn) return;
  const perfil = (typeof leerRolDeCache === 'function' && leerRolDeCache(usuarioActualEmail)) || {};
  btn.textContent = perfil.nombre ? iniciales(perfil.nombre) : '👤';
  const avisos = document.getElementById('btnAvisos');
  const sinAvisos = avisos && avisos.style.display !== 'none' && !_avisosActivos;
  btn.classList.toggle('con-punto', !!sinAvisos);
}
function alternarMenuPerfil(ev){
  if (ev) ev.stopPropagation();
  const menu = document.getElementById('menuPerfil');
  if (!menu) return;
  const abrir = menu.style.display === 'none';
  if (abrir){
    const perfil = (typeof leerRolDeCache === 'function' && leerRolDeCache(usuarioActualEmail)) || {};
    const ROLES = { admin: 'Administrador', supervisor: 'Supervisor', galponero: 'Galponero' };
    document.getElementById('menuPerfilUsuario').innerHTML = `<b>${esc(perfil.nombre || usuarioActualEmail || '')}</b><span>${esc(esSuperadmin ? 'Superadmin' : (ROLES[rolActual] || ''))}${empresaDB && empresaDB.nombre ? ' · ' + esc(empresaDB.nombre) : ''}</span>`;
    const avisos = document.getElementById('btnAvisos');
    const item = document.getElementById('menuPerfilAvisos');
    if (item && avisos){ item.style.display = avisos.style.display === 'none' ? 'none' : ''; item.textContent = avisos.textContent; }
  }
  menu.style.display = abrir ? 'block' : 'none';
}
function cerrarMenuPerfil(){
  const menu = document.getElementById('menuPerfil');
  if (menu) menu.style.display = 'none';
}
document.addEventListener('click', e => {
  const cont = document.getElementById('menuPerfilCont');
  if (cont && !cont.contains(e.target)) cerrarMenuPerfil();
});

// Resumen del último lote cerrado de cada galpón sin lote vigente (sin dinero; también para el galponero)
async function cargarUltimosLotes(){
  const pendientes = galpones.filter(gp => !loteVigente(gp.id));
  let cambio = false;
  for (const gp of pendientes){
    const cerrados = lotesDeGalpon(gp.id).filter(l => l.finalizado).sort((a, b) => b.numero - a.numero).slice(0, 2);
    if (!cerrados.length) continue;
    const [r1, r2] = await Promise.all(cerrados.map(l => supabaseClient.rpc('resumen_productivo_lote', { p_lote_id: l.id })));
    if (r1 && r1.error){
      if (funcionNoExiste(r1.error)) return;   // falta el SQL 10
      continue;
    }
    _ultimoLoteGalpon[gp.id] = { actual: r1 && r1.data, anterior: r2 && !r2.error ? r2.data : null };
    cambio = true;
  }
  if (cambio) renderGridGalpones();
}

function htmlUltimoLote(galponId){
  const u = _ultimoLoteGalpon[galponId];
  if (!u || !u.actual) return '';
  const a = u.actual, b = u.anterior;
  const partes = [`cerrado el ${fechaCorta(a.fecha_cierre)}`];
  if (a.mortalidad_pct != null) partes.push(`mortalidad ${fmtNum(a.mortalidad_pct, 1)} %`);
  if (a.peso_final_g) partes.push(`peso final ${fmtNum(a.peso_final_g, 0)} g`);
  if (a.dias) partes.push(`${a.dias} días`);
  let comparacion = '';
  if (b && b.mortalidad_pct != null && a.mortalidad_pct != null){
    const mejor = num(a.mortalidad_pct) < num(b.mortalidad_pct);
    const igual = Math.abs(num(a.mortalidad_pct) - num(b.mortalidad_pct)) < 0.05;
    comparacion = igual ? '' : `<br><span style="color:${mejor ? 'var(--verde)' : 'var(--amarillo)'};">${mejor ? '▲ Mejor' : '▼ Más alta'} que el lote anterior (${fmtNum(b.mortalidad_pct, 1)} %)</span>`;
  }
  return `<div class="sub" style="margin-top:6px;"><b>Último lote (Lote ${a.numero_lote}):</b> ${esc(partes.join(' · '))}${comparacion}</div>`;
}

// ============================================================
//  COSTOS, VENTAS Y RENTABILIDAD DEL LOTE (administrador y supervisor)
// ============================================================
const CATEGORIAS_COSTO = {
  aves: 'Aves (pollito / pollita)', medicinas: 'Medicinas y vacunas', cama: 'Cama / viruta', gas: 'Gas / calefacción',
  luz: 'Luz', agua: 'Agua', mano_obra: 'Mano de obra', transporte: 'Transporte', limpieza: 'Limpieza y desinfección', otro: 'Otros costos'
};
const NOMBRES_COSTO_RESUMEN = {
  ...CATEGORIAS_COSTO,
  aves_automatico: 'Aves (precio por ave × aves iniciales)', alimento: 'Alimento (inventario)', medicinas_inventario: 'Medicinas y vacunas (inventario)'
};
const TIPOS_VENTA = {
  aves: 'Aves', huevos: 'Huevos', huevo_fertil: 'Huevo fértil (venta)', incubacion: 'Huevo fértil a incubación propia',
  descarte: 'Aves de descarte', otro: 'Otros ingresos'
};
const CLASIFICACIONES_VENTA = {
  aves: ['Machos', 'Hembras', 'Mixto'],
  huevos: ['Jumbo', 'Extra', 'Grande', 'Mediano', 'Pequeño', 'Roto / sucio'],
  huevo_fertil: ['Incubable', 'Doble yema'],
  incubacion: ['Incubable'],
  descarte: ['Gallinas', 'Gallos'],
  otro: ['Gallinaza', 'Pollinaza', 'Sacos vacíos']
};
let economiaLote = { resumen: null, costos: [], ventas: [], disponible: true };
let _formEconomia = null;

function tiposVentaPara(tipoCrianza){
  if (tipoCrianza === 'engorde') return ['aves', 'descarte', 'otro'];
  if (tipoCrianza === 'ponedora') return ['huevos', 'descarte', 'otro'];
  if (tipoCrianza === 'reproductora') return ['huevo_fertil', 'incubacion', 'huevos', 'descarte', 'otro'];
  return Object.keys(TIPOS_VENTA);
}

function funcionNoExiste(error){
  return /Could not find the function|does not exist|schema cache/i.test((error && error.message) || '');
}

async function cargarEconomiaLote(){
  const panel = document.getElementById('panelEconomiaLote');
  if (!panel) return;
  if (!esStaff() || !loteActual){ panel.style.display = 'none'; return; }
  panel.style.display = 'block';
  const g = loteActual;
  const [res, costos, ventas] = await Promise.all([
    supabaseClient.rpc('resumen_lote', { p_lote_id: g.id }),
    supabaseClient.from('costos_lote').select('*').eq('lote_id', g.id).order('fecha', { ascending: false }),
    supabaseClient.from('ventas_lote').select('*').eq('lote_id', g.id).order('fecha', { ascending: false })
  ]);
  const errFalta = [res.error, costos.error, ventas.error].find(e => e && funcionNoExiste(e));
  if (errFalta){
    economiaLote = { resumen: null, costos: [], ventas: [], disponible: false };
    document.getElementById('economiaKpis').innerHTML = '';
    document.getElementById('economiaDetalle').innerHTML = '<div class="sub">Falta activar esta función: ejecuta en Supabase el archivo <b>sql/08_costos_ventas_liquidacion.sql</b>.</div>';
    return;
  }
  if (res.error || costos.error || ventas.error){
    const err = res.error || costos.error || ventas.error;
    console.error(err);
    if (!esErrorDeRed(err)) mostrarToast('No se pudo cargar costos y ventas: ' + mensajeError(err), 'error');
    return;
  }
  if (loteActual !== g) return;   // el usuario ya cambió de lote
  economiaLote = { resumen: res.data, costos: costos.data || [], ventas: ventas.data || [], disponible: true };
  renderEconomiaLote();
}

// Tabla de resumen (se usa en el lote vigente y en la liquidación de lotes cerrados)
function htmlResumenEconomico(r){
  const costos = Object.entries(r.costos || {}).filter(([, v]) => num(v) > 0)
    .sort((a, b) => num(b[1]) - num(a[1]));
  const ingresos = Object.entries(r.ingresos || {}).filter(([, v]) => num(v) !== 0);
  const indicadores = [
    ['Aves iniciales', fmtNum(r.aves_iniciales, 0)],
    ['Mortalidad', `${fmtNum(r.mortalidad, 0)} (${r.mortalidad_pct != null ? fmtNum(r.mortalidad_pct, 2) + '%' : '—'})`],
    ['Aves vendidas', fmtNum(r.aves_vendidas, 0)],
    ['Saldo de aves', fmtNum(r.saldo_aves, 0)],
    ['Alimento consumido', fmtNum(r.kg_alimento, 0) + ' kg'],
    r.kg_vendidos > 0 ? ['Kg vendidos (por peso)', fmtNum(r.kg_vendidos, 1) + ' kg'] : null,
    r.huevos_producidos > 0 ? ['Huevos producidos', fmtNum(r.huevos_producidos, 0)] : null,
    r.costo_por_ave_vendida != null ? ['Costo por ave vendida', fmtDinero(r.costo_por_ave_vendida)] : null,
    r.costo_por_kg_vendido != null ? ['Costo por kg vendido', fmtDinero(r.costo_por_kg_vendido)] : null,
    r.costo_por_huevo != null ? ['Costo por huevo', '$' + num(r.costo_por_huevo).toFixed(4)] : null,
    ['Días del lote', fmtNum(r.dias, 0)]
  ].filter(Boolean);
  return `<div class="fila-campos" style="align-items:flex-start; gap:24px;">
    <div style="flex:1; min-width:240px;">
      <div class="seccion-titulo">Costos</div>
      <table>${costos.map(([k, v]) => `<tr><td>${esc(NOMBRES_COSTO_RESUMEN[k] || k)}</td><td style="text-align:right;">${fmtDinero(v)}</td></tr>`).join('') || '<tr><td class="sub">Sin costos todavía</td></tr>'}
        <tr class="fila-total"><td><b>Total</b></td><td style="text-align:right;"><b>${fmtDinero(r.costo_total)}</b></td></tr></table>
    </div>
    <div style="flex:1; min-width:240px;">
      <div class="seccion-titulo">Ingresos</div>
      <table>${ingresos.map(([k, v]) => `<tr><td>${esc(TIPOS_VENTA[k] || k)}</td><td style="text-align:right;">${fmtDinero(v)}</td></tr>`).join('') || '<tr><td class="sub">Sin ventas todavía</td></tr>'}
        <tr class="fila-total"><td><b>Total</b></td><td style="text-align:right;"><b>${fmtDinero(r.ingreso_total)}</b></td></tr></table>
    </div>
    <div style="flex:1; min-width:240px;">
      <div class="seccion-titulo">Indicadores</div>
      <table>${indicadores.map(([k, v]) => `<tr><td>${esc(k)}</td><td style="text-align:right;">${v}</td></tr>`).join('')}</table>
    </div>
  </div>`;
}

function htmlKpisEconomicos(r){
  const util = num(r.utilidad);
  return `
    <div class="kpi"><div class="label">Costo total</div><div class="valor">${fmtDinero(r.costo_total)}</div></div>
    <div class="kpi"><div class="label">Ingresos</div><div class="valor">${fmtDinero(r.ingreso_total)}</div></div>
    <div class="kpi"><div class="label">${util >= 0 ? 'Utilidad' : 'Pérdida'}</div><div class="valor" style="color:${util >= 0 ? 'var(--verde)' : 'var(--rojo)'};">${fmtDinero(util)}</div></div>
    <div class="kpi"><div class="label">Rentabilidad</div><div class="valor" style="color:${util >= 0 ? 'var(--verde)' : 'var(--rojo)'};">${r.rentabilidad_pct != null ? fmtNum(r.rentabilidad_pct, 1) + '%' : '—'}</div><div class="delta" style="color:var(--texto-secundario);">utilidad / costo</div></div>`;
}

function renderEconomiaLote(){
  const r = economiaLote.resumen;
  if (!r) return;
  document.getElementById('economiaKpis').innerHTML = htmlKpisEconomicos(r);
  const puedeBorrar = !loteActual.finalizado || rolActual === 'admin';
  const costos = economiaLote.costos, ventas = economiaLote.ventas;
  document.getElementById('economiaDetalle').innerHTML = htmlResumenEconomico(r) + `
    <div class="seccion-titulo">Ventas registradas</div>
    ${ventas.length ? `<div class="tabla-scroll"><table>
      <tr><th>Fecha</th><th>Tipo</th><th>Clasificación</th><th>Cantidad</th><th>Precio</th><th>Total</th><th>Cliente / doc.</th><th></th></tr>
      ${ventas.map(v => `<tr>
        <td style="white-space:nowrap;">${formatearFechaCorta(new Date(v.fecha + 'T00:00:00'))}</td>
        <td>${esc(TIPOS_VENTA[v.tipo] || v.tipo)}</td>
        <td>${esc(v.clasificacion || '—')}</td>
        <td>${fmtNum(v.cantidad, 2)}${v.modalidad === 'peso' ? ` · ${fmtNum(v.peso_kg, 2)} kg` : ''}</td>
        <td>${fmtDinero(v.precio_unitario)} ${v.modalidad === 'peso' ? '/kg' : '/u'}</td>
        <td><b>${fmtDinero(v.total)}</b></td>
        <td style="font-size:12px;">${esc([v.cliente, v.documento].filter(Boolean).join(' · ') || '—')}</td>
        <td>${puedeBorrar ? `<button class="btn-secundario" style="padding:3px 8px; min-height:auto; font-size:11px;" onclick="anularVenta(${v.id})">Anular</button>` : ''}</td>
      </tr>`).join('')}
    </table></div>` : '<div class="sub">Todavía no hay ventas.</div>'}
    <div class="seccion-titulo">Otros costos registrados</div>
    ${costos.length ? `<div class="tabla-scroll"><table>
      <tr><th>Fecha</th><th>Categoría</th><th>Descripción</th><th>Monto</th><th>Registró</th><th></th></tr>
      ${costos.map(c => `<tr>
        <td style="white-space:nowrap;">${formatearFechaCorta(new Date(c.fecha + 'T00:00:00'))}</td>
        <td>${esc(CATEGORIAS_COSTO[c.categoria] || c.categoria)}</td>
        <td>${esc(c.descripcion || '—')}</td>
        <td><b>${fmtDinero(c.monto)}</b></td>
        <td style="font-size:12px;">${esc(c.creado_por || '')}</td>
        <td>${puedeBorrar ? `<button class="btn-secundario" style="padding:3px 8px; min-height:auto; font-size:11px;" onclick="eliminarCosto(${c.id})">Quitar</button>` : ''}</td>
      </tr>`).join('')}
    </table></div>` : '<div class="sub">Todavía no hay otros costos. Agrega cama, gas, luz, mano de obra, etc.</div>'}`;
  tarjetizarTablas(document.getElementById('economiaDetalle'));
}

function abrirFormEconomia(tipo){
  if (!esStaff() || !loteActual) return;
  if (!economiaLote.disponible){ mostrarToast('Primero ejecuta el SQL 08 en Supabase.', 'advertencia'); return; }
  const cont = document.getElementById('economiaForm');
  if (_formEconomia === tipo){ cerrarFormEconomia(); return; }   // segundo clic: se cierra
  _formEconomia = tipo;
  const fecha = `<div class="campo"><label>Fecha</label><input type="date" id="ecoFecha" value="${hoyISO()}" min="${esc(loteActual.fechaIngreso)}" max="${hoyISO()}"></div>`;
  let html;
  if (tipo === 'costo'){
    html = `<div class="seccion-titulo">Registrar costo</div>
      <div class="fila-campos">${fecha}
        <div class="campo"><label>Categoría</label><select id="ecoCategoria">${Object.entries(CATEGORIAS_COSTO).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select></div>
        <div class="campo"><label>Monto ($)</label><input type="number" id="ecoMonto" min="0" step="0.01"></div>
      </div>
      <div class="campo"><label>Descripción (opcional)</label><input type="text" id="ecoDescripcion" style="max-width:none;" placeholder="Ej: 20 sacos de viruta / Planilla de luz de noviembre"></div>`;
  } else {
    const tipos = tiposVentaPara(loteActual.tipo);
    html = `<div class="seccion-titulo">Registrar venta</div>
      <div class="fila-campos">${fecha}
        <div class="campo"><label>Qué se vende</label><select id="ecoTipoVenta" onchange="actualizarFormVenta()">${tipos.map(t => `<option value="${t}">${esc(TIPOS_VENTA[t])}</option>`).join('')}</select></div>
        <div class="campo"><label>Clasificación</label><input type="text" id="ecoClasificacion" list="ecoListaClasif" placeholder="Opcional"><datalist id="ecoListaClasif"></datalist></div>
      </div>
      <div class="fila-campos">
        <div class="campo"><label id="ecoEtqCantidad">Cantidad</label><input type="number" id="ecoCantidad" min="0" step="1" oninput="actualizarTotalVenta()"></div>
        <div class="campo"><label>Se vende</label><select id="ecoModalidad" onchange="actualizarFormVenta()"><option value="unidad">Por unidad</option><option value="peso">Por peso (kg)</option></select></div>
        <div class="campo" id="ecoCampoPeso" style="display:none;"><label>Peso total (kg)</label><input type="number" id="ecoPeso" min="0" step="0.01" oninput="actualizarTotalVenta()"></div>
        <div class="campo"><label id="ecoEtqPrecio">Precio por unidad ($)</label><input type="number" id="ecoPrecio" min="0" step="0.0001" oninput="actualizarTotalVenta()"></div>
      </div>
      <div class="fila-campos">
        <div class="campo"><label>Cliente (opcional)</label><input type="text" id="ecoCliente"></div>
        <div class="campo"><label>N.º factura / guía (opcional)</label><input type="text" id="ecoDocumento"></div>
        <div class="campo campo-auto"><label>Total</label><input type="text" id="ecoTotal" disabled value="$0,00"></div>
      </div>
      <div class="rol-nota" id="ecoNotaVenta" style="margin-top:0;"></div>`;
  }
  cont.innerHTML = `<div style="border:1px dashed var(--borde); border-radius:10px; padding:12px 16px; margin:12px 0;">
    <form onsubmit="event.preventDefault(); guardarEconomia();">${html}
      <div class="botones-fila"><button type="submit" id="btnGuardarEconomia">Guardar</button>
      <button type="button" class="btn-secundario" onclick="cerrarFormEconomia()">Cancelar</button></div>
    </form></div>`;
  if (tipo === 'venta') actualizarFormVenta();
}

function cerrarFormEconomia(){
  _formEconomia = null;
  const cont = document.getElementById('economiaForm');
  if (cont) cont.innerHTML = '';
}

function actualizarFormVenta(){
  const tipo = document.getElementById('ecoTipoVenta').value;
  const porPeso = document.getElementById('ecoModalidad').value === 'peso';
  const esAves = tipo === 'aves' || tipo === 'descarte';
  document.getElementById('ecoListaClasif').innerHTML = (CLASIFICACIONES_VENTA[tipo] || []).map(c => `<option value="${esc(c)}">`).join('');
  document.getElementById('ecoCampoPeso').style.display = porPeso ? 'block' : 'none';
  document.getElementById('ecoEtqPrecio').textContent = porPeso ? 'Precio por kg ($)' : 'Precio por unidad ($)';
  document.getElementById('ecoEtqCantidad').textContent = esAves ? 'Número de aves' : (tipo === 'otro' ? 'Cantidad' : 'Número de huevos');
  document.getElementById('ecoCantidad').step = esAves || tipo !== 'otro' ? '1' : '0.01';
  const nota = document.getElementById('ecoNotaVenta');
  nota.style.display = 'block';
  nota.textContent = esAves
    ? 'Las aves vendidas se descuentan del saldo del galpón en esa fecha.'
    : tipo === 'incubacion'
      ? 'Huevo enviado a la incubadora propia: usa un valor interno por huevo para que el lote refleje su aporte.'
      : (porPeso ? 'Se cobra por el peso total; el número de unidades queda como referencia.' : 'Total = cantidad × precio.');
  actualizarTotalVenta();
}

function actualizarTotalVenta(){
  const porPeso = document.getElementById('ecoModalidad').value === 'peso';
  const base = porPeso ? num(document.getElementById('ecoPeso').value) : num(document.getElementById('ecoCantidad').value);
  document.getElementById('ecoTotal').value = fmtDinero(base * num(document.getElementById('ecoPrecio').value));
}

async function guardarEconomia(){
  if (!esStaff() || !loteActual || !_formEconomia) return;
  const g = loteActual;
  const btn = document.getElementById('btnGuardarEconomia');
  const fecha = document.getElementById('ecoFecha').value;
  if (!fecha){ mostrarToast('Indica la fecha.', 'advertencia'); return; }
  let error;
  btn.disabled = true;
  if (_formEconomia === 'costo'){
    const monto = parseFloat(document.getElementById('ecoMonto').value);
    if (!(monto > 0)){ btn.disabled = false; mostrarToast('Indica el monto.', 'advertencia'); return; }
    ({ error } = await supabaseClient.from('costos_lote').insert([{
      lote_id: g.id, fecha, categoria: document.getElementById('ecoCategoria').value,
      descripcion: document.getElementById('ecoDescripcion').value.trim() || null, monto
    }]));
  } else {
    const tipo = document.getElementById('ecoTipoVenta').value;
    const venta = {
      lote_id: g.id, fecha, tipo,
      clasificacion: document.getElementById('ecoClasificacion').value.trim() || null,
      cantidad: parseFloat(document.getElementById('ecoCantidad').value) || 0,
      modalidad: document.getElementById('ecoModalidad').value,
      peso_kg: parseFloat(document.getElementById('ecoPeso').value) || null,
      precio_unitario: parseFloat(document.getElementById('ecoPrecio').value),
      cliente: document.getElementById('ecoCliente').value.trim() || null,
      documento: document.getElementById('ecoDocumento').value.trim() || null
    };
    if (isNaN(venta.precio_unitario)){ btn.disabled = false; mostrarToast('Indica el precio.', 'advertencia'); return; }
    // Retiro de medicamentos: aviso antes de vender aves o huevos
    if (['aves', 'descarte', 'huevos', 'huevo_fertil'].includes(tipo)){
      const retiro = retirosVigentes(g).find(r => fecha < r.hasta);
      if (retiro && !confirm(`⚠ Período de retiro: ${retiro.producto} se aplicó el ${fechaCorta(retiro.aplicado)} y no se debería vender antes del ${fechaCorta(retiro.hasta)}.\n\n¿Registrar la venta de todos modos?`)){
        btn.disabled = false; return;
      }
    }
    ({ error } = await supabaseClient.rpc('registrar_venta', { p: venta }));
    if (!error && (tipo === 'aves' || tipo === 'descarte')){
      // las aves vendidas cambian el saldo: se recargan los registros del lote
      await cargarRegistrosDelLote(g.id);
      renderizarSemanas();
    }
  }
  btn.disabled = false;
  if (error){ mostrarToast('No se pudo guardar: ' + mensajeError(error), 'error', 6000); return; }
  mostrarToast(_formEconomia === 'costo' ? 'Costo registrado.' : 'Venta registrada.', 'exito');
  cerrarFormEconomia();
  await cargarEconomiaLote();
}

async function eliminarCosto(id){
  if (!esStaff() || !confirm('¿Quitar este costo? Quedará registrado en la bitácora.')) return;
  const { error } = await supabaseClient.from('costos_lote').delete().eq('id', id);
  if (error){ mostrarToast('No se pudo quitar: ' + mensajeError(error), 'error'); return; }
  await cargarEconomiaLote();
}

async function anularVenta(id){
  if (!esStaff() || !confirm('¿Anular esta venta? Si eran aves, vuelven al saldo del galpón. Quedará en la bitácora.')) return;
  const venta = economiaLote.ventas.find(v => v.id === id);
  const { error } = await supabaseClient.rpc('anular_venta', { p_id: id });
  if (error){ mostrarToast('No se pudo anular: ' + mensajeError(error), 'error'); return; }
  if (venta && (venta.tipo === 'aves' || venta.tipo === 'descarte') && loteActual){
    await cargarRegistrosDelLote(loteActual.id);
    renderizarSemanas();
  }
  mostrarToast('Venta anulada.', 'exito');
  await cargarEconomiaLote();
}

// ============================================================
//  INCUBACIÓN (reproductoras): fertilidad, incubabilidad y nacimiento
// ============================================================
let incubacionesLote = [];
let _incubacionEnEdicion = null;

async function cargarIncubaciones(){
  const panel = document.getElementById('panelIncubacion');
  if (!panel) return;
  const g = loteActual;
  if (!g || !esStaff() || g.tipo !== 'reproductora'){ panel.style.display = 'none'; return; }
  panel.style.display = 'block';
  const { data, error } = await supabaseClient.from('incubaciones').select('*').eq('lote_id', g.id).order('fecha_carga', { ascending: false });
  if (error){
    document.getElementById('incubacionLista').innerHTML = funcionNoExiste(error)
      ? '<div class="sub">Falta activar esta función: ejecuta en Supabase el archivo <b>sql/11_ponedoras_reproductoras.sql</b>.</div>'
      : `<div class="sub">No se pudo cargar: ${esc(mensajeError(error))}</div>`;
    document.getElementById('incubacionKpis').innerHTML = '';
    return;
  }
  if (loteActual !== g) return;
  incubacionesLote = data || [];
  renderIncubaciones();
}

// Nacimiento esperado según la guía: promedio (ponderado por huevos) de la semana de edad de cada carga
function guiaNacimiento(g, cargas){
  const sem = guiaDe(g) && guiaDe(g).semanas;
  if (!sem || !esFechaCalculable(g.fechaIngreso)) return null;
  let h = 0, s = 0;
  cargas.forEach(c => {
    const f = sem[Math.ceil(diaDeVida(g, c.fecha_carga) / 7)];
    if (f && Number(f.nacimientoPct) > 0){ h += c.huevos_cargados; s += c.huevos_cargados * Number(f.nacimientoPct); }
  });
  return h ? s / h : null;
}

function renderIncubaciones(){
  const g = loteActual;
  const lista = incubacionesLote;
  const conResultado = lista.filter(i => i.nacidos != null);
  const cargados = conResultado.reduce((s, i) => s + i.huevos_cargados, 0);
  const fertiles = conResultado.filter(i => i.fertiles != null).reduce((s, i) => s + i.fertiles, 0);
  const cargadosConFertil = conResultado.filter(i => i.fertiles != null).reduce((s, i) => s + i.huevos_cargados, 0);
  const nacidosConFertil = conResultado.filter(i => i.fertiles != null).reduce((s, i) => s + i.nacidos, 0);
  const nacidos = conResultado.reduce((s, i) => s + i.nacidos, 0);
  const pct = (a, b) => b > 0 ? fmtNum(100 * a / b, 1) + ' %' : '—';
  document.getElementById('incubacionKpis').innerHTML = lista.length ? `
    <div class="kpi"><div class="label">Fertilidad</div><div class="valor">${pct(fertiles, cargadosConFertil)}</div><div class="delta" style="color:var(--texto-secundario);">fértiles ÷ cargados</div></div>
    <div class="kpi"><div class="label">Incubabilidad</div><div class="valor">${pct(nacidosConFertil, fertiles)}</div><div class="delta" style="color:var(--texto-secundario);">nacidos ÷ fértiles</div></div>
    <div class="kpi"><div class="label">Nacimiento</div><div class="valor">${pct(nacidos, cargados)}</div><div class="delta" style="color:var(--texto-secundario);">nacidos ÷ cargados${guiaNacimiento(g, conResultado) != null ? ` · guía ${fmtNum(guiaNacimiento(g, conResultado), 1)} %` : ''}</div></div>
    <div class="kpi"><div class="label">Pollitos por gallina alojada</div><div class="valor">${g.numInicialH ? fmtNum(nacidos / g.numInicialH, 2) : '—'}</div><div class="delta" style="color:var(--texto-secundario);">${fmtNum(nacidos, 0)} pollitos en total</div></div>` : '';
  document.getElementById('incubacionLista').innerHTML = lista.length ? `<div class="tabla-scroll"><table>
    <tr><th>Carga</th><th>Huevos cargados</th><th>Fértiles</th><th>Nacidos</th><th>Fertilidad</th><th>Incubabilidad</th><th>Nacimiento</th><th>Notas</th><th></th></tr>
    ${lista.map(i => `<tr>
      <td style="white-space:nowrap;">${fechaCorta(i.fecha_carga)}${i.fecha_nacimiento ? `<div class="sub" style="margin:0;">nació ${fechaCorta(i.fecha_nacimiento)}</div>` : ''}</td>
      <td>${fmtNum(i.huevos_cargados, 0)}</td>
      <td>${i.fertiles != null ? fmtNum(i.fertiles, 0) : '—'}</td>
      <td>${i.nacidos != null ? fmtNum(i.nacidos, 0) : '<span class="semana-badge pendiente">Pendiente</span>'}</td>
      <td>${i.fertiles != null ? pct(i.fertiles, i.huevos_cargados) : '—'}</td>
      <td>${i.fertiles != null && i.nacidos != null ? pct(i.nacidos, i.fertiles) : '—'}</td>
      <td>${i.nacidos != null ? pct(i.nacidos, i.huevos_cargados) : '—'}</td>
      <td style="font-size:12px;">${esc(i.notas || '')}</td>
      <td style="white-space:nowrap;">
        <button class="btn-secundario" style="padding:3px 8px; min-height:auto; font-size:11px;" onclick="abrirFormIncubacion(${i.id})">${i.nacidos == null ? 'Completar' : 'Editar'}</button>
        <button class="btn-secundario" style="padding:3px 8px; min-height:auto; font-size:11px;" onclick="eliminarIncubacion(${i.id})">Quitar</button>
      </td>
    </tr>`).join('')}
  </table></div>` : '<div class="sub">Todavía no hay cargas registradas.</div>';
}

function abrirFormIncubacion(id){
  if (!esStaff() || !loteActual) return;
  const inc = id != null ? incubacionesLote.find(i => i.id === id) : null;
  const cont = document.getElementById('incubacionForm');
  if (!inc && _incubacionEnEdicion === 'nueva'){ cerrarFormIncubacion(); return; }   // segundo clic: se cierra
  _incubacionEnEdicion = inc ? inc.id : 'nueva';
  cont.innerHTML = `<div style="border:1px dashed var(--borde); border-radius:10px; padding:12px 16px; margin:12px 0;">
    <form onsubmit="event.preventDefault(); guardarIncubacion();">
      <div class="seccion-titulo">${inc ? 'Resultado de la carga del ' + fechaCorta(inc.fecha_carga) : 'Nueva carga a incubadora'}</div>
      <div class="fila-campos">
        <div class="campo"><label>Fecha de carga</label><input type="date" id="incFecha" value="${inc ? esc(inc.fecha_carga) : hoyISO()}" min="${esc(loteActual.fechaIngreso)}" max="${hoyISO()}"></div>
        <div class="campo"><label>Huevos cargados</label><input type="number" id="incCargados" min="1" step="1" value="${inc ? inc.huevos_cargados : ''}"></div>
        <div class="campo"><label>Fértiles (miraje) · opcional</label><input type="number" id="incFertiles" min="0" step="1" value="${inc && inc.fertiles != null ? inc.fertiles : ''}"></div>
      </div>
      <div class="fila-campos">
        <div class="campo"><label>Pollitos nacidos · al terminar</label><input type="number" id="incNacidos" min="0" step="1" value="${inc && inc.nacidos != null ? inc.nacidos : ''}"></div>
        <div class="campo"><label>Fecha de nacimiento</label><input type="date" id="incFechaNac" value="${inc && inc.fecha_nacimiento ? esc(inc.fecha_nacimiento) : ''}" max="${hoyISO()}"></div>
        <div class="campo"><label>Notas (opcional)</label><input type="text" id="incNotas" value="${inc ? esc(inc.notas || '') : ''}" placeholder="Ej: Incubadora 2"></div>
      </div>
      <div class="botones-fila"><button type="submit" id="btnGuardarIncubacion">Guardar</button>
      <button type="button" class="btn-secundario" onclick="cerrarFormIncubacion()">Cancelar</button></div>
    </form></div>`;
}

function cerrarFormIncubacion(){
  _incubacionEnEdicion = null;
  const cont = document.getElementById('incubacionForm');
  if (cont) cont.innerHTML = '';
}

async function guardarIncubacion(){
  if (!esStaff() || !loteActual || !_incubacionEnEdicion) return;
  const entero = id => { const v = document.getElementById(id).value; return v === '' ? null : parseInt(v); };
  const fila = {
    fecha_carga: document.getElementById('incFecha').value,
    huevos_cargados: entero('incCargados'),
    fertiles: entero('incFertiles'),
    nacidos: entero('incNacidos'),
    fecha_nacimiento: document.getElementById('incFechaNac').value || null,
    notas: document.getElementById('incNotas').value.trim() || null
  };
  if (!fila.fecha_carga || !(fila.huevos_cargados > 0)){ mostrarToast('Indica la fecha y los huevos cargados.', 'advertencia'); return; }
  if (fila.fertiles != null && fila.fertiles > fila.huevos_cargados){ mostrarToast('Los fértiles no pueden ser más que los huevos cargados.', 'advertencia'); return; }
  if (fila.nacidos != null && fila.nacidos > (fila.fertiles != null ? fila.fertiles : fila.huevos_cargados)){
    mostrarToast('Los nacidos no pueden ser más que los fértiles (o los cargados).', 'advertencia'); return;
  }
  const btn = document.getElementById('btnGuardarIncubacion');
  btn.disabled = true;
  const { error } = _incubacionEnEdicion === 'nueva'
    ? await supabaseClient.from('incubaciones').insert([{ ...fila, lote_id: loteActual.id }])
    : await supabaseClient.from('incubaciones').update(fila).eq('id', _incubacionEnEdicion);
  btn.disabled = false;
  if (error){ mostrarToast('No se pudo guardar: ' + mensajeError(error), 'error'); return; }
  mostrarToast('Incubación guardada.', 'exito');
  cerrarFormIncubacion();
  await cargarIncubaciones();
}

async function eliminarIncubacion(id){
  if (!esStaff() || !confirm('¿Quitar esta carga? Quedará registrado en la bitácora.')) return;
  const { error } = await supabaseClient.from('incubaciones').delete().eq('id', id);
  if (error){ mostrarToast('No se pudo quitar: ' + mensajeError(error), 'error'); return; }
  await cargarIncubaciones();
}

// ============================================================
//  HISTORIAL Y RENTABILIDAD POR GALPÓN
// ============================================================
async function verHistorialGalpon(galponId){
  if (!esStaff()) return;
  const galpon = galpones.find(g => String(g.id) === String(galponId));
  if (!galpon) return;
  const historial = lotesDeGalpon(galpon.id).slice().sort((a, b) => a.numero - b.numero);
  document.getElementById('tituloHistorialGalpon').textContent = `Historial y rentabilidad — ${galpon.nombre}`;
  document.getElementById('contenedorChartHistorialGalpon').style.display = 'none';
  const panel = document.getElementById('panelLotesCerrados');
  panel.style.display = 'block';
  const resumenCont = document.getElementById('comparativaLotesGalpon');
  const lista = document.getElementById('listaCerrados');
  lista.className = '';
  if (!historial.length){
    resumenCont.innerHTML = '';
    lista.innerHTML = '<div class="sub">Este galpón todavía no ha tenido lotes.</div>';
    return;
  }
  resumenCont.innerHTML = '<div class="sub">Cargando...</div>';
  lista.innerHTML = '';

  // Liquidaciones guardadas (lotes cerrados) y resumen en vivo (lote vigente)
  const ids = historial.map(l => l.id);
  const { data: liqs, error } = await supabaseClient.from('liquidaciones').select('*').in('lote_id', ids);
  if (error && funcionNoExiste(error)){
    resumenCont.innerHTML = '<div class="sub">Para ver la rentabilidad, ejecuta en Supabase el archivo <b>sql/08_costos_ventas_liquidacion.sql</b>.</div>';
  }
  const resumenes = {};
  (liqs || []).forEach(l => { resumenes[l.lote_id] = { ...l.resumen, fecha_cierre: l.fecha_cierre }; });
  for (const l of historial.filter(x => !x.finalizado)){
    const { data } = await supabaseClient.rpc('resumen_lote', { p_lote_id: l.id });
    if (data) resumenes[l.id] = data;
  }

  const cerrados = historial.filter(l => l.finalizado && resumenes[l.id]);
  const sum = k => cerrados.reduce((s, l) => s + num(resumenes[l.id][k]), 0);
  const costoAcum = sum('costo_total'), ingresoAcum = sum('ingreso_total'), utilAcum = ingresoAcum - costoAcum;
  const mortProm = cerrados.length ? cerrados.reduce((s, l) => s + num(resumenes[l.id].mortalidad_pct), 0) / cerrados.length : null;
  if (!error){
    resumenCont.innerHTML = cerrados.length ? `<div class="kpis" style="margin:12px 0;">
      <div class="kpi"><div class="label">Lotes cerrados</div><div class="valor">${cerrados.length}</div></div>
      <div class="kpi"><div class="label">${utilAcum >= 0 ? 'Utilidad acumulada' : 'Pérdida acumulada'}</div><div class="valor" style="color:${utilAcum >= 0 ? 'var(--verde)' : 'var(--rojo)'};">${fmtDinero(utilAcum)}</div></div>
      <div class="kpi"><div class="label">Rentabilidad acumulada</div><div class="valor">${costoAcum > 0 ? fmtNum(100 * utilAcum / costoAcum, 1) + '%' : '—'}</div></div>
      <div class="kpi"><div class="label">Mortalidad promedio</div><div class="valor">${mortProm != null ? fmtNum(mortProm, 2) + '%' : '—'}</div></div>
    </div>` : '<div class="sub">Aún no hay lotes cerrados en este galpón. Al finalizar un lote, su liquidación aparecerá aquí.</div>';
  }

  lista.innerHTML = `<div class="tabla-scroll"><table>
    <tr><th>Lote</th><th>Tipo · raza</th><th>Período</th><th>Aves</th><th>Mort.</th><th>Costo</th><th>Ingresos</th><th>Resultado</th><th>Rentab.</th></tr>
    ${historial.slice().reverse().map(l => {
      const r = resumenes[l.id];
      const util = r ? num(r.utilidad) : null;
      const periodo = `${esc(l.fechaIngreso)} → ${l.finalizado ? esc((r && r.fecha_cierre) || '—') : '<b>en curso</b>'}`;
      return `<tr style="cursor:pointer;" onclick="${l.finalizado ? `verDetalleLoteCerrado(${l.id})` : `seleccionarLote(${l.id})`}" title="${l.finalizado ? 'Ver detalle y liquidación' : 'Ir al lote'}">
        <td><b>Lote ${l.numero}</b></td>
        <td>${esc(etiquetaTipo(l))} · ${esc(l.raza)}</td>
        <td style="white-space:nowrap;">${periodo}</td>
        <td>${textoAves(l)}</td>
        <td>${r && r.mortalidad_pct != null ? fmtNum(r.mortalidad_pct, 2) + '%' : '—'}</td>
        <td>${r ? fmtDinero(r.costo_total) : '—'}</td>
        <td>${r ? fmtDinero(r.ingreso_total) : '—'}</td>
        <td style="color:${util == null ? 'inherit' : util >= 0 ? 'var(--verde)' : 'var(--rojo)'}; font-weight:600;">${util == null ? '—' : fmtDinero(util)}</td>
        <td>${r && r.rentabilidad_pct != null ? fmtNum(r.rentabilidad_pct, 1) + '%' : '—'}</td>
      </tr>`;
    }).join('')}
  </table></div>`;
  if (typeof panel.scrollIntoView === 'function') panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ============================================================
//  INVENTARIO (administrador y supervisor)
// ============================================================
const NOMBRES_MOVIMIENTO = {
  compra: 'Compra', produccion: 'Producción propia', traslado_salida: 'Traslado (sale)',
  traslado_entrada: 'Traslado (entra)', ajuste: 'Ajuste por conteo', consumo: 'Consumo'
};
let _tipoMovimiento = null;
let _grupoEditando = null;   // movimiento que se está corrigiendo (null = uno nuevo)

function bodegasDeGranja(){
  if (!granjaActual) return bodegasDB;
  return bodegasDB.filter(b => String(b.granja_id) === String(granjaActual.id));
}

function nombreBodega(b){
  if (!b) return '—';
  if (b.galpon_id == null) return b.nombre;
  const g = galpones.find(x => String(x.id) === String(b.galpon_id));
  return g && !b.nombre.includes(g.nombre) ? `${b.nombre} (${g.nombre})` : b.nombre;
}

function productoPorId(id){ return productosDisponibles.find(p => String(p.id) === String(id)); }

async function cargarInventario(){
  if (!esStaff()) return;
  const cont = document.getElementById('invExistencias');
  try {
    await cargarExistencias();
    if (!inventarioDisponible){
      cont.innerHTML = '<div class="sub">El inventario aún no está activado: falta ejecutar en Supabase el archivo <b>sql/05_inventario.sql</b>.</div>';
      return;
    }
    const desde = new Date(); desde.setDate(desde.getDate() - 60);
    const [prov, movs] = await Promise.all([
      supabaseClient.from('proveedores').select('*').order('nombre'),
      supabaseClient.from('movimientos_inventario').select('*').gte('fecha', fechaISO(desde))
        .order('fecha', { ascending: false }).order('id', { ascending: false }).limit(1000)
    ]);
    if (prov.error) throw prov.error;
    if (movs.error) throw movs.error;
    proveedoresDB = prov.data || [];
    movimientosDB = (movs.data || []).filter(m => bodegasDB.some(b => b.id === m.bodega_id));
    guardarCacheLocal();
  } catch (err) {
    console.error(err);
    if (!esErrorDeRed(err)) mostrarToast('No se pudo cargar el inventario: ' + mensajeError(err), 'error');
  }
  renderInventario();
}

// Consumo promedio diario reciente (kg/día) de un producto en una bodega.
// Se divide para los días que de verdad hubo registro (desde el primer consumo de la ventana),
// no siempre para 7: un lote que recién empieza no se "diluye" en días sin aves.
// productoId = null: todo el alimento de la bodega (para un balanceado que todavía no se usa)
function consumoReciente(bodegaId, productoId){
  const desde = new Date(); desde.setHours(0,0,0,0); desde.setDate(desde.getDate() - 7);
  const esDelGrupo = m => productoId != null ? String(m.producto_id) === String(productoId)
    : ((productoPorId(m.producto_id) || {}).categoria === 'alimento');
  const movs = movimientosDB.filter(m => m.tipo === 'consumo' && String(m.bodega_id) === String(bodegaId) && esDelGrupo(m)
    && new Date(m.fecha + 'T00:00:00') >= desde && num(m.cantidad_kg) < 0);
  if (!movs.length) return null;
  const fechas = movs.map(m => m.fecha).sort();
  const primera = fechas[0], ultima = fechas[fechas.length - 1];
  const dias = Math.max(1, diasEntre(primera, ultima) + 1);
  const total = movs.reduce((s, m) => s - num(m.cantidad_kg), 0);
  return { total, dias, primera, ultima, kgDia: total / dias, lotes: [...new Set(movs.map(m => m.lote_id).filter(x => x != null))] };
}
function consumoDiario(bodegaId, productoId){
  const r = consumoReciente(bodegaId, productoId);
  return r ? r.kgDia : 0;
}

// Gramos por ave y día que pide la guía del lote para un día de vida
function gramosGuiaDia(g, dia){
  const prog = guiaDelDia(g, dia);
  if (prog && prog.alimentoG) return prog.alimentoG;
  const gu = guiaDe(g);
  if (!gu || !gu.semanas) return null;
  const semanas = Object.keys(gu.semanas).map(Number).filter(w => w > 0).sort((a, b) => a - b);
  if (!semanas.length) return null;
  const w = Math.min(Math.max(1, Math.ceil(dia / 7)), semanas[semanas.length - 1]);
  const f = gu.semanas[w];
  if (!f) return null;
  if (Number(f.alimentoHembraG) > 0) return Number(f.alimentoHembraG);
  if (f.consumoAcumG != null){
    const prev = w > 1 && gu.semanas[w - 1] && gu.semanas[w - 1].consumoAcumG != null ? num(gu.semanas[w - 1].consumoAcumG) : 0;
    const gDia = (num(f.consumoAcumG) - prev) / 7;
    return gDia > 0 ? gDia : null;
  }
  return null;
}

// ¿Para cuántos días alcanza el stock? Con aves en crecimiento, el consumo sube cada día:
// se proyecta día a día con la guía de los lotes que comen ese producto, ajustada a lo que
// de verdad están comiendo. Sin guía, se usa el promedio real.
function diasDeAlcance(bodegaId, productoId, kg){
  const r = consumoReciente(bodegaId, productoId);
  if (!r || !(r.kgDia > 0) || !(kg > 0)) return null;
  const prod = productoId != null ? productoPorId(productoId) : { categoria: 'alimento' };
  if (!prod || prod.categoria !== 'alimento') return { dias: kg / r.kgDia, conGuia: false };   // medicinas: promedio real
  const lotesUsan = r.lotes.map(id => lotes.find(l => String(l.id) === String(id))).filter(l => l && !l.finalizado && esFechaCalculable(l.fechaIngreso));
  const necesidad = (fecha, factor) => lotesUsan.reduce((s, g) => {
    const gr = gramosGuiaDia(g, diaDeVida(g, fecha));
    const vivas = saldoAvesHasta(g, fecha).total;
    return gr && vivas > 0 ? s + gr * vivas / 1000 * factor : s;
  }, 0);
  // Cuánto pedía la guía en los días con registro, para saber si comen más o menos que ella
  let guiaPeriodo = 0;
  for (let i = 0; i < r.dias; i++){
    const d = new Date(r.primera + 'T00:00:00'); d.setDate(d.getDate() + i);
    guiaPeriodo += necesidad(fechaISO(d), 1);
  }
  if (!lotesUsan.length || !(guiaPeriodo > 0)) return { dias: kg / r.kgDia, conGuia: false };
  // Se respeta el nivel real de consumo; de la guía solo se toma cómo va subiendo día a día
  const factor = Math.min(2, Math.max(0.25, r.total / guiaPeriodo));
  let resto = kg, dias = 0;
  const d = new Date(r.ultima + 'T00:00:00');
  const hoy = new Date(hoyISO() + 'T00:00:00');
  // Desde el día siguiente al último consumo registrado (los días sin registrar también consumen)
  while (dias < 365){
    d.setDate(d.getDate() + 1);
    const pide = necesidad(fechaISO(d), factor) || r.kgDia;
    if (resto <= pide){ dias += resto / pide; break; }
    resto -= pide;
    dias++;
  }
  // Los días ya pasados sin registrar no cuentan como "alcanza para"
  const atrasados = productoId == null ? 0 : Math.max(0, diasEntre(r.ultima, fechaISO(hoy)) - 1);   // un balanceado sin uso no se gastó esos días
  return { dias: Math.max(0, dias - atrasados), conGuia: true, factor };
}

function renderInventario(){
  document.querySelectorAll('.inv-granja-nombre').forEach(t => { t.textContent = granjaActual ? granjaActual.nombre : ''; });
  const cont = document.getElementById('invExistencias');
  if (!cont || !inventarioDisponible) return;

  const bodegas = bodegasDeGranja();
  let valorTotal = 0, stockBajo = 0;
  const ORDEN_CAT = ['alimento', 'medicina', 'otro', 'ave_bb'];
  const html = bodegas.map(b => {
    const filas = existenciasDB
      .filter(e => String(e.bodega_id) === String(b.id) && (Math.abs(num(e.cantidad_kg)) > 0.0001))
      .map(e => ({ e, p: productoPorId(e.producto_id) }))
      .sort((a, c) => {
        const ca = ORDEN_CAT.indexOf(a.p ? a.p.categoria : 'otro'), cc = ORDEN_CAT.indexOf(c.p ? c.p.categoria : 'otro');
        return (ca < 0 ? 9 : ca) - (cc < 0 ? 9 : cc) || String(a.p ? a.p.nombre : '').localeCompare(String(c.p ? c.p.nombre : ''), 'es');
      });
    const cab = `<div class="inv-bodega-cab"><div class="seccion-titulo" style="margin:0;">${esc(nombreBodega(b))}</div>
      ${filas.length > 0 ? `<input type="search" class="inv-buscar" placeholder="🔎 Buscar producto" aria-label="Buscar producto en ${esc(nombreBodega(b))}" oninput="filtrarExistencias(this)">` : ''}</div>`;
    if (!filas.length) return `<div class="inv-bodega">${cab}<div class="sub">Sin existencias registradas.</div></div>`;
    let catActual = null;
    const cuerpo = filas.map(({ e, p }) => {
      const kg = num(e.cantidad_kg);
      const esAlimento = p && p.categoria === 'alimento';
      const unidad = p && p.unidad_medida && !esAlimento ? p.unidad_medida : 'kg';
      const kgSaco = p && p.kg_por_saco ? num(p.kg_por_saco) : 40;
      valorTotal += num(e.valor_total);
      const diario = consumoDiario(b.id, e.producto_id);
      let alcance = '<span class="sub" style="margin:0;">—</span>';
      if (kg < 0){
        alcance = '<span class="badge-alerta" style="margin:0;">Negativo: faltan compras</span>';
        stockBajo++;
      } else if (!(diario > 0) && esAlimento && kg > 0){
        const est = diasDeAlcance(b.id, null, kg);
        alcance = est
          ? `<span class="sub" style="margin:0;" title="Este balanceado aún no se consume. Es lo que duraría si las aves de esta bodega empezaran a comerlo hoy, con su consumo actual y cómo sube según la guía.">Sin uso · ≈ ${fmtNum(est.dias, est.dias < 10 ? 1 : 0)} días</span>`
          : '<span class="sub" style="margin:0;">Aún sin uso</span>';
      } else if (diario > 0){
        const est = diasDeAlcance(b.id, e.producto_id, kg) || { dias: kg / diario };
        const dias = est.dias;
        const ayuda = est.conGuia ? 'Proyectado día a día con la guía del lote (el consumo sube mientras las aves crecen), ajustado a lo que están comiendo' : 'Según el consumo promedio de los días registrados';
        alcance = dias < 5 ? `<span class="badge-alerta" style="margin:0;" title="${ayuda}">⚠ ${fmtNum(dias)} días</span>` : `<span title="${ayuda}">${fmtNum(dias, 0)} días</span>`;
        if (dias < 5) stockBajo++;
      }
      const cat = p ? p.categoria : 'otro';
      let sep = '';
      if (cat !== catActual){ catActual = cat; sep = `<div class="inv-cat" data-cat="${esc(cat)}">${esc(NOMBRES_CATEGORIA[cat] || 'Otros')}</div>`; }
      const nombre = p ? p.nombre : 'Producto ' + e.producto_id;
      const stock = esAlimento ? `${fmtNum(kg / kgSaco)} sacos` : `${fmtNum(kg)} ${esc(unidad)}`;
      const subStock = esAlimento ? `${fmtNum(kg)} kg` : (p && p.presentacion && p.contenido_presentacion ? `≈ ${fmtNum(kg / num(p.contenido_presentacion))} ${esc(pluralPresentacion(p.presentacion, 2))}` : '');
      return `${sep}<div class="inv-fila" data-nombre="${esc(String(nombre).toLowerCase())}" data-cat="${esc(cat)}">
        <div class="inv-prod"><b>${esc(nombre)}</b><small>${e.costo_promedio != null ? fmtDinero(e.costo_promedio) + '/' + esc(unidad) : '—'}</small></div>
        <div class="inv-stock${kg < 0 ? ' negativo' : ''}"><b>${stock}</b><small>${subStock ? subStock + ' · ' : ''}${fmtDinero(e.valor_total)}</small></div>
        <div class="inv-alcance">${alcance}</div>
      </div>`;
    }).join('');
    return `<div class="inv-bodega">${cab}
      <div class="inv-lista">
        <div class="inv-fila inv-encabezado"><div>Producto <small>· costo prom.</small></div><div>Stock <small>· valor</small></div><div>Alcanza para</div></div>
        ${cuerpo}
        <div class="sub inv-sin-resultados" hidden>Ningún producto coincide con la búsqueda.</div>
      </div></div>`;
  }).join('');
  cont.innerHTML = bodegas.length ? html : '<div class="sub">Esta granja no tiene bodegas. Créala en la pestaña "Bodegas y proveedores".</div>';
  renderListaProductos();

  // Indicadores
  const inicioMes = new Date(); inicioMes.setDate(1); inicioMes.setHours(0,0,0,0);
  const idsBodegas = bodegas.map(b => String(b.id));
  const comprasMes = movimientosDB
    .filter(m => (m.tipo === 'compra' || m.tipo === 'produccion') && idsBodegas.includes(String(m.bodega_id)) && new Date(m.fecha + 'T00:00:00') >= inicioMes)
    .reduce((s, m) => s + num(m.costo_total), 0);
  const consumoMes = movimientosDB
    .filter(m => m.tipo === 'consumo' && idsBodegas.includes(String(m.bodega_id)) && new Date(m.fecha + 'T00:00:00') >= inicioMes)
    .reduce((s, m) => s - num(m.costo_total), 0);
  document.getElementById('invKpis').innerHTML = `
    <div class="kpi"><div class="label">Valor en bodegas</div><div class="valor">${fmtDinero(valorTotal)}</div></div>
    <div class="kpi"><div class="label">Entradas del mes</div><div class="valor">${fmtDinero(comprasMes)}</div></div>
    <div class="kpi"><div class="label">Alimento consumido este mes</div><div class="valor">${fmtDinero(consumoMes)}</div></div>
    <div class="kpi"><div class="label">Productos por reponer</div><div class="valor" style="${stockBajo ? 'color:var(--rojo);' : ''}">${stockBajo}</div><div class="delta" style="color:var(--texto-secundario);">Menos de 5 días o en negativo</div></div>`;

  renderMovimientos();
  renderBodegas();
  renderProveedores();
}

// Búsqueda dentro de una bodega (ignora mayúsculas y tildes)
function filtrarExistencias(input){
  const sinTildes = t => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const q = sinTildes(input.value.trim());
  const lista = input.closest('.inv-bodega').querySelector('.inv-lista');
  if (!lista) return;
  let visibles = 0;
  lista.querySelectorAll('.inv-fila:not(.inv-encabezado)').forEach(f => {
    const ok = !q || sinTildes(f.dataset.nombre).includes(q);
    f.hidden = !ok; if (ok) visibles++;
  });
  // El título de cada categoría se ve solo si quedó algún producto suyo
  lista.querySelectorAll('.inv-cat').forEach(cat => {
    cat.hidden = ![...lista.querySelectorAll(`.inv-fila[data-cat="${cat.dataset.cat}"]`)].some(f => !f.hidden && !f.classList.contains('inv-encabezado'));
  });
  lista.querySelector('.inv-sin-resultados').hidden = visibles > 0;
}

function renderMovimientos(){
  const cont = document.getElementById('invMovimientos');
  if (!cont) return;
  const filtro = document.getElementById('invFiltroMov')?.value || 'entradas';
  const ids = bodegasDeGranja().map(b => String(b.id));
  const lista = movimientosDB.filter(m => ids.includes(String(m.bodega_id)) &&
    (filtro === 'todos' || (filtro === 'consumo' ? m.tipo === 'consumo' : m.tipo !== 'consumo')));
  if (!lista.length){ cont.innerHTML = '<div class="sub">No hay movimientos en este periodo.</div>'; return; }
  const gruposVistos = new Set();
  cont.innerHTML = `<div class="tabla-scroll"><table>
    <tr><th>Fecha</th><th>Tipo</th><th>Bodega</th><th>Producto</th><th>Cantidad</th><th>Costo</th><th>Detalle</th><th></th></tr>
    ${lista.slice(0, 300).map(m => {
      const p = productoPorId(m.producto_id);
      const b = bodegasDB.find(x => String(x.id) === String(m.bodega_id));
      const prov = proveedoresDB.find(x => String(x.id) === String(m.proveedor_id));
      const lote = lotes.find(l => String(l.id) === String(m.lote_id));
      const kg = num(m.cantidad_kg);
      const signo = kg > 0 ? '+' : '−';
      const esAlim = !p || p.categoria === 'alimento';
      const cant = esAlim
        ? (m.sacos ? `${signo}${fmtNum(Math.abs(m.sacos), 2)} sacos (${fmtNum(Math.abs(kg))} kg)` : `${signo}${fmtNum(Math.abs(kg))} kg`)
        : signo + esc(textoCantidadProducto(p, Math.abs(kg), m.sacos ? Math.abs(m.sacos) : null));
      const detalle = [prov ? esc(prov.nombre) : '', m.documento ? 'Doc. ' + esc(m.documento) : '', m.observacion ? esc(m.observacion) : '',
        lote ? `Lote ${lote.numero} · ${esc((galponDeLote(lote) || {}).nombre || '')}` : ''].filter(Boolean).join(' · ');
      let anular = '';
      if (rolActual === 'admin' && m.tipo !== 'consumo' && m.grupo && !gruposVistos.has(m.grupo)){
        const editable = ['compra', 'produccion', 'traslado_salida', 'traslado_entrada'].includes(m.tipo);
        anular = `<div style="display:flex; gap:4px;">${editable ? `<button class="btn-secundario" style="padding:3px 8px; min-height:auto; font-size:11px;" onclick="editarMovimiento('${esc(m.grupo)}')">Editar</button>` : ''}<button class="btn-secundario" style="padding:3px 8px; min-height:auto; font-size:11px;" onclick="anularMovimiento('${esc(m.grupo)}')">Anular</button></div>`;
      }
      if (m.grupo) gruposVistos.add(m.grupo);
      return `<tr>
        <td style="white-space:nowrap;">${formatearFechaCorta(new Date(m.fecha + 'T00:00:00'))}</td>
        <td>${esc(NOMBRES_MOVIMIENTO[m.tipo] || m.tipo)}</td>
        <td>${esc(nombreBodega(b))}</td>
        <td>${esc(p ? p.nombre : '')}</td>
        <td style="white-space:nowrap; color:${kg > 0 ? 'var(--verde)' : 'var(--texto)'};">${cant}</td>
        <td>${fmtDinero(Math.abs(num(m.costo_total)))}</td>
        <td style="font-size:12px;">${detalle || '—'}<div class="sub" style="margin:0;">${esc(m.creado_por || '')}</div></td>
        <td>${anular}</td>
      </tr>`;
    }).join('')}
  </table></div>`;
  tarjetizarTablas(cont);
}

async function anularMovimiento(grupo){
  if (rolActual !== 'admin') return;
  if (!confirm('¿Anular esta operación completa? Se quitará del inventario y quedará registrado en la bitácora.')) return;
  const { error } = await supabaseClient.rpc('anular_movimientos', { p_grupo: grupo });
  if (error){ mostrarToast('No se pudo anular: ' + mensajeError(error), 'error'); return; }
  mostrarToast('Operación anulada.', 'exito');
  await cargarInventario();
}

// Corregir una compra, producción o traslado: abre el formulario con sus datos
function editarMovimiento(grupo){
  if (rolActual !== 'admin') return;
  const filas = movimientosDB.filter(m => m.grupo === grupo && m.tipo !== 'consumo');
  if (!filas.length){ mostrarToast('No se encontró el movimiento.', 'advertencia'); return; }
  const esTraslado = filas.some(m => m.tipo.startsWith('traslado'));
  const tipo = esTraslado ? 'traslado' : filas[0].tipo;
  const lineasOrigen = esTraslado ? filas.filter(m => m.tipo === 'traslado_salida') : filas;
  const salida = lineasOrigen[0];
  const entrada = esTraslado ? filas.find(m => m.tipo === 'traslado_entrada') : null;
  _grupoEditando = grupo;
  abrirFormMovimiento(tipo);
  const fijar = (id, v) => { const el = document.getElementById(id); if (!el || v == null) return; if (el.tagName === 'SELECT' && ![...el.options].some(o => o.value === String(v))) return; el.value = v; };
  fijar('movFecha', salida.fecha);
  fijar('movBodega', salida.bodega_id);
  if (entrada) fijar('movDestino', entrada.bodega_id);
  fijar('movProveedor', salida.proveedor_id);
  fijar('movDocumento', salida.documento);
  fijar('movObservacion', salida.observacion);
  const cont = document.getElementById('lineasMovimiento');
  cont.innerHTML = '';
  lineasOrigen.forEach(m => {
    agregarLineaMovimiento();
    const linea = cont.lastElementChild;
    const sel = linea && linea.querySelector('.mov-producto');
    if (!sel) return;
    if (![...sel.options].some(o => o.value === String(m.producto_id))){
      const p = productoPorId(m.producto_id);
      sel.insertAdjacentHTML('beforeend', `<option value="${m.producto_id}">${esc(p ? p.nombre : 'Producto')}</option>`);
    }
    sel.value = String(m.producto_id);
    actualizarLineaMovimiento(sel);
    const kg = Math.abs(num(m.cantidad_kg));
    const selU = linea.querySelector('.mov-unidad');
    let cantidad = kg, factor = 1;
    if (m.sacos && num(m.kg_por_saco) > 0){
      const p = productoPorId(m.producto_id);
      const val = (!p || p.categoria === 'alimento' ? 's:' : 'p:') + num(m.kg_por_saco);
      if (![...selU.options].some(o => o.value === val)){
        selU.insertAdjacentHTML('afterbegin', `<option value="${val}">${val.startsWith('s:') ? `Sacos de ${fmtNum(num(m.kg_por_saco))} kg` : `Presentación de ${fmtNum(num(m.kg_por_saco))}`}</option>`);
      }
      selU.value = val;
      cantidad = Math.abs(num(m.sacos));
      factor = num(m.kg_por_saco);
    } else {
      const sinPresentacion = [...selU.options].find(o => o.value === 'kg' || o.value === 'u');
      if (sinPresentacion) selU.value = sinPresentacion.value;
    }
    actualizarLineaMovimiento(selU);
    linea.querySelector('.mov-cantidad').value = +cantidad.toFixed(4);
    const precio = linea.querySelector('.mov-precio');
    if (precio && m.costo_unitario != null) precio.value = +(num(m.costo_unitario) * factor).toFixed(4);
  });
}

// ---------- Formulario de movimientos ----------
const AYUDAS_MOVIMIENTO = {
  compra: 'Registra lo que llega del proveedor. El costo promedio se actualiza solo.',
  produccion: 'Alimento o insumo de producción propia. Indica su costo estimado para que el costo de los lotes sea real.',
  traslado: 'Mueve producto entre bodegas (por ejemplo, de la bodega central a la de un galpón). Sale y entra al costo promedio.',
  ajuste: 'Cuenta lo que hay físicamente y escribe la cantidad real: la app registra la diferencia. Sirve también para cargar el stock inicial.'
};

function opcionesBodegas(seleccionada){
  return bodegasDeGranja().filter(b => b.activa !== false)
    .map(b => `<option value="${b.id}" ${String(b.id) === String(seleccionada) ? 'selected' : ''}>${esc(nombreBodega(b))}</option>`).join('');
}

function abrirFormMovimiento(tipo){
  if (!esStaff()) return;
  if (!inventarioDisponible){ mostrarToast('Primero ejecuta el SQL 05 en Supabase.', 'advertencia'); return; }
  if (!bodegasDeGranja().length){ mostrarToast('Crea primero una bodega para esta granja.', 'advertencia'); return; }
  _tipoMovimiento = tipo;
  const titulos = { compra: 'Registrar compra', produccion: 'Registrar producción propia', traslado: 'Traslado entre bodegas', ajuste: 'Ajuste por conteo físico' };
  document.getElementById('tituloMovimiento').textContent = _grupoEditando ? titulos[tipo].replace(/^Registrar /, 'Corregir ').replace(/^Traslado/, 'Corregir traslado') : titulos[tipo];
  const btnG = document.getElementById('btnGuardarMovimiento');
  if (btnG) btnG.textContent = _grupoEditando ? 'Guardar corrección' : 'Guardar';
  document.getElementById('ayudaMovimiento').textContent = AYUDAS_MOVIMIENTO[tipo];
  const central = bodegasDeGranja().find(b => b.galpon_id == null);
  let cab = `<div class="fila-campos">
      <div class="campo"><label>Fecha</label><input type="date" id="movFecha" value="${hoyISO()}" max="${hoyISO()}"></div>
      <div class="campo"><label>${tipo === 'traslado' ? 'Bodega de origen' : 'Bodega'}</label><select id="movBodega" ${tipo === 'traslado' ? 'onchange="cambioOrigenTraslado()"' : ''}>${opcionesBodegas(central ? central.id : null)}</select></div>`;
  if (tipo === 'traslado'){
    cab += `<div class="campo"><label>Bodega de destino</label><select id="movDestino">${opcionesBodegas(bodegasDeGranja().find(b => b.galpon_id != null)?.id)}</select></div>`;
  }
  cab += '</div>';
  if (tipo === 'compra'){
    cab += `<div class="fila-campos">
      <div class="campo"><label>Proveedor</label><select id="movProveedor"><option value="">— Sin proveedor —</option>${proveedoresDB.filter(p => p.activo !== false).map(p => `<option value="${p.id}">${esc(p.nombre)}</option>`).join('')}</select></div>
      <div class="campo"><label>N.º de factura / guía (opcional)</label><input type="text" id="movDocumento" placeholder="Ej: 001-002-0000123"></div>
    </div>`;
  }
  if (tipo === 'ajuste' || tipo === 'traslado' || tipo === 'produccion'){
    cab += `<div class="campo"><label>${tipo === 'ajuste' ? 'Motivo del ajuste' : 'Observación (opcional)'}</label><input type="text" id="movObservacion" style="max-width:none;" placeholder="${tipo === 'ajuste' ? 'Ej: Conteo semanal / Stock inicial / Sacos dañados' : ''}"></div>`;
  }
  cab += '<div class="seccion-titulo">Productos</div><div id="lineasMovimiento"></div>';
  document.getElementById('cuerpoMovimiento').innerHTML = cab;
  agregarLineaMovimiento();
  const panel = document.getElementById('panelMovimiento');
  panel.style.display = 'block';
  if (typeof panel.scrollIntoView === 'function') panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function cerrarFormMovimiento(){
  document.getElementById('panelMovimiento').style.display = 'none';
  _tipoMovimiento = null;
  _grupoEditando = null;
}

// Lo que hay de un producto en una bodega (en kg o en su unidad). Si se está corrigiendo un traslado,
// se suma lo que ese traslado ya había sacado de la bodega.
function disponibleEnBodega(bodegaId, productoId){
  const e = existenciasDB.find(x => String(x.bodega_id) === String(bodegaId) && String(x.producto_id) === String(productoId));
  let kg = e ? num(e.cantidad_kg) : 0;
  if (_grupoEditando){
    movimientosDB.filter(m => m.grupo === _grupoEditando && m.tipo === 'traslado_salida' && String(m.bodega_id) === String(bodegaId) && String(m.producto_id) === String(productoId))
      .forEach(m => { kg -= num(m.cantidad_kg); });
  }
  return kg;
}

// Aves vivas de un lote hasta una fecha (incluida)
function saldoAvesHasta(g, fecha){
  let muertas = 0, salidas = 0, mh = 0, mm = 0;
  Object.entries(registrosSimple[g.id] || {}).forEach(([k, e]) => {
    if (fecha && k > fecha) return;
    muertas += e.mort || 0; salidas += e.salida || 0; mh += e.mortH || 0; mm += e.mortM || 0;
  });
  const total = Math.max(0, (g.numInicial || 0) - muertas - salidas);
  const r = { total, muertas, salidas, porSexo: false };
  if ((g.numInicialH || 0) > 0 && (g.numInicialM || 0) > 0){
    let h = Math.max(0, g.numInicialH - mh), m = Math.max(0, g.numInicialM - mm);
    if (salidas > 0 && h + m > 0){   // las salidas no dicen el sexo: se reparten en proporción
      const h2 = Math.round(total * h / (h + m));
      m = total - h2; h = h2; r.aprox = true;
    }
    Object.assign(r, { porSexo: true, h, m });
  }
  return r;
}

function textoDisponible(p, kg){
  if (!p || p.categoria === 'alimento'){
    const kgSaco = p && num(p.kg_por_saco) > 0 ? num(p.kg_por_saco) : 40;
    return `${fmtNum(kg / kgSaco, 1)} sacos`;
  }
  return textoCantidadProducto(p, kg);
}

// Al cambiar la bodega de origen de un traslado, las líneas muestran solo lo que hay en ella
function cambioOrigenTraslado(){
  const cont = document.getElementById('lineasMovimiento');
  if (!cont) return;
  const previas = [...cont.querySelectorAll('.linea-mov')].map(l => ({ prod: l.querySelector('.mov-producto').value, cant: l.querySelector('.mov-cantidad').value, uni: l.querySelector('.mov-unidad').value }));
  cont.innerHTML = '';
  (previas.length ? previas : [{}]).forEach(v => {
    agregarLineaMovimiento();
    const linea = cont.lastElementChild;
    const sel = linea && linea.querySelector('.mov-producto');
    if (!sel || !v.prod || ![...sel.options].some(o => o.value === v.prod)) return;
    sel.value = v.prod;
    actualizarLineaMovimiento(sel);
    linea.querySelector('.mov-cantidad').value = v.cant || '';
    if (v.uni && [...linea.querySelector('.mov-unidad').options].some(o => o.value === v.uni)) linea.querySelector('.mov-unidad').value = v.uni;
  });
}

function agregarLineaMovimiento(){
  const cont = document.getElementById('lineasMovimiento');
  if (!cont) return;
  const tipo = _tipoMovimiento;
  let productos = productosDisponibles.filter(p => p.categoria !== 'ave_bb')
    .sort((a, b) => String(a.categoria).localeCompare(String(b.categoria)) || String(a.nombre).localeCompare(String(b.nombre)));
  // Traslado: solo lo que hay en la bodega de origen, con su cantidad
  const origen = tipo === 'traslado' ? document.getElementById('movBodega')?.value : null;
  if (tipo === 'traslado'){
    productos = productos.filter(p => disponibleEnBodega(origen, p.id) > 0.0001);
    if (!productos.length){
      if (!cont.querySelector('.sin-stock-traslado')) cont.insertAdjacentHTML('beforeend', '<div class="sub sin-stock-traslado">La bodega de origen no tiene productos en existencia para trasladar.</div>');
      return;
    }
  }
  const etiquetaCantidad = tipo === 'ajuste' ? 'Cantidad real contada' : 'Cantidad';
  const etiquetaPrecio = tipo === 'ajuste' ? 'Costo por kg/unidad (solo si sube el stock, opcional)' : (tipo === 'produccion' ? 'Costo' : 'Precio');
  const div = document.createElement('div');
  div.className = 'fila-campos linea-mov';
  div.style.cssText = 'align-items:flex-end; border-bottom:1px dashed var(--borde); padding-bottom:8px; margin-bottom:8px;';
  div.innerHTML = `
    <div class="campo" style="min-width:180px;"><label>Producto</label>
      <select class="mov-producto" onchange="actualizarLineaMovimiento(this)">
        <option value="">Seleccione...</option>
        ${productos.map(p => `<option value="${p.id}">${esc(p.nombre)}${tipo === 'traslado' ? ' — hay ' + esc(textoDisponible(p, disponibleEnBodega(origen, p.id))) : (p.categoria !== 'alimento' ? ' (' + esc(p.unidad_medida || p.categoria) + ')' : '')}</option>`).join('')}
      </select></div>
    <div class="campo" style="min-width:90px;"><label>${etiquetaCantidad}</label><input type="number" class="mov-cantidad" min="0" step="0.01"></div>
    <div class="campo" style="min-width:140px;"><label>Unidad</label><select class="mov-unidad" onchange="actualizarLineaMovimiento(this)"></select></div>
    ${tipo === 'traslado' ? '' : `<div class="campo" style="min-width:110px;"><label class="mov-etq-precio">${etiquetaPrecio}</label><input type="number" class="mov-precio" min="0" step="0.0001" placeholder="$"></div>`}
    <button type="button" class="btn-remove-med" style="margin-bottom:14px;" onclick="this.closest('.linea-mov').remove()">✕</button>`;
  cont.appendChild(div);
  actualizarLineaMovimiento(div.querySelector('.mov-producto'));
}

// Ajusta unidades y la etiqueta del precio según el producto elegido
function actualizarLineaMovimiento(el){
  const linea = el.closest('.linea-mov');
  const p = productoPorId(linea.querySelector('.mov-producto').value);
  const selUnidad = linea.querySelector('.mov-unidad');
  const valorPrevio = selUnidad.value;
  if (el.classList.contains('mov-producto')){
    if (!p || p.categoria === 'alimento'){
      const habitual = p && p.kg_por_saco ? num(p.kg_por_saco) : 40;
      const tamanos = [...new Set([habitual, 40, 45])].sort((a, b) => a - b);
      selUnidad.innerHTML = tamanos.map(t => `<option value="s:${t}" ${t === habitual ? 'selected' : ''}>Sacos de ${fmtNum(t)} kg</option>`).join('') + '<option value="kg">kg</option>';
    } else {
      const unidad = esc(p.unidad_medida || 'unidad');
      selUnidad.innerHTML = (p.presentacion && p.contenido_presentacion
        ? `<option value="p:${num(p.contenido_presentacion)}" selected>${esc(pluralPresentacion(p.presentacion, 2).replace(/^./, c => c.toUpperCase()))} de ${fmtNum(p.contenido_presentacion)} ${unidad}</option>`
        : '') + `<option value="u">${unidad}</option>`;
    }
  } else if (valorPrevio) {
    selUnidad.value = valorPrevio;
  }
  const etq = linea.querySelector('.mov-etq-precio');
  if (etq && _tipoMovimiento !== 'ajuste'){
    const base = _tipoMovimiento === 'produccion' ? 'Costo' : 'Precio';
    etq.textContent = selUnidad.value.startsWith('s:') ? `${base} por saco`
      : selUnidad.value.startsWith('p:') ? `${base} por ${p.presentacion}`
      : `${base} por ${p && p.categoria !== 'alimento' ? (p.unidad_medida || 'unidad') : 'kg'}`;
  }
}

async function guardarMovimiento(){
  if (!esStaff() || !_tipoMovimiento) return;
  const tipo = _tipoMovimiento;
  const cabecera = {
    tipo,
    fecha: document.getElementById('movFecha').value,
    bodega_id: document.getElementById('movBodega').value,
    bodega_destino_id: document.getElementById('movDestino')?.value || null,
    proveedor_id: document.getElementById('movProveedor')?.value || null,
    documento: document.getElementById('movDocumento')?.value || null,
    observacion: document.getElementById('movObservacion')?.value || null
  };
  const lineas = [];
  for (const linea of document.querySelectorAll('#lineasMovimiento .linea-mov')){
    const productoId = linea.querySelector('.mov-producto').value;
    const cantidadTxt = linea.querySelector('.mov-cantidad').value;
    if (!productoId && !cantidadTxt) continue;   // línea vacía
    if (!productoId){ mostrarToast('Elige el producto en todas las líneas.', 'advertencia'); return; }
    const cantidad = parseFloat(cantidadTxt);
    if (isNaN(cantidad) || cantidad < 0 || (tipo !== 'ajuste' && cantidad === 0)){ mostrarToast('Revisa las cantidades.', 'advertencia'); return; }
    const unidad = linea.querySelector('.mov-unidad').value;
    const precioTxt = linea.querySelector('.mov-precio')?.value;
    const precio = precioTxt === '' || precioTxt == null ? null : parseFloat(precioTxt);
    const l = { producto_id: productoId };
    let kg = cantidad;
    // Sacos (alimento) o presentaciones (frascos, cajas...): se convierte a la unidad base
    if (unidad.startsWith('s:') || unidad.startsWith('p:')){
      l.kg_por_saco = parseFloat(unidad.slice(2));
      kg = cantidad * l.kg_por_saco;
      if (tipo !== 'ajuste') l.sacos = cantidad;
    }
    if (tipo === 'ajuste'){
      l.cantidad_real = kg;
      if (precio != null) l.costo_kg = l.kg_por_saco ? precio / l.kg_por_saco : precio;
    } else {
      l.cantidad_kg = kg;
      if (tipo === 'compra' || tipo === 'produccion'){
        if (precio == null || precio < 0){ mostrarToast('Indica el precio de cada producto.', 'advertencia'); return; }
        l.costo_kg = l.kg_por_saco ? precio / l.kg_por_saco : precio;
      }
    }
    if (tipo === 'traslado'){
      const hay = disponibleEnBodega(cabecera.bodega_id, productoId);
      if (kg > hay + 0.001){
        const p = productoPorId(productoId);
        mostrarToast(`En la bodega de origen solo hay ${textoDisponible(p, Math.max(0, hay))} de ${p ? p.nombre : 'ese producto'}.`, 'advertencia', 6000);
        return;
      }
    }
    lineas.push(l);
  }
  if (!lineas.length){ mostrarToast('Agrega al menos un producto.', 'advertencia'); return; }
  if (tipo === 'ajuste' && !cabecera.observacion){ mostrarToast('Indica el motivo del ajuste.', 'advertencia'); return; }

  const btn = document.getElementById('btnGuardarMovimiento');
  btn.disabled = true;
  const editando = _grupoEditando;
  const { data, error } = editando
    ? await supabaseClient.rpc('editar_movimientos', { p_grupo: editando, p_cabecera: cabecera, p_lineas: lineas })
    : await supabaseClient.rpc('registrar_movimientos', { p_cabecera: cabecera, p_lineas: lineas });
  btn.disabled = false;
  if (error){
    const falta = /editar_movimientos|Could not find the function/i.test(error.message || '');
    mostrarToast(editando && falta ? 'Para corregir movimientos, ejecuta en Supabase sql/27_editar_movimientos.sql.' : 'No se pudo guardar: ' + mensajeError(error), 'error', 7000);
    return;
  }
  cerrarFormMovimiento();
  mostrarToast(editando ? 'Movimiento corregido. El stock y los costos se recalcularon.' : tipo === 'ajuste' && data && data.lineas === 0 ? 'El conteo coincide con el sistema: no hubo cambios.' : 'Movimiento registrado.', 'exito');
  await cargarInventario();
}

// ---------- Bodegas ----------
function renderBodegas(){
  const cont = document.getElementById('listaBodegas');
  if (!cont) return;
  const esAdmin = rolActual === 'admin';
  document.getElementById('formBodega').style.display = esAdmin ? 'flex' : 'none';
  document.getElementById('btnCrearBodega').style.display = esAdmin ? 'inline-flex' : 'none';
  const bodegas = bodegasDeGranja();
  cont.innerHTML = bodegas.length ? `<table>
    <tr><th>Bodega</th><th>Tipo</th><th>Estado</th><th></th></tr>
    ${bodegas.map(b => {
      const g = b.galpon_id != null ? galpones.find(x => String(x.id) === String(b.galpon_id)) : null;
      return `<tr>
        <td>${esc(b.nombre)}</td>
        <td>${g ? 'Del ' + esc(g.nombre) : 'Central de la granja'}</td>
        <td>${b.activa === false ? 'Inactiva' : 'Activa'}</td>
        <td>${esAdmin ? `<button class="btn-secundario" style="padding:3px 8px; min-height:auto; font-size:11px;" onclick="cambiarEstadoBodega('${esc(b.id)}')">${b.activa === false ? 'Activar' : 'Desactivar'}</button>` : ''}</td>
      </tr>`;
    }).join('')}
  </table>` : '<div class="sub">Esta granja aún no tiene bodegas.</div>';
  // Opciones del formulario: central o un galpón de esta granja
  const sel = document.getElementById('bodGalpon');
  if (sel){
    const galponesGranja = galpones.filter(g => granjaActual && String(g.granjaId) === String(granjaActual.id));
    sel.innerHTML = '<option value="">Central de la granja</option>' + galponesGranja.map(g => `<option value="${g.id}">Del ${esc(g.nombre)}</option>`).join('');
  }
}

async function crearBodega(){
  if (rolActual !== 'admin' || !granjaActual) return;
  const galponId = document.getElementById('bodGalpon').value || null;
  const g = galponId ? galpones.find(x => String(x.id) === String(galponId)) : null;
  const nombre = document.getElementById('bodNombre').value.trim() || (g ? `Bodega ${g.nombre}` : 'Bodega central');
  if (galponId && bodegasDB.some(b => String(b.galpon_id) === String(galponId) && b.activa !== false)){
    mostrarToast('Ese galpón ya tiene una bodega activa.', 'advertencia'); return;
  }
  const { error } = await supabaseClient.from('bodegas').insert([{ granja_id: granjaActual.id, galpon_id: g ? g.id : null, nombre }]);
  if (error){ mostrarToast('No se pudo crear la bodega: ' + mensajeError(error), 'error'); return; }
  document.getElementById('bodNombre').value = '';
  mostrarToast(`Bodega "${nombre}" creada.` + (g ? ' Desde ahora el consumo de ese galpón se descuenta de ella.' : ''), 'exito', 6000);
  await cargarInventario();
}

async function cambiarEstadoBodega(id){
  if (rolActual !== 'admin') return;
  const b = bodegasDB.find(x => String(x.id) === String(id));
  if (!b) return;
  const activar = b.activa === false;
  if (!activar){
    const ex = existenciasDB.filter(e => String(e.bodega_id) === String(id) && Math.abs(num(e.cantidad_kg)) > 0.0001);
    if (ex.length){ abrirCierreBodega(b, ex); return; }
  }
  const { error } = await supabaseClient.from('bodegas').update({ activa: activar }).eq('id', b.id);
  if (error){ mostrarToast('No se pudo actualizar: ' + mensajeError(error), 'error'); return; }
  await cargarInventario();
}

// ---------- Desactivar una bodega que todavía tiene saldo ----------
function abrirCierreBodega(b, ex){
  const otras = bodegasDeGranja().filter(x => x.activa !== false && String(x.id) !== String(b.id));
  const positivos = ex.filter(e => num(e.cantidad_kg) > 0), negativos = ex.filter(e => num(e.cantidad_kg) < 0);
  const fila = e => {
    const p = productoPorId(e.producto_id), kg = num(e.cantidad_kg);
    return `<tr><td>${esc(p ? p.nombre : 'Producto')}</td><td style="white-space:nowrap; color:${kg < 0 ? 'var(--rojo)' : 'inherit'};"><b>${kg < 0 ? '−' : ''}${esc(textoDisponible(p, Math.abs(kg)))}</b></td>
      <td class="sub" style="margin:0;">${kg < 0 ? 'Se consumió sin compra registrada' : 'En existencia'}</td></tr>`;
  };
  document.getElementById('modalTitulo').textContent = `Desactivar ${nombreBodega(b)}`;
  document.getElementById('modalBody').innerHTML = `
    <div class="sub" style="margin-bottom:8px;">Esta bodega todavía tiene saldo:</div>
    <div class="tabla-scroll"><table>${positivos.map(fila).join('')}${negativos.map(fila).join('')}</table></div>
    ${negativos.length ? `<div class="sub" style="margin:8px 0;">El saldo negativo aparece cuando se descuenta un consumo antes de registrar la compra. Al pasarlo a otra bodega, se compensa cuando registres la compra en esa bodega.</div>` : ''}
    ${otras.length ? `
      <div class="campo" style="margin-top:10px;"><label>Pasar el saldo a</label>
        <select id="cierreDestino">${otras.map(x => `<option value="${x.id}" ${x.galpon_id != null ? 'selected' : ''}>${esc(nombreBodega(x))}</option>`).join('')}</select></div>
      <div class="sub" style="margin:4px 0 12px;">${[positivos.length ? 'Lo que hay se traslada a esa bodega' : '', negativos.length ? 'lo que falta (negativo) pasa a esa bodega para que la compra lo compense allí' : ''].filter(Boolean).join('; ')}. Luego se desactiva esta bodega.</div>
      <div style="display:flex; gap:8px; flex-wrap:wrap; justify-content:flex-end;">
        <button type="button" class="btn-secundario" onclick="cerrarModal()">Cancelar</button>
        <button type="button" class="btn-secundario" onclick="desactivarBodegaSinMover('${esc(b.id)}')">Solo desactivar</button>
        <button type="button" id="btnCierreBodega" onclick="trasladarYDesactivarBodega('${esc(b.id)}')">Pasar saldo y desactivar</button>
      </div>`
    : `<div class="rol-nota" style="margin-top:10px; text-align:left;">No hay otra bodega activa en esta granja para pasar el saldo. Si vas a usar la bodega de un galpón, créala primero en "Bodegas" y vuelve a tocar <b>Desactivar</b>.</div>
      <div style="display:flex; gap:8px; justify-content:flex-end; margin-top:10px;">
        <button type="button" class="btn-secundario" onclick="cerrarModal()">Cancelar</button>
        <button type="button" class="btn-secundario" onclick="desactivarBodegaSinMover('${esc(b.id)}')">Desactivar de todos modos</button>
      </div>`}`;
  document.getElementById('modalEdicion').classList.add('active');
}

async function desactivarBodegaSinMover(id){
  if (rolActual !== 'admin') return;
  if (!confirm('El saldo quedará en la bodega inactiva y no se verá en el inventario. ¿Continuar?')) return;
  const b = bodegasDB.find(x => String(x.id) === String(id));
  const { error } = await supabaseClient.from('bodegas').update({ activa: false }).eq('id', b ? b.id : id);
  if (error){ mostrarToast('No se pudo actualizar: ' + mensajeError(error), 'error'); return; }
  cerrarModal();
  await cargarInventario();
}

async function trasladarYDesactivarBodega(id){
  if (rolActual !== 'admin') return;
  const destino = document.getElementById('cierreDestino').value;
  const b = bodegasDB.find(x => String(x.id) === String(id));
  const ex = existenciasDB.filter(e => String(e.bodega_id) === String(id) && Math.abs(num(e.cantidad_kg)) > 0.0001);
  const btn = document.getElementById('btnCierreBodega');
  if (btn) btn.disabled = true;
  const obs = `Cierre de ${b ? nombreBodega(b) : 'bodega'}`;
  const mover = async (origen, dest, filas) => filas.length ? supabaseClient.rpc('registrar_movimientos', {
    p_cabecera: { tipo: 'traslado', fecha: hoyISO(), bodega_id: origen, bodega_destino_id: dest, observacion: obs },
    p_lineas: filas.map(e => ({ producto_id: e.producto_id, cantidad_kg: +Math.abs(num(e.cantidad_kg)).toFixed(4) }))
  }) : { error: null };
  // Lo que hay sale hacia el destino; lo negativo se compensa trayendo esa cantidad desde el destino
  let r = await mover(id, destino, ex.filter(e => num(e.cantidad_kg) > 0));
  if (!r.error) r = await mover(destino, id, ex.filter(e => num(e.cantidad_kg) < 0));
  if (!r.error) r = await supabaseClient.from('bodegas').update({ activa: false }).eq('id', b ? b.id : id);
  if (btn) btn.disabled = false;
  if (r.error){ mostrarToast('No se pudo completar: ' + mensajeError(r.error), 'error', 7000); await cargarInventario(); return; }
  cerrarModal();
  mostrarToast('Saldo trasladado y bodega desactivada.', 'exito');
  await cargarInventario();
}

// ---------- Proveedores ----------
function faltaColumnaDireccion(error){ return /direccion/i.test((error && (error.message || '')) + ''); }
let _proveedorEnEdicion = null;      // id del proveedor que se está editando en su fila
function renderProveedores(){
  const cont = document.getElementById('listaProveedores');
  if (!cont) return;
  // Activos primero, luego los inactivos (en gris); cada grupo en orden alfabético
  const lista = [...proveedoresDB].sort((a, b) => (a.activo === false) - (b.activo === false) || a.nombre.localeCompare(b.nombre, 'es'));
  cont.innerHTML = lista.length ? `<table class="tabla-proveedores">
    <tr><th>Proveedor</th><th>RUC</th><th>Teléfono</th><th>Compras (60 días)</th><th></th></tr>
    ${lista.map(p => {
      const idJs = esc(JSON.stringify(p.id));
      if (String(_proveedorEnEdicion) === String(p.id)) return `<tr class="prov-editando">
        <td><input type="text" id="provEdNombre" value="${esc(p.nombre)}" maxlength="120" aria-label="Nombre">
          <input type="text" id="provEdDireccion" value="${esc(p.direccion || '')}" maxlength="200" placeholder="Dirección (opcional)" aria-label="Dirección" style="margin-top:6px;"></td>
        <td><input type="text" id="provEdRuc" value="${esc(p.ruc || '')}" maxlength="20" aria-label="RUC"></td>
        <td><input type="text" id="provEdTelefono" value="${esc(p.telefono || '')}" maxlength="30" aria-label="Teléfono"></td>
        <td></td>
        <td class="prov-acciones"><button type="button" class="btn-mini" onclick="guardarProveedorEditado(${idJs})">Guardar</button><button type="button" class="btn-mini gris" onclick="editarProveedor(null)">Cancelar</button></td></tr>`;
      const total = movimientosDB.filter(m => m.tipo === 'compra' && String(m.proveedor_id) === String(p.id)).reduce((s, m) => s + num(m.costo_total), 0);
      const inactivo = p.activo === false;
      return `<tr class="${inactivo ? 'prov-inactivo' : ''}"><td>${esc(p.nombre)}${inactivo ? ' <span class="prov-etiqueta">Inactivo</span>' : ''}${p.direccion ? `<div class="prov-direccion">📍 ${esc(p.direccion)}</div>` : ''}</td><td>${esc(p.ruc || '—')}</td><td>${esc(p.telefono || '—')}</td><td>${fmtDinero(total)}</td>
        <td class="prov-acciones">
          <button type="button" class="btn-mini" onclick="editarProveedor(${idJs})" title="Editar nombre, RUC o teléfono">✏️ Editar</button>
          <button type="button" class="btn-mini gris" onclick="activarProveedor(${idJs}, ${inactivo})" title="${inactivo ? 'Vuelve a aparecer al registrar compras' : 'Deja de aparecer al registrar compras; sus compras anteriores se conservan'}">${inactivo ? 'Activar' : 'Desactivar'}</button>
          <button type="button" class="btn-mini rojo" onclick="eliminarProveedor(${idJs})" title="Solo si nunca se le registró una compra">🗑️</button>
        </td></tr>`;
    }).join('')}
  </table>` : '<div class="sub">Todavía no hay proveedores.</div>';
}

function editarProveedor(id){
  if (!esStaff()) return;
  _proveedorEnEdicion = id;
  renderProveedores();
  if (id != null) document.getElementById('provEdNombre')?.focus();
}

async function guardarProveedorEditado(id){
  if (!esStaff()) return;
  const p = proveedoresDB.find(x => String(x.id) === String(id));
  if (!p) return;
  const nombre = document.getElementById('provEdNombre').value.trim();
  if (!nombre){ mostrarToast('Escribe el nombre del proveedor.', 'advertencia'); return; }
  if (proveedoresDB.some(x => String(x.id) !== String(id) && x.nombre.toLowerCase() === nombre.toLowerCase())){ mostrarToast('Ya hay otro proveedor con ese nombre.', 'advertencia'); return; }
  const cambios = { nombre, ruc: document.getElementById('provEdRuc').value.trim() || null, telefono: document.getElementById('provEdTelefono').value.trim() || null };
  const direccion = (document.getElementById('provEdDireccion')?.value || '').trim() || null;
  if (direccion || 'direccion' in p) cambios.direccion = direccion;
  const { data, error } = await supabaseClient.from('proveedores').update(cambios).eq('id', p.id).select('id');
  if (error && faltaColumnaDireccion(error)){ mostrarToast('Para guardar la dirección, primero ejecuta en Supabase el archivo sql/38_direccion_proveedor.sql.', 'advertencia', 7000); return; }
  if (error){ mostrarToast('No se pudo guardar: ' + mensajeError(error), 'error'); return; }
  if (!data || !data.length){ mostrarToast('No tienes permiso para editar este proveedor.', 'advertencia'); return; }
  Object.assign(p, cambios);
  _proveedorEnEdicion = null;
  renderProveedores();
  mostrarToast(`Proveedor "${nombre}" actualizado.`, 'exito');
}

async function activarProveedor(id, activar){
  if (!esStaff()) return;
  const p = proveedoresDB.find(x => String(x.id) === String(id));
  if (!p) return;
  const { data, error } = await supabaseClient.from('proveedores').update({ activo: !!activar }).eq('id', p.id).select('id');
  if (error){ mostrarToast('No se pudo cambiar: ' + mensajeError(error), 'error'); return; }
  if (!data || !data.length){ mostrarToast('No tienes permiso para cambiar este proveedor.', 'advertencia'); return; }
  p.activo = !!activar;
  renderProveedores();
  mostrarToast(activar ? `"${p.nombre}" activo otra vez.` : `"${p.nombre}" desactivado: ya no aparece al registrar compras. Sus compras anteriores se conservan.`, 'exito', 5000);
}

// Eliminar solo si nunca se le registró una compra (si no, se desactiva para no perder el historial)
async function eliminarProveedor(id){
  if (!esStaff()) return;
  const p = proveedoresDB.find(x => String(x.id) === String(id));
  if (!p) return;
  const usado = await supabaseClient.from('movimientos_inventario').select('id').eq('proveedor_id', p.id).limit(1);
  if (!usado.error && usado.data && usado.data.length){
    mostrarToast(`"${p.nombre}" ya tiene compras registradas: no se puede eliminar. Puedes desactivarlo.`, 'advertencia', 7000);
    return;
  }
  if (!confirm(`¿Eliminar el proveedor "${p.nombre}"? Esta acción no se puede deshacer.`)) return;
  const { data, error } = await supabaseClient.from('proveedores').delete().eq('id', p.id).select('id');
  if (error){
    const enUso = error.code === '23503' || /foreign key|violates/i.test(error.message || '');
    mostrarToast(enUso ? `"${p.nombre}" ya tiene compras registradas: no se puede eliminar. Puedes desactivarlo.` : 'No se pudo eliminar: ' + mensajeError(error), enUso ? 'advertencia' : 'error', 7000);
    return;
  }
  if (!data || !data.length){ mostrarToast('No tienes permiso para eliminar este proveedor.', 'advertencia'); return; }
  proveedoresDB = proveedoresDB.filter(x => String(x.id) !== String(p.id));
  renderProveedores();
  mostrarToast(`Proveedor "${p.nombre}" eliminado.`, 'exito');
}

async function crearProveedor(){
  if (!esStaff()) return;
  const nombre = document.getElementById('provNombre').value.trim();
  if (!nombre){ mostrarToast('Escribe el nombre del proveedor.', 'advertencia'); return; }
  if (proveedoresDB.some(p => p.nombre.toLowerCase() === nombre.toLowerCase())){ mostrarToast('Ese proveedor ya existe.', 'advertencia'); return; }
  const nuevo = {
    nombre,
    ruc: document.getElementById('provRuc').value.trim() || null,
    telefono: document.getElementById('provTelefono').value.trim() || null
  };
  const direccion = (document.getElementById('provDireccion')?.value || '').trim();
  if (direccion) nuevo.direccion = direccion;      // solo si se escribió (así funciona aunque falte el sql/38)
  const { error } = await supabaseClient.from('proveedores').insert([nuevo]);
  if (error && faltaColumnaDireccion(error)){ mostrarToast('Para guardar la dirección, primero ejecuta en Supabase el archivo sql/38_direccion_proveedor.sql.', 'advertencia', 7000); return; }
  if (error){ mostrarToast('No se pudo guardar: ' + mensajeError(error), 'error'); return; }
  ['provNombre', 'provRuc', 'provTelefono', 'provDireccion'].forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
  mostrarToast(`Proveedor "${nombre}" agregado.`, 'exito');
  await cargarInventario();
}

// ============================================================
//  BITÁCORA (solo administrador)
// ============================================================
const NOMBRES_CAMPOS_BITACORA = {
  mortalidad_h: 'Mort. H', mortalidad_m: 'Mort. M', salida_venta: 'Salida',
  peso_promedio_g: 'Peso', temp_min_c: 'T° mín', temp_max_c: 'T° máx', humedad_pct: 'Humedad',
  huevo_comercial: 'H. comercial', huevo_fertil: 'H. fértil', huevo_extra: 'H. extra', huevo_roto: 'H. roto',
  ingreso_alimento_kg: 'Ing. alim', consumo_alimento_a: 'Cons. alim', consumo_alimento_b: 'Cons. alim B',
  consumos: 'Consumos', medicinas: 'Medicinas', finalizado: 'Finalizado', semana_final: 'Semana final',
  nombre: 'Nombre', rol: 'Rol', email: 'Correo'
};
const CAMPOS_IGNORADOS_BITACORA = ['id', 'creado_en', 'creado_por', 'actualizado_en', 'actualizado_por'];

function textoValorBitacora(v){
  if (v == null) return '—';
  if (Array.isArray(v)) return v.length ? v.map(x => x && x.producto ? `${x.producto} ${x.cantidad}` : JSON.stringify(x)).join(', ') : 'ninguno';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

function resumenCambiosBitacora(antes, despues){
  if (!antes && despues) return 'Creado';
  if (antes && !despues) return 'Eliminado';
  if (!antes || !despues) return '—';
  const cambios = [];
  Object.keys({ ...antes, ...despues }).forEach(k => {
    if (CAMPOS_IGNORADOS_BITACORA.includes(k)) return;
    const a = JSON.stringify(antes[k] ?? null), d = JSON.stringify(despues[k] ?? null);
    if (a !== d) cambios.push(`<b>${esc(NOMBRES_CAMPOS_BITACORA[k] || k)}</b>: ${esc(textoValorBitacora(antes[k]))} → ${esc(textoValorBitacora(despues[k]))}`);
  });
  return cambios.length ? cambios.join('<br>') : 'Sin cambios en los datos';
}

async function cargarBitacora(){
  const cont = document.getElementById('contenidoBitacora');
  if (!cont || rolActual !== 'admin') return;
  cont.innerHTML = '<div class="sub">Cargando...</div>';
  const { data, error } = await supabaseClient
    .from('bitacora')
    .select('*')
    .order('creado_en', { ascending: false })
    .limit(200);
  if (error){
    console.error(error);
    cont.innerHTML = `<div class="sub">No se pudo cargar la bitácora: ${esc(mensajeError(error))}</div>`;
    return;
  }
  if (!data.length){ cont.innerHTML = '<div class="sub">Todavía no hay movimientos.</div>'; return; }
  const acciones = { INSERT: 'Creó', UPDATE: 'Editó', DELETE: 'Eliminó', REABRIR: 'Reabrió lote', CREAR_ACCESO: 'Creó cuenta de acceso', RESTABLECER_CLAVE: 'Dio contraseña temporal', ELIMINAR_ACCESO: 'Eliminó cuenta de acceso' };
  cont.innerHTML = `<table>
    <tr><th>Fecha</th><th>Usuario</th><th>Acción</th><th>Qué</th><th>Cambios</th></tr>
    ${data.map(b => `<tr>
      <td style="white-space:nowrap;">${esc(new Date(b.creado_en).toLocaleString('es-EC'))}</td>
      <td>${esc(b.usuario_email || 'sistema')}<br><span class="sub">${esc(b.usuario_rol || '')}</span></td>
      <td>${esc(acciones[b.accion] || b.accion)}</td>
      <td>${esc(b.tabla)}${b.referencia ? '<br>' + esc(b.referencia) : ''}</td>
      <td style="font-size:12px;">${resumenCambiosBitacora(b.antes, b.despues)}</td>
    </tr>`).join('')}
  </table>`;
}

// ============================================================
//  DASHBOARD
// ============================================================
function sparklineSVG(valores, color){
  if (!valores.length) return '<div class="sub">Sin datos aún</div>';
  const w = 200, h = 40, max = Math.max(...valores), min = Math.min(...valores);
  const rango = (max - min) || 1;
  const puntos = valores.map((v,i) => {
    const x = (i / (valores.length - 1 || 1)) * w;
    const y = h - ((v - min) / rango) * h;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');
  return `<svg width="100%" height="40" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
    <polyline points="${puntos}" fill="none" stroke="${color}" stroke-width="2"/>
  </svg>`;
}

function renderRanking(){
  const cont = document.getElementById('contenidoRanking');
  if (!cont) return;
  if (rolActual === 'galponero'){ 
    document.getElementById('panelRanking').style.display = 'none'; 
    return; 
  }
  document.getElementById('panelRanking').style.display = 'block';
  const galponesDeGranja = galpones.filter(g => String(g.granjaId) === String(granjaActual.id));
  const lotesVigentes = galponesDeGranja.map(g => loteVigente(g.id)).filter(Boolean);
  if (lotesVigentes.length < 2){
    cont.innerHTML = '';
    document.getElementById('panelRanking').style.display = 'none';   // sin con qué comparar, no ocupa espacio
    return;
  }
  const porTipo = {};
  lotesVigentes.forEach(lote => { (porTipo[lote.tipo] = porTipo[lote.tipo] || []).push(lote); });
  let html = '';
  Object.keys(porTipo).forEach(tipo => {
    const grupo = porTipo[tipo];
    if (grupo.length < 2) return;
    const filas = grupo.map(lote => {
      const galpon = galponDeLote(lote);
      const mortSerie = obtenerMortalidadSerie(lote);
      const avesIniciales = lote.tipo === 'reproductora' ? (lote.numInicialH + lote.numInicialM) : lote.numInicial;
      const totalMuertas = mortSerie.reduce((a,b)=>a+b,0);
      const mortPct = avesIniciales ? (totalMuertas / avesIniciales * 100) : 0;
      return { lote, galpon, mortPct };
    }).sort((a,b) => a.mortPct - b.mortPct);
    html += `<div class="sub" style="font-weight:600; margin:14px 0 6px;">${esc(nombresTipo[tipo] || tipo)}</div>
      <table style="width:100%; font-size:13px; border-collapse:collapse;">
        <tr><th style="text-align:left; padding:6px; color:var(--texto-secundario); font-size:11px;">Galpón</th>
            <th style="text-align:left; padding:6px; color:var(--texto-secundario); font-size:11px;">Raza</th>
            <th style="text-align:left; padding:6px; color:var(--texto-secundario); font-size:11px;">Semana</th>
            <th style="text-align:right; padding:6px; color:var(--texto-secundario); font-size:11px;">Mortalidad acum.</th></tr>`;
    filas.forEach((f, i) => {
      const medalla = i === 0 ? '🏆 ' : (i === filas.length - 1 && filas.length > 2 ? '⚠ ' : '');
      html += `<tr style="cursor:pointer;" onclick="mostrarDetalleGalpon(${f.lote.id})">
        <td style="padding:6px; border-top:1px solid var(--borde);">${medalla}${esc(f.galpon ? f.galpon.nombre : '')} · Lote ${f.lote.numero}</td>
        <td style="padding:6px; border-top:1px solid var(--borde);">${esc(f.lote.raza)}</td>
        <td style="padding:6px; border-top:1px solid var(--borde);">${semanaDeGalpon(f.lote)}</td>
        <td style="padding:6px; border-top:1px solid var(--borde); text-align:right; font-weight:500;">${f.mortPct.toFixed(1)}%</td>
      </tr>`;
    });
    html += '</table>';
  });
  cont.innerHTML = html;
  if (!html) document.getElementById('panelRanking').style.display = 'none';
}

function renderDashboardResumen(){
  renderHoy();
  cargarEconomiaGranja();
  if (rolActual === 'admin'){ if (empresaDB) renderAvisoRespaldo(); else cargarEmpresa().then(renderAvisoRespaldo).catch(() => renderAvisoRespaldo()); }
  // Validación para evitar errores si no hay granja cargada
  if (!granjaActual) {
    const nombreEl = document.getElementById('nombreGranjaDashboard');
    const grid = document.getElementById('gridResumenDashboard');
    if (granjas.length === 0 && rolActual === 'admin'){
      // Empresa nueva: primeros pasos
      if (nombreEl) nombreEl.textContent = (empresaDB && empresaDB.nombre) || 'tu empresa';
      if (grid) grid.innerHTML = `<div class="rol-nota" style="grid-column:1/-1; text-align:left;">
        <b>👋 Bienvenido. Para empezar:</b><br>
        1. Crea la primera <b>granja</b> en Configuración → Mi empresa → Granjas.<br>
        2. Agrega sus <b>galpones</b> en Galpones.<br>
        3. Crea a los <b>usuarios</b> (supervisores y galponeros) y asígnales sus galpones.<br>
        4. Carga los <b>productos</b> (alimentos y medicinas) e inicia el primer <b>lote</b>.
        <div class="botones-fila"><button type="button" onclick="mostrarTab('config', document.querySelector('[data-tab=&quot;config&quot;]')); mostrarSeccionConfig('empresa');">Crear la primera granja</button></div>
      </div>`;
      return;
    }
    if (nombreEl) nombreEl.textContent = 'Cargando granja...';
    return; // Detiene la ejecución acá para que no explote
  }

  const nombreEl = document.getElementById('nombreGranjaDashboard');
  if (nombreEl) nombreEl.textContent = granjaActual.nombre;
  
  const grid = document.getElementById('gridResumenDashboard');
  if (!grid) return;
  grid.innerHTML = '';
  let galponesDeGranja = galpones.filter(g => String(g.granjaId) === String(granjaActual.id));
    // FILTRO DE SEGURIDAD PARA GALPONEROS
  if (rolActual === 'galponero') {
    // En un futuro acá leeremos la tabla 'usuario_galpones'. Por ahora, lo ocultamos.
    document.getElementById('panelResumenDashboard').style.display = 'none';
    return; // Cortamos la ejecución para que no dibuje nada de admin
  }
  if (rolActual === 'galponero') galponesDeGranja = galponesDeGranja.filter(g => g.id === galponeroAsignado);
  const lotesVigentes = galponesDeGranja.map(g => loteVigente(g.id)).filter(Boolean);
  if (lotesVigentes.length === 0){
    grid.innerHTML = '<div class="estado-vacio"><p>Esta granja todavía no tiene lotes vigentes.</p></div>';
    return;
  }
  lotesVigentes.forEach(g => {
    const galpon = galponDeLote(g);
    const mortalidadSerie = obtenerMortalidadSerie(g);
    let kpiTexto = mortalidadSerie.length ? '' : 'Sin datos capturados aún';
    if (g.tipo === 'reproductora') kpiTexto = kpiTexto || `${(g.numInicialH + g.numInicialM).toLocaleString('es')} aves inicial`;
    else kpiTexto = kpiTexto || `${g.numInicial.toLocaleString('es')} aves inicial`;
    const alertas = evaluarAlertasLote(g, mortalidadSerie);
    const badgeAlerta = alertas.length ? `<span class="badge-alerta" title="${esc(alertas.join(' | '))}">⚠ Revisar (${alertas.length})</span>` : '';
    const div = document.createElement('div');
    div.className = 'card-galpon';
    div.style.cursor = 'pointer';
    div.innerHTML = `<h4>${esc(galpon ? galpon.nombre : '')} ${badgeAlerta}</h4>
      <div class="sub"><span class="pill ${esc(g.tipo)}">${esc(nombreTipoLote(g))}</span> · Lote ${g.numero}</div>
      <div class="sub" style="margin-bottom:8px;">${kpiTexto} · Semana ${semanaDeGalpon(g)}</div>
      ${sparklineSVG(mortalidadSerie, '#E53935')}
      <div class="sub" style="margin-top:4px;">Tendencia de mortalidad diaria</div>
      ${(() => { const m = copilotoLote(g, null)[0]; return m ? `<div class="fila-manejo" style="padding:6px 0 0; border:none; font-size:12px;"><span class="punto-semaforo ${PUNTO_NIVEL[m.nivel]}"></span><div>${esc(m.texto)}</div></div>` : ''; })()}`;
    div.onclick = () => mostrarDetalleGalpon(g.id);
    grid.appendChild(div);
  });
  renderRanking();
}

// ============================================================
//  DASHBOARD DETALLE CON GRÁFICAS
// ============================================================
function crearChartDetalle(canvasId, tipo, labels, datasets, tituloEjeY, onBarClick){
  // 🔥 LIMPIEZA: Destruimos cualquier gráfico previo en este mismo canvas
  if (_chartError || typeof Chart === 'undefined') return null;
  const canvasExistente = document.getElementById(canvasId);
  if (canvasExistente) {
    const chartExistente = Chart.getChart(canvasExistente);
    if (chartExistente) {
      chartExistente.destroy();
    }
  }

  if (_chartError) return null;
  
  // Declaramos ctx UNA SOLA VEZ aquí
  const ctx = document.getElementById(canvasId);
  if (!ctx) return null;
  
  const opciones = {
    responsive: true, 
    maintainAspectRatio: false,
    plugins: { legend: { display: false } },
    scales: { 
      y: { title: {display:true, text:tituloEjeY}, grid: {color:'#DCE4EC'} }, 
      x: { grid: {display:false} } 
    }
  };
  
  if (onBarClick){
    opciones.onClick = (evt, elementos) => { if (elementos.length > 0) onBarClick(elementos[0].index); };
    opciones.onHover = (evt, elementos) => { evt.native.target.style.cursor = elementos.length ? 'pointer' : 'default'; };
  }
  
  const chart = new Chart(ctx, { type: tipo, data: { labels, datasets }, options: opciones });
  chartsDetalleActivos.push(chart);
  return chart;
}

// Leyenda de la guía: con guía propia se muestran la propia y, si la granja lo eligió, la de la casa
function leyendaGuia(colorGuia, labelGuia){
  const g = window._galponDetalleActual, gu = g && guiaDe(g);
  if (!gu || !gu.propia) return `<span><span class="dot" style="background:${colorGuia}"></span>${labelGuia}</span>`;
  return `<span><span class="dot" style="background:#6D4C41"></span>Guía propia</span>`
    + (gu.modo === 'ambas' ? `<span><span class="dot" style="background:#BDBDBD"></span>Guía de la casa</span>` : '');
}
function panelGrafica(id, titulo, sub, colorReal, labelReal, colorGuia, labelGuia){
  return `<div class="panel" id="panel-${id}">
    <h3>${titulo}</h3>
    <div class="sub">${sub}</div>
    <div class="legend">
      <span><span class="dot" style="background:${colorReal}"></span>${labelReal}</span>
      ${colorGuia ? leyendaGuia(colorGuia, labelGuia) : ''}
    </div>
    <div class="chart-wrap"><canvas id="${id}"></canvas></div>
  </div>`;
}

async function mostrarDetalleGalpon(id){
  const g = lotes.find(x => x.id === id);
  if (!g) return;
  
  window._galponDetalleActual = g;
  
  // Traer los registros reales (con consumos y medicinas) antes de graficar
  await cargarRegistrosDelLote(g.id);

  document.getElementById('panelResumenDashboard').style.display = 'none';
  document.getElementById('panelDetalleDashboard').style.display = 'block';
  // En el detalle solo se ve ese galpón: el resumen del día y la comparativa vuelven al regresar
  ['panelHoy', 'panelRanking'].forEach(id => { const el = document.getElementById(id); if (el) el.dataset.antesDetalle = el.style.display, el.style.display = 'none'; });
  const cabDet = document.getElementById('cabeceraDetalleDashboard');
  if (cabDet){
    const gp = galponDeLote(g);
    const dia = esFechaCalculable(g.fechaIngreso) ? diaDeVida(g, hoyISO()) : null;
    cabDet.innerHTML = `<h3 style="margin:0;">${esc(gp ? gp.nombre : 'Galpón')} · Lote ${esc(String(g.numero ?? ''))}</h3>
      <div class="sub" style="margin:2px 0 0;">${esc(g.raza || '')} · ${esc(nombreTipoLote(g))} · Semana ${semanaDeGalpon(g)}${dia ? ` · día ${dia} de vida` : ''}</div>
      ${htmlAvisoColas(g)}`;
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
  const panelEco = document.getElementById('panelEconomiaGranja');
  if (panelEco) panelEco.style.display = 'none';
  chartsDetalleActivos.forEach(c => c.destroy());
  chartsDetalleActivos = [];
  
  const cont = document.getElementById('graficasDetalleDashboard');
  const kpis = document.getElementById('kpisDetalleDashboard');

  if (_chartError){
    cont.innerHTML = '<div class="panel"><h3>Gráficas no disponibles</h3><div class="sub">Chart.js no se pudo cargar. Revisá tu conexión.</div></div>';
    kpis.innerHTML = '<div class="kpi"><div class="label">Aviso</div><div class="valor" style="font-size:14px;">Sin gráficas</div></div>';
    return;
  }

  {
    let dias, saldoInicial;
    if (esFechaCalculable(g.fechaIngreso)){
      // Un elemento por día calendario desde el ingreso (null = día sin registro),
      // así las semanas de las gráficas coinciden con las semanas reales del lote
      const entradas = registrosSimple[g.id] || {};
      const claves = Object.keys(entradas).sort();
      dias = [];
      if (claves.length){
        const ingreso = new Date(g.fechaIngreso + 'T00:00:00');
        const ultimo = new Date(claves[claves.length - 1] + 'T00:00:00');
        for (let f = new Date(ingreso); f <= ultimo; f.setDate(f.getDate() + 1)){
          const key = f.getFullYear() + '-' + String(f.getMonth()+1).padStart(2,'0') + '-' + String(f.getDate()).padStart(2,'0');
          let e = entradas[key] || null;
          // Colas: su peso y uniformidad no entran en las gráficas de la crianza (son las aves más chicas)
          if (e && !diaDeCrianza(g, key)) e = { ...e, peso: null, uniformidad: null, _colas: true };
          dias.push(e);
        }
      }
      saldoInicial = g.numInicial;
    } else {
      dias = [];
      saldoInicial = g.numInicial || 0;
    }
    let saldo = saldoInicial;
    const mortSerie = [], gramosAveSerie = [], posturaSerie = [], pesoSerie = [], tempMaxSerie = [], humedadSerie = [], aguaSerie = [], uniformidadSerie = [], incubableSerie = [];
    let ultimaRelacion = null;
    const relacionDias = [];   // días normales (sin venta ni colas) con agua y alimento: agua:alimento de los últimos 3
    // Hembras vivas (las que ponen): en reproductoras se descuenta solo la mortalidad de hembras
    let hembras = g.tipo === 'reproductora' ? (g.numInicialH || 0) : saldoInicial;
    dias.forEach(d => {
      if (!d || d.soloVentas){
        if (d) { saldo -= d.salida || 0; if (g.tipo !== 'reproductora') hembras -= d.salida || 0; }
        [mortSerie, gramosAveSerie, posturaSerie, pesoSerie, tempMaxSerie, humedadSerie, aguaSerie, uniformidadSerie, incubableSerie].forEach(sr => sr.push(null));
        return;
      }
      // % de postura gallina-día y % de huevo incubable
      const huevosDia = (d.huevoComercial || 0) + (d.huevoFertil || 0) + (d.huevoExtra || 0) + (d.huevoRoto || 0);
      posturaSerie.push(hembras > 0 && huevosDia > 0 ? Math.round(1000 * huevosDia / hembras) / 10 : null);
      incubableSerie.push(huevosDia > 0 ? Math.round(1000 * (d.huevoFertil || 0) / huevosDia) / 10 : null);
      hembras -= g.tipo === 'reproductora' ? (d.mortH || 0) : (d.mort || 0) + (d.salida || 0);
      // Agua en ml por ave al día (se calcula con el saldo de aves ANTES de restar la mortalidad del día)
      aguaSerie.push(d.agua != null && saldo > 0 ? Math.round((d.agua * 1000) / saldo) : null);
      uniformidadSerie.push(d.uniformidad != null ? d.uniformidad : null);
      // El día de una venta (o de colas) el alimento se corta y la relación sale disparada: no cuenta
      if (d.agua > 0 && d.cons > 0 && !(d.salida > 0) && !d._colas) relacionDias.push(d);
      saldo -= (d.mort || 0) + (d.salida||0);
      mortSerie.push(d.mort || 0);
      gramosAveSerie.push(saldo > 0 ? Math.round((d.cons*1000)/saldo) : 0);
      pesoSerie.push(d.peso != null ? d.peso : null);
      tempMaxSerie.push(d.tempMax != null ? d.tempMax : null);
      humedadSerie.push(d.humedad != null ? d.humedad : null);
    });
    // Agua:alimento con la suma de los 3 últimos días normales (un solo día puede engañar)
    const ult3 = relacionDias.slice(-3);
    if (ult3.length){
      const kgA = ult3.reduce((t, d) => t + num(d.cons), 0), lA = ult3.reduce((t, d) => t + num(d.agua), 0);
      if (kgA > 0) ultimaRelacion = lA / kgA;
    }
    const colorRelacion = ultimaRelacion == null ? '' : (ultimaRelacion >= 1.6 && ultimaRelacion <= 2.2 ? ' style="color:var(--verde);"' : ' style="color:var(--amarillo);"');
    kpis.innerHTML = `
      <div class="kpi"><div class="label">Saldo de aves</div><div class="valor">${saldo.toLocaleString('es')}</div></div>
      ${htmlKpiMortalidadAcum(g)}
      ${htmlKpiPesoGuia(g)}
      <div class="kpi"><div class="label">Agua : alimento (últimos 3 días)</div><div class="valor"${colorRelacion}>${ultimaRelacion != null ? fmtNum(ultimaRelacion, 2) : '—'}</div><div class="delta" style="color:var(--texto-secundario);">${
        enColas(g) && !g.finalizado ? 'hasta la venta principal · ' : ''}Normal: 1,6 a 2,2 · sin días de venta</div></div>`;
    let html = `<div class="volver" id="volverVistaSemanal" style="display:none;" onclick="renderVistaSemanalGeneral()">← Volver a vista semanal</div>` +
      panelGrafica('chartD1','Mortalidad','Por semana — haz clic en una barra para ver el detalle diario','#E53935','Mortalidad') +
      panelGrafica('chartD2','Consumo de alimento','Gramos por ave al día, por semana','#F57C00','g/ave/día') +
      panelGrafica('chartD4','Peso del ave','Última muestra de la semana — comparado contra la guía','#1976D2','Peso real','#9E9E9E','Guía') +
      panelGrafica('chartD5','Temperatura máxima','Última muestra de la semana — comparada contra la guía','#FB8C00','Temp. real (°C)','#9E9E9E','Guía') +
      panelGrafica('chartD6','Humedad','Última muestra de la semana','#00897B','Humedad (%)') +
      panelGrafica('chartD7','Consumo de agua','Mililitros por ave al día, promedio de la semana — una caída suele anticipar problemas','#0288D1','ml/ave/día') +
      panelGrafica('chartD8','Uniformidad del lote','% de aves dentro de ±10% del peso promedio (meta: 80% o más)','#43A047','Uniformidad (%)');
    const series = [
      { id:'chartD1', serie:mortSerie, modo:'suma', color:'#E53935', label:'Mortalidad', eje:'aves' },
      { id:'chartD2', serie:gramosAveSerie, modo:'promedio', color:'#F57C00', label:'g/ave/día', eje:'g/ave/día' },
      { id:'chartD4', serie:pesoSerie, modo:'ultimo', color:'#1976D2', label:'Peso (g)', eje:'gramos' },
      { id:'chartD5', serie:tempMaxSerie, modo:'ultimo', color:'#FB8C00', label:'Temp. máx (°C)', eje:'°C' },
      { id:'chartD6', serie:humedadSerie, modo:'ultimo', color:'#00897B', label:'Humedad (%)', eje:'%' },
      { id:'chartD7', serie:aguaSerie, modo:'promedio', color:'#0288D1', label:'ml/ave/día', eje:'ml/ave/día' },
      { id:'chartD8', serie:uniformidadSerie, modo:'ultimo', color:'#43A047', label:'Uniformidad (%)', eje:'%' },
    ];
    if (g.tipo === 'ponedora' || g.tipo === 'reproductora'){
      html += panelGrafica('chartD3','Postura (% gallina-día)','Huevos del día ÷ gallinas vivas, promedio de la semana — comparado contra la guía','#7E57C2','Postura real (%)','#9E9E9E','Guía');
      series.push({ id:'chartD3', serie:posturaSerie, modo:'promedio1', color:'#7E57C2', label:'Postura (%)', eje:'%' });
      if (g.tipo === 'reproductora'){
        html += panelGrafica('chartD9','Huevo incubable','% de huevos aptos para incubar, promedio de la semana','#5E35B1','Incubable (%)');
        series.push({ id:'chartD9', serie:incubableSerie, modo:'promedio1', color:'#5E35B1', label:'Incubable (%)', eje:'%' });
      }
    }
    cont.innerHTML = html;
    window._curvaPropia = null;
    iniciarVistaSemanal(series, saldoInicial);
    agregarKpisCostoLote(g, saldo, dias);
    // Costos del lote: costo por kilo hoy (se pinta cuando llega)
    cargarResumenCostos(g).then(r => {
      if (!r || window._galponDetalleActual !== g) return;
      const k = document.getElementById('kpiCostoKg');
      if (k) k.outerHTML = htmlKpiCostoKg(g, r);
    });
    // Curva propia del galpón: promedio de sus lotes anteriores (mismo tipo de crianza)
    cargarHistoricoGalpon(g).then(hist => {
      if (window._galponDetalleActual !== g) return;
      const kIepPrev = document.getElementById('kpiIep');
      if (kIepPrev && hist) kIepPrev.innerHTML = htmlKpiIep(evaluarIep(g, indicadoresProductivos(g), hist));
      const curva = curvaPropiaSemanal(hist);
      if (!curva) return;
      window._curvaPropia = curva;
      ['chartD1', 'chartD2', 'chartD4'].forEach(id => {
        const leyenda = document.querySelector(`#panel-${id} .legend`);
        if (leyenda && curva[id] && curva[id].some(v => v != null)) leyenda.insertAdjacentHTML('beforeend', `<span><span class="dot" style="background:#00897B"></span>Tus lotes anteriores (${hist.lotes.length})</span>`);
      });
      renderVistaSemanalGeneral();
    });
  }
}

// Costo de alimento del lote (del inventario) y conversión alimenticia
async function agregarKpisCostoLote(g, avesVivas, dias){
  const kpis = document.getElementById('kpisDetalleDashboard');
  if (!kpis) return;
  const conDatos = dias.filter(Boolean);
  const kgAlimento = conDatos.reduce((s, d) => s + num(d.cons), 0);
  let pesoUltimo = null;
  conDatos.forEach(d => { if (d.peso) pesoUltimo = num(d.peso); });
  let extra = '';
  // Conversión alimenticia aproximada (engorde): kg de alimento / kg de ave en pie
  // Ambos se calculan al día del último pesaje, y solo desde el día 7: antes el pollito pesa tan poco que los números no dicen nada.
  if (g.tipo === 'engorde' && kgAlimento > 0){
    const indP = indicadoresProductivos(g);
    if (indP && indP.iep){
      extra += `<div class="kpi"><div class="label">Conversión alimenticia</div><div class="valor">${fmtNum(indP.conversion, 2)}</div><div class="delta" style="color:var(--texto-secundario);">kg de alimento por kg de ave · al día ${indP.diaIep}</div></div>`;
      extra += `<div class="kpi" id="kpiIep">${htmlKpiIep(evaluarIep(g, indP, null))}</div>`;
    } else {
      const nota = indP && indP.diaPeso ? `El último pesaje es del día ${indP.diaPeso}: se calcula con un pesaje desde el día 7` : 'Se calcula con un pesaje desde el día 7';
      extra += `<div class="kpi"><div class="label">Conversión e IEP</div><div class="valor">—</div><div class="delta" style="color:var(--texto-secundario);">${nota}</div></div>`;
    }
  }
  const post = indicadoresPostura(g);
  if (post){
    if (post.hd7 != null) extra += `<div class="kpi"><div class="label">Postura (últimos 7 días)</div><div class="valor">${fmtNum(post.hd7, 1)} %</div><div class="delta" style="color:var(--texto-secundario);">${post.hdPrev7 != null ? 'semana anterior ' + fmtNum(post.hdPrev7, 1) + ' %' : 'gallina-día'}</div></div>`;
    if (post.haa != null) extra += `<div class="kpi"><div class="label">Huevos por ave alojada</div><div class="valor">${fmtNum(post.haa, 1)}</div><div class="delta" style="color:var(--texto-secundario);">${fmtNum(post.huevosTotales, 0)} huevos en total</div></div>`;
    if (post.kgDocena != null) extra += `<div class="kpi"><div class="label">Alimento por docena</div><div class="valor">${fmtNum(post.kgDocena, 2)} kg</div>${post.masaHuevo != null ? `<div class="delta" style="color:var(--texto-secundario);">masa de huevo ${fmtNum(post.masaHuevo, 1)} g/ave/día</div>` : ''}</div>`;
    if (post.pctIncubable != null) extra += `<div class="kpi"><div class="label">Huevo incubable (7 días)</div><div class="valor">${fmtNum(post.pctIncubable, 1)} %</div><div class="delta" style="color:var(--texto-secundario);">${post.relacionMH != null ? fmtNum(post.relacionMH, 1) + ' machos por 100 hembras' : ''}</div></div>`;
  }
  if (inventarioDisponible && esStaff()){
    const { data, error } = await supabaseClient.from('movimientos_inventario')
      .select('costo_total').eq('lote_id', g.id).eq('tipo', 'consumo');
    if (!error && data && data.length){
      const costo = data.reduce((s, m) => s - num(m.costo_total), 0);
      extra += `<div class="kpi"><div class="label">Costo de alimento</div><div class="valor">${fmtDinero(costo)}</div><div class="delta" style="color:var(--texto-secundario);">${enColas(g) ? 'incluye el alimento de las colas' : avesVivas > 0 ? fmtDinero(costo / avesVivas) + ' por ave viva' : ''}</div></div>`;
    }
  }
  if (esStaff() && g.tipo === 'engorde') extra += `<div class="kpi" id="kpiCostoKg" style="display:none;"></div>`;
  if (extra && window._galponDetalleActual === g) kpis.insertAdjacentHTML('beforeend', extra);
  if (_resumenCostos[g.id]){ const k = document.getElementById('kpiCostoKg'); if (k) k.outerHTML = htmlKpiCostoKg(g, _resumenCostos[g.id]); }
}

// Costo por kg en pie, hoy: todo lo gastado en el lote ÷ (aves vivas × último peso)
function htmlKpiCostoKg(g, r){
  const costo = num(r && r.costo_total);
  if (!(costo > 0)) return '<div class="kpi" id="kpiCostoKg" style="display:none;"></div>';
  // En colas el costo por kg en pie ya no aplica (quedan pocas aves): el costo por kg vendido sale en la liquidación
  // En colas: el costo por ave se reparte entre todas las aves que salieron vendidas y las colas que quedan
  if (enColas(g)){
    const vendidas = avesVendidasLote(g), quedan = saldoAvesHasta(g, hoyISO()).total, producidas = vendidas + quedan;
    return `<div id="kpiCostoKg" style="display:contents;"><div class="kpi"><div class="label">Costo acumulado</div><div class="valor">${fmtDinero(costo)}</div><div class="delta" style="color:var(--texto-secundario);">el costo por kg vendido sale en la liquidación al finalizar</div></div>`
      + `<div class="kpi"><div class="label">Costo total por ave</div><div class="valor">${producidas > 0 ? fmtDinero(costo / producidas) : '—'}</div><div class="delta" style="color:var(--texto-secundario);">${fmtDinero(costo)} ÷ ${fmtNum(producidas, 0)} aves (${fmtNum(vendidas, 0)} vendidas + ${fmtNum(quedan, 0)} colas)</div></div></div>`;
  }
  const ip = indicadoresProductivos(g) || {};
  const vivas = saldoAvesHasta(g, hoyISO()).total;
  // Costo por ave viva: útil cuando se vende por unidad o a temprana edad (al lado del costo por kg)
  const porAve = vivas > 0 ? costo / vivas : null;
  const ventaAve = g.precioVenta && g.precioVentaPor === 'ave' ? g.precioVenta : null;
  const colorAve = porAve != null && ventaAve ? (ventaAve >= porAve ? 'color:var(--verde);' : 'color:var(--amarillo);') : '';
  const kpiAve = `<div class="kpi"><div class="label">Costo total por ave</div><div class="valor" style="${colorAve}">${porAve != null ? fmtDinero(porAve) : '—'}</div><div class="delta" style="color:var(--texto-secundario);">${
    ventaAve ? `venta prevista ${fmtDinero(ventaAve)} por ave · ` : ''}todo lo gastado (${fmtDinero(costo)}) ÷ ${fmtNum(vivas, 0)} aves vivas</div></div>`;
  let kpiKg;
  if (!ip.pesoUlt || !(ip.diaPeso >= DIA_MIN_IEP) || !(vivas > 0)){
    kpiKg = `<div class="kpi"><div class="label">Costo por kg en pie</div><div class="valor">—</div><div class="delta" style="color:var(--texto-secundario);">${fmtDinero(costo)} gastados · se calcula con un pesaje desde el día 7</div></div>`;
  } else {
    const kg = vivas * ip.pesoUlt / 1000;
    kpiKg = `<div class="kpi"><div class="label">Costo por kg en pie</div><div class="valor">${fmtDinero(costo / kg)}</div><div class="delta" style="color:var(--texto-secundario);">${fmtDinero(costo)} gastados · ${fmtNum(kg, 0)} kg en pie (peso del día ${ip.diaPeso})</div></div>`;
  }
  // Las dos tarjetas van juntas en un contenedor que no ocupa lugar en la cuadrícula (se reemplaza entero al llegar los costos)
  return `<div id="kpiCostoKg" style="display:contents;">${ventaAve ? kpiAve + kpiKg : kpiKg + kpiAve}</div>`;
}

function agregarSemanal(serie, modo){
  const numSemanas = Math.max(1, Math.ceil(serie.length / 7));
  const resultado = [];
  for (let s = 0; s < numSemanas; s++){
    const bloque = serie.slice(s*7, s*7+7);
    if (modo === 'promedio1'){
      const conDato = bloque.filter(v => v != null);
      resultado.push(conDato.length ? Math.round(10 * conDato.reduce((a,b)=>a+b,0) / conDato.length) / 10 : null);
    } else if (modo === 'promedio'){ 
      const conDato = bloque.filter(v => v != null);
      resultado.push(conDato.length ? Math.round(conDato.reduce((a,b)=>a+b,0)/conDato.length) : null); 
    } else if (modo === 'ultimo'){ 
      const noNulos = bloque.filter(v => v != null); 
      resultado.push(noNulos.length ? noNulos[noNulos.length - 1] : null); 
    } else { 
      resultado.push(bloque.reduce((a,b)=>a+(b||0),0)); 
    }
  }
  return resultado;
}

function iniciarVistaSemanal(series, avesIniciales){ 
  window._seriesDetalleDashboard = series; 
  window._avesInicialesDetalle = avesIniciales || 0; 
  renderVistaSemanalGeneral(); 
}

// Serie semanal de una guía para las gráficas del lote (mortalidad, consumo, peso, temperatura, postura)
function serieGuiaSemanal(guia, id, numSemanas, off, avesIniciales){
  const guiaSerie = [];
  const filaIngreso = off ? guia.semanas[off] : null;
  let previoAcum = 0;
  if (filaIngreso && id === 'chartD1' && filaIngreso.mortAcumPct != null) previoAcum = (filaIngreso.mortAcumPct / 100) * avesIniciales;
  if (filaIngreso && id === 'chartD2' && filaIngreso.consumoAcumG != null) previoAcum = filaIngreso.consumoAcumG;
  for (let i = 0; i < numSemanas; i++){
    const filaGuia = guia.semanas[i + 1 + off];
    if (id === 'chartD1' && filaGuia && filaGuia.mortAcumPct != null){
      const acumAves = (filaGuia.mortAcumPct / 100) * avesIniciales;
      guiaSerie.push(Math.round(acumAves - previoAcum));
      previoAcum = acumAves;
    } else if (id === 'chartD2' && filaGuia && filaGuia.consumoAcumG != null){
      guiaSerie.push(Math.round((filaGuia.consumoAcumG - previoAcum) / 7));
      previoAcum = filaGuia.consumoAcumG;
    } else if (id === 'chartD4' && filaGuia && filaGuia.pesoEsperadoG != null){
      guiaSerie.push(filaGuia.pesoEsperadoG);
    } else if (id === 'chartD5' && filaGuia && filaGuia.tempIdealC != null){
      guiaSerie.push(filaGuia.tempIdealC);
    } else if (id === 'chartD3' && filaGuia && filaGuia.produccionPct != null){
      guiaSerie.push(filaGuia.produccionPct);
    } else {
      guiaSerie.push(null);
    }
  }
  return guiaSerie;
}

function obtenerGuiaActual(){ 
  const g = window._galponDetalleActual; 
  return (g && guiaDe(g)) ? guiaDe(g) : null; 
}

function renderVistaSemanalGeneral(){
   // 🔥 Limpiamos todos los gráficos activos antes de dibujar los nuevos
  chartsDetalleActivos.forEach(c => { 
    try { c.destroy(); } catch(e) { console.warn(e); } 
  });
  chartsDetalleActivos = [];
  const series = window._seriesDetalleDashboard || [];
  const avesIniciales = window._avesInicialesDetalle || 0;
  const guia = obtenerGuiaActual();
  const volver = document.getElementById('volverVistaSemanal');
  if (volver) volver.style.display = 'none';
  
  if (_chartError) return;
  
  series.forEach(({id, serie, modo, color, label, eje}) => {
    const agregada = agregarSemanal(serie, modo);
    const numSemanas = agregada.length;
    const off = edadIngresoSem(window._galponDetalleActual);
    const labels = agregada.map((_,i) => `Semana ${i+1+off}`);
    const datasets = [{ label, data:agregada, backgroundColor:color }];
    
    if (guia && (id === 'chartD1' || id === 'chartD2' || id === 'chartD3' || id === 'chartD4' || id === 'chartD5')){
      const gActual = window._galponDetalleActual;
      const lineaGuia = (gu, etiqueta, colorLinea, ancho) => {
        const serieG = serieGuiaSemanal(gu, id, numSemanas, off, avesIniciales);
        if (serieG.some(v => v !== null)) datasets.push({ label: etiqueta, data: serieG, type: 'line', borderColor: colorLinea, backgroundColor: colorLinea,
          borderWidth: ancho, borderDash: [6, 4], pointRadius: 3, tension: 0.25 });
      };
      if (guia.propia){
        lineaGuia(guia, 'Guía propia (' + ((granjaDeLote(gActual) || {}).nombre || 'granja') + ')', '#6D4C41', 2.5);
        if (guia.modo === 'ambas' && guiasRaza[gActual.raza]) lineaGuia(guiasRaza[gActual.raza], 'Guía de la casa (' + gActual.raza + ')', '#BDBDBD', 1.5);
      } else {
        lineaGuia(guia, 'Guía (' + gActual.raza + ')', '#9E9E9E', 2);
      }
    }
    const propia = window._curvaPropia && window._curvaPropia[id];
    if (propia && propia.some(v => v != null)){
      datasets.push({
        label: 'Tus lotes anteriores (promedio)', data: propia.slice(off, off + Math.max(numSemanas, 1)), type: 'line',
        borderColor: '#00897B', backgroundColor: '#00897B', borderWidth: 2, borderDash: [2, 3], pointRadius: 3, tension: 0.25
      });
    }
    crearChartDetalle(id, 'bar', labels, datasets, eje, (indiceSemana) => renderVistaDiariaGeneral(indiceSemana));
  });
}

function renderVistaDiariaGeneral(indiceSemana){
  const series = window._seriesDetalleDashboard || [];
  const volver = document.getElementById('volverVistaSemanal');
  if (volver) volver.style.display = 'inline-block';
  
  if (_chartError) return;
  
  const inicio = indiceSemana*7, fin = inicio+7;
  series.forEach(({id, serie, color, label, eje}) => {
    const bloque = serie.slice(inicio, fin);
    const labels = bloque.map((_,i) => `Día ${inicio+i+1}`);
    chartsDetalleActivos = chartsDetalleActivos.filter(c => {
      if (c.canvas && c.canvas.id === id){ c.destroy(); return false; }
      return true;
    });
    crearChartDetalle(id, 'bar', labels, [{label, data:bloque, backgroundColor:color}], eje);
  });
}
// ============================================================
//  VISTA TÁCTIL GALPONERO (Pestañas, Fechas y Medicinas)
// ============================================================
// ============================================================
//  VISTA TÁCTIL GALPONERO (Lógica Dinámica)
// ============================================================
let fechaTactilActual = null;
let medicinasTactilesTemp = [];
let tareaActivaTactil = 'consumo';
let _guardandoTactil = false;
let pesosMuestraTemp = [];

const COLA_PENDIENTES = 'angy_cola_pendientes';

function fechaISO(d){
  return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
}

function inicializarVistaTactil() {
  const g = loteActual;
  if (!g || rolActual !== 'galponero') return;

  document.body.classList.add('modo-galponero');
  document.getElementById('vistaGalponeroTactil').style.display = 'block';
  document.getElementById('semanasContainer').style.display = 'none'; 

  // Llenar el select de Medicinas (solo categoría 'medicina'); el valor es el id del producto
  const selectMed = document.getElementById('tactilMedSelect');
  if (selectMed) {
    const medicinas = productosDisponibles.filter(p => p.categoria === 'medicina' && productoAplicaA(p, g.tipoCrianza || g.tipo));
    selectMed.innerHTML = '<option value="">Seleccione...</option>' + 
      medicinas.map(p => `<option value="${esc(p.id)}">${esc(p.nombre)}</option>`).join('');
  }

  // 1. Generar dinámicamente las pestañas según el tipo de crianza
  const tabsTareas = document.getElementById('tabsTareasTactil');
  const conProduccion = g.tipo === 'ponedora' || g.tipo === 'reproductora';
  let botonesHTML = '';
  botonesHTML += `<button class="tab-tactil" id="tabBtnConsumo" onclick="cambiarTareaTactil('consumo')">Consumo</button>`;
  botonesHTML += `<button class="tab-tactil" id="tabBtnMortalidad" onclick="cambiarTareaTactil('mortalidad')">Mortalidad</button>`;
  if (conProduccion) {
    botonesHTML += `<button class="tab-tactil" id="tabBtnProduccion" onclick="cambiarTareaTactil('produccion')">Producción</button>`;
  }
  botonesHTML += `<button class="tab-tactil" id="tabBtnMedicacion" onclick="cambiarTareaTactil('medicacion')">Medicación</button>`;
  botonesHTML += `<button class="tab-tactil" id="tabBtnOtros" onclick="cambiarTareaTactil('otros')">Otros</button>`;
  tabsTareas.innerHTML = botonesHTML;
  const contSecc = document.getElementById('seccionesTactil');
  if (contSecc) contSecc.innerHTML = '';   // se vuelve a llenar cuando cargan las secciones de este lote
  if (tareaActivaTactil === 'secciones') tareaActivaTactil = 'consumo';

  // Mortalidad según el sexo del lote: hembras, machos o ambos
  const sexo = sexoDeLote(g);
  const filaHembras = document.getElementById('filaMortHembras');
  const filaMachos = document.getElementById('filaMortMachos');
  const filaTotal = document.getElementById('filaMortTotal');
  if (filaHembras) filaHembras.style.display = sexo === 'machos' ? 'none' : 'flex';
  if (filaMachos) filaMachos.style.display = sexo === 'hembras' ? 'none' : 'flex';
  if (filaTotal) filaTotal.style.display = sexo === 'mixto' ? 'flex' : 'none';

  // 2. Producción: ponedora = comercial G, M, P y roto; reproductora = fértil, comercial G y P, extra y roto
  const visiblesPorTipo = {
    ponedora: ['filaHuevoG', 'filaHuevoM', 'filaHuevoP', 'filaHuevoRoto'],
    reproductora: ['filaHuevoFertil', 'filaHuevoG', 'filaHuevoP', 'filaHuevoExtra', 'filaHuevoRoto']
  };
  FILAS_HUEVO.forEach(id => {
    const fila = document.getElementById(id);
    if (fila) fila.style.display = (visiblesPorTipo[g.tipo] || []).includes(id) ? 'grid' : 'none';
  });

  // 3. Activar la primera pestaña por defecto
  cambiarTareaTactil('consumo');

  // 4. Fecha inicial: hoy
  const hoy = new Date(); hoy.setHours(0,0,0,0);
  fechaTactilActual = fechaISO(hoy);
  actualizarFechaTactil();
}

function cambiarTareaTactil(tarea) {
  tareaActivaTactil = tarea;
  document.querySelectorAll('#tabsTareasTactil .tab-tactil').forEach(b => b.classList.remove('active'));
  document.querySelectorAll('.grid-tactil-nuevo').forEach(p => p.style.display = 'none');

  const sufijo = tarea.charAt(0).toUpperCase() + tarea.slice(1);
  const btn = document.getElementById(`tabBtn${sufijo}`);
  if (btn) btn.classList.add('active');
  const panel = document.getElementById(`tarea${sufijo}`);
  if (panel) panel.style.display = 'flex';
  // En "Secciones" no se guarda el día: se ocultan Cancelar y Guardar
  document.body.classList.toggle('tarea-secciones', tarea === 'secciones');
}

function cambiarDiaTactil(dias) {
  const hoy = new Date(); hoy.setHours(0,0,0,0);
  const fechaActual = new Date(fechaTactilActual + 'T00:00:00');
  fechaActual.setDate(fechaActual.getDate() + dias);
  
  if (fechaActual > hoy) {
    mostrarToast('No puedes registrar a futuro.', 'advertencia');
    return;
  }
  const ingreso = new Date(loteActual.fechaIngreso + 'T00:00:00');
  if (fechaActual < ingreso) {
    mostrarToast('Esa fecha es anterior al ingreso del lote.', 'advertencia');
    return;
  }

  autoguardarTactil();
  fechaTactilActual = fechaISO(fechaActual);
  actualizarFechaTactil();
}

function actualizarFechaTactil() {
  const g = loteActual;
  if (!g) return;
  const fechaObj = new Date(fechaTactilActual + 'T00:00:00');
  const contenedorBotones = document.getElementById('botonesAccionTactil');
  if (contenedorBotones) contenedorBotones.style.display = 'flex'; 
  
  let texto = fechaObj.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  texto = texto.charAt(0).toUpperCase() + texto.slice(1);
  document.getElementById('fechaTactilHoy').textContent = texto;
  inicializarConsumosTactiles();

  // Cabecera
  const galpon = galponDeLote(g);
  document.getElementById('nombreGranjaTactil').textContent = granjaActual ? granjaActual.nombre : '';
  document.getElementById('tactilGalponNombre').textContent = galpon ? galpon.nombre : '';
  document.getElementById('tactilLoteNum').textContent = g.numero;
  // Saldo de aves vivas hasta el día que se está viendo (inicial − mortalidad − salidas).
  // Con hembras y machos (reproductoras o engorde mixto) se muestran por separado.
  const lblAves = document.getElementById('tactilNumAvesLabel');
  const saldo = saldoAvesHasta(g, fechaTactilActual);
  if (saldo.porSexo){
    if (lblAves){ lblAves.textContent = 'Aves:'; lblAves.classList.add('etiqueta-aves-repro'); }
    document.getElementById('tactilNumAves').textContent = `${saldo.aprox ? '≈ ' : ''}${saldo.h.toLocaleString('es')} H · ${saldo.m.toLocaleString('es')} M`;
  } else {
    if (lblAves){ lblAves.textContent = 'Aves vivas:'; lblAves.classList.remove('etiqueta-aves-repro'); }
    document.getElementById('tactilNumAves').textContent = saldo.total.toLocaleString('es');
  }
  document.getElementById('tactilNumAves').title = `Iniciales: ${(g.numInicial || 0).toLocaleString('es')} · Mortalidad: ${saldo.muertas.toLocaleString('es')}${saldo.salidas ? ' · Salidas: ' + saldo.salidas.toLocaleString('es') : ''}`;
  document.getElementById('tactilRaza').textContent = g.raza;
  document.getElementById('tactilTipo').textContent = etiquetaTipo(g);
  actualizarBarraCompactaTactil(g, galpon, saldo);
  
  // Datos existentes de este día
  const entradas = registrosSimple[g.id] || {};
  const datos = entradas[fechaTactilActual] || {};
  
  document.getElementById('tactilMortH').value = datos.mortH || 0;
  document.getElementById('tactilMortM').value = datos.mortM || 0;
  actualizarEstadoFotoMort();
  document.getElementById('tactilPeso').value = datos.peso || 0;
  document.getElementById('tactilTemp').value = datos.tempMax || 0;
  document.getElementById('tactilHumedad').value = datos.humedad || 0;
  document.getElementById('tactilAgua').value = datos.agua || 0;
  pesosMuestraTemp = datos.pesosMuestra ? [...datos.pesosMuestra] : [];
  document.getElementById('tactilPesoMuestra').value = '';
  // Huevos: con el detalle por tamaño; un día antiguo sin detalle muestra todo el comercial en G
  const det = datos.huevosDetalle || null;
  const esRepro = loteActual && loteActual.tipo === 'reproductora';
  const huevos = {
    tactilHuevoFertil: datos.huevoFertil, tactilHuevoExtra: datos.huevoExtra, tactilHuevoRoto: datos.huevoRoto,
    tactilHuevoG: det ? det.g : datos.huevoComercial, tactilHuevoM: det ? det.m : 0, tactilHuevoP: det ? det.p : 0
  };
  Object.keys(huevos).forEach(id => { const el = document.getElementById(id); if (el) el.value = huevos[id] || 0; });
  const pesos = {
    tactilPesoFertil: det ? det.peso_fertil : (esRepro ? datos.pesoHuevo : null),
    tactilPesoG: det ? det.peso_g : (esRepro ? null : datos.pesoHuevo), tactilPesoM: det ? det.peso_m : null, tactilPesoP: det ? det.peso_p : null
  };
  Object.keys(pesos).forEach(id => { const el = document.getElementById(id); if (el) el.value = pesos[id] || ''; });
  
  consumosTactilesTemp = datos.consumos ? datos.consumos.map(c => ({ ...c })) : [];
  renderizarConsumoTactil();
  medicinasTactilesTemp = datos.medicinas ? datos.medicinas.map(m => ({ ...m })) : [];
  renderizarMedicinasTactiles();

  // 🔒 Un día guardado se puede seguir completando HASTA QUE TERMINA ESE DÍA; después queda cerrado
  const existe = !!entradas[fechaTactilActual] && !entradas[fechaTactilActual].soloVentas;
  const esHoy = fechaTactilActual === hoyISO();
  // Un día pasado que quedó vacío: el galponero lo puede completar si es de los últimos 2 días
  const limiteOlvido = fechaMasDias(hoyISO(), -DIAS_OLVIDO_GALPONERO);
  const fueraDePlazo = rolActual === 'galponero' && !existe && !esHoy && fechaTactilActual < limiteOlvido;
  // Antes del día 1 (llegaron de noche y el lote empieza mañana) no se registra nada
  const antesDelLote = !!(loteActual && loteActual.fechaIngreso && fechaTactilActual < loteActual.fechaIngreso);
  const yaGuardado = (existe && !esHoy) || fueraDePlazo || antesDelLote;
  const avisoDia = document.getElementById('avisoDiaTactil');
  if (avisoDia){
    let msg = '';
    if (antesDelLote) msg = `🌙 Este lote empieza el <b>${esc(fechaCortaDia(loteActual.fechaIngreso))}</b> (día 1). Lo de esta noche (alimento, alguna baja) anótalo ese día.`;
    else if (fueraDePlazo) msg = `🔒 Este día quedó sin registro y ya pasó el plazo de ${DIAS_OLVIDO_GALPONERO} días para completarlo desde aquí. Pídele al supervisor o al administrador que lo registre.`;
    else if (!existe && !esHoy) msg = `⏰ Estás completando un día pasado. Quedará marcado como <b>registrado tarde</b>. Revisa bien los datos: después de guardarlo ya no podrás cambiarlo.`;
    else if (existe && !esHoy && entradas[fechaTactilActual].tardio) msg = '⏰ Este día se registró tarde.';
    avisoDia.innerHTML = msg;
    avisoDia.hidden = !msg;
    avisoDia.className = 'aviso-dia-tactil' + (fueraDePlazo ? ' cerrado' : '');
  }
  // "Ayer y alimento de hoy" y "Cómo va tu lote" solo cuando la fecha está disponible para registrar
  const paraHoy = document.getElementById('paraHoyTactil');
  if (paraHoy) paraHoy.style.display = yaGuardado ? 'none' : '';
  const zonaConsumo = document.getElementById('zonaIngresoConsumo');
  const zonaMedicacion = document.getElementById('zonaIngresoMedicacion');
  if (zonaConsumo) zonaConsumo.style.display = yaGuardado ? 'none' : 'block';
  if (zonaMedicacion) zonaMedicacion.style.display = yaGuardado ? 'none' : 'block';

  const inputs = ['tactilMortH', 'tactilMortM', 'tactilPeso', 'tactilTemp', 'tactilHumedad', 'tactilAgua', 'tactilPesoMuestra',
                  'tactilHuevoFertil', 'tactilHuevoG', 'tactilHuevoM', 'tactilHuevoP', 'tactilHuevoExtra', 'tactilHuevoRoto',
                  'tactilPesoFertil', 'tactilPesoG', 'tactilPesoM', 'tactilPesoP'];
  inputs.forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      el.disabled = yaGuardado;
      el.style.opacity = yaGuardado ? '0.6' : '1';
    }
  });

  ['tactilConsumoSelect', 'tactilConsumoCant', 'tactilConsumoUnidad', 'tactilMedSelect', 'tactilMedCant'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.disabled = yaGuardado;
  });

  // Ocultar los botones de eliminar de las listas cuando el día está bloqueado
  document.querySelectorAll('#listaConsumosTactil .btn-eliminar, #listaMedicinasTactil .btn-eliminar').forEach(btn => {
    btn.style.display = yaGuardado ? 'none' : 'flex';
  });
  document.querySelectorAll('.botonera-tactil button').forEach(btn => {
    btn.style.display = yaGuardado ? 'none' : 'flex';
  });
  document.querySelectorAll('.btn-add-med').forEach(btn => {
    btn.style.display = yaGuardado ? 'none' : 'block';
  });
  document.querySelectorAll('.btn-mas-tactil').forEach(btn => {
    btn.style.display = yaGuardado ? 'none' : '';
  });
  
  const btnGuardar = document.querySelector('.btn-guardar-tactil');
  if (btnGuardar) {
    btnGuardar.style.display = yaGuardado ? 'none' : 'block';
    btnGuardar.textContent = 'Guardar';
  }

  renderMuestraTactil(yaGuardado);
  actualizarTotalHuevos();
  actualizarTotalMortalidad();
  _snapTactil = snapshotTactil();
  _claveSnapTactil = g.id + '|' + fechaTactilActual;
  if (rolActual === 'galponero') iniciarAutoguardadoTactil();
  renderParaHoyGalponero();
  renderSemanaTactil();
  actualizarEstadoGuardadoTactil();
}

const FILAS_HUEVO = ['filaHuevoFertil', 'filaHuevoG', 'filaHuevoM', 'filaHuevoP', 'filaHuevoExtra', 'filaHuevoRoto'];

// Suma solo las filas que se ven para el tipo de lote
function actualizarTotalHuevos() {
  let total = 0;
  FILAS_HUEVO.forEach(id => {
    const fila = document.getElementById(id);
    if (!fila || fila.style.display === 'none') return;
    const input = fila.querySelector('.input-grande-tactil');
    if (input) total += parseInt(input.value) || 0;
  });
  const casilla = document.getElementById('tactilTotalHuevos');
  if (casilla) { if ('value' in casilla) casilla.value = total; else casilla.textContent = total; }
}

// Lee los huevos del formulario: totales para los indicadores y el detalle por tamaño
function leerHuevosTactil(tipo){
  const n = id => { const fila = document.getElementById(id.fila); return fila && fila.style.display !== 'none' ? (parseInt(document.getElementById(id.cant).value) || 0) : 0; };
  const pz = id => { const el = document.getElementById(id); const v = el ? parseFloat(el.value) : NaN; return isNaN(v) || v <= 0 ? null : v; };
  const r = { comercial: 0, fertil: 0, extra: 0, roto: 0, pesoPromedio: null, detalle: null, error: null };
  if (tipo !== 'ponedora' && tipo !== 'reproductora') return r;
  const c = {
    fertil: n({ fila: 'filaHuevoFertil', cant: 'tactilHuevoFertil' }), g: n({ fila: 'filaHuevoG', cant: 'tactilHuevoG' }),
    m: n({ fila: 'filaHuevoM', cant: 'tactilHuevoM' }), p: n({ fila: 'filaHuevoP', cant: 'tactilHuevoP' }),
    extra: n({ fila: 'filaHuevoExtra', cant: 'tactilHuevoExtra' }), roto: n({ fila: 'filaHuevoRoto', cant: 'tactilHuevoRoto' })
  };
  const pesos = { fertil: pz('tactilPesoFertil'), g: pz('tactilPesoG'), m: pz('tactilPesoM'), p: pz('tactilPesoP') };
  // Un peso solo cuenta si hay huevos de ese tamaño
  Object.keys(pesos).forEach(k => { if (!c[k]) pesos[k] = null; });
  if (Object.values(pesos).some(v => v != null && (v < 20 || v > 120))) {
    r.error = 'El peso del huevo va en gramos (normalmente entre 40 y 75 g).';
    return r;
  }
  r.fertil = c.fertil; r.extra = c.extra; r.roto = c.roto;
  r.comercial = c.g + c.m + c.p;
  r.negativo = Object.values(c).some(v => v < 0);
  // Peso promedio general (ponderado por la cantidad de cada tamaño)
  let suma = 0, cuenta = 0;
  Object.keys(pesos).forEach(k => { if (pesos[k] != null){ suma += pesos[k] * c[k]; cuenta += c[k]; } });
  r.pesoPromedio = cuenta ? Math.round(suma / cuenta * 10) / 10 : null;
  const d = {};
  if (c.g) d.g = c.g; if (c.m) d.m = c.m; if (c.p) d.p = c.p;
  if (pesos.g != null) d.peso_g = pesos.g; if (pesos.m != null) d.peso_m = pesos.m; if (pesos.p != null) d.peso_p = pesos.p;
  if (pesos.fertil != null) d.peso_fertil = pesos.fertil;
  r.detalle = Object.keys(d).length ? d : null;
  return r;
}

// ============================================================
//  PESAJE POR MUESTRA (TÁCTIL)
// ============================================================
function agregarPesoMuestra() {
  const input = document.getElementById('tactilPesoMuestra');
  const peso = parseFloat(input.value);
  if (!peso || peso <= 0) { mostrarToast('Escribe el peso del ave en gramos.', 'advertencia'); return; }
  if (peso > 10000) { mostrarToast('El peso parece incorrecto (se ingresa en gramos).', 'advertencia'); return; }
  pesosMuestraTemp.push(peso);
  input.value = '';
  input.focus();
  renderMuestraTactil(false);
}

function quitarUltimoPesoMuestra() {
  pesosMuestraTemp.pop();
  renderMuestraTactil(false);
}

function renderMuestraTactil(bloqueado) {
  const cont = document.getElementById('resumenMuestraTactil');
  const inputPeso = document.getElementById('tactilPeso');
  if (!cont) return;
  const est = calcularMuestra(pesosMuestraTemp);
  if (!est) {
    cont.innerHTML = '<div class="empty-med" style="text-align:center; color:#999; font-size:13px;">Sin pesos en la muestra. Puedes pesar varias aves o escribir solo el promedio.</div>';
    if (inputPeso && !bloqueado) inputPeso.disabled = false;
    return;
  }
  // Con muestra, el promedio se calcula solo
  if (inputPeso) { inputPeso.value = est.promedio; inputPeso.disabled = true; }
  const alertaU = est.n >= 10 && est.uniformidad < 75 ? ' style="color:var(--rojo);"' : '';
  cont.innerHTML = `
    <div class="item-lista-tactil">
      <div class="nombre">${est.n} ave(s) pesada(s) · Prom. ${est.promedio} g</div>
      <div style="display:flex; align-items:center;">
        <div class="cantidad"${alertaU}>U ${est.uniformidad}%</div>
        ${bloqueado ? '' : '<button type="button" class="btn-eliminar" onclick="quitarUltimoPesoMuestra()" title="Quitar el último peso">↶</button>'}
      </div>
    </div>
    <div class="sub" style="font-size:11px; color:var(--texto-secundario); padding:0 4px;">
      ${est.cv != null ? 'CV ' + est.cv + '% · ' : ''}Últimos: ${pesosMuestraTemp.slice(-8).join(' · ')}${est.n < 30 ? ' · Recomendado: pesar al menos 30 aves' : ''}
    </div>`;
}

// ============================================================
//  MEDICACIÓN TÁCTIL
// ============================================================
// Unidad de la dosis del medicamento elegido (ml, g, dosis…), al final de la línea
function actualizarUnidadMedicina(){
  const sel = document.getElementById('tactilMedSelect'), u = document.getElementById('tactilMedUnidad');
  if (!sel || !u) return;
  const p = productosDisponibles.find(x => String(x.id) === sel.value);
  u.textContent = p && p.unidad_medida ? p.unidad_medida : '—';
}

function agregarMedicinaTactil() {
  const select = document.getElementById('tactilMedSelect');
  const cantInput = document.getElementById('tactilMedCant');
  const producto = productosDisponibles.find(p => String(p.id) === select.value);
  const cant = parseFloat(cantInput.value) || 0;

  if (!producto) { mostrarToast('Selecciona un medicamento.', 'advertencia'); return; }
  if (cant <= 0) { mostrarToast('La dosis debe ser mayor a 0.', 'advertencia'); return; }

  const existente = medicinasTactilesTemp.find(m => String(m.producto_id) === String(producto.id));
  if (existente) existente.cantidad += cant;
  else medicinasTactilesTemp.push({ producto_id: producto.id, nombre: producto.nombre, cantidad: cant });

  select.value = '';
  cantInput.value = 0;
  actualizarUnidadMedicina();
  renderizarMedicinasTactiles();
}

function eliminarMedicinaTactil(index) {
  medicinasTactilesTemp.splice(index, 1);
  renderizarMedicinasTactiles();
}

function renderizarMedicinasTactiles() {
  const contenedor = document.getElementById('listaMedicinasTactil');
  const encabezado = document.getElementById('encabezadoListaMedicacion');
  if (!contenedor) return;
  
  if (encabezado) encabezado.style.display = 'none';
  contenedor.innerHTML = medicinasTactilesTemp.map((m, index) => htmlLineaConfirmada(
    m.nombre, fmtNum(m.cantidad, 2), (productoPorId(m.producto_id) || {}).unidad_medida || '', `eliminarMedicinaTactil(${index})`)).join('');
}

// ============================================================
//  CONSUMO TÁCTIL
// ============================================================
function inicializarConsumosTactiles() {
  const select = document.getElementById('tactilConsumoSelect');
  if (!select) return;
  // Solo los alimentos del tipo de crianza del lote
  const tipo = loteActual ? (loteActual.tipoCrianza || loteActual.tipo) : null;
  const alimentos = productosDisponibles.filter(p => p.categoria === 'alimento' && (!tipo || productoAplicaA(p, tipo)));
  select.innerHTML = '<option value="">Seleccione un alimento...</option>' + 
    alimentos.map(p => `<option value="${esc(p.id)}">${esc(p.nombre)}</option>`).join('');
  actualizarUnidadesConsumo();
}

// Unidades para registrar el consumo: sacos del tamaño habitual del producto, el otro tamaño común, o kg
function actualizarUnidadesConsumo() {
  const select = document.getElementById('tactilConsumoSelect');
  const selUnidad = document.getElementById('tactilConsumoUnidad');
  const info = document.getElementById('tactilStockInfo');
  if (!select || !selUnidad) return;
  const producto = productosDisponibles.find(p => String(p.id) === select.value);
  const habitual = producto && producto.kg_por_saco ? num(producto.kg_por_saco) : 40;
  const tamanos = [...new Set([habitual, 40, 45])].sort((a, b) => a - b);
  // Textos cortos: la casilla de unidad va al final de la línea y es angosta
  selUnidad.innerHTML = tamanos.map(t => `<option value="s:${t}" ${t === habitual ? 'selected' : ''}>Saco ${fmtNum(t)} kg</option>`).join('')
    + '<option value="kg">kg</option>';

  // Cuánto hay en la bodega de la que sale el alimento de este galpón
  if (!info) return;
  info.textContent = '';
  if (!producto || !loteActual || !inventarioDisponible) return;
  const bodega = bodegaParaGalpon(loteActual.galponId);
  if (!bodega) return;
  const ex = existenciaDe(bodega.id, producto.id);
  const kg = ex ? num(ex.cantidad_kg) : 0;
  info.innerHTML = kg > 0
    ? `En ${esc(bodega.nombre)}: <b>${fmtNum(kg / habitual)} sacos</b> (${fmtNum(kg)} kg)`
    : `<span style="color:var(--amarillo);">⚠ ${esc(bodega.nombre)} no registra stock de este alimento. Avisa al supervisor.</span>`;
}

function agregarConsumoTactil() {
  const select = document.getElementById('tactilConsumoSelect');
  const cantInput = document.getElementById('tactilConsumoCant');
  const unidad = document.getElementById('tactilConsumoUnidad')?.value || 'kg';
  const producto = productosDisponibles.find(p => String(p.id) === select.value);
  const cantidad = parseFloat(cantInput.value) || 0;
  
  if (!producto || cantidad <= 0) {
    mostrarToast('Seleccione un alimento y una cantidad válida.', 'advertencia');
    return;
  }

  // Conversión a kg (el inventario y los indicadores trabajan en kg)
  let kg = cantidad, sacos = null, kgPorSaco = null;
  if (unidad.startsWith('s:')) {
    kgPorSaco = parseFloat(unidad.slice(2));
    sacos = cantidad;
    kg = Math.round(cantidad * kgPorSaco * 100) / 100;
  }
  
  const existente = consumosTactilesTemp.find(c => String(c.producto_id) === String(producto.id));
  if (existente) {
    existente.cantidad = Math.round((existente.cantidad + kg) * 100) / 100;
    if (sacos != null || existente.sacos != null) existente.sacos = (existente.sacos || 0) + (sacos || 0);
    if (existente.kg_por_saco !== kgPorSaco) existente.kg_por_saco = null;   // tamaños mezclados
  } else {
    consumosTactilesTemp.push({ producto_id: producto.id, nombre: producto.nombre, cantidad: kg, sacos, kg_por_saco: kgPorSaco });
  }
  
  select.value = '';
  cantInput.value = '0';
  actualizarUnidadesConsumo();
  renderizarConsumoTactil();
}

function eliminarConsumoTactil(index) {
  consumosTactilesTemp.splice(index, 1);
  renderizarConsumoTactil();
}

function renderizarConsumoTactil() {
  const contenedor = document.getElementById('listaConsumosTactil');
  const encabezado = document.getElementById('encabezadoListaConsumo');
  if (!contenedor) return;
  
  if (encabezado) encabezado.style.display = 'none';
  contenedor.innerHTML = consumosTactilesTemp.map((c, index) => {
    const enSacos = c.sacos != null && c.kg_por_saco;   // sacos de tamaños mezclados se muestran en kg
    return htmlLineaConfirmada(c.nombre,
      enSacos ? fmtNum(c.sacos, 2) : fmtNum(c.cantidad, 2),
      enSacos ? `Saco ${fmtNum(c.kg_por_saco)} kg` : 'kg',
      `eliminarConsumoTactil(${index})`);
  }).join('');
}

// Una línea ya confirmada: se ve como la línea de ingreso, ya llena, con ✕ para quitarla
function htmlLineaConfirmada(nombre, cantidad, unidad, alQuitar){
  return `<div class="linea-confirmada">
    <div class="lc-prod">${esc(nombre)}</div>
    <div class="lc-cant">${esc(cantidad)}</div>
    <div class="lc-unid">${esc(unidad)}</div>
    <button type="button" class="lc-quitar btn-eliminar" onclick="${alQuitar}" title="Quitar esta línea" aria-label="Quitar esta línea">✕</button>
  </div>`;
}

// ¿Qué hay escrito en la línea de ingreso que todavía no se confirmó con ✓?
//   'vacia'      → nada que hacer
//   'completa'   → producto y cantidad: Guardar la incluye sola
//   'incompleta' → falta el producto o la cantidad: se avisa en vez de perderla
function estadoLineaPendiente(tipo){
  const ids = tipo === 'consumo' ? ['zonaIngresoConsumo', 'tactilConsumoSelect', 'tactilConsumoCant'] : ['zonaIngresoMedicacion', 'tactilMedSelect', 'tactilMedCant'];
  const zona = document.getElementById(ids[0]), sel = document.getElementById(ids[1]), cant = document.getElementById(ids[2]);
  if (!zona || !sel || !cant || zona.style.display === 'none') return { estado: 'vacia' };
  const hayProd = !!sel.value, n = parseFloat(cant.value) || 0;
  if (!hayProd && n <= 0) return { estado: 'vacia' };
  if (hayProd && n > 0) return { estado: 'completa' };
  const que = tipo === 'consumo' ? 'balanceado' : 'medicamento';
  const nombre = hayProd ? (sel.options[sel.selectedIndex] || {}).text : '';
  return { estado: 'incompleta', mensaje: hayProd
    ? `Falta la ${tipo === 'consumo' ? 'cantidad' : 'dosis'} de ${nombre}. Escríbela, o deja el ${que} en blanco.`
    : `Escribiste una ${tipo === 'consumo' ? 'cantidad' : 'dosis'} pero no elegiste el ${que}.` };
}

// Pasa a la lista las líneas llenas que no se confirmaron con ✓.
// Devuelve false (y lleva a la pestaña) si alguna está a medias y hay que avisar.
function recogerLineasPendientes(avisar){
  for (const tipo of ['consumo', 'medicacion']){
    const e = estadoLineaPendiente(tipo);
    if (e.estado === 'completa'){
      if (tipo === 'consumo') agregarConsumoTactil(); else agregarMedicinaTactil();
    } else if (e.estado === 'incompleta' && avisar){
      if (typeof cambiarTareaTactil === 'function') cambiarTareaTactil(tipo);
      mostrarToast(e.mensaje, 'advertencia', 5000);
      return false;
    }
  }
  return true;
}

// ============================================================
//  GUARDAR (GALPONERO)
// ============================================================
// Registro local para que el día se vea como guardado en la pantalla
function registroLocalDesdeFormulario(datos){
  const r = datos.registro;
  const muestra = calcularMuestra(r.pesos_muestra);
  return {
    mort: (r.mortalidad_h || 0) + (r.mortalidad_m || 0),
    mortH: r.mortalidad_h || 0, mortM: r.mortalidad_m || 0,
    salida: 0, ing: 0,
    cons: datos.consumos.reduce((s, c) => s + c.cantidad, 0),
    peso: r.peso_promedio_g, tempMax: r.temp_max_c, humedad: r.humedad_pct,
    postura: (r.huevo_comercial || 0) + (r.huevo_fertil || 0) + (r.huevo_extra || 0) + (r.huevo_roto || 0),
    huevoComercial: r.huevo_comercial || 0, huevoFertil: r.huevo_fertil || 0,
    huevoExtra: r.huevo_extra || 0, huevoRoto: r.huevo_roto || 0,
    pesoHuevo: r.peso_huevo_g || null,
    huevosDetalle: r.huevos_detalle || null,
    agua: r.agua_litros,
    pesosMuestra: r.pesos_muestra || [],
    uniformidad: muestra ? muestra.uniformidad : null,
    cv: muestra ? muestra.cv : null,
    consumos: datos.consumos.map(c => ({ ...c })),
    medicinas: datos.medicinas.map(m => ({ ...m })),
    pendiente: !!datos.pendiente
  };
}

async function guardarTactil(opciones) {
  const auto = !!(opciones && opciones.auto);
  const g = loteActual;
  if (!g || _guardandoTactil) return false;
  const fecha = fechaTactilActual;            // se fija aquí: si cambia la fecha mientras guarda, no se confunde
  const esHoy = fecha === hoyISO();
  const avisoError = (t, tipo) => { if (!auto) mostrarToast(t, tipo || 'advertencia'); };
  // Si dejó una línea de consumo o medicación llena sin tocar ✓, igual se guarda
  if (!(opciones && opciones.periodico) && !recogerLineasPendientes(!auto)) return false;

  if (g.fechaIngreso && fecha < g.fechaIngreso) { avisoError(`El lote empieza el ${fechaCortaDia(g.fechaIngreso)}: anota lo de hoy en ese día.`); return false; }
  const sexoLote = sexoDeLote(g);
  const mortH = sexoLote !== 'machos' ? (parseInt(document.getElementById('tactilMortH')?.value) || 0) : 0;
  const mortM = sexoLote !== 'hembras' ? (parseInt(document.getElementById('tactilMortM')?.value) || 0) : 0;
  const peso = parseFloat(document.getElementById('tactilPeso')?.value) || null;
  const temp = parseFloat(document.getElementById('tactilTemp')?.value) || null;
  const humedad = parseFloat(document.getElementById('tactilHumedad')?.value) || null;
  const agua = parseFloat(document.getElementById('tactilAgua')?.value) || null;
  const muestra = calcularMuestra(pesosMuestraTemp);

  const hv = leerHuevosTactil(g.tipo);
  if (hv.error) { avisoError(hv.error); return false; }
  const huevoComercial = hv.comercial, huevoFertil = hv.fertil, huevoExtra = hv.extra, huevoRoto = hv.roto, pesoHuevo = hv.pesoPromedio;

  if (hv.negativo || [mortH, mortM, huevoComercial, huevoFertil, huevoExtra, huevoRoto].some(n => n < 0) || (peso != null && peso < 0) || (agua != null && agua < 0)) {
    avisoError('Los valores no pueden ser negativos.');
    return false;
  }

  // Validación de saldo (la base de datos también lo valida)
  const entradas = registrosSimple[g.id] || (registrosSimple[g.id] = {});
  const existia = !!entradas[fecha] && !entradas[fecha].soloVentas;
  let saldoActual = g.numInicial;
  Object.keys(entradas).filter(k => k !== fecha).forEach(k => {
    saldoActual -= (entradas[k].mortH || 0) + (entradas[k].mortM || 0) + (entradas[k].salida || 0);
  });
  if ((mortH + mortM) > saldoActual) {
    avisoError(`Error: El saldo es de ${saldoActual} aves.`, 'error');
    return false;
  }
  // En lotes mixtos se valida cada sexo por separado
  if (sexoLote === 'mixto') {
    let saldoH = g.numInicialH, saldoM = g.numInicialM;
    Object.keys(entradas).filter(k => k !== fecha).forEach(k => {
      saldoH -= entradas[k].mortH || 0; saldoM -= entradas[k].mortM || 0;
    });
    if (mortH > saldoH || mortM > saldoM) {
      avisoError(`Error: quedan ${saldoH} hembras y ${saldoM} machos.`, 'error');
      return false;
    }
  }

  // Hoy se puede guardar las veces que haga falta; un día pasado queda cerrado al guardarlo
  if (!auto && !esHoy && !confirm('¿Guardar el registro de este día? Como es un día pasado, quedará marcado como registrado tarde y ya no podrás modificarlo.')) return false;
  // Si ese día ya tenía ventas de aves, se conservan como salida
  const salidaPrevia = (entradas[fecha] && entradas[fecha].salida) || 0;

  const datos = {
    email: usuarioActualEmail,
    registro: {
      lote_id: g.id,
      fecha: fecha,
      mortalidad_h: mortH,
      mortalidad_m: mortM,
      peso_promedio_g: muestra ? muestra.promedio : peso,
      temp_max_c: temp,
      humedad_pct: humedad,
      agua_litros: agua,
      pesos_muestra: muestra ? [...pesosMuestraTemp] : null,
      huevo_comercial: huevoComercial,
      huevo_fertil: huevoFertil,
      huevo_extra: huevoExtra,
      huevo_roto: huevoRoto,
      ...(pesoHuevo ? { peso_huevo_g: pesoHuevo } : {}),
      ...(hv.detalle ? { huevos_detalle: hv.detalle } : {})
    },
    consumos: consumosTactilesTemp.map(c => ({ producto_id: c.producto_id, nombre: c.nombre, cantidad: c.cantidad, sacos: c.sacos ?? null, kg_por_saco: c.kg_por_saco ?? null })),
    medicinas: medicinasTactilesTemp.map(m => ({ producto_id: m.producto_id, nombre: m.nombre, cantidad: m.cantidad }))
  };

  _guardandoTactil = true;
  const snapEnviado = (loteActual === g && fechaTactilActual === fecha) ? snapshotTactil() : null;
  const btnGuardar = document.querySelector('.btn-guardar-tactil');
  if (btnGuardar && !auto) { btnGuardar.disabled = true; btnGuardar.textContent = 'Guardando...'; }
  let ok = false;

  try {
    await guardarDiaEnNube(datos.registro, datos.consumos, datos.medicinas);
    entradas[fecha] = { ...registroLocalDesdeFormulario(datos), salida: salidaPrevia,
      tardio: !!(entradas[fecha] && entradas[fecha].tardio) || (!(entradas[fecha] && !entradas[fecha].soloVentas) && fecha < hoyISO()), creadoEn: (entradas[fecha] && entradas[fecha].creadoEn) || new Date().toISOString(), creadoPor: usuarioActualEmail };
    _ultimoGuardadoTactil[g.id + '|' + fecha] = { hora: new Date(), auto };
    ok = true;
    try { await cargarExistencias(); } catch (e) { console.warn(e); }
    guardarCacheLocal();
    if (!auto) mostrarToast(esHoy ? 'Guardado. Puedes seguir completándolo hasta la medianoche.' : '¡Guardado en la nube!', 'exito');
    // Al supervisor se le avisa una sola vez por día (no en cada corrección)
    if (!existia) avisarRegistro(g.id, datos.registro.fecha);
  } catch (err) {
    if (esErrorDeRed(err)) {
      // Sin internet: queda en el celular y se sube solo al volver la conexión
      const cola = JSON.parse(localStorage.getItem(COLA_PENDIENTES) || '[]')
        .filter(item => !(item.registro && item.registro.lote_id === g.id && item.registro.fecha === fecha));
      cola.push(datos);
      localStorage.setItem(COLA_PENDIENTES, JSON.stringify(cola));
      entradas[fecha] = { ...registroLocalDesdeFormulario({ ...datos, pendiente: true }), salida: salidaPrevia };
      _ultimoGuardadoTactil[g.id + '|' + fecha] = { hora: new Date(), auto, pendiente: true };
      ok = true;
      guardarCacheLocal();
      if (!auto) mostrarToast('Sin internet. Guardado en el celular; se subirá solo al volver la conexión.', 'advertencia', 6000);
    } else {
      console.error(err);
      if (!auto) mostrarToast('No se pudo guardar: ' + mensajeError(err), 'error', 6000);
      // Si alguien ya lo había guardado, traemos lo que hay en la nube
      if (String(err.message || '').includes('YA_GUARDADO')) await cargarRegistrosDelLote(g.id);
    }
  } finally {
    _guardandoTactil = false;
    if (btnGuardar) btnGuardar.disabled = false;
    if (loteActual === g && fechaTactilActual === fecha){
      // Si siguió escribiendo mientras se guardaba, no se pisa lo nuevo: solo se refresca el estado
      if (ok && snapEnviado && snapshotTactil() !== snapEnviado){ _snapTactil = snapEnviado; actualizarEstadoGuardadoTactil(); renderSemanaTactil(); }
      else actualizarFechaTactil();
    }
  }
  return ok;
}

function salirModoGalponero() {
  autoguardarTactil();
  document.body.classList.remove('modo-galponero');
  document.getElementById('vistaGalponeroTactil').style.display = 'none';
  document.getElementById('semanasContainer').style.display = 'block';
  volverAGalpones();
}

// ============================================================
//  NOTIFICACIONES AL CELULAR
// ============================================================
// Clave pública VAPID (la privada vive solo en Vercel)
const VAPID_PUBLIC_KEY = 'BM1KXRiKbw-51OeVRKi9imt9YuGLQgP-zc2tGR5YmqvO8CxpvNmAskHzU-rhXK6Q4ikW516JXd9hpAQghSbidks';

// ---------- Qué avisos se envían (administrador) y preferencias de cada usuario ----------
const TIPOS_AVISO = {
  resumen_galponero: { nombre: 'Tareas del día', para: 'Galponero', roles: ['galponero'], porDefecto: 'obligatorio',
    desc: 'Cada mañana: vacunas, pesaje y días sin registrar de sus galpones.' },
  resumen_staff: { nombre: 'Resumen del día', para: 'Administrador y supervisor', roles: ['admin', 'supervisor'], porDefecto: 'opcional',
    desc: 'Cada mañana: mortalidad alta, vacunas atrasadas, galpones sin registro y alimento por acabarse.' },
  alerta_mortalidad: { nombre: 'Alerta de mortalidad alta', para: 'Administrador y supervisor', roles: ['admin', 'supervisor'], porDefecto: 'opcional',
    desc: 'Al instante, cuando se registra un día con mortalidad anormal.' },
  todo_en_orden: { nombre: '"Todo en orden"', para: 'Administrador y supervisor', roles: ['admin', 'supervisor'], porDefecto: 'apagado',
    desc: 'Cada mañana, cuando no hay novedades.' }
};
let configAvisos = {};        // tipo -> estado
let preferenciasAvisos = {};  // tipo -> true/false (del usuario actual)
let _avisosActivos = false;   // ¿este celular tiene los avisos activos?

function estadoAviso(tipo){ return configAvisos[tipo] || (TIPOS_AVISO[tipo] && TIPOS_AVISO[tipo].porDefecto) || 'opcional'; }

async function cargarConfigAvisos(){
  try {
    const [c, p] = await Promise.all([
      supabaseClient.from('config_avisos').select('*'),
      supabaseClient.from('preferencias_avisos').select('*')
    ]);
    configAvisos = {};
    (c.data || []).forEach(f => { configAvisos[f.tipo] = f.estado; });
    preferenciasAvisos = {};
    (p.data || []).filter(f => String(f.usuario_email).toLowerCase() === usuarioActualEmail).forEach(f => { preferenciasAvisos[f.tipo] = f.activo; });
  } catch (e) { console.warn('No se pudo cargar la configuración de avisos', e); }
  if (rolActual === 'admin') renderConfigAvisos();
}

function renderConfigAvisos(){
  const cont = document.getElementById('listaConfigAvisos');
  if (!cont) return;
  const etiquetas = { apagado: 'Apagado', opcional: 'Opcional', obligatorio: 'Obligatorio' };
  cont.innerHTML = `<div class="tabla-scroll"><table>
    <tr><th>Aviso</th><th>Para</th><th>Envío</th></tr>
    ${Object.entries(TIPOS_AVISO).map(([tipo, t]) => `<tr>
      <td><b>${esc(t.nombre)}</b><div class="sub" style="margin:0;">${esc(t.desc)}</div></td>
      <td>${esc(t.para)}</td>
      <td><select onchange="guardarConfigAviso('${tipo}', this.value)" style="width:auto;">
        ${Object.entries(etiquetas).map(([v, txt]) => `<option value="${v}" ${estadoAviso(tipo) === v ? 'selected' : ''}>${txt}</option>`).join('')}
      </select></td>
    </tr>`).join('')}
  </table></div>`;
}

async function guardarConfigAviso(tipo, estado){
  if (rolActual !== 'admin') return;
  let { error } = empresaActualId != null
    ? await supabaseClient.from('config_avisos').upsert([{ empresa_id: empresaActualId, tipo, estado }], { onConflict: 'empresa_id,tipo' })
    : { error: { message: 'sin empresa' } };
  if (error) ({ error } = await supabaseClient.from('config_avisos').upsert([{ tipo, estado }], { onConflict: 'tipo' }));   // base sin multiempresa
  if (error){
    mostrarToast(funcionNoExiste(error) ? 'Primero ejecuta en Supabase el archivo sql/12_notificaciones.sql.' : 'No se pudo guardar: ' + mensajeError(error), 'error');
    renderConfigAvisos();
    return;
  }
  configAvisos[tipo] = estado;
  mostrarToast(`"${TIPOS_AVISO[tipo].nombre}": ${estado}.`, 'exito');
}

// Panel personal: qué avisos quiero recibir en este celular
function abrirPanelAvisos(){
  const tipos = Object.entries(TIPOS_AVISO).filter(([tipo, t]) => t.roles.includes(rolActual) && estadoAviso(tipo) !== 'apagado');
  const hayObligatorio = tipos.some(([tipo]) => estadoAviso(tipo) === 'obligatorio');
  document.getElementById('modalTitulo').textContent = '🔔 Mis avisos';
  document.getElementById('modalBody').innerHTML = `
    <div class="sub" style="margin-bottom:10px;">Elige qué avisos quieres recibir en este celular.</div>
    ${tipos.length ? tipos.map(([tipo, t]) => {
      const obligatorio = estadoAviso(tipo) === 'obligatorio';
      const activo = obligatorio || preferenciasAvisos[tipo] !== false;
      return `<label class="fila-manejo" style="cursor:${obligatorio ? 'default' : 'pointer'};">
        <input type="checkbox" class="pref-aviso" value="${tipo}" ${activo ? 'checked' : ''} ${obligatorio ? 'disabled' : ''} style="width:auto; min-height:auto;">
        <div><b>${esc(t.nombre)}</b>${obligatorio ? ' <span class="badge-peso-referencia">Obligatorio</span>' : ''}<div class="sub" style="margin:0;">${esc(t.desc)}</div></div>
      </label>`;
    }).join('') : '<div class="sub">El administrador no tiene avisos activos para tu rol.</div>'}
    ${hayObligatorio ? '<div class="rol-nota">Los avisos marcados como obligatorios los definió el administrador porque son parte de tu trabajo diario.</div>' : ''}
    <div class="modal-actions">
      <button class="btn-secundario" onclick="desactivarAvisosDesdePanel(${hayObligatorio})">Desactivar en este celular</button>
      <button class="btn-secundario" onclick="probarAvisoDesdePanel()">Enviar aviso de prueba</button>
      <button onclick="guardarPreferenciasAvisos()">Guardar</button>
    </div>`;
  document.getElementById('modalEdicion').classList.add('active');
}

async function guardarPreferenciasAvisos(){
  const filas = [...document.querySelectorAll('.pref-aviso')].filter(i => !i.disabled)
    .map(i => ({ usuario_email: usuarioActualEmail, tipo: i.value, activo: i.checked }));
  if (filas.length){
    const { error } = await supabaseClient.from('preferencias_avisos').upsert(filas, { onConflict: 'usuario_email,tipo' });
    if (error){ mostrarToast('No se pudieron guardar tus preferencias: ' + mensajeError(error), 'error'); return; }
    filas.forEach(f => { preferenciasAvisos[f.tipo] = f.activo; });
  }
  cerrarModal();
  mostrarToast('Preferencias de avisos guardadas.', 'exito');
}

async function desactivarAvisosDesdePanel(hayObligatorio){
  const texto = hayObligatorio
    ? 'Si desactivas los avisos, igual deberás revisar tus tareas en la campana 🔔 de la app; el supervisor seguirá viendo los días sin registrar. ¿Desactivar en este celular?'
    : '¿Desactivar los avisos en este celular?';
  if (!confirm(texto)) return;
  await desactivarAvisosEnEsteEquipo();
  cerrarModal();
  mostrarToast('Avisos desactivados en este celular.', 'info');
  actualizarBotonAvisos();
}

function pushDisponible(){
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}
function esIphoneSinInstalar(){
  const ios = /iPhone|iPad|iPod/i.test(navigator.userAgent || '');
  const instalada = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  return ios && !instalada;
}
function claveAUint8(base64){
  const relleno = '='.repeat((4 - base64.length % 4) % 4);
  const b64 = (base64 + relleno).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64);
  return Uint8Array.from([...bin].map(c => c.charCodeAt(0)));
}
async function suscripcionActual(){
  if (!pushDisponible()) return null;
  try {
    const reg = await navigator.serviceWorker.ready;
    return await reg.pushManager.getSubscription();
  } catch (e) { return null; }
}
async function tokenSesion(){
  try {
    const { data } = await supabaseClient.auth.getSession();
    return data && data.session ? data.session.access_token : null;
  } catch (e) { return null; }
}
// Guarda (o vuelve a enlazar) la suscripción de este celular con el usuario actual
async function guardarSuscripcion(sub){
  const j = sub.toJSON();
  const { error } = await supabaseClient.from('push_suscripciones').upsert([{
    usuario_email: usuarioActualEmail, endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth,
    dispositivo: String(navigator.userAgent || '').slice(0, 150)
  }], { onConflict: 'endpoint' });
  if (error) throw error;
}

async function actualizarBotonAvisos(){
  const btn = document.getElementById('btnAvisos');
  if (!btn) return;
  if (!usuarioActualEmail || (!pushDisponible() && !esIphoneSinInstalar())){ btn.style.display = 'none'; return; }
  btn.style.display = 'inline-flex';
  if (esIphoneSinInstalar()){ btn.textContent = '🔔 Activar avisos'; _avisosActivos = false; if (rolActual === 'galponero') renderParaHoyGalponero(); return; }
  const sub = await suscripcionActual();
  _avisosActivos = Notification.permission === 'granted' && !!sub;
  if (Notification.permission === 'denied') btn.textContent = '🔕 Avisos bloqueados';
  else if (_avisosActivos) btn.textContent = '🔔 Avisos activos';
  else btn.textContent = '🔔 Activar avisos';
  actualizarBotonPerfil();
  if (rolActual === 'galponero') renderParaHoyGalponero();
}

async function activarAvisos(){
  if (esIphoneSinInstalar()){
    mostrarToast('En iPhone, primero instala Angy: botón Compartir → "Agregar a inicio". Luego ábrela desde el ícono y activa los avisos.', 'advertencia', 9000);
    return;
  }
  if (!pushDisponible()){ mostrarToast('Este navegador no permite notificaciones.', 'advertencia'); return; }
  if (Notification.permission === 'denied'){
    mostrarToast('Los avisos están bloqueados para Angy. Actívalos en la configuración del navegador (permisos del sitio → Notificaciones).', 'advertencia', 9000);
    return;
  }
  const existente = await suscripcionActual();
  if (existente && Notification.permission === 'granted'){
    abrirPanelAvisos();   // elegir qué avisos recibir o desactivarlos
    return;
  }
  try {
    const permiso = await Notification.requestPermission();
    if (permiso !== 'granted'){ mostrarToast('No se activaron los avisos (permiso no concedido).', 'advertencia'); actualizarBotonAvisos(); return; }
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: claveAUint8(VAPID_PUBLIC_KEY) });
    await guardarSuscripcion(sub);
    // Notificación de prueba
    const r = await enviarAvisoPrueba();
    if (r.status === 503) mostrarToast('Avisos activados en este celular. Falta configurar el envío en Vercel (ver INSTRUCCIONES).', 'advertencia', 8000);
    else if (!r.ok) mostrarToast('Avisos activados, pero la notificación de prueba falló: ' + r.motivo, 'advertencia', 12000);
    else mostrarToast('¡Avisos activados! Te llegó una notificación de prueba.', 'exito');
  } catch (e) {
    console.error(e);
    mostrarToast('No se pudieron activar los avisos: ' + mensajeError(e), 'error', 7000);
  }
  actualizarBotonAvisos();
}

// Pide al servidor una notificación de prueba; devuelve { ok, status, motivo }
async function enviarAvisoPrueba(){
  try {
    const token = await tokenSesion();
    const r = await fetch('/api/probar-aviso', { method: 'POST', headers: { Authorization: 'Bearer ' + token } });
    let cuerpo = {};
    try { cuerpo = await r.json(); } catch (e) {}
    return { ok: r.ok, status: r.status, motivo: cuerpo.error || ('error ' + r.status) };
  } catch (e) {
    return { ok: false, status: 0, motivo: 'sin conexión con el servidor' };
  }
}

async function probarAvisoDesdePanel(){
  const sub = await suscripcionActual();
  if (sub) { try { await guardarSuscripcion(sub); } catch (e) {} }
  const r = await enviarAvisoPrueba();
  if (r.ok) mostrarToast('Aviso de prueba enviado. Debe llegarte en unos segundos.', 'exito');
  else mostrarToast('No se pudo enviar el aviso de prueba: ' + r.motivo, 'error', 12000);
}

// Quita la suscripción de este equipo (al desactivar o al cerrar sesión)
async function desactivarAvisosEnEsteEquipo(){
  const sub = await suscripcionActual();
  if (!sub) return;
  try { await supabaseClient.from('push_suscripciones').delete().eq('endpoint', sub.endpoint); } catch (e) { console.warn(e); }
  try { await sub.unsubscribe(); } catch (e) { console.warn(e); }
}

// Si los avisos ya estaban activos en este celular, se enlazan con el usuario que entra
async function enlazarAvisosAlEntrar(){
  await cargarConfigAvisos();
  try {
    const sub = await suscripcionActual();
    if (sub && Notification.permission === 'granted') await guardarSuscripcion(sub);
  } catch (e) { console.warn('No se pudo enlazar la suscripción', e); }
  actualizarBotonAvisos();
}

// Tras guardar un día: el servidor decide si hay que avisar (mortalidad alta)
async function avisarRegistro(loteId, fecha){
  try {
    const token = await tokenSesion();
    if (!token) return;
    await fetch('/api/avisar-registro', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ lote_id: loteId, fecha })
    });
  } catch (e) { /* sin internet o sin configurar: no es crítico */ }
}

// ============================================================
//  SINCRONIZACIÓN AUTOMÁTICA (MODO OFFLINE)
// ============================================================
let _sincronizando = false;

// Convierte registros de la cola guardados por la versión anterior de la app
function normalizarItemCola(item){
  if (item.registro) return item;
  const { consumos, medicinas, ...registro } = item;
  return {
    email: usuarioActualEmail,
    registro,
    consumos: (consumos || []).map(c => {
      const prod = c.producto_id != null ? null : productosDisponibles.find(p => p.nombre === c.nombre);
      return { producto_id: c.producto_id != null ? c.producto_id : (prod ? prod.id : null), cantidad: c.cantidad };
    }).filter(c => c.producto_id != null),
    medicinas: (medicinas || []).map(m => ({ producto_id: m.producto_id ?? null, nombre: m.nombre, cantidad: m.cantidad }))
  };
}

async function sincronizarPendientes() {
  if (_sincronizando || !usuarioActualEmail || !navigator.onLine) return;
  let cola;
  try { cola = JSON.parse(localStorage.getItem(COLA_PENDIENTES) || '[]').map(normalizarItemCola); }
  catch (e) { cola = []; }
  const mios = cola.filter(i => !i.email || i.email === usuarioActualEmail);
  if (mios.length === 0) return;

  _sincronizando = true;
  mostrarToast(`Sincronizando ${mios.length} registro(s) pendiente(s)...`, 'info');
  const restantes = cola.filter(i => !mios.includes(i));
  let subidos = 0, conError = 0;

  for (let idx = 0; idx < mios.length; idx++) {
    const item = mios[idx];
    try {
      await guardarDiaEnNube(item.registro, item.consumos, item.medicinas);
      subidos++;
      avisarRegistro(item.registro.lote_id, item.registro.fecha);
    } catch (err) {
      if (esErrorDeRed(err)) {
        restantes.push(...mios.slice(idx));   // se reintenta más tarde
        break;
      }
      if (String(err.message || '').includes('YA_GUARDADO')) { subidos++; continue; }   // ya estaba en la nube
      console.error('Registro pendiente rechazado:', item, err);
      conError++;
      restantes.push({ ...item, error: mensajeError(err) });
    }
  }

  localStorage.setItem(COLA_PENDIENTES, JSON.stringify(restantes));
  _sincronizando = false;

  if (subidos) {
    mostrarToast(`¡${subidos} registro(s) pendiente(s) sincronizado(s)!`, 'exito');
    const lotesAfectados = [...new Set(mios.map(i => i.registro.lote_id))];
    for (const id of lotesAfectados) await cargarRegistrosDelLote(id);
    if (loteActual && rolActual === 'galponero') actualizarFechaTactil();
  }
  if (conError) mostrarToast(`${conError} registro(s) no se pudieron subir. Avisa al administrador.`, 'error', 7000);
}

// ============================================================
//  SISTEMA DE LOGIN
// ============================================================
// Busca el perfil (rol y nombre) del usuario en la tabla 'usuarios'
async function obtenerPerfil(email){
  const { data, error } = await supabaseClient
    .from('usuarios')
    .select('*')
    .ilike('email', email)
    .limit(1);
  if (error) throw error;
  const perfil = (data || []).find(u => (u.email || '').toLowerCase() === email.toLowerCase());
  return perfil || null;
}

function guardarRolEnCache(email, perfil){
  try { localStorage.setItem('angy_perfil', JSON.stringify({ email, rol: perfil.rol, nombre: perfil.nombre,
    empresa_id: perfil.empresa_id != null ? perfil.empresa_id : null, superadmin: !!perfil.superadmin })); } catch (e) {}
}

function leerRolDeCache(email){
  try {
    const c = JSON.parse(localStorage.getItem('angy_perfil') || 'null');
    return c && c.email === email ? c : null;
  } catch (e) { return null; }
}

async function iniciarSesion() {
  const email = document.getElementById('loginEmail').value.trim().toLowerCase();
  const password = document.getElementById('loginPassword').value;

  if (!email || !password) {
    mostrarToast('Por favor, completa todos los campos.', 'advertencia');
    return;
  }

  const btn = document.querySelector('#formLogin button');
  const textoOriginal = btn.textContent;
  btn.textContent = 'Verificando...';
  btn.disabled = true;
  animarLogoLogin(true);

  try {
    const { error: authError } = await supabaseClient.auth.signInWithPassword({ email, password });
    if (authError) throw authError;

    const perfil = await obtenerPerfil(email);
    if (!perfil || !['admin', 'supervisor', 'galponero'].includes(perfil.rol)) {
      // Sin perfil no se entra: nunca se asume un rol por defecto
      await supabaseClient.auth.signOut();
      mostrarToast('Tu cuenta no tiene un perfil asignado en Angy. Contacta al administrador.', 'error', 6000);
      return;
    }

    guardarRolEnCache(email, perfil);
    await completarLogin(perfil.rol, email);

  } catch (err) {
    console.error(err);
    const msg = String(err.message || '');
    const texto = msg.includes('Invalid login credentials') ? 'Correo o contraseña incorrectos.'
      : esErrorDeRed(err) ? 'Sin conexión a internet. El primer inicio de sesión necesita internet.'
      : msg;
    mostrarToast('Error al iniciar sesión: ' + texto, 'error');
  } finally {
    btn.textContent = textoOriginal;
    btn.disabled = false;
    if (document.getElementById('formLogin').style.display !== 'none') animarLogoLogin(false);
  }
}

// El ave del logo picotea mientras se espera el acceso
function animarLogoLogin(activo){
  const logo = document.getElementById('logoLogin');
  if (logo) logo.classList.toggle('picoteando', !!activo);
}

// ---------- Pantalla de carga (splash) ----------
// Se ve desde que abre la app: mientras revisa la sesión y mientras baja los datos de la nube.
var _splash = { pct: 0, meta: 0, timer: null, inicio: 0 };
// Temporada navideña: del 1 de diciembre al 6 de enero el logo lleva gorro
function esTemporadaNavidad(fecha){
  const d = fecha || new Date(), m = d.getMonth(), dia = d.getDate();
  return m === 11 || (m === 0 && dia <= 6);
}
const SVG_GORRO = '<svg viewBox="0 0 64 56" aria-hidden="true"><path d="M8 40 C10 22 22 8 38 8 C50 8 57 16 57 30 L53 31 C52 22 47 17 40 18 C30 20 24 30 22 40 Z" fill="#D62E2E" stroke="#9E1C22" stroke-width="1.2" stroke-linejoin="round"/><path d="M40 18 C47 17 52 22 53 31 L57 30 C57 22 54 15 47 11 C46 14 44 16 40 18 Z" fill="#A81F25"/><rect x="2" y="37" width="44" height="13" rx="6.5" fill="#fff" stroke="#B8C3D1" stroke-width="1.4"/><path d="M6 46.5 H42" stroke="#DDE3EB" stroke-width="3" stroke-linecap="round"/><circle cx="55" cy="35" r="7" fill="#fff" stroke="#B8C3D1" stroke-width="1.4"/><circle cx="56.5" cy="37" r="3.6" fill="#E4E8EF"/></svg>';
function decorarNavidad(){
  if (typeof document === 'undefined' || !esTemporadaNavidad()) return;
  document.body.classList.add('navidad');
  document.querySelectorAll('.logo-animado, .sidebar .brand .logo-img').forEach(el => {
    let base = el;
    if (el.tagName === 'IMG'){
      if (el.parentElement.classList.contains('logo-con-gorro')) return;
      base = document.createElement('span'); base.className = 'logo-con-gorro';
      el.parentNode.insertBefore(base, el); base.appendChild(el);
    }
    if (base.querySelector(':scope > .gorro-navidad')) return;
    const gorro = document.createElement('span'); gorro.className = 'gorro-navidad'; gorro.innerHTML = SVG_GORRO;
    base.appendChild(gorro);
    // La cabeza ya venía picoteando: se reinician juntas para que el gorro no se desfase
    if (base.classList.contains('picoteando')){ base.classList.remove('picoteando'); void base.offsetWidth; base.classList.add('picoteando'); }
  });
  // Nieve suave detrás de la pantalla de carga y del inicio de sesión
  nevar(document.getElementById('pantallaCarga'), 26);
  nevar(document.getElementById('pantallaLogin'), 22);
}
function nevar(cont, n){
  if (!cont || cont.querySelector(':scope > .nieve')) return;
  const capa = document.createElement('div');
  capa.className = 'nieve';
  capa.setAttribute('aria-hidden', 'true');
  let html = '';
  for (let i = 0; i < n; i++){
    const t = 3 + (i * 37 % 5), dur = 8 + (i * 53 % 9), ret = -((i * 71) % 140) / 10;
    html += `<span style="left:${(i * 389 % 1000) / 10}%;width:${t}px;height:${t}px;animation-duration:${dur}s, ${3 + i % 3}s;animation-delay:${ret}s, ${ret / 2}s;opacity:${0.45 + (i % 4) * 0.13}"></span>`;
  }
  capa.innerHTML = html;
  cont.insertBefore(capa, cont.firstChild);
}
if (typeof document !== 'undefined'){
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', decorarNavidad);
  else decorarNavidad();
}

function saludoDelDia(){
  const h = new Date().getHours();
  return h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches';
}
function mostrarSplash(nombre){
  const sp = document.getElementById('pantallaCarga');
  if (!sp) return;
  document.body.classList.add('cargando-app');
  sp.classList.remove('saliendo', 'oculta');
  const saludo = document.getElementById('saludoCarga');
  if (saludo) saludo.textContent = nombre ? `${saludoDelDia()}, ${String(nombre).split(' ')[0]}` : 'Gestión avícola';
  const pie = sp.querySelector('.carga-pie');
  if (pie && esTemporadaNavidad()) pie.textContent = '🎄 ¡Felices fiestas!';
  if (!_splash.timer){
    _splash.inicio = Date.now();
    _splash.timer = setInterval(() => {
      // La barra avanza sola hacia la siguiente meta (nunca se ve detenida) sin llegar a ella
      const tope = Math.max(_splash.meta, 8) - 1;
      if (_splash.pct < tope) _splash.pct += Math.max(0.15, (tope - _splash.pct) * 0.06);
      const b = document.getElementById('progresoCarga');
      if (b) b.style.width = Math.min(100, _splash.pct) + '%';
      const seg = (Date.now() - _splash.inicio) / 1000;
      const nota = document.getElementById('notaCarga');
      if (nota) nota.textContent = seg > 15 ? 'Sigue cargando… depende de la señal, no cierres la app.' : seg > 6 ? 'La señal está lenta, seguimos cargando…' : '';
    }, 120);
  }
}
function pasoCarga(pct, mensaje){
  if (!document.body.classList.contains('cargando-app')) return;
  _splash.meta = Math.max(_splash.meta, pct);
  if (_splash.pct < pct - 25) _splash.pct = pct - 25;
  const m = document.getElementById('mensajeCarga');
  if (m && mensaje) m.textContent = mensaje;
}
// Cierra el splash: completa la barra y entra a la app con una transición suave
function ocultarSplash(entrar){
  const sp = document.getElementById('pantallaCarga');
  clearInterval(_splash.timer); _splash.timer = null;
  const terminar = () => {
    _splash.pct = 0; _splash.meta = 0;
    document.body.classList.remove('cargando-app');
    if (sp){ sp.classList.add('oculta'); sp.classList.remove('saliendo'); }
    const b = document.getElementById('progresoCarga'); if (b) b.style.width = '0%';
    const m = document.getElementById('mensajeCarga'); if (m) m.textContent = 'Conectando…';
    const n = document.getElementById('notaCarga'); if (n) n.textContent = '';
  };
  if (!sp || sp.classList.contains('oculta')){ terminar(); return Promise.resolve(); }
  return new Promise(res => {
    if (entrar){
      const b = document.getElementById('progresoCarga'); if (b) b.style.width = '100%';
      const m = document.getElementById('mensajeCarga'); if (m) m.textContent = '¡Listo!';
    }
    setTimeout(() => {
      sp.classList.add('saliendo');
      if (entrar){ document.body.classList.add('app-entrando'); setTimeout(() => document.body.classList.remove('app-entrando'), 700); }
      setTimeout(() => { terminar(); res(); }, 380);
    }, entrar ? 260 : 0);
  });
}

// Mientras se cargan los datos se ve el splash; si algo falla, vuelve el formulario de acceso
function mostrarCargandoLogin(cargando, nombre){
  document.getElementById('pantallaLogin').style.display = 'flex';
  document.getElementById('formLogin').style.display = 'block';
  document.getElementById('cargandoLogin').style.display = 'none';
  if (cargando) mostrarSplash(nombre);
  else ocultarSplash(false);
  animarLogoLogin(false);
}

async function completarLogin(rol, email) {
  const cacheP = leerRolDeCache(email);
  mostrarCargandoLogin(true, cacheP && cacheP.nombre);
  pasoCarga(10, 'Conectando con tu empresa…');

  rolActual = rol;
  usuarioActualEmail = email;
  aplicarPerfilEmpresa(leerRolDeCache(email));

  // Empresa suspendida: no se entra (el superadmin siempre puede)
  try { await cargarEmpresa(); } catch (e) {}
  if (empresaDB && empresaDB.activa === false && !esSuperadmin){
    mostrarCargandoLogin(false);
    mostrarToast('El acceso de tu empresa está suspendido. Comunícate con el administrador de Angy.', 'error', 9000);
    await supabaseClient.auth.signOut();
    return;
  }
  actualizarChipEmpresa();

  // Cargamos los datos y aplicamos los permisos ANTES de mostrar nada
  await cargarDatosDesdeNube();
  pasoCarga(92, 'Preparando tu panel…');
  aplicarRol(); 
  
  if (rolActual === 'galponero') {
    volverAGalpones();
  } else {
    mostrarTab('dashboard', document.querySelector('.nav-item[data-tab="dashboard"]'));
    renderDashboardResumen();
  }

  // Recién ahora, con todo listo para su rol, se muestra la app
  document.getElementById('pantallaLogin').style.display = 'none';
  animarLogoLogin(false);
  ocultarSplash(true);   // se desvanece mientras la app ya termina de prepararse

  sincronizarPendientes();
  enlazarAvisosAlEntrar();
  revisarCambioDeClave();
  actualizarBotonPerfil();
}

async function cerrarSesion() {
  const cola = JSON.parse(localStorage.getItem(COLA_PENDIENTES) || '[]');
  const pendientes = cola.filter(i => !i.email || i.email === usuarioActualEmail).length;
  const aviso = pendientes
    ? `Tienes ${pendientes} registro(s) sin subir. Se subirán cuando vuelvas a iniciar sesión con internet. ¿Cerrar sesión de todos modos?`
    : '¿Cerrar sesión?';
  if (!confirm(aviso)) return;
  await desactivarAvisosEnEsteEquipo();   // este celular deja de recibir los avisos de este usuario
  try { await supabaseClient.auth.signOut(); } catch (e) { console.warn(e); }
  localStorage.removeItem('angy_cache_datos');
  localStorage.removeItem('angy_perfil');
  location.reload();
}

// ============================================================
//  CARGA DE DATOS DESDE SUPABASE
// ============================================================
// Mezcla las razas guardadas en la base con las guías que trae la app
function aplicarRazasDesdeBD(){
  invalidarGuias();
  razasDB.forEach(r => {
    const previa = guiasRaza[r.nombre];
    guiasRaza[r.nombre] = {
      tipo: r.tipo_crianza || (previa ? previa.tipo : 'engorde'),
      semanas: (r.guia_semanas && Object.keys(r.guia_semanas).length) ? r.guia_semanas : (previa ? previa.semanas : {}),
      manejo: (r.plan_manejo && r.plan_manejo.length) ? r.plan_manejo : (previa ? previa.manejo : [])
    };
  });
  // Catálogo de medicinas: productos de la base + productos de los planes de manejo
  productosDisponibles.filter(p => p.categoria === 'medicina').forEach(p => {
    if (!catalogoMedicinas.includes(p.nombre)) catalogoMedicinas.push(p.nombre);
  });
}

async function cargarDatosDesdeNube() {
  try {
    pasoCarga(22, 'Cargando tus granjas…');
    const { data: dbGranjas, error: errG } = await supabaseClient.from('granjas').select('*');
    if (errG) throw errG;

    const { data: dbGalpones, error: errGal } = await supabaseClient.from('galpones').select('*');
    if (errGal) throw errGal;

    pasoCarga(38, 'Revisando tus lotes…');
    const { data: dbLotes, error: errL } = await supabaseClient
      .from('lotes')
      .select('*, razas(nombre, tipo_crianza)');
    if (errL) throw errL;

    pasoCarga(50, 'Preparando productos y guías…');
    const { data: dbProductos, error: errP } = await supabaseClient.from('productos').select('*');
    if (errP) throw errP;

    const { data: dbRazas, error: errR } = await supabaseClient.from('razas').select('*');
    if (errR) throw errR;

    // Tipos de crianza personalizados (si la tabla aún no existe, se usan los de siempre)
    const { data: dbTipos } = await supabaseClient.from('tipos_crianza').select('*');

    granjas = dbGranjas || [];
    galpones = (dbGalpones || []).map(g => ({ ...g, granjaId: g.granja_id }));
    productosDisponibles = dbProductos || [];
    razasDB = dbRazas || [];
    (dbTipos || []).forEach(t => {
      if (!tiposCrianza.includes(t.id)) tiposCrianza.push(t.id);
      if (!nombresTipo[t.id]) nombresTipo[t.id] = t.nombre;
      if (t.formulario) formularioPorTipo[t.id] = t.formulario;
    });

    lotes = (dbLotes || []).map(l => ({
      id: l.id,
      galponId: l.galpon_id,
      numero: l.numero_lote,
      tipoCrianza: l.razas ? l.razas.tipo_crianza : 'engorde',   // el tipo real (puede ser "codornices")
      tipo: formularioDe(l.razas ? l.razas.tipo_crianza : 'engorde'),   // el formulario que usa
      raza: l.razas ? l.razas.nombre : '—',
      numInicialH: l.aves_iniciales_h || 0,
      numInicialM: l.aves_iniciales_m || 0,
      numInicial: (l.aves_iniciales_h || 0) + (l.aves_iniciales_m || 0),
      fechaIngreso: l.fecha_ingreso,
      sexo: l.sexo || null,
      edadIngresoSemanas: Number(l.edad_ingreso_semanas) || 0,
      finalizado: l.finalizado,
      semana: calcularSemanaDesdeIngreso(l.fecha_ingreso) + 1,
      semanaFinal: l.semana_final,
      pesoVenta: Number(l.peso_venta_g) > 0 ? Number(l.peso_venta_g) : null,       // meta de venta (sql/33)
      edadVenta: Number(l.edad_venta_dias) > 0 ? Number(l.edad_venta_dias) : null,
      precioVenta: Number(l.precio_venta) > 0 ? Number(l.precio_venta) : null,     // sql/36
      precioVentaPor: l.precio_venta_por || null,
      ventaPrincipal: l.venta_principal || null                                     // modo colas (sql/37)
    }));

    // Galponero: solo sus galpones asignados (la base de datos también lo hace cumplir)
    if (rolActual === 'galponero') {
      const { data: perfil } = await supabaseClient
        .from('usuarios').select('id, email').ilike('email', usuarioActualEmail).limit(1);
      const usuarioId = perfil && perfil[0] ? perfil[0].id : null;
      let misGalponesIds = [];
      if (usuarioId != null) {
        const { data: asignaciones, error: errAsig } = await supabaseClient
          .from('usuario_galpones').select('galpon_id').eq('usuario_id', usuarioId);
        if (errAsig) throw errAsig;
        misGalponesIds = (asignaciones || []).map(a => a.galpon_id);
      }
      galpones = galpones.filter(g => misGalponesIds.includes(g.id));
      lotes = lotes.filter(l => misGalponesIds.includes(l.galponId));
    }

    // Supervisor por granja: si tiene granjas asignadas, solo ve esas (sin asignar = todas)
    granjasPermitidas = null;
    if (rolActual === 'supervisor') {
      const { data: perfilS } = await supabaseClient
        .from('usuarios').select('id, email').ilike('email', usuarioActualEmail).limit(1);
      const idS = perfilS && perfilS[0] ? perfilS[0].id : null;
      if (idS != null) {
        const { data: asigG, error: errG } = await supabaseClient.from('usuario_granjas').select('granja_id').eq('usuario_id', idS);
        if (!errG && asigG && asigG.length) granjasPermitidas = asigG.map(a => a.granja_id);
      }
      if (granjasPermitidas) {
        granjas = granjas.filter(g => granjasPermitidas.includes(g.id));
        galpones = galpones.filter(g => granjasPermitidas.includes(g.granjaId));
        const idsGalpones = galpones.map(g => g.id);
        lotes = lotes.filter(l => idsGalpones.includes(l.galponId));
      }
    }

    // Inventario (si ya existe en la base)
    pasoCarga(64, 'Revisando la bodega…');
    await cargarExistencias();

    // Registros de los lotes vigentes (para alertas y tendencias del dashboard)
    const idsVigentes = lotes.filter(l => !l.finalizado).map(l => l.id);
    if (idsVigentes.length) {
      pasoCarga(80, 'Leyendo los registros diarios…');
      const { data: dbRegistros, error: errReg } = await supabaseClient
        .from('registros_diarios').select(SELECT_REGISTRO).in('lote_id', idsVigentes);
      if (errReg) throw errReg;
      idsVigentes.forEach(id => { registrosSimple[id] = {}; });
      (dbRegistros || []).forEach(reg => { registrosSimple[reg.lote_id][reg.fecha] = mapearRegistro(reg); });
    }

    guardarCacheLocal();

  } catch (error) {
    console.error("❌ Error al cargar datos:", error);
    if (esErrorDeRed(error) && leerCacheLocal()) {
      mostrarToast('Sin conexión: mostrando los datos guardados en este equipo.', 'advertencia', 5000);
    } else {
      mostrarToast('Error al cargar datos de la nube.', 'error');
    }
  }

  aplicarRazasDesdeBD();

  // Granja actual: se conserva la elegida; el galponero ve la de su galpón
  if (granjas.length > 0) {
    const elegida = granjaActual && granjas.find(g => g.id === granjaActual.id);
    const deMiGalpon = rolActual === 'galponero' && galpones.length ? granjas.find(g => g.id === galpones[0].granjaId) : null;
    granjaActual = elegida || deMiGalpon || granjas[0];
  }

  actualizarSelectorGranja();
  renderGridGalpones();
  renderDashboardResumen();

  cargarUltimosLotes();

  if (rolActual === 'admin') {
    renderListaTiposCrianza();
    renderListaProductos();
    renderListaRazas();
    cargarUsuarios();
    cargarBitacora();
    renderEmpresa();
    let seccion = 'empresa';
    try { seccion = localStorage.getItem('angy_seccion_config') || 'empresa'; } catch (e) {}
    mostrarSeccionConfig(seccion);
  }
}

// ============================================================
//  DATOS DE LA EMPRESA (encabezado de la liquidación en PDF)
// ============================================================
let empresaDB = null;          // { nombre, ruc, direccion, telefono, correo, logo }
let _empresaDisponible = true; // false si aún no se ejecutó el SQL 13
let _logoEmpresaTemp;          // undefined = sin cambios, null = quitar, string = nuevo logo

async function cargarEmpresa(){
  const { data, error } = await supabaseClient.from('empresa').select('*').eq('id', empresaActualId != null ? empresaActualId : 1).maybeSingle();
  if (error){
    _empresaDisponible = !funcionNoExiste(error) && !/relation .* does not exist|empresa/i.test(error.message || '');
    empresaDB = null;
    return null;
  }
  _empresaDisponible = true;
  empresaDB = data || {};
  return empresaDB;
}

async function renderEmpresa(){
  const panel = document.getElementById('panelEmpresa');
  if (!panel) return;
  await cargarEmpresa();
  const e = empresaDB || {};
  const poner = (id, v) => { const el = document.getElementById(id); if (el) el.value = v || ''; };
  poner('empNombre', e.nombre); poner('empRuc', e.ruc); poner('empDireccion', e.direccion);
  poner('empTelefono', e.telefono); poner('empCorreo', e.correo);
  _logoEmpresaTemp = undefined;
  mostrarLogoEmpresa(e.logo);
}

function mostrarLogoEmpresa(logo){
  const prev = document.getElementById('logoEmpresaPreview');
  if (!prev) return;
  prev.innerHTML = logo
    ? `<img src="${logo}" alt="Logo" style="max-height:70px; max-width:180px; display:block; margin-bottom:6px;">
       <button type="button" class="btn-secundario" style="padding:3px 8px; min-height:auto; font-size:11px;" onclick="quitarLogoEmpresa()">Quitar logo</button>`
    : '<div class="sub" style="margin:0;">Sin logo</div>';
}

// Reduce la imagen (máx. 500 px) para que el logo pese poco
function reducirImagen(archivo, maximo = 500){
  return new Promise((resolve, reject) => {
    const lector = new FileReader();
    lector.onerror = () => reject(new Error('No se pudo leer la imagen'));
    lector.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('El archivo no es una imagen válida'));
      img.onload = () => {
        const escala = Math.min(1, maximo / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.width * escala));
        c.height = Math.max(1, Math.round(img.height * escala));
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        resolve(archivo.type === 'image/jpeg' ? c.toDataURL('image/jpeg', 0.9) : c.toDataURL('image/png'));
      };
      img.src = lector.result;
    };
    lector.readAsDataURL(archivo);
  });
}

async function seleccionarLogoEmpresa(input){
  const archivo = input.files && input.files[0];
  if (!archivo) return;
  try {
    _logoEmpresaTemp = await reducirImagen(archivo);
    mostrarLogoEmpresa(_logoEmpresaTemp);
  } catch (e) {
    mostrarToast(e.message, 'error');
  }
}

function quitarLogoEmpresa(){
  _logoEmpresaTemp = null;
  const input = document.getElementById('empLogo');
  if (input) input.value = '';
  mostrarLogoEmpresa(null);
}

async function guardarEmpresa(){
  if (rolActual !== 'admin') return;
  const valor = id => (document.getElementById(id).value || '').trim();
  const datos = {
    nombre: valor('empNombre'), ruc: valor('empRuc'), direccion: valor('empDireccion'),
    telefono: valor('empTelefono'), correo: valor('empCorreo'),
    actualizado_en: new Date().toISOString(), actualizado_por: usuarioActualEmail
  };
  if (_logoEmpresaTemp !== undefined) datos.logo = _logoEmpresaTemp;
  const { error } = await supabaseClient.from('empresa').update(datos).eq('id', (empresaDB && empresaDB.id) || empresaActualId || 1);
  if (error){
    mostrarToast(/empresa/i.test(error.message || '') || funcionNoExiste(error)
      ? 'Primero ejecuta en Supabase el archivo sql/13_empresa_y_pdf.sql.'
      : 'No se pudo guardar: ' + mensajeError(error), 'error', 7000);
    return;
  }
  empresaDB = { ...(empresaDB || {}), ...datos };
  _logoEmpresaTemp = undefined;
  mostrarToast('Datos de la empresa guardados.', 'exito');
}

// ============================================================
//  LIQUIDACIÓN EN PDF
// ============================================================
const LIBS_PDF = [
  'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.8.2/jspdf.plugin.autotable.min.js'
];

function cargarScript(url){
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = url;
    s.onload = resolve;
    s.onerror = () => reject(new Error('No se pudo descargar ' + url.split('/').pop()));
    document.head.appendChild(s);
  });
}

async function asegurarLibreriaPDF(){
  if (window.jspdf && window.jspdf.jsPDF && window.jspdf.jsPDF.API.autoTable) return;
  if (!(window.jspdf && window.jspdf.jsPDF)) await cargarScript(LIBS_PDF[0]);
  if (!window.jspdf.jsPDF.API.autoTable) await cargarScript(LIBS_PDF[1]);
}

// El PDF usa la fuente estándar: se cambian los símbolos que no puede mostrar
function textoPDF(v){
  return String(v == null ? '' : v)
    .replace(/→/g, '->').replace(/≥/g, '>=').replace(/≤/g, '<=').replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
    .replace(/[^\x00-\xFF€—–•…]/g, '').replace(/\s+/g, ' ').trim();
}

function fechaLarga(iso){
  if (!iso) return '—';
  const d = new Date(String(iso).slice(0, 10) + 'T00:00:00');
  return d.toLocaleDateString('es', { day: '2-digit', month: 'long', year: 'numeric' });
}

// Resumen semanal del lote (semana de vida) para la tabla y la gráfica del PDF
function resumenSemanalLote(g){
  const entradas = registrosSimple[g.id] || {};
  const dias = diasDeVida(g, entradas);
  const conHuevos = g.tipo === 'ponedora' || g.tipo === 'reproductora';
  const guia = guiaDe(g) && guiaDe(g).semanas ? guiaDe(g).semanas : {};
  // Hembras vivas por día (para el % de postura)
  let hembras = g.tipo === 'reproductora' ? (g.numInicialH || 0) : (g.numInicial || 0);
  const hembrasAntes = {};
  Object.keys(entradas).sort().forEach(k => {
    const e = entradas[k];
    hembrasAntes[k] = hembras;
    if (g.tipo === 'reproductora') hembras -= e.mortH || 0;
    else hembras -= (e.mort || 0) + (e.salida || 0);
  });
  const semanas = new Map();
  dias.forEach(d => {
    const sem = Math.ceil(d.dia / 7);
    if (!semanas.has(sem)) semanas.set(sem, { semana: sem, dias: 0, mort: 0, salida: 0, cons: 0, avesDia: 0, peso: null, huevos: 0, hdSuma: 0, hdDias: 0, saldo: d.saldo });
    const s = semanas.get(sem);
    s.dias++; s.mort += d.mort || 0; s.salida += d.salida || 0; s.cons += num(d.cons); s.avesDia += d.saldoAntes || 0;
    s.saldo = d.saldo;
    if (d.peso) s.peso = num(d.peso);
    if (conHuevos){
      const total = (d.huevoComercial || 0) + (d.huevoFertil || 0) + (d.huevoExtra || 0) + (d.huevoRoto || 0);
      s.huevos += total;
      if (hembrasAntes[d.fecha] > 0){ s.hdSuma += 100 * total / hembrasAntes[d.fecha]; s.hdDias++; }
    }
  });
  return [...semanas.values()].sort((a, b) => a.semana - b.semana).map(s => ({
    ...s,
    mortPct: g.numInicial ? 100 * s.mort / g.numInicial : null,
    gAveDia: s.avesDia > 0 ? 1000 * s.cons / s.avesDia : null,
    postura: s.hdDias ? s.hdSuma / s.hdDias : null,
    pesoGuia: guia[s.semana] ? guia[s.semana].pesoEsperadoG : null,
    posturaGuia: guia[s.semana] ? guia[s.semana].produccionPct : null
  }));
}

// Gráfica semanal como imagen (si Chart.js está disponible)
async function graficaSemanalPDF(g, semanas){
  if (typeof Chart === 'undefined' || !semanas.length) return null;
  const conHuevos = g.tipo === 'ponedora' || g.tipo === 'reproductora';
  const real = semanas.map(s => conHuevos ? (s.postura != null ? +s.postura.toFixed(1) : null) : s.peso);
  const guia = semanas.map(s => conHuevos ? s.posturaGuia : s.pesoGuia);
  if (!real.some(v => v != null) && !semanas.some(s => s.mort > 0)) return null;
  const caja = document.createElement('div');
  caja.style.cssText = 'position:fixed; left:-10000px; top:0; width:900px; height:360px;';
  const canvas = document.createElement('canvas');
  canvas.width = 900; canvas.height = 360;
  caja.appendChild(canvas);
  document.body.appendChild(caja);
  let grafica = null;
  try {
    const datasets = [
      { type: 'line', label: conHuevos ? '% de postura' : 'Peso real (g)', data: real, borderColor: '#1976D2', backgroundColor: '#1976D2', borderWidth: 3, pointRadius: 3, spanGaps: true, yAxisID: 'y' }
    ];
    if (guia.some(v => v != null)) datasets.push({ type: 'line', label: conHuevos ? '% postura guía' : 'Peso guía (g)', data: guia, borderColor: '#90A4AE', borderDash: [6, 4], borderWidth: 2, pointRadius: 0, spanGaps: true, yAxisID: 'y' });
    datasets.push({ type: 'bar', label: 'Mortalidad de la semana (%)', data: semanas.map(s => s.mortPct != null ? +s.mortPct.toFixed(2) : 0), backgroundColor: 'rgba(229,57,53,0.45)', yAxisID: 'y1' });
    grafica = new Chart(canvas, {
      data: { labels: semanas.map(s => 'S' + s.semana), datasets },
      options: {
        responsive: false, animation: false, devicePixelRatio: 2,
        plugins: { legend: { position: 'bottom', labels: { font: { size: 13 } } } },
        scales: {
          y: { position: 'left', beginAtZero: true, title: { display: true, text: conHuevos ? '% postura' : 'Peso (g)' } },
          y1: { position: 'right', beginAtZero: true, grid: { drawOnChartArea: false }, title: { display: true, text: 'Mortalidad %' } }
        }
      }
    });
    return canvas.toDataURL('image/png');
  } catch (e) {
    console.warn('No se pudo dibujar la gráfica del PDF', e);
    return null;
  } finally {
    try { if (grafica) grafica.destroy(); } catch (e) {}
    caja.remove();
  }
}

async function descargarLiquidacionPDF(loteId){
  if (!esStaff()) return;
  const g = lotes.find(x => x.id === loteId);
  if (!g){ mostrarToast('Primero abre un lote.', 'advertencia'); return; }
  mostrarToast('Preparando el PDF...', 'info', 2500);
  try {
    await asegurarLibreriaPDF();
  } catch (e) {
    mostrarToast('No se pudo preparar el PDF. Revisa tu conexión a internet e inténtalo de nuevo.', 'error', 7000);
    return;
  }
  const galpon = galponDeLote(g);
  const granja = galpon ? granjas.find(x => x.id === galpon.granjaId) : null;
  await cargarRegistrosDelLote(g.id);
  const [loteRow, liq, ventas, costos, resp] = await Promise.all([
    supabaseClient.from('lotes').select('*').eq('id', g.id).maybeSingle(),
    supabaseClient.from('liquidaciones').select('*').eq('lote_id', g.id).maybeSingle(),
    supabaseClient.from('ventas_lote').select('*').eq('lote_id', g.id).order('fecha'),
    supabaseClient.from('costos_lote').select('*').eq('lote_id', g.id).order('fecha'),
    galpon ? supabaseClient.rpc('responsables_galpon', { p_galpon_id: galpon.id }) : Promise.resolve({ data: [] })
  ]);
  if (empresaDB === null) await cargarEmpresa();
  let hist = null;
  try { hist = g.tipo === 'engorde' ? await cargarHistoricoGalpon(g) : null; } catch (e) {}
  let r = null, preliminar = true;
  if (liq.data && liq.data.resumen){
    r = { ...liq.data.resumen, fecha_cierre: liq.data.fecha_cierre };
    preliminar = false;
  } else {
    const res = await supabaseClient.rpc('resumen_lote', { p_lote_id: g.id });
    if (res.error){
      mostrarToast(funcionNoExiste(res.error) ? 'Primero ejecuta en Supabase el archivo sql/08_costos_ventas_liquidacion.sql.' : 'No se pudo calcular la liquidación: ' + mensajeError(res.error), 'error', 7000);
      return;
    }
    r = res.data || {};
  }
  try {
    const doc = construirPDFLiquidacion({
      g, galpon, granja, lote: loteRow.data || {}, r, preliminar,
      ventas: ventas.data || [], costos: costos.data || [],
      responsables: (resp && !resp.error && resp.data) || [],
      empresa: empresaDB || {},
      grafica: await graficaSemanalPDF(g, resumenSemanalLote(g)),
      semanas: resumenSemanalLote(g),
      comparacion: comparacionCierreLote(g, hist)
    });
    const nombre = ['Liquidacion', granja && granja.nombre, galpon && galpon.nombre, 'Lote ' + g.numero, preliminar ? 'preliminar' : '']
      .filter(Boolean).join('_').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9_-]+/g, '_');
    doc.save(nombre + '.pdf');
    mostrarToast('PDF descargado.', 'exito');
  } catch (e) {
    console.error(e);
    mostrarToast('No se pudo generar el PDF: ' + (e.message || e), 'error', 7000);
  }
}

// Cómo terminó (o cómo va) el lote frente a la guía y a los lotes anteriores del galpón, con una lectura en palabras.
// Devuelve { filas: [[indicador, este lote, guía, lotes anteriores, lectura]], conclusiones: [texto], nPrevios }
function comparacionCierreLote(g, hist){
  if (!g || g.tipo !== 'engorde') return null;
  const ip = indicadoresProductivos(g) || {};
  const s = seriesComoVaLote(g);
  const D = ip.diaIep || ip.diaPeso;
  const prev = (hist && hist.lotes ? hist.lotes : []).filter(h => h.lote.id !== g.id && h.lote.fechaIngreso < g.fechaIngreso);
  const vals = D ? prev.map(h => indicadoresHistEnDia(h, D)).filter(Boolean) : [];
  const prom = k => { const v = vals.map(x => x[k]).filter(x => x != null); return v.length ? promedio(v) : null; };
  const filas = [], buenas = [], malas = [];
  const lectura = (nombre, valor, ref, menorEsMejor, tolerancia, fmt) => {
    if (valor == null || ref == null) return '—';
    const dif = 100 * (valor / ref - 1), mejor = menorEsMejor ? dif <= 0 : dif >= 0;
    if (Math.abs(dif) <= tolerancia){ return 'En línea'; }
    if (mejor){ buenas.push(`${nombre}: ${fmt(valor)} (referencia ${fmt(ref)})`); return `Mejor (${dif > 0 ? '+' : ''}${fmtNum(dif, 0)} %)`; }
    malas.push(`${nombre}: ${fmt(valor)} (referencia ${fmt(ref)})`); return `Por revisar (${dif > 0 ? '+' : ''}${fmtNum(dif, 0)} %)`;
  };
  const f0 = v => fmtNum(v, 0), f2 = v => fmtNum(v, 2), fp = v => fmtNum(v, 2) + ' %', fg = v => fmtNum(v, 0) + ' g';
  // Mortalidad acumulada (al día del último registro)
  if (s){
    const u = s.semanas.length - 1, m = s.mort[u], mg = s.mortGuia[u];
    const mPrev = (() => { const dUlt = (diasDeVida(g, registrosSimple[g.id] || {}).slice(-1)[0] || {}).dia; const v = prev.map(h => indicadoresHistEnDia(h, dUlt)).filter(x => x && x.mortPct != null).map(x => x.mortPct); return v.length ? promedio(v) : null; })();
    const ref = mPrev != null ? mPrev : mg;
    filas.push(['Mortalidad acumulada', fp(m), mg != null ? fp(mg) + (s.mortRef ? ' (ref.)' : '') : '—', mPrev != null ? fp(mPrev) : '—', lectura('Mortalidad', m, ref, true, 10, fp)]);
  }
  if (D){
    const pg = pesoGuiaEnDia(g, D), pPrev = prom('peso');
    filas.push([`Peso (día ${D})`, fg(ip.pesoUlt), pg ? fg(pg) : '—', pPrev ? fg(pPrev) : '—', lectura('Peso', ip.pesoUlt, pPrev != null ? pPrev : pg, false, 5, fg)]);
    if (ip.conversion){
      const cg = convGuiaEnDia(g, D), cPrev = prom('conv');
      filas.push([`Conversión (día ${D})`, f2(ip.conversion), cg ? f2(cg) : '—', cPrev ? f2(cPrev) : '—', lectura('Conversión', ip.conversion, cPrev != null ? cPrev : cg, true, 5, f2)]);
    }
    if (ip.iep){
      const ev = evaluarIep(g, ip, { lotes: prev });
      filas.push([`IEP (día ${D})`, f0(ip.iep), ev && ev.guia != null ? f0(ev.guia) : '—', ev && ev.previos != null ? f0(ev.previos) : '—', lectura('IEP', ip.iep, ev ? ev.ref : null, false, 5, f0)]);
    }
  }
  const un = ultimaUniformidad(g);
  if (un && un.cv != null){
    const t = un.cv <= 10 ? 'Parejo' : un.cv <= 12 ? 'Algo disparejo' : 'Disparejo';
    if (un.cv > 12) malas.push(`Uniformidad: CV ${fmtNum(un.cv, 1)} % en el pesaje del día ${un.dia}`);
    else if (un.cv <= 8) buenas.push(`Uniformidad: CV ${fmtNum(un.cv, 1)} %`);
    filas.push([`Uniformidad (día ${un.dia})`, `CV ${fmtNum(un.cv, 1)} %${un.unif != null ? ' · ' + fmtNum(un.unif, 0) + ' % parejo' : ''}`, 'CV hasta 10 %', '—', t]);
  }
  // Colas: lo que pasó después de la venta principal, aparte de la calificación de la crianza
  const colas = resumenColas(g);
  if (colas){
    filas.push([`Colas (desde ${fechaCorta(colas.desde)})`, `${fmtNum(colas.aves, 0)} aves · ${colas.dias} días`, '—', '—',
      `${fmtNum(colas.kg, 0)} kg alimento${colas.mort ? ` · ${fmtNum(colas.mort, 0)} muertas` : ''}`]);
  }
  if (!filas.length) return null;
  const conclusiones = [];
  if (colas) conclusiones.push(`Peso, conversión, IEP y uniformidad califican la crianza hasta la venta principal (${fechaCorta(colas.desde)}). Las ${fmtNum(colas.aves, 0)} colas estuvieron ${colas.dias} días más y consumieron ${fmtNum(colas.kg, 0)} kg de alimento; ese costo sí está en la liquidación.`);
  if (buenas.length) conclusiones.push('Lo mejor del lote: ' + buenas.join('; ') + '.');
  if (malas.length) conclusiones.push('Para mejorar en el próximo lote: ' + malas.join('; ') + '.');
  if (!buenas.length && !malas.length) conclusiones.push('El lote fue en línea con sus referencias.');
  conclusiones.push(vals.length ? `Comparado con ${vals.length} lote(s) anterior(es) de este galpón a la misma edad; donde no hay lotes anteriores se usa la guía de la raza.` : 'Aún no hay lotes anteriores de este galpón para comparar: se usa la guía de la raza. Desde el próximo lote también se comparará con este.');
  return { filas, conclusiones, nPrevios: vals.length };
}

function construirPDFLiquidacion(d){
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), M = 14;
  const AZUL = [15, 76, 129], AZUL_CLARO = [227, 242, 253], GRIS = [96, 110, 125], VERDE = [46, 125, 50], ROJO = [198, 40, 40];
  const T = textoPDF;
  const dinero = fmtDinero;
  const fechaNum = iso => iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '—';
  const { g, galpon, granja, lote, r, preliminar, empresa } = d;
  const conHuevos = g.tipo === 'ponedora' || g.tipo === 'reproductora';
  let y = 12;

  // ---------- Encabezado ----------
  let xTexto = M;
  if (empresa.logo){
    try {
      const p = doc.getImageProperties(empresa.logo);
      const maxW = 40, maxH = 22;
      const k = Math.min(maxW / p.width, maxH / p.height);
      doc.addImage(empresa.logo, p.fileType || 'PNG', M, y, p.width * k, p.height * k);
      xTexto = M + p.width * k + 5;
    } catch (e) { console.warn('Logo no válido', e); }
  }
  doc.setTextColor(...AZUL); doc.setFont('helvetica', 'bold'); doc.setFontSize(15);
  doc.text(T(empresa.nombre || 'Angy — Gestión Avícola'), xTexto, y + 6, { maxWidth: 105 - (xTexto - M) });
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(...GRIS);
  const lineasEmpresa = [
    empresa.ruc ? 'RUC: ' + empresa.ruc : '',
    empresa.direccion || '',
    [empresa.telefono ? 'Tel.: ' + empresa.telefono : '', empresa.correo || ''].filter(Boolean).join(' · ')
  ].filter(Boolean);
  lineasEmpresa.forEach((l, i) => doc.text(T(l), xTexto, y + 11.5 + i * 4, { maxWidth: 110 - (xTexto - M) }));
  doc.setTextColor(...AZUL); doc.setFont('helvetica', 'bold'); doc.setFontSize(13);
  doc.text(preliminar ? 'LIQUIDACIÓN PRELIMINAR' : 'LIQUIDACIÓN DE LOTE', W - M, y + 6, { align: 'right' });
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(...GRIS);
  doc.text(T(`${granja ? granja.nombre : ''} · ${galpon ? galpon.nombre : ''} · Lote ${g.numero}`), W - M, y + 11.5, { align: 'right' });
  doc.text(T(preliminar ? 'Lote en curso — valores al ' + fechaLarga(new Date().toISOString()) : 'Cerrado el ' + fechaLarga(r.fecha_cierre)), W - M, y + 15.5, { align: 'right' });
  y += 26;
  doc.setDrawColor(...AZUL); doc.setLineWidth(0.6); doc.line(M, y, W - M, y);
  y += 6;

  const titulo = texto => {
    if (y > H - 40){ doc.addPage(); y = 16; }
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(...AZUL);
    doc.text(T(texto), M, y);
    y += 2.5;
  };
  const estiloTabla = {
    styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 1.6, textColor: [26, 43, 60], lineColor: [220, 228, 236], lineWidth: 0.1 },
    headStyles: { fillColor: AZUL, textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [247, 250, 253] },
    margin: { left: M, right: M, bottom: 18 }
  };
  const tabla = (opciones) => {
    doc.autoTable({ ...estiloTabla, startY: y, ...opciones,
      body: opciones.body.map(f => f.map(c => (c && typeof c === 'object') ? { ...c, content: T(c.content) } : T(c))),
      head: opciones.head ? opciones.head.map(f => f.map(T)) : undefined });
    y = doc.lastAutoTable.finalY + 7;
  };

  // ---------- Datos del lote ----------
  titulo('Datos del lote');
  const avesTexto = g.tipo === 'reproductora' || (g.numInicialH && g.numInicialM)
    ? `${fmtNum(g.numInicial, 0)} (${fmtNum(g.numInicialH, 0)} hembras · ${fmtNum(g.numInicialM, 0)} machos)`
    : fmtNum(g.numInicial, 0);
  const responsables = d.responsables.filter(u => u.rol === 'galponero').map(u => u.nombre || u.email);
  const precioAve = lote.precio_ave != null ? dinero(lote.precio_ave) : '—';
  const datos = [
    ['Granja', granja ? granja.nombre : '—'], ['Galpón', galpon ? galpon.nombre : '—'],
    ['Lote N.º', String(g.numero)], ['Tipo de crianza', nombreTipoLote(g)],
    ['Raza', g.raza], ['Sexo', NOMBRES_SEXO[sexoDeLote(g)] || '—'],
    ['Fecha de ingreso', fechaLarga(g.fechaIngreso)], [preliminar ? 'Estado' : 'Fecha de cierre', preliminar ? 'En curso' : fechaLarga(r.fecha_cierre)],
    ['Aves iniciales', avesTexto], ['Precio por ave', precioAve],
    ['Días del lote', fmtNum(r.dias, 0)], ['Edad al ingreso', edadIngresoSem(g) ? edadIngresoSem(g) + ' semanas' : '1 día'],
    ['Responsable(s) del galpón', responsables.length ? responsables.join(', ') : '—'], ['Generado por', (leerRolDeCache(usuarioActualEmail) || {}).nombre || usuarioActualEmail || '—']
  ];
  const filasDatos = [];
  for (let i = 0; i < datos.length; i += 2) filasDatos.push([datos[i][0], datos[i][1], datos[i + 1] ? datos[i + 1][0] : '', datos[i + 1] ? datos[i + 1][1] : '']);
  tabla({
    body: filasDatos, theme: 'grid',
    columnStyles: { 0: { fontStyle: 'bold', textColor: GRIS, cellWidth: 34 }, 1: { cellWidth: 57 }, 2: { fontStyle: 'bold', textColor: GRIS, cellWidth: 34 }, 3: { cellWidth: 57 } },
    alternateRowStyles: {}
  });

  // ---------- Resultado económico (tarjetas) ----------
  titulo('Resultado económico');
  y += 1.5;
  const util = num(r.utilidad);
  const tarjetas = [
    ['Costo total', dinero(r.costo_total), AZUL],
    ['Ingresos', dinero(r.ingreso_total), AZUL],
    [util >= 0 ? 'Utilidad' : 'Pérdida', dinero(util), util >= 0 ? VERDE : ROJO],
    ['Rentabilidad', r.rentabilidad_pct != null ? fmtNum(r.rentabilidad_pct, 1) + ' %' : '—', util >= 0 ? VERDE : ROJO]
  ];
  const anchoT = (W - 2 * M - 3 * 4) / 4;
  tarjetas.forEach(([et, val, color], i) => {
    const x = M + i * (anchoT + 4);
    doc.setFillColor(...AZUL_CLARO); doc.roundedRect(x, y, anchoT, 17, 2, 2, 'F');
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...GRIS);
    doc.text(T(et), x + 3.5, y + 5.5);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.setTextColor(...color);
    doc.text(T(val), x + 3.5, y + 13);
  });
  y += 24;

  // ---------- Costos e ingresos (lado a lado) ----------
  const costosFilas = Object.entries(r.costos || {}).filter(([, v]) => num(v) > 0).sort((a, b) => num(b[1]) - num(a[1]))
    .map(([k, v]) => [NOMBRES_COSTO_RESUMEN[k] || k, dinero(v)]);
  const ingresosFilas = Object.entries(r.ingresos || {}).filter(([, v]) => num(v) !== 0)
    .map(([k, v]) => [TIPOS_VENTA[k] || k, dinero(v)]);
  if (y > H - 60){ doc.addPage(); y = 16; }
  const yInicio = y, mitad = (W - 2 * M - 6) / 2;
  const tablaLado = (encabezado, filas, total, izquierda) => {
    doc.autoTable({ ...estiloTabla, startY: yInicio,
      head: [[T(encabezado), 'Valor']],
      body: (filas.length ? filas : [['Sin registros', '']]).map(f => f.map(T)),
      foot: [['Total', T(dinero(total))]],
      footStyles: { fillColor: AZUL_CLARO, textColor: AZUL, fontStyle: 'bold' },
      columnStyles: { 1: { halign: 'right', cellWidth: 28 } },
      margin: izquierda ? { left: M, right: M + mitad + 6, bottom: 18 } : { left: M + mitad + 6, right: M, bottom: 18 }
    });
    return doc.lastAutoTable.finalY;
  };
  const finCostos = tablaLado('Costos', costosFilas, r.costo_total, true);
  const finIngresos = tablaLado('Ingresos', ingresosFilas, r.ingreso_total, false);
  y = Math.max(finCostos, finIngresos) + 7;

  // ---------- Indicadores productivos ----------
  titulo('Indicadores productivos');
  const ip = indicadoresProductivos(g) || {};
  const ipost = indicadoresPostura(g);
  const ind = [
    ['Mortalidad', `${fmtNum(r.mortalidad, 0)} aves (${r.mortalidad_pct != null ? fmtNum(r.mortalidad_pct, 2) + ' %' : '—'})`],
    ['Viabilidad', ip.viabilidadPct != null ? fmtNum(ip.viabilidadPct, 2) + ' %' : '—'],
    ['Aves vendidas', fmtNum(r.aves_vendidas, 0)],
    ['Saldo de aves', fmtNum(r.saldo_aves, 0)],
    ['Alimento consumido', fmtNum(r.kg_alimento, 0) + ' kg'],
    ['Alimento por ave inicial', g.numInicial ? fmtNum(num(r.kg_alimento) / g.numInicial, 2) + ' kg' : '—']
  ];
  if (!conHuevos){
    ind.push(['Peso final', ip.pesoUlt ? `${fmtNum(ip.pesoUlt, 0)} g (día ${ip.diaPeso})` : '—']);
    ind.push(['Conversión alimenticia', ip.conversion ? fmtNum(ip.conversion, 2) : (r.conversion ? fmtNum(r.conversion, 2) : '—')]);
    ind.push(['IEP (índice de eficiencia)', ip.iep ? fmtNum(ip.iep, 0) : '—']);
    if (num(r.kg_vendidos) > 0) ind.push(['Kg vendidos', fmtNum(r.kg_vendidos, 1) + ' kg']);
  } else if (ipost){
    ind.push(['Huevos producidos', fmtNum(ipost.huevosTotales, 0)]);
    ind.push(['Postura (últimos 7 días)', ipost.hd7 != null ? fmtNum(ipost.hd7, 1) + ' %' : '—']);
    ind.push(['Huevos por ave alojada', ipost.haa != null ? fmtNum(ipost.haa, 1) : '—']);
    ind.push(['Kg de alimento por docena', ipost.kgDocena != null ? fmtNum(ipost.kgDocena, 2) : '—']);
    ind.push(['Huevo roto / sucio', ipost.pctRoto != null ? fmtNum(ipost.pctRoto, 1) + ' %' : '—']);
    if (ipost.pesoHuevo) ind.push(['Peso del huevo', fmtNum(ipost.pesoHuevo, 1) + ' g']);
    if (g.tipo === 'reproductora'){
      ind.push(['Huevo incubable', ipost.pctIncubable != null ? fmtNum(ipost.pctIncubable, 1) + ' %' : '—']);
      ind.push(['Incubables por gallina alojada', ipost.higa != null ? fmtNum(ipost.higa, 1) : '—']);
    }
  }
  if (r.costo_por_ave_vendida != null) ind.push(['Costo por ave vendida', dinero(r.costo_por_ave_vendida)]);
  if (r.costo_por_kg_vendido != null) ind.push(['Costo por kg vendido', dinero(r.costo_por_kg_vendido)]);
  if (r.costo_por_huevo != null) ind.push(['Costo por huevo', '$' + num(r.costo_por_huevo).toFixed(4)]);
  const filasInd = [];
  for (let i = 0; i < ind.length; i += 2) filasInd.push([ind[i][0], ind[i][1], ind[i + 1] ? ind[i + 1][0] : '', ind[i + 1] ? ind[i + 1][1] : '']);
  tabla({
    body: filasInd, theme: 'grid',
    columnStyles: { 0: { fontStyle: 'bold', textColor: GRIS, cellWidth: 46 }, 1: { cellWidth: 45 }, 2: { fontStyle: 'bold', textColor: GRIS, cellWidth: 46 }, 3: { cellWidth: 45 } },
    alternateRowStyles: {}
  });

  // ---------- Comparación con la guía y los lotes anteriores ----------
  if (d.comparacion && d.comparacion.filas.length){
    titulo(preliminar ? 'Cómo va el lote frente a sus referencias' : 'Cómo terminó el lote frente a sus referencias');
    tabla({
      head: [['Indicador', 'Este lote', 'Guía', 'Lotes anteriores', 'Lectura']],
      body: d.comparacion.filas.map(f => f.map((c, i) => i === 4 ? { content: c, styles: { fontStyle: 'bold', textColor: /^Mejor/.test(c) ? VERDE : /^Por revisar|^Disparejo/.test(c) ? ROJO : [26, 43, 60] } } : c)),
      columnStyles: { 0: { fontStyle: 'bold', cellWidth: 42 }, 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' } }
    });
    y -= 4;
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8.8); doc.setTextColor(40, 55, 70);
    d.comparacion.conclusiones.forEach(t => {
      const lineas = doc.splitTextToSize(T('• ' + t), W - 2 * M);
      if (y + lineas.length * 4 > H - 18){ doc.addPage(); y = 16; }
      doc.text(lineas, M, y); y += lineas.length * 4 + 1.2;
    });
    y += 5;
  }

  // ---------- Gráfica ----------
  if (d.grafica){
    const altoG = (W - 2 * M) * 360 / 900;
    if (y + altoG + 8 > H - 18){ doc.addPage(); y = 16; }
    titulo(conHuevos ? 'Evolución semanal: postura y mortalidad' : 'Evolución semanal: peso y mortalidad');
    y += 1;
    doc.addImage(d.grafica, 'PNG', M, y, W - 2 * M, altoG);
    y += altoG + 7;
  }

  // ---------- Resumen semanal ----------
  if (d.semanas.length){
    titulo('Resumen por semana de vida');
    const head = conHuevos
      ? [['Semana', 'Mortalidad', 'Mort. %', 'Saldo aves', 'Alimento (kg)', 'g/ave/día', 'Huevos', '% postura', '% guía']]
      : [['Semana', 'Mortalidad', 'Mort. %', 'Saldo aves', 'Alimento (kg)', 'g/ave/día', 'Peso (g)', 'Peso guía (g)']];
    const body = d.semanas.map(s => conHuevos
      ? [s.semana, fmtNum(s.mort, 0), s.mortPct != null ? fmtNum(s.mortPct, 2) : '—', fmtNum(s.saldo, 0), fmtNum(s.cons, 0), s.gAveDia != null ? fmtNum(s.gAveDia, 0) : '—', fmtNum(s.huevos, 0), s.postura != null ? fmtNum(s.postura, 1) : '—', s.posturaGuia != null ? fmtNum(s.posturaGuia, 0) : '—']
      : [s.semana, fmtNum(s.mort, 0), s.mortPct != null ? fmtNum(s.mortPct, 2) : '—', fmtNum(s.saldo, 0), fmtNum(s.cons, 0), s.gAveDia != null ? fmtNum(s.gAveDia, 0) : '—', s.peso ? fmtNum(s.peso, 0) : '—', s.pesoGuia ? fmtNum(s.pesoGuia, 0) : '—']);
    tabla({ head, body: body.map(f => f.map(String)), styles: { ...estiloTabla.styles, halign: 'right' }, headStyles: { ...estiloTabla.headStyles, halign: 'center' }, columnStyles: { 0: { halign: 'center' } } });
  }

  // ---------- Detalle de ventas ----------
  titulo('Detalle de ventas');
  if (d.ventas.length){
    tabla({
      head: [['Fecha', 'Tipo', 'Clasificación', 'Cantidad', 'Precio', 'Total', 'Cliente / doc.']],
      body: d.ventas.map(v => [
        fechaNum(v.fecha), TIPOS_VENTA[v.tipo] || v.tipo, v.clasificacion || '—',
        fmtNum(v.cantidad, 2) + (v.modalidad === 'peso' ? ` (${fmtNum(v.peso_kg, 2)} kg)` : ''),
        dinero(v.precio_unitario) + (v.modalidad === 'peso' ? '/kg' : '/u'), dinero(v.total),
        [v.cliente, v.documento].filter(Boolean).join(' · ') || '—'
      ]),
      columnStyles: { 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right', fontStyle: 'bold' } }
    });
  } else { doc.setFont('helvetica', 'italic'); doc.setFontSize(8.5); doc.setTextColor(...GRIS); y += 3; doc.text('Sin ventas registradas.', M, y); y += 7; }

  // ---------- Otros costos ----------
  titulo('Otros costos registrados');
  if (d.costos.length){
    tabla({
      head: [['Fecha', 'Categoría', 'Descripción', 'Monto']],
      body: d.costos.map(c => [fechaNum(c.fecha), CATEGORIAS_COSTO[c.categoria] || c.categoria, c.descripcion || '—', dinero(c.monto)]),
      columnStyles: { 3: { halign: 'right', fontStyle: 'bold' } }
    });
  } else { doc.setFont('helvetica', 'italic'); doc.setFontSize(8.5); doc.setTextColor(...GRIS); y += 3; doc.text('Sin otros costos registrados.', M, y); y += 7; }
  doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(...GRIS);
  doc.text('El costo de las aves, del alimento y de las medicinas del inventario se calcula automáticamente.', M, y - 3);

  // ---------- Firmas ----------
  if (y + 30 > H - 18){ doc.addPage(); y = 30; } else y += 18;
  doc.setDrawColor(...GRIS); doc.setLineWidth(0.3);
  const anchoF = 65;
  [['Elaborado por', (leerRolDeCache(usuarioActualEmail) || {}).nombre || ''], ['Revisado / aprobado por', '']].forEach(([et, nombre], i) => {
    const x = i === 0 ? M + 8 : W - M - 8 - anchoF;
    doc.line(x, y, x + anchoF, y);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5); doc.setTextColor(26, 43, 60);
    doc.text(T(nombre || ' '), x + anchoF / 2, y + 4.5, { align: 'center' });
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...GRIS);
    doc.text(T(et), x + anchoF / 2, y + 8.5, { align: 'center' });
  });

  // ---------- Pie de página ----------
  const ahora = new Date();
  const generado = `Generado el ${ahora.toLocaleDateString('es')} a las ${ahora.toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })}`;
  const paginas = doc.getNumberOfPages();
  for (let i = 1; i <= paginas; i++){
    doc.setPage(i);
    doc.setDrawColor(220, 228, 236); doc.setLineWidth(0.3); doc.line(M, H - 12, W - M, H - 12);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(...GRIS);
    doc.text(T(generado + (preliminar ? ' · Documento preliminar: el lote sigue en curso' : '')), M, H - 8);
    doc.text(`Angy — Gestión Avícola · Página ${i} de ${paginas}`, W - M, H - 8, { align: 'right' });
  }
  return doc;
}

// ============================================================
//  PDF DEL REGISTRO DIARIO (los mismos datos de la vista tipo papel, día por día)
// ============================================================
async function descargarRegistroDiarioPDF(){
  const g = loteActual;
  if (!g){ mostrarToast('Primero abre un lote.', 'advertencia'); return; }
  mostrarToast('Preparando el PDF...', 'info', 2500);
  try { await asegurarLibreriaPDF(); }
  catch (e) { mostrarToast('No se pudo preparar el PDF. Revisa tu conexión a internet e inténtalo de nuevo.', 'error', 7000); return; }
  try {
    await cargarRegistrosDelLote(g.id);
    if (empresaDB === null) { try { await cargarEmpresa(); } catch (e) {} }
    const galpon = galponDeLote(g);
    const granja = galpon ? granjas.find(x => x.id === galpon.granjaId) : null;
    const doc = construirPDFRegistroDiario({ g, galpon, granja, empresa: empresaDB || {} });
    const nombre = ['Registro_diario', granja && granja.nombre, galpon && galpon.nombre, 'Lote ' + g.numero, hoyISO()]
      .filter(Boolean).join('_').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9_-]+/g, '_');
    doc.save(nombre + '.pdf');
    mostrarToast('PDF descargado.', 'exito');
  } catch (e) {
    console.error(e);
    mostrarToast('No se pudo generar el PDF: ' + (e.message || e), 'error', 7000);
  }
}

function construirPDFRegistroDiario(d){
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'landscape' });
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), M = 12;
  const AZUL = [15, 76, 129], AZUL_CLARO = [227, 242, 253], GRIS = [96, 110, 125], MORADO = [91, 59, 151];
  const T = textoPDF;
  const { g, galpon, granja, empresa } = d;
  const postura = g.tipo === 'ponedora' || g.tipo === 'reproductora';
  const mixto = sexoDeLote(g) === 'mixto';
  const off = edadIngresoDias(g);
  const entradas = registrosSimple[g.id] || {};
  const semanas = calcularSemanasLote(g);
  const vp = g.ventaPrincipal || null;
  let y = 10;

  // ---------- Encabezado ----------
  let xTexto = M;
  if (empresa.logo){
    try {
      const p = doc.getImageProperties(empresa.logo);
      const k = Math.min(34 / p.width, 18 / p.height);
      doc.addImage(empresa.logo, p.fileType || 'PNG', M, y, p.width * k, p.height * k);
      xTexto = M + p.width * k + 4;
    } catch (e) { console.warn('Logo no válido', e); }
  }
  doc.setTextColor(...AZUL); doc.setFont('helvetica', 'bold'); doc.setFontSize(14);
  doc.text(T(empresa.nombre || 'Angy — Gestión Avícola'), xTexto, y + 6);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(...GRIS);
  doc.text(T([empresa.ruc ? 'RUC: ' + empresa.ruc : '', empresa.direccion || ''].filter(Boolean).join(' · ')), xTexto, y + 11);
  doc.setTextColor(...AZUL); doc.setFont('helvetica', 'bold'); doc.setFontSize(13);
  doc.text('REGISTRO DIARIO DEL LOTE', W - M, y + 6, { align: 'right' });
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(...GRIS);
  doc.text(T(`${granja ? granja.nombre : ''} · ${galpon ? galpon.nombre : ''} · Lote ${g.numero}`), W - M, y + 11, { align: 'right' });
  doc.text(T(g.finalizado ? 'Lote finalizado' : 'Lote en curso — datos al ' + fechaLarga(hoyISO())), W - M, y + 15, { align: 'right' });
  y += 20;
  doc.setDrawColor(...AZUL); doc.setLineWidth(0.6); doc.line(M, y, W - M, y);
  y += 5;

  // ---------- Resumen del lote ----------
  const tot = { mort: 0, salida: 0, cons: 0, sacos: 0, agua: 0, huevos: 0 };
  semanas.forEach(s => { tot.mort += s.mort; tot.salida += s.salida; tot.cons += s.cons; tot.sacos += s.sacos; tot.huevos += s.huevos; });
  Object.values(entradas).forEach(e => { if (!e.soloVentas) tot.agua += num(e.agua); });
  const saldo = saldoAvesHasta(g, hoyISO()).total;
  const avesTexto = (g.numInicialH && g.numInicialM) ? `${fmtNum(g.numInicial, 0)} (${fmtNum(g.numInicialH, 0)} H · ${fmtNum(g.numInicialM, 0)} M)` : fmtNum(g.numInicial, 0);
  const resumen = [
    ['Raza', g.raza || '—', 'Ingreso', fechaLarga(g.fechaIngreso), 'Aves iniciales', avesTexto],
    ['Tipo', nombreTipoLote(g), 'Mortalidad', `${fmtNum(tot.mort, 0)} (${g.numInicial ? fmtNum(100 * tot.mort / g.numInicial, 2) : '—'} %)`, 'Salidas / ventas', fmtNum(tot.salida, 0)],
    ['Saldo actual', fmtNum(saldo, 0), 'Alimento', `${fmtNum(tot.cons, 0)} kg (${fmtNum(tot.sacos, 1)} sacos)`, 'Agua', tot.agua ? fmtNum(tot.agua, 0) + ' L' : '—']
  ];
  if (vp) resumen.push(['Colas', `desde la venta principal del ${fechaCorta(vp)}`, '', '', '', '']);
  doc.autoTable({
    startY: y, theme: 'plain', margin: { left: M, right: M },
    styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 1.2, textColor: [26, 43, 60] },
    columnStyles: { 0: { textColor: GRIS, cellWidth: 26 }, 1: { fontStyle: 'bold', cellWidth: 64 }, 2: { textColor: GRIS, cellWidth: 26 }, 3: { fontStyle: 'bold', cellWidth: 64 }, 4: { textColor: GRIS, cellWidth: 30 }, 5: { fontStyle: 'bold' } },
    body: resumen.map(f => f.map(T))
  });
  y = doc.lastAutoTable.finalY + 4;

  // ---------- Tabla día por día, por semana ----------
  const head = ['Día', 'Fecha', 'Mortalidad', 'Salida', 'Saldo aves', 'Alimento', 'g/ave', 'Agua (L)', 'Peso (g)', 'Unif.'];
  if (postura) head.push('Huevos', 'Postura', 'Peso huevo');
  head.push('Medicina');
  const nCols = head.length;
  const body = [];
  const fechaDia = f => f.toLocaleDateString('es', { weekday: 'short', day: '2-digit', month: 'short' }).replace(/\./g, '');
  semanas.forEach(s => {
    const hayAlgo = s.dias.some(x => x.estado !== 'futuro' || entradas[x.key]);
    if (!hayAlgo) return;
    body.push([{ content: T(`Semana ${s.num + Math.round(off / 7)}`), colSpan: nCols, styles: { fillColor: AZUL_CLARO, textColor: AZUL, fontStyle: 'bold' } }]);
    let sM = 0, sS = 0, sC = 0, sSac = 0, sA = 0, sH = 0;
    s.dias.forEach(x => {
      const diaVida = x.numDia + off;
      const e = entradas[x.key];
      const colas = vp && x.key > vp;
      const etDia = T(`Día ${diaVida}${colas ? ' (colas)' : ''}`);
      if (x.estado === 'guardado' && x.data){
        const r = x.data;
        const huevos = (r.huevoComercial || 0) + (r.huevoFertil || 0) + (r.huevoExtra || 0) + (r.huevoRoto || 0);
        const base = g.tipo === 'reproductora' ? x.saldoH : x.saldoInicio;
        const fila = [
          etDia, T(fechaDia(x.fecha)),
          T(mixto && ((r.mortH || 0) || (r.mortM || 0)) ? `${r.mort || 0} (${r.mortH || 0} H · ${r.mortM || 0} M)` : String(r.mort || 0)),
          fmtNum(r.salida || 0, 0), fmtNum(x.saldoAcumulado, 0),
          (r.consumos && r.consumos.length) ? r.consumos.map(c => T(`${textoCantidadConsumo(c)} ${c.nombre}`)).join('\n') : (num(r.cons) > 0 ? `${fmtNum(r.cons)} kg` : '—'),
          x.saldoInicio > 0 && num(r.cons) > 0 ? fmtNum(num(r.cons) * 1000 / x.saldoInicio, 0) : '—',
          r.agua != null && num(r.agua) > 0 ? fmtNum(r.agua) : '—',
          r.peso ? fmtNum(r.peso, 0) : '—',
          r.uniformidad != null ? fmtNum(r.uniformidad, 0) + ' %' : '—'
        ];
        if (postura) fila.push(huevos ? fmtNum(huevos, 0) : '0', base > 0 ? fmtNum(100 * huevos / base, 1) + ' %' : '—', r.pesoHuevo ? fmtNum(r.pesoHuevo, 1) : '—');
        fila.push(r.medicinas && r.medicinas.length ? r.medicinas.map(m => T(`${m.nombre} ${fmtNum(m.cantidad, 2)} ${(productoPorId(m.producto_id) || {}).unidad_medida || ''}`)).join('\n') : '—');
        body.push(fila);
        sM += r.mort || 0; sS += r.salida || 0; sC += num(r.cons); sSac += sacosDeEntrada(r, 40); sA += num(r.agua); sH += huevos;
      } else if (e && e.soloVentas){
        body.push([etDia, T(fechaDia(x.fecha)), '—', fmtNum(e.salida || 0, 0), fmtNum(x.saldoAcumulado, 0),
          { content: T('Solo venta (sin registro del día)'), colSpan: nCols - 5, styles: { textColor: GRIS, fontStyle: 'italic' } }]);
        sS += e.salida || 0;
      } else if (x.estado === 'hoy' || x.estado === 'atrasado'){
        body.push([etDia, T(fechaDia(x.fecha)), { content: T(x.estado === 'hoy' ? 'Hoy: aún sin registrar' : 'Sin registro'), colSpan: nCols - 2, styles: { textColor: [190, 110, 0], fontStyle: 'italic' } }]);
      }
    });
    const filaTot = [{ content: 'Total semana', colSpan: 2 }, fmtNum(sM, 0), fmtNum(sS, 0), fmtNum(s.saldo, 0),
      sC ? T(`${fmtNum(sSac, 1)} sacos (${fmtNum(sC, 0)} kg)`) : '', '', sA ? fmtNum(sA, 0) : '', s.peso != null ? fmtNum(s.peso, 0) : '', ''];
    if (postura) filaTot.push(sH ? fmtNum(sH, 0) : '', '', '');
    filaTot.push('');
    body.push(filaTot.map(c => typeof c === 'object' ? { ...c, styles: { fontStyle: 'bold', fillColor: [241, 245, 249] } } : { content: c, styles: { fontStyle: 'bold', fillColor: [241, 245, 249] } }));
  });
  const filaFinal = [{ content: 'TOTAL DEL LOTE', colSpan: 2 }, fmtNum(tot.mort, 0), fmtNum(tot.salida, 0), fmtNum(saldo, 0),
    T(`${fmtNum(tot.sacos, 1)} sacos (${fmtNum(tot.cons, 0)} kg)`), '', tot.agua ? fmtNum(tot.agua, 0) : '', '', ''];
  if (postura) filaFinal.push(tot.huevos ? fmtNum(tot.huevos, 0) : '', '', '');
  filaFinal.push('');
  body.push(filaFinal.map(c => ({ ...(typeof c === 'object' ? c : { content: c }), styles: { fontStyle: 'bold', fillColor: AZUL, textColor: 255 } })));

  const anchoMed = postura ? 40 : 52;
  doc.autoTable({
    startY: y, head: [head.map(T)], body,
    margin: { left: M, right: M, bottom: 16, top: 12 },
    styles: { font: 'helvetica', fontSize: 7.8, cellPadding: 1.3, textColor: [26, 43, 60], lineColor: [220, 228, 236], lineWidth: 0.1, valign: 'middle' },
    headStyles: { fillColor: AZUL, textColor: 255, fontStyle: 'bold', fontSize: 7.8 },
    columnStyles: { 0: { cellWidth: 20 }, 1: { cellWidth: 20 }, 5: { cellWidth: postura ? 40 : 50 }, [nCols - 1]: { cellWidth: anchoMed } },
    didParseCell: h => {
      if (h.section === 'body' && h.column.index >= 2 && h.column.index !== 5 && h.column.index !== nCols - 1 && !(h.cell.colSpan > 1)) h.cell.styles.halign = 'center';
      if (h.section === 'body' && typeof h.cell.raw === 'string' && /\(colas\)/.test(h.cell.raw)) h.cell.styles.textColor = MORADO;
    }
  });

  // ---------- Pie de página ----------
  const ahora = new Date();
  const generado = `Generado el ${ahora.toLocaleDateString('es')} a las ${ahora.toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })}`;
  const paginas = doc.getNumberOfPages();
  for (let i = 1; i <= paginas; i++){
    doc.setPage(i);
    doc.setDrawColor(220, 228, 236); doc.setLineWidth(0.3); doc.line(M, H - 10, W - M, H - 10);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(...GRIS);
    doc.text(T(`${generado} · ${granja ? granja.nombre : ''} · ${galpon ? galpon.nombre : ''} · Lote ${g.numero}`), M, H - 6);
    doc.text(`Angy — Gestión Avícola · Página ${i} de ${paginas}`, W - M, H - 6, { align: 'right' });
  }
  return doc;
}

// ============================================================
//  EDITAR LOS DATOS DE UN LOTE EN CURSO (administrador y supervisor)
// ============================================================
let _loteEditando = null;

async function abrirEditarLote(id){
  if (!esStaff()) return;
  const g = lotes.find(x => x.id === id);
  if (!g || g.finalizado) return;
  const { data: fila, error } = await supabaseClient.from('lotes').select('*').eq('id', id).maybeSingle();
  if (error){ mostrarToast('No se pudo leer el lote: ' + mensajeError(error), 'error'); return; }
  const l = fila || {};
  _loteEditando = g;
  const razasMismoTipo = razasDB.filter(r => r.tipo_crianza === (g.tipoCrianza || g.tipo));
  const mixto = sexoDeLote(g) === 'mixto';
  const conEdad = g.tipo === 'ponedora' || g.tipo === 'reproductora';
  const campo = (etiqueta, html) => `<div class="campo"><label>${etiqueta}</label>${html}</div>`;
  document.getElementById('modalTitulo').textContent = `✏️ Datos del lote ${g.numero}`;
  document.getElementById('modalBody').innerHTML = `
    <div class="sub" style="margin-bottom:10px;">Corrige los datos con los que se creó el lote. El cambio queda en la bitácora.</div>
    <div class="fila-campos">
      ${campo('Número de lote', `<input type="number" id="elNumero" min="1" value="${esc(l.numero_lote ?? g.numero)}">`)}
      ${campo('Fecha de ingreso', `<input type="date" id="elFecha" max="${hoyISO()}" value="${esc(l.fecha_ingreso || g.fechaIngreso)}">`)}
    </div>
    <div class="fila-campos">
      ${campo('Raza', `<select id="elRaza">${razasMismoTipo.map(r => `<option value="${r.id}" ${r.id === l.raza_id ? 'selected' : ''}>${esc(r.nombre)}</option>`).join('')}</select>`)}
      ${g.tipo === 'engorde' ? campo('Sexo', `<select id="elSexo" onchange="actualizarCamposEditarLote()">${Object.entries(NOMBRES_SEXO).map(([v, t]) => `<option value="${v}" ${sexoDeLote(g) === v ? 'selected' : ''}>${t}</option>`).join('')}</select>`) : ''}
    </div>
    <div class="fila-campos" id="elAvesUno" style="display:${mixto ? 'none' : 'flex'};">
      ${campo('Aves iniciales', `<input type="number" id="elAves" min="1" value="${g.numInicial}">`)}
    </div>
    <div class="fila-campos" id="elAvesDos" style="display:${mixto ? 'flex' : 'none'};">
      ${campo('Hembras', `<input type="number" id="elHembras" min="0" value="${g.numInicialH}">`)}
      ${campo('Machos', `<input type="number" id="elMachos" min="0" value="${g.numInicialM}">`)}
    </div>
    <div class="fila-campos">
      ${campo('Precio por ave ($)', `<input type="number" id="elPrecio" min="0" step="0.01" value="${l.precio_ave ?? ''}" placeholder="Opcional">`)}
      ${conEdad ? campo('Edad al ingreso (semanas)', `<input type="number" id="elEdad" min="0" max="120" value="${edadIngresoSem(g)}">`) : ''}
    </div>
    <div class="modal-actions">
      <button class="btn-secundario" onclick="cerrarModal()">Cancelar</button>
      <button onclick="guardarEditarLote()">Guardar cambios</button>
    </div>`;
  document.getElementById('modalEdicion').classList.add('active');
}

function actualizarCamposEditarLote(){
  const sexo = document.getElementById('elSexo');
  const mixto = sexo ? sexo.value === 'mixto' : sexoDeLote(_loteEditando) === 'mixto';
  document.getElementById('elAvesUno').style.display = mixto ? 'none' : 'flex';
  document.getElementById('elAvesDos').style.display = mixto ? 'flex' : 'none';
}

async function guardarEditarLote(){
  const g = _loteEditando;
  if (!g || !esStaff()) return;
  const valor = id => { const el = document.getElementById(id); return el ? el.value : ''; };
  const sexoEl = document.getElementById('elSexo');
  const sexo = sexoEl ? sexoEl.value : sexoDeLote(g);
  let h = 0, m = 0;
  if (sexo === 'mixto'){ h = parseInt(valor('elHembras')) || 0; m = parseInt(valor('elMachos')) || 0; }
  else { const n = parseInt(valor('elAves')) || 0; if (sexo === 'machos') m = n; else h = n; }
  const numero = parseInt(valor('elNumero')) || 0;
  const fecha = valor('elFecha');
  if (numero <= 0){ mostrarToast('El número de lote debe ser mayor que cero.', 'advertencia'); return; }
  if (lotes.some(x => x !== g && String(x.galponId) === String(g.galponId) && Number(x.numero) === numero)){
    mostrarToast(`Ya existe el lote ${numero} en este galpón. Cada lote del galpón lleva un número distinto.`, 'advertencia', 6000); return;
  }
  if (!fecha || fecha > hoyISO()){ mostrarToast('La fecha de ingreso no puede estar vacía ni ser futura.', 'advertencia'); return; }
  if (h + m <= 0){ mostrarToast('Ingresa el número de aves.', 'advertencia'); return; }
  if (sexo === 'mixto' && (h <= 0 || m <= 0)){ mostrarToast('En un lote mixto indica cuántas hembras y cuántos machos ingresaron.', 'advertencia'); return; }
  const precio = valor('elPrecio') === '' ? null : parseFloat(valor('elPrecio'));
  if (precio != null && (isNaN(precio) || precio < 0)){ mostrarToast('El precio por ave no es válido.', 'advertencia'); return; }
  const datos = {
    numero_lote: numero, fecha_ingreso: fecha, raza_id: valor('elRaza') ? Number(valor('elRaza')) : undefined,
    sexo, aves_iniciales_h: h, aves_iniciales_m: m, precio_ave: precio
  };
  if (document.getElementById('elEdad')){
    const edad = parseInt(valor('elEdad')) || 0;
    if (edad < 0 || edad > 120){ mostrarToast('La edad al ingreso debe estar entre 0 y 120 semanas.', 'advertencia'); return; }
    datos.edad_ingreso_semanas = edad;
  }
  if (datos.raza_id === undefined) delete datos.raza_id;
  const { error } = await supabaseClient.rpc('editar_lote', { p_lote_id: g.id, p: datos });
  if (error){
    mostrarToast(funcionNoExiste(error) ? 'Primero ejecuta en Supabase el archivo sql/14_editar_lote_y_supervisor_por_granja.sql.' : 'No se pudo guardar: ' + mensajeError(error), 'error', 7000);
    return;
  }
  cerrarModal();
  _loteEditando = null;
  mostrarToast('Datos del lote actualizados.', 'exito');
  await cargarDatosDesdeNube();
  await seleccionarLote(g.id);
}

// ============================================================
//  CONFIGURACIÓN POR SECCIONES
// ============================================================
function mostrarSeccionConfig(seccion){
  if (seccion === 'bitacora') seccion = 'respaldo';   // la bitácora ahora vive junto a la copia de seguridad
  const secciones = [...document.querySelectorAll('.config-seccion')];
  if (!secciones.some(x => x.dataset.seccion === seccion) || (seccion === 'empresas' && !esSuperadmin)) seccion = 'empresa';
  secciones.forEach(x => { x.style.display = x.dataset.seccion === seccion ? 'block' : 'none'; });
  document.querySelectorAll('#selectorConfig button').forEach(b => b.classList.toggle('btn-secundario', b.dataset.seccion !== seccion));
  mostrarBotonActivo('selectorConfig');
  try { localStorage.setItem('angy_seccion_config', seccion); } catch (e) {}
  if (seccion === 'respaldo') renderRespaldo();
  if (seccion === 'empresas') renderEmpresas();
  if (seccion === 'empresa') renderGranjasConfig();
  if (seccion === 'produccion') renderGuiasPropias();
}

// ============================================================
//  ECONOMÍA DE LA GRANJA (dashboard de administrador y supervisor)
// ============================================================
let _turnoEconomiaGranja = 0;

async function cargarEconomiaGranja(){
  const panel = document.getElementById('panelEconomiaGranja');
  if (!panel) return;
  if (!esStaff() || !granjaActual){ panel.style.display = 'none'; return; }
  const turno = ++_turnoEconomiaGranja;
  const idsGalpones = galpones.filter(g => String(g.granjaId) === String(granjaActual.id)).map(g => g.id);
  const deLaGranja = lotes.filter(l => idsGalpones.includes(l.galponId));
  const vigentes = deLaGranja.filter(l => !l.finalizado);
  const cerrados = deLaGranja.filter(l => l.finalizado);
  if (!deLaGranja.length){ panel.style.display = 'none'; return; }
  panel.style.display = 'block';
  const hace12 = new Date(); hace12.setFullYear(hace12.getFullYear() - 1);
  const [resumenes, liqs] = await Promise.all([
    Promise.all(vigentes.map(l => supabaseClient.rpc('resumen_lote', { p_lote_id: l.id }))),
    cerrados.length
      ? supabaseClient.from('liquidaciones').select('lote_id, fecha_cierre, resumen').in('lote_id', cerrados.map(l => l.id)).gte('fecha_cierre', fechaISO(hace12))
      : Promise.resolve({ data: [] })
  ]);
  if (turno !== _turnoEconomiaGranja) return;   // ya se cambió de granja
  const falta = resumenes.find(r => r.error && funcionNoExiste(r.error)) || (liqs.error && funcionNoExiste(liqs.error));
  if (falta){
    document.getElementById('economiaGranjaKpis').innerHTML = '';
    document.getElementById('economiaGranjaDetalle').innerHTML = '<div class="sub">Falta activar costos y ventas: ejecuta en Supabase el archivo <b>sql/08_costos_ventas_liquidacion.sql</b>.</div>';
    return;
  }
  const filas = vigentes.map((l, i) => ({ l, r: resumenes[i].data })).filter(x => x.r);
  const cerradas = (liqs.data || []).filter(x => x.resumen);
  const suma = (arr, f) => arr.reduce((s, x) => s + num(f(x)), 0);
  const invertido = suma(filas, x => x.r.costo_total), vendido = suma(filas, x => x.r.ingreso_total);
  const utilCerr = suma(cerradas, x => x.resumen.utilidad), costoCerr = suma(cerradas, x => x.resumen.costo_total);
  const color = v => v >= 0 ? 'var(--verde)' : 'var(--rojo)';
  document.getElementById('economiaGranjaKpis').innerHTML = `
    <div class="kpi"><div class="label">Invertido en lotes en curso</div><div class="valor">${fmtDinero(invertido)}</div><div class="delta" style="color:var(--texto-secundario);">${filas.length} lote(s)</div></div>
    <div class="kpi"><div class="label">Vendido de lotes en curso</div><div class="valor">${fmtDinero(vendido)}</div></div>
    <div class="kpi"><div class="label">Resultado lotes cerrados</div><div class="valor" style="color:${color(utilCerr)};">${cerradas.length ? fmtDinero(utilCerr) : '—'}</div><div class="delta" style="color:var(--texto-secundario);">${cerradas.length} lote(s) en 12 meses</div></div>
    <div class="kpi"><div class="label">Rentabilidad cerrados</div><div class="valor" style="color:${color(utilCerr)};">${cerradas.length && costoCerr > 0 ? fmtNum(100 * utilCerr / costoCerr, 1) + '%' : '—'}</div><div class="delta" style="color:var(--texto-secundario);">utilidad / costo</div></div>`;
  const nombreGalpon = l => { const g = galponDeLote(l); return g ? g.nombre : 'Galpón'; };
  document.getElementById('economiaGranjaDetalle').innerHTML = filas.length ? `<div class="tabla-scroll"><table>
    <tr><th>Lote en curso</th><th>Días</th><th>Costo acumulado</th><th>Vendido</th><th>Resultado hasta hoy</th><th>Costo por ave viva</th></tr>
    ${filas.map(({ l, r }) => `<tr style="cursor:pointer;" onclick="seleccionarLote(${l.id})">
      <td><b>${esc(nombreGalpon(l))}</b> · Lote ${esc(l.numero)}</td>
      <td>${fmtNum(r.dias, 0)}</td>
      <td>${fmtDinero(r.costo_total)}</td>
      <td>${fmtDinero(r.ingreso_total)}</td>
      <td style="color:${color(num(r.utilidad))};"><b>${fmtDinero(r.utilidad)}</b></td>
      <td>${num(r.saldo_aves) > 0 ? fmtDinero(num(r.costo_total) / num(r.saldo_aves)) : '—'}</td>
    </tr>`).join('')}
  </table></div>
  <div class="sub" style="margin-top:6px;">En un lote en curso el resultado suele ser negativo hasta que se vende: es lo invertido que falta recuperar.</div>` : '<div class="sub">No hay lotes en curso en esta granja.</div>';
  tarjetizarTablas(document.getElementById('economiaGranjaDetalle'));
}

// ============================================================
//  GALPONERO: LO QUE SE HIZO AYER Y EL ALIMENTO SUGERIDO PARA HOY
//  (para que quien reemplace al galponero sepa cuánto suministrar)
// ============================================================
function kgSacoDe(entradas, conDatos){
  let kgSaco = null;
  for (let i = conDatos.length - 1; i >= 0 && !kgSaco; i--){
    const c = (entradas[conDatos[i]].consumos || []).find(x => x.kg_por_saco);
    if (c) kgSaco = num(c.kg_por_saco);
  }
  return kgSaco;
}

// Programa diario de la guía (si la raza lo tiene): alimento y agua por ave para cada día de vida,
// más la densidad y la fase de alimento de la semana
function guiaDelDia(g, dia){
  const semanas = guiaDe(g) && guiaDe(g).semanas;
  if (!semanas || !(dia >= 1)) return null;
  const sem = Math.ceil(dia / 7), f = semanas[sem];
  if (!f) return null;
  const i = (dia - 1) % 7;
  const deLista = v => Array.isArray(v) && v[i] != null && Number(v[i]) > 0 ? Number(v[i]) : null;
  const r = { sem, alimentoG: deLista(f.alimentoDiaG), aguaMl: deLista(f.aguaDiaMl),
    avesM2: Number(f.avesM2) > 0 ? Number(f.avesM2) : null, fase: f.faseAlimento || null };
  return (r.alimentoG || r.aguaMl || r.avesM2 || r.fase) ? r : null;
}

function infoAlimentoHoy(g){
  const entradas = registrosSimple[g.id] || {};
  const hoy = hoyISO();
  const ayer = fechaISO(new Date(new Date(hoy + 'T00:00:00').getTime() - 86400000));
  const claves = Object.keys(entradas).sort();
  // Aves vivas hoy: lo registrado antes de hoy
  let vivas = g.numInicial || 0;
  claves.filter(k => k < hoy).forEach(k => { vivas -= (entradas[k].mort || 0) + (entradas[k].salida || 0); });
  const conDatos = claves.filter(k => k < hoy && !entradas[k].soloVentas);
  const ultimaClave = conDatos[conDatos.length - 1] || null;
  // Guía de la raza: g/ave/día de la semana de vida actual
  const dia = diaDeVida(g, hoy);
  const sem = Math.max(1, Math.ceil(dia / 7));
  const semanas = guiaDe(g) && guiaDe(g).semanas;
  // Promedio diario de cada semana según la guía; se interpola día a día (centro de la semana = día 7s-3)
  const promSemana = s => {
    if (!semanas || !semanas[s] || semanas[s].consumoAcumG == null) return null;
    const previo = s > 1 ? (semanas[s - 1] && semanas[s - 1].consumoAcumG) : 0;
    return previo == null ? null : (semanas[s].consumoAcumG - previo) / 7;
  };
  let gAveGuia = promSemana(sem);
  const delDia = guiaDelDia(g, dia);
  if (delDia && delDia.alimentoG){
    gAveGuia = null;   // el programa diario manda sobre el promedio de la semana
  } else if (gAveGuia != null){
    const p = (dia - (7 * sem - 3)) / 7;
    const vecino = promSemana(p < 0 ? sem - 1 : sem + 1);
    if (vecino != null) gAveGuia += Math.abs(p) * (vecino - gAveGuia);
  }
  // Promedio real de los últimos 3 días con consumo
  let saldo = g.numInicial || 0;
  const porAve = [];
  claves.filter(k => k < hoy).forEach(k => {
    const e = entradas[k];
    const antes = saldo;
    saldo -= (e.mort || 0) + (e.salida || 0);
    if (!e.soloVentas && num(e.cons) > 0 && antes > 0) porAve.push(num(e.cons) * 1000 / antes);
  });
  const ult3 = porAve.slice(-3);
  const gAveReal = ult3.length ? ult3.reduce((a, b) => a + b, 0) / ult3.length : null;
  let kg = null, fuente = '';
  // Programa de alimentación de la guía (reproductoras): g/ave/día de hembras y machos de la semana
  const filaSem = semanas && semanas[sem];
  if (filaSem && Number(filaSem.alimentoHembraG) > 0 && vivas > 0){
    let vivasM = g.numInicialM || 0;
    claves.filter(k => k < hoy).forEach(k => { vivasM -= entradas[k].mortM || 0; });
    vivasM = Math.max(0, Math.min(vivasM, vivas));
    const vivasH = vivas - vivasM;
    const aH = Number(filaSem.alimentoHembraG), aM = Number(filaSem.alimentoMachoG) || aH;
    kg = (vivasH * aH + vivasM * aM) / 1000;
    const ajustes = (typeof seccionesActivas === 'function' ? seccionesActivas(g) : []).filter(x => Number(x.ajuste_alimento_g) && x.aves > 0);
    const kgAjuste = ajustes.reduce((a, x) => a + x.aves * Number(x.ajuste_alimento_g) / 1000, 0);
    kg += kgAjuste;
    fuente = `programa de ${g.raza}, semana ${sem}: hembras ${fmtNum(aH, 0)} g/ave/día${vivasM ? `, machos ${fmtNum(aM, 0)} g/ave/día` : ''}${kgAjuste ? ` (incluye ${kgAjuste > 0 ? '+' : ''}${fmtNum(kgAjuste, 1)} kg del ajuste por secciones)` : ''}`;
    return { ultimaClave, esAyer: ultimaClave === ayer, ultimo: ultimaClave ? entradas[ultimaClave] : null,
      hoyRegistrado: !!(entradas[hoy] && !entradas[hoy].soloVentas), kg, kgSaco: kgSacoDe(entradas, conDatos), fuente, vivas };
  }
  const extras = { delDia, aguaL: delDia && delDia.aguaMl && vivas > 0 ? delDia.aguaMl * vivas / 1000 : null, dia };
  if (delDia && delDia.alimentoG && vivas > 0){
    kg = delDia.alimentoG * vivas / 1000;
    fuente = `según el programa de ${g.raza} para el día ${dia}: ${fmtNum(delDia.alimentoG, 0)} g/ave/día${delDia.fase ? ' (fase ' + delDia.fase + ')' : ''}, para ${fmtNum(vivas, 0)} aves`;
  }
  else if (gAveGuia > 0 && vivas > 0){ kg = gAveGuia * vivas / 1000; fuente = `según la guía de ${g.raza} para ${fmtNum(vivas, 0)} aves`; }
  else if (gAveReal > 0 && vivas > 0){ kg = gAveReal * vivas / 1000; fuente = `según lo que comieron en los últimos ${ult3.length} día(s), para ${fmtNum(vivas, 0)} aves`; }
  // Tamaño del saco: el del último alimento suministrado
  const kgSaco = kgSacoDe(entradas, conDatos);
  return {
    ultimaClave, esAyer: ultimaClave === ayer, ultimo: ultimaClave ? entradas[ultimaClave] : null,
    hoyRegistrado: !!(entradas[hoy] && !entradas[hoy].soloVentas),
    kg, kgSaco, fuente, vivas, ...extras
  };
}

function htmlAyerYSugerido(g, enLote){
  if (!g || g.finalizado) return '';
  const info = infoAlimentoHoy(g);
  const margen = enLote ? 'margin:0 0 12px;' : 'margin:10px 0 0;';
  let ayer;
  if (!info.ultimo){
    ayer = '<div>Todavía no hay días registrados en este lote.</div>';
  } else {
    const d = info.ultimo;
    const alimento = (d.consumos || []).length
      ? d.consumos.map(c => `${esc(textoCantidadConsumo(c))} de ${esc(c.nombre)}`).join('; ')
      : (num(d.cons) > 0 ? `${fmtNum(d.cons)} kg` : 'no se registró');
    const otros = [`Mortalidad: ${fmtNum(d.mort || 0, 0)}`];
    if (d.agua != null && num(d.agua) > 0) otros.push(`Agua: ${fmtNum(d.agua)} L`);
    const huevos = (d.huevoComercial || 0) + (d.huevoFertil || 0) + (d.huevoExtra || 0) + (d.huevoRoto || 0);
    if (g.tipo !== 'engorde' && huevos > 0) otros.push(`Huevos: ${fmtNum(huevos, 0)}`);
    if ((d.medicinas || []).length) otros.push(`Medicinas: ${d.medicinas.map(m => esc(m.nombre)).join(', ')}`);
    ayer = `<div><b>${info.esAyer ? 'Ayer' : 'Último día registrado'} (${esc(fechaCorta(info.ultimaClave))})</b></div>
      <div>Alimento: ${alimento}</div>
      <div>${otros.join(' · ')}</div>`;
  }
  let sugerido = '', corto = '';
  if (info.kg){
    const sacos = info.kgSaco ? Math.round(info.kg / info.kgSaco * 2) / 2 : null;
    const cantidad = sacos
      ? `${fmtNum(sacos, 1)} saco${sacos === 1 ? '' : 's'} de ${fmtNum(info.kgSaco)} kg (≈ ${fmtNum(info.kg, 0)} kg)`
      : `≈ ${fmtNum(info.kg, 0)} kg`;
    corto = sacos ? `sugerido ${fmtNum(sacos, 1)} saco${sacos === 1 ? '' : 's'}` : `sugerido ≈ ${fmtNum(info.kg, 0)} kg`;
    sugerido = `<div style="margin-top:6px; padding-top:6px; border-top:1px solid var(--borde);">
      <b>Alimento sugerido para hoy:</b> ${cantidad}
      <div style="font-size:12px; color:var(--texto-secundario);">Referencia ${esc(info.fuente)}. Ajusta según lo que coman.</div>
    </div>`;
  }
  const dd = info.delDia;
  if (dd && (info.aguaL || dd.avesM2 || (dd.fase && !info.kg))){
    const lineas = [];
    if (dd.fase && !info.kg) lineas.push(`Fase de alimento: <b>${esc(dd.fase)}</b>`);
    if (info.aguaL) lineas.push(`<b>Agua esperada hoy:</b> ≈ ${fmtNum(info.aguaL, 0)} L (${fmtNum(dd.aguaMl, 0)} ml/ave)`);
    if (dd.avesM2 && info.vivas > 0) lineas.push(`<b>Densidad de la semana ${dd.sem}:</b> ${fmtNum(dd.avesM2, 1)} aves/m² → unos <b>${fmtNum(Math.ceil(info.vivas / dd.avesM2), 0)} m²</b> para ${fmtNum(info.vivas, 0)} aves`);
    sugerido += `<div style="margin-top:6px; padding-top:6px; border-top:1px solid var(--borde);">${lineas.map(l => `<div>${l}</div>`).join('')}</div>`;
  }
  const estadoHoy = info.hoyRegistrado ? '<div style="margin-top:6px; color:var(--verde);"><b>✔ Hoy ya está registrado</b></div>' : '';
  if (!enLote) return `<div class="rol-nota" style="${margen} text-align:left;">${ayer}${sugerido}${estadoHoy}</div>`;
  // Dentro del lote: se ve abierto al entrar y se contrae al tocar el título
  return `<details class="rol-nota plegable" open style="${margen} text-align:left;">
    <summary><b>🌾 Ayer y alimento de hoy</b>${corto ? `<span class="solo-cerrado"> · ${esc(corto)}</span>` : ''}<span class="flecha-plegable"></span></summary>
    <div style="margin-top:6px;">${ayer}${sugerido}${estadoHoy}</div>
  </details>`;
}

// ============================================================
//  PESTAÑAS DENTRO DEL LOTE (administrador y supervisor)
// ============================================================
function mostrarPestanaLote(pestana){
  const selector = document.getElementById('selectorLote');
  const envolturas = [...document.querySelectorAll('.pestana-lote')];
  if (!esStaff()){
    // El galponero ve su vista táctil sin pestañas
    if (selector) selector.style.display = 'none';
    envolturas.forEach(x => { x.style.display = 'block'; });
    return;
  }
  const esRepro = loteActual && loteActual.tipo === 'reproductora';
  if (pestana === 'incubacion' && !esRepro) pestana = 'registros';
  if (pestana === 'secciones' && !loteUsaSecciones(loteActual)) pestana = 'registros';
  if (selector) selector.style.display = 'block';
  const btnInc = document.getElementById('btnPestanaIncubacion');
  if (btnInc) btnInc.style.display = esRepro ? '' : 'none';
  const btnSec = document.getElementById('btnPestanaSecciones');
  if (btnSec) btnSec.style.display = loteUsaSecciones(loteActual) ? '' : 'none';
  if (pestana === 'secciones') setTimeout(() => loteActual && dibujarGraficaSecciones(loteActual), 0);
  if (pestana === 'recepcion' && loteActual) abrirPestanaRecepcion(loteActual);
  envolturas.forEach(x => { x.style.display = x.dataset.pestana === pestana ? 'block' : 'none'; });
  document.querySelectorAll('#selectorLote button').forEach(b => b.classList.toggle('btn-secundario', b.dataset.pestana !== pestana));
  mostrarBotonActivo('selectorLote');
}

// Pestañas del inventario
function mostrarPestanaInventario(pestana){
  const envolturas = [...document.querySelectorAll('.pestana-inventario')];
  if (!envolturas.some(x => x.dataset.pestana === pestana)) pestana = 'existencias';
  envolturas.forEach(x => { x.style.display = x.dataset.pestana === pestana ? 'block' : 'none'; });
  document.querySelectorAll('#selectorInventario button').forEach(b => b.classList.toggle('btn-secundario', b.dataset.pestana !== pestana));
  mostrarBotonActivo('selectorInventario');
}

// ============================================================
//  GALPONES: el historial, el detalle de un lote cerrado y los formularios
//  se abren en lugar de la lista (con "← Volver a la lista de galpones")
// ============================================================
const SUBVISTAS_GALPONES = ['panelNuevoGalpon', 'panelLotesCerrados', 'panelDetalleCerrado', 'panelNuevoLote'];

function sincronizarVistaGalpones(){
  const abierta = SUBVISTAS_GALPONES.some(id => { const el = document.getElementById(id); return el && el.style.display !== 'none'; });
  const lista = document.getElementById('panelListaGalpones');
  const volver = document.getElementById('volverListaGalpones');
  if (lista) lista.style.display = abierta ? 'none' : 'block';
  if (volver) volver.style.display = abierta ? 'block' : 'none';
}

function cerrarSubvistasGalpones(){
  SUBVISTAS_GALPONES.forEach(id => { const el = document.getElementById(id); if (el) el.style.display = 'none'; });
  sincronizarVistaGalpones();
}

(function vigilarSubvistasGalpones(){
  if (typeof MutationObserver === 'undefined') return;
  const obs = new MutationObserver(sincronizarVistaGalpones);
  SUBVISTAS_GALPONES.forEach(id => { const el = document.getElementById(id); if (el) obs.observe(el, { attributes: true, attributeFilter: ['style'] }); });
})();

// En el celular las pestañas se deslizan: deja visible la pestaña activa
function mostrarBotonActivo(selectorId){
  const fila = document.querySelector('#' + selectorId + ' .selector-pestanas');
  const activo = fila && fila.querySelector('button:not(.btn-secundario)');
  if (!fila || !activo || fila.scrollWidth <= fila.clientWidth) return;
  fila.scrollLeft = Math.max(0, activo.offsetLeft - fila.offsetLeft - 12);
}

// Al recuperar la conexión, subir lo pendiente
window.addEventListener('online', () => {
  if (!usuarioActualEmail) return;
  mostrarToast('Conexión recuperada. Iniciando sincronización...', 'info');
  sincronizarPendientes();
});

// Exponer las funciones que usa el HTML
// ============================================================
//  SECCIONES DEL LOTE (levante de reproductoras y ponedoras)
//  Grandes, Pequeñas y Recuperación: pesaje por conteo (cuadro de 20 g),
//  sugerencia de traspasos entre secciones y ajuste de alimento por sección.
// ============================================================
const TIPOS_SECCION = { grandes: 'Grandes', pequenas: 'Pequeñas', recuperacion: 'Recuperación', otra: 'Otra' };
const PCT_MUESTRA_SECCION = 10;      // se pesa el 10 % de cada sección
const DIAS_ENTRE_PESAJES = 15;       // pesaje de secciones cada 15 días
const ANCHO_CLASE = 20;              // filas del cuadro de 20 en 20 g
let seccionesPorLote = {};           // loteId → { secciones, pesajes, traspasos, error }
let _pesaje = null;                  // cuadro de pesaje abierto
let _chartSecciones = null;

function loteUsaSecciones(g){
  return !!(g && !g.finalizado && (g.tipo === 'reproductora' || g.tipo === 'ponedora'));
}
function datosSecciones(g){ return (g && seccionesPorLote[g.id]) || null; }
function seccionesActivas(g){
  const d = datosSecciones(g);
  return d ? d.secciones.filter(s => s.activa !== false) : [];
}
function pesajesDe(g, secId){
  const d = datosSecciones(g);
  return d ? d.pesajes.filter(p => String(p.seccion_id) === String(secId)) : [];
}
function ultimoPesajeDe(g, secId){
  const l = pesajesDe(g, secId);
  return l.length ? l[l.length - 1] : null;
}
function avesVivasLote(g){
  const ents = registrosSimple[g.id] || {};
  return Object.values(ents).reduce((v, e) => v - (e.mort || 0) - (e.salida || 0), g.numInicial || 0);
}
function pesoObjetivoLote(g, fecha){
  const guia = guiaDe(g);
  if (!guia || !guia.semanas || !esFechaCalculable(g.fechaIngreso)) return null;
  const fila = guia.semanas[Math.ceil(diaDeVida(g, fecha || hoyISO()) / 7)];
  return fila && Number(fila.pesoEsperadoG) > 0 ? Number(fila.pesoEsperadoG) : null;
}
function diasEntre(a, b){ return Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 86400000); }
function nombreSeccion(g, id){
  const d = datosSecciones(g);
  const s = d && d.secciones.find(x => String(x.id) === String(id));
  return s ? s.nombre : '—';
}
function claseTipoSeccion(tipo){ return 'seccion-' + (TIPOS_SECCION[tipo] ? tipo : 'otra'); }
function muestraMeta(aves){ return Math.max(1, Math.ceil((aves || 0) * PCT_MUESTRA_SECCION / 100)); }

// Promedio, CV y uniformidad (±10 %) de un conteo por clases {"420": 5, ...}
function estadisticaConteo(conteo, ancho = ANCHO_CLASE){
  let n = 0, s = 0;
  const clases = Object.keys(conteo || {}).map(Number).filter(k => Number(conteo[k]) > 0);
  clases.forEach(k => { const c = Number(conteo[k]); n += c; s += (k + ancho / 2) * c; });
  if (!n) return null;
  const prom = s / n;
  let sq = 0, dentro = 0;
  clases.forEach(k => {
    const c = Number(conteo[k]), x = k + ancho / 2;
    sq += c * (x - prom) ** 2;
    if (x >= prom * 0.9 && x <= prom * 1.1) dentro += c;
  });
  return { n, promedio: prom, cv: n > 1 ? Math.sqrt(sq / (n - 1)) / prom * 100 : null, uniformidad: dentro / n * 100 };
}
// Fracción de la muestra que cumple una condición sobre el peso (centro de la clase)
function fraccionConteo(p, cond){
  let n = 0, m = 0;
  const ancho = Number(p.ancho_clase) || ANCHO_CLASE;
  Object.keys(p.conteo || {}).forEach(k => {
    const c = Number(p.conteo[k]);
    if (!(c > 0)) return;
    n += c;
    if (cond(Number(k) + ancho / 2)) m += c;
  });
  return n ? m / n : 0;
}
// Peso por debajo del cual queda la fracción indicada de la muestra (interpolando dentro de la clase)
function pesoPercentil(p, frac){
  const ancho = Number(p.ancho_clase) || ANCHO_CLASE;
  const clases = Object.keys(p.conteo || {}).map(Number).filter(k => Number(p.conteo[k]) > 0).sort((a, b) => a - b);
  const n = clases.reduce((a, k) => a + Number(p.conteo[k]), 0);
  if (!n) return Number(p.promedio_g) || 0;
  const meta = Math.max(0, Math.min(1, frac)) * n;
  let acum = 0;
  for (const k of clases){
    const c = Number(p.conteo[k]);
    if (acum + c >= meta) return k + ancho * ((meta - acum) / c);
    acum += c;
  }
  return clases[clases.length - 1] + ancho;
}
function redondearAves(x){ return x >= 20 ? Math.round(x / 5) * 5 : Math.round(x); }
function redondear10(x){ return Math.round(x / 10) * 10; }

// CV y uniformidad de todo el lote: últimos pesajes de cada sección, ponderados por sus aves
function uniformidadGlobalSecciones(g){
  const secs = seccionesActivas(g);
  let total = 0, suma = 0;
  const puntos = [];
  secs.forEach(s => {
    const p = ultimoPesajeDe(g, s.id);
    if (!p || diasEntre(p.fecha, hoyISO()) > 21 || !(s.aves > 0)) return;
    const ancho = Number(p.ancho_clase) || ANCHO_CLASE;
    const peso = s.aves / Number(p.n);
    Object.keys(p.conteo || {}).forEach(k => {
      const c = Number(p.conteo[k]);
      if (c > 0){ puntos.push([Number(k) + ancho / 2, c * peso]); total += c * peso; suma += (Number(k) + ancho / 2) * c * peso; }
    });
  });
  if (!total) return null;
  const prom = suma / total;
  let sq = 0, dentro = 0;
  puntos.forEach(([x, w]) => { sq += w * (x - prom) ** 2; if (x >= prom * 0.9 && x <= prom * 1.1) dentro += w; });
  return { promedio: prom, cv: Math.sqrt(sq / total) / prom * 100, uniformidad: dentro / total * 100 };
}

// Traspasos sugeridos a partir del último pesaje de cada sección
// Último movimiento entre dos secciones desde una fecha (en cualquier sentido, o solo de a → b)
function movimientoDesde(g, a, b, fecha, soloIda){
  const d = datosSecciones(g);
  if (!d) return null;
  const l = d.traspasos.filter(t => t.fecha >= fecha && (
    (String(t.desde_id) === String(a) && String(t.hacia_id) === String(b)) ||
    (!soloIda && String(t.desde_id) === String(b) && String(t.hacia_id) === String(a))));
  return l.length ? l[l.length - 1] : null;
}

function sugerenciasTraspaso(g){
  const secs = seccionesActivas(g);
  const G = secs.find(s => s.tipo === 'grandes'), P = secs.find(s => s.tipo === 'pequenas'), R = secs.find(s => s.tipo === 'recuperacion');
  const out = { lineas: [], traspasos: [] };
  if (!G || !P) return out;
  const pg = ultimoPesajeDe(g, G.id), pp = ultimoPesajeDe(g, P.id);
  if (!pg || !pp){ out.lineas.push(`Pesa ${!pg ? G.nombre : P.nombre} para calcular los traspasos.`); return out; }
  if (Math.abs(diasEntre(pg.fecha, pp.fecha)) > 7) out.lineas.push('Los últimos pesajes de Grandes y Pequeñas tienen más de una semana de diferencia: conviene pesarlas en la misma ronda.');
  const mg = Number(pg.promedio_g), mp = Number(pp.promedio_g);
  const dif = (mg - mp) / mg * 100;
  if (dif < 3){
    out.parejas = true;
    out.lineas.push(`${G.nombre} y ${P.nombre} ya están parejas (diferencia de ${fmtNum(Math.max(dif, 0), 1)} %). No hace falta intercambiar aves; puedes igualar su alimento.`);
  } else {
    const corte = (mg + mp) / 2;
    const fG = fraccionConteo(pg, x => x < mg * 0.9 && x <= corte);
    const fP = fraccionConteo(pp, x => x > mp * 1.1 && x >= corte);
    // Intercambio de la misma cantidad en los dos sentidos: cada sección conserva sus aves (densidad).
    // Se toma la cantidad mayor de aves fuera de rango, y se pasan las más livianas de Grandes
    // y las más pesadas de Pequeñas.
    const n = Math.min(redondearAves(Math.max(fG * G.aves, fP * P.aves)), G.aves, P.aves);
    const rondaGP = pg.fecha > pp.fecha ? pg.fecha : pp.fecha;
    const hecho = movimientoDesde(g, G.id, P.id, rondaGP);
    if (n > 0 && hecho){
      out.lineas.push(`Ya registraste el intercambio de esta ronda (${fmtNum(hecho.aves, 0)} aves el ${fechaCorta(hecho.fecha)}). La próxima sugerencia sale del siguiente pesaje.`);
    } else if (n > 0){
      const corteG = pesoPercentil(pg, n / G.aves), corteP = pesoPercentil(pp, 1 - n / P.aves);
      out.traspasos.push({ intercambio: true, desde: G, hacia: P, aves: n, pct: Math.max(fG, fP) * 100,
        regla: `de ${G.nombre}, las ${fmtNum(n, 0)} más livianas (menos de ${fmtNum(redondear10(corteG), 0)} g); de ${P.nombre}, las ${fmtNum(n, 0)} más pesadas (más de ${fmtNum(redondear10(corteP), 0)} g)` });
    }
    if (!out.traspasos.length && !hecho) out.lineas.push('Cada sección tiene sus aves dentro de su rango: no hay traspasos que hacer en esta ronda.');
  }
  // Recuperación: las que ya alcanzaron a las pequeñas vuelven
  const pr = R ? ultimoPesajeDe(g, R.id) : null;
  if (R && pr && R.aves > 0){
    const fR = fraccionConteo(pr, x => x >= mp * 0.9);
    const aR = redondearAves(fR * R.aves);
    if (aR > 0 && !movimientoDesde(g, R.id, P.id, pr.fecha, true)) out.traspasos.push({ desde: R, hacia: P, aves: aR, pct: fR * 100,
      regla: `las que pesen ${fmtNum(redondear10(mp * 0.9), 0)} g o más (ya alcanzaron a ${P.nombre})` });
  }
  // Pequeñas muy livianas: revisar a ojo si van a Recuperación
  if (R){
    const fMuy = fraccionConteo(pp, x => x < mp * 0.8);
    const aMuy = redondearAves(fMuy * P.aves);
    if (aMuy > 0) out.lineas.push(`En ${P.nombre}, cerca de ${fmtNum(aMuy, 0)} aves pesan menos de ${fmtNum(redondear10(mp * 0.8), 0)} g (−20 %): revisa si deben ir a ${R.nombre}.`);
  }
  return out;
}

// Mensajes para el copiloto (uniformidad, guía y CV a las 20 semanas)
function mensajesSeccionesCopiloto(g){
  const msgs = [];
  if (!g || (g.tipo !== 'reproductora' && g.tipo !== 'ponedora')) return msgs;
  const secs = seccionesActivas(g);
  secs.forEach(s => {
    const p = ultimoPesajeDe(g, s.id);
    if (!p || diasEntre(p.fecha, hoyISO()) > 21) return;
    if (p.uniformidad != null && Number(p.uniformidad) < 80)
      msgs.push({ nivel: 'atencion', texto: `${s.nombre}: uniformidad ${fmtNum(Number(p.uniformidad), 0)} % en el pesaje del ${fechaCorta(p.fecha)} (meta 80 % o más).` });
    const obj = Number(p.peso_objetivo_g) || pesoObjetivoLote(g, p.fecha);
    if (obj && s.tipo === 'pequenas' && Number(p.promedio_g) < obj * 0.9)
      msgs.push({ nivel: 'atencion', texto: `${s.nombre} va ${fmtNum((1 - Number(p.promedio_g) / obj) * 100, 0)} % bajo la guía (${fmtNum(Number(p.promedio_g), 0)} g contra ${fmtNum(obj, 0)} g): conviene subir unos gramos su ración.` });
    if (obj && s.tipo === 'grandes' && Number(p.promedio_g) > obj * 1.1)
      msgs.push({ nivel: 'atencion', texto: `${s.nombre} va ${fmtNum((Number(p.promedio_g) / obj - 1) * 100, 0)} % sobre la guía (${fmtNum(Number(p.promedio_g), 0)} g contra ${fmtNum(obj, 0)} g): conviene restringir un poco su ración.` });
  });
  const sug = sugerenciasTraspaso(g);
  if (sug.traspasos.length)
    msgs.push({ nivel: 'atencion', texto: `Hay aves por pasar entre secciones (${sug.traspasos.map(t => t.intercambio ? `intercambiar ${fmtNum(t.aves, 0)} entre ${t.desde.nombre} y ${t.hacia.nombre}` : `${fmtNum(t.aves, 0)} de ${t.desde.nombre} a ${t.hacia.nombre}`).join('; ')}). Detalle en la pestaña Secciones.` });

  // CV del lote cerca de la semana 20 (regla del manual Ross de reproductoras)
  const semana = semanaDeGalpon(g);
  if (g.tipo === 'reproductora' && semana >= 18 && semana <= 22){
    let est = uniformidadGlobalSecciones(g);
    if (!est){
      const ents = registrosSimple[g.id] || {};
      const conMuestra = Object.keys(ents).sort().map(k => ents[k]).filter(e => (e.pesosMuestra || []).length >= 10);
      const m = conMuestra.length ? calcularMuestra(conMuestra[conMuestra.length - 1].pesosMuestra) : null;
      if (m && m.cv != null) est = { cv: m.cv, uniformidad: m.uniformidad };
    }
    if (est && est.cv > 8)
      msgs.push({ nivel: 'atencion', texto: `CV del lote ${fmtNum(est.cv, 1)} % en la semana ${semana} (meta 8 % o menos, uniformidad 80 % o más). Si la parvada no es uniforme, el manual Ross recomienda retrasar 1 a 2 semanas la estimulación de luz.` });
    else if (est)
      msgs.push({ nivel: 'ok', texto: `CV del lote ${fmtNum(est.cv, 1)} % en la semana ${semana}: parvada uniforme para la estimulación de luz (desde la semana 21).` });
  }
  return msgs;
}

// Recordatorio de pesaje cada 15 días (para "Para hoy" y la agenda)
function recordatorioPesajeSecciones(g){
  const secs = seccionesActivas(g);
  if (!loteUsaSecciones(g) || !secs.length) return null;
  const d = datosSecciones(g);
  const ultimo = d.pesajes.length ? d.pesajes[d.pesajes.length - 1].fecha : null;
  const base = ultimo || (secs.map(s => s.creado_en).filter(Boolean).sort()[0] || '').slice(0, 10);
  const hace = base ? diasEntre(base, hoyISO()) : DIAS_ENTRE_PESAJES;
  const falta = DIAS_ENTRE_PESAJES - hace;
  const texto = `Pesaje de secciones: pesar el ${PCT_MUESTRA_SECCION} % de cada una (${secs.filter(s => s.aves > 0).map(s => `${s.nombre} ~${fmtNum(muestraMeta(s.aves), 0)}`).join(', ')})${ultimo ? ` · último: ${fechaCorta(ultimo)}` : ''}`;
  if (falta <= 0) return { nivel: 'atencion', cuando: 'Hoy', orden: 0, texto };
  if (falta === 1) return { nivel: 'ok', cuando: 'Mañana', orden: 1, texto };
  if (falta <= 3) return { nivel: 'ok', cuando: `En ${falta} días`, orden: falta, texto };
  return null;
}

async function cargarSecciones(g){
  const panel = document.getElementById('panelSecciones');
  const btn = document.getElementById('btnPestanaSecciones');
  if (!loteUsaSecciones(g)){
    if (panel) panel.style.display = 'none';
    if (btn) btn.style.display = 'none';
    const t = document.getElementById('seccionesTactil');
    if (t) t.innerHTML = '';
    actualizarPestanaSeccionesTactil(false);
    return;
  }
  if (btn) btn.style.display = esStaff() ? '' : 'none';
  try {
    const [s, p, t] = await Promise.all([
      supabaseClient.from('secciones_lote').select('*').eq('lote_id', g.id).order('orden'),
      supabaseClient.from('pesajes_seccion').select('*').eq('lote_id', g.id).order('fecha').order('id'),
      supabaseClient.from('traspasos_seccion').select('*').eq('lote_id', g.id).order('fecha').order('id')
    ]);
    const err = s.error || p.error || t.error;
    seccionesPorLote[g.id] = err
      ? { error: err, secciones: [], pesajes: [], traspasos: [] }
      : { secciones: s.data || [], pesajes: p.data || [], traspasos: t.data || [] };
  } catch (e) {
    seccionesPorLote[g.id] = { error: e, secciones: [], pesajes: [], traspasos: [] };
  }
  if (loteActual !== g) return;
  renderSecciones();
  if (rolActual === 'galponero') renderParaHoyGalponero();
  else renderCopilotoLote();
}

function renderSecciones(){
  const g = loteActual;
  const panel = document.getElementById('panelSecciones');
  const tactil = document.getElementById('seccionesTactil');
  if (!g || !loteUsaSecciones(g)){
    if (panel) panel.style.display = 'none';
    if (tactil) tactil.innerHTML = '';
    return;
  }
  if (esStaff()){
    if (tactil) tactil.innerHTML = '';
    if (panel){ panel.style.display = 'block'; document.getElementById('contenidoSecciones').innerHTML = htmlPanelSecciones(g); dibujarGraficaSecciones(g); }
  } else {
    if (panel) panel.style.display = 'none';
    if (tactil) tactil.innerHTML = htmlSeccionesTactil(g);
    actualizarPestanaSeccionesTactil(!!(tactil && tactil.innerHTML));
  }
}

function htmlTarjetaSeccion(g, s){
  const p = ultimoPesajeDe(g, s.id);
  const aj = Number(s.ajuste_alimento_g) || 0;
  const filaG = guiaDe(g) && guiaDe(g).semanas && esFechaCalculable(g.fechaIngreso) ? guiaDe(g).semanas[Math.ceil(diaDeVida(g, hoyISO()) / 7)] : null;
  const aGuia = filaG && Number(filaG.alimentoHembraG) > 0 ? Number(filaG.alimentoHembraG) : null;
  let pesaje = '<div class="sub" style="margin:4px 0 0;">Sin pesajes todavía</div>';
  if (p){
    const obj = Number(p.peso_objetivo_g) || pesoObjetivoLote(g, p.fecha);
    const vsGuia = obj ? (Number(p.promedio_g) / obj - 1) * 100 : null;
    pesaje = `<div class="seccion-prom">${fmtNum(Number(p.promedio_g), 0)} g${vsGuia != null ? ` <span class="${Math.abs(vsGuia) <= 5 ? 'txt-ok' : 'txt-atencion'}">${vsGuia >= 0 ? '+' : ''}${fmtNum(vsGuia, 0)} % guía</span>` : ''}</div>
      <div class="seccion-meta">CV ${p.cv != null ? fmtNum(Number(p.cv), 1) + ' %' : '—'} · U ${fmtNum(Number(p.uniformidad), 0)} % · ${fmtNum(p.n, 0)} aves · ${fechaCorta(p.fecha)}</div>`;
  }
  return `<div class="tarjeta-seccion ${claseTipoSeccion(s.tipo)}">
    <div class="seccion-cab"><b>${esc(s.nombre)}</b><span>${fmtNum(s.aves, 0)} aves</span></div>
    ${pesaje}
    ${aGuia
      ? `<div class="seccion-alimento">🌾 <b>${fmtNum(aGuia + aj, 1)} g/ave/día</b> <span>(guía ${fmtNum(aGuia, 0)}${aj ? ` ${aj > 0 ? '+' : '−'} ${fmtNum(Math.abs(aj), 1)}` : ''}) ≈ ${fmtNum((aGuia + aj) * s.aves / 1000, 1)} kg/día</span></div>`
      : (aj ? `<div class="seccion-alimento">🌾 ${aj > 0 ? '+' : ''}${fmtNum(aj, 1)} g/ave/día <span>(${aj > 0 ? '+' : ''}${fmtNum(aj * s.aves / 1000, 1)} kg/día)</span></div>` : '')}
  </div>`;
}

function htmlSugerencias(g){
  const sug = sugerenciasTraspaso(g);
  if (!sug.traspasos.length && !sug.lineas.length) return '';
  const filas = sug.traspasos.map((t, i) => `<div class="fila-sugerencia">
      ${t.intercambio
        ? `<div>⇄ Intercambiar <b>${fmtNum(t.aves, 0)} aves</b> entre <b>${esc(t.desde.nombre)}</b> y <b>${esc(t.hacia.nombre)}</b>: ${esc(t.regla)}. <span class="sub">Cada sección queda con las mismas aves.</span></div>`
        : `<div>↔ Pasar <b>${fmtNum(t.aves, 0)} aves</b> de <b>${esc(t.desde.nombre)}</b> a <b>${esc(t.hacia.nombre)}</b>: ${esc(t.regla)} <span class="sub">(${fmtNum(t.pct, 0)} % de la muestra)</span></div>`}
      <button type="button" class="btn-secundario btn-chico" onclick="abrirTraspaso(${i})">Registrar</button>
    </div>`).join('');
  return `<div class="rol-nota sugerencias-secciones"><b>Sugerencia del último pesaje</b>${filas}${sug.lineas.map(l => `<div style="margin-top:6px;">${esc(l)}</div>`).join('')}</div>`;
}

// Un intercambio son dos traspasos iguales y opuestos del mismo día: en el historial se muestran como uno
function agruparIntercambios(lista){
  const usados = new Set(), out = [];
  lista.forEach((t, i) => {
    if (usados.has(i)) return;
    const j = lista.findIndex((u, k) => k !== i && !usados.has(k) && u.fecha === t.fecha && u.aves === t.aves &&
      String(u.desde_id) === String(t.hacia_id) && String(u.hacia_id) === String(t.desde_id));
    if (j >= 0){ usados.add(i); usados.add(j); out.push({ ...t, intercambio: true }); }
    else { usados.add(i); out.push(t); }
  });
  return out;
}

function htmlPanelSecciones(g){
  const d = datosSecciones(g);
  if (!d) return '<div class="sub">Cargando…</div>';
  if (d.error){
    return funcionNoExiste(d.error) || /secciones_lote|pesajes_seccion|traspasos_seccion/.test(String(d.error.message || ''))
      ? '<div class="sub">Falta activar esta función: ejecuta en Supabase el archivo <b>sql/18_secciones_y_clasificacion.sql</b>.</div>'
      : `<div class="sub">No se pudo cargar: ${esc(mensajeError(d.error))}</div>`;
  }
  const secs = seccionesActivas(g);
  if (!secs.length){
    return `<div class="sub">Divide el lote en secciones para trabajar la uniformidad durante el levante: al inicio se reparten las aves por número en <b>Grandes</b> y <b>Pequeñas</b> (y las que se ven muy pequeñas o lastimadas en <b>Recuperación</b>). Cada ${DIAS_ENTRE_PESAJES} días se pesa el ${PCT_MUESTRA_SECCION} % de cada sección en el cuadro de conteo y Angy calcula cuántas aves pasar entre secciones.</div>
      <div class="botones-fila"><button onclick="abrirEditarSecciones()">⚖️ Organizar en secciones</button></div>`;
  }
  const vivas = avesVivasLote(g);
  const suma = secs.reduce((a, s) => a + (s.aves || 0), 0);
  const glob = uniformidadGlobalSecciones(g);
  const rec = recordatorioPesajeSecciones(g);
  const historial = [
    ...d.pesajes.map(p => ({ fecha: p.fecha, id: p.id, orden: 1, html: `⚖️ <b>${esc(nombreSeccion(g, p.seccion_id))}</b>: ${fmtNum(p.n, 0)} aves · ${fmtNum(Number(p.promedio_g), 0)} g · CV ${p.cv != null ? fmtNum(Number(p.cv), 1) + ' %' : '—'} · U ${fmtNum(Number(p.uniformidad), 0)} %`, borrar: p.id })),
    ...agruparIntercambios(d.traspasos).map(t => ({ fecha: t.fecha, id: t.id, orden: 0, html: t.intercambio
      ? `⇄ Intercambio de ${fmtNum(t.aves, 0)} aves entre <b>${esc(nombreSeccion(g, t.desde_id))}</b> y <b>${esc(nombreSeccion(g, t.hacia_id))}</b>${t.motivo ? ` <span class="sub">· ${esc(t.motivo)}</span>` : ''}`
      : `↔ ${fmtNum(t.aves, 0)} aves de <b>${esc(nombreSeccion(g, t.desde_id))}</b> a <b>${esc(nombreSeccion(g, t.hacia_id))}</b>${t.motivo ? ` <span class="sub">· ${esc(t.motivo)}</span>` : ''}` }))
  ].sort((a, b) => (b.fecha.localeCompare(a.fecha)) || (b.orden - a.orden) || (b.id - a.id)).slice(0, 20);
  return `
    <div class="botones-fila acciones-secciones">
      <button onclick="abrirPesajeSeccion()">⚖️ Pesar sección</button>
      <button class="btn-secundario" onclick="abrirTraspaso()">⇄ Intercambio</button>
      <button class="btn-secundario" onclick="abrirEditarSecciones()">✏️ Editar</button>
    </div>
    ${rec && rec.cuando === 'Hoy' ? `<div class="rol-nota" style="background:var(--amarillo-suave); border-color:var(--amarillo); margin-top:12px;">📋 Toca el pesaje de secciones (cada ${DIAS_ENTRE_PESAJES} días).</div>` : ''}
    <div class="grid-secciones">${secs.map(s => htmlTarjetaSeccion(g, s)).join('')}</div>
    <div class="sub" style="margin-top:8px;">
      ${glob ? `Todo el lote: <b>${fmtNum(glob.promedio, 0)} g</b> · CV <b>${fmtNum(glob.cv, 1)} %</b> · uniformidad <b>${fmtNum(glob.uniformidad, 0)} %</b> (ponderado por las aves de cada sección). ` : ''}
      Suma de secciones: <b>${fmtNum(suma, 0)}</b> aves${suma !== vivas ? ` · aves vivas del lote: <b>${fmtNum(vivas, 0)}</b> (diferencia ${fmtNum(suma - vivas, 0)}: corrige los conteos en ✏️ Editar)` : ''}.
    </div>
    ${htmlSugerencias(g)}
    ${d.pesajes.length ? `<div class="seccion-titulo">Peso corporal y %CV por edad</div><div class="grafica-secciones"><canvas id="chartSecciones"></canvas></div>
      <div class="sub">Como en el manual Ross: la curva amarilla es el objetivo de la guía; la naranja, el peso real del lote (todas las secciones, ponderado por sus aves); las punteadas, cada sección; la roja, el %CV del lote, que debe quedar bajo la línea gris del 8 %. Toca la leyenda para mostrar u ocultar una línea.</div>` : ''}
    ${historial.length ? `<div class="seccion-titulo">Historial</div>${historial.map(h => `<div class="fila-historial-seccion"><span class="fecha">${fechaCorta(h.fecha)}</span><span class="txt">${h.html}</span>${h.borrar ? `<button type="button" class="btn-icono-borrar" title="Borrar pesaje" onclick="borrarPesajeSeccion(${h.borrar})">✕</button>` : ''}</div>`).join('')}` : ''}`;
}

// Galponero: las secciones van en su propia pestaña, después de "Otros"
function actualizarPestanaSeccionesTactil(hay){
  const tabs = document.getElementById('tabsTareasTactil');
  if (!tabs) return;
  let btn = document.getElementById('tabBtnSecciones');
  if (hay && !btn){
    btn = document.createElement('button');
    btn.className = 'tab-tactil'; btn.id = 'tabBtnSecciones'; btn.textContent = 'Secciones';
    btn.onclick = () => cambiarTareaTactil('secciones');
    tabs.appendChild(btn);
  } else if (!hay && btn){
    if (tareaActivaTactil === 'secciones') cambiarTareaTactil('consumo');
    btn.remove();
  }
}

function htmlSeccionesTactil(g){
  const d = datosSecciones(g);
  const secs = seccionesActivas(g);
  if (!d || d.error || !secs.length) return '';
  const corto = secs.map(s => `${s.nombre} ${fmtNum(s.aves, 0)}`).join(' · ');
  return `<div class="secciones-tactil">
    <div class="grid-secciones">${secs.map(s => htmlTarjetaSeccion(g, s)).join('')}</div>
    ${htmlSugerencias(g)}
    <div class="botones-fila" style="margin-top:10px;">
      <button type="button" onclick="abrirPesajeSeccion()">⚖️ Pesar sección</button>
      <button type="button" class="btn-secundario" onclick="abrirTraspaso()">⇄ Intercambio</button>
    </div>
  </div>`;
}

// Rondas de pesaje: los pesajes hechos con 4 días o menos de diferencia son una misma ronda
function rondasDePesaje(g){
  const d = datosSecciones(g);
  if (!d) return [];
  const rondas = [];
  d.pesajes.slice().sort((a, b) => a.fecha.localeCompare(b.fecha)).forEach(p => {
    const r = rondas[rondas.length - 1];
    if (r && diasEntre(r.inicio, p.fecha) <= 4){ r.pesajes.push(p); r.fecha = p.fecha; }
    else rondas.push({ inicio: p.fecha, fecha: p.fecha, pesajes: [p] });
  });
  // Peso, CV y uniformidad de todo el lote en cada ronda, ponderados por las aves de cada sección
  rondas.forEach(r => {
    let total = 0, suma = 0; const pts = [];
    const ultimos = {};
    r.pesajes.forEach(p => { ultimos[p.seccion_id] = p; });
    Object.values(ultimos).forEach(p => {
      const aves = Number(p.aves_seccion) || Number(p.n);
      const w = aves / Number(p.n), ancho = Number(p.ancho_clase) || ANCHO_CLASE;
      Object.keys(p.conteo || {}).forEach(k => { const c = Number(p.conteo[k]); if (c > 0){ const x = Number(k) + ancho / 2; pts.push([x, c * w]); total += c * w; suma += x * c * w; } });
    });
    if (!total) return;
    const prom = suma / total;
    let sq = 0; pts.forEach(([x, w]) => { sq += w * (x - prom) ** 2; });
    r.dia = diaDeVida(g, r.fecha);
    r.promedio = prom;
    r.cv = Math.sqrt(sq / total) / prom * 100;
  });
  return rondas.filter(r => r.promedio);
}

// Gráfica como la del manual Ross: peso objetivo y real por edad, y %CV del lote con su objetivo
function dibujarGraficaSecciones(g){
  try { if (_chartSecciones) _chartSecciones.destroy(); } catch (e) {}
  _chartSecciones = null;
  const canvas = document.getElementById('chartSecciones');
  const d = datosSecciones(g);
  if (!canvas || !d || typeof Chart === 'undefined') return;
  const guia = guiaDe(g) && guiaDe(g).semanas ? guiaDe(g).semanas : {};
  const rondas = rondasDePesaje(g);
  const ultimoDia = Math.max(diaDeVida(g, hoyISO()), ...rondas.map(r => r.dia));
  const semanaFin = Math.max(24, Math.ceil(ultimoDia / 7) + 2);   // el levante completo (hasta la semana 24)
  const objetivo = Object.keys(guia).map(Number).filter(w => w >= 1 && w <= semanaFin && Number(guia[w].pesoEsperadoG) > 0)
    .sort((a, b) => a - b).map(w => ({ x: w * 7, y: Number(guia[w].pesoEsperadoG) }));
  const colores = { grandes: '#1565C0', pequenas: '#EF6C00', recuperacion: '#C62828', otra: '#6A1B9A' };
  const datasets = [];
  if (objetivo.length) datasets.push({ label: 'Objetivo de peso (guía)', data: objetivo, borderColor: '#F5B700', backgroundColor: '#F5B700', borderWidth: 3, pointRadius: 0, tension: 0.3, yAxisID: 'y', order: 5 });
  datasets.push({ label: 'Peso real del lote', data: rondas.map(r => ({ x: r.dia, y: Math.round(r.promedio) })), borderColor: '#F26B21', backgroundColor: '#1E88E5',
    borderWidth: 2.5, pointRadius: 4, pointBackgroundColor: '#1E88E5', pointBorderColor: '#1E88E5', yAxisID: 'y', order: 2 });
  d.secciones.filter(s => s.activa !== false && pesajesDe(g, s.id).length).forEach(s => {
    datasets.push({ label: s.nombre, data: pesajesDe(g, s.id).map(p => ({ x: diaDeVida(g, p.fecha), y: Number(p.promedio_g) })),
      borderColor: colores[s.tipo] || '#555', backgroundColor: colores[s.tipo] || '#555', borderWidth: 1.2, borderDash: [3, 3], pointRadius: 2.5, yAxisID: 'y', order: 3, hidden: false });
  });
  datasets.push({ label: '%CV del lote', data: rondas.map(r => ({ x: r.dia, y: Math.round(r.cv * 10) / 10 })), borderColor: '#B0123B', backgroundColor: '#111',
    borderWidth: 2, pointRadius: 3.5, pointBackgroundColor: '#111', yAxisID: 'cv', order: 1 });
  datasets.push({ label: 'Objetivo de %CV (8 %)', data: [{ x: 0, y: 8 }, { x: semanaFin * 7, y: 8 }], borderColor: '#9E9E9E', borderDash: [5, 4], borderWidth: 1.5, pointRadius: 0, yAxisID: 'cv', order: 6 });
  try {
    _chartSecciones = new Chart(canvas, { type: 'line', data: { datasets },
      options: { responsive: true, maintainAspectRatio: false, parsing: false, interaction: { mode: 'nearest', intersect: false },
        plugins: { legend: { position: 'bottom', labels: { boxWidth: 14, font: { size: 11 } } },
          tooltip: { callbacks: { title: it => it.length ? `Día ${it[0].parsed.x} (semana ${Math.ceil(it[0].parsed.x / 7)})` : '',
            label: it => `${it.dataset.label}: ${fmtNum(it.parsed.y, it.dataset.yAxisID === 'cv' ? 1 : 0)}${it.dataset.yAxisID === 'cv' ? ' %' : ' g'}` } } },
        scales: {
          x: { type: 'linear', min: 0, max: semanaFin * 7, ticks: { stepSize: (canvas.parentElement && canvas.parentElement.clientWidth < 640) ? 28 : 7, autoSkip: false, maxRotation: 0, font: { size: 10 },
                 callback: v => v > 0 && v % 7 === 0 ? [String(v), `(${v / 7})`] : '' },
               title: { display: true, text: 'Edad, días (semanas)' }, grid: { color: '#EEF1F5' } },
          y: { position: 'left', min: 0, title: { display: true, text: 'Peso corporal (g)' }, grid: { color: '#EEF1F5' } },
          cv: { position: 'right', min: 0, max: 25, title: { display: true, text: '%CV' }, grid: { drawOnChartArea: false } }
        } } });
  } catch (e) { console.warn('Gráfica de secciones', e); }
}

// ---------- Ventana propia (pesaje, traspaso, edición) ----------
function abrirVentanaSecciones(titulo, html){
  document.getElementById('modalSeccionesTitulo').textContent = titulo;
  document.getElementById('modalSeccionesBody').innerHTML = html;
  document.getElementById('modalSecciones').classList.add('active');
}
function cerrarVentanaSecciones(){
  document.getElementById('modalSecciones').classList.remove('active');
  _pesaje = null;
}

// ---------- Editar / organizar secciones ----------
function abrirEditarSecciones(){
  const g = loteActual;
  if (!g || !esStaff()) return;
  let filas = seccionesActivas(g).map(s => ({ id: s.id, nombre: s.nombre, tipo: s.tipo, aves: s.aves, ajuste: Number(s.ajuste_alimento_g) || 0 }));
  if (!filas.length){
    const vivas = Math.max(avesVivasLote(g), 0);
    filas = [
      { nombre: 'Grandes', tipo: 'grandes', aves: Math.ceil(vivas / 2), ajuste: 0 },
      { nombre: 'Pequeñas', tipo: 'pequenas', aves: Math.floor(vivas / 2), ajuste: 0 },
      { nombre: 'Recuperación', tipo: 'recuperacion', aves: 0, ajuste: 0 }
    ];
  }
  window._filasSecciones = filas;
  abrirVentanaSecciones(seccionesActivas(g).length ? '✏️ Editar secciones' : '⚖️ Organizar en secciones', htmlEditarSecciones());
}
function htmlEditarSecciones(){
  const g = loteActual;
  const filas = window._filasSecciones || [];
  const suma = filas.reduce((a, f) => a + (Number(f.aves) || 0), 0);
  const vivas = avesVivasLote(g);
  return `<div class="sub">Aves vivas del lote: <b>${fmtNum(vivas, 0)}</b>. Al inicio se reparten por número entre Grandes y Pequeñas; las demasiado pequeñas o lastimadas van a Recuperación. El ajuste de alimento es en gramos por ave al día (+ para dar más, − para restringir).</div>
    <div class="editar-secciones">
      <div class="fila-editar-seccion encabezado"><span>Nombre</span><span>Tipo</span><span>Aves</span><span>Alim. g/ave</span><span></span></div>
      ${filas.map((f, i) => `<div class="fila-editar-seccion">
        <input type="text" value="${esc(f.nombre)}" maxlength="40" oninput="window._filasSecciones[${i}].nombre=this.value">
        <select onchange="window._filasSecciones[${i}].tipo=this.value">${Object.keys(TIPOS_SECCION).map(t => `<option value="${t}" ${t === f.tipo ? 'selected' : ''}>${TIPOS_SECCION[t]}</option>`).join('')}</select>
        <input type="number" inputmode="numeric" min="0" value="${Number(f.aves) || 0}" oninput="window._filasSecciones[${i}].aves=parseInt(this.value)||0; actualizarSumaSecciones()">
        <input type="number" inputmode="decimal" step="0.5" value="${Number(f.ajuste) || 0}" oninput="window._filasSecciones[${i}].ajuste=parseFloat(this.value)||0">
        <button type="button" class="btn-icono-borrar" title="Quitar" onclick="quitarFilaSeccion(${i})">✕</button>
      </div>`).join('')}
    </div>
    <div class="sub" id="sumaSecciones">${htmlSumaSecciones(suma, vivas)}</div>
    <div class="botones-fila">
      <button type="button" class="btn-secundario" onclick="agregarFilaSeccion()">+ Agregar sección</button>
      <button type="button" onclick="guardarSecciones()">Guardar</button>
    </div>`;
}
function htmlSumaSecciones(suma, vivas){
  return `Suma: <b>${fmtNum(suma, 0)}</b> aves${suma !== vivas ? ` <span class="txt-atencion">(${suma > vivas ? '+' : ''}${fmtNum(suma - vivas, 0)} frente a las aves vivas)</span>` : ' ✔'}`;
}
function actualizarSumaSecciones(){
  const el = document.getElementById('sumaSecciones');
  if (el) el.innerHTML = htmlSumaSecciones((window._filasSecciones || []).reduce((a, f) => a + (Number(f.aves) || 0), 0), avesVivasLote(loteActual));
}
function agregarFilaSeccion(){
  window._filasSecciones.push({ nombre: '', tipo: 'otra', aves: 0, ajuste: 0 });
  document.getElementById('modalSeccionesBody').innerHTML = htmlEditarSecciones();
}
function quitarFilaSeccion(i){
  window._filasSecciones.splice(i, 1);
  document.getElementById('modalSeccionesBody').innerHTML = htmlEditarSecciones();
}
async function guardarSecciones(){
  const g = loteActual;
  const filas = (window._filasSecciones || []).filter(f => String(f.nombre || '').trim());
  if (!filas.length){ mostrarToast('Agrega al menos una sección con nombre.', 'advertencia'); return; }
  const { error } = await supabaseClient.rpc('guardar_secciones', {
    p_lote_id: g.id,
    p_secciones: filas.map(f => ({ id: f.id || null, nombre: String(f.nombre).trim(), tipo: f.tipo, aves: Number(f.aves) || 0, ajuste_alimento_g: Number(f.ajuste) || 0 }))
  });
  if (error){ mostrarToast(mensajeError(error), 'error'); return; }
  cerrarVentanaSecciones();
  mostrarToast('Secciones guardadas.', 'exito');
  await cargarSecciones(g);
}

// ---------- Traspaso ----------
function abrirTraspaso(idxSugerencia){
  const g = loteActual;
  const secs = seccionesActivas(g);
  if (secs.length < 2){ mostrarToast('Se necesitan al menos dos secciones.', 'advertencia'); return; }
  const sug = idxSugerencia != null ? sugerenciasTraspaso(g).traspasos[idxSugerencia] : null;
  const G = secs.find(s => s.tipo === 'grandes'), P = secs.find(s => s.tipo === 'pequenas');
  const desde = sug ? sug.desde.id : (G || secs[0]).id, hacia = sug ? sug.hacia.id : (P && P !== G ? P : secs[1]).id;
  const modo = sug ? (sug.intercambio ? 'intercambio' : 'traspaso') : 'intercambio';
  const opciones = sel => secs.map(s => `<option value="${s.id}" ${String(s.id) === String(sel) ? 'selected' : ''}>${esc(s.nombre)} (${fmtNum(s.aves, 0)})</option>`).join('');
  abrirVentanaSecciones('⇄ Mover aves entre secciones', `
    <div class="chips-seccion" style="margin-bottom:10px;">
      <button type="button" id="trModoInt" class="${modo === 'intercambio' ? '' : 'btn-secundario'}" onclick="cambiarModoTraspaso('intercambio')">⇄ Intercambio</button>
      <button type="button" id="trModoUno" class="${modo === 'traspaso' ? '' : 'btn-secundario'}" onclick="cambiarModoTraspaso('traspaso')">→ En un solo sentido</button>
    </div>
    <input type="hidden" id="trModo" value="${modo}">
    <div class="form-traspaso">
      <label><span id="trLblDesde">${modo === 'intercambio' ? 'Sección' : 'Desde'}</span><select id="trDesde">${opciones(desde)}</select></label>
      <label><span id="trLblHacia">${modo === 'intercambio' ? 'Con la sección' : 'Hacia'}</span><select id="trHacia">${opciones(hacia)}</select></label>
      <label><span id="trLblAves">${modo === 'intercambio' ? 'Aves en cada sentido' : 'Aves que pasaron'}</span><input type="number" id="trAves" inputmode="numeric" min="1" value="${sug ? sug.aves : ''}" placeholder="0"></label>
      <label>Fecha<input type="date" id="trFecha" value="${hoyISO()}" max="${hoyISO()}"></label>
      <label class="ancho-completo">Motivo<select id="trMotivo">
        <option>Clasificación por pesaje</option><option>Ave muy pequeña</option><option>Ave lastimada o débil</option><option>Ya se recuperó</option><option>Otro</option>
      </select></label>
    </div>
    <div class="sub" id="trNota">${modo === 'intercambio' ? 'Se pasa la misma cantidad en los dos sentidos: cada sección queda con sus mismas aves (misma densidad).' : 'Las aves salen de una sección y entran a la otra (por ejemplo, a Recuperación).'}</div>
    ${sug ? `<div class="sub">Sugerido: ${esc(sug.regla)}. Escribe las aves que realmente pasaste.</div>` : ''}
    <div class="botones-fila"><button type="button" onclick="guardarTraspaso()">Guardar</button></div>`);
}
function cambiarModoTraspaso(modo){
  document.getElementById('trModo').value = modo;
  const inter = modo === 'intercambio';
  document.getElementById('trModoInt').className = inter ? '' : 'btn-secundario';
  document.getElementById('trModoUno').className = inter ? 'btn-secundario' : '';
  document.getElementById('trLblDesde').textContent = inter ? 'Sección' : 'Desde';
  document.getElementById('trLblHacia').textContent = inter ? 'Con la sección' : 'Hacia';
  document.getElementById('trLblAves').textContent = inter ? 'Aves en cada sentido' : 'Aves que pasaron';
  document.getElementById('trNota').textContent = inter
    ? 'Se pasa la misma cantidad en los dos sentidos: cada sección queda con sus mismas aves (misma densidad).'
    : 'Las aves salen de una sección y entran a la otra (por ejemplo, a Recuperación).';
}
async function guardarTraspaso(){
  const g = loteActual;
  const desde = Number(document.getElementById('trDesde').value), hacia = Number(document.getElementById('trHacia').value);
  const aves = parseInt(document.getElementById('trAves').value) || 0;
  const inter = document.getElementById('trModo').value === 'intercambio';
  if (desde === hacia){ mostrarToast('Elige dos secciones distintas.', 'advertencia'); return; }
  if (aves <= 0){ mostrarToast('Escribe cuántas aves pasaron.', 'advertencia'); return; }
  const fecha = document.getElementById('trFecha').value || hoyISO();
  const motivo = document.getElementById('trMotivo').value;
  let error;
  if (inter){
    ({ error } = await supabaseClient.rpc('registrar_intercambio_seccion', { p_a: desde, p_b: hacia, p_aves: aves, p_fecha: fecha, p_motivo: motivo }));
    if (error && funcionNoExiste(error)){
      // Sin el SQL 20: dos traspasos seguidos
      ({ error } = await supabaseClient.rpc('registrar_traspaso_seccion', { p_desde: desde, p_hacia: hacia, p_aves: aves, p_fecha: fecha, p_motivo: motivo }));
      if (!error) ({ error } = await supabaseClient.rpc('registrar_traspaso_seccion', { p_desde: hacia, p_hacia: desde, p_aves: aves, p_fecha: fecha, p_motivo: motivo }));
    }
  } else {
    ({ error } = await supabaseClient.rpc('registrar_traspaso_seccion', { p_desde: desde, p_hacia: hacia, p_aves: aves, p_fecha: fecha, p_motivo: motivo }));
  }
  if (error){ mostrarToast(mensajeError(error), 'error'); await cargarSecciones(g); return; }
  cerrarVentanaSecciones();
  mostrarToast(inter ? `Intercambio guardado: ${fmtNum(aves, 0)} aves en cada sentido.` : `Traspaso guardado: ${fmtNum(aves, 0)} aves.`, 'exito');
  await cargarSecciones(g);
}

async function borrarPesajeSeccion(id){
  if (!esStaff()) return;
  if (!confirm('¿Borrar este pesaje? Ya no contará en las sugerencias ni en la gráfica.')) return;
  const g = loteActual;
  const { error } = await supabaseClient.from('pesajes_seccion').delete().eq('id', id);
  if (error){ mostrarToast(mensajeError(error), 'error'); return; }
  await cargarSecciones(g);
}

// ---------- Cuadro de pesaje por conteo ----------
function claveBorradorPesaje(loteId, secId){ return `angy_pesaje_${loteId}_${secId}`; }
function guardarBorradorPesaje(){
  if (!_pesaje) return;
  try { localStorage.setItem(claveBorradorPesaje(_pesaje.loteId, _pesaje.seccionId), JSON.stringify({ fecha: _pesaje.fecha, conteo: _pesaje.conteo, desde: _pesaje.desde, hasta: _pesaje.hasta, pila: _pesaje.pila })); } catch (e) {}
}
function leerBorradorPesaje(loteId, secId){
  try {
    const b = JSON.parse(localStorage.getItem(claveBorradorPesaje(loteId, secId)) || 'null');
    return b && b.fecha === hoyISO() && b.conteo ? b : null;
  } catch (e) { return null; }
}
function borrarBorradorPesaje(loteId, secId){ try { localStorage.removeItem(claveBorradorPesaje(loteId, secId)); } catch (e) {} }

function abrirPesajeSeccion(secId){
  const g = loteActual;
  const secs = seccionesActivas(g).filter(s => s.aves > 0 || String(s.id) === String(secId));
  if (!secs.length){ mostrarToast('Primero organiza el lote en secciones.', 'advertencia'); return; }
  const s = secs.find(x => String(x.id) === String(secId)) || secs.find(x => leerBorradorPesaje(g.id, x.id)) || secs[0];
  _pesaje = { loteId: g.id, seccionId: s.id, fecha: hoyISO(), conteo: {}, pila: [], desde: null, hasta: null };
  const b = leerBorradorPesaje(g.id, s.id);
  if (b){ Object.assign(_pesaje, { conteo: b.conteo, pila: b.pila || [], desde: b.desde, hasta: b.hasta }); }
  if (_pesaje.desde == null){
    const ult = ultimoPesajeDe(g, s.id);
    // Referencia: el último pesaje de la sección (con unos días de crecimiento) o la guía
    let ref = pesoObjetivoLote(g, hoyISO());
    if (ult){
      const crec = ref && pesoObjetivoLote(g, ult.fecha) ? ref / pesoObjetivoLote(g, ult.fecha) : 1;
      ref = Number(ult.promedio_g) * Math.min(Math.max(crec, 1), 1.5);
    }
    if (ref) definirRangoPesaje(ref);
  }
  abrirVentanaSecciones('⚖️ Pesaje por conteo', '<div id="cuerpoPesaje"></div>');
  renderPesaje();
  document.querySelector('#modalSecciones .modal-content').scrollTop = 0;
}
function definirRangoPesaje(ref){
  _pesaje.desde = Math.max(0, Math.floor(ref * 0.75 / ANCHO_CLASE) * ANCHO_CLASE);
  _pesaje.hasta = Math.ceil(ref * 1.25 / ANCHO_CLASE) * ANCHO_CLASE;
}
function armarCuadroPesaje(){
  const v = parseFloat(document.getElementById('pesoAproxPesaje').value);
  if (!(v > 0)){ mostrarToast('Escribe un peso aproximado en gramos.', 'advertencia'); return; }
  definirRangoPesaje(v);
  renderPesaje();
}
function cambiarSeccionPesaje(id){
  if (!_pesaje) return;
  guardarBorradorPesaje();
  cerrarVentanaSecciones();
  abrirPesajeSeccion(id);
}
function ampliarCuadroPesaje(lado){
  if (lado < 0) _pesaje.desde = Math.max(0, _pesaje.desde - 5 * ANCHO_CLASE);
  else _pesaje.hasta += 5 * ANCHO_CLASE;
  guardarBorradorPesaje();
  renderPesaje();
}
function sumarConteo(k){
  if (!_pesaje) return;
  _pesaje.conteo[k] = (Number(_pesaje.conteo[k]) || 0) + 1;
  _pesaje.pila.push(k);
  if (navigator.vibrate) { try { navigator.vibrate(12); } catch (e) {} }
  guardarBorradorPesaje();
  renderPesaje();
}
function restarConteo(k){
  if (!_pesaje || !(_pesaje.conteo[k] > 0)) return;
  _pesaje.conteo[k]--;
  const i = _pesaje.pila.lastIndexOf(k);
  if (i >= 0) _pesaje.pila.splice(i, 1);
  guardarBorradorPesaje();
  renderPesaje();
}
function deshacerConteo(){
  if (!_pesaje || !_pesaje.pila.length) return;
  restarConteo(_pesaje.pila[_pesaje.pila.length - 1]);
}
function renderPesaje(){
  const cont = document.getElementById('cuerpoPesaje');
  if (!cont || !_pesaje) return;
  const g = loteActual;
  const secs = seccionesActivas(g).filter(s => s.aves > 0 || String(s.id) === String(_pesaje.seccionId));
  const s = secs.find(x => String(x.id) === String(_pesaje.seccionId));
  const chips = `<div class="chips-seccion">${secs.map(x => `<button type="button" class="${String(x.id) === String(_pesaje.seccionId) ? '' : 'btn-secundario'}" onclick="cambiarSeccionPesaje(${x.id})">${esc(x.nombre)}${leerBorradorPesaje(g.id, x.id) && String(x.id) !== String(_pesaje.seccionId) ? ' •' : ''}</button>`).join('')}</div>`;
  if (_pesaje.desde == null){
    cont.innerHTML = chips + `<div class="sub">No hay guía ni pesajes anteriores para armar el cuadro. ¿Cuánto pesa más o menos un ave de esta sección?</div>
      <div class="botones-fila"><input type="number" id="pesoAproxPesaje" inputmode="numeric" placeholder="g" style="max-width:140px;"><button type="button" onclick="armarCuadroPesaje()">Armar cuadro</button></div>`;
    return;
  }
  const est = estadisticaConteo(_pesaje.conteo);
  const meta = muestraMeta(s ? s.aves : 0);
  const n = est ? est.n : 0;
  const obj = pesoObjetivoLote(g, _pesaje.fecha);
  const max = Math.max(1, ...Object.values(_pesaje.conteo).map(Number));
  let filas = '';
  for (let k = _pesaje.desde; k <= _pesaje.hasta; k += ANCHO_CLASE){
    const c = Number(_pesaje.conteo[k]) || 0;
    const centro = k + ANCHO_CLASE / 2;
    const enRango = est && centro >= est.promedio * 0.9 && centro <= est.promedio * 1.1;
    const esObj = obj && obj >= k && obj < k + ANCHO_CLASE;
    filas += `<div class="fila-conteo${enRango ? ' en-rango' : ''}${esObj ? ' es-objetivo' : ''}" onclick="sumarConteo(${k})">
      <span class="clase">${fmtNum(k, 0)}–${fmtNum(k + ANCHO_CLASE - 1, 0)}</span>
      <span class="barra"><i style="width:${c ? Math.max(4, c / max * 100) : 0}%"></i></span>
      <b class="cuenta">${c || ''}</b>
      <button type="button" class="menos" onclick="event.stopPropagation(); restarConteo(${k})" ${c ? '' : 'disabled'}>−</button>
    </div>`;
  }
  cont.innerHTML = chips + `
    <div class="resumen-pesaje">
      <div><span>Pesadas</span><b>${fmtNum(n, 0)}<small> / ${fmtNum(meta, 0)}</small></b></div>
      <div><span>Promedio</span><b>${est ? fmtNum(est.promedio, 0) + '<small> g</small>' : '—'}</b></div>
      <div><span>CV</span><b>${est && est.cv != null ? fmtNum(est.cv, 1) + '<small> %</small>' : '—'}</b></div>
      <div><span>Unif.</span><b>${est ? fmtNum(est.uniformidad, 0) + '<small> %</small>' : '—'}</b></div>
      <div class="progreso-pesaje"><i style="width:${Math.min(100, n / meta * 100)}%"></i></div>
    </div>
    <div class="sub" style="margin:6px 0;">Toca la fila del peso de cada ave (${fmtNum(ANCHO_CLASE, 0)} g por fila). ${obj ? `Guía de esta semana: <b>${fmtNum(obj, 0)} g</b> (fila marcada). ` : ''}En verde, el rango ±10 % del promedio.</div>
    <button type="button" class="btn-secundario btn-ampliar" onclick="ampliarCuadroPesaje(-1)">▲ Más livianas</button>
    <div class="cuadro-conteo">${filas}</div>
    <button type="button" class="btn-secundario btn-ampliar" onclick="ampliarCuadroPesaje(1)">▼ Más pesadas</button>
    <div class="acciones-pesaje">
      <button type="button" class="btn-secundario" onclick="deshacerConteo()" ${_pesaje.pila.length ? '' : 'disabled'}>↶ Deshacer</button>
      <button type="button" onclick="guardarPesajeSeccion()" ${n ? '' : 'disabled'}>Guardar pesaje</button>
    </div>`;
}
async function guardarPesajeSeccion(){
  if (!_pesaje) return;
  const g = loteActual;
  const est = estadisticaConteo(_pesaje.conteo);
  if (!est){ mostrarToast('Todavía no hay aves pesadas.', 'advertencia'); return; }
  const s = seccionesActivas(g).find(x => String(x.id) === String(_pesaje.seccionId));
  const meta = muestraMeta(s ? s.aves : 0);
  if (est.n < meta && !confirm(`Pesaste ${est.n} aves y la meta es ${meta} (el ${PCT_MUESTRA_SECCION} % de la sección). ¿Guardar así?`)) return;
  const conteo = {};
  Object.keys(_pesaje.conteo).forEach(k => { if (Number(_pesaje.conteo[k]) > 0) conteo[k] = Number(_pesaje.conteo[k]); });
  const { loteId, seccionId } = _pesaje;
  const { error } = await supabaseClient.rpc('guardar_pesaje_seccion', { p: {
    seccion_id: seccionId, fecha: _pesaje.fecha, ancho_clase: ANCHO_CLASE, conteo, peso_objetivo_g: pesoObjetivoLote(g, _pesaje.fecha)
  } });
  if (error){ mostrarToast(mensajeError(error), 'error'); return; }
  borrarBorradorPesaje(loteId, seccionId);
  mostrarToast(`Pesaje guardado: ${est.n} aves, ${fmtNum(est.promedio, 0)} g.`, 'exito');
  await cargarSecciones(g);
  // Resultado y siguiente paso
  const pendientes = seccionesActivas(g).filter(x => x.aves > 0 && String(x.id) !== String(seccionId) &&
    !pesajesDe(g, x.id).some(p => diasEntre(p.fecha, hoyISO()) <= 3));
  abrirVentanaSecciones('✔ Pesaje guardado', `
    <div class="resumen-pesaje">
      <div><span>Pesadas</span><b>${fmtNum(est.n, 0)}</b></div>
      <div><span>Promedio</span><b>${fmtNum(est.promedio, 0)}<small> g</small></b></div>
      <div><span>CV</span><b>${est.cv != null ? fmtNum(est.cv, 1) + '<small> %</small>' : '—'}</b></div>
      <div><span>Unif.</span><b>${fmtNum(est.uniformidad, 0)}<small> %</small></b></div>
    </div>
    ${pendientes.length ? `<div class="sub" style="margin-top:10px;">Falta pesar: <b>${pendientes.map(x => esc(x.nombre)).join(', ')}</b>.</div>` : htmlSugerencias(g)}
    <div class="botones-fila">
      ${pendientes.length ? `<button type="button" onclick="cerrarVentanaSecciones(); abrirPesajeSeccion(${pendientes[0].id})">Pesar ${esc(pendientes[0].nombre)}</button>` : ''}
      <button type="button" class="btn-secundario" onclick="cerrarVentanaSecciones()">Cerrar</button>
    </div>`);
}

Object.assign(window, { abrirEditarSecciones, agregarFilaSeccion, quitarFilaSeccion, guardarSecciones, actualizarSumaSecciones,
  abrirTraspaso, cambiarModoTraspaso, guardarTraspaso, borrarPesajeSeccion, abrirPesajeSeccion, armarCuadroPesaje, cambiarSeccionPesaje,
  ampliarCuadroPesaje, sumarConteo, restarConteo, deshacerConteo, guardarPesajeSeccion, cerrarVentanaSecciones });

// ============================================================
//  COPIA DE SEGURIDAD (solo administrador)
//  Descarga todas las tablas: Excel (para leer) y JSON (copia completa para restaurar)
// ============================================================
const TABLAS_RESPALDO = [
  ['empresa', 'Empresa'], ['granjas', 'Granjas'], ['galpones', 'Galpones'], ['tipos_crianza', 'Tipos de crianza'], ['razas', 'Razas'],
  ['lotes', 'Lotes'], ['registros_diarios', 'Registros diarios'], ['registros_consumos', 'Consumos de alimento'],
  ['medicinas_aplicadas', 'Medicinas aplicadas'], ['productos', 'Productos'], ['proveedores', 'Proveedores'], ['bodegas', 'Bodegas'],
  ['existencias', 'Existencias'], ['movimientos_inventario', 'Movimientos de inventario'], ['costos_lote', 'Costos'],
  ['ventas_lote', 'Ventas'], ['liquidaciones', 'Liquidaciones'], ['incubaciones', 'Incubaciones'], ['secciones_lote', 'Secciones'],
  ['pesajes_seccion', 'Pesajes por sección'], ['traspasos_seccion', 'Traspasos entre secciones'], ['usuarios', 'Usuarios'],
  ['usuario_galpones', 'Usuarios por galpón'], ['usuario_granjas', 'Usuarios por granja'], ['config_avisos', 'Config. de avisos'],
  ['recepciones_lote', 'Recepción de lotes'], ['verificaciones_mortalidad', 'Verificaciones de mortalidad'], ['fotos_mortalidad', 'Fotos de mortalidad (lista)'],
  ['bitacora', 'Bitácora']
];
const ORDEN_RESPALDO = { existencias: 'bodega_id', config_avisos: 'tipo' };
const DIAS_AVISO_RESPALDO = 7;
const LIB_XLSX = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';

// Lee una tabla completa por páginas de 1000 filas
async function leerTablaCompleta(tabla){
  const filas = [];
  const orden = ORDEN_RESPALDO[tabla] || 'id';
  for (let desde = 0; ; desde += 1000){
    let q = supabaseClient.from(tabla).select('*').range(desde, desde + 999);
    let { data, error } = await q.order(orden);
    if (error && /column|order/i.test(error.message || '')) ({ data, error } = await supabaseClient.from(tabla).select('*').range(desde, desde + 999));
    if (error) throw error;
    filas.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return filas;
}

function fechaUltimoRespaldo(){
  const db = empresaDB && empresaDB.ultimo_respaldo ? empresaDB.ultimo_respaldo : null;
  let local = null;
  try { local = localStorage.getItem('angy_ultimo_respaldo'); } catch (e) {}
  return [db, local].filter(Boolean).sort().pop() || null;
}
function diasDesdeRespaldo(){
  const f = fechaUltimoRespaldo();
  return f ? Math.floor((Date.now() - new Date(f).getTime()) / 86400000) : null;
}

async function renderRespaldo(){
  const cont = document.getElementById('contenidoRespaldo');
  if (!cont || rolActual !== 'admin') return;
  if (!empresaDB) { try { await cargarEmpresa(); } catch (e) {} }
  const f = fechaUltimoRespaldo(), dias = diasDesdeRespaldo();
  cont.innerHTML = `
    <div class="rol-nota" style="${dias == null || dias >= DIAS_AVISO_RESPALDO ? 'background:var(--amarillo-suave); border-color:var(--amarillo);' : ''}">
      ${f ? `Último respaldo: <b>${esc(new Date(f).toLocaleString('es', { dateStyle: 'long', timeStyle: 'short' }))}</b>${empresaDB && empresaDB.ultimo_respaldo_por ? ` por ${esc(empresaDB.ultimo_respaldo_por)}` : ''} (${dias === 0 ? 'hoy' : dias === 1 ? 'ayer' : `hace ${dias} días`}).`
        : '<b>Todavía no se ha descargado ninguna copia de seguridad.</b>'}
      ${dias == null || dias >= DIAS_AVISO_RESPALDO ? ' Te recomendamos descargar una ahora.' : ''}
    </div>
    <div class="botones-fila">
      <button type="button" id="btnRespaldo" onclick="descargarRespaldo()">⬇ Descargar copia de seguridad</button>
    </div>
    <div id="progresoRespaldo" class="sub"></div>
    <div class="sub" style="margin-top:10px;">
      Se descargan <b>dos archivos</b> con todos los datos de todas las granjas:<br>
      • <b>Excel</b> (.xlsx): una hoja por tabla, más una hoja <b>"Registros legibles"</b> con granja, galpón y lote por nombre. Sirve para revisar o analizar.<br>
      • <b>Copia completa</b> (.json): el archivo que permite <b>restaurar</b> la información si algún día hiciera falta. Guárdalo sin modificar.<br>
      Guarda ambos en un lugar seguro fuera del celular (Google Drive, un disco externo o el correo). Recomendado: <b>una vez por semana</b>.
      Por seguridad no se incluyen las contraseñas ni las suscripciones de notificaciones.
    </div>`;
}

async function descargarRespaldo(){
  if (rolActual !== 'admin') return;
  const btn = document.getElementById('btnRespaldo');
  const prog = document.getElementById('progresoRespaldo');
  if (btn){ btn.disabled = true; btn.textContent = 'Preparando…'; }
  const datos = {}, conteo = {}, omitidas = [];
  try {
    for (let i = 0; i < TABLAS_RESPALDO.length; i++){
      const [tabla, nombre] = TABLAS_RESPALDO[i];
      if (prog) prog.textContent = `Leyendo ${nombre} (${i + 1} de ${TABLAS_RESPALDO.length})…`;
      try {
        datos[tabla] = await leerTablaCompleta(tabla);
        conteo[tabla] = datos[tabla].length;
      } catch (e) {
        // Una tabla que todavía no existe (falta su SQL) no detiene el respaldo
        if (/does not exist|schema cache|relation|Could not find/i.test(e.message || '')) omitidas.push(tabla);
        else throw e;
      }
    }
    const ahora = new Date();
    const dd = n => String(n).padStart(2, '0');
    const sello = `${ahora.getFullYear()}-${dd(ahora.getMonth() + 1)}-${dd(ahora.getDate())}_${dd(ahora.getHours())}h${dd(ahora.getMinutes())}`;
    const empresaSlug = (empresaDB && empresaDB.nombre ? empresaDB.nombre : '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30);
    const nombreBase = `angy_respaldo_${empresaSlug ? empresaSlug + '_' : ''}${sello}`;

    // 1. Copia completa (JSON)
    const copia = { app: 'Angy — Gestión Avícola', tipo: 'respaldo', version: 1, creado_en: ahora.toISOString(),
      creado_por: usuarioActualEmail, conteo, omitidas, datos };
    descargarBlob(new Blob([JSON.stringify(copia)], { type: 'application/json' }), nombreBase + '.json');

    // 2. Excel
    if (prog) prog.textContent = 'Armando el Excel…';
    try {
      if (!window.XLSX) await cargarScript(LIB_XLSX);
      const libro = XLSX.utils.book_new();
      const legibles = registrosLegibles(datos);
      if (legibles.length) XLSX.utils.book_append_sheet(libro, XLSX.utils.json_to_sheet(legibles), 'Registros legibles');
      TABLAS_RESPALDO.forEach(([tabla, nombre]) => {
        if (!datos[tabla]) return;
        const filas = datos[tabla].map(f => {
          const o = {};
          Object.keys(f).forEach(k => {
            let v = f[k];
            if (v !== null && typeof v === 'object') v = JSON.stringify(v);
            if (typeof v === 'string' && v.length > 32000) v = v.slice(0, 200) + '… (completo en el archivo .json)';
            o[k] = v;
          });
          return o;
        });
        const hoja = filas.length ? XLSX.utils.json_to_sheet(filas) : XLSX.utils.aoa_to_sheet([['(sin datos)']]);
        XLSX.utils.book_append_sheet(libro, hoja, nombre.slice(0, 31));
      });
      XLSX.writeFile(libro, nombreBase + '.xlsx');
    } catch (e) {
      console.warn('Excel del respaldo', e);
      mostrarToast('Se descargó la copia completa (.json), pero no se pudo armar el Excel. Revisa tu conexión e inténtalo de nuevo.', 'advertencia', 7000);
    }

    // Se anota la fecha del respaldo (en la base, si existe la columna, y en este equipo)
    try { localStorage.setItem('angy_ultimo_respaldo', ahora.toISOString()); } catch (e) {}
    const { error } = await supabaseClient.from('empresa').update({ ultimo_respaldo: ahora.toISOString(), ultimo_respaldo_por: usuarioActualEmail }).eq('id', (empresaDB && empresaDB.id) || empresaActualId || 1);
    if (!error && empresaDB) Object.assign(empresaDB, { ultimo_respaldo: ahora.toISOString(), ultimo_respaldo_por: usuarioActualEmail });
    const total = Object.values(conteo).reduce((a, b) => a + b, 0);
    mostrarToast(`Copia de seguridad descargada: ${fmtNum(total, 0)} filas de ${Object.keys(conteo).length} tablas.`, 'exito', 6000);
    if (omitidas.length) console.info('Tablas no encontradas (no incluidas):', omitidas.join(', '));
  } catch (e) {
    console.error(e);
    mostrarToast('No se pudo completar la copia: ' + mensajeError(e), 'error', 7000);
  } finally {
    if (btn){ btn.disabled = false; btn.textContent = '⬇ Descargar copia de seguridad'; }
    if (prog) prog.textContent = '';
    renderRespaldo();
    renderAvisoRespaldo();
  }
}

function descargarBlob(blob, nombre){
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = nombre;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
}

// Hoja "Registros legibles": un renglón por día con nombres en lugar de números
function registrosLegibles(datos){
  const por = (t) => Object.fromEntries((datos[t] || []).map(x => [x.id, x]));
  const gr = por('granjas'), ga = por('galpones'), lo = por('lotes'), ra = por('razas'), pr = por('productos');
  const consumos = {};
  (datos.registros_consumos || []).forEach(c => { (consumos[c.registro_id] = consumos[c.registro_id] || []).push(c); });
  const meds = {};
  (datos.medicinas_aplicadas || []).forEach(m => { (meds[m.registro_id] = meds[m.registro_id] || []).push(m); });
  return (datos.registros_diarios || []).slice().sort((a, b) => (a.lote_id - b.lote_id) || String(a.fecha).localeCompare(b.fecha)).map(r => {
    const l = lo[r.lote_id] || {}, g = ga[l.galpon_id] || {}, f = gr[g.granja_id] || {};
    const cs = consumos[r.id] || [];
    const kg = cs.reduce((a, c) => a + num(c.cantidad), 0) || num(r.consumo_alimento_a) + num(r.consumo_alimento_b);
    return {
      Granja: f.nombre || '', 'Galpón': g.nombre || '', Lote: l.numero_lote || '', Raza: (ra[l.raza_id] || {}).nombre || '',
      Fecha: r.fecha, 'Mortalidad hembras': r.mortalidad_h || 0, 'Mortalidad machos': r.mortalidad_m || 0, 'Salida/venta': r.salida_venta || 0,
      'Alimento (kg)': kg, 'Sacos': cs.reduce((a, c) => a + num(c.sacos), 0) || '',
      'Alimentos': cs.map(c => `${(pr[c.producto_id] || {}).nombre || c.producto_id}: ${num(c.cantidad)} kg`).join('; '),
      'Agua (L)': r.agua_litros ?? '', 'Peso (g)': r.peso_promedio_g ?? '', 'Uniformidad %': r.uniformidad_pct ?? '', 'CV %': r.cv_pct ?? '',
      'T° mín': r.temp_min_c ?? '', 'T° máx': r.temp_max_c ?? '', 'Humedad %': r.humedad_pct ?? '',
      'Huevo comercial': r.huevo_comercial || 0, 'Huevo fértil': r.huevo_fertil || 0, 'Huevo extra': r.huevo_extra || 0, 'Huevo roto': r.huevo_roto || 0,
      'Peso huevo (g)': r.peso_huevo_g ?? '',
      'Medicinas': (meds[r.id] || []).map(m => `${(pr[m.producto_id] || {}).nombre || m.producto_id}: ${num(m.cantidad)}`).join('; '),
      'Registrado por': r.creado_por || '', 'Editado por': r.actualizado_por || ''
    };
  });
}

// Recordatorio en el Inicio del administrador si pasaron más de 7 días
function renderAvisoRespaldo(){
  const el = document.getElementById('avisoRespaldo');
  if (!el) return;
  const dias = diasDesdeRespaldo();
  if (rolActual !== 'admin' || (dias != null && dias < DIAS_AVISO_RESPALDO)){ el.innerHTML = ''; return; }
  el.innerHTML = `<div class="rol-nota" style="display:flex; align-items:center; gap:12px; flex-wrap:wrap; background:var(--amarillo-suave); border-color:var(--amarillo); margin-bottom:16px;">
    <span style="flex:1; min-width:200px;">💾 ${dias == null ? 'Todavía no tienes una copia de seguridad de tus datos.' : `Tu última copia de seguridad es de hace ${dias} días.`} Descárgala y guárdala fuera del celular.</span>
    <button type="button" class="btn-chico" onclick="irARespaldo()">Hacer copia ahora</button>
  </div>`;
}
function irARespaldo(){
  mostrarTab('config', document.querySelector('[data-tab="config"]'));
  mostrarSeccionConfig('respaldo');
  renderRespaldo();
}

Object.assign(window, { descargarRespaldo, irARespaldo, renderRespaldo });

// ============================================================
//  MULTIEMPRESA: superadmin, empresas y granjas
// ============================================================
var empresaActualId = null;     // empresa del usuario (para el superadmin, la que tiene abierta)
var esSuperadmin = false;

function aplicarPerfilEmpresa(perfil){
  empresaActualId = perfil && perfil.empresa_id != null ? perfil.empresa_id : null;
  esSuperadmin = !!(perfil && perfil.superadmin);
  document.body.classList.toggle('es-superadmin', esSuperadmin);
  ['btnSeccionEmpresas', 'razaComunCont'].forEach(id => { const el = document.getElementById(id); if (el) el.style.display = esSuperadmin ? '' : 'none'; });
  const item = document.getElementById('menuPerfilEmpresas');
  if (item) item.style.display = esSuperadmin ? '' : 'none';
}

// Nombre de la empresa abierta (chip del superadmin y menú de perfil)
function actualizarChipEmpresa(){
  const chip = document.getElementById('chipEmpresa');
  const nombre = empresaDB && empresaDB.nombre ? empresaDB.nombre : '';
  if (chip){
    chip.style.display = esSuperadmin && nombre ? '' : 'none';
    chip.textContent = '🏢 ' + nombre;
  }
}

function irAEmpresas(){
  cerrarMenuPerfil();
  mostrarTab('config', document.querySelector('[data-tab="config"]'));
  mostrarSeccionConfig('empresas');
}

async function renderEmpresas(){
  const cont = document.getElementById('contenidoEmpresas');
  if (!cont || !esSuperadmin) return;
  cont.innerHTML = '<div class="sub">Cargando…</div>';
  const { data, error } = await supabaseClient.rpc('listar_empresas');
  if (error){
    cont.innerHTML = funcionNoExiste(error)
      ? '<div class="sub">Falta activar la multiempresa: ejecuta en Supabase <b>sql/22_multiempresa.sql</b>.</div>'
      : `<div class="sub">No se pudo cargar: ${esc(mensajeError(error))}</div>`;
    return;
  }
  const hoy = hoyISO();
  cont.innerHTML = `
    <div class="uso-espacio" id="usoEspacioResumen"><div class="sub">Calculando el espacio usado…</div></div>
    <div class="form-nueva-empresa">
      <input type="text" id="nuevaEmpresaNombre" maxlength="80" placeholder="Nombre de la nueva avícola">
      <button type="button" onclick="crearEmpresa()">+ Crear empresa</button>
    </div>
    <div class="grid-empresas">${(data || []).map(e => {
      const dias = e.ultimo_registro ? diasEntre(e.ultimo_registro, hoy) : null;
      return `<div class="tarjeta-empresa${e.actual ? ' actual' : ''}${e.activa ? '' : ' suspendida'}">
        <div class="cab"><b>${esc(e.nombre)}</b>${e.actual ? '<span class="pill engorde">Abierta</span>' : ''}${e.activa ? '' : '<span class="pill" style="background:#FDECEA; color:#B42318;">Suspendida</span>'}</div>
        <div class="datos">
          <span><b>${fmtNum(e.granjas, 0)}</b>${e.max_granjas != null ? ` / ${fmtNum(e.max_granjas, 0)}` : ''} granja(s)</span>
          <span><b>${fmtNum(e.galpones, 0)}</b>${e.max_galpones != null ? ` / ${fmtNum(e.max_galpones, 0)}` : ''} galpón(es)</span>
          <span><b>${fmtNum(e.lotes_activos, 0)}</b> lote(s) activo(s)</span>
          <span><b>${fmtNum(e.usuarios, 0)}</b>${e.max_usuarios != null ? ` / ${fmtNum(e.max_usuarios, 0)}` : ''} usuario(s)</span>
          <span id="usoEmp_${e.id}" class="uso-emp"></span>
        </div>
        <div class="limites-empresa" id="limitesEmpresa_${e.id}" style="display:none;">
          <div class="sub">Máximo permitido (vacío = sin límite):</div>
          <div class="campos-limites">
            <label>Granjas<input type="number" min="0" inputmode="numeric" id="limG_${e.id}" value="${e.max_granjas ?? ''}" placeholder="∞"></label>
            <label>Galpones<input type="number" min="0" inputmode="numeric" id="limGa_${e.id}" value="${e.max_galpones ?? ''}" placeholder="∞"></label>
            <label>Usuarios<input type="number" min="0" inputmode="numeric" id="limU_${e.id}" value="${e.max_usuarios ?? ''}" placeholder="∞"></label>
          </div>
          <div class="botones-fila"><button type="button" class="btn-chico" onclick="guardarLimitesEmpresa(${e.id})">Guardar límites</button></div>
        </div>
        <div class="sub">${e.ultimo_registro ? `Último registro: ${fechaCorta(e.ultimo_registro)}${dias === 0 ? ' (hoy)' : dias === 1 ? ' (ayer)' : ` (hace ${dias} días)`}` : 'Sin registros todavía'} · creada el ${fechaCorta(String(e.creado_en).slice(0, 10))}</div>
        <div class="botones-fila">
          ${e.actual ? '' : `<button type="button" onclick="entrarAEmpresa(${e.id})">Entrar</button>`}
          <button type="button" class="btn-secundario" onclick="const x=document.getElementById('limitesEmpresa_${e.id}'); x.style.display = x.style.display === 'none' ? '' : 'none';">Límites</button>
          <button type="button" class="btn-secundario" onclick="activarEmpresa(${e.id}, ${!e.activa})">${e.activa ? 'Suspender' : 'Reactivar'}</button>
        </div>
      </div>`;
    }).join('')}</div>
    <div class="sub" style="margin-top:12px;">Para preparar una empresa nueva: entra a ella, crea su primera granja en <b>Mi empresa → Granjas</b> y agrega a su administrador en <b>Usuarios y avisos</b>. Desde ahí, su administrador crea a sus supervisores y galponeros. Una empresa suspendida no puede entrar a la app, pero sus datos se conservan.</div>`;
  cargarUsoEspacio();
}

// ---------- Espacio usado por empresa (superadmin) ----------
// Límite de la base de datos del plan gratuito de Supabase (cámbialo si subes de plan)
var LIMITE_BD_MB = 500;
var LIMITE_FOTOS_MB = 1024;   // almacenamiento de archivos del plan gratuito (1 GB)

function fmtTamano(bytes){
  const mb = (bytes || 0) / 1048576;
  if (mb >= 1024) return fmtNum(mb / 1024, 2) + ' GB';
  if (mb >= 10) return fmtNum(mb, 0) + ' MB';
  if (mb >= 0.1) return fmtNum(mb, 1) + ' MB';
  return fmtNum((bytes || 0) / 1024, 0) + ' KB';
}

async function cargarUsoEspacio(){
  const cont = document.getElementById('usoEspacioResumen');
  if (!cont) return;
  const { data, error } = await supabaseClient.rpc('uso_espacio_empresas');
  if (error){
    cont.innerHTML = funcionNoExiste(error)
      ? '<div class="sub">Para ver el espacio usado por cada empresa, ejecuta en Supabase <b>sql/24_espacio_por_empresa.sql</b>.</div>'
      : `<div class="sub">No se pudo calcular el espacio: ${esc(mensajeError(error))}</div>`;
    return;
  }
  const d = data || {};
  const total = Number(d.total) || 0;
  const rFotos = await supabaseClient.rpc('uso_fotos_empresas');
  const fotosEmp = {};
  (rFotos.error ? [] : (rFotos.data || [])).forEach(f => { fotosEmp[f.empresa_id] = f; });
  const bytesFotos = Object.values(fotosEmp).reduce((a, f) => a + (Number(f.bytes) || 0), 0);
  const nFotos = Object.values(fotosEmp).reduce((a, f) => a + (Number(f.fotos) || 0), 0);
  const pctFotos = Math.min(100, bytesFotos / (LIMITE_FOTOS_MB * 1048576) * 100);
  const limite = LIMITE_BD_MB * 1048576;
  const pct = Math.min(100, total / limite * 100);
  const hoy = hoyISO();
  const empresas = d.empresas || [];
  const suma = empresas.reduce((a, e) => a + (Number(e.bytes) || 0), 0);
  // Ritmo de crecimiento: lo que ocupa cada empresa dividido para los días que lleva registrando
  let porDia = 0;
  empresas.forEach(e => {
    if (!e.primer_registro || !e.bytes) return;
    porDia += Number(e.bytes) / Math.max(30, diasEntre(e.primer_registro, hoy) + 1);
  });
  let proyeccion = '';
  if (porDia > 0){
    const dias = Math.max(0, limite - total) / porDia;
    const anios = dias / 365;
    proyeccion = anios >= 50 ? 'Al ritmo actual, el espacio alcanza para <b>más de 50 años</b>.'
      : anios >= 2 ? `Al ritmo actual, el espacio alcanza para unos <b>${fmtNum(anios, 0)} años</b> más.`
      : `Al ritmo actual, el espacio alcanza para unos <b>${fmtNum(Math.max(0, dias / 30), 0)} meses</b> más.`;
    proyeccion += ` <span class="sub">(crece unos ${fmtTamano(porDia * 30)} al mes)</span>`;
  }
  const nivel = pct >= 85 ? 'alto' : pct >= 60 ? 'medio' : 'bajo';
  cont.innerHTML = `
    <div class="cab"><b>💾 Espacio de la base de datos</b><span>${fmtTamano(total)} de ${fmtNum(LIMITE_BD_MB, 0)} MB · ${fmtNum(pct, pct < 10 ? 1 : 0)} %</span></div>
    <div class="barra-uso ${nivel}"><div style="width:${Math.max(pct, 0.5)}%"></div></div>
    <div class="sub">Datos de las empresas: ${fmtTamano(suma)} · catálogo común y sistema: ${fmtTamano(Math.max(0, total - suma))}</div>
    ${proyeccion ? `<div style="margin-top:4px;">${proyeccion}</div>` : ''}
    ${rFotos.error ? '' : `<div class="cab" style="margin-top:12px;"><b>📷 Fotos de mortalidad</b><span>${fmtTamano(bytesFotos)} de ${fmtNum(LIMITE_FOTOS_MB / 1024, 0)} GB · ${fmtNum(nFotos, 0)} foto(s)</span></div>
    <div class="barra-uso ${pctFotos >= 85 ? 'alto' : pctFotos >= 60 ? 'medio' : 'bajo'}"><div style="width:${Math.max(pctFotos, 0.5)}%"></div></div>`}
    ${pct >= 60 ? `<div class="sub" style="color:#B42318; margin-top:4px;">${pct >= 85 ? 'Ya casi está lleno: conviene pasar a un plan de pago pronto.' : 'Pasó del 60 %: ve planificando el cambio a un plan de pago.'}</div>` : ''}`;
  empresas.forEach(e => {
    const el = document.getElementById('usoEmp_' + e.id);
    if (!el) return;
    const b = Number(e.bytes) || 0;
    const kb = e.registros ? b / e.registros / 1024 : 0;
    const fe = fotosEmp[e.id];
    el.innerHTML = `💾 <b>${fmtTamano(b)}</b> de espacio${e.registros ? ` · ${fmtNum(e.registros, 0)} registros diarios` : ''}${fe ? ` · 📷 ${fmtNum(fe.fotos, 0)} foto(s), ${fmtTamano(fe.bytes)}` : ''}`;
    el.title = e.registros ? `${fmtNum(e.registros, 0)} registros diarios · unos ${fmtNum(kb, 1)} KB por registro con todo lo que lleva` : 'Sin registros diarios todavía';
  });
}

async function crearEmpresa(){
  const input = document.getElementById('nuevaEmpresaNombre');
  const nombre = (input && input.value || '').trim();
  if (!nombre){ mostrarToast('Escribe el nombre de la empresa.', 'advertencia'); return; }
  const { data, error } = await supabaseClient.rpc('crear_empresa', { p_nombre: nombre });
  if (error){ mostrarToast(mensajeError(error), 'error'); return; }
  mostrarToast(`Empresa "${nombre}" creada.`, 'exito');
  if (confirm(`¿Entrar ahora a "${nombre}" para crear su granja y su administrador?`)) await entrarAEmpresa(data);
  else renderEmpresas();
}

async function entrarAEmpresa(id){
  const { error } = await supabaseClient.rpc('cambiar_empresa', { p_empresa_id: id });
  if (error){ mostrarToast(mensajeError(error), 'error'); return; }
  // Se descarta todo lo de la empresa anterior y se vuelve a cargar la app
  try { localStorage.removeItem('angy_cache_datos'); localStorage.setItem('angy_seccion_config', 'empresas'); } catch (e) {}
  location.reload();
}

async function guardarLimitesEmpresa(id){
  const leer = k => { const v = (document.getElementById(k + id) || {}).value; return v === '' || v == null ? null : parseInt(v); };
  const lim = [leer('limG_'), leer('limGa_'), leer('limU_')];
  if (lim.some(x => x != null && (isNaN(x) || x < 0))){ mostrarToast('Los límites deben ser números de 0 en adelante, o vacíos.', 'advertencia'); return; }
  const { error } = await supabaseClient.rpc('fijar_limites_empresa', { p_empresa_id: id, p_granjas: lim[0], p_galpones: lim[1], p_usuarios: lim[2] });
  if (error){
    mostrarToast(funcionNoExiste(error) ? 'Falta ejecutar en Supabase el archivo sql/23_limites_por_empresa.sql.' : mensajeError(error), 'error', 7000);
    return;
  }
  mostrarToast('Límites guardados.', 'exito');
  renderEmpresas();
}

async function activarEmpresa(id, activa){
  if (!activa && !confirm('¿Suspender esta empresa? Sus usuarios no podrán entrar a la app hasta que la reactives. Los datos se conservan.')) return;
  const { error } = await supabaseClient.rpc('activar_empresa', { p_empresa_id: id, p_activa: activa });
  if (error){ mostrarToast(mensajeError(error), 'error'); return; }
  mostrarToast(activa ? 'Empresa reactivada.' : 'Empresa suspendida.', 'exito');
  renderEmpresas();
}

// ---------- Granjas de la empresa (administrador) ----------
function renderGranjasConfig(){
  const cont = document.getElementById('contenidoGranjas');
  if (!cont || rolActual !== 'admin') return;
  cont.innerHTML = `${granjas.length ? granjas.map(g => `<div class="fila-granja-config">
      <input type="text" value="${esc(g.nombre)}" maxlength="60" id="granjaNombre_${g.id}">
      <span class="sub">${fmtNum(galpones.filter(x => String(x.granjaId) === String(g.id)).length, 0)} galpón(es)</span>
      <button type="button" class="btn-secundario btn-chico" onclick="renombrarGranja(${JSON.stringify(g.id).replace(/"/g, '&quot;')})">Guardar nombre</button>
    </div>`).join('') : '<div class="sub">Esta empresa todavía no tiene granjas.</div>'}
    <div class="form-nueva-empresa" style="margin-top:12px;">
      <input type="text" id="nuevaGranjaNombre" maxlength="60" placeholder="Nombre de la nueva granja">
      <button type="button" onclick="crearGranja()">+ Agregar granja</button>
    </div>`;
}

async function crearGranja(){
  const nombre = (document.getElementById('nuevaGranjaNombre').value || '').trim();
  if (!nombre){ mostrarToast('Escribe el nombre de la granja.', 'advertencia'); return; }
  const { data, error } = await supabaseClient.from('granjas').insert([{ nombre }]).select().single();
  if (error){ mostrarToast('No se pudo crear la granja: ' + mensajeError(error), 'error'); return; }
  // Cada granja nace con su bodega general (para el inventario)
  const { error: errB } = await supabaseClient.from('bodegas').insert([{ granja_id: data.id, nombre: 'Bodega ' + nombre }]);
  if (errB) console.warn('Bodega de la granja nueva', errB);
  granjas.push(data);
  if (!granjaActual) granjaActual = data;
  try { await cargarExistencias(); } catch (e) {}
  actualizarSelectorGranja();
  renderGridGalpones();
  renderDashboardResumen();
  renderGranjasConfig();
  mostrarToast(`Granja "${nombre}" creada. Ya puedes agregar sus galpones.`, 'exito');
}

async function renombrarGranja(id){
  const el = document.getElementById('granjaNombre_' + id);
  const nombre = (el && el.value || '').trim();
  if (!nombre){ mostrarToast('El nombre no puede quedar vacío.', 'advertencia'); return; }
  const { error } = await supabaseClient.from('granjas').update({ nombre }).eq('id', id);
  if (error){ mostrarToast(mensajeError(error), 'error'); return; }
  const g = granjas.find(x => String(x.id) === String(id));
  if (g) g.nombre = nombre;
  actualizarSelectorGranja();
  mostrarToast('Nombre guardado.', 'exito');
}

Object.assign(window, { irAEmpresas, renderEmpresas, crearEmpresa, guardarLimitesEmpresa, entrarAEmpresa, activarEmpresa, crearGranja, renombrarGranja });

Object.assign(window, { alternarMenuPerfil, cerrarMenuPerfil, ocultarRecordatorioAvisos, generarClaveTemporal, restablecerClaveUsuario, abrirCambiarClave, guardarNuevaClave, cerrarSubvistasGalpones, mostrarPestanaInventario, mostrarPestanaLote, mostrarSeccionConfig, abrirEditarLote, actualizarCamposEditarLote, guardarEditarLote, descargarLiquidacionPDF, guardarEmpresa, seleccionarLogoEmpresa, quitarLogoEmpresa, probarAvisoDesdePanel,
  mostrarTab,
  volverAGalpones,
  volverAResumenDashboard,
  aplicarRol,
  seleccionarGranja,
  seleccionarLote,
  finalizarLote,
  reabrirLote,
  verHistorialGalpon,
  verDetalleLoteCerrado,
  toggleFormNuevoGalpon,
  crearGalpon,
  toggleFormNuevoLote,
  crearLote,
  actualizarCamposNuevoLote,
  abrirFormHoy,
  guardarHoy,
  cambiarSemana,
  calcular,
  toggleSemana,
  cambiarVistaSemana,
  abrirModalEdicion, verTodasLasSemanas, agregarFilaConsumoAdmin, agregarFilaMedicinaAdmin, renderConsumosAdmin, renderMedicinasAdmin, actualizarTotalesRegistroAdmin, actualizarMuestraAdmin,
  cerrarModal,
  agregarMedicinaModal,
  eliminarMedicinaModal,
  guardarEdicionModal,
  guardarMedicinaValor,
  marcarNoSugerida,
  agregarTipoCrianza,
  toggleFormNuevoUsuario,
  actualizarCamposUsuario,
  guardarUsuario,
  quitarAccesoUsuario,
  cargarBitacora,
  toggleFormProducto,
  guardarProducto,
  actualizarCamposProducto,
  cargarInventario,
  renderMovimientos,
  abrirFormEconomia,
  cerrarFormEconomia,
  actualizarFormVenta,
  actualizarTotalVenta,
  guardarEconomia,
  eliminarCosto,
  anularVenta,
  abrirFormIncubacion,
  cerrarFormIncubacion,
  guardarIncubacion,
  eliminarIncubacion,
  abrirFormMovimiento,
  cerrarFormMovimiento,
  agregarLineaMovimiento,
  actualizarLineaMovimiento,
  guardarMovimiento,
  anularMovimiento,
  crearBodega,
  cambiarEstadoBodega,
  crearProveedor,
  actualizarUnidadesConsumo,
  cambiarTareaTactil,
  cambiarDiaTactil,
  agregarMedicinaTactil,
  eliminarMedicinaTactil,
  agregarPesoMuestra,
  quitarUltimoPesoMuestra,
  agregarConsumoTactil,
  eliminarConsumoTactil,
  renderizarConsumoTactil,
  guardarTactil,
  salirModoGalponero,
  iniciarSesion,
  cerrarSesion,
  activarAvisos,
  guardarConfigAviso,
  guardarPreferenciasAvisos,
  desactivarAvisosDesdePanel,
  // Razas
  toggleFormNuevaRaza,
  agregarFilaGuia,
  agregarFilaManejo,
  guardarNuevaRaza,
  // Dashboard
  mostrarDetalleGalpon,
  renderVistaSemanalGeneral,
  renderVistaDiariaGeneral,
  mostrarToast,
});

// ============================================================
//  VERIFICACIÓN DE SESIÓN AL ARRANCAR (funciona sin internet)
// ============================================================
function emailDeSesionGuardada(){
  try {
    const clave = Object.keys(localStorage).find(k => /^sb-.*-auth-token$/.test(k));
    const guardada = clave ? JSON.parse(localStorage.getItem(clave)) : null;
    return guardada && guardada.user ? guardada.user.email : null;
  } catch (e) { return null; }
}

async function verificarSesionActiva() {
  document.getElementById('pantallaLogin').style.display = 'flex';
  mostrarSplash();

  let session = null;
  try {
    const { data } = await supabaseClient.auth.getSession();
    session = data ? data.session : null;
  } catch (e) { console.warn('No se pudo leer la sesión guardada', e); }

  if (session && session.user){
    const c = leerRolDeCache(String(session.user.email || '').toLowerCase());
    mostrarCargandoLogin(true, c && c.nombre);
  }
  // Sin internet, Supabase no puede renovar una sesión vencida: se usa el correo
  // de la sesión guardada en el equipo (se renueva sola al volver la conexión)
  let emailSesion = session && session.user ? session.user.email : null;
  if (!emailSesion && !navigator.onLine) emailSesion = emailDeSesionGuardada();
  if (!emailSesion) { mostrarCargandoLogin(false); return; }   // sin sesión: se queda el login

  const email = emailSesion.toLowerCase();
  let perfil = null;
  try {
    perfil = await obtenerPerfil(email);
    if (perfil) guardarRolEnCache(email, perfil);
  } catch (e) {
    // Sin internet: se usa el rol que este mismo usuario tuvo en su último ingreso
    if (esErrorDeRed(e)) perfil = leerRolDeCache(email);
  }

  if (!perfil || !['admin', 'supervisor', 'galponero'].includes(perfil.rol)) {
    // Sin rol confirmado no se entra (nunca se asume administrador)
    if (navigator.onLine) await supabaseClient.auth.signOut();
    mostrarCargandoLogin(false);
    return;
  }

  await completarLogin(perfil.rol, email);
}

verificarSesionActiva();

// App instalable y disponible sin internet (PWA)
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(err => console.warn('No se pudo activar el modo sin conexión', err));
  });
}

// ============================================================
//  CONTROL DE MORTALIDAD: fotos del galponero y verificación del supervisor
// ============================================================
var _controlMort = { disponible: true, verificaciones: {}, fotos: {}, urls: {} };

function faltaTablaControl(error){
  return /does not exist|schema cache|Could not find|relation/i.test((error && (error.message || error.details)) || '');
}

async function cargarControlMortalidad(g){
  if (!g || !_controlMort.disponible || !supabaseClient) return;
  const desdeFotos = fechaISO(new Date(Date.now() - 30 * 86400000));
  const [rv, rf] = await Promise.all([
    supabaseClient.from('verificaciones_mortalidad').select('*').eq('lote_id', g.id).order('hasta', { ascending: false }).order('id', { ascending: false }),
    supabaseClient.from('fotos_mortalidad').select('*').eq('lote_id', g.id).gte('fecha', desdeFotos).order('fecha', { ascending: false }).order('id', { ascending: false })
  ]);
  if (rv.error || rf.error){
    if (faltaTablaControl(rv.error || rf.error)) _controlMort.disponible = false;
    else console.warn('Control de mortalidad', rv.error || rf.error);
    return;
  }
  _controlMort.verificaciones[g.id] = rv.data || [];
  _controlMort.fotos[g.id] = rf.data || [];
}

// Aves registradas como muertas entre dos fechas (incluidas)
function mortalidadRegistradaEntre(g, desde, hasta){
  const e = registrosSimple[g.id] || {};
  return Object.keys(e).filter(k => k >= desde && k <= hasta).reduce((s, k) => s + (e[k].mort || 0), 0);
}

function siguienteDia(iso){ const d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + 1); return fechaISO(d); }

function renderControlMortalidad(){
  const panel = document.getElementById('panelControlMortalidad');
  if (!panel) return;
  const g = loteActual;
  if (!g || !esStaff()){ panel.style.display = 'none'; return; }
  panel.style.display = 'block';
  const cont = document.getElementById('contenidoControlMortalidad');
  if (!_controlMort.disponible){
    cont.innerHTML = '<div class="sub">Para usar las verificaciones y las fotos de la mortalidad, ejecuta en Supabase <b>sql/25_control_de_mortalidad.sql</b>.</div>';
    return;
  }
  const ver = _controlMort.verificaciones[g.id] || [];
  const fotos = _controlMort.fotos[g.id] || [];
  const hoy = hoyISO();
  const desde = ver.length ? siguienteDia(ver[0].hasta) : (esFechaCalculable(g.fechaIngreso) ? g.fechaIngreso : hoy);
  const pendientes = desde <= hoy ? mortalidadRegistradaEntre(g, desde, hoy) : 0;
  const diasSin = ver.length ? diasEntre(ver[0].hasta, hoy) : null;
  const fotosPend = fotos.filter(f => f.fecha >= desde).length;
  const resumen = ver.length
    ? `Última verificación: <b>${fechaCorta(ver[0].hasta)}</b> (${diasSin === 0 ? 'hoy' : diasSin === 1 ? 'ayer' : `hace ${diasSin} días`}).`
    : 'Este lote todavía no tiene verificaciones.';
  cont.innerHTML = `
    <div class="resumen-control">
      <div>${resumen} Desde entonces se registraron <b>${fmtNum(pendientes, 0)}</b> aves muertas${fotosPend ? ` y hay <b>${fotosPend}</b> foto(s)` : ''}.</div>
      <button type="button" onclick="abrirVerificacionMortalidad()">✔ Verificar mortalidad</button>
    </div>
    <div id="formVerificacionMort" class="form-verificacion" style="display:none;">
      <div class="campos-verificacion">
        <label>Desde<input type="date" id="verMortDesde" value="${desde <= hoy ? desde : hoy}" max="${hoy}" onchange="actualizarReportadasVerificacion()"></label>
        <label>Hasta<input type="date" id="verMortHasta" value="${hoy}" max="${hoy}" onchange="actualizarReportadasVerificacion()"></label>
        <label>Registradas por el galponero<input type="text" id="verMortReportadas" readonly></label>
        <label>Aves muertas que contaste<input type="number" id="verMortContadas" min="0" inputmode="numeric" placeholder="0"></label>
      </div>
      <input type="text" id="verMortNota" maxlength="300" placeholder="Nota (opcional): dónde estaban, estado de las aves…">
      <div class="botones-fila">
        <button type="button" onclick="guardarVerificacionMortalidad()">Guardar verificación</button>
        <button type="button" class="btn-secundario" onclick="document.getElementById('formVerificacionMort').style.display='none'">Cancelar</button>
      </div>
    </div>
    ${ver.length ? `<div class="seccion-titulo">Verificaciones</div>
      <div class="lista-verificaciones">${ver.slice(0, 8).map(v => {
        const dif = v.reportadas - v.contadas;
        const estado = dif === 0 ? '<span class="pill ok-pill">✓ Cuadra</span>'
          : dif > 0 ? `<span class="pill mal-pill">⚠ Faltan ${fmtNum(dif, 0)}</span>`
          : `<span class="pill aviso-pill">+${fmtNum(-dif, 0)} sin registrar</span>`;
        return `<div class="fila-verificacion">
          <div><b>${fechaCorta(v.desde)}${v.desde !== v.hasta ? ' – ' + fechaCorta(v.hasta) : ''}</b> · registradas ${fmtNum(v.reportadas, 0)} · contadas ${fmtNum(v.contadas, 0)} ${estado}
            <div class="sub">${esc(v.verificada_por || '')}${v.nota ? ' · ' + esc(v.nota) : ''}</div></div>
          ${rolActual === 'admin' ? `<button type="button" class="btn-secundario btn-chico" onclick="eliminarVerificacionMortalidad(${v.id})">Eliminar</button>` : ''}
        </div>`;
      }).join('')}</div>` : ''}
    <div class="seccion-titulo">Fotos de la mortalidad (últimos 30 días)</div>
    ${fotos.length ? `<div class="galeria-mort">${fotos.slice(0, 24).map(f => `
      <a class="foto-mort" href="#" onclick="verFotoMortalidad(${f.id}); return false;" title="${f.en_el_momento ? 'Tomada en el momento' : 'Foto antigua o de la galería'}">
        <img id="imgMort_${f.id}" alt="Mortalidad ${fechaCorta(f.fecha)}" loading="lazy">
        <span class="pie">${fechaCorta(f.fecha)}${f.en_el_momento ? '' : ' <b class="foto-dudosa">⚠ galería</b>'}</span>
      </a>`).join('')}</div>`
      : '<div class="sub">El galponero todavía no ha subido fotos. Puede tomarlas en la pestaña Mortalidad de su registro diario.</div>'}`;
  cargarMiniaturasMortalidad(fotos.slice(0, 24));
}

async function cargarMiniaturasMortalidad(fotos){
  const faltan = fotos.filter(f => !_controlMort.urls[f.ruta]).map(f => f.ruta);
  if (faltan.length){
    const { data, error } = await supabaseClient.storage.from('mortalidad').createSignedUrls(faltan, 3600);
    if (error){ console.warn('Fotos de mortalidad', error); return; }
    (data || []).forEach(d => { if (d.signedUrl) _controlMort.urls[d.path] = d.signedUrl; });
  }
  fotos.forEach(f => { const img = document.getElementById('imgMort_' + f.id); if (img && _controlMort.urls[f.ruta]) img.src = _controlMort.urls[f.ruta]; });
}

function verFotoMortalidad(id){
  const g = loteActual;
  const f = g && (_controlMort.fotos[g.id] || []).find(x => x.id === id);
  if (!f || !_controlMort.urls[f.ruta]) return;
  const tomada = f.tomada_en ? new Date(f.tomada_en).toLocaleString('es-EC', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';
  const subida = new Date(f.subida_en).toLocaleString('es-EC', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const m = document.createElement('div');
  m.className = 'visor-foto-mort';
  m.onclick = () => m.remove();
  m.innerHTML = `<img src="${_controlMort.urls[f.ruta]}" alt="Foto de mortalidad">
    <div class="pie">Registro del ${fechaCorta(f.fecha)} · foto tomada: ${tomada} · subida: ${subida} · ${esc(f.subida_por || '')}
    ${f.en_el_momento ? '' : '<br><b>⚠ La foto no se tomó en ese momento (es antigua o de la galería).</b>'}<br><span class="sub">Toca para cerrar</span></div>`;
  document.body.appendChild(m);
}

function abrirVerificacionMortalidad(){
  const f = document.getElementById('formVerificacionMort');
  if (!f) return;
  f.style.display = '';
  actualizarReportadasVerificacion();
  document.getElementById('verMortContadas').focus();
}

function actualizarReportadasVerificacion(){
  const g = loteActual;
  const d = document.getElementById('verMortDesde').value, h = document.getElementById('verMortHasta').value;
  document.getElementById('verMortReportadas').value = g && d && h && d <= h ? fmtNum(mortalidadRegistradaEntre(g, d, h), 0) + ' aves' : '—';
}

async function guardarVerificacionMortalidad(){
  const g = loteActual;
  if (!g) return;
  const desde = document.getElementById('verMortDesde').value, hasta = document.getElementById('verMortHasta').value;
  const txt = document.getElementById('verMortContadas').value;
  const contadas = parseInt(txt);
  if (!desde || !hasta || desde > hasta){ mostrarToast('Revisa las fechas: "desde" no puede ser después de "hasta".', 'advertencia'); return; }
  if (txt === '' || isNaN(contadas) || contadas < 0){ mostrarToast('Escribe cuántas aves muertas contaste (puede ser 0).', 'advertencia'); return; }
  const reportadas = mortalidadRegistradaEntre(g, desde, hasta);
  const nota = (document.getElementById('verMortNota').value || '').trim() || null;
  const { error } = await supabaseClient.from('verificaciones_mortalidad').insert([{ lote_id: g.id, desde, hasta, reportadas, contadas, nota }]);
  if (error){ mostrarToast('No se pudo guardar la verificación: ' + mensajeError(error), 'error'); return; }
  const dif = reportadas - contadas;
  mostrarToast(dif === 0 ? 'Verificación guardada: cuadra con lo registrado.' : dif > 0
    ? `Verificación guardada: faltan ${dif} ave(s) muertas frente a lo registrado.` : `Verificación guardada: contaste ${-dif} ave(s) más de las registradas.`, dif > 0 ? 'advertencia' : 'exito', 6000);
  await cargarControlMortalidad(g);
  renderCopilotoLote();
}

async function eliminarVerificacionMortalidad(id){
  if (!confirm('¿Eliminar esta verificación?')) return;
  const { error } = await supabaseClient.from('verificaciones_mortalidad').delete().eq('id', id);
  if (error){ mostrarToast(mensajeError(error), 'error'); return; }
  await cargarControlMortalidad(loteActual);
  renderCopilotoLote();
}

// ---------- Foto de la mortalidad (galponero) ----------
async function actualizarEstadoFotoMort(){
  const fila = document.getElementById('filaFotoMort');
  const est = document.getElementById('estadoFotoMort');
  const g = loteActual;
  if (!fila || !est) return;
  if (!_controlMort.disponible || !g){ fila.style.display = 'none'; return; }
  fila.style.display = '';
  const fecha = fechaTactilActual;
  const { data, error } = await supabaseClient.from('fotos_mortalidad').select('id').eq('lote_id', g.id).eq('fecha', fecha);
  if (error){
    if (faltaTablaControl(error)){ _controlMort.disponible = false; fila.style.display = 'none'; }
    return;
  }
  if (loteActual !== g || fechaTactilActual !== fecha) return;
  const n = (data || []).length;
  est.innerHTML = n ? `✓ <b>${n}</b> foto(s) guardada(s) de este día` : 'Opcional: toma la foto de las aves muertas antes de llevarlas a la compostera.';
}

async function procesarFotoMortalidad(file, lineas){
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const k = Math.min(1, 1280 / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * k), h = Math.round(img.naturalHeight * k);
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const x = c.getContext('2d');
    x.drawImage(img, 0, 0, w, h);
    // Sello con el galpón, el día del registro y la hora de la foto
    const fs = Math.max(14, Math.round(w / 42));
    const alto = fs * 1.35 * lineas.length + fs * 0.7;
    x.fillStyle = 'rgba(0,0,0,.6)';
    x.fillRect(0, h - alto, w, alto);
    x.fillStyle = '#fff';
    x.font = `600 ${fs}px sans-serif`;
    lineas.forEach((t, i) => x.fillText(t, fs * 0.6, h - alto + fs * 0.35 + fs * 1.35 * (i + 1) - fs * 0.25));
    return await new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('No se pudo comprimir la foto')), 'image/jpeg', 0.72));
  } finally { URL.revokeObjectURL(url); }
}

async function subirFotoMortalidad(input){
  const file = input.files && input.files[0];
  input.value = '';
  const g = loteActual, fecha = fechaTactilActual;
  if (!file || !g || !fecha) return;
  const est = document.getElementById('estadoFotoMort');
  if (est) est.textContent = 'Subiendo la foto…';
  const tomada = file.lastModified ? new Date(file.lastModified) : null;
  const enElMomento = !!tomada && Math.abs(Date.now() - tomada.getTime()) < 15 * 60000;
  const galpon = galponDeLote(g);
  const fmt = d => d.toLocaleString('es-EC', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  let blob;
  try {
    blob = await procesarFotoMortalidad(file, [
      `${galpon ? galpon.nombre : 'Galpón'} · Mortalidad del ${fechaCorta(fecha)}`,
      `Foto: ${tomada ? fmt(tomada) : '—'}${enElMomento ? '' : ' (no tomada en este momento)'} · ${usuarioActualEmail || ''}`
    ]);
  } catch (e){
    mostrarToast('No se pudo leer la foto. Intenta tomarla de nuevo.', 'error');
    actualizarEstadoFotoMort();
    return;
  }
  const ruta = `${empresaActualId || 1}/${g.id}/${fecha}/${Date.now()}_${Math.random().toString(36).slice(2, 7)}.jpg`;
  const up = await supabaseClient.storage.from('mortalidad').upload(ruta, blob, { contentType: 'image/jpeg', upsert: false });
  if (up.error){
    mostrarToast(/fetch|network|Failed/i.test(up.error.message || '') ? 'Sin conexión: la foto no se subió. Tómala de nuevo cuando tengas señal.' : 'No se pudo subir la foto: ' + mensajeError(up.error), 'error', 7000);
    actualizarEstadoFotoMort();
    return;
  }
  const { error } = await supabaseClient.from('fotos_mortalidad').insert([{
    lote_id: g.id, fecha, ruta, bytes: blob.size, tomada_en: tomada ? tomada.toISOString() : null, en_el_momento: enElMomento
  }]);
  if (error){ mostrarToast('No se pudo guardar la foto: ' + mensajeError(error), 'error'); actualizarEstadoFotoMort(); return; }
  mostrarToast(enElMomento ? 'Foto guardada.' : 'Foto guardada. Ojo: no parece tomada en este momento; usa la cámara.', enElMomento ? 'exito' : 'advertencia', 6000);
  actualizarEstadoFotoMort();
}


// ============================================================
//  GUÍA PROPIA DE CADA GRANJA
//  Se calcula con los MEJORES lotes cerrados de la granja (misma raza y tipo).
//  Cada granja elige qué guía manda: la de la casa, ambas o solo la propia.
// ============================================================
var MIN_LOTES_GUIA_PROPIA = 3;
var _cacheGuias = {};
function invalidarGuias(){ Object.keys(_cacheGuias).forEach(k => delete _cacheGuias[k]); }

function granjaDeLote(g){
  const gp = g && galpones.find(x => String(x.id) === String(g.galponId));
  return gp ? granjas.find(x => String(x.id) === String(gp.granjaId)) || null : null;
}
function filaGuiaPropia(granjaId, razaCasa){
  return razasDB.find(r => r.guia_base && r.guia_base === razaCasa && String(r.granja_id) === String(granjaId)) || null;
}
function esGuiaPropia(nombre){ return razasDB.some(r => r.nombre === nombre && r.guia_base); }

// La guía que usa un lote según lo que eligió su granja. Con la guía propia, lo que ella no trae
// (temperatura, densidad, plan sanitario…) se completa con la de la casa; en reproductoras el
// alimento siempre sigue el programa de restricción de la casa.
function guiaDe(g){
  if (!g) return null;
  const casa = guiasRaza[g.raza] || null;
  const gr = granjaDeLote(g);
  const modo = (gr && gr.modo_guia) || 'casa';
  if (modo === 'casa') return casa;
  const fila = filaGuiaPropia(gr.id, g.raza);
  const propia = fila && guiasRaza[fila.nombre];
  if (!propia) return casa;
  const clave = fila.nombre + '|' + modo + '|' + g.tipo;
  if (_cacheGuias[clave]) return _cacheGuias[clave];
  const semanas = {};
  new Set([...Object.keys(casa ? casa.semanas : {}), ...Object.keys(propia.semanas || {})]).forEach(w => {
    const c = (casa && casa.semanas[w]) || {}, pr = propia.semanas[w] || {};
    const f = { ...c };
    Object.keys(pr).forEach(k => { if (pr[k] != null) f[k] = pr[k]; });
    if (g.tipo === 'reproductora'){
      ['alimentoHembraG', 'alimentoMachoG'].forEach(k => { if (c[k] != null) f[k] = c[k]; else delete f[k]; });
    }
    semanas[w] = f;
  });
  return (_cacheGuias[clave] = {
    tipo: (casa || propia).tipo, semanas,
    manejo: casa && casa.manejo && casa.manejo.length ? casa.manejo : (propia.manejo || []),
    propia: fila.nombre, modo
  });
}

// Puntaje para ordenar los lotes: IEP en engorde; postura × viabilidad en ponedoras y reproductoras
function evaluarLoteHistorico(l, dias){
  const ini = l.numInicial || 0;
  if (!dias.length || !ini) return null;
  const primero = dias[0].dia, ultimo = dias[dias.length - 1].dia;
  const completo = dias.length >= 14 && dias.length >= 0.8 * (ultimo - primero + 1);
  const mort = dias.reduce((s, d) => s + (d.mort || 0), 0);
  const viab = 100 * (ini - mort) / ini;
  let puntaje = null, medida = '';
  if (l.tipo === 'engorde'){
    let peso = null;
    dias.forEach(d => { if (d.peso) peso = num(d.peso); });
    const kg = dias.reduce((s, d) => s + num(d.cons), 0);
    if (peso && kg > 0 && ini - mort > 0){
      const conv = kg / ((ini - mort) * peso / 1000);
      puntaje = viab * (peso / 1000) / (ultimo * conv) * 100;
      medida = 'IEP';
    } else { puntaje = viab; medida = 'viabilidad %'; }
  } else {
    let machos = l.numInicialM || 0;
    const hd = [];
    dias.forEach(d => {
      const hembras = d.saldoAntes - Math.max(0, machos);
      machos -= d.mortM || 0;
      const huevos = (d.huevoComercial || 0) + (d.huevoFertil || 0) + (d.huevoExtra || 0) + (d.huevoRoto || 0);
      if (d.dia >= 140 && hembras > 0) hd.push(100 * huevos / hembras);
    });
    if (hd.length >= 14){ puntaje = promedio(hd) * viab / 100; medida = 'postura × viabilidad'; }
    else { puntaje = viab; medida = 'viabilidad %'; }
  }
  return { completo, puntaje, medida, viab, edad: ultimo };
}

async function datosLotesCerrados(granjaId, razaCasa){
  const idsGalpones = galpones.filter(x => String(x.granjaId) === String(granjaId)).map(x => String(x.id));
  const cerrados = lotes.filter(l => l.finalizado && l.raza === razaCasa && idsGalpones.includes(String(l.galponId)) && l.numInicial && esFechaCalculable(l.fechaIngreso));
  if (!cerrados.length) return [];
  const datos = [];
  for (let i = 0; i < cerrados.length; i += 40){
    const parte = cerrados.slice(i, i + 40);
    const { data, error } = await supabaseClient.from('registros_diarios').select(SELECT_REGISTRO).in('lote_id', parte.map(l => l.id));
    if (error) throw error;
    parte.forEach(l => {
      const entradas = {};
      (data || []).filter(r => String(r.lote_id) === String(l.id)).forEach(r => { entradas[r.fecha] = mapearRegistro(r); });
      const dias = diasDeVida(l, entradas);
      const ev = evaluarLoteHistorico(l, dias);
      if (ev) datos.push({ lote: l, dias, ...ev });
    });
  }
  return datos;
}

// Promedia semana a semana (y día a día) los lotes elegidos
function construirGuiaDesdeLotes(elegidos, tipo){
  const porDia = {};   // dia -> { g: [], ml: [] }
  const semanas = {};
  const empuja = (obj, k, v) => { (obj[k] = obj[k] || []).push(v); };
  const acumW = {};    // w -> { peso: [], mort: [], hd: [] }
  elegidos.forEach(({ lote, dias }) => {
    const ini = lote.numInicial, desdeInicio = !edadIngresoDias(lote);
    let mortAcum = 0, machos = lote.numInicialM || 0;
    const ultimo = dias[dias.length - 1].dia;
    const porW = {};
    dias.forEach(d => {
      const w = Math.ceil(d.dia / 7);
      const pw = porW[w] = porW[w] || { peso: [], hd: [] };
      if (d.saldoAntes > 0){
        const x = porDia[d.dia] = porDia[d.dia] || { g: [], ml: [] };
        if (num(d.cons) > 0) x.g.push(num(d.cons) * 1000 / d.saldoAntes);
        if (num(d.agua) > 0) x.ml.push(num(d.agua) * 1000 / d.saldoAntes);
      }
      if (d.peso) pw.peso.push(num(d.peso));
      if (tipo !== 'engorde'){
        const hembras = d.saldoAntes - Math.max(0, machos);
        machos -= d.mortM || 0;
        const huevos = (d.huevoComercial || 0) + (d.huevoFertil || 0) + (d.huevoExtra || 0) + (d.huevoRoto || 0);
        if (hembras > 0 && huevos > 0) pw.hd.push(100 * huevos / hembras);
      }
    });
    // mortalidad acumulada al final de cada semana completa
    if (desdeInicio){
      for (let w = 1; 7 * w <= ultimo; w++){
        mortAcum = dias.filter(d => d.dia <= 7 * w).reduce((s, d) => s + (d.mort || 0), 0);
        empuja(acumW[w] = acumW[w] || {}, 'mort', 100 * mortAcum / ini);
      }
    }
    Object.entries(porW).forEach(([w, v]) => {
      const a = acumW[w] = acumW[w] || {};
      if (v.peso.length) empuja(a, 'peso', promedio(v.peso));
      if (v.hd.length >= 4) empuja(a, 'hd', promedio(v.hd));
    });
  });
  const dias = Object.keys(porDia).map(Number);
  const maxW = Math.max(0, ...Object.keys(acumW).map(Number), ...dias.map(d => Math.ceil(d / 7)));
  let acumG = 0, acumOk = true;
  for (let w = 1; w <= maxW; w++){
    const f = {};
    const a = acumW[w] || {};
    if (a.peso) f.pesoEsperadoG = Math.round(promedio(a.peso));
    if (a.mort) f.mortAcumPct = Math.round(promedio(a.mort) * 100) / 100;
    if (a.hd) f.produccionPct = Math.round(promedio(a.hd) * 10) / 10;
    if (tipo !== 'reproductora'){
      const gDia = [], mlDia = [];
      for (let i = 1; i <= 7; i++){
        const x = porDia[7 * (w - 1) + i];
        const gp = x && x.g.length ? promedio(x.g) : null;
        gDia.push(gp != null ? Math.round(gp) : null);
        mlDia.push(x && x.ml.length ? Math.round(promedio(x.ml)) : null);
        if (gp == null) acumOk = false; else acumG += gp;
      }
      if (gDia.some(v => v != null)) f.alimentoDiaG = gDia;
      if (mlDia.some(v => v != null)) f.aguaDiaMl = mlDia;
      if (acumOk) f.consumoAcumG = Math.round(acumG);
    }
    if (Object.keys(f).length) semanas[w] = f;
  }
  return semanas;
}

async function generarGuiaPropia(granjaId, razaCasa){
  if (rolActual !== 'admin') return;
  const gr = granjas.find(x => String(x.id) === String(granjaId));
  if (!gr) return;
  const existente = filaGuiaPropia(granjaId, razaCasa);
  if (existente && !confirm('Se volverá a calcular la guía propia con los lotes cerrados de hoy. Si la corregiste a mano, esos cambios se reemplazan. ¿Continuar?')) return;
  mostrarToast('Calculando la guía propia…', 'info', 2500);
  let datos;
  try { datos = await datosLotesCerrados(granjaId, razaCasa); }
  catch (e){ mostrarToast('No se pudieron leer los lotes: ' + mensajeError(e), 'error'); return; }
  const validos = datos.filter(d => d.completo && d.puntaje != null);
  if (validos.length < MIN_LOTES_GUIA_PROPIA){
    mostrarToast(`Hacen falta al menos ${MIN_LOTES_GUIA_PROPIA} lotes cerrados con datos completos de ${razaCasa} en esta granja (hay ${validos.length}).`, 'advertencia', 7000);
    return;
  }
  // El mejor tercio, y nunca menos de 2 lotes: un solo lote puede ser suerte
  const ordenados = [...validos].sort((a, b) => b.puntaje - a.puntaje);
  const elegidos = ordenados.slice(0, Math.max(2, Math.ceil(validos.length / 3)));
  const tipo = (guiasRaza[razaCasa] && guiasRaza[razaCasa].tipo) || elegidos[0].lote.tipo;
  const semanas = construirGuiaDesdeLotes(elegidos, tipo);
  if (!Object.keys(semanas).length){ mostrarToast('Los lotes no tienen datos suficientes para armar la guía.', 'advertencia'); return; }
  const resumen = d => ({ id: d.lote.id, numero: d.lote.numero, galpon: (galponDeLote(d.lote) || {}).nombre || '', ingreso: d.lote.fechaIngreso, puntaje: Math.round(d.puntaje * 10) / 10 });
  const lotesBase = { medida: elegidos[0].medida, usados: elegidos.map(resumen), todos: [...validos].sort((a, b) => String(a.lote.fechaIngreso).localeCompare(String(b.lote.fechaIngreso))).map(resumen) };
  const fila = { guia_semanas: semanas, lotes_base: lotesBase, generada_en: new Date().toISOString() };
  const nombre = existente ? existente.nombre : `${razaCasa} · ${gr.nombre}`;
  const { error } = existente
    ? await supabaseClient.from('razas').update(fila).eq('id', existente.id)
    : await supabaseClient.from('razas').insert([{ ...fila, nombre, tipo_crianza: tipo, plan_manejo: [], granja_id: gr.id, guia_base: razaCasa }]);
  if (error){
    mostrarToast(/guia_base|granja_id|lotes_base|column/i.test(error.message || '') ? 'Para la guía propia, ejecuta en Supabase sql/28_guia_propia.sql.' : 'No se pudo guardar la guía propia: ' + mensajeError(error), 'error', 7000);
    return;
  }
  await recargarRazas();
  if ((gr.modo_guia || 'casa') === 'casa') await cambiarModoGuia(gr.id, 'ambas', true);
  mostrarToast(`Guía propia "${nombre}" lista: ${elegidos.length} mejores lotes de ${validos.length}.`, 'exito', 6000);
  renderGuiasPropias();
}

async function recargarRazas(){
  const { data, error } = await supabaseClient.from('razas').select('*');
  if (error) return;
  razasDB = data || [];
  aplicarRazasDesdeBD();
  invalidarGuias();
  if (typeof renderListaRazas === 'function') renderListaRazas();
  try { guardarCacheLocal(); } catch (e) {}
}

async function cambiarModoGuia(granjaId, modo, silencioso){
  if (rolActual !== 'admin') return;
  const gr = granjas.find(x => String(x.id) === String(granjaId));
  if (!gr) return;
  const { error } = await supabaseClient.from('granjas').update({ modo_guia: modo }).eq('id', gr.id);
  if (error){
    mostrarToast(/modo_guia|column/i.test(error.message || '') ? 'Para elegir la guía, ejecuta en Supabase sql/28_guia_propia.sql.' : 'No se pudo cambiar: ' + mensajeError(error), 'error', 7000);
    renderGuiasPropias();
    return;
  }
  gr.modo_guia = modo;
  invalidarGuias();
  try { guardarCacheLocal(); } catch (e) {}
  if (!silencioso) mostrarToast({ casa: 'Esta granja usa la guía de la casa comercial.', ambas: 'La guía propia manda; la de la casa queda como referencia en las gráficas.', propia: 'Esta granja usa solo su guía propia.' }[modo], 'exito', 5000);
  renderGuiasPropias();
}

// Los últimos lotes cerrados frente a los mejores: avisa si la granja va perdiendo eficiencia
function tendenciaGuiaPropia(g){
  const gr = granjaDeLote(g);
  const fila = gr && filaGuiaPropia(gr.id, g.raza);
  const lb = fila && fila.lotes_base;
  if (!lb || !lb.usados || !lb.todos || lb.todos.length < 4) return null;
  const mejores = promedio(lb.usados.map(x => x.puntaje));
  const ultimos = promedio(lb.todos.slice(-3).map(x => x.puntaje));
  if (!(mejores > 0) || ultimos == null) return null;
  const caida = 100 * (mejores - ultimos) / mejores;
  if (caida < 7) return null;
  return `Tus 3 últimos lotes cerrados de ${g.raza} en esta granja rinden ${fmtNum(caida, 0)} % menos (${lb.medida}) que tus mejores lotes. Revisa qué cambió: pollito, alimento, densidad, ventilación o manejo.`;
}

function renderGuiasPropias(){
  const cont = document.getElementById('contenidoGuiasPropias');
  if (!cont) return;
  const panel = document.getElementById('panelGuiasPropias');
  if (panel) panel.style.display = rolActual === 'admin' ? '' : 'none';
  if (rolActual !== 'admin') return;
  if (!granjas.length){ cont.innerHTML = '<div class="sub">Todavía no hay granjas.</div>'; return; }
  cont.innerHTML = granjas.map(gr => {
    const idsGalpones = galpones.filter(x => String(x.granjaId) === String(gr.id)).map(x => String(x.id));
    const delaGranja = lotes.filter(l => idsGalpones.includes(String(l.galponId)) && l.raza && l.raza !== '—');
    const razas = [...new Set(delaGranja.map(l => l.raza))].filter(r => !esGuiaPropia(r));
    const modo = gr.modo_guia || 'casa';
    const hayPropia = razas.some(r => filaGuiaPropia(gr.id, r));
    const filas = razas.map(r => {
      const cerrados = delaGranja.filter(l => l.raza === r && l.finalizado).length;
      const fila = filaGuiaPropia(gr.id, r);
      const raz = JSON.stringify(r).replace(/"/g, '&quot;'), gid = JSON.stringify(gr.id).replace(/"/g, '&quot;');
      let estado, botones = '';
      if (fila){
        const lb = fila.lotes_base || {};
        const usados = (lb.usados || []).map(x => `${esc(x.galpon)} lote ${esc(String(x.numero))}`).join(', ');
        estado = `Generada el ${fila.generada_en ? fechaCorta(String(fila.generada_en).slice(0, 10)) : '—'} con los <b>${(lb.usados || []).length} mejores</b> de ${(lb.todos || []).length} lotes (${esc(lb.medida || '')}): ${usados}.`;
        const nom = JSON.stringify(fila.nombre).replace(/"/g, '&quot;');
        botones = `<button type="button" class="btn-secundario btn-chico" onclick="verGuiaPropia(${nom})">Ver / corregir</button>
          <button type="button" class="btn-secundario btn-chico" onclick="generarGuiaPropia(${gid}, ${raz})" ${cerrados >= MIN_LOTES_GUIA_PROPIA ? '' : 'disabled'}>Volver a calcular</button>`;
      } else if (cerrados >= MIN_LOTES_GUIA_PROPIA){
        estado = `${cerrados} lotes cerrados: ya se puede calcular.`;
        botones = `<button type="button" class="btn-chico" onclick="generarGuiaPropia(${gid}, ${raz})">Generar guía propia</button>`;
      } else {
        estado = `${cerrados} de ${MIN_LOTES_GUIA_PROPIA} lotes cerrados necesarios. Mientras tanto se usa la guía de la casa.`;
      }
      return `<div class="fila-guia-propia"><div><b>${esc(r)}</b><div class="sub" style="margin:2px 0 0;">${estado}</div></div><div class="botones-guia-propia">${botones}</div></div>`;
    }).join('');
    const gid = JSON.stringify(gr.id).replace(/"/g, '&quot;');
    return `<div class="tarjeta-guia-propia">
      <div class="cab-guia-propia"><b>${esc(gr.nombre)}</b>
        <label>Guía que manda
          <select onchange="cambiarModoGuia(${gid}, this.value)">
            <option value="casa" ${modo === 'casa' ? 'selected' : ''}>Solo la de la casa comercial</option>
            <option value="ambas" ${modo === 'ambas' ? 'selected' : ''} ${hayPropia ? '' : 'disabled'}>La propia, con la de la casa como referencia (recomendado)${hayPropia ? '' : ' — aún no disponible'}</option>
            <option value="propia" ${modo === 'propia' ? 'selected' : ''} ${hayPropia ? '' : 'disabled'}>Solo la propia${hayPropia ? '' : ' — aún no disponible'}</option>
          </select></label>
      </div>
      ${hayPropia ? '' : '<div class="sub" style="margin:-2px 0 6px;">Las otras opciones se habilitan cuando esta granja tenga su primera guía propia (con 3 lotes cerrados de una raza).</div>'}
      ${filas || '<div class="sub">Esta granja todavía no tiene lotes.</div>'}
    </div>`;
  }).join('') + `<div class="sub" style="margin-top:8px;">La guía propia se calcula con el mejor tercio de tus lotes cerrados (al menos 2), ordenados por IEP en engorde y por postura × viabilidad en ponedoras y reproductoras. Lo que no trae (temperatura, densidad, plan sanitario) se toma de la guía de la casa, y en reproductoras el alimento sigue el programa de la casa.</div>`;
}

function verGuiaPropia(nombre){
  mostrarSeccionConfig('produccion');
  toggleFormNuevaRaza(nombre);
}


// ============================================================
//  BARRA COMPACTA DEL GALPONERO
//  Al bajar en el registro, lo esencial del lote y las pestañas quedan fijos arriba.
// ============================================================
var _bct = { listo: false, activa: false, raf: null };

function actualizarBarraCompactaTactil(g, galpon, saldo){
  const fijar = (id, t) => { const el = document.getElementById(id); if (el) el.textContent = t; };
  fijar('bctLote', `${galpon ? galpon.nombre : 'Galpón'} · Lote ${g.numero}`);
  fijar('bctAves', saldo.porSexo ? `${saldo.aprox ? '≈ ' : ''}${saldo.h.toLocaleString('es')} H · ${saldo.m.toLocaleString('es')} M` : `${saldo.total.toLocaleString('es')} aves`);
  const f = new Date(fechaTactilActual + 'T00:00:00');
  const corta = f.toLocaleDateString('es-EC', { weekday: 'short', day: 'numeric', month: 'short' }).replace(/\.$/, '').replace(/\./g, '');
  fijar('bctFecha', corta.charAt(0).toUpperCase() + corta.slice(1));
  fijar('bctRaza', g.raza ? '· ' + g.raza : '');
  if (!_bct.listo){
    _bct.listo = true;
    const revisar = () => { if (!_bct.raf) _bct.raf = requestAnimationFrame(() => { _bct.raf = null; revisarBarraCompactaTactil(); }); };
    document.addEventListener('scroll', revisar, true);
    window.addEventListener('resize', revisar);
  }
  revisarBarraCompactaTactil();
}

function revisarBarraCompactaTactil(){
  const vista = document.getElementById('vistaGalponeroTactil');
  const barra = document.getElementById('barraCompactaTactil');
  const ancla = document.getElementById('anclaTabsTactil');
  const tabs = document.getElementById('tabsTareasTactil');
  if (!vista || !barra || !ancla || !tabs) return;
  const visible = vista.offsetParent !== null && vista.style.display !== 'none';
  const debe = visible && ancla.getBoundingClientRect().top < 8;
  if (debe){
    const r = vista.getBoundingClientRect();
    barra.style.left = r.left + 'px';
    barra.style.width = r.width + 'px';
  }
  if (debe === _bct.activa) return;
  _bct.activa = debe;
  if (debe){
    // Las pestañas pasan a la barra; un hueco del mismo alto evita que el contenido salte
    ancla.style.height = tabs.offsetHeight + 'px';
    document.getElementById('bctTabs').appendChild(tabs);
    vista.classList.add('compacta');
    barra.setAttribute('aria-hidden', 'false');
  } else {
    ancla.style.height = '0px';
    ancla.after(tabs);
    vista.classList.remove('compacta');
    barra.setAttribute('aria-hidden', 'true');
  }
}


// ============================================================
//  RECEPCIÓN DEL POLLITO BB
//  Ficha de llegada del lote, evaluación con referencias comunes de la
//  industria y comparación de procedencias con la mortalidad de la 1.ª semana.
// ============================================================
var _recep = { disponible: true, porLote: {}, cargando: {} };
var CALIDAD_RECEPCION = [
  ['ombligo', 'Ombligo', 'Bien cicatrizado y seco'],
  ['hidratacion', 'Hidratación', 'Patas y tarsos lisos, no secos ni arrugados'],
  ['actividad', 'Actividad', 'Alertas, se paran rápido al voltearlas'],
  ['plumon', 'Plumón', 'Seco, limpio y esponjoso'],
  ['patas', 'Patas y pico', 'Sin deformidades ni lesiones']
];
// Referencias comunes (varían según la raza y la edad de las reproductoras)
var REF_RECEPCION = { pesoMin: 36, cloacaMin: 39.4, cloacaMax: 40.5, bucheMin: 95, perdidasMax: 0.5, mort1Max: 1, reproJoven: 30 };

async function cargarRecepcion(g, forzar){
  if (!g || !_recep.disponible || !supabaseClient) return null;
  if (!forzar && Object.prototype.hasOwnProperty.call(_recep.porLote, g.id)) return _recep.porLote[g.id];
  if (_recep.cargando[g.id]) return _recep.cargando[g.id];
  _recep.cargando[g.id] = (async () => {
    const { data, error } = await supabaseClient.from('recepciones_lote').select('*').eq('lote_id', g.id).maybeSingle();
    delete _recep.cargando[g.id];
    if (error){
      if (/does not exist|schema cache|Could not find|relation/i.test(error.message || '')) _recep.disponible = false;
      return null;
    }
    _recep.porLote[g.id] = data || null;
    return data || null;
  })();
  return _recep.cargando[g.id];
}

function resumenRecepcion(r){
  if (!r) return null;
  const fact = num(r.aves_facturadas), perdidas = num(r.muertas_caja) + num(r.descartes);
  return {
    vivasAptas: fact ? fact - perdidas : null,
    pctPerdidas: fact ? 100 * perdidas / fact : null,
    buche: r.buche_revisadas ? 100 * num(r.buche_llenas) / num(r.buche_revisadas) : null
  };
}

// Mortalidad de los primeros 7 días (%) con los registros cargados
function mortalidadPrimeraSemana(g, entradas){
  const ini = g.numInicial || 0;
  const dias = diasDeVida(g, entradas || registrosSimple[g.id] || {});
  if (!ini || !dias.length) return null;
  const primeros = dias.filter(d => d.dia - edadIngresoDias(g) <= 7);
  const llego7 = dias[dias.length - 1].dia - edadIngresoDias(g) >= 7;
  return { pct: 100 * primeros.reduce((s, d) => s + (d.mort || 0), 0) / ini, completa: llego7 };
}

// Señales de la recepción: cada una con su referencia
function evaluarRecepcion(r){
  const res = resumenRecepcion(r), out = [];
  if (!r) return out;
  if (r.peso_promedio_g != null && num(r.peso_promedio_g) < REF_RECEPCION.pesoMin)
    out.push(`Peso de llegada bajo: ${fmtNum(r.peso_promedio_g, 1)} g (referencia ${REF_RECEPCION.pesoMin} g o más)${r.edad_reproductoras_sem && r.edad_reproductoras_sem < REF_RECEPCION.reproJoven ? ', de reproductoras jóvenes' : ''}. Necesitan más calor y alimento a la mano los primeros días.`);
  if (r.temp_cloacal_c != null && (num(r.temp_cloacal_c) < REF_RECEPCION.cloacaMin || num(r.temp_cloacal_c) > REF_RECEPCION.cloacaMax))
    out.push(`Temperatura cloacal de ${fmtNum(r.temp_cloacal_c, 1)} °C (lo normal es ${fmtNum(REF_RECEPCION.cloacaMin, 1)} a ${fmtNum(REF_RECEPCION.cloacaMax, 1)} °C): ${num(r.temp_cloacal_c) < REF_RECEPCION.cloacaMin ? 'pollito frío, sube la temperatura de la cama y del ambiente' : 'pollito con calor, revisa ventilación y criadoras'}.`);
  if (res.pctPerdidas != null && res.pctPerdidas > REF_RECEPCION.perdidasMax)
    out.push(`Llegaron ${fmtNum(num(r.muertas_caja) + num(r.descartes), 0)} aves muertas o de descarte (${fmtNum(res.pctPerdidas, 2)} %, referencia hasta ${fmtNum(REF_RECEPCION.perdidasMax, 1)} %). Conviene reclamarlo a la procedencia con la guía de remisión.`);
  if (res.buche != null && res.buche < REF_RECEPCION.bucheMin)
    out.push(`Solo ${fmtNum(res.buche, 0)} % de buches llenos a las 24 h (meta ${REF_RECEPCION.bucheMin} % o más): revisa que lleguen al agua y al alimento, la altura de bebederos y la temperatura.`);
  const malos = CALIDAD_RECEPCION.filter(([k]) => (r.calidad || {})[k] === 'malo').map(([, t]) => t.toLowerCase());
  if (malos.length) out.push(`Calidad de llegada mala en: ${malos.join(', ')}.`);
  if (r.horas_transporte != null && num(r.horas_transporte) > 8)
    out.push(`El viaje duró ${fmtNum(r.horas_transporte, 1)} horas: vigila deshidratación los primeros días.`);
  return out;
}

function mensajesRecepcion(g){
  const msgs = [];
  if (!_recep.disponible || !g || !esFechaCalculable(g.fechaIngreso)) return msgs;
  const diaLote = diaDeVida(g, hoyISO()) - edadIngresoDias(g);
  if (diaLote > 21 || !Object.prototype.hasOwnProperty.call(_recep.porLote, g.id)) return msgs;
  const r = _recep.porLote[g.id];
  if (!r){
    if (diaLote <= 10) msgs.push({ nivel: 'atencion', texto: 'Falta la ficha de recepción del lote (procedencia, peso de llegada, temperatura, calidad). Llénala en la pestaña 🐣 Recepción: ayuda a explicar la primera semana y a comparar proveedores.' });
    return msgs;
  }
  evaluarRecepcion(r).forEach(t => msgs.push({ nivel: 'atencion', texto: 'Recepción: ' + t }));
  const m1 = mortalidadPrimeraSemana(g);
  if (m1 && m1.completa){
    msgs.push(m1.pct > REF_RECEPCION.mort1Max
      ? { nivel: 'alerta', texto: `Mortalidad de la primera semana: ${fmtNum(m1.pct, 2)} % (referencia menos de ${REF_RECEPCION.mort1Max} %)${r.procedencia ? ', pollito de ' + r.procedencia : ''}. Revisa la ficha de recepción para reclamar o para el próximo pedido.` }
      : { nivel: 'ok', texto: `Primera semana cerrada con ${fmtNum(m1.pct, 2)} % de mortalidad: buena recepción.` });
  }
  return msgs;
}

// ---------- Tarjeta para el galponero (primeros días del lote) ----------
function htmlTarjetaRecepcionGalponero(g){
  if (!_recep.disponible || !g || !esFechaCalculable(g.fechaIngreso)) return '';
  const diaLote = diaDeVida(g, hoyISO()) - edadIngresoDias(g);
  if (diaLote > 3 || diaLote < 1) return '';
  if (!Object.prototype.hasOwnProperty.call(_recep.porLote, g.id)){
    cargarRecepcion(g).then(() => { if (loteActual === g) renderParaHoyGalponero(); });
    return '';
  }
  const r = _recep.porLote[g.id];
  const faltaBuche = r && r.buche_revisadas == null;
  if (r && !faltaBuche) return '';
  return `<div class="rol-nota tarjeta-recepcion" style="margin:0 0 12px; text-align:left;">
    <b>🐣 ${r ? 'Falta la prueba de buche (24 horas)' : 'Recepción del pollito'}</b>
    <div style="margin:4px 0 8px;">${r ? 'Palpa el buche de 50 a 100 pollitos y anota cuántos lo tienen lleno y blando.' : 'Anota cómo llegó el lote: conteo, peso, temperatura y calidad.'}</div>
    <button type="button" onclick="abrirFormRecepcion(${JSON.stringify(g.id)})">${r ? 'Anotar prueba de buche' : 'Llenar ficha de recepción'}</button>
  </div>`;
}

// ---------- Pestaña del lote (administrador y supervisor) ----------
async function abrirPestanaRecepcion(g){
  const cont = document.getElementById('contenidoRecepcion');
  if (!cont) return;
  cont.innerHTML = '<div class="sub">Cargando…</div>';
  const r = await cargarRecepcion(g, true);
  if (loteActual !== g) return;
  if (!_recep.disponible){
    cont.innerHTML = '<div class="sub">Para usar la ficha de recepción, ejecuta en Supabase <b>sql/29_recepcion_pollito.sql</b>.</div>';
    return;
  }
  const idJs = JSON.stringify(g.id);
  if (!r){
    cont.innerHTML = `<div class="rol-nota" style="text-align:left;">Este lote todavía no tiene ficha de recepción.
      <div style="margin-top:8px;"><button type="button" onclick="abrirFormRecepcion(${idJs})">🐣 Llenar ficha de recepción</button></div></div>
      <div id="comparaProcedencias" style="margin-top:14px;"></div>`;
    renderComparacionProcedencias(g);
    return;
  }
  const res = resumenRecepcion(r);
  const ev = evaluarRecepcion(r);
  const m1 = mortalidadPrimeraSemana(g);
  const dato = (etq, val, mal) => `<div class="dato-recepcion ${mal ? 'mal' : ''}"><span>${etq}</span><b>${val}</b></div>`;
  const calidad = CALIDAD_RECEPCION.map(([k, t]) => {
    const v = (r.calidad || {})[k];
    return `<span class="chip-calidad ${v || 'sin'}">${t}: ${v ? v.charAt(0).toUpperCase() + v.slice(1) : '—'}</span>`;
  }).join('');
  cont.innerHTML = `
    <div class="grid-recepcion">
      ${dato('Procedencia', esc(r.procedencia || '—'))}
      ${dato('Llegada', r.fecha_llegada ? `${fechaCorta(r.fecha_llegada)}${r.hora_llegada ? ' · ' + String(r.hora_llegada).slice(0, 5) : ''}` : '—')}
      ${dato('Reproductoras', r.edad_reproductoras_sem ? `${r.edad_reproductoras_sem} semanas${r.lote_reproductoras ? ' · lote ' + esc(r.lote_reproductoras) : ''}` : esc(r.lote_reproductoras || '—'), r.edad_reproductoras_sem && r.edad_reproductoras_sem < REF_RECEPCION.reproJoven)}
      ${dato('Transporte', r.horas_transporte != null ? fmtNum(r.horas_transporte, 1) + ' h' : '—', num(r.horas_transporte) > 8)}
      ${dato('Facturadas', r.aves_facturadas != null ? fmtNum(r.aves_facturadas, 0) : '—')}
      ${dato('Muertas en caja / descartes', `${fmtNum(num(r.muertas_caja), 0)} / ${fmtNum(num(r.descartes), 0)}${res.pctPerdidas != null ? ` (${fmtNum(res.pctPerdidas, 2)} %)` : ''}`, res.pctPerdidas > REF_RECEPCION.perdidasMax)}
      ${dato('Peso de llegada', r.peso_promedio_g != null ? `${fmtNum(r.peso_promedio_g, 1)} g${r.aves_pesadas ? ` (${r.aves_pesadas} aves)` : ''}` : '—', r.peso_promedio_g != null && num(r.peso_promedio_g) < REF_RECEPCION.pesoMin)}
      ${dato('Temp. cloacal / galpón', `${r.temp_cloacal_c != null ? fmtNum(r.temp_cloacal_c, 1) + ' °C' : '—'} / ${r.temp_galpon_c != null ? fmtNum(r.temp_galpon_c, 1) + ' °C' : '—'}`, r.temp_cloacal_c != null && (num(r.temp_cloacal_c) < REF_RECEPCION.cloacaMin || num(r.temp_cloacal_c) > REF_RECEPCION.cloacaMax))}
      ${dato('Buche lleno a las 24 h', res.buche != null ? `${fmtNum(res.buche, 0)} % (${r.buche_llenas} de ${r.buche_revisadas})` : 'Pendiente', res.buche != null && res.buche < REF_RECEPCION.bucheMin)}
      ${dato('Mortalidad 1.ª semana', m1 ? `${fmtNum(m1.pct, 2)} %${m1.completa ? '' : ' (en curso)'}` : '—', m1 && m1.pct > REF_RECEPCION.mort1Max)}
    </div>
    <div class="fila-chips-calidad">${calidad}</div>
    ${r.vacunas_incubadora ? `<div class="sub" style="margin-top:8px;">Vacunas de incubadora: ${esc(r.vacunas_incubadora)}</div>` : ''}
    ${r.nota ? `<div class="sub" style="margin-top:4px;">Nota: ${esc(r.nota)}</div>` : ''}
    ${ev.length ? `<div class="rol-nota" style="margin-top:12px; text-align:left; background:var(--amarillo-suave); border-color:var(--amarillo);">${ev.map(t => `<div>• ${esc(t)}</div>`).join('')}</div>`
      : '<div class="sub" style="margin-top:12px; color:var(--verde);">✔ La recepción está dentro de las referencias.</div>'}
    ${r.registrado_por ? `<div class="sub" style="margin-top:8px;">Registrada por ${esc(r.registrado_por)}${r.actualizado_por ? ` · última corrección: ${esc(r.actualizado_por)}` : ''}</div>` : ''}
    <div style="margin-top:10px;"><button type="button" class="btn-secundario" onclick="abrirFormRecepcion(${idJs})">✏️ Corregir o completar</button></div>
    <div id="comparaProcedencias" style="margin-top:16px;"></div>`;
  renderComparacionProcedencias(g);
}

// Lotes de la empresa agrupados por procedencia: peso de llegada, pérdidas y mortalidad de la 1.ª semana
async function renderComparacionProcedencias(g){
  const cont = document.getElementById('comparaProcedencias');
  if (!cont) return;
  const { data: recs, error } = await supabaseClient.from('recepciones_lote').select('lote_id, procedencia, peso_promedio_g, aves_facturadas, muertas_caja, descartes, edad_reproductoras_sem');
  if (error || !recs || recs.length < 2){ cont.innerHTML = recs && recs.length < 2 ? '<div class="sub">Cuando tengas fichas de varios lotes, aquí se comparan las procedencias.</div>' : ''; return; }
  const ids = recs.map(r => r.lote_id);
  const { data: regs } = await supabaseClient.from('registros_diarios').select('lote_id, fecha, mortalidad_h, mortalidad_m, salida_venta, solo_ventas').in('lote_id', ids);
  const porLote = {};
  (regs || []).forEach(x => { (porLote[x.lote_id] = porLote[x.lote_id] || {})[x.fecha] = { mort: (x.mortalidad_h || 0) + (x.mortalidad_m || 0), salida: x.salida_venta || 0, soloVentas: x.solo_ventas }; });
  const grupos = {};
  recs.forEach(r => {
    const l = lotes.find(x => String(x.id) === String(r.lote_id));
    if (!l) return;
    const clave = (r.procedencia || 'Sin procedencia').trim();
    const gr = grupos[clave] = grupos[clave] || { lotes: 0, peso: [], perd: [], m1: [] };
    gr.lotes++;
    if (r.peso_promedio_g != null) gr.peso.push(num(r.peso_promedio_g));
    const res = resumenRecepcion(r);
    if (res.pctPerdidas != null) gr.perd.push(res.pctPerdidas);
    const m1 = mortalidadPrimeraSemana(l, porLote[r.lote_id] || {});
    if (m1 && m1.completa) gr.m1.push(m1.pct);
  });
  const filas = Object.entries(grupos).sort((a, b) => (promedio(a[1].m1) ?? 99) - (promedio(b[1].m1) ?? 99));
  const f = (v, d, suf) => v == null ? '—' : fmtNum(v, d) + (suf || '');
  cont.innerHTML = `<div class="seccion-titulo">Procedencias comparadas</div>
    <div class="tabla-scroll"><table>
      <tr><th>Procedencia</th><th>Lotes</th><th>Peso de llegada</th><th>Muertas y descartes</th><th>Mortalidad 1.ª semana</th></tr>
      ${filas.map(([n, x]) => `<tr><td>${esc(n)}</td><td>${x.lotes}</td><td>${f(promedio(x.peso), 1, ' g')}</td><td>${f(promedio(x.perd), 2, ' %')}</td>
        <td style="${promedio(x.m1) > REF_RECEPCION.mort1Max ? 'color:var(--rojo); font-weight:600;' : ''}">${f(promedio(x.m1), 2, ' %')}${x.m1.length < x.lotes ? ` <span class="sub">(${x.m1.length} con semana completa)</span>` : ''}</td></tr>`).join('')}
    </table></div>`;
}

// ---------- Formulario ----------
function abrirFormRecepcion(loteId){
  const g = lotes.find(l => String(l.id) === String(loteId));
  if (!g) return;
  const r = _recep.porLote[g.id] || {};
  const v = (x, d) => x == null ? (d == null ? '' : d) : esc(String(x));
  const procedencias = [...new Set(Object.values(_recep.porLote).filter(Boolean).map(x => x.procedencia).filter(Boolean))];
  const cal = r.calidad || {};
  document.getElementById('modalTitulo').textContent = `🐣 Recepción · ${(galponDeLote(g) || {}).nombre || ''} lote ${g.numero}`;
  document.getElementById('modalBody').innerHTML = `
    <div class="form-recepcion">
      <div class="seccion-titulo">Llegada</div>
      <div class="fila-campos">
        <div class="campo"><label>Fecha</label><input type="date" id="rcFecha" value="${v(r.fecha_llegada, esFechaCalculable(g.fechaIngreso) ? g.fechaIngreso : hoyISO())}" max="${hoyISO()}"></div>
        <div class="campo"><label>Hora</label><input type="time" id="rcHora" value="${v(r.hora_llegada ? String(r.hora_llegada).slice(0, 5) : null)}"></div>
        <div class="campo"><label>Horas de viaje</label><input type="number" id="rcViaje" step="0.5" min="0" inputmode="decimal" value="${v(r.horas_transporte)}" placeholder="Ej: 3"></div>
      </div>
      <div class="fila-campos">
        <div class="campo" style="flex:2;"><label>Procedencia (incubadora o proveedor)</label><input type="text" id="rcProcedencia" list="rcListaProcedencias" maxlength="120" value="${v(r.procedencia)}" placeholder="Ej: Incubadora Anhalzer">
          <datalist id="rcListaProcedencias">${procedencias.map(x => `<option value="${esc(x)}">`).join('')}</datalist></div>
        <div class="campo"><label>Edad de reproductoras (sem)</label><input type="number" id="rcEdadRepro" min="18" max="80" inputmode="numeric" value="${v(r.edad_reproductoras_sem)}" placeholder="Ej: 38"></div>
        <div class="campo"><label>Lote de reproductoras</label><input type="text" id="rcLoteRepro" maxlength="60" value="${v(r.lote_reproductoras)}" placeholder="Opcional"></div>
      </div>
      <div class="seccion-titulo">Conteo al recibir</div>
      <div class="fila-campos">
        <div class="campo"><label>Aves facturadas</label><input type="number" id="rcFacturadas" min="0" inputmode="numeric" value="${v(r.aves_facturadas, g.numInicial || '')}" oninput="actualizarResumenFormRecepcion()"></div>
        <div class="campo"><label>Muertas en caja</label><input type="number" id="rcMuertas" min="0" inputmode="numeric" value="${v(r.muertas_caja, 0)}" oninput="actualizarResumenFormRecepcion()"></div>
        <div class="campo"><label>Descartes (débiles, cojos, ombligo)</label><input type="number" id="rcDescartes" min="0" inputmode="numeric" value="${v(r.descartes, 0)}" oninput="actualizarResumenFormRecepcion()"></div>
      </div>
      <div class="sub" id="rcResumenConteo"></div>
      <div class="seccion-titulo">Peso y temperatura</div>
      <div class="fila-campos">
        <div class="campo"><label>Aves pesadas</label><input type="number" id="rcPesadas" min="0" inputmode="numeric" value="${v(r.aves_pesadas)}" placeholder="Ej: 100"></div>
        <div class="campo"><label>Peso promedio (g)</label><input type="number" id="rcPeso" step="0.1" min="20" max="80" inputmode="decimal" value="${v(r.peso_promedio_g)}" placeholder="Ej: 40"></div>
        <div class="campo"><label>Temp. cloacal (°C)</label><input type="number" id="rcCloaca" step="0.1" min="35" max="43" inputmode="decimal" value="${v(r.temp_cloacal_c)}" placeholder="39,4 a 40,5"></div>
        <div class="campo"><label>Temp. del galpón (°C)</label><input type="number" id="rcTempGalpon" step="0.1" min="10" max="45" inputmode="decimal" value="${v(r.temp_galpon_c)}" placeholder="Ej: 32"></div>
      </div>
      <div class="seccion-titulo">Calidad del pollito</div>
      <div class="lista-calidad">${CALIDAD_RECEPCION.map(([k, t, ayuda]) => `
        <div class="fila-calidad"><div><b>${t}</b><div class="sub" style="margin:0;">${ayuda}</div></div>
          <div class="segmentado" data-calidad="${k}">${['bueno', 'regular', 'malo'].map(o => `<button type="button" class="${cal[k] === o ? 'activo ' + o : ''}" onclick="elegirCalidadRecepcion(this, '${o}')">${o.charAt(0).toUpperCase() + o.slice(1)}</button>`).join('')}</div></div>`).join('')}
      </div>
      <div class="seccion-titulo">Prueba de buche (a las 24 horas)</div>
      <div class="fila-campos">
        <div class="campo"><label>Pollitos revisados</label><input type="number" id="rcBucheRev" min="0" inputmode="numeric" value="${v(r.buche_revisadas)}" placeholder="Ej: 100" oninput="actualizarResumenFormRecepcion()"></div>
        <div class="campo"><label>Con buche lleno y blando</label><input type="number" id="rcBucheLlenas" min="0" inputmode="numeric" value="${v(r.buche_llenas)}" oninput="actualizarResumenFormRecepcion()"></div>
      </div>
      <div class="sub" id="rcResumenBuche"></div>
      <div class="seccion-titulo">Otros</div>
      <div class="campo"><label>Vacunas aplicadas en la incubadora</label><input type="text" id="rcVacunas" maxlength="200" value="${v(r.vacunas_incubadora)}" placeholder="Ej: Marek, Newcastle + Bronquitis spray"></div>
      <div class="campo"><label>Nota</label><textarea id="rcNota" maxlength="500" rows="2" placeholder="Cajas mojadas, retraso del camión, observaciones…">${v(r.nota)}</textarea></div>
      <div class="botones-fila" style="justify-content:flex-end; margin-top:10px;">
        <button type="button" class="btn-secundario" onclick="cerrarModal()">Cancelar</button>
        <button type="button" id="rcGuardar" onclick="guardarRecepcion(${JSON.stringify(g.id)})">Guardar ficha</button>
      </div>
    </div>`;
  document.getElementById('modalEdicion').classList.add('active');
  actualizarResumenFormRecepcion();
}

function elegirCalidadRecepcion(btn, valor){
  const grupo = btn.parentElement;
  const yaEstaba = btn.classList.contains('activo');
  grupo.querySelectorAll('button').forEach(b => b.className = '');
  if (!yaEstaba) btn.className = 'activo ' + valor;
}

function actualizarResumenFormRecepcion(){
  const n = id => { const x = parseFloat((document.getElementById(id) || {}).value); return isNaN(x) ? null : x; };
  const fact = n('rcFacturadas'), perd = (n('rcMuertas') || 0) + (n('rcDescartes') || 0);
  const c = document.getElementById('rcResumenConteo');
  if (c) c.innerHTML = fact ? `Aves vivas aptas: <b>${fmtNum(fact - perd, 0)}</b> · pérdidas ${fmtNum(100 * perd / fact, 2)} %${100 * perd / fact > REF_RECEPCION.perdidasMax ? ' <b style="color:var(--rojo);">(alto: conviene reclamar)</b>' : ''}` : '';
  const rev = n('rcBucheRev'), ll = n('rcBucheLlenas');
  const b = document.getElementById('rcResumenBuche');
  if (b) b.innerHTML = rev ? `Buche lleno: <b>${fmtNum(100 * (ll || 0) / rev, 0)} %</b> (meta ${REF_RECEPCION.bucheMin} % o más)` : 'Palpa el buche de 50 a 100 pollitos repartidos por el galpón; puedes llenarlo mañana.';
}

async function guardarRecepcion(loteId){
  const g = lotes.find(l => String(l.id) === String(loteId));
  if (!g) return;
  const val = id => { const el = document.getElementById(id); return el ? el.value.trim() : ''; };
  const numero = (id, entero) => { const t = val(id); if (t === '') return null; const x = entero ? parseInt(t) : parseFloat(t.replace(',', '.')); return isNaN(x) ? null : x; };
  const calidad = {};
  document.querySelectorAll('.segmentado[data-calidad]').forEach(s => {
    const a = s.querySelector('button.activo');
    if (a) calidad[s.dataset.calidad] = a.classList.contains('bueno') ? 'bueno' : a.classList.contains('regular') ? 'regular' : 'malo';
  });
  const fila = {
    lote_id: g.id, fecha_llegada: val('rcFecha') || null, hora_llegada: val('rcHora') || null,
    procedencia: val('rcProcedencia') || null, lote_reproductoras: val('rcLoteRepro') || null,
    edad_reproductoras_sem: numero('rcEdadRepro', true), horas_transporte: numero('rcViaje'),
    aves_facturadas: numero('rcFacturadas', true), muertas_caja: numero('rcMuertas', true), descartes: numero('rcDescartes', true),
    aves_pesadas: numero('rcPesadas', true), peso_promedio_g: numero('rcPeso'),
    temp_cloacal_c: numero('rcCloaca'), temp_galpon_c: numero('rcTempGalpon'),
    buche_revisadas: numero('rcBucheRev', true), buche_llenas: numero('rcBucheLlenas', true),
    calidad, vacunas_incubadora: val('rcVacunas') || null, nota: val('rcNota') || null
  };
  if (fila.buche_llenas != null && fila.buche_revisadas != null && fila.buche_llenas > fila.buche_revisadas){
    mostrarToast('Los pollitos con buche lleno no pueden ser más que los revisados.', 'advertencia'); return;
  }
  if (fila.aves_facturadas != null && (num(fila.muertas_caja) + num(fila.descartes)) > fila.aves_facturadas){
    mostrarToast('Las muertas y descartes no pueden ser más que las aves facturadas.', 'advertencia'); return;
  }
  const btn = document.getElementById('rcGuardar');
  if (btn) btn.disabled = true;
  const { data, error } = await supabaseClient.from('recepciones_lote').upsert([fila], { onConflict: 'lote_id' }).select().maybeSingle();
  if (btn) btn.disabled = false;
  if (error){
    mostrarToast(/recepciones_lote|schema cache|does not exist/i.test(error.message || '') ? 'Para guardar la recepción, ejecuta en Supabase sql/29_recepcion_pollito.sql.' : 'No se pudo guardar: ' + mensajeError(error), 'error', 7000);
    return;
  }
  _recep.porLote[g.id] = data || { ...fila };
  cerrarModal();
  const ev = evaluarRecepcion(_recep.porLote[g.id]);
  mostrarToast(ev.length ? `Ficha guardada. Ojo: ${ev.length} punto(s) a revisar.` : 'Ficha de recepción guardada.', ev.length ? 'advertencia' : 'exito', 6000);
  if (rolActual === 'galponero') renderParaHoyGalponero();
  else if (loteActual === g){ abrirPestanaRecepcion(g); renderCopilotoLote(); }
}


// ============================================================
//  TABLAS COMO TARJETAS EN EL CELULAR
//  Cada celda recibe el nombre de su columna; en pantallas angostas
//  la fila se ve como una tarjeta "Columna: valor" (ver tema.css).
// ============================================================
function tarjetizarTablas(cont){
  if (!cont) return;
  cont.querySelectorAll('table').forEach(t => {
    const cab = t.querySelector('tr');
    const ths = cab ? [...cab.children].filter(c => c.tagName === 'TH') : [];
    if (!ths.length) return;
    const nombres = ths.map(th => th.textContent.trim());
    t.classList.add('tabla-tarjetas');
    cab.classList.add('fila-cabecera');
    [...t.querySelectorAll('tr')].forEach(tr => {
      if (tr === cab) return;
      [...tr.children].forEach((td, i) => { if (td.tagName === 'TD') td.setAttribute('data-label', nombres[i] || ''); });
    });
  });
}

// ============================================================
//  RESUMEN "HOY" (administrador y supervisor)
//  Lo que pasó hoy en todos los galpones visibles: registros, mortalidad,
//  alimento, tareas de manejo y lo que requiere atención.
// ============================================================
// ============================================================
//  PROYECCIÓN AL CIERRE DEL LOTE (engorde)
//  Con la meta de venta (peso o edad), la guía de la raza y el ritmo real del lote estima:
//  fecha de venta, peso, aves y kilos a vender, alimento que falta, si alcanza la bodega e IEP probable.
// ============================================================
// Peso de la guía en el día D (interpola entre semanas; semana 0 = pollito de 42 g)
function pesoGuiaEnDia(g, D){
  const sem = guiaDe(g) && guiaDe(g).semanas;
  if (!sem || !(D >= 0)) return null;
  const w = Math.max(1, Math.ceil(D / 7)), f = Math.min(1, (D - 7 * (w - 1)) / 7);
  const v = s => s === 0 ? 42 : (sem[s] && Number(sem[s].pesoEsperadoG) > 0 ? Number(sem[s].pesoEsperadoG) : null);
  const a = v(w - 1), b = v(w);
  if (a != null && b != null) return a + (b - a) * f;
  // Después de la última semana de la guía: se sigue con la ganancia diaria de esa última semana
  const fin = ultimaSemanaGuiaConPeso(g);
  if (fin && w > fin){
    const ultP = v(fin), prevP = v(fin - 1);
    if (ultP != null && prevP != null) return ultP + (ultP - prevP) / 7 * (D - 7 * fin);
  }
  return null;
}
// Última semana de la guía que tiene peso (su edad sirve de meta si el lote no tiene una propia)
function ultimaSemanaGuiaConPeso(g){
  const sem = guiaDe(g) && guiaDe(g).semanas;
  if (!sem) return null;
  const ws = Object.keys(sem).map(Number).filter(w => w > 0 && Number(sem[w].pesoEsperadoG) > 0).sort((a, b) => a - b);
  return ws.length ? ws[ws.length - 1] : null;
}
function fechaMasDias(fechaIso, n){ const d = new Date(fechaIso + 'T00:00:00'); d.setDate(d.getDate() + Math.round(n)); return fechaISO(d); }

function proyeccionCierre(g, opciones){
  if (!g || g.tipo !== 'engorde' || g.finalizado || !esFechaCalculable(g.fechaIngreso)) return null;
  const dias = diasDeVida(g, registrosSimple[g.id] || {});
  if (!dias.length) return null;
  const hoy = hoyISO(), hoyDia = diaDeVida(g, hoy);
  const ini = g.numInicial || 0;
  // Pesajes válidos (desde el día 7)
  const pesajes = dias.filter(d => d.peso && d.dia >= DIA_MIN_IEP).map(d => ({ dia: d.dia, peso: num(d.peso) }));
  const ult = pesajes[pesajes.length - 1] || null;
  // Meta: la del lote, o el final de la guía
  let metaPeso = g.pesoVenta, metaEdad = g.edadVenta, fuenteMeta = 'lote';
  const semFin = ultimaSemanaGuiaConPeso(g);
  if (!metaPeso && !metaEdad && semFin){ metaEdad = 7 * semFin; fuenteMeta = 'guía'; }
  const r = { g, hoyDia, metaPeso, metaEdad, fuenteMeta, ult, avisos: [] };
  if (!metaPeso && !metaEdad){ r.sinMeta = true; return r; }

  // Cómo crece: la curva de la guía ajustada al último pesaje; sin guía, ganancia diaria entre los dos últimos pesajes
  let pesoEn = null, metodo = null;
  const pgUlt = ult ? pesoGuiaEnDia(g, ult.dia) : null;
  if (pesoGuiaEnDia(g, hoyDia + 1) != null){
    const factor = ult && pgUlt ? Math.min(1.4, Math.max(0.6, ult.peso / pgUlt)) : 1;
    pesoEn = D => pesoGuiaEnDia(g, D) * factor;
    metodo = ult ? 'guia' : 'guiaSinPesaje';
    r.factorPeso = factor;
  } else if (pesajes.length >= 2){
    const a = pesajes.filter(p => p.dia <= ult.dia - 5).pop();
    if (a && ult.peso > a.peso){
      const gdp = (ult.peso - a.peso) / (ult.dia - a.dia);
      pesoEn = D => ult.peso + gdp * (D - ult.dia);
      metodo = 'ritmo'; r.gdp = gdp;
    }
  }
  r.metodo = metodo;
  if (!pesoEn){ r.sinCrecimiento = true; return r; }
  if (semFin && metodo && metodo.startsWith('guia')) r.semFinGuia = semFin;

  // Día de venta
  let D;
  if (metaEdad) D = metaEdad;
  else {
    D = null;
    for (let d = Math.max(hoyDia, ult ? ult.dia : 0); d <= 200; d++){ if (pesoEn(d) >= metaPeso){ D = d; break; } }
    if (D == null){ r.noLlega = true; return r; }
  }
  D = Math.max(D, hoyDia);
  const restantes = Math.max(0, D - hoyDia);
  const pesoFinal = metaEdad ? pesoEn(D) : Math.max(metaPeso, ult ? ult.peso : 0);
  // Aves: mortalidad diaria de los últimos 7 días registrados
  const sa = saldoAvesHasta(g, hoy);
  const vivas = sa.total;
  const conReg = dias.filter(d => !d.soloVentas).slice(-7);
  // Se proyecta desde el último día registrado: los días sin registrar también comen y mueren aves
  const baseDia = conReg.length ? Math.min(hoyDia, conReg[conReg.length - 1].dia) : hoyDia;
  r.diasSinRegistrar = Math.max(0, hoyDia - baseDia - 1);
  const mortDia = conReg.length ? promedio(conReg.map(d => d.mort || 0)) : 0;
  const mortFutura = Math.min(vivas, mortDia * Math.max(0, D - baseDia));
  const avesVenta = Math.max(0, Math.round(vivas - mortFutura));
  // Alimento que falta: la guía día a día, ajustada a lo que realmente comen; sin guía, el ritmo actual que sube con el peso
  const kgDiaReal = conReg.length ? promedio(conReg.map(d => num(d.cons))) : 0;
  let guia7 = 0;
  conReg.forEach(d => { const gr = gramosGuiaDia(g, d.dia); if (gr) guia7 += gr * d.saldoAntes / 1000; });
  guia7 = conReg.length ? guia7 / conReg.length : 0;
  const fc = guia7 > 0 && kgDiaReal > 0 ? Math.min(2, Math.max(0.5, kgDiaReal / guia7)) : 1;
  let kgFaltan = 0, sinGuiaAlimento = false;
  for (let d = baseDia + 1; d <= D; d++){
    const avesD = vivas - mortDia * (d - baseDia);
    const gr = gramosGuiaDia(g, d);
    if (gr) kgFaltan += gr * avesD / 1000 * fc;
    else {
      sinGuiaAlimento = true;
      const base = ult ? pesoEn(Math.min(hoyDia, ult.dia)) || ult.peso : null;
      const crece = base ? Math.pow(Math.max(1, pesoEn(d) / base), 0.7) : 1;
      kgFaltan += kgDiaReal * crece * (avesD / Math.max(1, vivas));
    }
  }
  // Resultado probable al final
  const kgConsumidos = dias.reduce((t, d) => t + num(d.cons), 0);
  const mortFinal = sa.muertas + mortFutura;
  const avesProd = Math.max(1, ini - mortFinal);
  const convFinal = (kgConsumidos + kgFaltan) / (avesProd * pesoFinal / 1000);
  const viabFinal = ini ? 100 * avesProd / ini : null;
  Object.assign(r, {
    D, restantes, fechaVenta: fechaMasDias(hoy, restantes),
    pesoFinal, avesVenta, kgVenta: avesVenta * pesoFinal / 1000, kgFaltan, sinGuiaAlimento, kgDiaReal,
    convFinal, iepFinal: calcularIep(viabFinal, pesoFinal, D, convFinal), mortFinalPct: ini ? 100 * mortFinal / ini : null
  });
  // Bodega: ¿alcanza hasta la venta? (suma lo que necesitan todos los lotes que comen de ella)
  if (!(opciones && opciones.sinBodega)){
    try {
      const b = bodegaParaGalpon(g.galponId);
      if (b){
        const exist = (existenciasDB || []).filter(e => String(e.bodega_id) === String(b.id) && (productoPorId(e.producto_id) || {}).categoria === 'alimento');
        const stock = Math.max(0, exist.reduce((t, e) => t + num(e.cantidad_kg), 0));
        const otros = lotes.filter(l => l.id !== g.id && !l.finalizado && l.tipo === 'engorde' && (bodegaParaGalpon(l.galponId) || {}).id === b.id)
          .map(l => proyeccionCierre(l, { sinBodega: true })).filter(x => x && x.kgFaltan != null);
        const demanda = kgFaltan + otros.reduce((t, x) => t + Math.min(x.kgFaltan, x.restantes > restantes ? x.kgFaltan * restantes / Math.max(1, x.restantes) : x.kgFaltan), 0);
        const est = stock > 0 ? diasDeAlcance(b.id, null, stock) : null;
        // Saco: el del alimento con más existencias (o el último producto de alimento usado)
        const conSaco = exist.slice().sort((a, b2) => num(b2.cantidad_kg) - num(a.cantidad_kg)).map(e => productoPorId(e.producto_id)).find(p => p && Number(p.kg_por_saco) > 0);
        r.bodega = { b, stock, demanda, compartida: otros.length > 0, falta: Math.max(0, demanda - stock), diasStock: est ? est.dias : (stock > 0 && demanda > 0 ? stock / (demanda / Math.max(1, D - baseDia)) : 0),
          kgSaco: conSaco ? Number(conSaco.kg_por_saco) : null };
        if (r.bodega.falta > 0){
          // los días de stock cuentan desde el último registro: se descuentan los días que ya pasaron
          const agotaEn = r.bodega.diasStock != null ? Math.max(0, Math.floor(r.bodega.diasStock - (hoyDia - baseDia))) : 0;
          r.bodega.fechaAgota = fechaMasDias(hoy, agotaEn);
          r.bodega.diasParaComprar = agotaEn;
        }
      }
    } catch (e) { console.warn('proyección: bodega', e); }
  }
  return r;
}

// Costos actuales del lote (resumen_lote) para el costo por kilo y el margen proyectado
var _resumenCostos = {};
async function cargarResumenCostos(g){
  if (!esStaff() || !g) return null;
  const { data, error } = await supabaseClient.rpc('resumen_lote', { p_lote_id: g.id });
  if (error || !data) return null;
  _resumenCostos[g.id] = data;
  return data;
}
function economiaProyeccion(p){
  const r = p && _resumenCostos[p.g.id];
  if (!r || p.kgVenta == null) return null;
  const costoActual = num(r.costo_total);
  const kgAlim = num(r.kg_alimento), cAlim = num((r.costos || {}).alimento);
  const costoKgAlim = kgAlim > 0 && cAlim > 0 ? cAlim / kgAlim : null;
  const costoFinal = costoActual + (costoKgAlim ? p.kgFaltan * costoKgAlim : 0);
  const e = { costoActual, costoKgAlim, costoFinal, sinPrecioAlimento: !costoKgAlim,
    costoKg: p.kgVenta > 0 ? costoFinal / p.kgVenta : null, costoAve: p.avesVenta > 0 ? costoFinal / p.avesVenta : null };
  const g = p.g;
  if (g.precioVenta){
    e.ingreso = g.precioVenta * (g.precioVentaPor === 'ave' ? p.avesVenta : p.kgVenta);
    e.margen = e.ingreso - costoFinal;
    e.margenPct = e.ingreso > 0 ? 100 * e.margen / e.ingreso : null;
  }
  return e;
}

function textoSacos(kg, kgSaco){ return kgSaco ? `${fmtNum(Math.ceil(kg / kgSaco), 0)} sacos de ${fmtNum(kgSaco, 0)} kg` : `${fmtNum(kg, 0)} kg`; }
function fechaCortaDia(iso){ const t = new Date(iso + 'T00:00:00').toLocaleDateString('es-EC', { weekday: 'short', day: 'numeric', month: 'short' }); return t.replace('.', ''); }

function htmlProyeccionCierre(g){
  if (!g || g.tipo !== 'engorde' || g.finalizado) return '';
  const p = proyeccionCierre(g);
  if (!p) return '';
  const btnMeta = esStaff() ? `<button type="button" class="btn-secundario btn-chico" onclick="abrirMetaVenta(${JSON.stringify(g.id)})">🎯 ${g.pesoVenta || g.edadVenta ? 'Cambiar meta de venta' : 'Fijar meta de venta'}</button>` : '';
  const cab = (sub) => `<div class="cab-proyeccion"><div><h3 style="margin:0;">Proyección al cierre</h3><div class="sub" style="margin:2px 0 0;">${sub}</div></div>${btnMeta}</div>`;
  if (p.sinMeta) return `<div class="panel panel-proyeccion">${cab('Estimación de cuándo vender, cuánto alimento falta y cómo terminará el lote')}
    <div class="vacio-proyeccion">Fija la meta de venta (peso o edad) para ver la proyección. La guía de esta raza aún no tiene pesos por semana para tomarla de ahí.</div></div>`;
  if (p.sinCrecimiento) return `<div class="panel panel-proyeccion">${cab('Estimación de cuándo vender, cuánto alimento falta y cómo terminará el lote')}
    <div class="vacio-proyeccion">Aparece con dos pesajes desde el día 7 (o con la guía de la raza cargada). Así la app sabe a qué ritmo están creciendo.</div></div>`;
  if (p.noLlega) return `<div class="panel panel-proyeccion">${cab('Estimación al ritmo actual')}
    <div class="vacio-proyeccion">Al ritmo actual el lote no llega a ${fmtNum(p.metaPeso, 0)} g antes de los 200 días. Revisa la meta o el último pesaje.</div></div>`;
  const metaTxt = p.fuenteMeta === 'guía' ? `fin de la guía (día ${p.metaEdad})` : [p.metaPeso ? `${fmtNum(p.metaPeso, 0)} g` : '', p.metaEdad ? `día ${p.metaEdad}` : ''].filter(Boolean).join(' o ');
  const como = p.metodo === 'guia' ? `la curva de la guía ajustada a tu último pesaje (${p.factorPeso >= 1 ? '+' : ''}${fmtNum(100 * (p.factorPeso - 1), 0)} %)`
    : p.metodo === 'guiaSinPesaje' ? 'la curva de la guía (aún sin pesaje desde el día 7)' : `el ritmo de tus pesajes (${fmtNum(p.gdp, 0)} g/día)`;
  const tarjeta = (etq, val, sub, clase) => `<div class="kpi ${clase || ''}"><div class="label">${etq}</div><div class="valor">${val}</div>${sub ? `<div class="delta" style="color:var(--texto-secundario);">${sub}</div>` : ''}</div>`;
  const b = p.bodega;
  let bodegaTxt = '', aviso = '';
  if (b){
    if (b.falta > 0){
      bodegaTxt = tarjeta('Alimento en bodega', `${fmtNum(b.stock, 0)} kg`, `faltan ${textoSacos(b.falta, b.kgSaco)} hasta la venta${b.compartida ? ' (contando los otros galpones de esa bodega)' : ''}`, 'kpi-atencion');
      aviso = `<div class="aviso-compra">🛒 <b>Compra unos ${textoSacos(b.falta, b.kgSaco)}</b> ${b.diasParaComprar <= 0 ? '<b>ya</b>: el stock de alimento se acabó o está por acabarse' : `antes del <b>${fechaCortaDia(b.fechaAgota)}</b>, cuando se acabaría el stock (en ~${fmtNum(b.diasParaComprar, 0)} ${b.diasParaComprar === 1 ? 'día' : 'días'})`}.</div>`;
    } else bodegaTxt = tarjeta('Alimento en bodega', `${fmtNum(b.stock, 0)} kg`, '✓ alcanza hasta la venta', 'kpi-bien');
  }
  return `<div class="panel panel-proyeccion">
    ${cab(`Meta: ${metaTxt} · según ${como}. Es una estimación: se ajusta con cada registro y pesaje.`)}
    ${p.semFinGuia && p.D > 7 * p.semFinGuia ? `<div class="sub" style="margin:-4px 0 10px;">La guía llega hasta el día ${7 * p.semFinGuia}; después se proyecta con la ganancia diaria de su última semana.</div>` : ''}
    ${p.convFinal && p.convFinal < 1 && p.D >= 10 ? `<div class="sub" style="margin:-4px 0 10px; color:var(--amarillo);">El alimento registrado es poco para el peso que se espera (conversión ~${fmtNum(p.convFinal, 2)}; un pollo en crecimiento siempre necesita más de 1 kg de alimento por kg de peso). Revisa que se esté registrando todo el alimento, o registra un pesaje: así la proyección usa el peso real.</div>` : ''}
    ${p.diasSinRegistrar > 1 ? `<div class="sub" style="margin:-4px 0 10px; color:var(--amarillo);">Hay ${p.diasSinRegistrar} días sin registrar: se estimaron con el ritmo del lote. Con los registros al día la proyección es más precisa.</div>` : ''}
    ${aviso}
    <div class="kpis kpis-proyeccion">
      ${tarjeta('Venta estimada', fechaCortaDia(p.fechaVenta), p.restantes ? `día ${p.D} de vida · en ${p.restantes} días` : `día ${p.D} · ya está en edad de venta`)}
      ${tarjeta('Peso a la venta', `${fmtNum(p.pesoFinal, 0)} g`, p.metaPeso && p.metaEdad ? `meta ${fmtNum(p.metaPeso, 0)} g` : '')}
      ${tarjeta('Aves a vender', fmtNum(p.avesVenta, 0), `≈ ${fmtNum(p.kgVenta, 0)} kg en pie · mortalidad final ~${fmtNum(p.mortFinalPct, 1)} %`)}
      ${tarjeta('Alimento que falta', `${fmtNum(p.kgFaltan, 0)} kg`, `${b && b.kgSaco ? '≈ ' + textoSacos(p.kgFaltan, b.kgSaco) + ' · ' : ''}${p.sinGuiaAlimento ? 'al ritmo actual, subiendo con el peso' : 'según la guía y lo que realmente comen'}`)}
      ${bodegaTxt}
      ${(() => {
        const e = economiaProyeccion(p);
        if (!e) return '';
        const g = p.g;
        let t = tarjeta('Costo al cierre (probable)', e.costoKg != null ? `${fmtDinero(e.costoKg)}/kg` : fmtDinero(e.costoFinal),
          `${fmtDinero(e.costoFinal)} en total · ${e.costoAve != null ? fmtDinero(e.costoAve) + ' por ave' : ''}${e.sinPrecioAlimento ? ' · sin precio del alimento: no suma el que falta' : ' · suma el alimento que falta; otros gastos futuros no'}`);
        if (e.margen != null) t += tarjeta('Margen probable', fmtDinero(e.margen),
          `ingreso ≈ ${fmtDinero(e.ingreso)} a ${fmtDinero(g.precioVenta)} ${g.precioVentaPor === 'ave' ? 'por ave' : 'por kg'}${e.margenPct != null ? ' · ' + fmtNum(e.margenPct, 0) + ' % del ingreso' : ''}`, e.margen >= 0 ? 'kpi-bien' : 'kpi-atencion');
        else if (esStaff()) t += tarjeta('Margen probable', '—', 'Pon el precio de venta esperado en «Meta de venta» para verlo');
        return t;
      })()}
      ${p.iepFinal && p.D >= 21 ? tarjeta('Al cierre (probable)', `IEP ${fmtNum(p.iepFinal, 0)}`, `conversión ~${fmtNum(p.convFinal, 2)}`) : ''}
    </div>
  </div>`;
}

// Meta de venta del lote (peso y/o edad)
function abrirMetaVenta(id){
  const g = lotes.find(l => l.id === id);
  if (!g || !esStaff()) return;
  const sf = ultimaSemanaGuiaConPeso(g);
  document.getElementById('modalTitulo').textContent = `🎯 Meta de venta · ${(galponDeLote(g) || {}).nombre || ''} lote ${g.numero}`;
  document.getElementById('modalBody').innerHTML = `
    <div class="sub" style="margin-bottom:10px;">Con esta meta la app estima la fecha de venta, el alimento que falta y cuándo comprarlo. Llena la fecha (o la edad), el peso o ambos.${sf ? ` Si la dejas vacía se usa el final de la guía (día ${7 * sf}).` : ''}</div>
    <div class="fila-campos">
      <div class="campo"><label>Fecha de venta o entrega</label><input type="date" id="mvFecha" value="${g.edadVenta ? fechaDeDiaVida(g, g.edadVenta) : ''}" onchange="metaVentaDesdeFecha(${JSON.stringify(g.id)})"></div>
      <div class="campo"><label>o edad de venta (días)</label><input type="number" id="mvEdad" min="7" max="200" value="${g.edadVenta || ''}" placeholder="Ej.: 56" oninput="metaVentaDesdeEdad(${JSON.stringify(g.id)})"></div>
      <div class="campo"><label>Peso de venta (g)</label><input type="number" id="mvPeso" min="50" max="8000" step="10" value="${g.pesoVenta || ''}" placeholder="Ej.: 2800"></div>
    </div>
    <div class="sub" style="margin-top:6px;">Con la fecha (o la edad), la venta queda fija y se estima el peso. Con solo el peso, se estima en qué fecha lo alcanzan.</div>
    <div class="fila-campos" style="margin-top:12px;">
      <div class="campo"><label>Precio de venta esperado (opcional)</label><input type="number" id="mvPrecio" min="0" step="0.01" value="${g.precioVenta || ''}" placeholder="Ej.: 1,85"></div>
      <div class="campo"><label>El precio es</label><select id="mvPrecioPor"><option value="kg"${g.precioVentaPor !== 'ave' ? ' selected' : ''}>por kg en pie</option><option value="ave"${g.precioVentaPor === 'ave' ? ' selected' : ''}>por ave</option></select></div>
    </div>
    <div class="sub" style="margin-top:6px;">Con el precio, la proyección calcula el ingreso y el margen probable del lote.</div>
    <div class="modal-actions">
      <button class="btn-secundario" onclick="cerrarModal()">Cancelar</button>
      <button onclick="guardarMetaVenta(${JSON.stringify(g.id)})">Guardar meta</button>
    </div>`;
  document.getElementById('modalEdicion').classList.add('active');
}
// La fecha y la edad de venta son la misma meta: al cambiar una se calcula la otra
function fechaDeDiaVida(g, dia){ return fechaMasDias(g.fechaIngreso, dia - 1 - edadIngresoDias(g)); }
function metaVentaDesdeFecha(id){
  const g = lotes.find(l => l.id === id), f = document.getElementById('mvFecha').value;
  if (g && f) document.getElementById('mvEdad').value = diaDeVida(g, f);
}
function metaVentaDesdeEdad(id){
  const g = lotes.find(l => l.id === id), e = parseInt(document.getElementById('mvEdad').value);
  document.getElementById('mvFecha').value = g && e >= 1 ? fechaDeDiaVida(g, e) : '';
}
async function guardarMetaVenta(id){
  const g = lotes.find(l => l.id === id);
  if (!g) return;
  const vp = document.getElementById('mvPeso').value, ve = document.getElementById('mvEdad').value;
  const peso = vp === '' ? null : Number(vp), edad = ve === '' ? null : parseInt(ve);
  if (peso != null && (!(peso >= 50) || peso > 8000)){ mostrarToast('El peso de venta debe estar entre 50 y 8000 g.', 'advertencia'); return; }
  if (edad != null && (!(edad >= 7) || edad > 200)){ mostrarToast('La edad de venta debe estar entre 7 y 200 días.', 'advertencia'); return; }
  const vpr = document.getElementById('mvPrecio').value, precioPor = document.getElementById('mvPrecioPor').value;
  const precio = vpr === '' ? null : Number(vpr);
  if (precio != null && !(precio > 0)){ mostrarToast('El precio de venta debe ser mayor a 0.', 'advertencia'); return; }
  const args = { p_lote_id: g.id, p_peso_g: peso, p_edad_dias: edad };
  if (precio != null || g.precioVenta) Object.assign(args, { p_precio: precio, p_precio_por: precio != null ? precioPor : null });
  const { error } = await supabaseClient.rpc('fijar_meta_venta', args);
  if (error){
    const falta = funcionNoExiste(error);
    mostrarToast(falta ? (args.p_precio !== undefined ? 'Para guardar el precio, primero ejecuta en Supabase el archivo sql/36_precio_de_venta.sql.' : 'Primero ejecuta en Supabase el archivo sql/33_meta_de_venta.sql.') : 'No se pudo guardar: ' + mensajeError(error), 'error', 8000);
    return;
  }
  g.pesoVenta = peso; g.edadVenta = edad;
  if (args.p_precio !== undefined){ g.precioVenta = precio; g.precioVentaPor = precio != null ? precioPor : null; }
  cerrarModal();
  mostrarToast('Meta de venta guardada.', 'exito');
  refrescarProyeccion(g);
}
function refrescarProyeccion(g){
  const cuerpo = document.getElementById('proyCuerpo_' + g.id);
  if (cuerpo) cuerpo.innerHTML = htmlProyeccionCierre(g);
  const res = document.getElementById('proyResumen_' + g.id);
  if (res) res.innerHTML = resumenProyeccionLote(g);
  if (typeof renderHoy === 'function') renderHoy();
}
// Tarjeta del galpón: "Proyección al cierre" plegable, igual que "Cómo va el lote"
var _proyAbiertos = {};
function resumenProyeccionLote(g){
  let p = null;
  try { p = proyeccionCierre(g); } catch (e) {}
  if (!p) return '';
  if (p.sinMeta || p.sinCrecimiento || p.noLlega) return ' · <span class="sub-proy">falta información</span>';
  const compra = p.bodega && p.bodega.falta > 0 ? ` · <span class="proy-compra">🛒 comprar alimento</span>` : '';
  return ` · Venta ${fechaCortaDia(p.fechaVenta)}${compra}`;
}
function htmlProyeccionLote(g){
  if (!esStaff() || !g || g.tipo !== 'engorde' || g.finalizado || enColas(g)) return '';
  const idJs = JSON.stringify(g.id), abierto = !!_proyAbiertos[g.id];
  return `<details class="rol-nota plegable como-va proyeccion-card" id="proy_${g.id}" style="text-align:left;" ${abierto ? 'open' : ''}
      onclick="event.stopPropagation()" onkeydown="event.stopPropagation()" ontoggle="abrirProyeccionLote(${idJs}, this.open)">
    <summary><b>🎯 Proyección al cierre</b><span class="solo-cerrado" id="proyResumen_${g.id}">${resumenProyeccionLote(g)}</span><span class="flecha-plegable"></span></summary>
    <div id="proyCuerpo_${g.id}">${abierto ? htmlProyeccionCierre(g) : ''}</div>
  </details>`;
}
function abrirProyeccionLote(id, abierto){
  _proyAbiertos[id] = abierto;
  const g = lotes.find(l => l.id === id);
  const card = document.getElementById('proy_' + id);
  if (card) card.closest('.card-galpon')?.classList.toggle('card-ancha', abierto);
  if (!abierto || !g) return;
  refrescarProyeccion(g);
  // Los costos (para costo por kilo y margen) llegan después y se vuelve a pintar
  cargarResumenCostos(g).then(r => { if (r && _proyAbiertos[id]) { const c2 = document.getElementById('proyCuerpo_' + id); if (c2) c2.innerHTML = htmlProyeccionCierre(g); } });
}

// Último pesaje con muestra (para la uniformidad del lote)
function ultimaUniformidad(g){
  const dias = diasDeVida(g, registrosSimple[g.id] || {});
  for (let i = dias.length - 1; i >= 0; i--){
    const d = dias[i];
    if (!diaDeCrianza(g, d.fecha)) continue;
    if (d.cv != null || d.uniformidad != null) return { dia: d.dia, cv: d.cv != null ? num(d.cv) : null, unif: d.uniformidad != null ? num(d.uniformidad) : null };
  }
  return null;
}

// Estado de un lote para el semáforo de "Hoy": cada indicador con su nivel, y el peor manda.
const ORDEN_NIVEL = { alerta: 0, atencion: 1, ok: 2 };
function estadoLoteHoy(g){
  const items = [];
  const add = (etq, val, nivel, motivo) => items.push({ etq, val, nivel, motivo });
  const ent = registrosSimple[g.id] || {};
  const hoy = hoyISO(), d = new Date(); d.setDate(d.getDate() - 1);
  const tiene = f => ent[f] && !ent[f].soloVentas;
  if (tiene(hoy)) add('Registro', 'hoy ✓', 'ok');
  else if (tiene(fechaISO(d))) add('Registro', 'pendiente', 'atencion', 'aún sin registro de hoy');
  else add('Registro', 'atrasado', 'alerta', 'sin registro de hoy ni de ayer');
  const s = seriesComoVaLote(g);
  const colas = resumenColas(g);
  // En colas el peso, la uniformidad y el IEP ya no se comparan con la guía: la crianza se calificó en la venta principal
  if (colas) add('Colas', `${fmtNum(colas.quedan, 0)} aves · ${colas.dias} d`, null);
  if (s && !colas){
    const u = s.semanas.length - 1, m = s.mort[u], mg = s.mortGuia[u];
    if (mg != null && mg > 0){
      const r = m / mg;
      add('Mortalidad', fmtNum(m, 2) + ' %', r <= 1.1 ? 'ok' : r <= 1.3 ? 'atencion' : 'alerta', r > 1.1 ? `mortalidad ${fmtNum(m, 2)} % (${s.mortRef ? 'referencia' : 'guía'} ${fmtNum(mg, 2)} %)` : null);
    } else add('Mortalidad', fmtNum(m, 2) + ' %', null);
    if (s.ultPeso && s.ultPeso.guia){
      const dif = 100 * (s.ultPeso.peso / s.ultPeso.guia - 1);
      add('Peso', `${dif >= 0 ? '+' : ''}${fmtNum(dif, 0)} % guía`, dif >= -5 ? 'ok' : dif >= -10 ? 'atencion' : 'alerta', dif < -5 ? `peso ${fmtNum(-dif, 0)} % bajo la guía` : null);
    }
    let h = -1; s.hd.forEach((v, k) => { if (v != null) h = k; });
    if (h >= 0 && s.hdGuia[h] != null){
      const dif = s.hd[h] - s.hdGuia[h];
      add('Postura', fmtNum(s.hd[h], 1) + ' %', dif >= -3 ? 'ok' : dif >= -8 ? 'atencion' : 'alerta', dif < -3 ? `postura ${fmtNum(-dif, 1)} puntos bajo la guía` : null);
    }
  }
  const un = colas ? null : ultimaUniformidad(g);
  if (un && un.cv != null && diasEntre(fechaDeDiaVida(g, un.dia), hoyISO()) <= 14)
    add('Uniformidad', `CV ${fmtNum(un.cv, 1)} %`, un.cv <= 10 ? 'ok' : un.cv <= 12 ? 'atencion' : 'alerta', un.cv > 10 ? `lote disparejo (CV ${fmtNum(un.cv, 1)} %)` : null);
  if (g.tipo === 'engorde' && !colas){
    const ev = evaluarIep(g, indicadoresProductivos(g), _historicoGalpon[`${g.galponId}|${g.tipo}`] || null);
    if (ev && ev.ref != null) add('IEP', fmtNum(ev.iep, 0), ev.bueno ? 'ok' : ev.dif >= -15 ? 'atencion' : 'alerta', ev.bueno ? null : `IEP ${fmtNum(-ev.dif, 0)} % bajo ${previosOGuia(ev) === 'guía' ? 'la guía' : 'tus lotes'}`);
  }
  // Alimento en la bodega de la que come el galpón
  try {
    const b = bodegaParaGalpon(g.galponId);
    if (b){
      const kg = (existenciasDB || []).filter(e => String(e.bodega_id) === String(b.id) && (productoPorId(e.producto_id) || {}).categoria === 'alimento')
        .reduce((t, e) => t + num(e.cantidad_kg), 0);
      if (kg < -0.001) add('Alimento', 'en negativo', 'alerta', 'alimento en negativo en bodega');
      else {
        const est = kg > 0 ? diasDeAlcance(b.id, null, kg) : null;
        if (est) add('Alimento', `${fmtNum(est.dias, 0)} días`, est.dias >= 5 ? 'ok' : est.dias >= 3 ? 'atencion' : 'alerta', est.dias < 5 ? `alimento para ${fmtNum(est.dias, 0)} días` : null);
        else if (kg <= 0.001 && consumoReciente(b.id, null)) add('Alimento', 'sin stock', 'alerta', 'sin alimento en bodega');
      }
    }
  } catch (e) {}
  const conNivel = items.filter(x => x.nivel);
  const nivel = conNivel.reduce((w, x) => ORDEN_NIVEL[x.nivel] < ORDEN_NIVEL[w] ? x.nivel : w, 'ok');
  const motivos = items.filter(x => x.motivo && x.nivel !== 'ok').sort((a, b) => ORDEN_NIVEL[a.nivel] - ORDEN_NIVEL[b.nivel]).map(x => x.motivo);
  return { nivel, items, motivos };
}

function htmlSemaforoGalpones(vigentes, nombre){
  const filas = vigentes.map(g => ({ g, e: estadoLoteHoy(g) }))
    .sort((a, b) => ORDEN_NIVEL[a.e.nivel] - ORDEN_NIVEL[b.e.nivel] || nombre(a.g).localeCompare(nombre(b.g), 'es', { numeric: true }));
  const resumen = { alerta: 0, atencion: 0, ok: 0 };
  filas.forEach(f => resumen[f.e.nivel]++);
  const txtResumen = [resumen.alerta ? `${resumen.alerta} con alerta` : '', resumen.atencion ? `${resumen.atencion} para revisar` : '', resumen.ok ? `${resumen.ok} bien` : ''].filter(Boolean).join(' · ');
  return `<div class="semaforo-hoy">
    <div class="titulo-columna-hoy">Estado de los galpones <span class="sub" style="margin:0; font-weight:400;">· ${txtResumen}</span></div>
    ${filas.map(({ g, e }) => `<button type="button" class="fila-semaforo nivel-${e.nivel}" onclick="irALoteDesdeHoy(${JSON.stringify(g.id)}, 'registros')">
      <span class="punto-semaforo ${PUNTO_NIVEL[e.nivel]}"></span>
      <span class="fila-semaforo-nombre"><b>${esc(nombre(g))}</b><small>Semana ${semanaDeGalpon(g)}${e.motivos.length ? ' · ' + esc(e.motivos[0]) : ' · todo en orden'}</small></span>
      <span class="fila-semaforo-pills">${e.items.map(x => `<span class="pill-sem ${x.nivel ? 'pill-' + x.nivel : ''}" title="${esc(x.motivo || '')}">${x.etq} <b>${esc(x.val)}</b></span>`).join('')}</span>
      <span class="item-hoy-flecha">›</span></button>`).join('')}
  </div>`;
}

function renderHoy(){
  const panel = document.getElementById('panelHoy');
  if (!panel) return;
  if (!esStaff()){ panel.style.display = 'none'; return; }
  const vigentes = galpones.map(gp => loteVigente(gp.id)).filter(Boolean);
  if (!vigentes.length){ panel.style.display = 'none'; return; }
  panel.style.display = '';
  const hoy = hoyISO();
  const d = new Date(); d.setDate(d.getDate() - 1);
  const ayer = fechaISO(d);
  const varias = new Set(vigentes.map(g => String((galponDeLote(g) || {}).granjaId))).size > 1;
  const nombre = g => {
    const gp = galponDeLote(g);
    const gr = gp && granjas.find(x => String(x.id) === String(gp.granjaId));
    return `${gp ? gp.nombre : 'Galpón'}${varias && gr ? ' · ' + gr.nombre : ''}`;
  };
  const regDe = (g, f) => { const e = (registrosSimple[g.id] || {})[f]; return e && !e.soloVentas ? e : null; };
  const huevosDe = e => (e.huevoComercial || 0) + (e.huevoFertil || 0) + (e.huevoExtra || 0) + (e.huevoRoto || 0);

  let conRegistro = 0, mortHoy = 0, mortAyer = 0, kgHoy = 0, huevosHoy = 0, huevosAyer = 0, hayPostura = false;
  const pendientes = [], tareas = [], atencion = [];
  vigentes.forEach(g => {
    const eh = regDe(g, hoy), ea = regDe(g, ayer);
    if (g.tipo !== 'engorde') hayPostura = true;
    if (eh){
      conRegistro++;
      mortHoy += eh.mort || 0; kgHoy += num(eh.cons); huevosHoy += huevosDe(eh);
    } else {
      pendientes.push({ g, texto: ea ? 'Aún sin registro de hoy' : 'Sin registro de hoy ni de ayer', nivel: ea ? 'atencion' : 'alerta' });
    }
    if (ea){ mortAyer += ea.mort || 0; huevosAyer += huevosDe(ea); }
    agendaLote(g).filter(a => a.cuando === 'Hoy' || a.cuando.startsWith('Atrasada')).forEach(a => tareas.push({ g, texto: a.texto, cuando: a.cuando, nivel: a.cuando === 'Hoy' ? 'atencion' : 'alerta' }));
    // Pico de mortalidad de hoy frente a la semana anterior
    if (eh && (eh.mort || 0) >= 3){
      const prev = [];
      for (let i = 1; i <= 7; i++){ const x = new Date(); x.setDate(x.getDate() - i); const e = regDe(g, fechaISO(x)); if (e) prev.push(e.mort || 0); }
      const p = promedio(prev);
      if (p != null && eh.mort >= Math.max(3, p * 2)) atencion.push({ g, nivel: 'alerta', texto: `Mortalidad de hoy: ${eh.mort} aves, más del doble de su promedio (${fmtNum(p, 1)}/día)` });
    }
    // Lo más importante del Copiloto (sin repetir días sin registrar)
    copilotoLote(g, null).filter(m => m.nivel === 'alerta' && !/^Faltan registrar/.test(m.texto)).slice(0, 2)
      .forEach(m => atencion.push({ g, nivel: 'alerta', texto: m.texto, pestana: 'copiloto' }));
  });
  // Inventario: productos en negativo o por acabarse
  let reponer = 0;
  try {
    (existenciasDB || []).forEach(e => {
      const b = (bodegasDB || []).find(x => String(x.id) === String(e.bodega_id));
      if (!b || b.activa === false) return;
      const kg = num(e.cantidad_kg);
      if (kg < -0.001){ reponer++; return; }
      if (kg > 0 && (movimientosDB || []).length){
        const est = diasDeAlcance(b.id, e.producto_id, kg);
        if (est && est.dias < 5) reponer++;
      }
    });
  } catch (e) {}
  if (reponer) atencion.push({ inventario: true, nivel: 'atencion', texto: `${reponer} producto(s) en bodega por acabarse o en negativo` });
  // Compra de alimento para terminar los lotes de engorde (una vez por bodega)
  const bodegasAvisadas = new Set();
  vigentes.filter(g => g.tipo === 'engorde').forEach(g => {
    let p = null;
    try { p = proyeccionCierre(g); } catch (e) {}
    const b = p && p.bodega;
    if (!b || !(b.falta > 0) || bodegasAvisadas.has(b.b.id) || b.diasParaComprar > 7) return;
    bodegasAvisadas.add(b.b.id);
    atencion.push({ g, nivel: b.diasParaComprar <= 2 ? 'alerta' : 'atencion',
      texto: `Comprar alimento: faltan ~${textoSacos(b.falta, b.kgSaco)} para llegar a la venta (${fechaCortaDia(p.fechaVenta)}). ${b.diasParaComprar <= 0 ? 'El stock ya no alcanza.' : `El stock alcanza hasta el ${fechaCortaDia(b.fechaAgota)}.`}`, pestana: 'registros' });
  });

  const total = vigentes.length;
  const fechaLarga = new Date().toLocaleDateString('es-EC', { weekday: 'long', day: 'numeric', month: 'long' });
  const delta = (a, b, menosEsMejor) => {
    if (!conRegistro || b == null) return '';
    const dif = a - b;
    if (!dif) return '<div class="delta" style="color:var(--texto-secundario);">igual que ayer</div>';
    const bueno = menosEsMejor ? dif < 0 : dif > 0;
    return `<div class="delta" style="color:${bueno ? 'var(--verde)' : 'var(--rojo)'};">${dif > 0 ? '▲' : '▼'} ${fmtNum(Math.abs(dif), 0)} vs. ayer</div>`;
  };
  const item = x => {
    const acc = x.inventario ? `mostrarTab('inventario', document.querySelector('[data-tab=&quot;inventario&quot;]'))` : `irALoteDesdeHoy(${JSON.stringify(x.g.id)}, ${JSON.stringify(x.pestana || 'registros')})`;
    return `<button type="button" class="item-hoy" onclick="${acc}">
      <span class="punto-semaforo ${PUNTO_NIVEL[x.nivel] || 'punto-amarillo'}"></span>
      <span class="item-hoy-texto">${x.g ? `<b>${esc(nombre(x.g))}</b>` : '<b>Inventario</b>'}${x.cuando && x.cuando !== 'Hoy' ? ` <span class="pill-atrasada">${esc(x.cuando)}</span>` : ''}<br>${esc(x.texto)}</span>
      <span class="item-hoy-flecha">›</span></button>`;
  };
  const columna = (titulo, lista, vacio) => `<div class="columna-hoy">
      <div class="titulo-columna-hoy">${titulo}${lista.length ? ` <span class="contador-hoy">${lista.length}</span>` : ''}</div>
      ${lista.length ? lista.slice(0, 6).map(item).join('') + (lista.length > 6 ? `<div class="sub" style="margin:4px 0 0;">y ${lista.length - 6} más…</div>` : '') : `<div class="vacio-hoy">✓ ${vacio}</div>`}
    </div>`;
  panel.innerHTML = `
    <div class="cab-hoy">
      <div><h3 style="margin:0;">Hoy</h3><div class="sub" style="margin:2px 0 0;">${fechaLarga.charAt(0).toUpperCase() + fechaLarga.slice(1)} · ${total} lote(s) en curso</div></div>
    </div>
    <div class="kpis kpis-hoy">
      <div class="kpi"><div class="label">Registros de hoy</div><div class="valor">${conRegistro} / ${total}</div>
        <div class="barra-hoy"><div style="width:${Math.round(100 * conRegistro / total)}%"></div></div></div>
      <div class="kpi"><div class="label">Mortalidad de hoy</div><div class="valor">${conRegistro ? fmtNum(mortHoy, 0) + ' aves' : '—'}</div>${delta(mortHoy, conRegistro ? mortAyer : null, true)}</div>
      <div class="kpi"><div class="label">Alimento de hoy</div><div class="valor">${conRegistro ? fmtNum(kgHoy, 0) + ' kg' : '—'}</div></div>
      ${hayPostura ? `<div class="kpi"><div class="label">Huevos de hoy</div><div class="valor">${conRegistro ? fmtNum(huevosHoy, 0) : '—'}</div>${delta(huevosHoy, conRegistro ? huevosAyer : null, false)}</div>` : ''}
    </div>
    ${htmlSemaforoGalpones(vigentes, nombre)}
    <div class="grid-hoy">
      ${columna('Registros pendientes', pendientes, 'Todos los galpones registraron hoy')}
      ${columna('Tareas de manejo', tareas, 'Sin vacunas ni tareas para hoy')}
    </div>`;
  // "Requiere atención" vive en la campana de arriba, visible desde cualquier menú
  pintarCampanaAtencion(atencion, item);
}

function pintarCampanaAtencion(atencion, item){
  const cont = document.getElementById('campanaAdminCont');
  if (!cont) return;
  cont.hidden = !esStaff();
  const btn = document.getElementById('campanaAdmin'), badge = document.getElementById('badgeCampanaAdmin'), burbuja = document.getElementById('burbujaAtencion');
  const urgente = atencion.some(x => x.nivel === 'alerta');
  badge.hidden = !atencion.length;
  badge.textContent = atencion.length > 9 ? '9+' : atencion.length;
  btn.classList.toggle('con-avisos', atencion.length > 0);
  btn.classList.toggle('urgente', urgente);
  burbuja.innerHTML = `<div class="burbuja-titulo">Requiere atención${atencion.length ? ` · ${atencion.length}` : ''}</div>` +
    (atencion.length ? atencion.map(x => item(x)).join('') : '<div class="vacio-hoy">✓ Nada urgente por ahora</div>');
  // Al tocar un aviso se cierra la burbuja y se va a ese lote
  burbuja.querySelectorAll('.item-hoy').forEach(b => b.addEventListener('click', () => { burbuja.hidden = true; }));
}
function alternarBurbujaAtencion(e){
  if (e) e.stopPropagation();
  const b = document.getElementById('burbujaAtencion');
  if (!b) return;
  b.hidden = !b.hidden;
  // En el celular la lista va de borde a borde, justo debajo de la campana
  b.style.top = window.innerWidth <= 720 ? Math.round(document.getElementById('campanaAdmin').getBoundingClientRect().bottom + 10) + 'px' : '';
  if (!b.hidden){
    const cerrar = ev => { if (!document.getElementById('campanaAdminCont').contains(ev.target)){ b.hidden = true; document.removeEventListener('click', cerrar); } };
    setTimeout(() => document.addEventListener('click', cerrar), 0);
  }
}

async function irALoteDesdeHoy(id, pestana){
  await seleccionarLote(id);
  if (pestana && pestana !== 'registros' && esStaff()) mostrarPestanaLote(pestana);
}

// ============================================================
//  GALPONERO: REGISTRO QUE SE COMPLETA DURANTE EL DÍA
//  Puede guardar las veces que quiera mientras sea el mismo día; si deja
//  cambios sin guardar, la app los guarda sola (cada minuto, al cambiar de
//  día o de galpón y al salir de la app). Al terminar el día queda cerrado.
// ============================================================
var _snapTactil = null, _claveSnapTactil = null;
var _ultimoGuardadoTactil = {};
var CAMPOS_TACTIL = ['tactilMortH', 'tactilMortM', 'tactilPeso', 'tactilTemp', 'tactilHumedad', 'tactilAgua',
  'tactilHuevoFertil', 'tactilHuevoG', 'tactilHuevoM', 'tactilHuevoP', 'tactilHuevoExtra', 'tactilHuevoRoto',
  'tactilPesoFertil', 'tactilPesoG', 'tactilPesoM', 'tactilPesoP'];

function snapshotTactil(){
  const v = CAMPOS_TACTIL.map(id => { const el = document.getElementById(id); return el ? String(el.value) : ''; });
  return JSON.stringify([v,
    (consumosTactilesTemp || []).map(c => [c.producto_id, c.cantidad, c.sacos]),
    (medicinasTactilesTemp || []).map(m => [m.producto_id, m.nombre, m.cantidad]),
    pesosMuestraTemp || []]);
}

function vistaTactilVisible(){
  const v = document.getElementById('vistaGalponeroTactil');
  return !!(v && v.style.display !== 'none' && document.body.classList.contains('modo-galponero') !== false);
}

function hayCambiosTactil(){
  const g = loteActual;
  return !!(g && _snapTactil != null && _claveSnapTactil === g.id + '|' + fechaTactilActual && snapshotTactil() !== _snapTactil);
}

// Guarda solo, sin preguntar, si es el día de hoy y hay cambios (no bloquea: se lee el formulario al instante)
function autoguardarTactil(opciones){
  if (rolActual !== 'galponero' || !loteActual || _guardandoTactil) return;
  if (fechaTactilActual !== hoyISO() || !vistaTactilVisible()) return;
  // Al salir (cambiar de día, de lote o cerrar la app) la línea llena se incluye; el autoguardado
  // de cada minuto no la toca porque puede estar a medio escribir
  if (!(opciones && opciones.periodico)) recogerLineasPendientes(false);
  if (!hayCambiosTactil()) return;
  guardarTactil({ auto: true, periodico: !!(opciones && opciones.periodico) }).then(ok => { if (ok) actualizarEstadoGuardadoTactil(); });
}

// El guardado automático corre cada minuto solo mientras el galponero usa la app (no en pruebas automáticas)
var _timerAutoguardado = null;
function iniciarAutoguardadoTactil(){
  if (_timerAutoguardado || /jsdom/i.test((typeof navigator !== 'undefined' && navigator.userAgent) || '')) return;
  _timerAutoguardado = setInterval(() => { if (hayCambiosTactil()) autoguardarTactil({ periodico: true }); else actualizarEstadoGuardadoTactil(); }, 60000);
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') autoguardarTactil(); });
window.addEventListener('pagehide', () => autoguardarTactil());
// Cualquier cambio en el formulario actualiza el aviso de "cambios sin guardar"
document.addEventListener('input', e => { if (e.target && e.target.closest && e.target.closest('#vistaGalponeroTactil')) actualizarEstadoGuardadoTactil(); }, true);

function actualizarEstadoGuardadoTactil(){
  const el = document.getElementById('estadoGuardadoTactil');
  const g = loteActual;
  if (!el) return;
  if (!g || !vistaTactilVisible()){ el.innerHTML = ''; return; }
  const entradas = registrosSimple[g.id] || {};
  const existe = !!entradas[fechaTactilActual] && !entradas[fechaTactilActual].soloVentas;
  const esHoy = fechaTactilActual === hoyISO();
  const ult = _ultimoGuardadoTactil[g.id + '|' + fechaTactilActual];
  const hora = d => d.toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit' });
  let html = '', clase = '';
  if (existe && !esHoy){ html = '🔒 Día cerrado. Si hay algún error, avísale a tu supervisor.'; clase = 'cerrado'; }
  else if (hayCambiosTactil()){ html = esHoy ? '✏️ Cambios sin guardar · se guardan solos en un momento' : '✏️ Cambios sin guardar'; clase = 'pendiente'; }
  else if (existe && esHoy){
    html = `✓ ${ult ? (ult.pendiente ? 'Guardado en el celular' : (ult.auto ? 'Guardado automático' : 'Guardado')) + ' a las ' + hora(ult.hora) : 'Guardado'} · puedes seguir completándolo hasta la medianoche`;
    clase = 'ok';
  }
  else if (esHoy) html = 'Ve guardando durante el día; lo que no guardes se guarda solo.';
  else html = 'Este día quedó sin registro. Al guardarlo ya no podrás cambiarlo.';
  el.className = 'estado-guardado-tactil ' + clase;
  el.innerHTML = html;
}

function actualizarTotalMortalidad(){
  const t = document.getElementById('tactilMortTotal');
  if (!t) return;
  const v = id => { const el = document.getElementById(id); const fila = el && el.closest('.fila-tactil'); return el && (!fila || fila.style.display !== 'none') ? (parseInt(el.value) || 0) : 0; };
  t.value = v('tactilMortH') + v('tactilMortM');
}

// ---------- Campana de avisos ----------
function renderCampanaAvisos(items){
  const badge = document.getElementById('badgeCampana');
  const btn = document.getElementById('campanaTactil');
  const burbuja = document.getElementById('burbujaAvisos');
  if (!btn || !burbuja) return;
  const n = items.length;
  if (badge){ badge.hidden = !n; badge.textContent = n > 9 ? '9+' : String(n); }
  btn.classList.toggle('con-avisos', n > 0);
  btn.classList.toggle('urgente', items.some(i => i.nivel === 'alerta'));
  burbuja.innerHTML = `<div class="burbuja-titulo">Avisos de hoy</div>` + (n
    ? items.map(i => `<div class="item-aviso ${i.nivel || ''}"><span class="icono-aviso">${i.icono || '•'}</span>
        <div class="texto-aviso">${i.html}${i.botones ? `<div class="botones-aviso">${i.botones}</div>` : ''}</div></div>`).join('')
    : '<div class="vacio-hoy" style="padding:8px 4px;">✓ Todo al día. No tienes avisos.</div>');
}

function alternarBurbujaAvisos(ev){
  if (ev) ev.stopPropagation();
  const b = document.getElementById('burbujaAvisos');
  if (!b) return;
  const i = document.getElementById('burbujaInfo'); if (i) i.hidden = true;
  b.hidden = !b.hidden;
}
document.addEventListener('click', e => {
  const b = document.getElementById('burbujaAvisos');
  if (b && !b.hidden && !e.target.closest('.campana-wrap')) b.hidden = true;
});

// Días pasados del lote sin registro (últimos 30 días)
function diasSinRegistrarGalponero(g){
  if (!g || !esFechaCalculable(g.fechaIngreso)) return [];
  const entradas = registrosSimple[g.id] || {};
  const faltan = [];
  const hoy = hoyISO();
  const desde = new Date(); desde.setDate(desde.getDate() - 30);
  const inicio = new Date(g.fechaIngreso + 'T00:00:00');
  for (let f = inicio > desde ? inicio : desde; fechaISO(f) < hoy; f.setDate(f.getDate() + 1)){
    const k = fechaISO(f);
    if (!entradas[k] || entradas[k].soloVentas) faltan.push(k);
  }
  return faltan;
}

function irADiaTactil(fecha){
  const b = document.getElementById('burbujaAvisos'); if (b) b.hidden = true;
  if (!loteActual || !fecha || fecha > hoyISO() || fecha < loteActual.fechaIngreso) return;
  if (fecha !== fechaTactilActual) autoguardarTactil();
  fechaTactilActual = fecha;
  _semanaTactilVista = null;
  actualizarFechaTactil();
  const t = document.getElementById('tabsTareasTactil');
  if (t && t.scrollIntoView) t.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function itemRecepcionGalponero(g){
  if (!_recep.disponible || !g || !esFechaCalculable(g.fechaIngreso)) return null;
  const diaLote = diaDeVida(g, hoyISO()) - edadIngresoDias(g);
  if (diaLote > 3 || diaLote < 1) return null;
  if (!Object.prototype.hasOwnProperty.call(_recep.porLote, g.id)){
    cargarRecepcion(g).then(() => { if (loteActual === g) renderParaHoyGalponero(); });
    return null;
  }
  const r = _recep.porLote[g.id];
  if (r && r.buche_revisadas != null) return null;
  return { icono: '🐣', nivel: 'atencion',
    html: r ? '<b>Prueba de buche (24 h):</b> palpa el buche de 50 a 100 pollitos y anota cuántos lo tienen lleno y blando.'
            : '<b>Recepción del pollito:</b> anota cómo llegó el lote (conteo, peso, temperatura y calidad).',
    botones: `<button type="button" class="btn-chico" onclick="abrirFormRecepcion(${JSON.stringify(g.id)})">${r ? 'Anotar prueba de buche' : 'Llenar ficha'}</button>` };
}

// ---------- Vista de la semana del lote ----------
var _semanaTactilVista = null;   // semana del lote que se muestra (null = la de la fecha elegida)

function renderSemanaTactil(){
  const cont = document.getElementById('semanaTactil');
  const g = loteActual;
  if (!cont) return;
  if (!g || !esFechaCalculable(g.fechaIngreso)){ cont.innerHTML = ''; return; }
  const entradas = registrosSimple[g.id] || {};
  const hoy = hoyISO();
  const idxDe = f => Math.floor(diasEntre(g.fechaIngreso, f) / 7);   // semana del lote, desde 0
  const idxMax = idxDe(hoy);
  let idx = _semanaTactilVista != null ? _semanaTactilVista : idxDe(fechaTactilActual);
  idx = Math.max(0, Math.min(idx, idxMax));
  const ini = new Date(g.fechaIngreso + 'T00:00:00'); ini.setDate(ini.getDate() + idx * 7);
  const dias = [];
  for (let i = 0; i < 7; i++){ const d = new Date(ini); d.setDate(d.getDate() + i); dias.push(fechaISO(d)); }
  const semanaVida = Math.ceil(diaDeVida(g, dias[0]) / 7);
  let mort = 0, kg = 0, sacos = 0, conSacos = true, registrados = 0, faltan = 0;
  const celdas = dias.map(f => {
    const e = entradas[f];
    const reg = e && !e.soloVentas;
    const futuro = f > hoy;
    if (reg){
      registrados++; mort += e.mort || 0;
      (e.consumos || []).forEach(c => { kg += num(c.cantidad); if (c.sacos != null) sacos += num(c.sacos); else conSacos = false; });
    } else if (!futuro && f < hoy) faltan++;
    const estado = futuro ? 'futuro' : reg ? (e.pendiente ? 'pendiente' : 'ok') : f === hoy ? 'hoy' : 'falta';
    const d = new Date(f + 'T00:00:00');
    const nombre = d.toLocaleDateString('es-EC', { weekday: 'short' }).replace('.', '').slice(0, 3);
    const icono = { ok: '✓', pendiente: '⏳', hoy: '•', falta: '!', futuro: '' }[estado];
    const sub = reg ? `<span class="dia-mort" title="Mortalidad">${e.mort || 0}</span>` : estado === 'falta' ? '<span class="dia-falta">Falta</span>' : estado === 'hoy' ? '<span class="dia-hoy-txt">Hoy</span>' : '';
    return `<button type="button" class="dia-semana ${estado}${f === fechaTactilActual ? ' elegido' : ''}" ${futuro ? 'disabled' : `onclick="irADiaTactil('${f}')"`}>
      <span class="dia-nombre">${nombre}</span><span class="dia-num">${d.getDate()}</span>
      <span class="dia-icono">${icono}</span>${sub}</button>`;
  }).join('');
  const resumen = registrados
    ? `Mortalidad <b>${fmtNum(mort, 0)}</b> · Alimento <b>${conSacos && sacos ? fmtNum(sacos, 1) + ' sacos' : fmtNum(kg, 0) + ' kg'}</b>${faltan ? ` · <span style="color:var(--rojo);">${faltan} día(s) sin registro</span>` : ''}`
    : faltan ? `<span style="color:var(--rojo);">${faltan} día(s) sin registro</span>` : 'Sin registros todavía';
  cont.innerHTML = `
    <div class="cab-semana-tactil">
      <button type="button" class="flecha-semana" ${idx <= 0 ? 'disabled' : ''} onclick="moverSemanaTactil(-1)" aria-label="Semana anterior">◀</button>
      <div><b>Semana ${semanaVida}</b> <span class="sub" style="margin:0;">${fechaCorta(dias[0])} – ${fechaCorta(dias[6])}</span>
        <div class="fecha-elegida-semana">${fechaTactilActual === hoy ? 'Registrando hoy' : 'Registrando'} · ${esc(fechaCorta(fechaTactilActual))}</div></div>
      <button type="button" class="flecha-semana" ${idx >= idxMax ? 'disabled' : ''} onclick="moverSemanaTactil(1)" aria-label="Semana siguiente">▶</button>
    </div>
    <div class="dias-semana-tactil">${celdas}</div>
    <div class="resumen-semana-tactil">${resumen}</div>`;
}

function moverSemanaTactil(paso){
  const g = loteActual;
  if (!g) return;
  const actual = _semanaTactilVista != null ? _semanaTactilVista : Math.floor(diasEntre(g.fechaIngreso, fechaTactilActual) / 7);
  _semanaTactilVista = actual + paso;
  renderSemanaTactil();
}

// ---------- "Cómo va tu lote": indicadores y gráfico breve ----------
var _comoVa = { abiertos: {}, modo: null };

// Referencia general de mortalidad acumulada en engorde cuando la guía de la raza no la trae (% por semana de vida)
const REF_MORT_ENGORDE_SEMANA = 0.5;

function seriesComoVaLote(g){
  const dias = diasDeVida(g, registrosSimple[g.id] || {});
  const guia = guiaDe(g);
  const ini = g.numInicial || 0;
  if (!dias.length || !ini) return null;
  const sem = {};
  let acum = 0;
  dias.forEach(d => {
    const w = Math.ceil(d.dia / 7);
    const s = sem[w] = sem[w] || { pesos: [], hd: [], mortAcum: 0 };
    acum += d.mort || 0;
    s.mortAcum = 100 * acum / ini;
    if (d.peso && diaDeCrianza(g, d.fecha)) s.pesos.push(num(d.peso));
    if (g.tipo !== 'engorde' && d.saldoAntes > 0){
      const huevos = (d.huevoComercial || 0) + (d.huevoFertil || 0) + (d.huevoExtra || 0) + (d.huevoRoto || 0);
      if (huevos > 0) s.hd.push(100 * huevos / d.saldoAntes);
    }
  });
  const semanas = Object.keys(sem).map(Number).sort((a, b) => a - b);
  const gs = w => (guia && guia.semanas && guia.semanas[w]) || {};
  let mortGuia = semanas.map(w => gs(w).mortAcumPct != null ? num(gs(w).mortAcumPct) : null), mortRef = false;
  // Si la guía no trae mortalidad, en engorde usamos una referencia general (0,5 % por semana) para poder dar el color
  if (g.tipo === 'engorde' && !mortGuia.some(v => v != null)){ mortGuia = semanas.map(w => REF_MORT_ENGORDE_SEMANA * w); mortRef = true; }
  // Último pesaje real (no el promedio de la semana) y la guía en ese mismo día
  let ultPeso = null;
  dias.forEach(d => { if (d.peso && diaDeCrianza(g, d.fecha)) ultPeso = { dia: d.dia, peso: num(d.peso) }; });
  if (ultPeso){
    ultPeso.guia = pesoGuiaEnDia(g, ultPeso.dia);
    if (ultPeso.guia == null){ const gw = gs(Math.ceil(ultPeso.dia / 7)).pesoEsperadoG; ultPeso.guia = gw != null ? num(gw) : null; }
  }
  // Series día a día para la gráfica (más rápida de leer que por semana)
  const mortGuiaDia = d => {
    if (mortRef) return REF_MORT_ENGORDE_SEMANA * d / 7;
    const w = Math.max(1, Math.ceil(d / 7)), f = Math.min(1, (d - 7 * (w - 1)) / 7);
    const a = w - 1 === 0 ? 0 : (gs(w - 1).mortAcumPct != null ? num(gs(w - 1).mortAcumPct) : null), b = gs(w).mortAcumPct != null ? num(gs(w).mortAcumPct) : null;
    return a == null || b == null ? (b != null ? b : null) : a + (b - a) * f;
  };
  const diario = { dias: [], mort: [], mortGuia: [], peso: [], pesoGuia: [], hd: [], hdGuia: [] };
  let ac = 0;
  dias.forEach(d => {
    ac += d.mort || 0;
    diario.dias.push(d.dia);
    diario.mort.push(+(100 * ac / ini).toFixed(2));
    const mg = mortGuiaDia(d.dia); diario.mortGuia.push(mg != null ? +mg.toFixed(2) : null);
    diario.peso.push(d.peso && diaDeCrianza(g, d.fecha) ? num(d.peso) : null);
    const pg = pesoGuiaEnDia(g, d.dia); diario.pesoGuia.push(pg != null ? Math.round(pg) : null);
    let hd = null;
    if (g.tipo !== 'engorde' && d.saldoAntes > 0){
      const huevos = (d.huevoComercial || 0) + (d.huevoFertil || 0) + (d.huevoExtra || 0) + (d.huevoRoto || 0);
      if (huevos > 0) hd = +(100 * huevos / d.saldoAntes).toFixed(1);
    }
    diario.hd.push(hd);
    const hg = gs(Math.ceil(d.dia / 7)).produccionPct; diario.hdGuia.push(hg != null ? num(hg) : null);
  });
  return {
    semanas, mortRef, ultPeso, diario,
    mort: semanas.map(w => +sem[w].mortAcum.toFixed(2)), mortGuia,
    peso: semanas.map(w => sem[w].pesos.length ? Math.round(promedio(sem[w].pesos)) : null), pesoGuia: semanas.map(w => gs(w).pesoEsperadoG != null ? num(gs(w).pesoEsperadoG) : null),
    hd: semanas.map(w => sem[w].hd.length ? +promedio(sem[w].hd).toFixed(1) : null), hdGuia: semanas.map(w => gs(w).produccionPct != null ? num(gs(w).produccionPct) : null),
    mortTotal: acum, ini
  };
}

// Aves vivas hoy, a la vista en la tarjeta del galpón
function htmlAvesVivasTarjeta(g){
  if (!g || !g.numInicial) return '';
  let vivas = null;
  try { vivas = saldoAvesHasta(g, hoyISO()).total; } catch (e) {}
  if (vivas == null) return '';
  if (enColas(g) && !g.finalizado){
    const c = resumenColas(g);
    return `<div class="aves-vivas-tarjeta colas-tarjeta" title="Después de la venta principal del ${esc(fechaCorta(g.ventaPrincipal))}"><span>🐣 Colas</span><b>${fmtNum(vivas, 0)}</b><small>${c.dias === 0 ? 'desde hoy' : c.dias === 1 ? 'hace 1 día' : `hace ${c.dias} días`}</small></div>`;
  }
  return `<div class="aves-vivas-tarjeta"><span>Aves vivas</span><b>${fmtNum(vivas, 0)}</b><small>de ${fmtNum(g.numInicial, 0)}</small></div>`;
}

function htmlComoVaLote(g){
  const id = g.id;
  const s = seriesComoVaLote(g);
  if (!s || s.semanas.length < 1) return '';
  const ultima = s.semanas.length - 1;
  const mortPct = s.mort[ultima], mortG = s.mortGuia[ultima];
  let iPeso = -1; s.peso.forEach((v, i) => { if (v != null) iPeso = i; });
  let iHd = -1; s.hd.forEach((v, i) => { if (v != null) iHd = i; });
  // IEP solo para administrador y supervisor (con la comparación del galpón si ya se cargó)
  const evIep = g.tipo === 'engorde' && rolActual !== 'galponero' ? evaluarIep(g, indicadoresProductivos(g), _historicoGalpon[`${g.galponId}|${g.tipo}`] || null) : null;
  const chip = (etq, val, ref, bueno) => `<div class="chip-como-va ${bueno == null ? '' : bueno ? 'bien' : 'mal'}"><span>${etq}</span><b>${val}</b>${ref ? `<small>${ref}</small>` : ''}</div>`;
  const chips = [
    chip('Mortalidad acumulada', fmtNum(mortPct, 2) + ' %', mortG != null ? `${s.mortRef ? 'referencia' : 'guía'} ${fmtNum(mortG, 2)} %` : `sin guía · ${fmtNum(s.mortTotal, 0)} aves`, mortG != null ? mortPct <= mortG * 1.1 : null),
    s.ultPeso ? chip('Último peso', fmtNum(s.ultPeso.peso, 0) + ' g', s.ultPeso.guia != null ? `día ${s.ultPeso.dia} · guía ${fmtNum(s.ultPeso.guia, 0)} g (${s.ultPeso.peso >= s.ultPeso.guia ? '+' : ''}${fmtNum(100 * (s.ultPeso.peso / s.ultPeso.guia - 1), 0)} %)` : `día ${s.ultPeso.dia}`, s.ultPeso.guia != null ? s.ultPeso.peso >= s.ultPeso.guia * 0.95 : null) : '',
    iHd >= 0 ? chip('Postura', fmtNum(s.hd[iHd], 1) + ' %', s.hdGuia[iHd] != null ? `guía ${fmtNum(s.hdGuia[iHd], 1)} %` : `semana ${s.semanas[iHd]}`, s.hdGuia[iHd] != null ? s.hd[iHd] >= s.hdGuia[iHd] - 3 : null) : '',
    evIep ? chip('Eficiencia (IEP)', fmtNum(evIep.iep, 0), evIep.ref != null ? `${previosOGuia(evIep)} ${fmtNum(evIep.ref, 0)} al día ${evIep.dia}` : `día ${evIep.dia}`, evIep.bueno) : ''
  ].join('');
  const modos = [['mort', 'Mortalidad']];
  if (s.peso.some(v => v != null)) modos.unshift(['peso', 'Peso']);
  if (s.hd.some(v => v != null)) modos.unshift(['hd', 'Postura']);
  if (!_comoVa.modo || !modos.some(m => m[0] === _comoVa.modo)) _comoVa.modo = modos[0][0];
  const claseMort = mortG == null ? '' : mortPct <= mortG * 1.1 ? 'bien' : 'mal';
  const resumen = `<span class="mort-resumen ${claseMort}">Mortalidad ${fmtNum(mortPct, 1)} %</span>${s.ultPeso ? ` · Peso ${fmtNum(s.ultPeso.peso, 0)} g` : ''}${iHd >= 0 ? ` · Postura ${fmtNum(s.hd[iHd], 0)} %` : ''}`;
  const idJs = JSON.stringify(id);
  return `<details class="rol-nota plegable como-va" id="comoVa_${id}" style="text-align:left;" ${_comoVa.abiertos[id] ? 'open' : ''}
      onclick="event.stopPropagation()" onkeydown="event.stopPropagation()" ontoggle="_comoVa.abiertos[${idJs}] = this.open; if (this.open) dibujarComoVaLote(${idJs});">
    <summary><b>📈 ${rolActual === 'galponero' ? 'Cómo va tu lote' : 'Cómo va el lote'}</b><span class="solo-cerrado"> · ${resumen}</span><span class="flecha-plegable"></span></summary>
    <div class="chips-como-va">${chips}</div>
    ${modos.length > 1 ? `<div class="segmentado segmentado-como-va">${modos.map(([k, t]) => `<button type="button" class="${_comoVa.modo === k ? 'activo bueno' : ''}" onclick="_comoVa.modo='${k}'; refrescarComoVaLote(${idJs});">${t}</button>`).join('')}</div>` : ''}
    <div class="grafica-como-va"><canvas id="chartComoVa_${id}"></canvas></div>
  </details>`;
}

// Tarjeta del IEP con su comparación y una lectura en palabras sencillas
function htmlKpiIep(ev){
  if (!ev) return '';
  const color = ev.bueno == null ? '' : ev.bueno ? 'color:var(--verde);' : 'color:var(--amarillo);';
  const lectura = ev.ref == null ? 'Sube con la edad: compáralo siempre a la misma edad'
    : ev.bueno ? (ev.dif >= 5 ? `▲ ${fmtNum(ev.dif, 0)} % mejor: buen camino` : 'En camino')
    : `▼ ${fmtNum(-ev.dif, 0)} % por debajo: revisa peso y conversión`;
  return `<div class="label">IEP (índice de eficiencia)</div><div class="valor" style="${color}">${fmtNum(ev.iep, 0)}</div>
    <div class="delta" style="color:var(--texto-secundario);">${ev.texto}</div>
    <div class="delta" style="${color || 'color:var(--texto-secundario);'}">${lectura}</div>`;
}

// Mortalidad acumulada en la cabecera del lote (se ve en todas sus pestañas)
function htmlMortCabecera(g){
  const s = seriesComoVaLote(g);
  if (!s || !s.semanas.length) return '';
  const i = s.semanas.length - 1, pct = s.mort[i], guia = s.mortGuia[i];
  const color = guia == null ? 'var(--texto)' : pct <= guia * 1.1 ? 'var(--verde)' : 'var(--amarillo)';
  return ` · <b style="color:${color};" title="${fmtNum(s.mortTotal, 0)} aves muertas de ${fmtNum(s.ini, 0)}${guia != null ? ` · ${s.mortRef ? 'referencia general' : 'guía'} ${fmtNum(guia, 2)} %` : ' · la guía no tiene mortalidad'}">Mortalidad ${fmtNum(pct, 2)} %</b>`;
}

// KPI del último peso contra la guía (engorde y crianza)
function htmlKpiPesoGuia(g){
  const s = seriesComoVaLote(g);
  if (!s) return '';
  if (!s.ultPeso) return '';
  const p = s.ultPeso.peso, gu = s.ultPeso.guia;
  const dif = gu ? 100 * (p / gu - 1) : null;
  const color = dif == null ? '' : dif >= -5 ? 'color:var(--verde);' : 'color:var(--amarillo);';
  return `<div class="kpi"><div class="label">${enColas(g) ? 'Peso a la venta principal' : 'Último peso'}</div><div class="valor" style="${color}">${fmtNum(p, 0)} g</div><div class="delta" style="color:var(--texto-secundario);">${gu ? `guía ${fmtNum(gu, 0)} g (${dif >= 0 ? '+' : ''}${fmtNum(dif, 0)} %) · ` : ''}pesaje del día ${s.ultPeso.dia}</div></div>`;
}

// KPI de mortalidad acumulada (% sobre las aves iniciales) para el tablero del lote, comparada con la guía a la misma semana
function htmlKpiMortalidadAcum(g){
  const s = seriesComoVaLote(g);
  if (!s || !s.semanas.length) return '';
  const i = s.semanas.length - 1, pct = s.mort[i], guia = s.mortGuia[i];
  const color = guia == null ? '' : pct <= guia * 1.1 ? 'color:var(--verde);' : 'color:var(--amarillo);';
  const delta = guia != null ? `${s.mortRef ? 'referencia' : 'guía'} ${fmtNum(guia, 2)} % · ${fmtNum(s.mortTotal, 0)} aves` : `${fmtNum(s.mortTotal, 0)} aves de ${fmtNum(s.ini, 0)}`;
  return `<div class="kpi"><div class="label">Mortalidad acumulada</div><div class="valor" style="${color}">${fmtNum(pct, 2)} %</div><div class="delta" style="color:var(--texto-secundario);">${delta}</div></div>`;
}

function refrescarComoVaLote(id){
  const g = lotes.find(l => String(l.id) === String(id));
  const el = document.getElementById('comoVa_' + id);
  if (!g || !el) return;
  el.outerHTML = htmlComoVaLote(g);
  if (_comoVa.abiertos[id]) setTimeout(() => dibujarComoVaLote(id), 0);
}

function dibujarComoVaLote(id){
  const g = lotes.find(l => String(l.id) === String(id)), canvas = document.getElementById('chartComoVa_' + id);
  if (!g || !canvas || typeof Chart === 'undefined') return;
  const s = seriesComoVaLote(g);
  if (!s) return;
  const previo = Chart.getChart(canvas); if (previo) previo.destroy();
  // Día a día: la mortalidad y la postura cada día; el peso en los días de pesaje, unidos por la línea
  const dd = s.diario;
  const conf = { peso: ['Peso de tus aves (g) · por día', dd.peso, dd.pesoGuia, 'g'], mort: ['Mortalidad acumulada (%) · por día', dd.mort, dd.mortGuia, '%'], hd: ['Postura (%) · por día', dd.hd, dd.hdGuia, '%'] }[_comoVa.modo] || null;
  if (!conf) return;
  const [titulo, real, guia, u] = conf;
  const puntos = real.map(v => v == null ? 0 : (_comoVa.modo === 'peso' ? 3.5 : (dd.dias.length > 40 ? 0 : 2)));
  const datasets = [{ label: 'Tu lote', data: real, borderColor: '#1766C2', backgroundColor: '#1766C2', borderWidth: 2.5, pointRadius: puntos, tension: 0.25, spanGaps: true }];
  if (guia.some(v => v != null)) datasets.push({ label: (_comoVa.modo === 'mort' && s.mortRef) ? 'Referencia' : 'Guía', data: guia, borderColor: '#9E9E9E', backgroundColor: '#9E9E9E', borderWidth: 1.5, borderDash: [6, 4], pointRadius: 0, tension: 0.25, spanGaps: true });
  new Chart(canvas, {
    type: 'line',
    data: { labels: dd.dias.map(d => 'Día ' + d), datasets },
    options: { responsive: true, maintainAspectRatio: false, animation: { duration: 300 },
      plugins: { legend: { position: 'bottom', labels: { boxWidth: 12, font: { size: 11 } } }, title: { display: true, text: titulo, font: { size: 12 } },
        tooltip: { callbacks: { label: c => `${c.dataset.label}: ${fmtNum(c.parsed.y, u === '%' ? 2 : 0)} ${u}` } } },
      scales: { x: { grid: { display: false }, ticks: { font: { size: 10 }, maxTicksLimit: 8, maxRotation: 0, callback: function(v){ return String(this.getLabelForValue(v)).replace('Día ', 'D'); } } }, y: { grid: { color: '#EEF1F5' }, ticks: { font: { size: 10 } } } } }
  });
}

// ---------- Galpones: cambiar el nombre (administrador) ----------
function abrirRenombrarGalpon(id){
  if (rolActual !== 'admin') return;
  const gp = galpones.find(x => String(x.id) === String(id));
  if (!gp) return;
  document.getElementById('modalTitulo').textContent = 'Cambiar nombre del galpón';
  document.getElementById('modalBody').innerHTML = `
    <div class="campo"><label>Nombre</label><input type="text" id="nombreGalponNuevo" maxlength="60" value="${esc(gp.nombre)}" onkeydown="if(event.key==='Enter') guardarNombreGalpon(${JSON.stringify(gp.id)})"></div>
    <div class="sub">Se cambia en toda la app; los lotes y registros no se tocan.</div>
    <div class="botones-fila" style="justify-content:flex-end;">
      <button type="button" class="btn-secundario" onclick="cerrarModal()">Cancelar</button>
      <button type="button" onclick="guardarNombreGalpon(${JSON.stringify(gp.id)})">Guardar</button>
    </div>`;
  document.getElementById('modalEdicion').classList.add('active');
  setTimeout(() => { const i = document.getElementById('nombreGalponNuevo'); if (i){ i.focus(); i.select(); } }, 50);
}

async function guardarNombreGalpon(id){
  const gp = galpones.find(x => String(x.id) === String(id));
  const nombre = (document.getElementById('nombreGalponNuevo').value || '').trim();
  if (!gp) return;
  if (!nombre){ mostrarToast('El nombre no puede quedar vacío.', 'advertencia'); return; }
  if (galpones.some(x => x !== gp && String(x.granjaId) === String(gp.granjaId) && x.nombre.trim().toLowerCase() === nombre.toLowerCase())){
    mostrarToast('Ya hay otro galpón con ese nombre en esta granja.', 'advertencia'); return;
  }
  const { error } = await supabaseClient.from('galpones').update({ nombre }).eq('id', gp.id);
  if (error){ mostrarToast('No se pudo cambiar: ' + mensajeError(error), 'error'); return; }
  gp.nombre = nombre;
  try { guardarCacheLocal(); } catch (e) {}
  cerrarModal();
  renderGridGalpones();
  if (typeof renderDashboardResumen === 'function') renderDashboardResumen();
  mostrarToast('Nombre del galpón actualizado.', 'exito');
}

// ---------- Número del lote nuevo: automático por galpón ----------
function siguienteNumeroLote(galponId){
  return lotes.filter(l => String(l.galponId) === String(galponId)).reduce((max, l) => Math.max(max, Number(l.numero) || 0), 0) + 1;
}
function actualizarNumeroNuevoLote(){
  const id = _galponParaNuevoLote || (document.getElementById('nlGalponId') || {}).value;
  const el = document.getElementById('nlNumeroAuto');
  if (el) el.value = id ? `Lote ${siguienteNumeroLote(id)} (automático)` : '—';
}

Object.assign(window, { guardarTactil, alternarBurbujaAvisos, irADiaTactil, moverSemanaTactil, dibujarComoVaLote, actualizarTotalMortalidad,
  abrirRenombrarGalpon, guardarNombreGalpon, actualizarNumeroNuevoLote, renderListaUsuarios });


// ---------- Botón informativo: "Ayer y alimento de hoy" ----------
function fechaLargaTactil(f){
  const t = new Date(f + 'T00:00:00').toLocaleDateString('es-EC', { weekday: 'long', day: 'numeric', month: 'long' });
  return t.charAt(0).toUpperCase() + t.slice(1);
}
function renderInfoTactil(g){
  const b = document.getElementById('burbujaInfo');
  const btn = document.getElementById('infoTactil');
  if (!b || !btn) return;
  const html = g ? htmlAyerYSugerido(g, true) : '';
  btn.hidden = !html;
  b.innerHTML = html ? `<div class="burbuja-titulo">Ayer y alimento de hoy</div>${html}` : '';
}
function alternarBurbujaInfo(ev){
  if (ev) ev.stopPropagation();
  const b = document.getElementById('burbujaInfo');
  if (!b) return;
  const a = document.getElementById('burbujaAvisos'); if (a) a.hidden = true;
  b.hidden = !b.hidden;
}
document.addEventListener('click', e => {
  const b = document.getElementById('burbujaInfo');
  if (b && !b.hidden && !e.target.closest('.info-wrap')) b.hidden = true;
});
Object.assign(window, { alternarBurbujaInfo, refrescarComoVaLote });
