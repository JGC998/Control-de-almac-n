import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import fs from 'fs/promises';
import path from 'path';
import QRCode from 'qrcode';
import { logApiError } from '@/lib/logger';
import { db } from '@/lib/db';
import { generarCodigo } from './producto-utils';

// Formato español: 34.080,64
const fmtN = (v, dec = 2) => {
  const n = typeof v === 'number' ? v : parseFloat(v) || 0;
  return isFinite(n)
    ? n.toLocaleString('es-ES', { minimumFractionDigits: dec, maximumFractionDigits: dec })
    : (0).toLocaleString('es-ES', { minimumFractionDigits: dec, maximumFractionDigits: dec });
};

// Formatea milímetros sin decimales (es-ES) — e.g. 1200 → "1.200"
const fmtMmVal = n => Number(n).toLocaleString('es-ES', { maximumFractionDigits: 0 });

// Para columnas PDF de dimensiones — mantiene separador de miles es-ES
const fmtMmCol = n => `${fmtMmVal(n)}mm`;

// Parsea detallesTecnicos JSON de un item de pedido/presupuesto; null si no existe o está malformado
function parseDetTecnicos(item) {
  try { return item.detallesTecnicos ? JSON.parse(item.detallesTecnicos) : null; }
  catch { return null; }
}

// Fallbacks para cuando ConfiguracionEmisor / Config no estén configurados
const COMPANY_ADDRESS_FALLBACK = '';
const COMPANY_PHONE_FALLBACK   = '';

// Caché de info de emisor con TTL de 5 minutos
let _emisorCache = null;
let _emisorCacheAt = 0;
const EMISOR_TTL_MS = 5 * 60 * 1000;
export function clearEmisorCache() { _emisorCache = null; _emisorCacheAt = 0; }

async function getEmisorInfo() {
    if (_emisorCache && (Date.now() - _emisorCacheAt) < EMISOR_TTL_MS) return _emisorCache;
    try {
        const [emisor, phoneConfig] = await Promise.all([
            db.configuracionEmisor.findUnique({ where: { id: 1 } }),
            db.config.findUnique({ where: { key: 'empresa_telefono' } }),
        ]);
        _emisorCache = {
            nombre:  emisor?.nombre   || '',
            nif:     emisor?.nif      || '',
            address: emisor?.direccion || COMPANY_ADDRESS_FALLBACK,
            phone:   phoneConfig?.value || COMPANY_PHONE_FALLBACK,
        };
        _emisorCacheAt = Date.now();
        return _emisorCache;
    } catch {
        return { nombre: '', nif: '', address: COMPANY_ADDRESS_FALLBACK, phone: COMPANY_PHONE_FALLBACK };
    }
}

// Caché de logo en memoria: se lee una sola vez por proceso
let _logoBase64 = null;
async function getLogoBase64() {
    if (_logoBase64) return _logoBase64;
    try {
        const logoPath = path.join(process.cwd(), 'public', 'logo-crm.png');
        const buffer = await fs.readFile(logoPath);
        _logoBase64 = buffer.toString('base64');
        return _logoBase64;
    } catch {
        return null;
    }
}

export async function generateBudgetPDF(quote, ivaRate = 0.21) {
    try {
        const doc = new jsPDF();
        const client = quote.cliente;
        const { nombre, nif, address, phone } = await getEmisorInfo();

        // --- Añadir Logo (cacheado en memoria) ---
        const logoBase64 = await getLogoBase64();
        if (logoBase64) {
            doc.addImage(`data:image/png;base64,${logoBase64}`, 'PNG', 145, 15, 50, 15);
        }

        // --- Header ---
        doc.setFontSize(20);
        doc.setFont("helvetica", "bold");
        doc.text("PRESUPUESTO", 14, 22);

        doc.setFontSize(10);
        let emisorY = 32;
        if (nombre) { doc.setFont("helvetica", "bold"); doc.text(nombre, 200, emisorY, { align: 'right' }); emisorY += 6; doc.setFont("helvetica", "normal"); }
        if (nif)    { doc.text(`NIF: ${nif}`, 200, emisorY, { align: 'right' }); emisorY += 6; }
        doc.text(address, 200, emisorY, { align: 'right' }); emisorY += 6;
        doc.text(`Teléfono: ${phone}`, 200, emisorY, { align: 'right' });

        // --- Info Presupuesto ---
        doc.setFontSize(12);
        doc.setFont("helvetica", "bold");
        doc.text(`Número:`, 14, 36);
        doc.setFont("helvetica", "normal");
        doc.text(`${quote.numero}`, 38, 36);

        doc.setFont("helvetica", "bold");
        doc.text(`Fecha:`, 14, 42);
        doc.setFont("helvetica", "normal");
        const formattedDate = new Date(quote.fechaCreacion).toLocaleDateString('es-ES');
        doc.text(formattedDate, 38, 42);

        // --- Info Cliente ---
        const cBoxX = 14, cBoxY = 55, cBoxW = 90, cLineH = 6;
        const cTextX = 20, cMaxW = cBoxW - 12;
        doc.setFontSize(10);
        doc.setFont("helvetica", "normal");
        const cNombreLines = client ? doc.splitTextToSize(client.nombre || 'Sin cliente', cMaxW) : ['Sin cliente'];
        const cDirLines = client && client.direccion ? doc.splitTextToSize(client.direccion, cMaxW) : [];
        const cEmailLines = client && client.email ? doc.splitTextToSize(client.email, cMaxW) : [];
        const cAllLines = [...cNombreLines, ...cDirLines, ...cEmailLines];
        const cBoxH = Math.max(28, 10 + cAllLines.length * cLineH + 4);
        doc.rect(cBoxX, cBoxY, cBoxW, cBoxH);
        doc.setFontSize(12);
        doc.setFont("helvetica", "bold");
        doc.text("Cliente:", cTextX, cBoxY + 6);
        doc.setFontSize(10);
        doc.setFont("helvetica", "normal");
        let cLineY = cBoxY + 13;
        cAllLines.forEach(line => { doc.text(line, cTextX, cLineY); cLineY += cLineH; });
        const tableStartY = cBoxY + cBoxH + 7;

        // --- Tabla de Items ---
        // NOTA: Se asume que los items ya vienen con los cálculos de venta (unitPriceVenta, etc)
        // o se procesan antes de llamar a esta función.
        // Para simplificar, recalcularemos aquí si es necesario o asumiremos que se pasa el quote "enriquecido".
        // PERO, para ser consistentes con la API anterior, vamos a REPLICAR el cálculo si no viene.

        // Mejor estrategia: La API debe pasar los items YA CALCULADOS o procesados.
        // Pero si queremos ser robustos, podemos comprobar.
        // Por ahora, asumimos que 'quote.items' tiene las propiedades necesarias o las calculamos al vuelo.

        // REPLICA DE LÓGICA DE CÁLCULO (Simplificada/Adaptada)
        // Necesitamos las margin rules si no vienen en el objeto quote.
        // Para un PDF generator puro, lo ideal es recibir los datos ya listos.
        // Vamos a asumir que 'quote.items' tiene 'unitPriceVenta' y 'totalVentaItem'.
        // SI NO, usamos 'unitPrice' como fallback (aunque sea costo, si no hay más info).

        const dash = '—';
        const getBudgetDescripcion = (item) => {
            const det = parseDetTecnicos(item);
            if (det?.material && det?.tipoPieza) {
                if (det.tipoPieza === 'ROLLO') return `Rollo de ${det.material}`;
                if (det.tipoPieza === 'TIRAS') return `Tira de ${det.material}`;
                return `Pieza de ${det.material}`;
            }
            return item.descripcion || item.producto?.nombre || '';
        };
        const getBudgetMaterial = (item) => {
            if (item.producto?.material?.nombre) return item.producto.material.nombre;
            const det = parseDetTecnicos(item);
            return det?.material || (det?.dimensiones ? 'PVC' : dash);
        };
        const getBudgetEspesor = (item) => {
            if (item.producto?.espesor != null) return `${item.producto.espesor}mm`;
            const det = parseDetTecnicos(item);
            return det?.dimensiones?.espesor != null ? `${det.dimensiones.espesor}mm` : dash;
        };
        const getBudgetAncho = (item) => {
            if (item.producto?.ancho != null) return fmtMmCol(item.producto.ancho);
            const det = parseDetTecnicos(item);
            return det?.dimensiones?.ancho != null ? fmtMmCol(det.dimensiones.ancho) : dash;
        };
        const getBudgetLargo = (item) => {
            if (item.producto?.largo != null) return fmtMmCol(item.producto.largo);
            const det = parseDetTecnicos(item);
            return det?.dimensiones?.largo != null ? fmtMmCol(det.dimensiones.largo) : dash;
        };

        const tableColumn = ["Descripción", "Material", "Esp.", "Ancho", "Largo", "Cant.", "P. Unit.", "Total"];
        const tableRows = [];

        (quote.items || []).forEach(item => {
            const precio = item.unitPriceVenta ?? item.unitPrice ?? 0;
            const total = item.totalVentaItem ?? (precio * item.quantity);

            tableRows.push([
                getBudgetDescripcion(item),
                getBudgetMaterial(item),
                getBudgetEspesor(item),
                getBudgetAncho(item),
                getBudgetLargo(item),
                item.quantity,
                `${fmtN(precio)} €`,
                `${fmtN(total)} €`,
            ]);
        });

        autoTable(doc, {
            head: [tableColumn],
            body: tableRows,
            startY: tableStartY,
            theme: 'grid',
            styles: { fontSize: 8, cellPadding: 2 },
            headStyles: { fillColor: [31, 45, 58], textColor: 255, fontStyle: 'bold', fontSize: 7 },
            columnStyles: {
                // Desc+Mat+Esp+Ancho+Largo+Cant+PU+Total ~182mm total
                0: { cellWidth: 50 },
                1: { cellWidth: 20, fontSize: 7 },
                2: { halign: 'center', cellWidth: 14, fontSize: 7 },
                3: { halign: 'center', cellWidth: 16, fontSize: 7 },
                4: { halign: 'center', cellWidth: 16, fontSize: 7 },
                5: { halign: 'center', cellWidth: 12 },
                6: { halign: 'right',  cellWidth: 26 },
                7: { halign: 'right',  cellWidth: 28 },
            },
        });

        const finalY = doc.lastAutoTable.finalY;

        // --- Totales ---
        doc.setFontSize(10);
        doc.text(`Subtotal:`, 145, finalY + 10);
        doc.text(`${fmtN(quote.subtotal || 0)} €`, 198, finalY + 10, { align: 'right' });

        doc.text(`IVA (${fmtN(ivaRate * 100, 0)}%):`, 145, finalY + 16);
        doc.text(`${fmtN(quote.tax || 0)} €`, 198, finalY + 16, { align: 'right' });

        doc.setFontSize(12);
        doc.setFont("helvetica", "bold");
        doc.text(`TOTAL:`, 145, finalY + 24);
        doc.text(`${fmtN(quote.total || 0)} €`, 198, finalY + 24, { align: 'right' });

        // --- Footer / Notas ---
        let notesY = finalY + 35;
        doc.setFontSize(8);
        doc.setFont("helvetica", "bold");
        doc.text("Nota Importante:", 14, notesY);
        doc.setFont("helvetica", "normal");
        doc.text("Este presupuesto tiene una validez de quince (15) días desde la fecha presupuestada.", 14, notesY + 4);

        if (quote.notas) {
            notesY += 10;
            doc.setFont("helvetica", "bold");
            doc.text("Notas:", 14, notesY);
            doc.setFont("helvetica", "normal");
            doc.text(quote.notas, 14, notesY + 4, { maxWidth: 180 });
        }

        // --- Desglose Bandas PVC (segunda página, si hay) ---
        const bandasPVC = (quote.items || [])
            .map(item => {
                if (!item.detallesTecnicos) return null;
                try {
                    const dt = JSON.parse(item.detallesTecnicos);
                    if (dt.tipo === 'metraje') return null;
                    return { quantity: item.quantity, dt, unitPriceVenta: item.unitPriceVenta ?? item.unitPrice };
                } catch { return null; }
            })
            .filter(Boolean);

        if (bandasPVC.length > 0) {
            doc.addPage();

            if (logoBase64) {
                doc.addImage(`data:image/png;base64,${logoBase64}`, 'PNG', 145, 15, 50, 15);
            }

            doc.setFontSize(18);
            doc.setFont("helvetica", "bold");
            doc.text("DESGLOSE DE BANDAS PVC", 14, 22);

            doc.setFontSize(9);
            doc.setFont("helvetica", "normal");
            doc.text(`Presupuesto Nº: ${quote.numero}`, 14, 30);
            doc.text(new Date(quote.fechaCreacion).toLocaleDateString('es-ES'), 14, 36);
            if (client) doc.text(`Cliente: ${client.nombre}`, 14, 42);

            let y = 52;

            bandasPVC.forEach((item, idx) => {
                const { dt } = item;
                const dim = dt.dimensiones || {};
                const confLabel = dt.tipoConfeccion === 'VULCANIZADA' ? 'Sin Fin (Vulcanizado)' : dt.tipoConfeccion === 'GRAPA' ? 'Con Grapa' : 'Abierta (sin vulcanizado)';
                const headerTitle = `Banda ${idx + 1} — PVC${dim.espesor ? ' ' + dim.espesor + 'mm' : ''}${dt.color ? ' ' + dt.color : ''}`;

                doc.setFillColor(45, 45, 45);
                doc.rect(14, y, 182, 9, 'F');
                doc.setFontSize(10);
                doc.setFont("helvetica", "bold");
                doc.setTextColor(255, 255, 255);
                doc.text(`${headerTitle}   ×${item.quantity} ud.`, 17, y + 6);
                doc.setTextColor(0, 0, 0);
                y += 13;

                const precioMaterialBase = dt.precioMaterial ?? 0;
                const costeVulcanizadoBase = dt.costeVulcanizado ?? 0;
                const costeTacosBase = dt.costeTacos ?? 0;
                const precioBaseDesglose = precioMaterialBase + costeVulcanizadoBase + costeTacosBase;
                // Escalar componentes al precio de venta real (con margen aplicado)
                const precioUnitario = item.unitPriceVenta ?? precioBaseDesglose;
                const factor = precioBaseDesglose > 0 ? precioUnitario / precioBaseDesglose : 1;
                const precioMaterial = precioMaterialBase * factor;
                const costeVulcanizado = costeVulcanizadoBase * factor;
                const costeTacos = costeTacosBase * factor;
                const precioTotal = precioUnitario * item.quantity;

                const bandaRows = [
                    ['Ancho', dim.ancho ? formatMm(dim.ancho) : '—'],
                    ['Largo', dim.largo ? formatMm(dim.largo) : '—'],
                    ['Espesor', dim.espesor ? `${dim.espesor} mm` : '—'],
                    ['Tipo de vulcanizado', confLabel],
                    ['Unidades', `${item.quantity} ud.`],
                    ['Material', `${fmtN(precioMaterial)} €`],
                ];

                if (costeVulcanizado > 0) {
                    const vulcLabel = dt.tipoConfeccion === 'GRAPA' ? 'Confección (Grapa)' : 'Vulcanizado';
                    bandaRows.push([vulcLabel, `${fmtN(costeVulcanizado)} €`]);
                }
                if (costeTacos > 0) {
                    bandaRows.push(['Tacos', `${fmtN(costeTacos)} €`]);
                }
                bandaRows.push(['Precio Unitario', `${fmtN(precioUnitario)} €`]);
                bandaRows.push([`Total (×${item.quantity} ud.)`, `${fmtN(precioTotal)} €`]);

                autoTable(doc, {
                    startY: y,
                    head: [['Concepto', 'Valor']],
                    body: bandaRows,
                    theme: 'grid',
                    styles: { fontSize: 9 },
                    headStyles: { fillColor: [80, 80, 80], textColor: 255, fontStyle: 'bold' },
                    columnStyles: { 0: { cellWidth: 80, fontStyle: 'bold' }, 1: { cellWidth: 'auto' } },
                });
                y = doc.lastAutoTable.finalY + 14;

                if (idx < bandasPVC.length - 1) {
                    doc.setDrawColor(180, 180, 180);
                    doc.line(14, y - 7, 196, y - 7);
                }
            });
        }

        // Retorna Buffer (ArrayBuffer)
        return doc.output('arraybuffer');

    } catch (error) {
        logApiError(error, "Error generating PDF");
        throw error;
    }
}

function formatMm(value) {
    return Math.round(parseFloat(value) || 0).toLocaleString('de-DE') + ' mm';
}

// Formatea la columna "Detalles" de un item (metrajes, bandas PVC, ref. fabricante)
function formatDetallesTecnicos(item) {
    if (!item.detallesTecnicos) return item.producto?.referenciaFabricante || '';
    try {
        const dt = JSON.parse(item.detallesTecnicos);
        if (dt.tipo === 'metraje') {
            const fmtMm = n => Number(n).toLocaleString('es-ES', { maximumFractionDigits: 0 });
            return `${fmtMm(dt.ancho)}mm × ${fmtMm(dt.largo)}mm`;
        }
        if (dt.dimensiones) {
            const dim = dt.dimensiones;
            const confLabel = dt.tipoConfeccion === 'VULCANIZADA' ? 'Sin Fin' : dt.tipoConfeccion === 'GRAPA' ? 'Grapa' : 'Abierta';
            let lines = `${dim.ancho} × ${dim.largo} mm · ${confLabel}`;
            if (dt.color) lines += ` · ${dt.color}`;
            if (dt.tacos) lines += `\nTacos ${dt.tacos.tipo} ${dt.tacos.altura}mm (paso: ${dt.tacos.paso}mm)`;
            return lines;
        }
    } catch { /* not JSON */ }
    return item.detallesTecnicos;
}

