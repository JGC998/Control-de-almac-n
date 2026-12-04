import { NextResponse } from 'next/server';
import { logApiError } from '@/lib/logger';
import { generarPackingListMultiPalesPDF } from '@/lib/pdfGenerator';
import { z } from 'zod';

const schema = z.object({
  pales: z.record(z.string(), z.array(z.object({
    pedido: z.string(),
    ref: z.string(),
    cant: z.union([z.string(), z.number()]),
  }))).refine(d => Object.keys(d).length > 0, 'Se necesita al menos un palé'),
});

export async function POST(request) {
  try {
    const raw = await request.json();
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json({ message: 'Datos inválidos', errors: parsed.error.flatten().fieldErrors }, { status: 400 });
    }
    const pdfBuffer = await generarPackingListMultiPalesPDF(parsed.data.pales);
    const totalPales = Object.keys(parsed.data.pales).length;

    return new NextResponse(pdfBuffer, {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="packing-list-${totalPales}-pales.pdf"`,
      },
    });
  } catch (error) {
    logApiError(error, 'Error generando packing list PDF');
    return NextResponse.json({ message: 'Error al generar el packing list' }, { status: 500 });
  }
}
