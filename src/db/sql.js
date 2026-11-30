/**
 * Base de datos ESTRUCTURADA (relacional), con dos motores y la misma interfaz:
 *
 *  - PostgreSQL (producción, en la nube): se usa cuando existe la variable DATABASE_URL.
 *  - SQLite (desarrollo y pruebas automáticas): un archivo local, sin instalar nada.
 *
 * Todas las consultas usan parámetros: nunca se concatena texto del usuario dentro del SQL
 * (mitigación de inyección, OWASP A03). Los servicios escriben SQL estándar con "?" y esta
 * capa lo adapta a cada motor ("$1, $2…" en PostgreSQL).
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../config.js';

const aqui = dirname(fileURLToPath(import.meta.url));
export const motor = config.baseDatos.url ? 'postgres' : 'sqlite';
const contexto = new AsyncLocalStorage(); // la transacción en curso, si la hay

// ============================================================ SQLite
let sqlite = null;
async function abrirSqlite() {
  const { DatabaseSync } = await import('node:sqlite');
  if (config.esPrueba) sqlite = new DatabaseSync(':memory:');
  else {
    mkdirSync(config.dirDatos, { recursive: true });
    sqlite = new DatabaseSync(join(config.dirDatos, 'conatacoch.sqlite'));
  }
  sqlite.exec('PRAGMA foreign_keys = ON;');
  if (!config.esPrueba) sqlite.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  sqlite.exec(readFileSync(join(aqui, 'schema.sql'), 'utf8'));
}

// SQLite tiene una sola conexión: mientras una transacción está abierta, las consultas de
// otras solicitudes esperan a que termine (igual que el bloqueo de escritura del motor).
let candado = Promise.resolve();
const sentencias = new Map();
function preparada(texto) {
  let s = sentencias.get(texto);
  if (!s) {
    s = sqlite.prepare(texto);
    sentencias.set(texto, s);
  }
  return s;
}

// ============================================================ PostgreSQL
let pool = null;
async function abrirPostgres() {
  const { default: pg } = await import('pg');
  // Tipos: los conteos (BIGINT) y las fechas vuelven como número y texto ISO, igual que en SQLite.
  pg.types.setTypeParser(20, (v) => Number(v)); // int8
  pg.types.setTypeParser(1700, (v) => Number(v)); // numeric
  pg.types.setTypeParser(1184, (v) => new Date(v).toISOString()); // timestamptz
  pool = new pg.Pool({
    connectionString: config.baseDatos.url,
    ssl: config.baseDatos.ssl ? { rejectUnauthorized: true } : false, // cifrado en tránsito (TLS)
    max: config.baseDatos.conexiones,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
  pool.on('error', (e) => console.error('[postgres]', e.message));
  const { rows } = await pool.query("SELECT to_regclass('public.usuarios') AS existe");
  if (!rows[0].existe) await pool.query(readFileSync(join(aqui, 'schema.postgres.sql'), 'utf8'));
}

/** "?" -> "$1, $2…" (ninguna consulta del proyecto usa "?" dentro de un texto literal). */
const aPostgres = (texto) => {
  let n = 0;
  return texto.replace(/\?/g, () => `$${++n}`);
};

// ============================================================ Interfaz común

let lista = null;
/** Abre la base elegida y crea sus tablas si no existen. Se llama una vez al arrancar. */
export function iniciarSql() {
  lista ??= motor === 'postgres' ? abrirPostgres() : abrirSqlite();
  return lista;
}

/**
 * Sentencia con parámetros: `await sql('SELECT … WHERE id = ?').get(id)`.
 *   get(...)  -> primera fila o undefined
 *   all(...)  -> todas las filas
 *   run(...)  -> { cambios } (para INSERT con id use "RETURNING id" y get)
 */
