"use client";
import { useState, useRef, useEffect, useCallback } from 'react';
import useSWR from 'swr';
import { Send, Sparkles, Bot, User, Loader2, X, ChevronRight, AlertCircle } from 'lucide-react';

// ─── Accesos rápidos ───────────────────────────────────────────────────────────
const CHIPS = [
  { label: 'Sin fabricante',  mensaje: '¿Qué productos no tienen fabricante asignado?' },
  { label: 'Sin familia',     mensaje: '¿Qué productos no tienen familia asignada?' },
  { label: 'Sin precio',      mensaje: '¿Qué productos tienen precio a 0?' },
  { label: 'Stock crítico',   mensaje: '¿Qué materiales están por debajo del stock mínimo?' },
  { label: 'Pedidos activos', mensaje: '¿Cuáles son los pedidos pendientes o en proceso?' },
  { label: 'Clientes sin actividad', mensaje: '¿Qué clientes no han pedido en los últimos 3 meses?' },
  { label: 'Estadísticas',    mensaje: 'Dame un resumen general del estado del almacén' },
];

// ─── Componente tabla de datos ─────────────────────────────────────────────────
function TablaDatos({ datos, propuesta, fabricantes, familias }) {
  const [modoEdicion, setModoEdicion] = useState(false);
  const [asignaciones, setAsignaciones] = useState({});
  const [nombres, setNombres] = useState(() => {
    const init = {};
    datos?.filas?.forEach(f => { if (f.nombrePropuesto) init[f.id] = f.nombrePropuesto; });
    return init;
  });
  const [subfamiliaEdits, setSubfamiliaEdits] = useState({});
  const [guardando, setGuardando] = useState(false);
  const [guardadoOk, setGuardadoOk] = useState(false);

  if (!datos?.filas?.length) return null;

  const puedeAsignarFabricante = propuesta?.tipo === 'asignar_fabricante';
  const puedeAsignarFamilia   = propuesta?.tipo === 'asignar_familia';
  const puedeRenombrar        = propuesta?.tipo === 'renombrar_productos';

  async function guardarAsignaciones() {
    const entries = Object.entries(asignaciones).filter(([, v]) => v);
    if (!entries.length) return;
    setGuardando(true);
    try {
      await Promise.all(entries.map(([id, valor]) =>
        fetch(`/api/productos/${id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            puedeAsignarFabricante ? { fabricanteId: valor } : { subfamiliaId: valor }
          ),
        })
      ));
      setGuardadoOk(true);
      setModoEdicion(false);
    } catch {
      /* silencioso */
    } finally {
      setGuardando(false);
    }
  }

  async function guardarNombres() {
    const cambiosNombre = datos.filas.filter(f => nombres[f.id] && nombres[f.id] !== f.nombreActual);
    const cambiosSubfamilia = Object.entries(subfamiliaEdits).filter(([, v]) => v);
    if (!cambiosNombre.length && !cambiosSubfamilia.length) return;
    setGuardando(true);
    try {
      const ops = [
        ...cambiosNombre.map(f =>
          fetch(`/api/productos/${f.id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ nombre: nombres[f.id] }),
          })
        ),
        ...cambiosSubfamilia.map(([id, subfamiliaId]) =>
          fetch(`/api/productos/${id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ subfamiliaId }),
          })
        ),
      ];
      await Promise.all(ops);
      setGuardadoOk(true);
    } catch {
      /* silencioso */
    } finally {
      setGuardando(false);
    }
  }

  const nAsignadas = Object.values(asignaciones).filter(Boolean).length;
  const nRenombres = puedeRenombrar
    ? datos.filas.filter(f => nombres[f.id] && nombres[f.id] !== f.nombreActual).length +
      Object.values(subfamiliaEdits).filter(Boolean).length
    : 0;

  return (
    <div className="mt-3 rounded-xl border border-base-300 overflow-hidden text-sm">
      <div className="bg-base-200/60 px-3 py-2 flex items-center justify-between gap-2">
        <span className="font-semibold text-xs text-base-content/60 uppercase tracking-wide">{datos.titulo}</span>
        {(puedeAsignarFabricante || puedeAsignarFamilia) && !guardadoOk && (
          <button
            className="btn btn-xs btn-ghost gap-1"
            onClick={() => setModoEdicion(v => !v)}
          >
            {modoEdicion ? <X className="w-3 h-3" /> : <Sparkles className="w-3 h-3 text-purple-400" />}
            {modoEdicion ? 'Cancelar' : 'Asignar'}
          </button>
        )}
        {guardadoOk && <span className="text-xs text-success">✓ Guardado</span>}
      </div>
      <div className="overflow-x-auto max-h-96">
        <table className="table table-xs w-full">
          <thead>
            <tr>
              {datos.columnas.filter(c => c.key !== 'nombrePropuesto' && c.key !== 'subfamilia').map(c => <th key={c.key}>{c.label}</th>)}
              {puedeRenombrar && <th className="text-purple-400/80">Subfamilia</th>}
              {puedeRenombrar && <th className="text-purple-400">Nombre propuesto (editable)</th>}
              {modoEdicion && <th>{puedeAsignarFabricante ? 'Fabricante' : 'Familia'}</th>}
            </tr>
          </thead>
          <tbody>
            {datos.filas.slice(0, 60).map(fila => {
              const cambiado = puedeRenombrar && nombres[fila.id] && nombres[fila.id] !== fila.nombreActual;
              return (
                <tr key={fila.id} className={cambiado ? 'bg-purple-500/10' : asignaciones[fila.id] ? 'bg-success/10' : ''}>
                  {datos.columnas.filter(c => c.key !== 'nombrePropuesto' && c.key !== 'subfamilia').map(c => (
                    <td key={c.key} className="max-w-[180px] truncate">{fila[c.key]}</td>
                  ))}
                  {puedeRenombrar && (
                    <td className="min-w-[160px]">
                      <select
                        className="select select-xs select-bordered w-full"
                        value={subfamiliaEdits[fila.id] ?? ''}
                        onChange={e => setSubfamiliaEdits(prev => ({ ...prev, [fila.id]: e.target.value || null }))}
                        disabled={guardadoOk}
                      >
                        <option value="">{fila.subfamilia ?? '— Sin cambio —'}</option>
                        {(familias ?? []).flatMap(f =>
                          (f.subfamilias ?? []).map(s => (
                            <option key={s.id} value={s.id}>{f.nombre} / {s.nombre}</option>
                          ))
                        )}
                      </select>
                    </td>
                  )}
                  {puedeRenombrar && (
                    <td className="min-w-[220px]">
                      <input
                        type="text"
                        className="input input-xs input-bordered w-full font-mono"
                        value={nombres[fila.id] ?? fila.nombreActual}
                        onChange={e => setNombres(prev => ({ ...prev, [fila.id]: e.target.value }))}
                        disabled={guardadoOk}
                      />
                    </td>
                  )}
                  {modoEdicion && puedeAsignarFabricante && (
                    <td>
                      <select
                        className="select select-xs select-bordered w-full"
                        value={asignaciones[fila.id] ?? ''}
                        onChange={e => setAsignaciones(prev => ({ ...prev, [fila.id]: e.target.value || null }))}
                      >
                        <option value="">— Sin cambio —</option>
                        {(fabricantes ?? []).map(f => (
                          <option key={f.id} value={f.id}>{f.nombre}</option>
                        ))}
                      </select>
                    </td>
                  )}
                  {modoEdicion && puedeAsignarFamilia && (
                    <td>
                      <select
                        className="select select-xs select-bordered w-full"
                        value={asignaciones[fila.id] ?? ''}
                        onChange={e => setAsignaciones(prev => ({ ...prev, [fila.id]: e.target.value || null }))}
                      >
                        <option value="">— Sin cambio —</option>
                        {(familias ?? []).flatMap(f =>
                          (f.subfamilias ?? []).map(s => (
                            <option key={s.id} value={s.id}>{f.nombre} / {s.nombre}</option>
                          ))
                        )}
                      </select>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {datos.filas.length > 50 && (
        <div className="text-xs text-center py-1 text-base-content/40">
          Mostrando 50 de {datos.filas.length}
        </div>
      )}
      {modoEdicion && nAsignadas > 0 && (
        <div className="p-2 border-t border-base-300 flex justify-end">
          <button
            className="btn btn-sm btn-primary gap-1"
            onClick={guardarAsignaciones}
            disabled={guardando}
          >
            {guardando ? <Loader2 className="w-3 h-3 animate-spin" /> : null}
            Guardar {nAsignadas} cambio{nAsignadas !== 1 ? 's' : ''}
          </button>
        </div>
      )}
      {puedeRenombrar && !guardadoOk && nRenombres > 0 && (
        <div className="p-2 border-t border-base-300 flex items-center justify-between gap-2">
          <span className="text-xs text-base-content/50">{nRenombres} nombre{nRenombres !== 1 ? 's' : ''} modificado{nRenombres !== 1 ? 's' : ''}</span>
          <button
            className="btn btn-sm btn-primary gap-1"
            onClick={guardarNombres}
            disabled={guardando}
          >
            {guardando ? <Loader2 className="w-3 h-3 animate-spin" /> : null}
            Guardar nombres
          </button>
        </div>
      )}
    </div>
  );
}

// ─── Burbuja de mensaje ────────────────────────────────────────────────────────
function Mensaje({ msg, fabricantes, familias }) {
  const esUsuario = msg.role === 'user';
  return (
    <div className={`flex gap-3 ${esUsuario ? 'flex-row-reverse' : ''}`}>
      <div className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 mt-1
        ${esUsuario ? 'bg-primary/20' : 'bg-purple-500/20'}`}>
        {esUsuario
          ? <User className="w-4 h-4 text-primary" />
          : <Bot className="w-4 h-4 text-purple-500" />
        }
      </div>
      <div className={`flex-1 max-w-[85%] ${esUsuario ? 'items-end' : 'items-start'} flex flex-col gap-2`}>
        <div className={`rounded-2xl px-4 py-3 text-sm leading-relaxed
          ${esUsuario
            ? 'bg-primary text-primary-content rounded-tr-sm'
            : 'bg-base-200 rounded-tl-sm'
          }`}>
          <p className="whitespace-pre-wrap">{msg.content}</p>
        </div>

        {/* Tabla de datos */}
        {msg.datos && (
          <div className="w-full">
            <TablaDatos
              datos={msg.datos}
              propuesta={msg.propuesta}
              fabricantes={fabricantes}
              familias={familias}
            />
          </div>
        )}

        {/* Propuesta de mejora */}
        {msg.propuesta && (
          <div className="w-full bg-purple-500/10 border border-purple-500/20 rounded-xl px-3 py-2.5 flex items-start gap-2">
            <Sparkles className="w-4 h-4 text-purple-500 mt-0.5 shrink-0" />
            <p className="text-xs text-base-content/70 leading-relaxed">{msg.propuesta.texto}</p>
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Página principal ─────────────────────────────────────────────────────────
export default function AsistenteIAPage() {
  const [mensajes, setMensajes] = useState([
    {
      id: 0,
      role: 'assistant',
      content: '¡Hola! Soy tu asistente IA del almacén. Puedo consultarte la base de datos, detectar problemas y proponerte mejoras.\n\nPrueba con los accesos rápidos de abajo o escríbeme directamente.',
    },
  ]);
  const [input, setInput] = useState('');
  const [cargando, setCargando] = useState(false);
  const [progreso, setProgreso] = useState('');
  const [error, setError] = useState(null);
  const bottomRef = useRef(null);
  const inputRef  = useRef(null);

  const { data: fabricantes = [] } = useSWR('/api/fabricantes');
  const { data: familias = [] }    = useSWR('/api/familias');

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [mensajes, cargando]);

  const enviar = useCallback(async (texto) => {
    const msgTexto = texto ?? input.trim();
    if (!msgTexto || cargando) return;
    setInput('');
    setError(null);
    setProgreso('');

    const historialOllama = mensajes
      .filter(m => m.id > 0)
      .slice(-8)
      .map(m => ({ role: m.role, content: m.content }));

    setMensajes(prev => [...prev, {
      id: Date.now(),
      role: 'user',
      content: msgTexto,
    }]);

    setCargando(true);
    try {
      const res = await fetch('/api/ia/asistente', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mensaje: msgTexto, historial: historialOllama }),
      });
      if (!res.ok) throw new Error('Error del servidor');

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          try {
            const data = JSON.parse(line.slice(6));
            if (data.tipo === 'progreso') {
              setProgreso(data.texto);
            } else if (data.tipo === 'resultado') {
              setProgreso('');
              setMensajes(prev => [...prev, {
                id: Date.now() + 1,
                role: 'assistant',
                content: data.texto,
                datos: data.datos ?? null,
                propuesta: data.propuesta ?? null,
                herramienta: data.herramienta,
              }]);
            } else if (data.tipo === 'error') {
              throw new Error(data.error);
            }
          } catch (parseErr) {
            if (parseErr.message !== 'Unexpected end of JSON input') throw parseErr;
          }
        }
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setCargando(false);
      setProgreso('');
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [input, cargando, mensajes]);

  function handleKeyDown(e) {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); enviar(); }
  }

  return (
    <div className="flex flex-col h-[calc(100vh-4rem)]">
      {/* Header */}
      <div className="px-4 py-3 border-b border-base-200 flex items-center gap-2 shrink-0">
        <div className="w-8 h-8 rounded-full bg-purple-500/20 flex items-center justify-center">
          <Sparkles className="w-4 h-4 text-purple-500" />
        </div>
        <div>
          <h1 className="font-semibold text-sm">Asistente IA</h1>
          <p className="text-xs text-base-content/40">Consultas y mejoras · qwen2.5:3b</p>
        </div>
        <button
          className="btn btn-ghost btn-xs ml-auto"
          onClick={() => setMensajes([mensajes[0]])}
          title="Nueva conversación"
        >
          <X className="w-3.5 h-3.5" /> Nueva
        </button>
      </div>

      {/* Chips de acceso rápido */}
      <div className="px-3 py-2 border-b border-base-200 flex gap-2 overflow-x-auto shrink-0 scrollbar-thin">
        {CHIPS.map(chip => (
          <button
            key={chip.label}
            className="btn btn-xs btn-ghost border border-base-300 whitespace-nowrap gap-1"
            onClick={() => enviar(chip.mensaje)}
            disabled={cargando}
          >
            <ChevronRight className="w-3 h-3 text-purple-400" />
            {chip.label}
          </button>
        ))}
      </div>

      {/* Mensajes */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-5">
        {mensajes.map(msg => (
          <Mensaje
            key={msg.id}
            msg={msg}
            fabricantes={fabricantes}
            familias={familias}
          />
        ))}
        {cargando && (
          <div className="flex gap-3">
            <div className="w-8 h-8 rounded-full bg-purple-500/20 flex items-center justify-center shrink-0">
              <Bot className="w-4 h-4 text-purple-500" />
            </div>
            <div className="bg-base-200 rounded-2xl rounded-tl-sm px-4 py-3 flex items-center gap-2 text-sm text-base-content/50">
              <Loader2 className="w-4 h-4 animate-spin text-purple-400 shrink-0" />
              {progreso || 'Iniciando…'}
            </div>
          </div>
        )}
        {error && (
          <div className="flex items-center gap-2 text-sm text-error bg-error/10 rounded-xl px-3 py-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            {error}
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {/* Input */}
      <div className="px-4 py-3 border-t border-base-200 shrink-0">
        <div className="flex gap-2 items-end">
          <textarea
            ref={inputRef}
            className="flex-1 textarea textarea-bordered resize-none text-sm leading-relaxed min-h-[44px] max-h-32"
            rows={1}
            placeholder="Escríbeme… (Enter para enviar)"
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={cargando}
          />
          <button
            className="btn btn-primary btn-square"
            onClick={() => enviar()}
            disabled={!input.trim() || cargando}
          >
            {cargando
              ? <Loader2 className="w-4 h-4 animate-spin" />
              : <Send className="w-4 h-4" />
            }
          </button>
        </div>
        <p className="text-xs text-base-content/30 mt-1">
          Shift+Enter para nueva línea · Los cambios en la tabla se guardan al confirmar
        </p>
      </div>
    </div>
  );
}
