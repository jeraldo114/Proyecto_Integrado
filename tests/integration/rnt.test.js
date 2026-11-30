/**
 * Pruebas de integración: recorridos autorizados del Registro Nacional de Servicios de
 * Transporte Público (Excel entregado por la docente, corte julio 2026).
 */
import { prepararApp, entrar, cliente, CUENTAS_DEMO } from '../ayuda/app.js';
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { sql, motor } from '../../src/db/sql.js';
import { cargarRnt, normalizarBusqueda } from '../../src/services/rnt.js';

let app;
let pasajero;
let sindicato;
let conductor;
before(async () => {
  app = await prepararApp();
  (await cargarRnt());
  pasajero = cliente(app, await entrar(app, CUENTAS_DEMO.pasajero));
  sindicato = cliente(app, await entrar(app, CUENTAS_DEMO.admin));
  conductor = cliente(app, await entrar(app, CUENTAS_DEMO.conductor));
});

describe('Carga del registro en la base relacional', () => {
  test('se cargan los 1.617 servicios, 3.169 recorridos y 122.904 tramos de calle del Excel', async () => {
    const fila = (await sql(`SELECT (SELECT COUNT(*) FROM servicios_rnt) AS s, (SELECT COUNT(*) FROM recorridos_rnt) AS r, (SELECT COUNT(*) FROM calles_rnt) AS c`).get());
    assert.deepEqual({ ...fila }, { s: 1617, r: 3169, c: 122904 });
  });

  test('cargar dos veces no duplica nada (la carga es idempotente)', async () => {
    const resumen = (await cargarRnt());
    assert.equal(resumen.recorridos, 3169);
    assert.equal(resumen.tramos, 122904);
  });

  test('cubre las 16 regiones del país', async () => {
    const res = await pasajero.get('/rnt/resumen');
    assert.equal(res.status, 200);
    assert.equal(res.body.regiones.length, 16);
    assert.equal(res.body.regiones.find((r) => r.region === 13).nombre, 'Metropolitana');
    assert.match(res.body.fuente, /julio 2026/);
  });

  test('no guarda datos personales: solo hay datos del servicio y del recorrido', async () => {
    const columnas = [];
    for (const t of ['servicios_rnt', 'recorridos_rnt', 'calles_rnt']) {
      const filas = motor === 'postgres'
        ? await sql('SELECT column_name AS name FROM information_schema.columns WHERE table_name = ?').all(t)
        : await sql(`PRAGMA table_info(${t})`).all();
      columnas.push(...filas.map((c) => c.name));
    }
    for (const prohibida of ['rut', 'nombre_responsable', 'telefono', 'email', 'domicilio', 'nombre_conductor']) {
      assert.ok(!columnas.includes(prohibida), `no debería existir la columna ${prohibida}`);
    }
  });

  test('las Ñ que el Excel traía como "?" quedan corregidas', async () => {
    assert.equal((await sql("SELECT COUNT(*) AS n FROM calles_rnt WHERE calle LIKE '%?%' OR comuna LIKE '%?%'").get()).n, 0);
    assert.ok((await sql("SELECT COUNT(*) AS n FROM calles_rnt WHERE comuna = 'Ñuñoa'").get()).n > 0);
    assert.ok((await sql("SELECT COUNT(*) AS n FROM calles_rnt WHERE calle = 'VICUÑA MACKENNA'").get()).n > 0);
  });

  test('la base impide un sentido inválido o un orden repetido (CHECK y UNIQUE)', async () => {
    const recorrido = (await sql('SELECT id FROM recorridos_rnt LIMIT 1').get()).id;
    await assert.rejects(async () => sql("INSERT INTO calles_rnt (recorrido_id, orden, sentido, calle, calle_busqueda, comuna) VALUES (?, 9999, 'DIAGONAL', 'X', 'X', 'Y')").run(recorrido), /check/i);
    await assert.rejects(async () => sql("INSERT INTO calles_rnt (recorrido_id, orden, sentido, calle, calle_busqueda, comuna) VALUES (?, 1, 'IDA', 'X', 'X', 'Y')").run(recorrido), /unique/i);
  });
});

