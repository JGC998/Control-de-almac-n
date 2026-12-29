'use client';

import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import useSWR from 'swr';
import { Search, User, Package, FileText, X, ArrowRight, Sparkles, MessageCircle, Loader2 } from 'lucide-react';

const TYPE_CONFIG = {
  cliente:      { label: 'Cliente',      icon: User,     color: 'text-blue-500',   getPath: r => `/gestion/clientes/${r.id}`,  getText: r => r.nombre, getSub: r => r.email },
  producto:     { label: 'Producto',     icon: Package,  color: 'text-green-500',  getPath: r => `/gestion/productos`,         getText: r => r.nombre, getSub: r => r.referencia },
  pedido:       { label: 'Pedido',       icon: Package,  color: 'text-purple-500', getPath: r => `/pedidos/${r.id}`,           getText: r => r.numero, getSub: r => r.clienteNombre },
  presupuesto:  { label: 'Presupuesto',  icon: FileText, color: 'text-amber-500',  getPath: r => `/presupuestos/${r.id}`,      getText: r => r.numero, getSub: r => r.clienteNombre },
};

const GRUPOS_ORDEN = ['cliente', 'pedido', 'presupuesto', 'producto'];

function agrupar(results = []) {
  const grupos = {};
  for (const r of results) {
    if (!grupos[r.type]) grupos[r.type] = [];
    grupos[r.type].push(r);
  }
  return grupos;
}

// Detecta si la query parece una pregunta (modo chat)
function esPregunta(q) {
  if (!q) return false;
  if (q.startsWith('?')) return true;
  const triggers = ['cuánto', 'cuánta', 'cuántos', 'cuántas', 'cuál', 'cuáles', 'dónde', 'qué hay', 'hay stock', 'tiene', 'tienen', 'necesito saber'];
  return triggers.some(t => q.toLowerCase().startsWith(t));
}

