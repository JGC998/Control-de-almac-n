'use client';

import { useState, useRef, Suspense } from 'react';
import { ClipboardList, Plus, Trash2, Download, ArrowLeft, X } from 'lucide-react';
import Link from 'next/link';

function PackingListPage() {
  const [pedidos, setPedidos] = useState([]);
  const [pales, setPales] = useState({});   // { "1": [{pedido, ref, cant}], ... }
  const [inPedido, setInPedido] = useState('');
  const [inPale, setInPale] = useState('1');
  const [inPedidoSel, setInPedidoSel] = useState('');
  const [inRef, setInRef] = useState('');
  const [inCant, setInCant] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const refInput = useRef(null);

  const addPedido = () => {
    const val = inPedido.trim().toUpperCase();
    if (!val || pedidos.includes(val)) { setInPedido(''); return; }
    setPedidos(prev => [...prev, val]);
    setInPedido('');
    if (!inPedidoSel) setInPedidoSel(val);
  };

  const removePedido = (p) => {
    setPedidos(prev => prev.filter(x => x !== p));
    if (inPedidoSel === p) setInPedidoSel('');
  };

  const addItem = () => {
    if (!inPale || !inPedidoSel || !inRef.trim() || !inCant) {
      setError('Completa todos los campos del ítem'); return;
    }
    setError(null);
    setPales(prev => ({
      ...prev,
      [inPale]: [...(prev[inPale] || []), { pedido: inPedidoSel, ref: inRef.trim(), cant: inCant }],
    }));
    setInRef(''); setInCant('');
    refInput.current?.focus();
  };

  const deleteItem = (pNum, idx) => {
    setPales(prev => {
      const updated = { ...prev, [pNum]: prev[pNum].filter((_, i) => i !== idx) };
      if (updated[pNum].length === 0) delete updated[pNum];
      return { ...updated };
    });
  };

  const totalItems = Object.values(pales).reduce((s, arr) => s + arr.length, 0);
  const hasDatos = Object.keys(pales).length > 0;

  const handleGenerarPDF = async () => {
    if (!hasDatos) return;
    setLoading(true); setError(null);
    try {
      const res = await fetch('/api/herramientas/packing-list', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pales }),
      });
      if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d.message || 'Error al generar PDF'); }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Packing_List_${Object.keys(pales).length}_pales.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) { setError(err.message || 'Error desconocido'); }
    finally { setLoading(false); }
  };

  return (
    <div className="min-h-screen bg-base-200 p-4 flex justify-center">
      <div className="w-full max-w-4xl">
        {/* Cabecera */}
        <div className="flex items-center gap-3 mb-6">
          <Link href="/ventas" className="btn btn-ghost btn-sm"><ArrowLeft className="w-4 h-4" /></Link>
          <div>
            <h1 className="text-2xl font-bold flex items-center gap-2">
              <ClipboardList className="w-6 h-6 text-secondary" /> Panel de Expedición
            </h1>
            <p className="text-sm text-base-content/60">Packing list por palés — PDF horizontal A4</p>
          </div>
        </div>

        {error && (
          <div className="alert alert-error mb-4">
            <span>{error}</span>
            <button className="btn btn-xs btn-ghost" onClick={() => setError(null)}>✕</button>
          </div>
        )}

        {/* Sección 1: Registrar pedidos */}
        <div className="card bg-base-100 shadow-sm border border-base-300 mb-4">
          <div className="card-body p-5">
            <h2 className="font-bold text-base mb-3">1. Registrar pedidos</h2>
            <div className="flex gap-2">
              <input
                type="text"
                className="input input-bordered flex-1"
                placeholder="Ref. pedido (Enter para añadir)"
                value={inPedido}
                onChange={e => setInPedido(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && addPedido()}
              />
              <button className="btn btn-primary" onClick={addPedido}>
                <Plus className="w-4 h-4" /> Registrar
              </button>
            </div>
            {pedidos.length > 0 && (
              <div className="flex flex-wrap gap-2 mt-3">
                {pedidos.map(p => (
                  <span key={p} className="badge badge-info gap-1 text-sm py-3 px-3 font-bold">
                    {p}
                    <button onClick={() => removePedido(p)} className="ml-1 hover:opacity-70">
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Sección 2: Cargar productos */}
        <div className="card bg-base-100 shadow-sm border border-base-300 mb-4">
          <div className="card-body p-5">
            <h2 className="font-bold text-base mb-3">2. Cargar productos</h2>
            <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
              <div className="form-control">
                <label className="label py-0.5"><span className="label-text text-xs">Nº Palé</span></label>
                <input type="number" className="input input-bordered input-sm" placeholder="1" min="1" step="1"
                  value={inPale} onChange={e => setInPale(String(parseInt(e.target.value, 10) || 1))} />
              </div>
              <div className="form-control col-span-2 md:col-span-1">
                <label className="label py-0.5"><span className="label-text text-xs">Pedido</span></label>
                <select className="select select-bordered select-sm w-full"
                  value={inPedidoSel} onChange={e => setInPedidoSel(e.target.value)}>
                  <option value="">— Pedido —</option>
                  {pedidos.map(p => <option key={p} value={p}>{p}</option>)}
                </select>
              </div>
              <div className="form-control col-span-2">
                <label className="label py-0.5"><span className="label-text text-xs">Ref. Producto</span></label>
                <input type="text" className="input input-bordered input-sm" placeholder="Ref. producto"
                  value={inRef} onChange={e => setInRef(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && addItem()}
                  ref={refInput} />
              </div>
              <div className="form-control">
                <label className="label py-0.5"><span className="label-text text-xs">Cant.</span></label>
                <input type="number" className="input input-bordered input-sm" placeholder="Cant."
                  value={inCant} onChange={e => setInCant(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && addItem()} min="1" />
              </div>
            </div>
            <button className="btn btn-primary btn-sm mt-3 w-fit" onClick={addItem}
              disabled={!inPale || !inPedidoSel || !inRef.trim() || !inCant}>
              <Plus className="w-4 h-4" /> Añadir
            </button>
          </div>
        </div>

        {/* Resumen de palés */}
        {hasDatos && (
          <div className="space-y-3 mb-4">
            <h2 className="font-bold text-base text-base-content/70">
              Contenido de palés — {totalItems} ítem{totalItems !== 1 ? 's' : ''} en {Object.keys(pales).length} palé{Object.keys(pales).length !== 1 ? 's' : ''}
            </h2>
            {Object.keys(pales).sort((a, b) => Number(a) - Number(b)).map(pNum => (
              <div key={pNum} className="card bg-base-100 shadow-sm border border-base-300 overflow-hidden">
                <div className="bg-base-200 px-4 py-2 font-bold text-sm border-b border-base-300">
                  PALÉ Nº {pNum} — {pales[pNum].length} ítem{pales[pNum].length !== 1 ? 's' : ''}
                </div>
                <div className="overflow-x-auto">
                  <table className="table table-sm w-full">
                    <thead>
                      <tr className="text-xs text-base-content/50">
                        <th>Pedido</th>
                        <th>Ref. Producto</th>
                        <th className="text-center">Cant.</th>
                        <th className="w-8"></th>
                      </tr>
                    </thead>
                    <tbody>
                      {pales[pNum].map((item, idx) => (
                        <tr key={idx} className="hover">
                          <td className="font-mono text-info font-bold">{item.pedido}</td>
                          <td>{item.ref}</td>
                          <td className="text-center font-mono font-bold">{item.cant}</td>
                          <td>
                            <button className="btn btn-xs btn-ghost text-error" onClick={() => deleteItem(pNum, idx)}>
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Botón generar PDF */}
        <button
          className="btn btn-success w-full text-lg h-14 mt-2"
          onClick={handleGenerarPDF}
          disabled={!hasDatos || loading}
        >
          {loading
            ? <span className="loading loading-spinner loading-sm" />
            : <Download className="w-5 h-5" />}
          {loading ? 'Generando PDF...' : `🖨️ GENERAR PDF (HORIZONTAL A4)`}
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
