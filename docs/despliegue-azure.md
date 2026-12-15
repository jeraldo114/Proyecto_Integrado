# Despliegue en la nube: Azure

Esta guía deja la plataforma corriendo en internet, con bases de datos reales y sin simulaciones, todo dentro de una suscripción **Azure for Students**. Los recursos se crean con la CLI de Azure desde **Cloud Shell** (la terminal del portal), así no hay que instalar nada y las contraseñas se generan ahí mismo, sin pasar por el computador de nadie. Tiempo estimado: 30 minutos.

## Qué vamos a crear

| Pieza | Servicio | Costo |
| --- | --- | --- |
| La aplicación web (HTTPS) | Azure App Service, Linux, Node 22, plan B1 | Se paga con el crédito de Azure for Students (USD 100 por año) |
| Base relacional | Azure Database for PostgreSQL, servidor flexible B1ms, 32 GB | Gratis 12 meses: 750 horas al mes |
| Base documental | Azure Cosmos DB for MongoDB (RU), nivel gratuito | Gratis: 1000 RU/s y 25 GB |
| Código | GitHub (repositorio público del proyecto) | Gratis |

Las tres piezas quedan en el mismo grupo de recursos, `rg-conatacoch`, en la región **Brazil South**. En Azure for Students cada suscripción solo puede crear recursos en algunas regiones; se revisan con:

```bash
az policy assignment list --query "[].parameters.listOfAllowedLocations.value" -o tsv
```

En nuestra suscripción las permitidas eran Chile Central, Brazil South, North Central US, South Africa North y New Zealand North. Probamos primero Chile Central, pero en diciembre de 2026 no tenía capacidad para el servidor PostgreSQL B1ms (`RegionalAllocationFailed`), así que usamos Brazil South, la siguiente más cercana.

## 1. Activar Azure for Students

