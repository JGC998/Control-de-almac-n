'use client';

import { useState, useEffect, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import useSWR from 'swr';
import { ClipboardList, Plus, Trash2, Download, RefreshCw, ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { fetcher } from '@/lib/fetcher';

const emptyItem = { pale: 1, referencia: '', descripcion: '', cantidad: 1, pesoUnitario: '', pesoTotal: '' };
const emptyAddr = { nombre: '', direccion: '', cp: '', ciudad: '', nif: '' };

function PackingListPage() {
  const searchParams = useSearchParams();
  const pedidoIdParam = searchParams.get('pedidoId');

  const { data: config } = useSWR('/api/config', fetcher);
  const { data: pedidosData } = useSWR('/api/pedidos?tallerEstado=Listo&limit=50', fetcher);

  const [pedidoSeleccionado, setPedidoSeleccionado] = useState(pedidoIdParam || '');
  const [remitente, setRemitente] = useState(emptyAddr);
  const [destinatario, setDestinatario] = useState(emptyAddr);
  const [referencia, setReferencia] = useState('');
  const [fecha, setFecha] = useState(new Date().toISOString().split('T')[0]);
  const [observaciones, setObservaciones] = useState('');
  const [items, setItems] = useState([{ ...emptyItem }]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (pedidoIdParam) handleCargarPedido(pedidoIdParam);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pedidoIdParam]);

  useEffect(() => {
    if (!config) return;
    setRemitente({
      nombre: config.empresa_nombre || '',
      direccion: config.empresa_direccion || '',
      cp: String(config.empresa_cp || ''),
      ciudad: config.empresa_ciudad || '',
      nif: config.empresa_nif || '',
    });
  }, [config]);

  const handleCargarPedido = async (idOverride) => {
    const id = idOverride || pedidoSeleccionado;
    if (!id) return;
    try {
      const res = await fetch(`/api/pedidos/${id}`);
      const pedido = await res.json();
      if (!pedido) return;

      setReferencia(pedido.numero || '');

      if (pedido.cliente) {
        setDestinatario({
          nombre: pedido.cliente.nombre || '',
          direccion: pedido.cliente.direccion || '',
          cp: pedido.cliente.cp || '',
          ciudad: pedido.cliente.poblacion || '',
          nif: pedido.cliente.nif || '',
        });
      }

      if (pedido.items?.length) {
        setItems(pedido.items.map((it, idx) => ({
          pale: 1,
          referencia: it.descripcion?.substring(0, 20) || '',
          descripcion: it.descripcion || '',
          cantidad: it.quantity || 1,
          pesoUnitario: it.pesoUnitario != null ? it.pesoUnitario : '',
          pesoTotal: it.pesoUnitario != null ? ((it.pesoUnitario || 0) * (it.quantity || 1)).toFixed(3) : '',
        })));
      }
    } catch {
      setError('Error al cargar el pedido');
    }
  };

  const setItemField = (idx, f, v) => {
    setItems(prev => prev.map((it, i) => {
      if (i !== idx) return it;
      const updated = { ...it, [f]: v };
      if ((f === 'pesoUnitario' || f === 'cantidad') && updated.pesoUnitario !== '') {
        const pu = parseFloat(updated.pesoUnitario) || 0;
        const cant = parseFloat(updated.cantidad) || 0;
        updated.pesoTotal = pu > 0 && cant > 0 ? (pu * cant).toFixed(3) : updated.pesoTotal;
      }
      return updated;
    }));
  };

  const addItem = () => setItems(prev => [...prev, { ...emptyItem, pale: prev[prev.length - 1]?.pale || 1 }]);
  const removeItem = (idx) => setItems(prev => prev.filter((_, i) => i !== idx));

  const handleGenerarPDF = async () => {
    setLoading(true); setError(null);
    const payload = {
      remitente,
      destinatario,
      referencia,
      fecha,
      observaciones,
      items: items.map(it => ({
        pale: it.pale !== '' ? Number(it.pale) : null,
        referencia: it.referencia,
        descripcion: it.descripcion,
        cantidad: it.cantidad !== '' ? Number(it.cantidad) : null,
        pesoUnitario: it.pesoUnitario !== '' ? Number(it.pesoUnitario) : null,
        pesoTotal: it.pesoTotal !== '' ? Number(it.pesoTotal) : null,
      })),
    };
    try {
      const res = await fetch('/api/herramientas/packing-list', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d.message || 'Error al generar PDF'); }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `packing-list-${referencia || Date.now()}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) { setError(err.message || 'Error desconocido'); }
    finally { setLoading(false); }
  };

  const totalUds = items.reduce((s, it) => s + (Number(it.cantidad) || 0), 0);
  const totalKg  = items.reduce((s, it) => s + (Number(it.pesoTotal) || 0), 0);
  const inputCls = 'input input-bordered input-sm w-full';
  const labelCls = 'label-text text-xs font-medium';
  const pedidos = pedidosData?.data || pedidosData?.pedidos || [];

  const AddressSection = ({ title, data, setData }) => (
    <div className="card bg-base-100 border border-base-300 shadow-sm">
      <div className="card-body p-4">
        <h3 className="font-bold text-sm uppercase tracking-wide text-base-content/60 mb-3">{title}</h3>
        <div className="grid gap-2">
          <div className="form-control">
            <label className="label py-0.5"><span className={labelCls}>Nombre / Razón social *</span></label>
            <input type="text" className={inputCls} value={data.nombre}
              onChange={e => setData(p => ({ ...p, nombre: e.target.value }))} placeholder="Empresa S.L." />
          </div>
          <div className="form-control">
            <label className="label py-0.5"><span className={labelCls}>Dirección</span></label>
            <input type="text" className={inputCls} value={data.direccion}
              onChange={e => setData(p => ({ ...p, direccion: e.target.value }))} placeholder="C/ Ejemplo, 42" />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="form-control">
              <label className="label py-0.5"><span className={labelCls}>CP</span></label>
              <input type="text" className={inputCls} value={data.cp}
                onChange={e => setData(p => ({ ...p, cp: e.target.value }))} placeholder="14000" maxLength={10} />
            </div>
            <div className="form-control">
              <label className="label py-0.5"><span className={labelCls}>Ciudad</span></label>
              <input type="text" className={inputCls} value={data.ciudad}
                onChange={e => setData(p => ({ ...p, ciudad: e.target.value }))} placeholder="Córdoba" />
            </div>
          </div>
          <div className="form-control">
            <label className="label py-0.5"><span className={labelCls}>NIF / CIF</span></label>
            <input type="text" className={inputCls} value={data.nif}
              onChange={e => setData(p => ({ ...p, nif: e.target.value }))} placeholder="B12345678" maxLength={15} />
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="container mx-auto p-4 max-w-5xl">
      <div className="flex items-center gap-3 mb-6">
        <Link href="/ventas" className="btn btn-ghost btn-sm"><ArrowLeft className="w-4 h-4" /></Link>
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <ClipboardList className="w-6 h-6 text-secondary" /> Packing list
          </h1>
          <p className="text-sm text-base-content/60">Lista detallada del contenido del envío con pesos por ítem.</p>
        </div>
      </div>

      {error && (
        <div className="alert alert-error mb-4">
          <span>{error}</span>
          <button className="btn btn-xs btn-ghost" onClick={() => setError(null)}>✕</button>
        </div>
      )}

      {/* Cargar desde pedido */}
      <div className="card bg-base-200 border border-base-300 mb-5">
        <div className="card-body p-4">
          <h3 className="font-bold text-sm flex items-center gap-2 mb-2">
            <RefreshCw className="w-4 h-4 text-secondary" /> Cargar datos desde un pedido
          </h3>
          <div className="flex flex-wrap gap-2">
            <select className="select select-bordered select-sm flex-1 min-w-48"
              value={pedidoSeleccionado} onChange={e => setPedidoSeleccionado(e.target.value)}>
              <option value="">— Seleccionar pedido —</option>
              {pedidos.map(p => (
                <option key={p.id} value={p.id}>
                  {p.numero}{p.cliente?.nombre ? ` — ${p.cliente.nombre}` : ''}
                </option>
              ))}
            </select>
            <button className="btn btn-secondary btn-sm gap-2"
              onClick={() => handleCargarPedido()} disabled={!pedidoSeleccionado}>
              <RefreshCw className="w-3 h-3" /> Cargar
            </button>
          </div>
        </div>
      </div>

      {/* Referencia y fecha */}
      <div className="card bg-base-100 border border-base-300 shadow-sm mb-4">
        <div className="card-body p-4">
          <h3 className="font-bold text-sm uppercase tracking-wide text-base-content/60 mb-3">Datos del documento</h3>
          <div className="grid grid-cols-2 gap-3">
            <div className="form-control">
              <label className="label py-0.5"><span className={labelCls}>Referencia</span></label>
              <input type="text" className={inputCls} value={referencia}
                onChange={e => setReferencia(e.target.value)} placeholder="PED-001-2026" />
            </div>
            <div className="form-control">
              <label className="label py-0.5"><span className={labelCls}>Fecha</span></label>
              <input type="date" className={inputCls} value={fecha}
                onChange={e => setFecha(e.target.value)} />
            </div>
          </div>
        </div>
      </div>

      {/* Remitente y Destinatario */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
        <AddressSection title="Remitente" data={remitente} setData={setRemitente} />
        <AddressSection title="Destinatario" data={destinatario} setData={setDestinatario} />
      </div>

      {/* Tabla de ítems */}
      <div className="card bg-base-100 border border-base-300 shadow-sm mb-4">
        <div className="card-body p-4">
          <div className="flex items-center justify-between mb-3">
            <h3 className="font-bold text-sm uppercase tracking-wide text-base-content/60">Ítems del envío</h3>
            {totalUds > 0 && (
              <div className="flex gap-3 text-xs text-base-content/60 font-mono">
                <span>{totalUds} uds</span>
                {totalKg > 0 && <span>{totalKg.toLocaleString('es-ES', { maximumFractionDigits: 3 })} kg</span>}
              </div>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="table table-xs w-full">
              <thead>
                <tr className="text-xs text-base-content/50">
                  <th className="w-14 text-center">Palé</th>
                  <th className="w-32">Referencia</th>
                  <th>Descripción *</th>
                  <th className="w-20 text-center">Cantidad</th>
                  <th className="w-24 text-right">Peso/ud (kg)</th>
                  <th className="w-24 text-right">Peso total</th>
                  <th className="w-8"></th>
                </tr>
              </thead>
              <tbody>
                {items.map((it, idx) => (
                  <tr key={idx}>
                    <td>
                      <input type="number" className="input input-bordered input-xs w-full text-center"
                        value={it.pale} min="1" onChange={e => setItemField(idx, 'pale', e.target.value)} />
                    </td>
                    <td>
                      <input type="text" className="input input-bordered input-xs w-full"
                        value={it.referencia} placeholder="REF-001"
                        onChange={e => setItemField(idx, 'referencia', e.target.value)} />
                    </td>
                    <td>
                      <input type="text" className="input input-bordered input-xs w-full"
                        value={it.descripcion} placeholder="Bobina PVC 1200mm natural"
                        onChange={e => setItemField(idx, 'descripcion', e.target.value)} />
                    </td>
                    <td>
                      <input type="number" className="input input-bordered input-xs w-full text-center"
                        value={it.cantidad} min="1" step="1"
                        onChange={e => setItemField(idx, 'cantidad', e.target.value)} />
                    </td>
                    <td>
                      <input type="number" className="input input-bordered input-xs w-full text-right"
                        value={it.pesoUnitario} min="0" step="0.001" placeholder="0.000"
                        onChange={e => setItemField(idx, 'pesoUnitario', e.target.value)} />
                    </td>
                    <td>
                      <input type="number" className="input input-bordered input-xs w-full text-right"
                        value={it.pesoTotal} min="0" step="0.001" placeholder="0.000"
                        onChange={e => setItemField(idx, 'pesoTotal', e.target.value)} />
                    </td>
                    <td>
                      {items.length > 1 && (
                        <button className="btn btn-xs btn-ghost text-error" onClick={() => removeItem(idx)}>
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
              {items.length > 1 && (
                <tfoot>
                  <tr className="font-bold text-xs">
                    <td colSpan={3} className="text-right text-base-content/50">TOTALES</td>
                    <td className="text-center font-mono">{totalUds}</td>
                    <td></td>
                    <td className="text-right font-mono">{totalKg.toLocaleString('es-ES', { maximumFractionDigits: 3 })} kg</td>
                    <td></td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>

          <button className="btn btn-xs btn-ghost btn-outline mt-3 w-fit" onClick={addItem}>
            <Plus className="w-3 h-3" /> Añadir ítem
          </button>
        </div>
      </div>

      {/* Observaciones */}
      <div className="form-control mb-6">
        <label className="label py-0.5">
          <span className="label-text text-sm font-medium">Observaciones</span>
        </label>
        <textarea className="textarea textarea-bordered text-sm h-20"
          placeholder="Notas de manipulación, instrucciones especiales..."
          value={observaciones} onChange={e => setObservaciones(e.target.value)} />
      </div>

      {/* Botón generar */}
      <div className="flex justify-end gap-3 items-center">
        {!destinatario.nombre && <p className="text-xs text-base-content/40">El nombre del destinatario es obligatorio.</p>}
        {items.some(it => !it.descripcion) && <p className="text-xs text-base-content/40">Todos los ítems necesitan descripción.</p>}
        <button
          className="btn btn-secondary gap-2"
          onClick={handleGenerarPDF}
          disabled={loading || !destinatario.nombre || items.some(it => !it.descripcion)}
        >
          {loading ? <span className="loading loading-spinner loading-sm" /> : <Download className="w-4 h-4" />}
          {loading ? 'Generando...' : 'Generar packing list PDF'}
        </button>
      </div>
    </div>
  );
}

export default function PackingListPageWrapper() {
  return (
    <Suspense fallback={<div className="flex justify-center items-center min-h-screen"><span className="loading loading-spinner loading-lg" /></div>}>
      <PackingListPage />
    </Suspense>
  );
}
