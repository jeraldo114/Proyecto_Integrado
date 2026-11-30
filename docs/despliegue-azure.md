# Despliegue en la nube: Azure + MongoDB Atlas

Esta guía deja la plataforma corriendo en internet, con bases de datos reales y sin simulaciones, usando solo servicios gratuitos para estudiantes. Se hace una vez, unos días antes de la evaluación. Tiempo estimado: 1 hora.

## Qué vamos a crear

| Pieza | Servicio | Costo |
| --- | --- | --- |
| La aplicación web (HTTPS) | Azure App Service, Linux, Node.js | Plan B1: se paga con el crédito de Azure for Students (USD 100). El plan F1 es gratis, pero solo acepta 5 conexiones en vivo y 60 minutos de CPU al día |
| Base relacional | Azure Database for PostgreSQL, servidor flexible B1ms | Gratis 12 meses: 750 horas al mes, 32 GB |
| Base documental | MongoDB Atlas, clúster Free (M0) | Gratis para siempre: 512 MB |
| Código | GitHub (repositorio del proyecto) | Gratis |

Antes de empezar, una advertencia: en Azure for Students cada suscripción solo puede crear recursos en algunas regiones. Revísalas en el portal, en **Directivas › Allowed resource deployment regions**, y usa la más cercana a Chile que aparezca. Lo ideal es **Brazil South**.

## 1. Activar Azure for Students

