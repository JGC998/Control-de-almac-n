import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { ollamaChat, parseJSON } from '@/lib/ollama';

export const dynamic = 'force-dynamic';
export const maxDuration = 300; // 5 minutos

// ─── Herramientas disponibles ─────────────────────────────────────────────────

const TOOLS = {
  productos_sin_fabricante: async () => {
    const rows = await db.producto.findMany({
      where: { fabricanteId: null, activo: true },
      take: 100,
      select: { id: true, nombre: true, referenciaFabricante: true },
      orderBy: { nombre: 'asc' },
    });
    return {
      descripcion: `${rows.length} productos activos sin fabricante`,
      filas: rows.map(r => ({ id: r.id, nombre: r.nombre, ref: r.referenciaFabricante ?? '—' })),
      columnas: [{ key: 'nombre', label: 'Producto' }, { key: 'ref', label: 'Ref. fabricante' }],
      propuesta: rows.length > 0 ? { tipo: 'asignar_fabricante', texto: '¿Quieres asignar fabricante a alguno de estos productos? Puedes hacerlo directamente desde la tabla.', accionable: true } : null,
    };
  },

  productos_sin_familia: async () => {
    const rows = await db.producto.findMany({
      where: { subfamiliaId: null, activo: true },
      take: 100,
      select: { id: true, nombre: true, referenciaFabricante: true },
      orderBy: { nombre: 'asc' },
    });
    return {
      descripcion: `${rows.length} productos activos sin familia asignada`,
      filas: rows.map(r => ({ id: r.id, nombre: r.nombre, ref: r.referenciaFabricante ?? '—' })),
      columnas: [{ key: 'nombre', label: 'Producto' }, { key: 'ref', label: 'Ref. fabricante' }],
      propuesta: rows.length > 0 ? { tipo: 'asignar_familia', texto: '¿Quieres asignarles familia/subfamilia? Puedes seleccionarla para cada producto desde la tabla.', accionable: true } : null,
    };
  },

  productos_sin_precio: async () => {
    const rows = await db.producto.findMany({
      where: { precioUnitario: 0, activo: true },
      take: 100,
      select: { id: true, nombre: true, referenciaFabricante: true },
      orderBy: { nombre: 'asc' },
    });
    return {
      descripcion: `${rows.length} productos activos con precio a 0 €`,
      filas: rows.map(r => ({ id: r.id, nombre: r.nombre, ref: r.referenciaFabricante ?? '—' })),
      columnas: [{ key: 'nombre', label: 'Producto' }, { key: 'ref', label: 'Ref. fabricante' }],
      propuesta: rows.length > 0 ? { tipo: 'ir_tarifas', texto: 'Puedes añadir tarifas de material en Configuración → Tarifas, o editar el precio manualmente en cada producto.', accionable: false } : null,
    };
  },

  stock_critico: async () => {
    const rows = await db.stock.findMany({
      where: { stockMinimo: { gt: 0 } },
      take: 50,
      select: { id: true, material: true, espesor: true, metrosDisponibles: true, stockMinimo: true, cantidadBobinas: true },
      orderBy: { material: 'asc' },
    });
    const criticos = rows.filter(s => s.metrosDisponibles < s.stockMinimo);
    const ok = rows.filter(s => s.metrosDisponibles >= s.stockMinimo);
    return {
      descripcion: `${criticos.length} materiales por debajo del stock mínimo (${ok.length} en nivel correcto)`,
      filas: criticos.map(s => ({
        id: s.id,
        material: `${s.material}${s.espesor ? ` ${s.espesor}mm` : ''}`,
        disponible: `${s.metrosDisponibles} m`,
        minimo: `${s.stockMinimo} m`,
        deficit: `−${(s.stockMinimo - s.metrosDisponibles).toFixed(0)} m`,
      })),
      columnas: [
        { key: 'material', label: 'Material' },
        { key: 'disponible', label: 'Disponible' },
        { key: 'minimo', label: 'Mínimo' },
        { key: 'deficit', label: 'Déficit' },
      ],
      propuesta: criticos.length > 0 ? { tipo: 'info', texto: 'Considera realizar pedidos de reposición para los materiales en déficit.', accionable: false } : null,
    };
  },

  pedidos_pendientes: async () => {
    const rows = await db.pedido.findMany({
      where: { estado: { in: ['PENDIENTE', 'EN_PROCESO', 'CONFIRMADO'] } },
      take: 50,
      select: { id: true, numero: true, estado: true, total: true, creadoEn: true, cliente: { select: { nombre: true } } },
      orderBy: { creadoEn: 'asc' },
    });
    return {
      descripcion: `${rows.length} pedidos activos (pendientes o en proceso)`,
      filas: rows.map(p => ({
        id: p.id,
        numero: p.numero,
        cliente: p.cliente?.nombre ?? '—',
        estado: p.estado,
        total: p.total ? `${Number(p.total).toFixed(2)} €` : '—',
        dias: Math.floor((Date.now() - new Date(p.creadoEn)) / 86400000),
      })),
      columnas: [
        { key: 'numero', label: 'Número' },
        { key: 'cliente', label: 'Cliente' },
        { key: 'estado', label: 'Estado' },
        { key: 'total', label: 'Total' },
        { key: 'dias', label: 'Días' },
      ],
      propuesta: null,
    };
  },

  estadisticas: async () => {
    const [totalProductos, productosActivos, totalClientes, totalPedidos, totalStock, importaciones] = await Promise.all([
      db.producto.count(),
      db.producto.count({ where: { activo: true } }),
      db.cliente.count(),
      db.pedido.count(),
      db.stock.aggregate({ _sum: { metrosDisponibles: true } }),
      db.importacionContenedor.count(),
    ]);
    const resumen = `Productos: ${totalProductos} (${productosActivos} activos) | Clientes: ${totalClientes} | Pedidos: ${totalPedidos} | Stock total: ${totalStock._sum?.metrosDisponibles?.toFixed(0) ?? 0} m | Importaciones: ${importaciones}`;
    return {
      descripcion: resumen,
      filas: [
        { id: '1', metrica: 'Productos totales', valor: totalProductos },
        { id: '2', metrica: 'Productos activos', valor: productosActivos },
        { id: '3', metrica: 'Clientes', valor: totalClientes },
        { id: '4', metrica: 'Pedidos', valor: totalPedidos },
        { id: '5', metrica: 'Metros en stock', valor: `${totalStock._sum?.metrosDisponibles?.toFixed(0) ?? 0} m` },
        { id: '6', metrica: 'Importaciones', valor: importaciones },
      ],
      columnas: [{ key: 'metrica', label: 'Métrica' }, { key: 'valor', label: 'Valor' }],
      propuesta: null,
    };
  },

  clientes_inactivos: async () => {
    const haceTresMeses = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
    const clientes = await db.cliente.findMany({
      take: 100,
      select: {
        id: true,
        nombre: true,
        email: true,
        pedidos: { select: { creadoEn: true }, orderBy: { creadoEn: 'desc' }, take: 1 },
      },
    });
    const inactivos = clientes.filter(c => {
      const ultimo = c.pedidos[0]?.creadoEn;
      return !ultimo || new Date(ultimo) < haceTresMeses;
    });
    return {
      descripcion: `${inactivos.length} clientes sin pedidos en los últimos 3 meses`,
      filas: inactivos.map(c => ({
        id: c.id,
        nombre: c.nombre,
        email: c.email ?? '—',
        ultimoPedido: c.pedidos[0]?.creadoEn ? new Date(c.pedidos[0].creadoEn).toLocaleDateString('es-ES') : 'Nunca',
      })),
      columnas: [
        { key: 'nombre', label: 'Cliente' },
        { key: 'email', label: 'Email' },
        { key: 'ultimoPedido', label: 'Último pedido' },
      ],
      propuesta: { tipo: 'info', texto: 'Considera hacer un seguimiento comercial a estos clientes inactivos.', accionable: false },
    };
  },

  ninguna: async () => null,
};