export async function generateOrderPDF(order, config = {}) {
    try {
        const doc = new jsPDF();
        const client = order.cliente;
        const { nombre, nif, address, phone } = await getEmisorInfo();

        // --- Añadir Logo (cacheado en memoria) ---
        const logoBase64 = await getLogoBase64();
        if (logoBase64) {
            doc.addImage(`data:image/png;base64,${logoBase64}`, 'PNG', 145, 15, 50, 15);
        }

        // --- Header ---
        doc.setFontSize(20);
        doc.setFont("helvetica", "bold");
        doc.text("NOTA DE TRABAJO", 14, 22);

        doc.setFontSize(10);
        doc.setFont("helvetica", "normal");
        let headerY = 32;
        if (nombre) { doc.setFont("helvetica", "bold"); doc.text(nombre, 200, headerY, { align: 'right' }); headerY += 6; doc.setFont("helvetica", "normal"); }
        if (nif)    { doc.text(`NIF: ${nif}`, 200, headerY, { align: 'right' }); headerY += 6; }
        if (address){ doc.text(address, 200, headerY, { align: 'right' }); headerY += 6; }
        if (phone)  { doc.text(`Tel: ${phone}`, 200, headerY, { align: 'right' }); }

        // --- Info Pedido ---
        doc.setFontSize(12);
        doc.setFont("helvetica", "bold");
        doc.text(`Número:`, 14, 36);
        doc.setFont("helvetica", "normal");
        doc.text(`${order.numero}`, 38, 36);

        doc.setFont("helvetica", "bold");
        doc.text(`Fecha:`, 14, 42);
        doc.setFont("helvetica", "normal");
        const formattedDate = new Date(order.fechaCreacion).toLocaleDateString('es-ES');
        doc.text(formattedDate, 38, 42);

        // --- Info Cliente (recuadro dinámico) ---
        const boxX = 14, boxY = 55, boxW = 90, lineH = 6;
        const textX = 20, maxW = boxW - 12;
        doc.setFontSize(10);
        doc.setFont("helvetica", "normal");
        const nombreLines = client ? doc.splitTextToSize(client.nombre || 'Sin cliente', maxW) : ['Sin cliente'];
        const dirLines    = client && client.direccion ? doc.splitTextToSize(client.direccion, maxW) : [];
        const emailLines  = client && client.email    ? doc.splitTextToSize(client.email, maxW)    : [];
        const allClientLines = [...nombreLines, ...dirLines, ...emailLines];
        const boxH = Math.max(28, 10 + allClientLines.length * lineH + 4);

        doc.rect(boxX, boxY, boxW, boxH);
        doc.setFontSize(12);
        doc.setFont("helvetica", "bold");
        doc.text("Cliente:", textX, boxY + 6);
        doc.setFontSize(10);
        doc.setFont("helvetica", "normal");
        let clientLineY = boxY + 13;
        allClientLines.forEach(line => {
            doc.text(line, textX, clientLineY);
            clientLineY += lineH;
        });

        // --- Tabla de Items ---
        const tableStartY = boxY + boxH + 7;
        const tableColumn = ["Descripción", "Detalles", "Cantidad", "Peso Unit. (kg)", "Peso Total (kg)"];
        const tableRows = [];
        let pesoTotalGlobal = 0;

        (order.items || []).forEach(item => {
            const cantidad = item.quantity || 0;
            const pesoUnitario = item.pesoUnitario || 0;
            const pesoSubtotal = cantidad * pesoUnitario;
            pesoTotalGlobal += pesoSubtotal;

            let descripcionFila = item.descripcion;
            let detalles = 'Item manual';

            // Metraje de material crudo
            if (item.detallesTecnicos) {
                try {
                    const dt = JSON.parse(item.detallesTecnicos);
                    if (dt.tipo === 'metraje') {
                        const partes = [dt.material];
                        if (dt.acabado) partes.push(dt.acabado);
                        if (dt.espesor) partes.push(`${dt.espesor}mm`);
                        descripcionFila = partes.join(' ');
                        const fmtMm = n => Number(n).toLocaleString('es-ES', { maximumFractionDigits: 0 });
                        detalles = `${fmtMm(dt.ancho)}mm × ${fmtMm(dt.largo)}mm`;
                    }
                } catch { /* detallesTecnicos inválido, ignorar */ }
            }

            if (detalles === 'Item manual' && item.producto) {
                detalles = item.producto.nombre || 'Sin nombre';
            }

            const tacosMatch = item.descripcion?.match(/\+ Tacos (RECTO|INCLINADO) (\d+)mm/);
            if (tacosMatch) {
                detalles += `\nTacos: ${tacosMatch[1]} ${tacosMatch[2]}mm`;
            }

            tableRows.push([
                descripcionFila,
                detalles,
                cantidad,
                pesoUnitario.toLocaleString('es-ES', { minimumFractionDigits: 2 }),
                pesoSubtotal.toLocaleString('es-ES', { minimumFractionDigits: 2 })
            ]);
        });

        autoTable(doc, {
            head: [tableColumn],
            body: tableRows,
            startY: tableStartY,
            theme: 'grid',
            styles: { fontSize: 8 },
            headStyles: { fillColor: [220, 220, 220], textColor: 40, fontStyle: 'bold' },
            columnStyles: {
                0: { cellWidth: 50 },
                1: { cellWidth: 50 },
                2: { cellWidth: 'auto', halign: 'center' },
                3: { cellWidth: 'auto', halign: 'right' },
                4: { cellWidth: 'auto', halign: 'right' }
            }
        });

        let finalY = doc.lastAutoTable.finalY + 15;

        // --- Totales Peso ---
        doc.setFontSize(12);
        doc.setFont("helvetica", "bold");
        const pesoTotalFormateado = pesoTotalGlobal.toLocaleString('es-ES', { minimumFractionDigits: 2 });
        doc.text(`Peso Total Global:`, 125, finalY);
        doc.text(`${pesoTotalFormateado} kg`, 198, finalY, { align: 'right' });

        // --- Notas ---
        if (order.notas) {
            const notesY = finalY + 15;
            doc.setFontSize(11);
            doc.setFont("helvetica", "bold");
            doc.text("Notas del Pedido:", 14, notesY);
            doc.setFontSize(10);
            doc.setFont("helvetica", "normal");

            const textLines = doc.splitTextToSize(order.notas, 180);
            const textHeight = textLines.length * (doc.getLineHeight() / doc.internal.scaleFactor);

            doc.setDrawColor(200, 200, 200);
            doc.roundedRect(14, notesY + 3, 182, textHeight + 8, 3, 3, 'D');
            doc.text(order.notas, 18, notesY + 10, { maxWidth: 178 });
        }

        // --- Ficha Técnica PVC (segunda página, si hay bandas PVC) ---
        const bandasPVC = (order.items || [])
            .map(item => {
                if (!item.detallesTecnicos) return null;
                try {
                    const dt = JSON.parse(item.detallesTecnicos);
                    if (dt.tipo === 'metraje') return null; // los metrajes ya están en la tabla principal
                    return { descripcion: item.descripcion, quantity: item.quantity, dt };
                } catch { return null; }
            })
            .filter(Boolean);

        if (bandasPVC.length > 0) {
            const longitudBarra = config.longitud_barra_tacos ?? 2; // metros
            doc.addPage();

            if (logoBase64) {
                doc.addImage(`data:image/png;base64,${logoBase64}`, 'PNG', 145, 15, 50, 15);
            }

            doc.setFontSize(18);
            doc.setFont("helvetica", "bold");
            doc.text("DETALLES TÉCNICOS PVC", 14, 22);

            doc.setFontSize(9);
            doc.setFont("helvetica", "normal");
            doc.text(`Pedido Nº: ${order.numero}`, 14, 30);
            doc.text(new Date(order.fechaCreacion).toLocaleDateString('es-ES'), 14, 36);
            if (order.cliente) doc.text(`Cliente: ${order.cliente.nombre}`, 14, 42);

            let y = 52;

            bandasPVC.forEach((item, idx) => {
                const { dt } = item;
                const dim = dt.dimensiones || {};
                const tacos = dt.tacos || null;
                const grapa = dt.grapa || null;
                const confLabel = dt.tipoConfeccion === 'VULCANIZADA' ? 'Sin Fin (Vulcanizado)' : dt.tipoConfeccion === 'GRAPA' ? 'Con Grapa' : 'Abierta (sin vulcanizado)';
                const headerTitle = `Banda ${idx + 1} — PVC${dim.espesor ? ' ' + dim.espesor + 'mm' : ''}${dt.color ? ' ' + dt.color : ''}`;

                // Cabecera de banda
                doc.setFillColor(45, 45, 45);
                doc.rect(14, y, 182, 9, 'F');
                doc.setFontSize(10);
                doc.setFont("helvetica", "bold");
                doc.setTextColor(255, 255, 255);
                doc.text(`${headerTitle}   ×${item.quantity} ud.`, 17, y + 6);
                doc.setTextColor(0, 0, 0);
                y += 13;

                // Tabla de datos de banda
                const bandaRows = [
                    ['Unidades', `${item.quantity} ud.`],
                    ['Material', 'PVC'],
                    ['Espesor', dim.espesor ? `${dim.espesor} mm` : '—'],
                    ['Color', dt.color || '—'],
                    ['Ancho', dim.ancho ? formatMm(dim.ancho) : '—'],
                    ['Largo', dim.largo ? formatMm(dim.largo) : '—'],
                    ['Tipo de vulcanizado', confLabel],
                ];

                if (grapa) {
                    bandaRows.push(['Grapa', `${grapa.nombre}${grapa.fabricante ? ` (${grapa.fabricante})` : ''}`]);
                }

                autoTable(doc, {
                    startY: y,
                    head: [['Parámetro', 'Valor']],
                    body: bandaRows,
                    theme: 'grid',
                    styles: { fontSize: 9 },
                    headStyles: { fillColor: [80, 80, 80], textColor: 255, fontStyle: 'bold' },
                    columnStyles: { 0: { cellWidth: 60, fontStyle: 'bold' }, 1: { cellWidth: 'auto' } },
                });
                y = doc.lastAutoTable.finalY + 6;

                // Tabla de tacos (si existen)
                if (tacos) {
                    const numBarras = Math.ceil(tacos.metrosLineales / longitudBarra);
                    autoTable(doc, {
                        startY: y,
                        head: [['Configuración de Tacos', '']],
                        body: [
                            ['Tipo de taco', tacos.tipo],
                            ['Altura del taco', formatMm(tacos.altura)],
                            ['Paso entre tacos', formatMm(tacos.paso)],
                            ['Longitud del taco', formatMm(tacos.longitudTaco)],
                            ['Cantidad de tacos', `${tacos.cantidadTacos} uds`],
                            ['Metros lineales totales', `${fmtN(tacos.metrosLineales)} m`],
                            ['Barras necesarias', `${numBarras} barra${numBarras !== 1 ? 's' : ''} de ${longitudBarra} m`],
                        ],
                        theme: 'grid',
                        styles: { fontSize: 9 },
                        headStyles: { fillColor: [40, 100, 160], textColor: 255, fontStyle: 'bold', colSpan: 2 },
                        columnStyles: { 0: { cellWidth: 60, fontStyle: 'bold' }, 1: { cellWidth: 'auto' } },
                    });
                    y = doc.lastAutoTable.finalY + 6;
                }

                y += 8;
                if (idx < bandasPVC.length - 1) {
                    doc.setDrawColor(180, 180, 180);
                    doc.line(14, y - 4, 196, y - 4);
                }
            });
        }

        return doc.output('arraybuffer');

    } catch (error) {
        logApiError(error, "Error generating Order PDF");
        throw error;
    }
}

