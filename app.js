// ============================================================
//  ANGY — LÓGICA DE LA APLICACIÓN
//  Prototipo visual para gestión avícola
//  Versión completa con edición de razas y logo integrado
// ============================================================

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
let razasDB = [];            // [{id, nombre, tipo_crianza, guia_semanas, plan_manejo}]
let usuarioActualEmail = null;

// ============================================================
//  UTILIDADES GENERALES
// ============================================================
// Escapa texto antes de meterlo en innerHTML (evita que un nombre con < > rompa o inyecte código)
function esc(v){
  return String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
}

function esStaff(){ return rolActual === 'admin' || rolActual === 'supervisor'; }

function num(v){ const n = parseFloat(v); return isNaN(n) ? 0 : n; }

// Convierte una fila de registros_diarios (con sus consumos y medicinas) al formato que usa la app
function mapearRegistro(reg){
  const consumos = (reg.registros_consumos || []).map(c => ({
    producto_id: c.producto_id,
    nombre: c.productos ? c.productos.nombre : 'Desconocido',
    cantidad: num(c.cantidad)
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
    huevoFertil: reg.huevo_fertil || 0,
    huevoExtra: reg.huevo_extra || 0,
    huevoRoto: reg.huevo_roto || 0,
    agua: reg.agua_litros != null ? num(reg.agua_litros) : null,
    pesosMuestra: Array.isArray(reg.pesos_muestra) ? reg.pesos_muestra.map(Number) : [],
    uniformidad: reg.uniformidad_pct != null ? num(reg.uniformidad_pct) : null,
    cv: reg.cv_pct != null ? num(reg.cv_pct) : null,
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
  registros_consumos ( producto_id, cantidad, productos(nombre) ),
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
  const m = msg.match(/(YA_GUARDADO|SIN_PERMISO|DATOS_INVALIDOS|LOTE_FINALIZADO):\s*(.*)/);
  if (m) return m[2];
  if (msg.includes('row-level security')) return 'No tienes permiso para esta acción.';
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
      email: usuarioActualEmail, granjas, galpones, lotes, productosDisponibles, razasDB, registrosSimple
    }));
  } catch (e) { console.warn('No se pudo guardar la copia local', e); }
}

function leerCacheLocal(){
  try {
    const c = JSON.parse(localStorage.getItem('angy_cache_datos') || 'null');
    if (!c || c.email !== usuarioActualEmail) return false;
    granjas = c.granjas || []; galpones = c.galpones || []; lotes = c.lotes || [];
    productosDisponibles = c.productosDisponibles || []; razasDB = c.razasDB || [];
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

function semanaDeGalpon(g){
  return esFechaCalculable(g.fechaIngreso) ? calcularSemanaDesdeIngreso(g.fechaIngreso) + 1 : g.semana;
}

function fechaDelDia(fechaIngresoISO, semana, indiceDia){
  const ingreso = new Date(fechaIngresoISO + 'T00:00:00');
  const fecha = new Date(ingreso);
  fecha.setDate(ingreso.getDate() + semana * 7 + indiceDia);
  return fecha;
}

const DIAS_CORTOS = ['dom','lun','mar','mié','jué','vie','sáb'];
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
      const diaVida = Math.round((fecha - ingreso) / 86400000) + 1;
      d.medicinas.forEach(med => {
        resultado.push({ diaVida, producto: med.nombre, cantidad: med.cantidad || 0 });
      });
    }
  });
  return resultado;
}

