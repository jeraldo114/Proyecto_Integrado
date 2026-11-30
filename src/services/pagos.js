/**
 * Billetera y pagos. Cada pago es UNA transacción ACID:
 * descuenta al pasajero, abona al conductor y deja el registro, todo o nada.
 * La base rechaza saldos negativos (CHECK) aunque el código fallara.
 *
 * Alcance del prototipo: la recarga simula la respuesta de una pasarela certificada.
 * La plataforma nunca recibe ni guarda datos de tarjetas (PCI-DSS: se delega al adquirente).
 */
import { sql, transaccion, ahoraIso, esErrorDeRestriccion } from '../db/sql.js';
import { config } from '../config.js';
import { conflicto, invalido, noEncontrado, ErrorHttp } from '../middleware/errores.js';

const saldoDe = async (usuarioId) => (await sql('SELECT saldo FROM billeteras WHERE usuario_id = ?').get(usuarioId))?.saldo;

/**
 * Mueve dinero en una sola instrucción atómica: el saldo se suma o se descuenta solo si
 * alcanza. Así dos pagos simultáneos nunca pueden gastar el mismo dinero, en SQLite y en
 * PostgreSQL por igual (la fila queda bloqueada mientras se actualiza).
 */
async function mover(usuarioId, tipo, monto, pagoId = null) {
  const fila = await sql('UPDATE billeteras SET saldo = saldo + ?, actualizado_en = ? WHERE usuario_id = ? AND saldo + ? >= 0 RETURNING saldo').get(
    monto, ahoraIso(), usuarioId, monto,
  );
  if (!fila) {
    if ((await saldoDe(usuarioId)) === undefined) throw noEncontrado('La billetera');
    throw new ErrorHttp(402, 'saldo_insuficiente', 'No tienes saldo suficiente. Recarga tu billetera.');
  }
  await sql('INSERT INTO movimientos (usuario_id, tipo, monto, saldo_resultante, pago_id) VALUES (?, ?, ?, ?, ?)').run(usuarioId, tipo, monto, fila.saldo, pagoId);
  return fila.saldo;
}

export async function crearBilletera(usuarioId, saldoInicial = 0) {
  await sql('INSERT INTO billeteras (usuario_id, saldo) VALUES (?, 0)').run(usuarioId);
  if (saldoInicial > 0) await mover(usuarioId, 'recarga', saldoInicial);
}

export async function verBilletera(usuarioId) {
  const saldo = await saldoDe(usuarioId);
  if (saldo === undefined) throw noEncontrado('La billetera');
  const movimientos = await sql(
    `SELECT m.id, m.tipo, m.monto, m.saldo_resultante, m.creado_en, v.patente, t.codigo AS trazado
       FROM movimientos m
       LEFT JOIN pagos p ON p.id = m.pago_id
       LEFT JOIN vehiculos v ON v.id = p.vehiculo_id
       LEFT JOIN trazados t ON t.id = p.trazado_id
      WHERE m.usuario_id = ? ORDER BY m.id DESC LIMIT 30`,
  ).all(usuarioId);
  return { saldo, movimientos };
}

/** Recarga de saldo (simulación de pasarela aprobada). */
export async function recargar(usuarioId, monto) {
  const { recargaMinima, recargaMaxima } = config.negocio;
  if (!Number.isInteger(monto) || monto < recargaMinima || monto > recargaMaxima) {
    throw invalido(`La recarga debe estar entre $${recargaMinima} y $${recargaMaxima}`);
  }
  return transaccion(async () => ({ saldo: await mover(usuarioId, 'recarga', monto) }));
}

/**
 * Pago de un pasaje. `codigo` es la llave de idempotencia que genera la app:
 * si la red falla y la app reintenta, el pasajero no paga dos veces.
 */
async function pagoPrevio(codigo, pasajeroId) {
  const previo = await sql('SELECT id, monto, pasajero_id, creado_en FROM pagos WHERE codigo = ?').get(codigo);
  if (!previo) return null;
  if (previo.pasajero_id !== pasajeroId) throw conflicto('Código de pago ya utilizado', 'codigo_duplicado');
  return { pago: previo, saldo: await saldoDe(pasajeroId), repetido: true };
}

export async function pagarPasaje({ pasajeroId, vehiculoId, codigo }) {
  try {
    return await transaccion(() => cobrar({ pasajeroId, vehiculoId, codigo }));
  } catch (error) {
    // Dos reintentos del mismo pago al mismo tiempo: el segundo choca con el código único
    // y devuelve el pago que ya quedó hecho, sin cobrar otra vez.
    if (esErrorDeRestriccion(error, 'pagos.codigo')) {
      const previo = await pagoPrevio(codigo, pasajeroId);
      if (previo) return previo;
    }
    throw error;
  }
}

async function cobrar({ pasajeroId, vehiculoId, codigo }) {
  {
    const previo = await pagoPrevio(codigo, pasajeroId);
    if (previo) return previo;

    const turno = await sql(
      `SELECT tu.id, tu.conductor_id, tu.trazado_id, t.tarifa, v.patente, v.estado
         FROM turnos tu
         JOIN vehiculos v ON v.id = tu.vehiculo_id
         JOIN trazados t ON t.id = tu.trazado_id
        WHERE tu.vehiculo_id = ? AND tu.fin IS NULL`,
    ).get(vehiculoId);
    if (!turno) {
      if (!(await sql('SELECT 1 FROM vehiculos WHERE id = ?').get(vehiculoId))) throw noEncontrado('El vehículo');
      throw conflicto('Ese colectivo no está en recorrido en este momento.', 'vehiculo_fuera_de_turno');
    }

    const { id: pagoId } = await sql(
      'INSERT INTO pagos (codigo, pasajero_id, conductor_id, vehiculo_id, trazado_id, turno_id, monto) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id',
    ).get(codigo, pasajeroId, turno.conductor_id, vehiculoId, turno.trazado_id, turno.id, turno.tarifa);

    const saldo = await mover(pasajeroId, 'pago', -turno.tarifa, pagoId); // falla con 402 si no alcanza => ROLLBACK
    await mover(turno.conductor_id, 'cobro', turno.tarifa, pagoId);

    return {
      pago: { id: pagoId, monto: turno.tarifa, patente: turno.patente, conductor_id: turno.conductor_id, creado_en: new Date().toISOString() },
      saldo,
      repetido: false,
    };
  }
}

export async function listarPagos({ usuario, limite = 50 }) {
  const base = `SELECT p.id, p.monto, p.creado_en, v.patente, t.codigo AS trazado,
                       up.nombre AS pasajero, uc.nombre AS conductor
                  FROM pagos p
                  JOIN vehiculos v ON v.id = p.vehiculo_id
                  JOIN trazados t ON t.id = p.trazado_id
                  JOIN usuarios up ON up.id = p.pasajero_id
                  JOIN usuarios uc ON uc.id = p.conductor_id`;
  if (usuario.rol === 'admin') return sql(`${base} ORDER BY p.id DESC LIMIT ?`).all(limite);
  const columna = usuario.rol === 'conductor' ? 'p.conductor_id' : 'p.pasajero_id';
  return sql(`${base} WHERE ${columna} = ? ORDER BY p.id DESC LIMIT ?`).all(usuario.id, limite);
}
