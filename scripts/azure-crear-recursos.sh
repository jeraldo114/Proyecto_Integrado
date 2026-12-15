#!/usr/bin/env bash
# Crea en Azure todo lo que necesita la plataforma: App Service, PostgreSQL y Cosmos DB for MongoDB.
# Se ejecuta en Azure Cloud Shell (Bash) con la suscripción Azure for Students activa.
# Las contraseñas y claves se generan aquí y van directo a la configuración de App Service: no se muestran.
set -e
RG=rg-conatacoch; LOC=brazilsouth; APP=conatacoch-jeraldo; PLAN=plan-conatacoch
PG=conatacoch-pgsql-jeraldo; COSMOS=conatacoch-docs-jeraldo

for p in Microsoft.Web Microsoft.DBforPostgreSQL Microsoft.DocumentDB; do az provider register -n $p --wait; done
echo "1/7 proveedores ok"

az group create -n $RG -l $LOC -o none
echo "2/7 grupo ok"

az appservice plan create -g $RG -n $PLAN --is-linux --sku B1 -l $LOC -o none
az webapp create -g $RG -p $PLAN -n $APP --runtime "NODE:22-lts" -o none
echo "3/7 app ok"

PGPASS=$(openssl rand -base64 48 | tr -dc 'A-Za-z0-9' | head -c 32)
az postgres flexible-server create -g $RG -n $PG -l $LOC --tier Burstable --sku-name Standard_B1ms \
  --storage-size 32 --version 17 --admin-user conatacoch --admin-password "$PGPASS" \
  --public-access 0.0.0.0 --backup-retention 7 --storage-auto-grow Disabled --yes -o none
az postgres flexible-server db create -g $RG -s $PG -n conatacoch -o none
az postgres flexible-server parameter set -g $RG -s $PG -n ssl_min_protocol_version --value TLSv1.3 -o none
echo "4/7 postgres ok"
az webapp config appsettings set -g $RG -n $APP -o none \
  --settings "DATABASE_URL=postgres://conatacoch:$PGPASS@$PG.postgres.database.azure.com:5432/conatacoch?sslmode=verify-full"
unset PGPASS

az cosmosdb create -g $RG -n $COSMOS --kind MongoDB --server-version 6.0 --enable-free-tier true \
  --default-consistency-level Session --locations regionName=$LOC failoverPriority=0 isZoneRedundant=False -o none
# La CLI deja la cuenta en 3.6 aunque se pida otra versión, y el controlador mongodb 6 exige 4.0 o más: se sube por la API.
ID=$(az cosmosdb show -g $RG -n $COSMOS --query id -o tsv)
az rest --method patch --url "https://management.azure.com$ID?api-version=2024-11-15" \
  --body '{"properties":{"apiProperties":{"serverVersion":"6.0"}}}' -o none
until [ "$(az cosmosdb show -g $RG -n $COSMOS --query "[provisioningState,apiProperties.serverVersion]" -o tsv | tr "\n" " ")" = "Succeeded 6.0 " ]; do sleep 20; done
az cosmosdb mongodb database create -g $RG -a $COSMOS -n conatacoch --throughput 1000 -o none
echo "5/7 cosmos ok"

MONGO=$(az cosmosdb keys list -g $RG -n $COSMOS --type connection-strings --query "connectionStrings[0].connectionString" -o tsv)
az webapp config appsettings set -g $RG -n $APP -o none --settings "MONGODB_URI=$MONGO" MONGODB_BASE=conatacoch \
  NODE_ENV=production TZ=America/Santiago SCM_DO_BUILD_DURING_DEPLOYMENT=true NPM_CONFIG_PRODUCTION=true \
  JWT_SECRETO=$(openssl rand -hex 48) CLAVE_CIFRADO=$(openssl rand -hex 32) CLAVE_INDICE=$(openssl rand -hex 32)
unset MONGO
echo "6/7 variables ok"

az webapp config set -g $RG -n $APP --startup-file "npm start" --web-sockets-enabled true --always-on true \
  --min-tls-version 1.3 --ftps-state Disabled -o none
az webapp update -g $RG -n $APP --https-only true -o none
echo "7/7 LISTO: https://$APP.azurewebsites.net"
