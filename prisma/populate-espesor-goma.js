/**
 * Rellena ReferenciaBobina.espesoreGoma a partir de los registros
 * existentes en BobinaPedido que ya tienen referenciaId + espesor.
 *
 * Ejecutar una sola vez:  node prisma/populate-espesor-goma.js
 */
const { PrismaClient } = require('../src/generated/prisma');
const db = new PrismaClient();

async function main() {
  const bobinas = await db.bobinaPedido.findMany({
    where: { referenciaId: { not: null }, espesor: { not: null } },
    select: { referenciaId: true, espesor: true },
  });

  // Para cada referencia, recoge todos los espesores usados y toma el más frecuente
  const frecuencia = {};
  for (const b of bobinas) {
    if (!frecuencia[b.referenciaId]) frecuencia[b.referenciaId] = {};
    const e = b.espesor;
    frecuencia[b.referenciaId][e] = (frecuencia[b.referenciaId][e] || 0) + 1;
  }

  const actualizaciones = Object.entries(frecuencia).map(([referenciaId, counts]) => {
    const espesor = parseFloat(Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0]);
    return { referenciaId, espesor };
  });

  console.log(`Actualizando ${actualizaciones.length} referencias...`);

  for (const { referenciaId, espesor } of actualizaciones) {
    const ref = await db.referenciaBobina.update({
      where: { id: referenciaId },
      data: { espesoreGoma: espesor },
    });
    console.log(`  ✓ ${ref.referencia} → ${espesor} mm`);
  }

  console.log('Hecho.');
}

main().catch(console.error).finally(() => db.$disconnect());
