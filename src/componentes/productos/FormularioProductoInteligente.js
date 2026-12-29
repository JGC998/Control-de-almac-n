"use client";
import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import useSWR from 'swr';
import { Package, Loader2 } from 'lucide-react';
import SelectorFamiliaSubfamilia from './SelectorFamiliaSubfamilia';
import SelectorFabricante from './SelectorFabricante';
import ModalConfiguracionTacos from '../calculadoras/ModalConfiguracionTacos';

const VACIO = { materiales: [], espesores: [], acabados: [], colores: [], lonasOpciones: [], tarifa: null, tarifas: [], sinTarifas: null };

export default function FormularioProductoInteligente({ productoAEditar, onGuardado, onCancelar, initialNombre = '' }) {
  const materialesDBRef = useRef([]);  // [{id, nombre}] para lookup de IDs

  const [form, setForm] = useState({
    nombre: initialNombre,
    tipo: 'BANDA',
    unidad: 'M2',
    activo: true,
    descripcion: '',
    material: '',
    materialId: null,
    espesor: '',
    acabado: '',
    color: '',
    lonas: '',
    ancho: '',
    largo: '',
    precioUnitario: '',
    precioVenta: '',
    costoUnitario: '',
    pesoUnitario: '',
    unidadesVendidas: '',
    referenciaFabricante: '',
    subfamiliaId: null,
    fabricanteId: null,
  });

  const { data: familias = [] } = useSWR('/api/familias');
  const { data: fabricantes = [] } = useSWR('/api/fabricantes');
  const { data: modelosGrapaData } = useSWR('/api/modelos-grapa');
  const { data: configData } = useSWR('/api/config');
  const [familiaIdSugerida, setFamiliaIdSugerida] = useState(null);

  const [opciones, setOpciones] = useState(VACIO);
  const [tarifaEncontrada, setTarifaEncontrada] = useState(false);
  const [cargando, setCargando] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState(null);

  // Confección
  const [tipoConfeccion, setTipoConfeccion] = useState('ABIERTA');
  const [grapaId, setGrapaId] = useState('');
  const [tacosConfigObj, setTacosConfigObj] = useState(null);
  const [mostrarModalTacos, setMostrarModalTacos] = useState(false);

  // Auto-nombre
  const [nombreAdicional, setNombreAdicional] = useState('');
  const [nombreManual, setNombreManual] = useState(false);
  const nombreManualRef = useRef(false);
  nombreManualRef.current = nombreManual;

  // Detección de duplicados
  const [duplicados, setDuplicados] = useState([]);
  const duplicadosTimer = useRef(null);

  useEffect(() => {
    if (productoAEditar) return; // solo en creación
    clearTimeout(duplicadosTimer.current);
    // Necesitamos al menos fabricante + material + espesor O dimensiones para buscar
    const tieneDatos = form.fabricanteId && form.material && (form.espesor || (form.ancho && form.largo));
    if (!tieneDatos) { setDuplicados([]); return; }

    duplicadosTimer.current = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ limit: 5 });
        if (form.fabricanteId) params.set('fabricanteId', form.fabricanteId);
        if (form.material)     params.set('material', form.material);
        if (form.espesor)      params.set('espesor', form.espesor);
        if (form.ancho)        params.set('ancho', form.ancho);
        if (form.largo)        params.set('largo', form.largo);
        const res = await fetch(`/api/productos?${params}`);
        const data = await res.json();
        setDuplicados((data.data ?? data.productos ?? data ?? []).slice(0, 5));
      } catch { setDuplicados([]); }
    }, 600);

    return () => clearTimeout(duplicadosTimer.current);
  }, [form.fabricanteId, form.material, form.espesor, form.ancho, form.largo, productoAEditar]);

  // Precio venta sincronizado con coste hasta que el usuario lo edite
  const [precioVentaManual, setPrecioVentaManual] = useState(false);
  const precioVentaManualRef = useRef(false);
  precioVentaManualRef.current = precioVentaManual;

  const costeVulcanizadoMetro = configData?.costeVulcanizadoMetro ?? 0;
  const modelosGrapa = modelosGrapaData?.modelos ?? [];

  const modelosCompatibles = useMemo(() => {
    if (!form.espesor || !modelosGrapa.length) return [];
    const esp = parseFloat(form.espesor);
    return modelosGrapa.filter(m => esp >= m.espesorDesde && (m.espesorHasta == null || esp <= m.espesorHasta));
  }, [modelosGrapa, form.espesor]);

  const grapaSeleccionada = useMemo(() => {
    if (!grapaId) return modelosCompatibles[0] ?? null;
    return modelosCompatibles.find(m => m.id === parseInt(grapaId)) ?? modelosCompatibles[0] ?? null;
  }, [modelosCompatibles, grapaId]);

  // Ref siempre actualizado — evita closures rancias en aplicarTarifa y handleDimensionChange
  const confeccionRef = useRef({ tipo: 'ABIERTA', grapa: null, tacos: null, costeVulc: 0 });
  confeccionRef.current = { tipo: tipoConfeccion, grapa: grapaSeleccionada, tacos: tacosConfigObj, costeVulc: costeVulcanizadoMetro };

  // Cargar materiales al montar (nombres para dropdown + registros con ID para guardar)
  useEffect(() => {
    let cancelled = false;
    fetch('/api/tarifas-material-opciones')
      .then(r => r.json())
      .then(d => { if (!cancelled) setOpciones(prev => ({ ...prev, materiales: d.materiales ?? [] })); })
      .catch(() => {});
    fetch('/api/materiales')
      .then(r => r.json())
      .then(d => { if (!cancelled && Array.isArray(d)) materialesDBRef.current = d; })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  // Precargar si es edición
  useEffect(() => {
    if (productoAEditar) {
      setForm({
        nombre:               productoAEditar.nombre ?? '',
        tipo:                 productoAEditar.tipo ?? 'BANDA',
        unidad:               productoAEditar.unidad ?? 'M2',
        activo:               productoAEditar.activo ?? true,
        descripcion:          productoAEditar.descripcion ?? '',
        material:             productoAEditar.material?.nombre ?? '',
        materialId:           productoAEditar.materialId ?? null,
        espesor:              productoAEditar.espesor ?? '',
        acabado:              productoAEditar.acabado ?? '',
        color:                productoAEditar.color ?? '',
        lonas:                productoAEditar.lonas != null ? String(productoAEditar.lonas) : '',
        ancho:                productoAEditar.ancho ?? '',
        largo:                productoAEditar.largo ?? '',
        precioUnitario:       productoAEditar.precioUnitario ?? '',
        precioVenta:          productoAEditar.precioVenta ?? productoAEditar.precioUnitario ?? '',
        costoUnitario:        productoAEditar.costoUnitario ?? '',
        pesoUnitario:         productoAEditar.pesoUnitario ?? '',
        unidadesVendidas:     productoAEditar.unidadesVendidas ?? '',
        referenciaFabricante: productoAEditar.referenciaFabricante ?? '',
        subfamiliaId:         productoAEditar.subfamiliaId ?? null,
        fabricanteId:         productoAEditar.fabricanteId ?? null,
      });
      setTipoConfeccion(productoAEditar.tipoConfeccion ?? 'ABIERTA');
      setGrapaId(productoAEditar.grapaId ? String(productoAEditar.grapaId) : '');
      try {
        setTacosConfigObj(productoAEditar.tacosConfig ? JSON.parse(productoAEditar.tacosConfig) : null);
      } catch { setTacosConfigObj(null); }
      setNombreManual(true);
      setPrecioVentaManual(!!(productoAEditar.precioVenta ?? productoAEditar.precioUnitario));
    }
  }, [productoAEditar?.id]);

  // En modo edición: disparar la cascada una vez que los materiales estén cargados
  useEffect(() => {
    if (!productoAEditar || !opciones.materiales.length) return;
    const mat = productoAEditar.material?.nombre ?? '';
    const esp = productoAEditar.espesor;
    if (!mat) return;

    (async () => {
      try {
        // Espesores del material (siempre, aunque el producto no tenga espesor aún)
        const r1 = await fetch(`/api/tarifas-material-opciones?material=${encodeURIComponent(mat)}`);
        const d1 = await r1.json();
        const espesores = d1.espesores ?? [];
        setOpciones(prev => ({ ...prev, espesores, sinTarifas: espesores.length === 0 }));

        // Si el producto no tiene espesor, no hay más cascada que hacer
        if (esp == null) return;

        // Tarifas + acabados + colores del material+espesor
        const r2 = await fetch(`/api/tarifas-material-opciones?material=${encodeURIComponent(mat)}&espesor=${esp}`);
        const d2 = await r2.json();
        const tarifas = d2.tarifas ?? [];
        const acabados = d2.acabados ?? [];
        const colores  = d2.colores  ?? [];
        setOpciones(prev => ({ ...prev, tarifas, acabados, colores }));

        // Buscar la tarifa que coincide con acabado + color + lonas del producto
        const acabadoProd = productoAEditar.acabado ?? '';
        const colorProd   = productoAEditar.color   ?? '';
        const lonasProd   = productoAEditar.lonas   ?? null;

        // Extraer opciones de lonas para mostrar el selector si hay múltiples
        const lonasOpciones = [...new Set(tarifas.map(t => t.lonas))].sort((a, b) => (a ?? -1) - (b ?? -1));
        setOpciones(prev => ({ ...prev, lonasOpciones }));

        let tarifa = tarifas.find(t =>
          (t.acabado ?? '') === acabadoProd && (t.color ?? '') === colorProd && (t.lonas ?? null) === lonasProd,
        );
        // Fallback: ignorar lonas si no hay coincidencia exacta
        if (!tarifa) {
          tarifa = tarifas.find(t => (t.acabado ?? '') === acabadoProd && (t.color ?? '') === colorProd);
        }
        // Fallback: el color del producto fue guardado en el campo 'acabado' de la tarifa
        if (!tarifa && colorProd && !acabadoProd) {
          tarifa = tarifas.find(t => (t.acabado ?? '') === colorProd && !(t.color));
        }
        // Fallback: el acabado del producto fue guardado en el campo 'color' de la tarifa
        if (!tarifa && acabadoProd && !colorProd) {
          tarifa = tarifas.find(t => (t.color ?? '') === acabadoProd && !(t.acabado));
        }
        // Último recurso: si solo hay una tarifa para este material+espesor, usarla
        if (!tarifa && tarifas.length === 1) {
          tarifa = tarifas[0];
        }

        if (tarifa) {
          setOpciones(prev => ({ ...prev, tarifa }));
          setTarifaEncontrada(true);
          const precioActual = parseFloat(productoAEditar.precioUnitario) || 0;
          if (precioActual === 0) {
            // Precio no calculado aún → auto-calcular desde la tarifa
            aplicarTarifa(tarifa);
          } else {
            // Ya tiene precio → solo sincronizar acabado/color sin pisar el precio
            setForm(f => ({
              ...f,
              acabado: f.acabado || tarifa.acabado || f.acabado,
              color:   f.color   || tarifa.color   || f.color,
            }));
          }
        }
      } catch { /* silencioso — el usuario puede rellenar precio manualmente */ }
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productoAEditar?.id, opciones.materiales.length]);

  // Material → espesores
  const handleMaterialChange = useCallback(async (material) => {
    const registro = materialesDBRef.current.find(m => m.nombre === material);
    setForm(f => ({ ...f, material, materialId: registro?.id ?? null, espesor: '', acabado: '', color: '', lonas: '', precioUnitario: '', pesoUnitario: '' }));
    setOpciones(prev => ({ ...prev, espesores: [], acabados: [], colores: [], lonasOpciones: [], tarifa: null, tarifas: [], sinTarifas: null }));
    setTarifaEncontrada(false);

    // Autodetect familia por nombre de material
    if (material && familias.length) {
      const norm = material.toLowerCase().trim();
      const fam = familias.find(f => {
        const fn = f.nombre.toLowerCase().trim();
        return fn === norm || norm.startsWith(fn) || fn.startsWith(norm);
      });
      setFamiliaIdSugerida(fam?.id ?? null);
    } else {
      setFamiliaIdSugerida(null);
    }

    if (!material) return;
    setCargando(true);
    try {
      const r = await fetch(`/api/tarifas-material-opciones?material=${encodeURIComponent(material)}`);
      const d = await r.json();
      const espesores = d.espesores ?? [];
      setOpciones(prev => ({ ...prev, espesores, sinTarifas: espesores.length === 0 }));
    } catch {
      setError('No se pudieron cargar las opciones de espesor.');
    } finally {
      setCargando(false);
    }
  }, [familias]);

  // Espesor → acabados (+ colores si no hay acabados + lonas si es el factor diferenciador)
  const handleEspesorChange = useCallback(async (espesor) => {
    setForm(f => ({ ...f, espesor, acabado: '', color: '', lonas: '', precioUnitario: '', pesoUnitario: '' }));
    setOpciones(prev => ({ ...prev, acabados: [], colores: [], lonasOpciones: [], tarifa: null, tarifas: [] }));
    setTarifaEncontrada(false);
    if (!espesor || !form.material) return;
    let cancelled = false;
    setCargando(true);
    try {
      const r = await fetch(`/api/tarifas-material-opciones?material=${encodeURIComponent(form.material)}&espesor=${espesor}`);
      if (cancelled) return;
      const d = await r.json();
      if (cancelled) return;
      const tarifas  = d.tarifas ?? [];
      const acabados = d.acabados ?? [];
      const colores  = d.colores  ?? [];

      // Extraer opciones de lonas únicas (null = sin lona)
      const lonasOpciones = [...new Set(tarifas.map(t => t.lonas))].sort((a, b) => (a ?? -1) - (b ?? -1));
      const hayLonasVariantes = lonasOpciones.length > 1;

      setOpciones(prev => ({ ...prev, tarifas, acabados, colores, lonasOpciones, tarifa: null }));

      // Auto-aplicar solo cuando no hay ninguna dimensión variable (acabado, color, lonas)
      const sinVariantes = acabados.every(a => a === '') && colores.length === 0 && !hayLonasVariantes;
      if (tarifas.length === 1 && sinVariantes) {
        aplicarTarifa(tarifas[0]);
      }
      // Si hay acabados → esperar selección del usuario
      // Si hay colores sin acabados → mostrar selector de color (PVC)
      // Si hay lonas → mostrar selector de lonas (CARAMELO)
    } catch {
      if (!cancelled) setError('No se pudieron cargar las tarifas para ese espesor.');
    } finally {
      if (!cancelled) setCargando(false);
    }
    return () => { cancelled = true; };
  }, [form.material]);

  // Acabado → filtra tarifas, obtiene colores, auto-aplica si solo hay una
  const handleAcabadoChange = useCallback((acabado) => {
    setForm(f => ({ ...f, acabado, color: '', precioUnitario: '', pesoUnitario: '' }));
    setTarifaEncontrada(false);

    const tarifasFiltradas = (opciones.tarifas ?? []).filter(t => (t.acabado ?? '') === acabado);
    const coloresFiltrados = [...new Set(tarifasFiltradas.map(t => t.color).filter(Boolean))];

    setOpciones(prev => ({ ...prev, colores: coloresFiltrados, tarifa: null }));

    if (tarifasFiltradas.length === 1) {
      aplicarTarifa(tarifasFiltradas[0]);
    }
  }, [opciones.tarifas]);

  // Color → busca tarifa exacta
  const handleColorChange = useCallback((color) => {
    setForm(f => ({ ...f, color }));
    const tarifa = (opciones.tarifas ?? []).find(
      t => (t.acabado ?? '') === (form.acabado ?? '') && (t.color ?? '') === color
    ) ?? opciones.tarifa ?? null;
    if (tarifa) aplicarTarifa(tarifa);
  }, [opciones.tarifas, opciones.tarifa, form.acabado]);

  // Lonas → busca tarifa exacta (para materiales como CARAMELO con variantes de lona)
  // Sentinel: '' = sin seleccionar, 'null' = sin lona (lonas=null en BD), '1'/'2'/... = número
  const handleLonasChange = useCallback((lonasStr) => {
    setForm(f => ({ ...f, lonas: lonasStr, precioUnitario: '', pesoUnitario: '' }));
    setTarifaEncontrada(false);
    if (lonasStr === '') return; // sin seleccionar todavía
    const lonasVal = lonasStr === 'null' ? null : parseInt(lonasStr, 10);
    const tarifa = (opciones.tarifas ?? []).find(t =>
      (t.lonas ?? null) === lonasVal &&
      (t.acabado ?? '') === (form.acabado ?? '') &&
      (t.color ?? '') === (form.color ?? '')
    ) ?? null;
    if (tarifa) aplicarTarifa(tarifa);
  }, [opciones.tarifas, form.acabado, form.color]);

  // Auto-nombre: subfamiliaAbrev - Fabricante - Ref - [Adicional]
  function getSubfamiliaAbrev(subfamiliaId, fams) {
    for (const fam of fams) {
      for (const sub of fam.subfamilias ?? []) {
        if (sub.id === subfamiliaId) {
          return sub.nombre.trim().split(/\s+/).map(w => w[0]?.toUpperCase() ?? '').join('');
        }
      }
    }
    return '';
  }

  useEffect(() => {
    if (nombreManualRef.current) return;
    const partes = [];
    if (form.subfamiliaId) {
      const abrev = getSubfamiliaAbrev(form.subfamiliaId, familias);
      if (abrev) partes.push(abrev);
    }
    if (form.fabricanteId) {
      const fab = fabricantes.find(f => f.id === form.fabricanteId);
      if (fab?.nombre) partes.push(fab.nombre.toUpperCase());
    }
    if (form.referenciaFabricante?.trim()) partes.push(form.referenciaFabricante.trim());
    if (nombreAdicional.trim()) partes.push(nombreAdicional.trim().toUpperCase());
    if (partes.length >= 2) setForm(f => ({ ...f, nombre: partes.join(' - ') }));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.subfamiliaId, form.fabricanteId, form.referenciaFabricante, nombreAdicional, familias, fabricantes]);

  function calcPrecio(tarifa, anchoMm, largoMm, tipo, grapa, tacos, costeVulc) {
    const a = parseFloat(anchoMm) / 1000 || 0;
    const l = parseFloat(largoMm) / 1000 || 0;
    if (!tarifa || a <= 0 || l <= 0) return null;
    const base = tarifa.precio * a * l;
    let conf = 0;
    if (tipo === 'VULCANIZADA') conf = (costeVulc ?? 0) * a;
    else if (tipo === 'GRAPA' && grapa) conf = (parseFloat(anchoMm) / 100) * grapa.precioPor100mm;
    const costeTacos = tacos?.costeTacos ?? 0;
    return Math.round((base + conf + costeTacos) * 100) / 100;
  }

  function aplicarTarifa(tarifa) {
    if (!tarifa) return;
    setTarifaEncontrada(true);
    setOpciones(prev => ({ ...prev, tarifa }));
    const lonasForm = tarifa.lonas != null ? String(tarifa.lonas) : 'null';
    const { tipo, grapa, tacos, costeVulc } = confeccionRef.current;
    const pVentaManual = precioVentaManualRef.current;
    setForm(f => {
      const a = parseFloat(f.ancho) / 1000 || 0;
      const l = parseFloat(f.largo) / 1000 || 0;
      const precio = calcPrecio(tarifa, f.ancho, f.largo, tipo, grapa, tacos, costeVulc);
      if (precio !== null) {
        return {
          ...f,
          lonas: lonasForm,
          precioUnitario: precio.toFixed(2),
          precioVenta:    pVentaManual ? f.precioVenta : precio.toFixed(2),
          pesoUnitario:   (tarifa.peso * a * l).toFixed(3),
        };
      }
      return { ...f, lonas: lonasForm };
    });
  }

  function handleDimensionChange(campo, valor) {
    const { tipo, grapa, tacos, costeVulc } = confeccionRef.current;
    const pVentaManual = precioVentaManualRef.current;
    setForm(f => {
      const next = { ...f, [campo]: valor };
      if (opciones.tarifa && (campo === 'ancho' || campo === 'largo')) {
        const ancho = campo === 'ancho' ? valor : f.ancho;
        const largo = campo === 'largo' ? valor : f.largo;
        const a = parseFloat(ancho) / 1000 || 0;
        const l = parseFloat(largo) / 1000 || 0;
        const precio = calcPrecio(opciones.tarifa, ancho, largo, tipo, grapa, tacos, costeVulc);
        if (precio !== null) {
          next.precioUnitario = precio.toFixed(2);
          if (!pVentaManual) next.precioVenta = precio.toFixed(2);
          next.pesoUnitario   = (opciones.tarifa.peso * a * l).toFixed(3);
        }
      }
      return next;
    });
  }

  function recalcFromConfeccion(tipo, grapa, tacos) {
    if (!opciones.tarifa) return;
    const precio = calcPrecio(opciones.tarifa, form.ancho, form.largo, tipo, grapa, tacos, costeVulcanizadoMetro);
    if (precio !== null) {
      const pVentaManual = precioVentaManualRef.current;
      setForm(f => ({
        ...f,
        precioUnitario: precio.toFixed(2),
        ...(pVentaManual ? {} : { precioVenta: precio.toFixed(2) }),
      }));
    }
  }

  function handleTipoConfeccionChange(tipo) {
    setTipoConfeccion(tipo);
    if (tipo !== 'GRAPA') setGrapaId('');
    const grapa = tipo === 'GRAPA' ? grapaSeleccionada : null;
    recalcFromConfeccion(tipo, grapa, tacosConfigObj);
  }

  function handleGrapaChange(id) {
    setGrapaId(id);
    const grapa = modelosCompatibles.find(m => m.id === parseInt(id)) ?? null;
    recalcFromConfeccion(tipoConfeccion, grapa, tacosConfigObj);
  }

  function handleTacosConfirm(cfg) {
    setTacosConfigObj(cfg);
    recalcFromConfeccion(tipoConfeccion, grapaSeleccionada, cfg);
  }

  function handleQuitarTacos() {
    setTacosConfigObj(null);
    recalcFromConfeccion(tipoConfeccion, grapaSeleccionada, null);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError(null);
    setGuardando(true);

    const payload = {
      nombre:               form.nombre.trim(),
      tipo:                 form.tipo,
      unidad:               form.unidad,
      activo:               form.activo,
      descripcion:          form.descripcion || null,
      materialId:           form.materialId ?? null,
      espesor:              form.espesor              ? parseFloat(form.espesor) : null,
      ancho:                form.ancho                ? parseFloat(form.ancho)   : null,
      largo:                form.largo                ? parseFloat(form.largo)   : null,
      color:                form.color                || null,
      acabado:              form.acabado              || null,
      lonas:                opciones.tarifa?.lonas    ??
                            (form.lonas === 'null' ? null : form.lonas !== '' ? parseInt(form.lonas, 10) : null) ??
                            productoAEditar?.lonas   ?? null,
      precioUnitario:       parseFloat(form.precioUnitario) || 0,
      precioVenta:          parseFloat(form.precioVenta) || parseFloat(form.precioUnitario) || 0,
      ...(form.costoUnitario !== '' && { costoUnitario: parseFloat(form.costoUnitario) || 0 }),
      pesoUnitario:         parseFloat(form.pesoUnitario)   || 0,
      ...(form.unidadesVendidas !== '' && { unidadesVendidas: parseInt(form.unidadesVendidas, 10) || 0 }),
      referenciaFabricante: form.referenciaFabricante || null,
      subfamiliaId:         form.subfamiliaId ?? null,
      fabricanteId:         form.fabricanteId ?? null,
      tipoConfeccion:       tipoConfeccion,
      grapaId:              tipoConfeccion === 'GRAPA' && grapaSeleccionada ? grapaSeleccionada.id : null,
      tacosConfig:          tacosConfigObj ? JSON.stringify(tacosConfigObj) : null,
    };

    const url    = productoAEditar ? `/api/productos/${productoAEditar.id}` : '/api/productos';
    const method = productoAEditar ? 'PUT' : 'POST';

    try {
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        let errMsg = 'Error al guardar el producto';
        try { errMsg = (await res.json()).message || errMsg; } catch { /* respuesta no JSON */ }
        throw new Error(errMsg);
      }
      const saved = await res.json();

      if (!tarifaEncontrada && form.material) {
        fetch('/api/notificaciones', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            titulo: `Tarifa pendiente: ${form.material}${form.acabado ? ' ' + form.acabado : ''}${form.espesor ? ` ${form.espesor}mm` : ''}`,
            mensaje: `El producto "${payload.nombre}" fue creado sin precio automático porque no hay tarifa configurada. Añade el precio base en Tarifas m².`,
            tipo: 'PENDIENTE',
            url: '/configuracion/margenes',
          }),
        }).catch(() => {});
      }

      if (onGuardado) onGuardado(saved);
    } catch (err) {
      setError(err.message);
    } finally {
      setGuardando(false);
    }
  }

  const tieneTarifa  = tarifaEncontrada && opciones.tarifa;
  // Mostrar acabado si hay múltiples opciones distintas (incluyendo la opción vacía = estándar)
  const hayAcabados  = opciones.acabados.length > 1 || (opciones.acabados.length === 1 && opciones.acabados[0] !== '');
  // BANDA: producto clásico con material y dimensiones
  const esAccesorio  = form.tipo !== 'BANDA';
  const mostrarMaterial   = !esAccesorio;
  const mostrarDimensiones = !esAccesorio;

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      {/* Descripción (para accesorios / cordones) */}
      {esAccesorio && (
        <div className="form-control">
          <label className="label"><span className="label-text">Descripción</span></label>
          <textarea
            className="textarea textarea-bordered"
            rows={2}
            value={form.descripcion}
            onChange={e => setForm(f => ({ ...f, descripcion: e.target.value }))}
            placeholder="Descripción opcional del producto"
          />
        </div>
      )}

      {/* Activo */}
      <div className="form-control">
        <label className="label cursor-pointer justify-start gap-3">
          <input
            type="checkbox"
            className="toggle toggle-success toggle-sm"
            checked={form.activo}
            onChange={e => setForm(f => ({ ...f, activo: e.target.checked }))}
          />
          <span className="label-text">Producto activo</span>
        </label>
      </div>

      {/* Material (oculto para ACCESORIO) */}
      {mostrarMaterial && <div className="form-control">
        <label className="label"><span className="label-text font-medium">Material *</span></label>
        <div className="join">
          <select
            className="select select-bordered join-item flex-1"
            value={form.material}
            onChange={e => handleMaterialChange(e.target.value)}
            required
          >
            <option value="">— Selecciona material —</option>
            {opciones.materiales.map(m => <option key={m} value={m}>{m}</option>)}
          </select>
          {cargando && <span className="join-item btn btn-outline btn-disabled"><Loader2 className="w-4 h-4 animate-spin" /></span>}
        </div>
      </div>}

      {/* Espesor */}
      {mostrarMaterial && form.material && (
        <div className="form-control">
          <label className="label"><span className="label-text font-medium">Espesor (mm) *</span></label>
          {opciones.sinTarifas === true ? (
            <input
              type="number"
              min="0" step="0.5"
              value={form.espesor}
              onChange={e => setForm(f => ({ ...f, espesor: e.target.value }))}
              placeholder="Ej: 10"
              className="input input-bordered"
              required
            />
          ) : (
            <select
              className="select select-bordered"
              value={form.espesor}
              onChange={e => handleEspesorChange(e.target.value)}
              required
              disabled={cargando}
            >
              <option value="">{cargando ? '— Cargando espesores… —' : '— Selecciona espesor —'}</option>
              {opciones.espesores.map(e => <option key={e} value={e}>{e} mm</option>)}
            </select>
          )}
        </div>
      )}

      {/* Acabado — dropdown si la tarifa tiene opciones */}
      {mostrarMaterial && form.espesor && hayAcabados && (
        <div className="form-control">
          <label className="label"><span className="label-text font-medium">Acabado</span></label>
          <select
            className="select select-bordered"
            value={form.acabado}
            onChange={e => handleAcabadoChange(e.target.value)}
          >
            {opciones.acabados.includes('') && (
              <option value="">— Sin acabado —</option>
            )}
            {opciones.acabados.filter(a => a !== '').map(a => (
              <option key={a} value={a}>{a}</option>
            ))}
          </select>
        </div>
      )}

      {/* Acabado — texto libre cuando el material no tiene tarifas configuradas */}
      {mostrarMaterial && form.espesor && opciones.sinTarifas === true && (
        <div className="form-control">
          <label className="label"><span className="label-text font-medium">Acabado</span></label>
          <input
            type="text"
            value={form.acabado}
            onChange={e => setForm(f => ({ ...f, acabado: e.target.value }))}
            placeholder="Ej: NEGRA, VERDE, Estándar"
            className="input input-bordered"
          />
        </div>
      )}

      {/* Lonas — selector cuando hay múltiples variantes (ej: CARAMELO sin lona vs 1 lona) */}
      {mostrarMaterial && form.espesor && (opciones.lonasOpciones?.length ?? 0) > 1 && (
        <div className="form-control">
          <label className="label"><span className="label-text font-medium">Lonas</span></label>
          <select
            className="select select-bordered"
            value={form.lonas}
            onChange={e => handleLonasChange(e.target.value)}
          >
            <option value="">— Selecciona lonas —</option>
            {opciones.lonasOpciones.map(l => (
              <option key={l ?? 'none'} value={l === null ? 'null' : String(l)}>
                {l === null ? 'Sin lona' : `${l} lona${l !== 1 ? 's' : ''}`}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Color (solo si hay opciones, generalmente PVC) */}
      {mostrarMaterial && opciones.colores.length > 0 && (
        <div className="form-control">
          <label className="label"><span className="label-text font-medium">Color</span></label>
          <select
            className="select select-bordered"
            value={form.color}
            onChange={e => handleColorChange(e.target.value)}
          >
            <option value="">— Sin color específico —</option>
            {opciones.colores.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
      )}

      {/* Confección (grapa / vulcanizada / abierta) — solo para PVC */}
      {mostrarMaterial && form.espesor && form.material === 'PVC' && (
        <div className="form-control">
          <label className="label"><span className="label-text font-medium">Confección</span></label>
          <select
            className="select select-bordered"
            value={tipoConfeccion}
            onChange={e => handleTipoConfeccionChange(e.target.value)}
          >
            <option value="ABIERTA">Abierta (sin unión)</option>
            <option value="GRAPA">Con grapa</option>
            <option value="VULCANIZADA">Vulcanizada</option>
          </select>
        </div>
      )}

      {/* Modelo de grapa */}
      {mostrarMaterial && form.espesor && form.material === 'PVC' && tipoConfeccion === 'GRAPA' && (
        <div className="form-control">
          <label className="label"><span className="label-text font-medium">Modelo de grapa</span></label>
          {modelosCompatibles.length === 0 ? (
            <div className="alert alert-warning text-sm py-2">
              No hay grapas configuradas para {form.espesor}mm. Añádelas en Configuración → Grapas.
            </div>
          ) : (
            <select
              className="select select-bordered"
              value={grapaId || (modelosCompatibles[0]?.id ? String(modelosCompatibles[0].id) : '')}
              onChange={e => handleGrapaChange(e.target.value)}
            >
              {modelosCompatibles.map(m => (
                <option key={m.id} value={String(m.id)}>
                  {m.nombre} ({m.tipo}) — {m.precioPor100mm}€/100mm
                </option>
              ))}
            </select>
          )}
        </div>
      )}

      {/* Tacos — solo para PVC */}
      {mostrarMaterial && form.espesor && form.material === 'PVC' && (
        <div className="form-control">
          <label className="label"><span className="label-text font-medium">Tacos</span></label>
          {tacosConfigObj ? (
            <div className="flex items-center gap-2">
              <div className="flex-1 rounded bg-base-200 px-3 py-2 text-sm">
                Taco {tacosConfigObj.tipo} {tacosConfigObj.altura}mm · paso {tacosConfigObj.paso}mm ·{' '}
                <strong>+{tacosConfigObj.costeTacos?.toFixed(2)}€</strong>
              </div>
              <button type="button" className="btn btn-sm btn-ghost btn-circle" onClick={handleQuitarTacos}>✕</button>
            </div>
          ) : (
            <button type="button" className="btn btn-outline btn-sm w-fit" onClick={() => setMostrarModalTacos(true)}>
              + Añadir tacos
            </button>
          )}
        </div>
      )}

      {/* Ancho y Largo (oculto para ACCESORIO) */}
      {mostrarDimensiones && <div className="grid grid-cols-2 gap-3">
        <div className="form-control">
          <label className="label"><span className="label-text font-medium">Ancho (mm)</span></label>
          <input
            type="number" min="0" step="1"
            value={form.ancho}
            onChange={e => handleDimensionChange('ancho', e.target.value)}
            placeholder="Ej: 1000"
            className="input input-bordered"
          />
        </div>
        <div className="form-control">
          <label className="label"><span className="label-text font-medium">Largo (mm)</span></label>
          <input
            type="number" min="0" step="1"
            value={form.largo}
            onChange={e => handleDimensionChange('largo', e.target.value)}
            placeholder="Ej: 1000"
            className="input input-bordered"
          />
        </div>
      </div>}

      {/* Coste, Precio de venta y Peso */}
      <div className="form-control">
        <label className="label">
          <span className="label-text font-medium">Coste de producto (€)</span>
          {tieneTarifa && <span className="label-text-alt text-success text-xs">Auto ✓</span>}
        </label>
        <input
          type="number" min="0" step="0.01"
          value={form.precioUnitario}
          onChange={e => setForm(f => ({ ...f, precioUnitario: e.target.value }))}
          placeholder="0.00"
          className={`input input-bordered ${tieneTarifa ? 'input-success' : ''}`}
        />
      </div>
      <div className="form-control">
        <label className="label">
          <span className="label-text font-medium">Precio de venta a fabricante (€)</span>
          {tieneTarifa && !precioVentaManual && <span className="label-text-alt text-success text-xs">= Coste ✓</span>}
        </label>
        <input
          type="number" min="0" step="0.01"
          value={form.precioVenta}
          onChange={e => {
            setPrecioVentaManual(true);
            setForm(f => ({ ...f, precioVenta: e.target.value }));
          }}
          placeholder="0.00"
          className={`input input-bordered ${tieneTarifa && !precioVentaManual ? 'input-success' : ''}`}
        />
      </div>
      <div className="form-control">
        <label className="label">
          <span className="label-text font-medium">Unidades vendidas</span>
        </label>
        <input
          type="number" min="0" step="1"
          value={form.unidadesVendidas}
          onChange={e => setForm(f => ({ ...f, unidadesVendidas: e.target.value }))}
          placeholder="0"
          className="input input-bordered"
        />
      </div>
      <div className="form-control">
        <label className="label">
          <span className="label-text font-medium">Peso (kg)</span>
          {tieneTarifa && <span className="label-text-alt text-success text-xs">Auto ✓</span>}
        </label>
        <input
          type="number" min="0" step="0.001"
          value={form.pesoUnitario}
          onChange={e => setForm(f => ({ ...f, pesoUnitario: e.target.value }))}
          placeholder="0.000"
          className={`input input-bordered ${tieneTarifa ? 'input-success' : ''}`}
        />
      </div>

      {/* Familia / Subfamilia */}
      <div className="form-control">
        <label className="label">
          <span className="label-text font-medium">Familia / Subfamilia</span>
          {esAccesorio && <span className="label-text-alt text-info text-xs">Sin material ni dimensiones</span>}
        </label>
        <SelectorFamiliaSubfamilia
          value={form.subfamiliaId}
          onChange={id => setForm(f => ({ ...f, subfamiliaId: id }))}
          sugerirFamiliaId={familiaIdSugerida}
        />
      </div>

      {/* Fabricante */}
      <div className="form-control">
        <label className="label"><span className="label-text">Fabricante</span></label>
        <SelectorFabricante
          fabricantes={fabricantes}
          value={form.fabricanteId}
          onChange={id => setForm(f => ({ ...f, fabricanteId: id }))}
        />
      </div>

      {/* Referencia fabricante */}
      <div className="form-control">
        <label className="label"><span className="label-text">Ref. fabricante</span></label>
        <input
          type="text"
          value={form.referenciaFabricante}
          onChange={e => setForm(f => ({ ...f, referenciaFabricante: e.target.value }))}
          placeholder="Opcional"
          className="input input-bordered"
        />
      </div>

      {/* Nombre adicional (sufijo libre) */}
      <div className="form-control">
        <label className="label"><span className="label-text">Nombre adicional</span></label>
        <input
          type="text"
          value={nombreAdicional}
          onChange={e => setNombreAdicional(e.target.value)}
          placeholder="Ej: RECTANGULAR, CUADRADO… (opcional)"
          className="input input-bordered"
        />
      </div>

      {/* Nombre del producto — auto-generado, editable */}
      <div className="form-control">
        <label className="label">
          <span className="label-text font-medium">Nombre del producto *</span>
          {!nombreManual && <span className="label-text-alt text-info text-xs">Auto ✓</span>}
        </label>
        <input
          type="text"
          value={form.nombre}
          onChange={e => {
            setNombreManual(true);
            setForm(f => ({ ...f, nombre: e.target.value }));
          }}
          placeholder="Se genera automáticamente"
          className={`input input-bordered ${!nombreManual ? 'input-info' : ''}`}
          required
        />
        {nombreManual && (
          <button
            type="button"
            className="btn btn-ghost btn-xs mt-1 w-fit"
            onClick={() => setNombreManual(false)}
          >
            ↺ Regenerar automáticamente
          </button>
        )}
      </div>

      {/* Alerta de posibles duplicados */}
      {!productoAEditar && duplicados.length > 0 && (
        <div className="alert alert-warning text-sm flex-col items-start gap-1">
          <p className="font-semibold">⚠️ Posibles productos duplicados ({duplicados.length}):</p>
          <ul className="list-disc list-inside text-xs space-y-0.5">
            {duplicados.map(d => (
              <li key={d.id}><strong>{d.nombre}</strong></li>
            ))}
          </ul>
          <p className="text-xs opacity-70">Comprueba que no estás creando un producto que ya existe.</p>
        </div>
      )}

      {/* Aviso si no hay tarifa — no mostrar mientras hay selectors pendientes */}
      {mostrarMaterial && form.material && form.espesor && !tieneTarifa && !cargando &&
       (opciones.lonasOpciones?.length ?? 0) <= 1 && !hayAcabados && opciones.colores.length === 0 && (
        <div className="alert alert-warning text-sm">
          No hay tarifa para <strong>{form.material}{form.acabado ? ' ' + form.acabado : ''} {form.espesor}mm</strong>. El precio se pondrá manualmente.
        </div>
      )}

      {error && <div className="alert alert-error text-sm">{error}</div>}

      <div className="modal-action mt-2">
        {onCancelar && <button type="button" onClick={onCancelar} className="btn">Cancelar</button>}
        <button type="submit" className="btn btn-primary" disabled={guardando}>
          {guardando ? <span className="loading loading-spinner loading-xs" /> : <Package className="w-4 h-4" />}
          {productoAEditar ? 'Guardar cambios' : 'Crear producto'}
        </button>
      </div>

      <ModalConfiguracionTacos
        isOpen={mostrarModalTacos}
        onClose={() => setMostrarModalTacos(false)}
        onConfirm={handleTacosConfirm}
        anchoBanda={form.ancho ? String(form.ancho) : ''}
        largoBanda={form.largo ? String(form.largo) : ''}
      />
    </form>
  );
}