// PDF simplificado para dejar en el taller: cliente, artículos, peso y precio.
// Sin márgenes, sin referencias internas, sin notas internas.
export async function generateTallerPDF(order, { valorado = false, pedidoUrl = null, margenRule = null, ivaRate = 0.21 } = {}) {
    try {
        const doc    = new jsPDF();
        const client = order.cliente;
        const ML = 14;   // margin left
        const MR = 196;  // margin right (text align right)
        const PW = 210;  // page width

        const logoBase64 = await getLogoBase64();

        // ── Cabecera blanca ───────────────────────────────────────────
        const BAND_H = 22;

        if (logoBase64) {
            doc.addImage(`data:image/png;base64,${logoBase64}`, 'PNG', 10, 5, 35, 12);
        }

        const titleX = logoBase64 ? 52 : ML;
        doc.setTextColor(26, 26, 26);
        doc.setFontSize(15);
        doc.setFont("helvetica", "bold");
        doc.text("NOTA DE TALLER", titleX, 14);

        doc.setFontSize(9);
        doc.setFont("helvetica", "bold");
        doc.text(order.numero, MR, 11, { align: 'right' });
        doc.setFont("helvetica", "normal");
        doc.setFontSize(8);
        doc.setTextColor(100, 100, 100);
        doc.text(
            new Date(order.fechaCreacion).toLocaleDateString('es-ES', { day: '2-digit', month: 'short', year: 'numeric' }),
            MR, 18, { align: 'right' },
        );
        // Línea separadora bajo la cabecera
        doc.setDrawColor(200, 200, 200);
        doc.setLineWidth(0.4);
        doc.line(ML, BAND_H, PW - ML, BAND_H);
        doc.setTextColor(0, 0, 0);

        // ── Bloque cliente ────────────────────────────────────────────
        let y = BAND_H + 8;

        const clienteNombre = client?.nombre    || 'Sin cliente';
        const clienteNif    = client?.nif       || '';
        const clienteDir    = client?.direccion || '';
        const clienteTel    = client?.telefono  || '';
        const clienteEmail  = client?.email     || '';

        const clienteDetails = [
            clienteNif  ? `NIF: ${clienteNif}` : null,
            clienteDir  || null,
            [clienteTel, clienteEmail].filter(Boolean).join(' · ') || null,
        ].filter(Boolean);

        // Dibujar etiqueta + nombre
        doc.setFontSize(6);
        doc.setFont("helvetica", "bold");
        doc.setTextColor(140, 140, 140);
        doc.text("CLIENTE", ML + 3, y + 4);

        doc.setFontSize(14);
        doc.setFont("helvetica", "bold");
        doc.setTextColor(26, 26, 26);
        doc.text(clienteNombre, ML + 3, y + 10);

        doc.setFontSize(8);
        doc.setFont("helvetica", "normal");
        doc.setTextColor(80, 80, 80);
        let detailY = y + 16;
        for (const line of clienteDetails) {
            doc.text(line, ML + 3, detailY);
            detailY += 5;
        }

        // Línea vertical accent izquierda
        doc.setDrawColor(31, 45, 58);
        doc.setLineWidth(0.9);
        doc.line(ML, y, ML, detailY - 1);
        doc.setLineWidth(0.3);
        doc.setDrawColor(200, 200, 200);

        // Fechas (lado derecho del bloque cliente)
        const rightX = 130;
        const fechaPedidoStr = new Date(order.fechaCreacion).toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' });
        doc.setFontSize(6);
        doc.setFont("helvetica", "bold");
        doc.setTextColor(140, 140, 140);
        doc.text("FECHA PEDIDO", rightX, y + 4);
        doc.setFontSize(9);
        doc.setFont("helvetica", "normal");
        doc.setTextColor(26, 26, 26);
        doc.text(fechaPedidoStr, rightX, y + 10);

        if (order.fechaEntrega) {
            const fechaEntregaStr = new Date(order.fechaEntrega).toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' });
            doc.setFontSize(6);
            doc.setFont("helvetica", "bold");
            doc.setTextColor(140, 140, 140);
            doc.text("ENTREGA", rightX, y + 18);
            doc.setFontSize(11);
            doc.setFont("helvetica", "bold");
            doc.setTextColor(26, 26, 26);
            doc.text(fechaEntregaStr, rightX, y + 25);
        }

        doc.setTextColor(0, 0, 0);
        y = detailY + 6;

        // ── Resumen de tipos ──────────────────────────────────────────
        const getTipo = (item) => {
            const subfamilia = item.producto?.subfamilia;
            return (subfamilia?.nombre || item.producto?.tipo || '').toUpperCase();
        };
        const buildResumen = (items) => {
            const parts = [];
            const counts = {};
            for (const item of items) {
                const det = parseDetTecnicos(item);
                if (det?.tipoPieza === 'ROLLO') {
                    const qty = Number(item.quantity || 1);
                    parts.push(`${qty} rollo${qty !== 1 ? 's' : ''} de ${det.material}`);
                } else if (det?.tipoPieza === 'TIRAS') {
                    const qty = Number(item.quantity || 1);
                    parts.push(`${qty} tira${qty !== 1 ? 's' : ''} de ${det.material}`);
                } else if (det?.tipoPieza) {
                    const qty = Number(item.quantity || 1);
                    parts.push(`${qty} ${det.material}`);
                } else {
                    const label = getTipo(item) || '—';
                    counts[label] = (counts[label] || 0) + Number(item.quantity || 1);
                }
            }
            for (const [k, v] of Object.entries(counts)) parts.push(`${v} ${k}`);
            return parts.join(' · ');
        };
        const resumenStr = buildResumen(order.items || []);
        if (resumenStr) {
            doc.setFillColor(242, 241, 238);
            doc.setDrawColor(200, 200, 200);
            doc.setLineWidth(0.3);
            doc.rect(ML, y, 182, 9, 'FD');
            doc.setFontSize(8);
            doc.setFont("helvetica", "bold");
            doc.setTextColor(80, 80, 80);
            doc.text(resumenStr, ML + 3, y + 6);
            y += 13;
        }

        // ── Tabla ─────────────────────────────────────────────────────
        const tableRows = [];
        let pesoTotal   = 0;
        let importeTotal = 0;

        // Pre-cálculo del margen para la versión valorada
        const multiplicador = margenRule?.multiplicador ?? 1;
        const gastoFijoTotal = margenRule?.gastoFijo ?? 0;
        const totalUnidades = (order.items || []).filter(i => i.productoId).reduce((sum, i) => sum + (i.quantity || 0), 0) || 1;
        const gastoFijoUnitario = gastoFijoTotal / totalUnidades;

        // Helpers para columnas técnicas del producto
        const dash = '—';
        const getDescripcion = (item) => {
            const det = parseDetTecnicos(item);
            if (det?.material && det?.tipoPieza) {
                if (det.tipoPieza === 'ROLLO') {
                    const qty = Number(item.quantity) || 1;
                    return `${qty} rollo${qty !== 1 ? 's' : ''} de ${det.material}`;
                }
                if (det.tipoPieza === 'TIRAS') return `Tira de ${det.material}`;
                return `Pieza de ${det.material}`;
            }
            return item.descripcion || item.producto?.nombre || '';
        };
        const getSubfamilia = (item) => item.producto?.subfamilia?.nombre || dash;
        const getFabricante = (item) => {
            if (item.producto?.fabricante?.nombre) return item.producto.fabricante.nombre;
            const det = parseDetTecnicos(item);
            if (det?.material) return client?.nombre || dash; // caucho/metraje → cliente del pedido
            return dash;
        };
        const getMaterial    = (item) => {
            if (item.producto?.material?.nombre) return item.producto.material.nombre;
            const det = parseDetTecnicos(item);
            return det?.material || (det?.dimensiones ? 'PVC' : dash);
        };
        const getEspesor = (item) => {
            if (item.producto?.espesor != null) return `${item.producto.espesor}mm`;
            const det = parseDetTecnicos(item);
            return det?.dimensiones?.espesor != null ? `${det.dimensiones.espesor}mm` : dash;
        };
        const getAncho = (item) => {
            if (item.producto?.ancho != null) return fmtMmCol(item.producto.ancho);
            const det = parseDetTecnicos(item);
            return det?.dimensiones?.ancho != null ? fmtMmCol(det.dimensiones.ancho) : dash;
        };
        const getLargo = (item) => {
            if (item.producto?.largo != null) return fmtMmCol(item.producto.largo);
            const det = parseDetTecnicos(item);
            return det?.dimensiones?.largo != null ? fmtMmCol(det.dimensiones.largo) : dash;
        };

        // Columna Detalles: solo para valorado (cortes, metrajes, etc.)
        const getDetalles = (item) => formatDetallesTecnicos(item);

        // Ordenar items por material → descripción alfabética
        const itemsOrdenados = [...(order.items || [])].sort((a, b) => {
            const matA = getMaterial(a).toLowerCase();
            const matB = getMaterial(b).toLowerCase();
            if (matA !== matB) return matA.localeCompare(matB, 'es');
            const descA = (a.descripcion || a.producto?.nombre || '').toLowerCase();
            const descB = (b.descripcion || b.producto?.nombre || '').toLowerCase();
            return descA.localeCompare(descB, 'es');
        });

        // Índice de grupo de material por fila (para zebra por grupo)
        const rowMaterialGroup = [];
        let _currentMat = null;
        let _groupIdx = -1;

        for (const item of itemsOrdenados) {
            const qty           = item.quantity || 0;
            const costoUnitario = item.unitPrice || 0;
            const _mat = getMaterial(item);
            if (_mat !== _currentMat) { _currentMat = _mat; _groupIdx++; }
            rowMaterialGroup.push(_groupIdx);
            // Fallback al peso del producto si el item no tiene peso guardado
            const peso       = item.pesoUnitario || item.producto?.pesoUnitario || 0;
            const pesoLinea  = qty * peso;
            pesoTotal += pesoLinea;

            // Precio de venta: aplicar margen si es valorado y hay regla definida
            const precioVenta = (valorado && margenRule)
                ? costoUnitario * multiplicador + gastoFijoUnitario
                : costoUnitario;
            const importeLin = qty * precioVenta;
            importeTotal += importeLin;

            if (valorado) {
                tableRows.push([
                    getDescripcion(item),
                    getSubfamilia(item),
                    getFabricante(item),
                    getMaterial(item),
                    getEspesor(item),
                    getAncho(item),
                    getLargo(item),
                    qty.toString(),
                    `${fmtN(precioVenta)} €`,
                    `${fmtN(importeLin)} €`,
                    fmtN(peso),
                    fmtN(pesoLinea),
                ]);
            } else {
                tableRows.push([
                    getDescripcion(item),
                    getSubfamilia(item),
                    getFabricante(item),
                    getMaterial(item),
                    getEspesor(item),
                    getAncho(item),
                    getLargo(item),
                    qty.toString(),
                    fmtN(peso),
                    fmtN(pesoLinea),
                ]);
            }
        }

        const head = valorado
            ? [["Descripción", "Subfamilia", "Fabricante", "Material", "Esp.", "Ancho", "Largo", "Cant.", "Precio/ud", "Total", "Peso u.", "Peso t."]]
            : [["Descripción", "Subfamilia", "Fabricante", "Material", "Esp.", "Ancho", "Largo", "Cant.", "Peso unit.", "Peso total"]];

        // Ancho útil: 210 - 14 (ML) - 14 (MR) = 182 mm
        const colStyles = valorado ? {
            // 24+18+18+15+11+13+15+11+17+17+12+11 = 182
            0: { cellWidth: 24 },
            1: { cellWidth: 18, fontSize: 7 },
            2: { cellWidth: 18, fontSize: 7 },
            3: { cellWidth: 15, fontSize: 7 },
            4: { halign: 'center', cellWidth: 11, fontSize: 7 },
            5: { halign: 'center', cellWidth: 13, fontSize: 6 },
            6: { halign: 'center', cellWidth: 15, fontSize: 6 },
            7: { halign: 'center', cellWidth: 11 },
            8: { halign: 'right',  cellWidth: 17 },
            9: { halign: 'right',  cellWidth: 17 },
            10: { halign: 'right', cellWidth: 12 },
            11: { halign: 'right', cellWidth: 11 },
        } : {
            // 28+20+22+16+13+15+17+12+20+19 = 182
            0: { cellWidth: 28 },
            1: { cellWidth: 20, fontSize: 7 },
            2: { cellWidth: 22, fontSize: 7 },
            3: { cellWidth: 16, fontSize: 7 },
            4: { halign: 'center', cellWidth: 13, fontSize: 7 },
            5: { halign: 'center', cellWidth: 15, fontSize: 6 },
            6: { halign: 'center', cellWidth: 17, fontSize: 6 },
            7: { halign: 'center', cellWidth: 12 },
            8: { halign: 'right',  cellWidth: 20 },
            9: { halign: 'right',  cellWidth: 19 },
        };

        autoTable(doc, {
            head,
            body: tableRows,
            startY: y,
            margin: { left: ML, right: PW - MR },
            theme: 'grid',
            styles: { fontSize: 9, cellPadding: 2.5 },
            headStyles: { fillColor: [31, 45, 58], textColor: 255, fontStyle: 'bold', fontSize: 7 },
            columnStyles: colStyles,
            didParseCell: (data) => {
                if (data.section === 'body') {
                    data.cell.styles.fillColor = (rowMaterialGroup[data.row.index] % 2 === 0)
                        ? [255, 255, 255]
                        : [220, 232, 248];
                }
            },
        });

        let finalY = doc.lastAutoTable.finalY + 7;

        // ── Peso total ────────────────────────────────────────────────
        doc.setFontSize(10);
        doc.setFont("helvetica", "bold");
        doc.setTextColor(90, 90, 90);
        doc.text("Peso total:", 128, finalY);
        doc.setTextColor(26, 26, 26);
        doc.text(`${fmtN(pesoTotal)} kg`, MR, finalY, { align: 'right' });
        finalY += 8;

        // ── Desglose económico (solo si valorado) ─────────────────────
        if (valorado) {
            const tax = importeTotal * ivaRate;
            const totalConIva = importeTotal + tax;
            const margenLabel = margenRule && margenRule.multiplicador > 1
                ? ` (×${margenRule.multiplicador})`
                : '';

            // Subtotal
            doc.setFontSize(9);
            doc.setFont("helvetica", "normal");
            doc.setTextColor(90, 90, 90);
            doc.text(`Subtotal${margenLabel}:`, 128, finalY);
            doc.setTextColor(26, 26, 26);
            doc.text(`${fmtN(importeTotal)} €`, MR, finalY, { align: 'right' });
            finalY += 6;

            // IVA
            doc.setFontSize(9);
            doc.setFont("helvetica", "normal");
            doc.setTextColor(90, 90, 90);
            doc.text(`Impuestos (${fmtN(ivaRate * 100, 0)}%):`, 128, finalY);
            doc.setTextColor(26, 26, 26);
            doc.text(`${fmtN(tax)} €`, MR, finalY, { align: 'right' });
            finalY += 7;

            // TOTAL con IVA
            doc.setFillColor(31, 45, 58);
            doc.rect(112, finalY - 7, 86, 12, 'F');
            doc.setFontSize(13);
            doc.setFont("helvetica", "bold");
            doc.setTextColor(255, 255, 255);
            doc.text("TOTAL:", 116, finalY);
            doc.text(`${fmtN(totalConIva)} €`, MR, finalY, { align: 'right' });
            doc.setTextColor(0, 0, 0);
            finalY += 14;
        }

        // ── Notas del pedido ──────────────────────────────────────────
        if (order.notas) {
            finalY += 2;
            const notasLines = doc.splitTextToSize(order.notas, 172);
            const notasH = 9 + notasLines.length * 5;

            doc.setFillColor(242, 241, 238);
            doc.setDrawColor(200, 200, 200);
            doc.setLineWidth(0.3);
            doc.rect(ML, finalY, 182, notasH, 'FD');

            doc.setFontSize(6);
            doc.setFont("helvetica", "bold");
            doc.setTextColor(130, 130, 130);
            doc.text("NOTAS", ML + 3, finalY + 5);

            doc.setFontSize(8.5);
            doc.setFont("helvetica", "normal");
            doc.setTextColor(26, 26, 26);
            doc.text(notasLines, ML + 3, finalY + 10);
            finalY += notasH + 8;
        }

        // ── QR ───────────────────────────────────────────────────────
        if (pedidoUrl) {
            try {
                const qrDataUrl = await QRCode.toDataURL(pedidoUrl, {
                    width: 100, margin: 1,
                    color: { dark: '#1f2d3a', light: '#ffffff' },
                });
                const QR_SIZE = 26;
                doc.addImage(qrDataUrl, 'PNG', ML, finalY, QR_SIZE, QR_SIZE);

                doc.setFontSize(7);
                doc.setFont("helvetica", "bold");
                doc.setTextColor(26, 26, 26);
                doc.text("ACCESO AL PEDIDO", ML + QR_SIZE + 5, finalY + 8);
                doc.setFont("helvetica", "normal");
                doc.setTextColor(100, 100, 100);
                doc.text(`Escanea para abrir ${order.numero} en el sistema`, ML + QR_SIZE + 5, finalY + 14);
            } catch (qrErr) {
                logApiError(qrErr, 'QR en taller PDF');
            }
        }

        // ── Ficha Técnica PVC (segunda página) ───────────────────────
        const bandasPVC = (order.items || [])
            .map(item => {
                if (!item.detallesTecnicos) return null;
                try {
                    const dt = JSON.parse(item.detallesTecnicos);
                    if (!dt.dimensiones || dt.tipoPieza) return null; // caucho tiene tipoPieza, no necesita ficha técnica
                    return { descripcion: item.descripcion, quantity: item.quantity, dt };
                } catch { return null; }
            })
            .filter(Boolean);

        if (bandasPVC.length > 0) {
            let longitudBarra = 2;
            try {
                const cfg = await db.config.findUnique({ where: { key: 'longitud_barra_tacos' } });
                if (cfg) longitudBarra = parseFloat(cfg.value) || 2;
            } catch { /* usa el default */ }

            doc.addPage();

            if (logoBase64) {
                doc.addImage(`data:image/png;base64,${logoBase64}`, 'PNG', 145, 15, 50, 15);
            }

            doc.setFontSize(18);
            doc.setFont("helvetica", "bold");
            doc.setTextColor(0, 0, 0);
            doc.text("DETALLES TÉCNICOS PVC", ML, 22);

            doc.setFontSize(9);
            doc.setFont("helvetica", "normal");
            doc.text(`Pedido Nº: ${order.numero}`, ML, 30);
            doc.text(new Date(order.fechaCreacion).toLocaleDateString('es-ES'), ML, 36);
            if (order.cliente) doc.text(`Cliente: ${order.cliente.nombre}`, ML, 42);

            let yp = 52;

            bandasPVC.forEach((item, idx) => {
                const { dt } = item;
                const dim = dt.dimensiones || {};
                const tacos = dt.tacos || null;
                const grapa = dt.grapa || null;
                const confLabel = dt.tipoConfeccion === 'VULCANIZADA' ? 'Sin Fin (Vulcanizado)' : dt.tipoConfeccion === 'GRAPA' ? 'Con Grapa' : 'Abierta (sin vulcanizado)';
                const headerTitle = `Banda ${idx + 1}  ×${item.quantity} ud.`;

                doc.setFillColor(31, 45, 58);
                doc.rect(ML, yp, 182, 9, 'F');
                doc.setFontSize(10);
                doc.setFont("helvetica", "bold");
                doc.setTextColor(255, 255, 255);
                doc.text(headerTitle, ML + 3, yp + 6);
                doc.setTextColor(0, 0, 0);
                yp += 13;

                const bandaRows = [
                    ['Descripción', item.descripcion || '—'],
                    ['Material', 'PVC'],
                    ['Espesor', dim.espesor ? `${dim.espesor} mm` : '—'],
                    ['Color', dt.color || '—'],
                    ['Ancho', dim.ancho ? formatMm(dim.ancho) : '—'],
                    ['Largo', dim.largo ? formatMm(dim.largo) : '—'],
                    ['Tipo confección', confLabel],
                ];
                if (grapa) {
                    bandaRows.push(['Grapa', `${grapa.nombre}${grapa.tipo === 'UNA' ? ' (Uña)' : ''}`]);
                }

                // Tabla parámetros (izquierda ~120mm) + diagrama visual (derecha ~58mm)
                const DIAG_W     = 58;
                const DIAG_X     = MR - DIAG_W; // 138
                const tableStartY = yp;

                autoTable(doc, {
                    startY: yp,
                    head: [['Parámetro', 'Valor']],
                    body: bandaRows,
                    theme: 'grid',
                    styles: { fontSize: 9 },
                    headStyles: { fillColor: [80, 80, 80], textColor: 255, fontStyle: 'bold' },
                    columnStyles: { 0: { cellWidth: 55, fontStyle: 'bold' }, 1: { cellWidth: 65 } },
                    margin: { left: ML, right: PW - DIAG_X + 4 },
                });
                const tableEndY = doc.lastAutoTable.finalY;

                // Diagrama visual a la derecha de la tabla
                const diagH = Math.max(tableEndY - tableStartY, 55);
                _drawBandDiagramPDF(doc, dt, DIAG_X + 2, tableStartY, DIAG_W - 2, diagH);

                yp = Math.max(tableEndY, tableStartY + diagH) + 6;

                if (tacos) {
                    const numBarras = Math.ceil(tacos.metrosLineales / longitudBarra);
                    autoTable(doc, {
                        startY: yp,
                        head: [['Configuración de Tacos', '']],
                        body: [
                            ['Tipo de taco', tacos.tipo],
                            ['Altura del taco', formatMm(tacos.altura)],
                            ['Paso entre tacos', formatMm(tacos.paso)],
                            ['Longitud del taco', formatMm(tacos.longitudTaco)],
                            ['Cantidad de tacos', `${tacos.cantidadTacos} uds`],
                            ['Metros lineales totales', `${fmtN(tacos.metrosLineales)} m`],
                            ['Barras necesarias', `${numBarras} barra${numBarras !== 1 ? 's' : ''} de ${longitudBarra} m`],
                        ],
                        theme: 'grid',
                        styles: { fontSize: 9 },
                        headStyles: { fillColor: [40, 100, 160], textColor: 255, fontStyle: 'bold' },
                        columnStyles: { 0: { cellWidth: 60, fontStyle: 'bold' }, 1: { cellWidth: 'auto' } },
                        margin: { left: ML, right: PW - MR },
                    });
                    yp = doc.lastAutoTable.finalY + 6;
                }

                yp += 8;
                if (idx < bandasPVC.length - 1) {
                    doc.setDrawColor(180, 180, 180);
                    doc.line(ML, yp - 4, MR, yp - 4);
                }
            });
        }

        return Buffer.from(doc.output('arraybuffer'));

    } catch (error) {
        logApiError(error, "Error generating Taller PDF");
        throw error;
    }
}

