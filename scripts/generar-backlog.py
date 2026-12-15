"""
Genera el Product Backlog del proyecto para importarlo en Azure Boards (proceso Scrum).

    python scripts/generar-backlog.py

Crea docs/azure-boards/backlog-conatacoch.csv con la jerarquía Épica > Funcionalidad >
Elemento del backlog (historia de usuario) > Tarea, cada una con su sprint, estado, esfuerzo,
prioridad y responsable. Azure Boards lo importa en Boards > Work items > Import from CSV.
"""
import csv
import os

PROYECTO = 'Conatacoch'
M, E, G, F = 'Matías Jeraldo', 'Eduardo Toro', 'Gustavo Rojas', 'Francisco Soto'
SPRINT = {
    0: 'Sprint 0 · Base técnica (14-18 sep)',
    1: 'Sprint 1 · Núcleo GPS (21 sep-2 oct)',
    2: 'Sprint 2 · App del conductor (5-16 oct)',
    3: 'Sprint 3 · App del pasajero (19-30 oct)',
    4: 'Sprint 4 · Pagos y seguridad (2-13 nov)',
    5: 'Sprint 5 · Entrega y evaluación (16-20 nov)',
    6: 'Sprint 6 · Nube y evaluación final (23 nov-4 dic)',
    7: 'Sprint 7 · Piloto en Puente Alto',
}

