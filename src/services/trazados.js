/**
 * Trazados (recorridos fijos autorizados): lectura con caché en memoria y escritura
 * transaccional. La polilínea se consulta en cada cálculo de geocerca y ETA, por eso se
 * mantiene cargada; cualquier cambio del sindicato invalida la caché.
 */
import { sql, transaccion } from '../db/sql.js';
import { largoPolilinea, proyectarEnPolilinea } from '../lib/geo.js';
import { noEncontrado, conflicto } from '../middleware/errores.js';

const cache = new Map();

async function cargar(id) {
  const trazado = await sql('SELECT id, codigo, nombre, comuna, color, tarifa, largo_m, activo FROM trazados WHERE id = ?').get(id);
  if (!trazado) return null;
  const puntos = await sql('SELECT lat, lng FROM puntos_trazado WHERE trazado_id = ? ORDER BY orden').all(id);
  const paraderos = await sql('SELECT id, nombre, lat, lng, progreso_m, orden FROM paraderos WHERE trazado_id = ? ORDER BY orden').all(id);
  return { ...trazado, activo: Boolean(trazado.activo), puntos, paraderos };
}

/**
 * Carga todos los trazados en memoria. Se llama al arrancar y después de recargar datos;
 * desde ahí la geometría se lee sin ir a la base en cada movimiento de la flota.
 */
export async function cargarTrazados() {
  cache.clear();
  for (const { id } of await sql('SELECT id FROM trazados').all()) cache.set(id, await cargar(id));
  return cache.size;
}

/** Trazado completo (con polilínea y paraderos) o error 404. */
export function obtenerTrazado(id) {
  const t = cache.get(Number(id));
  if (!t) throw noEncontrado('El trazado');
  return t;
}

export async function listarTrazados({ soloActivos = false } = {}) {
  const filas = await sql(
    `SELECT t.id, t.codigo, t.nombre, t.comuna, t.color, t.tarifa, t.largo_m, t.activo,
            (SELECT COUNT(*) FROM vehiculos v WHERE v.trazado_id = t.id) AS vehiculos,
            (SELECT COUNT(*) FROM paraderos p WHERE p.trazado_id = t.id) AS paraderos
       FROM trazados t
      WHERE (? = 0 OR t.activo = 1)
      ORDER BY t.codigo`,
  ).all(soloActivos ? 1 : 0);
  return filas.map((f) => ({ ...f, activo: Boolean(f.activo) }));
}

async function guardarGeometria(trazadoId, puntos, paraderos) {
  await sql('DELETE FROM puntos_trazado WHERE trazado_id = ?').run(trazadoId);
  await sql('DELETE FROM paraderos WHERE trazado_id = ?').run(trazadoId);
  const insertarPunto = sql('INSERT INTO puntos_trazado (trazado_id, orden, lat, lng) VALUES (?, ?, ?, ?)');
  for (const [i, p] of puntos.entries()) await insertarPunto.run(trazadoId, i, p.lat, p.lng);
  const insertarParadero = sql('INSERT INTO paraderos (trazado_id, orden, nombre, lat, lng, progreso_m) VALUES (?, ?, ?, ?, ?, ?)');
  // Cada paradero se ubica sobre el trazado y se ordena según su avance en la ruta.
  const ordenados = paraderos
    .map((p) => {
      const proyeccion = proyectarEnPolilinea(puntos, p);
      return { nombre: p.nombre, lat: proyeccion.punto.lat, lng: proyeccion.punto.lng, progreso: Math.round(proyeccion.progreso) };
    })
    .sort((a, b) => a.progreso - b.progreso);
  for (const [i, p] of ordenados.entries()) await insertarParadero.run(trazadoId, i, p.nombre, p.lat, p.lng, p.progreso);
  await sql('UPDATE trazados SET largo_m = ? WHERE id = ?').run(Math.round(largoPolilinea(puntos)), trazadoId);
}

export async function crearTrazado({ codigo, nombre, comuna, color, tarifa, activo = true, puntos, paraderos }) {
  const id = await transaccion(async () => {
    if (await sql('SELECT 1 FROM trazados WHERE codigo = ?').get(codigo)) throw conflicto('Ya existe un trazado con ese código', 'codigo_duplicado');
    const { id: nuevo } = await sql('INSERT INTO trazados (codigo, nombre, comuna, color, tarifa, activo) VALUES (?, ?, ?, ?, ?, ?) RETURNING id').get(
      codigo, nombre, comuna, color, tarifa, activo ? 1 : 0,
    );
    await guardarGeometria(nuevo, puntos, paraderos);
    return nuevo;
  });
  cache.set(id, await cargar(id));
  return obtenerTrazado(id);
}

export async function actualizarTrazado(id, cambios) {
  await transaccion(async () => {
    const actual = await sql('SELECT id FROM trazados WHERE id = ?').get(id);
    if (!actual) throw noEncontrado('El trazado');
    if (cambios.codigo && (await sql('SELECT 1 FROM trazados WHERE codigo = ? AND id <> ?').get(cambios.codigo, id))) {
      throw conflicto('Ya existe un trazado con ese código', 'codigo_duplicado');
    }
    const previo = await cargar(id);
    const nuevo = { ...previo, ...cambios };
    await sql('UPDATE trazados SET codigo = ?, nombre = ?, comuna = ?, color = ?, tarifa = ?, activo = ? WHERE id = ?').run(
      nuevo.codigo, nuevo.nombre, nuevo.comuna, nuevo.color, nuevo.tarifa, nuevo.activo ? 1 : 0, id,
    );
    if (cambios.puntos) {
      if (await sql('SELECT 1 FROM turnos WHERE trazado_id = ? AND fin IS NULL').get(id)) {
        throw conflicto('No se puede cambiar el recorrido mientras hay colectivos en turno', 'trazado_en_uso');
      }
      await guardarGeometria(id, cambios.puntos, cambios.paraderos ?? previo.paraderos);
    }
  });
  cache.set(id, await cargar(id));
  return obtenerTrazado(id);
}

export async function eliminarTrazado(id) {
  await transaccion(async () => {
    if (!(await sql('SELECT 1 FROM trazados WHERE id = ?').get(id))) throw noEncontrado('El trazado');
    if (await sql('SELECT 1 FROM vehiculos WHERE trazado_id = ?').get(id)) {
      throw conflicto('El trazado tiene vehículos asignados. Reasígnalos o desactívalo.', 'trazado_en_uso');
    }
    if (await sql('SELECT 1 FROM turnos WHERE trazado_id = ?').get(id)) {
      throw conflicto('El trazado tiene historial de turnos. Desactívalo en lugar de eliminarlo.', 'trazado_con_historial');
    }
    await sql('DELETE FROM trazados WHERE id = ?').run(id);
  });
  cache.delete(id);
}

export const limpiarCacheTrazados = () => cache.clear();