// PDF que agrupa múltiples pedidos en un único documento continuo (ahorra papel)
export async function generateBatchTallerPDF(orders) {
    try {
        const doc      = new jsPDF();
        const ML       = 14;
        const MR       = 196;
        const PW       = 210;
        const PAGE_H   = 297;
        const BOT_MAR  = 14; // reserva inferior por si autoTable quiere más margen

        const logoBase64 = await getLogoBase64();

        // ── Cabecera única del documento ─────────────────────────────
        const HEADER_H = 23;
        if (logoBase64) {
            doc.addImage(`data:image/png;base64,${logoBase64}`, 'PNG', 10, 5, 35, 12);
        }
        const titleX = logoBase64 ? 52 : ML;
        doc.setFontSize(15);
        doc.setFont("helvetica", "bold");
        doc.setTextColor(26, 26, 26);
        doc.text("NOTAS DE TALLER", titleX, 14);

        const fechaHoy = new Date().toLocaleDateString('es-ES', { day: '2-digit', month: 'short', year: 'numeric' });
        doc.setFontSize(8);
        doc.setFont("helvetica", "normal");
        doc.setTextColor(100, 100, 100);
        doc.text(fechaHoy, MR, 11, { align: 'right' });
        doc.text(`${orders.length} pedido${orders.length !== 1 ? 's' : ''}`, MR, 17, { align: 'right' });
        doc.setTextColor(0, 0, 0);

        doc.setDrawColor(200, 200, 200);
        doc.setLineWidth(0.4);
        doc.line(ML, HEADER_H, PW - ML, HEADER_H);

        let y = HEADER_H + 5;

        // ── Un bloque por pedido ──────────────────────────────────────
        for (let idx = 0; idx < orders.length; idx++) {
            const order  = orders[idx];
            const client = order.cliente;

            // Si quedan menos de 50 mm, nueva página
            if (y > PAGE_H - BOT_MAR - 50) {
                doc.addPage();
                y = 12;
            }

            // Número + fecha del pedido (esquina derecha, pequeño)
            doc.setFontSize(9);
            doc.setFont("helvetica", "bold");
            doc.setTextColor(31, 45, 58);
            doc.text(order.numero, MR, y + 5, { align: 'right' });
            doc.setFontSize(7);
            doc.setFont("helvetica", "normal");
            doc.setTextColor(140, 140, 140);
            const fechaPedido = order.fechaCreacion
                ? new Date(order.fechaCreacion).toLocaleDateString('es-ES', { day: '2-digit', month: 'short', year: 'numeric' })
                : '';
            doc.text(fechaPedido, MR, y + 10, { align: 'right' });
            doc.setTextColor(0, 0, 0);

            // Bloque cliente
            const clienteNombre  = client?.nombre   || 'Sin cliente';
            const clienteTel     = client?.telefono || '';
            const clienteEmail   = client?.email    || '';
            const contactLine    = [clienteTel, clienteEmail].filter(Boolean).join(' · ');

            doc.setFontSize(6);
            doc.setFont("helvetica", "bold");
            doc.setTextColor(140, 140, 140);
            doc.text("CLIENTE", ML + 3, y + 5);

            doc.setFontSize(11);
            doc.setFont("helvetica", "bold");
            doc.setTextColor(26, 26, 26);
            doc.text(clienteNombre, ML + 3, y + 11);

            let detailY = y + 16;
            if (contactLine) {
                doc.setFontSize(7.5);
                doc.setFont("helvetica", "normal");
                doc.setTextColor(80, 80, 80);
                doc.text(contactLine, ML + 3, detailY);
                detailY += 4;
            }

            // Línea vertical de acento
            doc.setDrawColor(31, 45, 58);
            doc.setLineWidth(0.9);
            doc.line(ML, y, ML, detailY);
            doc.setLineWidth(0.3);
            doc.setDrawColor(200, 200, 200);
            doc.setTextColor(0, 0, 0);

            y = detailY + 4;

            // Tabla de ítems
            const tableRows = [];
            let pesoTotal   = 0;

            for (const item of order.items || []) {
                const qty       = Number(item.quantity) || 0;
                const peso      = Number(item.pesoUnitario) || Number(item.producto?.pesoUnitario) || 0;
                const pesoLinea = qty * peso;
                pesoTotal      += pesoLinea;

                const descripcion = item.descripcion || item.producto?.nombre || '';
                const detalles    = formatDetallesTecnicos(item);
                tableRows.push([descripcion, detalles, qty.toString(), fmtN(peso), fmtN(pesoLinea)]);
            }

            autoTable(doc, {
                startY: y,
                head: [["Descripción", "Detalles", "Cant.", "Peso unit. (kg)", "Peso total (kg)"]],
                body: tableRows.length > 0 ? tableRows : [["Sin líneas", "", "", "", ""]],
                theme: 'grid',
                styles: { fontSize: 8, cellPadding: 2 },
                headStyles: { fillColor: [31, 45, 58], textColor: 255, fontStyle: 'bold', fontSize: 8 },
                columnStyles: {
                    0: { cellWidth: 62 },
                    1: { cellWidth: 46, fontSize: 7 },
                    2: { halign: 'center', cellWidth: 14 },
                    3: { halign: 'right',  cellWidth: 28 },
                    4: { halign: 'right',  cellWidth: 28 },
                },
                margin: { left: ML, right: PW - MR },
            });

            y = doc.lastAutoTable.finalY + 3;

            // Peso total
            doc.setFontSize(9);
            doc.setFont("helvetica", "bold");
            doc.setTextColor(90, 90, 90);
            doc.text("Peso total:", 130, y + 4);
            doc.setTextColor(26, 26, 26);
            doc.text(`${fmtN(pesoTotal)} kg`, MR, y + 4, { align: 'right' });
            y += 10;

            // Notas
            if (order.notas) {
                const notasLines = doc.splitTextToSize(order.notas, 170);
                const notasH     = 9 + notasLines.length * 4;

                if (y + notasH > PAGE_H - BOT_MAR) {
                    doc.addPage();
                    y = 12;
                }

                doc.setFillColor(242, 241, 238);
                doc.setDrawColor(200, 200, 200);
                doc.setLineWidth(0.3);
                doc.rect(ML, y, 182, notasH, 'FD');
                doc.setFontSize(6);
                doc.setFont("helvetica", "bold");
                doc.setTextColor(130, 130, 130);
                doc.text("NOTAS", ML + 2, y + 4);
                doc.setFontSize(7.5);
                doc.setFont("helvetica", "normal");
                doc.setTextColor(26, 26, 26);
                doc.text(notasLines, ML + 2, y + 9);
                y += notasH + 5;
            }

            // Separador (excepto tras el último pedido)
            if (idx < orders.length - 1) {
                if (y + 5 > PAGE_H - BOT_MAR) {
                    doc.addPage();
                    y = 12;
                } else {
                    doc.setDrawColor(160, 160, 160);
                    doc.setLineWidth(0.5);
                    doc.line(ML, y, MR, y);
                    y += 7;
                }
            }
        }

        // ── Fichas técnicas PVC al final (una sección por orden) ─────
        const ordenesPVC = orders
            .map(order => ({
                order,
                bandas: (order.items || []).map(item => {
                    if (!item.detallesTecnicos) return null;
                    try {
                        const dt = JSON.parse(item.detallesTecnicos);
                        if (!dt.dimensiones) return null;
                        return { descripcion: item.descripcion, quantity: item.quantity, dt };
                    } catch { return null; }
                }).filter(Boolean),
            }))
            .filter(o => o.bandas.length > 0);

        if (ordenesPVC.length > 0) {
            let longitudBarra = 2;
            try {
                const cfg = await db.config.findUnique({ where: { key: 'longitud_barra_tacos' } });
                if (cfg) longitudBarra = parseFloat(cfg.value) || 2;
            } catch { /* default */ }

            doc.addPage();
            if (logoBase64) {
                doc.addImage(`data:image/png;base64,${logoBase64}`, 'PNG', 145, 15, 50, 15);
            }
            doc.setFontSize(18);
            doc.setFont("helvetica", "bold");
            doc.setTextColor(0, 0, 0);
            doc.text("DETALLES TÉCNICOS PVC", ML, 22);
            doc.setFontSize(8);
            doc.setFont("helvetica", "normal");
            doc.setTextColor(100, 100, 100);
            doc.text(fechaHoy, ML, 29);
            doc.setTextColor(0, 0, 0);

            let yp = 36;

            for (const { order, bandas } of ordenesPVC) {
                // Subheader de pedido
                doc.setFillColor(60, 60, 60);
                doc.rect(ML, yp, 182, 8, 'F');
                doc.setFontSize(9);
                doc.setFont("helvetica", "bold");
                doc.setTextColor(255, 255, 255);
                doc.text(`${order.numero}  —  ${order.cliente?.nombre || ''}`, ML + 3, yp + 5.5);
                doc.setTextColor(0, 0, 0);
                yp += 12;

                bandas.forEach((item, bandaIdx) => {
                    if (yp > PAGE_H - BOT_MAR - 50) {
                        doc.addPage();
                        yp = 14;
                    }

                    const { dt } = item;
                    const dim   = dt.dimensiones || {};
                    const tacos = dt.tacos || null;
                    const grapa = dt.grapa || null;
                    const confLabel = dt.tipoConfeccion === 'VULCANIZADA' ? 'Sin Fin (Vulcanizado)' : dt.tipoConfeccion === 'GRAPA' ? 'Con Grapa' : 'Abierta';

                    doc.setFillColor(31, 45, 58);
                    doc.rect(ML, yp, 182, 8, 'F');
                    doc.setFontSize(9);
                    doc.setFont("helvetica", "bold");
                    doc.setTextColor(255, 255, 255);
                    doc.text(`Banda ${bandaIdx + 1}  ×${item.quantity} ud.`, ML + 3, yp + 5.5);
                    doc.setTextColor(0, 0, 0);
                    yp += 11;

                    const bandaRows = [
                        ['Descripción', item.descripcion || '—'],
                        ['Material', 'PVC'],
                        ['Espesor', dim.espesor ? `${dim.espesor} mm` : '—'],
                        ['Color', dt.color || '—'],
                        ['Ancho', dim.ancho ? formatMm(dim.ancho) : '—'],
                        ['Largo', dim.largo ? formatMm(dim.largo) : '—'],
                        ['Tipo confección', confLabel],
                    ];
                    if (grapa) bandaRows.push(['Grapa', `${grapa.nombre}${grapa.tipo === 'UNA' ? ' (Uña)' : ''}`]);

                    autoTable(doc, {
                        startY: yp,
                        head: [['Parámetro', 'Valor']],
                        body: bandaRows,
                        theme: 'grid',
                        styles: { fontSize: 9 },
                        headStyles: { fillColor: [80, 80, 80], textColor: 255, fontStyle: 'bold' },
                        columnStyles: { 0: { cellWidth: 60, fontStyle: 'bold' }, 1: { cellWidth: 'auto' } },
                        margin: { left: ML, right: PW - MR },
                    });
                    yp = doc.lastAutoTable.finalY + 5;

                    if (tacos) {
                        const numBarras = Math.ceil(tacos.metrosLineales / longitudBarra);
                        autoTable(doc, {
                            startY: yp,
                            head: [['Configuración de Tacos', '']],
                            body: [
                                ['Tipo de taco', tacos.tipo],
                                ['Altura del taco', formatMm(tacos.altura)],
                                ['Paso entre tacos', formatMm(tacos.paso)],
                                ['Longitud del taco', formatMm(tacos.longitudTaco)],
                                ['Cantidad de tacos', `${tacos.cantidadTacos} uds`],
                                ['Metros lineales totales', `${fmtN(tacos.metrosLineales)} m`],
                                ['Barras necesarias', `${numBarras} barra${numBarras !== 1 ? 's' : ''} de ${longitudBarra} m`],
                            ],
                            theme: 'grid',
                            styles: { fontSize: 9 },
                            headStyles: { fillColor: [40, 100, 160], textColor: 255, fontStyle: 'bold' },
                            columnStyles: { 0: { cellWidth: 60, fontStyle: 'bold' }, 1: { cellWidth: 'auto' } },
                            margin: { left: ML, right: PW - MR },
                        });
                        yp = doc.lastAutoTable.finalY + 5;
                    }
                    yp += 6;
                });
            }
        }

        return Buffer.from(doc.output('arraybuffer'));

    } catch (error) {
        logApiError(error, "Error generating batch taller PDF");
        throw error;
    }
}

export async function generateFacturaPDF(factura, ivaRate = 0.21) {
    try {
        const doc = new jsPDF();
        const client = factura.cliente;
        const { address, phone } = await getEmisorInfo();

        const logoBase64 = await getLogoBase64();
        if (logoBase64) {
            doc.addImage(`data:image/png;base64,${logoBase64}`, 'PNG', 145, 15, 50, 15);
        }

        // --- Cabecera ---
        const esRectificativa = factura.tipoFactura?.startsWith('R');
        doc.setFontSize(esRectificativa ? 16 : 22);
        doc.setFont("helvetica", "bold");
        doc.text(esRectificativa ? 'FACTURA RECTIFICATIVA' : 'FACTURA', 14, 22);

        if (esRectificativa) {
          const TIPO_LABEL = { R1: 'R1 — Error fundado en derecho', R2: 'R2 — Concurso de acreedores', R3: 'R3 — Deudas incobrables', R4: 'R4 — Corrección de errores', R5: 'R5 — Simplificada' };
          doc.setFontSize(8);
          doc.setFont("helvetica", "normal");
          doc.setTextColor(150, 80, 0);
          doc.text(TIPO_LABEL[factura.tipoFactura] || factura.tipoFactura, 14, 27);
          doc.setTextColor(0, 0, 0);
        }

        doc.setFontSize(10);
        doc.setFont("helvetica", "normal");
        doc.text(address, 200, 38, { align: 'right' });
        doc.text(`Teléfono: ${phone}`, 200, 44, { align: 'right' });

        // --- Datos factura ---
        doc.setFontSize(11);
        doc.setFont("helvetica", "bold");
        doc.text('Número:', 14, 34);
        doc.setFont("helvetica", "normal");
        doc.text(factura.numero, 38, 34);

        doc.setFont("helvetica", "bold");
        doc.text('Fecha:', 14, 40);
        doc.setFont("helvetica", "normal");
        doc.text(new Date(factura.fechaCreacion).toLocaleDateString('es-ES'), 38, 40);

        if (factura.fechaVencimiento) {
            doc.setFont("helvetica", "bold");
            doc.text('Vencimiento:', 14, 46);
            doc.setFont("helvetica", "normal");
            doc.text(new Date(factura.fechaVencimiento).toLocaleDateString('es-ES'), 46, 46);
        }

        let refY = factura.fechaVencimiento ? 52 : 46;
        if (esRectificativa && factura.facturaOriginal) {
            doc.setFont("helvetica", "bold");
            doc.text('Rectifica:', 14, refY);
            doc.setFont("helvetica", "normal");
            doc.text(factura.facturaOriginal.numero, 40, refY);
            refY += 6;
        }

        if (factura.albaran) {
            doc.setFont("helvetica", "bold");
            doc.text('Albarán:', 14, refY);
            doc.setFont("helvetica", "normal");
            doc.text(factura.albaran.numero, 38, refY);
        } else if (factura.pedido) {
            doc.setFont("helvetica", "bold");
            doc.text('Pedido:', 14, refY);
            doc.setFont("helvetica", "normal");
            doc.text(factura.pedido.numero, 38, refY);
        }

        // --- Recuadro cliente ---
        const clientBoxY = refY + 6;
        doc.rect(14, clientBoxY, 90, 28);
        doc.setFontSize(11);
        doc.setFont("helvetica", "bold");
        doc.text('Cliente:', 20, clientBoxY + 7);
        doc.setFontSize(10);
        doc.setFont("helvetica", "normal");
        if (client) {
            doc.text(client.nombre || '', 20, clientBoxY + 13);
            const dir = doc.splitTextToSize(client.direccion || '', 80);
            doc.text(dir, 20, clientBoxY + 19);
        }

        // --- Tabla de ítems ---
        const tableRows = (factura.items || []).map(item => [
            item.descripcion,
            item.quantity,
            `${fmtN(item.unitPrice)} €`,
            `${fmtN(item.quantity * item.unitPrice)} €`,
        ]);

        autoTable(doc, {
            head: [["Descripción", "Cant.", "P. Unit.", "Total"]],
            body: tableRows,
            startY: clientBoxY + 32,
            theme: 'grid',
            styles: { fontSize: 9 },
            headStyles: { fillColor: [40, 40, 40], textColor: 255, fontStyle: 'bold' },
            columnStyles: {
                0: { cellWidth: 'auto' },
                1: { cellWidth: 20, halign: 'center' },
                2: { cellWidth: 32, halign: 'right' },
                3: { cellWidth: 32, halign: 'right' },
            },
        });

        const finalY = doc.lastAutoTable.finalY;

        // --- Desglose IVA (recuadro) ---
        const ivaBoxX = 120;
        const ivaBoxY = finalY + 8;
        doc.setDrawColor(180, 180, 180);
        doc.roundedRect(ivaBoxX, ivaBoxY, 76, 32, 2, 2);

        doc.setFontSize(9);
        doc.setFont("helvetica", "normal");
        doc.text('Base imponible:', ivaBoxX + 4, ivaBoxY + 8);
        doc.text(`${fmtN(factura.subtotal || 0)} €`, ivaBoxX + 72, ivaBoxY + 8, { align: 'right' });

        doc.text(`IVA (${Math.round(ivaRate * 100)}%):`, ivaBoxX + 4, ivaBoxY + 15);
        doc.text(`${fmtN(factura.tax || 0)} €`, ivaBoxX + 72, ivaBoxY + 15, { align: 'right' });

        doc.setDrawColor(100, 100, 100);
        doc.line(ivaBoxX + 4, ivaBoxY + 19, ivaBoxX + 72, ivaBoxY + 19);

        doc.setFontSize(11);
        doc.setFont("helvetica", "bold");
        doc.text('TOTAL:', ivaBoxX + 4, ivaBoxY + 26);
        doc.text(`${fmtN(factura.total || 0)} €`, ivaBoxX + 72, ivaBoxY + 26, { align: 'right' });

        // --- Notas ---
        if (factura.notas) {
            const notesY = ivaBoxY + 40;
            doc.setFontSize(9);
            doc.setFont("helvetica", "bold");
            doc.text('Notas:', 14, notesY);
            doc.setFont("helvetica", "normal");
            doc.text(factura.notas, 14, notesY + 5, { maxWidth: 100 });
        }

        // --- Firma ---
        const qrAreaY = Math.max(ivaBoxY + 42, 240);
        const firmaY = qrAreaY;
        doc.setFontSize(9);
        doc.line(14, firmaY, 80, firmaY);
        doc.line(120, firmaY, 196, firmaY);
        doc.text('Conforme — firma del cliente', 14, firmaY + 4);
        doc.text('Sello y firma empresa', 120, firmaY + 4);

        return doc.output('arraybuffer');
    } catch (error) {
        logApiError(error, 'Error generating Factura PDF');
        throw error;
    }
}