function calcularEstadoManejo(lote){
  const guia = guiasRaza[lote.raza];
  if (!guia || !guia.manejo || !guia.manejo.length || !esFechaCalculable(lote.fechaIngreso)) return [];

  const ingreso = new Date(lote.fechaIngreso + 'T00:00:00');
  const hoy = new Date(); hoy.setHours(0,0,0,0);
  const diaVidaHoy = Math.round((hoy - ingreso) / 86400000) + 1;
  const aplicaciones = obtenerAplicacionesMedicina(lote);

  return guia.manejo.map(item => {
    let mejorDiff = null, aplicacion = null;
    aplicaciones.forEach(ap => {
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
  const guia = guiasRaza[lote.raza];
  if (!guia || !guia.manejo || !guia.manejo.length || !esFechaCalculable(lote.fechaIngreso)) return [];
  
  const ingreso = new Date(lote.fechaIngreso + 'T00:00:00');
  const fechaDia = new Date(ingreso);
  fechaDia.setDate(ingreso.getDate() + numDia - 1);
  const diaVida = Math.round((fechaDia - ingreso) / 86400000) + 1;
  
  const aplicaciones = obtenerAplicacionesMedicina(lote);
  
  return guia.manejo.filter(item => {
    const aplicada = aplicaciones.some(ap => 
      ap.producto === item.producto && Math.abs(ap.diaVida - diaVida) <= 2
    );
    return !aplicada && Math.abs(item.diaVida - diaVida) <= 0;
  });
}

function evaluarAlertasLote(g, mortalidadSerie){
  const alertas = [];
  const guia = guiasRaza[g.raza];
  const avesIniciales = g.tipo === 'reproductora' ? ((g.numInicialH||0) + (g.numInicialM||0)) : (g.numInicial||0);

  if (guia && avesIniciales && mortalidadSerie.length){
    const totalMuertas = mortalidadSerie.reduce((a,b)=>a+b,0);
    const mortRealPct = (totalMuertas / avesIniciales) * 100;
    const filaGuia = guia.semanas[semanaDeGalpon(g)];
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
      const semanaNum = semanaDeGalpon(g);
      const filaGuia = guia.semanas[semanaNum];
      const filaAnterior = guia.semanas[semanaNum - 1];
      if (filaGuia && filaGuia.consumoAcumG != null){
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
      const filaGuia = guia.semanas[semanaDeGalpon(g)];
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
      const filaGuia = guia.semanas[semanaDeGalpon(g)];
      if (ultimoDia.peso != null && filaGuia && filaGuia.pesoEsperadoG != null){
        const difPct = ((ultimoDia.peso - filaGuia.pesoEsperadoG) / filaGuia.pesoEsperadoG) * 100;
        if (Math.abs(difPct) > 8){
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
  
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
  document.querySelectorAll(`[data-tab="${id}"]`).forEach(n => n.classList.add('active'));
}

function volverAGalpones(){
  document.body.classList.remove('modo-galponero'); // <-- LÍNEA NUEVA
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
  document.querySelectorAll('[data-tab="lotes"]').forEach(n => n.classList.add('active'));
  mostrarTab('lotes', document.querySelector('[data-tab="lotes"]'));
}

function volverAResumenDashboard(){
  document.getElementById('panelResumenDashboard').style.display = 'block';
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
  if (btnNuevoGalpon) btnNuevoGalpon.style.display = esAdmin ? 'inline-flex' : 'none';
  if (btnNuevoLote) btnNuevoLote.style.display = esAdmin ? 'inline-flex' : 'none';

  // Ocultar el selector de "Simular Galponero" (ya que ahora el rol es real)
  if (labelSimular) labelSimular.style.display = 'none'; // Lo ocultamos para todos en producción

  // ESCUDO 2: Si es galponero y está en la pantalla de configuración, lo pateamos al Dashboard
  if (!esAdmin && document.getElementById('tab-config').classList.contains('active')) {
    mostrarTab('dashboard', document.querySelector('.nav-item[data-tab="dashboard"]'));
  }

  // ESCUDO 3: Paneles de la vista de registros (Finalizar lote, Costos)
  const panelFinalizarRepro = document.getElementById('panelFinalizarRepro');
  const panelFinalizarSimple = document.getElementById('panelFinalizarSimple');
  const panelCostos = document.getElementById('panelCostosSimple');
  
  if (panelFinalizarRepro) panelFinalizarRepro.style.display = esAdmin ? 'block' : 'none';
  if (panelFinalizarSimple) panelFinalizarSimple.style.display = esAdmin ? 'block' : 'none';
  if (panelCostos) panelCostos.style.display = esAdmin ? 'block' : 'none';

  // ESCUDO 4: Limpiar paneles abiertos si cambia de rol
  if (!esAdmin){
    const panelLotesCerrados = document.getElementById('panelLotesCerrados');
    const panelNuevoLote = document.getElementById('panelNuevoLote');
    const panelNuevoGalpon = document.getElementById('panelNuevoGalpon');
    const panelNuevaRaza = document.getElementById('panelNuevaRaza');
    if (panelLotesCerrados) panelLotesCerrados.style.display = 'none';
    if (panelNuevoLote) panelNuevoLote.style.display = 'none';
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
  // Si estaba dentro de un lote, vuelve a la lista de galpones; si no, se queda en la pestaña actual
  const enRegistros = document.getElementById('tab-registros').classList.contains('active');
  if (enRegistros) volverAGalpones();
}

function actualizarSelectorGranja(){
  const cont = document.getElementById('contenedorGranja');
  if (!cont) return;
    // BLINDAJE: Si no hay granja cargada aún, mostramos un mensaje de carga
  if (!granjaActual) {
    cont.innerHTML = `<h2>Cargando granja...</h2>`;
    return;
  }
  if (rolActual === 'galponero' || granjas.length <= 1){
    cont.innerHTML = `<h2>${esc(granjaActual.nombre)}</h2>`;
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
  grid.innerHTML = '';
  
  // Administrador y supervisor ven los galpones de la granja elegida;
  // el galponero ve todos los suyos (ya vienen filtrados por asignación)
  const visibles = (rolActual === 'galponero' || !granjaActual)
    ? galpones
    : galpones.filter(g => String(g.granjaId) === String(granjaActual.id));

  if (visibles.length === 0){
    grid.innerHTML = rolActual === 'galponero'
      ? '<div class="estado-vacio"><p>No tienes galpones asignados todavía. Contacta al administrador.</p></div>'
      : '<div class="estado-vacio"><p>Esta granja todavía no tiene galpones. Usa "+ Agregar galpón".</p></div>';
    return;
  }

  visibles.forEach(galpon => {
    const lote = loteVigente(galpon.id);
    const div = document.createElement('div');
    div.className = 'card-galpon';

    if (lote){
      const aves = lote.tipo === 'reproductora' ? `${lote.numInicialH.toLocaleString('es')} H + ${lote.numInicialM.toLocaleString('es')} M` : lote.numInicial.toLocaleString('es');
      
      // Las alertas las ven administrador y supervisor
      const alertas = esStaff() ? evaluarAlertasLote(lote, obtenerMortalidadSerie(lote)) : [];
      const badgeAlerta = alertas.length ? `<span class="badge-alerta" title="${esc(alertas.join(' | '))}">⚠ Revisar (${alertas.length})</span>` : '';

      div.innerHTML = `<h4>${esc(galpon.nombre)} ${badgeAlerta}</h4>
        <div class="sub"><span class="pill ${esc(lote.tipo)}">${esc(nombresTipo[lote.tipo] || lote.tipo)}</span> · Lote ${lote.numero}</div>
        <div class="sub">Raza: ${esc(lote.raza)}<br>Aves inicial: ${aves}<br>Semana ${semanaDeGalpon(lote)}</div>
        <button onclick="seleccionarLote(${lote.id})">Ir a registros →</button>`;
    } else {
      // Si no tiene lote, dependiendo del rol mostramos diferente info
      if (rolActual === 'admin') {
        div.innerHTML = `<h4>${esc(galpon.nombre)}</h4>
          <div class="sub">Sin lote activo</div>
          <button id="btnNuevoLote-${galpon.id}" class="btn-nuevo-lote" onclick="toggleFormNuevoLote(${galpon.id})">+ Iniciar nuevo lote</button>`;
      } else {
        div.innerHTML = `<h4>${esc(galpon.nombre)}</h4>
          <div class="sub">Este galpón no tiene un lote vigente.</div>`;
      }
    }
    grid.appendChild(div);
  });
}
function verHistorialGalpon(galponId){
  const galpon = galpones.find(g => g.id === galponId);
  const historial = lotesDeGalpon(galponId).slice().sort((a,b) => a.numero - b.numero);
  document.getElementById('tituloHistorialGalpon').textContent = `Historial de lotes — ${galpon.nombre}`;

  const metricas = historial.map(lote => ({ lote, m: calcularMetricasLote(lote) }));
  const compCont = document.getElementById('comparativaLotesGalpon');
  if (metricas.length < 2){
    compCont.innerHTML = '<div class="sub">Necesitas al menos 2 lotes para comparar.</div>';
    document.getElementById('contenedorChartHistorialGalpon').style.display = 'none';
  } else {
    compCont.innerHTML = `<table style="width:100%; border-collapse:collapse; font-size:13px;">
      <tr>
        <th style="text-align:left; padding:6px; color:var(--texto-secundario); font-size:11px;">Lote</th>
        <th style="text-align:left; padding:6px; color:var(--texto-secundario); font-size:11px;">Raza</th>
        <th style="text-align:left; padding:6px; color:var(--texto-secundario); font-size:11px;">Estado</th>
        <th style="text-align:right; padding:6px; color:var(--texto-secundario); font-size:11px;">Mortalidad</th>
      </tr>` +
      metricas.map(({lote, m}) => `<tr style="border-top:1px solid var(--borde);">
        <td style="padding:6px;">Lote ${lote.numero}</td>
        <td style="padding:6px;">${lote.raza}</td>
        <td style="padding:6px;">${lote.finalizado ? 'Cerrado' : 'Vigente'}</td>
        <td style="padding:6px; text-align:right;">${m.mortalidadPct != null ? m.mortalidadPct.toFixed(1)+'%' : '—'}</td>
      </tr>`).join('') + '</table>';
  }

  const cont = document.getElementById('listaCerrados');
  cont.className = '';
  cont.innerHTML = historial.slice().reverse().map(lote => {
    const aves = lote.tipo === 'reproductora' ? `${lote.numInicialH.toLocaleString('es')} H + ${lote.numInicialM.toLocaleString('es')} M` : lote.numInicial.toLocaleString('es');
    const estado = lote.finalizado ? `Cerrado en semana ${esFechaCalculable(lote.fechaIngreso) ? (lote.semanaFinal ?? 0) + 1 : (lote.semanaFinal || lote.semana)}` : 'Vigente';
    const clase = lote.finalizado ? 'cursor:pointer;' : 'color:var(--azul-principal); font-weight:500;';
    return `<div style="padding:10px 0; border-bottom:1px solid var(--borde); font-size:13px; ${clase}" ${lote.finalizado ? `onclick="verDetalleLoteCerrado(${lote.id})"` : ''}>
      <b>Lote ${lote.numero}</b> — <span class="pill ${lote.tipo}">${nombresTipo[lote.tipo]}</span> · Raza: ${lote.raza} · Aves inicial: ${aves} · ${estado}
    </div>`;
  }).join('');
  document.getElementById('panelLotesCerrados').style.display = 'block';
}

async function verDetalleLoteCerrado(id){
  if (!esStaff()) return;
  const g = lotes.find(x => x.id === id);
  if (!g) return;
  const galpon = galponDeLote(g);
  await cargarRegistrosDelLote(id);
  
  // Título dinámico
  document.getElementById('tituloDetalleCerrado').textContent = `${galpon ? galpon.nombre : ''} · Lote ${g.numero} · ${nombresTipo[g.tipo] || g.tipo} · Raza: ${g.raza}`;
  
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

  document.getElementById('contenidoDetalleCerrado').innerHTML = filas;
  document.getElementById('panelDetalleCerrado').style.display = 'block';
}

async function finalizarLote(){
  if (!loteActual || rolActual !== 'admin') return;
  if (!confirm('¿Finalizar este lote? Ya no se podrá capturar ni editar nada más.')) return;
  // Semana guardada en base 0 (la pantalla le suma 1 al mostrarla)
  const semanaFinal = calcularSemanaDesdeIngreso(loteActual.fechaIngreso);
  const { error } = await supabaseClient
    .from('lotes')
    .update({ finalizado: true, semana_final: semanaFinal })
    .eq('id', loteActual.id);
  if (error){
    console.error(error);
    mostrarToast('No se pudo finalizar el lote: ' + mensajeError(error), 'error');
    return;
  }
  loteActual.finalizado = true;
  loteActual.semanaFinal = semanaFinal;
  renderGridGalpones();
  volverAGalpones();
  mostrarToast('Lote finalizado. Pasó al historial de este galpón.', 'exito');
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
  const galpon = galponDeLote(g);

  if (g.finalizado){
    if (esStaff()) verDetalleLoteCerrado(id);
    return;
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

  const aves = esRepro ? `${g.numInicialH.toLocaleString('es')} H + ${g.numInicialM.toLocaleString('es')} M` : `${g.numInicial.toLocaleString('es')} aves`;
  document.getElementById('infoLote').innerHTML = `${esc(galpon.nombre)} · Lote ${g.numero} · ${esc(nombresTipo[g.tipo] || g.tipo)} · Raza: ${esc(g.raza)} · Ingreso: ${esc(g.fechaIngreso)} · Aves inicial: ${aves} · <b>Semana <span class="semana-num">${semanaActual}</span></b>`;

  // --- LÓGICA PARA MOSTRAR U OCULTAR LA VISTA TÁCTIL ---
  const vistaTactil = document.getElementById('vistaGalponeroTactil');
  const contenedorBotones = document.getElementById('botonesAccionTactil');
  const tablaSemanas = document.getElementById('semanasContainer');

  document.getElementById('loteNombreTituloSimple').textContent = `${galpon.nombre} — Lote ${g.numero} (${nombresTipo[g.tipo] || g.tipo})`;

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
  const razasDelTipo = Object.keys(guiasRaza).filter(nombre => guiasRaza[nombre].tipo === tipo);
  select.innerHTML = razasDelTipo.map(r => `<option value="${esc(r)}">${esc(r)}</option>`).join('')
    + `<option value="__otra__">Otra raza...</option>`;
  document.getElementById('nlRazaOtra').style.display = 'none';
}

function toggleFormNuevoLote(galponId){
  if (rolActual !== 'admin') return;
  const panel = document.getElementById('panelNuevoLote');
  const abrir = panel.style.display === 'none';
  panel.style.display = abrir ? 'block' : 'none';
  if (!abrir) return;

  actualizarSelectRazas();
  _galponParaNuevoLote = galponId || null;
  const campoSelect = document.getElementById('campoSelectGalpon');
  const campoNombre = document.getElementById('campoNombreGalpon');

  if (_galponParaNuevoLote){
    const galpon = galpones.find(g => g.id === _galponParaNuevoLote);
    const numeroSiguiente = lotesDeGalpon(galpon.id).length + 1;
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
}

function actualizarCamposNuevoLote(){
  const tipo = document.getElementById('nlTipo').value;
  const esRepro = tipo === 'reproductora';
  document.getElementById('nlAvesSimple').style.display = esRepro ? 'none' : 'flex';
  document.getElementById('nlAvesDoble').style.display = esRepro ? 'flex' : 'none';
  actualizarSelectRazas();
}

async function crearLote(){
  const tipo = document.getElementById('nlTipo').value;
  const esRepro = tipo === 'reproductora';
  const fechaIngreso = document.getElementById('nlFecha').value || hoyISO();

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
    numH = parseInt(document.getElementById('nlNumAves').value) || 0;
  }
  if (numH + numM <= 0) { mostrarToast('Ingresa el número de aves.', 'advertencia'); return; }
  if (fechaIngreso > hoyISO()) { mostrarToast('La fecha de ingreso no puede ser futura.', 'advertencia'); return; }

  const precioAve = parseFloat(document.getElementById(esRepro ? 'nlPrecioAveRepro' : 'nlPrecioAve').value);

  // Número de lote: el siguiente al mayor que tenga ese galpón
  const numeroLote = lotes.filter(l => l.galponId === galponId).reduce((max, l) => Math.max(max, l.numero || 0), 0) + 1;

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
        precio_ave: isNaN(precioAve) ? null : precioAve,
        finalizado: false
      }])
      .select();

    if (error) throw error;

    mostrarToast(`Lote ${numeroLote} creado y guardado en la nube.`, 'exito');
    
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
function renderizarSemanas() {
  const g = loteActual;
  if (!esFechaCalculable(g.fechaIngreso)) return;
  renderCalendarioManejo(g);

  const container = document.getElementById('semanasContainer');
  if (!container) return;
  container.innerHTML = '';

  const ingreso = new Date(g.fechaIngreso + 'T00:00:00');
  const hoy = new Date(); hoy.setHours(0,0,0,0);
  const diasTotales = Math.max(0, Math.floor((hoy - ingreso) / 86400000) + 1);
  const semanasTotales = Math.max(1, Math.ceil(diasTotales / 7));
  const semanasMostrar = Math.max(semanasTotales, 2);

  let totalMortGlobal = 0;
  let totalSalidaGlobal = 0;
  let totalIngGlobal = 0;
  let totalConsGlobal = 0;
  let saldoAvesGlobal = g.numInicial;
  let saldoAlimGlobal = 0;

  for (let s = 0; s < semanasMostrar; s++) {
    const semanaNum = s + 1;
    const entradas = registrosSimple[g.id] || {};
    
    let saldoAvesSemana = saldoAvesGlobal;
    let saldoAlimSemana = saldoAlimGlobal;
    let totalMortSemana = 0;
    let totalSalidaSemana = 0;
    let totalIngSemana = 0;
    let totalConsSemana = 0;
    let ultimoPeso = null;
    let hayPendiente = false;
    
    const diasSemanaArr = [];
    
    for (let d = 0; d < 7; d++) {
      const numDia = s * 7 + d + 1;
      const fecha = new Date(ingreso);
      fecha.setDate(ingreso.getDate() + numDia - 1);
      const key = fecha.getFullYear() + '-' + String(fecha.getMonth()+1).padStart(2,'0') + '-' + String(fecha.getDate()).padStart(2,'0');
      const fechaTxt = formatearFechaCorta(fecha);
      
      let estado = 'futuro';
      let data = null;
      
      if (entradas[key]) {
        estado = 'guardado';
        data = entradas[key];
        totalMortSemana += data.mort || 0;
        totalSalidaSemana += data.salida || 0;
        totalIngSemana += data.ing || 0;
        totalConsSemana += data.cons || 0;
        saldoAvesSemana -= data.mort + (data.salida||0);
        saldoAlimSemana += data.ing - data.cons;
        if (data.peso != null) ultimoPeso = data.peso;
      } else if (fecha > hoy) {
        estado = 'futuro';
      } else {
        estado = 'atrasado';
        if (fecha.getTime() === hoy.getTime()) estado = 'hoy';
        hayPendiente = true;
      }
      
      diasSemanaArr.push({
        numDia,
        fecha,
        fechaTxt,
        key,
        estado,
        data,
        saldoAcumulado: saldoAvesSemana,
        saldoAlimAcumulado: saldoAlimSemana
      });
    }
    
    totalMortGlobal += totalMortSemana;
    totalSalidaGlobal += totalSalidaSemana;
    totalIngGlobal += totalIngSemana;
    totalConsGlobal += totalConsSemana;
    saldoAvesGlobal = saldoAvesSemana;
    saldoAlimGlobal = saldoAlimSemana;
    
    let badgeClase = 'completa';
    let badgeTexto = 'Completa';
    if (hayPendiente) {
      badgeClase = 'pendiente';
      badgeTexto = 'Pendiente';
    }
    if (diasSemanaArr.every(d => d.estado === 'futuro')) {
      badgeClase = 'futura';
      badgeTexto = 'Próxima';
    }
    
    const semanaItem = document.createElement('div');
    semanaItem.className = 'semana-item';
    if (_semanaExpandida === semanaNum) semanaItem.classList.add('expandida');
    
    const pesoDisplay = ultimoPeso !== null ? ultimoPeso : '—';
    const vistaActual = _vistaSemanaActual[semanaNum] || 'tabla';
    
    semanaItem.innerHTML = `
      <div class="semana-header" onclick="toggleSemana(${semanaNum})">
        <span class="semana-titulo">Semana ${semanaNum}</span>
        <div class="semana-resumen">
          <div class="col">
            <span class="label">Mortalidad</span>
            <span class="valor">${totalMortSemana}</span>
          </div>
          <div class="col">
            <span class="label">Salida/Venta</span>
            <span class="valor">${totalSalidaSemana}</span>
          </div>
          <div class="col">
            <span class="label">Saldo aves</span>
            <span class="valor destacado">${saldoAvesSemana}</span>
          </div>
          <div class="col">
            <span class="label">Ing. Alim</span>
            <span class="valor">${totalIngSemana}</span>
          </div>
          <div class="col">
            <span class="label">Cons. Alim</span>
            <span class="valor">${totalConsSemana}</span>
          </div>
          <div class="col">
            <span class="label">Peso</span>
            <span class="valor">${pesoDisplay}</span>
          </div>
        </div>
        <span class="semana-badge ${badgeClase}">${badgeTexto}</span>
        <span class="flecha">▼</span>
      </div>
      <div class="semana-contenido">
        <div class="sub">
          <span>${diasSemanaArr.length} días · ${diasSemanaArr.filter(d=>d.estado==='guardado').length} registrados</span>
          <button class="toggle-vista-semana" onclick="cambiarVistaSemana(${semanaNum}, event)">${vistaActual === 'tabla' ? '📇 Ver tarjetas' : '📊 Ver tabla'}</button>
        </div>
        <div class="tabla-scroll">
          <div id="semana-${semanaNum}-contenido"></div>
        </div>
      </div>
    `;
    
    container.appendChild(semanaItem);
    
    const contenidoDiv = semanaItem.querySelector(`#semana-${semanaNum}-contenido`);
    if (vistaActual === 'tabla') {
      renderSemanaTabla(contenidoDiv, diasSemanaArr, g);
    } else {
      renderSemanaTarjetas(contenidoDiv, diasSemanaArr, g);
    }
  }
  
  const footerDiv = document.createElement('div');
  footerDiv.className = 'totales-footer';
  footerDiv.innerHTML = `
    <div class="col"><span class="label">TOTAL</span><span class="valor" style="font-size:13px;">—</span></div>
    <div class="col"><span class="label">Mortalidad</span><span class="valor">${totalMortGlobal}</span></div>
    <div class="col"><span class="label">Salida/Venta</span><span class="valor">${totalSalidaGlobal}</span></div>
    <div class="col"><span class="label">Saldo aves</span><span class="valor">${saldoAvesGlobal}</span></div>
    <div class="col"><span class="label">Ing. Alim</span><span class="valor">${totalIngGlobal}</span></div>
    <div class="col"><span class="label">Cons. Alim</span><span class="valor">${totalConsGlobal}</span></div>
    <div class="col"><span class="label">Peso</span><span class="valor">—</span></div>
  `;
  container.appendChild(footerDiv);
}

function renderSemanaTabla(container, dias, g) {
  const esPonedora = g.tipo === 'ponedora' || g.tipo === 'reproductora';
  let html = `
    <table class="tabla-semana">
      <tr>
        <th>Día</th>
        <th>Fecha</th>
        <th>Mortalidad</th>
        <th>Salida</th>
        <th>Saldo aves</th>
        <th>Ing. alim</th>
        <th>Cons. alim</th>
        <th>Agua (L)</th>
        <th>Saldo alim</th>
        <th>Peso (g)</th>
        ${esPonedora ? '<th>Postura</th><th>%</th>' : ''}
        <th>Medicina</th>
      </tr>
  `;
  
  let totMort=0, totSalida=0, totIng=0, totCons=0, totAgua=0;
  
  dias.forEach(d => {
    if (d.estado === 'guardado' && d.data) {
      let medHtml = '—';
      if (d.data.medicinas && d.data.medicinas.length) {
        medHtml = d.data.medicinas.map(m => 
          `<span class="med-tag">${esc(m.nombre)} <span class="med-cant">${m.cantidad||0}</span></span>`
        ).join(' ');
      }
      const pct = esPonedora && d.saldoAcumulado > 0 ? ((d.data.postura/d.saldoAcumulado)*100).toFixed(1)+'%' : '—';
      
      // 🔥 Formateamos el detalle de los consumos
      let consHtml = '—';
      let totalConsumoDia = 0; // Variable para acumular el total del día
      
      if (d.data.consumos && d.data.consumos.length > 0) {
        // Si hay consumos en el array, mostramos el detalle
        consHtml = d.data.consumos.map(c => 
          `<div style="font-size:11px;">${c.cantidad}kg ${esc(c.nombre)}</div>`
        ).join('');
        
        // Sumamos las cantidades para el total de la fila
        totalConsumoDia = d.data.consumos.reduce((sum, c) => sum + (parseFloat(c.cantidad) || 0), 0);
      } else if (d.data.cons) {
        // Si es un dato viejo (solo total), mostramos el número
        consHtml = d.data.cons + ' kg';
        totalConsumoDia = d.data.cons;
      }

      // Administrador y supervisor pueden abrir un día guardado para corregirlo (queda en la bitácora)
      const editable = esStaff() ? ` style="cursor:pointer;" title="Clic para editar" onclick="abrirModalEdicion(${d.numDia}, '${d.key}')"` : '';
      html += `<tr class="fila-bloqueada"${editable}>
        <td><span class="dia-label">☑ Día ${d.numDia}</span></td>
        <td>${d.fechaTxt}</td>
        <td>${d.data.mort}</td>
        <td>${d.data.salida||0}</td>
        <td>${d.saldoAcumulado.toLocaleString('es')}</td>
        <td>${d.data.ing||0}</td>
        <td>${consHtml}</td>
        <td>${d.data.agua != null ? d.data.agua : '—'}</td>
        <td>${d.saldoAlimAcumulado !== undefined ? d.saldoAlimAcumulado + ' kg' : '0 kg'}</td>
        <td>${d.data.peso ? d.data.peso+' g' : '—'}${d.data.uniformidad != null ? `<div style="font-size:10px;">U ${d.data.uniformidad}%</div>` : ''}</td>
        ${esPonedora ? `<td>${d.data.postura||0}</td><td>${pct}</td>` : ''}
        <td>${medHtml}</td>
      </tr>`;
      
      totMort += d.data.mort || 0;
      totSalida += d.data.salida || 0;
      totIng += d.data.ing || 0;
      totCons += totalConsumoDia;
      totAgua += d.data.agua || 0;
      
    } else if (d.estado === 'hoy' || d.estado === 'atrasado') {
      html += `<tr class="fila-hoy" onclick="abrirModalEdicion(${d.numDia}, '${d.key}')">
        <td>${d.estado === 'hoy' ? '🔽' : '⚠️'} Día ${d.numDia}</td>
        <td>${d.fechaTxt}</td>
        <td colspan="${9 + (esPonedora ? 2 : 0)}">📝 Haz clic para registrar</td>
      </tr>`;
    } else {
      html += `<tr class="fila-futuro">
        <td>📅 Día ${d.numDia}</td>
        <td>${d.fechaTxt}</td>
        <td colspan="${9 + (esPonedora ? 2 : 0)}">—</td>
      </tr>`;
    }
  });
  
  html += `
      <tr class="fila-total">
        <td>TOTAL</td>
        <td></td>
        <td>${totMort}</td>
        <td>${totSalida}</td>
        <td></td>
        <td>${totIng}</td>
        <td>${totCons}</td>
        <td>${totAgua ? Math.round(totAgua * 10) / 10 : ''}</td>
        <td></td>
        <td></td>
        ${esPonedora ? '<td></td><td></td>' : ''}
        <td></td>
      </tr>
    </table>
  `;
  
  container.innerHTML = html;
}

function renderSemanaTarjetas(container, dias, g) {
  const esPonedora = g.tipo === 'ponedora' || g.tipo === 'reproductora';
  let html = '<div class="registros-grid">';
  
  dias.forEach(d => {
    if (d.estado === 'guardado' && d.data) {
      let medHtml = '—';
      if (d.data.medicinas && d.data.medicinas.length) {
        medHtml = d.data.medicinas.map(m => 
          `<span class="med-tag">${esc(m.nombre)} <span class="cant">${m.cantidad||0}</span></span>`
        ).join(' ');
      }
      const pct = esPonedora && d.saldoAcumulado > 0 ? ((d.data.postura/d.saldoAcumulado)*100).toFixed(1)+'%' : '—';
      
      const editable = esStaff() ? ` style="cursor:pointer;" title="Clic para editar" onclick="abrirModalEdicion(${d.numDia}, '${d.key}')"` : '';
      html += `
        <div class="registro-card"${editable}>
          <div class="card-header">
            <span class="dia">📌 Día ${d.numDia}</span>
            <span class="fecha">${d.fechaTxt}</span>
          </div>
          <div class="card-body">
            <div class="item"><span class="label">Mortalidad</span><span class="value">${d.data.mort}</span></div>
            <div class="item"><span class="label">Salida</span><span class="value">${d.data.salida||0}</span></div>
            <div class="item"><span class="label">Saldo aves</span><span class="value destacado">${d.saldoAcumulado.toLocaleString('es')}</span></div>
            <div class="item"><span class="label">Saldo alim</span><span class="value">${d.saldoAlimAcumulado !== undefined ? d.saldoAlimAcumulado + ' kg' : '0 kg'}</span></div>
            <div class="item"><span class="label">Ing. alim</span><span class="value">${d.data.ing||0} kg</span></div>
            <div class="item"><span class="label">Cons. alim</span><span class="value">${d.data.cons||0} kg</span></div>
            <div class="item"><span class="label">Agua</span><span class="value">${d.data.agua != null ? d.data.agua + ' L' : '—'}</span></div>
            <div class="item"><span class="label">Peso</span><span class="value">${d.data.peso ? d.data.peso+' g' : '—'}${d.data.uniformidad != null ? ' · U ' + d.data.uniformidad + '%' : ''}</span></div>
            ${esPonedora ? `
              <div class="item"><span class="label">Postura</span><span class="value">${d.data.postura||0}</span></div>
              <div class="item"><span class="label">% Producción</span><span class="value">${pct}</span></div>
            ` : ''}
          </div>
          ${d.data.medicinas && d.data.medicinas.length ? `<div class="medicinas">${medHtml}</div>` : ''}
          <div class="card-footer"><span>🔒 Guardado</span></div>
        </div>
      `;
    } else if (d.estado === 'hoy') {
      html += `
        <div class="registro-card hoy" onclick="abrirModalEdicion(${d.numDia}, '${d.key}')">
          <div class="card-header">
            <span class="dia">🔽 Día ${d.numDia}</span>
            <span class="badge-hoy">HOY</span>
          </div>
          <div class="card-body">
            <div class="item-full" style="color:var(--azul-principal); font-weight:500; border-bottom:none; padding:4px 0;">
              <span>📝 Haz clic para registrar</span>
            </div>
          </div>
          <div class="card-footer">
            <span>Saldo: ${d.saldoAcumulado.toLocaleString('es')} aves</span>
          </div>
        </div>
      `;
    } else if (d.estado === 'atrasado') {
      html += `
        <div class="registro-card atrasado" onclick="abrirModalEdicion(${d.numDia}, '${d.key}')">
          <div class="card-header">
            <span class="dia">⚠️ Día ${d.numDia}</span>
            <span class="badge-atrasado">ATRASADO</span>
          </div>
          <div class="card-body">
            <div class="item-full" style="color:var(--amarillo); font-weight:500; border-bottom:none; padding:4px 0;">
              <span>📝 Haz clic para registrar</span>
            </div>
          </div>
          <div class="card-footer">
            <span>Saldo: ${d.saldoAcumulado.toLocaleString('es')} aves</span>
          </div>
        </div>
      `;
    } else {
      html += `
        <div class="registro-card futuro">
          <div class="card-header">
            <span class="dia">📅 Día ${d.numDia}</span>
            <span class="fecha">${d.fechaTxt}</span>
          </div>
          <div class="card-body">
            <div class="item-full" style="color:var(--texto-secundario); font-style:italic; border-bottom:none; padding:4px 0;">
              <span>⏳ Próximamente</span>
            </div>
          </div>
        </div>
      `;
    }
  });
  
  html += '</div>';
  container.innerHTML = html;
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

function abrirModalEdicion(numDia, key) {
  const g = loteActual;
  if (!g || !esStaff()) return;   // el galponero usa su propia vista táctil
  _diaEditando = numDia;
  _keyEditando = key;
  _medicinasEditando = [];
  _valoresEditando = {};
  
  const medicinasPendientes = obtenerMedicinasPendientesParaDia(g, numDia);
  _medicinasEditando = medicinasPendientes.map(item => ({
    nombre: item.producto,
    cantidad: 0,
    sugerida: true
  }));

  // Si el día ya tiene medicinas guardadas, se cargan para no perderlas al editar
  const existentes = (registrosSimple[g.id] || {})[key];
  if (existentes && existentes.medicinas && existentes.medicinas.length){
    _medicinasEditando = _medicinasEditando.filter(s => !existentes.medicinas.some(m => m.nombre === s.nombre));
    existentes.medicinas.forEach(m => {
      if (!catalogoMedicinas.includes(m.nombre)) catalogoMedicinas.push(m.nombre);
      _medicinasEditando.push({ nombre: m.nombre, cantidad: m.cantidad, sugerida: false });
    });
  }
  
  const modal = document.getElementById('modalEdicion');
  const titulo = document.getElementById('modalTitulo');
  
  titulo.textContent = existentes ? `✏️ Editando Día ${numDia} (ya guardado)` : `✏️ Registrando Día ${numDia}`;
  
  const esPonedora = g.tipo === 'ponedora';
  const guia = guiasRaza[g.raza];
  const semanaNum = semanaDeGalpon(g);
  const pesoEsperado = guia && guia.semanas[semanaNum] ? guia.semanas[semanaNum].pesoEsperadoG : null;
  const badgePeso = pesoEsperado ? `<span class="badge-peso-referencia">Guía: ${pesoEsperado}g</span>` : '';
  
  const entradas = registrosSimple[g.id] || {};
  const datosExistentes = entradas[key] || null;
  
  renderModalBody(g, esPonedora, badgePeso, datosExistentes);
  
  modal.classList.add('active');
}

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
  document.getElementById('modalEdicion').classList.remove('active');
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
    const guia = guiasRaza[g.raza];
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
    const guia = guiasRaza[g.raza];
    const semanaNum = semanaDeGalpon(g);
    const pesoEsperado = guia && guia.semanas[semanaNum] ? guia.semanas[semanaNum].pesoEsperadoG : null;
    const badgePeso = pesoEsperado ? `<span class="badge-peso-referencia">Guía: ${pesoEsperado}g</span>` : '';
    const entradas = registrosSimple[g.id] || {};
    const datosExistentes = entradas[_keyEditando] || null;
    renderModalBody(g, esPonedora, badgePeso, datosExistentes);
  }
}

async function guardarEdicionModal() {
  const g = loteActual;
  const key = _keyEditando;
  if (!g || !key || !esStaff()) return;
  const entradas = registrosSimple[g.id] || (registrosSimple[g.id] = {});
  const previo = entradas[key] || null;
  
  const mort = parseInt(document.getElementById('editMort')?.value) || 0;
  const salida = parseInt(document.getElementById('editSalida')?.value) || 0;
  const ing = parseFloat(document.getElementById('editIng')?.value) || 0;
  const cons = parseFloat(document.getElementById('editCons')?.value) || 0;
  const posturaInput = document.getElementById('editPostura');
  const peso = parseFloat(document.getElementById('editPeso')?.value) || null;
  
  if (mort < 0 || salida < 0 || ing < 0 || cons < 0){
    mostrarToast('Los valores no pueden ser negativos.', 'advertencia');
    return;
  }

  const medicinas = [];
  const container = document.getElementById('modalBody');
  
  const sugerenciaInputs = container.querySelectorAll('.sugerencia-medicina .med-cantidad');
  sugerenciaInputs.forEach((inp) => {
    const parent = inp.closest('.sugerencia-medicina');
    const nombre = parent ? parent.querySelector('span:nth-child(2)')?.textContent : null;
    const cantidad = parseFloat(inp.value) || 0;
    if (nombre && cantidad > 0) {
      medicinas.push({ nombre, cantidad });
    }
  });
  
  const selects = container.querySelectorAll('.med-select');
  const cantidades = container.querySelectorAll('.fila-medicina .med-cantidad');
  
  for (let i = 0; i < selects.length; i++) {
    let nombre = selects[i].value;
    if (nombre === '__otra__') {
      nombre = prompt('Ingresa el nombre del nuevo producto:');
      if (nombre) nombre = agregarProductoAlCatalogo(nombre);
      else continue;
    }
    const cantidad = parseFloat(cantidades[i]?.value) || 0;
    if (nombre && cantidad > 0) {
      if (!medicinas.some(m => m.nombre === nombre)) {
        medicinas.push({ nombre, cantidad });
      }
    }
  }
  
  const tempMin = parseFloat(document.getElementById('climaMinModal')?.value) || null;
  const tempMax = parseFloat(document.getElementById('climaMaxModal')?.value) || null;
  const humedad = parseFloat(document.getElementById('climaHumedadModal')?.value) || null;

  // Mortalidad: en reproductoras el modal maneja el total, así que se conservan los machos ya registrados
  let mortH = mort, mortM = 0;
  if (g.tipo === 'reproductora' && previo){
    mortM = Math.min(previo.mortM || 0, mort);
    mortH = mort - mortM;
  }

  const registro = {
    lote_id: g.id,
    fecha: key,
    mortalidad_h: mortH,
    mortalidad_m: mortM,
    salida_venta: salida,
    ingreso_alimento_kg: ing,
    peso_promedio_g: peso,
    temp_min_c: tempMin,
    temp_max_c: tempMax,
    humedad_pct: humedad,
    agua_litros: parseFloat(document.getElementById('editAgua')?.value) || null
  };
  // Postura: en ponedora es huevo comercial (las reproductoras conservan su desglose)
  if (g.tipo === 'ponedora' && posturaInput) registro.huevo_comercial = parseInt(posturaInput.value) || 0;

  // Consumo de alimento: el detalle por producto se respeta
  let consumos = null;   // null = no tocar el detalle existente
  const detalle = previo && previo.consumos ? previo.consumos : [];
  const totalDetalle = detalle.reduce((s, c) => s + c.cantidad, 0);
  if (detalle.length === 0){
    registro.consumo_alimento_a = cons;   // sin detalle: se guarda como total
    registro.consumo_alimento_b = 0;
  } else if (Math.abs(totalDetalle - cons) > 0.0001){
    if (detalle.length === 1 && detalle[0].producto_id != null){
      consumos = [{ producto_id: detalle[0].producto_id, cantidad: cons }];
    } else {
      mostrarToast('Este día tiene varios alimentos registrados; el consumo total no se cambió. El resto sí se guardará.', 'advertencia', 6000);
    }
  }

  try {
    await guardarDiaEnNube(registro, consumos, medicinas);
    await cargarRegistrosDelLote(g.id);
    cerrarModal();
    renderizarSemanas();
    mostrarToast(previo ? 'Cambios guardados (quedaron en la bitácora).' : `Registro guardado (${medicinas.length} medicinas aplicadas).`, 'exito');
  } catch (err) {
    console.error(err);
    mostrarToast('No se pudo guardar: ' + mensajeError(err), 'error', 6000);
  }
}

// ============================================================
//  CONFIGURACIÓN — TIPOS DE CRIANZA
// ============================================================
function renderListaTiposCrianza(){
  const cont = document.getElementById('listaTiposCrianza');
  if (!cont) return;
  cont.innerHTML = tiposCrianza.map(t =>
    `<span class="pill ${nombresTipo[t] && ['engorde','ponedora','reproductora'].includes(t) ? t : 'engorde'}" style="margin:3px 6px 3px 0; display:inline-block;">${esc(nombresTipo[t] || t)}</span>`
  ).join('');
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
  const { error } = await supabaseClient.from('tipos_crianza').insert([{ id, nombre }]);
  if (error){
    console.error(error);
    mostrarToast('No se pudo guardar el tipo: ' + mensajeError(error), 'error');
    return;
  }
  tiposCrianza.push(id);
  nombresTipo[id] = nombre;
  input.value = '';
  renderListaTiposCrianza();
  mostrarToast(`Tipo "${nombre}" agregado.`, 'exito');
}

// ============================================================
//  CONFIGURACIÓN — RAZAS (CON EDITAR/CREAR)
// ============================================================
function renderListaRazas(){
  const cont = document.getElementById('listaRazas');
  if (!cont) return;
  const nombres = Object.keys(guiasRaza);
  
  let html = '';
  if (nombres.length === 0){
    html = '<div class="sub">Todavía no hay razas configuradas.</div>';
  } else {
    html = nombres.map(nombre => {
      const r = guiasRaza[nombre];
      const numSemanas = Object.keys(r.semanas).length;
      const numManejo = (r.manejo || []).length;
      const nombreEscapado = nombre.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
      return `<div class="card-galpon" style="margin-bottom:10px;">
        <h4>${esc(nombre)}</h4>
        <div class="sub"><span class="pill ${esc(r.tipo)}">${esc(nombresTipo[r.tipo] || r.tipo)}</span></div>
        <div class="sub">${numSemanas} semana(s) de guía · ${numManejo} aplicación(es) de manejo</div>
        <button class="btn-secundario" onclick="toggleFormNuevaRaza('${nombreEscapado}')">✏️ Editar</button>
      </div>`;
    }).join('');
  }
  
  html += `<button onclick="toggleFormNuevaRaza()" style="margin-top:12px;">+ Agregar raza</button>`;
  cont.innerHTML = html;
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
    titulo.textContent = nombreExistente ? `Editar raza: ${nombreExistente}` : 'Agregar nueva raza';
  }
  
  if (nombreExistente){
    const r = guiasRaza[nombreExistente];
    document.getElementById('razaNombre').value = nombreExistente;
    document.getElementById('razaTipo').value = r.tipo;
    
    Object.keys(r.semanas).sort((a,b) => a-b).forEach(semana => {
      agregarFilaGuia();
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
    
    if (!Object.keys(r.semanas).length) agregarFilaGuia();
    if (!(r.manejo || []).length) agregarFilaManejo();
  } else {
    document.getElementById('razaNombre').value = '';
    agregarFilaGuia();
    agregarFilaManejo();
  }
  
  panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function agregarFilaGuia(){
  const tabla = document.getElementById('tablaGuiaNuevaRaza');
  if (!tabla) return;
  const tr = document.createElement('tr');
  tr.innerHTML = `<td><input type="number" style="width:60px;" placeholder="1"></td>
    <td><input type="number" style="width:80px;" placeholder="g"></td>
    <td><input type="number" style="width:70px;" placeholder="°C"></td>
    <td><input type="number" style="width:80px;" placeholder="%"></td>
    <td><input type="number" style="width:90px;" placeholder="g/ave"></td>
    <td><input type="number" style="width:70px;" placeholder="%"></td>
    <td><button type="button" onclick="this.closest('tr').remove()" style="background:var(--rojo); padding:4px 8px;">✕</button></td>`;
  tabla.appendChild(tr);
}

function agregarFilaManejo(){
  const tabla = document.getElementById('tablaManejoNuevaRaza');
  if (!tabla) return;
  const tr = document.createElement('tr');
  tr.innerHTML = `<td><input type="number" style="width:70px;" placeholder="Día 1"></td>
    <td>
      <select class="manejo-producto">
        ${opcionesCatalogoMedicinas()}
      </select>
    </td>
    <td><input type="text" class="manejo-dosis" placeholder="Ej: 1 ml/L" style="width:120px;"></td>
    <td><button type="button" onclick="this.closest('tr').remove()" style="background:var(--rojo); padding:4px 8px;">✕</button></td>`;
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
    const fila = {};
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
  const consulta = existente
    ? supabaseClient.from('razas').update(filaRaza).eq('id', existente.id).select().single()
    : supabaseClient.from('razas').insert([filaRaza]).select().single();
  const { data, error } = await consulta;
  if (error){
    console.error(error);
    mostrarToast('No se pudo guardar la raza: ' + mensajeError(error), 'error');
    return;
  }
  if (existente) Object.assign(existente, data); else razasDB.push(data);
  // Si se renombró, los lotes que la usan muestran el nombre nuevo
  if (existente && nombreOriginal !== nombre) lotes.forEach(l => { if (l.raza === nombreOriginal) l.raza = nombre; });

  if (_razaEnEdicion && _razaEnEdicion !== nombre) delete guiasRaza[_razaEnEdicion];
  guiasRaza[nombre] = { tipo, semanas: semanasData, manejo: manejoData };
  
  document.getElementById('panelNuevaRaza').style.display = 'none';
  _razaEnEdicion = null;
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
    usuarios = (dbUsuarios || []).map(u => ({
      id: u.id, nombre: u.nombre, email: u.email, rol: u.rol,
      galpones: (asignaciones || []).filter(a => a.usuario_id === u.id).map(a => a.galpon_id)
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
  cont.innerHTML = usuarios.map(u => {
    const susGalpones = (u.galpones || []).map(id => galpones.find(g => g.id === id)).filter(Boolean);
    const granjasIds = [...new Set(susGalpones.map(g => g.granjaId))];
    const granja = u.rol === 'galponero'
      ? (granjasIds.map(id => granjas.find(g => g.id === id)?.nombre).filter(Boolean).join(', ') || '—')
      : 'Todas';
    const galponTxt = susGalpones.map(g => g.nombre).join(', ') || '—';
    return `<div class="card-galpon" style="margin-bottom:10px;">
      <h4>${esc(u.nombre)}</h4>
      <div class="sub"><span class="pill ${u.rol === 'admin' ? 'engorde' : u.rol === 'supervisor' ? 'ponedora' : 'reproductora'}">${u.rol === 'admin' ? 'Administrador' : u.rol === 'supervisor' ? 'Supervisor' : 'Galponero'}</span></div>
      <div class="sub">${esc(u.email || '')}<br>Granja: ${esc(granja)}${u.rol === 'galponero' ? ' · Galpón: ' + esc(galponTxt) : ''}</div>
    </div>`;
  }).join('');
}

function toggleFormNuevoUsuario(){
  if (rolActual !== 'admin') return;
  const panel = document.getElementById('panelNuevoUsuario');
  const abrir = panel.style.display === 'none';
  panel.style.display = abrir ? 'block' : 'none';
  if (abrir){
    document.getElementById('uNombre').value = '';
    document.getElementById('uEmail').value = '';
    document.getElementById('uGranja').innerHTML = granjas.map(g => `<option value="${g.id}" ${granjaActual && g.id === granjaActual.id ? 'selected' : ''}>${esc(g.nombre)}</option>`).join('');
    actualizarCamposUsuario();
  }
}

function actualizarCamposUsuario(){
  const esGalponero = document.getElementById('uRol').value === 'galponero';
  document.getElementById('campoGalponUsuario').style.display = esGalponero ? 'block' : 'none';
  actualizarGalponesUsuario();
}

function actualizarGalponesUsuario(){
  const granjaId = document.getElementById('uGranja').value;
  const select = document.getElementById('uGalpon');
  const opciones = galpones.filter(g => String(g.granjaId) === String(granjaId));
  select.innerHTML = opciones.map(g => `<option value="${g.id}">${esc(g.nombre)}</option>`).join('');
}

async function guardarUsuario(){
  if (rolActual !== 'admin') return;
  const nombre = document.getElementById('uNombre').value.trim();
  const email = document.getElementById('uEmail').value.trim().toLowerCase();
  if (!nombre){ mostrarToast('Ponle un nombre al usuario.', 'advertencia'); return; }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){ mostrarToast('Escribe un correo válido.', 'advertencia'); return; }
  if (usuarios.some(u => (u.email || '').toLowerCase() === email)){ mostrarToast('Ya existe un usuario con ese correo.', 'advertencia'); return; }
  const rol = document.getElementById('uRol').value;
  const galponId = rol === 'galponero' ? (parseInt(document.getElementById('uGalpon').value) || null) : null;
  if (rol === 'galponero' && !galponId){ mostrarToast('Elige el galpón asignado.', 'advertencia'); return; }

  const { data, error } = await supabaseClient
    .from('usuarios')
    .insert([{ nombre, email, rol }])
    .select()
    .single();
  if (error){
    console.error(error);
    mostrarToast('No se pudo crear el usuario: ' + mensajeError(error), 'error');
    return;
  }
  if (galponId){
    const { error: errA } = await supabaseClient.from('usuario_galpones').insert([{ usuario_id: data.id, galpon_id: galponId }]);
    if (errA){
      console.error(errA);
      mostrarToast('El usuario se creó, pero no se pudo asignar el galpón: ' + mensajeError(errA), 'error', 6000);
    }
  }
  document.getElementById('panelNuevoUsuario').style.display = 'none';
  await cargarUsuarios();
  mostrarToast(`Perfil de "${nombre}" creado. Recuerda crear su cuenta de acceso en Supabase (Authentication → Users) con el correo ${email}.`, 'exito', 8000);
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
  const acciones = { INSERT: 'Creó', UPDATE: 'Editó', DELETE: 'Eliminó' };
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
    cont.innerHTML = '<div class="sub">Necesitas al menos 2 lotes activos del mismo tipo para comparar.</div>';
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
  cont.innerHTML = html || '<div class="sub">Necesitas al menos 2 lotes activos del mismo tipo para comparar.</div>';
}

function renderDashboardResumen(){
  // Validación para evitar errores si no hay granja cargada
  if (!granjaActual) {
    const nombreEl = document.getElementById('nombreGranjaDashboard');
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
      <div class="sub"><span class="pill ${esc(g.tipo)}">${esc(nombresTipo[g.tipo] || g.tipo)}</span> · Lote ${g.numero}</div>
      <div class="sub" style="margin-bottom:8px;">${kpiTexto} · Semana ${semanaDeGalpon(g)}</div>
      ${sparklineSVG(mortalidadSerie, '#E53935')}
      <div class="sub" style="margin-top:4px;">Tendencia de mortalidad diaria</div>`;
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

function panelGrafica(id, titulo, sub, colorReal, labelReal, colorGuia, labelGuia){
  return `<div class="panel" id="panel-${id}">
    <h3>${titulo}</h3>
    <div class="sub">${sub}</div>
    <div class="legend">
      <span><span class="dot" style="background:${colorReal}"></span>${labelReal}</span>
      ${colorGuia ? `<span><span class="dot" style="background:${colorGuia}"></span>${labelGuia}</span>` : ''}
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
          dias.push(entradas[key] || null);
        }
      }
      saldoInicial = g.numInicial;
    } else {
      dias = [];
      saldoInicial = g.numInicial || 0;
    }
    let saldo = saldoInicial;
    const mortSerie = [], gramosAveSerie = [], posturaSerie = [], pesoSerie = [], tempMaxSerie = [], humedadSerie = [], aguaSerie = [], uniformidadSerie = [];
    let ultimaRelacion = null;
    dias.forEach(d => {
      if (!d){
        [mortSerie, gramosAveSerie, posturaSerie, pesoSerie, tempMaxSerie, humedadSerie, aguaSerie, uniformidadSerie].forEach(sr => sr.push(null));
        return;
      }
      // Agua en ml por ave al día (se calcula con el saldo de aves ANTES de restar la mortalidad del día)
      aguaSerie.push(d.agua != null && saldo > 0 ? Math.round((d.agua * 1000) / saldo) : null);
      uniformidadSerie.push(d.uniformidad != null ? d.uniformidad : null);
      if (d.agua != null && d.cons > 0) ultimaRelacion = Math.round((d.agua / d.cons) * 100) / 100;
      saldo -= (d.mort || 0) + (d.salida||0);
      mortSerie.push(d.mort || 0);
      gramosAveSerie.push(saldo > 0 ? Math.round((d.cons*1000)/saldo) : 0);
      posturaSerie.push(d.postura||0);
      pesoSerie.push(d.peso != null ? d.peso : null);
      tempMaxSerie.push(d.tempMax != null ? d.tempMax : null);
      humedadSerie.push(d.humedad != null ? d.humedad : null);
    });
    kpis.innerHTML = `
      <div class="kpi"><div class="label">Saldo de aves</div><div class="valor">${saldo.toLocaleString('es')}</div></div>
      <div class="kpi"><div class="label">Raza</div><div class="valor" style="font-size:16px;">${esc(g.raza)}</div></div>
      <div class="kpi"><div class="label">Tipo</div><div class="valor" style="font-size:16px;">${nombresTipo[g.tipo]}</div></div>
      <div class="kpi"><div class="label">Semana</div><div class="valor">${semanaDeGalpon(g)}</div></div>
      <div class="kpi"><div class="label">Agua : alimento (último día)</div><div class="valor">${ultimaRelacion != null ? ultimaRelacion : '—'}</div><div class="delta" style="color:var(--texto-secundario);">Normal: 1,6 a 2,2</div></div>`;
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
      html += panelGrafica('chartD3','Producción de huevos','Por semana','#7E57C2','Postura');
      series.push({ id:'chartD3', serie:posturaSerie, modo:'suma', color:'#7E57C2', label:'Postura', eje:'huevos' });
    }
    cont.innerHTML = html;
    iniciarVistaSemanal(series, saldoInicial);
  }
}

function agregarSemanal(serie, modo){
  const numSemanas = Math.max(1, Math.ceil(serie.length / 7));
  const resultado = [];
  for (let s = 0; s < numSemanas; s++){
    const bloque = serie.slice(s*7, s*7+7);
    if (modo === 'promedio'){ 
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

function obtenerGuiaActual(){ 
  const g = window._galponDetalleActual; 
  return (g && guiasRaza[g.raza]) ? guiasRaza[g.raza] : null; 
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
    const labels = agregada.map((_,i) => `Semana ${i+1}`);
    const datasets = [{ label, data:agregada, backgroundColor:color }];
    
    if (guia && (id === 'chartD1' || id === 'chartD2' || id === 'chartD4' || id === 'chartD5')){
      const guiaSerie = [];
      let previoAcum = 0;
      for (let i = 0; i < numSemanas; i++){
        const filaGuia = guia.semanas[i+1];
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
        } else { 
          guiaSerie.push(null); 
        }
      }
      if (guiaSerie.some(v => v !== null)){
        datasets.push({ 
          label:'Guía ('+window._galponDetalleActual.raza+')', 
          data:guiaSerie, 
          type:'line',
          borderColor:'#9E9E9E', 
          backgroundColor:'#9E9E9E', 
          borderWidth:2, 
          borderDash:[6,4], 
          pointRadius:3, 
          tension:0.25 
        });
      }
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
    const medicinas = productosDisponibles.filter(p => p.categoria === 'medicina');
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

  // Mortalidad de machos solo en reproductoras
  const filaMachos = document.getElementById('filaMortMachos');
  if (filaMachos) filaMachos.style.display = (g.tipo === 'reproductora') ? 'flex' : 'none';

  // 2. Producción: la ponedora solo registra huevo comercial; la reproductora, los cuatro tipos
  const visiblesPorTipo = {
    ponedora: ['tactilHuevoComercial'],
    reproductora: ['tactilHuevoComercial', 'tactilHuevoFertil', 'tactilHuevoExtra', 'tactilHuevoRoto']
  };
  ['tactilHuevoComercial', 'tactilHuevoFertil', 'tactilHuevoExtra', 'tactilHuevoRoto'].forEach(id => {
    const input = document.getElementById(id);
    const fila = input ? input.closest('.fila-tactil') : null;
    if (fila) fila.style.display = (visiblesPorTipo[g.tipo] || []).includes(id) ? 'flex' : 'none';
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
  document.getElementById('tactilNumAves').textContent = g.numInicial.toLocaleString('es');
  document.getElementById('tactilRaza').textContent = g.raza;
  document.getElementById('tactilTipo').textContent = nombresTipo[g.tipo] || g.tipo;
  
  // Datos existentes de este día
  const entradas = registrosSimple[g.id] || {};
  const datos = entradas[fechaTactilActual] || {};
  
  document.getElementById('tactilMortH').value = datos.mortH || 0;
  document.getElementById('tactilMortM').value = datos.mortM || 0;
  document.getElementById('tactilPeso').value = datos.peso || 0;
  document.getElementById('tactilTemp').value = datos.tempMax || 0;
  document.getElementById('tactilHumedad').value = datos.humedad || 0;
  document.getElementById('tactilAgua').value = datos.agua || 0;
  pesosMuestraTemp = datos.pesosMuestra ? [...datos.pesosMuestra] : [];
  document.getElementById('tactilPesoMuestra').value = '';
  const huevos = { tactilHuevoComercial: datos.huevoComercial, tactilHuevoFertil: datos.huevoFertil, tactilHuevoExtra: datos.huevoExtra, tactilHuevoRoto: datos.huevoRoto };
  Object.keys(huevos).forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = huevos[id] || 0;
  });
  
  consumosTactilesTemp = datos.consumos ? datos.consumos.map(c => ({ ...c })) : [];
  renderizarConsumoTactil();
  medicinasTactilesTemp = datos.medicinas ? datos.medicinas.map(m => ({ ...m })) : [];
  renderizarMedicinasTactiles();

  // 🔒 Si el día ya se guardó, queda bloqueado para el galponero
  const yaGuardado = !!entradas[fechaTactilActual];
  const zonaConsumo = document.getElementById('zonaIngresoConsumo');
  const zonaMedicacion = document.getElementById('zonaIngresoMedicacion');
  if (zonaConsumo) zonaConsumo.style.display = yaGuardado ? 'none' : 'block';
  if (zonaMedicacion) zonaMedicacion.style.display = yaGuardado ? 'none' : 'block';

  const inputs = ['tactilMortH', 'tactilMortM', 'tactilPeso', 'tactilTemp', 'tactilHumedad', 'tactilAgua', 'tactilPesoMuestra',
                  'tactilHuevoComercial', 'tactilHuevoFertil', 'tactilHuevoExtra', 'tactilHuevoRoto'];
  inputs.forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      el.disabled = yaGuardado;
      el.style.opacity = yaGuardado ? '0.6' : '1';
    }
  });

  ['tactilConsumoSelect', 'tactilConsumoCant', 'tactilMedSelect', 'tactilMedCant'].forEach(id => {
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
  
  const btnGuardar = document.querySelector('.btn-guardar-tactil');
  if (btnGuardar) {
    btnGuardar.style.display = yaGuardado ? 'none' : 'block';
    btnGuardar.textContent = 'Guardar';
  }

  renderMuestraTactil(yaGuardado);
  actualizarTotalHuevos();
}

function actualizarTotalHuevos() {
  let total = 0;
  ['tactilHuevoFertil', 'tactilHuevoComercial', 'tactilHuevoExtra', 'tactilHuevoRoto'].forEach(id => {
    const input = document.getElementById(id);
    if (input) total += parseInt(input.value) || 0;
  });
  const spanTotal = document.getElementById('tactilTotalHuevos');
  if (spanTotal) spanTotal.textContent = total;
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
  
  if (medicinasTactilesTemp.length === 0) {
    contenedor.innerHTML = '<div class="empty-med" style="text-align:center; color:#999; font-size:13px; margin-top:15px;">No hay medicinas agregadas aún</div>';
    if (encabezado) encabezado.style.display = 'none';
    return;
  }
  if (encabezado) encabezado.style.display = 'flex'; 

  contenedor.innerHTML = medicinasTactilesTemp.map((m, index) => `
    <div class="item-lista-tactil">
      <div class="nombre">${esc(m.nombre)}</div>
      <div style="display:flex; align-items:center;">
        <div class="cantidad">${m.cantidad}</div>
        <button type="button" class="btn-eliminar" onclick="eliminarMedicinaTactil(${index})" title="Eliminar">✕</button>
      </div>
    </div>
  `).join('');
}

// ============================================================
//  CONSUMO TÁCTIL
// ============================================================
function inicializarConsumosTactiles() {
  const select = document.getElementById('tactilConsumoSelect');
  if (!select) return;
  const alimentos = productosDisponibles.filter(p => p.categoria === 'alimento');
  select.innerHTML = '<option value="">Seleccione un alimento...</option>' + 
    alimentos.map(p => `<option value="${esc(p.id)}">${esc(p.nombre)}</option>`).join('');
}

function agregarConsumoTactil() {
  const select = document.getElementById('tactilConsumoSelect');
  const cantInput = document.getElementById('tactilConsumoCant');
  const producto = productosDisponibles.find(p => String(p.id) === select.value);
  const cantidad = parseFloat(cantInput.value) || 0;
  
  if (!producto || cantidad <= 0) {
    mostrarToast('Seleccione un alimento y una cantidad válida.', 'advertencia');
    return;
  }
  
  const existente = consumosTactilesTemp.find(c => String(c.producto_id) === String(producto.id));
  if (existente) existente.cantidad += cantidad;
  else consumosTactilesTemp.push({ producto_id: producto.id, nombre: producto.nombre, cantidad });
  
  select.value = '';
  cantInput.value = '0';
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
  
  if (consumosTactilesTemp.length === 0) {
    contenedor.innerHTML = '<div class="empty-med" style="text-align:center; color:#999; font-size:13px; margin-top:15px;">No hay consumos agregados aún</div>';
    if (encabezado) encabezado.style.display = 'none';
    return;
  }
  if (encabezado) encabezado.style.display = 'flex'; 

  contenedor.innerHTML = consumosTactilesTemp.map((c, index) => `
    <div class="item-lista-tactil">
      <div class="nombre">${esc(c.nombre)}</div>
      <div style="display:flex; align-items:center;">
        <div class="cantidad">${c.cantidad} kg</div>
        <button type="button" class="btn-eliminar" onclick="eliminarConsumoTactil(${index})" title="Eliminar">✕</button>
      </div>
    </div>
  `).join('');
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
    agua: r.agua_litros,
    pesosMuestra: r.pesos_muestra || [],
    uniformidad: muestra ? muestra.uniformidad : null,
    cv: muestra ? muestra.cv : null,
    consumos: datos.consumos.map(c => ({ ...c })),
    medicinas: datos.medicinas.map(m => ({ ...m })),
    pendiente: !!datos.pendiente
  };
}

async function guardarTactil() {
  const g = loteActual;
  if (!g || _guardandoTactil) return;

  const mortH = parseInt(document.getElementById('tactilMortH')?.value) || 0;
  const mortM = g.tipo === 'reproductora' ? (parseInt(document.getElementById('tactilMortM')?.value) || 0) : 0;
  const peso = parseFloat(document.getElementById('tactilPeso')?.value) || null;
  const temp = parseFloat(document.getElementById('tactilTemp')?.value) || null;
  const humedad = parseFloat(document.getElementById('tactilHumedad')?.value) || null;
  const agua = parseFloat(document.getElementById('tactilAgua')?.value) || null;
  const muestra = calcularMuestra(pesosMuestraTemp);

  let huevoComercial = 0, huevoFertil = 0, huevoExtra = 0, huevoRoto = 0;
  if (g.tipo === 'ponedora' || g.tipo === 'reproductora') {
    huevoComercial = parseInt(document.getElementById('tactilHuevoComercial')?.value) || 0;
  }
  if (g.tipo === 'reproductora') {
    huevoFertil = parseInt(document.getElementById('tactilHuevoFertil')?.value) || 0;
    huevoExtra = parseInt(document.getElementById('tactilHuevoExtra')?.value) || 0;
    huevoRoto = parseInt(document.getElementById('tactilHuevoRoto')?.value) || 0;
  }

  if ([mortH, mortM, huevoComercial, huevoFertil, huevoExtra, huevoRoto].some(n => n < 0) || (peso != null && peso < 0) || (agua != null && agua < 0)) {
    mostrarToast('Los valores no pueden ser negativos.', 'advertencia');
    return;
  }

  // Validación de saldo (la base de datos también lo valida)
  const entradas = registrosSimple[g.id] || (registrosSimple[g.id] = {});
  let saldoActual = g.numInicial;
  Object.keys(entradas).filter(k => k !== fechaTactilActual).forEach(k => {
    saldoActual -= (entradas[k].mortH || 0) + (entradas[k].mortM || 0) + (entradas[k].salida || 0);
  });
  if ((mortH + mortM) > saldoActual) {
    mostrarToast(`Error: El saldo es de ${saldoActual} aves.`, 'error');
    return;
  }

  if (!confirm('¿Guardar el registro de este día? Una vez guardado ya no podrás modificarlo.')) return;

  const datos = {
    email: usuarioActualEmail,
    registro: {
      lote_id: g.id,
      fecha: fechaTactilActual,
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
      huevo_roto: huevoRoto
    },
    consumos: consumosTactilesTemp.map(c => ({ producto_id: c.producto_id, nombre: c.nombre, cantidad: c.cantidad })),
    medicinas: medicinasTactilesTemp.map(m => ({ producto_id: m.producto_id, nombre: m.nombre, cantidad: m.cantidad }))
  };

  _guardandoTactil = true;
  const btnGuardar = document.querySelector('.btn-guardar-tactil');
  if (btnGuardar) { btnGuardar.disabled = true; btnGuardar.textContent = 'Guardando...'; }

  try {
    await guardarDiaEnNube(datos.registro, datos.consumos, datos.medicinas);
    entradas[fechaTactilActual] = registroLocalDesdeFormulario(datos);
    guardarCacheLocal();
    mostrarToast('¡Guardado en la nube!', 'exito');
  } catch (err) {
    if (esErrorDeRed(err)) {
      // Sin internet: queda en el celular y se sube solo al volver la conexión
      const cola = JSON.parse(localStorage.getItem(COLA_PENDIENTES) || '[]')
        .filter(item => !(item.registro && item.registro.lote_id === g.id && item.registro.fecha === fechaTactilActual));
      cola.push(datos);
      localStorage.setItem(COLA_PENDIENTES, JSON.stringify(cola));
      entradas[fechaTactilActual] = registroLocalDesdeFormulario({ ...datos, pendiente: true });
      guardarCacheLocal();
      mostrarToast('Sin internet. Guardado en el celular; se subirá solo al volver la conexión.', 'advertencia', 6000);
    } else {
      console.error(err);
      mostrarToast('No se pudo guardar: ' + mensajeError(err), 'error', 6000);
      // Si alguien ya lo había guardado, traemos lo que hay en la nube
      if (String(err.message || '').includes('YA_GUARDADO')) await cargarRegistrosDelLote(g.id);
    }
  } finally {
    _guardandoTactil = false;
    if (btnGuardar) btnGuardar.disabled = false;
    actualizarFechaTactil();
  }
}

function salirModoGalponero() {
  document.body.classList.remove('modo-galponero');
  document.getElementById('vistaGalponeroTactil').style.display = 'none';
  document.getElementById('semanasContainer').style.display = 'block';
  volverAGalpones();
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
    .select('nombre, rol, email')
    .ilike('email', email)
    .limit(1);
  if (error) throw error;
  const perfil = (data || []).find(u => (u.email || '').toLowerCase() === email.toLowerCase());
  return perfil || null;
}

function guardarRolEnCache(email, perfil){
  try { localStorage.setItem('angy_perfil', JSON.stringify({ email, rol: perfil.rol, nombre: perfil.nombre })); } catch (e) {}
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
    mostrarToast(`¡Bienvenido, ${perfil.nombre}!`, 'exito');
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
  }
}

async function completarLogin(rol, email) {
  document.getElementById('pantallaLogin').style.display = 'none';
  mostrarToast('Preparando tu espacio de trabajo...', 'info', 1500);

  rolActual = rol;
  usuarioActualEmail = email;
  
  // Cargamos los datos y aplicamos los permisos ANTES de mostrar nada
  await cargarDatosDesdeNube();
  aplicarRol(); 
  
  if (rolActual === 'galponero') {
    volverAGalpones();
  } else {
    mostrarTab('dashboard', document.querySelector('.nav-item[data-tab="dashboard"]'));
    renderDashboardResumen();
  }

  sincronizarPendientes();
}

async function cerrarSesion() {
  const cola = JSON.parse(localStorage.getItem(COLA_PENDIENTES) || '[]');
  const pendientes = cola.filter(i => !i.email || i.email === usuarioActualEmail).length;
  const aviso = pendientes
    ? `Tienes ${pendientes} registro(s) sin subir. Se subirán cuando vuelvas a iniciar sesión con internet. ¿Cerrar sesión de todos modos?`
    : '¿Cerrar sesión?';
  if (!confirm(aviso)) return;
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
    const { data: dbGranjas, error: errG } = await supabaseClient.from('granjas').select('*');
    if (errG) throw errG;

    const { data: dbGalpones, error: errGal } = await supabaseClient.from('galpones').select('*');
    if (errGal) throw errGal;

    const { data: dbLotes, error: errL } = await supabaseClient
      .from('lotes')
      .select('*, razas(nombre, tipo_crianza)');
    if (errL) throw errL;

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
    });

    lotes = (dbLotes || []).map(l => ({
      id: l.id,
      galponId: l.galpon_id,
      numero: l.numero_lote,
      tipo: l.razas ? l.razas.tipo_crianza : 'engorde',
      raza: l.razas ? l.razas.nombre : '—',
      numInicialH: l.aves_iniciales_h || 0,
      numInicialM: l.aves_iniciales_m || 0,
      numInicial: (l.aves_iniciales_h || 0) + (l.aves_iniciales_m || 0),
      fechaIngreso: l.fecha_ingreso,
      finalizado: l.finalizado,
      semana: calcularSemanaDesdeIngreso(l.fecha_ingreso) + 1,
      semanaFinal: l.semana_final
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

    // Registros de los lotes vigentes (para alertas y tendencias del dashboard)
    const idsVigentes = lotes.filter(l => !l.finalizado).map(l => l.id);
    if (idsVigentes.length) {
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

  if (rolActual === 'admin') {
    renderListaTiposCrianza();
    renderListaRazas();
    cargarUsuarios();
    cargarBitacora();
  }
}

// Al recuperar la conexión, subir lo pendiente
window.addEventListener('online', () => {
  if (!usuarioActualEmail) return;
  mostrarToast('Conexión recuperada. Iniciando sincronización...', 'info');
  sincronizarPendientes();
});

// Exponer las funciones que usa el HTML
Object.assign(window, {
  mostrarTab,
  volverAGalpones,
  volverAResumenDashboard,
  aplicarRol,
  seleccionarGranja,
  seleccionarLote,
  finalizarLote,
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
  abrirModalEdicion,
  cerrarModal,
  agregarMedicinaModal,
  eliminarMedicinaModal,
  guardarEdicionModal,
  guardarMedicinaValor,
  marcarNoSugerida,
  agregarTipoCrianza,
  toggleFormNuevoUsuario,
  actualizarCamposUsuario,
  actualizarGalponesUsuario,
  guardarUsuario,
  cargarBitacora,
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

  let session = null;
  try {
    const { data } = await supabaseClient.auth.getSession();
    session = data ? data.session : null;
  } catch (e) { console.warn('No se pudo leer la sesión guardada', e); }

  // Sin internet, Supabase no puede renovar una sesión vencida: se usa el correo
  // de la sesión guardada en el equipo (se renueva sola al volver la conexión)
  let emailSesion = session && session.user ? session.user.email : null;
  if (!emailSesion && !navigator.onLine) emailSesion = emailDeSesionGuardada();
  if (!emailSesion) return;   // sin sesión: se queda el login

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
