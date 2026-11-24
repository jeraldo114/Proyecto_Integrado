/**
 * Importa los recorridos de taxi colectivo desde el Registro Nacional de Servicios de
 * Transporte Público (RNT), entregado por la docente en "Transporte Público - Julio 2026.xlsx".
 *
 *   node scripts/importar-rnt.js "ruta/al/archivo.xlsx"
 *
 * Genera src/db/datos/rnt-colectivos.json.gz, que la aplicación carga en la base relacional.
 * No usa dependencias: un .xlsx es un ZIP con hojas en XML, y Node.js trae la descompresión.
 *
 * Qué se toma y qué NO:
 *  - Se toman las hojas "Servicios" (línea y flota), "O_D Recorridos" (origen y destino)
 *    y "Trazados" (calles en orden, de ida y de regreso), solo de taxis colectivos.
 *  - NO se toman nombres, RUT, domicilios, teléfonos ni correos de responsables o conductores:
 *    la aplicación no los necesita (minimización de datos personales).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { inflateRawSync, gzipSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const aqui = dirname(fileURLToPath(import.meta.url));
const destino = join(aqui, '..', 'src', 'db', 'datos', 'rnt-colectivos.json.gz');
const archivo = process.argv[2];
if (!archivo) {
  console.error('Uso: node scripts/importar-rnt.js "ruta/al/archivo.xlsx"');
  process.exit(1);
}

// ---- 1. Leer el ZIP (directorio central) ----------------------------------
const zip = readFileSync(archivo);
function leerZip(buffer) {
  let fin = buffer.length - 22;
  while (fin >= 0 && buffer.readUInt32LE(fin) !== 0x06054b50) fin--;
  if (fin < 0) throw new Error('El archivo no es un .xlsx válido');
  const total = buffer.readUInt16LE(fin + 10);
  let p = buffer.readUInt32LE(fin + 16);
  const entradas = new Map();
  for (let i = 0; i < total; i++) {
    if (buffer.readUInt32LE(p) !== 0x02014b50) throw new Error('Directorio del ZIP dañado');
    const metodo = buffer.readUInt16LE(p + 10);
    const tamano = buffer.readUInt32LE(p + 20);
    const largoNombre = buffer.readUInt16LE(p + 28);
    const largoExtra = buffer.readUInt16LE(p + 30);
    const largoComentario = buffer.readUInt16LE(p + 32);
    const local = buffer.readUInt32LE(p + 42);
    const nombre = buffer.toString('utf8', p + 46, p + 46 + largoNombre);
    entradas.set(nombre, { metodo, tamano, local });
    p += 46 + largoNombre + largoExtra + largoComentario;
  }
  return (nombre) => {
    const e = entradas.get(nombre);
    if (!e) throw new Error(`Falta ${nombre} en el .xlsx`);
    const inicio = e.local + 30 + buffer.readUInt16LE(e.local + 26) + buffer.readUInt16LE(e.local + 28);
    const datos = buffer.subarray(inicio, inicio + e.tamano);
    return (e.metodo === 8 ? inflateRawSync(datos) : datos).toString('utf8');
  };
}
const extraer = leerZip(zip);

// ---- 2. Textos: entidades XML y caracteres mal codificados en el origen --------
const ENTIDADES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const desescapar = (s) => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : (ENTIDADES[e] ?? m)));
// El registro trae letras acentuadas convertidas en katakana de ancho medio (p. ej. "BﾁSICO"):
// es un byte Latin-1 leído como Shift-JIS. Se revierte: U+FF61..U+FF9F -> bytes 0xA1..0xDF.
const repararCodificacion = (s) => s.replace(/[｡-ﾟ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xff61 + 0xa1));
const limpiar = (s) => repararCodificacion(desescapar(s ?? '')).replace(/\s+/g, ' ').trim();

// El registro también trae la Ñ (y a veces la Ó de "-CIÓN") reemplazada por "?": "Vi?a del Mar",
// "?u?oa", "VICU?A MACKENNA", "CONCEPCI?N". Se recupera: "-CI?N" -> "-CIÓN"; un "?" al inicio de
// palabra o tras mayúscula -> "Ñ"; tras minúscula -> "ñ". Solo se aplica a comunas, calles y lugares.
let enesReparadas = 0;
function repararEnie(s) {
  if (!s || !s.includes('?')) return s;
  enesReparadas++;
  return s
    .replace(/CI\?N\b/g, 'CIÓN')
    .replace(/ci\?n\b/g, 'ción')
    .replace(/\?/g, (_, i, todo) => (i === 0 || /[\s.(\-"]/.test(todo[i - 1]) || /[A-ZÁÉÍÓÚÑ]/.test(todo[i - 1]) ? 'Ñ' : 'ñ'));
}

const compartidos = [...extraer('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) =>
  [...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join(''),
);

// ---- 3. Hojas por nombre ---------------------------------------------------
const libro = extraer('xl/workbook.xml');
const relaciones = extraer('xl/_rels/workbook.xml.rels');
function hoja(nombre) {
  const etiqueta = [...libro.matchAll(/<sheet\b[^>]*>/g)].map((m) => m[0]).find((s) => limpiar(s.match(/name="([^"]+)"/)[1]) === nombre);
  if (!etiqueta) throw new Error(`No existe la hoja "${nombre}"`);
  const rid = etiqueta.match(/r:id="([^"]+)"/)[1];
  const destinoRel = relaciones.match(new RegExp(`<Relationship[^>]*Id="${rid}"[^>]*Target="([^"]+)"`))?.[1] ?? relaciones.match(new RegExp(`<Relationship[^>]*Target="([^"]+)"[^>]*Id="${rid}"`))[1];
  const xml = extraer(`xl/${destinoRel.replace(/^\/?xl\//, '')}`);
  const filas = [];
  for (const fila of xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const valores = [];
    for (const c of fila[1].matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const [, ref, atributos, interior = ''] = c;
      let col = 0;
      for (const letra of ref) col = col * 26 + letra.charCodeAt(0) - 64;
      let valor = interior.match(/<v>([\s\S]*?)<\/v>/)?.[1] ?? interior.match(/<t[^>]*>([\s\S]*?)<\/t>/)?.[1] ?? '';
      if (/t="s"/.test(atributos) && valor !== '') valor = compartidos[Number(valor)];
      valores[col - 1] = limpiar(valor);
    }
    filas.push(valores);
  }
  const [encabezado, ...datos] = filas;
  // "Servicios" repite el encabezado REGION (la segunda es la del domicilio): vale la primera.
  return datos.map((v) => {
    const fila = {};
    encabezado.forEach((campo, i) => { if (!(campo in fila)) fila[campo] = v[i] ?? ''; });
    return fila;
  });
}

// ---- 4. Filtrar taxis colectivos y armar el modelo -------------------------
const esColectivo = (tipo) => /TAXI COLECTIVO/.test(tipo);
const tipoCorto = (tipo) => (/RURAL/.test(tipo) ? 'RURAL' : 'URBANO');
const claveServicio = (f) => `${f.REGION}|${f.FOLIO}|${tipoCorto(f.TIPO_SERVICO ?? f.TIPO_SERVICIO)}`;
const claveRecorrido = (f) => `${claveServicio(f)}|${f.NOMBRE_RECORRIDO}|${f.TIPO_TRAZADO}`;

const servicios = new Map();
for (const f of hoja('Servicios')) {
  if (!esColectivo(f.TIPO_SERVICO)) continue;
  const clave = claveServicio(f);
  if (servicios.has(clave)) continue;
  servicios.set(clave, {
    region: Number(f.REGION),
    folio: Number(f.FOLIO),
    tipo: tipoCorto(f.TIPO_SERVICO),
    linea: f.NRO_LINEA || null,
    flota: f.FLOTA_VIGENTE ? Number(f.FLOTA_VIGENTE) : null,
  });
}

const recorridos = new Map();
let repetidos = 0;
for (const f of hoja('O_D Recorridos')) {
  if (!esColectivo(f.TIPO_SERVICIO)) continue;
  const clave = claveRecorrido(f);
  if (recorridos.has(clave)) { repetidos++; continue; }
  const servicio = claveServicio(f);
  if (!servicios.has(servicio)) {
    const [region, folio, tipo] = servicio.split('|');
    servicios.set(servicio, { region: Number(region), folio: Number(folio), tipo, linea: null, flota: null });
  }
  recorridos.set(clave, {
    servicio,
    nombre: f.NOMBRE_RECORRIDO,
    tipo_trazado: f.TIPO_TRAZADO,
    origen: { nombre: repararEnie(f.NOMBRE_ORIGEN), comuna: repararEnie(f.COMUNA_ORIGEN) },
    destino: { nombre: repararEnie(f.NOMBRE_DESTINO), comuna: repararEnie(f.COMUNA_DESTINO) },
    calles: new Map(),
  });
}

let tramos = 0;
let tramosRepetidos = 0;
let tramosHuerfanos = 0;
for (const f of hoja('Trazados')) {
  if (!esColectivo(f.TIPO_SERVICIO)) continue;
  const recorrido = recorridos.get(claveRecorrido(f));
  if (!recorrido) { tramosHuerfanos++; continue; }
  const orden = Number(f.ORDEN);
  if (recorrido.calles.has(orden)) { tramosRepetidos++; continue; }
  recorrido.calles.set(orden, [orden, f.SENTIDO === 'REGRESO' ? 'R' : 'I', repararEnie(f.CALLE), repararEnie(f.COMUNA)]);
  tramos++;
}

// ---- 5. Guardar ------------------------------------------------------------
const conRecorrido = new Set([...recorridos.values()].map((r) => r.servicio));
const sinRecorrido = [...servicios.keys()].filter((k) => !conRecorrido.has(k)).length;
for (const k of [...servicios.keys()]) if (!conRecorrido.has(k)) servicios.delete(k);
for (const [k, s] of servicios) s.clave = k;
const salida = {
  fuente: 'Registro Nacional de Servicios de Transporte Público (RNT), corte julio 2026',
  importado: new Date().toISOString(),
  servicios: [...servicios.values()].sort((a, b) => a.region - b.region || a.folio - b.folio || a.tipo.localeCompare(b.tipo)),
  recorridos: [...recorridos.values()].map((r) => ({ ...r, calles: [...r.calles.values()].sort((a, b) => a[0] - b[0]) })),
};
writeFileSync(destino, gzipSync(JSON.stringify(salida), { level: 9 }));

console.log(`Servicios de taxi colectivo con recorrido: ${salida.servicios.length} (sin recorrido informado, no se cargan: ${sinRecorrido})`);
console.log(`Recorridos: ${salida.recorridos.length} (se descartaron ${repetidos} filas repetidas)`);
console.log(`Tramos de calle: ${tramos} (repetidos descartados: ${tramosRepetidos}; sin recorrido: ${tramosHuerfanos})`);
console.log(`Textos con Ñ o Ó recuperadas desde "?": ${enesReparadas}`);
console.log(`Guardado en ${destino}`);