# (épica, [(funcionalidad, [(historia, criterio, sprint, puntos, prioridad, estado, [(tarea, responsable, horas)])])])
BACKLOG = [
    ('N-01 Monitoreo en vivo sobre trazado fijo', [
        ('Trazados autorizados', [
            ('Como sindicato quiero registrar los trazados con su recorrido y paraderos para que solo se opere sobre rutas autorizadas',
             'Un trazado tiene código único, tarifa entre $100 y $10.000, polilínea y paraderos ordenados por avance', 1, 5, 1, 'Done',
             [('Modelo de trazados, puntos y paraderos', G, 4), ('API de creación y edición de trazados', M, 6), ('Editor de trazados sobre el mapa', E, 8), ('Trazados reales de Puente Alto con OpenStreetMap', G, 3)]),
        ]),
        ('Flota en vivo', [
            ('HU-01 Como pasajero quiero ver dónde vienen los colectivos de mi trazado para no esperar a ciegas',
             'Solo vehículos del trazado elegido; un cambio llega en menos de 3 s', 1, 8, 1, 'Done',
             [('Canal en tiempo real por WebSocket', M, 8), ('Mapa en vivo con Leaflet', E, 8), ('Simulador GPS para desarrollo', M, 5), ('Prueba de latencia menor a 3 s', M, 2)]),
            ('Como pasajero quiero saber cuántos minutos faltan para que llegue el colectivo a mi paradero',
             'Lista ordenada por cercanía con distancia y minutos, considerando ida y vuelta', 3, 5, 1, 'Done',
             [('Cálculo de llegada sobre la polilínea', M, 6), ('Selector de paradero y lista de próximos', E, 5), ('Pruebas unitarias de ida y vuelta', M, 2)]),
            ('Como pasajero quiero que la app me avise si estoy lejos del recorrido y hacia dónde caminar',
             'Geocerca de 200 m: muestra distancia, minutos caminando y paradero sugerido', 3, 3, 2, 'Done',
             [('Proyección del punto sobre el trazado', M, 4), ('Aviso y línea hasta el recorrido en el mapa', E, 4)]),
            ('Como conductor quiero compartir el GPS real de mi teléfono durante mi turno',
             'La primera posición se acepta siempre; después se rechazan saltos imposibles (más de 130 km/h)', 6, 3, 1, 'Done',
             [('GPS del teléfono en la vista del conductor', E, 4), ('Primera posición y control anti GPS falso', M, 3), ('Pruebas del GPS real', M, 2)]),
        ]),
    ]),
    ('N-02 Gestión de cupos disponibles', [
        ('Cupos del conductor', [
            ('HU-02 Como conductor quiero informar mis asientos libres con un toque, sin mirar el teléfono',
             'Botones de al menos 96 px; confirmación con voz y vibración; solo con turno abierto', 2, 8, 1, 'Done',
             [('Pantalla de turno con botones gigantes', E, 8), ('API de turno y cupos', M, 6), ('Índice único de un turno abierto por vehículo', G, 2), ('Validación con conductores reales', F, 4)]),
            ('Como conductor quiero que mi cambio de cupos no se pierda si me quedo sin señal',
             'El último cambio se guarda en el teléfono y se envía solo al volver la conexión', 2, 3, 2, 'Done',
             [('Cola sin conexión en el teléfono', E, 5), ('Prueba en navegador cortando la red', E, 2)]),
            ('Como conductor quiero informar los cupos por voz', 'Reconoce "dos", "lleno", "libre"', 2, 2, 3, 'Done',
             [('Reconocimiento de voz del navegador', E, 4)]),
        ]),
        ('Avisos de parada', [
            ('Como pasajero quiero avisar que espero en un paradero para que los colectivos con asientos lo sepan',
             'Un aviso vigente por pasajero; un colectivo lleno no recibe avisos; vence a los 10 minutos', 3, 3, 2, 'Done',
             [('Colección de avisos con vencimiento automático', G, 3), ('Difusión solo a vehículos con cupos', M, 3), ('Botón "Avisar que espero aquí"', E, 2)]),
        ]),
    ]),
    ('N-03 Pago digital', [
        ('Billetera y pagos', [
            ('Como pasajero quiero pagar el pasaje desde mi billetera sin efectivo',
             'Pago atómico: descuenta al pasajero, abona al conductor y registra ambos movimientos', 4, 8, 1, 'Done',
             [('Modelo de billeteras, pagos y movimientos con CHECK', G, 4), ('Transacción de pago e idempotencia', M, 8), ('Botón Pagar con confirmación', E, 4), ('Pruebas de pagos simultáneos', G, 3)]),
            ('Como pasajero quiero recargar saldo', 'Montos entre $500 y $50.000; recarga de prueba hasta conectar una pasarela', 4, 3, 2, 'Done',
             [('API de recarga', M, 2), ('Pantalla de billetera y movimientos', E, 4)]),
            ('Como conductor quiero ver mi recaudación del día', 'Total y últimos pagos del día', 4, 2, 2, 'Done',
             [('Consulta de recaudación', M, 2), ('Pantalla de recaudación', E, 3)]),
            ('Como Conatacoch quiero cobrar con una pasarela de pago certificada', 'Recargas reales con Webpay o Mercado Pago; la plataforma no ve datos de tarjetas', 7, 8, 1, 'New',
             [('Contrato y credenciales del proveedor', F, 4), ('Integración en modo de pruebas del proveedor', M, 10), ('Conciliación diaria de pagos', G, 6)]),
        ]),
    ]),
    ('REQ-F01 Control del sindicato', [
        ('Validación de conductores y vehículos', [
            ('Como sindicato quiero registrar y validar a cada conductor con su RUT',
             'RUT con dígito verificador válido, cifrado y con índice ciego; sin validación no hay turno', 1, 5, 1, 'Done',
             [('Cifrado AES-256-GCM e índice ciego del RUT', M, 5), ('Panel de conductores', E, 6), ('Restricciones únicas de RUT y correo', G, 2)]),
            ('Como sindicato quiero registrar y validar cada vehículo con su patente',
             'Patente chilena válida y única; un conductor, un vehículo; suspender lo saca del mapa', 1, 5, 1, 'Done',
             [('Validación de patentes chilenas', M, 3), ('Panel de vehículos', E, 5), ('Restricción un conductor por vehículo', G, 2)]),
        ]),
        ('Supervisión', [
            ('Como sindicato quiero ver un resumen en vivo de mi flota', 'En ruta, asientos libres, ocupación y recaudación del día', 3, 3, 2, 'Done',
             [('Consulta del resumen', M, 3), ('Pantalla de resumen', E, 4)]),
            ('Como sindicato quiero saber quién hizo qué y cuándo', 'Auditoría de accesos, cambios y pagos sin datos sensibles', 4, 3, 2, 'Done',
             [('Colección de auditoría', G, 2), ('Registro de eventos en cada ruta', M, 3), ('Pantalla de auditoría', E, 3)]),
            ('Como usuario quiero enviar una opinión y que el sindicato la gestione', 'Opinión con tipo, puntaje y contexto; el sindicato registra la mejora aplicada', 3, 2, 3, 'Done',
             [('Colección de opiniones', G, 2), ('Formulario y pantalla de opiniones', E, 4)]),
        ]),
    ]),
    ('Registro Nacional de Transporte Público', [
        ('Recorridos autorizados', [
            ('Como pasajero quiero consultar los recorridos de colectivo autorizados por región, comuna, calle o folio',
             '3.169 recorridos y 122.904 tramos del RNT julio 2026; búsqueda sin tildes; sin datos personales', 6, 5, 1, 'Done',
             [('Importador del Excel del RNT', M, 6), ('Tres tablas en 3FN con índices', G, 4), ('Limpieza de datos (Ñ, tildes, repetidos)', G, 3), ('Pantalla de recorridos', E, 6), ('Pruebas del registro', M, 3)]),
            ('Como sindicato quiero ver los recorridos del registro dibujados en el mapa', 'Geocodificar las calles de cada recorrido y validarlas con el sindicato', 7, 8, 3, 'New',
             [('Geocodificación de intersecciones', M, 10), ('Capa de recorridos en el mapa', E, 6)]),
        ]),
    ]),
    ('Plataforma, seguridad y nube', [
        ('Acceso seguro', [
            ('Como usuario quiero crear mi cuenta e iniciar sesión de forma segura',
             'bcrypt costo 12; JWT de 15 minutos; renovación rotativa revocable; bloqueo al sexto intento', 0, 5, 1, 'Done',
             [('Registro e inicio de sesión', M, 6), ('Sesiones con renovación rotativa', M, 6), ('Pantalla de acceso', E, 4), ('Tabla de sesiones', G, 2)]),
            ('Como sindicato quiero entrar con un segundo factor', 'Código TOTP de 6 dígitos obligatorio para el administrador', 4, 3, 1, 'Done',
             [('TOTP según RFC 6238', M, 5), ('Pantalla del segundo factor', E, 2)]),
            ('Como equipo queremos proteger la app contra el OWASP Top 10', 'Validación Zod, SQL parametrizado, CSP estricta, cabeceras, límites de intentos y auditoría', 4, 5, 1, 'Done',
             [('Validación de entradas y manejo de errores', M, 5), ('Cabeceras y CSP', M, 3), ('Revisión contra el OWASP Top 10', F, 3)]),
            ('Como equipo queremos un escaneo dinámico de seguridad', 'OWASP ZAP sin hallazgos altos', 7, 3, 2, 'New',
             [('Escaneo con OWASP ZAP', M, 4), ('Corrección de hallazgos', M, 4)]),
        ]),
        ('Bases de datos en la nube', [
            ('Como equipo queremos la base relacional en PostgreSQL administrado', 'La app usa PostgreSQL con TLS cuando existe DATABASE_URL; mismas pruebas pasan en ambos motores', 6, 8, 1, 'Done',
             [('Capa de datos con dos motores', M, 10), ('Esquema PostgreSQL ejecutable', G, 5), ('Pago atómico sin depender del motor', M, 3), ('Carga del RNT en lotes', G, 3)]),
            ('Como equipo queremos la base documental en MongoDB', 'La app usa MongoDB (Azure Cosmos DB en la nube) con expiración automática cuando existe MONGODB_URI', 6, 5, 1, 'Done',
             [('Adaptador MongoDB con la interfaz de NeDB', G, 6), ('Índices TTL y 2dsphere', G, 2)]),
            ('Como equipo queremos la app publicada en Azure con HTTPS y sin simulaciones', 'App Service + PostgreSQL + Cosmos DB; sin cuentas de demostración ni simulador en producción', 6, 5, 1, 'Committed',
             [('Guía de despliegue en Azure', F, 4), ('Configuración de producción y cuenta del sindicato', M, 3), ('Crear recursos en Azure for Students', F, 3), ('Publicar desde GitHub y verificar', M, 2)]),
        ]),
    ]),
    ('Calidad, documentación y entrega', [
        ('Pruebas', [
            ('Como equipo queremos pruebas automáticas de cada regla y cada API', 'Más de 85 % de cobertura; pruebas unitarias, de integración y en navegador', 4, 8, 1, 'Done',
             [('Pruebas unitarias', G, 6), ('Pruebas de integración de la API', M, 6), ('Pruebas de integridad de la base de datos', G, 4), ('Recorrido automático en navegador', E, 8), ('Plan y protocolo de pruebas', F, 4)]),
            ('Como equipo queremos medir el rendimiento en hora punta', '10.000 solicitudes simultáneas con el 99 % bajo 3 s y sin errores', 4, 5, 2, 'Done',
             [('Escenarios de carga', G, 5), ('Análisis de resultados', F, 2)]),
            ('Como equipo queremos que las pruebas corran solas en cada cambio', 'GitHub Actions contra SQLite y contra PostgreSQL + MongoDB reales', 6, 3, 2, 'Done',
             [('Flujo de integración continua', M, 3), ('Pruebas contra motores reales en el computador', G, 3)]),
        ]),
        ('Documentación y presentación', [
            ('Como docente quiero un informe final con el formato establecido', 'Informe por criterio de la pauta, con diagramas y anexos de trazabilidad', 5, 5, 1, 'Done',
             [('Redacción del informe', F, 10), ('Diagramas 4+1 y modelo de datos', G, 6), ('Revisión cruzada del informe', E, 3)]),
            ('Como cliente quiero una presentación clara de la propuesta', 'Presentación de 15 diapositivas y demostración en vivo de 5 minutos', 5, 3, 1, 'Done',
             [('Presentación para el cliente', F, 6), ('Guion de la demostración', E, 2), ('Ensayo con cronómetro', F, 2)]),
        ]),
    ]),
]


