"use client";
import React, { useState, useEffect, useMemo } from 'react';
import useSWR, { mutate } from 'swr';
import { useRouter } from 'next/navigation';
import { Plus, Trash2, Save, X, Search, AlertCircle } from 'lucide-react';
import "react-day-picker/style.css";
import { DayPicker } from "react-day-picker";
import { format } from "date-fns";
import { es } from "date-fns/locale";
import { BaseQuickCreateModal } from "@/componentes/modales/ModalCreacionRapida";
import ModalBusqueda from "@/componentes/compuestos/ModalBusqueda";

// --- COMPONENTE PRINCIPAL ---

const defaultFormState = {
  proveedorId: '',
  numeroFactura: '', // AÑADIDO
  material: '',
  notas: '',
  tasaCambio: 1,
  gastosTotales: 0,
  bobinas: [],
  numeroContenedor: '',
  naviera: '',
  fechaLlegadaEstimada: null,
};

export default function PedidoProveedorForm({ tipo, initialData = null }) {
  const router = useRouter();

  const [modalState, setModalState] = useState(null);
  const [refSearchModalOpen, setRefSearchModalOpen] = useState(false);
  const [provSearchModalOpen, setProvSearchModalOpen] = useState(false); // NUEVO ESTADO
  const [activeRowIndex, setActiveRowIndex] = useState(null);

  const [proveedorBusqueda, setProveedorBusqueda] = useState(initialData?.proveedor?.nombre || '');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState(null);

  const parseInitialData = React.useCallback((data) => {
    if (!data) return { ...defaultFormState, tipo: tipo };
    return {
      proveedorId: data.proveedorId,
      numeroFactura: data.numeroFactura || '', // AÑADIDO
      material: data.material,
      notas: data.notas || '',
      tasaCambio: data.tasaCambio || 1,
      gastosTotales: data.gastosTotales || 0,
      numeroContenedor: data.numeroContenedor || '',
      naviera: data.naviera || '',
      fechaLlegadaEstimada: data.fechaLlegadaEstimada ? new Date(data.fechaLlegadaEstimada) : null,
      bobinas: (data.bobinas ?? []).map(b => ({
        ...b,
        referenciaId: b.referenciaId || '',
        referenciaNombre: b.referencia?.referencia || b.referencia?.nombre || '',
        cantidad: b.cantidad || 1,
        color: b.color || '',
      })) || [],
    };
  }, [tipo]);

  const [formData, setFormData] = useState(parseInitialData(initialData));

  useEffect(() => {
    setFormData(parseInitialData(initialData));
    if (initialData?.proveedor?.nombre) setProveedorBusqueda(initialData.proveedor.nombre);
  }, [initialData, parseInitialData]);

  const { data: proveedores } = useSWR('/api/proveedores');
  const { data: materiales, error: matError } = useSWR('/api/materiales');
  const { data: referencias } = useSWR('/api/configuracion/referencias');
  const { data: tarifas } = useSWR('/api/precios');

  const pvcColors = ['Blanco', 'Verde', 'Azul', 'Rojo'];

  const availableEspesores = useMemo(() => {
    if (!tarifas || !formData.material) return [];
    const espesores = tarifas
      .filter(t => t.material.toLowerCase() === formData.material.toLowerCase())
      .map(t => String(t.espesor));
    return [...new Set(espesores)].sort((a, b) => parseFloat(a) - parseFloat(b));
  }, [tarifas, formData.material]);

  // LOGICA PROVEEDOR
  const handleSelectProveedor = (prov) => {
    setFormData(prev => ({ ...prev, proveedorId: prov.id }));
    setProveedorBusqueda(prov.nombre);
    setProvSearchModalOpen(false);
  };

  const handleCreateNewProveedor = (searchTerm) => {
    setProvSearchModalOpen(false);
    setModalState({ type: 'PROVEEDOR', initialName: searchTerm });
  };

  const handleClearProveedor = () => {
    setFormData(prev => ({ ...prev, proveedorId: '' }));
    setProveedorBusqueda('');
  };

  const handleProveedorCreado = (nuevoProveedor) => {
    setFormData(prev => ({ ...prev, proveedorId: nuevoProveedor.id }));
    setProveedorBusqueda(nuevoProveedor.nombre);
    setModalState(null);
  };

  const handleFormChange = (e) => {
    const { name, value } = e.target;
    if (name === 'material') {
      const newBobinas = formData.bobinas.map(b => ({ ...b, espesor: '', color: '' }));
      setFormData(prev => ({ ...prev, [name]: value, bobinas: newBobinas }));
    } else {
      setFormData(prev => ({ ...prev, [name]: value }));
    }
  };

  const handleBobinaChange = (index, field, value) => {
    const newBobinas = formData.bobinas.map((b, i) =>
      i === index ? { ...b, [field]: value } : b
    );
    setFormData(prev => ({ ...prev, bobinas: newBobinas }));
  };

  // LOGICA REFERENCIAS
  const openRefSearchModal = (index) => {
    setActiveRowIndex(index);
    setRefSearchModalOpen(true);
  };

  const handleSelectReferencia = (ref) => {
    if (activeRowIndex === null) return;
    const newBobinas = [...formData.bobinas];
    newBobinas[activeRowIndex].referenciaId = ref.id;
    newBobinas[activeRowIndex].referenciaNombre = ref.referencia;
    if (ref.ancho) newBobinas[activeRowIndex].ancho = ref.ancho;

    setFormData(prev => ({ ...prev, bobinas: newBobinas }));
    setRefSearchModalOpen(false);
  };

  const handleCreateNewReferencia = (searchTerm) => {
    const newBobinas = [...formData.bobinas];
    newBobinas[activeRowIndex].referenciaNombre = searchTerm;
    setFormData(prev => ({ ...prev, bobinas: newBobinas }));

    setRefSearchModalOpen(false);
    setModalState({ type: 'REFERENCIA_NEW', index: activeRowIndex });
  };

  const handleReferenciaCreada = (index, newRef) => {
    const newBobinas = [...formData.bobinas];
    newBobinas[index].referenciaId = newRef.id;
    newBobinas[index].referenciaNombre = newRef.referencia || newRef.nombre;
    newBobinas[index].ancho = newRef.ancho || newBobinas[index].ancho;
    setFormData(prev => ({ ...prev, bobinas: newBobinas }));
    setModalState(null);
  };

  // Busca la función addBobina y cámbiala por esta:
  const addBobina = () => {
    setFormData(prev => ({
      ...prev,
      bobinas: [...prev.bobinas, {
        referenciaId: '',
        referenciaNombre: '',
        cantidad: 1,
        ancho: 0,
        largo: 0,
        espesor: '',
        color: '',
        precioMetro: 0
      }]
    }));
  };

  const removeBobina = (index) => {
    setFormData(prev => ({ ...prev, bobinas: prev.bobinas.filter((_, i) => i !== index) }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setIsLoading(true);
    setError(null);

    if (!formData.proveedorId) {
      setError('Debe seleccionar o crear un proveedor.');
      setIsLoading(false);
      return;
    }

    const bobinasInvalidas = formData.bobinas.filter(b => !b.referenciaId);
    if (bobinasInvalidas.length > 0) {
      setError(`Hay ${bobinasInvalidas.length} línea(s) sin referencia asignada.`);
      setIsLoading(false);
      return;
    }

    const dataToSend = {
      ...formData,
      proveedorId: formData.proveedorId,
      tipo: tipo,
      gastosTotales: parseFloat(formData.gastosTotales) || 0,
      tasaCambio: parseFloat(formData.tasaCambio) || 1,
      fechaLlegadaEstimada: formData.fechaLlegadaEstimada ? formData.fechaLlegadaEstimada.toISOString() : null,
      bobinas: formData.bobinas.map(b => ({
        ...b,
        referenciaId: b.referenciaId || null,
        cantidad: parseInt(b.cantidad) || 1,
        ancho: parseFloat(b.ancho) || null,
        largo: parseFloat(b.largo) || null,
        espesor: b.espesor ? parseFloat(b.espesor) : null,
        color: b.color || null,
        precioMetro: parseFloat(b.precioMetro) || 0,
      })),
    };

    const url = !!initialData
      ? `/api/pedidos-proveedores-data/${initialData.id}`
      : '/api/pedidos-proveedores-data';
    const method = !!initialData ? 'PUT' : 'POST';

    try {
      const res = await fetch(url, {
        method: method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(dataToSend),
      });
      if (!res.ok) {
        const errData = await res.json();
        throw new Error(errData.message || 'Error al guardar el pedido');
      }
      mutate('/api/pedidos-proveedores-data');
      router.push('/proveedores');
    } catch (err) {
      setError(err.message);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <>
      <form onSubmit={handleSubmit} className="space-y-6">
        <div className="card bg-base-100 shadow-xl">
          <div className="card-body">
            <h2 className="card-title">Datos del Pedido</h2>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* SELECCION DE PROVEEDOR MEJORADA */}
              <label className="form-control w-full">
                <div className="label"><span className="label-text">Proveedor</span></div>
                <div className="input-group cursor-pointer" onClick={() => setProvSearchModalOpen(true)}>
                  <input
                    type="text"
                    readOnly
                    value={proveedorBusqueda}
                    placeholder="Seleccionar proveedor..."
                    className={`input input-bordered w-full cursor-pointer ${formData.proveedorId ? 'input-success' : ''}`}
                  />
                  {formData.proveedorId && (
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); handleClearProveedor(); }}
                      className="btn btn-square btn-ghost text-error"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                  <button type="button" className="btn btn-square btn-primary">
                    <Search className="w-4 h-4" />
                  </button>
                </div>
                {!formData.proveedorId && <span className="text-xs text-gray-500 mt-1 ml-1">Haga clic para buscar o crear</span>}
              </label>

              <label className="form-control w-full">
                <div className="label"><span className="label-text">Material</span></div>
                <select
                  name="material"
                  value={formData.material}
                  onChange={handleFormChange}
                  className="select select-bordered w-full"
                  required
                >
                  <option value="">Selecciona un material</option>
                  {matError && <option disabled>Error al cargar</option>}
                  {materiales?.map(m => <option key={m.id} value={m.nombre}>{m.nombre}</option>)}
                </select>
              </label>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-4">
              <label className="form-control w-full">
                <div className="label"><span className="label-text font-bold">Fecha de Entrega Prevista</span></div>
                <div className="dropdown">
                  <input
                    type="text"
                    readOnly
                    value={formData.fechaLlegadaEstimada ? format(formData.fechaLlegadaEstimada, 'P', { locale: es }) : ''}
                    placeholder="Selecciona fecha"
                    className="input input-bordered w-full cursor-pointer"
                    tabIndex={0}
                  />
                  <div className="dropdown-content bg-base-100 p-2 shadow rounded-lg z-10">
                    <DayPicker
                      mode="single"
                      selected={formData.fechaLlegadaEstimada}
                      onSelect={(date) => setFormData(prev => ({ ...prev, fechaLlegadaEstimada: date }))}
                      locale={es}
                    />
                  </div>
                </div>
              </label>

              <label className="form-control w-full">
                <div className="label"><span className="label-text">Gastos Totales ({tipo === 'IMPORTACION' ? '$' : '€'})</span></div>
                <input
                  type="number" step="0.01" name="gastosTotales"
                  value={formData.gastosTotales} onChange={handleFormChange}
                  className="input input-bordered w-full"
                />
              </label>

              {/* CAMPO NUMERO DE FACTURA AÑADIDO */}
              <label className="form-control w-full">
                <div className="label"><span className="label-text">Nº Factura Proveedor</span></div>
                <input
                  type="text"
                  name="numeroFactura"
                  value={formData.numeroFactura}
                  onChange={handleFormChange}
                  className="input input-bordered w-full"
                  placeholder="Ej: INV-2025-001"
                />
              </label>

              {tipo === 'IMPORTACION' && (
                <label className="form-control w-full">
                  <div className="label"><span className="label-text">Tasa Cambio ($/€)</span></div>
                  <input type="number" step="0.0001" name="tasaCambio" value={formData.tasaCambio} onChange={handleFormChange} className="input input-bordered w-full" />
                </label>
              )}
            </div>

            <label className="form-control w-full mt-4">
              <div className="label"><span className="label-text">Notas del Pedido</span></div>
              <textarea name="notas" value={formData.notas} onChange={handleFormChange} className="textarea textarea-bordered h-20" placeholder="Comentarios..."></textarea>
            </label>
          </div>
        </div>

        <div className="card bg-base-100 shadow-xl">
          <div className="card-body">
            <div className="flex justify-between items-center mb-4">
              <h2 className="card-title">Bobinas del Pedido</h2>
              <button type="button" onClick={addBobina} className="btn btn-primary btn-sm">
                <Plus className="w-4 h-4" /> Añadir Bobina
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="table w-full">
                <thead>
                  <tr>
                    <th className="w-1/3">Referencia</th>
                    {formData.material === 'PVC' && <th>Color</th>}
                    <th className="w-16">Cantidad</th>
                    <th>Ancho (mm)</th>
                    <th>Largo (m)</th>
                    <th>Espesor (mm)</th>
                    <th>Precio/m</th>
                    <th>Subtotal</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {formData.bobinas.length === 0 && (
                    <tr><td colSpan={8} className="text-center text-gray-500 py-4">Añade al menos una bobina para comenzar.</td></tr>
                  )}
                  {formData.bobinas.map((bobina, index) => {
                    const cantidad = parseInt(bobina.cantidad) || 1;
                    const subtotal = (parseFloat(bobina.largo) || 0) * (parseFloat(bobina.precioMetro) || 0) * cantidad;
                    return (
                      <tr key={index} className="hover">
                        <td>
                          <div className="form-control w-full">
                            <div className="input-group cursor-pointer" onClick={() => openRefSearchModal(index)}>
                              <input
                                type="text"
                                readOnly
                                value={bobina.referenciaNombre || ''}
                                placeholder="Seleccionar referencia..."
                                className={`input input-bordered input-sm w-full cursor-pointer ${!bobina.referenciaId ? 'input-warning' : 'input-success'}`}
                              />
                              <button type="button" className="btn btn-square btn-sm">
                                <Search className="w-4 h-4" />
                              </button>
                            </div>
                            {!bobina.referenciaId && <span className="text-xs text-warning mt-1 flex items-center gap-1"><AlertCircle className="w-3 h-3" /> Selecciona ref.</span>}
                          </div>
                        </td>
                        {formData.material === 'PVC' && (
                          <td>
                            <select value={bobina.color || ''} onChange={(e) => handleBobinaChange(index, 'color', e.target.value)} className="select select-bordered select-sm w-24" required>
                              <option value="">Color</option>
                              {pvcColors.map(c => <option key={c} value={c}>{c}</option>)}
                            </select>
                          </td>
                        )}
                        {/* Columna de Cantidad */}
                        <td className="border p-2">
                          <input
                            type="number"
                            min="1"
                            className="w-16 p-1 border rounded text-center font-bold text-blue-600"
                            value={bobina.cantidad}
                            onChange={(e) => handleBobinaChange(index, 'cantidad', e.target.value)}
                          />
                        </td>

                        <td><input type="number" step="0.1" placeholder="0" value={bobina.ancho || ''} onChange={(e) => handleBobinaChange(index, 'ancho', e.target.value)} className="input input-bordered input-sm w-20" /></td>
                        <td><input type="number" step="0.1" placeholder="0" value={bobina.largo || ''} onChange={(e) => handleBobinaChange(index, 'largo', e.target.value)} className="input input-bordered input-sm w-20" /></td>
                        <td>
                          <select value={bobina.espesor || ''} onChange={(e) => handleBobinaChange(index, 'espesor', e.target.value)} className="select select-bordered select-sm w-20" disabled={!formData.material} required>
                            <option value="">Espesor</option>
                            {availableEspesores.map(e => <option key={e} value={e}>{e}</option>)}
                          </select>
                        </td>
                        <td><input type="number" step="0.01" placeholder="0.00" value={bobina.precioMetro} onChange={(e) => handleBobinaChange(index, 'precioMetro', e.target.value)} className="input input-bordered input-sm w-24" /></td>

                        <td className="font-bold text-right text-primary">
                          {subtotal.toLocaleString('es-ES', { style: 'currency', currency: tipo === 'IMPORTACION' ? 'USD' : 'EUR' })}
                        </td>

                        <td>
                          <button type="button" onClick={() => removeBobina(index)} className="btn btn-ghost btn-sm btn-circle text-error">
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    )
                  }
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {error && <div className="alert alert-error shadow-lg"><AlertCircle className="w-6 h-6" /><span>{error}</span></div>}

        <div className="flex justify-end gap-4 mt-6">
          <button type="button" onClick={() => router.push('/proveedores')} className="btn btn-ghost" disabled={isLoading}>Cancelar</button>
          <button type="submit" className="btn btn-primary" disabled={isLoading || !formData.proveedorId}>
            <Save className="w-4 h-4" /> {isLoading ? "Guardando..." : "Guardar Pedido"}
          </button>
        </div>
      </form>

      {/* MODALS */}
      {(() => {
        const activeBobina = activeRowIndex !== null ? formData.bobinas[activeRowIndex] : null;
        const espesorActivo = activeBobina?.espesor ? parseFloat(activeBobina.espesor) : null;
        const refsParaModal = (referencias || []).filter(r =>
          espesorActivo === null || r.espesoreGoma === null || r.espesoreGoma === undefined || r.espesoreGoma === espesorActivo
        );
        const hayFiltroEspesor = espesorActivo !== null && (referencias || []).some(r => r.espesoreGoma != null);
        return (
          <ModalBusqueda
            abierto={refSearchModalOpen}
            alCerrar={() => setRefSearchModalOpen(false)}
            alSeleccionar={handleSelectReferencia}
            alCrearNuevo={handleCreateNewReferencia}
            items={refsParaModal}
            camposBusqueda={['referencia', 'ancho']}
            titulo={`Buscar Referencia${formData.material ? ` — ${formData.material}` : ''}${hayFiltroEspesor ? ` · ${espesorActivo} mm` : ''}`}
            placeholder="Referencia, ancho..."
            textoCrear="Crear Nueva Referencia"
            busquedaInicial={activeBobina?.referenciaNombre || ''}
            renderItem={(ref) => (
              <div className="flex-1">
                <div className="font-bold">{ref.referencia}</div>
                <div className="flex gap-3 text-sm opacity-70">
                  {ref.espesoreGoma && <span className="font-semibold text-primary">{ref.espesoreGoma} mm esp.</span>}
                  {ref.ancho && <span>{ref.ancho} mm ancho</span>}
                  {ref.lonas && <span>{ref.lonas} lonas</span>}
                  {ref.pesoPorMetroLineal && <span>{ref.pesoPorMetroLineal} kg/m</span>}
                </div>
              </div>
            )}
          />
        );
      })()}

      <ModalBusqueda
        abierto={provSearchModalOpen}
        alCerrar={() => setProvSearchModalOpen(false)}
        alSeleccionar={handleSelectProveedor}
        alCrearNuevo={handleCreateNewProveedor}
        items={proveedores || []}
        camposBusqueda={['nombre', 'email']}
        titulo="Buscar Proveedor"
        placeholder="Nombre o email..."
        textoCrear="Crear Nuevo Proveedor"
        busquedaInicial={proveedorBusqueda}
        renderItem={(prov) => (
          <div className="flex-1">
            <div className="font-bold">{prov.nombre}</div>
            <div className="flex gap-3 text-sm opacity-70">
              {prov.email && <span>{prov.email}</span>}
              {prov.telefono && <span>{prov.telefono}</span>}
            </div>
          </div>
        )}
      />

      {modalState?.type === 'PROVEEDOR' && (
        <BaseQuickCreateModal
          isOpen={true} onClose={() => setModalState(null)} onCreated={handleProveedorCreado}
          title="Proveedor" endpoint="/api/proveedores" cacheKey="/api/proveedores"
          fields={[
            { name: 'nombre', placeholder: 'Nombre', defaultValue: modalState.initialName }, // Pre-rellenar nombre
            { name: 'email', placeholder: 'Email', required: false }
          ]}
        />
      )}
      {modalState?.type === 'REFERENCIA_NEW' && (
        <BaseQuickCreateModal
          isOpen={true} onClose={() => setModalState(null)}
          onCreated={(newRef) => handleReferenciaCreada(modalState.index, newRef)}
          title="Referencia Bobina" endpoint="/api/configuracion/referencias" cacheKey="/api/configuracion/referencias"
          fields={[
            { name: 'nombre', placeholder: 'Referencia', defaultValue: formData.bobinas[modalState.index]?.referenciaNombre },
            { name: 'ancho', placeholder: 'Ancho (mm)', type: 'number', defaultValue: formData.bobinas[modalState.index]?.ancho },
            { name: 'lonas', placeholder: 'Lonas', type: 'number' },
            { name: 'pesoPorMetroLineal', placeholder: 'Peso/m (kg)', type: 'number', step: '0.01' }
          ]}
        />
      )}
    </>
  );
}