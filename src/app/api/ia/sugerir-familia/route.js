import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { ollamaChat, parseJSON } from '@/lib/ollama';

export const dynamic = 'force-dynamic';

// POST /api/ia/sugerir-familia  { nombre: "CT - ALDAMA - 2026" }
// Devuelve { subfamiliaId, subfamiliaNombre, familiaNombre } o null
export async function POST(request) {
  try {
    const { nombre } = await request.json();
    if (!nombre?.trim()) return NextResponse.json(null);

    // Obtener todas las subfamilias para incluirlas en el prompt
    const familias = await db.familia.findMany({
      select: { id: true, nombre: true, subfamilias: { select: { id: true, nombre: true } } },
    });
    const listaSubfamilias = familias.flatMap(f =>
      (f.subfamilias ?? []).map(s => `${f.nombre} / ${s.nombre} (id:${s.id})`)
    ).join('\n');

    if (!listaSubfamilias) return NextResponse.json(null);

    const raw = await ollamaChat([
      {
        role: 'system',
        content:
          'Dado el nombre de un producto de bandas transportadoras, sugiere la familia/subfamilia más apropiada. ' +
          'Lista de opciones:\n' + listaSubfamilias + '\n\n' +
          'Responde SOLO con JSON: {"subfamiliaId": "id_exacto", "subfamiliaNombre": "nombre", "familiaNombre": "nombre"} ' +
          'o {"subfamiliaId": null} si no estás seguro.',
      },
      { role: 'user', content: nombre },
    ], { format: 'json', timeout: 15000 });

    const parsed = parseJSON(raw);
    if (!parsed?.subfamiliaId) return NextResponse.json(null);

    // Verificar que el id existe
    const sub = familias.flatMap(f => f.subfamilias ?? []).find(s => s.id === parsed.subfamiliaId);
    if (!sub) return NextResponse.json(null);

    return NextResponse.json(parsed);
  } catch {
    return NextResponse.json(null);
  }
}
