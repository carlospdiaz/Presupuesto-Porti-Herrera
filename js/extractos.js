/* ============================================================
   BLOQUE 10 · ANÁLISIS DE EXTRACTOS DE TARJETA DE CRÉDITO
   - Lee el PDF del extracto en el navegador con pdf.js (se carga solo al usarlo).
     El PDF y su contraseña NO se guardan ni se suben: solo los movimientos extraídos.
   - Interpreta el formato DAVIbank: resumen (pagos, cupo, detalle del pago total)
     y movimientos (pagos, compras del periodo, otros cargos, periodos anteriores).
   - Clasifica cada gasto: primero por las reglas que ustedes van enseñando
     (comercio → categoría), luego por palabras clave sugeridas.
   - Todos los totales salen de columnas tipadas + bincount (Motor).
   ============================================================ */
const Extractos = (() => {
  const { esc, dinero, miles } = UI;
  const PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';
  const SIN = 'Sin clasificar', PAGOS = 'Pagos y abonos', INTERESES = 'Intereses y comisiones';
  const GRIS = 'var(--c-gris)';

  /* ---------- 10.1 Categorías sugeridas (color fijo por categoría, máx. 8 colores) ----------
     Los colores son variables CSS (styles.css) para que se ajusten en modo claro y oscuro. */
  const CATS_BASE = [
    ['Transporte', 'var(--c-azul)'], ['Comida y domicilios', 'var(--c-naranja)'], ['Mercado y supermercado', 'var(--c-verde)'],
    ['Shopping', 'var(--c-amarillo)'], ['Suscripciones', 'var(--c-rosa)'], ['Salud y farmacia', 'var(--c-verde2)'],
    ['Viajes y trámites', 'var(--c-violeta)'], ['Hogar y ferretería', 'var(--c-rojo)'],
    ['Compras varias'], ['Entretenimiento y salidas'], ['Educación'], [INTERESES], [SIN], [PAGOS],
  ];
  const COLOR = new Map(CATS_BASE.filter((c) => c[1]).map(([n, c]) => [n, c]));

  /* Palabras clave sugeridas (el orden importa: lo más específico primero) */
  const REGLAS_BASE = [
    [/GRACIAS POR SU PAGO|\bABONO\b/, PAGOS],
    [/SEGURO|INTERES|CUOTA DE MANEJO|COMISION|REINTEGRO|\bGMF\b/, INTERESES],
    [/DIDI FOOD|UBER ?EATS|RAPPI|IFOOD|DOMICILIO|CREPES|WAFFLES|DUNKIN|TOSTA|\bCAFE\b|\bPAN\b|PANADERIA|RESTAURANTE|BURGER|MC ?DONALDS|\bKFC\b|PIZZA|STARBUCKS|JUAN VALDEZ|FRISBY|EL CORRAL|OXXO|SUBWAY|PRESTO|BUFFALO/, 'Comida y domicilios'],
    [/RIDE|UBER|CABIFY|DIDI|PEAJE|\bEDS\b|TERPEL|PRIMAX|BIOMAX|TEXACO|PARQUEADERO|PARKING|TRANSMILENIO|TULLAVE|INDRIVE|\bTAXI/, 'Transporte'],
    [/NETFLIX|SPOTIFY|DISNEY|\bHBO|PRIME VIDEO|APPLE\.COM|ICLOUD|GOOGLE|YOUTUBE|OPENAI|CHATGPT|ANTHROPIC|CLAUDE|PARAMOUNT|CRUNCHYROLL|DEEZER|SMART ?FIT|BODYTECH|STAR\+/, 'Suscripciones'],
    [/FARMATODO|CRUZ VERDE|LOCATEL|DROGUERIA|FARMACIA|COLSUBSIDIO|CLINICA|ODONTO|LABORATORIO|OPTICA/, 'Salud y farmacia'],
    [/HOMECENTER|SODIMAC|\bEASY\b|IKEA|TUGO|FERRETERIA|CONSTRUCTOR/, 'Hogar y ferretería'],
    [/AMAZON|FALABELLA|ZARA|H&M|MERCADO ?LIBRE|ALKOSTO|KTRONIX|ARTURO CALLE|TEMU|SHEIN|ADIDAS|NIKE|STUDIO F|KOAJ|MINISO|DOLLARCITY|PANAMERICANA|DECATHLON/, 'Shopping'],
    [/JUMBO|CARULLA|EXITO|\bD1\b|\bARA\b|OLIMPICA|ISIMO|MAKRO|PRICESMART|SURTIMAX|FRUVER|MERCADO|SUPERMERCADO/, 'Mercado y supermercado'],
    [/AVIANCA|LATAM|WINGO|JETSMART|HOTEL|AIRBNB|BOOKING|DESPEGAR|EMBASSY|MRVFEE|PASAPORTE|CANCILLERIA|REGISTRADURIA/, 'Viajes y trámites'],
    [/CINE|PROCINAL|TUBOLETA|ETICKET|\bBAR\b|DISCOTECA|TEATRO/, 'Entretenimiento y salidas'],
    [/UNIVERSIDAD|COLEGIO|CURSO|UDEMY|PLATZI|COURSERA|LIBRERIA/, 'Educación'],
  ];

  const normal = (s) => String(s || '').toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  /* Clave del comercio: quita códigos de transacción y números (AMAZON MKTPL*5Q5U62XA1 → AMAZON MKTPL) */
  function claveComercio(desc) {
    return normal(desc).replace(/\*[A-Z0-9]*\d[A-Z0-9]*/g, '').replace(/\b\d[\d-]*\b/g, '')
      .replace(/[^A-Z0-9&*. ]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function categorias() {
    const propias = Datos.get().catExtracto.map((c) => c.nombre).sort((a, b) => a.localeCompare(b));
    const base = CATS_BASE.map((c) => c[0]);
    return [...base.slice(0, -2), ...propias.filter((n) => !base.includes(n)), SIN, PAGOS];
  }
  const reglas = () => new Map(Datos.get().reglasExtracto.map((r) => [r.id.slice(2), r.cat]));

  function categoriaAuto(desc, seccion, mapa = reglas()) {
    if (seccion === 'pago') return PAGOS;
    if (seccion === 'interes') return INTERESES;
    if (!desc) return SIN;
    const aprendida = mapa.get(claveComercio(desc));
    if (aprendida) return aprendida;
    const D = normal(desc);
    for (const [rx, cat] of REGLAS_BASE) if (rx.test(D)) return cat;
    return SIN;
  }

  /* ---------- 10.2 Lector de PDF (pdf.js) ---------- */
  let cargaPdfJs = null;
  function cargarPdfJs() {
    const lib = () => window.pdfjsLib || window['pdfjs-dist/build/pdf'];
    if (lib()) return Promise.resolve(lib());
    return (cargaPdfJs ||= new Promise((ok, mal) => {
      const s = document.createElement('script');
      s.src = PDFJS + 'pdf.min.js';
      s.onload = () => { lib().GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.js'; ok(lib()); };
      s.onerror = () => { cargaPdfJs = null; mal(new Error('No se pudo cargar el lector de PDF (¿sin internet?)')); };
      document.head.appendChild(s);
    }));
  }

  /* Agrupa los fragmentos de texto en líneas (misma altura) ordenadas de izquierda a derecha */
  function agruparLineas(items, pag, ancho) {
    const it = items.filter((i) => i.str && i.str.trim())
      .map((i) => ({ x: i.transform[4], y: i.transform[5], s: i.str.normalize('NFC').trim() }))
      .sort((a, b) => b.y - a.y || a.x - b.x);
    const lineas = [];
    for (const p of it) {
      const l = lineas[lineas.length - 1];
      if (l && Math.abs(l.y - p.y) <= 2) l.partes.push(p); else lineas.push({ y: p.y, pag, ancho, partes: [p] });
    }
    for (const l of lineas) {
      l.partes.sort((a, b) => a.x - b.x);
      l.texto = l.partes.map((p) => p.s).join(' ').replace(/\s+/g, ' ').trim();
    }
    return lineas;
  }

  async function leerPdf(archivo, clave) {
    const lib = await cargarPdfJs();
    let doc;
    try { doc = await lib.getDocument({ data: new Uint8Array(await archivo.arrayBuffer()), password: clave }).promise; }
    catch (e) {
      if (e?.name === 'PasswordException') throw new Error(clave ? 'contraseña incorrecta' : 'el PDF tiene contraseña: escríbela arriba');
      throw e;
    }
    const lineas = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const pag = await doc.getPage(n);
      lineas.push(...agruparLineas((await pag.getTextContent()).items, n, pag.view[2]));
    }
    doc.destroy();
    return lineas;
  }

  /* ---------- 10.3 Interpretación del extracto DAVIbank ---------- */
  const MES = { ene: 1, feb: 2, mar: 3, abr: 4, may: 5, jun: 6, jul: 7, ago: 8, sep: 9, set: 9, oct: 10, nov: 11, dic: 12 };
  const num = (s) => +String(s).replace(/[$\s.]/g, '').replace(',', '.') || 0;
  const fechaTxt = (d, m, a) => `${a}-${String(MES[m.toLowerCase().slice(0, 3)] || 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const fechaDMA = (s) => `${s.slice(6, 10)}-${s.slice(3, 5)}-${s.slice(0, 2)}`;
  const RX_COMPRA = /^(\d{2}\/\d{2}\/\d{4})\s+(\d{3,})\s*(.*?)\s*\$\s*(-?[\d.]+)\s+(\d+)\/(\d+)\s+\$\s*(-?[\d.]+)\s+\$\s*(-?[\d.]+)\s+([\d,]+%)\s+([\d,]+%)$/;
  const RX_PAGO = /^(\d{2}\/\d{2}\/\d{4})\s+(.+?)\s+\$\s*(-?[\d.]+)\s+\$\s*(-?[\d.]+)\s+\$\s*(-?[\d.]+)\s+\$\s*(-?[\d.]+)\s+\$\s*(-?[\d.]+)$/;
  const RX_CARGO = /^(\d{2}\/\d{2}\/\d{4})\s+(.+?)\s+\$\s*(-?[\d.]+)$/;

  function parsear(lineas) {
    const texto = lineas.map((l) => l.texto).join('\n');
    const x = { contrato: (texto.match(/Contrato No:[^\d\n]*(\d{8,})/) || [])[1] || '' };
    const per = texto.match(/(\d{1,2}) (\w{3})\.? (\d{4}) al (\d{1,2}) (\w{3})\.? (\d{4})/);
    x.periodo = per ? { ini: fechaTxt(per[1], per[2], per[3]), fin: fechaTxt(per[4], per[5], per[6]) } : null;
    const pago = texto.match(/(\d{1,2}) (\w{3})\.? (\d{4})\s+\$\s*(-?[\d.]+)\s+\$\s*(-?[\d.]+)\s+\$\s*(-?[\d.]+)/);
    if (pago) Object.assign(x, { fechaPago: fechaTxt(pago[1], pago[2], pago[3]), pagoMinimo: num(pago[4]), pagoMinimoAlterno: num(pago[5]), pagoTotal: num(pago[6]) });
    const iCupo = lineas.findIndex((l) => /Cupo disponible/.test(l.texto) && /Cupo total/.test(l.texto));
    const lc = iCupo >= 0 && lineas.slice(iCupo + 1, iCupo + 4).find((l) => (l.texto.match(/\$/g) || []).length >= 4);
    const mc = lc ? [...lc.texto.matchAll(/\$\s*(-?[\d.]+)/g)].map((m) => num(m[1])) : [];
    x.cupo = { disponible: mc[0] || 0, total: mc[1] || 0 };
    x.estado = ((texto.match(/Estado:\s*([^\n]+)/) || [])[1] || '').trim();
    x.programa = /Tus Millas|lifemiles/i.test(texto) ? 'LifeMiles' : /Cencosud/i.test(texto) ? 'Cencosud' : '';

    // Detalle del pago: columna izquierda = pago mínimo, derecha = pago total.
    // Si una etiqueta trae su valor en la línea siguiente ("+ Otros cargos" … "$ 4.390"), se unen.
    x.detalle = { min: [], total: [] };
    const iDet = lineas.findIndex((l) => /Detalle de pago/.test(l.texto));
    const pendiente = { min: null, total: null };
    for (let i = iDet + 1; iDet >= 0 && i < lineas.length && lineas[i].pag === lineas[iDet].pag; i++) {
      const l = lineas[i];
      if (/Informamos|Tus Puntos|Tus Millas/.test(l.texto)) break;
      for (const [lado, partes] of [['min', l.partes.filter((p) => p.x < l.ancho * 0.5)], ['total', l.partes.filter((p) => p.x >= l.ancho * 0.5)]]) {
        const t = partes.map((p) => p.s).join(' ').replace(/\s+/g, ' ').trim();
        let m;
        if ((m = t.match(/^([+\-=])\s*(.+?)\s*\$\s*(-?[\d.]+)/))) { x.detalle[lado].push({ signo: m[1], nombre: m[2].trim(), valor: num(m[3]) }); pendiente[lado] = null; }
        else if ((m = t.match(/^([+\-=])\s*([^$(]+)$/))) pendiente[lado] = { signo: m[1], nombre: m[2].trim() };
        else if ((m = t.match(/^\$\s*(-?[\d.]+)$/)) && pendiente[lado]) { x.detalle[lado].push({ ...pendiente[lado], valor: num(m[1]) }); pendiente[lado] = null; }
      }
    }

    // Movimientos
    const movs = [];
    let sec = null, plastico = '';
    for (const { texto: t } of lineas) {
      if (/Tus pagos y abonos/.test(t)) { sec = 'pago'; continue; }
      if (/Transacciones del periodo facturado/.test(t)) { sec = 'compra'; continue; }
      if (/Transacciones de periodos anteriores/.test(t)) { sec = 'anterior'; continue; }
      if (/^Otros cargos$/.test(t)) { sec = 'cargo'; continue; }
      if (/Para pagar tu tarjeta|Para tener en cuenta/.test(t)) { sec = null; continue; }
      if (!sec) continue;
      let m;
      if ((m = t.match(/TRM:\s*([\d.,]+)/)) && movs.length) { movs[movs.length - 1].trm = m[1]; continue; }
      if (sec === 'pago' && (m = t.match(RX_PAGO))) {
        movs.push({ seccion: 'pago', fecha: fechaDMA(m[1]), descripcion: m[2].trim(), valor: num(m[7]), cuota: 1, cuotas: 1, capital: num(m[7]), pendiente: 0 });
      } else if ((sec === 'compra' || sec === 'anterior') && (m = t.match(RX_COMPRA))) {
        // Una compra 1/1 listada en "periodos anteriores" llegó tarde: el banco la cobra en este corte
        const tardia = sec === 'anterior' && +m[6] === 1;
        movs.push({ seccion: tardia ? 'compra' : sec, tardia, fecha: fechaDMA(m[1]), comprobante: m[2], descripcion: m[3].trim(), valor: num(m[4]),
          cuota: +m[5], cuotas: +m[6], capital: num(m[7]), pendiente: num(m[8]), tasaMV: m[9], tasaEA: m[10], plastico });
      } else if ((sec === 'compra' || sec === 'anterior') && (m = t.match(/^(\d{4})\s+([A-ZÁÉÍÓÚÑ][A-ZÁÉÍÓÚÑ .]+)$/))) {
        plastico = `··${m[1]} ${m[2].trim()}`;
      } else if (sec === 'cargo' && (m = t.match(RX_CARGO))) {
        movs.push({ seccion: 'cargo', fecha: fechaDMA(m[1]), descripcion: m[2].trim(), valor: num(m[3]), cuota: 1, cuotas: 1, capital: num(m[3]), pendiente: 0 });
      }
    }
    // Intereses del periodo (no vienen como línea): movimiento sintético
    for (const nombre of ['Intereses corrientes', 'Intereses de mora']) {
      const v = (x.detalle.total.find((d) => d.nombre === nombre) || {}).valor || 0;
      if (v && x.periodo) movs.push({ seccion: 'interes', fecha: x.periodo.fin, descripcion: nombre.toUpperCase(), valor: v, cuota: 1, cuotas: 1, capital: v, pendiente: 0 });
    }
    // ¿Cuadra con el banco? suma de compras del periodo vs "Valor transacciones del periodo"
    const esperado = (x.detalle.total.find((d) => /transacciones del periodo/i.test(d.nombre)) || {}).valor;
    x.comprasLeidas = movs.filter((m) => m.seccion === 'compra').reduce((s, m) => s + m.valor, 0);
    x.comprasBanco = esperado ?? null;
    x.cuadra = esperado === undefined ? null : Math.abs(esperado - x.comprasLeidas) < 1;
    return { extracto: x, movs };
  }

  /* ---------- 10.4 Guardar (respetando lo que ya clasificaron) ---------- */
  function guardar({ extracto: x, movs }, archivo) {
    const db = Datos.get();
    x.id = `x:${x.contrato}|${x.periodo.fin}`;
    x.archivo = archivo;
    const previos = new Map(db.movTarjeta.filter((m) => m.extracto === x.id).map((m) => [m.id, m]));
    const vistos = new Map(), mapa = reglas();
    const filas = movs.map((m) => {
      const base = `mt:${x.contrato}|${m.fecha}|${m.comprobante || m.seccion}|${m.valor}`;
      const k = (vistos.get(base) || 0) + 1; vistos.set(base, k);
      const id = `${base}|${k}`, previo = previos.get(id);
      previos.delete(id);
      return { ...m, id, extracto: x.id,
        cat: previo?.cat || categoriaAuto(m.descripcion, m.seccion, mapa),
        catManual: previo?.catManual || false, detalle: previo?.detalle || '' };
    });
    Datos.guardarVarios('extractos', [x]);
    Datos.guardarVarios('movTarjeta', filas);
    if (previos.size) Datos.eliminarVarios('movTarjeta', [...previos.keys()]);
    return { x, n: filas.length };
  }

  let clavePdf = '';                                   // solo en memoria mientras la app está abierta
  async function importar(archivos) {
    const campo = document.getElementById('ext-clave');
    if (campo?.value) clavePdf = campo.value;
    const msgs = [];
    let ultimo = null;
    UI.aviso('Leyendo extracto…');
    for (const a of archivos) {
      try {
        const p = parsear(await leerPdf(a, clavePdf));
        if (!p.extracto.contrato || !p.extracto.periodo) throw new Error('no parece un extracto de tarjeta DAVIbank');
        const { x, n } = guardar(p, a.name);
        ultimo = x;
        msgs.push(`${alias(x)}: ${n} movimientos${x.cuadra === false ? ' ⚠ no cuadra con el banco' : x.cuadra ? ' ✓ cuadra' : ''}`);
      } catch (e) { console.error(e); msgs.push(`${a.name}: ${e.message}`); }
    }
    if (ultimo) estado().corte = ultimo.periodo.fin.slice(0, 7);
    App.render();
    UI.aviso(msgs.join(' · '));
  }

  /* ---------- 10.5 Clasificar, renombrar, categorías ---------- */
  function categorizar(id, cat) {
    if (cat === '__nueva') {
      const nombre = (prompt('Nombre de la nueva categoría') || '').trim();
      if (!nombre || !agregarCategoria(nombre)) { App.render(); return; }
      cat = categorias().find((c) => c.toLowerCase() === nombre.toLowerCase());
    }
    const db = Datos.get(), mov = db.movTarjeta.find((m) => m.id === id);
    if (!mov) return;
    const k = mov.descripcion ? claveComercio(mov.descripcion) : '';
    const cambios = new Map([[id, { cat, catManual: true }]]);
    if (k) {                                           // aprende: mismo comercio → misma categoría
      for (const m of db.movTarjeta) if (m.id !== id && !m.catManual && m.cat !== cat && m.descripcion && claveComercio(m.descripcion) === k) cambios.set(m.id, { cat });
      Datos.guardarVarios('reglasExtracto', [{ id: 'r:' + k, cat }]);
    }
    Datos.actualizarVarios('movTarjeta', cambios);
    App.render();
    UI.aviso(cambios.size > 1 ? `Listo. También clasifiqué ${cambios.size - 1} movimientos más de ${k}` : 'Clasificado');
  }
  function agregarCategoria(nombre) {
    nombre = nombre.trim().replace(/\s+/g, ' ');
    if (!nombre) return false;
    if (categorias().some((c) => c.toLowerCase() === nombre.toLowerCase())) { UI.aviso('Esa categoría ya existe'); return true; }
    Datos.agregar('catExtracto', { id: 'ce:' + nombre.toLowerCase(), nombre });
    UI.aviso(`Categoría “${nombre}” agregada`);
    return true;
  }
  function borrarCategoria(nombre) {
    const db = Datos.get(), c = db.catExtracto.find((x) => x.nombre === nombre);
    if (!c || !confirm(`¿Borrar la categoría “${nombre}”? Sus movimientos quedan como “${SIN}”.`)) return;
    const cambios = new Map(db.movTarjeta.filter((m) => m.cat === nombre).map((m) => [m.id, { cat: SIN, catManual: false }]));
    if (cambios.size) Datos.actualizarVarios('movTarjeta', cambios);
    const r = db.reglasExtracto.filter((x) => x.cat === nombre).map((x) => x.id);
    if (r.length) Datos.eliminarVarios('reglasExtracto', r);
    Datos.eliminar('catExtracto', c.id);
    App.render();
  }
  function ponerDetalle(id, txt) { Datos.actualizar('movTarjeta', id, { detalle: txt.trim() }); }
  function borrarExtracto(id) {
    const db = Datos.get(), x = db.extractos.find((e) => e.id === id);
    if (!x || !confirm(`¿Quitar el extracto ${alias(x)} de ${Motor.nombrePeriodo(Motor.ymAPeriodo(x.periodo.fin.slice(0, 7)))}? Se borran sus movimientos (las reglas aprendidas se conservan).`)) return;
    Datos.eliminarVarios('movTarjeta', db.movTarjeta.filter((m) => m.extracto === id).map((m) => m.id));
    Datos.eliminar('extractos', id);
    estado().corte = null;
    App.render();
  }

  /* ---------- 10.6 Índice columnar (vectorizado, cacheado por revisión) ---------- */
  const SEC = { compra: 0, anterior: 1, cargo: 2, interes: 3, pago: 4 };
  let cache = null;
  function indice() {
    const rev = Datos.rev();
    if (cache && cache.rev === rev) return cache;
    const db = Datos.get(), M = db.movTarjeta, n = M.length;
    const cats = categorias(), dicCat = new Map(cats.map((c, i) => [c, i]));
    const dicExt = new Map(db.extractos.map((x, i) => [x.id, i]));
    const dicCom = new Map(), dicPla = new Map();
    const codigo = (dic, v) => { let c = dic.get(v); if (c === undefined) { c = dic.size; dic.set(v, c); } return c; };
    const I = {
      rev, n, M, cats, extractos: db.extractos,
      fnum: new Int32Array(n), per: new Int32Array(n), corte: new Int32Array(n), ext: new Int32Array(n),
      sec: new Uint8Array(n), cat: new Uint16Array(n), com: new Uint16Array(n), pla: new Uint16Array(n),
      cuotas: new Uint16Array(n), val: new Float64Array(n), cap: new Float64Array(n), pend: new Float64Array(n),
      wCompra: new Float64Array(n), wCuota: new Float64Array(n),
    };
    for (let i = 0; i < n; i++) {
      const m = M[i], e = dicExt.get(m.extracto) ?? -1, s = SEC[m.seccion] ?? 0;
      I.fnum[i] = Motor.aFnum(m.fecha); I.per[i] = Motor.periodoDe(m.fecha); I.ext[i] = e;
      I.corte[i] = e >= 0 ? Motor.ymAPeriodo(db.extractos[e].periodo.fin.slice(0, 7)) : -1;
      I.sec[i] = s; I.cat[i] = codigo(dicCat, m.cat || SIN);
      I.com[i] = codigo(dicCom, m.descripcion ? claveComercio(m.descripcion) : '(sin descripción del banco)');
      I.pla[i] = codigo(dicPla, m.plastico || '');
      I.cuotas[i] = m.cuotas || 1; I.val[i] = +m.valor || 0; I.cap[i] = +m.capital || 0; I.pend[i] = +m.pendiente || 0;
      const gasto = s !== SEC.pago && m.cat !== PAGOS;
      // Valor de la compra: lo comprado en el periodo + cargos e intereses
      I.wCompra[i] = gasto && (s === SEC.compra || s === SEC.cargo || s === SEC.interes) ? I.val[i] : 0;
      // Cuota facturada: lo que el banco cobra este mes (incluye cuotas de compras diferidas anteriores)
      I.wCuota[i] = !gasto ? 0 : s === SEC.compra ? I.cap[i] : s === SEC.anterior ? (I.cuotas[i] > 1 ? I.cap[i] : 0) : I.val[i];
    }
    I.cats = [...dicCat.keys()];
    I.comercios = [...dicCom.keys()];
    I.plasticos = [...dicPla.keys()];
    cache = I;
    return I;
  }
  const pesos = (I, medida) => (medida === 'cuota' ? I.wCuota : I.wCompra);
  function noCero(w, mascara) {
    const m = new Uint8Array(w.length);
    for (let i = 0; i < w.length; i++) m[i] = mascara[i] && w[i] !== 0 ? 1 : 0;
    return m;
  }
  /* Totales por categoría para una máscara (un bincount para el valor y otro para el conteo) */
  function porCategoria(I, mascara, w) {
    const nC = I.cats.length, m = noCero(w, mascara);
    return { total: Motor.bincount(I.cat, w, nC, m), conteo: Motor.bincount(I.cat, new Float64Array(I.n).fill(1), nC, m), suma: Motor.suma(w, m) };
  }

  /* ---------- 10.7 Gráfico de dona (máx. 8 colores; el resto se agrupa en "Otras") ---------- */
  function arco(c, R, r, a0, a1) {
    if (a1 - a0 >= 2 * Math.PI - 1e-6) a1 = a0 + 2 * Math.PI - 1e-4;
    const g = a1 - a0 > Math.PI ? 1 : 0, p = (rad, a) => `${(c + rad * Math.cos(a)).toFixed(2)},${(c + rad * Math.sin(a)).toFixed(2)}`;
    return `M${p(R, a0)}A${R},${R} 0 ${g} 1 ${p(R, a1)}L${p(r, a1)}A${r},${r} 0 ${g} 0 ${p(r, a0)}Z`;
  }
  function dona(cats, total, conteo, etiqueta = 'gastado') {
    const filas = [], otras = { nombre: 'Otras', valor: 0, n: 0, color: GRIS, miembros: [] };
    cats.forEach((nombre, c) => {
      if (total[c] <= 0) return;
      if (COLOR.has(nombre)) filas.push({ nombre, valor: total[c], n: conteo[c], color: COLOR.get(nombre) });
      else { otras.valor += total[c]; otras.n += conteo[c]; otras.miembros.push(`${nombre}: ${dinero(total[c])}`); }
    });
    filas.sort((a, b) => b.valor - a.valor);
    if (otras.valor > 0) filas.push(otras);
    const suma = filas.reduce((s, f) => s + f.valor, 0);
    if (!suma) return '<p class="vacio">No hay gastos para mostrar.</p>';
    const tam = 220, c = tam / 2, R = c - 2, r = R * 0.6;
    let a = -Math.PI / 2;
    const segs = filas.map((f) => {
      const a1 = a + (f.valor / suma) * 2 * Math.PI, d = arco(c, R, r, a, a1);
      a = a1;
      const t = UI.tip(f.nombre, [{ c: f.color, n: `${Math.round((f.valor / suma) * 1000) / 10}% · ${f.n} mov.`, v: dinero(f.valor) },
        ...f.miembros?.map((x) => ({ n: x, v: '' })) || []]);
      f.tip = t;
      return `<path class="seg" d="${d}" style="fill:${f.color}" data-tip="${t}" tabindex="0"/>`;
    }).join('');
    const leyenda = filas.map((f) => `<div class="dfila" data-tip="${f.tip}" tabindex="0"><i style="background:${f.color}"></i>
      <span>${esc(f.nombre)}</span><b>${dinero(f.valor)}</b><small>${Math.round((f.valor / suma) * 100)}%</small></div>`).join('');
    return `<div class="dona">
      <svg viewBox="0 0 ${tam} ${tam}" width="${tam}" height="${tam}" role="img" aria-label="Gastos por categoría">${segs}
        <text class="dc1" x="${c}" y="${c - 6}">${dinero(suma)}</text><text class="dc2" x="${c}" y="${c + 16}">${etiqueta}</text></svg>
      <div class="dleyenda">${leyenda}</div></div>`;
  }

  /* ---------- 10.8 Vista ---------- */
  function estado() {
    const st = Vistas.st;
    if (!st.ext) st.ext = { corte: null, tarjeta: '', medida: 'compra', soloSin: false };
    return st.ext;
  }
  const alias = (x) => `${x.programa || 'Tarjeta'} ··${x.contrato.slice(-4)}`;
  const nombreCorte = (ym) => Motor.nombrePeriodo(Motor.ymAPeriodo(ym));
  const diasHasta = (iso) => Math.round((new Date(iso) - new Date(Motor.hoyIso())) / 864e5);
  const SEC_TXT = { compra: 'Compra', anterior: 'Cuota de compra anterior', cargo: 'Cargo del banco', interes: 'Intereses', pago: 'Pago' };

  function resumenTarjeta(x) {
    const usado = x.cupo.total - x.cupo.disponible, d = diasHasta(x.fechaPago);
    const filas = x.detalle.total.map((f) => `<div class="dt ${f.signo === '=' ? 'tot' : ''}"><span>${f.signo} ${esc(f.nombre)}</span><b>${dinero(f.valor)}</b></div>`).join('');
    return `<div class="tarjeta ext-tarjeta">
      <div class="entre"><div><h2 style="margin:0">${esc(alias(x))}</h2>
        <span class="sub">Periodo ${UI.fecha(x.periodo.ini)} – ${UI.fecha(x.periodo.fin)} · ${esc(x.estado || '')}</span></div>
        <button class="btn mini peligro" data-accion="ext-borrar" data-id="${esc(x.id)}" aria-label="Quitar extracto">Quitar</button></div>
      <div class="ext-pagos">
        <div><span class="et">Fecha límite</span><b>${UI.fecha(x.fechaPago)}</b><small class="${d < 0 ? 'neg' : d <= 5 ? 'estado alerta' : ''}">${d < 0 ? `vencida hace ${-d} días` : d === 0 ? 'hoy' : `faltan ${d} días`}</small></div>
        <div><span class="et">Pago mínimo</span><b>${dinero(x.pagoMinimo)}</b></div>
        <div><span class="et">Mínimo alterno</span><b>${dinero(x.pagoMinimoAlterno)}</b></div>
        <div><span class="et">Pago total</span><b class="grande">${dinero(x.pagoTotal)}</b></div>
      </div>
      <div class="ext-cupo"><span>Cupo usado <b>${dinero(usado)}</b> de ${dinero(x.cupo.total)}</span>${UI.medidor(x.cupo.total, usado)}
        <span class="sub">Disponible ${dinero(x.cupo.disponible)}</span></div>
      <details><summary>Detalle del pago total</summary><div class="ext-detalle">${filas}</div></details>
      ${x.cuadra === false ? `<p class="estado serio">▲ Las compras leídas (${dinero(x.comprasLeidas)}) no suman lo que reporta el banco (${dinero(x.comprasBanco)}). Revisa la tabla de movimientos.</p>`
        : x.cuadra ? `<p class="estado ok" style="margin:.4rem 0 0">✓ Las compras leídas cuadran con el banco (${dinero(x.comprasBanco)})</p>` : ''}
    </div>`;
  }

  function vista() {
    const db = Datos.get(), st = estado(), I = indice();
    const cortes = [...new Set(db.extractos.map((x) => x.periodo.fin.slice(0, 7)))].sort().reverse();
    const carga = `<div class="tarjeta"><h2>Cargar extractos</h2>
      <p class="sub">Elige uno o varios PDF de DAVIbank. Se leen en este navegador: el PDF y la contraseña no se guardan ni se suben;
        solo los movimientos, que viajan a Drive como el resto de sus datos. Si vuelves a cargar un extracto, se actualiza sin perder lo clasificado.</p>
      <div class="acciones">
        <input type="password" id="ext-clave" class="ext-clave" placeholder="Contraseña del PDF" autocomplete="off" value="${esc(clavePdf)}">
        <label class="btn prim">Elegir PDF…<input type="file" id="ext-archivo" accept="application/pdf,.pdf" multiple hidden></label>
      </div></div>`;
    if (!cortes.length) return `<h1>Análisis de extractos</h1><p class="sub">Caracteriza en qué se van los pagos de las tarjetas de crédito.</p>${carga}`;
    if (!cortes.includes(st.corte)) st.corte = cortes[0];

    const delCorte = db.extractos.filter((x) => x.periodo.fin.startsWith(st.corte));
    if (st.tarjeta && !delCorte.some((x) => x.contrato === st.tarjeta)) st.tarjeta = '';
    const sel = delCorte.filter((x) => !st.tarjeta || x.contrato === st.tarjeta);
    const extSel = new Set(sel.map((x) => db.extractos.indexOf(x)));

    // Máscara del corte + tarjeta (vectorizada sobre la columna ext)
    const mask = new Uint8Array(I.n);
    for (let i = 0; i < I.n; i++) mask[i] = extSel.has(I.ext[i]) ? 1 : 0;
    const w = pesos(I, st.medida);
    const pc = porCategoria(I, mask, w);
    const compras = Motor.suma(I.val, Motor.y(mask, Motor.igual(I.sec, SEC.compra)));
    let cargos = 0;
    for (let i = 0; i < I.n; i++) if (mask[i] && (I.sec[i] === SEC.cargo || I.sec[i] === SEC.interes)) cargos += I.val[i];
    const proximo = sel.map((x) => x.fechaPago).filter((f) => diasHasta(f) >= 0).sort()[0];
    const sum = (k) => sel.reduce((s, x) => s + (x[k] || 0), 0);

    // Comercios (bincount sobre la clave del comercio)
    const mw = noCero(w, mask);
    const porCom = Motor.bincount(I.com, w, I.comercios.length, mw), nCom = Motor.bincount(I.com, new Float64Array(I.n).fill(1), I.comercios.length, mw);
    const top = Array.from(porCom.keys()).filter((c) => porCom[c] > 0).sort((a, b) => porCom[b] - porCom[a]).slice(0, 10);
    const maxCom = porCom[top[0]] || 1;
    const comercios = top.map((c) => `<div class="hfila"><span class="hnom">${esc(I.comercios[c])}</span>
      <span class="hpista"><i style="width:${(porCom[c] / maxCom) * 100}%"></i></span>
      <span class="hval">${dinero(porCom[c])}<small>${nCom[c]} ${nCom[c] === 1 ? 'compra' : 'compras'}</small></span></div>`).join('');

    // Por plástico (tarjeta física o adicional)
    const porPla = Motor.bincount(I.pla, w, I.plasticos.length, mw);
    const plasticos = I.plasticos.map((p, k) => (p && porPla[k] ? `<div class="dt"><span>${esc(p)}</span><b>${dinero(porPla[k])}</b></div>` : '')).join('');

    // Diferidos y cuotas pendientes
    const dif = [];
    for (let i = 0; i < I.n; i++) if (mask[i] && I.cuotas[i] > 1) dif.push(i);
    const totPend = dif.reduce((s, i) => s + I.pend[i], 0), totCuota = dif.reduce((s, i) => s + I.cap[i], 0);
    const filasDif = dif.map((i) => { const m = I.M[i]; return `<tr><td>${UI.fecha(m.fecha)}</td><td>${esc(m.descripcion || m.detalle || '—')}</td>
      <td class="num">${dinero(m.valor)}</td><td class="num">${m.cuota}/${m.cuotas}</td><td class="num">${dinero(m.capital)}</td><td class="num">${dinero(m.pendiente)}</td></tr>`; }).join('');

    // Tabla de movimientos con su categoría
    const cats = categorias(), sinClasificar = [];
    for (let i = 0; i < I.n; i++) if (mask[i] && I.M[i].cat === SIN) sinClasificar.push(i);
    const pos = Motor.posiciones(st.soloSin ? Motor.y(mask, Motor.igual(I.cat, I.cats.indexOf(SIN))) : mask);
    const ordenados = Array.from(pos).sort((a, b) => I.fnum[b] - I.fnum[a] || I.val[b] - I.val[a]);
    const opciones = (actual) => cats.map((c) => `<option ${c === actual ? 'selected' : ''}>${esc(c)}</option>`).join('') + '<option value="__nueva">+ Nueva categoría…</option>';
    const filas = ordenados.map((i) => {
      const m = I.M[i], x = db.extractos[I.ext[i]];
      const desc = m.descripcion ? esc(m.descripcion)
        : `<input class="ext-det" data-mov="${esc(m.id)}" value="${esc(m.detalle)}" placeholder="Sin descripción del banco: escribe qué fue">`;
      return `<tr class="${m.cat === SIN ? 'sin' : ''}"><td>${UI.fecha(m.fecha)}</td><td>${esc(x ? alias(x) : '')}</td>
        <td>${desc}${m.descripcion && m.detalle ? `<small class="sub"> · ${esc(m.detalle)}</small>` : ''}
          ${m.seccion !== 'compra' ? `<small class="ext-sec">${SEC_TXT[m.seccion]}</small>` : m.tardia ? '<small class="ext-sec">Compra del corte anterior que llegó tarde</small>' : ''}</td>
        <td class="num${m.valor < 0 ? ' neg' : ''}">${dinero(m.valor)}</td><td class="num">${m.cuotas > 1 ? `${m.cuota}/${m.cuotas}` : ''}</td>
        <td><select class="ext-cat" data-mov="${esc(m.id)}" aria-label="Categoría">${opciones(m.cat)}</select></td></tr>`;
    }).join('');

    // Chips de categorías (con botón para agregar y borrar las propias)
    const propias = new Set(db.catExtracto.map((c) => c.nombre));
    const chips = cats.map((c) => { const k = I.cats.indexOf(c); return `<span class="chip"><i style="background:${COLOR.get(c) || GRIS}"></i>${esc(c)}
      <small>${k >= 0 ? pc.conteo[k] || 0 : 0}</small>${propias.has(c) ? `<button class="x" data-accion="ext-borrar-cat" data-cat="${esc(c)}" aria-label="Borrar categoría">×</button>` : ''}</span>`; }).join('');

    const opcCorte = cortes.map((c) => `<option value="${c}" ${c === st.corte ? 'selected' : ''}>${nombreCorte(c)}</option>`).join('');
    const opcTarj = delCorte.map((x) => `<option value="${x.contrato}" ${x.contrato === st.tarjeta ? 'selected' : ''}>${esc(alias(x))}</option>`).join('');

    return `
      <h1>Análisis de extractos</h1><p class="sub">Caracteriza en qué se van los pagos de las tarjetas de crédito.</p>
      ${carga}
      <div class="tarjeta filtro-rep"><div class="filtros" id="ext-opc" style="margin:0">
        <label class="campo">Corte del extracto<select name="corte">${opcCorte}</select></label>
        <label class="campo">Tarjeta<select name="tarjeta"><option value="">Todas</option>${opcTarj}</select></label>
        <label class="campo">Medir gastos por<select name="medida">
          <option value="compra" ${st.medida === 'compra' ? 'selected' : ''}>Valor de la compra</option>
          <option value="cuota" ${st.medida === 'cuota' ? 'selected' : ''}>Cuota facturada este mes</option></select></label>
      </div></div>

      <div class="kpis">
        <div class="kpi rojo"><div class="et">Total a pagar</div><div class="val">${dinero(sum('pagoTotal'))}</div>
          <div class="det">Mínimo ${dinero(sum('pagoMinimo'))}</div></div>
        <div class="kpi azul"><div class="et">Compras del corte</div><div class="val">${dinero(compras)}</div>
          <div class="det">${pc.conteo.reduce((a, b) => a + b, 0)} movimientos con gasto</div></div>
        <div class="kpi amarillo"><div class="et">Intereses y cargos del banco</div><div class="val">${dinero(cargos)}</div>
          <div class="det">Lo que costó usar la tarjeta</div></div>
        <div class="kpi verde"><div class="et">Próximo pago</div><div class="val">${proximo ? UI.fecha(proximo) : '—'}</div>
          <div class="det">${proximo ? `faltan ${diasHasta(proximo)} días` : 'Sin pagos pendientes'}</div></div>
      </div>

      <div class="ext-resumenes">${sel.map(resumenTarjeta).join('')}</div>

      <div class="tarjeta"><h2>¿En qué se fue la plata?</h2>
        <p class="sub" style="margin:-.35rem 0 .75rem">${st.medida === 'cuota' ? 'Lo que el banco cobra este mes (cuotas de diferidos incluidas)' : 'Valor de las compras del corte'}, por categoría. Sin pagos ni abonos.</p>
        ${dona(I.cats, pc.total, pc.conteo)}
        <div class="tabla-wrap" style="margin-top:1rem"><table class="tabla"><thead><tr><th>Categoría</th><th class="num">Movimientos</th><th class="num">Total</th><th class="num">%</th><th class="num">Promedio por compra</th></tr></thead>
          <tbody>${I.cats.map((c, k) => (pc.total[k] ? `<tr><td><i class="punto" style="background:${COLOR.get(c) || GRIS}"></i>${esc(c)}</td><td class="num">${pc.conteo[k]}</td>
            <td class="num">${dinero(pc.total[k])}</td><td class="num">${Math.round((pc.total[k] / pc.suma) * 100)}%</td><td class="num">${dinero(pc.total[k] / (pc.conteo[k] || 1))}</td></tr>` : '')).join('')}</tbody>
          <tfoot><tr><td>Total</td><td class="num">${pc.conteo.reduce((a, b) => a + b, 0)}</td><td class="num">${dinero(pc.suma)}</td><td></td><td></td></tr></tfoot></table></div>
      </div>

      <div class="ext-dos">
        <div class="tarjeta"><h2>Dónde más gastan</h2><div class="hbarras">${comercios || '<p class="vacio">Sin compras.</p>'}</div></div>
        <div class="tarjeta"><h2>Diferidos y cuotas pendientes</h2>
          ${dif.length ? `<p class="sub">Cuotas de este mes ${dinero(totCuota)} · saldo pendiente ${dinero(totPend)}</p>
            <div class="tabla-wrap"><table class="tabla"><thead><tr><th>Fecha</th><th>Compra</th><th class="num">Valor</th><th class="num">Cuota</th><th class="num">Este mes</th><th class="num">Pendiente</th></tr></thead>
            <tbody>${filasDif}</tbody></table></div>` : '<p class="sub">No hay compras diferidas en este corte.</p>'}
          ${I.plasticos.filter((p, k) => p && porPla[k]).length > 1 ? `<h2 style="margin-top:1rem">Por tarjeta física</h2><div class="ext-detalle">${plasticos}</div>` : ''}
        </div>
      </div>

      <div class="tarjeta"><div class="entre"><h2>Movimientos del corte</h2>
        <label class="ext-solo"><input type="checkbox" id="ext-solo" ${st.soloSin ? 'checked' : ''}> Solo sin clasificar (${sinClasificar.length})</label></div>
        <p class="sub">Elige la categoría de cada movimiento. Cuando clasificas un comercio, la app lo recuerda y clasifica igual sus otras compras.</p>
        <div class="tabla-wrap"><table class="tabla ext-tabla"><thead><tr><th>Fecha</th><th>Tarjeta</th><th>Descripción</th><th class="num">Valor</th><th class="num">Cuotas</th><th>Categoría</th></tr></thead>
          <tbody>${filas || '<tr><td colspan="6" class="vacio">Todo está clasificado. 🎉</td></tr>'}</tbody></table></div></div>

      <div class="tarjeta"><h2>Categorías</h2>
        <div class="chips">${chips}</div>
        <div class="acciones" style="margin-top:.75rem">
          <input id="ext-nueva" class="ext-clave" placeholder="Nueva categoría, ej. Mascotas">
          <button class="btn" data-accion="ext-agregar-cat">+ Agregar categoría</button></div>
        <p class="sub" style="margin:.5rem 0 0">Los colores se reservan para las 8 categorías principales; las demás se agrupan como “Otras” en el gráfico y aparecen completas en la tabla.</p></div>`;
  }

  /* ---------- 10.9 Sección para Reportes (rango de meses financieros) ---------- */
  function seccionReporte(p0, p1) {
    if (!Datos.get().movTarjeta.length) return '';
    const I = indice(), st = estado(), w = pesos(I, st.medida);
    const mask = Motor.entre(I.per, p0, p1), pc = porCategoria(I, mask, w);
    // Matriz categoría × mes con un solo bincount de clave compuesta
    const nP = p1 - p0 + 1, nC = I.cats.length, mw = noCero(w, mask), clave = new Int32Array(I.n);
    for (let i = 0; i < I.n; i++) clave[i] = mw[i] ? (I.per[i] - p0) * nC + I.cat[i] : 0;
    const mat = Motor.bincount(clave, w, nP * nC, mw);
    const meses = Array.from({ length: nP }, (_, k) => p0 + k);
    const cols = meses.map((p) => `<th class="num">${Motor.nombrePeriodo(p).slice(0, 3).toLowerCase()} ${Math.floor(p / 12)}</th>`).join('');
    const filas = I.cats.map((c, k) => (pc.total[k] ? `<tr><td><i class="punto" style="background:${COLOR.get(c) || GRIS}"></i>${esc(c)}</td>
      ${meses.map((_, j) => `<td class="num">${miles(mat[j * nC + k]) || '–'}</td>`).join('')}<td class="num"><b>${miles(pc.total[k])}</b></td></tr>` : '')).join('');
    return `<div class="tarjeta"><h2>Gastos con tarjeta de crédito por categoría</h2>
      <p class="sub" style="margin:-.35rem 0 .75rem">Según la fecha de cada compra (mes financiero del 25 al 24) · ${st.medida === 'cuota' ? 'cuota facturada' : 'valor de la compra'}.
        Se clasifican en <a href="#extractos">Análisis de extractos</a>.</p>
      ${dona(I.cats, pc.total, pc.conteo)}
      <div class="tabla-wrap" style="margin-top:1rem"><table class="tabla tabla-rep"><thead><tr><th>Categoría</th>${cols}<th class="num">Total</th></tr></thead>
        <tbody>${filas || `<tr><td colspan="${nP + 2}" class="vacio">Sin compras con tarjeta en el rango.</td></tr>`}</tbody>
        <tfoot><tr><td>Total</td>${meses.map((_, j) => { let s = 0; for (let k = 0; k < nC; k++) s += mat[j * nC + k]; return `<td class="num">${miles(s) || '–'}</td>`; }).join('')}<td class="num">${miles(pc.suma)}</td></tr></tfoot>
      </table></div></div>`;
  }

  return { vista, seccionReporte, importar, categorizar, agregarCategoria, borrarCategoria, ponerDetalle, borrarExtracto,
           estado, parsear, leerPdf, claveComercio, categoriaAuto, CATS_BASE };
})();