export async function generateAlbaranPDF(albaran) {
    try {
        const doc = new jsPDF();
        const client = albaran.cliente;
        const { address, phone } = await getEmisorInfo();

        const logoBase64 = await getLogoBase64();
        if (logoBase64) {
            doc.addImage(`data:image/png;base64,${logoBase64}`, 'PNG', 145, 15, 50, 15);
        }

        // --- Cabecera ---
        doc.setFontSize(20);
        doc.setFont("helvetica", "bold");
        doc.text("ALBARÁN DE ENTREGA", 14, 22);

        doc.setFontSize(10);
        doc.setFont("helvetica", "normal");
        doc.text(address, 200, 38, { align: 'right' });
        doc.text(`Teléfono: ${phone}`, 200, 44, { align: 'right' });

        doc.setFontSize(12);
        doc.setFont("helvetica", "bold");
        doc.text(`Fecha:`, 14, 36);
        doc.setFont("helvetica", "normal");
        doc.text(new Date(albaran.fechaCreacion).toLocaleDateString('es-ES'), 38, 36);

        // --- Recuadro cliente ---
        const clientY = 50;
        doc.rect(14, clientY, 90, 28);
        doc.setFontSize(12);
        doc.setFont("helvetica", "bold");
        doc.text("Cliente:", 20, clientY + 6);
        doc.setFontSize(10);
        doc.setFont("helvetica", "normal");
        if (client) {
            doc.text(client.nombre || '', 20, clientY + 12);
            const dir = doc.splitTextToSize(client.direccion || 'Dirección no especificada', 80);
            doc.text(dir, 20, clientY + 18);
        }

        // --- Tabla de ítems ---
        const valorado = albaran.valorado !== false;
        const tableRows = (albaran.items || []).map(item =>
            valorado
                ? [item.descripcion, item.quantity, `${fmtN(item.unitPrice)} €`, `${fmtN(item.quantity * item.unitPrice)} €`]
                : [item.descripcion, item.quantity]
        );

        autoTable(doc, {
            head: [valorado ? ["Descripción", "Cantidad", "P. Unit.", "Total"] : ["Descripción", "Cantidad"]],
            body: tableRows,
            startY: clientY + 33,
            theme: 'grid',
            styles: { fontSize: 9 },
            headStyles: { fillColor: [220, 220, 220], textColor: 40, fontStyle: 'bold' },
            columnStyles: valorado
                ? { 0: { cellWidth: 'auto' }, 1: { cellWidth: 25, halign: 'center' }, 2: { cellWidth: 30, halign: 'right' }, 3: { cellWidth: 30, halign: 'right' } }
                : { 0: { cellWidth: 'auto' }, 1: { cellWidth: 35, halign: 'center' } },
        });

        const finalY = doc.lastAutoTable.finalY;

        // --- Totales (solo albarán valorado) ---
        if (valorado) {
            doc.setFontSize(10);
            doc.setFont("helvetica", "normal");
            doc.text(`Subtotal:`, 145, finalY + 10);
            doc.text(`${fmtN(albaran.subtotal || 0)} €`, 198, finalY + 10, { align: 'right' });
            const ivaLabel = albaran.subtotal > 0
                ? `IVA (${Math.round((albaran.tax / albaran.subtotal) * 100)}%):`
                : `IVA:`;
            doc.text(ivaLabel, 145, finalY + 16);
            doc.text(`${fmtN(albaran.tax || 0)} €`, 198, finalY + 16, { align: 'right' });
            doc.setFontSize(12);
            doc.setFont("helvetica", "bold");
            doc.text(`TOTAL:`, 145, finalY + 24);
            doc.text(`${fmtN(albaran.total || 0)} €`, 198, finalY + 24, { align: 'right' });
        }

        // --- Notas ---
        const totalesOffset = valorado ? 35 : 15;
        if (albaran.notas) {
            const notesY = finalY + totalesOffset;
            doc.setFontSize(10);
            doc.setFont("helvetica", "bold");
            doc.text("Instrucciones de entrega:", 14, notesY);
            doc.setFont("helvetica", "normal");
            doc.text(albaran.notas, 14, notesY + 6, { maxWidth: 180 });
        }

        // --- Firma ---
        const firmaY = Math.max(finalY + totalesOffset + 20, 230);
        doc.setFontSize(9);
        doc.setFont("helvetica", "normal");
        doc.line(14, firmaY, 100, firmaY);
        doc.text("Firma del receptor", 14, firmaY + 5);

        return doc.output('arraybuffer');
    } catch (error) {
        logApiError(error, "Error generating Albaran PDF");
        throw error;
    }
}

export async function generarCartaPortePDF(datos) {
    try {
        const doc = new jsPDF();
        const pageW = doc.internal.pageSize.getWidth();
        const margin = 14;

        const logoBase64 = await getLogoBase64();
        if (logoBase64) {
            doc.addImage(`data:image/png;base64,${logoBase64}`, 'PNG', pageW - 65, 10, 50, 15);
        }

        // Título y cabecera
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(15);
        doc.text('CARTA DE PORTE', margin, 22);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9);
        doc.setTextColor(100);
        const fecha = datos.fecha
            ? new Date(datos.fecha + 'T00:00:00').toLocaleDateString('es-ES')
            : new Date().toLocaleDateString('es-ES');
        doc.text(`Fecha: ${fecha}`, margin, 30);
        if (datos.referencia) doc.text(`Referencia: ${datos.referencia}`, margin + 50, 30);
        if (datos.agencia) doc.text(`Agencia: ${datos.agencia}`, margin + 110, 30);
        doc.setTextColor(0);

        // Boxes Expedidor / Destinatario
        const boxTop = 38;
        const boxH = 44;
        const colW = (pageW - margin * 2 - 6) / 2;

        const renderBox = (label, info, x) => {
            doc.setDrawColor(160);
            doc.setFillColor(245, 245, 245);
            doc.rect(x, boxTop - 5, colW, 7, 'F');
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(8);
            doc.setTextColor(40);
            doc.text(label, x + 2, boxTop - 0.5);
            doc.setTextColor(0);
            doc.setDrawColor(160);
            doc.rect(x, boxTop, colW, boxH);
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(9);
            let y = boxTop + 7;
            if (info.nombre)   { doc.setFont('helvetica', 'bold'); doc.text(info.nombre, x + 3, y); doc.setFont('helvetica', 'normal'); y += 6; }
            if (info.direccion) { doc.text(info.direccion, x + 3, y); y += 6; }
            if (info.cp || info.ciudad) { doc.text(`${info.cp || ''} ${info.ciudad || ''}`.trim(), x + 3, y); y += 6; }
            if (info.telefono) { doc.text(`Tel: ${info.telefono}`, x + 3, y); y += 6; }
            if (info.nif)      { doc.text(`NIF: ${info.nif}`, x + 3, y); }
        };

        renderBox('EXPEDIDOR (REMITENTE)', datos.expedidor || {}, margin);
        renderBox('DESTINATARIO (CONSIGNATARIO)', datos.destinatario || {}, margin + colW + 6);

        let curY = boxTop + boxH + 14;

        // Tabla mercancía
        const rows = (datos.mercancias || []).map(r => [
            r.descripcion || '',
            r.numPales != null ? String(r.numPales) : '',
            r.numBultos != null ? String(r.numBultos) : '',
            r.pesoBruto != null ? `${r.pesoBruto} kg` : '',
            r.valorDeclarado != null ? `${r.valorDeclarado} €` : '',
        ]);

        autoTable(doc, {
            head: [['Descripción de la mercancía', 'Nº Palés', 'Nº Bultos', 'Peso bruto', 'Valor declarado']],
            body: rows.length ? rows : [['', '', '', '', '']],
            startY: curY,
            theme: 'grid',
            headStyles: { fillColor: [40, 40, 40], fontSize: 8, textColor: 255 },
            bodyStyles: { fontSize: 9, minCellHeight: 8 },
            columnStyles: {
                0: { cellWidth: 'auto' },
                1: { cellWidth: 20, halign: 'center' },
                2: { cellWidth: 22, halign: 'center' },
                3: { cellWidth: 28, halign: 'right' },
                4: { cellWidth: 32, halign: 'right' },
            },
            margin: { left: margin, right: margin },
        });
        curY = doc.lastAutoTable.finalY + 10;

        // Observaciones
        if (datos.observaciones) {
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(8);
            doc.setFillColor(245, 245, 245);
            doc.rect(margin, curY - 1, pageW - margin * 2, 6, 'F');
            doc.text('OBSERVACIONES', margin + 2, curY + 3.5);
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(9);
            const lines = doc.splitTextToSize(datos.observaciones, pageW - margin * 2 - 4);
            doc.text(lines, margin + 2, curY + 11);
            curY += 12 + lines.length * 5;
        }

        // Área de firmas
        const firmaY = Math.max(curY + 12, 238);
        const sigW = (pageW - margin * 2 - 12) / 3;
        doc.setDrawColor(140);
        doc.setFontSize(8);
        doc.setFont('helvetica', 'bold');
        ['FIRMA EXPEDIDOR', 'FIRMA TRANSPORTISTA', 'FIRMA DESTINATARIO'].forEach((label, i) => {
            const x = margin + i * (sigW + 6);
            doc.rect(x, firmaY, sigW, 22);
            doc.text(label, x + sigW / 2, firmaY + 27, { align: 'center' });
        });

        // Nota pie
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7);
        doc.setTextColor(150);
        doc.text('Documento generado por CRM Taller', pageW / 2, 290, { align: 'center' });
        doc.setTextColor(0);

        // Inventario de palés (T-35) — página adicional
        if (datos.pales && datos.pales.length > 0) {
            doc.addPage();

            if (logoBase64) {
                doc.addImage(`data:image/png;base64,${logoBase64}`, 'PNG', pageW - 65, 10, 50, 15);
            }

            doc.setFont('helvetica', 'bold');
            doc.setFontSize(14);
            doc.text('INVENTARIO DE PALÉS', margin, 22);
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(9);
            doc.setTextColor(100);
            doc.text(`Referencia: ${datos.referencia || '—'}   Fecha: ${fecha}`, margin, 30);
            doc.setTextColor(0);

            let paleY = 38;

            for (const pale of datos.pales) {
                doc.setFont('helvetica', 'bold');
                doc.setFontSize(10);
                const paleTitle = `Palé ${pale.numero}${pale.descripcion ? `  —  ${pale.descripcion}` : ''}`;
                doc.text(paleTitle, margin, paleY);
                paleY += 3;

                const items = pale.items || [];
                const pesoTotal = items.reduce((s, it) => s + (parseFloat(it.peso) || 0), 0);
                const metrosTotal = items.reduce((s, it) => s + (parseFloat(it.metros) || 0), 0);
                const rollosTotal = items.reduce((s, it) => s + (parseFloat(it.numRollos) || 0), 0);

                autoTable(doc, {
                    head: [['Referencia', 'Descripción', 'Nº Rollos', 'Metros', 'Peso est. (kg)']],
                    body: items.map(it => [
                        it.referencia || '',
                        it.descripcion || '',
                        it.numRollos != null ? String(it.numRollos) : '',
                        it.metros != null ? String(it.metros) : '',
                        it.peso != null ? String(it.peso) : '',
                    ]),
                    foot: [['', 'TOTALES', String(rollosTotal), fmtN(metrosTotal, 1), `${fmtN(pesoTotal, 1)} kg`]],
                    startY: paleY,
                    theme: 'striped',
                    headStyles: { fillColor: [70, 70, 70], fontSize: 8, textColor: 255 },
                    bodyStyles: { fontSize: 9 },
                    footStyles: { fillColor: [220, 220, 220], fontStyle: 'bold', fontSize: 9 },
                    columnStyles: {
                        0: { cellWidth: 35 },
                        1: { cellWidth: 'auto' },
                        2: { cellWidth: 22, halign: 'center' },
                        3: { cellWidth: 22, halign: 'right' },
                        4: { cellWidth: 30, halign: 'right' },
                    },
                    margin: { left: margin, right: margin },
                });

                paleY = doc.lastAutoTable.finalY + 12;

                if (paleY > 260 && datos.pales.indexOf(pale) < datos.pales.length - 1) {
                    doc.addPage();
                    paleY = 20;
                }
            }
        }

        return doc.output('arraybuffer');
    } catch (error) {
        logApiError(error, 'Error generating Carta de Porte PDF');
        throw error;
    }
}

/**
 * Dibuja un diagrama visual de banda PVC en el doc jsPDF, dentro del rectángulo
 * (ox, oy, boxW, boxH). Replica la lógica de PreviewBandaPVC.js con primitivas jsPDF.
 * @param {jsPDF} doc
 * @param {object} dt - detallesTecnicos parseado (dimensiones, tipoConfeccion, color, tacos)
 * @param {number} ox - Offset X en mm
 * @param {number} oy - Offset Y en mm
 * @param {number} boxW - Ancho del área disponible en mm
 * @param {number} boxH - Alto del área disponible en mm
 */
