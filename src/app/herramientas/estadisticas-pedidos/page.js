"use client";
import { useState } from 'react';
import useSWR from 'swr';
import Link from 'next/link';
import { Timer, ArrowLeft, TrendingUp, CheckCircle, Package, Calendar } from 'lucide-react';
import { fetcher } from '@/lib/fetcher';

function fmtFecha(d) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function fmtEur(n) {
  return new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(n || 0);
}

export default function EstadisticasPedidosPage() {
  const [desde, setDesde] = useState('');
  const [hasta, setHasta] = useState('');

  const params = new URLSearchParams();
  if (desde) params.set('desde', desde);
  if (hasta) params.set('hasta', hasta);
  const url = `/api/pedidos/estadisticas-tiempo?${params}`;

  const { data, isLoading } = useSWR(url, fetcher);

  return (
    <div className="p-4 max-w-5xl mx-auto">
      <div className="flex items-center gap-3 mb-6">
        <Link href="/herramientas" className="btn btn-ghost btn-sm">
          <ArrowLeft className="w-4 h-4" />
        </Link>
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Timer className="w-6 h-6 text-warning" /> Estadísticas de pedidos
          </h1>
          <p className="text-sm text-base-content/60">Tiempo medio desde la creación hasta la entrega.</p>
        </div>
      </div>

      {/* Filtros */}
      <div className="flex flex-wrap gap-3 mb-6">
        <label className="flex items-center gap-2 text-sm">
          Desde
          <input type="date" value={desde} onChange={e => setDesde(e.target.value)}
            className="input input-bordered input-sm" />
        </label>
        <label className="flex items-center gap-2 text-sm">
          Hasta
          <input type="date" value={hasta} onChange={e => setHasta(e.target.value)}
            className="input input-bordered input-sm" />
        </label>
        {(desde || hasta) && (
          <button className="btn btn-ghost btn-sm" onClick={() => { setDesde(''); setHasta(''); }}>
            Limpiar filtros
          </button>
        )}
      </div>

      {isLoading && <div className="flex justify-center py-16"><span className="loading loading-spinner loading-lg" /></div>}

      {data && (
        <>
          {/* KPIs */}
          <div className="grid grid-cols-2 md:grid-cols-3 gap-4 mb-6">
            <div className="stat bg-base-200 rounded-xl">
              <div className="stat-figure text-warning"><Timer className="w-8 h-8" /></div>
              <div className="stat-title">Tiempo medio</div>
              <div className="stat-value text-warning">{data.mediaDias ?? '—'}</div>
              <div className="stat-desc">días por pedido</div>
            </div>
            <div className="stat bg-base-200 rounded-xl">
              <div className="stat-figure text-success"><CheckCircle className="w-8 h-8" /></div>
              <div className="stat-title">Completados este año</div>
              <div className="stat-value text-success">{data.completadosEsteAnyo ?? 0}</div>
              <div className="stat-desc">pedidos entregados</div>
            </div>
            <div className="stat bg-base-200 rounded-xl">
              <div className="stat-figure text-primary"><Package className="w-8 h-8" /></div>
              <div className="stat-title">Total analizados</div>
              <div className="stat-value text-primary">{data.totalPedidos ?? 0}</div>
              <div className="stat-desc">con fecha de entrega</div>
            </div>
          </div>

          {data.totalPedidos === 0 && (
            <div className="alert alert-info">
              <TrendingUp className="w-5 h-5" />
              <span>No hay pedidos completados en el período seleccionado. Los pedidos aparecen aquí cuando el estado del taller se marca como <strong>Entregado</strong>.</span>
            </div>
          )}

          {data.porMaterial?.length > 0 && (
            <div className="bg-base-200 rounded-xl p-4 mb-6">
              <h2 className="font-bold text-base mb-3 flex items-center gap-2">
                <Calendar className="w-4 h-4" /> Tiempo medio por material
              </h2>
              <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
                {data.porMaterial.map(m => (
                  <div key={m.material} className="bg-base-100 rounded-lg p-3">
                    <p className="font-medium text-sm truncate">{m.material}</p>
                    <p className="text-2xl font-bold text-warning font-mono">{m.mediaDias}<span className="text-sm font-normal text-base-content/50"> días</span></p>
                    <p className="text-xs text-base-content/50">{m.count} pedido{m.count !== 1 ? 's' : ''}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {data.detalle?.length > 0 && (
            <div className="bg-base-200 rounded-xl p-4">
              <h2 className="font-bold text-base mb-3">Detalle de pedidos</h2>
              <div className="overflow-x-auto">
                <table className="table table-sm">
                  <thead>
                    <tr>
                      <th>Pedido</th>
                      <th>Creado</th>
                      <th>Entregado</th>
                      <th className="text-right">Días</th>
                      <th>Materiales</th>
                      <th className="text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.detalle.map(p => (
                      <tr key={p.id} className="hover">
                        <td>
                          <Link href={`/pedidos/${p.id}`} className="font-mono text-primary hover:underline">
                            {p.numero}
                          </Link>
                        </td>
                        <td className="text-sm">{fmtFecha(p.fechaCreacion)}</td>
                        <td className="text-sm">{fmtFecha(p.fechaCompletado)}</td>
                        <td className="text-right font-mono font-bold">
                          <span className={p.dias <= 7 ? 'text-success' : p.dias <= 14 ? 'text-warning' : 'text-error'}>
                            {p.dias}
                          </span>
                        </td>
                        <td className="text-xs text-base-content/60">{p.materiales.join(', ') || '—'}</td>
                        <td className="text-right font-mono text-sm">{fmtEur(p.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
