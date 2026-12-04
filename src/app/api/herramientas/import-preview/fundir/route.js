import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { db as prisma } from '@/lib/db';
import { logApiError } from '@/lib/logger';
import { z } from 'zod';

const toNum = (v) => { const n = Number(v); return isNaN(n) ? undefined : n; };

const actualizarSchema = z.object({
  accion: z.literal('actualizar'),
  productoId: z.string().min(1),
  pvpNuevo: z.number().positive().optional(),
  udsNuevas: z.number().int().min(0).optional(),
});

const crearSchema = z.object({
  accion: z.literal('crear'),
  nombre: z.string().min(1).max(200),
  espesor: z.number().positive().optional(),
  ancho: z.number().positive().optional(),
  largo: z.number().positive().optional(),
  lonas: z.number().int().positive().optional(),
  pvpNuevo: z.number().min(0).optional(),
  udsNuevas: z.number().int().min(0).optional(),
  materialNombre: z.string().max(100).optional(),
  fabricanteNombre: z.string().max(100).optional(),
});

export async function POST(request) {
  const cookieStore = await cookies();
  if (!cookieStore.get('crm-auth')?.value) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  }

  try {
    const body = await request.json();
    const { accion } = body;

    if (accion === 'actualizar') {
      const parsed = actualizarSchema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.errors[0]?.message ?? 'Datos inválidos' }, { status: 400 });
      const { productoId, pvpNuevo, udsNuevas } = parsed.data;

      const data = {};
      if (pvpNuevo != null) data.precioVenta = pvpNuevo;
      if (udsNuevas != null) data.unidadesVendidas = udsNuevas;

      const producto = await prisma.producto.update({
        where: { id: productoId },
        data,
        select: { id: true, nombre: true, precioVenta: true, unidadesVendidas: true },
      });

      return NextResponse.json({ ok: true, producto });
    }

    if (accion === 'crear') {
      // Coerce numeric fields before validation
      const coerced = {
        ...body,
        espesor: body.espesor != null ? toNum(body.espesor) : undefined,
        ancho:   body.ancho   != null ? toNum(body.ancho)   : undefined,
        largo:   body.largo   != null ? toNum(body.largo)   : undefined,
        lonas:   body.lonas   != null ? toNum(body.lonas)   : undefined,
        pvpNuevo:  body.pvpNuevo  != null ? toNum(body.pvpNuevo)  : undefined,
        udsNuevas: body.udsNuevas != null ? toNum(body.udsNuevas) : undefined,
      };
      const parsed = crearSchema.safeParse(coerced);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.errors[0]?.message ?? 'Datos inválidos' }, { status: 400 });
      const { nombre, espesor, ancho, largo, lonas, pvpNuevo, udsNuevas, materialNombre, fabricanteNombre } = parsed.data;

      let materialId = null;
      let fabricanteId = null;

      if (materialNombre) {
        const mat = await prisma.material.findFirst({
          where: { nombre: { contains: materialNombre } },
          select: { id: true },
        });
        if (mat) materialId = mat.id;
      }

      if (fabricanteNombre) {
        const fab = await prisma.fabricante.findFirst({
          where: { nombre: { contains: fabricanteNombre } },
          select: { id: true },
        });
        if (fab) fabricanteId = fab.id;
      }

      const data = {
        nombre,
        precioVenta: pvpNuevo ?? 0,
        unidadesVendidas: udsNuevas ?? 0,
      };
      if (espesor != null) data.espesor = espesor;
      if (ancho   != null) data.ancho   = ancho;
      if (largo   != null) data.largo   = largo;
      if (lonas   != null) data.lonas   = lonas;
      if (materialId)  data.materialId  = materialId;
      if (fabricanteId) data.fabricanteId = fabricanteId;

      const producto = await prisma.producto.create({
        data,
        select: { id: true, nombre: true, precioVenta: true, unidadesVendidas: true },
      });

      return NextResponse.json({ ok: true, producto, creado: true });
    }

    return NextResponse.json({ error: 'accion no reconocida' }, { status: 400 });
  } catch (err) {
    logApiError(err, 'POST /api/herramientas/import-preview/fundir');
    return NextResponse.json({ error: 'Error interno' }, { status: 500 });
  }
}