function _drawBandDiagramPDF(doc, dt, ox, oy, boxW, boxH) {
    const dim   = dt.dimensiones || {};
    const ancho = parseFloat(dim.ancho) || 0;
    const largo = parseFloat(dim.largo) || 0;
    if (!ancho || !largo) return;

    const PAD_LEFT   = 4;
    const PAD_TOP    = 4;
    const PAD_BOTTOM = 12; // space for ancho dimension label
    const PAD_RIGHT  = 14; // space for largo dimension label

    const drawW = boxW - PAD_LEFT - PAD_RIGHT;
    const drawH = boxH - PAD_TOP  - PAD_BOTTOM;

    const ratio = Math.min(largo / ancho, 6);
    let bW, bH;
    if (ratio > drawH / drawW) {
        bH = drawH;
        bW = bH / ratio;
    } else {
        bW = drawW;
        bH = bW * ratio;
    }
    bW = Math.max(10, Math.min(bW, drawW));
    bH = Math.max(18, Math.min(bH, drawH));

    const bX = ox + PAD_LEFT  + (drawW - bW) / 2;
    const bY = oy + PAD_TOP   + (drawH - bH) / 2;

    // Fill color por color de PVC
    const colorMap = {
        AZUL:   [180, 210, 240],
        BLANCO: [218, 218, 218],
        NEGRO:  [100, 110, 120],
        VERDE:  [155, 215, 155],
    };
    const [r, g, b] = colorMap[dt.color] || [175, 180, 195];

    doc.setFillColor(r, g, b);
    doc.setDrawColor(Math.max(0, r - 50), Math.max(0, g - 50), Math.max(0, b - 50));
    doc.setLineWidth(0.6);
    const isVulc = dt.tipoConfeccion === 'VULCANIZADA';
    doc.roundedRect(bX, bY, bW, bH, isVulc ? 1 : 0, isVulc ? 1 : 0, 'FD');

    // ── ABIERTA: líneas gruesas en ambos extremos ──────────────────────────
    if (dt.tipoConfeccion === 'ABIERTA') {
        doc.setDrawColor(70, 70, 70);
        doc.setLineWidth(1.8);
        doc.line(bX - 1, bY,      bX + bW + 1, bY);
        doc.line(bX - 1, bY + bH, bX + bW + 1, bY + bH);
        doc.setLineWidth(0.6);
    }

    // ── GRAPA: patrón en zigzag arriba y abajo ─────────────────────────────
    if (dt.tipoConfeccion === 'GRAPA') {
        doc.setDrawColor(55, 55, 55);
        doc.setLineWidth(0.8);
        const teeth = Math.max(4, Math.round(bW / 3));
        const step  = bW / teeth;
        const amp   = 1.8;
        [bY, bY + bH].forEach(yBase => {
            for (let i = 0; i < teeth; i++) {
                const x1 = bX + i * step;
                const x2 = bX + (i + 0.5) * step;
                const x3 = bX + (i + 1) * step;
                const ym = yBase + (i % 2 === 0 ? -amp : amp);
                doc.line(x1, yBase, x2, ym);
                doc.line(x2, ym, x3, yBase);
            }
        });
        doc.setLineWidth(0.6);
    }

    // ── VULCANIZADA: onda sinusoidal (costura de calor) arriba y abajo ─────
    if (dt.tipoConfeccion === 'VULCANIZADA') {
        doc.setDrawColor(Math.max(0, r - 70), Math.max(0, g - 70), Math.max(0, b - 70));
        doc.setLineWidth(0.9);
        const steps  = 40;
        const cycles = 4;
        const amp    = 1.5;
        [bY + 3, bY + bH - 3].forEach(yBase => {
            for (let i = 0; i < steps; i++) {
                const t1 = i / steps;
                const t2 = (i + 1) / steps;
                doc.line(
                    bX + t1 * bW, yBase + Math.sin(t1 * cycles * 2 * Math.PI) * amp,
                    bX + t2 * bW, yBase + Math.sin(t2 * cycles * 2 * Math.PI) * amp,
                );
            }
        });
        doc.setLineWidth(0.6);
    }

    // ── Líneas de tacos ────────────────────────────────────────────────────
    if (dt.tacos && largo > 0 && dt.tacos.paso > 0) {
        const { paso, longitudTaco, tipo: tipoTaco } = dt.tacos;
        const tacoPct      = longitudTaco ? Math.min(longitudTaco / ancho, 0.95) : 0.88;
        const tW           = bW * tacoPct;
        const tX           = bX + (bW - tW) / 2;
        const inclineOff   = tipoTaco === 'INCLINADO' ? tW * 0.1 : 0;
        doc.setDrawColor(50, 50, 50);
        doc.setLineWidth(1.2);
        let pos = paso / 2;
        while (pos < largo) {
            const ty = bY + (pos / largo) * bH;
            if (ty > bY + 2 && ty < bY + bH - 2) {
                doc.line(tX, ty, tX + tW, ty + inclineOff);
            }
            pos += paso;
        }
        doc.setLineWidth(0.6);
    }

    // ── Cotas ──────────────────────────────────────────────────────────────
    doc.setDrawColor(160, 160, 160);
    doc.setLineWidth(0.25);
    doc.setFontSize(5.5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(100, 100, 100);

    // Cota ancho (inferior)
    const dimY = bY + bH + 4;
    doc.line(bX,      dimY, bX + bW, dimY);
    doc.line(bX,      dimY - 1.5, bX,      dimY + 1.5);
    doc.line(bX + bW, dimY - 1.5, bX + bW, dimY + 1.5);
    doc.text(`${ancho} mm`, bX + bW / 2, dimY + 4.5, { align: 'center' });

    // Cota largo (derecha, texto vertical)
    const dimX = bX + bW + 4;
    doc.line(dimX, bY, dimX, bY + bH);
    doc.line(dimX - 1.5, bY,      dimX + 1.5, bY);
    doc.line(dimX - 1.5, bY + bH, dimX + 1.5, bY + bH);
    doc.text(`${largo} mm`, dimX + 4, bY + bH / 2, { angle: 90, align: 'center' });

    // Restaurar estado por defecto para el resto del PDF
    doc.setDrawColor(200, 200, 200);
    doc.setLineWidth(0.4);
    doc.setTextColor(0, 0, 0);
    doc.setFontSize(9);
}

/**
 * Dibuja una etiqueta 100×70mm en el doc jsPDF actual usando el offset ox,oy.
 * Todas las posiciones absolutas de la etiqueta se desplazan por ese offset,
 * lo que permite colocar varias etiquetas en una misma página A4.
 */
function _drawLabelAt(doc, p, codigo, logoBase64, qrDataUrl, ox, oy) {
    if (logoBase64) {
        doc.addImage(`data:image/png;base64,${logoBase64}`, 'PNG', ox+67, oy+3, 30, 9);
    }

    doc.addImage(qrDataUrl, 'PNG', ox+4, oy+16, 28, 28);
    doc.setFontSize(5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(120, 120, 120);
    doc.text('Escanear', ox+18, oy+47, { align: 'center' });
    doc.setTextColor(0, 0, 0);

    doc.setDrawColor(220, 220, 220);
    doc.line(ox+36, oy+14, ox+36, oy+66);

    const x = ox+39;
    let y = oy+15;

    doc.setFontSize(9);
    doc.setFont('helvetica', 'bold');
    const nombreLines = doc.splitTextToSize(p.nombre, 57);
    doc.text(nombreLines.slice(0, 2), x, y);
    y += nombreLines.slice(0, 2).length * 4.5 + 1;

    doc.setFontSize(7);
    doc.setFont('helvetica', 'normal');

    if (p.referenciaFabricante) {
        doc.setTextColor(80, 80, 80);
        doc.text(`Ref: ${p.referenciaFabricante}`, x, y);
        doc.setTextColor(0, 0, 0);
        y += 4;
    }

    const matParts = [p.material?.nombre, p.color].filter(Boolean);
    if (matParts.length > 0) { doc.text(matParts.join(' · '), x, y); y += 4; }

    const dims = [
        p.espesor && `${p.espesor} mm`,
        p.ancho   && `${p.ancho} mm`,
        p.largo   && `${p.largo} mm`,
    ].filter(Boolean);
    if (dims.length > 0) { doc.text(dims.join(' × '), x, y); y += 4; }

    if (p.fabricante?.nombre) {
        doc.setTextColor(100, 100, 100);
        doc.text(p.fabricante.nombre, x, y);
        doc.setTextColor(0, 0, 0);
        y += 4;
    }

    doc.setDrawColor(220, 220, 220);
    doc.line(ox+39, y, ox+97, y);
    y += 3;

    doc.setFontSize(8);
    doc.setFont('helvetica', 'bold');
    doc.text(`${fmtN(parseFloat(p.precioUnitario) || 0)} €/u`, x, y);

    doc.setDrawColor(180, 180, 180);
    doc.rect(ox+1, oy+1, 98, 68);

    doc.setFillColor(240, 240, 240);
    doc.rect(ox+1, oy+1, 98, 12, 'F');
    if (codigo) {
        doc.setFontSize(7.5);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(30, 30, 30);
        doc.text(codigo, ox+4, oy+8.5);
    } else {
        doc.setFontSize(5.5);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(120, 120, 120);
        doc.text(`ID: ${p.id}`, ox+4, oy+9);
    }
    doc.setTextColor(0, 0, 0);
}

/**
 * Genera una etiqueta PDF (100x70mm) con QR para un producto.
 * El QR apunta a la ficha del producto en la app.
 * @param {object} producto - Datos del producto (id, nombre, referenciaFabricante, material, color, espesor, ancho, largo, precioUnitario, pesoUnitario, costoUnitario, fabricante)
 * @param {string} baseUrl - URL base de la app (ej: "http://localhost:3000")
 * @param {object} opciones - { mostrarCosto: boolean }
 */
export async function generateEtiquetaPDF(producto, baseUrl, opciones = {}) {
    try {
        const { mostrarCosto = false } = opciones;
        const doc = new jsPDF({ format: [100, 70], unit: 'mm' });

        // Logo (pequeño, esquina superior derecha)
        const logoBase64 = await getLogoBase64();
        if (logoBase64) {
            doc.addImage(`data:image/png;base64,${logoBase64}`, 'PNG', 67, 3, 30, 9);
        }

        // QR code (izquierda, 28x28mm)
        const urlProducto = `${baseUrl}/gestion/productos/${producto.id}`;
        const qrDataUrl = await QRCode.toDataURL(urlProducto, { width: 200, margin: 1, color: { dark: '#000000', light: '#ffffff' } });
        doc.addImage(qrDataUrl, 'PNG', 4, 16, 28, 28);
        doc.setFontSize(5);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(120, 120, 120);
        doc.text('Escanear', 18, 47, { align: 'center' });
        doc.setTextColor(0, 0, 0);

        // Separador vertical
        doc.setDrawColor(220, 220, 220);
        doc.line(36, 14, 36, 66);

        // Columna de info (derecha del separador)
        const x = 39;
        let y = 15;

        // Nombre del producto
        doc.setFontSize(9);
        doc.setFont('helvetica', 'bold');
        const nombreLines = doc.splitTextToSize(producto.nombre, 57);
        doc.text(nombreLines.slice(0, 2), x, y);
        y += nombreLines.slice(0, 2).length * 4.5 + 1;

        doc.setFontSize(7);
        doc.setFont('helvetica', 'normal');

        // Referencia fabricante
        if (producto.referenciaFabricante) {
            doc.setTextColor(80, 80, 80);
            doc.text(`Ref: ${producto.referenciaFabricante}`, x, y);
            doc.setTextColor(0, 0, 0);
            y += 4;
        }

        // Material + Color
        const matParts = [producto.material?.nombre, producto.color].filter(Boolean);
        if (matParts.length > 0) {
            doc.text(matParts.join(' · '), x, y);
            y += 4;
        }

        // Dimensiones
        const dims = [
            producto.espesor && `${producto.espesor} mm`,
            producto.ancho   && `${producto.ancho} mm`,
            producto.largo   && `${producto.largo} mm`,
        ].filter(Boolean);
        if (dims.length > 0) {
            doc.text(dims.join(' × '), x, y);
            y += 4;
        }

        // Fabricante
        if (producto.fabricante?.nombre) {
            doc.setTextColor(100, 100, 100);
            doc.text(producto.fabricante.nombre, x, y);
            doc.setTextColor(0, 0, 0);
            y += 4;
        }

        // Separador antes de precios
        doc.setDrawColor(220, 220, 220);
        doc.line(39, y, 97, y);
        y += 3;

        // Precios
        doc.setFontSize(8);
        doc.setFont('helvetica', 'bold');
        doc.text(`${fmtN(parseFloat(producto.precioUnitario) || 0)} €/u`, x, y);

        if (mostrarCosto && producto.costoUnitario != null) {
            doc.setFontSize(6.5);
            doc.setFont('helvetica', 'normal');
            doc.setTextColor(100, 100, 100);
            doc.text(`Coste: ${fmtN(parseFloat(producto.costoUnitario) || 0)} €`, x + 32, y);
            doc.setTextColor(0, 0, 0);
        }
        y += 4;

        // Peso
        if (producto.pesoUnitario) {
            doc.setFontSize(6.5);
            doc.setFont('helvetica', 'normal');
            doc.setTextColor(100, 100, 100);
            doc.text(`${fmtN(parseFloat(producto.pesoUnitario) || 0)} kg`, x, y);
            doc.setTextColor(0, 0, 0);
        }

        // Borde exterior de la etiqueta
        doc.setDrawColor(180, 180, 180);
        doc.rect(1, 1, 98, 68);

        // Barra superior: código interno prominente
        const codigo = generarCodigo(producto);
        doc.setFillColor(240, 240, 240);
        doc.rect(1, 1, 98, 12, 'F');
        if (codigo) {
            doc.setFontSize(7.5);
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(30, 30, 30);
            doc.text(codigo, 4, 8.5);
        } else {
            doc.setFontSize(5.5);
            doc.setFont('helvetica', 'normal');
            doc.setTextColor(120, 120, 120);
            doc.text(`ID: ${producto.id}`, 4, 9);
        }
        doc.setTextColor(0, 0, 0);

        return doc.output('arraybuffer');
    } catch (error) {
        logApiError(error, 'Error generating etiqueta PDF');
        throw error;
    }
}

/**
 * Genera un PDF multipágina con una etiqueta 100×70mm por producto.
 * @param {object[]} productos - Con fabricante, material y subfamilia.familia cargados
 * @param {string} baseUrl - URL base de la app
 */
export async function generateEtiquetasLotePDF(productos, baseUrl) {
    try {
        const logoBase64 = await getLogoBase64();
        const doc = new jsPDF({ format: [100, 70], unit: 'mm' });

        for (let i = 0; i < productos.length; i++) {
            const p = productos[i];
            if (i > 0) doc.addPage([100, 70]);
            const qrDataUrl = await QRCode.toDataURL(
                `${baseUrl}/gestion/productos/${p.id}`,
                { width: 200, margin: 1, color: { dark: '#000000', light: '#ffffff' } },
            );
            _drawLabelAt(doc, p, generarCodigo(p), logoBase64, qrDataUrl, 0, 0);
        }

        return doc.output('arraybuffer');
    } catch (error) {
        logApiError(error, 'Error generating etiquetas lote PDF');
        throw error;
    }
}

/**
 * Genera un PDF en A4 con etiquetas de texto para identificar troqueles y plantillas.
 * El PDF contiene DOS secciones consecutivas en el mismo flujo (sin salto de página forzado):
 *   - Sección 1: etiquetas de 15 mm — fabricante (negrita) + nombre + dimensiones
 *   - Sección 2: etiquetas de 10 mm — código interno (GOM-FALD-T-8mm-400×710)
 * @param {Array<{producto: object, cantidad: number}>} items
 */
export async function generateEtiquetasLoteA4PDF(items, nomConfig = {}) {
    try {
        const COLS     = 2;
        const LABEL_W  = 95;
        const MARGIN_X = 10;
        const MARGIN_Y = 10;
        const PAGE_H   = 297;

        const flat = items.flatMap(({ producto, cantidad }) => {
            const codigo = generarCodigo(producto, nomConfig);
            if (!codigo) return [];
            const fab  = producto.fabricante?.nombre ?? '';
            const dims = [producto.espesor, producto.ancho, producto.largo]
                            .filter(v => v != null && v !== '').join('×');
            return Array.from({ length: cantidad }, () => ({
                codigo,
                fab,
                nombre: producto.nombre ?? '',
                dims,
            }));
        });

        if (flat.length === 0) throw new Error('Ningún producto tiene código generado');

        const doc = new jsPDF({ format: 'a4', unit: 'mm' });

        let currentY   = MARGIN_Y;
        let currentCol = 0;

        function ensureSpace(labelH) {
            if (currentY + labelH > PAGE_H - MARGIN_Y) {
                doc.addPage('a4');
                currentY   = MARGIN_Y;
                currentCol = 0;
            }
        }

        function advanceSlot(labelH, gapY) {
            currentCol++;
            if (currentCol >= COLS) {
                currentCol  = 0;
                currentY   += labelH + gapY;
            }
        }

        function flushRow(labelH, gapY) {
            if (currentCol > 0) {
                currentCol  = 0;
                currentY   += labelH + gapY;
            }
        }

        function drawBox(x, y, w, h) {
            doc.setFillColor(255, 255, 255);
            doc.setDrawColor(185, 185, 185);
            doc.setLineWidth(0.25);
            doc.rect(x, y, w, h, 'FD');
        }

        // Ajusta el tamaño de fuente para que text quepa en maxWidth.
        // Devuelve el tamaño final usado. Trunca con "…" si no cabe ni a minSize.
        function fitText(text, maxWidth, maxSize, minSize = 5) {
            let size = maxSize;
            doc.setFontSize(size);
            while (size > minSize && doc.getTextWidth(text) > maxWidth) {
                size -= 0.25;
                doc.setFontSize(size);
            }
            if (doc.getTextWidth(text) > maxWidth) {
                // Truncar con elipsis
                let t = text;
                while (t.length > 1 && doc.getTextWidth(t + '…') > maxWidth) t = t.slice(0, -1);
                return t + '…';
            }
            return text;
        }

        const PAD    = 3.5;  // margen interno izquierdo/derecho
        const TEXT_W = LABEL_W - PAD * 2;

        // ── Sección 1: 15 mm — fabricante (bold, grande) + nombre·dims (normal)
        for (const item of flat) {
            ensureSpace(15);
            const x = MARGIN_X + currentCol * LABEL_W;
            const y = currentY;
            drawBox(x, y, LABEL_W, 15);

            // Línea 1: fabricante — lo más grande posible
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(20, 20, 20);
            const fabText = fitText(item.fab || '—', TEXT_W, 14, 5);
            doc.text(fabText, x + PAD, y + 5.5);

            // Línea 2: nombre · dims — ajustado para llenar
            const linea2 = [item.nombre, item.dims].filter(Boolean).join('  ·  ');
            doc.setFont('helvetica', 'normal');
            doc.setTextColor(60, 60, 60);
            const ln2Text = fitText(linea2, TEXT_W, 9.5, 5);
            doc.text(ln2Text, x + PAD, y + 11.5);

            advanceSlot(15, 1.5);
        }

        flushRow(15, 1.5);

        // ── Sección 2: 10 mm — código interno (nomenclatura automática)
        for (const item of flat) {
            ensureSpace(10);
            const x = MARGIN_X + currentCol * LABEL_W;
            const y = currentY;
            drawBox(x, y, LABEL_W, 10);

            doc.setFont('helvetica', 'bold');
            doc.setTextColor(20, 20, 20);
            const codeText = fitText(item.codigo, TEXT_W, 11, 5);
            doc.text(codeText, x + PAD, y + 6.5);

            advanceSlot(10, 1);
        }

        doc.setTextColor(0, 0, 0);
        doc.setDrawColor(0, 0, 0);
        doc.setLineWidth(0.4);

        return doc.output('arraybuffer');
    } catch (error) {
        logApiError(error, 'Error generating etiquetas lote A4 PDF');
        throw error;
    }
}

// ─── Parte de Agencia ────────────────────────────────────────────────────────
export async function generarParteAgenciaPDF(pedido, params) {
    const { agencia, bultos, kg, observaciones, direccion, cp, poblacion, provincia, volumen } = params;
    const emisor = await getEmisorInfo();
    const cliente = pedido.cliente || {};
    const fecha = new Date().toLocaleDateString('es-ES');

    let tradiscorLogoB64 = null;
    let cblLogoB64 = null;
    try {
        const buf = await fs.readFile(path.join(process.cwd(), 'public', 'logos', 'tradiscor-logo.jpg'));
        tradiscorLogoB64 = buf.toString('base64');
    } catch {}
    try {
        const buf = await fs.readFile(path.join(process.cwd(), 'public', 'logos', 'cbl-logo.png'));
        cblLogoB64 = buf.toString('base64');
    } catch {}

    if (agencia === 'CBL') {
        return generarParteCBL({ cliente, emisor, fecha, bultos, kg, observaciones, direccion, cp, poblacion, provincia, volumen, cblLogoB64 });
    } else {
        return generarParteTradiscorGLS({ agencia, cliente, emisor, fecha, bultos, kg, direccion, cp, poblacion, tradiscorLogoB64 });
    }
}

function generarParteTradiscorGLS({ agencia, cliente, emisor, fecha, bultos, kg, direccion, cp, poblacion, tradiscorLogoB64 }) {
    const isGLS = agencia === 'GLS';
    const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'landscape' });
    const W = 297, PAD = 14;

    // ── Cabecera izquierda ────────────────────────────────────
    doc.setFont('helvetica', 'bold'); doc.setFontSize(10);
    doc.text('TRANSPORTES CARGO BALO SL', PAD, 15);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
    doc.text('P.IND.LAS QUEMADAS', PAD, 21);
    doc.text('14014 CÓRDOBA', PAD, 27);
    doc.text('Tlf 957-272737', PAD, 33);
    doc.text(`email: ${isGLS ? 'azahara@tradiscor.com' : 'recogidas@tradiscor.com'}`, PAD, 39);

    // ── Título centrado ───────────────────────────────────────
    doc.setFont('helvetica', 'bold'); doc.setFontSize(14);
    doc.text('ORDEN DE RECOGIDA', W / 2, 14, { align: 'center' });

    // ── RTE (remitente) ───────────────────────────────────────
    const rteX = 108;
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
    doc.text(`RTE:   ${emisor.nombre || 'COMERCIAL DE RECAMBIOS MONTAMEYOR'}`, rteX, 23);
    doc.text(`DIRECCION   ${emisor.address || 'LA JARRA'}`, rteX, 30);
    doc.text(`POBLACION   LA RAMBLA`, rteX, 37);
    doc.text(`FECHA:   ${fecha}`, rteX + 95, 30);

    // ── Logo agencia (arriba derecha) ─────────────────────────
    const lx = 253, ly = 8, lw = 30, lh = 22;
    if (isGLS) {
        doc.setFillColor(0, 83, 164);
        doc.rect(lx, ly, lw, lh, 'F');
        doc.setTextColor(255, 255, 255);
        doc.setFont('helvetica', 'bold'); doc.setFontSize(13);
        doc.text('GLS', lx + 4, ly + lh / 2 + 3);
        doc.setTextColor(255, 215, 0); doc.setFontSize(16);
        doc.text('.', lx + 21, ly + lh / 2 + 3);
        doc.setTextColor(0, 0, 0);
    } else if (tradiscorLogoB64) {
        doc.addImage(`data:image/jpeg;base64,${tradiscorLogoB64}`, 'JPEG', lx, ly, lw, lh);
    }

    // ── Tabla ─────────────────────────────────────────────────
    const cols = isGLS
        ? ['CONSIGNATARIO', 'DIRECCIÓN', 'CP', 'POBLACIÓN', 'TFNO', 'REEMBOLSO', 'BT', 'KG']
        : ['CONSIGNATARIO', 'DIRECCIÓN', 'CP', 'POBLACIÓN', 'TFNO', 'REEMBOLSO', 'BT', 'KG', 'AGENCIA'];

    const dataRow = [
        cliente.nombre || '', direccion || cliente.direccion || '', cp || '', poblacion || '',
        cliente.telefono || '', '',
        bultos != null ? String(bultos) : '',
        kg ? String(kg) : '',
        ...(isGLS ? [] : [agencia]),
    ];
    const emptyRow = cols.map(() => '');

    const colStyles = isGLS ? {
        0: { cellWidth: 55 }, 1: { cellWidth: 65 }, 2: { cellWidth: 17 },
        3: { cellWidth: 38 }, 4: { cellWidth: 27 }, 5: { cellWidth: 27 },
        6: { cellWidth: 13 }, 7: { cellWidth: 27 },
    } : {
        0: { cellWidth: 50 }, 1: { cellWidth: 58 }, 2: { cellWidth: 14 },
        3: { cellWidth: 33 }, 4: { cellWidth: 25 }, 5: { cellWidth: 27 },
        6: { cellWidth: 12 }, 7: { cellWidth: 15 }, 8: { cellWidth: 35 },
    };

    autoTable(doc, {
        startY: 48,
        head: [cols],
        body: [dataRow, ...Array(14).fill(emptyRow)],
        theme: 'grid',
        styles: {
            fontSize: 9, cellPadding: 2,
            textColor: [0, 0, 0], fillColor: [255, 255, 255],
            lineWidth: 0.3, lineColor: [0, 0, 0],
        },
        headStyles: {
            fillColor: [255, 255, 255], textColor: [0, 0, 0],
            fontStyle: 'bold', halign: 'center', minCellHeight: 9,
        },
        bodyStyles: { minCellHeight: 6 },
        columnStyles: colStyles,
        margin: { left: PAD, right: PAD },
    });

    // ── Área de firma ─────────────────────────────────────────
    const sy = doc.lastAutoTable.finalY + 6;
    const lineLen = 70; // líneas cortas (~70mm)

    doc.setTextColor(220, 0, 0); doc.setFont('helvetica', 'bold'); doc.setFontSize(10);
    doc.text('NOMBRE:', PAD, sy);
    doc.setDrawColor(0, 0, 0); doc.setLineWidth(0.3);
    doc.line(PAD + 29, sy + 0.5, PAD + 29 + lineLen, sy + 0.5);

    doc.setTextColor(0, 0, 0);
    doc.text('D.N.I.:', PAD, sy + 11);
    doc.line(PAD + 20, sy + 11.5, PAD + 20 + lineLen, sy + 11.5);

    doc.text('FIRMA:', PAD, sy + 22);
    doc.line(PAD + 20, sy + 22.5, PAD + 20 + lineLen, sy + 22.5);

    return doc.output('arraybuffer');
}

