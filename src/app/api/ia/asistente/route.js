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

  analizar_nombres_fabricante: async (params) => {
    const busqueda = params?.fabricante ?? '';
    const todosFabricantes = await db.fabricante.findMany({ select: { id: true, nombre: true } });
    const fabricante = todosFabricantes.find(f =>
      f.nombre.toLowerCase().includes(busqueda.toLowerCase())
    );
    if (!fabricante) return {
      descripcion: `No se encontró fabricante "${busqueda}"`,
      filas: [], columnas: [], propuesta: null,
    };
    const productos = await db.producto.findMany({
      where: { fabricanteId: fabricante.id, activo: true },
      take: 60,
      select: {
        id: true, nombre: true, material: true, espesor: true,
        ancho: true, largo: true, referenciaFabricante: true,
        subfamilia: { select: { nombre: true } },
      },
      orderBy: { nombre: 'asc' },
    });
    return {
      descripcion: `${productos.length} productos activos de ${fabricante.nombre}`,
      filas: productos.map(p => ({
        id: p.id,
        nombreActual: p.nombre,
        subfamilia: p.subfamilia?.nombre ?? '—',
        material: p.material ?? '—',
        espesor: p.espesor ? `${p.espesor}mm` : '—',
        dimensiones: p.ancho && p.largo ? `${p.ancho}×${p.largo}` : '—',
        ref: p.referenciaFabricante ?? '—',
        nombrePropuesto: '',
      })),
      columnas: [
        { key: 'nombreActual', label: 'Nombre actual' },
        { key: 'subfamilia', label: 'Subfamilia' },
        { key: 'espesor', label: 'Espesor' },
        { key: 'dimensiones', label: 'Dimensiones' },
        { key: 'nombrePropuesto', label: 'Nombre propuesto' },
      ],
      propuesta: {
        tipo: 'renombrar_productos',
        texto: 'Revisa y edita los nombres propuestos. Pulsa "Guardar cambios" para aplicarlos.',
        accionable: true,
      },
      fabricanteNombre: fabricante.nombre,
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
        'Clasifica la solicitud en UNA herramienta. Responde SOLO con JSON: {"herramienta":"...","params":{}}.\n' +
        'Herramientas disponibles:\n' +
        '- productos_sin_fabricante\n' +
        '- productos_sin_familia\n' +
        '- productos_sin_precio\n' +
        '- stock_critico\n' +
        '- pedidos_pendientes\n' +
        '- estadisticas\n' +
        '- clientes_inactivos\n' +
        '- analizar_nombres_fabricante (params: {"fabricante":"NOMBRE"}) — cuando piden analizar nombres/nomenclaturas de un fabricante\n' +
        '- ninguna — para conversación o preguntas generales\n' +
        'Ejemplo: {"herramienta":"analizar_nombres_fabricante","params":{"fabricante":"ALDAMA"}}',
    },
    ...historial.slice(-4),
    { role: 'user', content: mensaje },
  ], { format: 'json', timeout: 30000 });

  const parsed = parseJSON(raw);
  const nombre = parsed?.herramienta?.trim().toLowerCase() ?? 'ninguna';
  const params = parsed?.params ?? {};
  return { herramienta: Object.keys(TOOLS).includes(nombre) ? nombre : 'ninguna', params };
}

// ─── Generar nombres propuestos con Ollama ────────────────────────────────────

async function generarNombresPropuestos(filas, fabricanteNombre) {
  const lista = filas.map(f =>
    `ID:${f.id} | Actual:"${f.nombreActual}" | Subfamilia:${f.subfamilia} | Material:${f.material} | Espesor:${f.espesor} | Dim:${f.dimensiones}`
  ).join('\n');

  const raw = await ollamaChat([
    {
      role: 'system',
      content:
        `Eres un experto en nomenclatura industrial. Genera nombres estandarizados para productos de un almacén de bandas transportadoras.\n` +
        `REGLA: El nombre debe seguir el patrón: ABREV_SUBFAMILIA - ${fabricanteNombre} - DESCRIPCION_CORTA\n` +
        `Donde ABREV_SUBFAMILIA son las iniciales de la subfamilia (ej: "Faldón" → "FA", "Cierre Tronco" → "CT", "Faldeta" → "FA").\n` +
        `DESCRIPCION_CORTA resume el producto: espesor + dimensiones si las hay (ej: "6mm-550x640"), o referencia si la tiene.\n` +
        `Ejemplos correctos: "FA - ALDAMA - 6mm-550x640", "CT - ALDAMA - 12mm-600x1200", "FA - ALDAMA - 15mm-680x550"\n` +
        `Responde SOLO con JSON: {"productos":[{"id":"...","nombrePropuesto":"..."}]}`,
    },
    { role: 'user', content: `Genera nombres para estos productos de ${fabricanteNombre}:\n${lista}` },
  ], { format: 'json', timeout: 240000 });

  const parsed = parseJSON(raw);
  return parsed?.productos ?? [];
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

// ─── Handler con SSE ──────────────────────────────────────────────────────────

export async function POST(request) {
  const { mensaje, historial = [] } = await request.json();
  if (!mensaje?.trim()) return NextResponse.json({ error: 'Mensaje vacío' }, { status: 400 });

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      function send(data) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));
      }

      try {
        // Paso 1: clasificar
        send({ tipo: 'progreso', texto: 'Analizando tu pregunta…' });
        const { herramienta, params } = await clasificarHerramienta(mensaje, historial);

        // Paso 2: consultar BD
        let datosTool = null;
        if (herramienta !== 'ninguna') {
          send({ tipo: 'progreso', texto: 'Consultando base de datos…' });
          datosTool = await TOOLS[herramienta](params);
        }

        // Paso 3: generar nombres propuestos (solo para analizar_nombres_fabricante)
        if (herramienta === 'analizar_nombres_fabricante' && datosTool?.filas?.length) {
          send({ tipo: 'progreso', texto: `Generando nombres para ${datosTool.filas.length} productos… (puede tardar varios minutos)` });
          const propuestas = await generarNombresPropuestos(datosTool.filas, datosTool.fabricanteNombre);
          datosTool.filas = datosTool.filas.map(f => {
            const p = propuestas.find(x => x.id === f.id);
            return { ...f, nombrePropuesto: p?.nombrePropuesto ?? f.nombreActual };
          });
        }

        // Paso 4: redactar respuesta
        send({ tipo: 'progreso', texto: 'Redactando respuesta…' });
        const texto = await generarRespuesta(mensaje, herramienta, datosTool, historial);

        // Resultado final
        send({
          tipo: 'resultado',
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
        send({
          tipo: 'error',
          error: err.name === 'AbortError' ? 'Ollama no respondió a tiempo.' : err.message,
        });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
    },
  });
}
