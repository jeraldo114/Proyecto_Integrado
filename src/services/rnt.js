/**
 * Recorridos autorizados de taxi colectivo del Registro Nacional de Servicios de Transporte
 * Público (RNT), corte julio 2026. Los datos vienen de src/db/datos/rnt-colectivos.json.gz,
 * generado por scripts/importar-rnt.js a partir del Excel entregado por la docente.
 */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql, transaccion, ejecutar } from '../db/sql.js';
import { noEncontrado } from '../middleware/errores.js';

const aqui = dirname(fileURLToPath(import.meta.url));
const ARCHIVO = join(aqui, '..', 'db', 'datos', 'rnt-colectivos.json.gz');
export const FUENTE_RNT = 'Registro Nacional de Servicios de Transporte Público, corte julio 2026';
export const POR_PAGINA = 20;

export const REGIONES = Object.freeze({
  1: 'Tarapacá', 2: 'Antofagasta', 3: 'Atacama', 4: 'Coquimbo', 5: 'Valparaíso', 6: "O'Higgins",
  7: 'Maule', 8: 'Biobío', 9: 'La Araucanía', 10: 'Los Lagos', 11: 'Aysén', 12: 'Magallanes',
  13: 'Metropolitana', 14: 'Los Ríos', 15: 'Arica y Parinacota', 16: 'Ñuble',
});

/** Mayúsculas y sin tildes, para que "jose" encuentre "JOSÉ" (la Ñ se conserva). */
export function normalizarBusqueda(texto) {
  return texto
    .toUpperCase()
    .replace(/Ñ/g, '\u0000')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\u0000/g, 'Ñ')
    .replace(/\s+/g, ' ')
    .trim();
}

export const rntCargado = async () => (await sql('SELECT COUNT(*) AS n FROM servicios_rnt').get()).n > 0;

/** Inserta muchas filas en lotes: una instrucción por cada 500 filas, no una por fila. */
async function insertarEnLotes(tabla, columnas, filas, tamano = 500) {
  const marcas = `(${columnas.map(() => '?').join(', ')})`;
  for (let i = 0; i < filas.length; i += tamano) {
    const lote = filas.slice(i, i + tamano);
    await sql(`INSERT INTO ${tabla} (${columnas.join(', ')}) VALUES ${lote.map(() => marcas).join(', ')}`).run(...lote.flat());
  }
}

/**
 * Carga el registro en la base relacional. Se ejecuta una vez (si ya está cargado no hace nada)
 * y en una sola transacción: o entran los 122.904 tramos o no entra ninguno.
 */
export async function cargarRnt({ forzar = false } = {}) {
  if ((await rntCargado()) && !forzar) return resumenRnt();
  const datos = JSON.parse(gunzipSync(readFileSync(ARCHIVO)).toString('utf8'));
  await transaccion(async () => {
    if (forzar) await ejecutar('DELETE FROM calles_rnt; DELETE FROM recorridos_rnt; DELETE FROM servicios_rnt;');

    await insertarEnLotes('servicios_rnt', ['region', 'folio', 'tipo', 'linea', 'flota'], datos.servicios.map((x) => [x.region, x.folio, x.tipo, x.linea, x.flota]));
    const idServicio = new Map((await sql('SELECT id, region, folio, tipo FROM servicios_rnt').all()).map((f) => [`${f.region}|${f.folio}|${f.tipo}`, f.id]));

    await insertarEnLotes(
      'recorridos_rnt',
      ['servicio_id', 'nombre', 'tipo_trazado', 'origen_nombre', 'origen_comuna', 'destino_nombre', 'destino_comuna'],
      datos.recorridos.map((r) => [idServicio.get(r.servicio), r.nombre, r.tipo_trazado, r.origen.nombre || null, r.origen.comuna || null, r.destino.nombre || null, r.destino.comuna || null]),
    );
    const claveRecorrido = (servicioId, nombre, tipoTrazado) => `${servicioId}|${nombre}|${tipoTrazado}`;
    const idRecorrido = new Map(
      (await sql('SELECT id, servicio_id, nombre, tipo_trazado FROM recorridos_rnt').all()).map((f) => [claveRecorrido(f.servicio_id, f.nombre, f.tipo_trazado), f.id]),
    );

    const calles = [];
    for (const r of datos.recorridos) {
      const recorridoId = idRecorrido.get(claveRecorrido(idServicio.get(r.servicio), r.nombre, r.tipo_trazado));
      for (const [orden, sentido, calle, comuna] of r.calles) calles.push([recorridoId, orden, sentido === 'R' ? 'REGRESO' : 'IDA', calle, normalizarBusqueda(calle), comuna]);
    }
    await insertarEnLotes('calles_rnt', ['recorrido_id', 'orden', 'sentido', 'calle', 'calle_busqueda', 'comuna'], calles);
  });
  return resumenRnt();
}

