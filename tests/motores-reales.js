/**
 * Corre las mismas pruebas de integración contra motores REALES: PostgreSQL y MongoDB.
 *
 *   npm run test:motores
 *
 * Levanta un PostgreSQL 17 portátil (binarios del paquete embedded-postgres) y un MongoDB en
 * puertos y carpetas temporales, sin tocar otras bases del computador. MongoDB debe estar
 * instalado (https://www.mongodb.com/try/download/community) o indicarse con la variable MONGOD.
 * Al terminar apaga ambos y borra las carpetas temporales.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PUERTO_PG = 54329;
const PUERTO_MONGO = 27117;
const CLAVE = 'solo-pruebas-locales';

const raiz = fileURLToPath(new URL('..', import.meta.url));
const binPg = join(raiz, 'node_modules', '@embedded-postgres', 'windows-x64', 'native', 'bin');

function buscarMongod() {
  if (process.env.MONGOD) return process.env.MONGOD;
  const base = 'C:/Program Files/MongoDB/Server';
  if (existsSync(base)) {
    for (const version of readdirSync(base).sort().reverse()) {
      const ruta = join(base, version, 'bin', 'mongod.exe');
      if (existsSync(ruta)) return ruta;
    }
  }
  return 'mongod';
}

function ejecutar(programa, args) {
  const r = spawnSync(join(binPg, programa), args, { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`${programa} falló: ${r.stderr || r.stdout}`);
  return r.stdout;
}

const carpetaPg = mkdtempSync(join(tmpdir(), 'conatacoch-pg-'));
const datosPg = join(carpetaPg, 'datos');
const carpetaMongo = mkdtempSync(join(tmpdir(), 'conatacoch-mongo-'));
let mongod;
let pgIniciado = false;
let codigo = 1;
try {
  console.log('Iniciando PostgreSQL 17...');
  const archivoClave = join(carpetaPg, 'clave.txt');
  writeFileSync(archivoClave, CLAVE);
  ejecutar('initdb.exe', ['-D', datosPg, '-U', 'conatacoch', '--auth=scram-sha-256', `--pwfile=${archivoClave}`, '-E', 'UTF8', '--locale=C']);
  // pg_ctl inicia el servidor con un token sin privilegios aunque la terminal sea de administrador.
  // Sin tuberías (stdio 'ignore'): el servidor queda corriendo y no debe retener la salida.
  const inicio = spawnSync(join(binPg, 'pg_ctl.exe'), ['-D', datosPg, '-o', `-p ${PUERTO_PG} -c listen_addresses=127.0.0.1`, '-l', join(carpetaPg, 'registro.log'), '-w', '-t', '60', 'start'], { stdio: 'ignore' });
  if (inicio.status !== 0) throw new Error('PostgreSQL no pudo iniciar (revisa registro.log)');
  pgIniciado = true;

  const { default: pg } = await import('pg');
  const admin = new pg.Client({ connectionString: `postgres://conatacoch:${CLAVE}@127.0.0.1:${PUERTO_PG}/postgres` });
  await admin.connect();
  await admin.query('CREATE DATABASE conatacoch_pruebas');
  await admin.end();

  console.log('Iniciando MongoDB...');
  mongod = spawn(buscarMongod(), ['--port', String(PUERTO_MONGO), '--dbpath', carpetaMongo, '--bind_ip', '127.0.0.1', '--quiet'], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 2500));

  const entorno = {
    ...process.env,
    DATABASE_URL: `postgres://conatacoch:${CLAVE}@127.0.0.1:${PUERTO_PG}/conatacoch_pruebas`,
    DATABASE_SSL: 'false', // local: en la nube la conexión va siempre cifrada
    MONGODB_URI: `mongodb://127.0.0.1:${PUERTO_MONGO}`,
    MONGODB_BASE: 'conatacoch_pruebas',
  };
  const archivos = process.argv.slice(2).length ? process.argv.slice(2) : ['tests/integration/*.test.js'];
  console.log('Corriendo las pruebas de integración contra PostgreSQL y MongoDB...\n');
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--test', '--test-concurrency=1', ...archivos], { stdio: 'inherit', env: entorno });
  codigo = r.status ?? 1;
} catch (error) {
  console.error(error.message);
} finally {
  mongod?.kill();
  if (pgIniciado) spawnSync(join(binPg, 'pg_ctl.exe'), ['-D', datosPg, '-m', 'fast', '-w', 'stop'], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 800));
  for (const c of [carpetaPg, carpetaMongo]) rmSync(c, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(codigo);
