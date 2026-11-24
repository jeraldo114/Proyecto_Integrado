/**
 * Recorridos autorizados de taxi colectivo del Registro Nacional de Servicios de Transporte
 * Público (RNT), corte julio 2026. Los datos vienen de src/db/datos/rnt-colectivos.json.gz,
 * generado por scripts/importar-rnt.js a partir del Excel entregado por la docente.
 */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, sql, transaccion } from '../db/sql.js';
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

export const rntCargado = () => sql('SELECT COUNT(*) AS n FROM servicios_rnt').get().n > 0;

/**
 * Carga el registro en la base relacional. Se ejecuta una vez (si ya está cargado no hace nada)
 * y en una sola transacción: o entran los 122.904 tramos o no entra ninguno.
 */
export function cargarRnt({ forzar = false } = {}) {
  if (rntCargado() && !forzar) return resumenRnt();
  const datos = JSON.parse(gunzipSync(readFileSync(ARCHIVO)).toString('utf8'));
  transaccion(() => {
    if (forzar) db.exec('DELETE FROM calles_rnt; DELETE FROM recorridos_rnt; DELETE FROM servicios_rnt;');
    const insertarServicio = sql('INSERT INTO servicios_rnt (region, folio, tipo, linea, flota) VALUES (?, ?, ?, ?, ?)');
    const insertarRecorrido = sql(
      'INSERT INTO recorridos_rnt (servicio_id, nombre, tipo_trazado, origen_nombre, origen_comuna, destino_nombre, destino_comuna) VALUES (?, ?, ?, ?, ?, ?, ?)',
    );
    const insertarCalle = sql('INSERT INTO calles_rnt (recorrido_id, orden, sentido, calle, calle_busqueda, comuna) VALUES (?, ?, ?, ?, ?, ?)');
    const idServicio = new Map();
    for (const s of datos.servicios) {
      const { lastInsertRowid } = insertarServicio.run(s.region, s.folio, s.tipo, s.linea, s.flota);
      idServicio.set(s.clave, lastInsertRowid);
    }
    for (const r of datos.recorridos) {
      const { lastInsertRowid } = insertarRecorrido.run(idServicio.get(r.servicio), r.nombre, r.tipo_trazado, r.origen.nombre || null, r.origen.comuna || null, r.destino.nombre || null, r.destino.comuna || null);
      for (const [orden, sentido, calle, comuna] of r.calles) {
        insertarCalle.run(lastInsertRowid, orden, sentido === 'R' ? 'REGRESO' : 'IDA', calle, normalizarBusqueda(calle), comuna);
      }
    }
  });
  return resumenRnt();
}

export function resumenRnt() {
  const totales = sql(`
    SELECT (SELECT COUNT(*) FROM servicios_rnt) AS servicios,
           (SELECT COUNT(*) FROM recorridos_rnt) AS recorridos,
           (SELECT COUNT(*) FROM calles_rnt) AS tramos`).get();
  const porRegion = sql(`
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
export function comunasDeRegion(region) {
  return sql(`
    SELECT DISTINCT c.comuna FROM calles_rnt c
    JOIN recorridos_rnt r ON r.id = c.recorrido_id
    JOIN servicios_rnt s ON s.id = r.servicio_id
    WHERE s.region = ? ORDER BY c.comuna`)
    .all(region)
    .map((f) => f.comuna);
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
export function buscarRecorridos({ region, comuna, calle, folio, tipo, pagina = 1 }) {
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
  const total = db.prepare(`SELECT COUNT(*) AS n ${base}`).get(...valores).n;
  const filas = db
    .prepare(`
      SELECT r.*, s.region, s.folio, s.tipo, s.linea, s.flota,
             (SELECT COUNT(*) FROM calles_rnt c WHERE c.recorrido_id = r.id) AS tramos
      ${base}
      ORDER BY s.region, s.folio, r.tipo_trazado DESC, r.nombre
      LIMIT ? OFFSET ?`)
    .all(...valores, POR_PAGINA, (pagina - 1) * POR_PAGINA);
  return { total, pagina, por_pagina: POR_PAGINA, paginas: Math.max(1, Math.ceil(total / POR_PAGINA)), recorridos: filas.map(vistaRecorrido) };
}

export function obtenerRecorrido(id) {
  const fila = sql('SELECT r.*, s.region, s.folio, s.tipo, s.linea, s.flota FROM recorridos_rnt r JOIN servicios_rnt s ON s.id = r.servicio_id WHERE r.id = ?').get(id);
  if (!fila) throw noEncontrado('El recorrido');
  const calles = sql('SELECT orden, sentido, calle, comuna FROM calles_rnt WHERE recorrido_id = ? ORDER BY orden').all(id);
  return {
    ...vistaRecorrido(fila),
    tramos: calles.length,
    ida: calles.filter((c) => c.sentido === 'IDA').map(({ orden, calle, comuna }) => ({ orden, calle, comuna })),
    regreso: calles.filter((c) => c.sentido === 'REGRESO').map(({ orden, calle, comuna }) => ({ orden, calle, comuna })),
  };
}