// ─── Clasificar intención ────────────────────────────────────────────────────

async function clasificarHerramienta(mensaje, historial) {
  const raw = await ollamaChat([
    {
      role: 'system',
      content:
        'Clasifica la solicitud en UNA de estas herramientas (escribe SOLO el nombre exacto): ' +
        'productos_sin_fabricante, productos_sin_familia, productos_sin_precio, ' +
        'stock_critico, pedidos_pendientes, estadisticas, clientes_inactivos, ninguna. ' +
        'Si es una pregunta general o conversación, responde: ninguna.',
    },
    ...historial.slice(-4),
    { role: 'user', content: mensaje },
  ], { timeout: 30000 });

  const nombre = raw.trim().toLowerCase().replace(/[^a-z_]/g, '');
  return Object.keys(TOOLS).includes(nombre) ? nombre : 'ninguna';
}

// ─── Generar respuesta ────────────────────────────────────────────────────────

async function generarRespuesta(mensaje, herramienta, datosTool, historial) {
  const contexto = datosTool ? `DATOS CONSULTADOS: ${datosTool.descripcion}` : '';

  const respRaw = await ollamaChat([
    {
      role: 'system',
      content:
        'Eres el asistente IA del CRM de un almacén de bandas transportadoras industriales en España. ' +
        'Responde siempre en español. Sé conciso (máximo 3 párrafos cortos). ' +
        'Analiza los datos y detecta oportunidades de mejora. ' +
        'No repitas todos los datos — ya se muestran en tabla. Resume e interpreta.',
    },
    ...historial.slice(-6),
    {
      role: 'user',
      content: datosTool
        ? `${mensaje}\n\n${contexto}`
        : mensaje,
    },
  ], { timeout: 300000 });

  return respRaw;
}

// ─── Handler ─────────────────────────────────────────────────────────────────

export async function POST(request) {
  try {
    const { mensaje, historial = [] } = await request.json();
    if (!mensaje?.trim()) return NextResponse.json({ error: 'Mensaje vacío' }, { status: 400 });

    // 1. Detectar herramienta
    const herramienta = await clasificarHerramienta(mensaje, historial);

    // 2. Ejecutar herramienta
    const datosTool = herramienta !== 'ninguna' ? await TOOLS[herramienta]() : null;

    // 3. Generar respuesta
    const texto = await generarRespuesta(mensaje, herramienta, datosTool, historial);

    return NextResponse.json({
      texto,
      herramienta,
      datos: datosTool ? {
        titulo: datosTool.descripcion,
        columnas: datosTool.columnas,
        filas: datosTool.filas,
      } : null,
      propuesta: datosTool?.propuesta ?? null,
    });
  } catch (err) {
    if (err.name === 'AbortError') {
      return NextResponse.json({ error: 'Ollama no respondió a tiempo.' }, { status: 504 });
    }
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