export default function BusquedaGlobal({ open, onClose }) {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [cursor, setCursor] = useState(-1);
  const inputRef = useRef(null);
  const listRef = useRef(null);

  // IA state
  const [iaResults, setIaResults] = useState(null);        // null = no usado, [] = vacío
  const [iaLoading, setIaLoading] = useState(false);
  const [iaInterpretation, setIaInterpretation] = useState(null);
  const [chatRespuesta, setChatRespuesta] = useState(null);
  const [chatLoading, setChatLoading] = useState(false);
  const [chatError, setChatError] = useState(null);
  const modoChat = esPregunta(debouncedQuery);

  // Debounce
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(query), 300);
    return () => clearTimeout(t);
  }, [query]);

  // Reset IA state al cambiar query
  useEffect(() => {
    setIaResults(null);
    setIaInterpretation(null);
    setChatRespuesta(null);
    setChatError(null);
  }, [debouncedQuery]);

  const queryUrl = !modoChat && debouncedQuery.trim().length >= 2
    ? `/api/busqueda?q=${encodeURIComponent(debouncedQuery.trim())}`
    : null;

  const { data: results = [], isLoading, error: searchError } = useSWR(queryUrl, {
    revalidateOnFocus: false,
    dedupingInterval: 300,
    shouldRetryOnError: false,
  });

  // Auto-buscar con IA si no hay resultados exactos
  useEffect(() => {
    if (modoChat || isLoading || iaResults !== null) return;
    if (!debouncedQuery || debouncedQuery.length < 4) return;
    if (results.length > 0) return; // ya hay resultados exactos, no hace falta IA
    if (searchError) return;

    setIaLoading(true);
    fetch(`/api/ia/busqueda?q=${encodeURIComponent(debouncedQuery)}`)
      .then(r => r.json())
      .then(d => {
        setIaResults(d.results ?? []);
        setIaInterpretation(d.interpretation ?? null);
      })
      .catch(() => setIaResults([]))
      .finally(() => setIaLoading(false));
  }, [debouncedQuery, results, isLoading, modoChat, searchError, iaResults]);

  // Auto-chatear cuando la query es una pregunta
  useEffect(() => {
    if (!modoChat || !debouncedQuery || debouncedQuery.length < 5) return;
    if (chatRespuesta || chatLoading) return;

    const pregunta = debouncedQuery.startsWith('?') ? debouncedQuery.slice(1).trim() : debouncedQuery;
    if (!pregunta) return;

    setChatLoading(true);
    setChatError(null);
    fetch('/api/ia/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pregunta }),
    })
      .then(r => r.json())
      .then(d => {
        if (d.error) setChatError(d.error);
        else setChatRespuesta(d.respuesta);
      })
      .catch(e => setChatError(e.message))
      .finally(() => setChatLoading(false));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedQuery, modoChat]);

  const displayResults = useMemo(() => {
    if (results.length > 0) return results;
    if (iaResults && iaResults.length > 0) return iaResults;
    return [];
  }, [results, iaResults]);

  const flatResults = useMemo(
    () => displayResults.map(r => ({ ...r, path: TYPE_CONFIG[r.type]?.getPath(r) })).filter(r => r.path),
    [displayResults]
  );

  useEffect(() => {
    if (open) {
      setQuery('');
      setCursor(-1);
      setIaResults(null);
      setChatRespuesta(null);
      setTimeout(() => inputRef.current?.focus(), 30);
    }
  }, [open]);

  useEffect(() => { setCursor(-1); }, [query]);

  const navigate = useCallback((path) => {
    router.push(path);
    onClose();
    setQuery('');
  }, [router, onClose]);

  useEffect(() => {
    if (!open) return;
    const handler = (e) => {
      if (e.key === 'Escape') { onClose(); return; }
      if (e.key === 'ArrowDown') { e.preventDefault(); setCursor(p => Math.min(p + 1, flatResults.length - 1)); }
      if (e.key === 'ArrowUp')   { e.preventDefault(); setCursor(p => Math.max(p - 1, -1)); }
      if (e.key === 'Enter' && cursor >= 0 && flatResults[cursor]) navigate(flatResults[cursor].path);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [open, cursor, flatResults, navigate, onClose]);

  useEffect(() => {
    if (cursor < 0) return;
    const el = listRef.current?.querySelector(`[data-idx="${cursor}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [cursor]);

  if (!open) return null;

  const grupos = agrupar(displayResults);
  const hayResultados = displayResults.length > 0;
  const usandoIA = iaResults !== null && results.length === 0 && iaResults.length > 0;
  const cargandoAlgo = isLoading || iaLoading || chatLoading;

  let flatIdx = 0;
  const renderGrupos = GRUPOS_ORDEN.filter(t => grupos[t]?.length).map(tipo => {
    const cfg = TYPE_CONFIG[tipo];
    const Icon = cfg.icon;
    const items = grupos[tipo].map(r => {
      const idx = flatIdx++;
      return { r, idx };
    });
    return { tipo, cfg, Icon, items };
  });

  return (
    <div
      className="fixed inset-0 z-[9999] flex items-start justify-center pt-[10vh] bg-black/40 backdrop-blur-sm"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="w-full max-w-xl mx-4 bg-base-100 rounded-2xl shadow-2xl border border-base-200 overflow-hidden flex flex-col max-h-[70vh]">

        {/* Input */}
        <div className="flex items-center gap-3 px-4 py-3 border-b border-base-200">
          {modoChat
            ? <MessageCircle className="w-5 h-5 text-purple-500 shrink-0" />
            : <Search className="w-5 h-5 text-base-content/40 shrink-0" />
          }
          <input
            ref={inputRef}
            type="text"
            aria-label="Búsqueda global"
            className="flex-1 bg-transparent outline-none text-base placeholder:text-base-content/30"
            placeholder={modoChat ? 'Pregunta algo… (ej: ¿cuánto stock de goma 8mm?)' : 'Buscar… o escribe ? para preguntar a la IA'}
            value={query}
            onChange={e => setQuery(e.target.value)}
            autoComplete="off"
          />
          {cargandoAlgo && <Loader2 className="w-4 h-4 text-base-content/40 animate-spin shrink-0" />}
          {!cargandoAlgo && query && (
            <button className="btn btn-ghost btn-xs btn-circle" onClick={() => setQuery('')}>
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <kbd className="kbd kbd-sm hidden sm:inline-flex">Esc</kbd>
        </div>

        {/* Contenido */}
        <div ref={listRef} className="overflow-y-auto flex-1">

          {/* Modo chat — respuesta IA */}
          {modoChat && (
            <div className="p-4">
              {chatLoading && (
                <div className="flex items-center gap-2 text-sm text-base-content/50">
                  <Sparkles className="w-4 h-4 text-purple-500 animate-pulse" />
                  Consultando…
                </div>
              )}
              {chatError && (
                <div className="text-sm text-error">{chatError}</div>
              )}
              {chatRespuesta && (
                <div className="space-y-2">
                  <div className="flex items-center gap-1.5 text-xs text-purple-500 font-semibold">
                    <Sparkles className="w-3.5 h-3.5" /> IA
                  </div>
                  <p className="text-sm leading-relaxed whitespace-pre-wrap">{chatRespuesta}</p>
                </div>
              )}
              {!chatLoading && !chatRespuesta && !chatError && debouncedQuery.length >= 5 && (
                <p className="text-sm text-base-content/40">Esperando tu pregunta…</p>
              )}
              {debouncedQuery.length < 5 && (
                <p className="text-xs text-base-content/30">
                  Escribe una pregunta. Ej: <em>¿cuánto stock de goma 8mm hay?</em> o <em>¿cuándo llega el contenedor de Vibromart?</em>
                </p>
              )}
            </div>
          )}

          {/* Modo búsqueda */}
          {!modoChat && (
            <>
              {isLoading && !iaLoading && (
                <div className="flex justify-center py-8">
                  <span className="loading loading-spinner loading-md" />
                </div>
              )}

              {!isLoading && searchError && (
                <div className="py-8 text-center text-error text-sm">Error al buscar. Inténtalo de nuevo.</div>
              )}

              {!isLoading && !searchError && debouncedQuery.length >= 2 && !hayResultados && !iaLoading && iaResults !== null && iaResults.length === 0 && (
                <div className="py-10 text-center text-base-content/40 text-sm">
                  Sin resultados para <span className="font-medium text-base-content/70">&quot;{query}&quot;</span>
                </div>
              )}

              {!isLoading && !searchError && debouncedQuery.length >= 2 && !hayResultados && iaLoading && (
                <div className="flex items-center justify-center gap-2 py-8 text-sm text-base-content/40">
                  <Sparkles className="w-4 h-4 text-purple-400 animate-pulse" />
                  Buscando con IA…
                </div>
              )}

              {!isLoading && query.length < 2 && (
                <div className="py-8 text-center text-base-content/30 text-sm space-y-1">
                  <p>Escribe al menos 2 caracteres para buscar</p>
                  <p className="text-xs">O escribe <kbd className="kbd kbd-xs">?</kbd> para hacer una pregunta a la IA</p>
                </div>
              )}

              {/* Banner IA cuando los resultados vienen de ella */}
              {usandoIA && iaInterpretation && (
                <div className="px-4 py-2 bg-purple-500/10 border-b border-purple-500/20 flex items-center gap-2 text-xs text-purple-600">
                  <Sparkles className="w-3.5 h-3.5" />
                  Resultados semánticos
                  {iaInterpretation.material && iaInterpretation.material !== 'null' && (
                    <span className="badge badge-xs badge-ghost">{iaInterpretation.material}</span>
                  )}
                  {iaInterpretation.espesor_mm && (
                    <span className="badge badge-xs badge-ghost">{iaInterpretation.espesor_mm} mm</span>
                  )}
                </div>
              )}

              {!isLoading && !searchError && hayResultados && renderGrupos.map(({ tipo, cfg, Icon, items }) => (
                <div key={tipo}>
                  <div className="px-4 py-1.5 text-[10px] font-bold uppercase tracking-widest text-base-content/40 bg-base-200/40">
                    {cfg.label}s — {items.length} resultado{items.length !== 1 ? 's' : ''}
                  </div>
                  {items.map(({ r, idx }) => (
                    <button
                      key={`${r.type}-${r.id}`}
                      data-idx={idx}
                      className={`w-full flex items-center gap-3 px-4 py-2.5 text-left transition-colors
                        ${cursor === idx ? 'bg-primary/10 text-primary' : 'hover:bg-base-200'}`}
                      onClick={() => navigate(cfg.getPath(r))}
                      onMouseEnter={() => setCursor(idx)}
                    >
                      <Icon className={`w-4 h-4 shrink-0 ${cursor === idx ? 'text-primary' : cfg.color}`} />
                      <div className="flex-1 min-w-0">
                        <div className="font-medium truncate flex items-center gap-1.5">
                          {cfg.getText(r)}
                          {r.iaResult && <Sparkles className="w-3 h-3 text-purple-400 shrink-0" />}
                        </div>
                        {cfg.getSub(r) && (
                          <div className="text-xs text-base-content/50 truncate">{cfg.getSub(r)}</div>
                        )}
                      </div>
                      {r.total != null && (
                        <span className="text-xs font-mono text-base-content/50 shrink-0">
                          {r.total.toLocaleString('es-ES', { style: 'currency', currency: 'EUR' })}
                        </span>
                      )}
                      {r.estado && <span className="badge badge-xs badge-ghost shrink-0">{r.estado}</span>}
                      <ArrowRight className={`w-3.5 h-3.5 shrink-0 ${cursor === idx ? 'opacity-100' : 'opacity-0'}`} />
                    </button>
                  ))}
                </div>
              ))}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-2 border-t border-base-200 flex items-center gap-4 text-[11px] text-base-content/30">
          {!modoChat && (
            <>
              <span><kbd className="kbd kbd-xs">↑↓</kbd> navegar</span>
              <span><kbd className="kbd kbd-xs">Enter</kbd> abrir</span>
            </>
          )}
          <span><kbd className="kbd kbd-xs">Esc</kbd> cerrar</span>
          <span className="ml-auto flex items-center gap-1">
            <Sparkles className="w-3 h-3 text-purple-400" />
            {modoChat ? 'Modo chat IA' : 'IA activa'}
          </span>
        </div>
      </div>
    </div>
  );
}
