/**
 * Base de datos NO ESTRUCTURADA (documental), con dos motores y la misma interfaz:
 *
 *  - MongoDB (producción, en la nube): se usa cuando existe la variable MONGODB_URI.
 *  - NeDB (desarrollo y pruebas): base documental embebida con la forma de consulta de MongoDB.
 *
 * Guarda documentos JSON de forma flexible y con escritura muy rápida:
 *  - telemetria_gps    posiciones y cupos de cada colectivo (alto volumen, vida corta)
 *  - auditoria         quién hizo qué (el detalle cambia según la acción)
 *  - retroalimentacion opiniones de usuarios con contexto libre del dispositivo
 *  - alertas_parada    pasajeros esperando en un paradero (expiran solas)
 */
import { mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { config } from '../config.js';

export const motorNosql = config.mongo.uri ? 'mongodb' : 'nedb';
const NOMBRES = { telemetria: 'telemetria_gps', auditoria: 'auditoria', retroalimentacion: 'retroalimentacion', alertasParada: 'alertas_parada' };

// ============================================================ MongoDB
let clienteMongo = null;
let baseMongo = null;
async function conectarMongo() {
  const { MongoClient } = await import('mongodb');
  clienteMongo = new MongoClient(config.mongo.uri, { maxPoolSize: 10, serverSelectionTimeoutMS: 10_000 }); // TLS lo exige la URI (Cosmos DB o Atlas)
  await clienteMongo.connect();
  baseMongo = clienteMongo.db(config.mongo.base);
}
const conexionMongo = motorNosql === 'mongodb' ? conectarMongo() : null;

/** Identificador como el de NeDB (16 caracteres): las rutas validan ese formato. */
const nuevoId = () => randomBytes(12).toString('base64url').replace(/[-_]/g, 'x').slice(0, 16);

/** Consulta encadenable: `await col.findAsync(q).sort({ ts: -1 }).limit(50)`. */
class Consulta {
  constructor(coleccion, filtro) {
    this.coleccion = coleccion;
    this.filtro = filtro;
    this.orden = null;
    this.tope = 0;
  }
  sort(orden) { this.orden = orden; return this; }
  limit(n) { this.tope = n; return this; }
  async ejecutar() {
    await conexionMongo;
    let cursor = baseMongo.collection(this.coleccion).find(this.filtro);
    if (this.orden) cursor = cursor.sort(this.orden);
    if (this.tope) cursor = cursor.limit(this.tope);
    return cursor.toArray();
  }
  then(resolver, rechazar) { return this.ejecutar().then(resolver, rechazar); }
}

/** Colección MongoDB con los mismos métodos que usa la aplicación con NeDB. */
function coleccionMongo(nombre) {
  const col = async () => (await conexionMongo, baseMongo.collection(nombre));
  return {
    async insertAsync(docs) {
      const lista = (Array.isArray(docs) ? docs : [docs]).map((d) => ({ _id: nuevoId(), ...d }));
      await (await col()).insertMany(lista);
      return Array.isArray(docs) ? lista : lista[0];
    },
    findAsync: (filtro = {}) => new Consulta(nombre, filtro),
    async findOneAsync(filtro = {}) { return (await col()).findOne(filtro); },
    async countAsync(filtro = {}) { return (await col()).countDocuments(filtro); },
    async removeAsync(filtro = {}, { multi = false } = {}) {
      const r = multi ? await (await col()).deleteMany(filtro) : await (await col()).deleteOne(filtro);
      return r.deletedCount;
    },
    async updateAsync(filtro, cambios, { multi = false } = {}) {
      const r = multi ? await (await col()).updateMany(filtro, cambios) : await (await col()).updateOne(filtro, cambios);
      return { numAffected: r.matchedCount };
    },
    async ensureIndexAsync({ fieldName, expireAfterSeconds, unique }) {
      const opciones = {};
      if (expireAfterSeconds !== undefined) opciones.expireAfterSeconds = expireAfterSeconds; // TTL nativo de MongoDB
      if (unique) opciones.unique = true;
      try {
        return await (await col()).createIndex({ [fieldName]: 1 }, opciones);
      } catch (e) {
        // Azure Cosmos DB for MongoDB solo acepta TTL sobre su campo interno _ts. Ahí el índice
        // queda normal y los documentos vencidos los borra purgarVencidosNosql (cada 10 minutos).
        if (expireAfterSeconds === undefined) throw e;
        console.warn(`[nosql] ${nombre}.${fieldName}: el motor no acepta este índice TTL; se usará la limpieza periódica`);
        delete opciones.expireAfterSeconds;
        return (await col()).createIndex({ [fieldName]: 1 }, opciones);
      }
    },
    async indiceGeografico(campo) { return (await col()).createIndex({ [campo]: '2dsphere' }); },
  };
}

// ============================================================ NeDB
let Datastore = null;
if (motorNosql === 'nedb') ({ default: Datastore } = await import('@seald-io/nedb'));
const carpeta = join(config.dirDatos, 'nosql');
if (motorNosql === 'nedb' && !config.esPrueba) mkdirSync(carpeta, { recursive: true });

function coleccionNedb(nombre) {
  const opciones = config.esPrueba
    ? { inMemoryOnly: true }
    : { filename: join(carpeta, `${nombre}.db`), autoload: true, timestampData: false };
  const almacen = new Datastore(opciones);
  if (!config.esPrueba) almacen.setAutocompactionInterval(5 * 60 * 1000);
  almacen.indiceGeografico = async () => {}; // NeDB no tiene índices geográficos
  return almacen;
}

const crear = motorNosql === 'mongodb' ? coleccionMongo : coleccionNedb;
export const telemetria = crear(NOMBRES.telemetria);
export const auditoria = crear(NOMBRES.auditoria);
export const retroalimentacion = crear(NOMBRES.retroalimentacion);
export const alertasParada = crear(NOMBRES.alertasParada);

/** Índices. Los TTL borran solos los documentos antiguos: no se guarda historial de más. */
export const nosqlLista = Promise.all([
  telemetria.ensureIndexAsync({ fieldName: 'ts', expireAfterSeconds: config.tiempoReal.retencionTelemetriaHoras * 3600 }),
  telemetria.ensureIndexAsync({ fieldName: 'patente' }),
  telemetria.ensureIndexAsync({ fieldName: 'turno_id' }),
  telemetria.indiceGeografico('ubicacion'),
  auditoria.ensureIndexAsync({ fieldName: 'ts' }),
  retroalimentacion.ensureIndexAsync({ fieldName: 'ts' }),
  alertasParada.ensureIndexAsync({ fieldName: 'ts', expireAfterSeconds: config.tiempoReal.minutosAlertaParada * 60 }),
  alertasParada.ensureIndexAsync({ fieldName: 'trazado_id' }),
]);

/**
 * Borra los documentos que superaron su plazo de retención (minimización de datos).
 * MongoDB ya lo hace solo con sus índices TTL; NeDB y Cosmos DB lo necesitan explícitamente.
 */
export async function purgarVencidosNosql(ahora = Date.now()) {
  const limiteTelemetria = new Date(ahora - config.tiempoReal.retencionTelemetriaHoras * 3600 * 1000);
  const limiteAlertas = new Date(ahora - config.tiempoReal.minutosAlertaParada * 60 * 1000);
  const [posiciones, alertas] = await Promise.all([
    telemetria.removeAsync({ ts: { $lt: limiteTelemetria } }, { multi: true }),
    alertasParada.removeAsync({ ts: { $lt: limiteAlertas } }, { multi: true }),
  ]);
  return { posiciones, alertas };
}

/** Cierra conexiones y tareas en segundo plano para un apagado limpio. */
export async function cerrarNosql() {
  if (clienteMongo) await clienteMongo.close();
  if (motorNosql === 'nedb') for (const c of [telemetria, auditoria, retroalimentacion, alertasParada]) c.stopAutocompaction();
}