function generarParteCBL({ cliente, emisor, fecha, bultos, kg, observaciones, direccion, cp, poblacion, provincia, volumen, cblLogoB64 }) {
    const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    const W = 210, PAD = 14;

    // ── Cabecera ──────────────────────────────────────────────
    doc.setTextColor(0, 70, 150);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11);
    doc.text('CBL CÓRDOBA', PAD, 17);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8);
    doc.text('Ctra Palma del río KM4', PAD, 23);
    doc.text('PARQUE LOGÍSTICO', PAD, 28);
    doc.text('14007 CÓRDOBA', PAD, 33);
    doc.setTextColor(0, 0, 0);

    if (cblLogoB64) {
        doc.addImage(`data:image/png;base64,${cblLogoB64}`, 'PNG', 84, 10, 44, 26);
    } else {
        doc.setTextColor(180, 0, 0); doc.setFont('helvetica', 'bold'); doc.setFontSize(22);
        doc.text('CBL', W / 2, 23, { align: 'center' });
        doc.setFontSize(9);
        doc.text('LOGÍSTICA', W / 2, 29, { align: 'center' });
        doc.setTextColor(0, 0, 0);
    }

    const rx = 150;
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8);
    doc.text('Cliente:', rx, 14);
    doc.setTextColor(220, 0, 0); doc.setFont('helvetica', 'bold'); doc.setFontSize(16);
    doc.text(emisor.nombre || 'CRM', rx, 22);
    doc.setTextColor(0, 0, 0); doc.setFont('helvetica', 'normal'); doc.setFontSize(8);
    doc.text(emisor.address || 'POL ALFARES', rx, 27);
    doc.text('CORAMBLA', rx, 32);
    doc.text('CÓRDOBA', rx, 37);

    // ── 4 bloques de destinatario ─────────────────────────────
    const drawBlock = (d, by) => {
        doc.setFillColor(220, 30, 30);
        doc.rect(PAD, by, W - 2 * PAD, 7, 'F');
        doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(9);
        doc.text('Destinatario:', PAD + 3, by + 5);
        doc.setTextColor(0, 0, 0);

        const LH = 3.5;
        const fields = [
            ['FECHA:', d.fecha || ''],
            ['Localidad:', d.poblacion || ''],
            ['Código postal:', d.cp || ''],
            ['Provincia:', d.provincia || ''],
            ['Destinatario:', d.nombre || ''],
            ['Dirección:', d.direccion || ''],
            ['Teléfono:', d.telefono || ''],
            ['Bultos:', d.bultos != null ? String(d.bultos) : ''],
            ['Kilos:', d.kg ? String(d.kg) : ''],
            ['Volumen m3:', d.volumen ? String(d.volumen) : ''],
            ['Seguro:', ''],
            ['Pagado/Debido:', ''],
            ['Reembolso:', ''],
            ['Observaciones:', d.observaciones || ''],
        ];
        let y = by + 11;
        fields.forEach(([label, val]) => {
            doc.setFont('helvetica', 'bold'); doc.setFontSize(8);
            doc.text(label, PAD + 2, y);
            doc.setFont('helvetica', 'normal'); doc.setFontSize(8);
            if (val) doc.text(val, PAD + 42, y);
            doc.setDrawColor(0, 0, 0); doc.setLineWidth(0.2);
            doc.line(PAD + 42, y + 0.8, W - PAD, y + 0.8);
            y += LH;
        });
    };

    const filled = {
        fecha, nombre: cliente.nombre || '', direccion: direccion || cliente.direccion || '',
        telefono: cliente.telefono || '', cp, poblacion, provincia, bultos, kg, volumen, observaciones,
    };

    const BY = 40, BH = 62;
    drawBlock(filled, BY);
    drawBlock({}, BY + BH);
    drawBlock({}, BY + BH * 2);
    drawBlock({}, BY + BH * 3);

    return doc.output('arraybuffer');
}

// ─── Prefactura ───────────────────────────────────────────────────────────────
export async function generarPrefacturaPDF(pedido, { costesEnvio, agencia, ivaRate = 0.21 } = {}) {
    const doc = new jsPDF();
    const cliente = pedido.cliente;
    const { nombre: emisorNombre, nif, address, phone } = await getEmisorInfo();
    const logoBase64 = await getLogoBase64();

    if (logoBase64) doc.addImage(`data:image/png;base64,${logoBase64}`, 'PNG', 145, 15, 50, 15);

    // Título
    doc.setFontSize(20); doc.setFont('helvetica', 'bold');
    doc.text('PRE-FACTURA', 14, 22);

    // Emisor (derecha)
    doc.setFontSize(10);
    let ey = 32;
    if (emisorNombre) { doc.setFont('helvetica', 'bold'); doc.text(emisorNombre, 200, ey, { align: 'right' }); ey += 6; doc.setFont('helvetica', 'normal'); }
    if (nif) { doc.text(`NIF: ${nif}`, 200, ey, { align: 'right' }); ey += 6; }
    if (address) { doc.text(address, 200, ey, { align: 'right' }); ey += 6; }
    if (phone) { doc.text(`Tel: ${phone}`, 200, ey, { align: 'right' }); }

    // Ref + fecha
    doc.setFontSize(12); doc.setFont('helvetica', 'bold');
    doc.text('Pedido:', 14, 36); doc.setFont('helvetica', 'normal');
    doc.text(pedido.numero || '', 42, 36);
    doc.setFont('helvetica', 'bold');
    doc.text('Fecha:', 14, 42); doc.setFont('helvetica', 'normal');
    doc.text(new Date().toLocaleDateString('es-ES'), 38, 42);

    // Cliente
    const cBoxX = 14, cBoxY = 55, cBoxW = 90, cLineH = 6, cTextX = 20, cMaxW = cBoxW - 12;
    doc.setFontSize(10);
    const cNombreLines = doc.splitTextToSize(cliente?.nombre || 'Sin cliente', cMaxW);
    const cDirLines = cliente?.direccion ? doc.splitTextToSize(cliente.direccion, cMaxW) : [];
    const cCpPob = [cliente?.cp, cliente?.poblacion].filter(Boolean).join(' ');
    const cAllLines = [...cNombreLines, ...cDirLines, ...(cCpPob ? [cCpPob] : []), ...(cliente?.telefono ? [cliente.telefono] : [])];
    const cBoxH = Math.max(28, 10 + cAllLines.length * cLineH + 4);
    doc.rect(cBoxX, cBoxY, cBoxW, cBoxH);
    doc.setFontSize(12); doc.setFont('helvetica', 'bold');
    doc.text('Cliente:', cTextX, cBoxY + 6);
    doc.setFontSize(10); doc.setFont('helvetica', 'normal');
    let cLineY = cBoxY + 13;
    cAllLines.forEach(line => { doc.text(line, cTextX, cLineY); cLineY += cLineH; });

    const tableStartY = cBoxY + cBoxH + 7;

    // Items
    autoTable(doc, {
        head: [['Descripción', 'Cant.', 'P. Unit.', 'Total']],
        body: (pedido.items || []).map(item => [
            item.descripcion || item.producto?.nombre || '',
            String(item.quantity ?? 0),
            `${fmtN(item.unitPrice ?? 0)} €`,
            `${fmtN((item.unitPrice ?? 0) * (item.quantity ?? 0))} €`,
        ]),
        startY: tableStartY,
        theme: 'grid',
        styles: { fontSize: 9, cellPadding: 2 },
        headStyles: { fillColor: [31, 45, 58], textColor: 255, fontStyle: 'bold' },
        columnStyles: {
            0: { cellWidth: 100 },
            1: { cellWidth: 20, halign: 'center' },
            2: { cellWidth: 35, halign: 'right' },
            3: { cellWidth: 35, halign: 'right' },
        },
        margin: { left: 14, right: 14 },
    });

    let y = doc.lastAutoTable.finalY + 10;
    const labelX = 128, valX = 198;
    const subtotalProductos = Number(pedido.subtotal ?? 0);

    // Subtotal productos
    doc.setFontSize(9); doc.setFont('helvetica', 'normal');
    doc.text('Subtotal productos:', labelX, y);
    doc.text(`${fmtN(subtotalProductos)} €`, valX, y, { align: 'right' }); y += 7;

    // Costes de envío
    const totalEnvio = costesEnvio
        ? (costesEnvio.tipo === 'pallex' ? Number(costesEnvio.costeTotal) : Number(costesEnvio.total || 0))
        : 0;

    if (costesEnvio) {
        if (costesEnvio.tipo === 'pallex') {
            doc.setFont('helvetica', 'bold');
            doc.text(`Envío Pallex${agencia ? ` (${agencia})` : ''}:`, labelX, y); y += 5;
            doc.setFont('helvetica', 'normal');
            doc.text(`  · Palé:`, labelX + 3, y);
            doc.text(`${fmtN(costesEnvio.desglose.pale)} €`, valX, y, { align: 'right' }); y += 5;
            doc.text(`  · Materiales embalaje:`, labelX + 3, y);
            doc.text(`${fmtN(costesEnvio.desglose.materiales)} €`, valX, y, { align: 'right' }); y += 5;
            doc.text(`  · Transporte:`, labelX + 3, y);
            doc.text(`${fmtN(costesEnvio.costeTransporte)} €`, valX, y, { align: 'right' }); y += 5;
        } else {
            doc.setFont('helvetica', 'bold');
            doc.text(`Envío${agencia ? ` (${agencia})` : ''}:`, labelX, y);
            doc.setFont('helvetica', 'normal');
            doc.text(`${fmtN(totalEnvio)} €`, valX, y, { align: 'right' }); y += 5;
        }
        doc.setFont('helvetica', 'bold');
        doc.text('Subtotal envío:', labelX + 3, y);
        doc.text(`${fmtN(totalEnvio)} €`, valX, y, { align: 'right' });
        doc.setFont('helvetica', 'normal'); y += 7;
    }

    // Separador
    doc.setDrawColor(180, 180, 180); doc.setLineWidth(0.3);
    doc.line(labelX, y, valX, y); y += 5;

    const baseImponible = subtotalProductos + totalEnvio;
    const ivaImporte = baseImponible * ivaRate;
    const totalConIva = baseImponible + ivaImporte;

    doc.setFontSize(9); doc.setFont('helvetica', 'normal');
    doc.text('Base imponible:', labelX, y);
    doc.text(`${fmtN(baseImponible)} €`, valX, y, { align: 'right' }); y += 5;
    doc.text(`IVA ${(ivaRate * 100).toFixed(0)}%:`, labelX, y);
    doc.text(`${fmtN(ivaImporte)} €`, valX, y, { align: 'right' }); y += 6;
    doc.setFont('helvetica', 'bold'); doc.setFontSize(12);
    doc.text('TOTAL:', labelX, y);
    doc.text(`${fmtN(totalConIva)} €`, valX, y, { align: 'right' });

    // Nota pie
    doc.setFontSize(7); doc.setFont('helvetica', 'italic'); doc.setTextColor(140, 140, 140);
    doc.text('Documento sin valor fiscal. La factura oficial se emitirá una vez realizada la entrega.', 14, 285);

    return doc.output('arraybuffer');
}

