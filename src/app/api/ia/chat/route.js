import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { ollamaChat, parseJSON } from '@/lib/ollama';

export const dynamic = 'force-dynamic';

// POST /api/ia/chat  { pregunta: "¿cuánto stock de goma 8mm hay?" }
export async function POST(request) {
  try {
    const { pregunta } = await request.json();
    if (!pregunta?.trim()) return NextResponse.json({ error: 'Pregunta vacía' }, { status: 400 });

    // Paso 1: Detectar intención
    const intentRaw = await ollamaChat([
      {
        role: 'system',
        content:
          'Responde SOLO con JSON. Clasifica la intención de esta pregunta sobre un almacén de bandas transportadoras: ' +
          '{"intent": "stock|productos|pedidos|presupuestos|clientes|importaciones|general", ' +
          '"material": "GOMA|PVC|CARAMELO|FIELTRO|null", ' +
          '"espesor_mm": number_or_null, ' +
          '"cliente": "nombre_cliente_or_null", ' +
          '"keywords": ["palabra1"]}',
      },
      { role: 'user', content: pregunta },
    ], { format: 'json', timeout: 10000 });

    const intent = parseJSON(intentRaw) ?? { intent: 'general', keywords: [] };

    // Paso 2: Obtener datos relevantes de la BD
    let contexto = '';

    if (intent.intent === 'stock') {
      const where = {};
      if (intent.material && intent.material !== 'null') where.material = { contains: intent.material };
      if (intent.espesor_mm) where.espesor = intent.espesor_mm;
      const stocks = await db.stock.findMany({
        where,
        take: 20,
        select: { material: true, espesor: true, metrosDisponibles: true, cantidadBobinas: true, stockMinimo: true, proveedor: { select: { nombre: true } } },
        orderBy: { material: 'asc' },
      });
      if (stocks.length) {
        contexto = 'DATOS DE STOCK:\n' + stocks.map(s =>
          `- ${s.material}${s.espesor ? ` ${s.espesor}mm` : ''}: ${s.metrosDisponibles}m (${s.cantidadBobinas ?? 0} bobinas)${s.stockMinimo > 0 ? `, mínimo ${s.stockMinimo}m` : ''}${s.proveedor ? ` [${s.proveedor.nombre}]` : ''}`
        ).join('\n');
      } else {
        contexto = 'No hay registros de stock para ese material/espesor.';
      }

    } else if (intent.intent === 'productos') {
      const keywords = intent.keywords ?? [];
      const where = {
        OR: [
          ...keywords.map(k => ({ nombre: { contains: k } })),
          ...(intent.material && intent.material !== 'null' ? [{ material: { nombre: { contains: intent.material } } }] : []),
        ],
      };
      const productos = await db.producto.findMany({
        where: where.OR?.length ? where : {},
        take: 15,
        select: { nombre: true, referenciaFabricante: true, precioUnitario: true, pesoUnitario: true },
        orderBy: { nombre: 'asc' },
      });
      contexto = productos.length
        ? 'PRODUCTOS:\n' + productos.map(p => `- ${p.nombre}${p.referenciaFabricante ? ` [${p.referenciaFabricante}]` : ''}: ${p.precioUnitario}€`).join('\n')
        : 'No se encontraron productos.';

    } else if (intent.intent === 'pedidos') {
      const where = {};
      if (intent.cliente) where.cliente = { nombre: { contains: intent.cliente } };
      const pedidos = await db.pedido.findMany({
        where,
        take: 10,
        orderBy: { creadoEn: 'desc' },
        select: { numero: true, estado: true, total: true, creadoEn: true, cliente: { select: { nombre: true } } },
      });
      contexto = pedidos.length
        ? 'PEDIDOS RECIENTES:\n' + pedidos.map(p => `- ${p.numero} | ${p.cliente?.nombre} | ${p.estado} | ${p.total}€`).join('\n')
        : 'No se encontraron pedidos.';

    } else if (intent.intent === 'importaciones') {
      const importaciones = await db.importacionContenedor.findMany({
        take: 5,
        orderBy: { creadaEn: 'desc' },
        select: { descripcion: true, estado: true, numContenedor: true, totalMetros: true, costeProducto: true, fechaLlegada: true, proveedor: { select: { nombre: true } } },
      });
      contexto = importaciones.length
        ? 'IMPORTACIONES RECIENTES:\n' + importaciones.map(i =>
            `- ${i.numContenedor ?? i.descripcion ?? 'Sin nº'} | ${i.proveedor?.nombre ?? 'Sin proveedor'} | ${i.estado} | ${i.totalMetros}m | ${i.costeProducto}€${i.fechaLlegada ? ` | llegada ${new Date(i.fechaLlegada).toLocaleDateString('es-ES')}` : ''}`
          ).join('\n')
        : 'No hay importaciones registradas.';

    } else if (intent.intent === 'clientes') {
      const keywords = intent.keywords ?? [];
      const clientes = await db.cliente.findMany({
        where: keywords.length ? { OR: keywords.map(k => ({ nombre: { contains: k } })) } : {},
        take: 10,
        select: { nombre: true, email: true, telefono: true },
        orderBy: { nombre: 'asc' },
      });
      contexto = clientes.length
        ? 'CLIENTES:\n' + clientes.map(c => `- ${c.nombre}${c.email ? ` | ${c.email}` : ''}${c.telefono ? ` | ${c.telefono}` : ''}`).join('\n')
        : 'No se encontraron clientes.';

    } else {
      contexto = 'No tengo datos específicos para esta consulta. Respondo con conocimiento general del almacén.';
    }

    // Paso 3: Generar respuesta con contexto
    const respuesta = await ollamaChat([
      {
        role: 'system',
        content:
          'Eres el asistente del CRM de un almacén de bandas transportadoras industriales en España. ' +
          'Responde en español de forma concisa y directa. ' +
          'Usa los datos proporcionados. Si no hay datos relevantes, dilo claramente.',
      },
      { role: 'user', content: `${pregunta}\n\nDATOS DISPONIBLES:\n${contexto}` },
    ], { timeout: 25000 });

    return NextResponse.json({ respuesta, intent: intent.intent, contexto });
  } catch (err) {
    if (err.name === 'AbortError') {
      return NextResponse.json({ error: 'Ollama no respondió a tiempo (timeout)' }, { status: 504 });
    }
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
