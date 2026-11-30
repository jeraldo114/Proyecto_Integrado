/**
 * Crea la cuenta del sindicato (administrador) con segundo factor obligatorio.
 * Se usa una vez en producción, donde no existen cuentas de demostración.
 *
 *   npm run crear-admin -- "Nombre del sindicato" correo@dominio.cl 12345678-9
 *
 * La contraseña se lee de la variable ADMIN_CLAVE (nunca como argumento, para que no quede en el
 * historial de la terminal). Al terminar muestra el enlace para registrar la cuenta en Google o
 * Microsoft Authenticator: sin ese código de 6 dígitos no se puede entrar al panel.
 */
import { iniciarSql, cerrarSql } from '../src/db/sql.js';
import { cerrarNosql } from '../src/db/nosql.js';
import { generarSecreto, uriOtpauth } from '../src/lib/totp.js';
import { validarRut, limpiarRut } from '../src/lib/rut.js';
import { crearUsuario } from '../src/services/usuarios.js';

const [nombre, correo, rut] = process.argv.slice(2);
const clave = process.env.ADMIN_CLAVE ?? '';
const salir = async (mensaje, codigo = 1) => {
  console.error(mensaje);
  await cerrarNosql();
  await cerrarSql();
  process.exit(codigo);
};

if (!nombre || !correo || !rut) await salir('Uso: ADMIN_CLAVE="..." npm run crear-admin -- "Nombre" correo@dominio.cl 12345678-9');
if (!validarRut(rut)) await salir('El RUT no es válido.');
if (clave.length < 10 || !/[A-Za-z]/.test(clave) || !/\d/.test(clave)) await salir('ADMIN_CLAVE debe tener al menos 10 caracteres, con letras y números.');

await iniciarSql();
const secreto = generarSecreto();
try {
  await crearUsuario({ nombre, email: correo.toLowerCase(), contrasena: clave, rol: 'admin', rut: limpiarRut(rut), mfaSecreto: secreto });
} catch (error) {
  await salir(`No se pudo crear la cuenta: ${error.message}`);
}
console.log('');
console.log(`  Cuenta del sindicato creada: ${correo.toLowerCase()}`);
console.log('  Registra este enlace en Google o Microsoft Authenticator (o escribe la clave a mano):');
console.log(`  ${uriOtpauth(secreto, correo.toLowerCase())}`);
console.log(`  Clave para escribir a mano: ${secreto}`);
console.log('  Guárdala ahora: no se vuelve a mostrar.');
console.log('');
await salir('', 0);