// Genera el PDF de packing list de un palé — estilo "CONTENIDO DEL ENVÍO"
export async function generarPackingListPDF(palet, items, cliente, { paletIndex = 1, totalPalets = 1 } = {}) {
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    const W = 297; const PAD = 14;
    const HEADER_H = 28;

    // ── Cabecera oscura ──────────────────────────────────────────────────────
    doc.setFillColor(26, 42, 58);
    doc.rect(0, 0, W, HEADER_H, 'F');

    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(16);
    doc.text('CONTENIDO DEL ENVÍO', PAD, HEADER_H / 2 + 3);

    const paletLabel = `PALÉ ${paletIndex} / ${totalPalets}`;
    doc.setFontSize(14);
    doc.text(paletLabel, W - PAD, HEADER_H / 2 + 3, { align: 'right' });

    // ── Tabla con 3 columnas grandes ─────────────────────────────────────────
    const rows = items.map(item => [
        item.descripcion || '—',
        String(item.cantidadPalet),
    ]);

    autoTable(doc, {
        head: [['REF. PRODUCTO', 'CANTIDAD']],
        body: rows,
        startY: HEADER_H + 2,
        theme: 'plain',
        styles: {
            fontSize: 18,
            fontStyle: 'bold',
            cellPadding: { top: 8, bottom: 8, left: 6, right: 6 },
            textColor: [0, 0, 0],
            lineColor: [220, 220, 220],
            lineWidth: 0.3,
            halign: 'center',
            valign: 'middle',
        },
        headStyles: {
            fontSize: 9,
            fontStyle: 'normal',
            textColor: [120, 120, 120],
            fillColor: false,
            cellPadding: { top: 4, bottom: 4, left: 6, right: 6 },
            halign: 'center',
        },
        columnStyles: {
            0: { cellWidth: 'auto' },
            1: { cellWidth: 45, halign: 'center' },
        },
        margin: { left: PAD, right: PAD },
        rowPageBreak: 'avoid',
        tableWidth: 'auto',
    });

    return doc.output('arraybuffer');
}

// Genera la prefactura multi-pedido con desglose de palés
export async function generarPrefacturaMultiPDF(pedidos, palets, cliente, { totalEnvio = 0, ivaRate = 0.21 } = {}) {
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const W = 210; const PAD = 14;
    const { nombre: emisorNombre, nif, address, phone } = await getEmisorInfo();
    const logoBase64 = await getLogoBase64();

    if (logoBase64) {
        try { doc.addImage(`data:image/png;base64,${logoBase64}`, 'PNG', W - PAD - 50, 12, 50, 15); } catch {}
    }

    // Título
    doc.setFontSize(20); doc.setFont('helvetica', 'bold'); doc.setTextColor(0, 0, 0);
    doc.text('PRE-FACTURA', PAD, 22);

    // Emisor (alineado a la derecha)
    doc.setFontSize(10);
    let ey = 32;
    if (emisorNombre) { doc.setFont('helvetica', 'bold'); doc.text(emisorNombre, W - PAD, ey, { align: 'right' }); ey += 6; doc.setFont('helvetica', 'normal'); }
    if (nif) { doc.text(`NIF: ${nif}`, W - PAD, ey, { align: 'right' }); ey += 5; }
    if (address) { doc.text(address, W - PAD, ey, { align: 'right' }); ey += 5; }
    if (phone) { doc.text(`Tel: ${phone}`, W - PAD, ey, { align: 'right' }); }

    // Fecha + pedidos de referencia
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
    doc.text(`Fecha: ${new Date().toLocaleDateString('es-ES')}`, PAD, 36);
    if (pedidos.length) {
        doc.text(`Pedidos: ${pedidos.map(p => p.numero).join(', ')}`, PAD, 42);
    }

    // Caja cliente
    const cBoxX = PAD, cBoxY = 52, cBoxW = 90, cLineH = 6, cTextX = PAD + 5, cMaxW = cBoxW - 10;
    doc.setFontSize(10);
    const cNombreLines = doc.splitTextToSize(cliente?.nombre || 'Sin cliente', cMaxW);
    const cDirLines = cliente?.direccion ? doc.splitTextToSize(cliente.direccion, cMaxW) : [];
    const cCpPob = [cliente?.cp, cliente?.poblacion].filter(Boolean).join(' ');
    const cAllLines = [...cNombreLines, ...cDirLines, ...(cCpPob ? [cCpPob] : []), ...(cliente?.telefono ? [cliente.telefono] : [])];
    const cBoxH = Math.max(26, 10 + cAllLines.length * cLineH + 2);
    doc.setDrawColor(180, 180, 180); doc.setLineWidth(0.3);
    doc.rect(cBoxX, cBoxY, cBoxW, cBoxH);
    doc.setFontSize(8); doc.setFont('helvetica', 'bold'); doc.setTextColor(100, 100, 100);
    doc.text('CLIENTE:', cTextX, cBoxY + 5);
    doc.setFontSize(10); doc.setFont('helvetica', 'normal'); doc.setTextColor(0, 0, 0);
    let cLineY = cBoxY + 11;
    cAllLines.forEach(line => { doc.text(line, cTextX, cLineY); cLineY += cLineH; });

    let startY = cBoxY + cBoxH + 8;
    let subtotalTotal = 0;

    // Items por pedido
    for (const pedido of pedidos) {
        const subtotal = Number(pedido.subtotal || 0);
        subtotalTotal += subtotal;

        doc.setFontSize(10); doc.setFont('helvetica', 'bold'); doc.setTextColor(0, 0, 0);
        doc.text(`Pedido ${pedido.numero}`, PAD, startY);
        doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(80, 80, 80);
        doc.text(`${fmtN(subtotal)} € s/IVA`, W - PAD, startY, { align: 'right' });
        startY += 2;

        autoTable(doc, {
            head: [['Descripción', 'Cant.', 'P. Unit.', 'Total']],
            body: (pedido.items || []).map(item => [
                item.descripcion || item.producto?.nombre || '',
                String(item.quantity ?? 0),
                `${fmtN(item.unitPrice ?? 0)} €`,
                `${fmtN((item.unitPrice ?? 0) * (item.quantity ?? 0))} €`,
            ]),
            startY,
            theme: 'grid',
            styles: { fontSize: 8, cellPadding: 2, textColor: [0, 0, 0] },
            headStyles: { fillColor: [60, 60, 60], textColor: 255, fontStyle: 'bold' },
            columnStyles: {
                0: { cellWidth: 100 },
                1: { cellWidth: 20, halign: 'center' },
                2: { cellWidth: 35, halign: 'right' },
                3: { cellWidth: 35, halign: 'right' },
            },
            margin: { left: PAD, right: PAD },
        });

        startY = doc.lastAutoTable.finalY + 8;
    }

    // Totales
    const labelX = 128, valX = W - PAD;
    doc.setTextColor(0, 0, 0);
    doc.setFontSize(9); doc.setFont('helvetica', 'normal');
    doc.text('Subtotal productos:', labelX, startY);
    doc.text(`${fmtN(subtotalTotal)} €`, valX, startY, { align: 'right' }); startY += 7;

    if (palets?.length) {
        doc.setFont('helvetica', 'bold');
        doc.text('Envío Pallex:', labelX, startY); startY += 5;
        doc.setFont('helvetica', 'normal');
        for (const p of palets) {
            if (p.costePallex) {
                const lineText = `  · ${p.label} (${p.tipo === 'EUROPEO' ? 'Europeo' : 'Medio'}, ${fmtN(p.peso || 0)} kg):`;
                doc.text(lineText, labelX, startY);
                doc.text(`${fmtN(p.costePallex.costeTotal)} €`, valX, startY, { align: 'right' }); startY += 5;
            }
        }
        doc.setFont('helvetica', 'bold');
        doc.text('Subtotal envío:', labelX + 3, startY);
        doc.text(`${fmtN(totalEnvio)} €`, valX, startY, { align: 'right' });
        doc.setFont('helvetica', 'normal'); startY += 7;
    }

    doc.setDrawColor(180, 180, 180); doc.setLineWidth(0.3);
    doc.line(labelX, startY, valX, startY); startY += 5;

    const baseImponible = subtotalTotal + totalEnvio;
    const ivaImporte = baseImponible * ivaRate;
    const totalConIva = baseImponible + ivaImporte;

    doc.setFontSize(9); doc.setFont('helvetica', 'normal');
    doc.text('Base imponible:', labelX, startY);
    doc.text(`${fmtN(baseImponible)} €`, valX, startY, { align: 'right' }); startY += 5;
    doc.text(`IVA ${(ivaRate * 100).toFixed(0)}%:`, labelX, startY);
    doc.text(`${fmtN(ivaImporte)} €`, valX, startY, { align: 'right' }); startY += 6;
    doc.setFont('helvetica', 'bold'); doc.setFontSize(12);
    doc.text('TOTAL:', labelX, startY);
    doc.text(`${fmtN(totalConIva)} €`, valX, startY, { align: 'right' });

    doc.setFontSize(7); doc.setFont('helvetica', 'italic'); doc.setTextColor(140, 140, 140);
    doc.text('Documento sin valor fiscal. La factura oficial se emitirá una vez realizada la entrega.', PAD, 285);

    return doc.output('arraybuffer');
}

// ─── Packing List multi-palé — un PDF landscape por palé ──────────────────────
// palesData: { "1": [{pedido, ref, cant}, ...], "2": [...] }
export async function generarPackingListMultiPalesPDF(palesData) {
    const keys = Object.keys(palesData).sort((a, b) => Number(a) - Number(b));
    const totalPales = keys.length;
    const W = 297; const PAD = 15;

    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });

    keys.forEach((pKey, index) => {
        if (index > 0) doc.addPage();

        const items = palesData[pKey];
        const numLineas = items.length;

        // Tamaño de fuente dinámico (igual que la herramienta original)
        let fontSize = Math.floor(140 / (numLineas + 2));
        if (fontSize > 40) fontSize = 40;
        if (fontSize < 8) fontSize = 8;

        // Cabecera oscura
        doc.setFillColor(30, 41, 59);
        doc.rect(0, 0, W, 25, 'F');
        doc.setTextColor(255, 255, 255);
        doc.setFontSize(20);
        doc.setFont('helvetica', 'bold');
        doc.text('CONTENIDO DEL ENVÍO', PAD, 17);
        doc.text(`PALÉ ${index + 1} / ${totalPales}`, W - PAD, 17, { align: 'right' });

        // Cabeceras de columna
        doc.setTextColor(0, 0, 0);
        const hdrFontSize = Math.min(fontSize > 16 ? 16 : fontSize, 14);
        doc.setFontSize(hdrFontSize);
        let y = 45;
        doc.text('REF. PEDIDO', PAD, y);
        doc.text('REF. PRODUCTO', 100, y);
        doc.text('CANTIDAD', 240, y);

        y += fontSize / 2;
        doc.setDrawColor(0); doc.setLineWidth(0.8);
        doc.line(PAD, y, W - PAD, y);
        y += fontSize;

        // Filas
        doc.setFontSize(fontSize);
        doc.setFont('helvetica', 'normal');
        const H = 210; // altura imprimible landscape A4 (297×210mm)
        items.forEach((item, idx) => {
            if (y > H - 10) {
                doc.addPage();
                // Cabecera de continuación
                doc.setFillColor(30, 41, 59);
                doc.rect(0, 0, W, 20, 'F');
                doc.setTextColor(255, 255, 255);
                doc.setFontSize(14);
                doc.setFont('helvetica', 'bold');
                doc.text(`PALÉ ${index + 1} / ${totalPales} (cont.)`, PAD, 14);
                doc.setTextColor(0);
                doc.setFontSize(fontSize);
                doc.setFont('helvetica', 'normal');
                y = 30;
            }
            if (idx % 2 === 0) {
                doc.setFillColor(245, 247, 250);
                doc.rect(PAD, y - fontSize * 0.8, W - PAD * 2, fontSize * 1.2, 'F');
            }
            doc.setTextColor(0);
            doc.text(String(item.pedido || ''), PAD, y);
            doc.text(String(item.ref || ''), 100, y);
            doc.text(String(item.cant || ''), 240, y);
            y += fontSize * 1.2;
        });
    });

    return doc.output('arraybuffer');
}

// ─── Packing List completo (documento de expedición detallado) ─────────────────
export async function generarPackingListCompletoPDF(datos) {
    const { remitente, destinatario, referencia, fecha, observaciones, items = [] } = datos;
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const W = 210; const PAD = 14;
    const logoBase64 = await getLogoBase64();
    const emisor = await getEmisorInfo();

    // ── Cabecera ──────────────────────────────────────────────────────────────
    doc.setFillColor(26, 42, 58);
    doc.rect(0, 0, W, 32, 'F');

    if (logoBase64) {
        try { doc.addImage(`data:image/png;base64,${logoBase64}`, 'PNG', PAD, 6, 44, 20); } catch {}
    }

    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(18);
    doc.text('PACKING LIST', W - PAD, 15, { align: 'right' });
    doc.setFontSize(9); doc.setFont('helvetica', 'normal');
    if (referencia) doc.text(`Ref: ${referencia}`, W - PAD, 22, { align: 'right' });
    if (fecha) {
        const fmtFecha = d => { try { return new Date(d).toLocaleDateString('es-ES', { day:'2-digit', month:'2-digit', year:'numeric' }); } catch { return d; } };
        doc.text(`Fecha: ${fmtFecha(fecha)}`, W - PAD, 28, { align: 'right' });
    }

    // ── Remitente / Destinatario ──────────────────────────────────────────────
    let y = 40;
    const colW = (W - PAD * 2 - 6) / 2;

    const drawAddressBox = (data, label, x) => {
        doc.setFillColor(245, 246, 248);
        doc.rect(x, y, colW, 36, 'F');
        doc.setDrawColor(210, 215, 220);
        doc.rect(x, y, colW, 36);
        doc.setTextColor(100, 110, 120);
        doc.setFont('helvetica', 'bold'); doc.setFontSize(7);
        doc.text(label, x + 4, y + 6);
        doc.setTextColor(20, 20, 20);
        doc.setFont('helvetica', 'bold'); doc.setFontSize(10);
        doc.text(data.nombre || '—', x + 4, y + 13);
        doc.setFont('helvetica', 'normal'); doc.setFontSize(8);
        let lineY = y + 19;
        if (data.direccion) { doc.text(data.direccion, x + 4, lineY); lineY += 5; }
        const cpCiudad = [data.cp, data.ciudad].filter(Boolean).join(' ');
        if (cpCiudad) { doc.text(cpCiudad, x + 4, lineY); lineY += 5; }
        if (data.nif) { doc.setTextColor(100, 110, 120); doc.text(`NIF: ${data.nif}`, x + 4, lineY); }
    };

    const remData = { ...(remitente || {}), nombre: remitente?.nombre || emisor.nombre || '' };
    drawAddressBox(remData, 'REMITENTE', PAD);
    drawAddressBox(destinatario || {}, 'DESTINATARIO', PAD + colW + 6);

    y += 42;

    // ── Tabla de ítems ────────────────────────────────────────────────────────
    const rows = items.map(it => [
        it.pale != null ? String(it.pale) : '—',
        it.referencia || '—',
        it.descripcion || '—',
        it.cantidad != null ? String(it.cantidad) : '—',
        it.pesoUnitario != null ? `${fmtN(it.pesoUnitario, 3)} kg` : '—',
        it.pesoTotal != null ? `${fmtN(it.pesoTotal, 3)} kg` : '—',
    ]);

    const totalUds = items.reduce((s, it) => s + (Number(it.cantidad) || 0), 0);
    const totalKg  = items.reduce((s, it) => s + (Number(it.pesoTotal) || 0), 0);

    autoTable(doc, {
        head: [['PALÉ', 'REFERENCIA', 'DESCRIPCIÓN', 'CANTIDAD', 'PESO/UD', 'PESO TOTAL']],
        body: rows,
        foot: rows.length > 0 ? [['', '', 'TOTALES', String(totalUds), '', `${fmtN(totalKg, 3)} kg`]] : undefined,
        startY: y,
        theme: 'grid',
        styles: { fontSize: 8, cellPadding: 3, textColor: [20, 20, 20] },
        headStyles: { fillColor: [26, 42, 58], textColor: [255,255,255], fontSize: 7, fontStyle: 'bold', halign: 'center' },
        footStyles: { fillColor: [240, 242, 245], textColor: [20,20,20], fontSize: 8, fontStyle: 'bold' },
        columnStyles: {
            0: { cellWidth: 14, halign: 'center' },
            1: { cellWidth: 32 },
            2: { cellWidth: 'auto' },
            3: { cellWidth: 20, halign: 'center' },
            4: { cellWidth: 24, halign: 'right' },
            5: { cellWidth: 26, halign: 'right' },
        },
        margin: { left: PAD, right: PAD },
        rowPageBreak: 'avoid',
    });

    // ── Observaciones ─────────────────────────────────────────────────────────
    if (observaciones) {
        const finalY = doc.lastAutoTable?.finalY || y + 20;
        doc.setFontSize(8); doc.setFont('helvetica', 'bold'); doc.setTextColor(80, 80, 80);
        doc.text('Observaciones:', PAD, finalY + 8);
        doc.setFont('helvetica', 'normal'); doc.setTextColor(40, 40, 40);
        doc.text(observaciones, PAD, finalY + 14, { maxWidth: W - PAD * 2 });
    }

    // ── Pie ───────────────────────────────────────────────────────────────────
    doc.setFontSize(7); doc.setFont('helvetica', 'italic'); doc.setTextColor(160, 160, 160);
    doc.text('Documento de expedición — no tiene valor fiscal', PAD, 290);
    doc.text(`${totalUds} ud · ${fmtN(totalKg, 3)} kg`, W - PAD, 290, { align: 'right' });

    return doc.output('arraybuffer');
}
