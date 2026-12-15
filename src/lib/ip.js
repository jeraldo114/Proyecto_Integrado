/**
 * IP real del usuario. Azure App Service la entrega en X-Forwarded-For junto con el puerto
 * ("200.1.2.3:51234"). Si no se quita, cada conexión nueva parece un usuario distinto y el
 * límite de intentos de inicio de sesión deja de frenar a nadie.
 */
export function ipCliente(req) {
  const ip = req?.ip ?? '';
  const v4 = /^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/.exec(ip);
  if (v4) return v4[1];
  const v6 = /^\[([0-9a-f:.]+)\]:\d+$/i.exec(ip);
  if (v6) return v6[1];
  return ip;
}
