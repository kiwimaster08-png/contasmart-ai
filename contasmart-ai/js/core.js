/* =========================================================
   ContaSmart AI — Núcleo compartido
   Estado, almacenamiento, utilidades, lectura de PDF y OCR,
   exportación a Excel/CSV y avisos.
   ========================================================= */
(function () {
  'use strict';

  const CS = (window.CS = {});

  /* ---------------- Configuración ---------------- */
  CS.config = {
    // Cambia aquí el nombre que aparece en el pie de página.
    autor: 'Elaborado por: Luis Emilio Santana Azcorra',
    claveAlmacen: 'contasmart-ai:v1',
    // Hoja de Google Sheets que el Dashboard conecta automáticamente para cualquier visitante.
    // Pega aquí el enlace de tu hoja compartida como "Cualquier persona con el enlace".
    sheetsPredeterminado: 'https://docs.google.com/spreadsheets/d/1re4nzoL2UwWRvEe2R3PQ2kF_lxeG5BJG1PZUFIYSt7A/edit?usp=sharing',
    categorias: ['Combustibles', 'Papelería y oficina', 'Servicios (luz, agua, teléfono)', 'Tecnología y software',
      'Alimentos y viáticos', 'Honorarios', 'Arrendamiento', 'Mantenimiento', 'Mercancías e insumos', 'Otros']
  };

  /* ---------------- Estado y eventos ---------------- */
  CS.state = { facturas: [], movimientos: [], banco: { nombre: '', saldoInicial: null, saldoFinal: null, archivo: '' }, ajustes: {} };
  const oyentes = {};
  CS.on = (ev, fn) => { (oyentes[ev] = oyentes[ev] || []).push(fn); };
  CS.emit = (ev, data) => { (oyentes[ev] || []).forEach(fn => { try { fn(data); } catch (e) { console.error(e); } }); };

  CS.guardar = function () {
    // Solo se guardan datos extraídos (nunca los documentos ni su texto completo).
    try {
      const limpio = {
        facturas: CS.state.facturas.map(({ textoOriginal, ...r }) => r),
        movimientos: CS.state.movimientos,
        banco: CS.state.banco,
        ajustes: CS.state.ajustes
      };
      localStorage.setItem(CS.config.claveAlmacen, JSON.stringify(limpio));
    } catch (e) { /* almacenamiento no disponible: se trabaja solo en memoria */ }
  };
  CS.cargar = function () {
    try {
      const raw = localStorage.getItem(CS.config.claveAlmacen);
      if (!raw) return;
      const d = JSON.parse(raw);
      CS.state.facturas = Array.isArray(d.facturas) ? d.facturas : [];
      CS.state.movimientos = Array.isArray(d.movimientos) ? d.movimientos : [];
      CS.state.banco = Object.assign(CS.state.banco, d.banco || {});
      CS.state.ajustes = d.ajustes || {};
    } catch (e) { /* datos dañados o sin acceso: se ignoran */ }
  };
  CS.cambio = function (que) { CS.guardar(); CS.emit('cambio', que); };

  CS.uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

  /* ---------------- Formato ---------------- */
  const fmtMXN = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN', minimumFractionDigits: 2 });
  const fmtNum = new Intl.NumberFormat('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  CS.mxn = v => (v === null || v === undefined || v === '' || isNaN(v)) ? '' : fmtMXN.format(v);
  CS.num = v => (v === null || v === undefined || v === '' || isNaN(v)) ? '' : fmtNum.format(v);
  CS.compacto = v => {
    const a = Math.abs(v);
    if (a >= 1e6) return '$' + (v / 1e6).toFixed(1).replace('.0', '') + ' M';
    if (a >= 1e3) return '$' + (v / 1e3).toFixed(1).replace('.0', '') + ' k';
    return '$' + Math.round(v);
  };
  CS.r2 = v => Math.round((v + Number.EPSILON) * 100) / 100;
  CS.esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  CS.fechaLegible = iso => {
    if (!iso) return '';
    const [y, m, d] = iso.split('-');
    return `${d}/${m}/${y}`;
  };

  /* ---------------- Interpretación de importes ---------------- */
  // Importe con 2 decimales: 1,234.56 · $ 1 234.56 · 1.234,56 · (1,234.56) · -1234.56
  CS.RE_MONTO = /(?:\(\s*)?-?\s?\$?\s?(?:\d{1,3}(?:[,\s]\d{3})+|\d+)(?:[.,]\d{2})(?![\d%])(?:\s*\))?(?:\s?-)?/g;

  CS.parseMonto = function (txt) {
    if (txt === null || txt === undefined) return null;
    if (typeof txt === 'number') return isFinite(txt) ? txt : null;
    let s = String(txt).trim();
    if (!s) return null;
    let negativo = /^\(.*\)$/.test(s) || /^-/.test(s) || /-\s*$/.test(s);
    s = s.replace(/[()$\s]|MXN|M\.N\.|MN/gi, '').replace(/-/g, '');
    if (!s) return null;
    const ultPunto = s.lastIndexOf('.'), ultComa = s.lastIndexOf(',');
    if (ultComa > ultPunto && s.length - ultComa === 3) {
      s = s.replace(/\./g, '').replace(',', '.'); // formato 1.234,56
    } else {
      s = s.replace(/,/g, '');
    }
    const n = parseFloat(s);
    if (!isFinite(n)) return null;
    return CS.r2(negativo ? -n : n);
  };
  CS.montosEn = function (txt) {
    const out = [];
    (String(txt).match(CS.RE_MONTO) || []).forEach(m => {
      const v = CS.parseMonto(m);
      if (v !== null) out.push(v);
    });
    return out;
  };
  CS.esSoloMonto = s => {
    const t = String(s).trim();
    if (!t) return false;
    const m = t.match(CS.RE_MONTO);
    return !!m && m.length === 1 && m[0].trim().length >= t.replace(/\s/g, '').length - 1;
  };

  /* ---------------- Interpretación de fechas ---------------- */
  const MESES = { ene: 1, enero: 1, feb: 2, febrero: 2, mar: 3, marzo: 3, abr: 4, abril: 4, may: 5, mayo: 5, jun: 6, junio: 6,
    jul: 7, julio: 7, ago: 8, agosto: 8, sep: 9, sept: 9, set: 9, septiembre: 9, setiembre: 9, oct: 10, octubre: 10,
    nov: 11, noviembre: 11, dic: 12, diciembre: 12, jan: 1, apr: 4, aug: 8, dec: 12 };
  const iso = (y, m, d) => {
    y = +y; m = +m; d = +d;
    if (y < 100) y += 2000;
    if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31 && y >= 1990 && y <= 2100)) return null;
    const f = new Date(Date.UTC(y, m - 1, d));
    if (f.getUTCMonth() !== m - 1) return null;
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  };
  const mesNum = t => MESES[String(t).toLowerCase()] || MESES[String(t).toLowerCase().slice(0, 3)];
  const RE_MES = '(ene(?:ro)?|feb(?:rero)?|mar(?:zo)?|abr(?:il)?|may(?:o)?|jun(?:io)?|jul(?:io)?|ago(?:sto)?|sept?(?:iembre)?|set(?:iembre)?|oct(?:ubre)?|nov(?:iembre)?|dic(?:iembre)?|jan|apr|aug|dec)';
  CS.RE_FECHAS = [
    { re: /\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s]\d{1,2}:\d{2}(?::\d{2})?)?/i, f: m => iso(m[1], m[2], m[3]) },
    { re: /\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})\b/, f: m => iso(m[3], m[2], m[1]) },
    { re: new RegExp('\\b(\\d{1,2})\\s*(?:de\\s+)?[-/.\\s]?\\s*' + RE_MES + '\\.?(?:\\s*(?:de(?:l)?\\s+)?[-/.]?\\s?(\\d{4})|\\s*[-/.]\\s*(\\d{2}))\\b', 'i'), f: m => iso(m[3] || m[4], mesNum(m[2]), m[1]) }
  ];
  CS.parseFecha = function (txt, anioDefecto) {
    if (!txt) return null;
    if (txt instanceof Date && !isNaN(txt)) return iso(txt.getFullYear(), txt.getMonth() + 1, txt.getDate());
    const s = String(txt).trim();
    for (const { re, f } of CS.RE_FECHAS) {
      const m = s.match(re);
      if (m) { const r = f(m); if (r) return r; }
    }
    if (anioDefecto) { // "05/NOV", "05 NOV", "05-11"
      let m = s.match(new RegExp('^\\s*(\\d{1,2})\\s*[-/.\\s]\\s*' + RE_MES + '\\b', 'i'));
      if (m) return iso(anioDefecto, mesNum(m[2]), m[1]);
      m = s.match(/^\s*(\d{1,2})[-/](\d{1,2})(?![-/\d])/);
      if (m) return iso(anioDefecto, m[2], m[1]);
    }
    return null;
  };
  // ¿El texto empieza con una fecha? Devuelve {fecha, resto}
  CS.fechaInicial = function (txt, anio) {
    const s = String(txt).trim();
    const patrones = [
      /^(\d{4}[-/.]\d{1,2}[-/.]\d{1,2})/,
      /^(\d{1,2}[-/.]\d{1,2}[-/.](?:\d{4}|\d{2}))(?!\d)/,
      new RegExp('^(\\d{1,2}\\s*[-/.\\s]\\s*' + RE_MES + '\\.?(?:\\s?[-/.]?\\s?\\d{4}|[-/.]\\d{2})?)(?![a-z\\d])', 'i'),
      /^(\d{1,2}[-/]\d{1,2})(?![-/\d.,])/
    ];
    for (const re of patrones) {
      const m = s.match(re);
      if (m) {
        const f = CS.parseFecha(m[1], anio);
        if (f) return { fecha: f, resto: s.slice(m[0].length).trim() };
      }
    }
    return null;
  };

  /* ---------------- RFC ---------------- */
  CS.RE_RFC = /\b([A-ZÑ&]{3,4})[\s-]?(\d{2})(\d{2})(\d{2})[\s-]?([A-Z\d]{2}[A\d])\b/g;
  CS.rfcValido = r => /^[A-ZÑ&]{3,4}\d{6}[A-Z\d]{2}[A\d]$/.test(String(r || '').toUpperCase()) &&
    (() => { const m = String(r).toUpperCase().match(/^[A-ZÑ&]{3,4}(\d{2})(\d{2})(\d{2})/); return +m[2] >= 1 && +m[2] <= 12 && +m[3] >= 1 && +m[3] <= 31; })();

  /* ---------------- Avisos (toasts) y modales ---------------- */
  CS.toast = function (msg, tipo = 'info', ms = 4500) {
    const icon = { ok: 'i-ok', warn: 'i-alerta', err: 'i-error', info: 'i-info' }[tipo] || 'i-info';
    const el = document.createElement('div');
    el.className = 'toast ' + tipo;
    el.setAttribute('role', tipo === 'err' ? 'alert' : 'status');
    el.innerHTML = `<svg><use href="#${icon}"/></svg><div>${msg}</div>`;
    const cont = document.getElementById('toasts');
    while (cont.children.length >= 3) cont.firstChild.remove();
    cont.appendChild(el);
    setTimeout(() => { el.style.transition = 'opacity .3s'; el.style.opacity = '0'; setTimeout(() => el.remove(), 300); }, ms);
  };

  CS.modal = function ({ titulo, html, botones = [{ texto: 'Cerrar', clase: 'btn-sec', valor: false }], ancho = false }) {
    return new Promise(resolve => {
      const fondo = document.createElement('div');
      fondo.className = 'modal-fondo';
      fondo.innerHTML = `<div class="modal ${ancho ? 'ancho' : ''}" role="dialog" aria-modal="true" aria-label="${CS.esc(titulo)}">
        <div class="modal-cab"><h3>${CS.esc(titulo)}</h3></div>
        <div class="modal-cuerpo">${html}</div>
        <div class="modal-pie"></div></div>`;
      const pie = fondo.querySelector('.modal-pie');
      const cerrar = v => { fondo.remove(); document.removeEventListener('keydown', tecla); resolve(v); };
      const tecla = e => { if (e.key === 'Escape') cerrar(false); };
      botones.forEach(b => {
        const btn = document.createElement('button');
        btn.className = 'btn ' + (b.clase || 'btn-sec');
        btn.textContent = b.texto;
        btn.onclick = () => cerrar(b.valor);
        pie.appendChild(btn);
      });
      fondo.addEventListener('click', e => { if (e.target === fondo) cerrar(false); });
      document.addEventListener('keydown', tecla);
      document.body.appendChild(fondo);
      pie.lastChild && pie.lastChild.focus();
    });
  };
  CS.confirmar = (titulo, texto, textoOk = 'Confirmar') => CS.modal({
    titulo, html: `<p style="margin:0">${texto}</p>`,
    botones: [{ texto: 'Cancelar', clase: 'btn-sec', valor: false }, { texto: textoOk, clase: 'btn-primario', valor: true }]
  });

  /* ---------------- Barra de progreso ---------------- */
  CS.progreso = function (prefijo) {
    const caja = document.getElementById(prefijo + '-progreso');
    const t = document.getElementById(prefijo + '-progreso-texto');
    const p = document.getElementById(prefijo + '-progreso-pct');
    const b = document.getElementById(prefijo + '-progreso-barra');
    const d = document.getElementById(prefijo + '-progreso-detalle');
    return {
      mostrar() { caja.classList.remove('oculto'); },
      ocultar() { caja.classList.add('oculto'); },
      set(pct, texto, detalle) {
        pct = Math.max(0, Math.min(100, pct));
        b.style.width = pct + '%'; p.textContent = Math.round(pct) + '%';
        caja.querySelector('.spinner').style.display = pct >= 100 ? 'none' : '';
        if (texto !== undefined) t.textContent = texto;
        if (detalle !== undefined) d.textContent = detalle;
      }
    };
  };

  /* ---------------- Lectura de PDF (PDF.js) ---------------- */
  if (window.pdfjsLib) pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';

  // Agrupa fragmentos de texto en renglones conservando la posición horizontal (x).
  function agruparRenglones(items) {
    items = items.filter(i => i.str && i.str.trim());
    items.sort((a, b) => b.y - a.y || a.x - b.x);
    const renglones = [];
    for (const it of items) {
      const tol = Math.max(2.5, (it.h || 8) * 0.45);
      let r = renglones.find(r => Math.abs(r.y - it.y) <= tol);
      if (!r) { r = { y: it.y, items: [] }; renglones.push(r); }
      r.items.push(it);
    }
    renglones.sort((a, b) => b.y - a.y);
    renglones.forEach(r => {
      r.items.sort((a, b) => a.x - b.x);
      // Une fragmentos contiguos (PDF.js a veces parte palabras)
      const unidos = [];
      for (const it of r.items) {
        const prev = unidos[unidos.length - 1];
        const gap = prev ? it.x - (prev.x + prev.w) : 99;
        if (prev && gap < Math.max(1.2, (it.h || 8) * 0.18)) {
          prev.str += it.str; prev.w = it.x + it.w - prev.x;
        } else unidos.push({ ...it });
      }
      r.items = unidos;
      let txt = '';
      unidos.forEach((it, i) => {
        if (i === 0) { txt = it.str; return; }
        const prev = unidos[i - 1];
        const gap = it.x - (prev.x + prev.w);
        txt += (gap > (it.h || 8) * 1.2 ? '   ' : (gap > 0.5 ? ' ' : (/\s$/.test(prev.str) || /^\s/.test(it.str) ? '' : ' '))) + it.str;
      });
      r.text = txt.replace(/\s+$/, '');
    });
    return renglones;
  }

  // Lee un archivo (PDF o imagen) y devuelve renglones por página.
  // opciones: { ocr: 'auto' | 'forzar' | 'no', onProgreso(pct, texto) }
  CS.leerDocumento = async function (file, opciones = {}) {
    const prog = opciones.onProgreso || (() => {});
    const esImagen = /^image\//.test(file.type) || /\.(png|jpe?g)$/i.test(file.name);
    if (esImagen) {
      const bmp = await crearImagen(file);
      const r = await CS.ocr(bmp, 1, p => prog(p, 'Reconociendo texto (OCR)…'));
      return { paginas: [r], usoOCR: true, texto: r.map(l => l.text).join('\n') };
    }
    if (!window.pdfjsLib) throw new Error('No se pudo cargar el lector de PDF.');
    const data = new Uint8Array(await file.arrayBuffer());
    let pdf;
    try {
      pdf = await pdfjsLib.getDocument({ data, isEvalSupported: false }).promise;
    } catch (e) {
      if (e && e.name === 'PasswordException') throw new Error('El PDF está protegido con contraseña.');
      throw new Error('El archivo no es un PDF válido o está dañado.');
    }
    const paginas = [];
    let caracteres = 0;
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const tc = await page.getTextContent();
      const items = tc.items.map(i => ({ str: i.str, x: i.transform[4], y: i.transform[5], w: i.width, h: Math.hypot(i.transform[2], i.transform[3]) || i.height }));
      const r = agruparRenglones(items);
      caracteres += r.reduce((a, l) => a + l.text.replace(/\s/g, '').length, 0);
      paginas.push(r);
      prog((n / pdf.numPages) * (opciones.ocr === 'no' ? 100 : 30), `Leyendo página ${n} de ${pdf.numPages}`);
    }
    const sinTexto = caracteres < 25 * pdf.numPages;
    if (opciones.ocr === 'forzar' || (opciones.ocr !== 'no' && sinTexto)) {
      const ocrPaginas = [];
      for (let n = 1; n <= pdf.numPages; n++) {
        const page = await pdf.getPage(n);
        const escala = 2.6;
        const vp = page.getViewport({ scale: escala });
        const canvas = document.createElement('canvas');
        canvas.width = Math.floor(vp.width); canvas.height = Math.floor(vp.height);
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport: vp }).promise;
        const base = 30 + ((n - 1) / pdf.numPages) * 70;
        const r = await CS.ocr(canvas, escala, p => prog(base + p * (70 / pdf.numPages) / 100, `OCR página ${n} de ${pdf.numPages}`));
        ocrPaginas.push(r);
      }
      return { paginas: ocrPaginas, usoOCR: true, sinTexto, texto: ocrPaginas.flat().map(l => l.text).join('\n') };
    }
    if (sinTexto) return { paginas, usoOCR: false, sinTexto: true, texto: '' };
    return { paginas, usoOCR: false, texto: paginas.flat().map(l => l.text).join('\n') };
  };

  function crearImagen(file) {
    return new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas');
        const k = Math.min(1, 3000 / Math.max(img.width, img.height)) * (Math.max(img.width, img.height) < 1400 ? 2 : 1);
        c.width = img.width * k; c.height = img.height * k;
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(img.src);
        res(c);
      };
      img.onerror = () => rej(new Error('No se pudo abrir la imagen.'));
      img.src = URL.createObjectURL(file);
    });
  }

  /* ---------------- OCR (Tesseract.js, español) ---------------- */
  let workerOCR = null, progresoOCR = () => {};
  function cargarScript(src) {
    return new Promise((res, rej) => {
      if (document.querySelector(`script[src="${src}"]`)) return res();
      const s = document.createElement('script');
      s.src = src; s.onload = res; s.onerror = () => rej(new Error('No se pudo cargar ' + src));
      document.head.appendChild(s);
    });
  }
  CS.obtenerOCR = async function () {
    if (workerOCR) return workerOCR;
    await cargarScript('vendor/tesseract/tesseract.min.js');
    const abs = p => new URL(p, location.href).href;
    workerOCR = await Tesseract.createWorker('spa', 1, {
      workerPath: abs('vendor/tesseract/worker.min.js'),
      corePath: abs('vendor/tesseract/core/'),
      langPath: abs('vendor/tesseract/lang/'),
      gzip: true,
      logger: m => { if (m.status === 'recognizing text') progresoOCR(m.progress * 100); }
    });
    await workerOCR.setParameters({ preserve_interword_spaces: '1' });
    return workerOCR;
  };
  // Devuelve renglones con la misma forma que PDF.js (coordenadas en puntos de PDF).
  CS.ocr = async function (imagen, escala = 1, onProg) {
    progresoOCR = onProg || (() => {});
    progresoOCR(2);
    const w = await CS.obtenerOCR();
    const { data } = await w.recognize(imagen);
    const H = imagen.height / escala;
    const renglones = [];
    (data.lines || []).forEach(l => {
      const items = (l.words || []).filter(wd => wd.text && wd.text.trim()).map(wd => ({
        str: wd.text, x: wd.bbox.x0 / escala, w: (wd.bbox.x1 - wd.bbox.x0) / escala,
        y: H - wd.bbox.y1 / escala, h: (wd.bbox.y1 - wd.bbox.y0) / escala
      }));
      if (!items.length) return;
      // Une palabras que forman un mismo importe ("1 234.56") o texto
      const unidos = [];
      items.forEach(it => {
        const prev = unidos[unidos.length - 1];
        const gap = prev ? it.x - (prev.x + prev.w) : 99;
        if (prev && gap < it.h * 0.55) { prev.str += ' ' + it.str; prev.w = it.x + it.w - prev.x; }
        else unidos.push({ ...it });
      });
      renglones.push({ y: unidos[0].y, items: unidos, text: unidos.map(i => i.str).join('   ') });
    });
    progresoOCR(100);
    return renglones;
  };

  /* ---------------- Exportación ---------------- */
  CS.descargarBlob = function (blob, nombre) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = nombre;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  };
  CS.fechaArchivo = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

  // hojas: [{ nombre, encabezados, filas, anchos, formatos: {col: 'moneda'|'fecha'}, totales: {col: true} }]
  CS.exportarExcel = function (hojas, nombreArchivo) {
    const wb = XLSX.utils.book_new();
    hojas.forEach(h => {
      const aoa = [h.encabezados, ...h.filas.map(f => f.map((v, c) => {
        if (h.formatos && h.formatos[c] === 'fecha' && v) { const [y, m, d] = v.split('-'); return new Date(+y, +m - 1, +d); }
        return v === null || v === undefined ? '' : v;
      }))];
      const ws = XLSX.utils.aoa_to_sheet(aoa, { cellDates: true });
      const nFilas = h.filas.length;
      if (h.totales && nFilas) {
        const filaTot = nFilas + 1;
        const etiquetaCol = h.etiquetaTotalCol || 0;
        XLSX.utils.sheet_add_aoa(ws, [['']], { origin: { r: filaTot, c: 0 } });
        ws[XLSX.utils.encode_cell({ r: filaTot, c: etiquetaCol })] = { t: 's', v: 'TOTAL' };
        Object.keys(h.totales).forEach(c => {
          const col = XLSX.utils.encode_col(+c);
          ws[XLSX.utils.encode_cell({ r: filaTot, c: +c })] = { t: 'n', f: `SUM(${col}2:${col}${nFilas + 1})`, v: h.filas.reduce((a, f) => a + (+f[c] || 0), 0) };
        });
        ws['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: filaTot, c: h.encabezados.length - 1 } });
      }
      const rango = XLSX.utils.decode_range(ws['!ref']);
      for (let R = 1; R <= rango.e.r; R++) {
        Object.entries(h.formatos || {}).forEach(([c, tipo]) => {
          const cell = ws[XLSX.utils.encode_cell({ r: R, c: +c })];
          if (!cell) return;
          if (tipo === 'moneda' && cell.t === 'n') cell.z = '#,##0.00';
          if (tipo === 'fecha' && (cell.t === 'd' || cell.t === 'n')) cell.z = 'dd/mm/yyyy';
        });
      }
      ws['!cols'] = (h.anchos || h.encabezados.map(() => 16)).map(w => ({ wch: w }));
      ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: Math.max(1, nFilas), c: h.encabezados.length - 1 } }) };
      XLSX.utils.book_append_sheet(wb, ws, h.nombre.slice(0, 31));
    });
    wb.Props = { Title: nombreArchivo, Author: 'ContaSmart AI', CreatedDate: new Date() };
    XLSX.writeFile(wb, nombreArchivo, { compression: true });
  };

  CS.exportarCSV = function (encabezados, filas, nombreArchivo) {
    const celda = v => {
      if (v === null || v === undefined) return '';
      const s = typeof v === 'number' ? String(v) : String(v);
      return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const csv = [encabezados, ...filas].map(f => f.map(celda).join(',')).join('\r\n');
    // BOM para que Excel respete acentos
    CS.descargarBlob(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }), nombreArchivo);
  };

  /* ---------------- Google Sheets ---------------- */
  // Convierte un enlace de Google Sheets en un enlace de descarga CSV.
  CS.urlSheetsCSV = function (url) {
    url = String(url || '').trim();
    if (!url) return null;
    if (/\/pub\?/.test(url) || /output=csv/.test(url)) return url.replace(/output=[a-z]+/, 'output=csv');
    const id = (url.match(/\/spreadsheets\/d\/(?!e\/)([a-zA-Z0-9-_]+)/) || [])[1];
    if (!id) return null;
    const gid = (url.match(/[#&?]gid=(\d+)/) || [])[1];
    return `https://docs.google.com/spreadsheets/d/${id}/gviz/tq?tqx=out:csv${gid ? '&gid=' + gid : ''}`;
  };

  CS.enviarASheets = async function (hoja, encabezados, filas) {
    const url = CS.state.ajustes.scriptUrl;
    if (!url) {
      CS.modal({
        titulo: 'Conecta tu Google Sheets',
        html: `<p>Para enviar datos directamente a Google Sheets necesitas publicar el pequeño script incluido en <code>apps-script/Code.gs</code> y pegar su URL en <strong>Dashboard → Google Sheets → Enviar datos desde ContaSmart</strong>.</p>
               <p>Mientras tanto puedes exportar a Excel y abrir el archivo en Google Sheets con <em>Archivo → Importar</em>.</p>`
      });
      return false;
    }
    const cuerpo = JSON.stringify({ hoja, encabezados, filas });
    try {
      const r = await fetch(url, { method: 'POST', body: cuerpo }); // text/plain evita la verificación previa (CORS)
      const j = await r.json().catch(() => ({}));
      if (j && j.ok === false) throw new Error(j.error || 'El script respondió con error');
      CS.toast(`Se enviaron ${filas.length} filas a la hoja “${hoja}” de Google Sheets.`, 'ok');
      return true;
    } catch (e) {
      try {
        await fetch(url, { method: 'POST', mode: 'no-cors', body: cuerpo });
        CS.toast(`Datos enviados a la hoja “${hoja}”. Revisa tu Google Sheets para confirmar.`, 'ok');
        return true;
      } catch (e2) {
        CS.toast('No se pudo enviar a Google Sheets. Verifica la URL del script y tu conexión.', 'err', 7000);
        return false;
      }
    }
  };

  /* ---------------- Categorías automáticas ---------------- */
  const REGLAS_CAT = [
    ['Combustibles', /gasolin|diesel|di[eé]sel|combustible|magna|premium|gas lp|gasera|pemex|oxxo gas|g500|gasolinera/i],
    ['Servicios (luz, agua, teléfono)', /cfe|comisi[oó]n federal de electricidad|energ[ií]a el[eé]ctrica|agua potable|japay|telmex|tel[eé]fono|telefon[ií]a|internet|izzi|totalplay|megacable|telcel|at&t|servicio de luz/i],
    ['Papelería y oficina', /papeler[ií]a|papel|hojas|cuaderno|bol[ií]grafo|plum[ao]|folder|carpeta|engrapadora|art[ií]culos de oficina|office depot|lumen|copias|impresiones/i],
    ['Tecnología y software', /software|licencia|microsoft|office 365|google workspace|hosting|dominio|computadora|laptop|impresora|t[oó]ner|cartucho|disco duro|memoria usb|mouse|teclado|monitor|cloud|suscripci[oó]n/i],
    ['Alimentos y viáticos', /aliment|comida|restaurante|consumo|caf[eé]|desayuno|hotel|hospedaje|vi[aá]tico|boleto|vuelo|transporte|uber|taxi|peaje|caseta/i],
    ['Honorarios', /honorario|asesor[ií]a|consultor[ií]a|servicios profesionales|contable|auditor[ií]a|legal|abogad/i],
    ['Arrendamiento', /arrendamiento|renta de|alquiler|arrend/i],
    ['Mantenimiento', /mantenimiento|reparaci[oó]n|refacci[oó]n|limpieza|fumigaci[oó]n|pintura|ferreter[ií]a|plomer[ií]a/i],
    ['Mercancías e insumos', /mercanc[ií]a|insumo|materia prima|envase|empaque|tambor|producto|materiales/i]
  ];
  CS.categorizar = function (...textos) {
    const t = textos.filter(Boolean).join(' ');
    for (const [cat, re] of REGLAS_CAT) if (re.test(t)) return cat;
    return 'Otros';
  };
})();