export function sql(texto) {
  if (motor === 'postgres') {
    const textoPg = aPostgres(texto);
    const consultar = async (params) => {
      await iniciarSql();
      const cliente = contexto.getStore()?.cliente ?? pool;
      return cliente.query(textoPg, params);
    };
    return {
      get: async (...p) => (await consultar(p)).rows[0],
      all: async (...p) => (await consultar(p)).rows,
      run: async (...p) => ({ cambios: (await consultar(p)).rowCount }),
    };
  }
  const esperar = async () => {
    await iniciarSql();
    if (!contexto.getStore()) await candado;
  };
  return {
    get: async (...p) => (await esperar(), preparada(texto).get(...p)),
    all: async (...p) => (await esperar(), preparada(texto).all(...p)),
    run: async (...p) => (await esperar(), { cambios: preparada(texto).run(...p).changes }),
  };
}

/** Varias sentencias sin parámetros (esquemas, limpieza). */
export async function ejecutar(texto) {
  await iniciarSql();
  if (motor === 'postgres') return (contexto.getStore()?.cliente ?? pool).query(texto);
  if (!contexto.getStore()) await candado;
  return sqlite.exec(texto);
}

/**
 * Ejecuta `fn` dentro de una transacción ACID: o se aplican todos los cambios o ninguno.
 * Las consultas que `fn` haga con sql() quedan dentro de la misma transacción.
 */
export async function transaccion(fn) {
  await iniciarSql();
  if (contexto.getStore()) return fn(); // ya estamos dentro de una

  if (motor === 'postgres') {
    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');
      const resultado = await contexto.run({ cliente }, fn);
      await cliente.query('COMMIT');
      return resultado;
    } catch (error) {
      await cliente.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      cliente.release();
    }
  }

  const anterior = candado;
  let soltar;
  candado = new Promise((r) => (soltar = r));
  await anterior;
  sqlite.exec('BEGIN IMMEDIATE'); // toma el bloqueo de escritura al inicio
  try {
    const resultado = await contexto.run({ sqlite: true }, fn);
    sqlite.exec('COMMIT');
    return resultado;
  } catch (error) {
    sqlite.exec('ROLLBACK');
    throw error;
  } finally {
    soltar();
  }
}

/** Borra todos los datos operativos (datos de demostración y pruebas). El registro RNT no se toca. */
export async function vaciarTablasOperativas() {
  const tablas = ['movimientos', 'pagos', 'billeteras', 'turnos', 'refresh_tokens', 'vehiculos', 'paraderos', 'puntos_trazado', 'trazados', 'usuarios'];
  if (motor === 'postgres') return ejecutar(`TRUNCATE ${tablas.join(', ')} RESTART IDENTITY CASCADE`);
  await ejecutar(`${tablas.map((t) => `DELETE FROM ${t};`).join(' ')} DELETE FROM sqlite_sequence WHERE name IN (${tablas.map((t) => `'${t}'`).join(', ')});`);
}

/** Cierra la conexión (apagado ordenado del servidor). */
export async function cerrarSql() {
  if (pool) await pool.end();
  if (sqlite) sqlite.close();
}

export const ahoraIso = () => new Date().toISOString();

/**
 * ¿El error es una restricción de la base? `objetivo` puede ser "tabla.columna" o un tipo
 * (UNIQUE, CHECK, FOREIGN KEY). Funciona con los mensajes de SQLite y los códigos de PostgreSQL.
 */
export function esErrorDeRestriccion(error, objetivo) {
  if (!error) return false;
  const CODIGOS_PG = { 23505: 'UNIQUE', 23503: 'FOREIGN KEY', 23514: 'CHECK', 23502: 'NOT NULL' };
  let descripcion;
  if (CODIGOS_PG[error.code]) {
    const columnas = /Key \(([^)]+)\)/.exec(error.detail ?? '')?.[1]?.split(', ') ?? (error.column ? [error.column] : []);
    descripcion = `${CODIGOS_PG[error.code]} constraint failed: ${columnas.map((c) => `${error.table}.${c}`).join(', ')} ${error.constraint ?? ''}`;
  } else {
    descripcion = String(error.message ?? '');
    if (!descripcion.includes('constraint failed')) return false;
  }
  return objetivo ? descripcion.toUpperCase().includes(objetivo.toUpperCase()) : true;
}
