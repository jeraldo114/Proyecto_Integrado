/**
 * Recorridos autorizados de taxi colectivo del Registro Nacional de Servicios de Transporte
 * Público (julio 2026). La ven el pasajero ("¿qué colectivos pasan por mi calle?") y el
 * sindicato (qué recorridos están autorizados en cada comuna).
 */
import { api } from '../api.js';
import { h, reemplazar, icono, modal, vacio, cargando, conBoton, mostrarErrores, errorGeneral } from '../ui.js';

const miles = (n) => new Intl.NumberFormat('es-CL').format(n);
const lugar = (l) => (l?.nombre ? `${l.nombre} (${l.comuna})` : 'Sin información en el registro');

function abrirDetalle(id) {
  const m = modal({ titulo: 'Recorrido autorizado', contenido: cargando(), ancha: true });
  api
    .get(`/rnt/recorridos/${id}`)
    .then(({ recorrido: r }) => {
      const lista = (titulo, calles) =>
        h(
          'div',
          { class: 'pila-chica' },
          h('h3', null, `${titulo} · ${calles.length} calles`),
          calles.length
            ? h('ol', { class: 'calles-rnt' }, calles.map((c) => h('li', null, h('span', null, c.calle), h('span', { class: 'chico suave' }, c.comuna))))
            : vacio('El registro no informa calles en este sentido.'),
        );
      reemplazar(
        m.cuerpo,
        h('h2', { id: 'modal-titulo' }, `Folio ${r.folio} · recorrido ${r.nombre}`),
        h(
          'div',
          { class: 'fila envolver' },
          h('span', { class: 'chip' }, `Región ${r.region_nombre}`),
          h('span', { class: 'chip' }, r.tipo === 'URBANO' ? 'Urbano' : 'Rural'),
          h('span', { class: 'chip' }, r.tipo_trazado === 'PRINCIPAL' ? 'Trazado principal' : 'Trazado alternativo'),
          r.linea ? h('span', { class: 'chip' }, `Línea ${r.linea}`) : null,
          r.flota !== null ? h('span', { class: 'chip' }, `Flota vigente: ${r.flota}`) : null,
        ),
        h('p', null, h('strong', null, 'Origen: '), lugar(r.origen), h('br'), h('strong', null, 'Destino: '), lugar(r.destino)),
        h('div', { class: 'rejilla-2' }, lista('Ida', r.ida), lista('Regreso', r.regreso)),
        h('p', { class: 'chico suave' }, 'Fuente: Registro Nacional de Servicios de Transporte Público, julio 2026.'),
        h('div', { class: 'modal-acciones' }, h('button', { class: 'boton boton--primario', type: 'button', onclick: () => m.cerrar() }, 'Cerrar')),
      );
    })
    .catch((error) => {
      reemplazar(m.cuerpo, h('h2', { id: 'modal-titulo' }, 'Recorrido autorizado'), h('div', { class: 'aviso aviso--error' }, icono('alerta'), h('p', null, error.message)));
    });
}

