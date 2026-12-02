"use client";
import { useParams } from 'next/navigation';
import useSWR from 'swr';
import Link from 'next/link';
import { Factory, ArrowLeft, Package, TrendingUp, Euro, Ruler, Calendar } from 'lucide-react';
import { fetcher } from '@/lib/fetcher';

function fmtEur(n) {
  return new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(n || 0);
}
function fmtFecha(d) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' });
}
function fmtNum(n, dec = 0) {
  return new Intl.NumberFormat('es-ES', { maximumFractionDigits: dec }).format(n || 0);
}

const ESTADO_BADGE = {
  BORRADOR: 'badge-ghost',
  PEDIDO: 'badge-info',
  TRANSITO: 'badge-warning',
  ADUANA: 'badge-error',
  RECIBIDO: 'badge-success',
};

export default function FichaProveedorPage() {
  const { id } = useParams();
  const { data, isLoading } = useSWR(`/api/proveedores/${id}/estadisticas`, fetcher);

  if (isLoading) return (
    <div className="flex justify-center items-center min-h-screen">
      <span className="loading loading-spinner loading-lg" />
    </div>
  );

  if (!data?.proveedor) return (
    <div className="p-6 text-center">
      <p className="text-base-content/50">Proveedor no encontrado.</p>
      <Link href="/gestion/catalogos/proveedores" className="btn btn-sm btn-ghost mt-2">Volver</Link>
    </div>
  );

  const { proveedor, totalImportaciones, gastoTotalEUR, totalMetros, resumenPorAnyo, topMateriales, importaciones } = data;

  return (
    <div className="p-4 max-w-5xl mx-auto">
      {/* Cabecera */}
      <div className="flex items-center gap-3 mb-6">
        <Link href="/gestion/catalogos/proveedores" className="btn btn-ghost btn-sm">
          <ArrowLeft className="w-4 h-4" />
        </Link>
        <div className="flex-1">
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Factory className="w-6 h-6 text-accent" /> {proveedor.nombre}
          </h1>
          <div className="flex flex-wrap gap-3 mt-1 text-sm text-base-content/60">
            {proveedor.email && <span>✉ {proveedor.email}</span>}
            {proveedor.telefono && <span>📞 {proveedor.telefono}</span>}
            {proveedor.direccion && <span>📍 {proveedor.direccion}</span>}
          </div>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
        <div className="stat bg-base-200 rounded-xl py-3">
          <div className="stat-figure text-accent"><Package className="w-6 h-6" /></div>
          <div className="stat-title text-xs">Importaciones</div>
          <div className="stat-value text-accent text-2xl">{totalImportaciones}</div>
        </div>
        <div className="stat bg-base-200 rounded-xl py-3">
          <div className="stat-figure text-success"><Euro className="w-6 h-6" /></div>
          <div className="stat-title text-xs">Gasto total</div>
          <div className="stat-value text-success text-2xl">{fmtEur(gastoTotalEUR)}</div>
        </div>
        <div className="stat bg-base-200 rounded-xl py-3">
          <div className="stat-figure text-info"><Ruler className="w-6 h-6" /></div>
          <div className="stat-title text-xs">Metros comprados</div>
          <div className="stat-value text-info text-2xl">{fmtNum(totalMetros)}</div>
          <div className="stat-desc">metros lineales</div>
        </div>
        <div className="stat bg-base-200 rounded-xl py-3">
          <div className="stat-figure text-warning"><TrendingUp className="w-6 h-6" /></div>
          <div className="stat-title text-xs">Coste medio/m</div>
          <div className="stat-value text-warning text-2xl">
            {totalMetros > 0 ? fmtEur(gastoTotalEUR / totalMetros) : '—'}
          </div>
          <div className="stat-desc">por metro lineal</div>
        </div>
      </div>

      <div className="grid md:grid-cols-2 gap-5 mb-6">
        {/* Por año */}
        {resumenPorAnyo?.length > 0 && (
          <div className="bg-base-200 rounded-xl p-4">
            <h2 className="font-bold text-base mb-3 flex items-center gap-2">
              <Calendar className="w-4 h-4" /> Actividad por año
            </h2>
            <table className="table table-sm">
              <thead>
                <tr>
                  <th>Año</th>
                  <th className="text-right">Importaciones</th>
                  <th className="text-right">Gasto EUR</th>
                  <th className="text-right">Metros</th>
                </tr>
              </thead>
              <tbody>
                {resumenPorAnyo.map(a => (
                  <tr key={a.anyo}>
                    <td className="font-bold">{a.anyo}</td>
                    <td className="text-right font-mono">{a.importaciones}</td>
                    <td className="text-right font-mono text-success">{fmtEur(a.gastoEUR)}</td>
                    <td className="text-right font-mono">{fmtNum(a.metros)} m</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Top materiales */}
        {topMateriales?.length > 0 && (
          <div className="bg-base-200 rounded-xl p-4">
            <h2 className="font-bold text-base mb-3 flex items-center gap-2">
              <TrendingUp className="w-4 h-4" /> Top materiales comprados
            </h2>
            <div className="space-y-2">
              {topMateriales.map((m, i) => (
                <div key={m.material} className="flex items-center gap-2">
                  <span className="badge badge-neutral badge-sm w-5 justify-center">{i + 1}</span>
                  <span className="flex-1 text-sm font-medium truncate">{m.material}</span>
                  <span className="font-mono text-sm text-success">{fmtEur(m.gastoEUR)}</span>
                  <span className="font-mono text-xs text-base-content/50">{fmtNum(m.metros)} m</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Historial de importaciones */}
      {importaciones?.length > 0 && (
        <div className="bg-base-200 rounded-xl p-4">
          <h2 className="font-bold text-base mb-3">Historial de importaciones</h2>
          <div className="overflow-x-auto">
            <table className="table table-sm">
              <thead>
                <tr>
                  <th>Contenedor</th>
                  <th>Descripción</th>
                  <th>Fecha</th>
                  <th>Estado</th>
                  <th className="text-right">Coste EUR</th>
                  <th className="text-right">Metros</th>
                </tr>
              </thead>
              <tbody>
                {importaciones.map(imp => (
                  <tr key={imp.id} className="hover">
                    <td>
                      <Link href={`/compras/contenedores/${imp.id}`} className="font-mono text-primary hover:underline text-xs">
                        {imp.numContenedor || imp.id.slice(0, 8)}
                      </Link>
                    </td>
                    <td className="text-sm max-w-[160px] truncate">{imp.descripcion || '—'}</td>
                    <td className="text-sm">{fmtFecha(imp.creadaEn)}</td>
                    <td>
                      <span className={`badge badge-sm ${ESTADO_BADGE[imp.estado] || 'badge-ghost'}`}>
                        {imp.estado}
                      </span>
                    </td>
                    <td className="text-right font-mono text-sm text-success">{fmtEur(imp.costeProducto)}</td>
                    <td className="text-right font-mono text-sm">{fmtNum(imp.totalMetros)} m</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {totalImportaciones === 0 && (
        <div className="alert alert-info">
          <span>Este proveedor aún no tiene importaciones guardadas.</span>
        </div>
      )}
    </div>
  );
}
