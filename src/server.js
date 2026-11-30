/** Punto de entrada: levanta HTTP + WebSocket, restaura turnos y (solo en desarrollo) el simulador. */
import { createServer } from 'node:http';
import { config } from './config.js';
import { crearApp } from './app.js';
import { sql, motor, iniciarSql, cerrarSql } from './db/sql.js';
import { nosqlLista, cerrarNosql, purgarVencidosNosql, motorNosql } from './db/nosql.js';
import { sembrar, sembrarTrazados } from './db/seed.js';
import { iniciarTiempoReal } from './services/tiempoReal.js';
import { iniciarSimulador } from './services/simulador.js';
import { restaurarTurnosAbiertos } from './services/turnos.js';
import { purgarVencidos } from './services/sesiones.js';
import { cargarRnt, rntCargado } from './services/rnt.js';
import { cargarTrazados } from './services/trazados.js';

await iniciarSql();
await nosqlLista;

// Primer arranque con la base vacía.
if ((await sql('SELECT COUNT(*) AS n FROM trazados').get()).n === 0) {
  if (config.esProduccion) {
    // Producción: solo datos reales. Los trazados de Puente Alto sí; personas de ejemplo, no.
    console.log('Base de datos vacía: cargando los trazados de Puente Alto...');
    await sembrarTrazados();
  } else {
    console.log('Base de datos vacía: cargando datos de demostración...');
    await sembrar();
  }
}

// Recorridos autorizados del Registro Nacional de Transporte Público (se cargan una sola vez).
if (!(await rntCargado())) {
  console.log('Cargando el registro nacional de recorridos (puede tardar un minuto en la nube)...');
  const rnt = await cargarRnt();
  console.log(`Registro nacional cargado: ${rnt.recorridos} recorridos de taxi colectivo y ${rnt.tramos} tramos de calle.`);
}

await cargarTrazados();
const app = crearApp();
const servidor = createServer(app);
const tiempoReal = iniciarTiempoReal(servidor);

const restaurados = await restaurarTurnosAbiertos();
const simulador = config.tiempoReal.simulador ? await iniciarSimulador() : null;

// Limpieza periódica: sesiones vencidas y posiciones GPS fuera de su plazo de retención.
await purgarVencidosNosql();
const limpieza = setInterval(() => {
  purgarVencidos().catch((e) => console.error('[limpieza]', e.message));
  purgarVencidosNosql().catch((e) => console.error('[limpieza]', e.message));
}, 10 * 60 * 1000);
limpieza.unref();

// backlog: cola de conexiones entrantes en espera; amplia para absorber la hora punta.
servidor.listen({ port: config.puerto, backlog: 2048 }, async () => {
  const sinUsuarios = (await sql("SELECT COUNT(*) AS n FROM usuarios WHERE rol = 'admin'").get()).n === 0;
  console.log('');
  console.log('  Plataforma Digital Conatacoch');
  console.log(`  Entorno: ${config.entorno} · Base relacional: ${motor === 'postgres' ? 'PostgreSQL' : 'SQLite local'} · Base documental: ${motorNosql === 'mongodb' ? 'MongoDB' : 'NeDB local'}`);
  console.log(`  Escuchando en el puerto ${config.puerto}${config.esProduccion ? '' : `  ->  http://localhost:${config.puerto}`}`);
  console.log(`  Turnos restaurados: ${restaurados} · Simulador GPS: ${simulador ? 'activo (solo desarrollo)' : 'apagado'}`);
  if (sinUsuarios) console.log('  Aún no hay cuenta del sindicato: créala con  npm run crear-admin');
  else if (!config.esProduccion) console.log('  Cuentas de demostración: ver README.md · Código del administrador: npm run mfa');
  console.log('');
});

servidor.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`El puerto ${config.puerto} está ocupado. Cierra la otra ventana del servidor o cambia PUERTO en .env`);
    process.exit(1);
  }
  throw error;
});

function apagar() {
  console.log('\nCerrando...');
  simulador?.detener();
  clearInterval(limpieza);
  tiempoReal.cerrar();
  servidor.close(async () => {
    await cerrarNosql();
    await cerrarSql();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGINT', apagar);
process.on('SIGTERM', apagar);
