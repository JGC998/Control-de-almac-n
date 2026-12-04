import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { logApiError } from '@/lib/logger';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const desde = searchParams.get('desde');
    const hasta = searchParams.get('hasta');

    const where = {
      fechaCompletado: { not: null },
      ...(desde || hasta ? {
        fechaCompletado: {
          not: null,
          ...(desde ? { gte: new Date(desde) } : {}),
          ...(hasta ? { lte: new Date(hasta + 'T23:59:59.999') } : {}),
        },
      } : {}),
    };

    const pedidos = await db.pedido.findMany({
      where,
      select: {
        id: true,
        numero: true,
        fechaCreacion: true,
        fechaCompletado: true,
        total: true,
        items: {
          select: {
            descripcion: true,
            quantity: true,
            producto: { select: { material: { select: { nombre: true } } } },
          },
        },
      },
      orderBy: { fechaCompletado: 'desc' },
    });

    if (pedidos.length === 0) {
      return NextResponse.json({ totalPedidos: 0, mediaDias: 0, porMaterial: [], detalle: [] });
    }

    const conDias = pedidos.map(p => {
      const dias = (new Date(p.fechaCompletado) - new Date(p.fechaCreacion)) / (1000 * 60 * 60 * 24);
      return { ...p, dias: Math.round(dias * 10) / 10 };
    });

    const mediaDias = Math.round(conDias.reduce((s, p) => s + p.dias, 0) / conDias.length * 10) / 10;

    // Desglose por material
    const matMap = {};
    conDias.forEach(p => {
      const materiales = [...new Set(
        p.items
          .map(it => it.producto?.material?.nombre)
          .filter(Boolean)
      )];
      if (materiales.length === 0) materiales.push('Sin material');
      materiales.forEach(mat => {
        if (!matMap[mat]) matMap[mat] = { count: 0, sumDias: 0 };
        matMap[mat].count++;
        matMap[mat].sumDias += p.dias;
      });
    });

    const porMaterial = Object.entries(matMap)
      .map(([material, { count, sumDias }]) => ({
        material,
        count,
        mediaDias: Math.round(sumDias / count * 10) / 10,
      }))
      .sort((a, b) => b.count - a.count);

    // Este año
    const ahora = new Date();
    const inicioAnyo = new Date(ahora.getFullYear(), 0, 1);
    const completadosEsteAnyo = conDias.filter(p => new Date(p.fechaCompletado) >= inicioAnyo).length;

    return NextResponse.json({
      totalPedidos: conDias.length,
      mediaDias,
      completadosEsteAnyo,
      porMaterial,
      detalle: conDias.map(p => ({
        id: p.id,
        numero: p.numero,
        fechaCreacion: p.fechaCreacion,
        fechaCompletado: p.fechaCompletado,
        dias: p.dias,
        total: p.total,
        materiales: [...new Set(p.items.map(it => it.producto?.material?.nombre).filter(Boolean))],
        numItems: p.items.length,
      })),
    });
  } catch (error) {
    logApiError(error, 'GET /api/pedidos/estadisticas-tiempo');
    return NextResponse.json({ error: 'Error al obtener estadísticas' }, { status: 500 });
  }
}
