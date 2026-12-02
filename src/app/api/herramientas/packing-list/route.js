import { NextResponse } from 'next/server';
import { logApiError } from '@/lib/logger';
import { generarPackingListCompletoPDF } from '@/lib/pdfGenerator';
import { z } from 'zod';

const itemSchema = z.object({
  pale: z.number().optional(),
  referencia: z.string().optional(),
  descripcion: z.string().min(1),
  cantidad: z.number().optional(),
  pesoUnitario: z.number().optional(),
  pesoTotal: z.number().optional(),
});

const packingListSchema = z.object({
  remitente:    z.object({ nombre: z.string().optional() }).passthrough().optional(),
  destinatario: z.object({ nombre: z.string().min(1) }).passthrough(),
  referencia:   z.string().optional(),
  fecha:        z.string().optional(),
  observaciones: z.string().optional(),
  items:        z.array(itemSchema).min(1),
});

export async function POST(request) {
  try {
    const raw = await request.json();
    const parsed = packingListSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json({ message: 'Datos inválidos', errors: parsed.error.flatten().fieldErrors }, { status: 400 });
    }
    const pdfBuffer = await generarPackingListCompletoPDF(parsed.data);
    const slug = (parsed.data.referencia || Date.now()).toString().replace(/[^a-zA-Z0-9_\-]/g, '-');

    return new NextResponse(pdfBuffer, {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="packing-list-${slug}.pdf"`,
      },
    });
  } catch (error) {
    logApiError(error, 'Error generando packing list PDF');
    return NextResponse.json({ message: 'Error al generar el packing list' }, { status: 500 });
  }
}
