# Product Backlog en Azure Boards

`backlog-conatacoch.csv` tiene el Product Backlog completo del proyecto, listo para importarlo en Azure Boards con el proceso **Scrum**:

| Nivel | Cantidad | Para qué |
| --- | --- | --- |
| Épicas | 7 | Las necesidades del negocio (N-01 a N-03, REQ-F01), el registro nacional, la plataforma y la calidad |
| Funcionalidades | 12 | Agrupan las historias de cada épica |
| Elementos del backlog (historias de usuario) | 32 | Cada una con criterio de aceptación, esfuerzo en puntos, prioridad, sprint y estado |
| Tareas | 100 | Cada una con responsable según su rol, horas estimadas y horas restantes |

Esfuerzo por sprint, en puntos de historia: Sprint 0, 5 · Sprint 1, 23 · Sprint 2, 13 · Sprint 3, 16 · Sprint 4, 37 · Sprint 5, 8 · Sprint 6, 29. El Sprint 7 (piloto, 19 puntos) es el backlog que queda para la siguiente etapa.

Si cambia el backlog, se edita `scripts/generar-backlog.py` y se vuelve a generar con `python scripts/generar-backlog.py`.

## Cómo importarlo (15 minutos)

1. Entra a <https://dev.azure.com> con tu cuenta de Microsoft (la misma de Azure for Students sirve) y crea una organización. Azure DevOps es gratis para equipos de hasta 5 personas.
2. **New project**: nombre `Conatacoch`, visibilidad privada y, en **Advanced › Work item process**, elige **Scrum**.
3. Invita a los integrantes en **Organization settings › Users › Add users**. El nombre que muestra Azure de cada uno debe ser exactamente `Matías Jeraldo`, `Eduardo Toro`, `Gustavo Rojas` y `Francisco Soto`, porque la columna "Assigned To" del archivo usa esos nombres.
4. Crea los sprints en **Project settings › Boards › Project configuration › Iterations**, como hijos de `Conatacoch`, con estos nombres exactos y sus fechas:
   - `Sprint 0 · Base técnica (14-18 sep)`
   - `Sprint 1 · Núcleo GPS (21 sep-2 oct)`
   - `Sprint 2 · App del conductor (5-16 oct)`
   - `Sprint 3 · App del pasajero (19-30 oct)`
   - `Sprint 4 · Pagos y seguridad (2-13 nov)`
   - `Sprint 5 · Entrega y evaluación (16-20 nov)`
   - `Sprint 6 · Nube y evaluación final (23 nov-4 dic)`
   - `Sprint 7 · Piloto en Puente Alto`
5. En **Project settings › Team configuration › Iterations**, selecciona los 8 sprints para el equipo.
6. Ve a **Boards › Work items › Import Work Items**, elige `backlog-conatacoch.csv` y presiona **Upload**. Revisa la vista previa y presiona **Save items**.

Si la importación reclama por un responsable que no existe, invita primero a esa persona o borra la columna "Assigned To" del archivo y asígnala después a mano.

## Qué mostrar en la evaluación

- **Boards › Backlogs**: la jerarquía completa, de épica a tarea, ordenada por prioridad.
- **Boards › Sprints**: el tablero de tareas de cada sprint, con las horas restantes y el burndown.
- **Boards › Boards**: el tablero Kanban de las historias, con sus columnas New, Approved, Committed y Done.
- **Boards › Work items**: filtrado por "Assigned To", lo que hizo cada integrante.

Un aviso: el backlog reconstruye el trabajo del semestre a partir del plan de sprints del informe. Revisen que los responsables y las fechas coincidan con lo que realmente hizo cada uno antes de mostrarlo.