1. Entra a <https://azure.microsoft.com/free/students> y elige **Activar ahora** con tu correo institucional de INACAP.
2. Al terminar, en el portal (<https://portal.azure.com>) aparece la suscripción **Azure for Students**.
3. Si la suscripción no aparece en la lista ni en Cloud Shell, revisa **Configuración del portal › Directorios y suscripciones**: el filtro avanzado del portal puede estar ocultándola.
4. Recomendado: en **Cost Management › Presupuestos**, crea un presupuesto de USD 20 con aviso por correo al 80 %.

## 2. Crear los recursos

Abre Cloud Shell (icono `>_` arriba en el portal), elige **Bash** y **Sin cuenta de almacenamiento**. Copia el script [`scripts/azure-crear-recursos.sh`](../scripts/azure-crear-recursos.sh) del repositorio y ejecútalo:

```bash
curl -fsSL https://raw.githubusercontent.com/jeraldo114/Proyecto_Integrado/main/scripts/azure-crear-recursos.sh -o crear.sh
bash crear.sh
```

El script avanza en 7 pasos y tarda unos 15 minutos (el servidor PostgreSQL y Cosmos DB son lo más lento):

1. Registra los proveedores de recursos que usa la suscripción.
2. Crea el grupo `rg-conatacoch`.
3. Crea el plan B1 y la aplicación web `conatacoch-jeraldo` (Node 22 LTS).
4. Crea el servidor PostgreSQL con una contraseña aleatoria de 32 caracteres, la base `conatacoch`, acceso solo desde servicios de Azure y TLS 1.3 obligatorio.
5. Crea la cuenta de Cosmos DB for MongoDB con el nivel gratuito y la base `conatacoch`.
6. Guarda en la aplicación las cadenas de conexión y genera las tres claves (`JWT_SECRETO`, `CLAVE_CIFRADO`, `CLAVE_INDICE`).
7. Activa los sockets web, "siempre activado", solo HTTPS y TLS 1.3 de entrada.

Ninguna contraseña ni clave se muestra en pantalla: se generan con `openssl rand` y van directo a la **Configuración de la aplicación** de App Service. Si alguna vez hay que verlas, están ahí, en **Configuración › Variables de entorno**. `CLAVE_CIFRADO` no se debe cambiar después: cifra los RUT, y si cambia, los RUT guardados quedan ilegibles.

Variables que deja configuradas:

| Nombre | Valor |
| --- | --- |
| `NODE_ENV` | `production` |
| `DATABASE_URL` | cadena de PostgreSQL con `sslmode=verify-full` |
| `MONGODB_URI` | cadena de Cosmos DB (TLS obligatorio) |
| `MONGODB_BASE` | `conatacoch` |
| `JWT_SECRETO`, `CLAVE_CIFRADO`, `CLAVE_INDICE` | aleatorias |
| `TZ` | `America/Santiago` (para que "hoy" sea el día chileno) |
| `SCM_DO_BUILD_DURING_DEPLOYMENT` | `true` (Azure instala las dependencias al publicar) |
| `NPM_CONFIG_PRODUCTION` | `true` (no instala las herramientas de prueba en el servidor) |

### Sobre Cosmos DB

Cosmos DB habla el protocolo de MongoDB, así que la app usa el mismo controlador. Dos cosas que aprendimos al publicarla:

- **Versión del servidor.** `az cosmosdb create` dejó la cuenta en la versión 3.6 aunque se pidió la 6.0, y el controlador `mongodb` 6 exige 4.0 o más: la app no arrancaba (`MongoCompatibilityError ... maximum wire version 6`). El script sube la cuenta a 6.0 por la API de Azure y espera a que el cambio quede aplicado.
- **Expiración de documentos.** Con la versión 6.0, Cosmos aceptó los índices de expiración (TTL) sobre `ts`: 24 horas para la telemetría GPS y 10 minutos para las alertas. Por si una cuenta los rechaza (algunas versiones solo aceptan TTL sobre su campo interno `_ts`), la app crea en ese caso un índice normal y avisa en la consola. De todas formas, la limpieza periódica (`purgarVencidosNosql`, cada 10 minutos) borra lo vencido.

## 3. Publicar el código

Desde la misma Cloud Shell:

```bash
git clone --depth 1 https://github.com/jeraldo114/Proyecto_Integrado.git app
cd app && zip -qr ../app.zip . -x '.git/*' 'node_modules/*'
az webapp deploy -g rg-conatacoch -n conatacoch-jeraldo --src-path ../app.zip --type zip
```

Azure instala las dependencias y arranca la app con `npm start`. En el primer arranque la app crea las tablas, carga los 3 trazados de Puente Alto y los 3.169 recorridos del registro nacional; esto último puede tardar uno o dos minutos.

Comprueba que esté sana: `https://conatacoch-jeraldo.azurewebsites.net/api/salud` debe responder `"estado":"ok"` y `"modo_demo":false`.

Para publicar cambios posteriores se repiten los tres comandos. Si se prefiere que cada cambio en `main` se publique solo, en la aplicación web, **Centro de implementación › Origen: GitHub** crea un flujo de GitHub Actions.

## 4. Crear las cuentas reales

En producción no existen cuentas de demostración ni colectivos simulados. Los datos son los que ustedes registren.

1. **Sindicato** (una vez). En la aplicación web, **Herramientas de desarrollo › SSH › Ir**, y en la consola (con una clave propia, no la del ejemplo):

```bash
cd /home/site/wwwroot && ADMIN_CLAVE='UnaClaveLarga2026' npm run crear-admin -- "Sindicato Puente Alto" sindicato@tu-correo.cl 12345678-5
```

   El comando muestra un enlace `otpauth://`. Agrégalo en Google Authenticator o Microsoft Authenticator del teléfono de quien administre: sin ese código de 6 dígitos no se puede entrar al panel.

2. **Conductores y vehículos**: el sindicato los registra y valida desde su panel. Cada conductor recibe una clave temporal.
3. **Pasajeros**: se registran solos desde la pantalla de acceso, con **Crear cuenta**.

## 5. El día de la evaluación

- Abran la app desde los teléfonos con datos móviles o con el wifi de la sala, en `https://conatacoch-jeraldo.azurewebsites.net`.
- El conductor inicia turno y acepta el permiso de ubicación: el colectivo aparece en el mapa de los pasajeros con su posición real. Sin ese permiso, no aparece.
- Las recargas de saldo siguen siendo de prueba: conectar una pasarela de pago real exige un contrato con un proveedor (Transbank, Mercado Pago), que corresponde al piloto.

## Seguridad de esta configuración

| Protección | Cómo queda |
| --- | --- |
| Cifrado en tránsito | HTTPS obligatorio con TLS 1.3 en la app; TLS 1.3 hacia PostgreSQL; TLS hacia Cosmos DB |
| Secretos fuera del código | Claves y contraseñas generadas en Cloud Shell y guardadas solo en las variables de App Service; el repositorio no tiene `.env` |
| Acceso a las bases | PostgreSQL solo acepta servicios de Azure; Cosmos DB exige la clave de la cuenta y TLS |
| Respaldos | PostgreSQL guarda copias automáticas por 7 días; Cosmos DB hace copias periódicas automáticas |
| Sin datos de prueba | En producción no se crean cuentas de demostración ni colectivos simulados |
| IP real del usuario | La app confía en el proxy de App Service para limitar intentos por usuario real (`trust proxy`) |

## Después de la evaluación

Para no gastar el crédito, elimina el grupo de recursos completo (borra la app y las dos bases de una vez):

```bash
az group delete -n rg-conatacoch
```