describe('Búsqueda de recorridos autorizados', () => {
  test('Puente Alto: 77 recorridos de taxi colectivo, paginados de a 20', async () => {
    const res = await pasajero.get('/rnt/recorridos?region=13&comuna=Puente%20Alto');
    assert.equal(res.status, 200);
    assert.equal(res.body.total, 77);
    assert.equal(res.body.recorridos.length, 20);
    assert.equal(res.body.paginas, 4);
    for (const r of res.body.recorridos) assert.equal(r.region, 13);
  });

  test('la última página trae el resto', async () => {
    const res = await pasajero.get('/rnt/recorridos?region=13&comuna=Puente%20Alto&pagina=4');
    assert.equal(res.body.recorridos.length, 17);
  });

  test('por calle: sin importar mayúsculas ni tildes', async () => {
    const a = await pasajero.get('/rnt/recorridos?calle=concha%20y%20toro');
    const b = await pasajero.get(`/rnt/recorridos?calle=${encodeURIComponent('CONCHA Y TORO')}`);
    assert.ok(a.body.total > 0);
    assert.equal(a.body.total, b.body.total);
    assert.equal(normalizarBusqueda('  José   Peña '), 'JOSE PEÑA');
  });

  test('por folio: el servicio 234001 de Puente Alto, con su línea y flota', async () => {
    const res = await pasajero.get('/rnt/recorridos?folio=234001&region=13');
    assert.equal(res.body.total, 1);
    const r = res.body.recorridos[0];
    assert.equal(r.linea, '4001');
    assert.equal(r.flota, 13);
    assert.equal(r.tramos, 21);
  });

  test('los comodines de SQL en la calle se buscan como texto, no como patrón', async () => {
    const res = await pasajero.get(`/rnt/recorridos?calle=${encodeURIComponent('%_%')}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.total, 0);
  });

  test('un intento de inyección SQL en la calle no rompe nada', async () => {
    const res = await pasajero.get(`/rnt/recorridos?calle=${encodeURIComponent("x' OR '1'='1")}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.total, 0);
    assert.equal((await sql('SELECT COUNT(*) AS n FROM recorridos_rnt').get()).n, 3169);
  });

  test('rechaza filtros inválidos (400): región 17, calle de 2 letras, página 0 o campos desconocidos', async () => {
    for (const q of ['region=17', 'calle=ab', 'pagina=0', 'folio=abc', 'tipo=METRO', 'orden=nombre']) {
      const res = await pasajero.get(`/rnt/recorridos?${q}`);
      assert.equal(res.status, 400, q);
    }
  });

  test('comunas de una región para el filtro, ordenadas y sin repetir', async () => {
    const res = await pasajero.get('/rnt/comunas?region=13');
    assert.equal(res.status, 200);
    assert.ok(res.body.comunas.includes('Puente Alto'));
    assert.deepEqual(res.body.comunas, [...new Set(res.body.comunas)].sort((a, b) => a.localeCompare(b, 'es')));
  });
});

describe('Detalle y acceso', () => {
  test('el detalle trae las calles de ida y de regreso en orden', async () => {
    const { body } = await pasajero.get('/rnt/recorridos?folio=234001&region=13');
    const res = await pasajero.get(`/rnt/recorridos/${body.recorridos[0].id}`);
    assert.equal(res.status, 200);
    const r = res.body.recorrido;
    assert.equal(r.ida.length + r.regreso.length, r.tramos);
    assert.equal(r.ida[0].calle, 'LOS LIRIOS');
    assert.equal(r.regreso.at(-1).calle, 'LOS LIRIOS');
    assert.ok(r.ida.every((c, i, a) => i === 0 || c.orden > a[i - 1].orden));
  });

  test('un recorrido inexistente responde 404 y un id no numérico 400', async () => {
    assert.equal((await pasajero.get('/rnt/recorridos/999999')).status, 404);
    assert.equal((await pasajero.get('/rnt/recorridos/abc')).status, 400);
  });

  test('lo pueden consultar pasajero, conductor y sindicato; sin sesión no (401)', async () => {
    for (const c of [pasajero, conductor, sindicato]) assert.equal((await c.get('/rnt/resumen')).status, 200);
    assert.equal((await cliente(app).get('/rnt/resumen')).status, 401);
  });
});