export async function resumenRnt() {
  const totales = await sql(`
    SELECT (SELECT COUNT(*) FROM servicios_rnt) AS servicios,
           (SELECT COUNT(*) FROM recorridos_rnt) AS recorridos,
           (SELECT COUNT(*) FROM calles_rnt) AS tramos`).get();
  const porRegion = await sql(`
    SELECT s.region, COUNT(DISTINCT s.id) AS servicios, COUNT(r.id) AS recorridos
    FROM servicios_rnt s JOIN recorridos_rnt r ON r.servicio_id = s.id
    GROUP BY s.region ORDER BY s.region`).all();
  return {
    fuente: FUENTE_RNT,
    ...totales,
    regiones: porRegion.map((r) => ({ region: r.region, nombre: REGIONES[r.region], servicios: r.servicios, recorridos: r.recorridos })),
  };
}

/** Comunas por las que pasa al menos un recorrido de la región. */
export async function comunasDeRegion(region) {
  const filas = await sql(`
    SELECT DISTINCT c.comuna FROM calles_rnt c
    JOIN recorridos_rnt r ON r.id = c.recorrido_id
    JOIN servicios_rnt s ON s.id = r.servicio_id
    WHERE s.region = ? ORDER BY c.comuna`).all(region);
  return filas.map((f) => f.comuna).sort((a, b) => a.localeCompare(b, 'es'));
}

const vistaRecorrido = (f) => ({
  id: f.id,
  region: f.region,
  region_nombre: REGIONES[f.region],
  folio: f.folio,
  tipo: f.tipo,
  linea: f.linea,
  flota: f.flota,
  nombre: f.nombre,
  tipo_trazado: f.tipo_trazado,
  origen: { nombre: f.origen_nombre, comuna: f.origen_comuna },
  destino: { nombre: f.destino_nombre, comuna: f.destino_comuna },
  ...(f.tramos !== undefined ? { tramos: f.tramos } : {}),
});

/**
 * Busca recorridos por región, comuna (por la que pasa o donde parte o termina), calle y folio.
 * Todo con parámetros: el texto de la calle nunca se concatena al SQL.
 */
export async function buscarRecorridos({ region, comuna, calle, folio, tipo, pagina = 1 }) {
  const condiciones = [];
  const valores = [];
  if (region) { condiciones.push('s.region = ?'); valores.push(region); }
  if (tipo) { condiciones.push('s.tipo = ?'); valores.push(tipo); }
  if (folio) { condiciones.push('s.folio = ?'); valores.push(folio); }
  if (comuna) {
    condiciones.push('(r.origen_comuna = ? OR r.destino_comuna = ? OR r.id IN (SELECT recorrido_id FROM calles_rnt WHERE comuna = ?))');
    valores.push(comuna, comuna, comuna);
  }
  if (calle) {
    const patron = `%${normalizarBusqueda(calle).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    condiciones.push("r.id IN (SELECT recorrido_id FROM calles_rnt WHERE calle_busqueda LIKE ? ESCAPE '\\')");
    valores.push(patron);
  }
  const donde = condiciones.length ? `WHERE ${condiciones.join(' AND ')}` : '';
  const base = `FROM recorridos_rnt r JOIN servicios_rnt s ON s.id = r.servicio_id ${donde}`;
  const total = (await sql(`SELECT COUNT(*) AS n ${base}`).get(...valores)).n;
  const filas = await sql(`
      SELECT r.*, s.region, s.folio, s.tipo, s.linea, s.flota,
             (SELECT COUNT(*) FROM calles_rnt c WHERE c.recorrido_id = r.id) AS tramos
      ${base}
      ORDER BY s.region, s.folio, r.tipo_trazado DESC, r.nombre
      LIMIT ? OFFSET ?`).all(...valores, POR_PAGINA, (pagina - 1) * POR_PAGINA);
  return { total, pagina, por_pagina: POR_PAGINA, paginas: Math.max(1, Math.ceil(total / POR_PAGINA)), recorridos: filas.map(vistaRecorrido) };
}

export async function obtenerRecorrido(id) {
  const fila = await sql('SELECT r.*, s.region, s.folio, s.tipo, s.linea, s.flota FROM recorridos_rnt r JOIN servicios_rnt s ON s.id = r.servicio_id WHERE r.id = ?').get(id);
  if (!fila) throw noEncontrado('El recorrido');
  const calles = await sql('SELECT orden, sentido, calle, comuna FROM calles_rnt WHERE recorrido_id = ? ORDER BY orden').all(id);
  return {
    ...vistaRecorrido(fila),
    tramos: calles.length,
    ida: calles.filter((c) => c.sentido === 'IDA').map(({ orden, calle, comuna }) => ({ orden, calle, comuna })),
    regreso: calles.filter((c) => c.sentido === 'REGRESO').map(({ orden, calle, comuna }) => ({ orden, calle, comuna })),
  };
}