def agregar_ceremonias():
    """El Scrum Master facilita la planificación, la daily, la revisión y la retrospectiva de cada sprint."""
    vistos = set()
    for _, funcionalidades in BACKLOG:
        for _, historias in funcionalidades:
            for historia in historias:
                sprint = historia[2]
                if sprint in vistos or sprint == 7:
                    continue
                vistos.add(sprint)
                historia[6].append(('Planificación, daily, revisión y retrospectiva del sprint', F, 6))


def estado_tarea(estado_historia):
    return {'Done': 'Done', 'Committed': 'In Progress', 'New': 'To Do', 'Approved': 'To Do'}[estado_historia]


def generar(destino):
    agregar_ceremonias()
    filas = []
    for epica, funcionalidades in BACKLOG:
        sprints = [h[2] for _, hs in funcionalidades for h in hs]
        estados = [h[5] for _, hs in funcionalidades for h in hs]
        estado_epica = 'Done' if all(e == 'Done' for e in estados) else 'In Progress'
        filas.append({'Work Item Type': 'Epic', 'Title 1': epica, 'State': estado_epica, 'Iteration Path': PROYECTO, 'Priority': 1})
        for funcionalidad, historias in funcionalidades:
            est = [h[5] for h in historias]
            filas.append({'Work Item Type': 'Feature', 'Title 2': funcionalidad, 'State': 'Done' if all(e == 'Done' for e in est) else 'In Progress', 'Iteration Path': PROYECTO, 'Priority': 1})
            for titulo, criterio, sprint, puntos, prioridad, estado, tareas in historias:
                filas.append({
                    'Work Item Type': 'Product Backlog Item', 'Title 3': titulo, 'State': estado,
                    'Iteration Path': f'{PROYECTO}\\{SPRINT[sprint]}', 'Effort': puntos, 'Priority': prioridad,
                    'Acceptance Criteria': criterio, 'Tags': f'Sprint {sprint}',
                })
                for tarea, responsable, horas in tareas:
                    filas.append({
                        'Work Item Type': 'Task', 'Title 4': tarea, 'State': estado_tarea(estado),
                        'Iteration Path': f'{PROYECTO}\\{SPRINT[sprint]}', 'Assigned To': responsable,
                        'Original Estimate': horas, 'Remaining Work': 0 if estado == 'Done' else horas,
                        'Activity': {M: 'Development', E: 'Design', G: 'Development', F: 'Documentation'}[responsable],
                    })
    columnas = ['Work Item Type', 'Title 1', 'Title 2', 'Title 3', 'Title 4', 'State', 'Iteration Path', 'Assigned To',
                'Effort', 'Priority', 'Original Estimate', 'Remaining Work', 'Activity', 'Acceptance Criteria', 'Tags']
    os.makedirs(os.path.dirname(destino), exist_ok=True)
    with open(destino, 'w', newline='', encoding='utf-8-sig') as f:
        w = csv.DictWriter(f, fieldnames=columnas)
        w.writeheader()
        w.writerows(filas)
    return filas


if __name__ == '__main__':
    raiz = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    filas = generar(os.path.join(raiz, 'docs', 'azure-boards', 'backlog-conatacoch.csv'))
    cuenta = {}
    for f in filas:
        cuenta[f['Work Item Type']] = cuenta.get(f['Work Item Type'], 0) + 1
    pbis = [f for f in filas if f['Work Item Type'] == 'Product Backlog Item']
    por_sprint = {}
    for p in pbis:
        s = p['Tags']
        por_sprint.setdefault(s, [0, 0])
        por_sprint[s][0] += 1
        por_sprint[s][1] += p['Effort']
    print(cuenta)
    for s in sorted(por_sprint):
        print(s, 'historias', por_sprint[s][0], 'puntos', por_sprint[s][1])
    horas = {}
    for f in filas:
        if f['Work Item Type'] == 'Task':
            horas[f['Assigned To']] = horas.get(f['Assigned To'], 0) + f['Original Estimate']
    print(horas)
