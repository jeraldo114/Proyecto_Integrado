/**
 * Pruebas de integración: operación con GPS real (producción, sin simulador).
 * El conductor inicia turno con el GPS del teléfono y el pasajero solo lo ve cuando hay
 * una posición real; la primera posición se acepta aunque esté lejos del inicio del trazado.
 */
import { prepararApp, entrar, cliente, CUENTAS_DEMO, vehiculoDe } from '../ayuda/app.js';
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { obtenerTrazado } from '../../src/services/trazados.js';

let conductor;
let pasajero;
let vehiculo;
let trazado;
before(async () => {
  const app = await prepararApp();
  conductor = cliente(app, await entrar(app, CUENTAS_DEMO.conductor));
  pasajero = cliente(app, await entrar(app, CUENTAS_DEMO.pasajero));
  vehiculo = await vehiculoDe(CUENTAS_DEMO.conductor);
  trazado = obtenerTrazado(vehiculo.trazado_id);
});

const enFlota = async () => (await pasajero.get(`/trazados/${trazado.id}/flota`)).body.vehiculos.find((v) => v.patente === vehiculo.patente);

describe('Turno con GPS real del teléfono', () => {
  test('al iniciar con GPS, el colectivo no aparece hasta enviar su primera posición', async () => {
    const res = await conductor.post('/turno/iniciar', { origen: 'gps' });
    assert.equal(res.status, 201);
    assert.equal(await enFlota(), undefined, 'no debe mostrarse en el inicio del trazado sin una posición real');
  });

  test('informar cupos antes de la primera posición no lo hace aparecer', async () => {
    assert.equal((await conductor.put('/turno/cupos', { cupos: 3 })).status, 200);
    assert.equal(await enFlota(), undefined);
  });

  test('la primera posición se acepta aunque esté lejos del inicio del recorrido', async () => {
    const final = trazado.puntos.at(-1); // el otro extremo del trazado, a kilómetros del inicio
    const res = await conductor.post('/turno/ubicacion', { lat: final.lat, lng: final.lng, precision_m: 8 });
    assert.equal(res.status, 200);
    assert.equal(res.body.rechazado, false);
    const visible = await enFlota();
    assert.ok(visible, 'con una posición real ya aparece en el mapa');
    assert.equal(visible.cupos, 3, 'con los cupos que había informado');
  });

  test('desde ahí, un salto imposible se rechaza (control anti GPS falso)', async () => {
    const inicio = trazado.puntos[0];
    const res = await conductor.post('/turno/ubicacion', { lat: inicio.lat, lng: inicio.lng });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.codigo, 'posicion_sospechosa');
  });

  test('al terminar el turno desaparece de inmediato', async () => {
    assert.equal((await conductor.post('/turno/finalizar')).status, 200);
    assert.equal(await enFlota(), undefined);
  });
});