export async function vistaRecorridos(vista) {
  const contenedor = h('div', { class: 'contenido pila' });
  reemplazar(vista, contenedor, cargando());
  const resumen = await api.get('/rnt/resumen');

  const estado = { region: 13, comuna: 'Puente Alto', calle: '', folio: '', pagina: 1 };

  const selectRegion = h(
    'select',
    { class: 'entrada', name: 'region', id: 'c-region' },
    h('option', { value: '' }, 'Todas las regiones'),
    resumen.regiones.map((r) => h('option', { value: r.region }, `${r.nombre} (${miles(r.recorridos)})`)),
  );
  selectRegion.value = String(estado.region);
  const selectComuna = h('select', { class: 'entrada', name: 'comuna', id: 'c-comuna' });
  const entradaCalle = h('input', { class: 'entrada', type: 'search', name: 'calle', id: 'c-calle', placeholder: 'Ej.: Concha y Toro', maxlength: '60', autocomplete: 'off' });
  const entradaFolio = h('input', { class: 'entrada', type: 'number', name: 'folio', id: 'c-folio', placeholder: 'Ej.: 234001', min: '1', inputmode: 'numeric' });
  const boton = h('button', { class: 'boton boton--primario', type: 'submit' }, 'Buscar');
  const etiquetado = (texto, nombre, control) => h('label', { class: 'campo', for: `c-${nombre}` }, h('span', null, texto), control, h('small', { class: 'error', 'data-error': nombre, hidden: true }));
  const formulario = h(
    'form',
    { class: 'tarjeta pila', novalidate: true, role: 'search' },
    errorGeneral(),
    h('div', { class: 'filtros-rnt' }, etiquetado('Región', 'region', selectRegion), etiquetado('Comuna', 'comuna', selectComuna), etiquetado('Calle por la que pasa', 'calle', entradaCalle), etiquetado('Folio', 'folio', entradaFolio)),
    h('div', { class: 'fila' }, boton, h('button', { class: 'boton boton--fantasma', type: 'button', onclick: limpiarFiltros }, 'Limpiar filtros')),
  );
  const resultados = h('div', { class: 'pila', 'aria-live': 'polite' });

  async function cargarComunas() {
    const region = selectRegion.value;
    reemplazar(selectComuna, h('option', { value: '' }, region ? 'Todas las comunas' : 'Elige una región primero'));
    selectComuna.disabled = !region;
    if (!region) return;
    const { comunas } = await api.get(`/rnt/comunas?region=${encodeURIComponent(region)}`);
    for (const c of comunas) selectComuna.append(h('option', { value: c }, c));
    if (comunas.includes(estado.comuna)) selectComuna.value = estado.comuna;
  }

  function consulta() {
    const p = new URLSearchParams();
    for (const clave of ['region', 'comuna', 'calle', 'folio']) if (estado[clave]) p.set(clave, estado[clave]);
    p.set('pagina', estado.pagina);
    return p.toString();
  }

  async function buscar() {
    try {
      const r = await api.get(`/rnt/recorridos?${consulta()}`);
      const desde = r.total ? (r.pagina - 1) * r.por_pagina + 1 : 0;
      const hasta = Math.min(r.pagina * r.por_pagina, r.total);
      reemplazar(
        resultados,
        h('p', { class: 'suave' }, r.total ? `${miles(r.total)} recorridos encontrados · mostrando ${desde} a ${hasta}` : 'Sin resultados.'),
        r.total
          ? h(
              'div',
              { class: 'tabla-caja' },
              h(
                'table',
                { class: 'tabla' },
                h('thead', null, h('tr', null, ['Folio', 'Línea', 'Recorrido', 'Origen → destino', 'Calles', ''].map((c) => h('th', { scope: 'col' }, c)))),
                h(
                  'tbody',
                  null,
                  r.recorridos.map((x) =>
                    h(
                      'tr',
                      null,
                      h('td', { 'data-etiqueta': 'Folio' }, String(x.folio)),
                      h('td', { 'data-etiqueta': 'Línea' }, x.linea ?? '—'),
                      h('td', { 'data-etiqueta': 'Recorrido' }, `${x.nombre}${x.tipo_trazado === 'ALTERNATIVO' ? ' (alternativo)' : ''}`),
                      h('td', { 'data-etiqueta': 'Origen → destino' }, `${x.origen.comuna ?? '¿?'} → ${x.destino.comuna ?? '¿?'}`),
                      h('td', { 'data-etiqueta': 'Calles' }, String(x.tramos)),
                      h('td', null, h('button', { class: 'boton boton--borde boton--compacto', type: 'button', onclick: () => abrirDetalle(x.id) }, 'Ver calles')),
                    ),
                  ),
                ),
              ),
            )
          : vacio('Ningún recorrido autorizado coincide con esos filtros. Prueba con menos filtros o con otra parte del nombre de la calle.'),
        r.paginas > 1
          ? h(
              'div',
              { class: 'fila-entre' },
              h('button', { class: 'boton boton--borde', type: 'button', disabled: r.pagina <= 1, onclick: () => { estado.pagina--; buscar(); } }, 'Anterior'),
              h('span', { class: 'chico suave' }, `Página ${r.pagina} de ${r.paginas}`),
              h('button', { class: 'boton boton--borde', type: 'button', disabled: r.pagina >= r.paginas, onclick: () => { estado.pagina++; buscar(); } }, 'Siguiente'),
            )
          : null,
      );
    } catch (error) {
      mostrarErrores(formulario, error);
    }
  }

  function limpiarFiltros() {
    selectRegion.value = '';
    entradaCalle.value = '';
    entradaFolio.value = '';
    Object.assign(estado, { region: '', comuna: '', calle: '', folio: '', pagina: 1 });
    cargarComunas();
    buscar();
  }

  selectRegion.addEventListener('change', () => {
    estado.comuna = '';
    cargarComunas();
  });
  formulario.addEventListener('submit', (evento) => {
    evento.preventDefault();
    conBoton(boton, async () => {
      Object.assign(estado, { region: selectRegion.value, comuna: selectComuna.value, calle: entradaCalle.value.trim(), folio: entradaFolio.value.trim(), pagina: 1 });
      await buscar();
    });
  });

  reemplazar(
    contenedor,
    h(
      'div',
      { class: 'pila-chica' },
      h('h1', null, 'Recorridos autorizados'),
      h('p', { class: 'suave' }, `${miles(resumen.recorridos)} recorridos de taxi colectivo en ${resumen.regiones.length} regiones, con ${miles(resumen.tramos)} tramos de calle. Fuente: ${resumen.fuente}.`),
    ),
    formulario,
    resultados,
  );
  await cargarComunas();
  await buscar();
  return null;
}
