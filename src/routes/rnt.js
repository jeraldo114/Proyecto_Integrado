/** Recorridos autorizados del Registro Nacional de Transporte Público (solo lectura). */
import { Router } from 'express';
import { autenticar } from '../middleware/auth.js';
import { validar, z, paramsId } from '../middleware/validar.js';
import { buscarRecorridos, comunasDeRegion, obtenerRecorrido, resumenRnt } from '../services/rnt.js';

export const rutasRnt = Router();
rutasRnt.use(autenticar); // cualquier usuario con sesión: es información pública del registro

const region = z.coerce.number({ error: 'Región inválida' }).int('Región inválida').min(1, 'Región inválida').max(16, 'Región inválida');
const consultaBusqueda = z.strictObject({
  region: region.optional(),
  comuna: z.string().trim().min(2, 'La comuna es muy corta').max(60, 'La comuna es muy larga').optional(),
  calle: z.string().trim().min(3, 'Escribe al menos 3 letras de la calle').max(60, 'La calle es muy larga').optional(),
  folio: z.coerce.number({ error: 'Folio inválido' }).int('Folio inválido').positive('Folio inválido').max(99999999, 'Folio inválido').optional(),
  tipo: z.enum(['URBANO', 'RURAL'], { error: 'El tipo es URBANO o RURAL' }).optional(),
  pagina: z.coerce.number({ error: 'Página inválida' }).int('Página inválida').min(1, 'Página inválida').max(1000, 'Página inválida').default(1),
});

rutasRnt.get('/resumen', async (req, res) => {
  res.json(await resumenRnt());
});

rutasRnt.get('/comunas', validar({ query: z.strictObject({ region }) }), async (req, res) => {
  res.json({ comunas: await comunasDeRegion(req.datos.query.region) });
});

rutasRnt.get('/recorridos', validar({ query: consultaBusqueda }), async (req, res) => {
  res.json(await buscarRecorridos(req.datos.query));
});

rutasRnt.get('/recorridos/:id', validar({ params: paramsId }), async (req, res) => {
  res.json({ recorrido: await obtenerRecorrido(req.datos.params.id) });
});
