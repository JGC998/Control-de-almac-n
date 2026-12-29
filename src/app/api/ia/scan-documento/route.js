import { NextResponse } from 'next/server';
import { ollamaGenerate, parseJSON } from '@/lib/ollama';

export const dynamic = 'force-dynamic';

// POST /api/ia/scan-documento  multipart: { imagen: File }
// Devuelve { bobinas: [ { referencia, espesor, ancho, metros, pesoKg, precioUSD, cantidad } ] }
// Requiere modelo de visión (qwen2.5vl:7b o llava)
export async function POST(request) {
  try {
    const form = await request.formData();
    const file = form.get('imagen');
    if (!file || typeof file === 'string') {
      return NextResponse.json({ error: 'Adjunta una imagen (campo "imagen")' }, { status: 400 });
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const base64 = buffer.toString('base64');

    const prompt = `Analiza este albarán o packing list de bandas transportadoras industriales.
Extrae TODAS las bobinas o artículos listados en la tabla y devuelve SOLO un JSON válido con este formato exacto:
{
  "bobinas": [
    {
      "referencia": "EP500/4 4+2",
      "espesor": 10,
      "ancho": 600,
      "metros": 100,
      "pesoKg": 85.5,
      "precioUSD": 320.00,
      "cantidad": 1
    }
  ]
}

Notas:
- espesor en mm (número)
- ancho en mm (número)
- metros: longitud de la bobina en metros (número)
- pesoKg: peso en kg (número, puede ser null si no aparece)
- precioUSD: precio en USD o la divisa indicada (número, puede ser null si no aparece)
- cantidad: número de bobinas de esa referencia (entero, default 1)
- Si no encuentras algún campo, ponlo null
- Solo el JSON, sin explicación`;

    const raw = await ollamaGenerate(prompt, base64, { timeout: 90000 });
    const parsed = parseJSON(raw);

    if (!parsed?.bobinas) {
      return NextResponse.json(
        { error: 'No se pudieron extraer bobinas del documento', raw },
        { status: 422 }
      );
    }

    return NextResponse.json({ bobinas: parsed.bobinas });
  } catch (err) {
    if (err.name === 'AbortError') {
      return NextResponse.json({ error: 'Timeout procesando la imagen (90s). Intenta con una imagen más clara.' }, { status: 504 });
    }
    if (err.message?.includes('404') || err.message?.includes('model')) {
      return NextResponse.json(
        { error: 'Modelo de visión no disponible. Ejecuta: ollama pull qwen2.5vl:7b' },
        { status: 503 }
      );
    }
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