1. Entra a <https://azure.microsoft.com/free/students> y elige **Activar ahora**.
2. Inicia sesión con tu correo institucional de INACAP. Azure puede pedir una tarjeta solo para verificar identidad: con el crédito de estudiante no se cobra nada.
3. Al terminar, en el portal (<https://portal.azure.com>) aparece la suscripción **Azure for Students**.
4. Recomendado: en **Cost Management › Presupuestos**, crea un presupuesto de USD 20 con aviso por correo al 80 %.

## 2. Base relacional: Azure Database for PostgreSQL

1. En el portal, **Crear un recurso › Azure Database for PostgreSQL › Servidor flexible**.
2. Grupo de recursos: crea uno nuevo, `rg-conatacoch`.
3. Nombre del servidor: `conatacoch-pg-<tu-apellido>` (debe ser único en Azure).
4. Región: la permitida más cercana. Versión de PostgreSQL: **16** o **17**.
5. Carga de trabajo: **Desarrollo**. En **Proceso y almacenamiento** elige **Ampliable (Burstable), B1ms**, con **32 GB** de almacenamiento y el crecimiento automático **desactivado**. Así queda dentro de la oferta gratuita.
6. Autenticación: **solo PostgreSQL**. Usuario administrador `conatacoch` y una contraseña larga. Guárdala en un gestor de contraseñas.
7. Redes: **Acceso público**, y marca **Permitir el acceso público desde cualquier servicio de Azure**. Agrega también tu IP actual para poder revisar la base desde tu computador.
8. Crea el servidor (tarda unos 10 minutos). Después, en **Bases de datos**, crea una base llamada `conatacoch`.
9. En **Parámetros del servidor**, busca `ssl_min_protocol_version` y ponlo en `TLSv1.3`: la base solo aceptará conexiones cifradas con TLS 1.3.
10. La cadena de conexión queda así (reemplaza la contraseña; si tiene símbolos, escríbelos codificados para URL):

```
postgres://conatacoch:<CONTRASEÑA>@conatacoch-pg-<tu-apellido>.postgres.database.azure.com:5432/conatacoch?sslmode=require
```

No hay que crear tablas: la aplicación las crea sola la primera vez que se conecta.

## 3. Base documental: MongoDB Atlas

1. Crea una cuenta en <https://www.mongodb.com/cloud/atlas/register>.
2. **Create › Free**. Proveedor: Azure si aparece una región disponible; si no, AWS São Paulo (sa-east-1). Nombre: `conatacoch`.
3. **Database Access**: crea el usuario `conatacoch-app` con una contraseña larga y el rol **Read and write to any database**.
4. **Network Access**: agrega `0.0.0.0/0`. App Service no tiene una IP fija en el plan B1; el acceso igual exige usuario, contraseña y TLS.
5. **Connect › Drivers**: copia la cadena `mongodb+srv://conatacoch-app:<contraseña>@conatacoch.xxxxx.mongodb.net/?retryWrites=true&w=majority`.

## 4. La aplicación: Azure App Service

1. **Crear un recurso › Aplicación web**.
2. Grupo de recursos `rg-conatacoch`. Nombre: `conatacoch-<tu-apellido>`. La dirección final será `https://conatacoch-<tu-apellido>.azurewebsites.net`.
3. Publicar: **Código**. Pila de runtime: **Node 22 LTS** o una más nueva. Sistema operativo: **Linux**. Región: la misma de la base.
4. Plan: crea uno nuevo con **Basic B1**. Puedes volver a F1 después de la evaluación.
5. Crea la aplicación.

### Configuración (Variables de entorno)

En la aplicación web, **Configuración › Variables de entorno › Configuración de la aplicación**, agrega:

| Nombre | Valor |
| --- | --- |
| `NODE_ENV` | `production` |
| `DATABASE_URL` | la cadena del paso 2 |
| `MONGODB_URI` | la cadena del paso 3 |
| `MONGODB_BASE` | `conatacoch` |
| `JWT_SECRETO` | 64 caracteres aleatorios |
| `CLAVE_CIFRADO` | 64 caracteres hexadecimales |
| `CLAVE_INDICE` | 64 caracteres hexadecimales |
| `TZ` | `America/Santiago` (para que "hoy" sea el día chileno) |
| `SCM_DO_BUILD_DURING_DEPLOYMENT` | `true` |
| `NPM_CONFIG_PRODUCTION` | `true` (no instala las herramientas de prueba en el servidor) |

Para generar las tres claves, en tu computador:

```bash
node -e "const c=require('crypto');console.log('JWT_SECRETO='+c.randomBytes(48).toString('hex'));console.log('CLAVE_CIFRADO='+c.randomBytes(32).toString('hex'));console.log('CLAVE_INDICE='+c.randomBytes(32).toString('hex'))"
```

Guárdalas en un lugar seguro y no las cambies después: `CLAVE_CIFRADO` cifra los RUT, y si cambia, los RUT guardados quedan ilegibles.

### Configuración general

En **Configuración › Configuración general**:

- **Comando de inicio**: `npm start`
- **Sockets web**: Activado (lo usa el mapa en vivo).
- **Siempre activado**: Activado (evita que la app se duerma justo antes de presentar).
- **Solo HTTPS**: Activado. **Versión mínima de TLS de entrada**: 1.3 (lo exige el requerimiento REQ-NF02).

## 5. Publicar el código desde GitHub

1. En la aplicación web, **Centro de implementación › Origen: GitHub**.
2. Autoriza tu cuenta y elige el repositorio `Proyecto_Integrado`, rama `main`.
3. Guarda. Azure crea un flujo de GitHub Actions que publica cada cambio que se sube a `main`.
4. El primer despliegue tarda unos minutos. En el primer arranque la app crea las tablas, carga los 3 trazados de Puente Alto y los 3.169 recorridos del registro nacional; esto último puede tardar uno o dos minutos.
5. Comprueba que esté sana: `https://conatacoch-<tu-apellido>.azurewebsites.net/api/salud` debe responder `"estado":"ok"` y `"modo_demo":false`.

## 6. Crear las cuentas reales

En producción no existen cuentas de demostración ni colectivos simulados. Los datos son los que ustedes registren.

1. **Sindicato** (una vez). En la aplicación web, **Herramientas de desarrollo › SSH › Ir**, y en la consola:

```bash
cd /home/site/wwwroot && ADMIN_CLAVE='UnaClaveLarga2026' npm run crear-admin -- "Sindicato Puente Alto" sindicato@tu-correo.cl 12345678-5
```

   El comando muestra un enlace `otpauth://`. Agrégalo en Google Authenticator o Microsoft Authenticator del teléfono de quien administre: sin ese código de 6 dígitos no se puede entrar al panel.

2. **Conductores y vehículos**: el sindicato los registra y valida desde su panel. Cada conductor recibe una clave temporal.
3. **Pasajeros**: se registran solos desde la pantalla de acceso, con **Crear cuenta**.

## 7. El día de la evaluación

- Abran la app desde los teléfonos con datos móviles o con el wifi de la sala, en la dirección `https://…azurewebsites.net`.
- El conductor inicia turno y acepta el permiso de ubicación: el colectivo aparece en el mapa de los pasajeros con su posición real. Sin ese permiso, no aparece.
- Las recargas de saldo siguen siendo de prueba: conectar una pasarela de pago real exige un contrato con un proveedor (Transbank, Mercado Pago), que corresponde al piloto.

## Seguridad de esta configuración

| Protección | Cómo queda |
| --- | --- |
| Cifrado en tránsito | HTTPS obligatorio con TLS 1.3 en la app; TLS 1.3 hacia PostgreSQL y TLS hacia Atlas (`mongodb+srv`) |
| Secretos fuera del código | Claves y contraseñas solo en las variables de entorno de App Service; el repositorio no tiene `.env` |
| Acceso a las bases | Usuario y contraseña propios de la aplicación; PostgreSQL solo acepta servicios de Azure y las IP autorizadas |
| Respaldos | PostgreSQL guarda copias automáticas por 7 días y permite volver a un punto en el tiempo |
| Sin datos de prueba | En producción no se crean cuentas de demostración ni colectivos simulados |
| IP real del usuario | La app confía en el proxy de App Service para limitar intentos por usuario real (`trust proxy`) |

## Después de la evaluación

Para no gastar el crédito, vuelve el plan a **F1** o elimina el grupo de recursos `rg-conatacoch` completo (borra la app y la base de una vez). El clúster de Atlas es gratuito y puede quedarse.
