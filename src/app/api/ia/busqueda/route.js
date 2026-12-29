import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { ollamaChat, parseJSON } from '@/lib/ollama';

export const dynamic = 'force-dynamic';

// GET /api/ia/busqueda?q=...
// Interpreta la búsqueda en lenguaje natural y devuelve resultados semánticos
export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const q = searchParams.get('q')?.trim();
  if (!q || q.length < 3) return NextResponse.json({ results: [], interpretation: null });

  try {
    const raw = await ollamaChat([
      {
        role: 'system',
        content:
          'Eres un asistente de un almacén de bandas transportadoras industriales en España. ' +
          'El usuario escribe una búsqueda en lenguaje natural. ' +
          'Extrae en JSON los términos de búsqueda más útiles para buscar en la base de datos: ' +
          '{"terminos": ["palabra1","palabra2"], "material": "GOMA|PVC|CARAMELO|FIELTRO|null", "espesor_mm": number_or_null, "tipo": "producto|cliente|pedido|presupuesto|any"}. ' +
          'Solo responde con el JSON, sin explicación.',
      },
      { role: 'user', content: q },
    ], { format: 'json', timeout: 15000 });

    const parsed = parseJSON(raw) ?? { terminos: [q], tipo: 'any' };
    const terminos = Array.isArray(parsed.terminos) && parsed.terminos.length ? parsed.terminos : [q];
    const tipo = parsed.tipo ?? 'any';

    const productWhere = {
      OR: [
        ...terminos.map(t => ({ nombre: { contains: t } })),
        ...terminos.map(t => ({ referenciaFabricante: { contains: t } })),
        ...(parsed.material && parsed.material !== 'null'
          ? [{ material: { nombre: { contains: parsed.material } } }]
          : []),
      ],
    };

    const clienteWhere  = { OR: terminos.map(t => ({ nombre: { contains: t } })) };
    const docWhere = num => ({
      OR: [
        ...terminos.map(t => ({ [num]: { contains: t } })),
        ...terminos.map(t => ({ cliente: { nombre: { contains: t } } })),
      ],
    });

    const buscarProductos   = tipo === 'any' || tipo === 'producto';
    const buscarClientes    = tipo === 'any' || tipo === 'cliente';
    const buscarPedidos     = tipo === 'any' || tipo === 'pedido';
    const buscarPresupuestos = tipo === 'any' || tipo === 'presupuesto';

    const [clientes, productos, pedidos, presupuestos] = await Promise.all([
      buscarClientes    ? db.cliente.findMany({ where: clienteWhere, take: 5, select: { id: true, nombre: true, email: true } }) : [],
      buscarProductos   ? db.producto.findMany({ where: productWhere, take: 8, include: { material: { select: { nombre: true } } } }) : [],
      buscarPedidos     ? db.pedido.findMany({ where: docWhere('numero'), take: 5, select: { id: true, numero: true, estado: true, total: true, cliente: { select: { nombre: true } } } }) : [],
      buscarPresupuestos ? db.presupuesto.findMany({ where: docWhere('numero'), take: 5, select: { id: true, numero: true, estado: true, total: true, cliente: { select: { nombre: true } } } }) : [],
    ]);

    const results = [
      ...clientes.map(c    => ({ id: c.id, nombre: c.nombre, email: c.email, type: 'cliente', iaResult: true })),
      ...productos.map(p   => ({ id: p.id, nombre: p.nombre, referencia: p.referenciaFabricante, materialNombre: p.material?.nombre, type: 'producto', iaResult: true })),
      ...pedidos.map(p     => ({ id: p.id, numero: p.numero, estado: p.estado, total: p.total ? Number(p.total) : null, clienteNombre: p.cliente?.nombre, type: 'pedido', iaResult: true })),
      ...presupuestos.map(q => ({ id: q.id, numero: q.numero, estado: q.estado, total: q.total ? Number(q.total) : null, clienteNombre: q.cliente?.nombre, type: 'presupuesto', iaResult: true })),
    ];

    return NextResponse.json({ results, interpretation: parsed });
  } catch (err) {
    if (err.name === 'AbortError') {
      return NextResponse.json({ error: 'Ollama no respondió a tiempo', results: [] }, { status: 504 });
    }
    return NextResponse.json({ error: err.message, results: [] }, { status: 500 });
  }
}
