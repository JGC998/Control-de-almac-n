import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { logApiError } from '@/lib/logger';

export const dynamic = 'force-dynamic';

export async function GET(request, { params }) {
  const { id } = await params;
  try {
    const proveedor = await db.proveedor.findUnique({
      where: { id },
      select: { id: true, nombre: true, email: true, telefono: true, direccion: true },
    });
    if (!proveedor) return NextResponse.json({ error: 'No encontrado' }, { status: 404 });

    const importaciones = await db.importacionContenedor.findMany({
      where: { proveedorId: id, estado: { not: 'BORRADOR' } },
      select: {
        id: true,
        descripcion: true,
        creadaEn: true,
        fechaLlegada: true,
        estado: true,
        costeProducto: true,
        totalBobinasEUR: true,
        totalMetros: true,
        bobinas: true,
        numContenedor: true,
      },
      orderBy: { creadaEn: 'desc' },
    });

    // Gasto acumulado por año
    const porAnyo = {};
    importaciones.forEach(imp => {
      const anyo = new Date(imp.creadaEn).getFullYear();
      if (!porAnyo[anyo]) porAnyo[anyo] = { anyo, importaciones: 0, gastoEUR: 0, metros: 0 };
      porAnyo[anyo].importaciones++;
      porAnyo[anyo].gastoEUR += imp.costeProducto || 0;
      porAnyo[anyo].metros += imp.totalMetros || 0;
    });
    const resumenPorAnyo = Object.values(porAnyo).sort((a, b) => b.anyo - a.anyo).slice(0, 4);

    // Materiales más comprados (parse bobinas JSON)
    const matMap = {};
    importaciones.forEach(imp => {
      try {
        const bobs = typeof imp.bobinas === 'string' ? JSON.parse(imp.bobinas) : imp.bobinas;
        if (!Array.isArray(bobs)) return;
        bobs.forEach(b => {
          const mat = b.material || b.tipo || 'Desconocido';
          const euros = parseFloat(b.costeFinalEUR) || 0;
          const metros = parseFloat(b.totalMetrosBobina) || 0;
          if (!matMap[mat]) matMap[mat] = { material: mat, importaciones: 0, gastoEUR: 0, metros: 0 };
          matMap[mat].importaciones++;
          matMap[mat].gastoEUR += euros;
          matMap[mat].metros += metros;
        });
      } catch {}
    });
    const topMateriales = Object.values(matMap)
      .sort((a, b) => b.gastoEUR - a.gastoEUR)
      .slice(0, 5);

    return NextResponse.json({
      proveedor,
      totalImportaciones: importaciones.length,
      gastoTotalEUR: importaciones.reduce((s, i) => s + (i.costeProducto || 0), 0),
      totalMetros: importaciones.reduce((s, i) => s + (i.totalMetros || 0), 0),
      resumenPorAnyo,
      topMateriales,
      importaciones: importaciones.map(imp => ({
        id: imp.id,
        descripcion: imp.descripcion,
        numContenedor: imp.numContenedor,
        creadaEn: imp.creadaEn,
        fechaLlegada: imp.fechaLlegada,
        estado: imp.estado,
        costeProducto: imp.costeProducto,
        totalMetros: imp.totalMetros,
      })),
    });
  } catch (error) {
    logApiError(error, 'GET /api/proveedores/[id]/estadisticas');
    return NextResponse.json({ error: 'Error al obtener estadísticas' }, { status: 500 });
  }
}
